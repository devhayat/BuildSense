/**
 * BuildSense AI Root Application Shell
 *
 * Coordinates authentication state, Firebase/local persistence, subscription
 * plan state, and workspace navigation across Dashboard, CAD Takeoff, Mentor, and Settings.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Layout } from './components/Layout';
import { Dashboard } from './components/Dashboard';
import { ProjectDetails } from './components/ProjectDetails';
import { MentorBot } from './components/MentorBot';
import { Settings } from './components/Settings';
import { UpgradeModal } from './components/UpgradeModal';
import { AuthUser, BillingSubscription, PlanTierId, Project, UserRole, ProjectTemplate, RateCard } from './types';
import { DEFAULT_RATE_CARDS, MOCK_PROJECTS, MOCK_TEMPLATES } from './constants';
import {
  activatePlanCheckout,
  getDefaultSubscription,
  loadBillingSubscription,
} from './services/billing';
import {
  AppSettings,
  deleteProjectRecord,
  loadProjectsForUser,
  loadRateCards,
  loadSettings,
  loadTemplates,
  saveProjectRecord,
  saveProjectsMetaLocal,
  saveRateCards,
  saveSettings,
  saveTemplates,
  uploadDrawingToCloud,
} from './services/storage';
import { signOutUser, subscribeAuth, updateUserRole } from './services/auth';

const App: React.FC = () => {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const [projects, setProjects] = useState<Project[]>(MOCK_PROJECTS);
  const [templates, setTemplates] = useState<ProjectTemplate[]>(() => loadTemplates() || MOCK_TEMPLATES);
  const [rateCards, setRateCards] = useState<RateCard[]>(() => loadRateCards() || DEFAULT_RATE_CARDS);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [subscription, setSubscription] = useState<BillingSubscription>(() => getDefaultSubscription());
  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [upgradeNotice, setUpgradeNotice] = useState<string | null>(null);

  useEffect(() => {
    const unsub = subscribeAuth((authUser) => {
      setUser(authUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!user) return;
    loadProjectsForUser(user).then((loaded) => {
      if (loaded && loaded.length > 0) {
        setProjects(loaded);
      } else {
        setProjects(MOCK_PROJECTS);
      }
    });
    loadBillingSubscription(user).then(setSubscription);
  }, [user]);

  useEffect(() => {
    saveTemplates(templates);
  }, [templates]);

  useEffect(() => {
    saveRateCards(rateCards);
  }, [rateCards]);

  useEffect(() => {
    saveSettings(settings);
  }, [settings]);

  const selectedProject = projects.find((p) => p.id === selectedProjectId) || null;

  const handleLogout = async () => {
    await signOutUser();
    setUser(null);
    setSelectedProjectId(null);
    setActiveTab('dashboard');
  };

  const handleRoleChange = async (nextRole: UserRole) => {
    if (!user) return;
    const updated = await updateUserRole(user, nextRole);
    setUser(updated);
  };

  const handleProjectSelect = useCallback((projectId: string) => {
    setSelectedProjectId(projectId);
    setActiveTab('project-view');
  }, []);

  const addProject = useCallback(
    (newProject: Project) => {
      setProjects((prev) => {
        const next = [newProject, ...prev];
        saveProjectsMetaLocal(next);
        return next;
      });
      saveProjectRecord(user, newProject);
    },
    [user],
  );

  const updateProject = useCallback(
    (updatedProject: Project) => {
      setProjects((prev) => {
        const next = prev.map((p) => (p.id === updatedProject.id ? updatedProject : p));
        saveProjectsMetaLocal(next);
        return next;
      });
      saveProjectRecord(user, updatedProject);
    },
    [user],
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      setProjects((prev) => {
        const next = prev.filter((p) => p.id !== projectId);
        saveProjectsMetaLocal(next);
        return next;
      });
      deleteProjectRecord(user, projectId);
      if (selectedProjectId === projectId) {
        setSelectedProjectId(null);
        setActiveTab('dashboard');
      }
    },
    [user, selectedProjectId],
  );

  const addTemplate = useCallback((template: ProjectTemplate) => {
    setTemplates((prev) => [template, ...prev]);
  }, []);

  const handleUploadFileToCloud = useCallback(
    async (projectId: string, revisionId: string, file: File) => {
      if (!user) return {};
      return uploadDrawingToCloud(user, projectId, revisionId, file);
    },
    [user],
  );

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    const Login = React.lazy(() => import('./components/Login').then((m) => ({ default: m.Login })));
    return (
      <ErrorBoundary fallbackTitle="Login failed to load">
        <React.Suspense
          fallback={
            <div className="min-h-screen bg-slate-900 flex items-center justify-center">
              <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin" />
            </div>
          }
        >
          <Login onLogin={setUser} />
        </React.Suspense>
      </ErrorBoundary>
    );
  }

  const renderContent = () => {
    switch (activeTab) {
      case 'dashboard':
      case 'projects':
        return (
          <Dashboard
            projects={projects}
            templates={templates}
            rateCards={rateCards}
            subscription={subscription}
            onRequestUpgrade={(reason) => {
              setUpgradeNotice(reason || null);
              setShowUpgradeModal(true);
            }}
            defaultCurrency={settings.currencySymbol}
            defaultRateCardId={settings.activeRateCardId}
            onSelectProject={handleProjectSelect}
            userRole={user.role}
            addProject={addProject}
            deleteProject={deleteProject}
            addTemplate={addTemplate}
          />
        );
      case 'project-view':
        return selectedProject ? (
          <ProjectDetails
            project={selectedProject}
            onBack={() => setActiveTab('dashboard')}
            userRole={user.role}
            rateCards={rateCards}
            appSettings={settings}
            updateProject={updateProject}
            onUploadFileToCloud={user.authMode === 'firebase' ? handleUploadFileToCloud : undefined}
          />
        ) : (
          <div className="p-16 text-center">
            <p className="text-slate-400 font-bold uppercase tracking-widest">No project selected</p>
            <button onClick={() => setActiveTab('dashboard')} className="mt-4 text-indigo-600 font-black text-sm">
              Back to Dashboard
            </button>
          </div>
        );
      case 'mentorship':
        return <MentorBot userRole={user.role} projects={projects} activeProject={selectedProject} />;
      case 'settings':
        return (
          <Settings
            settings={settings}
            onUpdateSettings={setSettings}
            rateCards={rateCards}
            onUpdateRateCards={setRateCards}
            user={user}
            subscription={subscription}
            onOpenUpgrade={() => {
              setUpgradeNotice(null);
              setShowUpgradeModal(true);
            }}
            onResetWorkspace={() => {
              setProjects(MOCK_PROJECTS);
              setRateCards(DEFAULT_RATE_CARDS);
              setTemplates(MOCK_TEMPLATES);
              setSubscription(getDefaultSubscription());
            }}
          />
        );
      default:
        return null;
    }
  };

  const nonDemoProjectCount = projects.filter((p) => !p.isDemoData).length;

  const handleSelectPlan = async (planId: PlanTierId, provider: 'razorpay' | 'stripe') => {
    const res = await activatePlanCheckout(user, planId, provider);
    setSubscription(res.subscription);
  };

  return (
    <ErrorBoundary fallbackTitle="Application error">
      <Layout
        activeTab={activeTab}
        onTabChange={setActiveTab}
        user={user}
        subscription={subscription}
        nonDemoProjectCount={nonDemoProjectCount}
        onOpenUpgrade={() => {
          setUpgradeNotice(null);
          setShowUpgradeModal(true);
        }}
        onRoleChange={handleRoleChange}
        onLogout={handleLogout}
      >
        <ErrorBoundary fallbackTitle="Page rendering error">{renderContent()}</ErrorBoundary>
      </Layout>
      <UpgradeModal
        isOpen={showUpgradeModal}
        onClose={() => setShowUpgradeModal(false)}
        subscription={subscription}
        onSelectPlan={handleSelectPlan}
        notice={upgradeNotice}
      />
    </ErrorBoundary>
  );
};

export default App;
