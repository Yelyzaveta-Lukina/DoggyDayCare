// Netlify Function: the only place the Claude API is called. The API key is read from the
// ANTHROPIC_API_KEY environment variable on Netlify and never sent to the browser.
//
// POST /api/chat with JSON { mode, ... }
//   mode "expert" { agent, messages }                       -> one agent answers (streamed)
//   mode "route"  { messages }                              -> orchestrator picks experts (JSON)
//   mode "member" { agent, question, subQuestion, framing, context?, earlier? } -> one expert's part of a team answer (streamed)
//   mode "merge"  { messages, framing, outputs }            -> orchestrator merges expert answers (streamed)
// GET  /api/chat                                           -> { ok, hasKey, needsPassword }
//
// Streamed responses are newline-delimited JSON events:
//   {"t":"text","v":"..."}  {"t":"done","stop":"end_turn","model":"..."}  {"t":"error","v":"..."}
//
// Netlify ends synchronous functions after 60 seconds (streamed ones too), so each call is
// capped at ~55 s and "whole team" runs as several calls driven by the browser.

import Anthropic from "@anthropic-ai/sdk";
import { agents, expertIds } from "../../server-data/agents.mjs";

const MODEL_IDS = {
  opus: process.env.MODEL_OPUS || "claude-opus-5-5",
  sonnet: process.env.MODEL_SONNET || "claude-sonnet-5-5",
  haiku: process.env.MODEL_HAIKU || "claude-haiku-5-5",
};
// Server-side refusal fallbacks are supported on Opus 5.5 and Sonnet 5.5, not Haiku.
const FALLBACK_OK = new Set(["claude-opus-5-5", "claude-sonnet-5-5"]);
const TIME_LIMIT_MS = 55_000;
const MAX_MESSAGES = 30;
const MAX_CHARS = 40_000;

function modelFor(agent) {
  const alias = agent.model in MODEL_IDS ? agent.model : "opus"; // "inherit" -> opus
  return MODEL_IDS[alias];
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

function cleanMessages(messages) {
  if (!Array.isArray(messages)) return [];
  const out = messages
    .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  while (out.length && out[0].role !== "user") out.shift();
  return out;
}

function baseParams(agent, { effort, maxTokens }) {
  const model = modelFor(agent);
  const params = {
    model,
    max_tokens: maxTokens,
    // One large, stable system block per agent, cached so repeat questions are cheap.
    system: [{ type: "text", text: agent.system, cache_control: { type: "ephemeral" } }],
    output_config: { effort },
  };
  if (FALLBACK_OK.has(model) && process.env.DISABLE_FALLBACKS !== "1") {
    params.betas = ["server-side-fallback-2026-07-01"];
    params.fallbacks = "default";
  }
  return params;
}

function describeError(err) {
  if (err instanceof Anthropic.AuthenticationError) return "The Claude API rejected the API key. Check ANTHROPIC_API_KEY in Netlify.";
  if (err instanceof Anthropic.PermissionDeniedError) return "This API key is not allowed to use that model.";
  if (err instanceof Anthropic.NotFoundError) return "Model not found. Check the MODEL_* environment variables.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Claude API. Wait a moment and try again.";
  if (err instanceof Anthropic.BadRequestError) return `The Claude API rejected the request: ${err.message}`;
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status ?? ""}: ${err.message}`;
  if (err?.name === "AbortError" || err instanceof Anthropic.APIUserAbortError) return "Stopped.";
  return `Unexpected error: ${err?.message || String(err)}`;
}

// Streams one Claude response to the browser as NDJSON events.
function streamResponse(client, params, signal) {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const send = (obj) => controller.enqueue(enc.encode(JSON.stringify(obj) + "\n"));
      const abort = new AbortController();
      const onAbort = () => abort.abort();
      signal?.addEventListener("abort", onAbort);
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        abort.abort();
      }, TIME_LIMIT_MS);
      try {
        const stream = client.beta.messages.stream(params, { signal: abort.signal });
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            send({ t: "text", v: event.delta.text });
          }
        }
        const final = await stream.finalMessage();
        send({ t: "done", stop: final.stop_reason, model: final.model, usage: final.usage });
      } catch (err) {
        if (timedOut) send({ t: "done", stop: "time_limit" });
        else send({ t: "error", v: describeError(err) });
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        controller.close();
      }
    },
  });
  return new Response(body, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
}

const ROUTE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["framing", "experts"],
  properties: {
    framing: { type: "string", description: "The real decision behind the question, assumptions made, and shared numbers every expert should use." },
    experts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["agent", "sub_question", "wave"],
        properties: {
          agent: { type: "string", enum: expertIds },
          sub_question: { type: "string", description: "The specific sub-question for this expert, standalone." },
          wave: { type: "integer", enum: [1, 2], description: "1 = runs first, in parallel. 2 = runs after wave 1 and sees its answers." },
        },
      },
    },
  },
};

function routeInstruction(question) {
  return `PHASE 1 OF 2 (ROUTING) for the web app.

The user's question for the whole team is:
"""
${question}
"""

Pick the experts, as you would with the Agent tool. Follow your routing table and rules: the smallest set that covers the question (usually 2-5, at most ~7 unless the user asks for a full-team review, in which case include every expert). Include financial-modeler for money decisions, business-attorney or risk-insurance-manager for liability, engagement-lead for go/no-go.

Use wave 1 for independent experts (they run in parallel). Use wave 2 only for experts that genuinely need wave 1's answers (e.g. financial-modeler after build-out cost, engagement-lead for a go/no-go). Each sub_question must stand alone: the expert does not see this conversation. Put the shared assumptions and numbers in "framing".

Return only the JSON object.`;
}

function memberInstruction({ question, subQuestion, framing, context, earlier }) {
  let text = `You have been briefed by Marisol (expert-orchestrator) as part of a whole-team answer.

**Overall question from the user:** ${question}

**Your specific sub-question:** ${subQuestion}

**Framing and shared assumptions from Marisol:** ${framing}`;
  if (context) text += `\n\n**Earlier conversation with the team (for context):**\n${context}`;
  if (earlier?.length) {
    text += `\n\n**Answers from experts who went before you:**`;
    for (const e of earlier) text += `\n\n### ${e.name} (${e.agent})\n${e.text}`;
  }
  text += `\n\nAnswer only your part, in the Expert Brief format, about 400 words or fewer. Label claims Verified / Reported / Estimate and list handoffs.`;
  return text;
}

