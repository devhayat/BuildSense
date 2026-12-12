import React, { useState } from 'react';
import { BOQItem } from '../types';
import { HelpCircle, ChevronRight, AlertTriangle, Ruler, Eye } from 'lucide-react';
import { DemoDataBanner, DataSourceBadge } from './DemoDataBanner';

interface BOQTableProps {
  items: BOQItem[];
  currencySymbol?: string;
  selectedItemId?: string | null;
  onHighlightItem?: (item: BOQItem | null) => void;
  onUpdateRate?: (itemId: string, newRate: number) => void;
}

export const BOQTable: React.FC<BOQTableProps> = ({
  items,
  currencySymbol = '₹',
  selectedItemId,
  onHighlightItem,
  onUpdateRate,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);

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
        {onHighlightItem && measuredCount > 0 && (
          <span className="text-[11px] text-indigo-600 font-semibold flex items-center gap-1">
            <Eye size={13} />
            Click a row to highlight entities on the CAD canvas
          </span>
        )}
      </div>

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
                    <ChevronRight size={18} className={`transition-transform duration-300 ${isExpanded ? 'rotate-90' : ''}`} />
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
            <td className="px-6 py-6 font-bold text-sm" colSpan={4}>
              ESTIMATED CONSTRUCTION COST (BOQ SUB-TOTAL)
              {hasAnyDemoData && (
                <span className="ml-3 text-[9px] bg-red-500 px-2 py-0.5 rounded-full uppercase tracking-wider">
                  includes demo items
                </span>
              )}
            </td>
            <td className="px-6 py-6 text-right font-bold text-xl">
              {currencySymbol}
              {totalCost.toLocaleString()}
            </td>
            <td colSpan={2}></td>
          </tr>
        </tbody>
      </table>
    </div>
  );
};
