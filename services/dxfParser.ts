/**
 * BuildSense Real CAD DXF Parser Service
 *
 * Parses AutoCAD ASCII DXF files into structured 2D geometry:
 * - Decodes DXF header $INSUNITS & $MEASUREMENT
 * - Recursively expands BLOCK / INSERT entities (including arrays, scale, rotation)
 * - Extracts LINE, LWPOLYLINE (with bulge arcs), POLYLINE, CIRCLE, ARC, ELLIPSE, SOLID, SPLINE
 * - Reads DIMENSION.actualMeasurement and parses feet-inches / metric text cleanly
 * - Extracts TEXT / MTEXT structural callouts (C1 300x450, F1 1800x1800, etc.)
 * - Computes per-layer statistics for deterministic + AI layer classification
 */

import DxfParser from 'dxf-parser';
import {
  Point2D,
  ExtractedPolygon,
  ExtractedLine,
  ExtractedCircle,
  ExtractedDimension,
  ExtractedText,
  ExtractedGeometry,
  DrawingUnit,
  LayerStat,
} from '../types';

const INSUNITS_MAP: Record<number, DrawingUnit> = {
  1: 'inch',
  2: 'ft',
  4: 'mm',
  5: 'cm',
  6: 'm',
};

interface Transform2D {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  rotRad: number;
}

const IDENTITY_TRANSFORM: Transform2D = {
  tx: 0,
  ty: 0,
  sx: 1,
  sy: 1,
  rotRad: 0,
};

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function shoelaceArea(points: Point2D[]): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].x * points[j].y - points[j].x * points[i].y;
  }
  return Math.abs(area) / 2;
}

function polyPerimeter(points: Point2D[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length; i++) {
    total += dist(points[i], points[(i + 1) % points.length]);
  }
  return total;
}

function polyCentroid(points: Point2D[]): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  // Polygon area-weighted centroid when possible, fallback to vertex average
  let area2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    const cross = points[i].x * points[j].y - points[j].x * points[i].y;
    area2 += cross;
    cx += (points[i].x + points[j].x) * cross;
    cy += (points[i].y + points[j].y) * cross;
  }
  if (Math.abs(area2) > 1e-9) {
    return { x: cx / (3 * area2), y: cy / (3 * area2) };
  }
  const avgX = points.reduce((s, p) => s + p.x, 0) / points.length;
  const avgY = points.reduce((s, p) => s + p.y, 0) / points.length;
  return { x: avgX, y: avgY };
}

function applyTransform(pt: Point2D, t: Transform2D): Point2D {
  const sx = pt.x * t.sx;
  const sy = pt.y * t.sy;
  const cos = Math.cos(t.rotRad);
  const sin = Math.sin(t.rotRad);
  return {
    x: sx * cos - sy * sin + t.tx,
    y: sx * sin + sy * cos + t.ty,
  };
}

function composeTransform(
  parent: Transform2D,
  insertX: number,
  insertY: number,
  baseX: number,
  baseY: number,
  sx: number,
  sy: number,
  rotDeg: number,
): Transform2D {
  const rotRad = (rotDeg * Math.PI) / 180;
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);
  // Local transform maps block point p -> insert + R * S * (p - base)
  const localTx = insertX - (baseX * sx * cos - baseY * sy * sin);
  const localTy = insertY - (baseX * sx * sin + baseY * sy * cos);

  const pCos = Math.cos(parent.rotRad);
  const pSin = Math.sin(parent.rotRad);
  const tx = localTx * parent.sx * pCos - localTy * parent.sy * pSin + parent.tx;
  const ty = localTx * parent.sx * pSin + localTy * parent.sy * pCos + parent.ty;

  return {
    tx,
    ty,
    sx: parent.sx * sx,
    sy: parent.sy * sy,
    rotRad: parent.rotRad + rotRad,
  };
}

