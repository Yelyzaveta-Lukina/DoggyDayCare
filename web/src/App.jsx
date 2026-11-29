import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import data from "./generated/agents.json";
import { getStatus, postJson, streamCall, STOP_NOTES } from "./api.js";

const AGENTS = data.agents;
const BY_ID = Object.fromEntries(AGENTS.map((a) => [a.id, a]));
const TEAM = "__team__";
const STORE_KEY = "ddc-conversations-v1";
const PW_KEY = "ddc-app-password";

const MODEL_LABEL = { opus: "Opus", sonnet: "Sonnet", haiku: "Haiku", inherit: "Opus" };

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable: conversations just won't persist */
    }
  },
};

let idCounter = 0;
const newId = () => `${Date.now().toString(36)}-${(idCounter++).toString(36)}`;

function initials(name) {
  return name.replace(/[^A-Za-zÀ-ÿ]/g, "").slice(0, 1).toUpperCase() || "?";
}

function Avatar({ agent, team, size = 36 }) {
  const color = team ? "team" : agent?.color || "gray";
  return (
    <span className={`avatar c-${color}`} style={{ width: size, height: size, fontSize: size * 0.42 }} aria-hidden="true">
      {team ? "★" : initials(agent.name)}
    </span>
  );
}

function ModelBadge({ model }) {
  return <span className={`badge m-${model}`}>{MODEL_LABEL[model] || model}</span>;
}

function Markdown({ text }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  );
}

// ---------- sidebar ----------
function Sidebar({ selected, onSelect, open, onClose }) {
  const [q, setQ] = useState("");
  const match = (a) => !q || `${a.name} ${a.title} ${a.id} ${a.voice}`.toLowerCase().includes(q.toLowerCase());
  const experts = AGENTS.filter((a) => a.kind === "expert" && match(a));
  const teamAgents = AGENTS.filter((a) => a.kind !== "expert" && match(a));

  const item = (a) => (
    <button key={a.id} className={`agent ${selected === a.id ? "active" : ""}`} onClick={() => onSelect(a.id)}>
      <Avatar agent={a} />
      <span className="agent-text">
        <span className="agent-top">
          <span className="agent-name">{a.name}</span>
          <ModelBadge model={a.model} />
        </span>
        <span className="agent-title">{a.title}</span>
        <span className="agent-voice">{a.voice}</span>
      </span>
    </button>
  );

  return (
    <>
      <div className={`scrim ${open ? "show" : ""}`} onClick={onClose} />
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <div className="brand">
          <span className="brand-mark">🐾</span>
          <div>
            <div className="brand-name">DoggyDayCare experts</div>
            <div className="brand-sub">Miami doggy day care advisory team</div>
          </div>
        </div>

        <button className={`team-btn ${selected === TEAM ? "active" : ""}`} onClick={() => onSelect(TEAM)}>
          <Avatar team />
          <span className="agent-text">
            <span className="agent-name">Ask the whole team</span>
            <span className="agent-title">Marisol picks the experts, runs them and merges one answer</span>
          </span>
        </button>

        <input className="search" placeholder="Search experts…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search experts" />

        <div className="group-label">Experts ({experts.length})</div>
        <div className="agent-list">{experts.map(item)}</div>
        {teamAgents.length > 0 && <div className="group-label">Team agents</div>}
        <div className="agent-list">{teamAgents.map(item)}</div>
        <div className="sidebar-foot">Built from the repo on {new Date(data.builtAt).toLocaleDateString()}</div>
      </aside>
    </>
  );
}

// ---------- chat pieces ----------
function AgentHeader({ agent, onMenu, onClear, canClear }) {
  const [more, setMore] = useState(false);
  return (
    <header className="chat-head">
      <button className="icon-btn menu" onClick={onMenu} aria-label="Show experts">☰</button>
      {agent ? <Avatar agent={agent} size={40} /> : <Avatar team size={40} />}
      <div className="head-text">
        <div className="head-name">
          {agent ? (
            <>
              {agent.name} <span className="head-id">{agent.id}</span> <ModelBadge model={agent.model} />
            </>
          ) : (
            <>Whole team <span className="head-id">via Marisol (expert-orchestrator)</span> <ModelBadge model="opus" /></>
          )}
        </div>
        <div className="head-title">{agent ? agent.title : "Routes your question to the right experts and merges their answers"}</div>
        {agent && (
          <button className="link" onClick={() => setMore((m) => !m)}>
            {more ? "Hide details" : "Personality, skills & knowledge"}
          </button>
        )}
        {agent && more && (
          <div className="details">
            <p><b>Voice:</b> {agent.voice}</p>
            <p><b>Working style:</b> {agent.style}</p>
            <p><b>Use for:</b> {agent.description}</p>
            <p><b>Skills ({agent.skills.length}):</b> {agent.skills.join(", ")}</p>
            <p>
              <b>Knowledge folder:</b> <code>knowledge/{agent.id}/</code> —{" "}
              {agent.knowledgeFiles.length ? agent.knowledgeFiles.join(", ") : "no documents yet"}
            </p>
            <p><b>Research files:</b> {agent.docs.join(", ")}</p>
          </div>
        )}
      </div>
      {canClear && (
        <button className="ghost" onClick={onClear} title="Clear this conversation">Clear</button>
      )}
    </header>
  );
}

