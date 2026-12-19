/**
 * BuildSense Client Tender BOQ Importer (.xlsx / .csv)
 *
 * Parses blank or partially-priced contractor/PMC tender spreadsheets deterministically
 * using ExcelJS (already bundled), maps columns automatically, detects construction
 * trades, and fills missing unit rates from the active regional RateCard.
 */

import ExcelJS from 'exceljs';
import { BOQItem, RateCard } from '../types';

export interface ImportedBOQColumnMap {
  headerRowIndex: number;
  categoryCol: number | null;
  descriptionCol: number;
  quantityCol: number;
  unitCol: number | null;
  rateCol: number | null;
}

export interface RawTableSheet {
  sheetName: string;
  rows: string[][];
}

export interface ImportedBOQRowPreview {
  rowNumber: number;
  rawCategory: string;
  matchedCategory: string;
  description: string;
  quantity: number;
  unit: string;
  sourceRate: number;
  rateCardRate: number | null;
  finalRate: number;
  rateSourceLabel: string;
  total: number;
  selected: boolean;
}

export type RateMatchMode = 'fill-missing' | 'override-all' | 'keep-file-only';

const CATEGORY_MATCHERS: { category: string; keywords: RegExp }[] = [
  { category: 'Excavation', keywords: /\b(excavat|earthwork|trench|backfill|disposal)/i },
  { category: 'PCC', keywords: /\b(pcc\b|plain\s+cement|blinding|lean\s+concrete|1:3:6|1:4:8)/i },
  { category: 'Formwork', keywords: /\b(formwork|shutter|centering|staging|propping)/i },
  { category: 'Steel', keywords: /\b(steel|rebar|reinforcement|tmt\b|fe\s*500|fe\s*550|tor\s*steel|bar\s*bend)/i },
  { category: 'Concrete', keywords: /\b(concrete|rcc\b|rmc\b|m15\b|m20\b|m25\b|m30\b|footing|column|beam|slab|plinth)/i },
  { category: 'Brickwork', keywords: /\b(brick|aac\b|block|masonry|cmu\b|partition\s+wall|honeycomb)/i },
  { category: 'Plaster', keywords: /\b(plaster|render|stucco|putty|gypsum)/i },
  { category: 'Flooring', keywords: /\b(floor|tile|vitrified|granite|marble|skirting|screed|terrazzo)/i },
  { category: 'Waterproofing', keywords: /\b(waterproof|coba|membrane|epoxy)/i },
  { category: 'Painting', keywords: /\b(paint|primer|emulsion|weathercoat|enamel|whitewash)/i },
  { category: 'Electrical', keywords: /\b(electric|wiring|cable|conduit|switch|db\s+panel|earthing|lighting|mcb\b)/i },
  { category: 'Plumbing', keywords: /\b(plumb|cpvc|upvc|pipe|drain|sanitary|water\s+supply|swr\b)/i },
  { category: 'Doors & Windows', keywords: /\b(door|window|frame|glaz|ventilator|aluminium)/i },
];

const SUMMARY_ROW_REGEX =
  /^(sub[\s-]*total|total(\s+amount|\s+cost)?|grand\s+total|overhead|profit|contingency|gst|tax|cgst|sgst|igst|net\s+payable|summary)\b/i;

function unwrapExcelCellValue(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (val instanceof Date) return val.toISOString().split('T')[0];
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if ('result' in obj && obj.result !== undefined) {
      return unwrapExcelCellValue(obj.result);
    }
    if ('text' in obj && typeof obj.text === 'string') {
      return obj.text.trim();
    }
    if ('richText' in obj && Array.isArray(obj.richText)) {
      return obj.richText.map((r: any) => String(r?.text ?? '')).join('').trim();
    }
    if ('hyperlink' in obj && typeof obj.text === 'string') {
      return obj.text.trim();
    }
  }
  return String(val).trim();
}

/**
 * Parse a single CSV line safely respecting RFC-4180 double-quoted fields.
 */
function parseDelimitedLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseCSVTextToGrid(text: string): RawTableSheet {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const firstLine = lines[0] || '';
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const commaCount = (firstLine.match(/,/g) || []).length;
  const delimiter = tabCount > commaCount ? '\t' : ',';

  return {
    sheetName: 'CSV Import',
    rows: lines.map((line) => parseDelimitedLine(line, delimiter)),
  };
}

export async function parseSpreadsheetBufferToSheets(
  buffer: ArrayBuffer,
  filename: string,
): Promise<RawTableSheet[]> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
    const decoded = new TextDecoder('utf-8').decode(buffer);
    return [parseCSVTextToGrid(decoded)];
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);

  const sheets: RawTableSheet[] = [];
  wb.worksheets.forEach((ws) => {
    const rows: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals: string[] = [];
      const maxCol = Math.max(row.cellCount, (row.values as unknown[])?.length - 1 || 0);
      for (let c = 1; c <= maxCol; c++) {
        vals.push(unwrapExcelCellValue(row.getCell(c).value));
      }
      if (vals.some((v) => v.length > 0)) {
        rows.push(vals);
      }
    });
    if (rows.length > 0) {
      sheets.push({ sheetName: ws.name, rows });
    }
  });

  return sheets;
}

