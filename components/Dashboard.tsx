import React, { useMemo, useState } from 'react';
import { Project, UserRole, ProjectTemplate, RateCard, BillingSubscription } from '../types';
import { canCreateNewProject } from '../services/billing';
import {
  Plus,
  MapPin,
  Building2,
  TrendingUp,
  AlertCircle,
  LayoutTemplate,
  ArrowRight,
  Zap,
  X,
  Boxes,
  Trash2,
  Ruler,
  Download,
} from 'lucide-react';
import { BarChart, Bar, Tooltip, ResponsiveContainer, XAxis, CartesianGrid } from 'recharts';
import { getRoleTheme } from '../constants';

interface DashboardProps {
  projects: Project[];
  templates: ProjectTemplate[];
  rateCards: RateCard[];
  subscription: BillingSubscription;
  onRequestUpgrade: (reason?: string) => void;
  defaultCurrency: string;
  defaultRateCardId: string;
  onSelectProject: (id: string) => void;
  userRole: UserRole;
  addProject: (p: Project) => void;
  deleteProject: (id: string) => void;
  addTemplate: (t: ProjectTemplate) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  projects,
  templates,
  rateCards,
  subscription,
  onRequestUpgrade,
  defaultCurrency,
  defaultRateCardId,
  onSelectProject,
  userRole,
  addProject,
  deleteProject,
  addTemplate,
}) => {
  const [showNewProjectModal, setShowNewProjectModal] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [newProjectForm, setNewProjectForm] = useState({
    name: '',
    location: 'Mumbai, IN',
    buildingType: 'Residential',
    floors: 4,
    floorHeight: 3.0,
    budget: 15000000,
    rateCardId: defaultRateCardId,
  });
  const [newTemplate, setNewTemplate] = useState({ name: '', type: 'Residential', floors: 4 });
  const theme = getRoleTheme(userRole);

  const metrics = useMemo(() => {
    const realProjects = projects.filter((p) => !p.isDemoData);
    const totalBoqValue = projects.reduce(
      (sum, p) => sum + (p.boq?.reduce((s, i) => s + i.total, 0) || 0),
      0,
    );
    const totalErrors = projects.reduce((sum, p) => sum + (p.errors?.length || 0), 0);
    const measuredProjects = projects.filter(
      (p) => p.boq?.some((b) => b.dataSource === 'measured'),
    ).length;

    return [
      {
        label: 'Portfolio BOQ Value',
        value: `${defaultCurrency}${totalBoqValue.toLocaleString()}`,
        icon: <TrendingUp className={theme.accentText} size={20} />,
        trend: `${projects.length} Project${projects.length === 1 ? '' : 's'}`,
      },
      {
        label: 'CAD-Measured Projects',
        value: String(measuredProjects),
        icon: <Ruler className={theme.accentText} size={20} />,
        trend: `${realProjects.length} Non-Demo`,
      },
      {
        label: 'Audit Findings',
        value: String(totalErrors),
        icon: <AlertCircle className={theme.accentText} size={20} />,
        trend: totalErrors > 0 ? 'Review Recommended' : 'Clean',
      },
      {
        label: 'Baseline Templates',
        value: String(templates.length),
        icon: <Building2 className={theme.accentText} size={20} />,
        trend: 'Reusable Specs',
      },
    ];
  }, [projects, templates.length, defaultCurrency, theme.accentText]);

  const chartData = useMemo(() => {
    return projects.slice(0, 6).map((p) => {
      const boqSum = p.boq?.reduce((s, b) => s + b.total, 0) || 0;
      return {
        name: p.name.length > 14 ? `${p.name.slice(0, 14)}…` : p.name,
        boq: Math.round(boqSum),
        budget: Math.round(p.budget),
      };
    });
  }, [projects]);

  const handleCreateProject = () => {
    if (!newProjectForm.name.trim()) return;
    const realCount = projects.filter((p) => !p.isDemoData).length;
    const gate = canCreateNewProject(subscription, realCount);
    if (!gate.allowed) {
      setShowNewProjectModal(false);
      onRequestUpgrade(gate.reason);
      return;
    }
    const chosenCard = rateCards.find((r) => r.id === newProjectForm.rateCardId) || rateCards[0];
    const prj: Project = {
      id: `prj_${Date.now()}`,
      name: newProjectForm.name.trim(),
      location: newProjectForm.location.trim() || 'Site TBD',
      buildingType: newProjectForm.buildingType,
      floors: Math.max(1, newProjectForm.floors),
      floorHeight: Math.max(2, newProjectForm.floorHeight),
      budget: Math.max(0, newProjectForm.budget),
      currencySymbol: chosenCard?.currencySymbol || defaultCurrency,
      rateCardId: chosenCard?.id || defaultRateCardId,
      timeline: '18 Months',
      status: 'Draft',
      createdAt: new Date(),
      boq: [],
      steelDetails: [],
      errors: [],
      revisions: [],
      isDemoData: false,
    };
    addProject(prj);
    setShowNewProjectModal(false);
    setNewProjectForm({
      name: '',
      location: 'Mumbai, IN',
      buildingType: 'Residential',
      floors: 4,
      floorHeight: 3.0,
      budget: 15000000,
      rateCardId: defaultRateCardId,
    });
    onSelectProject(prj.id);
  };

  const handleDeployTemplate = (template: ProjectTemplate) => {
    const realCount = projects.filter((p) => !p.isDemoData).length;
    const gate = canCreateNewProject(subscription, realCount);
    if (!gate.allowed) {
      onRequestUpgrade(gate.reason);
      return;
    }
    const chosenCard = rateCards.find((r) => r.id === defaultRateCardId) || rateCards[0];
    const newPrj: Project = {
      id: `prj_${Date.now()}`,
      name: `${template.name} Project`,
      location: 'Site Location: TBD',
      buildingType: template.buildingType,
      floors: template.floors,
      floorHeight: 3.0,
      budget: template.buildingType === 'Commercial' ? 65000000 : 20000000,
      currencySymbol: chosenCard?.currencySymbol || defaultCurrency,
      rateCardId: chosenCard?.id || defaultRateCardId,
      timeline: '18 Months',
      status: 'Draft',
      createdAt: new Date(),
      boq: [],
      steelDetails: [],
      errors: [],
      revisions: [],
      isDemoData: false,
    };
    addProject(newPrj);
    onSelectProject(newPrj.id);
  };

  const handleCreateTemplate = () => {
    if (!newTemplate.name.trim()) return;
    const t: ProjectTemplate = {
      id: `t_${Date.now()}`,
      name: newTemplate.name.trim(),
      buildingType: newTemplate.type,
      floors: Math.max(1, newTemplate.floors),
      description: `Structural baseline for ${newTemplate.type} projects (${newTemplate.floors} floors).`,
      baseBoq: [],
    };
    addTemplate(t);
    setShowTemplateModal(false);
    setNewTemplate({ name: '', type: 'Residential', floors: 4 });
  };

  const handleDownloadMasterReport = () => {
    const header = 'Project ID,Name,Location,Status,Budget,BOQ Total,Floors,Type,Mode\n';
    const rows = projects
      .map((p) => {
        const boqSum = p.boq?.reduce((s, b) => s + b.total, 0) || 0;
        return `${p.id},"${p.name.replace(/"/g, '""')}","${p.location}",${p.status},${p.budget},${boqSum},${p.floors},${p.buildingType},${p.analysisMode || 'demo'}`;
      })
      .join('\n');
    const blob = new Blob(['\ufeff', header, rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `BuildSense_Portfolio_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-6 lg:p-8 space-y-8 max-w-7xl mx-auto">
      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {metrics.map((stat, i) => (
          <div key={i} className="bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
            <div className="flex justify-between items-start mb-3">
              <div className={`p-2.5 ${theme.softBg} rounded-xl`}>{stat.icon}</div>
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{stat.trend}</span>
            </div>
            <p className="text-xs font-bold text-slate-400 uppercase tracking-widest">{stat.label}</p>
            <h3 className="text-2xl font-black text-slate-900 mt-1 truncate">{stat.value}</h3>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Left 2 cols: Projects & Templates */}
        <div className="lg:col-span-2 space-y-8">
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-xl font-black text-slate-900 flex items-center gap-2">
                <Boxes className={theme.accentText} size={22} />
                Engineering Projects
              </h3>
              <button
                onClick={() => setShowNewProjectModal(true)}
                className={`flex items-center gap-2 ${theme.accentBg} ${theme.accentBgHover} text-white px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider shadow-lg`}
              >
                <Plus size={16} /> New CAD Project
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {projects.map((project) => {
                const boqTotal = project.boq?.reduce((s, b) => s + b.total, 0) || 0;
                const curr = project.currencySymbol || defaultCurrency;
                return (
                  <div
                    key={project.id}
                    onClick={() => onSelectProject(project.id)}
                    className="bg-white group cursor-pointer border border-slate-200 rounded-[2rem] p-6 hover:border-indigo-400 transition-all shadow-sm hover:shadow-xl flex flex-col justify-between gap-5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider ${
                              project.status === 'Analyzed'
                                ? 'bg-emerald-100 text-emerald-700'
                                : project.status === 'Error'
                                  ? 'bg-red-100 text-red-700'
                                  : 'bg-amber-100 text-amber-700'
                            }`}
                          >
                            {project.status}
                          </span>
                          {project.isDemoData && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-red-100 text-red-700">
                              Demo
                            </span>
                          )}
                        </div>
                        <h4 className="text-lg font-black text-slate-900 group-hover:text-indigo-600 transition-colors">
                          {project.name}
                        </h4>
                        <div className="flex items-center gap-1.5 text-slate-400 mt-1 text-xs font-bold">
                          <MapPin size={12} />
                          <span>{project.location}</span>
                        </div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          if (confirm(`Delete "${project.name}"?`)) {
                            deleteProject(project.id);
                          }
                        }}
                        title="Delete Project"
                        className="p-2 text-slate-300 hover:text-red-500 rounded-lg hover:bg-red-50 transition-colors"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-3 pt-4 border-t border-slate-100 text-xs">
                      <div>
                        <p className="text-[10px] text-slate-400 font-bold uppercase">BOQ Total</p>
                        <p className="font-black text-slate-800 truncate">
                          {boqTotal > 0 ? `${curr}${boqTotal.toLocaleString()}` : 'Pending CAD'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400 font-bold uppercase">Floors</p>
                        <p className="font-black text-slate-800">{project.floors}F</p>
                      </div>
                      <div>
                        <p className="text-[10px] text-slate-400 font-bold uppercase">Class</p>
                        <p className="font-black text-slate-800">{project.buildingType}</p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Templates */}
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                <LayoutTemplate size={20} className={theme.accentText} />
                Quick-Start Structural Baselines
              </h3>
              <button
                onClick={() => setShowTemplateModal(true)}
                className="text-xs font-black text-indigo-600 hover:underline uppercase tracking-wider"
              >
                + Save Template
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {templates.map((template) => (
                <div
                  key={template.id}
                  className="bg-white border border-slate-200 p-5 rounded-2xl hover:border-indigo-400 transition-all space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className={`w-10 h-10 rounded-xl ${theme.softBg} ${theme.softText} flex items-center justify-center`}>
                      <Zap size={18} />
                    </div>
                    <span className={`text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${theme.softBg} ${theme.softText}`}>
                      {template.buildingType} • {template.floors}F
                    </span>
                  </div>
                  <h4 className="text-base font-black text-slate-900">{template.name}</h4>
                  <p className="text-xs text-slate-500 leading-relaxed">{template.description}</p>
                  <button
                    onClick={() => handleDeployTemplate(template)}
                    className={`text-xs font-black ${theme.accentText} hover:underline flex items-center gap-1`}
                  >
                    Create Project from Baseline <ArrowRight size={14} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Col: Live Portfolio Chart */}
        <div className="space-y-6">
          <div className="bg-slate-900 p-7 rounded-[2rem] shadow-2xl flex flex-col justify-between min-h-[460px] text-white">
            <div>
              <h3 className="text-lg font-black">Budget vs BOQ Comparison</h3>
              <p className="text-xs text-slate-400 font-bold uppercase tracking-wider mt-1">
                Live Project Aggregates
              </p>
            </div>

            <div className="h-60 my-6">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} />
                  <XAxis dataKey="name" stroke="#94a3b8" fontSize={10} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(val: any) => `${defaultCurrency}${Number(val).toLocaleString()}`}
                    contentStyle={{
                      backgroundColor: '#1e293b',
                      borderRadius: '12px',
                      border: '1px solid #334155',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="boq" name="BOQ Total" fill="#818cf8" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="budget" name="Target Budget" fill="#334155" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <button
              onClick={handleDownloadMasterReport}
              className={`w-full ${theme.accentBg} ${theme.accentBgHover} py-4 rounded-2xl text-xs font-black text-white uppercase tracking-widest flex items-center justify-center gap-2`}
            >
              <Download size={15} /> Export Portfolio CSV
            </button>
          </div>
        </div>
      </div>

      {/* Create Project Modal */}
      {showNewProjectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md">
          <div className="bg-white w-full max-w-lg rounded-[2rem] p-8 shadow-2xl space-y-6">
            <div className="flex justify-between items-center">
              <div>
                <h3 className="text-xl font-black text-slate-900">New CAD Takeoff Project</h3>
                <p className="text-xs text-slate-500">Set structural parameters, then drop your DXF, DWG, or PDF.</p>
              </div>
              <button onClick={() => setShowNewProjectModal(false)} className="p-2 bg-slate-50 text-slate-400 rounded-xl">
                <X size={20} />
              </button>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Project Name</label>
                <input
                  type="text"
                  value={newProjectForm.name}
                  onChange={(e) => setNewProjectForm({ ...newProjectForm, name: e.target.value })}
                  placeholder="e.g. Emerald Towers Phase 1"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold text-slate-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Location</label>
                  <input
                    type="text"
                    value={newProjectForm.location}
                    onChange={(e) => setNewProjectForm({ ...newProjectForm, location: e.target.value })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Building Class</label>
                  <select
                    value={newProjectForm.buildingType}
                    onChange={(e) => setNewProjectForm({ ...newProjectForm, buildingType: e.target.value })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold"
                  >
                    <option>Residential</option>
                    <option>Commercial</option>
                    <option>Industrial</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Floors</label>
                  <input
                    type="number"
                    min={1}
                    value={newProjectForm.floors}
                    onChange={(e) => setNewProjectForm({ ...newProjectForm, floors: parseInt(e.target.value, 10) || 1 })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Floor Ht (m)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={newProjectForm.floorHeight}
                    onChange={(e) => setNewProjectForm({ ...newProjectForm, floorHeight: parseFloat(e.target.value) || 3.0 })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold"
                  />
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Target Budget</label>
                  <input
                    type="number"
                    value={newProjectForm.budget}
                    onChange={(e) => setNewProjectForm({ ...newProjectForm, budget: parseFloat(e.target.value) || 0 })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Rate Card</label>
                <select
                  value={newProjectForm.rateCardId}
                  onChange={(e) => setNewProjectForm({ ...newProjectForm, rateCardId: e.target.value })}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold"
                >
                  {rateCards.map((rc) => (
                    <option key={rc.id} value={rc.id}>
                      {rc.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex gap-3 pt-4 border-t border-slate-100">
              <button
                onClick={() => setShowNewProjectModal(false)}
                className="flex-1 py-3 text-xs font-black text-slate-500 uppercase"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateProject}
                disabled={!newProjectForm.name.trim()}
                className="flex-1 py-3 text-xs font-black bg-slate-900 text-white rounded-xl uppercase disabled:opacity-50"
              >
                Create & Upload CAD
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Create Template Modal */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-md">
          <div className="bg-white w-full max-w-md rounded-[2rem] p-8 shadow-2xl space-y-5">
            <div className="flex justify-between items-center">
              <h3 className="text-xl font-black text-slate-900">New Structural Baseline</h3>
              <button onClick={() => setShowTemplateModal(false)} className="p-2 bg-slate-50 text-slate-400 rounded-xl">
                <X size={20} />
              </button>
            </div>
            <div className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Baseline Name</label>
                <input
                  type="text"
                  value={newTemplate.name}
                  onChange={(e) => setNewTemplate({ ...newTemplate, name: e.target.value })}
                  placeholder="e.g. Duplex Villa Frame"
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Building Type</label>
                  <select
                    value={newTemplate.type}
                    onChange={(e) => setNewTemplate({ ...newTemplate, type: e.target.value })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold text-sm"
                  >
                    <option>Residential</option>
                    <option>Commercial</option>
                    <option>Industrial</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Floors</label>
                  <input
                    type="number"
                    min={1}
                    value={newTemplate.floors}
                    onChange={(e) => setNewTemplate({ ...newTemplate, floors: parseInt(e.target.value, 10) || 1 })}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 font-bold text-sm"
                  />
                </div>
              </div>
            </div>
            <div className="flex gap-3 pt-4 border-t border-slate-100">
              <button onClick={() => setShowTemplateModal(false)} className="flex-1 py-3 text-xs font-black text-slate-500 uppercase">
                Discard
              </button>
              <button onClick={handleCreateTemplate} className="flex-1 py-3 text-xs font-black bg-slate-900 text-white rounded-xl uppercase">
                Save Template
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
