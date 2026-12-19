import React, { useMemo, useState } from 'react';
import { FileSpreadsheet, Sparkles, Upload, X, CheckCircle2, AlertTriangle, Download } from 'lucide-react';
import { BOQItem, RateCard } from '../types';
import {
  buildImportedBOQPreview,
  convertPreviewRowsToBOQItems,
  detectBOQColumns,
  ImportedBOQColumnMap,
  ImportedBOQRowPreview,
  parseSpreadsheetBufferToSheets,
  RateMatchMode,
  RawTableSheet,
} from '../services/boqImporter';

interface ImportBOQModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeRateCard: RateCard;
  currencySymbol: string;
  hasExistingItems: boolean;
  onConfirmImport: (items: BOQItem[], mode: 'replace' | 'append', filename: string) => void;
}

const SAMPLE_TENDER_CSV = [
  'Item No,Category,Particulars / Scope Description,Quantity,Unit,Rate',
  '1,Excavation,Earthwork in excavation for isolated footings & plinth trenches up to 1.5m depth,92.5,m3,',
  '2,PCC,Providing and laying 100mm thick PCC M15 1:3:6 below footings,8.4,m3,',
  '3,Concrete,Providing and placing M25 Ready Mix Concrete in footings columns beams & slabs,118,m3,',
  '4,Formwork,Centering and shuttering for RCC beams columns and slabs,485,m2,',
  '5,Steel,Supply cutting bending and placing Fe500D TMT reinforcement steel,12.8,MT,',
  '6,Brickwork,230mm first-class brickwork in cement mortar 1:6,340,m2,',
  '7,Plaster,12mm internal cement plaster 1:4 finish,680,m2,',
  '8,Electrical,Concealed copper wiring DB boards earthing & modular switches,320,m2,240',
].join('\n');