export function normalizeBOQUnit(rawUnit: string, category?: string): string {
  const u = rawUnit.trim().toLowerCase().replace(/\s+/g, '');
  if (!u) {
    if (category === 'Steel') return 'MT';
    if (category === 'Concrete' || category === 'PCC' || category === 'Excavation') return 'm³';
    return 'm²';
  }
  if (u === 'cum' || u === 'cu.m' || u === 'cu.m.' || u === 'm3' || u === 'm³') return 'm³';
  if (u === 'sqm' || u === 'sq.m' || u === 'sq.m.' || u === 'm2' || u === 'm²') return 'm²';
  if (u === 'sqft' || u === 'sq.ft' || u === 'sq.ft.' || u === 'sft' || u === 'ft2') return 'sq.ft';
  if (u === 'cft' || u === 'cuft' || u === 'cu.ft') return 'cft';
  if (u === 'mt' || u === 'ton' || u === 'tons' || u === 'tonne' || u === 'tonnes') return 'MT';
  if (u === 'kg' || u === 'kgs') return 'kg';
  if (u === 'ls' || u === 'l.s' || u === 'l.s.' || u === 'lumpsum') return 'L.S.';
  if (u === 'nos' || u === 'no' || u === 'no.' || u === 'pcs' || u === 'each') return 'Nos';
  if (u === 'rmt' || u === 'rm' || u === 'r.m' || u === 'm' || u === 'mtr') return 'm';
  return rawUnit.trim();
}

export function matchBOQCategory(description: string, rawCategory?: string): string {
  const combined = `${rawCategory || ''} ${description}`.trim();
  for (const matcher of CATEGORY_MATCHERS) {
    if (matcher.keywords.test(combined)) {
      return matcher.category;
    }
  }
  const cleanCat = (rawCategory || '').trim();
  if (cleanCat && cleanCat.length <= 24 && !/^\d+(\.\d+)*$/.test(cleanCat)) {
    return cleanCat;
  }
  return 'General';
}

