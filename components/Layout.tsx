import React from 'react';
import { NAV_ITEMS, getRoleTheme } from '../constants';
import { AuthUser, BillingSubscription, UserRole } from '../types';
import { HardHat, LogOut, Briefcase, GraduationCap, ShieldCheck, Cloud, Database, Sparkles } from 'lucide-react';

interface LayoutProps {
  children: React.ReactNode;
  activeTab: string;
  onTabChange: (id: string) => void;
  user: AuthUser;
  subscription: BillingSubscription;
  nonDemoProjectCount: number;
  onOpenUpgrade: () => void;
  onRoleChange: (role: UserRole) => void;
  onLogout: () => void;
}

export const Layout: React.FC<LayoutProps> = ({
  children,
  activeTab,
  onTabChange,
  user,
  subscription,
  nonDemoProjectCount,
  onOpenUpgrade,
  onRoleChange,
  onLogout,
}) => {
  const theme = getRoleTheme(user.role);

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      {/* Sidebar */}
      <aside className="w-64 bg-slate-900 text-slate-300 flex flex-col border-r border-slate-800 shrink-0 hidden md:flex">
        <div className="p-6 flex items-center gap-3 border-b border-slate-800">
          <div className={`w-10 h-10 ${theme.accentBg} rounded-xl flex items-center justify-center text-white shadow-lg`}>
            <HardHat size={22} />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">BuildSense</h1>
            <p className="text-[10px] uppercase tracking-widest text-indigo-400 font-semibold">CAD + AI Engine</p>
          </div>
        </div>

        <nav className="flex-1 py-6 px-4 space-y-1">
          {NAV_ITEMS.map((item) => {
            const isActive = activeTab === item.id || (activeTab === 'project-view' && item.id === 'projects');
            return (
              <button
                key={item.id}
                onClick={() => onTabChange(item.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all ${
                  isActive ? `${theme.accentBg} text-white shadow-lg` : 'hover:bg-slate-800 hover:text-white'
                }`}
              >
                <span className={isActive ? 'text-white' : 'text-slate-500'}>{item.icon}</span>
                <span className="font-medium text-sm">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-800">
          <div className="bg-slate-800/60 rounded-xl p-3.5 flex items-center gap-3 border border-slate-700/50">
            <div className="w-8 h-8 rounded-full bg-slate-700 flex items-center justify-center text-indigo-400 shrink-0">
              {user.role === 'Contractor' ? (
                <Briefcase size={15} />
              ) : user.role === 'Student' ? (
                <GraduationCap size={15} />
              ) : (
                <ShieldCheck size={15} />
              )}
            </div>
            <div className="flex-1 overflow-hidden">
              <p className="text-xs font-semibold text-white truncate">{user.displayName}</p>
              <p className="text-[10px] text-slate-400 truncate">{user.role}</p>
            </div>
            <button onClick={onLogout} title="Sign Out" className="text-slate-400 hover:text-red-400 p-1">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Area */}
      <main className="flex-1 flex flex-col overflow-hidden">
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-6 shrink-0 z-20">
          <div className="flex items-center gap-3">
            <h2 className="text-base font-bold text-slate-800 capitalize">{activeTab.replace('-', ' ')}</h2>
            <span className="text-slate-300">|</span>
            <span className={`text-xs font-bold uppercase tracking-wider ${theme.accentText}`}>{user.role}</span>
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden sm:flex bg-slate-100 p-1 rounded-xl border border-slate-200">
              {(['Civil Engineer', 'Contractor', 'Student'] as UserRole[]).map((role) => (
                <button
                  key={role}
                  onClick={() => onRoleChange(role)}
                  className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                    user.role === role ? `bg-white shadow-sm ${theme.accentText}` : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {role}
                </button>
              ))}
            </div>

            <button
              onClick={onOpenUpgrade}
              className={`flex items-center gap-1.5 text-xs font-black px-3 py-1.5 rounded-xl border transition-colors ${
                subscription.planId === 'free'
                  ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100'
              }`}
            >
              <Sparkles size={13} />
              <span>
                {subscription.planId === 'free'
                  ? `Trial (${nonDemoProjectCount}/${subscription.maxProjects ?? 3}) • Upgrade`
                  : `${subscription.planId.toUpperCase()} Plan`}
              </span>
            </button>

            <div className="flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600">
              {user.authMode === 'firebase' ? (
                <>
                  <Cloud size={14} className="text-emerald-600" />
                  <span>Firebase</span>
                </>
              ) : (
                <>
                  <Database size={14} className="text-amber-600" />
                  <span>Local DB</span>
                </>
              )}
            </div>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">{children}</div>
      </main>
    </div>
  );
};
