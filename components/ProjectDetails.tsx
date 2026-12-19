import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BOQItem,
  CADLayerMapping,
  CommercialConfig,
  ConcreteGrade,
  DrawingUnit,
  ElementClassification,
  ExecutionScheduleConfig,
  ExtractedGeometry,
  MasonryType,
  PDFPageSummary,
  Project,
  ProjectRevision,
  RateCard,
  SteelDetail,
  StructuralScheduleEntry,
  VendorSupplierQuote,
  WhatIfPatch,
} from '../types';
import {
  ArrowLeft,
  Upload,
  FileText,
  Activity,
  ShieldAlert,
  Volume2,
  Download,
  Package,
  PieChart as PieChartIcon,
  X,
  CheckCircle,
  TrendingUp,
  Edit3,
  MapPin,
  Square,
  RefreshCcw,
  FileJson,
  FileSpreadsheet,
  FileType,
  FileText as FileTextIcon,
  Layers,
  GitCompare,
  Sparkles,
  AlertTriangle,
  SlidersHorizontal,
  Truck,
  CalendarClock,
} from 'lucide-react';
import { BOQTable } from './BOQTable';
import { ErrorDetector } from './ErrorDetector';
import { WhatIfSimulator } from './WhatIfSimulator';
import { CADViewer } from './CADViewer';
import { ProcurementPanel } from './ProcurementPanel';
import { ScheduleCashflowPanel } from './ScheduleCashflowPanel';
import { ImportBOQModal } from './ImportBOQModal';
import { geminiService, decodeBase64, decodeAudioData } from '../services/gemini';
import { DEFAULT_RATE_CARDS, MOCK_BOQ, MOCK_STEEL_DETAILS, getRoleTheme } from '../constants';
import { parseCADUpload, inspectPDFPages } from '../services/cadApi';
import { getScaleToMeters } from '../services/dxfParser';
import { buildSampleResidentialDXF } from '../services/sampleDxf';
import { AppSettings } from '../services/storage';
import {
  calculateConstructionSchedule,
  calculateMaterialProcurement,
  classifyLayerByRules,
  addManualTraceToGeometry,
  computeCommercialSummary,
  DEFAULT_COMMERCIAL_CONFIG,
  DEFAULT_EXECUTION_SCHEDULE_CONFIG,
  DEFAULT_PAYMENT_MILESTONES,
  diffRevisions,
  generateFullTakeoff,
  mergeSchedules,
  parseStructuralSchedulesFromTexts,
  TakeoffConfig,
} from '../services/calculationEngine';
import {
  exportProjectCSV,
  exportProjectExcel,
  exportProjectJSON,
  printProjectPDFReport,
} from '../services/exporter';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, Legend } from 'recharts';

interface ProjectDetailsProps {
  project: Project;
  onBack: () => void;
  userRole: string;
  rateCards: RateCard[];
  appSettings?: AppSettings;
  updateProject: (p: Project) => void;
  onUploadFileToCloud?: (projectId: string, revisionId: string, file: File) => Promise<{ storagePath?: string; downloadUrl?: string }>;
}

