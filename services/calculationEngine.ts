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
  CalculationDerivation,
  UncertaintyBand,
  CADLayerMapping,
  ElementClassification,
  RateCard,
  WhatIfPatch,
  SimulationResult,
  ProjectRevision,
  RevisionDiffSummary,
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
  patch?: WhatIfPatch;
}

export interface FullTakeoffResult {
  boq: BOQItem[];
  steelDetails: SteelDetail[];
  errors: DesignError[];
  classifiedPolygons: (ExtractedPolygon & { classification: ElementClassification; classificationInfo: ClassificationResult })[];
  classifiedCircles: (ExtractedCircle & { classification: ElementClassification })[];
  reconstructedWalls: ReconstructedWall[];
  totalCost: number;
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
    // 3. REINFORCEMENT STEEL & ELEMENT-WISE BBS SCHEDULE
    // ============================================================
    const commercialMult = config.buildingType === 'Commercial' ? 1.15 : 1.0;
    const steelMult = (patch?.steelKgPerM3Multiplier ?? 1) * commercialMult;

    const componentBreakdown: {
      mark: string;
      type: 'Footing' | 'Column' | 'Beam' | 'Slab';
      concM3: number;
      kgPerM3: number;
      dia: number;
      spacing: number;
      shape: string;
      linkedIds: string[];
    }[] = [
      { mark: 'F1-MESH', type: 'Footing', concM3: footingConcM3, kgPerM3: 55 * steelMult, dia: 12, spacing: 150, shape: 'L-Bend Mesh', linkedIds: footings.map((f) => f.id) },
      { mark: 'C1-MAIN', type: 'Column', concM3: columnConcM3, kgPerM3: 135 * steelMult, dia: 16, spacing: 150, shape: 'Straight + Ties', linkedIds: columns.map((c) => c.id) },
      { mark: 'B1-LONG', type: 'Beam', concM3: beamConcM3, kgPerM3: 115 * steelMult, dia: 16, spacing: 125, shape: 'Bent + Stirrups', linkedIds: beams.map((b) => b.id) },
      { mark: 'S1-MAT', type: 'Slab', concM3: slabConcM3, kgPerM3: 75 * steelMult, dia: 10, spacing: 150, shape: 'Cranked Two-Way', linkedIds: slabs.map((s) => s.id) },
    ];

    let expectedSteelKg = 0;
    componentBreakdown.forEach((comp, idx) => {
      if (comp.concM3 <= 0) return;
      const wtKg = comp.concM3 * comp.kgPerM3;
      expectedSteelKg += wtKg;
      const wtMT = round(wtKg / 1000, 2);
      const unitWtKgM = (comp.dia * comp.dia) / 162.2;
      const totalLenM = round(wtKg / unitWtKgM, 1);

      steelDetails.push({
        id: `bbs_${idx}_${comp.mark}`,
        barMark: comp.mark,
        elementType: comp.type,
        diameter: comp.dia,
        spacing: comp.spacing,
        cuttingLengthM: totalLenM,
        shape: comp.shape,
        totalWeight: wtMT,
        dataSource: 'rule-of-thumb',
        reasoning: `${round(comp.kgPerM3, 0)} kg/m³ × ${round(comp.concM3, 2)} m³ ${comp.type.toLowerCase()} concrete`,
        linkedPolygonIds: comp.linkedIds,
      });
    });

    const expectedMT = round(expectedSteelKg / 1000, 2);
    const lowMT = round(expectedMT * 0.82, 2);
    const highMT = round(expectedMT * 1.18, 2);
    const steelWaste = WASTE_FACTORS.Steel.factor;
    const steelRate = getRate(rateCard, 'Steel', patch?.steelRateMultiplier ?? 1);

    const uncertainty: UncertaintyBand = {
      low: lowMT,
      expected: expectedMT,
      high: highMT,
      confidencePercent: 65,
      reason: `Component-weighted IS 456 steel ratios applied to measured concrete volumes (${config.buildingType}). Upload structural BBS schedule for ±2% precision.`,
    };

    boq.push({
      id: 'boq_steel',
      category: 'Steel',
      description: `Fe500D TMT reinforcement steel (component-weighted from measured concrete; range ${lowMT}–${highMT} MT)`,
      quantity: expectedMT,
      unit: 'MT',
      rate: steelRate,
      total: round(expectedMT * steelRate, 2),
      confidence: 65,
      reasoning: `Calculated per structural element type from measured concrete: Footings (~55 kg/m³), Columns (~135 kg/m³), Beams (~115 kg/m³), Slabs (~75 kg/m³).`,
      dataSource: 'rule-of-thumb',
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
  const errors = detectDesignErrors(geometry, classifiedPolygons, reconstructedWalls, scale);
  const totalCost = round(boq.reduce((sum, item) => sum + item.total, 0), 2);

  return {
    boq,
    steelDetails,
    errors,
    classifiedPolygons,
    classifiedCircles,
    reconstructedWalls,
    totalCost,
  };
}

export function detectDesignErrors(
  geometry: ExtractedGeometry,
  classifiedPolygons: (ExtractedPolygon & { classification: ElementClassification })[],
  reconstructedWalls: ReconstructedWall[],
  scaleToMeters: number,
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

  return errors;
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
  };
}
