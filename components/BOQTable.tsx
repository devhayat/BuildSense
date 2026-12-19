/**
 * Interactive Bill of Quantities (BOQ) breakdown with commercial markup,
 * tax calculation, and custom trade line-item support.
 */
import React, { useState } from 'react';
import { BOQItem, CommercialConfig, CommercialSummary } from '../types';
import { HelpCircle, ChevronRight, AlertTriangle, Ruler, Eye, Plus, Trash2, Calculator, FileSpreadsheet } from 'lucide-react';
import { DemoDataBanner, DataSourceBadge } from './DemoDataBanner';

interface BOQTableProps {
  items: BOQItem[];
  currencySymbol?: string;
  selectedItemId?: string | null;
  onHighlightItem?: (item: BOQItem | null) => void;
  onUpdateRate?: (itemId: string, newRate: number) => void;
  commercial?: CommercialConfig;
  commercialSummary?: CommercialSummary;
  onUpdateCommercial?: (next: CommercialConfig) => void;
  onAddCustomItem?: (item: {
    category: string;
    description: string;
    quantity: number;
    unit: string;
    rate: number;
  }) => void;
  onDeleteCustomItem?: (itemId: string) => void;
  onOpenImportModal?: () => void;
}

const CUSTOM_TRADE_PRESETS: { category: string; description: string; unit: string; defaultRateINR: number }[] = [
  { category: 'Electrical', description: 'Internal concealed wiring, DB panels, earthing & switches', unit: 'm²', defaultRateINR: 240 },
  { category: 'Plumbing', description: 'CPVC/UPVC water supply, drainage lines & sanitary rough-in', unit: 'L.S.', defaultRateINR: 185000 },
  { category: 'Painting', description: 'Putty, primer & 2-coat acrylic emulsion (internal + weathercoat external)', unit: 'm²', defaultRateINR: 165 },
  { category: 'Waterproofing', description: 'Brickbat coba / elastomeric membrane for terrace & sunken slabs', unit: 'm²', defaultRateINR: 420 },
  { category: 'Doors & Windows', description: 'Teakwood frames, flush shutters & uPVC sliding windows w/ glass', unit: 'm²', defaultRateINR: 2800 },
];

