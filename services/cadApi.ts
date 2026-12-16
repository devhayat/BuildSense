/**
 * BuildSense Unified CAD Ingestion Client
 *
 * Strategy:
 * - .DXF: Uses backend ezdxf parser if available (for maximum DXF version support),
 *   and seamlessly falls back to our in-browser TypeScript DXF parser if backend is offline.
 * - .DWG / .PDF: Uses Python backend (/api/cad/parse) with clear actionable errors.
 * - .PNG / .JPG: Reads image locally + supports 2-point scale calibration & optional AI estimation.
 */

import { DrawingUnit, ExtractedGeometry, PDFPageSummary } from '../types';
import { readDXFFile } from './dxfParser';

export interface BackendHealth {
  status: string;
  aiConfigured: boolean;
  dwgConverterAvailable: boolean;
}

export async function inspectPDFPages(
  file: File,
): Promise<{ pageCount: number; pages: PDFPageSummary[] }> {
  const form = new FormData();
  form.append('file', file);
  let res: Response;
  try {
    res = await fetch('/api/cad/pdf-pages', { method: 'POST', body: form });
  } catch {
    throw new Error(
      'Inspecting multi-page PDF drawings requires the BuildSense Python CAD backend (run "npm run dev" or "npm run dev:backend").',
    );
  }
  if (!res.ok) {
    let detail = `PDF inspection failed (${res.status})`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json();
}

export async function checkBackendHealth(): Promise<BackendHealth | null> {
  try {
    const res = await fetch('/api/health');
    if (!res.ok) return null;
    return (await res.json()) as BackendHealth;
  } catch {
    return null;
  }
}

export function detectFileCategory(filename: string): 'dxf' | 'dwg' | 'pdf' | 'image' {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.dxf')) return 'dxf';
  if (lower.endsWith('.dwg')) return 'dwg';
  if (lower.endsWith('.pdf')) return 'pdf';
  return 'image';
}

export async function parseCADUpload(
  file: File,
  options?: {
    unitOverride?: Exclude<DrawingUnit, 'unknown'>;
    pdfScaleRatio?: number;
    pageIndex?: number;
  },
): Promise<{
  fileType: 'dxf' | 'dwg' | 'pdf' | 'image';
  geometry?: ExtractedGeometry;
  previewImageDataUrl?: string;
  parsedVia: 'backend-ezdxf' | 'browser-dxf' | 'backend-pdf' | 'raster-image';
}> {
  const fileType = detectFileCategory(file.name);

  if (fileType === 'image') {
    const dataUrl = await fileToDataUrl(file);
    return {
      fileType: 'image',
      previewImageDataUrl: dataUrl,
      parsedVia: 'raster-image',
    };
  }

  // Try Python CAD backend first for DXF, DWG, and PDF
  try {
    const form = new FormData();
    form.append('file', file);
    if (options?.unitOverride) form.append('unitOverride', options.unitOverride);
    if (options?.pdfScaleRatio) form.append('pdfScaleRatio', String(options.pdfScaleRatio));
    if (options?.pageIndex !== undefined) form.append('pageIndex', String(options.pageIndex));

    const res = await fetch('/api/cad/parse', { method: 'POST', body: form });
    if (res.ok) {
      const geometry = (await res.json()) as ExtractedGeometry;
      return {
        fileType,
        geometry,
        previewImageDataUrl: geometry.previewImageDataUrl,
        parsedVia: fileType === 'pdf' ? 'backend-pdf' : 'backend-ezdxf',
      };
    }

    // Surface specific backend validation errors (like missing DWG converter)
    let detail = `Backend CAD parse failed (${res.status})`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {
      // ignore
    }
    if (fileType === 'dwg' || fileType === 'pdf') {
      throw new Error(detail);
    }
  } catch (err) {
    if (fileType === 'dwg' || fileType === 'pdf') {
      if (err instanceof Error && !err.message.includes('Failed to fetch')) {
        throw err;
      }
      throw new Error(
        `Parsing .${fileType.toUpperCase()} files requires the BuildSense Python CAD backend (run "npm run dev" or "npm run dev:backend"). For instant browser-only takeoff, export as AutoCAD .DXF.`,
      );
    }
  }

  // Browser-native DXF fallback when Python backend is offline
  const geometry = await readDXFFile(file, { unitOverride: options?.unitOverride });
  return {
    fileType: 'dxf',
    geometry,
    parsedVia: 'browser-dxf',
  };
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string) || '');
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}
