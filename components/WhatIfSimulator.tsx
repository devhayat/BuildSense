import React, { useState } from 'react';
import { BOQItem, ExtractedGeometry, SimulationResult, WhatIfPatch } from '../types';
import { Sparkles, TrendingUp, TrendingDown, RefreshCcw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { geminiService } from '../services/gemini';
import { applyWhatIfPatch, TakeoffConfig } from '../services/calculationEngine';

interface WhatIfSimulatorProps {
  currentBOQ: BOQItem[];
  geometry?: ExtractedGeometry;
  takeoffConfig: TakeoffConfig;
  currencySymbol?: string;
  onApplyPatch?: (patch: WhatIfPatch) => void;
}

/**
 * Deterministic fallback parser for common engineering queries so What-If
 * continues working even when the Gemini backend is offline.
 */
function parseQueryDeterministically(query: string, currentFloors: number): WhatIfPatch | null {
  const q = query.toLowerCase();
  const patch: WhatIfPatch = { summary: query.trim() };
  let matched = false;

  const slabMm = q.match(/slab.*?(\d+(?:\.\d+)?)\s*mm/i) || q.match(/(\d+(?:\.\d+)?)\s*mm\s*slab/i);
  if (slabMm) {
    patch.slabThicknessM = parseFloat(slabMm[1]) / 1000;
    matched = true;
  }

  const addFloors = q.match(/add\s+(\d+)\s+floor/i);
  if (addFloors) {
    patch.floors = currentFloors + parseInt(addFloors[1], 10);
    matched = true;
  }

  const setFloors = q.match(/(\d+)\s+floors?/i);
  if (!addFloors && setFloors) {
    patch.floors = parseInt(setFloors[1], 10);
    matched = true;
  }

  const floorHt = q.match(/floor\s*height.*?(\d+(?:\.\d+)?)\s*m/i);
  if (floorHt) {
    patch.floorHeightM = parseFloat(floorHt[1]);
    matched = true;
  }

  if (/fe\s*550/i.test(q)) {
    patch.steelKgPerM3Multiplier = 0.91;
    patch.steelRateMultiplier = 1.04;
    patch.summary = 'Switch TMT grade to Fe550D (~9% steel weight reduction, +4% unit rate)';
    matched = true;
  }

  if (/fly[- ]?ash|aac/i.test(q)) {
    patch.masonryRateMultiplier = 0.92;
    patch.summary = 'Switch masonry to fly-ash/AAC blocks (~8% lower masonry cost)';
    matched = true;
  }

  if (/beam.*600\s*mm|600\s*mm.*beam/i.test(q)) {
    patch.concreteRateMultiplier = 1.05;
    patch.steelKgPerM3Multiplier = 1.04;
    patch.summary = 'Deepen beams to 600mm (+5% concrete allowance, +4% steel)';
    matched = true;
  }

  return matched ? patch : null;
}

export const WhatIfSimulator: React.FC<WhatIfSimulatorProps> = ({
  currentBOQ,
  geometry,
  takeoffConfig,
  currencySymbol = '₹',
  onApplyPatch,
}) => {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SimulationResult | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const runPatch = (patch: WhatIfPatch) => {
    const simResult = applyWhatIfPatch(geometry, takeoffConfig, patch, currentBOQ);
    setResult(simResult);
  };

  const handleSimulate = async (overrideQuery?: string) => {
    const text = (overrideQuery ?? query).trim();
    if (!text) return;
    setIsSimulating(true);
    setSimError(null);

    try {
      const patch = await geminiService.parseWhatIfQuery(text, {
        buildingType: takeoffConfig.buildingType,
        floors: takeoffConfig.floors,
        floorHeight: takeoffConfig.floorHeight ?? 3.0,
        slabThickness: takeoffConfig.slabThickness ?? 0.125,
        wallThickness: takeoffConfig.wallThickness ?? 0.23,
        excavationDepth: takeoffConfig.excavationDepth ?? 1.5,
      });
      runPatch(patch);
    } catch (err) {
      const fallbackPatch = parseQueryDeterministically(text, takeoffConfig.floors);
      if (fallbackPatch) {
        runPatch(fallbackPatch);
      } else {
        setSimError(
          `AI scenario parser unavailable (${err instanceof Error ? err.message : 'offline'}). Use numeric syntax like "slab 150mm" or "add 2 floors".`,
        );
      }
    } finally {
      setIsSimulating(false);
    }
  };

  return (
    <div className="p-8 space-y-8">
      <div className="bg-slate-50 p-6 rounded-2xl border border-slate-200 space-y-4">
        <div>
          <h4 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <Sparkles className="text-indigo-600" size={20} />
            Deterministic What-If Scenario Engine
          </h4>
          <p className="text-xs text-slate-500 mt-1 font-medium">
            {geometry
              ? 'AI parses your design change into parameters, and the CAD geometry engine recalculates exact BOQ deltas.'
              : 'Scales active BOQ proportionally. Upload a DXF/PDF CAD file for element-level geometry simulation.'}
          </p>
        </div>

        <div className="relative">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSimulate()}
            placeholder='e.g., "Increase slab thickness to 150mm and add 2 floors"'
            className="w-full bg-white border border-slate-200 rounded-xl py-3.5 pl-5 pr-32 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium text-sm text-slate-800 shadow-sm"
          />
          <button
            onClick={() => handleSimulate()}
            disabled={isSimulating || !query.trim()}
            className="absolute right-2 top-2 bottom-2 bg-indigo-600 text-white px-5 rounded-lg font-black text-xs uppercase tracking-wider hover:bg-indigo-700 transition-colors disabled:opacity-50"
          >
            {isSimulating ? <RefreshCcw className="animate-spin" size={16} /> : 'SIMULATE'}
          </button>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            'Increase slab thickness to 150mm',
            'Add 2 floors',
            'Switch steel grade to Fe550',
            'Switch to fly-ash bricks',
          ].map((preset) => (
            <button
              key={preset}
              onClick={() => {
                setQuery(preset);
                handleSimulate(preset);
              }}
              className="text-[10px] font-bold text-slate-600 bg-white border border-slate-200 px-3 py-1.5 rounded-full hover:border-indigo-400 hover:text-indigo-600 transition-all uppercase tracking-wider"
            >
              {preset}
            </button>
          ))}
        </div>
      </div>

      {simError && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl text-xs text-red-700 flex items-center gap-2 font-medium">
          <AlertTriangle size={16} className="shrink-0" />
          <span>{simError}</span>
        </div>
      )}

      {result && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-5 bg-indigo-50 border border-indigo-100 rounded-2xl md:col-span-2 flex flex-col justify-between gap-3">
              <div>
                <span className="text-[10px] font-black uppercase tracking-widest text-indigo-600">
                  Engineering Impact ({result.method === 'deterministic' ? 'Deterministic Engine' : 'Estimated'})
                </span>
                <p className="text-sm text-slate-700 font-medium mt-1 leading-relaxed">{result.impactSummary}</p>
              </div>
              {onApplyPatch && result.appliedPatch && (
                <button
                  onClick={() => onApplyPatch(result.appliedPatch!)}
                  className="w-fit inline-flex items-center gap-1.5 bg-slate-900 hover:bg-indigo-600 text-white text-xs font-black px-4 py-2 rounded-xl transition-colors"
                >
                  <CheckCircle2 size={14} /> Apply Changes to Project BOQ
                </button>
              )}
            </div>

            <div
              className={`p-5 rounded-2xl flex flex-col items-center justify-center text-center border ${
                result.deltaCost > 0 ? 'bg-red-50 border-red-200' : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              {result.deltaCost > 0 ? (
                <TrendingUp className="text-red-500 mb-1" size={28} />
              ) : (
                <TrendingDown className="text-emerald-600 mb-1" size={28} />
              )}
              <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">Cost Delta</p>
              <p className={`text-2xl font-black ${result.deltaCost > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                {result.deltaCost >= 0 ? '+' : '-'}
                {currencySymbol}
                {Math.abs(result.deltaCost).toLocaleString()}
              </p>
              {result.afterTotal !== undefined && (
                <p className="text-[11px] text-slate-500 mt-1 font-medium">
                  New Total: {currencySymbol}
                  {result.afterTotal.toLocaleString()}
                </p>
              )}
            </div>
          </div>

          {result.deltaItems && result.deltaItems.length > 0 && (
            <div className="border border-slate-200 rounded-2xl overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase">Trade</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Before</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">After</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Qty Delta</th>
                    <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Cost Delta</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {result.deltaItems.map((item) => (
                    <tr key={item.category}>
                      <td className="px-4 py-3 font-bold text-slate-800">{item.category}</td>
                      <td className="px-4 py-3 text-right text-slate-500">
                        {item.beforeQty} {item.unit}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-800 font-semibold">
                        {item.afterQty} {item.unit}
                      </td>
                      <td className={`px-4 py-3 text-right font-bold ${item.deltaQty > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                        {item.deltaQty > 0 ? '+' : ''}
                        {item.deltaQty} {item.unit}
                      </td>
                      <td className={`px-4 py-3 text-right font-black ${item.deltaCost > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                        {item.deltaCost >= 0 ? '+' : '-'}
                        {currencySymbol}
                        {Math.abs(item.deltaCost).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
