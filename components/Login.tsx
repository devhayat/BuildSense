import React, { useState } from 'react';
import { HardHat, Lock, Mail, ArrowRight, ShieldCheck, Cloud, Database, User } from 'lucide-react';
import { AuthUser, UserRole } from '../types';
import { isFirebaseConfigured } from '../services/firebase';
import { enterLocalWorkspace, registerEmail, signInEmail, signInGoogle } from '../services/auth';

interface LoginProps {
  onLogin: (user: AuthUser) => void;
}

export const Login: React.FC<LoginProps> = ({ onLogin }) => {
  const firebaseEnabled = isFirebaseConfigured();
  const [mode, setMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('Civil Engineer');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const handleFirebaseSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    try {
      const user =
        mode === 'register'
          ? await registerEmail(email, password, displayName, role)
          : await signInEmail(email, password);
      onLogin(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setIsLoading(true);
    setError('');
    try {
      const user = await signInGoogle(role);
      onLogin(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed');
    } finally {
      setIsLoading(false);
    }
  };

  const handleLocalEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const user = enterLocalWorkspace(displayName || 'Lead Engineer', role);
    onLogin(user);
  };

  return (
    <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6 relative overflow-hidden">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 bg-white rounded-[2.5rem] shadow-2xl overflow-hidden relative z-10">
        {/* Left Branding Panel */}
        <div className="hidden lg:flex flex-col justify-between p-12 bg-slate-950 text-white">
          <div>
            <div className="w-14 h-14 bg-indigo-600 rounded-2xl flex items-center justify-center shadow-xl mb-8">
              <HardHat size={28} />
            </div>
            <h1 className="text-4xl font-black tracking-tighter leading-tight mb-4">
              BuildSense <span className="text-indigo-400">AI</span>
            </h1>
            <p className="text-slate-400 text-base font-medium leading-relaxed">
              Deterministic CAD quantity takeoff paired with Gemini layer semantics, interactive geometry audit, and Firebase cloud persistence.
            </p>
          </div>

          <div className="space-y-4">
            <div className="flex items-center gap-4 p-4 bg-white/5 rounded-2xl border border-white/10">
              <div className="p-2.5 bg-emerald-500/20 text-emerald-400 rounded-xl">
                {firebaseEnabled ? <Cloud size={22} /> : <Database size={22} />}
              </div>
              <div>
                <p className="text-xs font-black uppercase tracking-wider text-slate-200">
                  {firebaseEnabled ? 'Firebase Auth & Firestore Active' : 'Local IndexedDB Workspace Mode'}
                </p>
                <p className="text-[11px] text-slate-400">
                  {firebaseEnabled
                    ? 'Cloud sync & Firebase Storage ready'
                    : 'Add VITE_FIREBASE_* keys in .env.local for multi-device cloud sync'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-slate-500">
              <ShieldCheck size={14} /> Auditable Math • Zero Black-Box Guessing
            </div>
          </div>
        </div>

        {/* Right Auth Panel */}
        <div className="p-10 lg:p-14 flex flex-col justify-center bg-white space-y-6">
          <div>
            <h2 className="text-2xl font-black text-slate-900 tracking-tight">
              {firebaseEnabled
                ? mode === 'signin'
                  ? 'Sign in to BuildSense'
                  : 'Create Engineering Account'
                : 'Open Local CAD Workspace'}
            </h2>
            <p className="text-xs text-slate-500 mt-1 font-medium">
              {firebaseEnabled
                ? 'Authenticated via Firebase Auth & Cloud Firestore.'
                : 'Firebase env vars are not configured yet — work locally with full CAD & BOQ engine.'}
            </p>
          </div>

          {error && (
            <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl text-red-600 text-xs font-bold">
              {error}
            </div>
          )}

          {firebaseEnabled ? (
            <form onSubmit={handleFirebaseSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Full Name</label>
                  <div className="relative mt-1">
                    <User size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Aarav Mehta"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl py-3 pl-11 pr-4 font-bold text-sm"
                      required
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Work Email</label>
                <div className="relative mt-1">
                  <Mail size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl py-3 pl-11 pr-4 font-bold text-sm"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Password</label>
                <div className="relative mt-1">
                  <Lock size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl py-3 pl-11 pr-4 font-bold text-sm"
                    required
                  />
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Role</label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl py-3 px-4 font-bold text-sm"
                  >
                    <option value="Civil Engineer">Civil Engineer</option>
                    <option value="Contractor">Contractor</option>
                    <option value="Student">Student</option>
                  </select>
                </div>
              )}

              <button
                type="submit"
                disabled={isLoading}
                className="w-full bg-slate-900 hover:bg-indigo-600 text-white py-3.5 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-colors"
              >
                {isLoading ? 'Authenticating...' : mode === 'signin' ? 'Sign In' : 'Create Account'}
                <ArrowRight size={15} />
              </button>

              <button
                type="button"
                onClick={handleGoogleLogin}
                disabled={isLoading}
                className="w-full bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 py-3 rounded-xl font-bold text-xs"
              >
                Continue with Google
              </button>

              <p className="text-center text-xs text-slate-500">
                {mode === 'signin' ? "Don't have an account? " : 'Already registered? '}
                <button
                  type="button"
                  onClick={() => setMode(mode === 'signin' ? 'register' : 'signin')}
                  className="text-indigo-600 font-bold hover:underline"
                >
                  {mode === 'signin' ? 'Register' : 'Sign In'}
                </button>
              </p>
            </form>
          ) : (
            <form onSubmit={handleLocalEntry} className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Your Name</label>
                <div className="relative mt-1">
                  <User size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Lead Structural Engineer"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl py-3 pl-11 pr-4 font-bold text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Primary Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as UserRole)}
                  className="mt-1 w-full bg-slate-50 border border-slate-200 rounded-xl py-3 px-4 font-bold text-sm"
                >
                  <option value="Civil Engineer">Civil Engineer</option>
                  <option value="Contractor">Contractor</option>
                  <option value="Student">Student</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full bg-slate-900 hover:bg-indigo-600 text-white py-4 rounded-xl font-black text-xs uppercase tracking-widest flex items-center justify-center gap-2 transition-colors"
              >
                Launch CAD Workspace <ArrowRight size={15} />
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
