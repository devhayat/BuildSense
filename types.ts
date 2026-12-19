export type UserRole = 'Civil Engineer' | 'Contractor' | 'Student' | 'Admin';

export type DrawingUnit = 'mm' | 'cm' | 'm' | 'ft' | 'inch' | 'unknown';

export type ElementClassification =
  | 'wall'
  | 'column'
  | 'slab'
  | 'beam'
  | 'footing'
  | 'opening'
  | 'ignore'
  | 'unknown';

// ============================================================
// AUTH & WORKSPACE TYPES
// ============================================================

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  orgId: string;
  authMode: 'firebase' | 'local';
}

export interface RateCardItem {
  category: string;
  unit: string;
  rate: number;
  notes?: string;
}

export interface RateCard {
  id: string;
  name: string;
  region: string;
  currencySymbol: string;
  rates: Record<string, RateCardItem>;
  updatedAt?: Date;
}

// ============================================================
// CALCULATION & AUDIT TYPES
// ============================================================

/** A single step in a calculation derivation chain */
export interface DerivationStep {
  description: string;
  formula: string;
  inputs: Record<string, number | string>;
  result: number;
  unit: string;
  sourceRef?: string;
}

/** Full derivation for an auditable quantity */
export interface CalculationDerivation {
  steps: DerivationStep[];
  finalQuantity: number;
  finalUnit: string;
  method: 'geometric-measured' | 'rule-of-thumb' | 'ai-estimated' | 'manual-entry';
  confidenceBasis: string;
}

/** Uncertainty band for a quantity */
export interface UncertaintyBand {
  low: number;
  expected: number;
  high: number;
  confidencePercent: number;
  reason: string;
}

// ============================================================
// BOQ, STEEL & ERROR TYPES
// ============================================================

export interface BOQItem {
  id: string;
  category: string;
  description: string;
  quantity: number;
  unit: string;
  rate: number;
  total: number;
  confidence: number;
  reasoning: string;
  uncertaintyReason?: string;
  dataSource: 'measured' | 'ai-estimated' | 'rule-of-thumb' | 'manual' | 'demo';
  derivation?: CalculationDerivation;
  uncertainty?: UncertaintyBand;
  wasteFactor?: number;
  quantityWithWaste?: number;
  /** Geometry traceability links for highlighting in CADViewer */
  linkedPolygonIds?: string[];
  linkedLineIds?: string[];
  linkedCircleIds?: string[];
  rateSource?: string;
}

export interface DesignError {
  id: string;
  severity: 'Critical' | 'Warning' | 'Info';
  location: string;
  issue: string;
  recommendation: string;
  detectedBy: 'geometric-check' | 'ai-analysis' | 'code-compliance' | 'demo';
  linkedEntityIds?: string[];
}

export interface SteelDetail {
  id: string;
  barMark: string;
  elementType?: 'Footing' | 'Column' | 'Beam' | 'Slab' | 'General';
  diameter: number;
  spacing: number;
  cuttingLengthM?: number;
  barCount?: number;
  shape: string;
  totalWeight: number;
  dataSource?: 'measured' | 'rule-of-thumb' | 'manual' | 'demo';
  reasoning?: string;
  linkedPolygonIds?: string[];
}

// ============================================================
// CAD / GEOMETRY TYPES
// ============================================================

export interface Point2D {
  x: number;
  y: number;
}

export interface ExtractedPolygon {
  id: string;
  layer: string;
  points: Point2D[];
  isClosed: boolean;
  area: number;
  perimeter: number;
  centroid: Point2D;
  classification?: ElementClassification;
  sourceBlock?: string;
  tag?: string;
}

export interface ExtractedLine {
  id: string;
  layer: string;
  start: Point2D;
  end: Point2D;
  length: number;
  sourceBlock?: string;
}

export interface ExtractedCircle {
  id: string;
  layer: string;
  center: Point2D;
  radius: number;
  area: number;
  classification?: ElementClassification;
  sourceBlock?: string;
}

export interface ExtractedDimension {
  id: string;
  layer: string;
  text: string;
  value: number;
  unit: string;
  position: Point2D;
}

export interface ExtractedText {
  id: string;
  layer: string;
  text: string;
  position: Point2D;
  height?: number;
  sourceBlock?: string;
}

export interface LayerStat {
  layer: string;
  polygonCount: number;
  lineCount: number;
  circleCount: number;
  textCount: number;
  sampleTags: string[];
}

export interface CADLayerMapping {
  layer: string;
  elementType: ElementClassification;
  thicknessM?: number;
  depthM?: number;
  confidence: number;
  source: 'heuristic' | 'ai' | 'user';
  reasoning?: string;
}

