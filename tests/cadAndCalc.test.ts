import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { parseDXF, parseDimensionValue } from '../services/dxfParser';
import { buildSampleResidentialDXF } from '../services/sampleDxf';
import {
  applyWhatIfPatch,
  buildVendorRFQText,
  calculateConstructionSchedule,
  calculateMaterialProcurement,
  classifyPolygon,
  computeVendorComparison,
  addManualTraceToGeometry,
  computeCommercialSummary,
  diffRevisions,
  extractWallsFromLines,
  generateFullTakeoff,
  parseStructuralSchedulesFromTexts,
} from '../services/calculationEngine';
import {
  buildImportedBOQPreview,
  convertPreviewRowsToBOQItems,
  detectBOQColumns,
  parseCSVTextToGrid,
  parseSpreadsheetBufferToSheets,
} from '../services/boqImporter';
import { buildProjectWorkbook } from '../services/exporter';
import { canCreateNewProject, getDefaultSubscription } from '../services/billing';
import { DEFAULT_RATE_CARDS } from '../constants';
import { ExtractedGeometry, ProjectRevision } from '../types';

describe('DXF Parser & Deterministic Calculation Engine', () => {
  it('parses feet-inches and explicit metric dimension strings accurately', () => {
    expect(parseDimensionValue("12'-6\"")).toEqual({ value: 12.5, unit: 'ft' });
    expect(parseDimensionValue('4500 mm')).toEqual({ value: 4500, unit: 'mm' });
    expect(parseDimensionValue('<>', 3250)).toEqual({ value: 3250, unit: 'unknown' });
  });

  it('expands INSERT blocks, reads $INSUNITS, and measures exact quantities from sample DXF', () => {
    const dxfContent = buildSampleResidentialDXF();
    const geometry = parseDXF(dxfContent);

    expect(geometry.detectedUnit).toBe('mm');
    expect(geometry.unitSource).toBe('dxf-header');
    expect(geometry.scaleToMeters).toBe(0.001);
    expect(geometry.stats.blocksExpanded).toBe(9);
    // 1 slab + 9 footings + 9 expanded columns + 6 beams + 5 openings = 30 polygons
    expect(geometry.polygons.length).toBe(30);

    const takeoff = generateFullTakeoff(geometry, {
      buildingType: 'Residential',
      floors: 4,
      floorHeight: 3.0,
      excavationDepth: 1.5,
      workingSpace: 0.3,
      slabThickness: 0.125,
      wallThickness: 0.23,
      footingDepth: 0.45,
      rateCard: DEFAULT_RATE_CARDS[0],
    });

    const exc = takeoff.boq.find((b) => b.category === 'Excavation');
    const pcc = takeoff.boq.find((b) => b.category === 'PCC');
    const conc = takeoff.boq.find((b) => b.category === 'Concrete');
    const form = takeoff.boq.find((b) => b.category === 'Formwork');
    const steel = takeoff.boq.find((b) => b.category === 'Steel');
    const brick = takeoff.boq.find((b) => b.category === 'Brickwork');
    const flooring = takeoff.boq.find((b) => b.category === 'Flooring');

    // 9 footings of 1.8x1.8m + 0.3m working space each side = 2.4 * 2.4 * 1.5 * 9 = 77.76 m³ (NOT × 4 floors)
    expect(exc?.quantity).toBe(77.76);
    expect(exc?.dataSource).toBe('measured');
    expect(exc?.linkedPolygonIds?.length).toBe(9);

    // PCC: 9 * 1.95 * 1.95 * 0.10 = 3.42225 -> 3.42 m³
    expect(pcc?.quantity).toBe(3.42);

    // Concrete > 0 and includes substructure footings (1x) + superstructure (4x)
    expect(conc).toBeDefined();
    expect(conc!.quantity).toBeGreaterThan(80);
    expect(conc!.rate).toBe(DEFAULT_RATE_CARDS[0].rates.Concrete.rate);
    expect(conc!.total).toBeCloseTo(conc!.quantity * conc!.rate, 0);

    // Formwork, Schedule-driven Steel BBS, Brickwork (with opening deduction), Flooring all generated
    expect(form?.quantity).toBeGreaterThan(0);
    expect(steel?.quantity).toBeGreaterThan(0);
    expect(steel?.dataSource).toBe('measured');
    expect(takeoff.schedules.length).toBe(12); // C1..C9, F1, B1, S1
    expect(takeoff.schedules.filter((s) => s.mainBarDiaMm).length).toBe(4);
    expect(takeoff.steelDetails.length).toBe(6); // F1-MESH, C1-MAIN, C1-TIES, B1-LONG, B1-STIRRUP, S1-MAT
    expect(takeoff.steelDetails.every((s) => s.dataSource === 'measured')).toBe(true);
    expect(brick?.quantity).toBeGreaterThan(0);
    expect(brick?.derivation?.steps.some((s) => s.result < 0)).toBe(true); // openings deducted!
    expect(flooring?.quantity).toBe(432); // 12m * 9m * 4 floors
  });

  it('parses structural schedule callouts, calculates material procurement, and detects schedule/plan mismatches', () => {
    const schedules = parseStructuralSchedulesFromTexts([
      { id: 't1', layer: 'A-ANNO', text: 'C1 300x450 8-#16 8@150', position: { x: 0, y: 0 } },
      { id: 't2', layer: 'A-ANNO', text: 'C2 230x450 2-#10 8@350', position: { x: 1, y: 0 } },
      { id: 't3', layer: 'A-ANNO', text: 'F1 1800x1800x450 #12@150', position: { x: 0, y: 0 } },
    ]);

    expect(schedules.find((s) => s.mark === 'C1')).toMatchObject({
      elementType: 'Column',
      widthMm: 300,
      depthMm: 450,
      mainBarCount: 8,
      mainBarDiaMm: 16,
      tieDiaMm: 8,
      spacingMm: 150,
    });

    const dxfContent = buildSampleResidentialDXF();
    const geometry = parseDXF(dxfContent);
    const takeoff = generateFullTakeoff(geometry, {
      buildingType: 'Residential',
      floors: 4,
      floorHeight: 3.0,
      rateCard: DEFAULT_RATE_CARDS[0],
      schedules,
    });

    // IS 456 errors caught for C2 (<12mm bar, <4 bars, >300mm spacing)
    expect(takeoff.errors.some((e) => e.id === 'err_sch_col_dia_C2')).toBe(true);
    expect(takeoff.errors.some((e) => e.id === 'err_sch_col_cnt_C2')).toBe(true);
    expect(takeoff.errors.some((e) => e.id === 'err_sch_spacing_C2')).toBe(true);

    const procClay = calculateMaterialProcurement({
      boq: takeoff.boq,
      steelDetails: takeoff.steelDetails,
      concreteGrade: 'M25',
      masonryType: 'clay-brick',
      wallThicknessM: 0.23,
    });

    expect(procClay.materials.some((m) => m.id === 'mat_cement' && m.orderQuantity > 500)).toBe(true);
    expect(procClay.materials.some((m) => m.id === 'mat_sand' && m.orderQuantity > 0)).toBe(true);
    expect(procClay.materials.some((m) => m.id === 'mat_agg' && m.orderQuantity > 0)).toBe(true);
    expect(procClay.materials.some((m) => m.id === 'mat_bricks' && m.orderQuantity > 1000)).toBe(true);
    expect(procClay.rebarByDiameter.some((r) => r.diameterMm === 16)).toBe(true);
    expect(procClay.rebarByDiameter.some((r) => r.diameterMm === 8)).toBe(true);
    expect(procClay.labor.length).toBeGreaterThanOrEqual(4);

    const procAac = calculateMaterialProcurement({
      boq: takeoff.boq,
      steelDetails: takeoff.steelDetails,
      concreteGrade: 'M25',
      masonryType: 'aac-block',
      wallThicknessM: 0.2,
    });
    expect(procAac.materials.some((m) => m.id === 'mat_aac' && m.orderQuantity > 0)).toBe(true);

    // Billing quota gating test
    const trial = getDefaultSubscription();
    expect(canCreateNewProject(trial, 2).allowed).toBe(true);
    expect(canCreateNewProject(trial, 3).allowed).toBe(false);
    expect(canCreateNewProject({ ...trial, planId: 'pro', maxProjects: null }, 25).allowed).toBe(true);
  });

  it('extracts closed HATCH boundary polygons without duplicating matching polylines', () => {
    const dxfWithHatch = [
      '0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '6', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES',
      // Standalone HATCH on S-SLAB (4m x 3m = 12 m²)
      '0', 'HATCH', '8', 'S-SLAB', '91', '1', '92', '2', '72', '0', '73', '1', '93', '4',
      '10', '0', '20', '0',
      '10', '4', '20', '0',
      '10', '4', '20', '3',
      '10', '0', '20', '3',
      '97', '0',
      // Matching LWPOLYLINE + duplicate HATCH on S-COL (should keep only 1 column polygon!)
      '0', 'LWPOLYLINE', '8', 'S-COL', '90', '4', '70', '1',
      '10', '0', '20', '0', '10', '0.3', '20', '0', '10', '0.3', '20', '0.45', '10', '0', '20', '0.45',
      '0', 'HATCH', '8', 'S-COL', '91', '1', '92', '2', '72', '0', '73', '1', '93', '4',
      '10', '0', '20', '0', '10', '0.3', '20', '0', '10', '0.3', '20', '0.45', '10', '0', '20', '0.45',
      '97', '0',
      '0', 'ENDSEC', '0', 'EOF',
    ].join('\n');

    const geom = parseDXF(dxfWithHatch);
    expect(geom.polygons.length).toBe(2);
    const slab = geom.polygons.find((p) => p.layer === 'S-SLAB');
    expect(slab?.area).toBeCloseTo(12, 3);
  });

  it('classifies L-shaped walls and large footings (> 4 m²) accurately without misclassifying as slab', () => {
    // 2.5m x 2.5m footing (6.25 m² > 4 m²) should classify as footing, not slab
    const footingPoly = {
      id: 'f_test',
      layer: '0',
      points: [
        { x: 0, y: 0 },
        { x: 2.5, y: 0 },
        { x: 2.5, y: 2.5 },
        { x: 0, y: 2.5 },
      ],
      isClosed: true,
      area: 6.25,
      perimeter: 10,
      centroid: { x: 1.25, y: 1.25 },
    };
    expect(classifyPolygon(footingPoly, 1).type).toBe('footing');

    // L-shaped closed 6-vertex wall (0.23m thick, 5m + 4m legs)
    const lWall = {
      id: 'w_lshape',
      layer: '0',
      points: [
        { x: 0, y: 0 },
        { x: 5, y: 0 },
        { x: 5, y: 0.23 },
        { x: 0.23, y: 0.23 },
        { x: 0.23, y: 4 },
        { x: 0, y: 4 },
      ],
      isClosed: true,
      area: 5 * 0.23 + 3.77 * 0.23,
      perimeter: 18,
      centroid: { x: 1.5, y: 1.5 },
    };
    expect(classifyPolygon(lWall, 1).type).toBe('wall');
  });

  it('pairs parallel double-line walls without double-counting faces', () => {
    const walls = extractWallsFromLines(
      [
        { id: 'l1', layer: 'A-WALL', start: { x: 0, y: 0 }, end: { x: 10, y: 0 }, length: 10 },
        { id: 'l2', layer: 'A-WALL', start: { x: 0, y: 0.23 }, end: { x: 10, y: 0.23 }, length: 10 },
      ],
      1,
      0.23,
    );
    expect(walls.length).toBe(1);
    expect(walls[0].method).toBe('parallel-pair');
    expect(walls[0].lengthM).toBe(10);
    expect(walls[0].thicknessM).toBeCloseTo(0.23, 2);
  });

  it('runs deterministic What-If recalculation and Revision Diff', () => {
    const geometry = parseDXF(buildSampleResidentialDXF());
    const baseCfg = {
      buildingType: 'Residential',
      floors: 4,
      floorHeight: 3.0,
      slabThickness: 0.125,
      rateCard: DEFAULT_RATE_CARDS[0],
    };

    const baseTakeoff = generateFullTakeoff(geometry, baseCfg);
    const sim = applyWhatIfPatch(
      geometry,
      baseCfg,
      { summary: 'Increase slab thickness to 150mm', slabThicknessM: 0.15 },
      baseTakeoff.boq,
    );

    expect(sim.method).toBe('deterministic');
    expect(sim.deltaQuantities.Concrete).toBeGreaterThan(0);
    expect(sim.deltaCost).toBeGreaterThan(0);

    const rev1: ProjectRevision = {
      id: 'r1',
      versionLabel: 'Rev 1',
      filename: 'plan_v1.dxf',
      fileType: 'dxf',
      createdAt: new Date(),
      analysisMode: 'dxf-deterministic',
      geometry,
      boq: baseTakeoff.boq,
      steelDetails: baseTakeoff.steelDetails,
      errors: baseTakeoff.errors,
      totalCost: baseTakeoff.totalCost,
    };

    const expandedTakeoff = generateFullTakeoff(geometry, { ...baseCfg, floors: 5 });
    const rev2: ProjectRevision = {
      ...rev1,
      id: 'r2',
      versionLabel: 'Rev 2',
      boq: expandedTakeoff.boq,
      totalCost: expandedTakeoff.totalCost,
    };

    const diff = diffRevisions(rev1, rev2);
    expect(diff.deltaTotalCost).toBeGreaterThan(0);
    const excDelta = diff.categoryDeltas.find((d) => d.category === 'Excavation');
    expect(excDelta?.deltaQty).toBe(0); // Excavation remains constant when adding floors!
  });

  it('detects overlapping duplicate polygons and undersized columns in audit errors', () => {
    const geom: ExtractedGeometry = {
      polygons: [
        {
          id: 'c1',
          layer: 'S-COL',
          points: [
            { x: 0, y: 0 },
            { x: 0.15, y: 0 },
            { x: 0.15, y: 0.15 },
            { x: 0, y: 0.15 },
          ],
          isClosed: true,
          area: 0.0225,
          perimeter: 0.6,
          centroid: { x: 0.075, y: 0.075 },
        },
        {
          id: 'c2',
          layer: 'S-COL',
          points: [
            { x: 0, y: 0 },
            { x: 0.15, y: 0 },
            { x: 0.15, y: 0.15 },
            { x: 0, y: 0.15 },
          ],
          isClosed: true,
          area: 0.0225,
          perimeter: 0.6,
          centroid: { x: 0.075, y: 0.075 },
        },
      ],
      lines: [],
      circles: [],
      dimensions: [],
      texts: [],
      layers: ['S-COL'],
      detectedUnit: 'm',
      unitSource: 'dxf-header',
      unitConfidence: 95,
      scaleToMeters: 1,
      stats: {
        totalEntities: 2,
        blocksExpanded: 0,
        totalPolygons: 2,
        totalLines: 0,
        totalCircles: 0,
        totalTexts: 0,
        boundingBox: { minX: 0, minY: 0, maxX: 0.15, maxY: 0.15 },
      },
    };

    const takeoff = generateFullTakeoff(geom, {
      buildingType: 'Residential',
      floors: 1,
      rateCard: DEFAULT_RATE_CARDS[0],
    });
    expect(takeoff.errors.some((e) => e.id.includes('overlap'))).toBe(true);
    expect(takeoff.errors.some((e) => e.id.includes('col_dim'))).toBe(true);
  });

  it('builds calibrated raster geometry and deterministic BOQ from manual canvas trace', () => {
    // 1 px = 0.02 m -> 250px x 200px slab is 5.0m x 4.0m (20 m2)
    const afterSlab = addManualTraceToGeometry(undefined, {
      mode: 'polygon',
      classification: 'slab',
      metersPerPixel: 0.02,
      imageWidth: 1000,
      imageHeight: 800,
      points: [
        { x: 100, y: 100 },
        { x: 350, y: 100 },
        { x: 350, y: 300 },
        { x: 100, y: 300 },
      ],
    });

    // 200px wall polyline at 0.02 m/px = 4.0m wall segment
    const afterWall = addManualTraceToGeometry(afterSlab, {
      mode: 'polyline',
      classification: 'wall',
      metersPerPixel: 0.02,
      imageWidth: 1000,
      imageHeight: 800,
      points: [
        { x: 100, y: 100 },
        { x: 300, y: 100 },
      ],
    });

    expect(afterWall.sourceFormat).toBe('image');
    expect(afterWall.scaleToMeters).toBeCloseTo(0.02, 5);
    expect(afterWall.polygons.length).toBe(1);
    expect(afterWall.lines.length).toBe(1);

    const takeoff = generateFullTakeoff(afterWall, {
      buildingType: 'Residential',
      floors: 1,
      floorHeight: 3.0,
      slabThickness: 0.125,
      wallThickness: 0.23,
      rateCard: DEFAULT_RATE_CARDS[0],
    });

    const flooring = takeoff.boq.find((b) => b.category === 'Flooring');
    const brickwork = takeoff.boq.find((b) => b.category === 'Brickwork');
    expect(flooring).toBeDefined();
    expect(flooring!.quantity).toBeGreaterThan(19);
    expect(brickwork).toBeDefined();
    expect(brickwork!.quantity).toBeGreaterThan(2.5); // 4m * 3m * 0.23m
  });

  it('classifies added, modified, unchanged, and removed polygons in visual revision diff', () => {
    const rev1Geo: ExtractedGeometry = {
      polygons: [
        {
          id: 'c_keep',
          layer: 'S-COL',
          points: [
            { x: 0, y: 0 },
            { x: 0.3, y: 0 },
            { x: 0.3, y: 0.3 },
            { x: 0, y: 0.3 },
          ],
          isClosed: true,
          area: 0.09,
          perimeter: 1.2,
          centroid: { x: 0.15, y: 0.15 },
        },
        {
          id: 'c_del',
          layer: 'S-COL',
          points: [
            { x: 8, y: 8 },
            { x: 8.3, y: 8 },
            { x: 8.3, y: 8.3 },
            { x: 8, y: 8.3 },
          ],
          isClosed: true,
          area: 0.09,
          perimeter: 1.2,
          centroid: { x: 8.15, y: 8.15 },
        },
        {
          id: 's_resize',
          layer: 'S-SLAB',
          points: [
            { x: 0, y: 0 },
            { x: 4, y: 0 },
            { x: 4, y: 4 },
            { x: 0, y: 4 },
          ],
          isClosed: true,
          area: 16,
          perimeter: 16,
          centroid: { x: 2, y: 2 },
        },
      ],
      lines: [],
      circles: [],
      dimensions: [],
      texts: [],
      layers: ['S-COL', 'S-SLAB'],
      detectedUnit: 'm',
      unitSource: 'dxf-header',
      unitConfidence: 95,
      scaleToMeters: 1,
      stats: {
        totalEntities: 3,
        blocksExpanded: 0,
        totalPolygons: 3,
        totalLines: 0,
        totalCircles: 0,
        totalTexts: 0,
        boundingBox: { minX: 0, minY: 0, maxX: 8.3, maxY: 8.3 },
      },
    };

    const rev2Geo: ExtractedGeometry = {
      ...rev1Geo,
      polygons: [
        rev1Geo.polygons[0], // unchanged c_keep
        {
          id: 's_resize_v2',
          layer: 'S-SLAB',
          points: [
            { x: 0, y: 0 },
            { x: 6, y: 0 },
            { x: 6, y: 4 },
            { x: 0, y: 4 },
          ],
          isClosed: true,
          area: 24,
          perimeter: 20,
          centroid: { x: 3, y: 2 },
        },
        {
          id: 'c_new',
          layer: 'S-COL',
          points: [
            { x: 5, y: 5 },
            { x: 5.4, y: 5 },
            { x: 5.4, y: 5.4 },
            { x: 5, y: 5.4 },
          ],
          isClosed: true,
          area: 0.16,
          perimeter: 1.6,
          centroid: { x: 5.2, y: 5.2 },
        },
      ],
    };

    const baseCfg = {
      buildingType: 'Residential',
      floors: 1,
      floorHeight: 3.0,
      rateCard: DEFAULT_RATE_CARDS[0],
    };
    const t1 = generateFullTakeoff(rev1Geo, baseCfg);
    const t2 = generateFullTakeoff(rev2Geo, baseCfg);

    const rev1: ProjectRevision = {
      id: 'v1',
      versionLabel: 'Rev 1',
      filename: 'v1.dxf',
      fileType: 'dxf',
      createdAt: new Date(),
      analysisMode: 'dxf-deterministic',
      geometry: rev1Geo,
      boq: t1.boq,
      steelDetails: t1.steelDetails,
      errors: t1.errors,
      totalCost: t1.totalCost,
    };
    const rev2: ProjectRevision = {
      ...rev1,
      id: 'v2',
      versionLabel: 'Rev 2',
      filename: 'v2.dxf',
      geometry: rev2Geo,
      boq: t2.boq,
      totalCost: t2.totalCost,
    };

    const diff = diffRevisions(rev1, rev2);
    expect(diff.visualDiff).toBeDefined();
    expect(diff.visualDiff!.unchangedPolygonIds).toEqual(['c_keep']);
    expect(diff.visualDiff!.modifiedPolygonIds).toEqual(['s_resize_v2']);
    expect(diff.visualDiff!.addedPolygonIds).toEqual(['c_new']);
    expect(diff.visualDiff!.removedPolygons.map((p) => p.id)).toEqual(['c_del']);
  });

  it('computes commercial markups, GST, and per-sqft tender benchmarks deterministically', () => {
    const boq = [
      {
        id: 'b1',
        category: 'Concrete',
        description: 'M25 RCC',
        quantity: 100,
        unit: 'm³',
        rate: 8000,
        total: 800000,
        confidence: 95,
        reasoning: 'Measured',
        dataSource: 'measured' as const,
      },
      {
        id: 'b2',
        category: 'Flooring',
        description: 'Vitrified tiles',
        quantity: 200,
        unit: 'm²',
        rate: 1000,
        total: 200000,
        confidence: 95,
        reasoning: 'Measured',
        dataSource: 'measured' as const,
      },
    ];

    // Direct = 1,000,000; +5% OH (50k) +10% Profit (100k) +3% Cont (30k) = 1,180,000 Pre-Tax
    // +18% GST on 1,180,000 = 212,400 -> Grand Total = 1,392,400
    const summary = computeCommercialSummary(boq, {
      overheadPct: 5,
      profitPct: 10,
      contingencyPct: 3,
      taxPct: 18,
    });

    expect(summary.directSubTotal).toBe(1000000);
    expect(summary.overheadAmount).toBe(50000);
    expect(summary.profitAmount).toBe(100000);
    expect(summary.contingencyAmount).toBe(30000);
    expect(summary.preTaxTotal).toBe(1180000);
    expect(summary.taxAmount).toBe(212400);
    expect(summary.grandTotal).toBe(1392400);
    expect(summary.areaSource).toBe('boq-flooring');
    expect(summary.effectiveAreaSqM).toBe(200);
    expect(summary.costPerSqM).toBeCloseTo(6962, 1);
    expect(summary.costPerSqFt).toBeCloseTo(646.79, 1);
  });

  it('generates white-label Excel quotation workbook with commercial markup and milestone sheets', async () => {
    const boq = [
      {
        id: 'b1',
        category: 'Concrete',
        description: 'M25 RCC',
        quantity: 50,
        unit: 'm³',
        rate: 8000,
        total: 400000,
        confidence: 95,
        reasoning: 'Measured',
        dataSource: 'measured' as const,
      },
    ];
    const commercial = {
      overheadPct: 5,
      profitPct: 10,
      contingencyPct: 0,
      taxPct: 18,
      firmName: 'Apex Civil Builders',
      firmGstin: '27AAACA1234A1Z5',
      clientName: 'Skyline Developers',
    };
    const summary = computeCommercialSummary(boq, commercial);
    const prj = {
      id: 'p_exp',
      name: 'Skyline Tower',
      location: 'Mumbai',
      buildingType: 'Residential',
      floors: 4,
      budget: 1000000,
      timeline: '12 Months',
      status: 'Analyzed' as const,
      createdAt: new Date(),
      isDemoData: false,
    };

    const wb = buildProjectWorkbook(prj, boq, [], [], '₹', undefined, commercial, summary);
    const sheetNames = wb.worksheets.map((s) => s.name);
    expect(sheetNames).toContain('Executive Summary');
    expect(sheetNames).toContain('BOQ Takeoff');
    expect(sheetNames).toContain('Payment Milestones');

    const boqSheet = wb.getWorksheet('BOQ Takeoff')!;
    const grandCell = boqSheet.getCell(`F${boqSheet.rowCount}`);
    expect((grandCell.value as { formula?: string; result?: number }).formula).toContain('+');
    expect((grandCell.value as { formula?: string; result?: number }).result).toBe(summary.grandTotal);

    const buf = await wb.xlsx.writeBuffer();
    expect(buf.byteLength).toBeGreaterThan(2000);
  });

  it('imports client CSV/Excel BOQs, skips summary rows, converts MT-to-kg units, and prices blank rates', async () => {
    const csvText = [
      'Tender Sheet: Skyline Residency',
      'Sl,Particulars / Description,Quantity,Unit,Rate',
      '1,"Providing & placing M25 concrete, pumped",60,cum,',
      '2,Supplying and bending Fe500D TMT reinforcement steel,5000,kg,',
      '3,Electrical wiring & fixtures (client rate),100,sqm,250',
      ',Sub-Total Amount,,,500000',
    ].join('\n');

    const sheet = parseCSVTextToGrid(csvText);
    const colMap = detectBOQColumns(sheet.rows);
    expect(colMap.headerRowIndex).toBe(1);

    const preview = buildImportedBOQPreview({
      rows: sheet.rows,
      colMap,
      rateCard: DEFAULT_RATE_CARDS[0],
      rateMode: 'fill-missing',
    });

    // Summary row ("Sub-Total Amount") skipped automatically
    expect(preview.length).toBe(3);
    expect(preview[0].matchedCategory).toBe('Concrete');
    expect(preview[0].finalRate).toBe(DEFAULT_RATE_CARDS[0].rates.Concrete.rate);

    // Fe500D rate card is ₹68,000/MT -> unit conversion gives ₹68/kg automatically
    expect(preview[1].matchedCategory).toBe('Steel');
    expect(preview[1].unit).toBe('kg');
    expect(preview[1].finalRate).toBe(68);
    expect(preview[1].total).toBe(340000);

    // Client-supplied rate preserved in fill-missing mode
    expect(preview[2].matchedCategory).toBe('Electrical');
    expect(preview[2].finalRate).toBe(250);

    const boqItems = convertPreviewRowsToBOQItems(preview, 'Client_BOQ.csv');
    expect(boqItems.length).toBe(3);
    expect(boqItems.every((i) => i.dataSource === 'manual')).toBe(true);

    // Also verify real ExcelJS .xlsx buffer round-trip parsing
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Client Tender');
    ws.addRow(['Item', 'Scope Description', 'Qty', 'UOM', 'Rate']);
    ws.addRow(['1', '230mm brickwork in CM 1:6', 120, 'sqm', { formula: '1000+350', result: 1350 }]);
    const xlsxBuf = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
    const parsedSheets = await parseSpreadsheetBufferToSheets(xlsxBuf, 'tender.xlsx');
    expect(parsedSheets.length).toBe(1);
    const xlsxColMap = detectBOQColumns(parsedSheets[0].rows);
    const xlsxPreview = buildImportedBOQPreview({
      rows: parsedSheets[0].rows,
      colMap: xlsxColMap,
      rateCard: DEFAULT_RATE_CARDS[0],
      rateMode: 'fill-missing',
    });
    expect(xlsxPreview[0].matchedCategory).toBe('Brickwork');
    expect(xlsxPreview[0].finalRate).toBe(1350);
    expect(xlsxPreview[0].total).toBe(162000);
  });

  it('computes deterministic construction Gantt phases, monthly S-curve, and Excel Schedule sheet', async () => {
    const dxfContent = buildSampleResidentialDXF();
    const geometry = parseDXF(dxfContent);
    const takeoff = generateFullTakeoff(geometry, {
      buildingType: 'Residential',
      floors: 4,
      floorHeight: 3.0,
      rateCard: DEFAULT_RATE_CARDS[0],
    });
    const proc = calculateMaterialProcurement({
      boq: takeoff.boq,
      steelDetails: takeoff.steelDetails,
      concreteGrade: 'M25',
      masonryType: 'clay-brick',
    });
    const commercial = { overheadPct: 5, profitPct: 10, contingencyPct: 3, taxPct: 18 };
    const summary = computeCommercialSummary(takeoff.boq, commercial, geometry, 4);

    const stdSchedule = calculateConstructionSchedule({
      boq: takeoff.boq,
      procurement: proc,
      floors: 4,
      commercialSummary: summary,
      config: { crewSize: 12, workDaysPerMonth: 26, startMonthIso: '2027-01' },
    });

    expect(stdSchedule.phases.length).toBe(4);
    expect(stdSchedule.monthlyCashflow.length).toBe(stdSchedule.totalMonths);
    expect(stdSchedule.monthlyCashflow[0].monthLabel).toBe('Jan 2027');

    // Final cumulative monthly cost must reconcile cleanly to Grand Total (zero rounding drift)
    const lastMonth = stdSchedule.monthlyCashflow[stdSchedule.monthlyCashflow.length - 1];
    expect(lastMonth.cumulativeCost).toBeCloseTo(summary.grandTotal, 1);
    expect(lastMonth.cumulativePercent).toBeCloseTo(100, 1);

    // Doubling crew size reduces or preserves total weeks
    const fastSchedule = calculateConstructionSchedule({
      boq: takeoff.boq,
      procurement: proc,
      floors: 4,
      commercialSummary: summary,
      config: { crewSize: 28, workDaysPerMonth: 26 },
    });
    expect(fastSchedule.totalWeeks).toBeLessThanOrEqual(stdSchedule.totalWeeks);

    const prj = {
      id: 'p_sch',
      name: 'Schedule Project',
      location: 'Pune',
      buildingType: 'Residential',
      floors: 4,
      budget: 10000000,
      timeline: '6 Months',
      status: 'Analyzed' as const,
      createdAt: new Date(),
      isDemoData: false,
    };
    const wb = buildProjectWorkbook(prj, takeoff.boq, takeoff.steelDetails, [], '₹', proc, commercial, summary, stdSchedule);
    expect(wb.worksheets.some((s) => s.name === 'Schedule & Cashflow')).toBe(true);
  });

  it('builds batch-scaled Vendor RFQ text and compares multi-supplier quotes', () => {
    const geometry = parseDXF(buildSampleResidentialDXF());
    const takeoff = generateFullTakeoff(geometry, {
      buildingType: 'Residential',
      floors: 4,
      floorHeight: 3.0,
      rateCard: DEFAULT_RATE_CARDS[0],
    });
    const proc = calculateMaterialProcurement({
      boq: takeoff.boq,
      steelDetails: takeoff.steelDetails,
      concreteGrade: 'M25',
      masonryType: 'clay-brick',
    });

    const rfqHalf = buildVendorRFQText({
      projectName: 'Horizon Plaza',
      location: 'Bengaluru',
      procurement: proc,
      buyerFirm: 'BuildRight Infra',
      batchFactor: 0.5,
      deliveryWindow: '7 Days',
    });
    expect(rfqHalf).toContain('BuildRight Infra');
    expect(rfqHalf).toContain('50% Initial Mobilization Lot');
    expect(rfqHalf).toContain('Fe500D');

    const cementOrder = proc.materials.find((m) => m.id === 'mat_cement')!.orderQuantity;
    const sandOrder = proc.materials.find((m) => m.id === 'mat_sand')!.orderQuantity;

    const comp = computeVendorComparison(proc, [
      {
        id: 'v1',
        supplierName: 'Dealer A',
        rates: { mat_cement: 410, mat_sand: 1800 },
      },
      {
        id: 'v2',
        supplierName: 'Dealer B',
        rates: { mat_cement: 390, mat_sand: 1950 },
      },
    ]);

    const cementLine = comp.lines.find((l) => l.item.id === 'mat_cement')!;
    const sandLine = comp.lines.find((l) => l.item.id === 'mat_sand')!;
    expect(cementLine.bestSupplierId).toBe('v2');
    expect(sandLine.bestSupplierId).toBe('v1');
    expect(comp.optimalSplitTotal).toBeCloseTo(cementOrder * 390 + sandOrder * 1800, 1);
    expect(comp.savingsVsHighest).toBeGreaterThan(0);
  });
});
