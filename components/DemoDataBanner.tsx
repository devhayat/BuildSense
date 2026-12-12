
import React from 'react';
import { AlertTriangle, FlaskConical, Ruler, Brain } from 'lucide-react';

interface DemoDataBannerProps {
  className?: string;
}

/**
 * Shows a prominent warning banner when displayed data is demo/mock data.
 * This ensures users NEVER confuse fake numbers with real analysis.
 */
export const DemoDataBanner: React.FC<DemoDataBannerProps> = ({ className = '' }) => {
  return (
    <div className={`bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 flex items-start gap-4 ${className}`}>
      <div className="p-2 bg-amber-100 rounded-xl shrink-0 mt-0.5">
        <FlaskConical className="text-amber-600" size={20} />
      </div>
      <div>
        <h4 className="text-sm font-black text-amber-900 uppercase tracking-wide">
          Demo Data — Not Real Analysis
        </h4>
        <p className="text-xs text-amber-700 mt-1 font-medium leading-relaxed">
          These quantities are placeholder examples, not measured from any drawing.
          Upload a <strong>.DXF</strong> structural drawing to get real geometric measurements,
          or a <strong>.JPG/.PNG</strong> for AI-assisted estimation (lower accuracy).
        </p>
      </div>
    </div>
  );
};

/**
 * Data source indicator badge for individual BOQ items.
 * Shows where a quantity came from with appropriate visual treatment.
 */
interface DataSourceBadgeProps {
  source: 'measured' | 'ai-estimated' | 'rule-of-thumb' | 'manual' | 'demo';
  className?: string;
}

export const DataSourceBadge: React.FC<DataSourceBadgeProps> = ({ source, className = '' }) => {
  const config = {
    'measured': {
      label: 'MEASURED',
      icon: <Ruler size={12} />,
      classes: 'bg-green-100 text-green-700 border-green-200',
      title: 'Calculated from actual DXF geometry using deterministic math',
    },
    'ai-estimated': {
      label: 'AI ESTIMATE',
      icon: <Brain size={12} />,
      classes: 'bg-purple-100 text-purple-700 border-purple-200',
      title: 'Estimated by AI — verify before use',
    },
    'rule-of-thumb': {
      label: 'ESTIMATED',
      icon: <AlertTriangle size={12} />,
      classes: 'bg-amber-100 text-amber-700 border-amber-200',
      title: 'Estimated using industry rule-of-thumb — not measured',
    },
    'manual': {
      label: 'MANUAL',
      icon: <Ruler size={12} />,
      classes: 'bg-blue-100 text-blue-700 border-blue-200',
      title: 'Manually entered by user',
    },
    'demo': {
      label: 'DEMO',
      icon: <FlaskConical size={12} />,
      classes: 'bg-red-100 text-red-600 border-red-200',
      title: 'Placeholder demo data — not real',
    },
  };

  const c = config[source] || config['demo'];

  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[9px] font-black uppercase tracking-wider ${c.classes} ${className}`}
      title={c.title}
    >
      {c.icon}
      {c.label}
    </span>
  );
};