export interface ExtractedGeometry {
  polygons: ExtractedPolygon[];
  lines: ExtractedLine[];
  circles: ExtractedCircle[];
  dimensions: ExtractedDimension[];
  texts: ExtractedText[];
  layers: string[];
  layerStats?: LayerStat[];
  detectedUnit: DrawingUnit;
  unitSource?: 'dxf-header' | 'dimensions' | 'user-override' | 'heuristic';
  unitConfidence?: number;
  scaleToMeters: number;
  /** Optional rendered background image data URL (e.g., from PDF page) */
  previewImageDataUrl?: string;
  /** Real-world width/height in drawing coordinates if from PDF */
  sourceFormat?: 'dxf' | 'dwg' | 'pdf-vector' | 'pdf-raster' | 'image';
  pageIndex?: number;
  pageCount?: number;
  stats: {
    totalEntities: number;
    blocksExpanded: number;
    totalPolygons: number;
    totalLines: number;
    totalCircles: number;
    totalTexts: number;
    boundingBox: { minX: number; minY: number; maxX: number; maxY: number };
  };
}

// ============================================================
// PROJECT, REVISIONS & SIMULATIONS
// ============================================================

export interface PDFPageSummary {
  pageIndex: number;
  label: string;
  widthPt: number;
  heightPt: number;
  vectorCount: number;
  isLikelyVector: boolean;
  snippet: string;
  thumbnailDataUrl: string;
}

export interface DrawingFile {
  id: string;
  filename: string;
  fileType: 'dxf' | 'dwg' | 'pdf' | 'image';
  fileSizeBytes?: number;
  uploadedAt: Date;
  storagePath?: string;
  extractedGeometry?: ExtractedGeometry;
}

export interface ProjectRevision {
  id: string;
  versionLabel: string;
  filename: string;
  fileType: 'dxf' | 'dwg' | 'pdf' | 'image';
  createdAt: Date;
  analysisMode: 'dxf-deterministic' | 'dxf-hybrid-ai' | 'pdf-vector' | 'image-calibrated-ai' | 'demo';
  geometry?: ExtractedGeometry;
  layerMappings?: Record<string, CADLayerMapping>;
  schedules?: StructuralScheduleEntry[];
  boq: BOQItem[];
  steelDetails: SteelDetail[];
  errors: DesignError[];
  totalCost: number;
  storagePath?: string;
}

export interface RevisionVisualDiff {
  addedPolygonIds: string[];
  modifiedPolygonIds: string[];
  unchangedPolygonIds: string[];
  removedPolygons: ExtractedPolygon[];
}

export interface RevisionDiffSummary {
  fromVersion: string;
  toVersion: string;
  deltaTotalCost: number;
  categoryDeltas: {
    category: string;
    unit: string;
    fromQty: number;
    toQty: number;
    deltaQty: number;
    fromCost: number;
    toCost: number;
    deltaCost: number;
  }[];
  geometryChanges: {
    polygonsDelta: number;
    linesDelta: number;
    circlesDelta: number;
    addedLayers: string[];
    removedLayers: string[];
  };
  visualDiff?: RevisionVisualDiff;
}

export type ConcreteGrade = 'M15' | 'M20' | 'M25' | 'M30';
export type MasonryType = 'clay-brick' | 'aac-block';

export interface StructuralScheduleEntry {
  id: string;
  mark: string;
  elementType: 'Column' | 'Footing' | 'Beam' | 'Slab';
  widthMm?: number;
  depthMm?: number;
  thicknessMm?: number;
  mainBarCount?: number;
  mainBarDiaMm?: number;
  tieDiaMm?: number;
  spacingMm?: number;
  rawText: string;
  source: 'cad-text' | 'ai-table' | 'manual';
}

export interface ProcurementMaterialItem {
  id: string;
  material: string;
  specification: string;
  netQuantity: number;
  orderQuantity: number;
  wastePercent: number;
  unit: string;
  altDisplay?: string;
  formula: string;
  sourceCategories: string[];
}

export interface RebarDiameterSummary {
  diameterMm: number;
  weightMT: number;
  weightKg: number;
  lengthM: number;
  bundlesApprox: number;
}

export interface LaborEstimateItem {
  trade: string;
  manDays: number;
  basis: string;
}

export interface ProcurementSchedule {
  concreteGrade: ConcreteGrade;
  masonryType: MasonryType;
  materials: ProcurementMaterialItem[];
  rebarByDiameter: RebarDiameterSummary[];
  labor: LaborEstimateItem[];
  totalConcreteM3: number;
  totalSteelMT: number;
}

export type PlanTierId = 'free' | 'pro' | 'enterprise';

export interface PlanDefinition {
  id: PlanTierId;
  name: string;
  tagline: string;
  priceINR: number;
  priceUSD: number;
  maxProjects: number | null;
  features: string[];
}

export interface BillingSubscription {
  planId: PlanTierId;
  status: 'active' | 'trial' | 'past_due';
  provider: 'local-sandbox' | 'stripe' | 'razorpay';
  maxProjects: number | null;
  updatedAt: Date;
  renewsAt?: Date;
  checkoutSessionId?: string;
}

