"""
BuildSense Server-Side Gemini AI Proxy

All Gemini API keys stay strictly on the server (.env.local / env vars).
Never expose GEMINI_API_KEY in the Vite client bundle.

Design Principle:
Gemini performs semantic understanding (layer classification, What-If parameter
parsing, grounded engineering mentorship, raster drawing estimation) while
deterministic math calculates exact quantities and cost deltas.
"""

from __future__ import annotations

import base64
import json
import os
from pathlib import Path
from typing import Any, Dict, List, Optional

from dotenv import load_dotenv
from google import genai
from google.genai import types

# Load .env.local from project root if present
_ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(_ROOT_DIR / ".env.local", override=False)
load_dotenv(_ROOT_DIR / ".env", override=False)


def _get_client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY") or os.getenv("API_KEY")
    if not api_key or not api_key.strip() or api_key.strip() == "undefined":
        raise RuntimeError(
            "GEMINI_API_KEY is not configured on the backend. Set it in .env.local or server environment."
        )
    return genai.Client(api_key=api_key.strip())


def is_ai_configured() -> bool:
    api_key = os.getenv("GEMINI_API_KEY") or os.getenv("API_KEY")
    return bool(api_key and api_key.strip() and api_key.strip() != "undefined")


def _extract_json(text: str) -> Any:
    cleaned = (text or "").strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].startswith("```"):
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()
    return json.loads(cleaned or "{}")


def classify_cad_layers(
    layers: List[str],
    layer_stats: List[Dict[str, Any]],
    sample_texts: List[str],
    building_type: str,
) -> Dict[str, Dict[str, Any]]:
    """
    Ask Gemini ONLY to classify CAD layer semantics (wall/column/slab/beam/footing/opening/ignore)
    and optional thicknesses from layer names and text callouts.
    """
    client = _get_client()
    prompt = f"""You are a Senior Structural CAD Engineer.
Map each AutoCAD layer from a {building_type} drawing to a canonical structural role.

Layers & entity summary:
{json.dumps(layer_stats, indent=2)}

Sample text annotations in drawing:
{json.dumps(sample_texts[:40])}

Allowed elementType values:
"wall", "column", "slab", "beam", "footing", "opening", "ignore", "unknown"

Rules:
- Grid lines, dimensions, furniture, title blocks, text/annotation layers MUST be "ignore".
- Doors, windows, glazing MUST be "opening".
- Only include thicknessM (in meters, e.g. 0.15) or depthM (in meters, e.g. 0.45) if clearly indicated in layer name or sample tags.
- Provide a confidence score 0-100 and concise reasoning.
Return a JSON object with a "mappings" array."""

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema={
                "type": "OBJECT",
                "properties": {
                    "mappings": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "layer": {"type": "STRING"},
                                "elementType": {"type": "STRING"},
                                "thicknessM": {"type": "NUMBER"},
                                "depthM": {"type": "NUMBER"},
                                "confidence": {"type": "NUMBER"},
                                "reasoning": {"type": "STRING"},
                            },
                            "required": ["layer", "elementType", "confidence", "reasoning"],
                        },
                    }
                },
                "required": ["mappings"],
            },
        ),
    )

    parsed = _extract_json(response.text)
    allowed = {"wall", "column", "slab", "beam", "footing", "opening", "ignore", "unknown"}
    result: Dict[str, Dict[str, Any]] = {}
    for item in parsed.get("mappings", []):
        layer = str(item.get("layer", "")).strip()
        if not layer:
            continue
        el_type = str(item.get("elementType", "unknown")).lower()
        if el_type not in allowed:
            el_type = "unknown"
        entry: Dict[str, Any] = {
            "layer": layer,
            "elementType": el_type,
            "confidence": max(0, min(100, float(item.get("confidence", 70)))),
            "source": "ai",
            "reasoning": str(item.get("reasoning", "AI layer classification")),
        }
        if item.get("thicknessM"):
            entry["thicknessM"] = float(item["thicknessM"])
        if item.get("depthM"):
            entry["depthM"] = float(item["depthM"])
        result[layer] = entry
    return result


