import React, { useMemo, useState } from 'react';
import {
  ConcreteGrade,
  MasonryType,
  ProcurementSchedule,
  VendorSupplierQuote,
} from '../types';
import {
  Boxes,
  Check,
  Copy,
  Download,
  Hammer,
  Layers,
  MessageSquareShare,
  PackageCheck,
  Plus,
  Scale,
  Trash2,
  Trophy,
} from 'lucide-react';
import {
  buildVendorRFQText,
  computeVendorComparison,
} from '../services/calculationEngine';

interface ProcurementPanelProps {
  procurement: ProcurementSchedule;
  concreteGrade: ConcreteGrade;
  masonryType: MasonryType;
  currencySymbol?: string;
  projectName?: string;
  projectLocation?: string;
  buyerFirm?: string;
  vendorQuotes?: VendorSupplierQuote[];
  onUpdateVendorQuotes?: (next: VendorSupplierQuote[]) => void;
  onChangeGrade: (grade: ConcreteGrade) => void;
  onChangeMasonry: (masonry: MasonryType) => void;
}

const DEFAULT_SAMPLE_QUOTES: VendorSupplierQuote[] = [
  { id: 'vendor_1', supplierName: 'Supplier A (Local Dealer)', rates: {} },
  { id: 'vendor_2', supplierName: 'Supplier B (Direct Mill)', rates: {} },
];

