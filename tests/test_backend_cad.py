import ezdxf
import fitz
from fastapi.testclient import TestClient

from backend.main import app
from backend.cad_processor import parse_dxf_bytes, parse_pdf_bytes

client = TestClient(app)


def _build_test_dxf_bytes() -> bytes:
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 4  # mm
    blk = doc.blocks.new(name="COL_300")
    blk.add_lwpolyline([(-150, -150), (150, -150), (150, 150), (-150, 150)], close=True)

    msp = doc.modelspace()
    msp.add_blockref("COL_300", (0, 0), dxfattribs={"layer": "S-COL"})
    msp.add_blockref("COL_300", (5000, 0), dxfattribs={"layer": "S-COL"})
    msp.add_lwpolyline([(0, 0), (5000, 0), (5000, 4000), (0, 4000)], close=True, dxfattribs={"layer": "S-SLAB"})
    msp.add_text("S1 150 THK", dxfattribs={"layer": "A-ANNO", "insert": (2000, 2000)})

    import io
    buf = io.StringIO()
    doc.write(buf)
    return buf.getvalue().encode("utf-8")


def _build_test_pdf_bytes() -> bytes:
    doc = fitz.open()
    page = doc.new_page(width=600, height=400)
    page.draw_rect(fitz.Rect(50, 50, 350, 250))
    for i in range(10):
        page.draw_line(fitz.Point(50 + i * 20, 50), fitz.Point(50 + i * 20, 250))
    page.insert_text((60, 30), "STRUCTURAL PLAN SCALE 1:100")
    return doc.tobytes()


def test_ezdxf_block_and_unit_extraction():
    res = parse_dxf_bytes(_build_test_dxf_bytes())
    assert res["detectedUnit"] == "mm"
    assert res["unitSource"] == "dxf-header"
    assert res["scaleToMeters"] == 0.001
    assert res["stats"]["blocksExpanded"] == 2
    assert res["stats"]["totalPolygons"] == 3
    assert any("150 THK" in t["text"] for t in res["texts"])


def test_ezdxf_hatch_boundary_extraction():
    doc = ezdxf.new("R2010")
    doc.header["$INSUNITS"] = 6  # meters
    msp = doc.modelspace()
    hatch = msp.add_hatch(dxfattribs={"layer": "S-SLAB"})
    hatch.paths.add_polyline_path([(0, 0), (5, 0), (5, 4), (0, 4)], is_closed=True)
    # Also add an edge-path hatch on S-FOOTING
    h2 = msp.add_hatch(dxfattribs={"layer": "S-FOOTING"})
    ep = h2.paths.add_edge_path()
    ep.add_line((10, 10), (12, 10))
    ep.add_line((12, 10), (12, 12))
    ep.add_line((12, 12), (10, 12))
    ep.add_line((10, 12), (10, 10))

    import io
    buf = io.StringIO()
    doc.write(buf)
    res = parse_dxf_bytes(buf.getvalue().encode("utf-8"))
    assert res["stats"]["totalPolygons"] == 2
    assert any(abs(p["area"] - 20.0) < 0.01 and p["layer"] == "S-SLAB" for p in res["polygons"])
    assert any(abs(p["area"] - 4.0) < 0.01 and p["layer"] == "S-FOOTING" for p in res["polygons"])


def test_pdf_vector_extraction_and_preview():
    res = parse_pdf_bytes(_build_test_pdf_bytes())
    assert res["sourceFormat"] == "pdf-vector"
    assert res["stats"]["totalPolygons"] >= 1
    assert res["stats"]["totalLines"] >= 10
    assert res["previewImageDataUrl"].startswith("data:image/png;base64,")


def test_multipage_pdf_inspection_and_sheet_selection():
    doc = fitz.open()
    for idx, title in enumerate(["FOUNDATION PLAN", "TYPICAL FLOOR PLAN", "COLUMN SCHEDULE"]):
        page = doc.new_page(width=600, height=400)
        page.insert_text((50, 40), f"SHEET {idx + 1}: {title}")
        for k in range(idx + 3):
            page.draw_rect(fitz.Rect(50 + k * 25, 80, 70 + k * 25, 160))
        if idx == 1:
            for j in range(10):
                page.draw_line(fitz.Point(60, 200 + j * 10), fitz.Point(300, 200 + j * 10))
    pdf_bytes = doc.tobytes()

    r_pages = client.post(
        "/api/cad/pdf-pages",
        files={"file": ("set.pdf", pdf_bytes, "application/pdf")},
    )
    assert r_pages.status_code == 200
    data = r_pages.json()
    assert data["pageCount"] == 3
    assert len(data["pages"]) == 3
    assert "FOUNDATION PLAN" in data["pages"][0]["snippet"]
    assert data["pages"][1]["isLikelyVector"] is True
    assert data["pages"][1]["thumbnailDataUrl"].startswith("data:image/png;base64,")

    r_sheet2 = client.post(
        "/api/cad/parse",
        files={"file": ("set.pdf", pdf_bytes, "application/pdf")},
        data={"pageIndex": "1", "pdfScaleRatio": "50"},
    )
    assert r_sheet2.status_code == 200
    parsed = r_sheet2.json()
    assert parsed["pageIndex"] == 1
    assert parsed["pageCount"] == 3
    assert any("TYPICAL FLOOR PLAN" in t["text"] for t in parsed["texts"])


def test_fastapi_health_and_cad_endpoints():
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"

    dxf_bytes = _build_test_dxf_bytes()
    r_dxf = client.post(
        "/api/cad/parse",
        files={"file": ("frame.dxf", dxf_bytes, "application/dxf")},
    )
    assert r_dxf.status_code == 200
    assert r_dxf.json()["detectedUnit"] == "mm"

    r_dwg = client.post(
        "/api/cad/parse",
        files={"file": ("frame.dwg", b"AC1032dummy", "application/acad")},
    )
    # Either parses if converter installed locally or returns explicit 422 guidance
    assert r_dwg.status_code in (200, 422)


def test_billing_config_and_checkout_endpoints():
    r_cfg = client.get("/api/billing/config")
    assert r_cfg.status_code == 200
    assert "stripeConfigured" in r_cfg.json()
    assert "razorpayConfigured" in r_cfg.json()

    r_chk = client.post(
        "/api/billing/create-checkout",
        json={"planId": "pro", "orgId": "org_test", "provider": "razorpay", "currency": "INR"},
    )
    assert r_chk.status_code == 200
    assert r_chk.json()["sessionId"].startswith("chk_")
