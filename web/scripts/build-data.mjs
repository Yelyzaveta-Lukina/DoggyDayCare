// Build-time step: reads the expert team from this repository and writes two files.
//
//   web/src/generated/agents.json   -> public metadata for the browser (names, roles, models,
//                                      personas, knowledge file NAMES). No prompts, no documents.
//   web/server-data/agents.mjs      -> everything the Netlify Function needs to run an agent:
//                                      full system prompts with skills, knowledge folder contents
//                                      and research files. Bundled into the function only, so
//                                      client documents never reach the browser.
//
// Sources (relative to the repo root):
//   .claude/agents/*.md          agent definitions (frontmatter + instructions)
//   .claude/skills/*/SKILL.md    skills preloaded through each agent's `skills:` list
//   knowledge/<agent>/**         each agent's private knowledge folder
//   docs/*.md                    shared research pack
//   CLAUDE.md                    team conventions and shared baseline numbers

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";

const here = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.resolve(here, "..");
const ROOT = path.resolve(WEB, "..");

const read = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const exists = (p) => fs.existsSync(p);

function splitFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: text };
  return { data: YAML.parse(m[1]) ?? {}, body: m[2].trim() };
}

const TEXT_EXT = new Set([".md", ".txt", ".csv", ".json", ".yaml", ".yml", ".tsv"]);
const MAX_DOC_CHARS = 60_000; // per knowledge file; larger files are truncated with a note