export const ImportBOQModal: React.FC<ImportBOQModalProps> = ({
  isOpen,
  onClose,
  activeRateCard,
  currencySymbol,
  hasExistingItems,
  onConfirmImport,
}) => {
  const [filename, setFilename] = useState<string>('');
  const [sheets, setSheets] = useState<RawTableSheet[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState<number>(0);
  const [colMap, setColMap] = useState<ImportedBOQColumnMap | null>(null);
  const [rateMode, setRateMode] = useState<RateMatchMode>('fill-missing');
  const [importMode, setImportMode] = useState<'replace' | 'append'>(hasExistingItems ? 'replace' : 'append');
  const [customOverrides, setCustomOverrides] = useState<Record<number, { selected?: boolean; finalRate?: number; matchedCategory?: string }>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const activeSheet = sheets[activeSheetIdx];

  const handleLoadBuffer = async (buffer: ArrayBuffer, name: string) => {
    setLoading(true);
    setErrorMsg(null);
    setCustomOverrides({});
    try {
      const parsedSheets = await parseSpreadsheetBufferToSheets(buffer, name);
      if (parsedSheets.length === 0 || parsedSheets[0].rows.length === 0) {
        setErrorMsg('No tabular rows found inside this spreadsheet.');
        setSheets([]);
        setColMap(null);
        return;
      }
      setFilename(name);
      setSheets(parsedSheets);
      setActiveSheetIdx(0);
      setColMap(detectBOQColumns(parsedSheets[0].rows));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to read spreadsheet file.');
    } finally {
      setLoading(false);
    }
  };

  const handleFileInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await handleLoadBuffer(buffer, file.name);
  };

  const handleDownloadSample = () => {
    const blob = new Blob([SAMPLE_TENDER_CSV], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Client_Blank_Tender_BOQ_Sample.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const baseRows: ImportedBOQRowPreview[] = useMemo(() => {
    if (!activeSheet || !colMap) return [];
    return buildImportedBOQPreview({
      rows: activeSheet.rows,
      colMap,
      rateCard: activeRateCard,
      rateMode,
    });
  }, [activeSheet, colMap, activeRateCard, rateMode]);

  const effectiveRows = useMemo(
    () =>
      baseRows.map((row) => {
        const ov = customOverrides[row.rowNumber];
        if (!ov) return row;
        const nextRate = ov.finalRate !== undefined ? ov.finalRate : row.finalRate;
        const nextSel = ov.selected !== undefined ? ov.selected : row.selected;
        const nextCat = ov.matchedCategory !== undefined ? ov.matchedCategory : row.matchedCategory;
        return {
          ...row,
          selected: nextSel,
          finalRate: nextRate,
          matchedCategory: nextCat,
          rateSourceLabel: ov.finalRate !== undefined ? 'Manual Override' : row.rateSourceLabel,
          total: Math.round(row.quantity * nextRate * 100) / 100,
        };
      }),
    [baseRows, customOverrides],
  );

  if (!isOpen) return null;

  const selectedRows = effectiveRows.filter((r) => r.selected);
  const pricedCount = selectedRows.filter((r) => r.finalRate > 0).length;
  const unpricedCount = selectedRows.length - pricedCount;
  const totalImportedValue = selectedRows.reduce((s, r) => s + r.total, 0);
  const columnChoices = activeSheet?.rows[Math.max(0, colMap?.headerRowIndex ?? 0)] || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-md">
      <div className="bg-white w-full max-w-5xl rounded-[2rem] overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        <div className="p-6 border-b border-slate-100 flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-indigo-600 bg-indigo-50 px-3 py-1 rounded-full mb-2">
              <FileSpreadsheet size={12} /> Client BOQ Auto-Pricer
            </div>
            <h3 className="text-xl font-black text-slate-900 tracking-tight">
              Import Client Tender BOQ (.xlsx / .csv)
            </h3>
            <p className="text-xs text-slate-500 mt-1">
              Upload any blank or partial client BOQ sheet — BuildSense matches trade categories to{' '}
              <strong>{activeRateCard.name}</strong> automatically.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 bg-slate-50 text-slate-400 hover:text-slate-800 rounded-xl"
          >
            <X size={20} />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Upload Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl p-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-wider shadow-sm">
                <Upload size={14} />
                <input
                  type="file"
                  accept=".xlsx,.csv,.tsv"
                  className="hidden"
                  onChange={handleFileInput}
                />
                {filename ? `Replace: ${filename}` : 'Choose .xlsx or .csv BOQ'}
              </label>
              <button
                type="button"
                onClick={async () => {
                  const enc = new TextEncoder().encode(SAMPLE_TENDER_CSV).buffer;
                  await handleLoadBuffer(enc, 'Sample_Client_Tender_BOQ.csv');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-400 text-xs font-bold text-slate-700"
              >
                <Sparkles size={13} className="text-indigo-600" /> Load Sample Tender
              </button>
              <button
                type="button"
                onClick={handleDownloadSample}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white border border-slate-200 hover:border-slate-400 text-xs font-bold text-slate-600"
              >
                <Download size={13} /> Sample CSV
              </button>
            </div>

            {sheets.length > 1 && (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-bold text-slate-500 uppercase text-[10px]">Sheet:</span>
                <select
                  value={activeSheetIdx}
                  onChange={(e) => {
                    const idx = parseInt(e.target.value, 10) || 0;
                    setActiveSheetIdx(idx);
                    setColMap(detectBOQColumns(sheets[idx].rows));
                    setCustomOverrides({});
                  }}
                  className="bg-white border border-slate-200 rounded-xl px-3 py-1.5 font-bold text-slate-800"
                >
                  {sheets.map((s, i) => (
                    <option key={s.sheetName} value={i}>
                      {s.sheetName}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 font-semibold flex items-center gap-2">
              <AlertTriangle size={15} /> {errorMsg}
            </div>
          )}

          {loading && (
            <div className="p-8 text-center text-xs font-bold text-indigo-600">
              Parsing workbook & matching Rate Card trades...
            </div>
          )}

          {activeSheet && colMap && (
            <>
              {/* Column Mapping & Auto-Pricing Strategy */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 bg-slate-50 border border-slate-200 rounded-2xl p-4 text-xs">
                <div className="space-y-2">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                    Detected Columns (Header Row #{colMap.headerRowIndex + 1})
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Description</label>
                      <select
                        value={colMap.descriptionCol}
                        onChange={(e) => setColMap({ ...colMap, descriptionCol: Number(e.target.value) })}
                        className="mt-1 w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-bold"
                      >
                        {columnChoices.map((h, i) => (
                          <option key={i} value={i}>
                            Col {i + 1}: {h.slice(0, 14) || '-'}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Quantity</label>
                      <select
                        value={colMap.quantityCol}
                        onChange={(e) => setColMap({ ...colMap, quantityCol: Number(e.target.value) })}
                        className="mt-1 w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-bold"
                      >
                        {columnChoices.map((h, i) => (
                          <option key={i} value={i}>
                            Col {i + 1}: {h.slice(0, 14) || '-'}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Unit</label>
                      <select
                        value={colMap.unitCol ?? -1}
                        onChange={(e) =>
                          setColMap({
                            ...colMap,
                            unitCol: Number(e.target.value) >= 0 ? Number(e.target.value) : null,
                          })
                        }
                        className="mt-1 w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-bold"
                      >
                        <option value={-1}>Auto Infer</option>
                        {columnChoices.map((h, i) => (
                          <option key={i} value={i}>
                            Col {i + 1}: {h.slice(0, 14) || '-'}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">File Rate</label>
                      <select
                        value={colMap.rateCol ?? -1}
                        onChange={(e) =>
                          setColMap({
                            ...colMap,
                            rateCol: Number(e.target.value) >= 0 ? Number(e.target.value) : null,
                          })
                        }
                        className="mt-1 w-full bg-white border border-slate-200 rounded-lg px-2 py-1.5 font-bold"
                      >
                        <option value={-1}>None / Blank</option>
                        {columnChoices.map((h, i) => (
                          <option key={i} value={i}>
                            Col {i + 1}: {h.slice(0, 14) || '-'}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="space-y-2">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                    Pricing & Import Mode
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Rate Matching</label>
                      <select
                        value={rateMode}
                        onChange={(e) => {
                          setRateMode(e.target.value as RateMatchMode);
                          setCustomOverrides({});
                        }}
                        className="mt-1 w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                      >
                        <option value="fill-missing">Fill Blank Rates from Rate Card</option>
                        <option value="override-all">Price All from Rate Card</option>
                        <option value="keep-file-only">Keep File Rates Only</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[10px] font-bold text-slate-500">Import Target</label>
                      <select
                        value={importMode}
                        onChange={(e) => setImportMode(e.target.value as 'replace' | 'append')}
                        className="mt-1 w-full bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold text-slate-800"
                      >
                        <option value="replace">Replace Current Project BOQ</option>
                        <option value="append">Append to Existing BOQ</option>
                      </select>
                    </div>
                  </div>
                </div>
              </div>

              {/* Preview Table */}
              <div className="border border-slate-200 rounded-2xl overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      <th className="px-3 py-3 w-10 text-center">Use</th>
                      <th className="px-3 py-3">Matched Trade</th>
                      <th className="px-3 py-3">Scope Description</th>
                      <th className="px-3 py-3 text-right">Qty</th>
                      <th className="px-3 py-3 text-center">Unit</th>
                      <th className="px-3 py-3 text-right">Unit Rate ({currencySymbol})</th>
                      <th className="px-3 py-3">Rate Source</th>
                      <th className="px-3 py-3 text-right">Amount ({currencySymbol})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {effectiveRows.map((row) => (
                      <tr key={row.rowNumber} className={row.selected ? 'hover:bg-slate-50' : 'opacity-45 bg-slate-50'}>
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={(e) =>
                              setCustomOverrides((prev) => ({
                                ...prev,
                                [row.rowNumber]: { ...prev[row.rowNumber], selected: e.target.checked },
                              }))
                            }
                          />
                        </td>
                        <td className="px-3 py-2.5 font-black text-indigo-700">{row.matchedCategory}</td>
                        <td className="px-3 py-2.5 font-medium text-slate-700 max-w-xs truncate" title={row.description}>
                          {row.description}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold">{row.quantity.toLocaleString()}</td>
                        <td className="px-3 py-2.5 text-center font-semibold text-slate-500">{row.unit}</td>
                        <td className="px-3 py-2.5 text-right">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={row.finalRate}
                            onChange={(e) =>
                              setCustomOverrides((prev) => ({
                                ...prev,
                                [row.rowNumber]: {
                                  ...prev[row.rowNumber],
                                  finalRate: parseFloat(e.target.value) || 0,
                                },
                              }))
                            }
                            className={`w-24 text-right px-2 py-1 rounded-lg border font-bold ${
                              row.finalRate > 0 ? 'border-slate-200 bg-white' : 'border-amber-300 bg-amber-50'
                            }`}
                          />
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                              row.finalRate > 0
                                ? 'bg-emerald-100 text-emerald-700'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {row.rateSourceLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right font-black text-slate-900">
                          {currencySymbol}
                          {row.total.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-100 bg-slate-50 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
            <span className="font-black text-slate-900">
              {selectedRows.length} Selected Item{selectedRows.length === 1 ? '' : 's'}
            </span>
            <span className="text-slate-300">|</span>
            <span className="text-emerald-700 font-bold flex items-center gap-1">
              <CheckCircle2 size={13} /> {pricedCount} priced
            </span>
            {unpricedCount > 0 && (
              <span className="text-amber-700 font-bold">{unpricedCount} unpriced (rate = 0)</span>
            )}
            <span className="text-slate-300">|</span>
            <span className="font-black text-indigo-700">
              Total: {currencySymbol}
              {totalImportedValue.toLocaleString()}
            </span>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-600"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedRows.length === 0}
              onClick={() => {
                const items = convertPreviewRowsToBOQItems(effectiveRows, filename || 'Imported Tender');
                onConfirmImport(items, importMode, filename || 'Imported Tender');
                onClose();
              }}
              className="px-6 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white text-xs font-black uppercase tracking-wider shadow-md"
            >
              Import {selectedRows.length} Item{selectedRows.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
