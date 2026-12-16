"""
BuildSense Server-Side CAD & Vector PDF Processor

Supports:
- .DXF via ezdxf (handles R12-R2018, binary DXF, INSERT block explosion,
  HATCH boundaries, LWPOLYLINE bulge flattening, $INSUNITS, DIMENSION actuals)
- .DWG via ODAFileConverter or LibreDWG (dwg2dxf) when installed on host/container
- .PDF via PyMuPDF (extracts real vector lines/polygons + text + 150-DPI preview)
"""

from __future__ import annotations

import base64
import math
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import ezdxf
from ezdxf import path as ezdxf_path
import fitz  # PyMuPDF

INSUNITS_MAP: Dict[int, str] = {
    1: "inch",
    2: "ft",
    4: "mm",
    5: "cm",
    6: "m",
}

UNIT_TO_METERS: Dict[str, float] = {
    "mm": 0.001,
    "cm": 0.01,
    "m": 1.0,
    "ft": 0.3048,
    "inch": 0.0254,
    "unknown": 1.0,
}


class DWGConverterMissingError(RuntimeError):
    """Raised when a .DWG file is uploaded but no DWG->DXF CLI converter is installed."""


def _dist(a: Dict[str, float], b: Dict[str, float]) -> float:
    return math.hypot(b["x"] - a["x"], b["y"] - a["y"])


def _shoelace_area(pts: List[Dict[str, float]]) -> float:
    if len(pts) < 3:
        return 0.0
    area = 0.0
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        area += pts[i]["x"] * pts[j]["y"] - pts[j]["x"] * pts[i]["y"]
    return abs(area) / 2.0


def _perimeter(pts: List[Dict[str, float]]) -> float:
    if len(pts) < 2:
        return 0.0
    return sum(_dist(pts[i], pts[(i + 1) % len(pts)]) for i in range(len(pts)))


def _centroid(pts: List[Dict[str, float]]) -> Dict[str, float]:
    if not pts:
        return {"x": 0.0, "y": 0.0}
    area2 = 0.0
    cx = 0.0
    cy = 0.0
    n = len(pts)
    for i in range(n):
        j = (i + 1) % n
        cross = pts[i]["x"] * pts[j]["y"] - pts[j]["x"] * pts[i]["y"]
        area2 += cross
        cx += (pts[i]["x"] + pts[j]["x"]) * cross
        cy += (pts[i]["y"] + pts[j]["y"]) * cross
    if abs(area2) > 1e-9:
        return {"x": cx / (3.0 * area2), "y": cy / (3.0 * area2)}
    return {
        "x": sum(p["x"] for p in pts) / n,
        "y": sum(p["y"] for p in pts) / n,
    }


def _dedup_points(pts: List[Dict[str, float]]) -> List[Dict[str, float]]:
    if len(pts) <= 1:
        return pts
    out = [pts[0]]
    for pt in pts[1:]:
        if _dist(pt, out[-1]) > 1e-6:
            out.append(pt)
    if len(out) > 2 and _dist(out[0], out[-1]) < 1e-6:
        out.pop()
    return out


def _clean_text(raw: str) -> str:
    if not raw:
        return ""
    s = re.sub(r"\{\\[^;]*;", "", raw)
    s = re.sub(r"\\[A-Za-z][^;]*;", "", s)
    s = re.sub(r"\\P", " ", s, flags=re.IGNORECASE)
    s = s.replace("\\~", " ").replace("%%c", "Ø").replace("%%C", "Ø").replace("%%d", "°").replace("%%D", "°")
    s = s.replace("{", "").replace("}", "")
    return re.sub(r"\s+", " ", s).strip()


def _parse_dim_value(raw_text: str, actual: Optional[float] = None) -> Optional[Tuple[float, str]]:
    cleaned = _clean_text(raw_text)
    ft_in = re.search(r"(\d+(?:\.\d+)?)\s*'\s*-?\s*(\d+(?:\.\d+)?)\s*\"?", cleaned)
    if ft_in:
        return float(ft_in.group(1)) + float(ft_in.group(2)) / 12.0, "ft"

    explicit = re.search(r"(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mm|cm|m|ft|feet|'|in|inch|\")", cleaned, re.IGNORECASE)
    if explicit:
        val = float(explicit.group(1).replace(",", ""))
        u = explicit.group(2).lower()
        norm = {"'": "ft", "feet": "ft", '"': "inch", "in": "inch"}.get(u, u)
        return val, norm

    if actual is not None and math.isfinite(actual) and actual > 0:
        return float(actual), "unknown"

    if cleaned and cleaned != "<>":
        num_str = re.sub(r"[^\d.-]", "", cleaned)
        try:
            val = float(num_str)
            if val > 0:
                return val, "unknown"
        except ValueError:
            pass
    return None


