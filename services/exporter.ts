/**
 * BuildSense Real Export Service
 *
 * Generates genuine multi-sheet .xlsx workbooks via ExcelJS (with live =Quantity*Rate formulas),
 * clean CSV/JSON exports, and print-ready PDF engineering reports.
 */

import ExcelJS from 'exceljs';
import { BOQItem, DesignError, ProcurementSchedule, Project, SteelDetail } from '../types';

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

export async function exportProjectExcel(
  project: Project,
  boq: BOQItem[],
  steelDetails: SteelDetail[],
  errors: DesignError[],
  currencySymbol: string,
  procurement?: ProcurementSchedule,
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BuildSense AI';
  wb.created = new Date();

  // Sheet 1: Executive Summary
  const summarySheet = wb.addWorksheet('Executive Summary');
  summarySheet.columns = [
    { header: 'Field', key: 'field', width: 28 },
    { header: 'Value', key: 'value', width: 48 },
  ];
  summarySheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summarySheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };

  const totalCost = boq.reduce((s, item) => s + item.total, 0);
  summarySheet.addRows([
    { field: 'Project Name', value: project.name },
    { field: 'Location', value: project.location },
    { field: 'Building Type', value: project.buildingType },
    { field: 'Floors', value: project.floors },
    { field: 'Floor Height (m)', value: project.floorHeight ?? 3.0 },
    { field: 'Analysis Mode', value: project.analysisMode || 'demo' },
    { field: 'Currency', value: currencySymbol },
    { field: 'Estimated BOQ Sub-Total', value: totalCost },
    { field: 'Project Budget', value: project.budget },
    { field: 'Detected Issues', value: errors.length },
    { field: 'Generated On', value: new Date().toLocaleString() },
  ]);

  // Sheet 2: Bill of Quantities (with live Excel formula for Total)
  const boqSheet = wb.addWorksheet('BOQ Takeoff');
  boqSheet.columns = [
    { header: 'Category', key: 'category', width: 16 },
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

  const lastDataRow = boq.length + 1;
  const totalRow = boqSheet.addRow({
    category: 'TOTAL',
    description: 'Estimated Construction Cost (BOQ Sub-Total)',
    total: { formula: `SUM(F2:F${lastDataRow})`, result: totalCost },
  });
  totalRow.font = { bold: true };
  totalRow.getCell('F').numFmt = '#,##0.00';

  // Sheet 3: Reinforcement BBS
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

  // Sheet 4: Calculation Derivations Audit Trail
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

  // Sheet 5: Design Error & Code Checks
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

  // Sheet 6: Material & Rebar Procurement Schedule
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

  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const safeName = project.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
  triggerDownload(blob, `BuildSense_BOQ_${safeName}.xlsx`);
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
): void {
  const win = window.open('', '_blank', 'width=1024,height=768');
  if (!win) {
    alert('Popup blocked — please allow popups to print or save as PDF.');
    return;
  }

  const totalCost = boq.reduce((s, i) => s + i.total, 0);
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

  win.document.write(`<!DOCTYPE html>
  <html>
    <head>
      <title>BuildSense Report - ${escapeHtml(project.name)}</title>
      <style>
        body { font-family: Inter, Arial, sans-serif; color: #0f172a; padding: 32px; }
        h1 { margin: 0; font-size: 24px; }
        .meta { color: #475569; font-size: 12px; margin-top: 6px; margin-bottom: 24px; }
        table { width: 100%; border-collapse: collapse; margin-top: 12px; margin-bottom: 24px; font-size: 12px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px 10px; vertical-align: top; }
        th { background: #0f172a; color: #fff; text-align: left; font-size: 11px; text-transform: uppercase; }
        .total { font-size: 18px; font-weight: 800; text-align: right; margin: 16px 0; }
        @media print { body { padding: 12px; } }
      </style>
    </head>
    <body>
      <h1>BuildSense AI — Engineering Quantity Takeoff Report</h1>
      <div class="meta">
        Project: <strong>${escapeHtml(project.name)}</strong> | Location: ${escapeHtml(project.location)} |
        Type: ${escapeHtml(project.buildingType)} (${project.floors} Floors) | Mode: ${escapeHtml(project.analysisMode || 'demo')} |
        Date: ${new Date().toLocaleDateString()}
      </div>
      <h2>1. Bill of Quantities (BOQ)</h2>
      <table>
        <thead><tr><th>Item</th><th>Qty</th><th>Unit</th><th>Rate</th><th>Total</th><th>Source</th></tr></thead>
        <tbody>${boqRows}</tbody>
      </table>
      <div class="total">Estimated Sub-Total: ${escapeHtml(currencySymbol)}${totalCost.toLocaleString()}</div>
      ${
        steelDetails.length > 0
          ? `<h2>2. Reinforcement Schedule (BBS)</h2>
             <table><thead><tr><th>Mark</th><th>Element</th><th>Dia</th><th>Spacing</th><th>Shape</th><th>Weight</th></tr></thead>
             <tbody>${steelRows}</tbody></table>`
          : ''
      }
      ${
        procRows
          ? `<h2>3. Material Procurement Schedule (${escapeHtml(procurement?.concreteGrade)})</h2>
             <table><thead><tr><th>Material</th><th>Net Qty</th><th>Waste</th><th>Order Qty</th></tr></thead>
             <tbody>${procRows}</tbody></table>`
          : ''
      }
      ${
        errors.length > 0
          ? `<h2>4. Design & Geometric Audit Findings (${errors.length})</h2><ul>${errRows}</ul>`
          : '<h2>4. Design & Geometric Audit</h2><p>No geometric or code anomalies flagged.</p>'
      }
      <script>window.onload = () => { window.print(); };</script>
    </body>
  </html>`);
  win.document.close();
}
