import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Ruler,
  ZoomIn,
  ZoomOut,
  X,
} from 'lucide-react';
import {
  ElementClassification,
  ExtractedCircle,
  ExtractedGeometry,
  ExtractedPolygon,
  Point2D,
} from '../types';
import { getOrientedDimensions } from '../services/calculationEngine';

interface CADViewerProps {
  geometry?: ExtractedGeometry;
  classifiedPolygons?: (ExtractedPolygon & { classification: ElementClassification })[];
  classifiedCircles?: (ExtractedCircle & { classification: ElementClassification })[];
  fallbackImageUrl?: string;
  highlightedIds?: Set<string>;
  onOverrideEntity?: (entityId: string, classification: ElementClassification) => void;
  onCalibrateRaster?: (
    metersPerPixel: number,
    summaryNote: string,
    imageDims?: { width: number; height: number },
  ) => void;
  onAddManualTrace?: (trace: {
    mode: 'polygon' | 'polyline';
    points: Point2D[];
    classification: ElementClassification;
    imageDims?: { width: number; height: number };
  }) => void;
  diffOverlay?: {
    addedIds: Set<string>;
    modifiedIds: Set<string>;
    removedPolygons: ExtractedPolygon[];
  };
}

const CLASS_COLORS: Record<ElementClassification, string> = {
  column: '#6366f1',
  footing: '#10b981',
  beam: '#a855f7',
  slab: '#06b6d4',
  wall: '#f59e0b',
  opening: '#f43f5e',
  ignore: '#64748b',
  unknown: '#94a3b8',
};