def _detect_unit(
    unit_override: Optional[str],
    header_unit: Optional[str],
    dimensions: List[Dict[str, Any]],
    polygons: List[Dict[str, Any]],
    bbox: Dict[str, float],
) -> Tuple[str, str, int]:
    if unit_override and unit_override in UNIT_TO_METERS and unit_override != "unknown":
        return unit_override, "user-override", 100
    if header_unit and header_unit != "unknown":
        return header_unit, "dxf-header", 95

    counts: Dict[str, int] = {}
    for d in dimensions:
        u = d.get("unit", "unknown")
        if u != "unknown":
            counts[u] = counts.get(u, 0) + 1
    if counts:
        best_unit = max(counts.items(), key=lambda kv: kv[1])[0]
        return best_unit, "dimensions", 88

    small_sides: List[float] = []
    for p in polygons:
        pts = p["points"]
        if len(pts) == 4:
            s0 = _dist(pts[0], pts[1])
            s1 = _dist(pts[1], pts[2])
            m = min(s0, s1)
            if m > 0:
                small_sides.append(m)
    small_sides.sort()
    median_small = small_sides[len(small_sides) // 2] if small_sides else 0.0
    max_span = max(bbox["maxX"] - bbox["minX"], bbox["maxY"] - bbox["minY"])

    if 80 <= median_small <= 3000:
        return "mm", "heuristic", 78
    if 8 <= median_small < 80:
        return "cm", "heuristic", 65
    if 0.08 <= median_small <= 1.2 and max_span <= 500:
        return "m", "heuristic", 75
    if max_span > 1000:
        return "mm", "heuristic", 70
    if max_span > 0:
        return "m", "heuristic", 60
    return "unknown", "heuristic", 20


def parse_dxf_bytes(
    data: bytes,
    unit_override: Optional[str] = None,
    source_format: str = "dxf",
) -> Dict[str, Any]:
    with tempfile.NamedTemporaryFile(suffix=".dxf", delete=False) as tmp:
        tmp.write(data)
        tmp_path = tmp.name

    try:
        doc = ezdxf.readfile(tmp_path)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass

    msp = doc.modelspace()
    polygons: List[Dict[str, Any]] = []
    lines: List[Dict[str, Any]] = []
    circles: List[Dict[str, Any]] = []
    dimensions: List[Dict[str, Any]] = []
    texts: List[Dict[str, Any]] = []
    layers_set = set()
    layer_stats: Dict[str, Dict[str, Any]] = {}

    raw_entities = 0
    blocks_expanded = 0

    def ensure_layer(layer_name: str) -> Dict[str, Any]:
        layers_set.add(layer_name)
        if layer_name not in layer_stats:
            layer_stats[layer_name] = {
                "layer": layer_name,
                "polygonCount": 0,
                "lineCount": 0,
                "circleCount": 0,
                "textCount": 0,
                "sampleTags": [],
            }
        return layer_stats[layer_name]

    def handle_entity(entity: Any, inherited_layer: Optional[str], source_block: Optional[str], depth: int) -> None:
        nonlocal raw_entities, blocks_expanded
        if depth > 8:
            return
        raw_entities += 1
        etype = entity.dxftype()
        e_layer = getattr(entity.dxf, "layer", "0")
        layer = e_layer if (e_layer and e_layer != "0") else (inherited_layer or e_layer or "0")
        stat = ensure_layer(layer)

        if etype == "INSERT":
            blocks_expanded += 1
            try:
                block_name = getattr(entity.dxf, "name", source_block)
                for child in entity.virtual_entities():
                    handle_entity(child, layer, block_name, depth + 1)
            except Exception:
                pass
            return

        if etype == "LINE":
            s = entity.dxf.start
            e = entity.dxf.end
            p1 = {"x": float(s.x), "y": float(s.y)}
            p2 = {"x": float(e.x), "y": float(e.y)}
            length = _dist(p1, p2)
            if length > 1e-6:
                lines.append({
                    "id": f"line_{len(lines)}",
                    "layer": layer,
                    "start": p1,
                    "end": p2,
                    "length": length,
                    "sourceBlock": source_block,
                })
                stat["lineCount"] += 1
            return

        if etype in ("LWPOLYLINE", "POLYLINE"):
            try:
                is_closed = bool(getattr(entity, "closed", False) or getattr(entity, "is_closed", False))
                p_obj = ezdxf_path.make_path(entity)
                pts = [{"x": float(v.x), "y": float(v.y)} for v in p_obj.flattening(0.05)]
                if len(pts) < 2:
                    return
                eff_closed = is_closed or (len(pts) >= 3 and _dist(pts[0], pts[-1]) < 0.05)
                if len(pts) >= 3 and eff_closed:
                    clean = _dedup_points(pts)
                    area = _shoelace_area(clean)
                    if len(clean) >= 3 and area > 1e-6:
                        polygons.append({
                            "id": f"poly_{len(polygons)}",
                            "layer": layer,
                            "points": clean,
                            "isClosed": True,
                            "area": area,
                            "perimeter": _perimeter(clean),
                            "centroid": _centroid(clean),
                            "sourceBlock": source_block,
                        })
                        stat["polygonCount"] += 1
                else:
                    for i in range(len(pts) - 1):
                        length = _dist(pts[i], pts[i + 1])
                        if length > 1e-6:
                            lines.append({
                                "id": f"pline_{len(lines)}",
                                "layer": layer,
                                "start": pts[i],
                                "end": pts[i + 1],
                                "length": length,
                                "sourceBlock": source_block,
                            })
                            stat["lineCount"] += 1
            except Exception:
                pass
            return

        if etype == "SPLINE":
            try:
                p_obj = ezdxf_path.make_path(entity)
                pts = [{"x": float(v.x), "y": float(v.y)} for v in p_obj.flattening(0.05)]
                if len(pts) >= 3 and _dist(pts[0], pts[-1]) < 0.05:
                    clean = _dedup_points(pts)
                    area = _shoelace_area(clean)
                    if len(clean) >= 3 and area > 1e-6:
                        polygons.append({
                            "id": f"poly_{len(polygons)}",
                            "layer": layer,
                            "points": clean,
                            "isClosed": True,
                            "area": area,
                            "perimeter": _perimeter(clean),
                            "centroid": _centroid(clean),
                            "sourceBlock": source_block,
                        })
                        stat["polygonCount"] += 1
                elif len(pts) >= 2:
                    for i in range(len(pts) - 1):
                        length = _dist(pts[i], pts[i + 1])
                        if length > 1e-6:
                            lines.append({
                                "id": f"spline_{len(lines)}",
                                "layer": layer,
                                "start": pts[i],
                                "end": pts[i + 1],
                                "length": length,
                                "sourceBlock": source_block,
                            })
                            stat["lineCount"] += 1
            except Exception:
                pass
            return

        if etype == "HATCH":
            try:
                for p_obj in ezdxf_path.from_hatch(entity):
                    pts = [{"x": float(v.x), "y": float(v.y)} for v in p_obj.flattening(0.05)]
                    clean = _dedup_points(pts)
                    if len(clean) >= 3:
                        area = _shoelace_area(clean)
                        if area > 1e-6:
                            c_pt = _centroid(clean)
                            dup = any(
                                ex["layer"] == layer
                                and _dist(ex["centroid"], c_pt) < 0.02
                                and abs(ex["area"] - area) / max(ex["area"], area, 1e-6) < 0.01
                                for ex in polygons
                            )
                            if not dup:
                                polygons.append({
                                    "id": f"hatch_poly_{len(polygons)}",
                                    "layer": layer,
                                    "points": clean,
                                    "isClosed": True,
                                    "area": area,
                                    "perimeter": _perimeter(clean),
                                    "centroid": c_pt,
                                    "sourceBlock": source_block,
                                })
                                stat["polygonCount"] += 1
            except Exception:
                pass
            return

        if etype == "CIRCLE":
            c = entity.dxf.center
            r = float(entity.dxf.radius)
            if r > 1e-6:
                circles.append({
                    "id": f"circle_{len(circles)}",
                    "layer": layer,
                    "center": {"x": float(c.x), "y": float(c.y)},
                    "radius": r,
                    "area": math.pi * r * r,
                    "sourceBlock": source_block,
                })
                stat["circleCount"] += 1
            return

        if etype == "ARC":
            c = entity.dxf.center
            r = float(entity.dxf.radius)
            if r > 1e-6:
                circles.append({
                    "id": f"arc_{len(circles)}",
                    "layer": layer,
                    "center": {"x": float(c.x), "y": float(c.y)},
                    "radius": r,
                    "area": 0.0,
                    "sourceBlock": source_block,
                })
                stat["circleCount"] += 1
            return

        if etype == "DIMENSION":
            try:
                raw_txt = getattr(entity.dxf, "text", "") or ""
                actual = None
                try:
                    actual = float(entity.get_measurement())
                except Exception:
                    actual = getattr(entity.dxf, "actual_measurement", None)
                parsed = _parse_dim_value(raw_txt, actual)
                pos_pt = getattr(entity.dxf, "text_midpoint", None) or getattr(entity.dxf, "defpoint", None)
                pos = {"x": float(pos_pt.x), "y": float(pos_pt.y)} if pos_pt else {"x": 0.0, "y": 0.0}
                if parsed:
                    dimensions.append({
                        "id": f"dim_{len(dimensions)}",
                        "layer": layer,
                        "text": _clean_text(raw_txt) or f"{parsed[0]:.2f}",
                        "value": parsed[0],
                        "unit": parsed[1],
                        "position": pos,
                    })
            except Exception:
                pass
            return

        if etype in ("TEXT", "MTEXT"):
            try:
                raw_txt = entity.plain_text() if hasattr(entity, "plain_text") else getattr(entity.dxf, "text", "")
                cleaned = _clean_text(raw_txt)
                if not cleaned:
                    return
                ins = getattr(entity.dxf, "insert", None)
                pos = {"x": float(ins.x), "y": float(ins.y)} if ins else {"x": 0.0, "y": 0.0}
                texts.append({
                    "id": f"txt_{len(texts)}",
                    "layer": layer,
                    "text": cleaned,
                    "position": pos,
                    "height": float(getattr(entity.dxf, "height", 0) or getattr(entity.dxf, "char_height", 0) or 0),
                    "sourceBlock": source_block,
                })
                stat["textCount"] += 1
                if len(stat["sampleTags"]) < 6 and cleaned not in stat["sampleTags"]:
                    stat["sampleTags"].append(cleaned[:40])

                parsed = _parse_dim_value(cleaned)
                if parsed and parsed[1] != "unknown":
                    dimensions.append({
                        "id": f"text_dim_{len(dimensions)}",
                        "layer": layer,
                        "text": cleaned,
                        "value": parsed[0],
                        "unit": parsed[1],
                        "position": pos,
                    })
            except Exception:
                pass
            return

    for ent in msp:
        handle_entity(ent, None, None, 0)

    all_pts = (
        [pt for p in polygons for pt in p["points"]]
        + [l["start"] for l in lines]
        + [l["end"] for l in lines]
        + [c["center"] for c in circles]
    )
    if all_pts:
        bbox = {
            "minX": min(p["x"] for p in all_pts),
            "minY": min(p["y"] for p in all_pts),
            "maxX": max(p["x"] for p in all_pts),
            "maxY": max(p["y"] for p in all_pts),
        }
    else:
        bbox = {"minX": 0.0, "minY": 0.0, "maxX": 0.0, "maxY": 0.0}

    insunits_raw = int(doc.header.get("$INSUNITS", 0) or 0)
    header_unit = INSUNITS_MAP.get(insunits_raw)
    unit, unit_source, unit_conf = _detect_unit(unit_override, header_unit, dimensions, polygons, bbox)
    scale = UNIT_TO_METERS.get(unit, 1.0)

    return {
        "polygons": polygons,
        "lines": lines,
        "circles": circles,
        "dimensions": dimensions,
        "texts": texts,
        "layers": sorted(layers_set),
        "layerStats": list(layer_stats.values()),
        "detectedUnit": unit,
        "unitSource": unit_source,
        "unitConfidence": unit_conf,
        "scaleToMeters": scale,
        "sourceFormat": source_format,
        "stats": {
            "totalEntities": raw_entities,
            "blocksExpanded": blocks_expanded,
            "totalPolygons": len(polygons),
            "totalLines": len(lines),
            "totalCircles": len(circles),
            "totalTexts": len(texts),
            "boundingBox": bbox,
        },
    }


def _find_dwg_converter() -> Optional[Tuple[str, str]]:
    oda_candidates = [
        shutil.which("ODAFileConverter"),
        r"C:\Program Files\ODA\ODAFileConverter\ODAFileConverter.exe",
        r"C:\Program Files (x86)\ODA\ODAFileConverter\ODAFileConverter.exe",
    ]
    for c in oda_candidates:
        if c and os.path.exists(c):
            return "oda", c
    libredwg = shutil.which("dwg2dxf")
    if libredwg:
        return "libredwg", libredwg
    return None


def parse_dwg_bytes(data: bytes, filename: str, unit_override: Optional[str] = None) -> Dict[str, Any]:
    converter = _find_dwg_converter()
    if not converter:
        raise DWGConverterMissingError(
            "Binary .DWG conversion requires ODA File Converter or LibreDWG (dwg2dxf) on the backend server. "
            "Export as AutoCAD ASCII .DXF (File -> Save As -> AutoCAD DXF) or install ODA File Converter."
        )

    kind, exe_path = converter
    with tempfile.TemporaryDirectory() as tmpdir:
        in_dir = Path(tmpdir) / "in"
        out_dir = Path(tmpdir) / "out"
        in_dir.mkdir()
        out_dir.mkdir()
        in_file = in_dir / Path(filename).name
        in_file.write_bytes(data)

        if kind == "oda":
            subprocess.run(
                [exe_path, str(in_dir), str(out_dir), "ACAD2018", "DXF", "0", "1"],
                check=True,
                timeout=60,
            )
            dxf_files = list(out_dir.glob("*.dxf"))
        else:
            dxf_out = out_dir / (in_file.stem + ".dxf")
            subprocess.run([exe_path, "-o", str(dxf_out), str(in_file)], check=True, timeout=60)
            dxf_files = [dxf_out] if dxf_out.exists() else []

        if not dxf_files:
            raise RuntimeError("DWG converter finished without producing a DXF file.")
        return parse_dxf_bytes(dxf_files[0].read_bytes(), unit_override=unit_override, source_format="dwg")


def parse_pdf_bytes(
    data: bytes,
    page_index: int = 0,
    drawing_scale_ratio: Optional[float] = None,
) -> Dict[str, Any]:
    """
    Extract real vector paths, text, and a 150-DPI background PNG from a CAD PDF page.
    PDF coordinates are converted from top-left origin points (1/72 in) to Y-up points
    and scaled by drawing_scale_ratio (or detected "1:100" scale annotation).
    """
    doc = fitz.open(stream=data, filetype="pdf")
    if doc.page_count == 0:
        raise ValueError("PDF contains zero pages.")
    idx = max(0, min(page_index, doc.page_count - 1))
    page = doc[idx]
    page_height = float(page.rect.height)

    # Render preview PNG
    pix = page.get_pixmap(dpi=150)
    preview_b64 = base64.b64encode(pix.tobytes("png")).decode("ascii")
    preview_data_url = f"data:image/png;base64,{preview_b64}"

    # Extract text & detect drawing scale like "1:100"
    texts: List[Dict[str, Any]] = []
    full_text = page.get_text("text") or ""
    scale_match = re.search(r"1\s*:\s*(\d{2,4})", full_text)
    detected_ratio = drawing_scale_ratio or (float(scale_match.group(1)) if scale_match else 100.0)

    for block in page.get_text("blocks"):
        if len(block) >= 5 and isinstance(block[4], str):
            txt = block[4].strip()
            if txt:
                texts.append({
                    "id": f"pdf_txt_{len(texts)}",
                    "layer": "PDF-TEXT",
                    "text": re.sub(r"\s+", " ", txt),
                    "position": {"x": float(block[0]), "y": float(page_height - block[1])},
                })

    polygons: List[Dict[str, Any]] = []
    lines: List[Dict[str, Any]] = []
    drawings = page.get_drawings()

    for d_idx, drawing in enumerate(drawings):
        layer = f"PDF-VEC-{d_idx % 4}"
        items = drawing.get("items", [])
        close_path = bool(drawing.get("closePath", False))
        pts_acc: List[Dict[str, float]] = []

        for item in items:
            kind = item[0]
            if kind == "l":
                p1 = {"x": float(item[1].x), "y": float(page_height - item[1].y)}
                p2 = {"x": float(item[2].x), "y": float(page_height - item[2].y)}
                if _dist(p1, p2) > 0.5:
                    lines.append({
                        "id": f"pdf_line_{len(lines)}",
                        "layer": "PDF-WALL-OR-LINE",
                        "start": p1,
                        "end": p2,
                        "length": _dist(p1, p2),
                    })
                    if not pts_acc:
                        pts_acc.append(p1)
                    pts_acc.append(p2)
            elif kind == "re":
                rect = item[1]
                r_pts = [
                    {"x": float(rect.x0), "y": float(page_height - rect.y0)},
                    {"x": float(rect.x1), "y": float(page_height - rect.y0)},
                    {"x": float(rect.x1), "y": float(page_height - rect.y1)},
                    {"x": float(rect.x0), "y": float(page_height - rect.y1)},
                ]
                area = _shoelace_area(r_pts)
                if area > 4.0:
                    polygons.append({
                        "id": f"pdf_poly_{len(polygons)}",
                        "layer": "PDF-SHAPE",
                        "points": r_pts,
                        "isClosed": True,
                        "area": area,
                        "perimeter": _perimeter(r_pts),
                        "centroid": _centroid(r_pts),
                    })

        if close_path and len(pts_acc) >= 3:
            clean = _dedup_points(pts_acc)
            area = _shoelace_area(clean)
            if len(clean) >= 3 and area > 4.0:
                polygons.append({
                    "id": f"pdf_poly_{len(polygons)}",
                    "layer": "PDF-SHAPE",
                    "points": clean,
                    "isClosed": True,
                    "area": area,
                    "perimeter": _perimeter(clean),
                    "centroid": _centroid(clean),
                })

    all_pts = (
        [pt for p in polygons for pt in p["points"]]
        + [l["start"] for l in lines]
        + [l["end"] for l in lines]
    )
    if all_pts:
        bbox = {
            "minX": min(p["x"] for p in all_pts),
            "minY": min(p["y"] for p in all_pts),
            "maxX": max(p["x"] for p in all_pts),
            "maxY": max(p["y"] for p in all_pts),
        }
    else:
        bbox = {"minX": 0.0, "minY": 0.0, "maxX": float(page.rect.width), "maxY": page_height}

    # 1 PDF pt = (1/72) inch = 0.0254/72 meters on paper, multiplied by drawing scale ratio (e.g. 100 for 1:100)
    scale_to_meters = (0.0254 / 72.0) * detected_ratio
    is_vector = (len(lines) + len(polygons)) >= 8

    return {
        "polygons": polygons,
        "lines": lines,
        "circles": [],
        "dimensions": [],
        "texts": texts,
        "layers": sorted({p["layer"] for p in polygons} | {l["layer"] for l in lines}),
        "detectedUnit": "m",
        "unitSource": "dimensions" if scale_match else "heuristic",
        "unitConfidence": 80 if (is_vector and scale_match) else 50,
        "scaleToMeters": scale_to_meters,
        "previewImageDataUrl": preview_data_url,
        "sourceFormat": "pdf-vector" if is_vector else "pdf-raster",
        "pageIndex": idx,
        "pageCount": doc.page_count,
        "stats": {
            "totalEntities": len(lines) + len(polygons) + len(texts),
            "blocksExpanded": 0,
            "totalPolygons": len(polygons),
            "totalLines": len(lines),
            "totalCircles": 0,
            "totalTexts": len(texts),
            "boundingBox": bbox,
        },
    }


def inspect_pdf_pages(data: bytes, max_pages: int = 24) -> Dict[str, Any]:
    """
    Return lightweight sheet summaries + thumbnails for multi-page PDF drawings
    so engineers can select which floor/foundation/schedule sheet to analyze.
    """
    doc = fitz.open(stream=data, filetype="pdf")
    if doc.page_count == 0:
        raise ValueError("PDF contains zero pages.")

    pages: List[Dict[str, Any]] = []
    limit = min(doc.page_count, max_pages)
    for idx in range(limit):
        page = doc[idx]
        drawings = page.get_drawings()
        vector_count = sum(len(d.get("items", [])) for d in drawings)
        raw_text = re.sub(r"\s+", " ", (page.get_text("text") or "")).strip()
        snippet = raw_text[:90] if raw_text else f"Sheet {idx + 1}"
        pix = page.get_pixmap(dpi=48)
        thumb_b64 = base64.b64encode(pix.tobytes("png")).decode("ascii")
        pages.append({
            "pageIndex": idx,
            "label": f"Sheet {idx + 1}",
            "widthPt": round(float(page.rect.width), 1),
            "heightPt": round(float(page.rect.height), 1),
            "vectorCount": vector_count,
            "isLikelyVector": vector_count >= 8,
            "snippet": snippet,
            "thumbnailDataUrl": f"data:image/png;base64,{thumb_b64}",
        })

    return {
        "pageCount": doc.page_count,
        "pages": pages,
    }
