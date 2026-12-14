import React from 'react';
import { ConcreteGrade, MasonryType, ProcurementSchedule } from '../types';
import { Boxes, Hammer, Layers, PackageCheck } from 'lucide-react';

interface ProcurementPanelProps {
  procurement: ProcurementSchedule;
  concreteGrade: ConcreteGrade;
  masonryType: MasonryType;
  onChangeGrade: (grade: ConcreteGrade) => void;
  onChangeMasonry: (masonry: MasonryType) => void;
}

export const ProcurementPanel: React.FC<ProcurementPanelProps> = ({
  procurement,
  concreteGrade,
  masonryType,
  onChangeGrade,
  onChangeMasonry,
}) => {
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
    </div>
  );
};
