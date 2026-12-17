import React, { useEffect, useState } from 'react';
import { AuthUser, BillingSubscription, RateCard } from '../types';
import { AppSettings, clearAllData } from '../services/storage';
import { DEFAULT_PAYMENT_MILESTONES } from '../services/calculationEngine';
import { checkBackendHealth, BackendHealth } from '../services/cadApi';
import { isFirebaseConfigured } from '../services/firebase';
import { Building2, CheckCircle2, Cloud, CreditCard, Database, Plus, RotateCcw, Server, Sliders, Trash2, XCircle } from 'lucide-react';

interface SettingsProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
  rateCards: RateCard[];
  onUpdateRateCards: (cards: RateCard[]) => void;
  user: AuthUser;
  subscription: BillingSubscription;
  onOpenUpgrade: () => void;
  onResetWorkspace: () => void;
}

export const Settings: React.FC<SettingsProps> = ({
  settings,
  onUpdateSettings,
  rateCards,
  onUpdateRateCards,
  user,
  subscription,
  onOpenUpgrade,
  onResetWorkspace,
}) => {
  const [health, setHealth] = useState<BackendHealth | null>(null);
  const [savedToast, setSavedToast] = useState(false);

  useEffect(() => {
    checkBackendHealth().then(setHealth);
  }, []);

  const activeCard = rateCards.find((c) => c.id === settings.activeRateCardId) || rateCards[0];

  const handleRateChange = (category: string, newRate: number) => {
    if (!activeCard) return;
    const updated = rateCards.map((card) => {
      if (card.id !== activeCard.id) return card;
      return {
        ...card,
        rates: {
          ...card.rates,
          [category]: {
            ...card.rates[category],
            rate: newRate,
          },
        },
        updatedAt: new Date(),
      };
    });
    onUpdateRateCards(updated);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 1800);
  };

  return (
    <div className="p-6 lg:p-8 max-w-5xl mx-auto space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black text-slate-900 tracking-tight">Engineering & Workspace Settings</h2>
          <p className="text-xs text-slate-500 mt-1">
            Configure default CAD calculation parameters, Schedule of Rates, and Firebase / Backend status.
          </p>
        </div>
        {savedToast && (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded-xl text-xs font-bold">
            <CheckCircle2 size={14} /> Saved
          </span>
        )}
      </div>

      {/* System Health Diagnostics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-black uppercase text-slate-400">
            <Cloud size={15} className="text-indigo-600" /> Firebase Cloud DB & Auth
          </div>
          <p className="text-sm font-black text-slate-900 flex items-center gap-2">
            {isFirebaseConfigured() && user.authMode === 'firebase' ? (
              <>
                <CheckCircle2 size={16} className="text-emerald-500" /> Connected ({user.orgId})
              </>
            ) : (
              <>
                <Database size={16} className="text-amber-500" /> Local IndexedDB Mode
              </>
            )}
          </p>
          <p className="text-[11px] text-slate-500">
            {isFirebaseConfigured()
              ? 'Firestore + Firebase Storage active.'
              : 'Add VITE_FIREBASE_* variables to .env.local to sync projects across devices.'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-black uppercase text-slate-400">
            <Server size={15} className="text-indigo-600" /> Python CAD & AI Backend
          </div>
          <p className="text-sm font-black text-slate-900 flex items-center gap-2">
            {health ? (
              <>
                <CheckCircle2 size={16} className="text-emerald-500" /> Online (:8000)
              </>
            ) : (
              <>
                <XCircle size={16} className="text-slate-400" /> Offline (Browser DXF Active)
              </>
            )}
          </p>
          <p className="text-[11px] text-slate-500">
            {health
              ? `Gemini Proxy: ${health.aiConfigured ? 'Ready' : 'Missing Key'} • DWG Converter: ${health.dwgConverterAvailable ? 'Ready' : 'Not Installed'}`
              : 'Run "npm run dev" to enable PDF vector parsing, ezdxf & Gemini AI.'}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-2">
          <div className="flex items-center gap-2 text-xs font-black uppercase text-slate-400">
            <CreditCard size={15} className="text-indigo-600" /> Subscription & Plan
          </div>
          <p className="text-sm font-black text-slate-900 uppercase">
            {subscription.planId} ({subscription.status})
          </p>
          <p className="text-[11px] text-slate-500">
            {subscription.maxProjects ? `Limit: ${subscription.maxProjects} active projects.` : 'Unlimited CAD projects & exports.'}
          </p>
          <div className="flex gap-2 pt-1">
            <button
              onClick={onOpenUpgrade}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black uppercase tracking-wider"
            >
              Manage Plan
            </button>
            <button
              onClick={async () => {
                await clearAllData();
                onResetWorkspace();
              }}
              className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1"
            >
              <RotateCcw size={12} /> Reset Cache
            </button>
          </div>
        </div>
      </div>

      {/* Default Engineering Parameters */}
      <div className="bg-white border border-slate-200 rounded-[2rem] p-6 space-y-5">
        <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
          <Sliders size={18} className="text-indigo-600" /> Default Takeoff Parameters
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase">Default Currency</label>
            <input
              type="text"
              value={settings.currencySymbol}
              onChange={(e) => onUpdateSettings({ ...settings, currencySymbol: e.target.value })}
              className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase">Default Unit</label>
            <select
              value={settings.defaultUnit}
              onChange={(e) => onUpdateSettings({ ...settings, defaultUnit: e.target.value as any })}
              className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
            >
              <option value="mm">mm</option>
              <option value="cm">cm</option>
              <option value="m">m</option>
              <option value="ft">ft</option>
              <option value="inch">inch</option>
            </select>
          </div>
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase">Floor Height (m)</label>
            <input
              type="number"
              step="0.1"
              value={settings.defaultFloorHeight}
              onChange={(e) => onUpdateSettings({ ...settings, defaultFloorHeight: parseFloat(e.target.value) || 3.0 })}
              className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase">Excavation Depth (m)</label>
            <input
              type="number"
              step="0.1"
              value={settings.defaultExcavationDepth}
              onChange={(e) => onUpdateSettings({ ...settings, defaultExcavationDepth: parseFloat(e.target.value) || 1.5 })}
              className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
            />
          </div>
        </div>
      </div>

      {/* Contractor Company Letterhead & Payment Milestone Defaults */}
      <div className="bg-white border border-slate-200 rounded-[2rem] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Building2 size={18} className="text-indigo-600" /> Company Letterhead & Client Bid Defaults
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Printed on all client-facing Excel tender quotes and PDF proposals.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase">Company / Firm Name</label>
            <input
              type="text"
              placeholder="Apex Civil & Infra Pvt. Ltd."
              value={settings.firmName || ''}
              onChange={(e) => onUpdateSettings({ ...settings, firmName: e.target.value })}
              className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase">GSTIN / License No.</label>
            <input
              type="text"
              placeholder="27AAACA1234A1Z5"
              value={settings.firmGstin || ''}
              onChange={(e) => onUpdateSettings({ ...settings, firmGstin: e.target.value })}
              className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
            />
          </div>
          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase">Office Address / Phone</label>
            <input
              type="text"
              placeholder="Andheri East, Mumbai • +91-98xxx"
              value={settings.firmAddress || ''}
              onChange={(e) => onUpdateSettings({ ...settings, firmAddress: e.target.value })}
              className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold"
            />
          </div>
        </div>

        <div className="text-xs">
          <label className="text-[10px] font-black text-slate-400 uppercase">Standard Quote Terms & Validity</label>
          <input
            type="text"
            value={settings.defaultPaymentTerms || ''}
            onChange={(e) => onUpdateSettings({ ...settings, defaultPaymentTerms: e.target.value })}
            className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-medium"
          />
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-black text-slate-400 uppercase">
              Payment Milestone Schedule ({(settings.defaultMilestones || DEFAULT_PAYMENT_MILESTONES).reduce((s, m) => s + m.percent, 0)}% Total)
            </label>
            <button
              type="button"
              onClick={() => {
                const cur = settings.defaultMilestones || DEFAULT_PAYMENT_MILESTONES;
                onUpdateSettings({
                  ...settings,
                  defaultMilestones: [
                    ...cur,
                    { id: `ms_${Date.now()}`, label: 'Custom Construction Stage', percent: 10, stageNote: 'On verification' },
                  ],
                });
              }}
              className="inline-flex items-center gap-1 text-[11px] font-black text-indigo-600 hover:underline"
            >
              <Plus size={12} /> Add Milestone
            </button>
          </div>
          <div className="space-y-2">
            {(settings.defaultMilestones || DEFAULT_PAYMENT_MILESTONES).map((ms, idx) => (
              <div key={ms.id} className="grid grid-cols-12 gap-2 items-center text-xs">
                <input
                  type="text"
                  value={ms.label}
                  onChange={(e) => {
                    const next = [...(settings.defaultMilestones || DEFAULT_PAYMENT_MILESTONES)];
                    next[idx] = { ...ms, label: e.target.value };
                    onUpdateSettings({ ...settings, defaultMilestones: next });
                  }}
                  className="col-span-6 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 font-bold"
                />
                <input
                  type="text"
                  value={ms.stageNote || ''}
                  placeholder="Trigger condition"
                  onChange={(e) => {
                    const next = [...(settings.defaultMilestones || DEFAULT_PAYMENT_MILESTONES)];
                    next[idx] = { ...ms, stageNote: e.target.value };
                    onUpdateSettings({ ...settings, defaultMilestones: next });
                  }}
                  className="col-span-4 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-600"
                />
                <div className="col-span-2 flex items-center gap-1">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={ms.percent}
                    onChange={(e) => {
                      const next = [...(settings.defaultMilestones || DEFAULT_PAYMENT_MILESTONES)];
                      next[idx] = { ...ms, percent: Math.max(0, parseFloat(e.target.value) || 0) };
                      onUpdateSettings({ ...settings, defaultMilestones: next });
                    }}
                    className="w-16 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 font-black text-right"
                  />
                  <span className="text-slate-400">%</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = (settings.defaultMilestones || DEFAULT_PAYMENT_MILESTONES).filter((_, i) => i !== idx);
                      onUpdateSettings({ ...settings, defaultMilestones: next });
                    }}
                    className="p-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Editable Rate Card */}
      {activeCard && (
        <div className="bg-white border border-slate-200 rounded-[2rem] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-black text-slate-900">Schedule of Rates (Rate Card)</h3>
              <p className="text-xs text-slate-500">All newly analyzed CAD projects apply these rates automatically.</p>
            </div>
            <select
              value={settings.activeRateCardId}
              onChange={(e) => {
                const chosen = rateCards.find((r) => r.id === e.target.value);
                onUpdateSettings({
                  ...settings,
                  activeRateCardId: e.target.value,
                  currencySymbol: chosen?.currencySymbol || settings.currencySymbol,
                });
              }}
              className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-bold"
            >
              {rateCards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Object.values(activeCard.rates).map((item) => (
              <div key={item.category} className="flex items-center justify-between gap-3 p-3.5 bg-slate-50 rounded-xl border border-slate-200">
                <div>
                  <p className="text-sm font-black text-slate-900">
                    {item.category} <span className="text-xs font-medium text-slate-400">({item.unit})</span>
                  </p>
                  {item.notes && <p className="text-[11px] text-slate-500">{item.notes}</p>}
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-xs text-slate-400">{activeCard.currencySymbol}</span>
                  <input
                    type="number"
                    value={item.rate}
                    onChange={(e) => handleRateChange(item.category, parseFloat(e.target.value) || 0)}
                    className="w-24 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-right text-xs font-bold text-slate-900"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
