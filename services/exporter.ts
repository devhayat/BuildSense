/**
 * BuildSense Real Export Service
 *
 * Generates genuine multi-sheet .xlsx workbooks via ExcelJS (with live =Quantity*Rate formulas),
 * clean CSV/JSON exports, and print-ready PDF engineering reports.
 */

import ExcelJS from 'exceljs';
import {
  BOQItem,
  CommercialConfig,
  CommercialSummary,
  ConstructionScheduleSummary,
  DesignError,
  ProcurementSchedule,
  Project,
  SteelDetail,
} from '../types';
import { computeCommercialSummary, DEFAULT_PAYMENT_MILESTONES } from './calculationEngine';

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildProjectWorkbook(
  project: Project,
  boq: BOQItem[],
  steelDetails: SteelDetail[],
  errors: DesignError[],
  currencySymbol: string,
  procurement?: ProcurementSchedule,
  commercial?: CommercialConfig,
  commercialSummary?: CommercialSummary,
  schedule?: ConstructionScheduleSummary,
): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const firmLabel = commercial?.firmName?.trim() || 'BuildSense AI';
  wb.creator = firmLabel;
  wb.created = new Date();

  const summary =
    commercialSummary ||
    computeCommercialSummary(boq, commercial || project.commercial, undefined, project.floors);
  const milestones =
    commercial?.milestones && commercial.milestones.length > 0
      ? commercial.milestones
      : DEFAULT_PAYMENT_MILESTONES;

  // Sheet 1: Executive Summary & White-Label Commercial Metadata
  const summarySheet = wb.addWorksheet('Executive Summary');
  summarySheet.columns = [
    { header: 'Field', key: 'field', width: 30 },
    { header: 'Value', key: 'value', width: 52 },
  ];
  summarySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summarySheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

  summarySheet.addRows([
    { field: 'Prepared By (Contractor / Firm)', value: firmLabel },
    ...(commercial?.firmGstin ? [{ field: 'Firm GSTIN / Tax Reg', value: commercial.firmGstin }] : []),
    ...(commercial?.firmAddress ? [{ field: 'Firm Contact / Address', value: commercial.firmAddress }] : []),
    ...(commercial?.clientName ? [{ field: 'Prepared For (Client)', value: commercial.clientName }] : []),
    { field: 'Project Name', value: project.name },
    { field: 'Location', value: project.location },
    { field: 'Building Type', value: project.buildingType },
    { field: 'Floors', value: project.floors },
    { field: 'Floor Height (m)', value: project.floorHeight ?? 3.0 },
    { field: 'Analysis Mode', value: project.analysisMode || 'demo' },
    { field: 'Currency', value: currencySymbol },
    { field: 'Direct BOQ Sub-Total', value: summary.directSubTotal },
    { field: `Site Overhead (${summary.overheadPct}%)`, value: summary.overheadAmount },
    { field: `Contractor Profit (${summary.profitPct}%)`, value: summary.profitAmount },
    { field: `Contingency (${summary.contingencyPct}%)`, value: summary.contingencyAmount },
    { field: 'Pre-Tax Tender Bid', value: summary.preTaxTotal },
    { field: `GST / Tax (${summary.taxPct}%)`, value: summary.taxAmount },
    { field: 'GRAND CLIENT QUOTE TOTAL', value: summary.grandTotal },
    ...(summary.effectiveAreaSqFt > 0
      ? [
          { field: 'Built-Up Area (sq.m / sq.ft)', value: `${summary.effectiveAreaSqM} m² (${summary.effectiveAreaSqFt} sq.ft)` },
          { field: `Benchmark Cost (${currencySymbol}/sq.ft)`, value: summary.costPerSqFt },
        ]
      : []),
    { field: 'Project Budget', value: project.budget },
    { field: 'Detected Issues', value: errors.length },
    ...(commercial?.paymentTerms ? [{ field: 'Quote Terms & Validity', value: commercial.paymentTerms }] : []),
    { field: 'Generated On', value: new Date().toLocaleString() },
  ]);

  // Sheet 2: Bill of Quantities (with live Excel formulas for Totals, Markups & GST)
  const boqSheet = wb.addWorksheet('BOQ Takeoff');
  boqSheet.columns = [
    { header: 'Category', key: 'category', width: 18 },
    { header: 'Description', key: 'description', width: 46 },
    { header: 'Net Qty', key: 'quantity', width: 14 },
    { header: 'Unit', key: 'unit', width: 10 },
    { header: `Rate (${currencySymbol})`, key: 'rate', width: 14 },
    { header: `Total (${currencySymbol})`, key: 'total', width: 18 },
    { header: 'Qty w/ Waste', key: 'qtyWaste', width: 15 },
    { header: 'Source', key: 'source', width: 16 },
    { header: 'Confidence %', key: 'confidence', width: 14 },
    { header: 'Engineering Basis', key: 'reasoning', width: 52 },
  ];
  boqSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  boqSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF312E81' } };

  boq.forEach((item, idx) => {
    const rowNumber = idx + 2;
    const row = boqSheet.addRow({
      category: item.category,
      description: item.description,
      quantity: item.quantity,
      unit: item.unit,
      rate: item.rate,
      total: { formula: `C${rowNumber}*E${rowNumber}`, result: item.total },
      qtyWaste: item.quantityWithWaste ?? item.quantity,
      source: item.dataSource,
      confidence: item.confidence,
      reasoning: item.reasoning,
    });
    row.getCell('C').numFmt = '#,##0.00';
    row.getCell('E').numFmt = '#,##0.00';
    row.getCell('F').numFmt = '#,##0.00';
    row.getCell('G').numFmt = '#,##0.00';
  });

  const lastDataRow = Math.max(2, boq.length + 1);
  const subTotalRowNum = boq.length + 2;
  const subRow = boqSheet.addRow({
    category: 'SUB-TOTAL',
    description: 'Direct Construction Cost (BOQ Sub-Total)',
    total:
      boq.length > 0
        ? { formula: `SUM(F2:F${lastDataRow})`, result: summary.directSubTotal }
        : summary.directSubTotal,
  });
  subRow.font = { bold: true };
  subRow.getCell('F').numFmt = '#,##0.00';

  const ohRowNum = subTotalRowNum + 1;
  const ohRow = boqSheet.addRow({
    category: 'OVERHEAD',
    description: `Site & General Overhead (${summary.overheadPct}%)`,
    total: { formula: `F${subTotalRowNum}*${summary.overheadPct / 100}`, result: summary.overheadAmount },
  });
  ohRow.getCell('F').numFmt = '#,##0.00';

  const profitRowNum = ohRowNum + 1;
  const profitRow = boqSheet.addRow({
    category: 'PROFIT',
    description: `Contractor Profit Margin (${summary.profitPct}%)`,
    total: { formula: `F${subTotalRowNum}*${summary.profitPct / 100}`, result: summary.profitAmount },
  });
  profitRow.getCell('F').numFmt = '#,##0.00';

  const contRowNum = profitRowNum + 1;
  const contRow = boqSheet.addRow({
    category: 'CONTINGENCY',
    description: `Risk & Price Contingency (${summary.contingencyPct}%)`,
    total: { formula: `F${subTotalRowNum}*${summary.contingencyPct / 100}`, result: summary.contingencyAmount },
  });
  contRow.getCell('F').numFmt = '#,##0.00';

  const preTaxRowNum = contRowNum + 1;
  const preTaxRow = boqSheet.addRow({
    category: 'PRE-TAX BID',
    description: 'Pre-Tax Tender Value',
    total: { formula: `SUM(F${subTotalRowNum}:F${contRowNum})`, result: summary.preTaxTotal },
  });
  preTaxRow.font = { bold: true };
  preTaxRow.getCell('F').numFmt = '#,##0.00';

  const taxRowNum = preTaxRowNum + 1;
  const taxRow = boqSheet.addRow({
    category: 'GST / TAX',
    description: `Applicable Taxes / GST (${summary.taxPct}%)`,
    total: { formula: `F${preTaxRowNum}*${summary.taxPct / 100}`, result: summary.taxAmount },
  });
  taxRow.getCell('F').numFmt = '#,##0.00';

  const grandTotalRowNum = taxRowNum + 1;
  const grandRow = boqSheet.addRow({
    category: 'GRAND TOTAL',
    description: 'Final Client Tender Quotation Amount',
    total: { formula: `F${preTaxRowNum}+F${taxRowNum}`, result: summary.grandTotal },
  });
  grandRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  grandRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF312E81' } };
  grandRow.getCell('F').numFmt = '#,##0.00';

  // Sheet 3: Payment Milestones (linked live to BOQ Takeoff Grand Total)
  if (milestones.length > 0) {
    const msSheet = wb.addWorksheet('Payment Milestones');
    msSheet.columns = [
      { header: 'Stage #', key: 'stage', width: 10 },
      { header: 'Milestone Stage', key: 'label', width: 38 },
      { header: 'Release Condition', key: 'stageNote', width: 34 },
      { header: 'Share (%)', key: 'percent', width: 14 },
      { header: `Amount (${currencySymbol})`, key: 'amount', width: 20 },
    ];
    msSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    msSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

    milestones.forEach((m, idx) => {
      const rNum = idx + 2;
      const msAmt = Math.round((summary.grandTotal * (m.percent / 100)) * 100) / 100;
      const r = msSheet.addRow({
        stage: idx + 1,
        label: m.label,
        stageNote: m.stageNote || '',
        percent: m.percent,
        amount: {
          formula: `D${rNum}/100*'BOQ Takeoff'!$F$${grandTotalRowNum}`,
          result: msAmt,
        },
      });
      r.getCell('E').numFmt = '#,##0.00';
    });

    const msLastRow = milestones.length + 1;
    const msSumRow = msSheet.addRow({
      label: 'TOTAL CONTRACT VALUE',
      percent: {
        formula: `SUM(D2:D${msLastRow})`,
        result: milestones.reduce((s, m) => s + m.percent, 0),
      },
      amount: {
        formula: `SUM(E2:E${msLastRow})`,
        result: summary.grandTotal,
      },
    });
    msSumRow.font = { bold: true };
    msSumRow.getCell('E').numFmt = '#,##0.00';
  }

  // Sheet 4: Reinforcement BBS
  if (steelDetails.length > 0) {
    const steelSheet = wb.addWorksheet('Steel BBS');
    steelSheet.columns = [
      { header: 'Bar Mark', key: 'barMark', width: 16 },
      { header: 'Element', key: 'elementType', width: 14 },
      { header: 'Dia (mm)', key: 'diameter', width: 12 },
      { header: 'Spacing (mm)', key: 'spacing', width: 14 },
      { header: 'Cutting Len (m)', key: 'cuttingLengthM', width: 16 },
      { header: 'Shape', key: 'shape', width: 20 },
      { header: 'Net Weight (MT)', key: 'totalWeight', width: 16 },
      { header: 'Basis', key: 'reasoning', width: 42 },
    ];
    steelSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    steelSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    steelDetails.forEach((bar) => steelSheet.addRow(bar));
  }

  // Sheet 5: Calculation Derivations Audit Trail
  const derivSheet = wb.addWorksheet('Derivations & Audit');
  derivSheet.columns = [
    { header: 'BOQ Category', key: 'category', width: 16 },
    { header: 'Step Description', key: 'description', width: 34 },
    { header: 'Formula', key: 'formula', width: 38 },
    { header: 'Result', key: 'result', width: 14 },
    { header: 'Unit', key: 'unit', width: 10 },
    { header: 'CAD Source Ref', key: 'sourceRef', width: 28 },
  ];
  derivSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  derivSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

  boq.forEach((item) => {
    item.derivation?.steps.forEach((step) => {
      derivSheet.addRow({
        category: item.category,
        description: step.description,
        formula: step.formula,
        result: step.result,
        unit: step.unit,
        sourceRef: step.sourceRef || '',
      });
    });
  });

  // Sheet 6: Design Error & Code Checks
  if (errors.length > 0) {
    const errSheet = wb.addWorksheet('Design Checks');
    errSheet.columns = [
      { header: 'Severity', key: 'severity', width: 14 },
      { header: 'Location', key: 'location', width: 28 },
      { header: 'Issue', key: 'issue', width: 44 },
      { header: 'Recommendation', key: 'recommendation', width: 52 },
      { header: 'Detected By', key: 'detectedBy', width: 18 },
    ];
    errSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    errSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF991B1B' } };
    errors.forEach((e) => errSheet.addRow(e));
  }

  // Sheet 7: Material & Rebar Procurement Schedule
  if (procurement && (procurement.materials.length > 0 || procurement.rebarByDiameter.length > 0)) {
    const procSheet = wb.addWorksheet('Material Procurement');
    procSheet.columns = [
      { header: 'Material / Rebar', key: 'material', width: 32 },
      { header: 'Specification', key: 'specification', width: 38 },
      { header: 'Net Qty', key: 'netQuantity', width: 14 },
      { header: 'Waste %', key: 'wastePercent', width: 12 },
      { header: 'Order Qty', key: 'orderQuantity', width: 14 },
      { header: 'Unit', key: 'unit', width: 12 },
      { header: 'Alternate / Notes', key: 'altDisplay', width: 26 },
      { header: 'Formula', key: 'formula', width: 44 },
    ];
    procSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    procSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
    procurement.materials.forEach((m) => procSheet.addRow(m));

    if (procurement.rebarByDiameter.length > 0) {
      procSheet.addRow({});
      const hdr = procSheet.addRow({
        material: 'REBAR ORDER BY DIAMETER (+5%)',
        specification: 'Length (m)',
        netQuantity: 'Weight (kg)',
        wastePercent: 'Bundles (~50kg)',
        orderQuantity: 'Order (MT)',
        unit: 'Unit',
      });
      hdr.font = { bold: true };
      procurement.rebarByDiameter.forEach((r) => {
        procSheet.addRow({
          material: `Fe500D Ø${r.diameterMm}mm TMT`,
          specification: `${r.lengthM} m`,
          netQuantity: r.weightKg,
          wastePercent: r.bundlesApprox,
          orderQuantity: r.weightMT,
          unit: 'MT',
        });
      });
    }
  }

  // Sheet 8: Construction Schedule & Monthly Cashflow S-Curve
  if (schedule && schedule.phases.length > 0) {
    const schSheet = wb.addWorksheet('Schedule & Cashflow');
    schSheet.columns = [
      { header: 'Phase / Period', key: 'label', width: 36 },
      { header: 'Active Trades / Fronts', key: 'trades', width: 42 },
      { header: 'Start / Man-Days', key: 'colC', width: 18 },
      { header: 'End / Work Value', key: 'colD', width: 20 },
      { header: 'Duration / Cumulative', key: 'colE', width: 22 },
      { header: 'Phase Value / Share %', key: 'colF', width: 20 },
    ];
    schSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    schSheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

    schedule.phases.forEach((p) => {
      const r = schSheet.addRow({
        label: p.name,
        trades: p.categories.join(', '),
        colC: `Wk ${p.startWeek} (${p.manDays} MD)`,
        colD: `Wk ${p.endWeek}`,
        colE: `${p.durationWeeks} weeks (${p.assignedWorkers} crew)`,
        colF: p.phaseCost,
      });
      r.getCell('F').numFmt = '#,##0.00';
    });

    schSheet.addRow({});
    const cfHdr = schSheet.addRow({
      label: 'MONTHLY CASHFLOW S-CURVE',
      trades: 'Active Phases',
      colC: 'Progress %',
      colD: `Monthly Work (${currencySymbol})`,
      colE: `Cumulative (${currencySymbol})`,
      colF: 'Share %',
    });
    cfHdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cfHdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF312E81' } };

    const firstCfRow = cfHdr.number + 1;
    schedule.monthlyCashflow.forEach((m, idx) => {
      const rowNum = firstCfRow + idx;
      const r = schSheet.addRow({
        label: m.monthLabel,
        trades: m.activePhases.join(' + '),
        colC: m.cumulativePercent,
        colD: m.plannedWorkCost,
        colE: { formula: `SUM($D$${firstCfRow}:D${rowNum})`, result: m.cumulativeCost },
        colF:
          schedule.totalScheduledCost > 0
            ? Math.round((m.plannedWorkCost / schedule.totalScheduledCost) * 1000) / 10
            : 0,
      });
      r.getCell('D').numFmt = '#,##0.00';
      r.getCell('E').numFmt = '#,##0.00';
    });
  }

  return wb;
}

