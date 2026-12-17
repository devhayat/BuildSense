# BuildSense AI — CAD Takeoff & Construction Intelligence

A neuro-symbolic construction intelligence platform combining **deterministic CAD geometry measurement**, **Gemini semantic AI**, and **Firebase** cloud persistence.

## Architecture

1. **Deterministic CAD & Takeoff Engine (`services/dxfParser.ts`, `services/calculationEngine.ts`, `backend/cad_processor.py`)**:
   - Reads real `.DXF` files (including `$INSUNITS`, `INSERT`/`BLOCK` expansion, `HATCH` boundary loops, parallel double-line walls, L-shaped walls, circular columns, and text callouts), multi-page vector `.PDF` files (`PyMuPDF` sheet inspector & selector modal), and `.DWG` files (when ODA File Converter or LibreDWG is installed).
   - Provides interactive canvas polygon/wall trace tools (for both vector drawings and calibrated raster blueprints) plus visual `Rev 1` vs `Rev 2` CAD overlay diff (`+Added`, `~Modified`, `-Removed`).
   - Computes exact BOQ quantities (`Excavation`, `PCC`, `Concrete`, `Formwork`, `Steel BBS`, `Brickwork` with opening deductions, `Plaster`, `Flooring`) with step-by-step derivation chains and audit checks.
   - **Commercial Bid & Client Quotation Engine (`services/exporter.ts`, `components/BOQTable.tsx`, `components/Settings.tsx`)**: Adds custom MEP/finishing trade rows, deterministic Contractor Overhead %, Profit %, Contingency %, GST/VAT %, `Cost/sq.ft` benchmarks, company letterhead & GSTIN branding, payment milestone schedules, and live-formula multi-sheet `.xlsx` / printable PDF quotations.
2. **Backend AI & CAD Proxy (`backend/main.py`, `backend/ai_service.py`)**:
   - Keeps `GEMINI_API_KEY` strictly on the server (never bundled into client JS).
   - Assists with semantic CAD layer mapping, natural-language What-If parameter parsing, project-grounded mentoring, and TTS audio briefings.
3. **Firebase Integration (`services/firebase.ts`, `services/auth.ts`, `services/storage.ts`, `firestore.rules`, `storage.rules`)**:
   - Uses Firebase Auth, Cloud Firestore, and Firebase Storage when `VITE_FIREBASE_*` environment variables are set, with an IndexedDB local workspace fallback for offline testing.

## Quick Start

1. Install frontend dependencies:
   ```bash
   npm install
   ```
2. Install Python backend dependencies (FastAPI, `ezdxf`, `shapely`, `PyMuPDF`, `google-genai`, `python-dotenv`, `uvicorn`):
   ```bash
   pip install fastapi uvicorn ezdxf shapely PyMuPDF google-genai python-dotenv openpyxl
   ```
3. Copy `.env.example` to `.env.local` and set:
   - `GEMINI_API_KEY` (server-side only)
   - Optional `VITE_FIREBASE_*` variables for Firebase Auth, Firestore, and Storage
4. Start both backend (`:8000`) and Vite frontend (`:3000`):
   ```bash
   npm run dev
   ```
5. Run checks & tests:
   ```bash
   npm run typecheck
   npm test
   python -m pytest -c pytest.ini
   npm run build
   ```