/**
 * Sample DXF polyline bulge segments into linear vertices so curved walls/slabs
 * retain accurate area & perimeter.
 */
function expandPolylineVertices(vertices: any[], isClosed: boolean): Point2D[] {
  if (!vertices || vertices.length === 0) return [];
  const result: Point2D[] = [];
  const count = vertices.length;
  const segmentCount = isClosed ? count : count - 1;

  for (let i = 0; i < segmentCount; i++) {
    const v1 = vertices[i];
    const v2 = vertices[(i + 1) % count];
    const p1: Point2D = { x: Number(v1.x) || 0, y: Number(v1.y) || 0 };
    result.push(p1);

    const bulge = Number(v1.bulge) || 0;
    if (Math.abs(bulge) > 1e-4) {
      const p2: Point2D = { x: Number(v2.x) || 0, y: Number(v2.y) || 0 };
      const chord = dist(p1, p2);
      if (chord > 1e-6) {
        const theta = 4 * Math.atan(bulge);
        const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
        const dx = (p2.x - p1.x) / chord;
        const dy = (p2.y - p1.y) / chord;
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        const sagittaOffset = radius * Math.cos(theta / 2) * (bulge > 0 ? 1 : -1);
        const cx = midX - dy * sagittaOffset;
        const cy = midY + dx * sagittaOffset;
        const startAngle = Math.atan2(p1.y - cy, p1.x - cx);
        const steps = 8;
        for (let s = 1; s < steps; s++) {
          const ang = startAngle + (theta * s) / steps;
          result.push({
            x: cx + radius * Math.cos(ang),
            y: cy + radius * Math.sin(ang),
          });
        }
      }
    }
  }

  if (!isClosed && count > 0) {
    const last = vertices[count - 1];
    result.push({ x: Number(last.x) || 0, y: Number(last.y) || 0 });
  }

  return deduplicateAdjacentPoints(result);
}

function deduplicateAdjacentPoints(points: Point2D[]): Point2D[] {
  if (points.length <= 1) return points;
  const out: Point2D[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    if (dist(points[i], out[out.length - 1]) > 1e-6) {
      out.push(points[i]);
    }
  }
  if (out.length > 2 && dist(out[0], out[out.length - 1]) < 1e-6) {
    out.pop();
  }
  return out;
}

/**
 * Strip AutoCAD MTEXT formatting codes like {\fArial|b0;C1 300x450\P150 THK}
 */