function StatusDot({ status }) {
  return <span className={`dot s-${status}`} aria-label={status} />;
}

function TeamProgress({ team }) {
  const [openId, setOpenId] = useState(null);
  return (
    <div className="team-progress">
      <div className="phase">
        {team.phase === "routing" && <><span className="spinner" /> Marisol is choosing the experts…</>}
        {team.phase === "experts" && <><span className="spinner" /> The experts are working…</>}
        {team.phase === "merging" && <><span className="spinner" /> Marisol is merging the answers…</>}
        {team.phase === "done" && <>Experts consulted</>}
        {team.phase === "error" && <>Team run stopped</>}
      </div>
      {team.framing && <p className="framing"><b>Framing:</b> {team.framing}</p>}
      <div className="members">
        {team.experts.map((e) => {
          const a = BY_ID[e.agent];
          return (
            <div key={e.agent} className="member">
              <button className="member-head" onClick={() => setOpenId(openId === e.agent ? null : e.agent)}>
                <StatusDot status={e.status} />
                <Avatar agent={a} size={24} />
                <span className="member-name">{a.name}</span>
                <span className="member-role">{a.title}</span>
                {e.wave === 2 && <span className="wave">after wave 1</span>}
                <span className="chev">{openId === e.agent ? "▾" : "▸"}</span>
              </button>
              {openId === e.agent && (
                <div className="member-body">
                  <p className="subq"><b>Brief:</b> {e.sub_question}</p>
                  {e.text ? <Markdown text={e.text} /> : <p className="muted">{e.status === "waiting" ? "Waiting…" : "Thinking…"}</p>}
                  {e.note && <p className="note">{e.note}</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Message({ msg }) {
  if (msg.role === "user") {
    return (
      <div className="msg user">
        <div className="bubble">{msg.content}</div>
      </div>
    );
  }
  const agent = BY_ID[msg.agent];
  return (
    <div className="msg assistant">
      {agent ? <Avatar agent={agent} size={30} /> : <Avatar team size={30} />}
      <div className="bubble">
        {msg.team && <TeamProgress team={msg.team} />}
        {msg.content ? <Markdown text={msg.content} /> : msg.status === "streaming" && !msg.team ? <p className="muted"><span className="spinner" /> Thinking…</p> : null}
        {msg.error && <p className="error">{msg.error}</p>}
        {msg.note && <p className="note">{msg.note}</p>}
      </div>
    </div>
  );
}

const SUGGESTIONS = {
  [TEAM]: [
    "Should we open in Wynwood or Doral? Consider demand, zoning, build-out cost and break-even.",
    "What must be in place before opening so a dog fight or disease outbreak doesn't sink us?",
    "Should we offer overnight boarding from day one?",
  ],
  default: ["What should I know from you before we pick a site?", "What are the top three risks in your area, and how do we reduce them?"],
  "real-estate-site-advisor": ["Review the Wynwood landlord offer in your knowledge folder. Should we sign?", "What should our LOI ask for?"],
  "financial-modeler": ["What is break-even at $45/day?", "Show a 36-month cash-flow summary for the baseline site."],
};

function EmptyState({ agent, onPick }) {
  const list = SUGGESTIONS[agent?.id ?? TEAM] || SUGGESTIONS.default;
  return (
    <div className="empty">
      {agent ? <Avatar agent={agent} size={64} /> : <Avatar team size={64} />}
      <h2>{agent ? `Ask ${agent.name}` : "Ask the whole team"}</h2>
      <p className="muted">{agent ? agent.style : "Marisol frames the decision, briefs the experts in parallel (and in sequence where one needs another's answer), cross-checks them and writes one combined answer."}</p>
      <div className="suggestions">
        {list.map((s) => (
          <button key={s} onClick={() => onPick(s)}>{s}</button>
        ))}
      </div>
    </div>
  );
}

function PasswordGate({ onSubmit, error }) {
  const [pw, setPw] = useState("");
  return (
    <form className="gate" onSubmit={(e) => { e.preventDefault(); onSubmit(pw); }}>
      <h2>🐾 DoggyDayCare experts</h2>
      <p className="muted">This site is protected. Enter the app password set in Netlify (APP_PASSWORD).</p>
      <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="App password" autoFocus />
      {error && <p className="error">{error}</p>}
      <button className="primary" type="submit">Continue</button>
    </form>
  );
}

// ---------- app ----------
export default function App() {
  const [selected, setSelected] = useState(() => store.get("ddc-selected", TEAM));
  const [convos, setConvos] = useState(() => store.get(STORE_KEY, {}));
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [status, setStatus] = useState(null);
  const [password, setPassword] = useState(() => store.get(PW_KEY, ""));
  const [gateError, setGateError] = useState("");
  const abortRef = useRef(null);
  const listRef = useRef(null);

  const agent = selected === TEAM ? null : BY_ID[selected] || null;
  const messages = convos[selected] || [];

  useEffect(() => { getStatus().then(setStatus); }, []);
  useEffect(() => { store.set("ddc-selected", selected); }, [selected]);
  useEffect(() => { if (!busy) store.set(STORE_KEY, convos); }, [convos, busy]);
  useEffect(() => {
    const el = listRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight;
  }, [convos, selected]);

  const patch = useCallback((key, id, fn) => {
    setConvos((c) => ({ ...c, [key]: (c[key] || []).map((m) => (m.id === id ? fn(m) : m)) }));
  }, []);

  const handleAuthError = (res) => {
    if (res.status === 401) {
      setPassword("");
      store.set(PW_KEY, "");
      setGateError(res.error);
      return true;
    }
    return false;
  };

  async function runExpert(key, history, replyId, signal) {
    const res = await streamCall(
      { mode: "expert", agent: key, messages: history.map(({ role, content }) => ({ role, content })) },
      { signal, password, onText: (_, full) => patch(key, replyId, (m) => ({ ...m, content: full })) },
    );
    if (handleAuthError(res)) return;
    patch(key, replyId, (m) => ({ ...m, content: res.text, status: res.error ? "error" : "done", error: res.error, note: STOP_NOTES[res.stop] }));
  }

  async function runTeam(history, replyId, signal) {
    const setTeam = (fn) => patch(TEAM, replyId, (m) => ({ ...m, team: fn(m.team) }));
    const plain = history.map(({ role, content }) => ({ role, content }));
    const question = plain.at(-1).content;
    const context = plain.slice(-5, -1).map((m) => `${m.role === "user" ? "User" : "Marisol"}: ${m.content}`).join("\n\n").slice(-12000);

    const plan = await postJson({ mode: "route", messages: plain }, { signal, password });
    if (plan.aborted) return patch(TEAM, replyId, (m) => ({ ...m, status: "done", note: STOP_NOTES.aborted, team: { ...m.team, phase: "error" } }));
    if (plan.error) {
      if (handleAuthError(plan)) return;
      return patch(TEAM, replyId, (m) => ({ ...m, status: "error", error: plan.error, team: { ...m.team, phase: "error" } }));
    }

    const experts = plan.experts.map((e) => ({ ...e, status: "waiting", text: "" }));
    setTeam((t) => ({ ...t, phase: "experts", framing: plan.framing, experts }));

    const outputs = {};
    const runMember = async (e, earlier) => {
      setTeam((t) => ({ ...t, experts: t.experts.map((x) => (x.agent === e.agent ? { ...x, status: "running" } : x)) }));
      const res = await streamCall(
        { mode: "member", agent: e.agent, question, subQuestion: e.sub_question, framing: plan.framing, context, earlier },
        {
          signal,
          password,
          onText: (_, full) => setTeam((t) => ({ ...t, experts: t.experts.map((x) => (x.agent === e.agent ? { ...x, text: full } : x)) })),
        },
      );
      outputs[e.agent] = { agent: e.agent, name: BY_ID[e.agent].name, text: res.text };
      setTeam((t) => ({
        ...t,
        experts: t.experts.map((x) => x.agent === e.agent
          ? { ...x, text: res.text, status: res.error ? "error" : res.stop === "end_turn" ? "done" : "partial", note: res.error || STOP_NOTES[res.stop] }
          : x),
      }));
    };

    const wave1 = experts.filter((e) => e.wave !== 2);
    const wave2 = experts.filter((e) => e.wave === 2);
    await Promise.all(wave1.map((e) => runMember(e, [])));
    if (signal.aborted) return patch(TEAM, replyId, (m) => ({ ...m, status: "done", note: STOP_NOTES.aborted, team: { ...m.team, phase: "error" } }));
    if (wave2.length) {
      const earlier = wave1.map((e) => outputs[e.agent]).filter((o) => o?.text);
      await Promise.all(wave2.map((e) => runMember(e, earlier)));
    }
    if (signal.aborted) return patch(TEAM, replyId, (m) => ({ ...m, status: "done", note: STOP_NOTES.aborted, team: { ...m.team, phase: "error" } }));

    setTeam((t) => ({ ...t, phase: "merging" }));
    const res = await streamCall(
      { mode: "merge", messages: plain, framing: plan.framing, outputs: experts.map((e) => outputs[e.agent] || { agent: e.agent, name: BY_ID[e.agent].name, text: "" }) },
      { signal, password, onText: (_, full) => patch(TEAM, replyId, (m) => ({ ...m, content: full })) },
    );
    patch(TEAM, replyId, (m) => ({
      ...m,
      content: res.text,
      status: res.error ? "error" : "done",
      error: res.error,
      note: STOP_NOTES[res.stop],
      team: { ...m.team, phase: res.error ? "error" : "done" },
    }));
  }

  async function send(text) {
    const content = (text ?? input).trim();
    if (!content || busy) return;
    const key = selected;
    const userMsg = { id: newId(), role: "user", content };
    const reply = {
      id: newId(),
      role: "assistant",
      agent: key === TEAM ? null : key,
      content: "",
      status: "streaming",
      ...(key === TEAM ? { team: { phase: "routing", experts: [], framing: "" } } : {}),
    };
    // Only finished, error-free turns go back to the API as history.
    const history = [...(convos[key] || []).filter((m) => m.content && !m.error), userMsg];
    setConvos((c) => ({ ...c, [key]: [...(c[key] || []), userMsg, reply] }));
    setInput("");
    setBusy(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      if (key === TEAM) await runTeam(history, reply.id, ctrl.signal);
      else await runExpert(key, history, reply.id, ctrl.signal);
    } catch (err) {
      patch(key, reply.id, (m) => ({ ...m, status: "error", error: err.message }));
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  }

  const select = (id) => {
    if (busy) return;
    setSelected(id);
    setMenuOpen(false);
  };

  const needsGate = status?.needsPassword && !password;
  const banner = useMemo(() => {
    if (!status) return null;
    if (status.ok === false) return "Can't reach the chat function. Locally, run `netlify dev` instead of `npm run dev`. On Netlify, check the Functions tab.";
    if (!status.hasKey) return "ANTHROPIC_API_KEY is not set on Netlify. Add it under Site configuration → Environment variables, then redeploy.";
    return null;
  }, [status]);

  if (needsGate) {
    return (
      <PasswordGate
        error={gateError}
        onSubmit={(pw) => { setPassword(pw); store.set(PW_KEY, pw); setGateError(""); }}
      />
    );
  }

  return (
    <div className="app">
      <Sidebar selected={selected} onSelect={select} open={menuOpen} onClose={() => setMenuOpen(false)} />
      <main className="chat">
        <AgentHeader
          agent={agent}
          onMenu={() => setMenuOpen(true)}
          canClear={messages.length > 0 && !busy}
          onClear={() => setConvos((c) => ({ ...c, [selected]: [] }))}
        />
        {banner && <div className="banner">{banner}</div>}
        <div className="messages" ref={listRef}>
          {messages.length === 0 ? <EmptyState agent={agent} onPick={(s) => send(s)} /> : messages.map((m) => <Message key={m.id} msg={m} />)}
        </div>
        <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={agent ? `Message ${agent.name} (${agent.id})…` : "Ask the whole team…"}
            rows={2}
          />
          {busy ? (
            <button type="button" className="primary stop" onClick={() => abortRef.current?.abort()}>Stop</button>
          ) : (
            <button type="submit" className="primary" disabled={!input.trim()}>Send</button>
          )}
        </form>
        <p className="disclaimer">Legal, tax, insurance and veterinary answers are research support, not professional advice. A Florida-licensed professional must confirm them before money is committed.</p>
      </main>
    </div>
  );
}
