/**
 * Displays deterministic structural, geometric, and CAD rule-validation findings.
 */
import React from 'react';
import { DesignError } from '../types';
import { ShieldAlert, AlertCircle, CheckCircle2, ShieldCheck } from 'lucide-react';

interface ErrorDetectorProps {
  errors: DesignError[];
}

export const ErrorDetector: React.FC<ErrorDetectorProps> = ({ errors }) => {
  // Highlight critical structural/dimensional mismatches separately in the summary badge.
  const criticalCount = errors.filter((e) => e.severity === 'Critical').length;

  return (
    <div className="divide-y divide-slate-100">
      <div className="p-6 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className={`p-2 rounded-lg ${errors.length === 0 ? 'bg-emerald-100 text-emerald-600' : 'bg-red-100 text-red-600'}`}>
            {errors.length === 0 ? <ShieldCheck size={20} /> : <ShieldAlert size={20} />}
          </div>
          <div>
            <h4 className="text-lg font-bold text-slate-800">Geometric & Code Consistency Audit</h4>
            <p className="text-xs text-slate-500 font-medium">
              Automated checks for scale sanity, duplicate geometry, column dimensions, spans, and structural completeness.
            </p>
          </div>
        </div>
        {errors.length === 0 ? (
          <span className="bg-emerald-600 text-white text-[10px] font-bold px-3 py-1.5 rounded-full uppercase tracking-widest">
            0 Issues • Clean Pass
          </span>
        ) : (
          <span className={`${criticalCount > 0 ? 'bg-red-600' : 'bg-amber-600'} text-white text-[10px] font-bold px-3 py-1.5 rounded-full uppercase tracking-widest`}>
            {errors.length} Finding{errors.length === 1 ? '' : 's'} ({criticalCount} Critical)
          </span>
        )}
      </div>

      {errors.length === 0 ? (
        <div className="p-12 text-center space-y-2">
          <ShieldCheck size={36} className="mx-auto text-emerald-500" />
          <p className="text-sm font-bold text-slate-800">No geometric or consistency anomalies detected.</p>
          <p className="text-xs text-slate-500">
            Upload a revised CAD file anytime to verify duplicate overlaps, column sizing, and span limits.
          </p>
        </div>
      ) : (
        errors.map((err) => (
          <div key={err.id} className="p-6 lg:p-8 hover:bg-slate-50 transition-colors flex gap-5 items-start">
            <div
              className={`mt-1 p-2 rounded-xl shrink-0 ${
                err.severity === 'Critical'
                  ? 'bg-red-100 text-red-600'
                  : err.severity === 'Warning'
                    ? 'bg-amber-100 text-amber-600'
                    : 'bg-blue-100 text-blue-600'
              }`}
            >
              {err.severity === 'Critical' ? <ShieldAlert size={20} /> : <AlertCircle size={20} />}
            </div>
            <div className="flex-1 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-md ${
                    err.severity === 'Critical'
                      ? 'bg-red-600 text-white'
                      : err.severity === 'Warning'
                        ? 'bg-amber-200 text-amber-900'
                        : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {err.severity}
                </span>
                <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-slate-100 text-slate-500">
                  {err.detectedBy}
                </span>
              </div>
              <h5 className="text-base font-bold text-slate-900">{err.issue}</h5>
              <p className="text-xs font-bold text-indigo-600 uppercase tracking-tight">Location: {err.location}</p>

              <div className="bg-slate-900 rounded-2xl p-4 border border-slate-800">
                <div className="flex items-center gap-2 text-indigo-400 mb-1.5">
                  <CheckCircle2 size={15} />
                  <span className="text-[11px] font-bold uppercase tracking-widest">Recommended Action</span>
                </div>
                <p className="text-xs text-slate-300 font-medium leading-relaxed">{err.recommendation}</p>
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
};
