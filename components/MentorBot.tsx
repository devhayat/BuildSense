import React, { useState, useRef, useEffect } from 'react';
import { UserRole, ChatMessage, Project } from '../types';
import { Send, User, Bot, Loader2, Sparkles, Mic, MicOff, AlertTriangle } from 'lucide-react';
import { geminiService } from '../services/gemini';

interface MentorBotProps {
  userRole: UserRole;
  projects: Project[];
  activeProject?: Project | null;
}

type PersonaType = 'Senior Site Engineer' | 'Quantity Surveyor' | 'Consultant';

export const MentorBot: React.FC<MentorBotProps> = ({ userRole, projects, activeProject }) => {
  const [persona, setPersona] = useState<PersonaType>('Senior Site Engineer');
  const [contextProjectId, setContextProjectId] = useState<string>(
    activeProject?.id || projects[0]?.id || '',
  );
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      content: `Hello! I'm your BuildSense ${persona}. Select any project above and ask me to explain BOQ quantities, rebar detailing, or design risks.`,
      timestamp: new Date(),
      persona: 'Senior Site Engineer',
    },
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (activeProject?.id) setContextProjectId(activeProject.id);
  }, [activeProject?.id]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const selectedProject = projects.find((p) => p.id === contextProjectId);

  const buildProjectContext = () => {
    if (!selectedProject) return undefined;
    return {
      name: selectedProject.name,
      location: selectedProject.location,
      buildingType: selectedProject.buildingType,
      floors: selectedProject.floors,
      floorHeight: selectedProject.floorHeight ?? 3.0,
      analysisMode: selectedProject.analysisMode,
      currencySymbol: selectedProject.currencySymbol || '₹',
      boqSummary: (selectedProject.boq || []).map((b) => ({
        category: b.category,
        quantity: b.quantity,
        unit: b.unit,
        rate: b.rate,
        total: b.total,
        dataSource: b.dataSource,
        reasoning: b.reasoning,
      })),
      errors: (selectedProject.errors || []).map((e) => ({
        severity: e.severity,
        location: e.location,
        issue: e.issue,
      })),
    };
  };

  const handleSend = async () => {
    if (!input.trim() || isLoading) return;

    const userMsg: ChatMessage = { role: 'user', content: input.trim(), timestamp: new Date() };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setInput('');
    setIsLoading(true);
    setErrorMsg(null);

    try {
      const response = await geminiService.getMentorResponse(
        nextHistory,
        `${persona} advising a ${userRole}`,
        buildProjectContext(),
      );
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: response, timestamp: new Date(), persona },
      ]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Failed to reach AI backend';
      setErrorMsg(msg);
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: `Could not reach AI Mentor backend (${msg}). Ensure the backend server is running with GEMINI_API_KEY configured.`,
          timestamp: new Date(),
          persona,
          error: true,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleVoiceInput = () => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setErrorMsg('Voice dictation is not supported in this browser.');
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    setIsListening(true);
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      if (transcript) setInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
    };
    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);
    recognition.start();
  };

  return (
    <div className="max-w-4xl mx-auto h-[calc(100vh-110px)] flex flex-col p-6 lg:p-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shadow-lg">
            <Bot size={26} />
          </div>
          <div>
            <h3 className="text-xl font-black text-slate-900">BuildSense Engineering Mentor</h3>
            <p className="text-xs font-bold text-slate-500">
              Grounded in your uploaded CAD BOQ & structural audit findings
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {projects.length > 0 && (
            <select
              value={contextProjectId}
              onChange={(e) => setContextProjectId(e.target.value)}
              className="bg-white border border-slate-200 text-xs font-bold px-3 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              <option value="">No project context</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  Project: {p.name}
                </option>
              ))}
            </select>
          )}
          <select
            value={persona}
            onChange={(e) => setPersona(e.target.value as PersonaType)}
            className="bg-white border border-slate-200 text-xs font-bold px-3 py-2 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            <option value="Senior Site Engineer">Senior Site Engineer</option>
            <option value="Quantity Surveyor">Quantity Surveyor</option>
            <option value="Consultant">Consultant</option>
          </select>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 flex items-center gap-2 shrink-0">
          <AlertTriangle size={14} />
          <span>{errorMsg}</span>
        </div>
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto space-y-5 pr-2">
        {messages.map((msg, i) => (
          <div key={i} className={`flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : ''}`}>
            <div
              className={`shrink-0 w-8 h-8 rounded-xl flex items-center justify-center ${
                msg.role === 'user' ? 'bg-slate-200 text-slate-600' : 'bg-indigo-100 text-indigo-600'
              }`}
            >
              {msg.role === 'user' ? <User size={16} /> : <Sparkles size={16} />}
            </div>
            <div className={`max-w-[82%] space-y-1.5 ${msg.role === 'user' ? 'text-right' : ''}`}>
              {msg.persona && (
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{msg.persona}</p>
              )}
              <div
                className={`p-4 rounded-2xl text-sm font-medium leading-relaxed shadow-sm border whitespace-pre-wrap ${
                  msg.role === 'user'
                    ? 'bg-indigo-600 text-white border-indigo-500 rounded-tr-none'
                    : msg.error
                      ? 'bg-red-50 text-red-700 border-red-200 rounded-tl-none'
                      : 'bg-white text-slate-700 border-slate-200 rounded-tl-none'
                }`}
              >
                {msg.content}
              </div>
              <p className="text-[10px] text-slate-400 font-medium">
                {msg.timestamp.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-600 flex items-center justify-center">
              <Loader2 className="animate-spin" size={16} />
            </div>
            <div className="p-4 rounded-2xl bg-white border border-slate-200 text-xs text-slate-500 font-medium">
              Reviewing project quantities & standards...
            </div>
          </div>
        )}
      </div>

      <div className="shrink-0 pt-3 border-t border-slate-200">
        <div className="relative">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleSend()}
            placeholder="Ask about BOQ calculations, BBS steel weight, IS 456 checks..."
            className="w-full bg-white border border-slate-200 rounded-2xl py-4 pl-5 pr-28 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-medium text-sm text-slate-800 shadow-sm"
          />
          <div className="absolute right-2.5 top-2.5 bottom-2.5 flex items-center gap-1.5">
            <button
              onClick={handleVoiceInput}
              title="Voice input"
              className={`p-2 rounded-xl transition-colors ${
                isListening ? 'bg-red-100 text-red-600' : 'text-slate-400 hover:text-indigo-600'
              }`}
            >
              {isListening ? <MicOff size={18} /> : <Mic size={18} />}
            </button>
            <button
              onClick={handleSend}
              disabled={!input.trim() || isLoading}
              className="bg-indigo-600 text-white p-2.5 rounded-xl hover:bg-indigo-700 transition-all disabled:opacity-50"
            >
              <Send size={18} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