export function parseNumericCell(raw: string | undefined): number {
  if (!raw) return 0;
  // Strip currency symbols, commas, whitespace, and trailing unit notes
  const cleaned = raw.replace(/[₹$€£,\s]/g, '').replace(/^(AED|USD|INR)/i, '');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Locate header row and infer Category / Description / Qty / Unit / Rate columns.
 */
export function detectBOQColumns(rows: string[][]): ImportedBOQColumnMap {
  let bestRowIdx = 0;
  let bestScore = -1;

  const limit = Math.min(rows.length, 15);
  for (let r = 0; r < limit; r++) {
    const cells = rows[r].map((c) => c.toLowerCase());
    let score = 0;
    if (cells.some((c) => /desc|particular|scope|item\s*name|work/.test(c))) score += 3;
    if (cells.some((c) => /\b(qty|quantity|net\s*qty|est\.?\s*qty)\b/.test(c))) score += 3;
    if (cells.some((c) => /\b(unit|uom)\b/.test(c))) score += 2;
    if (cells.some((c) => /\b(rate|unit\s*price|unit\s*rate)\b/.test(c))) score += 2;
    if (cells.some((c) => /\b(cat|category|trade|head|section)\b/.test(c))) score += 1;
    if (score > bestScore) {
      bestScore = score;
      bestRowIdx = r;
    }
  }

  const headerCells = (rows[bestRowIdx] || []).map((c) => c.toLowerCase().trim());
  const findCol = (pattern: RegExp): number | null => {
    const idx = headerCells.findIndex((c) => pattern.test(c));
    return idx >= 0 ? idx : null;
  };

  let descriptionCol = findCol(/desc|particular|scope|item\s*name|work/);
  let quantityCol = findCol(/\b(qty|quantity|net\s*qty|est\.?\s*qty)\b/);
  const categoryCol = findCol(/\b(cat|category|trade|head|section)\b/);
  const unitCol = findCol(/\b(unit|uom)\b/);
  const rateCol = findCol(/rate|unit\s*price|unit\s*rate/);

  // Fallback heuristics if headers aren't literally named
  if (descriptionCol === null) {
    descriptionCol = headerCells.length >= 2 ? 1 : 0;
  }
  if (quantityCol === null) {
    const fallbackQty = Math.min(Math.max(descriptionCol + 1, 1), Math.max(0, headerCells.length - 1));
    quantityCol = fallbackQty === descriptionCol && headerCells.length > 1 ? 1 : fallbackQty;
  }

  return {
    headerRowIndex: bestScore >= 2 ? bestRowIdx : -1,
    categoryCol,
    descriptionCol,
    quantityCol,
    unitCol,
    rateCol,
  };
}

/**
 * Look up unit-converted rate from the regional RateCard (e.g., MT -> kg or m² -> sq.ft).
 */
export function lookupRateCardUnitPrice(
  category: string,
  targetUnit: string,
  rateCard?: RateCard,
): { rate: number; note: string } | null {
  if (!rateCard) return null;
  const direct =
    rateCard.rates[category] ||
    Object.values(rateCard.rates).find((r) => r.category.toLowerCase() === category.toLowerCase());
  if (!direct || !Number.isFinite(direct.rate) || direct.rate <= 0) return null;

  const cardUnit = normalizeBOQUnit(direct.unit, category);
  const itemUnit = normalizeBOQUnit(targetUnit, category);

  if (cardUnit === itemUnit) {
    return { rate: direct.rate, note: rateCard.name };
  }
  if (cardUnit === 'MT' && itemUnit === 'kg') {
    return {
      rate: Math.round((direct.rate / 1000) * 100) / 100,
      note: `${rateCard.name} (MT→kg)`,
    };
  }
  if (cardUnit === 'kg' && itemUnit === 'MT') {
    return {
      rate: Math.round(direct.rate * 1000 * 100) / 100,
      note: `${rateCard.name} (kg→MT)`,
    };
  }
  if (cardUnit === 'm²' && itemUnit === 'sq.ft') {
    return {
      rate: Math.round((direct.rate / 10.7639104) * 100) / 100,
      note: `${rateCard.name} (m²→sq.ft)`,
    };
  }
  if (cardUnit === 'm³' && itemUnit === 'cft') {
    return {
      rate: Math.round((direct.rate / 35.3147) * 100) / 100,
      note: `${rateCard.name} (m³→cft)`,
    };
  }
  return null;
}

export function buildImportedBOQPreview(params: {
  rows: string[][];
  colMap: ImportedBOQColumnMap;
  rateCard?: RateCard;
  rateMode: RateMatchMode;
}): ImportedBOQRowPreview[] {
  const { rows, colMap, rateCard, rateMode } = params;
  const startIdx = colMap.headerRowIndex + 1;
  const out: ImportedBOQRowPreview[] = [];

  for (let i = startIdx; i < rows.length; i++) {
    const row = rows[i];
    const desc = (row[colMap.descriptionCol] || '').trim();
    const rawCat = colMap.categoryCol !== null ? (row[colMap.categoryCol] || '').trim() : '';
    const qty = parseNumericCell(row[colMap.quantityCol]);

    if (!desc && !rawCat) continue;
    if (SUMMARY_ROW_REGEX.test(desc) || SUMMARY_ROW_REGEX.test(rawCat)) continue;
    // Skip section heading rows that carry 0 quantity
    if (!Number.isFinite(qty) || qty <= 0) continue;

    const matchedCategory = matchBOQCategory(desc, rawCat);
    const rawUnit = colMap.unitCol !== null ? row[colMap.unitCol] || '' : '';
    const unit = normalizeBOQUnit(rawUnit, matchedCategory);
    const sourceRate = colMap.rateCol !== null ? parseNumericCell(row[colMap.rateCol]) : 0;

    const cardLookup = lookupRateCardUnitPrice(matchedCategory, unit, rateCard);
    const rateCardRate = cardLookup ? cardLookup.rate : null;

    let finalRate = sourceRate;
    let rateSourceLabel = sourceRate > 0 ? 'Imported File' : 'Unpriced (Enter Rate)';

    if (rateMode === 'override-all' && rateCardRate !== null) {
      finalRate = rateCardRate;
      rateSourceLabel = cardLookup!.note;
    } else if (rateMode === 'fill-missing' && sourceRate <= 0 && rateCardRate !== null) {
      finalRate = rateCardRate;
      rateSourceLabel = cardLookup!.note;
    }

    const total = Math.round(qty * finalRate * 100) / 100;

    out.push({
      rowNumber: i + 1,
      rawCategory: rawCat,
      matchedCategory,
      description: desc || `${matchedCategory} works`,
      quantity: Math.round(qty * 100) / 100,
      unit,
      sourceRate,
      rateCardRate,
      finalRate,
      rateSourceLabel,
      total,
      selected: true,
    });
  }

  return out;
}

export function convertPreviewRowsToBOQItems(
  previews: ImportedBOQRowPreview[],
  sourceFilename: string,
): BOQItem[] {
  const stamp = Date.now().toString(36);
  return previews
    .filter((p) => p.selected && p.quantity > 0)
    .map((p, idx) => ({
      id: `imp_boq_${stamp}_${idx + 1}`,
      category: p.matchedCategory,
      description: p.description,
      quantity: p.quantity,
      unit: p.unit,
      rate: p.finalRate,
      total: Math.round(p.quantity * p.finalRate),
      confidence: 100,
      reasoning: `Imported from "${sourceFilename}" (row ${p.rowNumber}); rate matched via ${p.rateSourceLabel}.`,
      dataSource: 'manual',
      rateSource: p.rateSourceLabel,
    }));
}
