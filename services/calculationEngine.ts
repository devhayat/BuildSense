/**
 * BuildSense Deterministic Calculation, BBS & Error Detection Engine
 *
 * CORE PRINCIPLE (Neuro-Symbolic Architecture):
 * ALL quantity measurements, unit conversions, opening deductions, formwork areas,
 * BBS weights, What-If cost deltas, and geometric error checks execute deterministically
 * here using exact geometry math. LLMs only assist with semantic layer classification
 * and natural-language parameter extraction—never raw arithmetic.
 */

import {
  Point2D,
  ExtractedPolygon,
  ExtractedLine,
  ExtractedCircle,
  ExtractedGeometry,
  ExtractedText,
  BOQItem,
  SteelDetail,
  DesignError,
  DerivationStep,
  UncertaintyBand,
  CADLayerMapping,
  ElementClassification,
  RateCard,
  WhatIfPatch,
  SimulationResult,
  ProjectRevision,
  RevisionDiffSummary,
  StructuralScheduleEntry,
  ConcreteGrade,
  MasonryType,
  ProcurementSchedule,
  ProcurementMaterialItem,
  RebarDiameterSummary,
  LaborEstimateItem,
  CommercialConfig,
  CommercialSummary,
  PaymentMilestone,
  ExecutionScheduleConfig,
  ConstructionPhaseSchedule,
  ScheduleMonthPoint,
  ConstructionScheduleSummary,
  VendorSupplierQuote,
} from '../types';
import { DEFAULT_RATE_CARDS } from '../constants';

// ============================================================
// PURE GEOMETRIC FUNCTIONS
// ============================================================

export function distanceBetween(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function calculatePolygonArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].x * points[j].y - points[j].x * points[i].y;
  }
  return Math.abs(area) / 2;
}

export function calculatePolygonPerimeter(points: Point2D[]): number {
  if (points.length < 2) return 0;
  let perimeter = 0;
  for (let i = 0; i < points.length; i++) {
    perimeter += distanceBetween(points[i], points[(i + 1) % points.length]);
  }
  return perimeter;
}

export function calculateCentroid(points: Point2D[]): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  return { x: cx, y: cy };
}

/**
 * Compute minimum-area oriented bounding dimensions (shortSide, longSide, aspectRatio)
 * across all polygon edge angles, so rotated columns/walls/footings and L/T polygons
 * measure accurately.
 */
export function getOrientedDimensions(
  points: Point2D[],
  scaleToMeters: number,
): { shortSideM: number; longSideM: number; aspectRatio: number; effectiveThicknessM: number } {
  if (points.length < 3) {
    return { shortSideM: 0, longSideM: 0, aspectRatio: 0, effectiveThicknessM: 0 };
  }

  let bestArea = Infinity;
  let bestShort = 0;
  let bestLong = 0;

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    const edgeLen = distanceBetween(a, b);
    if (edgeLen < 1e-6) continue;

    const ux = (b.x - a.x) / edgeLen;
    const uy = (b.y - a.y) / edgeLen;
    const vx = -uy;
    const vy = ux;

    let minU = Infinity;
    let maxU = -Infinity;
    let minV = Infinity;
    let maxV = -Infinity;

    for (const p of points) {
      const pu = p.x * ux + p.y * uy;
      const pv = p.x * vx + p.y * vy;
      if (pu < minU) minU = pu;
      if (pu > maxU) maxU = pu;
      if (pv < minV) minV = pv;
      if (pv > maxV) maxV = pv;
    }

    const spanU = (maxU - minU) * scaleToMeters;
    const spanV = (maxV - minV) * scaleToMeters;
    const boxArea = spanU * spanV;
    if (boxArea < bestArea) {
      bestArea = boxArea;
      bestShort = Math.min(spanU, spanV);
      bestLong = Math.max(spanU, spanV);
    }
  }

  const areaM2 = calculatePolygonArea(points) * scaleToMeters * scaleToMeters;
  const perimM = calculatePolygonPerimeter(points) * scaleToMeters;
  // For thin wall strips (even L- or T-shaped), area ≈ thickness * (perimeter / 2)
  const effectiveThicknessM = perimM > 0 ? (2 * areaM2) / perimM : bestShort;
  const aspectRatio = bestShort > 0 ? bestLong / bestShort : 0;

  return {
    shortSideM: bestShort,
    longSideM: bestLong,
    aspectRatio,
    effectiveThicknessM,
  };
}

export function getRectangularAspectRatio(points: Point2D[]): number {
  if (points.length !== 4) return 0;
  const dims = getOrientedDimensions(points, 1);
  return dims.aspectRatio;
}

// ============================================================
// UNIT & LAYER CLASSIFICATION
// ============================================================

const UNIT_TO_METERS: Record<string, number> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  ft: 0.3048,
  inch: 0.0254,
  unknown: 1,
};

export function convertToMeters(value: number, unit: string): number {
  return value * (UNIT_TO_METERS[unit] || 1);
}

export function convertAreaToSqMeters(area: number, unit: string): number {
  const factor = UNIT_TO_METERS[unit] || 1;
  return area * factor * factor;
}

export const WASTE_FACTORS: Record<string, { factor: number; source: string }> = {
  Excavation: { factor: 0.0, source: 'Net measured trench volume with working space' },
  PCC: { factor: 0.02, source: 'IS 7272: 2% blinding allowance' },
  Concrete: { factor: 0.03, source: 'IS 7272: 2–5% machine-mixed RMC wastage (3%)' },
  Formwork: { factor: 0.0, source: 'Net contact shuttering area' },
  Steel: { factor: 0.05, source: 'IS 2502 / CPWD: 5% rolling & cut-length wastage' },
  Brickwork: { factor: 0.05, source: 'Breakage & mortar allowance (5%)' },
  Plaster: { factor: 0.1, source: 'Surface irregularity & mortar drop (10%)' },
  Flooring: { factor: 0.05, source: 'Tile/stone cutting waste (5%)' },
};

const LAYER_RULES: { pattern: RegExp; type: ElementClassification; reason: string }[] = [
  { pattern: /(^|[-_\s])(grid|dim|text|anno|title|border|defpoints|furn|sanit|elec|plumb|hatch|center|axis)/i, type: 'ignore', reason: 'Annotation/grid/furniture CAD layer' },
  { pattern: /(col|column|pillar|stanchion|s-col)/i, type: 'column', reason: 'Matched column layer naming convention' },
  { pattern: /(foot|ftg|found|pad|raft|s-fnd|s-foot)/i, type: 'footing', reason: 'Matched foundation/footing layer naming convention' },
  { pattern: /(beam|lintel|plinth|tie|s-beam)/i, type: 'beam', reason: 'Matched beam/plinth layer naming convention' },
  { pattern: /(slab|deck|roof|s-slab|floor[-_\s]?plan|room)/i, type: 'slab', reason: 'Matched slab/floor layer naming convention' },
  { pattern: /(wall|masonry|brick|part|a-wall|s-wall)/i, type: 'wall', reason: 'Matched wall/masonry layer naming convention' },
  { pattern: /(door|win|glaz|open|a-door|a-wind)/i, type: 'opening', reason: 'Matched door/window opening layer convention' },
];

export function classifyLayerByRules(layer: string): CADLayerMapping {
  for (const rule of LAYER_RULES) {
    if (rule.pattern.test(layer)) {
      return {
        layer,
        elementType: rule.type,
        confidence: 88,
        source: 'heuristic',
        reasoning: rule.reason,
      };
    }
  }
  return {
    layer,
    elementType: 'unknown',
    confidence: 35,
    source: 'heuristic',
    reasoning: 'Generic or ambiguous layer name — classifying by element geometry',
  };
}

export interface ClassificationResult {
  type: ElementClassification;
  confidence: number;
  reasoning: string;
  tag?: string;
  parsedThicknessM?: number;
  parsedDepthM?: number;
}

/**
 * Find closest CAD text callout near an element centroid to read tags like
 * "C1 300x450", "F1 1800x1800x450", "S1 150 THK".
 */
function findNearbyAnnotation(
  centroid: Point2D,
  texts: ExtractedText[],
  scaleToMeters: number,
  maxRadiusM = 2.0,
): ExtractedText | undefined {
  let best: ExtractedText | undefined;
  let bestDist = maxRadiusM / Math.max(scaleToMeters, 1e-6);

  for (const txt of texts) {
    const d = distanceBetween(centroid, txt.position);
    if (d < bestDist) {
      bestDist = d;
      best = txt;
    }
  }
  return best;
}

function parseDepthOrThicknessFromText(text: string): { thicknessM?: number; depthM?: number } {
  const thkMatch = text.match(/(\d+(?:\.\d+)?)\s*(mm|m)?\s*(?:thk|thick|slab)/i);
  if (thkMatch) {
    const val = parseFloat(thkMatch[1]);
    const unit = thkMatch[2]?.toLowerCase() || (val > 10 ? 'mm' : 'm');
    return { thicknessM: unit === 'mm' ? val / 1000 : val };
  }
  const tripleMatch = text.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i);
  if (tripleMatch) {
    const third = parseFloat(tripleMatch[3]);
    return { depthM: third > 10 ? third / 1000 : third };
  }
  return {};
}

export function classifyPolygon(
  polygon: ExtractedPolygon,
  scaleToMeters: number,
  options?: {
    layerMappings?: Record<string, CADLayerMapping>;
    entityOverrides?: Record<string, ElementClassification>;
    texts?: ExtractedText[];
  },
): ClassificationResult {
  const entityOverride = options?.entityOverrides?.[polygon.id];
  if (entityOverride) {
    return { type: entityOverride, confidence: 100, reasoning: 'Manually verified by engineer' };
  }

  const layerMap = options?.layerMappings?.[polygon.layer] || classifyLayerByRules(polygon.layer);
  const blockType = polygon.sourceBlock ? classifyLayerByRules(polygon.sourceBlock).elementType : 'unknown';

  const nearbyTxt = options?.texts ? findNearbyAnnotation(polygon.centroid, options.texts, scaleToMeters) : undefined;
  const parsedFromText = nearbyTxt ? parseDepthOrThicknessFromText(nearbyTxt.text) : {};

  if (layerMap.elementType === 'ignore') {
    return { type: 'ignore', confidence: layerMap.confidence, reasoning: layerMap.reasoning || 'Ignored CAD layer' };
  }

  const areaM2 = polygon.area * scaleToMeters * scaleToMeters;
  const dims = getOrientedDimensions(polygon.points, scaleToMeters);

  // Explicit layer or block assignment (when not generic 'unknown')
  if (layerMap.elementType !== 'unknown') {
    return {
      type: layerMap.elementType,
      confidence: layerMap.confidence,
      reasoning: `${layerMap.reasoning} (${dims.shortSideM.toFixed(2)}m × ${dims.longSideM.toFixed(2)}m)`,
      tag: nearbyTxt?.text,
      parsedThicknessM: layerMap.thicknessM ?? parsedFromText.thicknessM,
      parsedDepthM: layerMap.depthM ?? parsedFromText.depthM,
    };
  }

  if (blockType !== 'unknown' && blockType !== 'ignore') {
    return {
      type: blockType,
      confidence: 85,
      reasoning: `Inferred from CAD block "${polygon.sourceBlock}"`,
      tag: nearbyTxt?.text,
      ...parsedFromText,
    };
  }

  // Geometry heuristics when layer is generic (e.g. Layer "0")
  // 1. Column: compact small rectangle/polygon 0.15m - 1.0m
  if (dims.shortSideM >= 0.15 && dims.shortSideM <= 1.0 && dims.longSideM <= 1.15 && dims.aspectRatio < 4) {
    return {
      type: 'column',
      confidence: 78,
      reasoning: `Section ${(dims.shortSideM * 1000).toFixed(0)}×${(dims.longSideM * 1000).toFixed(0)}mm matches structural column bounds`,
      tag: nearbyTxt?.text,
      ...parsedFromText,
    };
  }

  // 2. Wall: thin strip (works for straight, L-shaped, and T-shaped closed walls!)
  if (dims.effectiveThicknessM >= 0.08 && dims.effectiveThicknessM <= 0.38 && dims.longSideM > 0.9 && (dims.aspectRatio > 3.2 || polygon.points.length > 4)) {
    return {
      type: 'wall',
      confidence: 76,
      reasoning: `Wall strip ~${(dims.effectiveThicknessM * 1000).toFixed(0)}mm thick, span ${dims.longSideM.toFixed(2)}m`,
      tag: nearbyTxt?.text,
      ...parsedFromText,
    };
  }

  // 3. Footing: compact pad 0.6m - 4.2m, aspect < 3 (checked BEFORE slab!)
  if (dims.shortSideM >= 0.6 && dims.longSideM <= 4.2 && dims.aspectRatio < 3 && areaM2 <= 16) {
    return {
      type: 'footing',
      confidence: 65,
      reasoning: `Compact pad ${dims.shortSideM.toFixed(2)}×${dims.longSideM.toFixed(2)}m (${areaM2.toFixed(2)} m²) matches isolated footing`,
      tag: nearbyTxt?.text,
      ...parsedFromText,
    };
  }

  // 4. Slab / room polygon: larger enclosed area
  if (areaM2 > 4.0) {
    return {
      type: 'slab',
      confidence: 68,
      reasoning: `Enclosed region ${areaM2.toFixed(2)} m² classified as slab/floor area`,
      tag: nearbyTxt?.text,
      ...parsedFromText,
    };
  }

  return {
    type: 'unknown',
    confidence: 25,
    reasoning: `Unclassified shape (${dims.shortSideM.toFixed(2)}×${dims.longSideM.toFixed(2)}m, ${areaM2.toFixed(2)} m²)`,
  };
}

// ============================================================
// PARALLEL WALL RECONSTRUCTION FROM LINES
// ============================================================

export interface ReconstructedWall {
  id: string;
  layer: string;
  lengthM: number;
  thicknessM: number;
  linkedLineIds: string[];
  method: 'parallel-pair' | 'single-centerline';
}

/**
 * Reconstruct walls from DXF LINE / open POLYLINE entities:
 * - Pairs parallel double-line walls (0.09m - 0.38m apart) so both wall faces are NOT double-counted!
 * - Keeps remaining wall-layer lines as centerline walls with default thickness.
 */
export function extractWallsFromLines(
  lines: ExtractedLine[],
  scaleToMeters: number,
  defaultWallThicknessM: number,
  layerMappings?: Record<string, CADLayerMapping>,
): ReconstructedWall[] {
  const wallLines = lines.filter((line) => {
    const map = layerMappings?.[line.layer] || classifyLayerByRules(line.layer);
    return map.elementType === 'wall';
  });

  if (wallLines.length === 0) return [];

  const used = new Set<string>();
  const walls: ReconstructedWall[] = [];

  for (let i = 0; i < wallLines.length; i++) {
    const a = wallLines[i];
    if (used.has(a.id)) continue;

    const lenA = a.length * scaleToMeters;
    if (lenA < 0.25) continue;

    const ux = (a.end.x - a.start.x) / a.length;
    const uy = (a.end.y - a.start.y) / a.length;

    let bestPartnerIdx = -1;
    let bestPerpDist = Infinity;

    for (let j = i + 1; j < wallLines.length; j++) {
      const b = wallLines[j];
      if (used.has(b.id) || b.layer !== a.layer) continue;

      const lenB = b.length * scaleToMeters;
      if (lenB < 0.25) continue;

      const vx = (b.end.x - b.start.x) / b.length;
      const vy = (b.end.y - b.start.y) / b.length;

      // Parallel check (|dot| > 0.985 ≈ within 10 deg)
      const dot = Math.abs(ux * vx + uy * vy);
      if (dot < 0.985) continue;

      // Perpendicular distance between infinite lines
      const dx = b.start.x - a.start.x;
      const dy = b.start.y - a.start.y;
      const perpM = Math.abs(dx * -uy + dy * ux) * scaleToMeters;
      if (perpM < 0.08 || perpM > 0.38) continue;

      // Longitudinal projection overlap
      const a0 = 0;
      const a1 = a.length;
      const projB0 = dx * ux + dy * uy;
      const projB1 = (b.end.x - a.start.x) * ux + (b.end.y - a.start.y) * uy;
      const bMin = Math.min(projB0, projB1);
      const bMax = Math.max(projB0, projB1);
      const overlapM = (Math.min(a1, bMax) - Math.max(a0, bMin)) * scaleToMeters;

      if (overlapM >= 0.3 && perpM < bestPerpDist) {
        bestPerpDist = perpM;
        bestPartnerIdx = j;
      }
    }

    if (bestPartnerIdx !== -1) {
      const partner = wallLines[bestPartnerIdx];
      used.add(a.id);
      used.add(partner.id);
      const avgLengthM = ((a.length + partner.length) / 2) * scaleToMeters;
      walls.push({
        id: `wall_pair_${walls.length}`,
        layer: a.layer,
        lengthM: avgLengthM,
        thicknessM: parseFloat(bestPerpDist.toFixed(3)),
        linkedLineIds: [a.id, partner.id],
        method: 'parallel-pair',
      });
    }
  }

  // Remaining unpaired wall-layer lines
  for (const line of wallLines) {
    if (used.has(line.id)) continue;
    const lenM = line.length * scaleToMeters;
    if (lenM < 0.25) continue;
    walls.push({
      id: `wall_line_${walls.length}`,
      layer: line.layer,
      lengthM: lenM,
      thicknessM: defaultWallThicknessM,
      linkedLineIds: [line.id],
      method: 'single-centerline',
    });
  }

  return walls;
}