function listFiles(dir) {
  if (!exists(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out.sort();
}

// ---------- research pack ----------
const docsDir = path.join(ROOT, "docs");
const docs = {};
for (const f of fs.readdirSync(docsDir).filter((f) => f.endsWith(".md")).sort()) {
  docs[`docs/${f}`] = read(path.join(docsDir, f));
}
const topicDocs = Object.keys(docs).filter((k) => /^docs\/\d\d-/.test(k));
const claudeMd = exists(path.join(ROOT, "CLAUDE.md")) ? read(path.join(ROOT, "CLAUDE.md")) : "";

// ---------- skills ----------
const skills = {};
for (const dir of fs.readdirSync(path.join(ROOT, ".claude/skills"))) {
  const p = path.join(ROOT, ".claude/skills", dir, "SKILL.md");
  if (!exists(p)) continue;
  const { data, body } = splitFrontmatter(read(p));
  skills[data.name || dir] = { description: data.description || "", body };
}

// ---------- personas from the agent body ----------
function persona(body) {
  const name = body.match(/Your name is \*\*([^*]+)\*\*/)?.[1] ?? null;
  const voice = body.match(/\*\*Voice:\*\*\s*(.+)/)?.[1]?.trim() ?? "";
  const style = body.match(/\*\*Working style:\*\*\s*(.+)/)?.[1]?.trim() ?? "";
  return { name, voice, style };
}

function roleTitle(id, description, body) {
  const fromBody = body.match(/You are the \*\*([^*]+)\*\*/)?.[1];
  if (fromBody) return fromBody;
  return description.split(/ for the | for a /)[0].trim() || id;
}

// ---------- the web-app context every agent gets ----------
const WEB_CONTEXT = `# Where you are running
You are answering inside the team's **web chat app**, not inside Claude Code. In this app:
- You have **no tools**. You cannot read files, glob, grep, search or fetch the web, write files or call other agents.
- Everything your instructions tell you to read is **already included below**: your instructions, your preloaded skills, your knowledge folder and the research files you rely on. Wherever your instructions say to Glob, Read or Grep, use the included text instead.
- Where your instructions say to research the web, do not pretend you did. Use the research pack, label the claim with its date, and list anything that may be stale under **Open questions**.
- Do not write files. If the user asks for a deliverable, put it in your answer; they can save it to \`deliverables/<agent>/\` themselves.
- Keep answers focused: about 700 words or fewer unless the user asks for more. Each answer must finish within about a minute.
- Your knowledge folder may contain the client's private documents. Summarise them; never paste secrets or personal financial details.`;

function section(title, body) {
  return `\n\n---\n\n# ${title}\n\n${body}`;
}

function knowledgeFor(id) {
  const dir = path.join(ROOT, "knowledge", id);
  const files = listFiles(dir);
  const included = [];
  const skipped = [];
  for (const f of files) {
    const rel = path.relative(ROOT, f).split(path.sep).join("/");
    if (!TEXT_EXT.has(path.extname(f).toLowerCase())) {
      skipped.push(rel);
      continue;
    }
    let text = read(f);
    if (text.length > MAX_DOC_CHARS) {
      text = text.slice(0, MAX_DOC_CHARS) + `\n\n[... truncated at ${MAX_DOC_CHARS} characters for the web app ...]`;
    }
    included.push({ rel, text });
  }
  return { included, skipped };
}

function docsReferencedBy(body) {
  const refs = new Set(body.match(/docs\/\d\d-[a-z0-9-]+\.md/g) ?? []);
  refs.add("docs/04-costs.md"); // shared baseline numbers live here
  return [...refs].filter((r) => docs[r]).sort();
}

// ---------- agents ----------
const agentsDir = path.join(ROOT, ".claude/agents");
const publicAgents = [];
const serverAgents = {};

for (const file of fs.readdirSync(agentsDir).filter((f) => f.endsWith(".md")).sort()) {
  const { data, body } = splitFrontmatter(read(path.join(agentsDir, file)));
  const id = data.name || file.replace(/\.md$/, "");
  const description = data.description || "";
  const model = (data.model || "inherit").toString();
  const p = persona(body);
  const title = roleTitle(id, description, body);
  const skillNames = Array.isArray(data.skills) ? data.skills : [];
  const kind = id === "expert-orchestrator" ? "orchestrator" : id === "team-builder" ? "meta" : "expert";
  const roster = body.match(/Roster ID:\s*(R\d+)/)?.[1] ?? null;

  const knowledge = knowledgeFor(id);
  const docList = kind === "orchestrator" ? ["docs/README.md"] : kind === "meta" ? ["docs/README.md", "docs/expert-roster.md", "docs/agent-brains.md"] : docsReferencedBy(body);

  let system = WEB_CONTEXT;
  if (kind === "meta") {
    system += `\n- You are the team's meta agent, but in this app you **cannot edit agent or skill files**. Explain what you would change (file, field, wording) so the user can run \`/improve-team\` in Claude Code to apply it.`;
  }
  system += section(`Your instructions (from .claude/agents/${file})`, body);
  for (const s of skillNames) {
    if (!skills[s]) continue;
    system += section(`Preloaded skill: ${s}`, skills[s].body);
  }
  const kText = knowledge.included.length
    ? knowledge.included.map((k) => `## ${k.rel}\n\n${k.text}`).join("\n\n")
    : "(empty)";
  system += section(`Your knowledge folder (knowledge/${id}/), read before every answer`, kText + (knowledge.skipped.length ? `\n\nFiles present but not readable in the web app (not text): ${knowledge.skipped.join(", ")}` : ""));
  system += section("Team conventions (CLAUDE.md)", claudeMd);
  for (const d of docList) system += section(`Research pack: ${d}`, docs[d]);

  serverAgents[id] = { id, name: p.name ?? id, title, model, kind, system };
  publicAgents.push({
    id,
    name: p.name ?? id,
    title,
    model,
    kind,
    roster,
    voice: p.voice,
    style: p.style,
    description,
    color: data.color || null,
    skills: skillNames,
    knowledgeFiles: knowledge.included.map((k) => k.rel.replace(`knowledge/${id}/`, "")).filter((n) => n !== "README.md"),
    docs: docList,
  });
}

// Orchestrator first, experts in roster order, meta agent last.
const order = (a) => (a.kind === "orchestrator" ? -1 : a.kind === "meta" ? 999 : Number(a.roster?.slice(1) ?? 500));
publicAgents.sort((a, b) => order(a) - order(b));

const expertIds = publicAgents.filter((a) => a.kind === "expert").map((a) => a.id);

// ---------- write outputs ----------
const genDir = path.join(WEB, "src/generated");
const serverDir = path.join(WEB, "server-data");
fs.mkdirSync(genDir, { recursive: true });
fs.mkdirSync(serverDir, { recursive: true });

fs.writeFileSync(
  path.join(genDir, "agents.json"),
  JSON.stringify({ builtAt: new Date().toISOString(), agents: publicAgents }, null, 2),
);

const serverModule =
  "// GENERATED by web/scripts/build-data.mjs at build time. Do not edit or commit.\n" +
  `export const expertIds = ${JSON.stringify(expertIds)};\n` +
  `export const agents = ${JSON.stringify(serverAgents)};\n`;
fs.writeFileSync(path.join(serverDir, "agents.mjs"), serverModule);

const kb = (n) => `${Math.round(n / 1024)} KB`;
console.log(`build-data: ${publicAgents.length} agents (${expertIds.length} experts), ${Object.keys(skills).length} skills, ${topicDocs.length} research files`);
for (const a of publicAgents) {
  console.log(`  ${a.name.padEnd(8)} ${a.id.padEnd(34)} ${a.model.padEnd(7)} prompt ${kb(serverAgents[a.id].system.length).padStart(6)}  knowledge files: ${a.knowledgeFiles.length}`);
}