export function cleanCadText(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/\{\\[^;]*;/g, '')
    .replace(/\\[A-Za-z][^;]*;/g, '')
    .replace(/\\P/gi, ' ')
    .replace(/\\~/g, ' ')
    .replace(/%%[cC]/g, 'Ø')
    .replace(/%%[dD]/g, '°')
    .replace(/%%[pP]/g, '±')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parse dimension string safely, including architectural feet-inches (e.g. 12'-6").
 */
export function parseDimensionValue(
  rawText: string,
  actualMeasurement?: number,
): { value: number; unit: string } | null {
  const cleaned = cleanCadText(rawText);

  // Feet & inches: 12'-6" or 12' 6" or 12'-6.5"
  const ftInMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*'\s*-?\s*(\d+(?:\.\d+)?)\s*"?/);
  if (ftInMatch) {
    const feet = parseFloat(ftInMatch[1]);
    const inches = parseFloat(ftInMatch[2]);
    return { value: feet + inches / 12, unit: 'ft' };
  }

  // Explicit unit suffix in text
  const explicitMatch = cleaned.match(/(\d+(?:,\d{3})*(?:\.\d+)?)\s*(mm|cm|m|ft|feet|'|in|inch|")/i);
  if (explicitMatch) {
    const val = parseFloat(explicitMatch[1].replace(/,/g, ''));
    if (!isNaN(val)) {
      return { value: val, unit: normalizeUnit(explicitMatch[2]) };
    }
  }

  // Prefer DXF group code 42 actualMeasurement when text is "<>" or plain number
  if (typeof actualMeasurement === 'number' && isFinite(actualMeasurement) && actualMeasurement > 0) {
    return { value: actualMeasurement, unit: 'unknown' };
  }

  // Plain numeric text
  if (cleaned && cleaned !== '<>') {
    const plain = parseFloat(cleaned.replace(/[^\d.-]/g, ''));
    if (!isNaN(plain) && plain > 0) {
      return { value: plain, unit: 'unknown' };
    }
  }

  return null;
}

export function getScaleToMeters(unit: DrawingUnit): number {
  switch (unit) {
    case 'mm':
      return 0.001;
    case 'cm':
      return 0.01;
    case 'm':
      return 1;
    case 'ft':
      return 0.3048;
    case 'inch':
      return 0.0254;
    default:
      return 1;
  }
}

export interface ParseDXFOptions {
  unitOverride?: Exclude<DrawingUnit, 'unknown'>;
}

/**
 * Parse a DXF file string into ExtractedGeometry with full BLOCK/INSERT expansion.
 */
export function parseDXF(dxfContent: string, options: ParseDXFOptions = {}): ExtractedGeometry {
  const parser = new DxfParser();
  let dxf: any;

  try {
    dxf = parser.parseSync(dxfContent);
  } catch (err) {
    throw new Error('DXF parsing failed: ' + (err instanceof Error ? err.message : String(err)));
  }

  if (!dxf || !Array.isArray(dxf.entities)) {
    throw new Error('No entities found in DXF file. Verify this is an ASCII .DXF file (not binary .DWG).');
  }

  const polygons: ExtractedPolygon[] = [];
  const lines: ExtractedLine[] = [];
  const circles: ExtractedCircle[] = [];
  const dimensions: ExtractedDimension[] = [];
  const texts: ExtractedText[] = [];
  const layers = new Set<string>();
  const layerStatsMap = new Map<string, LayerStat>();

  const blocks: Record<string, any> = dxf.blocks || {};
  let rawEntityCount = 0;
  let blocksExpanded = 0;

  const ensureLayerStat = (layerName: string): LayerStat => {
    layers.add(layerName);
    let stat = layerStatsMap.get(layerName);
    if (!stat) {
      stat = {
        layer: layerName,
        polygonCount: 0,
        lineCount: 0,
        circleCount: 0,
        textCount: 0,
        sampleTags: [],
      };
      layerStatsMap.set(layerName, stat);
    }
    return stat;
  };

  const processEntity = (
    entity: any,
    transform: Transform2D,
    inheritedLayer: string | undefined,
    sourceBlock: string | undefined,
    depth: number,
  ) => {
    if (!entity || depth > 8) return;
    rawEntityCount++;

    const rawLayer = entity.layer && entity.layer !== '0' ? entity.layer : inheritedLayer || entity.layer || '0';
    const stat = ensureLayerStat(rawLayer);

    switch (entity.type) {
      case 'INSERT': {
        const block = blocks[entity.name];
        if (!block || !Array.isArray(block.entities)) break;
        const baseX = block.position?.x || 0;
        const baseY = block.position?.y || 0;
        const insertX = entity.position?.x || 0;
        const insertY = entity.position?.y || 0;
        const sx = entity.xScale ?? 1;
        const sy = entity.yScale ?? 1;
        const rotDeg = entity.rotation ?? 0;
        const cols = Math.max(1, Number(entity.columnCount) || 1);
        const rows = Math.max(1, Number(entity.rowCount) || 1);
        const colSpacing = Number(entity.columnSpacing) || 0;
        const rowSpacing = Number(entity.rowSpacing) || 0;

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            blocksExpanded++;
            const nextTransform = composeTransform(
              transform,
              insertX + c * colSpacing,
              insertY + r * rowSpacing,
              baseX,
              baseY,
              sx,
              sy,
              rotDeg,
            );
            for (const child of block.entities) {
              processEntity(child, nextTransform, rawLayer, entity.name, depth + 1);
            }
          }
        }
        break;
      }

      case 'LINE': {
        if (entity.vertices && entity.vertices.length >= 2) {
          const start = applyTransform(
            { x: Number(entity.vertices[0].x) || 0, y: Number(entity.vertices[0].y) || 0 },
            transform,
          );
          const end = applyTransform(
            { x: Number(entity.vertices[1].x) || 0, y: Number(entity.vertices[1].y) || 0 },
            transform,
          );
          const length = dist(start, end);
          if (length > 1e-6) {
            lines.push({
              id: `line_${lines.length}`,
              layer: rawLayer,
              start,
              end,
              length,
              sourceBlock,
            });
            stat.lineCount++;
          }
        }
        break;
      }

      case 'LWPOLYLINE':
      case 'POLYLINE': {
        if (entity.vertices && entity.vertices.length >= 2) {
          const isClosedFlag = Boolean(entity.shape);
          const localPoints = expandPolylineVertices(entity.vertices, isClosedFlag);
          if (localPoints.length < 2) break;

          const worldPoints = localPoints.map((p) => applyTransform(p, transform));
          const effectivelyClosed =
            isClosedFlag ||
            (worldPoints.length >= 3 && dist(worldPoints[0], worldPoints[worldPoints.length - 1]) < 0.05);

          if (worldPoints.length >= 3 && effectivelyClosed) {
            const cleanPts = deduplicateAdjacentPoints(worldPoints);
            if (cleanPts.length >= 3) {
              const area = shoelaceArea(cleanPts);
              if (area > 1e-6) {
                polygons.push({
                  id: `poly_${polygons.length}`,
                  layer: rawLayer,
                  points: cleanPts,
                  isClosed: true,
                  area,
                  perimeter: polyPerimeter(cleanPts),
                  centroid: polyCentroid(cleanPts),
                  sourceBlock,
                });
                stat.polygonCount++;
              }
            }
          } else {
            for (let i = 0; i < worldPoints.length - 1; i++) {
              const length = dist(worldPoints[i], worldPoints[i + 1]);
              if (length > 1e-6) {
                lines.push({
                  id: `pline_${lines.length}`,
                  layer: rawLayer,
                  start: worldPoints[i],
                  end: worldPoints[i + 1],
                  length,
                  sourceBlock,
                });
                stat.lineCount++;
              }
            }
          }
        }
        break;
      }

      case 'SOLID':
      case '3DFACE': {
        if (Array.isArray(entity.points) && entity.points.length >= 3) {
          const pts = deduplicateAdjacentPoints(
            entity.points.map((p: any) => applyTransform({ x: p.x || 0, y: p.y || 0 }, transform)),
          );
          if (pts.length >= 3) {
            const area = shoelaceArea(pts);
            if (area > 1e-6) {
              polygons.push({
                id: `poly_${polygons.length}`,
                layer: rawLayer,
                points: pts,
                isClosed: true,
                area,
                perimeter: polyPerimeter(pts),
                centroid: polyCentroid(pts),
                sourceBlock,
              });
              stat.polygonCount++;
            }
          }
        }
        break;
      }

      case 'CIRCLE': {
        if (entity.center && entity.radius) {
          const center = applyTransform(
            { x: Number(entity.center.x) || 0, y: Number(entity.center.y) || 0 },
            transform,
          );
          const scaleAvg = (Math.abs(transform.sx) + Math.abs(transform.sy)) / 2;
          const radius = Math.abs(Number(entity.radius) * scaleAvg);
          if (radius > 1e-6) {
            circles.push({
              id: `circle_${circles.length}`,
              layer: rawLayer,
              center,
              radius,
              area: Math.PI * radius * radius,
              sourceBlock,
            });
            stat.circleCount++;
          }
        }
        break;
      }

      case 'ARC': {
        if (entity.center && entity.radius) {
          const center = applyTransform(
            { x: Number(entity.center.x) || 0, y: Number(entity.center.y) || 0 },
            transform,
          );
          const scaleAvg = (Math.abs(transform.sx) + Math.abs(transform.sy)) / 2;
          const radius = Math.abs(Number(entity.radius) * scaleAvg);
          if (radius > 1e-6) {
            circles.push({
              id: `arc_${circles.length}`,
              layer: rawLayer,
              center,
              radius,
              area: 0,
              sourceBlock,
            });
            stat.circleCount++;
          }
        }
        break;
      }

      case 'SPLINE': {
        const ptsRaw = entity.fitPoints?.length >= 2 ? entity.fitPoints : entity.controlPoints;
        if (Array.isArray(ptsRaw) && ptsRaw.length >= 2) {
          const pts = ptsRaw.map((p: any) => applyTransform({ x: p.x || 0, y: p.y || 0 }, transform));
          const isClosedSpline = pts.length >= 3 && dist(pts[0], pts[pts.length - 1]) < 0.05;
          if (isClosedSpline) {
            const cleanPts = deduplicateAdjacentPoints(pts);
            const area = shoelaceArea(cleanPts);
            if (cleanPts.length >= 3 && area > 1e-6) {
              polygons.push({
                id: `poly_${polygons.length}`,
                layer: rawLayer,
                points: cleanPts,
                isClosed: true,
                area,
                perimeter: polyPerimeter(cleanPts),
                centroid: polyCentroid(cleanPts),
                sourceBlock,
              });
              stat.polygonCount++;
            }
          } else {
            for (let i = 0; i < pts.length - 1; i++) {
              const length = dist(pts[i], pts[i + 1]);
              if (length > 1e-6) {
                lines.push({
                  id: `spline_${lines.length}`,
                  layer: rawLayer,
                  start: pts[i],
                  end: pts[i + 1],
                  length,
                  sourceBlock,
                });
                stat.lineCount++;
              }
            }
          }
        }
        break;
      }

      case 'DIMENSION': {
        const dimText = entity.text || '';
        const parsed = parseDimensionValue(dimText, entity.actualMeasurement);
        const pos = entity.middleOfText || entity.anchorPoint || entity.textMidpoint || { x: 0, y: 0 };
        if (parsed) {
          dimensions.push({
            id: `dim_${dimensions.length}`,
            layer: rawLayer,
            text: cleanCadText(dimText) || parsed.value.toFixed(2),
            value: parsed.value,
            unit: parsed.unit,
            position: applyTransform({ x: pos.x || 0, y: pos.y || 0 }, transform),
          });
        }
        break;
      }

      case 'TEXT':
      case 'MTEXT':
      case 'ATTDEF':
      case 'ATTRIB': {
        const raw = entity.text || entity.string || entity.defaultValue || '';
        const text = cleanCadText(raw);
        if (!text) break;

        const rawPos = entity.startPoint || entity.position || { x: 0, y: 0 };
        const position = applyTransform({ x: rawPos.x || 0, y: rawPos.y || 0 }, transform);

        texts.push({
          id: `txt_${texts.length}`,
          layer: rawLayer,
          text,
          position,
          height: entity.textHeight || entity.height,
          sourceBlock,
        });
        stat.textCount++;
        if (stat.sampleTags.length < 6 && !stat.sampleTags.includes(text)) {
          stat.sampleTags.push(text.slice(0, 40));
        }

        const parsed = parseDimensionValue(text);
        if (parsed && parsed.unit !== 'unknown') {
          dimensions.push({
            id: `text_dim_${dimensions.length}`,
            layer: rawLayer,
            text,
            value: parsed.value,
            unit: parsed.unit,
            position,
          });
        }
        break;
      }
    }
  };

  for (const entity of dxf.entities) {
    processEntity(entity, IDENTITY_TRANSFORM, undefined, undefined, 0);
  }

  // Extract HATCH boundary loops (dxf-parser does not register a HATCH entity handler)
  const hatchPolys = extractHatchBoundaries(dxfContent);
  for (const hp of hatchPolys) {
    const duplicate = polygons.some(
      (existing) =>
        existing.layer === hp.layer &&
        dist(existing.centroid, hp.centroid) < 0.02 &&
        Math.abs(existing.area - hp.area) / Math.max(existing.area, hp.area, 1e-6) < 0.01,
    );
    if (!duplicate) {
      rawEntityCount++;
      const stat = ensureLayerStat(hp.layer);
      polygons.push({
        ...hp,
        id: `hatch_poly_${polygons.length}`,
      });
      stat.polygonCount++;
    }
  }

  // Compute bounding box across all extracted geometry
  const allPoints: Point2D[] = [
    ...polygons.flatMap((p) => p.points),
    ...lines.flatMap((l) => [l.start, l.end]),
    ...circles.map((c) => c.center),
  ];

  const boundingBox =
    allPoints.length > 0
      ? {
          minX: Math.min(...allPoints.map((p) => p.x)),
          minY: Math.min(...allPoints.map((p) => p.y)),
          maxX: Math.max(...allPoints.map((p) => p.x)),
          maxY: Math.max(...allPoints.map((p) => p.y)),
        }
      : { minX: 0, minY: 0, maxX: 0, maxY: 0 };

  const insunitsCode = Number(dxf.header?.$INSUNITS);
  const headerUnit = INSUNITS_MAP[insunitsCode];

  const { unit: detectedUnit, source: unitSource, confidence: unitConfidence } = detectDrawingUnit(
    options.unitOverride,
    headerUnit,
    dimensions,
    polygons,
    boundingBox,
  );

  const scaleToMeters = getScaleToMeters(detectedUnit);

  return {
    polygons,
    lines,
    circles,
    dimensions,
    texts,
    layers: Array.from(layers),
    layerStats: Array.from(layerStatsMap.values()),
    detectedUnit,
    unitSource,
    unitConfidence,
    scaleToMeters,
    sourceFormat: 'dxf',
    stats: {
      totalEntities: rawEntityCount,
      blocksExpanded,
      totalPolygons: polygons.length,
      totalLines: lines.length,
      totalCircles: circles.length,
      totalTexts: texts.length,
      boundingBox,
    },
  };
}

/**
 * Read a DXF file from a browser File object.
 */
export function readDXFFile(file: File, options: ParseDXFOptions = {}): Promise<ExtractedGeometry> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const content = e.target?.result as string;
      if (!content) {
        reject(new Error('Empty DXF file'));
        return;
      }
      try {
        resolve(parseDXF(content, options));
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = () => reject(new Error('File read failed'));
    reader.readAsText(file);
  });
}

