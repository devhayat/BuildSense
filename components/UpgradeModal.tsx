import React, { useState } from 'react';
import { BillingSubscription, PlanTierId } from '../types';
import { PLAN_CATALOG } from '../constants';
import { CheckCircle2, CreditCard, Sparkles, X } from 'lucide-react';

interface UpgradeModalProps {
  isOpen: boolean;
  onClose: () => void;
  subscription: BillingSubscription;
  onSelectPlan: (planId: PlanTierId, provider: 'razorpay' | 'stripe') => Promise<void>;
  notice?: string | null;
}

export const UpgradeModal: React.FC<UpgradeModalProps> = ({
  isOpen,
  onClose,
  subscription,
  onSelectPlan,
  notice,
}) => {
  const [provider, setProvider] = useState<'razorpay' | 'stripe'>('razorpay');
  const [loadingPlan, setLoadingPlan] = useState<PlanTierId | null>(null);

  if (!isOpen) return null;

  const handleChoose = async (planId: PlanTierId) => {
    setLoadingPlan(planId);
    try {
      await onSelectPlan(planId, provider);
      onClose();
    } finally {
      setLoadingPlan(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/75 backdrop-blur-md">
      <div className="bg-white w-full max-w-4xl rounded-[2rem] overflow-hidden shadow-2xl">
        <div className="p-6 lg:p-8 border-b border-slate-100 flex items-start justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-indigo-600 bg-indigo-50 px-3 py-1 rounded-full mb-2">
              <Sparkles size={12} /> Commercial SaaS Plans
            </div>
            <h3 className="text-2xl font-black text-slate-900 tracking-tight">Upgrade BuildSense AI</h3>
            <p className="text-xs text-slate-500 mt-1">
              {notice || 'Unlock unlimited CAD projects, schedule-driven BBS, material procurement, and formula-backed Excel tender exports.'}
            </p>
          </div>
          <button onClick={onClose} className="p-2 bg-slate-50 text-slate-400 hover:text-slate-800 rounded-xl">
            <X size={20} />
          </button>
        </div>

        <div className="px-6 lg:px-8 pt-5 flex flex-wrap items-center justify-between gap-4">
          <div className="text-xs font-bold text-slate-600">
            Current Plan:{' '}
            <span className="uppercase text-indigo-600 font-black">{subscription.planId}</span> ({subscription.status})
          </div>
          <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl text-xs">
            <button
              onClick={() => setProvider('razorpay')}
              className={`px-3 py-1.5 rounded-lg font-bold ${
                provider === 'razorpay' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              INR (Razorpay)
            </button>
            <button
              onClick={() => setProvider('stripe')}
              className={`px-3 py-1.5 rounded-lg font-bold ${
                provider === 'stripe' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
              }`}
            >
              USD (Stripe)
            </button>
          </div>
        </div>

        <div className="p-6 lg:p-8 grid grid-cols-1 md:grid-cols-3 gap-5">
          {PLAN_CATALOG.map((plan) => {
            const isCurrent = subscription.planId === plan.id;
            const isPopular = plan.id === 'pro';
            const priceLabel =
              provider === 'razorpay'
                ? plan.priceINR === 0
                  ? '₹0'
                  : `₹${plan.priceINR.toLocaleString()}`
                : plan.priceUSD === 0
                  ? '$0'
                  : `$${plan.priceUSD}`;

            return (
              <div
                key={plan.id}
                className={`rounded-2xl p-6 flex flex-col justify-between border-2 transition-all ${
                  isPopular
                    ? 'border-indigo-600 bg-indigo-50/30 shadow-lg'
                    : 'border-slate-200 bg-white'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-base font-black text-slate-900">{plan.name}</h4>
                    {isPopular && (
                      <span className="text-[9px] font-black uppercase px-2 py-0.5 bg-indigo-600 text-white rounded-full">
                        Best for Contractors
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">{plan.tagline}</p>
                  <div className="pt-2">
                    <span className="text-3xl font-black text-slate-900">{priceLabel}</span>
                    {plan.priceINR > 0 && <span className="text-xs text-slate-500 font-bold"> / month</span>}
                  </div>
                  <ul className="space-y-2 pt-2 text-xs text-slate-700">
                    {plan.features.map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <CheckCircle2 size={14} className="text-emerald-600 shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  disabled={isCurrent || loadingPlan !== null}
                  onClick={() => handleChoose(plan.id)}
                  className={`mt-6 w-full py-3 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2 transition-colors ${
                    isCurrent
                      ? 'bg-slate-100 text-slate-400 cursor-default'
                      : isPopular
                        ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                  }`}
                >
                  <CreditCard size={14} />
                  {loadingPlan === plan.id
                    ? 'Activating...'
                    : isCurrent
                      ? 'Current Plan'
                      : plan.priceINR === 0
                        ? 'Switch to Free'
                        : `Activate ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