// ============================================================
// FULL TAKEOFF, BBS, AND ERROR ENGINE
// ============================================================

export interface TakeoffConfig {
  buildingType: string;
  floors: number;
  floorHeight?: number;
  excavationDepth?: number;
  workingSpace?: number;
  slabThickness?: number;
  wallThickness?: number;
  footingDepth?: number;
  rateCard?: RateCard;
  layerMappings?: Record<string, CADLayerMapping>;
  entityOverrides?: Record<string, ElementClassification>;
  schedules?: StructuralScheduleEntry[];
  patch?: WhatIfPatch;
}

export interface FullTakeoffResult {
  boq: BOQItem[];
  steelDetails: SteelDetail[];
  schedules: StructuralScheduleEntry[];
  errors: DesignError[];
  classifiedPolygons: (ExtractedPolygon & { classification: ElementClassification; classificationInfo: ClassificationResult })[];
  classifiedCircles: (ExtractedCircle & { classification: ElementClassification })[];
  reconstructedWalls: ReconstructedWall[];
  totalCost: number;
}

// ============================================================
// STRUCTURAL SCHEDULE PARSER (COLUMNS, FOOTINGS, BEAMS, SLABS)
// ============================================================

export function parseStructuralSchedulesFromTexts(texts: ExtractedText[]): StructuralScheduleEntry[] {
  const byMark = new Map<string, StructuralScheduleEntry>();

  for (const t of texts) {
    const raw = t.text.trim();
    if (!raw) continue;

    // Identify structural tag prefix: C1, COL1, F1, FTG1, B1, PB1, S1
    const markMatch = raw.match(/\b(?:COL(?:UMN)?|FTG|FOOTING|BEAM|SLAB)?\s*([CFBS]\d+|PB\d+|FB\d+)\b/i);
    if (!markMatch) continue;
    const mark = markMatch[1].toUpperCase();
    const prefix = mark.charAt(0);
    const elementType: StructuralScheduleEntry['elementType'] =
      mark.startsWith('PB') || mark.startsWith('FB') || prefix === 'B'
        ? 'Beam'
        : prefix === 'F'
          ? 'Footing'
          : prefix === 'S'
            ? 'Slab'
            : 'Column';

    // Dimensions: 300x450 or 1800x1800x450 or 150 THK
    let widthMm: number | undefined;
    let depthMm: number | undefined;
    let thicknessMm: number | undefined;

    const triple = raw.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i);
    const pair = raw.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/i);
    const thk = raw.match(/(\d+(?:\.\d+)?)\s*(?:mm|m)?\s*(?:thk|thick)/i);

    if (triple) {
      const a = parseFloat(triple[1]);
      const b = parseFloat(triple[2]);
      const c = parseFloat(triple[3]);
      widthMm = a < 20 ? a * 1000 : a;
      depthMm = b < 20 ? b * 1000 : b;
      thicknessMm = c < 20 ? c * 1000 : c;
    } else if (pair) {
      const a = parseFloat(pair[1]);
      const b = parseFloat(pair[2]);
      widthMm = a < 20 ? a * 1000 : a;
      depthMm = b < 20 ? b * 1000 : b;
    } else if (thk) {
      const val = parseFloat(thk[1]);
      thicknessMm = val < 5 ? val * 1000 : val;
    }

    // Main bars: 8-#16, 8-T16, 10 NOS 20DIA, 4-16mm
    let mainBarCount: number | undefined;
    let mainBarDiaMm: number | undefined;
    const mainMatch = raw.match(
      /(\d{1,2})\s*(?:NOS\.?\s*)?[-\s]*(?:(?:#|T|Y|Ø|DIA)\s*(\d{1,2})|(\d{1,2})\s*(?:mm|Ø|DIA))\b(?!\s*@)/i,
    );
    if (mainMatch) {
      const cnt = parseInt(mainMatch[1], 10);
      const dia = parseInt(mainMatch[2] || mainMatch[3], 10);
      if (cnt >= 2 && cnt <= 40 && dia >= 8 && dia <= 32) {
        mainBarCount = cnt;
        mainBarDiaMm = dia;
      }
    }

    // Mesh/Tie spacing: #12@150, 8@150, 10mm @ 150 c/c
    let tieDiaMm: number | undefined;
    let spacingMm: number | undefined;
    const meshMatch = raw.match(/(?:#|T|Y|Ø)?\s*(\d{1,2})\s*(?:mm|Ø|DIA)?\s*@\s*(\d{2,3})\s*(?:mm|c\/c)?/i);
    if (meshMatch) {
      const d = parseInt(meshMatch[1], 10);
      const sp = parseInt(meshMatch[2], 10);
      if (elementType === 'Footing' || elementType === 'Slab') {
        mainBarDiaMm = mainBarDiaMm ?? d;
        spacingMm = sp;
      } else {
        tieDiaMm = d;
        spacingMm = sp;
      }
    }

    // Only keep entries that specify either dimensions or bar reinforcement
    if (widthMm || thicknessMm || mainBarDiaMm || spacingMm) {
      const existing = byMark.get(mark);
      const candidate: StructuralScheduleEntry = {
        id: `sch_${mark}`,
        mark,
        elementType,
        widthMm: widthMm ?? existing?.widthMm,
        depthMm: depthMm ?? existing?.depthMm,
        thicknessMm: thicknessMm ?? existing?.thicknessMm,
        mainBarCount: mainBarCount ?? existing?.mainBarCount,
        mainBarDiaMm: mainBarDiaMm ?? existing?.mainBarDiaMm,
        tieDiaMm: tieDiaMm ?? existing?.tieDiaMm,
        spacingMm: spacingMm ?? existing?.spacingMm,
        rawText: existing && existing.rawText.length > raw.length ? existing.rawText : raw,
        source: 'cad-text',
      };
      byMark.set(mark, candidate);
    }
  }

  return Array.from(byMark.values());
}

export function mergeSchedules(
  parsed: StructuralScheduleEntry[],
  extra?: StructuralScheduleEntry[],
): StructuralScheduleEntry[] {
  const map = new Map<string, StructuralScheduleEntry>();
  parsed.forEach((s) => map.set(s.mark.toUpperCase(), s));
  (extra || []).forEach((s) => map.set(s.mark.toUpperCase(), s));
  return Array.from(map.values());
}

export function resolveRateCard(rateCard?: RateCard): RateCard {
  return rateCard || DEFAULT_RATE_CARDS[0];
}

function getRate(rateCard: RateCard, category: string, multiplier = 1): number {
  const base = rateCard.rates[category]?.rate || 0;
  return parseFloat((base * multiplier).toFixed(2));
}

function round(val: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

export function generateFullTakeoff(
  geometry: ExtractedGeometry,
  config: TakeoffConfig,
): FullTakeoffResult {
  const patch = config.patch;
  const floors = Math.max(1, patch?.floors ?? config.floors ?? 1);
  const floorHeight = patch?.floorHeightM ?? config.floorHeight ?? 3.0;
  const excavationDepth = patch?.excavationDepthM ?? config.excavationDepth ?? 1.5;
  const workingSpace = config.workingSpace ?? 0.3;
  const defaultSlabThickness = patch?.slabThicknessM ?? config.slabThickness ?? 0.125;
  const defaultWallThickness = patch?.wallThicknessM ?? config.wallThickness ?? 0.23;
  const defaultFootingDepth = patch?.footingDepthM ?? config.footingDepth ?? 0.45;
  const rateCard = resolveRateCard(config.rateCard);

  const scale = geometry.scaleToMeters || 1;

  // 1. Classify polygons & circles deterministically (with optional AI/user layer mappings)
  const classifiedPolygons = geometry.polygons.map((poly) => {
    const info = classifyPolygon(poly, scale, {
      layerMappings: config.layerMappings,
      entityOverrides: config.entityOverrides,
      texts: geometry.texts,
    });
    return {
      ...poly,
      classification: info.type,
      classificationInfo: info,
      tag: info.tag,
    };
  });

  const classifiedCircles = geometry.circles
    .filter((c) => c.area > 0)
    .map((circle) => {
      const layerMap = config.layerMappings?.[circle.layer] || classifyLayerByRules(circle.layer);
      const diamM = circle.radius * 2 * scale;
      let classification: ElementClassification = layerMap.elementType;
      if (classification === 'unknown') {
        if (diamM >= 0.18 && diamM <= 1.2) classification = 'column';
        else if (diamM > 1.2 && diamM <= 4.0) classification = 'footing';
      }
      return { ...circle, classification };
    });

  const footings = classifiedPolygons.filter((p) => p.classification === 'footing');
  const columns = classifiedPolygons.filter((p) => p.classification === 'column');
  const circleColumns = classifiedCircles.filter((c) => c.classification === 'column');
  const beams = classifiedPolygons.filter((p) => p.classification === 'beam');
  const slabs = classifiedPolygons.filter((p) => p.classification === 'slab');
  const wallPolygons = classifiedPolygons.filter((p) => p.classification === 'wall');
  const openings = classifiedPolygons.filter((p) => p.classification === 'opening');

  // Reconstruct double-line & centerline walls from LINE entities
  const reconstructedWalls = extractWallsFromLines(
    geometry.lines,
    scale,
    defaultWallThickness,
    config.layerMappings,
  );

  // Also capture beam lines if beam layer uses centerlines rather than rectangles
  const beamLines = geometry.lines.filter((line) => {
    const map = config.layerMappings?.[line.layer] || classifyLayerByRules(line.layer);
    return map.elementType === 'beam';
  });

  const boq: BOQItem[] = [];
  const steelDetails: SteelDetail[] = [];

  // ============================================================
  // 1. EARTHWORK EXCAVATION & PCC BED (Substructure — NOT × floors!)
  // ============================================================
  const excSources = footings.length > 0 ? footings : columns;
  const usingColumnPadsFallback = footings.length === 0 && columns.length > 0;

  if (excSources.length > 0) {
    const excSteps: DerivationStep[] = [];
    const pccSteps: DerivationStep[] = [];
    let excVol = 0;
    let pccVol = 0;
    const linkedIds: string[] = [];

    excSources.forEach((poly, idx) => {
      linkedIds.push(poly.id);
      const dims = getOrientedDimensions(poly.points, scale);
      // If falling back to columns, assume isolated pad footing ~ (col + 1.0m) square
      const baseL = usingColumnPadsFallback ? dims.longSideM + 1.0 : dims.longSideM;
      const baseW = usingColumnPadsFallback ? dims.shortSideM + 1.0 : dims.shortSideM;

      const excL = baseL + 2 * workingSpace;
      const excW = baseW + 2 * workingSpace;
      const vol = excL * excW * excavationDepth;
      excVol += vol;

      const pccV = (baseL + 0.15) * (baseW + 0.15) * 0.1;
      pccVol += pccV;

      excSteps.push({
        description: `${usingColumnPadsFallback ? 'Est. Pad from Column' : 'Footing'} ${idx + 1} (${poly.layer})`,
        formula: `(${baseL.toFixed(2)}m + 2×${workingSpace}m) × (${baseW.toFixed(2)}m + 2×${workingSpace}m) × ${excavationDepth}m`,
        inputs: { baseL, baseW, workingSpace, excavationDepth },
        result: round(vol, 3),
        unit: 'm³',
        sourceRef: `${poly.id} | Layer: ${poly.layer}`,
      });

      pccSteps.push({
        description: `PCC Blinding ${idx + 1} (${poly.layer})`,
        formula: `(${(baseL + 0.15).toFixed(2)}m × ${(baseW + 0.15).toFixed(2)}m) × 0.10m`,
        inputs: { width: baseW + 0.15, length: baseL + 0.15, thickness: 0.1 },
        result: round(pccV, 3),
        unit: 'm³',
        sourceRef: `${poly.id} | Layer: ${poly.layer}`,
      });
    });

    const excQty = round(excVol, 2);
    const excRate = getRate(rateCard, 'Excavation');
    boq.push({
      id: 'boq_excavation',
      category: 'Excavation',
      description: `Earthwork in foundation excavation for ${excSources.length} ${usingColumnPadsFallback ? 'estimated pad(s) from columns' : 'footing(s)'} (depth ${excavationDepth}m, ${workingSpace}m working space)`,
      quantity: excQty,
      unit: 'm³',
      rate: excRate,
      total: round(excQty * excRate, 2),
      confidence: usingColumnPadsFallback ? 60 : 88,
      reasoning: usingColumnPadsFallback
        ? `No footing layer detected; estimated pad excavations by offsetting ${columns.length} detected column footprints by 0.5m each side.`
        : `Measured from ${footings.length} footing polygon(s) in DXF with ${workingSpace}m working space at ${excavationDepth}m depth (substructure only, 1×).`,
      dataSource: usingColumnPadsFallback ? 'rule-of-thumb' : 'measured',
      derivation: {
        steps: excSteps,
        finalQuantity: excQty,
        finalUnit: 'm³',
        method: usingColumnPadsFallback ? 'rule-of-thumb' : 'geometric-measured',
        confidenceBasis: usingColumnPadsFallback
          ? 'Inferred footing pads from columns — upload foundation plan for exact measurements.'
          : 'Measured from footing polygons (not multiplied by floors).',
      },
      wasteFactor: 0,
      quantityWithWaste: excQty,
      linkedPolygonIds: linkedIds,
      rateSource: rateCard.name,
    });

    const pccQty = round(pccVol, 2);
    const pccWaste = WASTE_FACTORS.PCC.factor;
    const pccRate = getRate(rateCard, 'PCC');
    boq.push({
      id: 'boq_pcc',
      category: 'PCC',
      description: `M10/M15 PCC blinding bed (100mm thick) under ${excSources.length} footing(s)`,
      quantity: pccQty,
      unit: 'm³',
      rate: pccRate,
      total: round(pccQty * pccRate, 2),
      confidence: usingColumnPadsFallback ? 60 : 86,
      reasoning: `100mm plain concrete bed extending 75mm beyond footing edges.`,
      dataSource: usingColumnPadsFallback ? 'rule-of-thumb' : 'measured',
      derivation: {
        steps: pccSteps,
        finalQuantity: pccQty,
        finalUnit: 'm³',
        method: usingColumnPadsFallback ? 'rule-of-thumb' : 'geometric-measured',
        confidenceBasis: 'Calculated from footing footprint + 150mm offset × 100mm thickness.',
      },
      wasteFactor: pccWaste,
      quantityWithWaste: round(pccQty * (1 + pccWaste), 2),
      linkedPolygonIds: linkedIds,
      rateSource: rateCard.name,
    });
  }

  // ============================================================
  // 2. RCC CONCRETE & FORMWORK (Substructure 1× + Superstructure × Floors)
  // ============================================================
  const concSteps: DerivationStep[] = [];
  const formSteps: DerivationStep[] = [];
  const concreteLinkedPolys: string[] = [];
  const concreteLinkedCircles: string[] = [];
  const concreteLinkedLines: string[] = [];

  let footingConcM3 = 0;
  let columnConcM3 = 0;
  let beamConcM3 = 0;
  let slabConcM3 = 0;
  let totalFormworkM2 = 0;

  // Footings (1×)
  footings.forEach((f, idx) => {
    const areaM2 = f.area * scale * scale;
    const perimM = f.perimeter * scale;
    const depth = f.classificationInfo.parsedDepthM ?? defaultFootingDepth;
    const vol = areaM2 * depth;
    const form = perimM * depth;
    footingConcM3 += vol;
    totalFormworkM2 += form;
    concreteLinkedPolys.push(f.id);
    concSteps.push({
      description: `Footing ${idx + 1} (${f.layer}) [1× Substructure]`,
      formula: `Area(${areaM2.toFixed(2)} m²) × Depth(${depth}m)`,
      inputs: { areaM2, depth },
      result: round(vol, 3),
      unit: 'm³',
      sourceRef: f.id,
    });
    formSteps.push({
      description: `Footing ${idx + 1} side shuttering`,
      formula: `Perim(${perimM.toFixed(2)}m) × Depth(${depth}m)`,
      inputs: { perimM, depth },
      result: round(form, 2),
      unit: 'm²',
      sourceRef: f.id,
    });
  });

  // Rectangular Columns (× floors)
  columns.forEach((c, idx) => {
    const areaM2 = c.area * scale * scale;
    const perimM = c.perimeter * scale;
    const vol = areaM2 * floorHeight * floors;
    const form = perimM * floorHeight * floors;
    columnConcM3 += vol;
    totalFormworkM2 += form;
    concreteLinkedPolys.push(c.id);
    concSteps.push({
      description: `Column ${idx + 1} (${c.layer}) × ${floors}F`,
      formula: `Area(${areaM2.toFixed(3)} m²) × Ht(${floorHeight}m) × ${floors}F`,
      inputs: { areaM2, floorHeight, floors },
      result: round(vol, 3),
      unit: 'm³',
      sourceRef: c.id,
    });
    formSteps.push({
      description: `Column ${idx + 1} shuttering × ${floors}F`,
      formula: `Perim(${perimM.toFixed(2)}m) × Ht(${floorHeight}m) × ${floors}F`,
      inputs: { perimM, floorHeight, floors },
      result: round(form, 2),
      unit: 'm²',
      sourceRef: c.id,
    });
  });

  // Circular Columns (× floors)
  circleColumns.forEach((c, idx) => {
    const areaM2 = c.area * scale * scale;
    const circumM = 2 * Math.PI * c.radius * scale;
    const vol = areaM2 * floorHeight * floors;
    const form = circumM * floorHeight * floors;
    columnConcM3 += vol;
    totalFormworkM2 += form;
    concreteLinkedCircles.push(c.id);
    concSteps.push({
      description: `Circular Column ${idx + 1} (${c.layer}) × ${floors}F`,
      formula: `πr²(${areaM2.toFixed(3)} m²) × Ht(${floorHeight}m) × ${floors}F`,
      inputs: { areaM2, floorHeight, floors },
      result: round(vol, 3),
      unit: 'm³',
      sourceRef: c.id,
    });
  });

  // Beams (polygon beams + beam centerlines, × floors)
  beams.forEach((b, idx) => {
    const dims = getOrientedDimensions(b.points, scale);
    const beamWidth = Math.min(dims.shortSideM, 0.45);
    const beamDepth = b.classificationInfo.parsedDepthM ?? 0.45;
    const beamLength = dims.longSideM;
    const vol = beamWidth * beamDepth * beamLength * floors;
    const form = (beamWidth + 2 * Math.max(0.15, beamDepth - defaultSlabThickness)) * beamLength * floors;
    beamConcM3 += vol;
    totalFormworkM2 += form;
    concreteLinkedPolys.push(b.id);
    concSteps.push({
      description: `Beam ${idx + 1} (${b.layer}) × ${floors}F`,
      formula: `${beamWidth.toFixed(2)}m × ${beamDepth}m × ${beamLength.toFixed(2)}m × ${floors}F`,
      inputs: { beamWidth, beamDepth, beamLength, floors },
      result: round(vol, 3),
      unit: 'm³',
      sourceRef: b.id,
    });
  });

  beamLines.forEach((bl, idx) => {
    const lenM = bl.length * scale;
    const bW = 0.23;
    const bD = 0.45;
    const vol = bW * bD * lenM * floors;
    const form = (bW + 2 * (bD - defaultSlabThickness)) * lenM * floors;
    beamConcM3 += vol;
    totalFormworkM2 += form;
    concreteLinkedLines.push(bl.id);
    concSteps.push({
      description: `Beam Line ${idx + 1} (${bl.layer}) × ${floors}F`,
      formula: `0.23m × 0.45m × ${lenM.toFixed(2)}m × ${floors}F`,
      inputs: { bW, bD, lenM, floors },
      result: round(vol, 3),
      unit: 'm³',
      sourceRef: bl.id,
    });
  });

  // Slabs (× floors)
  let totalSlabAreaPerFloorM2 = 0;
  slabs.forEach((s, idx) => {
    const areaM2 = s.area * scale * scale;
    const thk = s.classificationInfo.parsedThicknessM ?? defaultSlabThickness;
    const vol = areaM2 * thk * floors;
    const form = areaM2 * floors;
    totalSlabAreaPerFloorM2 += areaM2;
    slabConcM3 += vol;
    totalFormworkM2 += form;
    concreteLinkedPolys.push(s.id);
    concSteps.push({
      description: `Slab ${idx + 1} (${s.layer}) × ${floors}F`,
      formula: `Area(${areaM2.toFixed(2)} m²) × Thk(${thk}m) × ${floors}F`,
      inputs: { areaM2, thk, floors },
      result: round(vol, 3),
      unit: 'm³',
      sourceRef: s.id,
    });
    formSteps.push({
      description: `Slab ${idx + 1} soffit shuttering × ${floors}F`,
      formula: `Area(${areaM2.toFixed(2)} m²) × ${floors}F`,
      inputs: { areaM2, floors },
      result: round(form, 2),
      unit: 'm²',
      sourceRef: s.id,
    });
  });

  const totalConcM3 = round(footingConcM3 + columnConcM3 + beamConcM3 + slabConcM3, 2);
  if (totalConcM3 > 0) {
    const concWaste = WASTE_FACTORS.Concrete.factor;
    const concRate = getRate(rateCard, 'Concrete', patch?.concreteRateMultiplier ?? 1);
    boq.push({
      id: 'boq_concrete',
      category: 'Concrete',
      description: `M25 RCC for substructure footings (1×) + superstructure (${floors} floor${floors > 1 ? 's' : ''}: ${columns.length + circleColumns.length} cols, ${beams.length + beamLines.length} beams, ${slabs.length} slabs)`,
      quantity: totalConcM3,
      unit: 'm³',
      rate: concRate,
      total: round(totalConcM3 * concRate, 2),
      confidence: 86,
      reasoning: `Shoelace polygon areas + floor heights. Footings counted 1× (${round(footingConcM3, 2)} m³); columns (${round(columnConcM3, 2)} m³), beams (${round(beamConcM3, 2)} m³), and slabs (${round(slabConcM3, 2)} m³) scaled × ${floors}F.`,
      dataSource: 'measured',
      derivation: {
        steps: concSteps,
        finalQuantity: totalConcM3,
        finalUnit: 'm³',
        method: 'geometric-measured',
        confidenceBasis: 'Measured directly from CAD geometry; element depths use CAD callouts where present or standard engineering defaults.',
      },
      wasteFactor: concWaste,
      quantityWithWaste: round(totalConcM3 * (1 + concWaste), 2),
      linkedPolygonIds: concreteLinkedPolys,
      linkedCircleIds: concreteLinkedCircles,
      linkedLineIds: concreteLinkedLines,
      rateSource: rateCard.name,
    });

    const formQty = round(totalFormworkM2, 2);
    const formRate = getRate(rateCard, 'Formwork');
    boq.push({
      id: 'boq_formwork',
      category: 'Formwork',
      description: `Centering and shuttering for footings, columns, beams, and slab soffits (${floors}F)`,
      quantity: formQty,
      unit: 'm²',
      rate: formRate,
      total: round(formQty * formRate, 2),
      confidence: 82,
      reasoning: `Contact surface area derived from structural element perimeters × heights/depths + slab soffits.`,
      dataSource: 'measured',
      derivation: {
        steps: formSteps,
        finalQuantity: formQty,
        finalUnit: 'm²',
        method: 'geometric-measured',
        confidenceBasis: 'Derived from measured element perimeters and slab areas.',
      },
      wasteFactor: 0,
      quantityWithWaste: formQty,
      linkedPolygonIds: concreteLinkedPolys,
      linkedCircleIds: concreteLinkedCircles,
      linkedLineIds: concreteLinkedLines,
      rateSource: rateCard.name,
    });

    // ============================================================
    // 3. REINFORCEMENT STEEL & SCHEDULE-DRIVEN BBS (IS 2502 / IS 456)
    // ============================================================
    const parsedSchedules = parseStructuralSchedulesFromTexts(geometry.texts);
    const schedules = mergeSchedules(parsedSchedules, config.schedules);
    const commercialMult = config.buildingType === 'Commercial' ? 1.15 : 1.0;
    const steelMult = (patch?.steelKgPerM3Multiplier ?? 1) * commercialMult;

    const unitWeightKgPerM = (diaMm: number) => (diaMm * diaMm) / 162.2;
    let expectedSteelKg = 0;
    let scheduleCoveredConcM3 = 0;
    let totalStructuralConcM3 = footingConcM3 + columnConcM3 + beamConcM3 + slabConcM3;

    // 3A. Footing BBS (Schedule mesh or ratio fallback)
    const footingSched = schedules.find((s) => s.elementType === 'Footing' && s.mainBarDiaMm && s.spacingMm);
    if (footingConcM3 > 0) {
      if (footingSched && footings.length > 0) {
        const dia = footingSched.mainBarDiaMm!;
        const spacingM = footingSched.spacingMm! / 1000;
        let totalLenM = 0;
        let totalBars = 0;
        footings.forEach((f) => {
          const dims = getOrientedDimensions(f.points, scale);
          const fDepth = f.classificationInfo.parsedDepthM ?? defaultFootingDepth;
          const hook = Math.max(0.15, fDepth - 0.1);
          const nX = Math.floor(dims.longSideM / spacingM) + 1;
          const nY = Math.floor(dims.shortSideM / spacingM) + 1;
          const cutX = Math.max(0.4, dims.shortSideM - 0.1) + 2 * hook;
          const cutY = Math.max(0.4, dims.longSideM - 0.1) + 2 * hook;
          totalBars += nX + nY;
          totalLenM += nX * cutX + nY * cutY;
        });
        const wtKg = totalLenM * unitWeightKgPerM(dia);
        expectedSteelKg += wtKg;
        scheduleCoveredConcM3 += footingConcM3;
        steelDetails.push({
          id: `bbs_sched_footing_${footingSched.mark}`,
          barMark: `${footingSched.mark}-MESH`,
          elementType: 'Footing',
          diameter: dia,
          spacing: footingSched.spacingMm!,
          cuttingLengthM: round(totalLenM, 1),
          barCount: totalBars,
          shape: 'Two-Way L-Hook Mesh',
          totalWeight: round(wtKg / 1000, 2),
          dataSource: 'measured',
          reasoning: `IS 2502 BBS from schedule "${footingSched.mark}" (${dia}mm @ ${footingSched.spacingMm}mm c/c both ways across ${footings.length} footing(s))`,
          linkedPolygonIds: footings.map((f) => f.id),
        });
      } else {
        const wtKg = footingConcM3 * (55 * steelMult);
        expectedSteelKg += wtKg;
        steelDetails.push({
          id: 'bbs_ratio_footing',
          barMark: 'F1-MESH',
          elementType: 'Footing',
          diameter: 12,
          spacing: 150,
          cuttingLengthM: round(wtKg / unitWeightKgPerM(12), 1),
          shape: 'L-Bend Mesh',
          totalWeight: round(wtKg / 1000, 2),
          dataSource: 'rule-of-thumb',
          reasoning: `${round(55 * steelMult, 0)} kg/m³ × ${round(footingConcM3, 2)} m³ footing concrete`,
          linkedPolygonIds: footings.map((f) => f.id),
        });
      }
    }

    // 3B. Column BBS (Schedule main bars + stirrups or ratio fallback)
    const colSched = schedules.find((s) => s.elementType === 'Column' && s.mainBarDiaMm && s.mainBarCount);
    const totalColCount = columns.length + circleColumns.length;
    if (columnConcM3 > 0) {
      if (colSched && totalColCount > 0) {
        const mainDia = colSched.mainBarDiaMm!;
        const barCount = colSched.mainBarCount!;
        const lapLenM = 45 * (mainDia / 1000);
        const totalHeightM = floorHeight * floors;
        const singleMainCutM = totalHeightM + lapLenM * floors;
        const totalMainLenM = singleMainCutM * barCount * totalColCount;
        const mainWtKg = totalMainLenM * unitWeightKgPerM(mainDia);

        const tieDia = colSched.tieDiaMm || 8;
        const tieSpacingMm = colSched.spacingMm || 150;
        const tiesPerCol = Math.ceil(totalHeightM / (tieSpacingMm / 1000)) + floors;
        const avgPerimM =
          columns.length > 0
            ? columns.reduce((s, c) => s + c.perimeter * scale, 0) / columns.length
            : 1.5;
        const tieCutLenM = Math.max(0.6, avgPerimM - 0.24) + 24 * (tieDia / 1000);
        const totalTieLenM = tieCutLenM * tiesPerCol * totalColCount;
        const tieWtKg = totalTieLenM * unitWeightKgPerM(tieDia);

        expectedSteelKg += mainWtKg + tieWtKg;
        scheduleCoveredConcM3 += columnConcM3;

        steelDetails.push({
          id: `bbs_sched_col_main_${colSched.mark}`,
          barMark: `${colSched.mark}-MAIN`,
          elementType: 'Column',
          diameter: mainDia,
          spacing: 0,
          cuttingLengthM: round(totalMainLenM, 1),
          barCount: barCount * totalColCount,
          shape: 'Vertical + 45d Laps',
          totalWeight: round(mainWtKg / 1000, 2),
          dataSource: 'measured',
          reasoning: `IS 2502 BBS from schedule "${colSched.mark}": ${barCount}-#${mainDia}mm × ${totalColCount} cols × ${floors}F (incl. 45d lap)`,
          linkedPolygonIds: columns.map((c) => c.id),
        });
        steelDetails.push({
          id: `bbs_sched_col_tie_${colSched.mark}`,
          barMark: `${colSched.mark}-TIES`,
          elementType: 'Column',
          diameter: tieDia,
          spacing: tieSpacingMm,
          cuttingLengthM: round(totalTieLenM, 1),
          barCount: tiesPerCol * totalColCount,
          shape: 'Closed Stirrup + 135° Hooks',
          totalWeight: round(tieWtKg / 1000, 2),
          dataSource: 'measured',
          reasoning: `Lateral ties #${tieDia}mm @ ${tieSpacingMm}mm c/c across ${totalColCount} cols × ${floors}F`,
          linkedPolygonIds: columns.map((c) => c.id),
        });
      } else {
        const wtKg = columnConcM3 * (135 * steelMult);
        expectedSteelKg += wtKg;
        steelDetails.push({
          id: 'bbs_ratio_column',
          barMark: 'C1-MAIN',
          elementType: 'Column',
          diameter: 16,
          spacing: 150,
          cuttingLengthM: round(wtKg / unitWeightKgPerM(16), 1),
          shape: 'Straight + Ties',
          totalWeight: round(wtKg / 1000, 2),
          dataSource: 'rule-of-thumb',
          reasoning: `${round(135 * steelMult, 0)} kg/m³ × ${round(columnConcM3, 2)} m³ column concrete`,
          linkedPolygonIds: columns.map((c) => c.id),
        });
      }
    }

    // 3C. Beam BBS
    const beamSched = schedules.find((s) => s.elementType === 'Beam' && s.mainBarDiaMm && s.mainBarCount);
    const totalBeamLenOneFloorM =
      beams.reduce((s, b) => s + getOrientedDimensions(b.points, scale).longSideM, 0) +
      beamLines.reduce((s, bl) => s + bl.length * scale, 0);
    if (beamConcM3 > 0) {
      if (beamSched && totalBeamLenOneFloorM > 0) {
        const mainDia = beamSched.mainBarDiaMm!;
        const barCount = beamSched.mainBarCount!;
        const totalBeamSpanM = totalBeamLenOneFloorM * floors;
        const mainLenM = totalBeamSpanM * barCount * 1.12; // +12% anchorage/lap allowance
        const mainWtKg = mainLenM * unitWeightKgPerM(mainDia);

        const tieDia = beamSched.tieDiaMm || 8;
        const tieSpacingMm = beamSched.spacingMm || 150;
        const stirrupCount = Math.ceil(totalBeamSpanM / (tieSpacingMm / 1000));
        const bW = (beamSched.widthMm || 230) / 1000;
        const bD = (beamSched.depthMm || 450) / 1000;
        const stirrupCutM = 2 * (Math.max(0.15, bW - 0.05) + Math.max(0.3, bD - 0.05)) + 24 * (tieDia / 1000);
        const tieLenM = stirrupCount * stirrupCutM;
        const tieWtKg = tieLenM * unitWeightKgPerM(tieDia);

        expectedSteelKg += mainWtKg + tieWtKg;
        scheduleCoveredConcM3 += beamConcM3;

        steelDetails.push({
          id: `bbs_sched_beam_main_${beamSched.mark}`,
          barMark: `${beamSched.mark}-LONG`,
          elementType: 'Beam',
          diameter: mainDia,
          spacing: 0,
          cuttingLengthM: round(mainLenM, 1),
          barCount: barCount * (beams.length + beamLines.length) * floors,
          shape: 'Top/Bottom + Ld Anchorage',
          totalWeight: round(mainWtKg / 1000, 2),
          dataSource: 'measured',
          reasoning: `IS 2502 BBS from schedule "${beamSched.mark}": ${barCount}-#${mainDia}mm along ${round(totalBeamSpanM, 1)}m beam run`,
          linkedPolygonIds: beams.map((b) => b.id),
        });
        steelDetails.push({
          id: `bbs_sched_beam_tie_${beamSched.mark}`,
          barMark: `${beamSched.mark}-STIRRUP`,
          elementType: 'Beam',
          diameter: tieDia,
          spacing: tieSpacingMm,
          cuttingLengthM: round(tieLenM, 1),
          barCount: stirrupCount,
          shape: '2-Legged Stirrup',
          totalWeight: round(tieWtKg / 1000, 2),
          dataSource: 'measured',
          reasoning: `2-legged stirrups #${tieDia}mm @ ${tieSpacingMm}mm c/c along ${round(totalBeamSpanM, 1)}m beam span`,
          linkedPolygonIds: beams.map((b) => b.id),
        });
      } else {
        const wtKg = beamConcM3 * (115 * steelMult);
        expectedSteelKg += wtKg;
        steelDetails.push({
          id: 'bbs_ratio_beam',
          barMark: 'B1-LONG',
          elementType: 'Beam',
          diameter: 16,
          spacing: 125,
          cuttingLengthM: round(wtKg / unitWeightKgPerM(16), 1),
          shape: 'Bent + Stirrups',
          totalWeight: round(wtKg / 1000, 2),
          dataSource: 'rule-of-thumb',
          reasoning: `${round(115 * steelMult, 0)} kg/m³ × ${round(beamConcM3, 2)} m³ beam concrete`,
          linkedPolygonIds: beams.map((b) => b.id),
        });
      }
    }

    // 3D. Slab BBS
    const slabSched = schedules.find((s) => s.elementType === 'Slab' && s.mainBarDiaMm && s.spacingMm);
    if (slabConcM3 > 0) {
      if (slabSched && totalSlabAreaPerFloorM2 > 0) {
        const dia = slabSched.mainBarDiaMm!;
        const spacingM = slabSched.spacingMm! / 1000;
        // Two-way slab mat: 2 orthogonal layers of bars per m² + ~10% crank/chair allowance
        const matLenM = (2 / spacingM) * totalSlabAreaPerFloorM2 * floors * 1.1;
        const wtKg = matLenM * unitWeightKgPerM(dia);
        expectedSteelKg += wtKg;
        scheduleCoveredConcM3 += slabConcM3;

        steelDetails.push({
          id: `bbs_sched_slab_${slabSched.mark}`,
          barMark: `${slabSched.mark}-MAT`,
          elementType: 'Slab',
          diameter: dia,
          spacing: slabSched.spacingMm!,
          cuttingLengthM: round(matLenM, 1),
          shape: 'Two-Way Cranked Mesh',
          totalWeight: round(wtKg / 1000, 2),
          dataSource: 'measured',
          reasoning: `IS 2502 BBS from schedule "${slabSched.mark}": #${dia}mm @ ${slabSched.spacingMm}mm both ways across ${round(totalSlabAreaPerFloorM2 * floors, 1)} m²`,
          linkedPolygonIds: slabs.map((s) => s.id),
        });
      } else {
        const wtKg = slabConcM3 * (75 * steelMult);
        expectedSteelKg += wtKg;
        steelDetails.push({
          id: 'bbs_ratio_slab',
          barMark: 'S1-MAT',
          elementType: 'Slab',
          diameter: 10,
          spacing: 150,
          cuttingLengthM: round(wtKg / unitWeightKgPerM(10), 1),
          shape: 'Cranked Two-Way',
          totalWeight: round(wtKg / 1000, 2),
          dataSource: 'rule-of-thumb',
          reasoning: `${round(75 * steelMult, 0)} kg/m³ × ${round(slabConcM3, 2)} m³ slab concrete`,
          linkedPolygonIds: slabs.map((s) => s.id),
        });
      }
    }

    const expectedMT = round(expectedSteelKg / 1000, 2);
    const scheduleCoverage = totalStructuralConcM3 > 0 ? scheduleCoveredConcM3 / totalStructuralConcM3 : 0;
    const isScheduleDriven = scheduleCoverage >= 0.7;
    const steelConfidence = isScheduleDriven ? 84 : scheduleCoverage > 0 ? 74 : 65;
    const spread = isScheduleDriven ? 0.06 : 0.18;
    const lowMT = round(expectedMT * (1 - spread), 2);
    const highMT = round(expectedMT * (1 + spread), 2);
    const steelWaste = WASTE_FACTORS.Steel.factor;
    const steelRate = getRate(rateCard, 'Steel', patch?.steelRateMultiplier ?? 1);

    const uncertainty: UncertaintyBand = {
      low: lowMT,
      expected: expectedMT,
      high: highMT,
      confidencePercent: steelConfidence,
      reason: isScheduleDriven
        ? `Derived from ${schedules.length} parsed structural schedule spec(s) using IS 2502 cutting lengths (±6% lap/wastage tolerance).`
        : `Component-weighted IS 456 steel ratios applied to measured concrete volumes (${config.buildingType}). Add schedule annotations (e.g. C1 300x450 8-#16 8@150) for BBS precision.`,
    };

    boq.push({
      id: 'boq_steel',
      category: 'Steel',
      description: isScheduleDriven
        ? `Fe500D TMT reinforcement steel (Schedule-driven IS 2502 BBS across ${schedules.length} mark(s); range ${lowMT}–${highMT} MT)`
        : `Fe500D TMT reinforcement steel (component-weighted from measured concrete; range ${lowMT}–${highMT} MT)`,
      quantity: expectedMT,
      unit: 'MT',
      rate: steelRate,
      total: round(expectedMT * steelRate, 2),
      confidence: steelConfidence,
      reasoning: isScheduleDriven
        ? `Calculated from structural schedule bars (${schedules.map((s) => s.mark).join(', ')}) and measured CAD spans/heights.`
        : `Calculated per structural element type from measured concrete: Footings (~55 kg/m³), Columns (~135 kg/m³), Beams (~115 kg/m³), Slabs (~75 kg/m³).`,
      dataSource: isScheduleDriven ? 'measured' : 'rule-of-thumb',
      uncertainty,
      wasteFactor: steelWaste,
      quantityWithWaste: round(expectedMT * (1 + steelWaste), 2),
      linkedPolygonIds: concreteLinkedPolys,
      linkedCircleIds: concreteLinkedCircles,
      linkedLineIds: concreteLinkedLines,
      rateSource: rateCard.name,
    });
  }

  // ============================================================
  // 4. BRICKWORK & PLASTER (with Door/Window Opening Deductions)
  // ============================================================
  const wallSteps: DerivationStep[] = [];
  const wallPolyIds: string[] = [];
  const wallLineIds: string[] = [];
  let grossWallAreaPerFloor = 0;

  // Polygon walls
  wallPolygons.forEach((wp, idx) => {
    const dims = getOrientedDimensions(wp.points, scale);
    const lenM = Math.max(dims.longSideM, wp.perimeter * scale * 0.45);
    const clearWallH = Math.max(2.0, floorHeight - 0.3);
    const area = lenM * clearWallH;
    grossWallAreaPerFloor += area;
    wallPolyIds.push(wp.id);
    wallSteps.push({
      description: `Wall Polygon ${idx + 1} (${wp.layer})`,
      formula: `Len(${lenM.toFixed(2)}m) × ClearHt(${clearWallH.toFixed(2)}m)`,
      inputs: { lenM, clearWallH },
      result: round(area, 2),
      unit: 'm²',
      sourceRef: wp.id,
    });
  });

  // Reconstructed line walls (parallel pairs + centerlines)
  reconstructedWalls.forEach((rw, idx) => {
    const clearWallH = Math.max(2.0, floorHeight - 0.3);
    const area = rw.lengthM * clearWallH;
    grossWallAreaPerFloor += area;
    wallLineIds.push(...rw.linkedLineIds);
    wallSteps.push({
      description: `Wall ${idx + 1} (${rw.method === 'parallel-pair' ? 'double-line paired' : 'centerline'}, ${(rw.thicknessM * 1000).toFixed(0)}mm)`,
      formula: `Len(${rw.lengthM.toFixed(2)}m) × ClearHt(${clearWallH.toFixed(2)}m)`,
      inputs: { lenM: rw.lengthM, clearWallH, thicknessM: rw.thicknessM },
      result: round(area, 2),
      unit: 'm²',
      sourceRef: rw.linkedLineIds.join(', '),
    });
  });

  if (grossWallAreaPerFloor > 0) {
    // Deduct openings (doors / windows)
    let openingDeductionPerFloor = 0;
    if (openings.length > 0) {
      openings.forEach((op, idx) => {
        const dims = getOrientedDimensions(op.points, scale);
        const opWidth = dims.longSideM;
        const isWindow = /win/i.test(op.layer) || /win/i.test(op.sourceBlock || '');
        const opHeight = isWindow ? 1.2 : 2.1;
        const opArea = opWidth * opHeight;
        openingDeductionPerFloor += opArea;
        wallSteps.push({
          description: `Opening Deduction ${idx + 1} (${isWindow ? 'Window' : 'Door'})`,
          formula: `- ${opWidth.toFixed(2)}m × ${opHeight}m`,
          inputs: { opWidth, opHeight },
          result: -round(opArea, 2),
          unit: 'm²',
          sourceRef: op.id,
        });
      });
    } else {
      // Check text callouts for D1/W1 counts
      const doorTags = geometry.texts.filter((t) => /\bD\d*\b|DOOR/i.test(t.text)).length;
      const winTags = geometry.texts.filter((t) => /\bW\d*\b|WIN/i.test(t.text)).length;
      if (doorTags > 0 || winTags > 0) {
        openingDeductionPerFloor = doorTags * (0.9 * 2.1) + winTags * (1.5 * 1.2);
        wallSteps.push({
          description: `Opening Deduction from CAD tags (${doorTags} doors, ${winTags} windows)`,
          formula: `-(${doorTags}×1.89 + ${winTags}×1.80) m²`,
          inputs: { doorTags, winTags },
          result: -round(openingDeductionPerFloor, 2),
          unit: 'm²',
        });
      }
    }

    const netWallAreaPerFloor = Math.max(0, grossWallAreaPerFloor - openingDeductionPerFloor);
    const totalWallArea = round(netWallAreaPerFloor * floors, 2);
    const brickWaste = WASTE_FACTORS.Brickwork.factor;
    const brickRate = getRate(rateCard, 'Brickwork', patch?.masonryRateMultiplier ?? 1);

    boq.push({
      id: 'boq_brickwork',
      category: 'Brickwork',
      description: `${(defaultWallThickness * 1000).toFixed(0)}mm masonry walls across ${floors} floor(s)${openingDeductionPerFloor > 0 ? ' (openings deducted)' : ' (no opening layer detected — verify deductions)'}`,
      quantity: totalWallArea,
      unit: 'm²',
      rate: brickRate,
      total: round(totalWallArea * brickRate, 2),
      confidence: openingDeductionPerFloor > 0 ? 82 : 70,
      reasoning: `Gross wall area ${round(grossWallAreaPerFloor * floors, 2)} m² minus ${round(openingDeductionPerFloor * floors, 2)} m² openings across ${floors} floor(s).`,
      dataSource: 'measured',
      derivation: {
        steps: wallSteps,
        finalQuantity: totalWallArea,
        finalUnit: 'm²',
        method: 'geometric-measured',
        confidenceBasis:
          openingDeductionPerFloor > 0
            ? 'Measured wall geometry with opening deductions applied.'
            : 'Measured wall lengths; door/window openings not detected in CAD layers.',
      },
      wasteFactor: brickWaste,
      quantityWithWaste: round(totalWallArea * (1 + brickWaste), 2),
      linkedPolygonIds: wallPolyIds,
      linkedLineIds: wallLineIds,
      rateSource: rateCard.name,
    });

    // Plaster (both wall faces + ceiling soffit)
    const plasterArea = round((netWallAreaPerFloor * 2 + totalSlabAreaPerFloorM2) * floors, 2);
    const plasterWaste = WASTE_FACTORS.Plaster.factor;
    const plasterRate = getRate(rateCard, 'Plaster');
    boq.push({
      id: 'boq_plaster',
      category: 'Plaster',
      description: `Internal & external cement plaster (both wall faces + ceiling soffits, ${floors}F)`,
      quantity: plasterArea,
      unit: 'm²',
      rate: plasterRate,
      total: round(plasterArea * plasterRate, 2),
      confidence: 78,
      reasoning: `2 × Net Masonry (${totalWallArea} m²) + Slab Soffit (${round(totalSlabAreaPerFloorM2 * floors, 2)} m²).`,
      dataSource: 'measured',
      derivation: {
        steps: [
          {
            description: 'Both faces of net masonry walls',
            formula: `2 × ${totalWallArea} m²`,
            inputs: { totalWallArea },
            result: round(totalWallArea * 2, 2),
            unit: 'm²',
          },
          {
            description: 'Ceiling soffit plaster',
            formula: `${round(totalSlabAreaPerFloorM2, 2)} m² × ${floors}F`,
            inputs: { slabArea: totalSlabAreaPerFloorM2, floors },
            result: round(totalSlabAreaPerFloorM2 * floors, 2),
            unit: 'm²',
          },
        ],
        finalQuantity: plasterArea,
        finalUnit: 'm²',
        method: 'geometric-measured',
        confidenceBasis: 'Derived from measured masonry and slab soffit areas.',
      },
      wasteFactor: plasterWaste,
      quantityWithWaste: round(plasterArea * (1 + plasterWaste), 2),
      linkedPolygonIds: [...wallPolyIds, ...slabs.map((s) => s.id)],
      linkedLineIds: wallLineIds,
      rateSource: rateCard.name,
    });
  }

  // ============================================================
  // 5. FLOORING (from Slab / Room Areas)
  // ============================================================
  if (totalSlabAreaPerFloorM2 > 0) {
    const floorQty = round(totalSlabAreaPerFloorM2 * floors, 2);
    const floorWaste = WASTE_FACTORS.Flooring.factor;
    const floorRate = getRate(rateCard, 'Flooring');
    boq.push({
      id: 'boq_flooring',
      category: 'Flooring',
      description: `Flooring & screed finish across ${slabs.length} slab/room polygon(s) × ${floors} floor(s)`,
      quantity: floorQty,
      unit: 'm²',
      rate: floorRate,
      total: round(floorQty * floorRate, 2),
      confidence: 80,
      reasoning: `Measured from ${slabs.length} enclosed slab/room polygons scaled across ${floors} floor(s).`,
      dataSource: 'measured',
      derivation: {
        steps: slabs.map((s, idx) => ({
          description: `Floor Zone ${idx + 1} (${s.layer}) × ${floors}F`,
          formula: `${(s.area * scale * scale).toFixed(2)} m² × ${floors}F`,
          inputs: { areaM2: s.area * scale * scale, floors },
          result: round(s.area * scale * scale * floors, 2),
          unit: 'm²',
          sourceRef: s.id,
        })),
        finalQuantity: floorQty,
        finalUnit: 'm²',
        method: 'geometric-measured',
        confidenceBasis: 'Measured from enclosed slab/room polygons.',
      },
      wasteFactor: floorWaste,
      quantityWithWaste: round(floorQty * (1 + floorWaste), 2),
      linkedPolygonIds: slabs.map((s) => s.id),
      rateSource: rateCard.name,
    });
  }

  // ============================================================
  // 6. DETERMINISTIC DESIGN ERROR & CONSISTENCY CHECKS
  // ============================================================
  const parsedSchedulesAll = mergeSchedules(parseStructuralSchedulesFromTexts(geometry.texts), config.schedules);
  const errors = detectDesignErrors(geometry, classifiedPolygons, reconstructedWalls, scale, parsedSchedulesAll);
  const totalCost = round(boq.reduce((sum, item) => sum + item.total, 0), 2);

  return {
    boq,
    steelDetails,
    schedules: parsedSchedulesAll,
    errors,
    classifiedPolygons,
    classifiedCircles,
    reconstructedWalls,
    totalCost,
  };
}

export function detectDesignErrors(
  geometry: ExtractedGeometry,
  classifiedPolygons: (ExtractedPolygon & { classification: ElementClassification; tag?: string })[],
  reconstructedWalls: ReconstructedWall[],
  scaleToMeters: number,
  schedules: StructuralScheduleEntry[] = [],
): DesignError[] {
  const errors: DesignError[] = [];
  const bb = geometry.stats.boundingBox;
  const widthM = (bb.maxX - bb.minX) * scaleToMeters;
  const heightM = (bb.maxY - bb.minY) * scaleToMeters;

  // 1. Scale / unit anomaly
  if (geometry.stats.totalEntities > 0 && (Math.max(widthM, heightM) < 1.5 || Math.max(widthM, heightM) > 800)) {
    errors.push({
      id: 'err_scale_anomaly',
      severity: 'Critical',
      location: 'Global CAD Coordinates',
      issue: `Scaled drawing footprint (${widthM.toFixed(2)}m × ${heightM.toFixed(2)}m) looks unrealistic for building scale.`,
      recommendation: `Current unit is "${geometry.detectedUnit}" (${geometry.unitSource}). Verify and override the CAD drawing unit (mm/m/ft/inch) in the Drawing Scale review panel.`,
      detectedBy: 'geometric-check',
    });
  }

  if (geometry.unitSource === 'heuristic' && (geometry.unitConfidence ?? 0) < 85) {
    errors.push({
      id: 'err_unit_unconfirmed',
      severity: 'Warning',
      location: 'CAD Header ($INSUNITS)',
      issue: `Drawing has no explicit DXF $INSUNITS header; guessed "${geometry.detectedUnit}" (${geometry.unitConfidence}% confidence).`,
      recommendation: 'Confirm drawing units in the Scale & Layer panel before issuing tender quantities.',
      detectedBy: 'geometric-check',
    });
  }

  // 2. Duplicate / overlapping polygons (double-counting risk)
  const structuralPolys = classifiedPolygons.filter((p) => p.classification !== 'ignore' && p.classification !== 'unknown');
  for (let i = 0; i < structuralPolys.length; i++) {
    for (let j = i + 1; j < structuralPolys.length; j++) {
      const a = structuralPolys[i];
      const b = structuralPolys[j];
      if (a.classification !== b.classification) continue;
      const distM = distanceBetween(a.centroid, b.centroid) * scaleToMeters;
      const areaDiffRatio = Math.abs(a.area - b.area) / Math.max(a.area, b.area, 1e-6);
      if (distM < 0.05 && areaDiffRatio < 0.05) {
        errors.push({
          id: `err_overlap_${a.id}_${b.id}`,
          severity: 'Critical',
          location: `Layer ${a.layer} (${a.id} & ${b.id})`,
          issue: `Duplicate overlapping ${a.classification} polygons detected at the exact same location.`,
          recommendation: 'Remove duplicate CAD geometry or set one entity to "Ignore" on the CAD canvas to prevent double-counting.',
          detectedBy: 'geometric-check',
          linkedEntityIds: [a.id, b.id],
        });
        break;
      }
    }
  }

  // 3. Minimum column dimension check (IS 456 / IS 13920)
  const columns = classifiedPolygons.filter((p) => p.classification === 'column');
  columns.forEach((col) => {
    const dims = getOrientedDimensions(col.points, scaleToMeters);
    if (dims.shortSideM > 0 && dims.shortSideM < 0.2) {
      errors.push({
        id: `err_col_dim_${col.id}`,
        severity: 'Critical',
        location: `Column ${col.id} (Layer: ${col.layer})`,
        issue: `Column minimum width is ${(dims.shortSideM * 1000).toFixed(0)}mm (< 200mm IS 456 minimum / < 300mm IS 13920 seismic minimum).`,
        recommendation: 'Verify whether this element is a column or stiffener/mullion, or widen section to at least 230mm–300mm.',
        detectedBy: 'code-compliance',
        linkedEntityIds: [col.id],
      });
    }
  });

  // 4. Long unsupported beam / wall span (> 6.5m)
  const beams = classifiedPolygons.filter((p) => p.classification === 'beam');
  beams.forEach((beam) => {
    const dims = getOrientedDimensions(beam.points, scaleToMeters);
    if (dims.longSideM > 6.5) {
      errors.push({
        id: `err_beam_span_${beam.id}`,
        severity: 'Warning',
        location: `Beam ${beam.id} (Layer: ${beam.layer})`,
        issue: `Long beam span detected (${dims.longSideM.toFixed(2)}m > 6.5m).`,
        recommendation: 'Verify beam depth against IS 456 L/d deflection criteria (typically L/12–L/15 for simply supported / continuous spans) and check deflection steel.',
        detectedBy: 'code-compliance',
        linkedEntityIds: [beam.id],
      });
    }
  });

  // 5. Missing structural elements consistency
  const footings = classifiedPolygons.filter((p) => p.classification === 'footing');
  const walls = classifiedPolygons.filter((p) => p.classification === 'wall');
  const openings = classifiedPolygons.filter((p) => p.classification === 'opening');

  if (columns.length > 0 && footings.length === 0) {
    errors.push({
      id: 'err_no_footings',
      severity: 'Warning',
      location: 'Foundation Layer',
      issue: `${columns.length} columns detected, but 0 foundation/footing polygons found in this file.`,
      recommendation: 'Upload the Foundation Plan DXF or review Excavation/PCC items (currently estimated using assumed column pad offsets).',
      detectedBy: 'geometric-check',
    });
  }

  if ((walls.length > 0 || reconstructedWalls.length > 0) && openings.length === 0) {
    errors.push({
      id: 'err_no_openings',
      severity: 'Info',
      location: 'Architectural Openings',
      issue: 'Walls detected without a dedicated Door/Window openings layer.',
      recommendation: 'Ensure openings are deducted or verify whether wall lines already break at door/window jambs.',
      detectedBy: 'geometric-check',
    });
  }

  // 6. Plan-vs-Schedule & IS 456 Reinforcement Compliance Checks
  schedules.forEach((sch) => {
    if (sch.elementType === 'Column') {
      if (sch.mainBarDiaMm && sch.mainBarDiaMm < 12) {
        errors.push({
          id: `err_sch_col_dia_${sch.mark}`,
          severity: 'Critical',
          location: `Column Schedule ${sch.mark}`,
          issue: `Main longitudinal bar diameter ${sch.mainBarDiaMm}mm is below IS 456 Cl. 26.5.3.1 minimum (12mm).`,
          recommendation: 'Upgrade longitudinal reinforcement in column schedule to at least 12mm bars.',
          detectedBy: 'code-compliance',
        });
      }
      if (sch.mainBarCount && sch.mainBarCount < 4) {
        errors.push({
          id: `err_sch_col_cnt_${sch.mark}`,
          severity: 'Critical',
          location: `Column Schedule ${sch.mark}`,
          issue: `Rectangular column specifies ${sch.mainBarCount} longitudinal bars (< 4 bars minimum per IS 456).`,
          recommendation: 'Provide at least 4 longitudinal bars in rectangular columns (6 for circular).',
          detectedBy: 'code-compliance',
        });
      }
    }

    if (sch.spacingMm && sch.spacingMm > 300) {
      errors.push({
        id: `err_sch_spacing_${sch.mark}`,
        severity: 'Warning',
        location: `Schedule ${sch.mark}`,
        issue: `Reinforcement/tie spacing ${sch.spacingMm}mm exceeds standard 300mm maximum limit.`,
        recommendation: 'Reduce tie/mesh spacing to <= 300mm (or <= least lateral dimension for columns).',
        detectedBy: 'code-compliance',
      });
    }
  });

  // Cross-check CAD tagged polygons vs schedule section sizes
  classifiedPolygons.forEach((poly) => {
    if (!poly.tag) return;
    const tagMatch = poly.tag.match(/\b([CFBS]\d+|PB\d+)\b/i);
    if (!tagMatch) return;
    const mark = tagMatch[1].toUpperCase();
    const sched = schedules.find((s) => s.mark.toUpperCase() === mark);
    if (!sched || !sched.widthMm || !sched.depthMm) return;

    const dims = getOrientedDimensions(poly.points, scaleToMeters);
    const cadShortMm = Math.round(dims.shortSideM * 1000);
    const cadLongMm = Math.round(dims.longSideM * 1000);
    const schedShortMm = Math.min(sched.widthMm, sched.depthMm);
    const schedLongMm = Math.max(sched.widthMm, sched.depthMm);

    if (Math.abs(cadShortMm - schedShortMm) > 35 || Math.abs(cadLongMm - schedLongMm) > 35) {
      errors.push({
        id: `err_plan_vs_sched_${poly.id}_${mark}`,
        severity: 'Warning',
        location: `${poly.id} (${mark} on Layer ${poly.layer})`,
        issue: `Plan-vs-Schedule dimension mismatch: CAD polygon is ${cadShortMm}×${cadLongMm}mm vs schedule ${mark} (${schedShortMm}×${schedLongMm}mm).`,
        recommendation: 'Reconcile structural plan geometry with the structural schedule before concreting.',
        detectedBy: 'code-compliance',
        linkedEntityIds: [poly.id],
      });
    }
  });

  return errors;
}

// ============================================================
// MATERIAL PROCUREMENT & MIX-DESIGN CALCULATOR
// ============================================================

const CONCRETE_MIX_COEFFS: Record<
  ConcreteGrade,
  { ratioLabel: string; cementBagsPerM3: number; sandM3PerM3: number; aggM3PerM3: number }
> = {
  // Dry volume factor = 1.54, 1 bag 50kg cement = 0.035 m³
  M15: { ratioLabel: '1:2:4 (Nominal PCC)', cementBagsPerM3: 6.29, sandM3PerM3: 0.44, aggM3PerM3: 0.88 },
  M20: { ratioLabel: '1:1.5:3 (IS Nominal)', cementBagsPerM3: 8.0, sandM3PerM3: 0.42, aggM3PerM3: 0.84 },
  M25: { ratioLabel: '1:1:2 (Nominal/Design)', cementBagsPerM3: 11.0, sandM3PerM3: 0.39, aggM3PerM3: 0.77 },
  M30: { ratioLabel: 'Design Mix (~410 kg/m³)', cementBagsPerM3: 8.2, sandM3PerM3: 0.43, aggM3PerM3: 0.86 },
};

export function calculateMaterialProcurement(params: {
  boq: BOQItem[];
  steelDetails: SteelDetail[];
  concreteGrade?: ConcreteGrade;
  masonryType?: MasonryType;
  wallThicknessM?: number;
}): ProcurementSchedule {
  const concreteGrade: ConcreteGrade = params.concreteGrade || 'M25';
  const masonryType: MasonryType = params.masonryType || 'clay-brick';
  const wallThkM = params.wallThicknessM || 0.23;

  const qtyOf = (cat: string) =>
    params.boq.filter((b) => b.category === cat).reduce((s, b) => s + b.quantity, 0);

  const pccM3 = qtyOf('PCC');
  const rccM3 = qtyOf('Concrete');
  const brickworkM2 = qtyOf('Brickwork');
  const plasterM2 = qtyOf('Plaster');
  const formworkM2 = qtyOf('Formwork');
  const flooringM2 = qtyOf('Flooring');
  const steelMT = qtyOf('Steel');

  const mix = CONCRETE_MIX_COEFFS[concreteGrade];
  const pccMix = CONCRETE_MIX_COEFFS.M15;

  // Masonry volume & mortar (CM 1:6 -> 0.25 m³ dry mortar per m³ brickwork; 1 bag cement = 0.035 m³)
  const masonryM3 = brickworkM2 * wallThkM;
  const masonryMortarDryM3 = masonryType === 'clay-brick' ? masonryM3 * 0.25 : 0;
  const masonryCementBags = masonryMortarDryM3 > 0 ? (masonryMortarDryM3 * (1 / 7)) / 0.035 : 0;
  const masonrySandM3 = masonryMortarDryM3 * (6 / 7);

  // Plaster mortar (avg 15mm + irregularity -> 0.022 m³ dry mortar per m² in CM 1:4)
  const plasterDryM3 = plasterM2 * 0.022;
  const plasterCementBags = (plasterDryM3 * (1 / 5)) / 0.035;
  const plasterSandM3 = plasterDryM3 * (4 / 5);

  const totalCementNet = pccM3 * pccMix.cementBagsPerM3 + rccM3 * mix.cementBagsPerM3 + masonryCementBags + plasterCementBags;
  const totalSandNet = pccM3 * pccMix.sandM3PerM3 + rccM3 * mix.sandM3PerM3 + masonrySandM3 + plasterSandM3;
  const totalAggNet = pccM3 * pccMix.aggM3PerM3 + rccM3 * mix.aggM3PerM3;

  const materials: ProcurementMaterialItem[] = [];

  if (totalCementNet > 0) {
    materials.push({
      id: 'mat_cement',
      material: 'OPC 53 / PPC Cement',
      specification: `50 kg Bags • ${concreteGrade} (${mix.ratioLabel}) + CM 1:6/1:4`,
      netQuantity: round(totalCementNet, 0),
      orderQuantity: Math.ceil(totalCementNet * 1.03),
      wastePercent: 3,
      unit: 'Bags',
      altDisplay: `${round((Math.ceil(totalCementNet * 1.03) * 50) / 1000, 2)} MT`,
      formula: `PCC(${round(pccM3, 1)}×${pccMix.cementBagsPerM3}) + RCC(${round(rccM3, 1)}×${mix.cementBagsPerM3}) + Masonry/Plaster`,
      sourceCategories: ['PCC', 'Concrete', 'Brickwork', 'Plaster'],
    });
  }

  if (totalSandNet > 0) {
    const orderSand = round(totalSandNet * 1.05, 2);
    materials.push({
      id: 'mat_sand',
      material: 'River Sand / M-Sand (Zone II)',
      specification: 'Fine aggregate for concrete, masonry & plaster',
      netQuantity: round(totalSandNet, 2),
      orderQuantity: orderSand,
      wastePercent: 5,
      unit: 'm³',
      altDisplay: `${round(orderSand * 35.3147, 0)} cft (${round(orderSand / 2.8317, 1)} brass)`,
      formula: `PCC(${round(pccM3, 1)}×${pccMix.sandM3PerM3}) + RCC(${round(rccM3, 1)}×${mix.sandM3PerM3}) + Mortar(${round(masonrySandM3 + plasterSandM3, 1)})`,
      sourceCategories: ['PCC', 'Concrete', 'Brickwork', 'Plaster'],
    });
  }

  if (totalAggNet > 0) {
    const orderAgg = round(totalAggNet * 1.05, 2);
    materials.push({
      id: 'mat_agg',
      material: 'Crushed Stone Aggregate (20mm/10mm)',
      specification: 'Coarse aggregate graded per IS 383',
      netQuantity: round(totalAggNet, 2),
      orderQuantity: orderAgg,
      wastePercent: 5,
      unit: 'm³',
      altDisplay: `${round(orderAgg * 35.3147, 0)} cft (${round(orderAgg / 2.8317, 1)} brass)`,
      formula: `PCC(${round(pccM3, 1)}×${pccMix.aggM3PerM3}) + RCC(${round(rccM3, 1)}×${mix.aggM3PerM3})`,
      sourceCategories: ['PCC', 'Concrete'],
    });
  }

  if (brickworkM2 > 0) {
    if (masonryType === 'clay-brick') {
      const netBricks = Math.round(masonryM3 * 500);
      materials.push({
        id: 'mat_bricks',
        material: 'Modular Clay Bricks (190×90×90mm)',
        specification: `500 bricks/m³ across ${round(masonryM3, 1)} m³ masonry`,
        netQuantity: netBricks,
        orderQuantity: Math.ceil(netBricks * 1.05),
        wastePercent: 5,
        unit: 'Nos',
        formula: `${round(brickworkM2, 1)} m² × ${wallThkM}m × 500 bricks/m³`,
        sourceCategories: ['Brickwork'],
      });
    } else {
      const netBlocks = Math.round(brickworkM2 * 8.33);
      materials.push({
        id: 'mat_aac',
        material: 'AAC Lightweight Blocks (600×200mm)',
        specification: `8.33 blocks/m² wall area + thin-bed adhesive`,
        netQuantity: netBlocks,
        orderQuantity: Math.ceil(netBlocks * 1.04),
        wastePercent: 4,
        unit: 'Blocks',
        altDisplay: `+ ${Math.ceil(brickworkM2 * 4)} kg Polymer Adhesive`,
        formula: `${round(brickworkM2, 1)} m² × 8.33 blocks/m²`,
        sourceCategories: ['Brickwork'],
      });
    }
  }

  // Rebar grouped by diameter from SteelDetail[]
  const diaMap = new Map<number, { wtMT: number; lenM: number }>();
  params.steelDetails.forEach((bar) => {
    const cur = diaMap.get(bar.diameter) || { wtMT: 0, lenM: 0 };
    cur.wtMT += bar.totalWeight;
    cur.lenM += bar.cuttingLengthM ?? (bar.totalWeight * 1000) / ((bar.diameter * bar.diameter) / 162.2);
    diaMap.set(bar.diameter, cur);
  });

  // Scale diameter weights proportionally if Steel BOQ differs from BBS sum (e.g. manual overrides)
  const bbsSumMT = Array.from(diaMap.values()).reduce((s, v) => s + v.wtMT, 0);
  const scaleFactor = bbsSumMT > 0 && steelMT > 0 ? steelMT / bbsSumMT : 1;

  const rebarByDiameter: RebarDiameterSummary[] = Array.from(diaMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([dia, val]) => {
      const weightMT = round(val.wtMT * scaleFactor * 1.05, 2); // +5% rolling/lap procurement margin
      const weightKg = round(weightMT * 1000, 0);
      return {
        diameterMm: dia,
        weightMT,
        weightKg,
        lengthM: round(val.lenM * scaleFactor * 1.05, 1),
        bundlesApprox: Math.ceil(weightKg / 50),
      };
    });

  // Labor Man-Days Estimate (CPWD norms)
  const labor: LaborEstimateItem[] = [];
  const totalConcrete = pccM3 + rccM3;
  if (totalConcrete > 0) {
    labor.push({
      trade: 'Concreting Crew (Mason + Helpers)',
      manDays: Math.ceil(totalConcrete * 0.85),
      basis: `${round(totalConcrete, 1)} m³ PCC/RCC × 0.85 man-days/m³`,
    });
  }
  if (formworkM2 > 0) {
    labor.push({
      trade: 'Shuttering Carpenters & Fitters',
      manDays: Math.ceil(formworkM2 * 0.35),
      basis: `${round(formworkM2, 1)} m² shuttering × 0.35 man-days/m²`,
    });
  }
  if (steelMT > 0) {
    labor.push({
      trade: 'Bar Benders & Steel Fixers',
      manDays: Math.ceil(steelMT * 12),
      basis: `${round(steelMT, 2)} MT Fe500D × 12 man-days/MT`,
    });
  }
  if (brickworkM2 + plasterM2 > 0) {
    labor.push({
      trade: 'Masonry & Plastering Masons',
      manDays: Math.ceil(brickworkM2 * 0.45 + plasterM2 * 0.18),
      basis: `Masonry (${round(brickworkM2, 1)} m² × 0.45) + Plaster (${round(plasterM2, 1)} m² × 0.18)`,
    });
  }
  if (flooringM2 > 0) {
    labor.push({
      trade: 'Tile & Flooring Setters',
      manDays: Math.ceil(flooringM2 * 0.22),
      basis: `${round(flooringM2, 1)} m² flooring × 0.22 man-days/m²`,
    });
  }

  return {
    concreteGrade,
    masonryType,
    materials,
    rebarByDiameter,
    labor,
    totalConcreteM3: round(totalConcrete, 2),
    totalSteelMT: round(steelMT, 2),
  };
}

// ============================================================
// DETERMINISTIC WHAT-IF SIMULATOR & REVISION DIFF
// ============================================================

export function applyWhatIfPatch(
  geometry: ExtractedGeometry | undefined,
  baseConfig: TakeoffConfig,
  patch: WhatIfPatch,
  currentBoq: BOQItem[],
): SimulationResult {
  // If we have real CAD geometry, re-run the entire deterministic engine!
  if (geometry && (geometry.polygons.length > 0 || geometry.lines.length > 0 || geometry.circles.length > 0)) {
    const before = generateFullTakeoff(geometry, baseConfig);
    const after = generateFullTakeoff(geometry, { ...baseConfig, patch });

    const beforeMap = new Map(before.boq.map((b) => [b.category, b]));
    const afterMap = new Map(after.boq.map((a) => [a.category, a]));
    const allCategories = Array.from(new Set([...beforeMap.keys(), ...afterMap.keys()]));

    const deltaQuantities: Record<string, number> = {};
    const deltaItems: SimulationResult['deltaItems'] = [];

    allCategories.forEach((cat) => {
      const b = beforeMap.get(cat);
      const a = afterMap.get(cat);
      const bQty = b?.quantity ?? 0;
      const aQty = a?.quantity ?? 0;
      const dQty = round(aQty - bQty, 2);
      const dCost = round((a?.total ?? 0) - (b?.total ?? 0), 2);
      if (Math.abs(dQty) > 0.001 || Math.abs(dCost) > 0.01) {
        deltaQuantities[cat] = dQty;
        deltaItems.push({
          category: cat,
          unit: a?.unit || b?.unit || '',
          beforeQty: bQty,
          afterQty: aQty,
          deltaQty: dQty,
          deltaCost: dCost,
        });
      }
    });

    const deltaCost = round(after.totalCost - before.totalCost, 2);
    return {
      deltaCost,
      beforeTotal: before.totalCost,
      afterTotal: after.totalCost,
      deltaQuantities,
      deltaItems,
      impactSummary:
        patch.summary ||
        `Deterministic CAD recalculation: Total cost shifts by ${deltaCost >= 0 ? '+' : ''}${deltaCost.toLocaleString()} across ${deltaItems.length} trade item(s).`,
      method: 'deterministic',
      appliedPatch: patch,
    };
  }

  // Fallback when project has no CAD geometry yet (operates proportionally on current BOQ)
  const beforeTotal = currentBoq.reduce((s, i) => s + i.total, 0);
  let afterTotal = 0;
  const deltaQuantities: Record<string, number> = {};
  const deltaItems: NonNullable<SimulationResult['deltaItems']> = [];

  currentBoq.forEach((item) => {
    let mult = 1;
    if (patch.floors && baseConfig.floors > 0 && item.category !== 'Excavation' && item.category !== 'PCC') {
      mult *= patch.floors / baseConfig.floors;
    }
    if (patch.floorHeightM && baseConfig.floorHeight && ['Concrete', 'Formwork', 'Brickwork', 'Plaster', 'Steel'].includes(item.category)) {
      mult *= patch.floorHeightM / baseConfig.floorHeight;
    }
    if (patch.slabThicknessM && baseConfig.slabThickness && item.category === 'Concrete') {
      mult *= 0.4 + 0.6 * (patch.slabThicknessM / baseConfig.slabThickness);
    }
    if (patch.steelKgPerM3Multiplier && item.category === 'Steel') {
      mult *= patch.steelKgPerM3Multiplier;
    }
    const rateMult =
      item.category === 'Concrete'
        ? patch.concreteRateMultiplier ?? 1
        : item.category === 'Steel'
          ? patch.steelRateMultiplier ?? 1
          : item.category === 'Brickwork'
            ? patch.masonryRateMultiplier ?? 1
            : 1;

    const afterQty = round(item.quantity * mult, 2);
    const afterCost = round(afterQty * item.rate * rateMult, 2);
    afterTotal += afterCost;
    const dQty = round(afterQty - item.quantity, 2);
    const dCost = round(afterCost - item.total, 2);
    if (Math.abs(dQty) > 0.001 || Math.abs(dCost) > 0.01) {
      deltaQuantities[item.category] = dQty;
      deltaItems.push({
        category: item.category,
        unit: item.unit,
        beforeQty: item.quantity,
        afterQty,
        deltaQty: dQty,
        deltaCost: dCost,
      });
    }
  });

  return {
    deltaCost: round(afterTotal - beforeTotal, 2),
    beforeTotal: round(beforeTotal, 2),
    afterTotal: round(afterTotal, 2),
    deltaQuantities,
    deltaItems,
    impactSummary: `${patch.summary} (Scaled against current BOQ; upload a DXF/PDF CAD file for element-level geometry recalculation.)`,
    method: 'deterministic',
    appliedPatch: patch,
  };
}

function polygonBoxInMeters(poly: ExtractedPolygon, scale: number) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of poly.points) {
    const x = pt.x * scale;
    const y = pt.y * scale;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY, area: Math.max((maxX - minX) * (maxY - minY), 1e-6) };
}

function boxOverlapRatioM(
  a: ReturnType<typeof polygonBoxInMeters>,
  b: ReturnType<typeof polygonBoxInMeters>,
): number {
  const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  if (ix <= 0 || iy <= 0) return 0;
  return (ix * iy) / Math.min(a.area, b.area);
}

export function diffRevisions(fromRev: ProjectRevision, toRev: ProjectRevision): RevisionDiffSummary {
  const fromMap = new Map(fromRev.boq.map((i) => [i.category, i]));
  const toMap = new Map(toRev.boq.map((i) => [i.category, i]));
  const categories = Array.from(new Set([...fromMap.keys(), ...toMap.keys()]));

  const categoryDeltas = categories.map((cat) => {
    const a = fromMap.get(cat);
    const b = toMap.get(cat);
    const fromQty = a?.quantity ?? 0;
    const toQty = b?.quantity ?? 0;
    const fromCost = a?.total ?? 0;
    const toCost = b?.total ?? 0;
    return {
      category: cat,
      unit: b?.unit || a?.unit || '',
      fromQty,
      toQty,
      deltaQty: round(toQty - fromQty, 2),
      fromCost,
      toCost,
      deltaCost: round(toCost - fromCost, 2),
    };
  });

  const fromLayers = new Set(fromRev.geometry?.layers || []);
  const toLayers = new Set(toRev.geometry?.layers || []);

  // Spatial + layer matching for Rev 1 vs Rev 2 visual overlay diff
  const fromPolys = (fromRev.geometry?.polygons || []).filter((p) => p.points.length >= 3 && p.area > 1e-6);
  const toPolys = (toRev.geometry?.polygons || []).filter((p) => p.points.length >= 3 && p.area > 1e-6);
  const fromScale = fromRev.geometry?.scaleToMeters || 1;
  const toScale = toRev.geometry?.scaleToMeters || 1;

  const fromBoxes = fromPolys.map((p) => polygonBoxInMeters(p, fromScale));
  const toBoxes = toPolys.map((p) => polygonBoxInMeters(p, toScale));

  const matchedFromIdx = new Set<number>();
  const addedPolygonIds: string[] = [];
  const modifiedPolygonIds: string[] = [];
  const unchangedPolygonIds: string[] = [];

  for (let ti = 0; ti < toPolys.length; ti++) {
    const tp = toPolys[ti];
    const tpCxM = tp.centroid.x * toScale;
    const tpCyM = tp.centroid.y * toScale;
    const tpAreaM2 = tp.area * toScale * toScale;

    let bestFi = -1;
    let bestScore = Infinity;

    for (let fi = 0; fi < fromPolys.length; fi++) {
      if (matchedFromIdx.has(fi)) continue;
      const fp = fromPolys[fi];
      const sameLayer = fp.layer === tp.layer;
      const distM = Math.hypot(tpCxM - fp.centroid.x * fromScale, tpCyM - fp.centroid.y * fromScale);
      const overlap = sameLayer ? boxOverlapRatioM(fromBoxes[fi], toBoxes[ti]) : 0;

      if (distM <= 0.25 || (sameLayer && overlap >= 0.45)) {
        const layerPenalty = sameLayer ? 0 : 0.2;
        const score = distM + layerPenalty - overlap * 0.1;
        if (score < bestScore) {
          bestScore = score;
          bestFi = fi;
        }
      }
    }

    if (bestFi === -1) {
      addedPolygonIds.push(tp.id);
    } else {
      matchedFromIdx.add(bestFi);
      const fp = fromPolys[bestFi];
      const fpAreaM2 = fp.area * fromScale * fromScale;
      const relAreaDiff = Math.abs(tpAreaM2 - fpAreaM2) / Math.max(fpAreaM2, tpAreaM2, 1e-6);
      if (relAreaDiff > 0.02 || fp.layer !== tp.layer) {
        modifiedPolygonIds.push(tp.id);
      } else {
        unchangedPolygonIds.push(tp.id);
      }
    }
  }

  // Convert unmatched Rev 1 polygons into Rev 2 coordinate units for direct overlay rendering
  const coordFactor = toScale > 0 ? fromScale / toScale : 1;
  const removedPolygons: ExtractedPolygon[] = fromPolys
    .filter((_, fi) => !matchedFromIdx.has(fi))
    .map((fp) =>
      Math.abs(coordFactor - 1) < 1e-5
        ? fp
        : {
            ...fp,
            points: fp.points.map((pt) => ({ x: pt.x * coordFactor, y: pt.y * coordFactor })),
            centroid: { x: fp.centroid.x * coordFactor, y: fp.centroid.y * coordFactor },
            area: fp.area * coordFactor * coordFactor,
            perimeter: fp.perimeter * coordFactor,
          },
    );

  return {
    fromVersion: fromRev.versionLabel,
    toVersion: toRev.versionLabel,
    deltaTotalCost: round(toRev.totalCost - fromRev.totalCost, 2),
    categoryDeltas,
    geometryChanges: {
      polygonsDelta: (toRev.geometry?.stats.totalPolygons ?? 0) - (fromRev.geometry?.stats.totalPolygons ?? 0),
      linesDelta: (toRev.geometry?.stats.totalLines ?? 0) - (fromRev.geometry?.stats.totalLines ?? 0),
      circlesDelta: (toRev.geometry?.stats.totalCircles ?? 0) - (fromRev.geometry?.stats.totalCircles ?? 0),
      addedLayers: Array.from(toLayers).filter((l) => !fromLayers.has(l)),
      removedLayers: Array.from(fromLayers).filter((l) => !toLayers.has(l)),
    },
    visualDiff: {
      addedPolygonIds,
      modifiedPolygonIds,
      unchangedPolygonIds,
      removedPolygons,
    },
  };
}

// ============================================================
// COMMERCIAL QUOTATION, MARKUPS, GST & UNIT-AREA BENCHMARK
// ============================================================

export const SQM_TO_SQFT = 10.7639104;

export const DEFAULT_PAYMENT_MILESTONES: PaymentMilestone[] = [
  { id: 'ms_1', label: 'Mobilization & Site Setup Advance', percent: 15, stageNote: 'On contract signing' },
  { id: 'ms_2', label: 'Substructure & Plinth Completion', percent: 20, stageNote: 'Post footing & plinth beam pour' },
  { id: 'ms_3', label: 'Superstructure RCC Frame & Slabs', percent: 30, stageNote: 'Pro-rata per floor slab cast' },
  { id: 'ms_4', label: 'Brickwork, Plaster & MEP Rough-In', percent: 20, stageNote: 'Post internal/external plastering' },
  { id: 'ms_5', label: 'Flooring, Finishing & Final Handover', percent: 15, stageNote: 'Upon snag clearance' },
];

export const DEFAULT_COMMERCIAL_CONFIG: CommercialConfig = {
  overheadPct: 0,
  profitPct: 0,
  contingencyPct: 0,
  taxPct: 0,
};

export const STANDARD_CONTRACTOR_COMMERCIAL: CommercialConfig = {
  overheadPct: 5,
  profitPct: 10,
  contingencyPct: 3,
  taxPct: 18,
};

/**
 * Compute deterministic client tender quotation totals from direct BOQ cost,
 * contractor overhead, profit margin, contingency, GST/VAT tax, and built-up area.
 */
export function computeCommercialSummary(
  boq: BOQItem[],
  commercial?: Partial<CommercialConfig>,
  geometry?: ExtractedGeometry,
  floors = 1,
): CommercialSummary {
  const clampPct = (val: number | undefined) =>
    typeof val === 'number' && isFinite(val) && val >= 0 ? Math.min(val, 100) : 0;

  const overheadPct = clampPct(commercial?.overheadPct);
  const profitPct = clampPct(commercial?.profitPct);
  const contingencyPct = clampPct(commercial?.contingencyPct);
  const taxPct = clampPct(commercial?.taxPct);

  const directSubTotal = round(
    boq.reduce((sum, item) => sum + (Number.isFinite(item.total) ? item.total : 0), 0),
    2,
  );

  const overheadAmount = round(directSubTotal * (overheadPct / 100), 2);
  const profitAmount = round(directSubTotal * (profitPct / 100), 2);
  const contingencyAmount = round(directSubTotal * (contingencyPct / 100), 2);
  const preTaxTotal = round(directSubTotal + overheadAmount + profitAmount + contingencyAmount, 2);
  const taxAmount = round(preTaxTotal * (taxPct / 100), 2);
  const grandTotal = round(preTaxTotal + taxAmount, 2);

  let effectiveAreaSqM = 0;
  let areaSource: CommercialSummary['areaSource'] = 'unavailable';

  if (typeof commercial?.builtUpAreaSqM === 'number' && isFinite(commercial.builtUpAreaSqM) && commercial.builtUpAreaSqM > 0) {
    effectiveAreaSqM = round(commercial.builtUpAreaSqM, 2);
    areaSource = 'manual';
  } else if (geometry && geometry.polygons.length > 0) {
    const scale = geometry.scaleToMeters || 1;
    const slabAreaPerFloor = geometry.polygons.reduce((sum, poly) => {
      const info = classifyPolygon(poly, scale, { texts: geometry.texts });
      return info.type === 'slab' ? sum + poly.area * scale * scale : sum;
    }, 0);
    if (slabAreaPerFloor > 0) {
      effectiveAreaSqM = round(slabAreaPerFloor * Math.max(1, floors), 2);
      areaSource = 'cad-slab';
    }
  }

  if (effectiveAreaSqM <= 0) {
    const flooring = boq.find((b) => b.category.toLowerCase() === 'flooring' && b.quantity > 0);
    if (flooring) {
      effectiveAreaSqM = round(flooring.quantity, 2);
      areaSource = 'boq-flooring';
    }
  }

  const effectiveAreaSqFt = effectiveAreaSqM > 0 ? round(effectiveAreaSqM * SQM_TO_SQFT, 1) : 0;
  const costPerSqM = effectiveAreaSqM > 0 ? round(grandTotal / effectiveAreaSqM, 2) : 0;
  const costPerSqFt = effectiveAreaSqFt > 0 ? round(grandTotal / effectiveAreaSqFt, 2) : 0;

  return {
    directSubTotal,
    overheadPct,
    overheadAmount,
    profitPct,
    profitAmount,
    contingencyPct,
    contingencyAmount,
    preTaxTotal,
    taxPct,
    taxAmount,
    grandTotal,
    effectiveAreaSqM,
    effectiveAreaSqFt,
    areaSource,
    costPerSqM,
    costPerSqFt,
  };
}

// ============================================================
// MANUAL TRACE / MEASURE GEOMETRY APPEND
// ============================================================

export interface ManualTraceParams {
  mode: 'polygon' | 'polyline';
  points: Point2D[];
  classification: ElementClassification;
  metersPerPixel?: number;
  imageWidth?: number;
  imageHeight?: number;
}

const MANUAL_LAYER_BY_CLASS: Record<ElementClassification, string> = {
  column: 'MANUAL-COLUMN',
  footing: 'MANUAL-FOOTING',
  beam: 'MANUAL-BEAM',
  slab: 'MANUAL-SLAB',
  wall: 'A-WALL-MANUAL',
  opening: 'A-OPEN-MANUAL',
  ignore: 'MANUAL-IGNORE',
  unknown: 'MANUAL-SLAB',
};

/**
 * Append a user-traced closed polygon (slab/footing/column/wall/opening) or open
 * polyline (wall/beam) into ExtractedGeometry so the deterministic BOQ/BBS/audit
 * engine recalculates quantities immediately without calling an LLM.
 */
export function addManualTraceToGeometry(
  geometry: ExtractedGeometry | undefined,
  params: ManualTraceParams,
): ExtractedGeometry {
  const cleanPts = params.points.map((p) => ({ x: p.x, y: p.y }));
  const scaleToMeters =
    geometry && !(geometry.sourceFormat === 'image' && params.metersPerPixel && params.metersPerPixel > 0)
      ? geometry.scaleToMeters || 1
      : params.metersPerPixel && params.metersPerPixel > 0
        ? params.metersPerPixel
        : geometry?.scaleToMeters || 1;

  const isImageBased =
    geometry?.sourceFormat === 'image' ||
    (!geometry && Boolean(params.imageWidth && params.imageHeight));

  const base: ExtractedGeometry = geometry
    ? {
        ...geometry,
        polygons: [...geometry.polygons],
        lines: [...geometry.lines],
        circles: [...geometry.circles],
        dimensions: [...geometry.dimensions],
        texts: [...geometry.texts],
        layers: [...geometry.layers],
        layerStats: geometry.layerStats ? geometry.layerStats.map((s) => ({ ...s, sampleTags: [...s.sampleTags] })) : [],
        scaleToMeters,
        detectedUnit: isImageBased ? 'm' : geometry.detectedUnit,
        unitSource: isImageBased && params.metersPerPixel ? 'user-override' : geometry.unitSource,
        unitConfidence: isImageBased && params.metersPerPixel ? 100 : geometry.unitConfidence,
        sourceFormat: geometry.sourceFormat || (isImageBased ? 'image' : 'dxf'),
        stats: {
          ...geometry.stats,
          boundingBox: { ...geometry.stats.boundingBox },
        },
      }
    : {
        polygons: [],
        lines: [],
        circles: [],
        dimensions: [],
        texts: [],
        layers: [],
        layerStats: [],
        detectedUnit: 'm',
        unitSource: params.metersPerPixel ? 'user-override' : 'heuristic',
        unitConfidence: params.metersPerPixel ? 100 : 75,
        scaleToMeters,
        sourceFormat: isImageBased ? 'image' : 'dxf',
        stats: {
          totalEntities: 0,
          blocksExpanded: 0,
          totalPolygons: 0,
          totalLines: 0,
          totalCircles: 0,
          totalTexts: 0,
          boundingBox:
            params.imageWidth && params.imageHeight
              ? { minX: 0, minY: 0, maxX: params.imageWidth, maxY: params.imageHeight }
              : { minX: 0, minY: 0, maxX: 0, maxY: 0 },
        },
      };

  const layer =
    params.mode === 'polyline'
      ? params.classification === 'beam'
        ? 'MANUAL-BEAM'
        : 'A-WALL-MANUAL'
      : MANUAL_LAYER_BY_CLASS[params.classification] || 'MANUAL-SLAB';

  const ensureLayerStat = (targetLayer: string) => {
    if (!base.layers.includes(targetLayer)) {
      base.layers.push(targetLayer);
    }
    if (!base.layerStats) base.layerStats = [];
    let stat = base.layerStats.find((s) => s.layer === targetLayer);
    if (!stat) {
      stat = {
        layer: targetLayer,
        polygonCount: 0,
        lineCount: 0,
        circleCount: 0,
        textCount: 0,
        sampleTags: ['Manual Trace'],
      };
      base.layerStats.push(stat);
    }
    return stat;
  };

  let addedEntities = 0;
  const uid = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  if (params.mode === 'polygon' && cleanPts.length >= 3) {
    const area = calculatePolygonArea(cleanPts);
    if (area > 1e-6) {
      const poly: ExtractedPolygon = {
        id: `manual_poly_${base.polygons.length + 1}_${uid}`,
        layer,
        points: cleanPts,
        isClosed: true,
        area,
        perimeter: calculatePolygonPerimeter(cleanPts),
        centroid: calculateCentroid(cleanPts),
      };
      base.polygons.push(poly);
      base.stats.totalPolygons += 1;
      base.stats.totalEntities += 1;
      const stat = ensureLayerStat(layer);
      stat.polygonCount += 1;
      addedEntities += 1;
    }
  } else if (params.mode === 'polyline' && cleanPts.length >= 2) {
    const stat = ensureLayerStat(layer);
    for (let i = 0; i < cleanPts.length - 1; i++) {
      const start = cleanPts[i];
      const end = cleanPts[i + 1];
      const length = distanceBetween(start, end);
      if (length > 1e-6) {
        const line: ExtractedLine = {
          id: `manual_line_${base.lines.length + 1}_${uid}`,
          layer,
          start,
          end,
          length,
        };
        base.lines.push(line);
        base.stats.totalLines += 1;
        base.stats.totalEntities += 1;
        stat.lineCount += 1;
        addedEntities += 1;
      }
    }
  }

  if (addedEntities > 0) {
    const hadPriorBounds =
      geometry !== undefined &&
      (geometry.polygons.length > 0 ||
        geometry.lines.length > 0 ||
        geometry.circles.length > 0 ||
        (base.sourceFormat === 'image' && base.stats.boundingBox.maxX > 0));

    const bb = hadPriorBounds
      ? { ...base.stats.boundingBox }
      : isImageBased && params.imageWidth && params.imageHeight
        ? { minX: 0, minY: 0, maxX: params.imageWidth, maxY: params.imageHeight }
        : {
            minX: cleanPts[0].x,
            minY: cleanPts[0].y,
            maxX: cleanPts[0].x,
            maxY: cleanPts[0].y,
          };

    for (const pt of cleanPts) {
      if (pt.x < bb.minX) bb.minX = pt.x;
      if (pt.y < bb.minY) bb.minY = pt.y;
      if (pt.x > bb.maxX) bb.maxX = pt.x;
      if (pt.y > bb.maxY) bb.maxY = pt.y;
    }
    base.stats.boundingBox = bb;
  }

  return base;
}

// ============================================================
// CONSTRUCTION SCHEDULE, GANTT & MONTHLY CASHFLOW S-CURVE
// ============================================================

export const DEFAULT_EXECUTION_SCHEDULE_CONFIG: ExecutionScheduleConfig = {
  crewSize: 12,
  workDaysPerMonth: 26,
};

interface PhaseDefinition {
  id: string;
  name: string;
  color: string;
  workerShare: number;
  matchesCategory: (catLower: string) => boolean;
}

const EXECUTION_PHASE_DEFS: PhaseDefinition[] = [
  {
    id: 'phase_substructure',
    name: 'Excavation, PCC & Substructure',
    color: '#f59e0b',
    workerShare: 0.7,
    matchesCategory: (c) =>
      c.includes('excavat') || c.includes('earth') || c === 'pcc' || c.includes('footing') || c.includes('substructure'),
  },
  {
    id: 'phase_rcc',
    name: 'RCC Superstructure, Formwork & Steel',
    color: '#4f46e5',
    workerShare: 1.0,
    matchesCategory: (c) =>
      c.includes('concrete') || c.includes('rcc') || c.includes('formwork') || c.includes('shutter') || c.includes('steel') || c.includes('rebar'),
  },
  {
    id: 'phase_masonry',
    name: 'Masonry, Plaster & Waterproofing',
    color: '#10b981',
    workerShare: 0.85,
    matchesCategory: (c) =>
      c.includes('brick') || c.includes('aac') || c.includes('masonry') || c.includes('plaster') || c.includes('waterproof') || c.includes('door') || c.includes('window'),
  },
  {
    id: 'phase_finishing',
    name: 'Flooring, MEP & Finishing Handover',
    color: '#06b6d4',
    workerShare: 0.75,
    matchesCategory: () => true,
  },
];

function formatMonthLabel(monthIndex: number, startMonthIso?: string): string {
  if (startMonthIso && /^\d{4}-\d{2}$/.test(startMonthIso.trim())) {
    const [yrStr, moStr] = startMonthIso.trim().split('-');
    const year = parseInt(yrStr, 10);
    const month = parseInt(moStr, 10) - 1;
    if (Number.isFinite(year) && Number.isFinite(month) && month >= 0 && month <= 11) {
      const dt = new Date(year, month + monthIndex, 1);
      return dt.toLocaleString('en-US', { month: 'short', year: 'numeric' });
    }
  }
  return `Month ${monthIndex + 1}`;
}

/**
 * Compute deterministic phase Gantt bars and monthly cashflow S-curve from BOQ,
 * procurement CPWD man-days, floor count, and commercial tender totals.
 */
export function calculateConstructionSchedule(params: {
  boq: BOQItem[];
  procurement: ProcurementSchedule;
  floors: number;
  commercialSummary?: CommercialSummary;
  config?: Partial<ExecutionScheduleConfig>;
}): ConstructionScheduleSummary {
  const { boq, procurement, floors, commercialSummary, config } = params;
  const crewSize = Math.max(
    2,
    Math.min(200, Math.round(config?.crewSize ?? DEFAULT_EXECUTION_SCHEDULE_CONFIG.crewSize)),
  );
  const workDaysPerMonth = Math.max(
    15,
    Math.min(30, Math.round(config?.workDaysPerMonth ?? DEFAULT_EXECUTION_SCHEDULE_CONFIG.workDaysPerMonth)),
  );
  const effectiveFloors = Math.max(1, floors || 1);

  const directTotal = boq.reduce((sum, i) => sum + (Number.isFinite(i.total) ? i.total : 0), 0);
  const targetTotal =
    commercialSummary && commercialSummary.grandTotal > 0 ? commercialSummary.grandTotal : directTotal;
  const commercialFactor = directTotal > 0 ? targetTotal / directTotal : 1;

  // Bucket BOQ items sequentially into the 4 construction phases
  const bucketItems: Record<string, BOQItem[]> = {
    phase_substructure: [],
    phase_rcc: [],
    phase_masonry: [],
    phase_finishing: [],
  };

  for (const item of boq) {
    const catLower = item.category.toLowerCase();
    const matched = EXECUTION_PHASE_DEFS.find((p) => p.matchesCategory(catLower)) || EXECUTION_PHASE_DEFS[3];
    bucketItems[matched.id].push(item);
  }

  // Distribute CPWD man-days across phases cleanly
  const rccTradeManDays = procurement.labor
    .filter((l) => /concrete|shutter|steel|bar/i.test(l.trade))
    .reduce((s, l) => s + l.manDays, 0);
  const masonryTradeManDays = procurement.labor
    .filter((l) => /masonry|plaster/i.test(l.trade))
    .reduce((s, l) => s + l.manDays, 0);
  const finishingTradeManDays = procurement.labor
    .filter((l) => /tile|floor/i.test(l.trade))
    .reduce((s, l) => s + l.manDays, 0);

  const phaseRows: {
    def: PhaseDefinition;
    categories: string[];
    directCost: number;
    manDays: number;
  }[] = [];

  for (const def of EXECUTION_PHASE_DEFS) {
    const items = bucketItems[def.id];
    if (items.length === 0) continue;

    const directCost = items.reduce((s, i) => s + (Number.isFinite(i.total) ? i.total : 0), 0);
    const categories = Array.from(new Set(items.map((i) => i.category)));

    let manDays = 0;
    if (def.id === 'phase_substructure') {
      const excVol = items
        .filter((i) => i.category.toLowerCase().includes('excavat'))
        .reduce((s, i) => s + i.quantity, 0);
      const pccVol = items
        .filter((i) => i.category.toLowerCase() === 'pcc')
        .reduce((s, i) => s + i.quantity, 0);
      manDays = Math.max(8, Math.ceil(excVol * 0.45 + pccVol * 0.9));
    } else if (def.id === 'phase_rcc') {
      manDays = Math.max(effectiveFloors * 14, rccTradeManDays);
    } else if (def.id === 'phase_masonry') {
      const extraArea = items
        .filter((i) => !/brick|aac|masonry|plaster/i.test(i.category))
        .reduce((s, i) => s + i.quantity, 0);
      manDays = Math.max(effectiveFloors * 8, masonryTradeManDays + Math.ceil(extraArea * 0.25));
    } else {
      const mepItemsCount = items.filter((i) => !/floor/i.test(i.category)).length;
      manDays = Math.max(10, finishingTradeManDays + mepItemsCount * Math.max(10, effectiveFloors * 6));
    }

    phaseRows.push({ def, categories, directCost, manDays });
  }

  if (phaseRows.length === 0) {
    return {
      phases: [],
      monthlyCashflow: [],
      totalWeeks: 0,
      totalMonths: 0,
      totalScheduledCost: 0,
      peakMonthlyOutflow: 0,
      avgMonthlyOutflow: 0,
      totalManDays: 0,
      crewSize,
      workDaysPerMonth,
    };
  }

  const workDaysPerWeek = workDaysPerMonth / 4.333;
  const phases: ConstructionPhaseSchedule[] = [];
  let subEnd = 0;
  let rccStart = 0;
  let rccEnd = 0;
  let masStart = 0;
  let masEnd = 0;

  let runningCostAllocated = 0;

  phaseRows.forEach((row, idx) => {
    const isLast = idx === phaseRows.length - 1;
    const assignedWorkers = Math.max(2, Math.round(crewSize * row.def.workerShare));
    const rawWeeks = row.manDays / (assignedWorkers * workDaysPerWeek);
    // Floor-slab cycle floor ensures multi-storey RCC projects aren't unrealistically compressed
    const minPhaseWeeks = row.def.id === 'phase_rcc' ? Math.max(2, effectiveFloors * 1.5) : 2;
    const durationWeeks = Math.max(minPhaseWeeks, round(rawWeeks, 1));

    let startWeek = 0;
    if (row.def.id === 'phase_substructure') {
      startWeek = 0;
      subEnd = durationWeeks;
    } else if (row.def.id === 'phase_rcc') {
      startWeek = subEnd > 0 ? round(subEnd * 0.65, 1) : 0;
      rccStart = startWeek;
      rccEnd = round(startWeek + durationWeeks, 1);
    } else if (row.def.id === 'phase_masonry') {
      startWeek = rccEnd > 0 ? round(rccStart + (rccEnd - rccStart) * 0.35, 1) : round(subEnd * 0.8, 1);
      masStart = startWeek;
      masEnd = round(startWeek + durationWeeks, 1);
    } else {
      startWeek =
        masEnd > 0
          ? round(masStart + (masEnd - masStart) * 0.45, 1)
          : rccEnd > 0
            ? round(rccStart + (rccEnd - rccStart) * 0.65, 1)
            : round(subEnd * 0.85, 1);
    }

    const endWeek = round(startWeek + durationWeeks, 1);
    const phaseCost = isLast
      ? round(targetTotal - runningCostAllocated, 2)
      : round(row.directCost * commercialFactor, 2);
    runningCostAllocated = round(runningCostAllocated + phaseCost, 2);

    phases.push({
      id: row.def.id,
      name: row.def.name,
      categories: row.categories,
      startWeek,
      durationWeeks,
      endWeek,
      phaseCost,
      costSharePct: targetTotal > 0 ? round((phaseCost / targetTotal) * 100, 1) : 0,
      manDays: row.manDays,
      assignedWorkers,
      color: row.def.color,
    });
  });

  const totalWeeks = round(Math.max(...phases.map((p) => p.endWeek)), 1);
  const totalMonths = Math.max(1, Math.ceil(totalWeeks / 4.333));
  const weeksPerMonth = totalWeeks / totalMonths;

  const monthlyRaw: { planned: number; activePhases: string[] }[] = Array.from({ length: totalMonths }, () => ({
    planned: 0,
    activePhases: [],
  }));

  for (const phase of phases) {
    if (phase.durationWeeks <= 0) continue;
    for (let m = 0; m < totalMonths; m++) {
      const mStart = m * weeksPerMonth;
      const mEnd = (m + 1) * weeksPerMonth;
      const overlap = Math.max(0, Math.min(phase.endWeek, mEnd) - Math.max(phase.startWeek, mStart));
      if (overlap > 1e-6) {
        monthlyRaw[m].planned += phase.phaseCost * (overlap / phase.durationWeeks);
        monthlyRaw[m].activePhases.push(phase.name);
      }
    }
  }

  let cumulative = 0;
  let lastNonZeroIdx = monthlyRaw.length - 1;
  for (let i = monthlyRaw.length - 1; i >= 0; i--) {
    if (monthlyRaw[i].planned > 0) {
      lastNonZeroIdx = i;
      break;
    }
  }

  const roundedPlanned = monthlyRaw.map((row) => round(row.planned, 2));
  const sumPlanned = roundedPlanned.reduce((s, v) => s + v, 0);
  if (targetTotal > 0 && lastNonZeroIdx >= 0) {
    roundedPlanned[lastNonZeroIdx] = round(roundedPlanned[lastNonZeroIdx] + (targetTotal - sumPlanned), 2);
  }

  const monthlyCashflow: ScheduleMonthPoint[] = roundedPlanned.map((plannedWorkCost, idx) => {
    cumulative = round(cumulative + plannedWorkCost, 2);
    return {
      monthIndex: idx + 1,
      monthLabel: formatMonthLabel(idx, config?.startMonthIso),
      plannedWorkCost,
      cumulativeCost: cumulative,
      cumulativePercent: targetTotal > 0 ? round((cumulative / targetTotal) * 100, 1) : 0,
      activePhases: monthlyRaw[idx].activePhases,
    };
  });

  const peakMonthlyOutflow = monthlyCashflow.reduce((mx, m) => Math.max(mx, m.plannedWorkCost), 0);
  const avgMonthlyOutflow = totalMonths > 0 ? round(targetTotal / totalMonths, 2) : 0;
  const totalManDays = phases.reduce((s, p) => s + p.manDays, 0);

  return {
    phases,
    monthlyCashflow,
    totalWeeks,
    totalMonths,
    totalScheduledCost: round(targetTotal, 2),
    peakMonthlyOutflow,
    avgMonthlyOutflow,
    totalManDays,
    crewSize,
    workDaysPerMonth,
  };
}

// ============================================================
// VENDOR RFQ BUILDER & MULTI-SUPPLIER QUOTE COMPARATOR
// ============================================================

export interface ProcurementOrderLine {
  id: string;
  label: string;
  specification: string;
  orderQuantity: number;
  unit: string;
}

export interface VendorLineComparison {
  item: ProcurementOrderLine;
  bestSupplierId: string | null;
  bestRate: number | null;
  bestTotal: number;
  spreadPct: number;
}

export interface VendorComparisonSummary {
  lines: VendorLineComparison[];
  vendorTotals: Record<string, { total: number; pricedCount: number; isComplete: boolean }>;
  lowestCompleteVendorId: string | null;
  optimalSplitTotal: number;
  savingsVsHighest: number;
}

export function extractProcurementOrderLines(procurement: ProcurementSchedule): ProcurementOrderLine[] {
  const matLines: ProcurementOrderLine[] = procurement.materials.map((m) => ({
    id: m.id,
    label: m.material,
    specification: m.specification,
    orderQuantity: m.orderQuantity,
    unit: m.unit,
  }));

  const rebarLines: ProcurementOrderLine[] = procurement.rebarByDiameter.map((r) => ({
    id: `rebar_${r.diameterMm}`,
    label: `Fe500D Ø${r.diameterMm}mm TMT Bar`,
    specification: `~${r.bundlesApprox} bundles (50kg) / ${r.lengthM}m est.`,
    orderQuantity: r.weightMT,
    unit: 'MT',
  }));

  return [...matLines, ...rebarLines];
}

/**
 * Format a clean vendor Request For Quotation message suitable for WhatsApp, Email, or TXT download.
 */
export function buildVendorRFQText(params: {
  projectName: string;
  location: string;
  procurement: ProcurementSchedule;
  buyerFirm?: string;
  batchFactor?: number;
  deliveryWindow?: string;
}): string {
  const { projectName, location, procurement, buyerFirm, batchFactor = 1, deliveryWindow } = params;
  const factor = batchFactor > 0 && batchFactor <= 1 ? batchFactor : 1;
  const lines = extractProcurementOrderLines(procurement);
  const scopeLabel = factor < 1 ? `${Math.round(factor * 100)}% Initial Mobilization Lot` : '100% Full Project Requirement';

  const headerLines = [
    `REQUEST FOR QUOTATION (MATERIAL RFQ)`,
    `Buyer: ${buyerFirm?.trim() || 'BuildSense Contractor'}`,
    `Project: ${projectName}`,
    `Delivery Site: ${location || 'Site Address TBD'}`,
    `Order Lot: ${scopeLabel}${deliveryWindow ? ` | Delivery Target: ${deliveryWindow}` : ''}`,
    `Concrete Mix Spec: ${procurement.concreteGrade} | Masonry: ${procurement.masonryType === 'aac-block' ? 'AAC Blocks' : 'Clay Bricks'}`,
    ``,
    `MATERIAL QUANTITIES (incl. standard wastage):`,
  ];

  const bodyLines = lines.map((line, idx) => {
    const qty = round(line.orderQuantity * factor, line.unit === 'MT' ? 2 : 0);
    return `${idx + 1}. ${line.label} — ${qty.toLocaleString()} ${line.unit} (${line.specification})`;
  });

  return [
    ...headerLines,
    ...bodyLines,
    ``,
    `Please quote landed site rates (incl. loading/unloading & GST breakup), credit terms, and earliest dispatch schedule.`,
  ].join('\n');
}

/**
 * Compare up to N vendor unit rates across extracted procurement lines to identify
 * lowest landed vendor and split-order savings.
 */
export function computeVendorComparison(
  procurement: ProcurementSchedule,
  quotes: VendorSupplierQuote[],
): VendorComparisonSummary {
  const orderLines = extractProcurementOrderLines(procurement);
  const vendorTotals: Record<string, { total: number; pricedCount: number; isComplete: boolean }> = {};
  quotes.forEach((q) => {
    vendorTotals[q.id] = { total: 0, pricedCount: 0, isComplete: false };
  });

  let optimalSplitTotal = 0;

  const lines: VendorLineComparison[] = orderLines.map((item) => {
    let bestSupplierId: string | null = null;
    let bestRate: number | null = null;
    let worstRate: number | null = null;

    quotes.forEach((q) => {
      const rate = q.rates[item.id];
      if (typeof rate === 'number' && Number.isFinite(rate) && rate > 0) {
        const lineCost = round(item.orderQuantity * rate, 2);
        vendorTotals[q.id].total = round(vendorTotals[q.id].total + lineCost, 2);
        vendorTotals[q.id].pricedCount += 1;

        if (bestRate === null || rate < bestRate) {
          bestRate = rate;
          bestSupplierId = q.id;
        }
        if (worstRate === null || rate > worstRate) {
          worstRate = rate;
        }
      }
    });

    const bestTotal = bestRate !== null ? round(item.orderQuantity * bestRate, 2) : 0;
    optimalSplitTotal = round(optimalSplitTotal + bestTotal, 2);
    const spreadPct =
      bestRate !== null && worstRate !== null && bestRate > 0
        ? round(((worstRate - bestRate) / bestRate) * 100, 1)
        : 0;

    return {
      item,
      bestSupplierId,
      bestRate,
      bestTotal,
      spreadPct,
    };
  });

  const completeVendors = quotes.filter((q) => {
    const info = vendorTotals[q.id];
    const complete = orderLines.length > 0 && info.pricedCount === orderLines.length;
    info.isComplete = complete;
    return complete;
  });

  let lowestCompleteVendorId: string | null = null;
  let lowestCompleteTotal = Infinity;
  let highestCompleteTotal = 0;

  const candidates = completeVendors.length > 0 ? completeVendors : quotes.filter((q) => vendorTotals[q.id].pricedCount > 0);
  candidates.forEach((q) => {
    const tot = vendorTotals[q.id].total;
    if (tot < lowestCompleteTotal) {
      lowestCompleteTotal = tot;
      lowestCompleteVendorId = q.id;
    }
    if (tot > highestCompleteTotal) {
      highestCompleteTotal = tot;
    }
  });

  const savingsVsHighest =
    candidates.length >= 2 && highestCompleteTotal > optimalSplitTotal
      ? round(highestCompleteTotal - optimalSplitTotal, 2)
      : 0;

  return {
    lines,
    vendorTotals,
    lowestCompleteVendorId,
    optimalSplitTotal,
    savingsVsHighest,
  };
}
