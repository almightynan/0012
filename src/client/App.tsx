import React, { useEffect, useRef, useState } from "react";
import { useAgent } from "agents/react";
import { useAgentChat } from "@cloudflare/ai-chat/react";
import {
  Bot,
  ExternalLink,
  Github,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Send,
  MessageSquare,
  Trash2,
  User,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { v4 as uuidv4 } from "uuid";
import type { SessionMeta } from "./types";

/*
 * session metadata (title, updatedAt) lives in KV so the sidebar survives
 * page reloads. actual messages are stored in the DO's SQLite.
 * all requests include the userId header so the worker scopes KV keys to that user
 */
const fetchSessions = async (userId: string): Promise<SessionMeta[]> => {
  const res = await fetch("/api/sessions", { headers: { "x-user-id": userId } });
  if (!res.ok) return [];
  return res.json();
};

const upsertSession = async (meta: SessionMeta, userId: string) => {
  await fetch(`/api/sessions/${meta.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json", "x-user-id": userId },
    body: JSON.stringify(meta),
  });
};

const deleteSession = async (id: string, userId: string) => {
  await fetch(`/api/sessions/${id}`, { method: "DELETE", headers: { "x-user-id": userId } });
};

// helpers for localStorage session cache
const loadLocalSessions = (): SessionMeta[] => {
  try {
    const raw = localStorage.getItem("sessions");
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const saveLocalSessions = (sessions: SessionMeta[]) => {
  localStorage.setItem("sessions", JSON.stringify(sessions));
};

export default function App() {
  /*
   * userId is a random UUID stored in localStorage, generated once on first visit.
   * we prefix all KV keys and DO instance names with it so sessions are isolated
   * between different browsers/users
   */
  const [userId] = useState<string>(() => {
    const stored = localStorage.getItem("userId");
    if (stored) return stored;
    const id = uuidv4();
    localStorage.setItem("userId", id);
    return id;
  });

  /*
   * sessions are cached in localStorage so the sidebar survives local dev restarts
   * where KV resets. on mount we also fetch from KV and merge, KV wins on conflict
   * since it's the source of truth in production
   */
  const [sessions, setSessions] = useState<SessionMeta[]>(() => {
    const local = loadLocalSessions();
    return local.sort((a: SessionMeta, b: SessionMeta) => b.updatedAt - a.updatedAt);
  });

  // currentId also persisted so we reconnect to the same DO on reload
  const [currentId, setCurrentId] = useState<string>(() => {
    return localStorage.getItem("currentId") || "";
  });

  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [toDelete, setToDelete] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  // keep localStorage in sync whenever sessions change
  useEffect(() => {
    saveLocalSessions(sessions);
  }, [sessions]);

  // persist currentId so we reload the same chat
  useEffect(() => {
    if (currentId) localStorage.setItem("currentId", currentId);
  }, [currentId]);

  // close sidebar on mobile, re-check on resize
  useEffect(() => {
    const check = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      setIsSidebarOpen(!mobile);
    };
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  /*
   * on mount: read local cache first (already in state via useState initializer),
   * then fetch KV and merge. do all the "what session to show" logic in one place
   * after we have both sources, not in two separate setSessions calls
   */
  useEffect(() => {
    const local = loadLocalSessions();

    fetchSessions(userId).then((kvSessions) => {
      // merge KV into local, KV wins on conflict (it's the real source of truth)
      const map = new Map<string, SessionMeta>();
      for (const s of local) map.set(s.id, s);
      for (const s of kvSessions) map.set(s.id, s);

      const merged = Array.from(map.values()).sort(
        (a, b) => b.updatedAt - a.updatedAt
      );

      if (merged.length === 0) {
        // nothing anywhere, make a fresh session
        const id = uuidv4();
        const meta: SessionMeta = { id, title: "New Chat", updatedAt: Date.now() };
        setSessions([meta]);
        setCurrentId(id);
        upsertSession(meta, userId);
        return;
      }

      setSessions(merged);

      // make sure currentId points to something that actually exists
      setCurrentId((cid: string) => {
        if (cid && merged.find((s) => s.id === cid)) return cid;
        return merged[0].id;
      });
    });
  }, [userId]);

  const createSession = () => {
    const id = uuidv4();
    const meta: SessionMeta = { id, title: "New Chat", updatedAt: Date.now() };
    setSessions((prev: SessionMeta[]) => [meta, ...prev]);
    setCurrentId(id);
    upsertSession(meta, userId);
  };

  const renameSession = (id: string, title: string) => {
    const updated = { ...sessions.find((s: SessionMeta) => s.id === id)!, title, updatedAt: Date.now() };
    setSessions((prev: SessionMeta[]) =>
      prev.map((s: SessionMeta) => (s.id === id ? updated : s))
    );
    upsertSession(updated, userId);
  };

  const confirmDelete = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setToDelete(id);
  };

  const executeDelete = () => {
    if (!toDelete) return;
    setSessions((prev: SessionMeta[]) => prev.filter((s: SessionMeta) => s.id !== toDelete));
    deleteSession(toDelete, userId);
    if (currentId === toDelete) {
      const remaining = sessions.filter((s: SessionMeta) => s.id !== toDelete);
      if (remaining.length > 0) setCurrentId(remaining[0].id);
      else createSession();
    }
    setToDelete(null);
  };

  /*
   * useAgent opens a persistent WebSocket to the ChatAgent DO. the name field
   * is the DO instance ID, prefixed with userId so each user gets their own
   * isolated DO per session.
   */
  const agentConn = useAgent({
    agent: "ChatAgent",
    name: currentId ? `${userId}-${currentId}` : "default",
  });

  const { messages, sendMessage, status } = useAgentChat({
    agent: agentConn,
  });

  const isLoading = status === "submitted" || status === "streaming";

  // scroll to bottom on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  const handleSend = () => {
    if (!input.trim() || isLoading || !currentId) return;

    // use first message as session title, capped at 30 chars
    if (messages.length === 0) {
      renameSession(
        currentId,
        input.substring(0, 30) + (input.length > 30 ? "..." : "")
      );
    }

    // AI SDK v6 uses parts instead of a plain content string
    sendMessage({ role: "user", parts: [{ type: "text", text: input }] });
    setInput("");
  };

  const currentSession = sessions.find((s) => s.id === currentId);

  return (
    <div className="flex h-screen bg-white text-black font-sans overflow-hidden">
      {/* dim bg when sidebar open on mobile */}
      {isMobile && isSidebarOpen && (
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-sm z-40"
          onClick={() => setIsSidebarOpen(false)}
        />
      )}

      {/* sidebar: width goes to 0 when closed */}
      <aside
        style={{ width: isSidebarOpen ? (isMobile ? "80%" : 260) : 0, opacity: isSidebarOpen ? 1 : 0 }}
        className={`bg-neutral-50 flex flex-col border-r border-black/10 overflow-hidden transition-all duration-200 ${
          isMobile ? "fixed inset-y-0 left-0 z-50 max-w-[320px] shadow-2xl" : "relative z-10"
        }`}
      >
        <div className="h-14 px-4 border-b border-black/5 flex items-center">
          <button
            onClick={createSession}
            className="font-bold text-2xl tracking-tight font-serif cursor-pointer hover:text-black/70 transition-colors"
          >
            0012
          </button>
        </div>

        <div className="p-3">
          <button
            onClick={createSession}
            className="w-full flex items-center gap-3 px-3 py-3 rounded-lg border border-black/20 hover:bg-black/5 transition-colors text-sm font-medium cursor-pointer"
          >
            <Plus size={16} />
            New Chat
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1 custom-scrollbar">
          <div className="px-3 py-2 text-[11px] font-bold text-black/40 uppercase tracking-wider">
            Recent
          </div>
          {sessions.map((s: SessionMeta) => (
            <button
              key={s.id}
              onClick={() => setCurrentId(s.id)}
              className={`w-full group cursor-pointer flex items-center gap-3 px-3 py-3 rounded-lg transition-all text-sm text-left ${
                currentId === s.id ? "bg-black/5" : "hover:bg-black/5"
              }`}
            >
              <MessageSquare size={16} className="text-black/60 shrink-0" />
              <span className="truncate flex-1">{s.title}</span>
              <Trash2
                size={14}
                className="opacity-0 group-hover:opacity-100 text-black/40 hover:text-red-400 transition-all shrink-0 cursor-pointer"
                onClick={(e) => confirmDelete(s.id, e)}
              />
            </button>
          ))}
        </div>

        <div className="p-3 border-t border-black/10 space-y-1">
          <SidebarLink icon={<Github size={16} />} label="Source Code" />
          <SidebarLink icon={<ExternalLink size={16} />} label="Cloudflare Agents" />
        </div>
      </aside>

      <main className="flex-1 flex flex-col bg-white relative">
        <header className="h-14 flex items-center justify-between px-4 border-b border-black/5 bg-white/80 backdrop-blur-md sticky top-0 z-20">
          <button
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="p-2 hover:bg-black/5 rounded-lg transition-colors text-black/60 cursor-pointer"
          >
            {isSidebarOpen ? <PanelLeftClose size={20} /> : <PanelLeftOpen size={20} />}
          </button>
          <div className="text-sm font-medium text-black/80">
            {currentSession?.title || "0012"}
          </div>
          <div className="w-10" />
        </header>

        <div ref={scrollRef} className="flex-1 overflow-y-auto custom-scrollbar">
          <div className="max-w-4xl mx-auto px-4 py-8 space-y-10">
            {messages.length === 0 && (
              <div className="h-[60vh] flex flex-col items-center justify-center text-center space-y-6">
                <div className="w-16 h-16 bg-black/5 rounded-2xl flex items-center justify-center border border-black/10">
                  <Bot size={32} className="text-black/80" />
                </div>
                <div>
                  <h1 className="text-2xl font-semibold text-black/90 mb-2">
                    How can I help you today?
                  </h1>
                  <p className="text-black/40 max-w-md mx-auto">
                    0012 is powered by Cloudflare Workers AI and Llama 3.3. Ask me anything.
                  </p>
                </div>
              </div>
            )}

            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex gap-4 md:gap-6 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`flex items-start gap-4 max-w-[95%] md:max-w-[90%] ${
                    msg.role === "user" ? "flex-row-reverse" : ""
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-full shrink-0 flex items-center justify-center border ${
                      msg.role === "user"
                        ? "bg-black/5 border-black/10 text-black/60"
                        : "bg-white border-black/10 text-black"
                    }`}
                  >
                    {msg.role === "user" ? <User size={16} /> : <Bot size={16} />}
                  </div>
                  <div
                    className={`prose max-w-none text-[15px] leading-relaxed ${
                      msg.role === "user" ? "bg-neutral-100 px-4 py-2 rounded-2xl" : "-mt-1"
                    }`}
                  >
                    {/* filter for text parts only, AI SDK v6 thing */}
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                      {msg.parts
                        ?.filter((p) => p.type === "text")
                        .map((p) => (p as { type: "text"; text: string }).text)
                        .join("") ?? ""}
                    </ReactMarkdown>
                  </div>
                </div>
              </div>
            ))}

            {/* bouncing dots while waiting */}
            {isLoading && (
              <div className="flex gap-4 md:gap-6">
                <div className="w-8 h-8 rounded-full bg-white border border-black/10 shrink-0 flex items-center justify-center text-black">
                  <Bot size={16} />
                </div>
                <div className="flex items-center gap-1 py-1 px-1">
                  {[0, 150, 300].map((delay) => (
                    <div
                      key={delay}
                      className="w-1.5 h-1.5 bg-black/40 rounded-full animate-bounce"
                      style={{ animationDelay: `${delay}ms` }}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="p-4 md:p-6 bg-gradient-to-t from-white via-white to-transparent">
          <div className="max-w-4xl mx-auto relative">
            <div className="relative flex items-end bg-white border border-black/10 rounded-2xl focus-within:border-black/20 transition-all shadow-xl">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="Message 0012..."
                rows={1}
                className="w-full bg-transparent border-none focus:ring-0 py-3 md:py-4 pl-4 md:pl-5 pr-12 md:pr-14 resize-none max-h-60 custom-scrollbar text-[15px] outline-none"
                onInput={(e) => {
                  // auto-grow textarea
                  const t = e.target as HTMLTextAreaElement;
                  t.style.height = "auto";
                  t.style.height = `${t.scrollHeight}px`;
                }}
              />
              <button
                onClick={handleSend}
                disabled={!input.trim() || isLoading}
                className="absolute right-2 bottom-2 w-10 h-10 bg-black text-white rounded-xl flex items-center justify-center hover:bg-neutral-800 disabled:bg-black/5 disabled:text-black/20 transition-all cursor-pointer"
              >
                <Send size={18} />
              </button>
            </div>
            <p className="mt-3 text-[11px] text-center text-black/30">
              {/* do ppl really care if ai makes mistakes? */}
              0012 can make mistakes. Check important info. Powered by Cloudflare Workers AI.
            </p>
          </div>
        </div>
      </main>

      {toDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/20 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl overflow-hidden max-w-sm w-full border border-black/10">
            <div className="p-6">
              <h3 className="text-lg font-bold mb-2">Delete Chat</h3>
              <p className="text-sm text-black/60">Are you sure? This cannot be undone.</p>
            </div>
            <div className="px-6 py-4 bg-neutral-50 border-t border-black/5 flex justify-end gap-3">
              <button
                onClick={() => setToDelete(null)}
                className="px-4 py-2 text-sm font-medium rounded-lg hover:bg-black/5 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={executeDelete}
                className="px-4 py-2 text-sm font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SidebarLink({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <button className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-black/60 hover:text-black hover:bg-black/5 transition-all text-sm cursor-pointer">
      {icon}
      <span>{label}</span>
    </button>
  );
}