export const ProcurementPanel: React.FC<ProcurementPanelProps> = ({
  procurement,
  concreteGrade,
  masonryType,
  currencySymbol = '₹',
  projectName = 'Construction Project',
  projectLocation = '',
  buyerFirm = '',
  vendorQuotes,
  onUpdateVendorQuotes,
  onChangeGrade,
  onChangeMasonry,
}) => {
  const [batchFactor, setBatchFactor] = useState<number>(1);
  const [deliveryWindow, setDeliveryWindow] = useState<string>('Within 7 days');
  const [copiedRfq, setCopiedRfq] = useState<boolean>(false);

  const activeQuotes = useMemo<VendorSupplierQuote[]>(
    () => (vendorQuotes && vendorQuotes.length > 0 ? vendorQuotes : DEFAULT_SAMPLE_QUOTES),
    [vendorQuotes],
  );

  const rfqText = useMemo(
    () =>
      buildVendorRFQText({
        projectName,
        location: projectLocation,
        procurement,
        buyerFirm,
        batchFactor,
        deliveryWindow,
      }),
    [projectName, projectLocation, procurement, buyerFirm, batchFactor, deliveryWindow],
  );

  const comparison = useMemo(
    () => computeVendorComparison(procurement, activeQuotes),
    [procurement, activeQuotes],
  );

  const handleCopyRfq = async () => {
    try {
      await navigator.clipboard.writeText(rfqText);
      setCopiedRfq(true);
      setTimeout(() => setCopiedRfq(false), 2000);
    } catch {
      // Fallback ignored in restricted contexts
    }
  };

  const handleDownloadRfq = () => {
    const blob = new Blob([rfqText], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RFQ_${projectName.replace(/[^a-zA-Z0-9_-]+/g, '_')}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleAddVendor = () => {
    if (!onUpdateVendorQuotes || activeQuotes.length >= 4) return;
    const nextIdx = activeQuotes.length + 1;
    onUpdateVendorQuotes([
      ...activeQuotes,
      {
        id: `vendor_${Date.now().toString(36)}`,
        supplierName: `Supplier ${String.fromCharCode(64 + nextIdx)}`,
        rates: {},
      },
    ]);
  };

  const handleVendorNameChange = (vendorId: string, name: string) => {
    if (!onUpdateVendorQuotes) return;
    onUpdateVendorQuotes(
      activeQuotes.map((q) => (q.id === vendorId ? { ...q, supplierName: name } : q)),
    );
  };

  const handleVendorRateChange = (vendorId: string, itemId: string, rateVal: number) => {
    if (!onUpdateVendorQuotes) return;
    onUpdateVendorQuotes(
      activeQuotes.map((q) =>
        q.id === vendorId
          ? {
              ...q,
              rates: {
                ...q.rates,
                [itemId]: Number.isFinite(rateVal) && rateVal > 0 ? rateVal : 0,
              },
            }
          : q,
      ),
    );
  };

  const handleRemoveVendor = (vendorId: string) => {
    if (!onUpdateVendorQuotes || activeQuotes.length <= 2) return;
    onUpdateVendorQuotes(activeQuotes.filter((q) => q.id !== vendorId));
  };

  return (
    <div className="p-6 lg:p-8 space-y-8">
      {/* Controls Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-slate-50 p-5 rounded-2xl border border-slate-200">
        <div>
          <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <PackageCheck size={20} className="text-indigo-600" />
            Site Material Procurement & Mix Schedule
          </h3>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Derived deterministically from BOQ concrete ({procurement.totalConcreteM3} m³), masonry, plaster, and BBS rebar ({procurement.totalSteelMT} MT).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase block">RCC Mix Grade</label>
            <select
              value={concreteGrade}
              onChange={(e) => onChangeGrade(e.target.value as ConcreteGrade)}
              className="mt-1 bg-white border border-slate-200 rounded-xl px-3 py-1.5 font-bold text-slate-800"
            >
              <option value="M20">M20 (1:1.5:3)</option>
              <option value="M25">M25 (1:1:2)</option>
              <option value="M30">M30 (Design Mix)</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase block">Masonry Spec</label>
            <select
              value={masonryType}
              onChange={(e) => onChangeMasonry(e.target.value as MasonryType)}
              className="mt-1 bg-white border border-slate-200 rounded-xl px-3 py-1.5 font-bold text-slate-800"
            >
              <option value="clay-brick">Clay Bricks (Modular)</option>
              <option value="aac-block">AAC Blocks (600×200mm)</option>
            </select>
          </div>
        </div>
      </div>

      {/* Bulk Construction Materials */}
      <div className="space-y-3">
        <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
          <Boxes size={15} className="text-indigo-600" /> Bulk Material Ordering Quantities (incl. wastage)
        </h4>
        {procurement.materials.length === 0 ? (
          <div className="p-8 text-center bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-500">
            Upload a CAD drawing or generate BOQ quantities to compute cement, sand, aggregate, and brick orders.
          </div>
        ) : (
          <div className="border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3.5 font-black text-slate-400 uppercase">Material</th>
                  <th className="px-5 py-3.5 font-black text-slate-400 uppercase text-right">Net Qty</th>
                  <th className="px-5 py-3.5 font-black text-slate-400 uppercase text-center">Waste</th>
                  <th className="px-5 py-3.5 font-black text-slate-400 uppercase text-right">Order Qty</th>
                  <th className="px-5 py-3.5 font-black text-slate-400 uppercase">Calculation Formula</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {procurement.materials.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-5 py-4">
                      <p className="font-black text-slate-900 text-sm">{m.material}</p>
                      <p className="text-[11px] text-slate-500">{m.specification}</p>
                    </td>
                    <td className="px-5 py-4 text-right font-semibold text-slate-600">
                      {m.netQuantity.toLocaleString()} {m.unit}
                    </td>
                    <td className="px-5 py-4 text-center">
                      <span className="px-2 py-0.5 bg-amber-100 text-amber-800 rounded-md font-bold">
                        +{m.wastePercent}%
                      </span>
                    </td>
                    <td className="px-5 py-4 text-right">
                      <span className="text-sm font-black text-indigo-700">
                        {m.orderQuantity.toLocaleString()} {m.unit}
                      </span>
                      {m.altDisplay && (
                        <p className="text-[10px] text-slate-500 font-medium mt-0.5">{m.altDisplay}</p>
                      )}
                    </td>
                    <td className="px-5 py-4 font-mono text-[11px] text-slate-500">{m.formula}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rebar Diameter Split + Labor Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="space-y-3">
          <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
            <Layers size={15} className="text-indigo-600" /> Rebar Order Split by Diameter (+5% margin)
          </h4>
          {procurement.rebarByDiameter.length === 0 ? (
            <div className="p-6 text-center bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-500">
              No steel reinforcement breakdown available yet.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase">Bar Dia</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Est. Length</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Bundles (~50kg)</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Order (MT)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {procurement.rebarByDiameter.map((r) => (
                    <tr key={r.diameterMm}>
                      <td className="px-4 py-3 font-black text-slate-900">Fe500D Ø{r.diameterMm}mm</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">
                        {r.lengthM.toLocaleString()} m
                      </td>
                      <td className="px-4 py-3 text-right text-slate-600 font-semibold">
                        {r.bundlesApprox.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-right font-black text-indigo-700">
                        {r.weightMT.toFixed(2)} MT
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
            <Hammer size={15} className="text-indigo-600" /> Estimated Site Labor Man-Days (CPWD Norms)
          </h4>
          {procurement.labor.length === 0 ? (
            <div className="p-6 text-center bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-500">
              No labor estimates calculated yet.
            </div>
          ) : (
            <div className="space-y-2">
              {procurement.labor.map((l) => (
                <div
                  key={l.trade}
                  className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-xs"
                >
                  <div>
                    <p className="font-bold text-slate-900">{l.trade}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{l.basis}</p>
                  </div>
                  <span className="px-3 py-1 bg-slate-900 text-white rounded-lg font-black shrink-0">
                    {l.manDays.toLocaleString()} Man-Days
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Vendor RFQ Builder & Multi-Supplier Comparator */}
      {comparison.lines.length > 0 && (
        <div className="pt-4 border-t border-slate-200 space-y-6">
          {/* 1-Click Vendor RFQ Generator */}
          <div className="bg-slate-900 text-white rounded-2xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider text-indigo-300 flex items-center gap-2">
                  <MessageSquareShare size={16} /> 1-Click Vendor RFQ Dispatch
                </h4>
                <p className="text-xs text-slate-300 mt-0.5">
                  Send exact ordering quantities directly to RMC, cement, and steel dealers for rate bids.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={batchFactor}
                  onChange={(e) => setBatchFactor(parseFloat(e.target.value) || 1)}
                  className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 font-bold text-white"
                >
                  <option value={1}>100% Full Project Lot</option>
                  <option value={0.5}>50% Mobilization Batch</option>
                  <option value={0.25}>25% Initial Batch</option>
                </select>
                <input
                  type="text"
                  value={deliveryWindow}
                  onChange={(e) => setDeliveryWindow(e.target.value)}
                  placeholder="Delivery target"
                  className="bg-slate-800 border border-slate-700 rounded-xl px-3 py-1.5 font-semibold text-white w-36"
                />
                <button
                  type="button"
                  onClick={handleCopyRfq}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-black uppercase text-[11px]"
                >
                  {copiedRfq ? <Check size={13} /> : <Copy size={13} />}
                  {copiedRfq ? 'Copied' : 'Copy RFQ'}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(rfqText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black uppercase text-[11px]"
                >
                  <MessageSquareShare size={13} />
                  WhatsApp
                </a>
                <button
                  type="button"
                  onClick={handleDownloadRfq}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-[11px]"
                >
                  <Download size={13} /> .TXT
                </button>
              </div>
            </div>

            <pre className="bg-slate-950/70 border border-slate-800 rounded-xl p-4 text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap leading-relaxed">
              {rfqText}
            </pre>
          </div>

          {/* Multi-Supplier Quote Comparator */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest flex items-center gap-2">
                  <Scale size={15} className="text-indigo-600" /> Multi-Supplier Quote Comparator
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Enter dealer unit quotes to pinpoint lowest landed supplier and split-order savings.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                {comparison.optimalSplitTotal > 0 && (
                  <span className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-black flex items-center gap-1.5">
                    <Trophy size={13} /> Optimal Split Total: {currencySymbol}
                    {comparison.optimalSplitTotal.toLocaleString()}
                    {comparison.savingsVsHighest > 0 && (
                      <span className="text-emerald-600 font-bold">
                        (Saves {currencySymbol}
                        {comparison.savingsVsHighest.toLocaleString()})
                      </span>
                    )}
                  </span>
                )}
                {onUpdateVendorQuotes && activeQuotes.length < 4 && (
                  <button
                    type="button"
                    onClick={handleAddVendor}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white border border-slate-200 hover:border-indigo-400 text-xs font-bold text-slate-700"
                  >
                    <Plus size={13} /> Add Supplier
                  </button>
                )}
              </div>
            </div>

            <div className="border border-slate-200 rounded-2xl overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase">Material Line</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Order Qty</th>
                    {activeQuotes.map((vendor) => (
                      <th key={vendor.id} className="px-3 py-2.5 font-black text-slate-700 min-w-[155px]">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={vendor.supplierName}
                            onChange={(e) => handleVendorNameChange(vendor.id, e.target.value)}
                            disabled={!onUpdateVendorQuotes}
                            className="w-full bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-800"
                          />
                          {onUpdateVendorQuotes && activeQuotes.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveVendor(vendor.id)}
                              className="p-1 text-slate-400 hover:text-red-500"
                              title="Remove supplier"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </th>
                    ))}
                    <th className="px-4 py-3 font-black text-emerald-700 uppercase text-right">Best Landed Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {comparison.lines.map((line) => (
                    <tr key={line.item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <p className="font-bold text-slate-900">{line.item.label}</p>
                        <p className="text-[10px] text-slate-500">{line.item.unit}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-slate-700">
                        {line.item.orderQuantity.toLocaleString()} {line.item.unit}
                      </td>
                      {activeQuotes.map((vendor) => {
                        const rateVal = vendor.rates[line.item.id] ?? 0;
                        const isBest = line.bestSupplierId === vendor.id && rateVal > 0;
                        return (
                          <td key={vendor.id} className="px-3 py-2.5">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                step="any"
                                placeholder="Rate"
                                value={rateVal > 0 ? rateVal : ''}
                                disabled={!onUpdateVendorQuotes}
                                onChange={(e) =>
                                  handleVendorRateChange(
                                    vendor.id,
                                    line.item.id,
                                    parseFloat(e.target.value) || 0,
                                  )
                                }
                                className={`w-24 text-right px-2 py-1 rounded-lg border font-bold ${
                                  isBest
                                    ? 'border-emerald-400 bg-emerald-50 text-emerald-800'
                                    : 'border-slate-200 bg-white text-slate-800'
                                }`}
                              />
                              {isBest && (
                                <span className="text-[9px] font-black uppercase bg-emerald-600 text-white px-1.5 py-0.5 rounded">
                                  L1
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      })}
                      <td className="px-4 py-3 text-right font-black text-emerald-700">
                        {line.bestRate !== null
                          ? `${currencySymbol}${line.bestTotal.toLocaleString()}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-900 text-white font-black">
                    <td className="px-4 py-3.5" colSpan={2}>
                      TOTAL VENDOR QUOTE
                    </td>
                    {activeQuotes.map((vendor) => {
                      const vt = comparison.vendorTotals[vendor.id];
                      const isWinner = comparison.lowestCompleteVendorId === vendor.id;
                      return (
                        <td key={vendor.id} className="px-3 py-3.5 text-xs">
                          <span className={isWinner ? 'text-emerald-400' : 'text-white'}>
                            {vt && vt.total > 0
                              ? `${currencySymbol}${vt.total.toLocaleString()}`
                              : '—'}
                          </span>
                          {isWinner && vt?.total > 0 && (
                            <span className="ml-1.5 text-[9px] bg-emerald-500 text-slate-950 px-1.5 py-0.5 rounded uppercase">
                              Lowest
                            </span>
                          )}
                        </td>
                      );
                    })}
                    <td className="px-4 py-3.5 text-right text-emerald-400">
                      {comparison.optimalSplitTotal > 0
                        ? `${currencySymbol}${comparison.optimalSplitTotal.toLocaleString()}`
                        : '—'}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
