import React from 'react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { CalendarClock, CheckCircle2, TrendingUp, Users, Wallet } from 'lucide-react';
import { ConstructionScheduleSummary, ExecutionScheduleConfig } from '../types';

interface ScheduleCashflowPanelProps {
  schedule: ConstructionScheduleSummary;
  config: ExecutionScheduleConfig;
  currencySymbol: string;
  onChangeConfig: (next: ExecutionScheduleConfig) => void;
  onSyncTimeline?: (label: string) => void;
}

const CREW_PRESETS = [
  { label: 'Compact (8)', crewSize: 8 },
  { label: 'Standard (12)', crewSize: 12 },
  { label: 'Fast-Track (24)', crewSize: 24 },
];

export const ScheduleCashflowPanel: React.FC<ScheduleCashflowPanelProps> = ({
  schedule,
  config,
  currencySymbol,
  onChangeConfig,
  onSyncTimeline,
}) => {
  const durationLabel = `${schedule.totalMonths} Month${schedule.totalMonths === 1 ? '' : 's'}`;

  return (
    <div className="p-6 lg:p-8 space-y-8">
      {/* Header & Crew Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-slate-50 p-5 rounded-2xl border border-slate-200">
        <div>
          <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <CalendarClock size={20} className="text-indigo-600" />
            Construction Schedule, Gantt & Monthly Cashflow S-Curve
          </h3>
          <p className="text-xs text-slate-500 font-medium mt-0.5">
            Derived deterministically from BOQ phase values, CPWD labor man-days, floor count, and crew productivity.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3 text-xs">
          <div>
            <span className="text-[10px] font-black text-slate-400 uppercase block mb-1">Crew Mode</span>
            <div className="flex gap-1">
              {CREW_PRESETS.map((p) => (
                <button
                  key={p.crewSize}
                  type="button"
                  onClick={() => onChangeConfig({ ...config, crewSize: p.crewSize })}
                  className={`px-2.5 py-1.5 rounded-lg font-bold border transition-colors ${
                    config.crewSize === p.crewSize
                      ? 'bg-indigo-600 text-white border-indigo-600'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-400'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase block">Crew Size</label>
            <input
              type="number"
              min={2}
              max={200}
              value={config.crewSize}
              onChange={(e) =>
                onChangeConfig({
                  ...config,
                  crewSize: Math.max(2, Math.min(200, parseInt(e.target.value, 10) || 12)),
                })
              }
              className="mt-1 w-20 bg-white border border-slate-200 rounded-xl px-3 py-1.5 font-bold text-slate-800"
            />
          </div>

          <div>
            <label className="text-[10px] font-black text-slate-400 uppercase block">Start Month</label>
            <input
              type="month"
              value={config.startMonthIso || ''}
              onChange={(e) => onChangeConfig({ ...config, startMonthIso: e.target.value || undefined })}
              className="mt-1 bg-white border border-slate-200 rounded-xl px-3 py-1.5 font-bold text-slate-800"
            />
          </div>

          {onSyncTimeline && schedule.totalMonths > 0 && (
            <button
              type="button"
              onClick={() => onSyncTimeline(durationLabel)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-indigo-600 text-white text-[11px] font-black uppercase tracking-wider transition-colors"
            >
              <CheckCircle2 size={13} />
              Set Timeline: {durationLabel}
            </button>
          )}
        </div>
      </div>

      {schedule.phases.length === 0 ? (
        <div className="p-10 text-center bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-500">
          Add BOQ items, import a client Excel tender, or upload a CAD drawing to generate an execution schedule and monthly S-curve.
        </div>
      ) : (
        <>
          {/* KPI Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
                <CalendarClock size={14} className="text-indigo-600" /> Est. Duration
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">{durationLabel}</p>
              <p className="text-[11px] text-slate-500 font-medium">{schedule.totalWeeks} total weeks</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
                <Wallet size={14} className="text-emerald-600" /> Scheduled Value
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">
                {currencySymbol}
                {schedule.totalScheduledCost.toLocaleString()}
              </p>
              <p className="text-[11px] text-slate-500 font-medium">
                Avg {currencySymbol}
                {Math.round(schedule.avgMonthlyOutflow).toLocaleString()}/mo
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
                <TrendingUp size={14} className="text-amber-600" /> Peak Monthly Burn
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">
                {currencySymbol}
                {Math.round(schedule.peakMonthlyOutflow).toLocaleString()}
              </p>
              <p className="text-[11px] text-slate-500 font-medium">Max working capital need</p>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4">
              <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-wider text-slate-400">
                <Users size={14} className="text-indigo-600" /> Labor Effort
              </div>
              <p className="text-2xl font-black text-slate-900 mt-1">{schedule.totalManDays.toLocaleString()} MD</p>
              <p className="text-[11px] text-slate-500 font-medium">
                {schedule.crewSize} avg crew • {schedule.workDaysPerMonth}d/mo
              </p>
            </div>
          </div>

          {/* Interactive Phase Gantt Timeline */}
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs">
              <h4 className="font-black text-slate-500 uppercase tracking-widest">
                Phase Gantt Timeline (Overlapping Site Sequence)
              </h4>
              <span className="text-[11px] font-bold text-slate-500">
                Week 0 → Week {schedule.totalWeeks}
              </span>
            </div>

            <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100 overflow-hidden bg-white">
              {schedule.phases.map((phase) => {
                const leftPct = schedule.totalWeeks > 0 ? (phase.startWeek / schedule.totalWeeks) * 100 : 0;
                const widthPct =
                  schedule.totalWeeks > 0
                    ? Math.max(4, (phase.durationWeeks / schedule.totalWeeks) * 100)
                    : 100;

                return (
                  <div key={phase.id} className="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                    <div className="lg:col-span-5">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: phase.color }}
                        />
                        <p className="font-black text-slate-900 text-xs">{phase.name}</p>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5 pl-4">
                        {phase.categories.join(', ')} • {phase.assignedWorkers} workers ({phase.manDays} MD)
                      </p>
                    </div>

                    <div className="lg:col-span-5">
                      <div className="w-full h-7 bg-slate-100 rounded-xl relative overflow-hidden border border-slate-200/70">
                        <div
                          className="h-full rounded-lg flex items-center px-2 text-[10px] font-black text-white shadow-xs transition-all"
                          style={{
                            marginLeft: `${Math.min(96, leftPct)}%`,
                            width: `${Math.min(100 - leftPct, widthPct)}%`,
                            backgroundColor: phase.color,
                          }}
                          title={`Weeks ${phase.startWeek} – ${phase.endWeek} (${phase.durationWeeks} wks)`}
                        >
                          {phase.durationWeeks}w
                        </div>
                      </div>
                      <div className="flex justify-between text-[10px] font-semibold text-slate-400 mt-1">
                        <span>Start Wk {phase.startWeek}</span>
                        <span>End Wk {phase.endWeek}</span>
                      </div>
                    </div>

                    <div className="lg:col-span-2 text-right">
                      <p className="font-black text-slate-900 text-xs">
                        {currencySymbol}
                        {Math.round(phase.phaseCost).toLocaleString()}
                      </p>
                      <p className="text-[10px] font-bold text-indigo-600">{phase.costSharePct}% of bid</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Monthly Cashflow Bar + Cumulative S-Curve */}
          <div className="space-y-3">
            <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest">
              Monthly Cashflow & Cumulative S-Curve
            </h4>
            <div className="h-80 bg-slate-50 border border-slate-200 rounded-2xl p-4">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={schedule.monthlyCashflow} margin={{ top: 12, right: 20, left: 10, bottom: 8 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="monthLabel" tick={{ fontSize: 11, fill: '#475569' }} />
                  <YAxis
                    yAxisId="left"
                    tick={{ fontSize: 11, fill: '#475569' }}
                    tickFormatter={(v: number) =>
                      v >= 1000000
                        ? `${currencySymbol}${(v / 1000000).toFixed(1)}M`
                        : v >= 1000
                          ? `${currencySymbol}${(v / 1000).toFixed(0)}k`
                          : `${currencySymbol}${v}`
                    }
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    domain={[0, 100]}
                    tick={{ fontSize: 11, fill: '#4f46e5' }}
                    tickFormatter={(v: number) => `${v}%`}
                  />
                  <Tooltip
                    formatter={(val: any, name: any) =>
                      name === 'Cumulative %'
                        ? [`${val}%`, name]
                        : [`${currencySymbol}${Number(val).toLocaleString()}`, name]
                    }
                    contentStyle={{ borderRadius: '14px', border: '1px solid #e2e8f0', fontSize: '12px' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    yAxisId="left"
                    dataKey="plannedWorkCost"
                    name="Monthly Planned Work"
                    fill="#4f46e5"
                    radius={[6, 6, 0, 0]}
                  />
                  <Line
                    yAxisId="right"
                    type="monotone"
                    dataKey="cumulativePercent"
                    name="Cumulative %"
                    stroke="#10b981"
                    strokeWidth={3}
                    dot={{ r: 4 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Monthly Cashflow Table */}
          <div className="border border-slate-200 rounded-2xl overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 font-black text-slate-400 uppercase">Period</th>
                  <th className="px-4 py-3 font-black text-slate-400 uppercase">Active Work Fronts</th>
                  <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Monthly Work Value</th>
                  <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Cumulative Total</th>
                  <th className="px-4 py-3 font-black text-slate-400 uppercase text-right">Progress %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {schedule.monthlyCashflow.map((m) => (
                  <tr key={m.monthIndex} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-black text-slate-900">{m.monthLabel}</td>
                    <td className="px-4 py-3 text-slate-500 text-[11px]">
                      {m.activePhases.join(' + ') || 'Handover'}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-slate-800">
                      {currencySymbol}
                      {Math.round(m.plannedWorkCost).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-black text-indigo-700">
                      {currencySymbol}
                      {Math.round(m.cumulativeCost).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-emerald-700">{m.cumulativePercent}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