export const BOQTable: React.FC<BOQTableProps> = ({
  items,
  currencySymbol = '₹',
  selectedItemId,
  onHighlightItem,
  onUpdateRate,
  commercial,
  commercialSummary,
  onUpdateCommercial,
  onAddCustomItem,
  onDeleteCustomItem,
  onOpenImportModal,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customDraft, setCustomDraft] = useState({
    category: 'Electrical',
    description: 'Internal concealed wiring, DB panels, earthing & switches',
    quantity: 120,
    unit: 'm²',
    rate: 240,
  });

  const totalCost = items.reduce((sum, item) => sum + item.total, 0);
  const hasAnyDemoData = items.some((item) => item.dataSource === 'demo');
  const measuredCount = items.filter((i) => i.dataSource === 'measured').length;
  const estimatedCount = items.filter((i) => i.dataSource === 'rule-of-thumb' || i.dataSource === 'ai-estimated').length;

  return (
    <div className="overflow-x-auto">
      {hasAnyDemoData && (
        <div className="p-6 border-b border-slate-200">
          <DemoDataBanner />
        </div>
      )}

      {/* Summary bar */}
      <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 text-xs">
        <div className="flex flex-wrap items-center gap-4">
          <span className="text-slate-500 font-bold uppercase tracking-widest">{items.length} Items</span>
          <span className="text-slate-300">|</span>
          {measuredCount > 0 && (
            <span className="flex items-center gap-1 text-emerald-600 font-bold">
              <Ruler size={13} />
              {measuredCount} geometrically measured
            </span>
          )}
          {estimatedCount > 0 && (
            <span className="flex items-center gap-1 text-amber-600 font-bold">
              <AlertTriangle size={13} />
              {estimatedCount} rule/AI estimated
            </span>
          )}
        </div>
        <div className="flex items-center gap-3">
          {onHighlightItem && measuredCount > 0 && (
            <span className="text-[11px] text-indigo-600 font-semibold flex items-center gap-1">
              <Eye size={13} />
              Click a row to highlight entities on the CAD canvas
            </span>
          )}
          {onOpenImportModal && (
            <button
              type="button"
              onClick={onOpenImportModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-400 text-slate-700 text-[11px] font-black uppercase tracking-wider shadow-xs transition-colors"
            >
              <FileSpreadsheet size={13} className="text-indigo-600" />
              Import Excel / CSV
            </button>
          )}
          {onAddCustomItem && (
            <button
              type="button"
              onClick={() => setShowCustomForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black uppercase tracking-wider shadow-sm transition-colors"
            >
              <Plus size={13} />
              Add MEP / Custom Trade
            </button>
          )}
        </div>
      </div>

      {showCustomForm && onAddCustomItem && (
        <div className="p-5 bg-indigo-50/60 border-b border-indigo-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
              Add Custom MEP, Finishing or Lump-Sum Tender Item
            </span>
            <div className="flex flex-wrap gap-1.5">
              {CUSTOM_TRADE_PRESETS.map((p) => (
                <button
                  key={p.category}
                  type="button"
                  onClick={() =>
                    setCustomDraft({
                      category: p.category,
                      description: p.description,
                      quantity: p.unit === 'L.S.' ? 1 : Math.round(commercialSummary?.effectiveAreaSqM || 150),
                      unit: p.unit,
                      rate: p.defaultRateINR,
                    })
                  }
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                    customDraft.category === p.category
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-400'
                  }`}
                >
                  {p.category}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs">
            <div className="md:col-span-2">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Trade</label>
              <input
                type="text"
                value={customDraft.category}
                onChange={(e) => setCustomDraft({ ...customDraft, category: e.target.value })}
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold"
              />
            </div>
            <div className="md:col-span-4">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Scope Description</label>
              <input
                type="text"
                value={customDraft.description}
                onChange={(e) => setCustomDraft({ ...customDraft, description: e.target.value })}
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-medium"
              />
            </div>
            <div className="md:col-span-2">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Qty</label>
              <input
                type="number"
                min={0}
                step="0.1"
                value={customDraft.quantity}
                onChange={(e) => setCustomDraft({ ...customDraft, quantity: parseFloat(e.target.value) || 0 })}
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold"
              />
            </div>
            <div className="md:col-span-1">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Unit</label>
              <input
                type="text"
                value={customDraft.unit}
                onChange={(e) => setCustomDraft({ ...customDraft, unit: e.target.value })}
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-2.5 py-2 font-bold"
              />
            </div>
            <div className="md:col-span-2">
              <label className="text-[10px] font-bold text-slate-500 uppercase">Rate ({currencySymbol})</label>
              <input
                type="number"
                min={0}
                value={customDraft.rate}
                onChange={(e) => setCustomDraft({ ...customDraft, rate: parseFloat(e.target.value) || 0 })}
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold"
              />
            </div>
            <div className="md:col-span-1 flex items-end">
              <button
                type="button"
                onClick={() => {
                  if (!customDraft.category.trim() || customDraft.quantity <= 0) return;
                  onAddCustomItem({
                    category: customDraft.category.trim(),
                    description: customDraft.description.trim() || `${customDraft.category.trim()} works`,
                    quantity: customDraft.quantity,
                    unit: customDraft.unit.trim() || 'L.S.',
                    rate: customDraft.rate,
                  });
                  setShowCustomForm(false);
                }}
                className="w-full py-2 rounded-xl bg-slate-900 hover:bg-indigo-600 text-white font-black uppercase text-[11px]"
              >
                Add
              </button>
            </div>
          </div>
        </div>
      )}

      <table className="w-full text-left border-collapse">
        <thead className="bg-slate-50 border-b border-slate-200">
          <tr>
            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">Description</th>
            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-center">Qty</th>
            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-center">Unit</th>
            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-right">Rate</th>
            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-right">Total</th>
            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest text-center">Source</th>
            <th className="px-6 py-4 w-10"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((item) => {
            const isExpanded = expandedId === item.id;
            const isHighlighted = selectedItemId === item.id;
            return (
              <React.Fragment key={item.id}>
                <tr
                  className={`hover:bg-slate-50 transition-colors cursor-pointer ${
                    isHighlighted ? 'bg-cyan-50/70' : isExpanded ? 'bg-indigo-50/30' : ''
                  }`}
                  onClick={() => {
                    const nextExpanded = isExpanded ? null : item.id;
                    setExpandedId(nextExpanded);
                    if (onHighlightItem) {
                      onHighlightItem(nextExpanded ? item : null);
                    }
                  }}
                >
                  <td className="px-6 py-5">
                    <div className="flex flex-col">
                      <span className="text-xs font-bold text-indigo-600 uppercase tracking-tighter mb-1">{item.category}</span>
                      <span className="text-sm font-semibold text-slate-800">{item.description}</span>
                    </div>
                  </td>
                  <td className="px-6 py-5 text-sm font-bold text-slate-700 text-center">
                    {item.quantity.toLocaleString()}
                    {item.uncertainty && (
                      <div className="text-[9px] text-amber-600 font-medium mt-0.5">
                        ±{((item.uncertainty.high - item.uncertainty.low) / 2).toFixed(1)}
                      </div>
                    )}
                  </td>
                  <td className="px-6 py-5 text-xs font-medium text-slate-500 text-center">{item.unit}</td>
                  <td className="px-6 py-5 text-sm font-medium text-slate-600 text-right" onClick={(e) => e.stopPropagation()}>
                    {onUpdateRate ? (
                      <div className="inline-flex items-center justify-end gap-1">
                        <span className="text-xs text-slate-400">{currencySymbol}</span>
                        <input
                          type="number"
                          min={0}
                          value={item.rate}
                          onChange={(e) => onUpdateRate(item.id, Number(e.target.value) || 0)}
                          className="w-24 text-right bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                        />
                      </div>
                    ) : item.rate > 0 ? (
                      `${currencySymbol}${item.rate.toLocaleString()}`
                    ) : (
                      <span className="text-slate-300 text-xs">No rate</span>
                    )}
                  </td>
                  <td className="px-6 py-5 text-sm font-bold text-slate-900 text-right">
                    {item.total > 0 ? `${currencySymbol}${item.total.toLocaleString()}` : <span className="text-slate-300 text-xs">—</span>}
                  </td>
                  <td className="px-6 py-5 text-center">
                    <DataSourceBadge source={item.dataSource || 'demo'} />
                  </td>
                  <td className="px-6 py-5 text-slate-400">
                    <div className="flex items-center justify-end gap-2">
                      {item.dataSource === 'manual' && onDeleteCustomItem && (
                        <button
                          type="button"
                          title="Remove custom trade row"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteCustomItem(item.id);
                          }}
                          className="p-1 text-slate-400 hover:text-red-600 rounded-md"
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                      <ChevronRight size={18} className={`transition-transform duration-300 ${isExpanded ? 'rotate-90' : ''}`} />
                    </div>
                  </td>
                </tr>
                {isExpanded && (
                  <tr className="bg-slate-50">
                    <td colSpan={7} className="px-8 lg:px-12 py-6">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                        <div className="space-y-3">
                          <div className="flex items-center gap-2 text-indigo-600">
                            <HelpCircle size={16} />
                            <h5 className="text-xs font-bold uppercase tracking-widest">
                              {item.dataSource === 'measured' ? 'Calculation Derivation' : 'Engineering Basis'}
                            </h5>
                          </div>
                          <p className="text-sm text-slate-600 leading-relaxed font-medium bg-white p-4 rounded-xl border border-slate-200">
                            {item.reasoning}
                          </p>

                          {item.derivation && item.derivation.steps.length > 0 && (
                            <div className="space-y-2 mt-3 max-h-64 overflow-y-auto pr-1">
                              <h6 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                                Calculation Steps ({item.derivation.steps.length})
                              </h6>
                              {item.derivation.steps.map((step, idx) => (
                                <div key={idx} className="bg-white border border-slate-200 rounded-xl p-3 text-xs">
                                  <div className="flex justify-between items-start gap-2">
                                    <span className="font-bold text-slate-700">{step.description}</span>
                                    <span className="font-black text-indigo-600 shrink-0">
                                      {step.result} {step.unit}
                                    </span>
                                  </div>
                                  <code className="text-[10px] text-slate-500 mt-1 block font-mono">{step.formula}</code>
                                  {step.sourceRef && (
                                    <span className="text-[9px] text-slate-400 mt-1 block">Source: {step.sourceRef}</span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-3">
                          <div className="flex items-center gap-2 text-amber-600">
                            <AlertTriangle size={16} />
                            <h5 className="text-xs font-bold uppercase tracking-widest">Assumptions, Confidence & Waste</h5>
                          </div>
                          <div className="bg-amber-50 p-4 rounded-xl border border-amber-100 text-sm text-amber-900 font-medium space-y-2">
                            <p className="text-xs font-bold uppercase tracking-wider text-amber-700">
                              Confidence: {item.confidence}% {item.rateSource ? `• Rate Card: ${item.rateSource}` : ''}
                            </p>
                            {item.dataSource === 'demo' && (
                              <p className="font-bold text-red-600">⚠ Placeholder DEMO data — upload a CAD drawing to calculate real quantities.</p>
                            )}
                            {item.dataSource === 'rule-of-thumb' && item.uncertainty && (
                              <p>
                                Range: {item.uncertainty.low} – {item.uncertainty.high} {item.unit} ({item.uncertainty.reason})
                              </p>
                            )}
                            {item.dataSource === 'measured' && (
                              <p>{item.derivation?.confidenceBasis || 'Geometric measurement from CAD entity data.'}</p>
                            )}
                            {item.wasteFactor !== undefined && item.wasteFactor > 0 && (
                              <p className="pt-1 border-t border-amber-200/70">
                                Procurement Qty (+{(item.wasteFactor * 100).toFixed(0)}% waste):{' '}
                                <strong>
                                  {item.quantityWithWaste?.toLocaleString()} {item.unit}
                                </strong>
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
          })}
          <tr className="bg-slate-900 text-white">
            <td className="px-6 py-5 font-bold text-sm" colSpan={4}>
              ESTIMATED DIRECT CONSTRUCTION COST (BOQ SUB-TOTAL)
              {hasAnyDemoData && (
                <span className="ml-3 text-[9px] bg-red-500 px-2 py-0.5 rounded-full uppercase tracking-wider">
                  includes demo items
                </span>
              )}
            </td>
            <td className="px-6 py-5 text-right font-bold text-xl">
              {currencySymbol}
              {totalCost.toLocaleString()}
            </td>
            <td colSpan={2}></td>
          </tr>
        </tbody>
      </table>

      {/* Commercial Markup, GST & Client Quotation Benchmark */}
      {commercialSummary && commercial && onUpdateCommercial && (
        <div className="p-6 bg-slate-50 border-t border-slate-200 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <Calculator size={16} className="text-indigo-600" />
                Commercial Quote Pricing (Contractor Margin, Contingency & Tax)
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                Add overhead, profit margin, contingency, and GST/VAT to convert raw takeoff cost into a client-ready bid.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  onUpdateCommercial({
                    ...commercial,
                    overheadPct: 5,
                    profitPct: 10,
                    contingencyPct: 3,
                    taxPct: 18,
                  })
                }
                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-black uppercase tracking-wider"
              >
                Apply Standard Bid (5% OH + 10% Profit + 18% GST)
              </button>
              <button
                type="button"
                onClick={() =>
                  onUpdateCommercial({
                    ...commercial,
                    overheadPct: 0,
                    profitPct: 0,
                    contingencyPct: 0,
                    taxPct: 0,
                  })
                }
                className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-slate-900 text-[11px] font-bold"
              >
                Reset 0%
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase">Site Overhead (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={commercial.overheadPct}
                onChange={(e) =>
                  onUpdateCommercial({ ...commercial, overheadPct: Math.max(0, parseFloat(e.target.value) || 0) })
                }
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-900"
              />
            </div>
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase">Contractor Profit (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={commercial.profitPct}
                onChange={(e) =>
                  onUpdateCommercial({ ...commercial, profitPct: Math.max(0, parseFloat(e.target.value) || 0) })
                }
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-900"
              />
            </div>
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase">Contingency (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={commercial.contingencyPct}
                onChange={(e) =>
                  onUpdateCommercial({ ...commercial, contingencyPct: Math.max(0, parseFloat(e.target.value) || 0) })
                }
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-900"
              />
            </div>
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase">GST / VAT (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.5"
                value={commercial.taxPct}
                onChange={(e) =>
                  onUpdateCommercial({ ...commercial, taxPct: Math.max(0, parseFloat(e.target.value) || 0) })
                }
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-900"
              />
            </div>
            <div>
              <label className="text-[10px] font-black text-slate-400 uppercase">Built-Up Area (m²)</label>
              <input
                type="number"
                min={0}
                step="1"
                placeholder={commercialSummary.effectiveAreaSqM > 0 ? String(commercialSummary.effectiveAreaSqM) : 'Auto'}
                value={commercial.builtUpAreaSqM ?? ''}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  onUpdateCommercial({
                    ...commercial,
                    builtUpAreaSqM: Number.isFinite(val) && val > 0 ? val : undefined,
                  });
                }}
                className="mt-1 w-full bg-white border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase">Overhead ({commercialSummary.overheadPct}%)</p>
                <p className="font-black text-slate-800 mt-0.5">
                  +{currencySymbol}
                  {commercialSummary.overheadAmount.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase">Profit ({commercialSummary.profitPct}%)</p>
                <p className="font-black text-slate-800 mt-0.5">
                  +{currencySymbol}
                  {commercialSummary.profitAmount.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase">Contingency ({commercialSummary.contingencyPct}%)</p>
                <p className="font-black text-slate-800 mt-0.5">
                  +{currencySymbol}
                  {commercialSummary.contingencyAmount.toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-slate-400 uppercase">GST / Tax ({commercialSummary.taxPct}%)</p>
                <p className="font-black text-indigo-700 mt-0.5">
                  +{currencySymbol}
                  {commercialSummary.taxAmount.toLocaleString()}
                </p>
              </div>
            </div>

            <div className="bg-indigo-600 text-white rounded-2xl p-4 flex flex-col justify-between shadow-lg">
              <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-indigo-200">
                <span>Grand Client Quote</span>
                {commercialSummary.effectiveAreaSqFt > 0 && (
                  <span>{commercialSummary.effectiveAreaSqFt.toLocaleString()} sq.ft</span>
                )}
              </div>
              <p className="text-2xl font-black mt-1">
                {currencySymbol}
                {commercialSummary.grandTotal.toLocaleString()}
              </p>
              {commercialSummary.costPerSqFt > 0 && (
                <p className="text-[11px] font-bold text-indigo-100 mt-1">
                  Benchmark: {currencySymbol}
                  {commercialSummary.costPerSqFt.toLocaleString()}/sq.ft ({currencySymbol}
                  {commercialSummary.costPerSqM.toLocaleString()}/m²)
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