def parse_what_if_query(query: str, project_context: Dict[str, Any]) -> Dict[str, Any]:
    """
    Convert a natural-language What-If engineering change into a structured
    WhatIfPatch so the deterministic calculation engine computes exact numbers.
    """
    client = _get_client()
    prompt = f"""You are a Civil Engineering Quantity Surveyor assistant.
Convert the user's design change question into a structured numeric parameter patch.
Do NOT invent final cost totals; only extract the parameter changes requested.

Current Project Parameters:
{json.dumps(project_context)}

User Query: "{query}"

Notes:
- Convert mm to meters (e.g. 150mm -> 0.15).
- If user says "add 2 floors" and current floors is 4, set floors = 6.
- If user switches to Fe550 steel (higher yield strength allows ~8-10% weight reduction), set steelKgPerM3Multiplier = 0.91 and steelRateMultiplier = 1.04.
- If user switches to fly-ash bricks (lighter, slightly lower unit cost), set masonryRateMultiplier = 0.92.
- Only populate fields that should change. Always write a concise engineering "summary"."""

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema={
                "type": "OBJECT",
                "properties": {
                    "summary": {"type": "STRING"},
                    "floors": {"type": "NUMBER"},
                    "floorHeightM": {"type": "NUMBER"},
                    "slabThicknessM": {"type": "NUMBER"},
                    "wallThicknessM": {"type": "NUMBER"},
                    "excavationDepthM": {"type": "NUMBER"},
                    "footingDepthM": {"type": "NUMBER"},
                    "steelKgPerM3Multiplier": {"type": "NUMBER"},
                    "concreteRateMultiplier": {"type": "NUMBER"},
                    "masonryRateMultiplier": {"type": "NUMBER"},
                    "steelRateMultiplier": {"type": "NUMBER"},
                },
                "required": ["summary"],
            },
        ),
    )
    return _extract_json(response.text)