export const ProjectDetails: React.FC<ProjectDetailsProps> = ({
  project,
  onBack,
  userRole,
  rateCards,
  appSettings,
  updateProject,
  onUploadFileToCloud,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<
    'boq' | 'procurement' | 'schedule' | 'steel' | 'costs' | 'errors' | 'what-if' | 'diff'
  >('boq');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisPhase, setAnalysisPhase] = useState('');
  const [analysisNotice, setAnalysisNotice] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(project.lastError || null);

  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(new Set());
  const [selectedBoqItemId, setSelectedBoqItemId] = useState<string | null>(null);

  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showSteelManualModal, setShowSteelManualModal] = useState(false);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [newScheduleText, setNewScheduleText] = useState('');
  const [showLayerModal, setShowLayerModal] = useState(false);
  const [pendingPdfFile, setPendingPdfFile] = useState<File | null>(null);
  const [pdfPages, setPdfPages] = useState<PDFPageSummary[]>([]);
  const [pdfScaleChoice, setPdfScaleChoice] = useState<string>('auto');

  const [exportOptions, setExportOptions] = useState({
    format: 'xlsx',
    columns: ['Category', 'Description', 'Quantity', 'Unit', 'Rate', 'Total'],
  });

  const [newSteel, setNewSteel] = useState({
    barMark: '',
    elementType: 'Column' as SteelDetail['elementType'],
    diameter: 16,
    spacing: 150,
    shape: 'Straight',
    totalWeight: 0,
  });

  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const theme = getRoleTheme(userRole);
  const COLORS = ['#4F46E5', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6', '#06B6D4', '#EC4899'];

  // Active revision & geometry
  const activeRevision: ProjectRevision | undefined = useMemo(() => {
    if (!project.revisions || project.revisions.length === 0) return undefined;
    return (
      project.revisions.find((r) => r.id === project.activeRevisionId) ||
      project.revisions[project.revisions.length - 1]
    );
  }, [project.revisions, project.activeRevisionId]);

  const activeGeometry: ExtractedGeometry | undefined = useMemo(() => {
    return (
      activeRevision?.geometry ||
      project.drawings?.[project.drawings.length - 1]?.extractedGeometry
    );
  }, [activeRevision, project.drawings]);

  const activeRateCard = useMemo(() => {
    const cards = rateCards.length > 0 ? rateCards : DEFAULT_RATE_CARDS;
    return cards.find((c) => c.id === project.rateCardId) || cards[0];
  }, [rateCards, project.rateCardId]);

  const currencySymbol = project.currencySymbol || activeRateCard.currencySymbol || '₹';

  const boqData = useMemo(() => {
    if (project.boq && project.boq.length > 0) return project.boq;
    return project.isDemoData ? MOCK_BOQ : [];
  }, [project.boq, project.isDemoData]);

  const steelDetails = useMemo(() => {
    if (project.steelDetails && project.steelDetails.length > 0) return project.steelDetails;
    return project.isDemoData ? MOCK_STEEL_DETAILS : [];
  }, [project.steelDetails, project.isDemoData]);

  const errorsList = useMemo(() => project.errors || [], [project.errors]);

  const takeoffConfig: TakeoffConfig = useMemo(
    () => ({
      buildingType: project.buildingType,
      floors: project.floors,
      floorHeight: project.floorHeight ?? 3.0,
      excavationDepth: project.excavationDepth ?? 1.5,
      workingSpace: project.workingSpace ?? 0.3,
      slabThickness: project.slabThickness ?? 0.125,
      wallThickness: project.wallThickness ?? 0.23,
      rateCard: activeRateCard,
      layerMappings: project.layerMappings,
      entityOverrides: project.entityOverrides,
      schedules: project.schedules,
    }),
    [project, activeRateCard],
  );

  const concreteGrade: ConcreteGrade = project.concreteGrade || 'M25';
  const masonryType: MasonryType = project.masonryType || 'clay-brick';

  const procurementSchedule = useMemo(
    () =>
      calculateMaterialProcurement({
        boq: boqData,
        steelDetails,
        concreteGrade,
        masonryType,
        wallThicknessM: project.wallThickness ?? 0.23,
      }),
    [boqData, steelDetails, concreteGrade, masonryType, project.wallThickness],
  );

  const activeSchedules: StructuralScheduleEntry[] = useMemo(() => {
    if (project.schedules && project.schedules.length > 0) return project.schedules;
    if (activeRevision?.schedules && activeRevision.schedules.length > 0) return activeRevision.schedules;
    return activeGeometry ? parseStructuralSchedulesFromTexts(activeGeometry.texts) : [];
  }, [project.schedules, activeRevision?.schedules, activeGeometry]);

  // Live classified polygons/circles for interactive CADViewer highlighting
  const liveGeometryView = useMemo(() => {
    if (!activeGeometry) return null;
    if (
      activeGeometry.polygons.length === 0 &&
      activeGeometry.lines.length === 0 &&
      activeGeometry.circles.length === 0
    ) {
      return null;
    }
    return generateFullTakeoff(activeGeometry, takeoffConfig);
  }, [activeGeometry, takeoffConfig]);

  // Revision diff state
  const [diffFromId, setDiffFromId] = useState<string>('');
  const [diffToId, setDiffToId] = useState<string>('');
  const [rasterScaleMetersPerPx, setRasterScaleMetersPerPx] = useState<number>(0.02);

  useEffect(() => {
    const revs = project.revisions || [];
    if (revs.length >= 2) {
      setDiffFromId((prev) => prev || revs[revs.length - 2].id);
      setDiffToId((prev) => prev || revs[revs.length - 1].id);
    } else if (revs.length === 1) {
      setDiffFromId(revs[0].id);
      setDiffToId(revs[0].id);
    }
  }, [project.revisions]);

  useEffect(() => {
    setAnalysisError(project.lastError || null);
  }, [project.lastError]);

  const revisionDiff = useMemo(() => {
    const revs = project.revisions || [];
    const rA = revs.find((r) => r.id === diffFromId);
    const rB = revs.find((r) => r.id === diffToId);
    if (!rA || !rB || rA.id === rB.id) return null;
    return diffRevisions(rA, rB);
  }, [project.revisions, diffFromId, diffToId]);

  const totalBoqCost = useMemo(() => boqData.reduce((s, item) => s + item.total, 0), [boqData]);

  const commercialConfig: CommercialConfig = useMemo(
    () => ({
      ...DEFAULT_COMMERCIAL_CONFIG,
      firmName: appSettings?.firmName || '',
      firmGstin: appSettings?.firmGstin || '',
      firmAddress: appSettings?.firmAddress || '',
      paymentTerms: appSettings?.defaultPaymentTerms || '',
      milestones: appSettings?.defaultMilestones || DEFAULT_PAYMENT_MILESTONES,
      ...(project.commercial || {}),
    }),
    [project.commercial, appSettings],
  );

  const commercialSummary = useMemo(
    () => computeCommercialSummary(boqData, commercialConfig, activeGeometry, project.floors),
    [boqData, commercialConfig, activeGeometry, project.floors],
  );

  const scheduleConfig: ExecutionScheduleConfig = useMemo(
    () => ({
      ...DEFAULT_EXECUTION_SCHEDULE_CONFIG,
      ...(project.scheduleConfig || {}),
    }),
    [project.scheduleConfig],
  );

  const constructionSchedule = useMemo(
    () =>
      calculateConstructionSchedule({
        boq: boqData,
        procurement: procurementSchedule,
        floors: project.floors,
        commercialSummary,
        config: scheduleConfig,
      }),
    [boqData, procurementSchedule, project.floors, commercialSummary, scheduleConfig],
  );

  const costData = useMemo(() => {
    const categories: Record<string, number> = {};
    boqData.forEach((item) => {
      categories[item.category] = (categories[item.category] || 0) + item.total;
    });
    return Object.entries(categories).map(([name, value]) => ({ name, value }));
  }, [boqData]);

  // ============================================================
  // DETERMINISTIC RECALCULATION (when user tweaks units, layers, floors, rates)
  // ============================================================
  const recalculateFromGeometry = (
    geometry: ExtractedGeometry,
    overrides: Partial<Project> = {},
    nextConfigOverrides: Partial<TakeoffConfig> = {},
  ) => {
    const mergedProject: Project = { ...project, ...overrides };
    const mergedConfig: TakeoffConfig = {
      ...takeoffConfig,
      floors: mergedProject.floors,
      floorHeight: mergedProject.floorHeight ?? 3.0,
      excavationDepth: mergedProject.excavationDepth ?? 1.5,
      workingSpace: mergedProject.workingSpace ?? 0.3,
      slabThickness: mergedProject.slabThickness ?? 0.125,
      wallThickness: mergedProject.wallThickness ?? 0.23,
      layerMappings: mergedProject.layerMappings,
      entityOverrides: mergedProject.entityOverrides,
      schedules: mergedProject.schedules,
      ...nextConfigOverrides,
    };

    const takeoff = generateFullTakeoff(geometry, mergedConfig);
    const manualCustomItems = (mergedProject.boq || []).filter((item) => item.dataSource === 'manual');
    const combinedBoq = [...takeoff.boq, ...manualCustomItems];
    const combinedTotal = Math.round(combinedBoq.reduce((s, item) => s + item.total, 0));

    const nextRevs = (mergedProject.revisions || []).map((rev) =>
      rev.id === (mergedProject.activeRevisionId || activeRevision?.id)
        ? {
            ...rev,
            geometry,
            layerMappings: mergedProject.layerMappings,
            schedules: takeoff.schedules,
            boq: combinedBoq,
            steelDetails: takeoff.steelDetails,
            errors: takeoff.errors,
            totalCost: combinedTotal,
          }
        : rev,
    );

    updateProject({
      ...mergedProject,
      boq: combinedBoq,
      steelDetails: takeoff.steelDetails,
      schedules: takeoff.schedules,
      errors: takeoff.errors,
      revisions: nextRevs,
      lastAnalyzedAt: new Date(),
      status: 'Analyzed',
      isDemoData: false,
    });
  };

  // ============================================================
  // REAL CAD / PDF / IMAGE INGESTION PIPELINE
  // ============================================================
  const runCADIngestion = async (
    file: File,
    options?: {
      calibratedNote?: string;
      unitOverride?: Exclude<DrawingUnit, 'unknown'>;
      pageIndex?: number;
      pdfScaleRatio?: number;
    },
  ) => {
    setIsAnalyzing(true);
    setAnalysisError(null);
    setAnalysisNotice(null);
    setHighlightedIds(new Set());
    setSelectedBoqItemId(null);

    try {
      setAnalysisPhase(`Parsing ${file.name}...`);
      const parsed = await parseCADUpload(file, {
        unitOverride: options?.unitOverride ?? project.unitOverride,
        pageIndex: options?.pageIndex,
        pdfScaleRatio: options?.pdfScaleRatio,
      });
      const revId = `rev_${Date.now()}`;
      const revNumber = (project.revisions?.length || 0) + 1;

      let cloudMeta: { storagePath?: string; downloadUrl?: string } = {};
      if (onUploadFileToCloud) {
        try {
          setAnalysisPhase('Uploading CAD asset to Firebase Storage...');
          cloudMeta = await onUploadFileToCloud(project.id, revId, file);
        } catch (cloudErr) {
          console.warn('Cloud file upload skipped/failed:', cloudErr);
        }
      }

      // Case 1: Vector CAD (.DXF / .DWG / Vector .PDF) -> Deterministic Takeoff + Optional AI Layer Mapping
      if (
        parsed.geometry &&
        (parsed.geometry.polygons.length > 0 ||
          parsed.geometry.lines.length > 0 ||
          parsed.geometry.circles.length > 0)
      ) {
        const geometry = parsed.geometry;
        setAnalysisPhase('Classifying CAD layers (Rules + AI Semantics)...');

        const baseMappings: Record<string, CADLayerMapping> = {};
        geometry.layers.forEach((layer) => {
          baseMappings[layer] = classifyLayerByRules(layer);
        });

        let analysisMode: Project['analysisMode'] =
          parsed.fileType === 'pdf' ? 'pdf-vector' : 'dxf-deterministic';

        let aiSchedules: StructuralScheduleEntry[] = [];
        try {
          const [aiMappings, extractedSchedules] = await Promise.all([
            geminiService.classifyLayers({
              layers: geometry.layers,
              layerStats: geometry.layerStats || [],
              sampleTexts: geometry.texts.slice(0, 40).map((t) => t.text),
              buildingType: project.buildingType,
            }),
            geometry.texts.length > 0
              ? geminiService.parseSchedules(geometry.texts.map((t) => t.text)).catch(() => [])
              : Promise.resolve([]),
          ]);
          Object.entries(aiMappings).forEach(([layerName, aiMap]) => {
            if (baseMappings[layerName]?.elementType === 'unknown' || aiMap.confidence > 80) {
              baseMappings[layerName] = aiMap;
            }
          });
          aiSchedules = extractedSchedules;
          analysisMode = parsed.fileType === 'pdf' ? 'pdf-vector' : 'dxf-hybrid-ai';
        } catch {
          setAnalysisNotice(
            'Deterministic CAD geometry engine completed (AI layer assistant offline — using CAD naming & geometry rules).',
          );
        }

        const mergedSchedules = mergeSchedules(
          parseStructuralSchedulesFromTexts(geometry.texts),
          aiSchedules,
        );

        setAnalysisPhase('Running deterministic BOQ, schedule BBS & geometric checks...');
        const takeoff = generateFullTakeoff(geometry, {
          ...takeoffConfig,
          layerMappings: baseMappings,
          schedules: mergedSchedules,
        });

        const newRevision: ProjectRevision = {
          id: revId,
          versionLabel: `Rev ${revNumber}`,
          filename: file.name,
          fileType: parsed.fileType,
          createdAt: new Date(),
          analysisMode,
          geometry,
          layerMappings: baseMappings,
          schedules: takeoff.schedules,
          boq: takeoff.boq,
          steelDetails: takeoff.steelDetails,
          errors: takeoff.errors,
          totalCost: takeoff.totalCost,
          storagePath: cloudMeta.storagePath,
        };

        const nextRevisions = [...(project.revisions || []), newRevision];
        const nextDrawings = [
          ...(project.drawings || []),
          {
            id: `drw_${Date.now()}`,
            filename: file.name,
            fileType: parsed.fileType,
            fileSizeBytes: file.size,
            uploadedAt: new Date(),
            storagePath: cloudMeta.storagePath,
            extractedGeometry: geometry,
          },
        ];

        updateProject({
          ...project,
          drawingUrl: cloudMeta.downloadUrl || parsed.previewImageDataUrl || project.drawingUrl,
          drawings: nextDrawings,
          revisions: nextRevisions,
          activeRevisionId: revId,
          layerMappings: baseMappings,
          entityOverrides: {},
          boq: takeoff.boq,
          steelDetails: takeoff.steelDetails,
          schedules: takeoff.schedules,
          errors: takeoff.errors,
          analysisMode,
          status: 'Analyzed',
          lastAnalyzedAt: new Date(),
          lastError: undefined,
          isDemoData: false,
        });
        return;
      }

      // Case 2: Raster Image or Scanned PDF -> Calibrated Vision AI Estimate
      const previewUrl = parsed.previewImageDataUrl;
      if (!previewUrl) {
        throw new Error('No vector entities or image pixels found in the uploaded file.');
      }

      setAnalysisPhase('Running AI Vision analysis on raster drawing...');
      const [headerPart, base64Body] = previewUrl.split(',');
      const mimeMatch = headerPart?.match(/data:([^;]+);/);
      const mimeType = mimeMatch?.[1] || 'image/png';

      let aiResult: { boq: BOQItem[]; errors: any[] };
      try {
        aiResult = await geminiService.analyzeRasterDrawing({
          imageData: base64Body,
          mimeType,
          projectContext: `${project.buildingType} with ${project.floors} floors (${project.floorHeight ?? 3.0}m height)`,
          calibratedScaleNote: options?.calibratedNote,
        });
      } catch (aiErr) {
        // Keep the raster drawing loaded so the user can calibrate scale even if AI backend is offline
        const emptyRev: ProjectRevision = {
          id: revId,
          versionLabel: `Rev ${revNumber}`,
          filename: file.name,
          fileType: parsed.fileType,
          createdAt: new Date(),
          analysisMode: 'image-calibrated-ai',
          geometry: parsed.geometry,
          boq: [],
          steelDetails: [],
          errors: [],
          totalCost: 0,
          storagePath: cloudMeta.storagePath,
        };
        updateProject({
          ...project,
          drawingUrl: previewUrl,
          revisions: [...(project.revisions || []), emptyRev],
          activeRevisionId: revId,
          isDemoData: false,
          status: 'Error',
          lastError: `Image loaded, but AI Vision backend failed: ${aiErr instanceof Error ? aiErr.message : String(aiErr)}`,
        });
        throw aiErr;
      }

      const pricedBoq = aiResult.boq.map((item) => {
        const cardRate = activeRateCard.rates[item.category]?.rate ?? item.rate ?? 0;
        return {
          ...item,
          rate: cardRate,
          total: Math.round(item.quantity * cardRate),
          rateSource: cardRate > 0 ? activeRateCard.name : undefined,
        };
      });
      const totalCost = pricedBoq.reduce((s, i) => s + i.total, 0);

      const newRevision: ProjectRevision = {
        id: revId,
        versionLabel: `Rev ${revNumber}`,
        filename: file.name,
        fileType: parsed.fileType,
        createdAt: new Date(),
        analysisMode: 'image-calibrated-ai',
        geometry: parsed.geometry,
        boq: pricedBoq,
        steelDetails: [],
        errors: aiResult.errors,
        totalCost,
        storagePath: cloudMeta.storagePath,
      };

      updateProject({
        ...project,
        drawingUrl: previewUrl,
        revisions: [...(project.revisions || []), newRevision],
        activeRevisionId: revId,
        boq: pricedBoq,
        steelDetails: [],
        errors: aiResult.errors,
        analysisMode: 'image-calibrated-ai',
        status: 'Analyzed',
        lastAnalyzedAt: new Date(),
        lastError: undefined,
        isDemoData: false,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setAnalysisError(msg);
    } finally {
      setIsAnalyzing(false);
      setAnalysisPhase('');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    if (file.name.toLowerCase().endsWith('.pdf')) {
      setIsAnalyzing(true);
      setAnalysisPhase('Inspecting PDF sheets...');
      setAnalysisError(null);
      try {
        const info = await inspectPDFPages(file);
        if (info.pageCount > 1 && info.pages.length > 1) {
          setPendingPdfFile(file);
          setPdfPages(info.pages);
          setIsAnalyzing(false);
          setAnalysisPhase('');
          return;
        }
      } catch (err) {
        setAnalysisError(err instanceof Error ? err.message : String(err));
        setIsAnalyzing(false);
        setAnalysisPhase('');
        return;
      }
      setIsAnalyzing(false);
    }

    await runCADIngestion(file);
  };

  const handleLoadSampleCAD = async () => {
    const dxfContent = buildSampleResidentialDXF();
    const file = new File([dxfContent], 'Sample_G3_Residential_Frame.dxf', {
      type: 'application/dxf',
    });
    await runCADIngestion(file);
  };

  const handleUnitOverride = (unit: Exclude<DrawingUnit, 'unknown'>) => {
    if (!activeGeometry) return;
    const updatedGeo: ExtractedGeometry = {
      ...activeGeometry,
      detectedUnit: unit,
      unitSource: 'user-override',
      unitConfidence: 100,
      scaleToMeters: getScaleToMeters(unit),
    };
    recalculateFromGeometry(updatedGeo, { unitOverride: unit });
  };

  const handleLayerClassificationChange = (layer: string, nextType: ElementClassification) => {
    if (!activeGeometry) return;
    const existing = project.layerMappings?.[layer] || classifyLayerByRules(layer);
    const updatedMappings = {
      ...(project.layerMappings || {}),
      [layer]: {
        ...existing,
        layer,
        elementType: nextType,
        confidence: 100,
        source: 'user' as const,
        reasoning: 'Confirmed/overridden by engineer',
      },
    };
    recalculateFromGeometry(activeGeometry, { layerMappings: updatedMappings });
  };

  const handleEntityOverride = (entityId: string, nextType: ElementClassification) => {
    if (!activeGeometry) return;
    const updatedOverrides = {
      ...(project.entityOverrides || {}),
      [entityId]: nextType,
    };
    recalculateFromGeometry(activeGeometry, { entityOverrides: updatedOverrides });
  };

  const syncBoqRevision = (updatedBoq: BOQItem[], extra?: Partial<Project>) => {
    const revTotal = Math.round(updatedBoq.reduce((s, i) => s + i.total, 0));
    const nextRevs = (project.revisions || []).map((rev) =>
      rev.id === activeRevision?.id
        ? { ...rev, boq: updatedBoq, totalCost: revTotal }
        : rev,
    );
    updateProject({
      ...project,
      ...extra,
      boq: updatedBoq,
      revisions: nextRevs,
    });
  };

  const handleUpdateItemRate = (itemId: string, newRate: number) => {
    const updatedBoq = boqData.map((item) =>
      item.id === itemId
        ? {
            ...item,
            rate: newRate,
            total: Math.round(item.quantity * newRate),
            rateSource: 'Manual Rate Edit',
          }
        : item,
    );
    syncBoqRevision(updatedBoq);
  };

  const handleUpdateCommercial = (nextCommercial: CommercialConfig) => {
    updateProject({
      ...project,
      commercial: nextCommercial,
    });
  };

  const handleAddCustomBoqItem = (draft: {
    category: string;
    description: string;
    quantity: number;
    unit: string;
    rate: number;
  }) => {
    const baseItems = project.isDemoData && (!project.boq || project.boq.length === 0) ? [] : boqData;
    const total = Math.round(draft.quantity * draft.rate);
    const customItem: BOQItem = {
      id: `custom_boq_${Date.now().toString(36)}`,
      category: draft.category,
      description: draft.description,
      quantity: draft.quantity,
      unit: draft.unit,
      rate: draft.rate,
      total,
      confidence: 100,
      reasoning: `Custom ${draft.category} tender allowance added by engineer/contractor.`,
      dataSource: 'manual',
      rateSource: 'Contractor Estimate',
    };
    const updatedBoq = [...baseItems, customItem];
    syncBoqRevision(updatedBoq, { isDemoData: false });
    setAnalysisNotice(`Added ${draft.category} custom tender item (${currencySymbol}${total.toLocaleString()}).`);
  };

  const handleDeleteCustomBoqItem = (itemId: string) => {
    const updatedBoq = boqData.filter((i) => i.id !== itemId);
    syncBoqRevision(updatedBoq);
  };

  const handleImportBOQItems = (
    importedItems: BOQItem[],
    mode: 'replace' | 'append',
    sourceFilename: string,
  ) => {
    const baseItems =
      mode === 'append' && !(project.isDemoData && (!project.boq || project.boq.length === 0))
        ? boqData
        : [];
    const updatedBoq = [...baseItems, ...importedItems];
    syncBoqRevision(updatedBoq, {
      isDemoData: false,
      status: 'Analyzed',
      lastAnalyzedAt: new Date(),
    });
    const importedTotal = importedItems.reduce((s, i) => s + i.total, 0);
    setAnalysisNotice(
      `${mode === 'replace' ? 'Replaced' : 'Appended'} ${importedItems.length} tender item(s) from "${sourceFilename}" (${currencySymbol}${importedTotal.toLocaleString()}).`,
    );
  };

  const handleRateCardSwitch = (cardId: string) => {
    const cards = rateCards.length > 0 ? rateCards : DEFAULT_RATE_CARDS;
    const card = cards.find((c) => c.id === cardId);
    if (!card) return;

    if (activeGeometry) {
      recalculateFromGeometry(
        activeGeometry,
        { rateCardId: card.id, currencySymbol: card.currencySymbol },
        { rateCard: card },
      );
    } else {
      const updatedBoq = boqData.map((item) => {
        const rate = card.rates[item.category]?.rate ?? item.rate;
        return {
          ...item,
          rate,
          total: Math.round(item.quantity * rate),
          rateSource: card.name,
        };
      });
      updateProject({
        ...project,
        rateCardId: card.id,
        currencySymbol: card.currencySymbol,
        boq: updatedBoq,
      });
    }
  };

  const handleHighlightBoqItem = (item: BOQItem | null) => {
    if (!item) {
      setSelectedBoqItemId(null);
      setHighlightedIds(new Set());
      return;
    }
    setSelectedBoqItemId(item.id);
    const ids = new Set<string>([
      ...(item.linkedPolygonIds || []),
      ...(item.linkedLineIds || []),
      ...(item.linkedCircleIds || []),
    ]);
    setHighlightedIds(ids);
  };

  const handleCalibrateRaster = async (
    metersPerPixel: number,
    summaryNote: string,
    imageDims?: { width: number; height: number },
  ) => {
    setRasterScaleMetersPerPx(metersPerPixel);
    setAnalysisNotice(summaryNote);

    const hasTracedShapes =
      Boolean(activeGeometry) &&
      (activeGeometry!.polygons.length > 0 || activeGeometry!.lines.length > 0);

    if (activeGeometry && hasTracedShapes && activeGeometry.sourceFormat === 'image') {
      const calibratedGeo: ExtractedGeometry = {
        ...activeGeometry,
        detectedUnit: 'm',
        unitSource: 'user-override',
        unitConfidence: 100,
        scaleToMeters: metersPerPixel,
        stats: imageDims
          ? {
              ...activeGeometry.stats,
              boundingBox: { minX: 0, minY: 0, maxX: imageDims.width, maxY: imageDims.height },
            }
          : activeGeometry.stats,
      };
      recalculateFromGeometry(calibratedGeo, { unitOverride: 'm' });
      return;
    }

    if (project.drawingUrl?.startsWith('data:image')) {
      const [headerPart, base64Body] = project.drawingUrl.split(',');
      const mimeMatch = headerPart?.match(/data:([^;]+);/);
      const mimeType = mimeMatch?.[1] || 'image/png';
      setIsAnalyzing(true);
      try {
        const aiResult = await geminiService.analyzeRasterDrawing({
          imageData: base64Body,
          mimeType,
          projectContext: `${project.buildingType} with ${project.floors} floors`,
          calibratedScaleNote: summaryNote,
        });
        const pricedBoq = aiResult.boq.map((item) => {
          const cardRate = activeRateCard.rates[item.category]?.rate ?? 0;
          return {
            ...item,
            rate: cardRate,
            total: Math.round(item.quantity * cardRate),
          };
        });
        updateProject({
          ...project,
          boq: pricedBoq,
          errors: aiResult.errors,
          status: 'Analyzed',
          isDemoData: false,
        });
      } catch {
        setAnalysisNotice(
          `${summaryNote} AI Vision unavailable — use Trace Area / Trace Wall on the canvas to measure quantities deterministically.`,
        );
      } finally {
        setIsAnalyzing(false);
      }
    }
  };

  const handleAddManualTrace = (trace: {
    mode: 'polygon' | 'polyline';
    points: { x: number; y: number }[];
    classification: ElementClassification;
    imageDims?: { width: number; height: number };
  }) => {
    const metersPerPixel =
      activeGeometry?.sourceFormat === 'image'
        ? activeGeometry.scaleToMeters
        : rasterScaleMetersPerPx;

    const updatedGeo = addManualTraceToGeometry(activeGeometry, {
      mode: trace.mode,
      points: trace.points,
      classification: trace.classification,
      metersPerPixel,
      imageWidth: trace.imageDims?.width,
      imageHeight: trace.imageDims?.height,
    });

    if (!activeRevision) {
      const revId = `rev_manual_${Date.now()}`;
      const seedRevision: ProjectRevision = {
        id: revId,
        versionLabel: `Rev ${(project.revisions?.length || 0) + 1}`,
        filename: `${project.name} (Manual Trace)`,
        fileType: updatedGeo.sourceFormat === 'image' ? 'image' : 'dxf',
        createdAt: new Date(),
        analysisMode: 'dxf-deterministic',
        geometry: updatedGeo,
        boq: [],
        steelDetails: [],
        errors: [],
        totalCost: 0,
      };
      recalculateFromGeometry(updatedGeo, {
        revisions: [...(project.revisions || []), seedRevision],
        activeRevisionId: revId,
        analysisMode: 'dxf-deterministic',
      });
    } else {
      recalculateFromGeometry(updatedGeo, { analysisMode: 'dxf-deterministic' });
    }

    setAnalysisNotice(
      `Added traced ${trace.classification} ${trace.mode} — BOQ, steel BBS & procurement updated deterministically.`,
    );
  };

  const handleApplyWhatIfPatch = (patch: WhatIfPatch) => {
    if (!activeGeometry) return;
    const nextOverrides: Partial<Project> = {
      floors: patch.floors ?? project.floors,
      floorHeight: patch.floorHeightM ?? project.floorHeight,
      slabThickness: patch.slabThicknessM ?? project.slabThickness,
      wallThickness: patch.wallThicknessM ?? project.wallThickness,
      excavationDepth: patch.excavationDepthM ?? project.excavationDepth,
    };
    recalculateFromGeometry(activeGeometry, nextOverrides);
    setAnalysisNotice(`Applied scenario: ${patch.summary}`);
    setActiveSubTab('boq');
  };

  // ============================================================
  // AUDIO EXPLANATION (Grounded in real project numbers)
  // ============================================================
  const stopAudio = () => {
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.stop();
      } catch {
        // ignore
      }
      audioSourceRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
    setIsPlayingAudio(false);
  };

  const handleVoiceExplanation = async () => {
    if (isPlayingAudio) {
      stopAudio();
      return;
    }

    setIsPlayingAudio(true);
    const measuredCount = boqData.filter((i) => i.dataSource === 'measured').length;
    const criticalCount = errorsList.filter((e) => e.severity === 'Critical').length;
    const topItems = boqData
      .slice(0, 3)
      .map((i) => `${i.category}: ${i.quantity} ${i.unit}`)
      .join(', ');

    const summaryText = `Project ${project.name} in ${project.location}, ${project.floors} floors. Total estimated BOQ cost is ${currencySymbol}${totalBoqCost.toLocaleString()} across ${boqData.length} items, with ${measuredCount} geometrically measured from CAD. Key quantities: ${topItems}. Design audit found ${criticalCount} critical issues and ${errorsList.length} total checks.`;

    try {
      const audioBase64 = await geminiService.generateSpeech(summaryText);
      if (audioBase64) {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        const audioContext = new AudioCtx({ sampleRate: 24000 });
        audioCtxRef.current = audioContext;
        const decodedBytes = decodeBase64(audioBase64);
        const audioBuffer = await decodeAudioData(decodedBytes, audioContext, 24000, 1);
        const source = audioContext.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(audioContext.destination);
        source.onended = () => {
          setIsPlayingAudio(false);
          audioSourceRef.current = null;
        };
        audioSourceRef.current = source;
        source.start();
      } else {
        setIsPlayingAudio(false);
        setAnalysisError('Voice engine returned empty audio.');
      }
    } catch (e) {
      setIsPlayingAudio(false);
      setAnalysisError(
        `Audio briefing unavailable: ${e instanceof Error ? e.message : 'Backend AI offline'}`,
      );
    }
  };

  const handleAddSteel = () => {
    if (!newSteel.barMark.trim()) return;
    const id = `st_${Date.now()}`;
    const updatedSteel: SteelDetail[] = [
      ...steelDetails,
      { ...newSteel, id, dataSource: 'manual', reasoning: 'Manually added by engineer' },
    ];
    updateProject({ ...project, steelDetails: updatedSteel, isDemoData: false });
    setShowSteelManualModal(false);
    setNewSteel({ barMark: '', elementType: 'Column', diameter: 16, spacing: 150, shape: 'Straight', totalWeight: 0 });
  };

  const handleAddScheduleFromText = async () => {
    const raw = newScheduleText.trim();
    if (!raw) return;
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    let parsed = parseStructuralSchedulesFromTexts(
      lines.map((txt, idx) => ({ id: `manual_sch_${idx}`, layer: 'SCHEDULE', text: txt, position: { x: 0, y: 0 } })),
    );
    if (parsed.length === 0) {
      try {
        parsed = await geminiService.parseSchedules(lines);
      } catch {
        setAnalysisError('Could not parse schedule syntax. Example: "C1 300x450 8-#16 8@150" or "F1 1800x1800x450 #12@150".');
        return;
      }
    }
    if (parsed.length === 0) {
      setAnalysisError('No structural schedule entries recognized. Example: "C1 300x450 8-#16 8@150".');
      return;
    }

    const merged = mergeSchedules(activeSchedules, parsed);
    if (activeGeometry) {
      recalculateFromGeometry(activeGeometry, { schedules: merged }, { schedules: merged });
    } else {
      updateProject({ ...project, schedules: merged, isDemoData: false });
    }
    setNewScheduleText('');
    setShowScheduleModal(false);
    setAnalysisNotice(`Added ${parsed.length} schedule spec(s) and recalculated BBS.`);
  };

  const handleExport = async () => {
    const { format, columns } = exportOptions;
    if (!boqData || boqData.length === 0) {
      setAnalysisError('No BOQ items available to export.');
      return;
    }

    try {
      if (format === 'xlsx') {
        await exportProjectExcel(
          project,
          boqData,
          steelDetails,
          errorsList,
          currencySymbol,
          procurementSchedule,
          commercialConfig,
          commercialSummary,
          constructionSchedule,
        );
      } else if (format === 'pdf') {
        printProjectPDFReport(
          project,
          boqData,
          steelDetails,
          errorsList,
          currencySymbol,
          procurementSchedule,
          commercialConfig,
          commercialSummary,
          constructionSchedule,
        );
      } else if (format === 'csv') {
        exportProjectCSV(project, boqData, columns);
      } else if (format === 'json') {
        exportProjectJSON(project, boqData, steelDetails, errorsList);
      }
      setShowExportModal(false);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Export failed.');
    }
  };

  const budgetDiffPct =
    project.budget > 0 ? ((totalBoqCost - project.budget) / project.budget) * 100 : 0;

  const availableColumns = ['Category', 'Description', 'Quantity', 'Unit', 'Rate', 'Total', 'Confidence', 'Reasoning'];

  return (
    <div className="p-6 lg:p-8 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <button
            onClick={onBack}
            className="p-3 bg-white hover:bg-slate-100 border border-slate-200 rounded-2xl transition-all shadow-sm text-slate-500 hover:text-indigo-600"
          >
            <ArrowLeft size={20} />
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <h2 className="text-2xl lg:text-3xl font-black text-slate-900 tracking-tighter">
                {project.name}
              </h2>
              <span className={`px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-widest border ${theme.badge}`}>
                {userRole} Mode
              </span>
              {project.analysisMode && (
                <span className="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider bg-slate-900 text-white">
                  {project.analysisMode}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 text-slate-500 text-xs font-bold">
              <MapPin size={13} />
              <span>{project.location}</span>
              <span className="text-slate-300">|</span>
              <span>{project.floors} Floors ({project.floorHeight ?? 3.0}m)</span>
              <span className="text-slate-300">|</span>
              <span className="uppercase">{project.buildingType}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <label className="cursor-pointer flex items-center gap-2 px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-wider shadow-lg transition-all">
            <Upload size={16} />
            <input
              type="file"
              className="hidden"
              onChange={handleFileUpload}
              accept=".dxf,.dwg,.pdf,.png,.jpg,.jpeg"
            />
            Upload CAD / PDF
          </label>
          <button
            onClick={handleLoadSampleCAD}
            disabled={isAnalyzing}
            className="flex items-center gap-2 px-4 py-3 rounded-2xl bg-white border border-slate-200 text-slate-700 hover:border-indigo-400 text-xs font-black uppercase tracking-wider shadow-sm transition-all"
          >
            <Sparkles size={15} className="text-indigo-600" />
            Sample DXF
          </button>
          <button
            onClick={handleVoiceExplanation}
            className={`flex items-center gap-2 px-4 py-3 rounded-2xl text-xs font-black border transition-all ${
              isPlayingAudio
                ? `${theme.accentBg} ${theme.accentBorder} text-white shadow-lg`
                : 'bg-white border-slate-200 text-slate-700 hover:border-indigo-400 shadow-sm'
            }`}
          >
            {isPlayingAudio ? <Square size={15} className="fill-current" /> : <Volume2 size={16} />}
            {isPlayingAudio ? 'Stop' : 'Briefing'}
          </button>
          <button
            onClick={() => setShowExportModal(true)}
            className="flex items-center gap-2 px-5 py-3 rounded-2xl bg-slate-900 text-white text-xs font-black uppercase tracking-wider hover:bg-slate-800 shadow-lg transition-all"
          >
            <Download size={16} />
            Export
          </button>
        </div>
      </div>

      {/* Notices & Errors */}
      {analysisError && (
        <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex items-start justify-between gap-4 text-sm text-red-800">
          <div className="flex items-start gap-3">
            <AlertTriangle size={18} className="text-red-600 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">CAD Analysis Notice</p>
              <p className="text-xs mt-0.5">{analysisError}</p>
            </div>
          </div>
          <button onClick={() => setAnalysisError(null)} className="text-red-400 hover:text-red-600">
            <X size={16} />
          </button>
        </div>
      )}

      {analysisNotice && (
        <div className="bg-indigo-50 border border-indigo-200 rounded-2xl px-4 py-3 flex items-center justify-between gap-4 text-xs text-indigo-800 font-medium">
          <span>{analysisNotice}</span>
          <button onClick={() => setAnalysisNotice(null)} className="text-indigo-400 hover:text-indigo-700">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Main Split Layout: CAD Viewport + Diagnostics Left, Tabs Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column (4 cols): CAD Canvas + Engineering Parameters */}
        <div className="lg:col-span-4 space-y-5">
          <div className="relative">
            {isAnalyzing && (
              <div className="absolute inset-0 z-30 bg-slate-950/90 backdrop-blur-md rounded-[2rem] flex flex-col items-center justify-center text-white p-6 text-center">
                <RefreshCcw size={32} className="animate-spin text-indigo-400 mb-4" />
                <p className="font-black text-xs uppercase tracking-widest text-indigo-300">{analysisPhase}</p>
              </div>
            )}
            <CADViewer
              geometry={activeGeometry}
              classifiedPolygons={liveGeometryView?.classifiedPolygons}
              classifiedCircles={liveGeometryView?.classifiedCircles}
              fallbackImageUrl={project.drawingUrl}
              highlightedIds={highlightedIds}
              onOverrideEntity={handleEntityOverride}
              onCalibrateRaster={handleCalibrateRaster}
              onAddManualTrace={handleAddManualTrace}
            />
          </div>

          {/* Scale, Parameters & Layer Confirmation Panel */}
          <div className="bg-slate-900 rounded-[2rem] p-6 text-white space-y-5 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="text-[10px] font-black text-indigo-400 uppercase tracking-[0.25em]">
                CAD Parameters & Scale
              </h4>
              <span className="flex items-center gap-1 text-xs font-bold text-emerald-400">
                <CheckCircle size={14} /> {project.status}
              </span>
            </div>

            {/* Revision Switcher */}
            {project.revisions && project.revisions.length > 0 && (
              <div className="space-y-1.5">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  Active CAD Revision
                </label>
                <select
                  value={activeRevision?.id || ''}
                  onChange={(e) => {
                    const rev = project.revisions?.find((r) => r.id === e.target.value);
                    if (!rev) return;
                    updateProject({
                      ...project,
                      activeRevisionId: rev.id,
                      boq: rev.boq,
                      steelDetails: rev.steelDetails,
                      errors: rev.errors,
                      layerMappings: rev.layerMappings,
                      analysisMode: rev.analysisMode,
                    });
                  }}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-white"
                >
                  {project.revisions.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.versionLabel} — {r.filename} ({currencySymbol}
                      {r.totalCost.toLocaleString()})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Unit Override & Floors / Heights */}
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Drawing Unit</label>
                <select
                  value={activeGeometry?.detectedUnit === 'unknown' ? 'm' : activeGeometry?.detectedUnit || project.unitOverride || 'mm'}
                  disabled={!activeGeometry}
                  onChange={(e) => handleUnitOverride(e.target.value as Exclude<DrawingUnit, 'unknown'>)}
                  className="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 font-bold text-white disabled:opacity-50"
                >
                  <option value="mm">Millimeters (mm)</option>
                  <option value="cm">Centimeters (cm)</option>
                  <option value="m">Meters (m)</option>
                  <option value="ft">Feet (ft)</option>
                  <option value="inch">Inches (in)</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Floors</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={project.floors}
                  onChange={(e) => {
                    const floors = Math.max(1, parseInt(e.target.value, 10) || 1);
                    if (activeGeometry) recalculateFromGeometry(activeGeometry, { floors });
                    else updateProject({ ...project, floors });
                  }}
                  className="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 font-bold text-white"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Floor Ht (m)</label>
                <input
                  type="number"
                  step="0.1"
                  min={2}
                  max={10}
                  value={project.floorHeight ?? 3.0}
                  onChange={(e) => {
                    const floorHeight = Math.max(2, parseFloat(e.target.value) || 3.0);
                    if (activeGeometry) recalculateFromGeometry(activeGeometry, { floorHeight });
                    else updateProject({ ...project, floorHeight });
                  }}
                  className="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 font-bold text-white"
                />
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase">Slab Thk (m)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0.08}
                  max={0.5}
                  value={project.slabThickness ?? 0.125}
                  onChange={(e) => {
                    const slabThickness = Math.max(0.08, parseFloat(e.target.value) || 0.125);
                    if (activeGeometry) recalculateFromGeometry(activeGeometry, { slabThickness });
                    else updateProject({ ...project, slabThickness });
                  }}
                  className="mt-1 w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2 font-bold text-white"
                />
              </div>
            </div>

            {activeGeometry && (
              <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-xs">
                <div>
                  <p className="text-[10px] text-slate-400 uppercase">Unit Source</p>
                  <p className="font-bold text-slate-200">
                    {activeGeometry.unitSource} ({activeGeometry.unitConfidence ?? 0}%)
                  </p>
                </div>
                <button
                  onClick={() => setShowLayerModal(true)}
                  className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider"
                >
                  <Layers size={14} />
                  Review Layers ({activeGeometry.layers.length})
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right Column (8 cols): Sub-tabs & Results */}
        <div className="lg:col-span-8 space-y-5">
          <div className="flex bg-slate-100 p-1.5 rounded-2xl w-full overflow-x-auto border border-slate-200 shadow-inner no-scrollbar gap-1">
            {[
              { id: 'boq', label: 'Takeoff BOQ', icon: <FileText size={16} /> },
              { id: 'procurement', label: 'Procurement & RFQ', icon: <Truck size={16} /> },
              { id: 'schedule', label: 'Schedule & Cashflow', icon: <CalendarClock size={16} /> },
              { id: 'steel', label: `Steel BBS (${steelDetails.length})`, icon: <Package size={16} /> },
              { id: 'costs', label: 'Cost & Rates', icon: <PieChartIcon size={16} /> },
              { id: 'errors', label: `Audit (${errorsList.length})`, icon: <ShieldAlert size={16} /> },
              { id: 'what-if', label: 'What-If', icon: <Activity size={16} /> },
              { id: 'diff', label: 'Revision Diff', icon: <GitCompare size={16} /> },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveSubTab(tab.id as any)}
                className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black transition-all whitespace-nowrap ${
                  activeSubTab === tab.id
                    ? 'bg-white text-indigo-600 shadow-md border border-indigo-100'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>

          <div className="bg-white rounded-[2rem] border border-slate-200 shadow-xl overflow-hidden min-h-[540px]">
            {activeSubTab === 'boq' && (
              <BOQTable
                items={boqData}
                currencySymbol={currencySymbol}
                selectedItemId={selectedBoqItemId}
                onHighlightItem={handleHighlightBoqItem}
                onUpdateRate={handleUpdateItemRate}
                commercial={commercialConfig}
                commercialSummary={commercialSummary}
                onUpdateCommercial={handleUpdateCommercial}
                onAddCustomItem={handleAddCustomBoqItem}
                onDeleteCustomItem={handleDeleteCustomBoqItem}
                onOpenImportModal={() => setShowImportModal(true)}
              />
            )}

            {activeSubTab === 'procurement' && (
              <ProcurementPanel
                procurement={procurementSchedule}
                concreteGrade={concreteGrade}
                masonryType={masonryType}
                currencySymbol={currencySymbol}
                projectName={project.name}
                projectLocation={project.location}
                buyerFirm={commercialConfig.firmName}
                vendorQuotes={project.vendorQuotes}
                onUpdateVendorQuotes={(quotes: VendorSupplierQuote[]) =>
                  updateProject({ ...project, vendorQuotes: quotes })
                }
                onChangeGrade={(grade) => updateProject({ ...project, concreteGrade: grade })}
                onChangeMasonry={(mType) => updateProject({ ...project, masonryType: mType })}
              />
            )}

            {activeSubTab === 'schedule' && (
              <ScheduleCashflowPanel
                schedule={constructionSchedule}
                config={scheduleConfig}
                currencySymbol={currencySymbol}
                onChangeConfig={(nextCfg) => updateProject({ ...project, scheduleConfig: nextCfg })}
                onSyncTimeline={(timelineLabel) => {
                  updateProject({ ...project, timeline: timelineLabel });
                  setAnalysisNotice(`Updated project timeline to ${timelineLabel}.`);
                }}
              />
            )}

            {activeSubTab === 'steel' && (
              <div className="p-8 space-y-6">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div>
                    <h3 className="text-xl font-black text-slate-900 tracking-tight">Structural Steel & Schedule BBS</h3>
                    <p className="text-xs text-slate-500 font-medium mt-1">
                      IS 2502 cutting-length BBS when structural schedule tags exist, or IS 456 component-weighted fallback.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => setShowScheduleModal(true)}
                      className="bg-indigo-600 text-white px-4 py-2.5 rounded-xl text-xs font-black hover:bg-indigo-700 shadow-sm"
                    >
                      + Parse Schedule Spec
                    </button>
                    <button
                      onClick={() => setShowSteelManualModal(true)}
                      className="bg-white border border-slate-200 text-slate-800 px-4 py-2.5 rounded-xl text-xs font-black hover:bg-slate-50 shadow-sm"
                    >
                      <Edit3 size={14} className="inline mr-1.5" /> Add Bar Mark
                    </button>
                  </div>
                </div>

                {activeSchedules.length > 0 && (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                      Parsed Structural Schedule Specs ({activeSchedules.length})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {activeSchedules.map((sch) => (
                        <span
                          key={sch.id}
                          className="px-3 py-1.5 bg-white border border-indigo-200 rounded-xl text-xs font-bold text-slate-800 shadow-xs"
                        >
                          <strong className="text-indigo-600">{sch.mark}</strong> ({sch.elementType}):{' '}
                          {sch.widthMm && sch.depthMm ? `${sch.widthMm}×${sch.depthMm}mm` : ''}
                          {sch.thicknessMm ? ` ${sch.thicknessMm}mm` : ''}
                          {sch.mainBarCount && sch.mainBarDiaMm ? ` • ${sch.mainBarCount}-#${sch.mainBarDiaMm}mm` : ''}
                          {sch.mainBarDiaMm && !sch.mainBarCount ? ` • #${sch.mainBarDiaMm}mm` : ''}
                          {sch.spacingMm ? ` @${sch.spacingMm}mm` : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {steelDetails.length === 0 ? (
                  <div className="p-12 text-center bg-slate-50 rounded-2xl border border-slate-200 text-sm text-slate-500">
                    Upload a structural DXF/PDF drawing to compute reinforcement schedules.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-2xl overflow-x-auto">
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 border-b border-slate-200">
                        <tr>
                          <th className="px-5 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Bar Mark</th>
                          <th className="px-5 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest">Element</th>
                          <th className="px-5 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Dia / Spacing</th>
                          <th className="px-5 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Bars</th>
                          <th className="px-5 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Est. Run (m)</th>
                          <th className="px-5 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-center">Basis</th>
                          <th className="px-5 py-4 text-[10px] font-black text-slate-400 uppercase tracking-widest text-right">Net Wt (MT)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {steelDetails.map((bar) => (
                          <tr key={bar.id} className="hover:bg-slate-50">
                            <td className="px-5 py-4 text-sm font-black text-slate-900">
                              {bar.barMark}
                              {bar.reasoning && <p className="text-[11px] font-normal text-slate-400 mt-0.5">{bar.reasoning}</p>}
                            </td>
                            <td className="px-5 py-4 text-xs font-bold text-slate-600">{bar.elementType || 'General'}</td>
                            <td className="px-5 py-4 text-xs font-bold text-slate-600 text-center">
                              Ø{bar.diameter}mm {bar.spacing > 0 ? `@ ${bar.spacing}c/c` : '(Main)'}
                            </td>
                            <td className="px-5 py-4 text-xs font-mono text-slate-600 text-center">
                              {bar.barCount ? bar.barCount.toLocaleString() : '—'}
                            </td>
                            <td className="px-5 py-4 text-xs font-mono text-slate-500 text-center">
                              {bar.cuttingLengthM ? `${bar.cuttingLengthM.toLocaleString()} m` : '—'}
                            </td>
                            <td className="px-5 py-4 text-center">
                              <span
                                className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-md ${
                                  bar.dataSource === 'measured'
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : bar.dataSource === 'manual'
                                      ? 'bg-blue-100 text-blue-700'
                                      : 'bg-amber-100 text-amber-700'
                                }`}
                              >
                                {bar.dataSource === 'measured' ? 'Schedule BBS' : bar.dataSource || 'Ratio'}
                              </span>
                            </td>
                            <td className="px-5 py-4 text-sm font-black text-indigo-600 text-right">{bar.totalWeight.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {activeSubTab === 'costs' && (
              <div className="p-8 space-y-8">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div>
                    <h3 className="text-xl font-black text-slate-900 tracking-tight">Cost & Rate Card Projection</h3>
                    <p className="text-xs text-slate-500 mt-1">
                      Select a regional Schedule of Rates or edit individual unit rates inside the BOQ table.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal size={14} className="text-slate-400" />
                    <select
                      value={activeRateCard.id}
                      onChange={(e) => handleRateCardSwitch(e.target.value)}
                      className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
                    >
                      {(rateCards.length > 0 ? rateCards : DEFAULT_RATE_CARDS).map((rc) => (
                        <option key={rc.id} value={rc.id}>
                          {rc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-center">
                  <div className="h-80 bg-slate-50 rounded-[2rem] border border-slate-200 p-6 relative">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={costData}
                          cx="50%"
                          cy="50%"
                          innerRadius={65}
                          outerRadius={100}
                          paddingAngle={5}
                          dataKey="value"
                        >
                          {costData.map((_, index) => (
                            <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} stroke="none" />
                          ))}
                        </Pie>
                        <Tooltip
                          formatter={(val: any) => `${currencySymbol}${Number(val).toLocaleString()}`}
                          contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 15px 35px rgba(0,0,0,0.15)' }}
                        />
                        <Legend verticalAlign="bottom" height={36} iconType="circle" />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none pb-6">
                      <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">BOQ Total</p>
                      <p className="text-xl font-black text-slate-900">
                        {currencySymbol}
                        {totalBoqCost.toLocaleString()}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div className={`p-5 rounded-2xl border ${budgetDiffPct > 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'}`}>
                      <div className="flex items-center gap-2 text-xs font-black uppercase tracking-wider">
                        <TrendingUp size={15} />
                        Budget Variance Check
                      </div>
                      <p className="text-2xl font-black text-slate-900 mt-1">
                        {budgetDiffPct > 0 ? '+' : ''}
                        {budgetDiffPct.toFixed(1)}% vs Target Budget
                      </p>
                      <p className="text-xs text-slate-600 mt-1">
                        BOQ Total: {currencySymbol}
                        {totalBoqCost.toLocaleString()} | Target Budget: {currencySymbol}
                        {project.budget.toLocaleString()}
                      </p>
                    </div>

                    <div className="p-5 bg-slate-50 border border-slate-200 rounded-2xl space-y-2">
                      <p className="text-xs font-black uppercase tracking-wider text-slate-500">
                        Active Rate Card: {activeRateCard.name}
                      </p>
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        {Object.values(activeRateCard.rates).map((r) => (
                          <div key={r.category} className="flex justify-between bg-white px-3 py-1.5 rounded-lg border border-slate-100">
                            <span className="font-bold text-slate-600">{r.category}</span>
                            <span className="font-mono text-slate-900">
                              {currencySymbol}
                              {r.rate.toLocaleString()}/{r.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeSubTab === 'errors' && <ErrorDetector errors={errorsList} />}

            {activeSubTab === 'what-if' && (
              <WhatIfSimulator
                currentBOQ={boqData}
                geometry={activeGeometry}
                takeoffConfig={takeoffConfig}
                currencySymbol={currencySymbol}
                onApplyPatch={activeGeometry ? handleApplyWhatIfPatch : undefined}
              />
            )}

            {activeSubTab === 'diff' && (
              <div className="p-8 space-y-6">
                <div>
                  <h3 className="text-xl font-black text-slate-900 tracking-tight">CAD Revision Diff</h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Upload a revised drawing (V2) to compare exact quantity & cost impacts against V1.
                  </p>
                </div>

                {!project.revisions || project.revisions.length < 2 ? (
                  <div className="p-10 text-center bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                    <GitCompare size={28} className="mx-auto text-slate-400" />
                    <p className="text-sm font-bold text-slate-700">
                      {project.revisions?.length === 1
                        ? '1 revision uploaded. Upload a second CAD/PDF drawing to compare Rev 1 vs Rev 2.'
                        : 'Upload at least two CAD revisions to compare design changes.'}
                    </p>
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Baseline (From)</label>
                        <select
                          value={diffFromId}
                          onChange={(e) => setDiffFromId(e.target.value)}
                          className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          {project.revisions.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.versionLabel} — {r.filename}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Updated (To)</label>
                        <select
                          value={diffToId}
                          onChange={(e) => setDiffToId(e.target.value)}
                          className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
                        >
                          {project.revisions.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.versionLabel} — {r.filename}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {revisionDiff && (
                      <div className="space-y-4">
                        <div className="p-4 bg-slate-900 text-white rounded-2xl flex flex-wrap items-center justify-between gap-4">
                          <div>
                            <span className="text-xs font-bold uppercase tracking-wider block">
                              Net Cost Delta ({revisionDiff.fromVersion} → {revisionDiff.toVersion})
                            </span>
                            {revisionDiff.visualDiff && (
                              <div className="flex flex-wrap gap-1.5 mt-2 text-[10px] font-black">
                                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                                  +{revisionDiff.visualDiff.addedPolygonIds.length} Added
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-amber-500/20 text-amber-300 border border-amber-500/30">
                                  ~{revisionDiff.visualDiff.modifiedPolygonIds.length} Modified
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-red-500/20 text-red-300 border border-red-500/30">
                                  -{revisionDiff.visualDiff.removedPolygons.length} Removed
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-slate-800 text-slate-300">
                                  {revisionDiff.visualDiff.unchangedPolygonIds.length} Unchanged
                                </span>
                              </div>
                            )}
                          </div>
                          <span className={`text-xl font-black ${revisionDiff.deltaTotalCost > 0 ? 'text-red-400' : 'text-emerald-400'}`}>
                            {revisionDiff.deltaTotalCost >= 0 ? '+' : ''}
                            {currencySymbol}
                            {revisionDiff.deltaTotalCost.toLocaleString()}
                          </span>
                        </div>

                        {(() => {
                          const toRevObj = project.revisions?.find((r) => r.id === diffToId);
                          if (!toRevObj?.geometry || !revisionDiff.visualDiff) return null;
                          return (
                            <div className="space-y-2">
                              <div className="flex items-center justify-between text-[11px] font-black uppercase tracking-wider text-slate-500">
                                <span>Visual Plan Overlay ({revisionDiff.fromVersion} vs {revisionDiff.toVersion})</span>
                                <span className="text-[10px] font-semibold normal-case text-slate-400">
                                  Green = added • Amber = resized • Dashed Red = removed
                                </span>
                              </div>
                              <CADViewer
                                geometry={toRevObj.geometry}
                                diffOverlay={{
                                  addedIds: new Set(revisionDiff.visualDiff.addedPolygonIds),
                                  modifiedIds: new Set(revisionDiff.visualDiff.modifiedPolygonIds),
                                  removedPolygons: revisionDiff.visualDiff.removedPolygons,
                                }}
                              />
                            </div>
                          );
                        })()}

                        <div className="border border-slate-200 rounded-2xl overflow-hidden">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200">
                              <tr>
                                <th className="px-4 py-3 font-black text-slate-400 uppercase">Trade</th>
                                <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">From</th>
                                <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">To</th>
                                <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Qty Delta</th>
                                <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Cost Delta</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {revisionDiff.categoryDeltas.map((row) => (
                                <tr key={row.category}>
                                  <td className="px-4 py-3 font-bold text-slate-800">{row.category}</td>
                                  <td className="px-4 py-3 text-right text-slate-500">
                                    {row.fromQty} {row.unit}
                                  </td>
                                  <td className="px-4 py-3 text-right text-slate-700 font-semibold">
                                    {row.toQty} {row.unit}
                                  </td>
                                  <td className={`px-4 py-3 text-right font-bold ${row.deltaQty > 0 ? 'text-red-600' : row.deltaQty < 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                                    {row.deltaQty > 0 ? '+' : ''}
                                    {row.deltaQty} {row.unit}
                                  </td>
                                  <td className={`px-4 py-3 text-right font-black ${row.deltaCost > 0 ? 'text-red-600' : row.deltaCost < 0 ? 'text-emerald-600' : 'text-slate-400'}`}>
                                    {row.deltaCost >= 0 ? '+' : ''}
                                    {currencySymbol}
                                    {row.deltaCost.toLocaleString()}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Multi-Page PDF Sheet Selector Modal */}
      {pendingPdfFile && pdfPages.length > 0 && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-md">
          <div className="bg-white w-full max-w-4xl rounded-[2rem] overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-black text-slate-900">Select Architectural Sheet</h3>
                <p className="text-xs text-slate-500">
                  {pendingPdfFile.name} contains {pdfPages.length} sheet(s). Choose which sheet to parse.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <select
                  value={pdfScaleChoice}
                  onChange={(e) => setPdfScaleChoice(e.target.value)}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-800"
                >
                  <option value="auto">Scale: Auto-detect (1:100 fallback)</option>
                  <option value="50">Scale 1:50</option>
                  <option value="100">Scale 1:100</option>
                  <option value="200">Scale 1:200</option>
                </select>
                <button
                  onClick={() => {
                    setPendingPdfFile(null);
                    setPdfPages([]);
                  }}
                  className="text-slate-400 hover:text-slate-800 p-2 bg-slate-50 rounded-xl"
                >
                  <X size={20} />
                </button>
              </div>
            </div>

            <div className="p-6 max-h-[65vh] overflow-y-auto grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {pdfPages.map((pg) => (
                <button
                  key={pg.pageIndex}
                  onClick={async () => {
                    const file = pendingPdfFile;
                    const scaleNum = pdfScaleChoice === 'auto' ? undefined : Number(pdfScaleChoice);
                    setPendingPdfFile(null);
                    setPdfPages([]);
                    await runCADIngestion(file, {
                      pageIndex: pg.pageIndex,
                      pdfScaleRatio: scaleNum,
                    });
                  }}
                  className="text-left bg-slate-50 hover:bg-indigo-50/60 border border-slate-200 hover:border-indigo-400 rounded-2xl p-3 transition-all group space-y-2.5"
                >
                  <div className="h-36 bg-white rounded-xl border border-slate-200 overflow-hidden flex items-center justify-center">
                    <img
                      src={pg.thumbnailDataUrl}
                      alt={pg.label}
                      className="max-h-full max-w-full object-contain group-hover:scale-105 transition-transform"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-900">{pg.label}</span>
                    <span
                      className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full ${
                        pg.isLikelyVector
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-amber-100 text-amber-700'
                      }`}
                    >
                      {pg.isLikelyVector ? `Vector (${pg.vectorCount})` : 'Scanned / Raster'}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 line-clamp-2 font-medium">{pg.snippet}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Layer Confirmation Modal */}
      {showLayerModal && activeGeometry && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md">
          <div className="bg-white w-full max-w-2xl rounded-[2rem] overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-slate-900">CAD Layer Semantics Review</h3>
                <p className="text-xs text-slate-500">Confirm or override how each CAD layer maps to structural quantities.</p>
              </div>
              <button onClick={() => setShowLayerModal(false)} className="p-2 text-slate-400 hover:text-slate-800 rounded-xl bg-slate-50">
                <X size={20} />
              </button>
            </div>
            <div className="p-6 max-h-[60vh] overflow-y-auto space-y-3">
              {activeGeometry.layers.map((layer) => {
                const mapping = project.layerMappings?.[layer] || classifyLayerByRules(layer);
                const stat = activeGeometry.layerStats?.find((s) => s.layer === layer);
                return (
                  <div key={layer} className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                    <div>
                      <p className="text-sm font-black text-slate-900">{layer}</p>
                      <p className="text-[11px] text-slate-500">
                        {stat
                          ? `${stat.polygonCount} polys • ${stat.lineCount} lines • ${stat.circleCount} circles`
                          : 'CAD Layer'}{' '}
                        • {mapping.source} ({mapping.confidence}%)
                      </p>
                    </div>
                    <select
                      value={mapping.elementType}
                      onChange={(e) => handleLayerClassificationChange(layer, e.target.value as ElementClassification)}
                      className="bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-800"
                    >
                      <option value="unknown">Auto (Geometry)</option>
                      <option value="column">Column</option>
                      <option value="footing">Footing / Foundation</option>
                      <option value="beam">Beam</option>
                      <option value="slab">Slab / Room</option>
                      <option value="wall">Wall / Masonry</option>
                      <option value="opening">Door / Window Opening</option>
                      <option value="ignore">Ignore (Grid/Dim/Furn)</option>
                    </select>
                  </div>
                );
              })}
            </div>
            <div className="p-5 bg-slate-50 border-t border-slate-100 flex justify-end">
              <button
                onClick={() => setShowLayerModal(false)}
                className="px-6 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-black uppercase tracking-wider"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Parse Structural Schedule Modal */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md">
          <div className="bg-white w-full max-w-lg rounded-[2rem] overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-slate-900">Parse Structural Schedule Specs</h3>
                <p className="text-xs text-slate-500">
                  Paste column, footing, beam, or slab bar callouts to recalculate IS 2502 BBS weights.
                </p>
              </div>
              <button onClick={() => setShowScheduleModal(false)} className="text-slate-400 hover:text-indigo-600 p-2 bg-slate-50 rounded-xl">
                <X size={18} />
              </button>
            </div>
            <div className="p-6 space-y-3">
              <textarea
                rows={5}
                value={newScheduleText}
                onChange={(e) => setNewScheduleText(e.target.value)}
                placeholder={`Examples (one per line):\nC1 300x450 8-#16 8@150\nF1 1800x1800x450 #12@150\nB1 230x450 4-#16 8@150\nS1 150 THK #10@150`}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl p-4 font-mono text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
            </div>
            <div className="p-6 bg-slate-50 flex gap-3 border-t border-slate-100">
              <button onClick={() => setShowScheduleModal(false)} className="flex-1 py-3 text-xs font-black text-slate-500 uppercase">
                Cancel
              </button>
              <button
                onClick={handleAddScheduleFromText}
                disabled={!newScheduleText.trim()}
                className="flex-1 py-3 text-xs font-black bg-indigo-600 text-white rounded-xl uppercase disabled:opacity-50"
              >
                Parse & Recalculate BBS
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Steel Override Modal */}
      {showSteelManualModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md">
          <div className="bg-white w-full max-w-lg rounded-[2rem] overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-lg font-black text-slate-900">Add Reinforcement Bar Mark</h3>
              <button onClick={() => setShowSteelManualModal(false)} className="text-slate-400 hover:text-indigo-600 p-2 bg-slate-50 rounded-xl">
                <X size={18} />
              </button>
            </div>
            <div className="p-6 grid grid-cols-2 gap-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Bar Mark</label>
                <input
                  type="text"
                  value={newSteel.barMark}
                  onChange={(e) => setNewSteel({ ...newSteel, barMark: e.target.value })}
                  placeholder="e.g. C1-T1"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-sm"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Element</label>
                <select
                  value={newSteel.elementType}
                  onChange={(e) => setNewSteel({ ...newSteel, elementType: e.target.value as any })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-sm"
                >
                  <option value="Column">Column</option>
                  <option value="Footing">Footing</option>
                  <option value="Beam">Beam</option>
                  <option value="Slab">Slab</option>
                </select>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Dia (mm)</label>
                <input
                  type="number"
                  value={newSteel.diameter}
                  onChange={(e) => setNewSteel({ ...newSteel, diameter: Number(e.target.value) })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-sm"
                />
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Weight (MT)</label>
                <input
                  type="number"
                  step="0.01"
                  value={newSteel.totalWeight}
                  onChange={(e) => setNewSteel({ ...newSteel, totalWeight: Number(e.target.value) })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2.5 font-bold text-sm"
                />
              </div>
            </div>
            <div className="p-6 bg-slate-50 flex gap-3 border-t border-slate-100">
              <button onClick={() => setShowSteelManualModal(false)} className="flex-1 py-3 text-xs font-black text-slate-500 uppercase">
                Discard
              </button>
              <button onClick={handleAddSteel} className="flex-1 py-3 text-xs font-black bg-slate-900 text-white rounded-xl uppercase">
                Save Bar Mark
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Client Excel/CSV BOQ Auto-Pricer Modal */}
      <ImportBOQModal
        isOpen={showImportModal}
        onClose={() => setShowImportModal(false)}
        activeRateCard={activeRateCard}
        currencySymbol={currencySymbol}
        hasExistingItems={!project.isDemoData && boqData.length > 0}
        onConfirmImport={handleImportBOQItems}
      />

      {/* Export Modal */}
      {showExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md">
          <div className="bg-white w-full max-w-xl rounded-[2rem] overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-lg font-black text-slate-900">Export Tender Package</h3>
                <p className="text-xs text-slate-500">Multi-sheet Excel with live formulas, printable PDF, CSV, or JSON.</p>
              </div>
              <button onClick={() => setShowExportModal(false)} className="text-slate-400 hover:text-indigo-600 p-2 bg-slate-50 rounded-xl">
                <X size={20} />
              </button>
            </div>
            <div className="p-6 space-y-6">
              <div className="grid grid-cols-4 gap-3">
                {[
                  { id: 'xlsx', label: 'Excel (.xlsx)', icon: <FileSpreadsheet size={18} /> },
                  { id: 'pdf', label: 'Print / PDF', icon: <FileType size={18} /> },
                  { id: 'csv', label: 'CSV', icon: <FileTextIcon size={18} /> },
                  { id: 'json', label: 'JSON', icon: <FileJson size={18} /> },
                ].map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setExportOptions({ ...exportOptions, format: f.id })}
                    className={`flex flex-col items-center gap-2 p-4 rounded-2xl border transition-all ${
                      exportOptions.format === f.id
                        ? 'bg-slate-900 border-slate-900 text-white shadow-lg'
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-indigo-400'
                    }`}
                  >
                    {f.icon}
                    <span className="text-[10px] font-black uppercase">{f.label}</span>
                  </button>
                ))}
              </div>
              {exportOptions.format === 'csv' && (
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">CSV Columns</label>
                  <div className="flex flex-wrap gap-2 mt-2">
                    {availableColumns.map((col) => (
                      <button
                        key={col}
                        onClick={() => {
                          const newCols = exportOptions.columns.includes(col)
                            ? exportOptions.columns.filter((c) => c !== col)
                            : [...exportOptions.columns, col];
                          setExportOptions({ ...exportOptions, columns: newCols });
                        }}
                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black border uppercase ${
                          exportOptions.columns.includes(col)
                            ? 'bg-indigo-600 border-indigo-600 text-white'
                            : 'bg-white border-slate-200 text-slate-500'
                        }`}
                      >
                        {col}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(exportOptions.format === 'xlsx' || exportOptions.format === 'pdf') && (
                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">
                      Client Quotation Branding & Summary
                    </span>
                    <span className="font-black text-indigo-600">
                      Bid Total: {currencySymbol}
                      {commercialSummary.grandTotal.toLocaleString()}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase">Prepared For (Client)</label>
                      <input
                        type="text"
                        placeholder="Client / Developer Name"
                        value={commercialConfig.clientName || ''}
                        onChange={(e) =>
                          handleUpdateCommercial({ ...commercialConfig, clientName: e.target.value })
                        }
                        className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase">Contractor Firm</label>
                      <input
                        type="text"
                        placeholder="Firm Name (or set in Settings)"
                        value={commercialConfig.firmName || ''}
                        onChange={(e) =>
                          handleUpdateCommercial({ ...commercialConfig, firmName: e.target.value })
                        }
                        className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 font-bold"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-400 uppercase">Firm GSTIN / Reg</label>
                      <input
                        type="text"
                        placeholder="GSTIN / Tax ID"
                        value={commercialConfig.firmGstin || ''}
                        onChange={(e) =>
                          handleUpdateCommercial({ ...commercialConfig, firmGstin: e.target.value })
                        }
                        className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 font-bold"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Includes Overhead ({commercialSummary.overheadPct}%), Profit ({commercialSummary.profitPct}%),
                    Contingency ({commercialSummary.contingencyPct}%), GST ({commercialSummary.taxPct}%), and{' '}
                    {(commercialConfig.milestones || []).length} payment milestones.
                  </p>
                </div>
              )}
            </div>
            <div className="p-6 bg-slate-50 flex gap-3 border-t border-slate-100">
              <button onClick={() => setShowExportModal(false)} className="flex-1 py-3 text-xs font-black text-slate-500 uppercase">
                Cancel
              </button>
              <button
                onClick={handleExport}
                className="flex-1 py-3 text-xs font-black bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 flex items-center justify-center gap-2 uppercase"
              >
                <Download size={16} /> Download
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