function pointInPolygon(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export const CADViewer: React.FC<CADViewerProps> = ({
  geometry,
  classifiedPolygons,
  classifiedCircles,
  fallbackImageUrl,
  highlightedIds,
  onOverrideEntity,
  onCalibrateRaster,
  onAddManualTrace,
  diffOverlay,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgImgRef = useRef<HTMLImageElement | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number; moved: boolean } | null>(null);

  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(new Set());
  const [showTexts, setShowTexts] = useState(false);
  const [showLayerMenu, setShowLayerMenu] = useState(false);
  const [selectedPoly, setSelectedPoly] = useState<(ExtractedPolygon & { classification: ElementClassification }) | null>(null);

  // 2-point calibration state for raster/unscaled images
  const [calibrating, setCalibrating] = useState(false);
  const [calibPts, setCalibPts] = useState<Point2D[]>([]);
  const [calibMeters, setCalibMeters] = useState('4.5');

  // Interactive manual CAD/raster trace tool state
  const [traceMode, setTraceMode] = useState<'polygon' | 'polyline' | null>(null);
  const [tracePts, setTracePts] = useState<Point2D[]>([]);
  const [traceClass, setTraceClass] = useState<ElementClassification>('slab');
  const [hoverWorldPt, setHoverWorldPt] = useState<Point2D | null>(null);
  const skipNextFitRef = useRef(false);

  const polygonsToRender = useMemo(() => {
    if (classifiedPolygons && classifiedPolygons.length > 0) return classifiedPolygons;
    return (geometry?.polygons || []).map((p) => ({
      ...p,
      classification: (p.classification || 'unknown') as ElementClassification,
    }));
  }, [classifiedPolygons, geometry]);

  const circlesToRender = useMemo(() => {
    if (classifiedCircles && classifiedCircles.length > 0) return classifiedCircles;
    return (geometry?.circles || []).map((c) => ({
      ...c,
      classification: (c.classification || 'unknown') as ElementClassification,
    }));
  }, [classifiedCircles, geometry]);

  const bgUrl = geometry?.previewImageDataUrl || fallbackImageUrl;

  useEffect(() => {
    if (!bgUrl) {
      bgImgRef.current = null;
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      bgImgRef.current = img;
      drawCanvas();
    };
    img.src = bgUrl;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgUrl]);

  const fitToScreen = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  useEffect(() => {
    if (skipNextFitRef.current) {
      skipNextFitRef.current = false;
      return;
    }
    fitToScreen();
    setSelectedPoly(null);
  }, [geometry]);

  const getWorldTransform = (width: number, height: number) => {
    const pad = 28;
    const rawBb = geometry?.stats?.boundingBox;
    let bb = rawBb ? { ...rawBb } : undefined;
    if (bb && diffOverlay?.removedPolygons.length) {
      for (const rp of diffOverlay.removedPolygons) {
        for (const pt of rp.points) {
          if (pt.x < bb.minX) bb.minX = pt.x;
          if (pt.y < bb.minY) bb.minY = pt.y;
          if (pt.x > bb.maxX) bb.maxX = pt.x;
          if (pt.y > bb.maxY) bb.maxY = pt.y;
        }
      }
    }
    const isRasterImageSpace = geometry?.sourceFormat === 'image' && Boolean(bgImgRef.current);
    const hasGeo =
      !isRasterImageSpace &&
      bb &&
      (Math.abs(bb.maxX - bb.minX) > 1e-6 || Math.abs(bb.maxY - bb.minY) > 1e-6) &&
      (polygonsToRender.length > 0 || (geometry?.lines.length ?? 0) > 0 || circlesToRender.length > 0);

    if (hasGeo && bb) {
      const worldW = Math.max(bb.maxX - bb.minX, 1);
      const worldH = Math.max(bb.maxY - bb.minY, 1);
      const baseScale = Math.min((width - pad * 2) / worldW, (height - pad * 2) / worldH);
      const effScale = baseScale * zoom;
      const cx = (bb.minX + bb.maxX) / 2;
      const cy = (bb.minY + bb.maxY) / 2;

      return {
        hasGeo: true,
        effScale,
        toScreen: (p: Point2D) => ({
          x: width / 2 + pan.x + (p.x - cx) * effScale,
          y: height / 2 + pan.y - (p.y - cy) * effScale,
        }),
        toWorld: (sx: number, sy: number): Point2D => ({
          x: cx + (sx - width / 2 - pan.x) / effScale,
          y: cy - (sy - height / 2 - pan.y) / effScale,
        }),
      };
    }

    // Fallback to image coordinate system
    const imgW = bgImgRef.current?.naturalWidth || width;
    const imgH = bgImgRef.current?.naturalHeight || height;
    const baseScale = Math.min((width - 20) / imgW, (height - 20) / imgH);
    const effScale = baseScale * zoom;
    return {
      hasGeo: false,
      effScale,
      toScreen: (p: Point2D) => ({
        x: width / 2 + pan.x + (p.x - imgW / 2) * effScale,
        y: height / 2 + pan.y + (p.y - imgH / 2) * effScale,
      }),
      toWorld: (sx: number, sy: number): Point2D => ({
        x: imgW / 2 + (sx - width / 2 - pan.x) / effScale,
        y: imgH / 2 + (sy - height / 2 - pan.y) / effScale,
      }),
    };
  };

  const drawCanvas = () => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(260, rect.width);
    const h = Math.max(260, rect.height);
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    // Subtle CAD grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let gx = 0; gx < w; gx += 28) {
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
      ctx.stroke();
    }
    for (let gy = 0; gy < h; gy += 28) {
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    const xform = getWorldTransform(w, h);

    // Draw background PDF/raster image if present
    if (bgImgRef.current) {
      const img = bgImgRef.current;
      if (!xform.hasGeo) {
        const tl = xform.toScreen({ x: 0, y: 0 });
        const br = xform.toScreen({ x: img.naturalWidth, y: img.naturalHeight });
        ctx.drawImage(img, tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      } else if (geometry?.sourceFormat?.startsWith('pdf') && geometry.stats.boundingBox) {
        const bb = geometry.stats.boundingBox;
        const tl = xform.toScreen({ x: bb.minX, y: bb.maxY });
        const br = xform.toScreen({ x: bb.maxX, y: bb.minY });
        ctx.save();
        ctx.globalAlpha = 0.25;
        ctx.drawImage(img, tl.x, tl.y, br.x - tl.x, br.y - tl.y);
        ctx.restore();
      }
    }

    const hasHighlights = Boolean(highlightedIds && highlightedIds.size > 0);

    // Draw lines
    for (const line of geometry?.lines || []) {
      if (hiddenLayers.has(line.layer)) continue;
      const isHi = highlightedIds?.has(line.id);
      const p1 = xform.toScreen(line.start);
      const p2 = xform.toScreen(line.end);

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      if (isHi) {
        ctx.strokeStyle = '#22d3ee';
        ctx.lineWidth = 3;
        ctx.globalAlpha = 1;
      } else {
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.1;
        ctx.globalAlpha = hasHighlights ? 0.2 : 0.75;
      }
      ctx.stroke();
    }

    // Draw polygons
    for (const poly of polygonsToRender) {
      if (hiddenLayers.has(poly.layer)) continue;
      if (poly.points.length < 3) continue;

      const isHi = highlightedIds?.has(poly.id);
      const isSelected = selectedPoly?.id === poly.id;
      const isDiffAdded = diffOverlay?.addedIds.has(poly.id);
      const isDiffMod = diffOverlay?.modifiedIds.has(poly.id);
      const baseColor = isDiffAdded
        ? '#22c55e'
        : isDiffMod
          ? '#f59e0b'
          : diffOverlay
            ? '#64748b'
            : CLASS_COLORS[poly.classification] || CLASS_COLORS.unknown;

      ctx.beginPath();
      const first = xform.toScreen(poly.points[0]);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < poly.points.length; i++) {
        const pt = xform.toScreen(poly.points[i]);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();

      ctx.globalAlpha =
        isHi || isSelected
          ? 0.45
          : isDiffAdded || isDiffMod
            ? 0.36
            : diffOverlay
              ? 0.06
              : hasHighlights
                ? 0.08
                : poly.classification === 'ignore'
                  ? 0.06
                  : 0.22;
      ctx.fillStyle = isHi ? '#22d3ee' : baseColor;
      ctx.fill();

      ctx.globalAlpha =
        isHi || isSelected
          ? 1
          : isDiffAdded || isDiffMod
            ? 0.98
            : diffOverlay
              ? 0.32
              : hasHighlights
                ? 0.18
                : poly.classification === 'ignore'
                  ? 0.25
                  : 0.9;
      ctx.strokeStyle = isSelected ? '#ffffff' : isHi ? '#22d3ee' : baseColor;
      ctx.lineWidth = isSelected ? 2.5 : isHi || isDiffAdded || isDiffMod ? 2.4 : 1.3;
      if (poly.classification === 'ignore' && !isDiffAdded && !isDiffMod) ctx.setLineDash([4, 4]);
      else ctx.setLineDash([]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Draw removed polygons from baseline revision (dashed red ghost outline)
    if (diffOverlay?.removedPolygons.length) {
      for (const remPoly of diffOverlay.removedPolygons) {
        if (remPoly.points.length < 3) continue;
        ctx.beginPath();
        const first = xform.toScreen(remPoly.points[0]);
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < remPoly.points.length; i++) {
          const pt = xform.toScreen(remPoly.points[i]);
          ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();

        ctx.globalAlpha = 0.24;
        ctx.fillStyle = '#ef4444';
        ctx.fill();

        ctx.globalAlpha = 0.95;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([6, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Draw circles
    for (const circle of circlesToRender) {
      if (hiddenLayers.has(circle.layer)) continue;
      const isHi = highlightedIds?.has(circle.id);
      const center = xform.toScreen(circle.center);
      const rPx = Math.max(2, circle.radius * xform.effScale);
      const color = CLASS_COLORS[circle.classification] || CLASS_COLORS.unknown;

      ctx.beginPath();
      ctx.arc(center.x, center.y, rPx, 0, Math.PI * 2);
      ctx.globalAlpha = isHi ? 1 : hasHighlights ? 0.2 : 0.85;
      ctx.strokeStyle = isHi ? '#22d3ee' : color;
      ctx.lineWidth = isHi ? 2.5 : 1.4;
      ctx.stroke();
    }

    // Draw CAD labels when toggled
    if (showTexts && geometry?.texts) {
      ctx.globalAlpha = 0.85;
      ctx.font = '10px JetBrains Mono, monospace';
      ctx.fillStyle = '#cbd5e1';
      for (const t of geometry.texts.slice(0, 120)) {
        if (hiddenLayers.has(t.layer)) continue;
        const pos = xform.toScreen(t.position);
        ctx.fillText(t.text.slice(0, 24), pos.x, pos.y);
      }
    }

    // Calibration line overlay
    if (calibrating && calibPts.length > 0) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#fbbf24';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      calibPts.forEach((p) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fill();
      });
      if (calibPts.length === 2) {
        ctx.beginPath();
        ctx.moveTo(calibPts[0].x, calibPts[0].y);
        ctx.lineTo(calibPts[1].x, calibPts[1].y);
        ctx.stroke();
      }
    }

    // Active manual trace preview overlay
    if (traceMode && tracePts.length > 0) {
      const screenPts = tracePts.map((pt) => xform.toScreen(pt));
      const hoverScreen = hoverWorldPt ? xform.toScreen(hoverWorldPt) : null;

      if (traceMode === 'polygon' && screenPts.length >= 3) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(screenPts[0].x, screenPts[0].y);
        for (let i = 1; i < screenPts.length; i++) {
          ctx.lineTo(screenPts[i].x, screenPts[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = '#22d3ee';
        ctx.globalAlpha = 0.2;
        ctx.fill();
        ctx.restore();
      }

      ctx.save();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(screenPts[0].x, screenPts[0].y);
      for (let i = 1; i < screenPts.length; i++) {
        ctx.lineTo(screenPts[i].x, screenPts[i].y);
      }
      ctx.stroke();

      if (hoverScreen) {
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(screenPts[screenPts.length - 1].x, screenPts[screenPts.length - 1].y);
        ctx.lineTo(hoverScreen.x, hoverScreen.y);
        if (traceMode === 'polygon' && screenPts.length >= 2) {
          ctx.lineTo(screenPts[0].x, screenPts[0].y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      } else if (traceMode === 'polygon' && screenPts.length >= 3) {
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(screenPts[screenPts.length - 1].x, screenPts[screenPts.length - 1].y);
        ctx.lineTo(screenPts[0].x, screenPts[0].y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      screenPts.forEach((sp, idx) => {
        ctx.fillStyle = idx === 0 ? '#facc15' : '#22d3ee';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, idx === 0 ? 5.5 : 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });

      // Live segment readout pill near cursor or last vertex
      const anchor = hoverScreen || screenPts[screenPts.length - 1];
      const worldRef = hoverWorldPt || tracePts[tracePts.length - 1];
      const segDist = Math.hypot(
        worldRef.x - tracePts[tracePts.length - 1].x,
        worldRef.y - tracePts[tracePts.length - 1].y,
      );
      const scaleM = geometry?.scaleToMeters || 0;
      const pillLabel =
        segDist > 0.5
          ? scaleM > 0
            ? `${(segDist * scaleM).toFixed(2)} m`
            : `${segDist.toFixed(0)} px`
          : `${tracePts.length} pt${tracePts.length > 1 ? 's' : ''}`;
      ctx.font = 'bold 11px ui-monospace, SFMono-Regular, monospace';
      const tw = ctx.measureText(pillLabel).width + 12;
      const bx = Math.min(w - tw - 8, Math.max(8, anchor.x + 10));
      const by = Math.max(24, anchor.y - 12);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
      ctx.fillRect(bx, by - 14, tw, 18);
      ctx.fillStyle = '#67e8f9';
      ctx.fillText(pillLabel, bx + 6, by - 1);
      ctx.restore();
    }

    ctx.restore();
  };

  useEffect(() => {
    drawCanvas();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometry, polygonsToRender, circlesToRender, zoom, pan, hiddenLayers, highlightedIds, selectedPoly, showTexts, calibrating, calibPts, traceMode, tracePts, traceClass, hoverWorldPt, diffOverlay]);

  useEffect(() => {
    const onResize = () => drawCanvas();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    setZoom((z) => Math.max(0.25, Math.min(20, z * factor)));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
      moved: false,
    };
    setIsDragging(true);
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    if (Math.hypot(dx, dy) > 4) {
      dragStartRef.current.moved = true;
      setPan({ x: dragStartRef.current.panX + dx, y: dragStartRef.current.panY + dy });
    }
  };

  const finishManualTrace = (ptsOverride?: Point2D[]) => {
    const pts = ptsOverride ?? tracePts;
    if (!traceMode || !onAddManualTrace) return;
    if (traceMode === 'polygon' && pts.length < 3) return;
    if (traceMode === 'polyline' && pts.length < 2) return;

    const imageDims = bgImgRef.current
      ? {
          width: bgImgRef.current.naturalWidth || 1000,
          height: bgImgRef.current.naturalHeight || 800,
        }
      : undefined;

    skipNextFitRef.current = true;
    onAddManualTrace({
      mode: traceMode,
      points: pts,
      classification: traceClass,
      imageDims,
    });
    setTracePts([]);
    setHoverWorldPt(null);
    setTraceMode(null);
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !traceMode) return;

    const handleMove = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left;
      const sy = ev.clientY - rect.top;
      const xform = getWorldTransform(rect.width, rect.height);
      setHoverWorldPt(xform.toWorld(sx, sy));
    };

    const handleDblClick = (ev: MouseEvent) => {
      ev.preventDefault();
      finishManualTrace();
    };

    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setTraceMode(null);
        setTracePts([]);
        setHoverWorldPt(null);
      } else if (ev.key === 'Backspace' || (ev.key.toLowerCase() === 'z' && (ev.ctrlKey || ev.metaKey))) {
        setTracePts((prev) => prev.slice(0, -1));
      } else if (ev.key === 'Enter') {
        finishManualTrace();
      }
    };

    canvas.addEventListener('mousemove', handleMove);
    canvas.addEventListener('dblclick', handleDblClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      canvas.removeEventListener('mousemove', handleMove);
      canvas.removeEventListener('dblclick', handleDblClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [traceMode, tracePts, traceClass, zoom, pan, geometry]);

  const handleMouseUp = (e: React.MouseEvent) => {
    const wasClick = dragStartRef.current && !dragStartRef.current.moved;
    setIsDragging(false);
    dragStartRef.current = null;
    if (!wasClick || !canvasRef.current) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    if (calibrating) {
      setCalibPts((prev) => (prev.length >= 2 ? [{ x: sx, y: sy }] : [...prev, { x: sx, y: sy }]));
      return;
    }

    if (traceMode) {
      const xform = getWorldTransform(rect.width, rect.height);
      const worldPt = xform.toWorld(sx, sy);
      setTracePts((prev) => {
        if (prev.length > 0) {
          const prevScreen = xform.toScreen(prev[prev.length - 1]);
          if (Math.hypot(prevScreen.x - sx, prevScreen.y - sy) < 4) return prev;
        }
        return [...prev, worldPt];
      });
      return;
    }

    if (!geometry) return;
    const xform = getWorldTransform(rect.width, rect.height);
    const worldPt = xform.toWorld(sx, sy);

    // Find smallest polygon containing click point
    const matches = polygonsToRender
      .filter((p) => !hiddenLayers.has(p.layer) && p.points.length >= 3 && pointInPolygon(worldPt, p.points))
      .sort((a, b) => a.area - b.area);

    setSelectedPoly(matches[0] || null);
  };

  const applyCalibration = () => {
    if (calibPts.length !== 2 || !canvasRef.current || !onCalibrateRaster) return;
    const realM = parseFloat(calibMeters);
    if (!isFinite(realM) || realM <= 0) return;

    const rect = canvasRef.current.getBoundingClientRect();
    const xform = getWorldTransform(rect.width, rect.height);
    const p1 = xform.toWorld(calibPts[0].x, calibPts[0].y);
    const p2 = xform.toWorld(calibPts[1].x, calibPts[1].y);
    const pixelDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (pixelDist <= 1) return;

    const metersPerPixel = realM / pixelDist;
    const imageDims = bgImgRef.current
      ? {
          width: bgImgRef.current.naturalWidth || 1000,
          height: bgImgRef.current.naturalHeight || 800,
        }
      : undefined;
    onCalibrateRaster(
      metersPerPixel,
      `Calibrated 2-point reference: ${realM}m across ${pixelDist.toFixed(0)}px (1px = ${(metersPerPixel * 1000).toFixed(2)}mm).`,
      imageDims,
    );
    setCalibrating(false);
    setCalibPts([]);
  };

  const toggleLayer = (layer: string) => {
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) next.delete(layer);
      else next.add(layer);
      return next;
    });
  };

  const selectedDims = useMemo(() => {
    if (!selectedPoly || !geometry) return null;
    return getOrientedDimensions(selectedPoly.points, geometry.scaleToMeters || 1);
  }, [selectedPoly, geometry]);

  return (
    <div ref={containerRef} className="relative w-full h-80 lg:h-96 bg-slate-950 rounded-[2rem] overflow-hidden border border-slate-800 shadow-xl select-none">
      <canvas
        ref={canvasRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={() => setIsDragging(false)}
        className={`w-full h-full block ${calibrating ? 'cursor-crosshair' : isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
      />

      {/* Top-left CAD status pill */}
      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-2 pointer-events-none">
        <span className="bg-slate-900/90 backdrop-blur text-white text-[10px] font-black uppercase tracking-wider px-3 py-1.5 rounded-xl border border-slate-700">
          {geometry
            ? `${geometry.stats.totalPolygons} Polys • ${geometry.stats.totalLines} Lines • Unit: ${geometry.detectedUnit}`
            : bgUrl
              ? 'Raster Drawing'
              : 'No CAD Loaded'}
        </span>
      </div>

      {/* Top-right Toolbar */}
      <div className="absolute top-3 right-3 flex items-center gap-1.5 bg-slate-900/90 backdrop-blur p-1.5 rounded-xl border border-slate-700">
        <button
          onClick={() => setZoom((z) => Math.min(20, z * 1.25))}
          title="Zoom In"
          className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
        >
          <ZoomIn size={15} />
        </button>
        <button
          onClick={() => setZoom((z) => Math.max(0.25, z * 0.8))}
          title="Zoom Out"
          className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
        >
          <ZoomOut size={15} />
        </button>
        <button
          onClick={fitToScreen}
          title="Fit Drawing"
          className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg"
        >
          <Maximize2 size={15} />
        </button>
        {geometry && geometry.layers.length > 0 && (
          <button
            onClick={() => setShowLayerMenu((v) => !v)}
            title="Toggle CAD Layers"
            className={`px-2 py-1 text-[10px] font-bold rounded-lg flex items-center gap-1 ${
              showLayerMenu ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            {hiddenLayers.size > 0 ? <EyeOff size={13} /> : <Eye size={13} />}
            Layers ({geometry.layers.length})
          </button>
        )}
        {geometry && geometry.texts.length > 0 && (
          <button
            onClick={() => setShowTexts((v) => !v)}
            className={`px-2 py-1 text-[10px] font-bold rounded-lg ${
              showTexts ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            Tags
          </button>
        )}
        {onAddManualTrace && (geometry || bgUrl) && (
          <>
            <button
              onClick={() => {
                setCalibrating(false);
                setCalibPts([]);
                setSelectedPoly(null);
                setTraceClass('slab');
                setTracePts([]);
                setHoverWorldPt(null);
                setTraceMode((m) => (m === 'polygon' ? null : 'polygon'));
              }}
              title="Trace enclosed slab, footing, column or opening polygon"
              className={`px-2 py-1 text-[10px] font-bold rounded-lg flex items-center gap-1 ${
                traceMode === 'polygon' ? 'bg-cyan-500 text-slate-950' : 'text-cyan-300 hover:bg-slate-800'
              }`}
            >
              <Crosshair size={13} />
              Trace Area
            </button>
            <button
              onClick={() => {
                setCalibrating(false);
                setCalibPts([]);
                setSelectedPoly(null);
                setTraceClass('wall');
                setTracePts([]);
                setHoverWorldPt(null);
                setTraceMode((m) => (m === 'polyline' ? null : 'polyline'));
              }}
              title="Trace linear wall or beam centerline"
              className={`px-2 py-1 text-[10px] font-bold rounded-lg flex items-center gap-1 ${
                traceMode === 'polyline' ? 'bg-cyan-500 text-slate-950' : 'text-cyan-300 hover:bg-slate-800'
              }`}
            >
              <Ruler size={13} />
              Trace Wall
            </button>
          </>
        )}
        {onCalibrateRaster && bgUrl && (!geometry?.polygons.length || geometry?.sourceFormat === 'image') && (
          <button
            onClick={() => {
              setTraceMode(null);
              setTracePts([]);
              setHoverWorldPt(null);
              setCalibrating((c) => !c);
              setCalibPts([]);
            }}
            className={`px-2 py-1 text-[10px] font-bold rounded-lg flex items-center gap-1 ${
              calibrating ? 'bg-amber-500 text-slate-950' : 'text-amber-300 hover:bg-slate-800'
            }`}
          >
            <Ruler size={13} />
            Calibrate
          </button>
        )}
      </div>

      {/* Layer Drawer */}
      {showLayerMenu && geometry && (
        <div className="absolute top-14 right-3 w-56 max-h-52 overflow-y-auto bg-slate-900/95 backdrop-blur border border-slate-700 rounded-2xl p-3 space-y-1.5 z-20 shadow-2xl">
          <div className="flex items-center justify-between text-[10px] font-black text-slate-400 uppercase tracking-wider pb-1 border-b border-slate-800">
            <span>CAD Layers</span>
            <button onClick={() => setShowLayerMenu(false)} className="text-slate-400 hover:text-white">
              <X size={12} />
            </button>
          </div>
          {geometry.layers.map((layer) => {
            const visible = !hiddenLayers.has(layer);
            return (
              <button
                key={layer}
                onClick={() => toggleLayer(layer)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium ${
                  visible ? 'bg-slate-800 text-slate-100' : 'text-slate-500 bg-slate-950'
                }`}
              >
                <span className="truncate">{layer}</span>
                {visible ? <Eye size={13} className="text-emerald-400 shrink-0" /> : <EyeOff size={13} className="shrink-0" />}
              </button>
            );
          })}
        </div>
      )}

      {/* Legend Bar (bottom-right) */}
      {geometry && (
        <div className="absolute bottom-3 right-3 hidden sm:flex flex-wrap gap-1.5 bg-slate-900/85 backdrop-blur px-2.5 py-1.5 rounded-xl border border-slate-800 text-[9px] font-bold text-slate-300">
          {diffOverlay ? (
            <>
              <span className="inline-flex items-center gap-1 text-emerald-400">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                +Added
              </span>
              <span className="inline-flex items-center gap-1 text-amber-300">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                ~Modified
              </span>
              <span className="inline-flex items-center gap-1 text-red-400">
                <span className="w-2 h-2 rounded-full border border-dashed border-red-400 bg-red-500/40" />
                -Removed
              </span>
              <span className="inline-flex items-center gap-1 text-slate-400">
                <span className="w-2 h-2 rounded-full bg-slate-500" />
                Unchanged
              </span>
            </>
          ) : (
            (['column', 'footing', 'beam', 'slab', 'wall', 'opening'] as ElementClassification[]).map((cls) => (
              <span key={cls} className="inline-flex items-center gap-1 capitalize">
                <span className="w-2 h-2 rounded-full" style={{ backgroundColor: CLASS_COLORS[cls] }} />
                {cls}
              </span>
            ))
          )}
        </div>
      )}

      {/* Selected Polygon Inspector + 1-Click Reclassify */}
      {selectedPoly && geometry && (
        <div className="absolute bottom-3 left-3 max-w-xs bg-slate-900/95 backdrop-blur border border-slate-700 rounded-2xl p-3.5 text-white shadow-2xl z-20 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[10px] font-black uppercase tracking-wider text-indigo-400">
                {selectedPoly.id} • Layer: {selectedPoly.layer}
              </p>
              {selectedDims && (
                <p className="text-xs text-slate-300 font-mono mt-0.5">
                  {selectedDims.shortSideM.toFixed(2)}m × {selectedDims.longSideM.toFixed(2)}m (
                  {(selectedPoly.area * (geometry.scaleToMeters ** 2)).toFixed(2)} m²)
                </p>
              )}
            </div>
            <button onClick={() => setSelectedPoly(null)} className="text-slate-400 hover:text-white">
              <X size={14} />
            </button>
          </div>
          {onOverrideEntity && (
            <div className="flex flex-wrap gap-1 pt-1">
              {(['column', 'footing', 'beam', 'slab', 'wall', 'opening', 'ignore'] as ElementClassification[]).map((cls) => (
                <button
                  key={cls}
                  onClick={() => {
                    onOverrideEntity(selectedPoly.id, cls);
                    setSelectedPoly({ ...selectedPoly, classification: cls });
                  }}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                    selectedPoly.classification === cls
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {cls}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2-Point Raster Scale Calibration Banner */}
      {calibrating && (
        <div className="absolute bottom-3 left-3 right-3 bg-slate-900/95 border border-amber-400/50 rounded-2xl p-3 text-white flex flex-wrap items-center justify-between gap-3 z-20">
          <div className="flex items-center gap-2 text-xs">
            <Crosshair size={16} className="text-amber-400" />
            <span>
              {calibPts.length === 0 && 'Click Point 1 on a known dimension line.'}
              {calibPts.length === 1 && 'Click Point 2 to complete the reference span.'}
              {calibPts.length === 2 && 'Enter real distance (meters) between the 2 points:'}
            </span>
          </div>
          {calibPts.length === 2 && (
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.1"
                value={calibMeters}
                onChange={(e) => setCalibMeters(e.target.value)}
                className="w-20 bg-slate-800 border border-slate-600 rounded-lg px-2 py-1 text-xs font-bold text-white"
              />
              <span className="text-xs text-slate-400">m</span>
              <button
                onClick={applyCalibration}
                className="px-3 py-1 bg-amber-500 text-slate-950 font-black text-xs rounded-lg hover:bg-amber-400"
              >
                Lock Scale
              </button>
            </div>
          )}
        </div>
      )}

      {/* Interactive Manual Trace / Measure Banner */}
      {traceMode && (
        <div className="absolute bottom-3 left-3 right-3 bg-slate-900/95 backdrop-blur border border-cyan-400/50 rounded-2xl p-3 text-white flex flex-wrap items-center justify-between gap-2 z-20 shadow-2xl">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Crosshair size={15} className="text-cyan-400 shrink-0" />
            <span className="font-bold text-cyan-200">
              {traceMode === 'polygon' ? 'Area Trace' : 'Wall/Beam Trace'} ({tracePts.length} pts)
            </span>
            {(() => {
              const scale = geometry?.scaleToMeters || 0;
              if (traceMode === 'polygon' && tracePts.length >= 3) {
                let shoelace = 0;
                for (let i = 0; i < tracePts.length; i++) {
                  const j = (i + 1) % tracePts.length;
                  shoelace += tracePts[i].x * tracePts[j].y - tracePts[j].x * tracePts[i].y;
                }
                const rawArea = Math.abs(shoelace) / 2;
                return (
                  <span className="font-mono text-emerald-300 bg-slate-800 px-2 py-0.5 rounded-md">
                    {scale > 0 ? `${(rawArea * scale * scale).toFixed(2)} m²` : `${rawArea.toFixed(0)} px²`}
                  </span>
                );
              }
              if (tracePts.length >= 2) {
                let len = 0;
                for (let i = 0; i < tracePts.length - 1; i++) {
                  len += Math.hypot(tracePts[i + 1].x - tracePts[i].x, tracePts[i + 1].y - tracePts[i].y);
                }
                return (
                  <span className="font-mono text-emerald-300 bg-slate-800 px-2 py-0.5 rounded-md">
                    {scale > 0 ? `${(len * scale).toFixed(2)} m` : `${len.toFixed(0)} px`}
                  </span>
                );
              }
              return <span className="text-slate-400">Click corners on drawing; dbl-click or Finish.</span>;
            })()}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={traceClass}
              onChange={(e) => setTraceClass(e.target.value as ElementClassification)}
              className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-[11px] font-bold text-white capitalize"
            >
              {(traceMode === 'polygon'
                ? (['slab', 'footing', 'column', 'beam', 'wall', 'opening'] as ElementClassification[])
                : (['wall', 'beam'] as ElementClassification[])
              ).map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
            <button
              onClick={() => setTracePts((prev) => prev.slice(0, -1))}
              disabled={tracePts.length === 0}
              className="px-2 py-1 rounded-lg bg-slate-800 text-slate-300 text-[11px] font-bold disabled:opacity-40 hover:bg-slate-700"
            >
              Undo
            </button>
            <button
              onClick={() => finishManualTrace()}
              disabled={traceMode === 'polygon' ? tracePts.length < 3 : tracePts.length < 2}
              className="px-2.5 py-1 rounded-lg bg-cyan-500 text-slate-950 font-black text-[11px] disabled:opacity-40 hover:bg-cyan-400"
            >
              Finish
            </button>
            <button
              onClick={() => {
                setTraceMode(null);
                setTracePts([]);
                setHoverWorldPt(null);
              }}
              className="p-1 text-slate-400 hover:text-white"
              title="Cancel trace"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