def analyze_raster_drawing(
    image_base64: str,
    mime_type: str,
    project_context: str,
    calibrated_scale_note: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Vision-based fallback ONLY for raster PNG/JPG or scanned non-vector PDFs.
    Results are explicitly tagged as ai-estimated with uncertainty disclosure.
    """
    client = _get_client()
    raw_bytes = base64.b64decode(image_base64)

    prompt = f"""Act as a Senior Structural Engineer and Quantity Surveyor.
Analyze this raster drawing image for a {project_context}.
{calibrated_scale_note or 'No CAD vector geometry is available; state scale assumptions clearly.'}

Return realistic estimated BOQ items and potential structural risks.
Important:
- Tag confidence realistically (typically 40-70% for raster drawings without CAD vectors).
- Explain exact assumptions (assumed spans, floor height, element counts visible in the image) in reasoning.
- Return rate=0 if unsure so local rate card applies, or provide reasonable reference unit rates."""

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            types.Part.from_bytes(data=raw_bytes, mime_type=mime_type or "image/png"),
            prompt,
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema={
                "type": "OBJECT",
                "properties": {
                    "boq": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "id": {"type": "STRING"},
                                "category": {"type": "STRING"},
                                "description": {"type": "STRING"},
                                "quantity": {"type": "NUMBER"},
                                "unit": {"type": "STRING"},
                                "confidence": {"type": "NUMBER"},
                                "reasoning": {"type": "STRING"},
                            },
                            "required": ["id", "category", "description", "quantity", "unit", "confidence", "reasoning"],
                        },
                    },
                    "errors": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "id": {"type": "STRING"},
                                "severity": {"type": "STRING"},
                                "location": {"type": "STRING"},
                                "issue": {"type": "STRING"},
                                "recommendation": {"type": "STRING"},
                            },
                            "required": ["id", "severity", "location", "issue", "recommendation"],
                        },
                    },
                },
                "required": ["boq", "errors"],
            },
        ),
    )
    data = _extract_json(response.text)
    for idx, item in enumerate(data.get("boq", [])):
        item["id"] = item.get("id") or f"ai_boq_{idx}"
        item["dataSource"] = "ai-estimated"
        item["rate"] = item.get("rate", 0)
        item["total"] = item.get("total", 0)
    for idx, err in enumerate(data.get("errors", [])):
        err["id"] = err.get("id") or f"ai_err_{idx}"
        err["detectedBy"] = "ai-analysis"
    return data


def get_mentor_response(
    history: List[Dict[str, Any]],
    persona: str,
    project_context: Optional[Dict[str, Any]] = None,
) -> str:
    client = _get_client()

    context_block = ""
    if project_context:
        context_block = (
            "\n\nActive Project Engineering Context (use these exact numbers when answering):\n"
            + json.dumps(project_context, indent=2)
        )

    system_instruction = (
        f"You are a seasoned {persona} mentoring an engineer or contractor. "
        "Be practical, cite relevant engineering standards (IS 456, IS 2502, ACI 318, Eurocode) where helpful, "
        "and reference the user's actual project BOQ quantities, derivations, and detected risks whenever available. "
        "Never invent drawing measurements that aren't in the project context."
        + context_block
    )

    transcript = "\n".join(
        f"{'User' if m.get('role') == 'user' else 'Assistant'}: {m.get('content', '')}"
        for m in history[-12:]
    )

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=transcript,
        config=types.GenerateContentConfig(system_instruction=system_instruction),
    )
    return response.text or "No response generated."


def generate_speech(text: str) -> str:
    client = _get_client()
    response = client.models.generate_content(
        model="gemini-2.5-flash-preview-tts",
        contents=f"Speak clearly and concisely as a senior construction engineer briefing a team: {text}",
        config=types.GenerateContentConfig(
            response_modalities=["AUDIO"],
            speech_config=types.SpeechConfig(
                voice_config=types.VoiceConfig(
                    prebuilt_voice_config=types.PrebuiltVoiceConfig(voice_name="Kore")
                )
            ),
        ),
    )
    candidates = getattr(response, "candidates", None) or []
    if candidates:
        parts = getattr(candidates[0].content, "parts", None) or []
        for part in parts:
            inline = getattr(part, "inline_data", None)
            if inline and getattr(inline, "data", None):
                data = inline.data
                return base64.b64encode(data).decode("ascii") if isinstance(data, (bytes, bytearray)) else str(data)
    return ""


def parse_structural_schedules(texts: List[str]) -> List[Dict[str, Any]]:
    """
    Extract Column, Footing, Beam, and Slab reinforcement schedule entries from
    unstructured CAD text labels or pasted structural schedule rows.
    """
    client = _get_client()
    joined = "\n".join(t.strip() for t in texts[:120] if t and t.strip())
    if not joined:
        return []

    prompt = f"""You are a Senior Structural Engineer parsing CAD reinforcement schedules.
Extract all Column, Footing, Beam, and Slab schedule entries from these CAD text strings:

{joined}

Rules:
- elementType must be one of: "Column", "Footing", "Beam", "Slab".
- Convert dimensions to millimeters (e.g., 1.8m -> 1800, 0.45m -> 450).
- For Column/Beam: extract mainBarCount, mainBarDiaMm, tieDiaMm, spacingMm.
- For Footing/Slab: extract mainBarDiaMm (mesh bar diameter) and spacingMm.
- Only return entries that actually appear in the text above."""

    response = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema={
                "type": "OBJECT",
                "properties": {
                    "schedules": {
                        "type": "ARRAY",
                        "items": {
                            "type": "OBJECT",
                            "properties": {
                                "mark": {"type": "STRING"},
                                "elementType": {"type": "STRING"},
                                "widthMm": {"type": "NUMBER"},
                                "depthMm": {"type": "NUMBER"},
                                "thicknessMm": {"type": "NUMBER"},
                                "mainBarCount": {"type": "NUMBER"},
                                "mainBarDiaMm": {"type": "NUMBER"},
                                "tieDiaMm": {"type": "NUMBER"},
                                "spacingMm": {"type": "NUMBER"},
                                "rawText": {"type": "STRING"},
                            },
                            "required": ["mark", "elementType", "rawText"],
                        },
                    }
                },
                "required": ["schedules"],
            },
        ),
    )

    parsed = _extract_json(response.text)
    allowed = {"Column", "Footing", "Beam", "Slab"}
    out: List[Dict[str, Any]] = []
    for item in parsed.get("schedules", []):
        mark = str(item.get("mark", "")).strip().upper()
        etype = str(item.get("elementType", "Column"))
        if not mark or etype not in allowed:
            continue
        entry: Dict[str, Any] = {
            "id": f"sch_ai_{mark}",
            "mark": mark,
            "elementType": etype,
            "rawText": str(item.get("rawText", mark)),
            "source": "ai-table",
        }
        for num_field in ("widthMm", "depthMm", "thicknessMm", "mainBarCount", "mainBarDiaMm", "tieDiaMm", "spacingMm"):
            val = item.get(num_field)
            if isinstance(val, (int, float)) and val > 0:
                entry[num_field] = int(round(val)) if "Count" in num_field or "Dia" in num_field or "spacing" in num_field else float(val)
        out.append(entry)
    return out