function mergeInstruction({ question, framing, outputs }) {
  let text = `PHASE 2 OF 2 (MERGE) for the web app.

The user's question was:
"""
${question}
"""

Your framing was: ${framing}

The experts have answered:`;
  for (const o of outputs) text += `\n\n## ${o.name} (${o.agent})\n${o.text || "(no answer: the call failed or was cut off)"}`;
  text += `\n\nCross-check them (assumptions, numbers, contradictions, gaps) and write ONE combined answer in the "Combined answer format" from your expert-team-orchestration skill. Start with "Marisol (expert-orchestrator):". Integrate rather than paste, credit experts, keep V/R/E labels, say where they disagreed and how you resolved it, and keep the professional-advice caveat. If an expert failed, say so. About 800 words or fewer.`;
  return text;
}

export default async (req) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  const password = process.env.APP_PASSWORD;

  if (req.method === "GET") {
    return json(200, { ok: true, hasKey: Boolean(apiKey), needsPassword: Boolean(password) });
  }
  if (req.method !== "POST") return json(405, { error: "Use POST." });

  if (password && req.headers.get("x-app-password") !== password) {
    return json(401, { error: "Wrong or missing app password." });
  }
  if (!apiKey) {
    return json(500, { error: "ANTHROPIC_API_KEY is not set. Add it in Netlify: Site configuration → Environment variables, then redeploy." });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Request body must be JSON." });
  }

  const client = new Anthropic({ apiKey, maxRetries: 1 });
  const orchestrator = agents["expert-orchestrator"];
  const mode = body.mode;

  if (mode === "expert") {
    const agent = agents[body.agent];
    if (!agent) return json(400, { error: `Unknown agent: ${body.agent}` });
    const messages = cleanMessages(body.messages);
    if (!messages.length || messages.at(-1).role !== "user") return json(400, { error: "The last message must be from the user." });
    return streamResponse(client, { ...baseParams(agent, { effort: "medium", maxTokens: 8000 }), messages }, req.signal);
  }

  if (mode === "member") {
    const agent = agents[body.agent];
    if (!agent || agent.kind !== "expert") return json(400, { error: `Unknown expert: ${body.agent}` });
    const content = memberInstruction({
      question: String(body.question || "").slice(0, MAX_CHARS),
      subQuestion: String(body.subQuestion || "").slice(0, MAX_CHARS),
      framing: String(body.framing || "").slice(0, MAX_CHARS),
      context: body.context ? String(body.context).slice(0, MAX_CHARS) : "",
      earlier: Array.isArray(body.earlier) ? body.earlier.slice(0, 20).map((e) => ({ agent: String(e.agent), name: String(e.name), text: String(e.text || "").slice(0, MAX_CHARS) })) : [],
    });
    return streamResponse(client, { ...baseParams(agent, { effort: "low", maxTokens: 4000 }), messages: [{ role: "user", content }] }, req.signal);
  }

  if (mode === "route") {
    const messages = cleanMessages(body.messages);
    if (!messages.length || messages.at(-1).role !== "user") return json(400, { error: "The last message must be from the user." });
    const question = messages.at(-1).content;
    const history = messages.slice(0, -1);
    try {
      const response = await client.beta.messages.create(
        {
          ...baseParams(orchestrator, { effort: "low", maxTokens: 4000 }),
          output_config: { effort: "low", format: { type: "json_schema", schema: ROUTE_SCHEMA } },
          messages: [...history, { role: "user", content: routeInstruction(question) }],
        },
        { signal: AbortSignal.timeout(TIME_LIMIT_MS) },
      );
      if (response.stop_reason === "refusal") return json(200, { error: "The orchestrator declined this question." });
      const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      const plan = JSON.parse(text);
      const seen = new Set();
      plan.experts = plan.experts.filter((e) => expertIds.includes(e.agent) && !seen.has(e.agent) && seen.add(e.agent));
      if (!plan.experts.length) return json(200, { error: "The orchestrator did not pick any experts. Try rephrasing." });
      return json(200, plan);
    } catch (err) {
      return json(502, { error: describeError(err) });
    }
  }

  if (mode === "merge") {
    const messages = cleanMessages(body.messages);
    if (!messages.length || messages.at(-1).role !== "user") return json(400, { error: "The last message must be from the user." });
    const question = messages.at(-1).content;
    const outputs = Array.isArray(body.outputs)
      ? body.outputs.slice(0, 20).map((o) => ({ agent: String(o.agent), name: String(o.name), text: String(o.text || "").slice(0, MAX_CHARS) }))
      : [];
    const content = mergeInstruction({ question, framing: String(body.framing || ""), outputs });
    return streamResponse(
      client,
      { ...baseParams(orchestrator, { effort: "medium", maxTokens: 8000 }), messages: [...messages.slice(0, -1), { role: "user", content }] },
      req.signal,
    );
  }

  return json(400, { error: "Unknown mode. Use expert, route, member or merge." });
};

export const config = { path: "/api/chat" };