export async function exportProjectExcel(
  project: Project,
  boq: BOQItem[],
  steelDetails: SteelDetail[],
  errors: DesignError[],
  currencySymbol: string,
  procurement?: ProcurementSchedule,
  commercial?: CommercialConfig,
  commercialSummary?: CommercialSummary,
  schedule?: ConstructionScheduleSummary,
): Promise<void> {
  const wb = buildProjectWorkbook(
    project,
    boq,
    steelDetails,
    errors,
    currencySymbol,
    procurement,
    commercial,
    commercialSummary,
    schedule,
  );
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(blob, `BuildSense_Tender_${safeName}.xlsx`);
}

export function exportProjectCSV(
  project: Project,
  boq: BOQItem[],
  columns: string[],
): void {
  const header = columns.join(',');
  const rows = boq.map((item) =>
    columns
      .map((col) => {
        const key = col.toLowerCase();
        const val = (item as any)[key] ?? '';
        return typeof val === 'string' ? `"${val.replace(/"/g, '""')}"` : val;
      })
      .join(','),
  );
  const blob = new Blob(['\ufeff', header, '\n', rows.join('\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(blob, `BuildSense_BOQ_${safeName}.csv`);
}

export function exportProjectJSON(
  project: Project,
  boq: BOQItem[],
  steelDetails: SteelDetail[],
  errors: DesignError[],
): void {
  const payload = {
    project: {
      id: project.id,
      name: project.name,
      location: project.location,
      buildingType: project.buildingType,
      floors: project.floors,
      analysisMode: project.analysisMode,
    },
    exportedAt: new Date().toISOString(),
    boq,
    steelDetails,
    errors,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(blob, `BuildSense_BOQ_${safeName}.json`);
}

export function printProjectPDFReport(
  project: Project,
  boq: BOQItem[],
  steelDetails: SteelDetail[],
  errors: DesignError[],
  currencySymbol: string,
  procurement?: ProcurementSchedule,
  commercial?: CommercialConfig,
  commercialSummary?: CommercialSummary,
  schedule?: ConstructionScheduleSummary,
): void {
  const win = window.open('', '_blank', 'width=1024,height=768');
  if (!win) {
    alert('Popup blocked — please allow popups to print or save as PDF.');
    return;
  }

  const summary =
    commercialSummary ||
    computeCommercialSummary(boq, commercial || project.commercial, undefined, project.floors);
  const milestones =
    commercial?.milestones && commercial.milestones.length > 0
      ? commercial.milestones
      : DEFAULT_PAYMENT_MILESTONES;
  const firmName = commercial?.firmName?.trim() || 'BuildSense AI';
  const escapeHtml = (s: unknown) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const boqRows = boq
    .map(
      (i) => `
      <tr>
        <td><strong>${escapeHtml(i.category)}</strong><br/><small style="color:#475569">${escapeHtml(i.description)}</small></td>
        <td style="text-align:right">${i.quantity.toLocaleString()}</td>
        <td style="text-align:center">${escapeHtml(i.unit)}</td>
        <td style="text-align:right">${escapeHtml(currencySymbol)}${i.rate.toLocaleString()}</td>
        <td style="text-align:right"><strong>${escapeHtml(currencySymbol)}${i.total.toLocaleString()}</strong></td>
        <td style="text-align:center">${escapeHtml(i.dataSource)}</td>
      </tr>`,
    )
    .join('');

  const milestoneRows = milestones
    .map(
      (m, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td>
        <td><strong>${escapeHtml(m.label)}</strong></td>
        <td>${escapeHtml(m.stageNote || '')}</td>
        <td style="text-align:center">${m.percent}%</td>
        <td style="text-align:right"><strong>${escapeHtml(currencySymbol)}${Math.round(summary.grandTotal * (m.percent / 100)).toLocaleString()}</strong></td>
      </tr>`,
    )
    .join('');

  const steelRows = steelDetails
    .map(
      (s) => `
      <tr>
        <td>${escapeHtml(s.barMark)}</td>
        <td>${escapeHtml(s.elementType || 'General')}</td>
        <td style="text-align:center">${s.diameter} mm</td>
        <td style="text-align:center">${s.spacing} mm c/c</td>
        <td>${escapeHtml(s.shape)}</td>
        <td style="text-align:right">${s.totalWeight.toFixed(2)} MT</td>
      </tr>`,
    )
    .join('');

  const errRows = errors
    .map(
      (e) => `
      <li><strong>[${escapeHtml(e.severity)}] ${escapeHtml(e.location)}:</strong> ${escapeHtml(e.issue)} — <em>${escapeHtml(e.recommendation)}</em></li>`,
    )
    .join('');

  const procRows = (procurement?.materials || [])
    .map(
      (m) => `
      <tr>
        <td><strong>${escapeHtml(m.material)}</strong><br/><small style="color:#475569">${escapeHtml(m.specification)}</small></td>
        <td style="text-align:right">${m.netQuantity.toLocaleString()} ${escapeHtml(m.unit)}</td>
        <td style="text-align:center">+${m.wastePercent}%</td>
        <td style="text-align:right"><strong>${m.orderQuantity.toLocaleString()} ${escapeHtml(m.unit)}</strong></td>
      </tr>`,
    )
    .join('');

  const schedulePhaseRows = (schedule?.phases || [])
    .map(
      (p) => `
      <tr>
        <td><strong>${escapeHtml(p.name)}</strong><br/><small style="color:#475569">${escapeHtml(p.categories.join(', '))}</small></td>
        <td style="text-align:center">Wk ${p.startWeek} – Wk ${p.endWeek} (${p.durationWeeks}w)</td>
        <td style="text-align:center">${p.manDays} MD (${p.assignedWorkers} crew)</td>
        <td style="text-align:right"><strong>${escapeHtml(currencySymbol)}${Math.round(p.phaseCost).toLocaleString()}</strong> (${p.costSharePct}%)</td>
      </tr>`,
    )
    .join('');

  const scheduleMonthRows = (schedule?.monthlyCashflow || [])
    .map(
      (m) => `
      <tr>
        <td><strong>${escapeHtml(m.monthLabel)}</strong></td>
        <td style="text-align:right">${escapeHtml(currencySymbol)}${Math.round(m.plannedWorkCost).toLocaleString()}</td>
        <td style="text-align:right"><strong>${escapeHtml(currencySymbol)}${Math.round(m.cumulativeCost).toLocaleString()}</strong></td>
        <td style="text-align:center">${m.cumulativePercent}%</td>
      </tr>`,
    )
    .join('');

  win.document.write(`<!DOCTYPE html>
  <html>
    <head>
      <title>${escapeHtml(firmName)} Tender Proposal - ${escapeHtml(project.name)}</title>
      <style>
        body { font-family: Inter, Arial, sans-serif; color: #0f172a; padding: 32px; }
        .letterhead { display: flex; justify-content: space-between; border-bottom: 3px solid #312e81; padding-bottom: 14px; margin-bottom: 18px; }
        .brand { font-size: 22px; font-weight: 900; color: #0f172a; }
        .sub { color: #475569; font-size: 12px; margin-top: 4px; }
        .meta { color: #475569; font-size: 12px; margin-bottom: 20px; background: #f8fafc; padding: 10px 14px; border-radius: 8px; border: 1px solid #e2e8f0; }
        table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 20px; font-size: 12px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px 10px; vertical-align: top; }
        th { background: #0f172a; color: #fff; text-align: left; font-size: 11px; text-transform: uppercase; }
        .summary-box { width: 340px; margin-left: auto; margin-bottom: 24px; }
        .summary-box tr.grand td { background: #312e81; color: #fff; font-weight: 900; font-size: 14px; }
        .sig-row { display: flex; justify-content: space-between; margin-top: 40px; font-size: 12px; }
        .sig-box { width: 42%; border-top: 1px solid #64748b; padding-top: 8px; }
        @media print { body { padding: 12px; } }
      </style>
    </head>
    <body>
      <div class="letterhead">
        <div>
          <div class="brand">${escapeHtml(firmName)}</div>
          <div class="sub">${commercial?.firmGstin ? `GSTIN: ${escapeHtml(commercial.firmGstin)} • ` : ''}${escapeHtml(commercial?.firmAddress || 'Civil Engineering & Quantity Surveying Proposal')}</div>
        </div>
        <div style="text-align:right; font-size:12px;">
          <strong>COMMERCIAL TENDER QUOTATION</strong><br/>
          Date: ${new Date().toLocaleDateString()}<br/>
          ${commercial?.clientName ? `Prepared For: <strong>${escapeHtml(commercial.clientName)}</strong>` : ''}
        </div>
      </div>
      <div class="meta">
        Project: <strong>${escapeHtml(project.name)}</strong> | Location: ${escapeHtml(project.location)} |
        Type: ${escapeHtml(project.buildingType)} (${project.floors} Floors) | Mode: ${escapeHtml(project.analysisMode || 'demo')}
        ${summary.effectiveAreaSqFt > 0 ? ` | Built-Up Area: ${summary.effectiveAreaSqM} m² (${summary.effectiveAreaSqFt.toLocaleString()} sq.ft)` : ''}
      </div>
      <h2>1. Bill of Quantities (BOQ)</h2>
      <table>
        <thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Total</th><th>Source</th></tr></thead>
        <tbody>${boqRows}</tbody>
      </table>
      <table class="summary-box">
        <tbody>
          <tr><td>Direct BOQ Sub-Total</td><td style="text-align:right"><strong>${escapeHtml(currencySymbol)}${summary.directSubTotal.toLocaleString()}</strong></td></tr>
          ${summary.overheadPct > 0 ? `<tr><td>Site Overhead (${summary.overheadPct}%)</td><td style="text-align:right">+${escapeHtml(currencySymbol)}${summary.overheadAmount.toLocaleString()}</td></tr>` : ''}
          ${summary.profitPct > 0 ? `<tr><td>Contractor Profit (${summary.profitPct}%)</td><td style="text-align:right">+${escapeHtml(currencySymbol)}${summary.profitAmount.toLocaleString()}</td></tr>` : ''}
          ${summary.contingencyPct > 0 ? `<tr><td>Contingency (${summary.contingencyPct}%)</td><td style="text-align:right">+${escapeHtml(currencySymbol)}${summary.contingencyAmount.toLocaleString()}</td></tr>` : ''}
          <tr><td>Pre-Tax Bid Value</td><td style="text-align:right"><strong>${escapeHtml(currencySymbol)}${summary.preTaxTotal.toLocaleString()}</strong></td></tr>
          ${summary.taxPct > 0 ? `<tr><td>GST / Tax (${summary.taxPct}%)</td><td style="text-align:right">+${escapeHtml(currencySymbol)}${summary.taxAmount.toLocaleString()}</td></tr>` : ''}
          <tr class="grand"><td>GRAND CLIENT QUOTE</td><td style="text-align:right">${escapeHtml(currencySymbol)}${summary.grandTotal.toLocaleString()}</td></tr>
          ${summary.costPerSqFt > 0 ? `<tr><td>Unit Rate Benchmark</td><td style="text-align:right">${escapeHtml(currencySymbol)}${summary.costPerSqFt.toLocaleString()}/sq.ft</td></tr>` : ''}
        </tbody>
      </table>
      <h2>2. Payment Milestone Schedule</h2>
      <table>
        <thead><tr><th>#</th><th>Milestone Stage</th><th>Release Condition</th><th>%</th><th>Payable</th></tr></thead>
        <tbody>${milestoneRows}</tbody>
      </table>
      ${
        steelDetails.length > 0
          ? `<h2>3. Reinforcement Schedule (BBS)</h2>
             <table><thead><tr><th>Mark</th><th>Element</th><th>Dia</th><th>Spacing</th><th>Shape</th><th>Weight</th></tr></thead>
             <tbody>${steelRows}</tbody></table>`
          : ''
      }
      ${
        procRows
          ? `<h2>4. Material Procurement Schedule (${escapeHtml(procurement?.concreteGrade)})</h2>
             <table><thead><tr><th>Material</th><th>Net Qty</th><th>Waste</th><th>Order Qty</th></tr></thead>
             <tbody>${procRows}</tbody></table>`
          : ''
      }
      ${
        schedule && schedulePhaseRows
          ? `<h2>5. Execution Timeline & Monthly Cashflow (${schedule.totalMonths} Months / ${schedule.totalWeeks} Weeks)</h2>
             <table><thead><tr><th>Construction Phase</th><th>Schedule Window</th><th>Labor Crew</th><th>Phase Value</th></tr></thead>
             <tbody>${schedulePhaseRows}</tbody></table>
             <table><thead><tr><th>Period</th><th>Monthly Drawdown</th><th>Cumulative S-Curve</th><th>Cumulative %</th></tr></thead>
             <tbody>${scheduleMonthRows}</tbody></table>`
          : ''
      }
      ${
        errors.length > 0
          ? `<h2>${schedule && schedulePhaseRows ? '6' : '5'}. Design & Geometric Audit Findings (${errors.length})</h2><ul>${errRows}</ul>`
          : `<h2>${schedule && schedulePhaseRows ? '6' : '5'}. Design & Geometric Audit</h2><p>No geometric or code anomalies flagged.</p>`
      }
      ${commercial?.paymentTerms ? `<p style="font-size:11px; color:#475569; margin-top:16px;"><strong>Terms & Validity:</strong> ${escapeHtml(commercial.paymentTerms)}</p>` : ''}
      <div class="sig-row">
        <div class="sig-box"><strong>Authorized Signatory</strong><br/>${escapeHtml(firmName)}</div>
        <div class="sig-box"><strong>Client Acceptance</strong><br/>${escapeHtml(commercial?.clientName || 'Client Representative')}</div>
      </div>
      <script>window.onload = () => { window.print(); };</script>
    </body>
  </html>`);
  win.document.close();
}
