// Offline test of the Netlify Function (no API key, no Netlify needed).
// Starts a mock Claude API on localhost, points the Anthropic SDK at it with ANTHROPIC_BASE_URL,
// calls the function handler directly for every mode, and checks the requests and responses.
//
//   npm run test:function      (run `npm run data` first, or `npm run build`)

import http from "node:http";
import assert from "node:assert/strict";

const requests = [];

function sse(res, text, model) {
  res.writeHead(200, { "content-type": "text/event-stream" });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send("message_start", {
    type: "message_start",
    message: { id: "msg_test", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } },
  });
  send("content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } });
  for (const part of text.match(/.{1,12}/gs)) send("content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: part } });
  send("content_block_stop", { type: "content_block_stop", index: 0 });
  send("message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 20 } });
  send("message_stop", { type: "message_stop" });
  res.end();
}

const mock = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    requests.push({ url: req.url, headers: req.headers, body });
    if (body.stream) return sse(res, `Hello from ${body.model}. | Expert Brief | table |`, body.model);
    const plan = {
      framing: "Baseline: 6,000 sq ft, $13k/month rent, $42/day.",
      experts: [
        { agent: "real-estate-site-advisor", sub_question: "Score the two sites.", wave: 1 },
        { agent: "not-a-real-agent", sub_question: "x", wave: 1 },
        { agent: "financial-modeler", sub_question: "Break-even for each site.", wave: 2 },
      ],
    };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id: "msg_route", type: "message", role: "assistant", model: body.model,
        content: [{ type: "text", text: JSON.stringify(plan) }],
        stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 },
      }),
    );
  });
});
await new Promise((r) => mock.listen(0, "127.0.0.1", r));
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${mock.address().port}`;

const { default: handler } = await import("../netlify/functions/chat.mjs");
const post = (body, headers = {}) =>
  handler(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
async function events(res) {
  const text = await res.text();
  return text.trim().split("\n").map((l) => JSON.parse(l));
}
let passed = 0;
const ok = (name) => { passed++; console.log(`  ✓ ${name}`); };

// 1. No key configured
delete process.env.ANTHROPIC_API_KEY;
let res = await handler(new Request("http://localhost/api/chat"));
assert.deepEqual(await res.json(), { ok: true, hasKey: false, needsPassword: false });
ok("GET reports missing key");
res = await post({ mode: "expert", agent: "financial-modeler", messages: [{ role: "user", content: "hi" }] });
assert.equal(res.status, 500);
assert.match((await res.json()).error, /ANTHROPIC_API_KEY/);
ok("POST without key returns a clear error");

process.env.ANTHROPIC_API_KEY = "sk-ant-test-not-real";

// 2. Optional password
process.env.APP_PASSWORD = "woof";
res = await post({ mode: "expert", agent: "financial-modeler", messages: [{ role: "user", content: "hi" }] });
assert.equal(res.status, 401);
res = await post({ mode: "expert", agent: "financial-modeler", messages: [{ role: "user", content: "hi" }] }, { "x-app-password": "woof" });
assert.equal(res.status, 200);
await res.text();
delete process.env.APP_PASSWORD;
ok("APP_PASSWORD is enforced when set");

// 3. Single expert, streamed, right model and prompt
requests.length = 0;
res = await post({ mode: "expert", agent: "real-estate-site-advisor", messages: [{ role: "assistant", content: "stray" }, { role: "user", content: "Review the Wynwood offer" }] });
let ev = await events(res);
assert.equal(ev.at(-1).t, "done");
assert.equal(ev.filter((e) => e.t === "text").map((e) => e.v).join(""), "Hello from claude-sonnet-5-5. | Expert Brief | table |");
let r = requests[0];
assert.equal(r.body.model, "claude-sonnet-5-5");
assert.ok(r.headers["x-api-key"] === "sk-ant-test-not-real" || r.headers.authorization === "Bearer sk-ant-test-not-real", "API key sent server-side");
assert.match(r.headers["anthropic-beta"], /server-side-fallback-2026-07-01/);
assert.equal(r.body.fallbacks, "default");
assert.equal(r.body.output_config.effort, "medium");
assert.equal(r.body.system[0].cache_control.type, "ephemeral");
assert.match(r.body.system[0].text, /Your name is \*\*Rosa\*\*/);
assert.match(r.body.system[0].text, /Base rent: \$26 per sq ft/, "knowledge folder included");
assert.match(r.body.system[0].text, /Preloaded skill: commercial-lease-analysis/);
assert.deepEqual(r.body.messages, [{ role: "user", content: "Review the Wynwood offer" }], "leading assistant turn dropped");
ok("expert mode: Rosa on Sonnet, knowledge + skills in a cached system prompt, streamed");

// 4. Haiku agent gets no fallbacks
requests.length = 0;
res = await post({ mode: "expert", agent: "technology-systems-advisor", messages: [{ role: "user", content: "Which booking software?" }] });
await res.text();
assert.equal(requests[0].body.model, "claude-haiku-5-5");
assert.equal(requests[0].body.fallbacks, undefined);
ok("haiku agents run without server-side fallbacks");

// 5. Route
requests.length = 0;
res = await post({ mode: "route", messages: [{ role: "user", content: "Wynwood or Doral?" }] });
const plan = await res.json();
assert.deepEqual(plan.experts.map((e) => e.agent), ["real-estate-site-advisor", "financial-modeler"], "unknown agents filtered out");
r = requests[0];
assert.equal(r.body.model, "claude-opus-5-5");
assert.equal(r.body.output_config.format.type, "json_schema");
assert.ok(r.body.output_config.format.schema.properties.experts.items.properties.agent.enum.includes("zoning-permitting-specialist"));
assert.ok(!r.body.output_config.format.schema.properties.experts.items.properties.agent.enum.includes("team-builder"));
assert.match(r.body.system[0].text, /Your name is \*\*Marisol\*\*/);
ok("route mode: orchestrator on Opus returns a validated plan via structured output");

// 6. Member (wave 2 sees wave 1)
requests.length = 0;
res = await post({
  mode: "member", agent: "financial-modeler", question: "Wynwood or Doral?", subQuestion: "Break-even for each site.", framing: plan.framing,
  earlier: [{ agent: "real-estate-site-advisor", name: "Rosa", text: "Wynwood scores 72, Doral 81." }],
});
ev = await events(res);
assert.equal(ev.at(-1).t, "done");
r = requests[0];
assert.equal(r.body.model, "claude-opus-5-5");
assert.equal(r.body.output_config.effort, "low");
assert.match(r.body.messages[0].content, /Wynwood scores 72/);
ok("member mode: wave-2 expert receives wave-1 answers");

// 7. Merge
requests.length = 0;
res = await post({ mode: "merge", messages: [{ role: "user", content: "Wynwood or Doral?" }], framing: plan.framing, outputs: [{ agent: "real-estate-site-advisor", name: "Rosa", text: "Doral." }] });
ev = await events(res);
assert.equal(ev.at(-1).t, "done");
assert.match(requests[0].body.messages.at(-1).content, /PHASE 2 OF 2/);
ok("merge mode: orchestrator gets all expert answers");

// 8. Bad input
res = await post({ mode: "expert", agent: "nobody", messages: [{ role: "user", content: "hi" }] });
assert.equal(res.status, 400);
res = await post({ mode: "dance" });
assert.equal(res.status, 400);
ok("rejects unknown agents and modes");

// 9. API error surfaces as a readable event
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:1"; // nothing listening
const { default: handler2 } = await import("../netlify/functions/chat.mjs?again");
res = await handler2(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ mode: "expert", agent: "financial-modeler", messages: [{ role: "user", content: "hi" }] }) }));
ev = await events(res);
assert.equal(ev.at(-1).t, "error");
ok("connection failures come back as an error event");

mock.close();
console.log(`\nAll ${passed} function checks passed.`);
