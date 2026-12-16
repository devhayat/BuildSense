"""
BuildSense FastAPI Backend Server

Exposes:
- GET  /api/health
- POST /api/cad/parse          (DXF via ezdxf, DWG via ODA/LibreDWG, PDF via PyMuPDF)
- POST /api/ai/classify-layers (Gemini semantic layer mapping)
- POST /api/ai/what-if-parse   (Gemini NL -> structured WhatIfPatch)
- POST /api/ai/analyze-image   (Calibrated raster image fallback)
- POST /api/ai/mentor          (Project-grounded mentoring chat)
- POST /api/ai/speech          (TTS briefing)
"""

from __future__ import annotations

import os
import uuid
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from . import ai_service, cad_processor

app = FastAPI(title="BuildSense AI CAD & Engineering API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "aiConfigured": ai_service.is_ai_configured(),
        "dwgConverterAvailable": cad_processor._find_dwg_converter() is not None,
    }


@app.post("/api/cad/parse")
async def parse_cad_file(
    file: UploadFile = File(...),
    unitOverride: Optional[str] = Form(default=None),
    pdfScaleRatio: Optional[float] = Form(default=None),
    pageIndex: int = Form(default=0),
) -> Dict[str, Any]:
    filename = (file.filename or "drawing").lower()
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        if filename.endswith(".dxf"):
            return cad_processor.parse_dxf_bytes(raw, unit_override=unitOverride)
        if filename.endswith(".dwg"):
            return cad_processor.parse_dwg_bytes(raw, file.filename or "drawing.dwg", unit_override=unitOverride)
        if filename.endswith(".pdf"):
            return cad_processor.parse_pdf_bytes(raw, page_index=pageIndex, drawing_scale_ratio=pdfScaleRatio)
        raise HTTPException(status_code=400, detail=f"Unsupported CAD format for /api/cad/parse: {filename}")
    except cad_processor.DWGConverterMissingError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"CAD parsing error: {exc}") from exc


@app.post("/api/cad/pdf-pages")
async def inspect_pdf(file: UploadFile = File(...)) -> Dict[str, Any]:
    filename = (file.filename or "drawing.pdf").lower()
    if not filename.endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are supported by /api/cad/pdf-pages.")
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded PDF is empty.")
    try:
        return cad_processor.inspect_pdf_pages(raw)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"PDF inspection error: {exc}") from exc


class ClassifyLayersRequest(BaseModel):
    layers: List[str]
    layerStats: List[Dict[str, Any]]
    sampleTexts: List[str] = []
    buildingType: str = "Residential"


@app.post("/api/ai/classify-layers")
def ai_classify_layers(req: ClassifyLayersRequest) -> Dict[str, Any]:
    try:
        mappings = ai_service.classify_cad_layers(
            layers=req.layers,
            layer_stats=req.layerStats,
            sample_texts=req.sampleTexts,
            building_type=req.buildingType,
        )
        return {"mappings": mappings}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


class WhatIfParseRequest(BaseModel):
    query: str
    projectContext: Dict[str, Any]


@app.post("/api/ai/what-if-parse")
def ai_what_if_parse(req: WhatIfParseRequest) -> Dict[str, Any]:
    try:
        return ai_service.parse_what_if_query(req.query, req.projectContext)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


class AnalyzeImageRequest(BaseModel):
    imageData: str
    mimeType: str = "image/png"
    projectContext: str
    calibratedScaleNote: Optional[str] = None


@app.post("/api/ai/analyze-image")
def ai_analyze_image(req: AnalyzeImageRequest) -> Dict[str, Any]:
    try:
        return ai_service.analyze_raster_drawing(
            image_base64=req.imageData,
            mime_type=req.mimeType,
            project_context=req.projectContext,
            calibrated_scale_note=req.calibratedScaleNote,
        )
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


class MentorRequest(BaseModel):
    history: List[Dict[str, Any]]
    persona: str = "Senior Site Engineer"
    projectContext: Optional[Dict[str, Any]] = None


@app.post("/api/ai/mentor")
def ai_mentor(req: MentorRequest) -> Dict[str, str]:
    try:
        reply = ai_service.get_mentor_response(req.history, req.persona, req.projectContext)
        return {"reply": reply}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


class SpeechRequest(BaseModel):
    text: str


@app.post("/api/ai/speech")
def ai_speech(req: SpeechRequest) -> Dict[str, str]:
    try:
        audio_b64 = ai_service.generate_speech(req.text)
        return {"audioBase64": audio_b64}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


class ParseSchedulesRequest(BaseModel):
    texts: List[str]


@app.post("/api/ai/parse-schedules")
def ai_parse_schedules(req: ParseSchedulesRequest) -> Dict[str, Any]:
    try:
        schedules = ai_service.parse_structural_schedules(req.texts)
        return {"schedules": schedules}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


@app.get("/api/billing/config")
def billing_config() -> Dict[str, Any]:
    return {
        "stripeConfigured": bool(os.getenv("STRIPE_SECRET_KEY")),
        "razorpayConfigured": bool(os.getenv("RAZORPAY_KEY_ID") and os.getenv("RAZORPAY_KEY_SECRET")),
    }


class CheckoutRequest(BaseModel):
    planId: str
    orgId: str
    provider: str = "razorpay"
    currency: str = "INR"


@app.post("/api/billing/create-checkout")
def billing_create_checkout(req: CheckoutRequest) -> Dict[str, Any]:
    if req.planId not in ("free", "pro", "enterprise"):
        raise HTTPException(status_code=400, detail="Unsupported planId")

    session_id = f"chk_{uuid.uuid4().hex[:12]}"
    has_stripe = bool(os.getenv("STRIPE_SECRET_KEY"))
    has_razorpay = bool(os.getenv("RAZORPAY_KEY_ID") and os.getenv("RAZORPAY_KEY_SECRET"))

    if req.provider == "stripe" and has_stripe:
        return {
            "mode": "live-ready",
            "provider": "stripe",
            "sessionId": session_id,
            "message": "Stripe secret detected; wire Stripe Checkout redirect URL for production payment capture.",
        }
    if req.provider == "razorpay" and has_razorpay:
        return {
            "mode": "live-ready",
            "provider": "razorpay",
            "sessionId": session_id,
            "message": "Razorpay keys detected; open Razorpay Checkout modal with generated order_id.",
        }

    return {
        "mode": "sandbox",
        "provider": "local-sandbox",
        "sessionId": session_id,
        "message": "Billing keys not set in server env — activated plan in sandbox test mode.",
    }