function normalizeUnit(unit: string): string {
  const u = unit.toLowerCase().trim();
  if (u === "'" || u === 'ft' || u === 'feet') return 'ft';
  if (u === '"' || u === 'in' || u === 'inch') return 'inch';
  if (u === 'cm') return 'cm';
  if (u === 'mm') return 'mm';
  if (u === 'm') return 'm';
  return 'unknown';
}

/**
 * Lightweight ASCII DXF HATCH boundary scanner supporting both Polyline paths
 * (pathTypeFlag & 2) and Line/Arc Edge paths.
 */
function extractHatchBoundaries(dxfContent: string): Omit<ExtractedPolygon, 'id'>[] {
  const rawLines = dxfContent.split(/\r\n|\r|\n/g);
  const out: Omit<ExtractedPolygon, 'id'>[] = [];
  let inEntities = false;
  let i = 0;

  const readPair = (): { code: number; val: string } | null => {
    if (i + 1 >= rawLines.length) return null;
    const code = parseInt(rawLines[i].trim(), 10);
    const val = rawLines[i + 1].trim();
    i += 2;
    return isNaN(code) ? null : { code, val };
  };

  while (i + 1 < rawLines.length) {
    const g = readPair();
    if (!g) continue;
    if (g.code === 0 && g.val === 'SECTION') {
      const next = readPair();
      if (next && next.code === 2 && next.val === 'ENTITIES') {
        inEntities = true;
      }
      continue;
    }
    if (g.code === 0 && g.val === 'ENDSEC') {
      inEntities = false;
      continue;
    }
    if (!inEntities || g.code !== 0 || g.val !== 'HATCH') continue;

    let layer = '0';
    let readingBoundary = false;
    let isPolylinePath = false;
    let remainingItems = 0;
    let currentPts: Point2D[] = [];
    let pendingX: number | null = null;
    let edgeType = 0;
    let edgeStart: Point2D | null = null;
    let edgeEnd: Point2D | null = null;
    let arcRadius = 0;
    let arcStartDeg = 0;
    let arcEndDeg = 0;

    const flushLoop = () => {
      if (currentPts.length >= 3) {
        const clean = deduplicateAdjacentPoints(currentPts);
        const area = shoelaceArea(clean);
        if (clean.length >= 3 && area > 1e-6) {
          out.push({
            layer,
            points: clean,
            isClosed: true,
            area,
            perimeter: polyPerimeter(clean),
            centroid: polyCentroid(clean),
          });
        }
      }
      currentPts = [];
      pendingX = null;
      edgeType = 0;
      edgeStart = null;
      edgeEnd = null;
    };

    while (i + 1 < rawLines.length) {
      const codePreview = parseInt(rawLines[i].trim(), 10);
      if (codePreview === 0) break;
      const pair = readPair();
      if (!pair) break;

      if (pair.code === 8 && !readingBoundary) {
        layer = pair.val || '0';
      } else if (pair.code === 92) {
        flushLoop();
        readingBoundary = true;
        const flags = parseInt(pair.val, 10) || 0;
        isPolylinePath = (flags & 2) !== 0;
        remainingItems = 0;
      } else if (readingBoundary && pair.code === 93) {
        remainingItems = parseInt(pair.val, 10) || 0;
      } else if (readingBoundary && !isPolylinePath && pair.code === 72) {
        edgeType = parseInt(pair.val, 10) || 0;
        edgeStart = null;
        edgeEnd = null;
      } else if (readingBoundary && pair.code === 10) {
        pendingX = parseFloat(pair.val);
      } else if (readingBoundary && pair.code === 20 && pendingX !== null) {
        const pt = { x: pendingX, y: parseFloat(pair.val) || 0 };
        pendingX = null;
        if (isPolylinePath) {
          currentPts.push(pt);
          if (remainingItems > 0) remainingItems--;
        } else if (edgeType === 1) {
          edgeStart = pt;
          if (currentPts.length === 0) currentPts.push(pt);
        } else if (edgeType === 2) {
          edgeStart = pt; // center
        }
      } else if (readingBoundary && !isPolylinePath && pair.code === 11) {
        edgeEnd = { x: parseFloat(pair.val) || 0, y: 0 };
      } else if (readingBoundary && !isPolylinePath && pair.code === 21 && edgeEnd) {
        edgeEnd.y = parseFloat(pair.val) || 0;
        if (edgeType === 1 && edgeStart) {
          currentPts.push(edgeEnd);
          if (remainingItems > 0) remainingItems--;
        }
      } else if (readingBoundary && !isPolylinePath && edgeType === 2 && pair.code === 40) {
        arcRadius = parseFloat(pair.val) || 0;
      } else if (readingBoundary && !isPolylinePath && edgeType === 2 && pair.code === 50) {
        arcStartDeg = parseFloat(pair.val) || 0;
      } else if (readingBoundary && !isPolylinePath && edgeType === 2 && pair.code === 51) {
        arcEndDeg = parseFloat(pair.val) || 0;
        if (edgeStart && arcRadius > 0) {
          const sRad = (arcStartDeg * Math.PI) / 180;
          const eRad = (arcEndDeg * Math.PI) / 180;
          const span = eRad >= sRad ? eRad - sRad : eRad + Math.PI * 2 - sRad;
          for (let step = 0; step <= 6; step++) {
            const ang = sRad + (span * step) / 6;
            currentPts.push({
              x: edgeStart.x + arcRadius * Math.cos(ang),
              y: edgeStart.y + arcRadius * Math.sin(ang),
            });
          }
          if (remainingItems > 0) remainingItems--;
        }
      } else if (readingBoundary && (pair.code === 97 || pair.code === 75 || pair.code === 76)) {
        // Post-boundary HATCH properties started
        flushLoop();
        readingBoundary = false;
      }
    }
    flushLoop();
  }

  return out;
}