export interface PaymentMilestone {
  id: string;
  label: string;
  percent: number;
  stageNote?: string;
}

export interface CommercialConfig {
  overheadPct: number;
  profitPct: number;
  contingencyPct: number;
  taxPct: number;
  builtUpAreaSqM?: number;
  clientName?: string;
  firmName?: string;
  firmGstin?: string;
  firmAddress?: string;
  paymentTerms?: string;
  milestones?: PaymentMilestone[];
}

export interface CommercialSummary {
  directSubTotal: number;
  overheadPct: number;
  overheadAmount: number;
  profitPct: number;
  profitAmount: number;
  contingencyPct: number;
  contingencyAmount: number;
  preTaxTotal: number;
  taxPct: number;
  taxAmount: number;
  grandTotal: number;
  effectiveAreaSqM: number;
  effectiveAreaSqFt: number;
  areaSource: 'manual' | 'cad-slab' | 'boq-flooring' | 'unavailable';
  costPerSqM: number;
  costPerSqFt: number;
}

export interface ExecutionScheduleConfig {
  crewSize: number;
  workDaysPerMonth: number;
  startMonthIso?: string;
}

export interface ConstructionPhaseSchedule {
  id: string;
  name: string;
  categories: string[];
  startWeek: number;
  durationWeeks: number;
  endWeek: number;
  phaseCost: number;
  costSharePct: number;
  manDays: number;
  assignedWorkers: number;
  color: string;
}

export interface ScheduleMonthPoint {
  monthIndex: number;
  monthLabel: string;
  plannedWorkCost: number;
  cumulativeCost: number;
  cumulativePercent: number;
  activePhases: string[];
}

export interface ConstructionScheduleSummary {
  phases: ConstructionPhaseSchedule[];
  monthlyCashflow: ScheduleMonthPoint[];
  totalWeeks: number;
  totalMonths: number;
  totalScheduledCost: number;
  peakMonthlyOutflow: number;
  avgMonthlyOutflow: number;
  totalManDays: number;
  crewSize: number;
  workDaysPerMonth: number;
}

export interface VendorSupplierQuote {
  id: string;
  supplierName: string;
  contact?: string;
  /** Map of ProcurementMaterialItem.id or rebar key ("rebar_16") -> quoted unit price */
  rates: Record<string, number>;
}

export interface Project {
  id: string;
  name: string;
  location: string;
  buildingType: string;
  floors: number;
  floorHeight?: number;
  excavationDepth?: number;
  workingSpace?: number;
  slabThickness?: number;
  wallThickness?: number;
  concreteGrade?: ConcreteGrade;
  masonryType?: MasonryType;
  budget: number;
  currencySymbol?: string;
  rateCardId?: string;
  commercial?: CommercialConfig;
  scheduleConfig?: ExecutionScheduleConfig;
  vendorQuotes?: VendorSupplierQuote[];
  timeline: string;
  status: 'Draft' | 'Analyzing' | 'Analyzed' | 'Confirmed' | 'Error';
  createdAt: Date;
  drawingUrl?: string;
  boq?: BOQItem[];
  steelDetails?: SteelDetail[];
  schedules?: StructuralScheduleEntry[];
  errors?: DesignError[];
  drawings?: DrawingFile[];
  revisions?: ProjectRevision[];
  activeRevisionId?: string;
  chatHistory?: ChatMessage[];
  layerMappings?: Record<string, CADLayerMapping>;
  entityOverrides?: Record<string, ElementClassification>;
  unitOverride?: Exclude<DrawingUnit, 'unknown'>;
  analysisMode?: 'dxf-deterministic' | 'dxf-hybrid-ai' | 'pdf-vector' | 'image-calibrated-ai' | 'demo';
  lastAnalyzedAt?: Date;
  lastError?: string;
  isDemoData: boolean;
}

export interface ProjectTemplate {
  id: string;
  name: string;
  buildingType: string;
  floors: number;
  description: string;
  baseBoq: Partial<BOQItem>[];
}

export interface WhatIfPatch {
  summary: string;
  floors?: number;
  floorHeightM?: number;
  slabThicknessM?: number;
  wallThicknessM?: number;
  excavationDepthM?: number;
  footingDepthM?: number;
  steelKgPerM3Multiplier?: number;
  concreteRateMultiplier?: number;
  masonryRateMultiplier?: number;
  steelRateMultiplier?: number;
}

export interface SimulationResult {
  deltaCost: number;
  beforeTotal?: number;
  afterTotal?: number;
  deltaQuantities: { [key: string]: number };
  deltaItems?: {
    category: string;
    unit: string;
    beforeQty: number;
    afterQty: number;
    deltaQty: number;
    deltaCost: number;
  }[];
  impactSummary: string;
  method?: 'deterministic' | 'ai-assisted';
  appliedPatch?: WhatIfPatch;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  persona?: 'Senior Site Engineer' | 'Quantity Surveyor' | 'Consultant';
  error?: boolean;
}
