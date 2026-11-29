#!/usr/bin/env node
// Ask Rosa (the real-estate-site-advisor agent) a question with the Claude Agent SDK.
//
//   node ask-rosa.mjs "Should we sign the Wynwood lease as written?"
//   node ask-rosa.mjs --check            # verify Rosa loads; makes no model calls
//   node ask-rosa.mjs --show-prompt "..." # print what Rosa would receive; no model calls
//
// Rosa is loaded from ../.claude/agents/real-estate-site-advisor.md (her system
// prompt, tools, model and preloaded skills from ../.claude/skills/) and runs as
// the main agent. The files in ../knowledge/real-estate-site-advisor/ are read by
// this script and handed to her together with the question.

import { readFile, readdir, stat, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { query } from "@anthropic-ai/claude-agent-sdk";

const AGENT = "real-estate-site-advisor";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const AGENT_FILE = path.join(ROOT, ".claude", "agents", `${AGENT}.md`);
const KNOWLEDGE_DIR = path.join(ROOT, "knowledge", AGENT);
const TEXT_EXTENSIONS = new Set([".md", ".txt", ".csv", ".json"]);
const MAX_INLINE_BYTES = 100_000; // larger files are listed, and Rosa reads them herself

// Rosa only needs to read and research. Write/Edit/Bash and spawning agents are off.
const READ_ONLY_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch"];
const BLOCKED_TOOLS = ["Write", "Edit", "Bash", "Agent"];

function usage() {
  console.error(`Usage:
  node ask-rosa.mjs [--budget USD] "your question"
  node ask-rosa.mjs --check
  node ask-rosa.mjs --show-prompt "your question"

Options:
  --budget USD   Stop if the estimated spend reaches this amount (default 2)
  --check        Load and verify Rosa, her skills and knowledge folder without calling the model
  --show-prompt  Print the prompt Rosa would receive (question + knowledge files) and exit`);
}

function parseArgs(argv) {
  const opts = { check: false, showPrompt: false, budget: 2, question: "" };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check") opts.check = true;
    else if (a === "--show-prompt") opts.showPrompt = true;
    else if (a === "--budget") opts.budget = Number(argv[++i]);
    else if (a === "-h" || a === "--help") { usage(); process.exit(0); }
    else rest.push(a);
  }
  if (!Number.isFinite(opts.budget) || opts.budget <= 0) {
    console.error("--budget must be a positive number"); process.exit(2);
  }
  opts.question = rest.join(" ").trim();
  return opts;
}

// Read Rosa's agent file and check that every skill she preloads exists.
async function loadAgentDefinition() {
  const text = await readFile(AGENT_FILE, "utf8");
  const match = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error(`${AGENT_FILE} has no YAML frontmatter`);
  const frontmatter = parseYaml(match[1]);
  if (frontmatter.name !== AGENT) throw new Error(`Expected name '${AGENT}', found '${frontmatter.name}'`);
  const skills = frontmatter.skills ?? [];
  const missing = [];
  for (const skill of skills) {
    try { await access(path.join(ROOT, ".claude", "skills", skill, "SKILL.md")); }
    catch { missing.push(skill); }
  }
  if (missing.length) throw new Error(`Missing skills: ${missing.join(", ")}`);
  const persona = match[2].match(/Your name is \*\*([^*]+)\*\*/)?.[1] ?? "(no persona)";
  return { ...frontmatter, skills, persona, promptChars: match[2].length };
}

// Read every document in Rosa's knowledge folder.
async function loadKnowledge() {
  const docs = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      const rel = path.relative(ROOT, full);
      const { size } = await stat(full);
      const inline = TEXT_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) && size <= MAX_INLINE_BYTES;
      docs.push({ path: rel, size, content: inline ? await readFile(full, "utf8") : null });
    }
  }
  await walk(KNOWLEDGE_DIR);
  return docs.sort((a, b) => a.path.localeCompare(b.path));
}

function buildPrompt(question, knowledge) {
  const inline = knowledge.filter((d) => d.content !== null);
  const listed = knowledge.filter((d) => d.content === null);
  let prompt = `Question from the consultant:\n${question}\n\n`;
  prompt += `Your knowledge folder (knowledge/${AGENT}/) has ${knowledge.length} file(s). `;
  prompt += `The text files are included below, so you do not need to re-read them. `;
  prompt += `Also use the research pack in docs/ as your instructions describe. `;
  prompt += `End your answer with a "Documents used" list of every file you relied on.\n`;
  if (listed.length) {
    prompt += `\nFiles not included below (open them with Read if relevant):\n`;
    prompt += listed.map((d) => `- ${d.path} (${d.size} bytes)`).join("\n") + "\n";
  }
  for (const d of inline) {
    prompt += `\n<knowledge_file path="${d.path}">\n${d.content}\n</knowledge_file>\n`;
  }
  return prompt;
}