function detectDrawingUnit(
  userOverride: Exclude<DrawingUnit, 'unknown'> | undefined,
  headerUnit: DrawingUnit | undefined,
  dimensions: ExtractedDimension[],
  polygons: ExtractedPolygon[],
  boundingBox: { minX: number; minY: number; maxX: number; maxY: number },
): {
  unit: DrawingUnit;
  source: 'dxf-header' | 'dimensions' | 'user-override' | 'heuristic';
  confidence: number;
} {
  if (userOverride) {
    return { unit: userOverride, source: 'user-override', confidence: 100 };
  }

  if (headerUnit && headerUnit !== 'unknown') {
    return { unit: headerUnit, source: 'dxf-header', confidence: 95 };
  }

  // Check explicit unit text in dimensions
  if (dimensions.length > 0) {
    const unitCounts: Record<string, number> = {};
    dimensions.forEach((d) => {
      if (d.unit && d.unit !== 'unknown') {
        unitCounts[d.unit] = (unitCounts[d.unit] || 0) + 1;
      }
    });
    const sorted = Object.entries(unitCounts).sort(([, a], [, b]) => b - a);
    if (sorted.length > 0) {
      return { unit: sorted[0][0] as DrawingUnit, source: 'dimensions', confidence: 88 };
    }
  }

  // Heuristic using typical small feature size + overall span
  const width = boundingBox.maxX - boundingBox.minX;
  const height = boundingBox.maxY - boundingBox.minY;
  const maxSpan = Math.max(width, height);

  // Sample median side length of small rectangular polygons (columns/walls usually 150-600mm or 0.15-0.6m)
  const smallSides: number[] = [];
  for (const poly of polygons) {
    if (poly.points.length === 4) {
      const s0 = dist(poly.points[0], poly.points[1]);
      const s1 = dist(poly.points[1], poly.points[2]);
      const minSide = Math.min(s0, s1);
      if (minSide > 0) smallSides.push(minSide);
    }
  }
  smallSides.sort((a, b) => a - b);
  const medianSmallSide = smallSides.length > 0 ? smallSides[Math.floor(smallSides.length / 2)] : 0;

  if (medianSmallSide >= 80 && medianSmallSide <= 3000) {
    return { unit: 'mm', source: 'heuristic', confidence: 78 };
  }
  if (medianSmallSide >= 8 && medianSmallSide < 80) {
    return { unit: 'cm', source: 'heuristic', confidence: 65 };
  }
  if (medianSmallSide >= 0.08 && medianSmallSide <= 1.2 && maxSpan <= 500) {
    return { unit: 'm', source: 'heuristic', confidence: 75 };
  }

  if (maxSpan > 1000) {
    return { unit: 'mm', source: 'heuristic', confidence: 70 };
  }
  if (maxSpan > 0) {
    return { unit: 'm', source: 'heuristic', confidence: 60 };
  }

  return { unit: 'unknown', source: 'heuristic', confidence: 20 };
}