function sdkOptions(budget) {
  return {
    cwd: ROOT,                    // so docs/ and knowledge/ paths resolve
    settingSources: ["project"],  // load .claude/agents, .claude/skills and CLAUDE.md from this repo
    agent: AGENT,                 // run Rosa as the main agent (same as `claude --agent`)
    allowedTools: READ_ONLY_TOOLS,
    disallowedTools: BLOCKED_TOOLS,
    permissionMode: "dontAsk",    // anything not pre-approved is denied, never prompted
    maxTurns: 30,
    maxBudgetUsd: budget,
  };
}

// --check: verify everything loads, including through the SDK itself, without a model call.
async function check(agentDef, knowledge) {
  console.log(`Agent file:   ${path.relative(ROOT, AGENT_FILE)}`);
  console.log(`  name:       ${agentDef.name} (persona: ${agentDef.persona})`);
  console.log(`  model:      ${agentDef.model}`);
  console.log(`  tools:      ${agentDef.tools}`);
  console.log(`  skills:     ${agentDef.skills.length} preloaded, all found: ${agentDef.skills.join(", ")}`);
  console.log(`  prompt:     ${agentDef.promptChars} characters`);
  console.log(`Knowledge:    ${path.relative(ROOT, KNOWLEDGE_DIR)}/ (${knowledge.length} files)`);
  for (const d of knowledge) console.log(`  - ${d.path} (${d.size} bytes${d.content === null ? ", not inlined" : ""})`);

  // Start an SDK session with no user message, ask it which agents it loaded, then close it.
  let release;
  const idle = new Promise((resolve) => { release = resolve; });
  const noMessages = (async function* () { await idle; })();
  const q = query({ prompt: noMessages, options: sdkOptions(0.01) });
  try {
    const agents = await q.supportedAgents();
    const rosa = agents.find((a) => a.name === AGENT);
    if (!rosa) throw new Error(`SDK did not load '${AGENT}'. Loaded: ${agents.map((a) => a.name).join(", ")}`);
    const projectFiles = (await readdir(path.dirname(AGENT_FILE))).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
    const loaded = projectFiles.filter((n) => agents.some((a) => a.name === n));
    console.log(`SDK session:  loaded ${loaded.length}/${projectFiles.length} project agents from .claude/agents/; '${rosa.name}' found (model: ${rosa.model ?? "default"})`);
    console.log(`  description: ${rosa.description}`);
    console.log("OK: Rosa loads correctly. No model call was made.");
  } finally {
    release();
    q.close();
  }
}

async function ask(question, knowledge, budget) {
  const prompt = buildPrompt(question, knowledge);
  let exitCode = 0;
  try {
    for await (const message of query({ prompt, options: sdkOptions(budget) })) {
      if (message.type === "system" && message.subtype === "init") {
        console.error(`[session ${message.session_id}] model: ${message.model}`);
      } else if (message.type === "assistant") {
        for (const block of message.message.content) {
          if (block.type === "tool_use") {
            const target = block.input?.file_path ?? block.input?.pattern ?? block.input?.query ?? block.input?.url ?? "";
            console.error(`[Rosa used ${block.name}] ${target}`);
          }
        }
      } else if (message.type === "result") {
        if (message.subtype === "success") {
          console.log(message.result);
        } else {
          console.error(`Rosa did not finish: ${message.subtype}`);
          exitCode = 1;
        }
        console.error(`[done in ${(message.duration_ms / 1000).toFixed(1)}s, ${message.num_turns} turns, ~$${message.total_cost_usd.toFixed(4)}]`);
      }
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    exitCode = 1;
  }
  process.exitCode = exitCode;
}

const opts = parseArgs(process.argv.slice(2));
const agentDef = await loadAgentDefinition();
const knowledge = await loadKnowledge();

if (opts.check) {
  await check(agentDef, knowledge);
} else {
  if (!opts.question) { usage(); process.exit(2); }
  if (opts.showPrompt) { console.log(buildPrompt(opts.question, knowledge)); process.exit(0); }
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY is not set. See README.md, or run with --check to test loading only.");
    process.exit(2);
  }
  await ask(opts.question, knowledge, opts.budget);
}
