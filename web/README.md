# DoggyDayCare Experts: web app

A private web chat for the Miami doggy day care expert team. Pick any of the 21 agents in the sidebar (name, role, personality and model are shown), or use **Ask the whole team** to send a question through Marisol (`expert-orchestrator`). She picks the experts, runs them and merges their answers into one.

- **Built from this repo.** At build time, `scripts/build-data.mjs` reads `.claude/agents/`, the skills each agent preloads, each agent's `knowledge/<agent>/` folder, the research pack in `docs/` and `CLAUDE.md`. Change an agent or add a knowledge document, push, and Netlify rebuilds the app.
- **Your API key stays on the server.** Every Claude call runs in a Netlify Function (`netlify/functions/chat.mjs`), which reads `ANTHROPIC_API_KEY` from Netlify's environment variables. The browser never sees the key, the prompts or your knowledge documents. It only gets names, roles, personas and knowledge file *names*.

---

## Deploy to Netlify (step by step)

You need: a GitHub account with this repo, a free Netlify account, and an Anthropic API key.

### 1. Get an Anthropic API key
1. Go to **https://console.anthropic.com**, sign in, and add billing credit under **Billing** (the API is pay-as-you-go).
2. Open **API Keys → Create Key**, name it e.g. `doggydaycare-netlify`, and copy it (it starts with `sk-ant-`). You will only see it once.
3. Optional but sensible: under **Limits**, set a monthly spend limit.

### 2. Create the site on Netlify
1. Go to **https://app.netlify.com** and sign in with GitHub.
2. Click **Add new project** (older screens say **Add new site**) → **Import an existing project** → **GitHub**.
3. If asked, let the Netlify GitHub app access the **DoggyDayCare** repository, then select it.
4. On the build settings screen, **leave everything as it is**. `netlify.toml` at the repo root already tells Netlify to build `web/` with `npm run build`, publish `dist`, and deploy the function. Branch to deploy: `main`.

### 3. Add your API key (before the first deploy)
1. On the same screen, click **Add environment variables** (or, after the site exists: **Project configuration → Environment variables → Add a variable**).
2. Key: `ANTHROPIC_API_KEY`. Value: your `sk-ant-…` key. If Netlify offers **Contains secret values**, tick it. Keep the scope on all scopes, or at least **Functions**.
3. **Strongly recommended:** add a second variable, `APP_PASSWORD`, set to a password of your choice. Your Netlify URL is public, and without a password anyone who finds it can spend your API credit. With it set, the app asks for the password once per browser.

### 4. Deploy
1. Click **Deploy**. The first build takes 1–2 minutes. The log should show `build-data: 21 agents (19 experts), 34 skills…` and then `Packaging Functions… chat.mjs`.
2. Open the site URL (e.g. `https://something.netlify.app`). You can rename it under **Project configuration → General → Change project name**.
3. Try it: pick **Rosa** and click the suggestion *"Review the Wynwood landlord offer in your knowledge folder"*, then try **Ask the whole team**.

> Added or changed an environment variable after deploying? Go to **Deploys → Trigger deploy → Deploy project** so the function picks it up.

### 5. Updating the app
Push to `main` and Netlify rebuilds automatically. It also rebuilds when only `.claude/`, `knowledge/`, `docs/` or `CLAUDE.md` change (the `ignore` rule in `netlify.toml`), so new knowledge documents reach the app on the next push.

---

## Settings (environment variables on Netlify)

| Variable | Required | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | **Yes** | Your Anthropic API key. Only the function reads it. |
| `APP_PASSWORD` | Recommended | If set, the app asks for this password and the function rejects calls without it. |
| `MODEL_OPUS`, `MODEL_SONNET`, `MODEL_HAIKU` | No | Override the model IDs used for each agent's `model:` setting. Defaults: `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`. |
| `DISABLE_FALLBACKS` | No | Set to `1` to turn off server-side refusal fallbacks (on by default for Opus and Sonnet). Use it only if the API rejects the `fallbacks` parameter on your account. |

---

## How it works

| Mode | What happens | Model |
|---|---|---|
| **One agent** | The agent answers with its full instructions, preloaded skills, knowledge folder, `CLAUDE.md` and the research files its instructions name, sent as one cached system prompt. | The agent's own `model:` (Opus / Sonnet / Haiku) |
| **Whole team** | 1) Marisol picks the experts and writes a sub-question for each (structured JSON). 2) Wave-1 experts answer in parallel; wave-2 experts (e.g. Frank after Bruno) see wave 1's answers. 3) Marisol cross-checks and merges one answer. Click an expert in the progress panel to read their individual brief. | Marisol on Opus; each expert on its own model |

Differences from Claude Code:
- Agents have **no tools** in the web app: they can't read other files, search the web or write deliverables. Everything they would read is put into their prompt at build time, and they are told to flag possibly stale facts instead of claiming to have checked the web.
- **Netlify ends each function call after 60 seconds.** Each answer is capped at about 55 seconds. If one is cut off you'll see a note; ask "continue" or a narrower question. Whole-team runs are several separate calls (route → experts → merge), so they aren't limited to 60 seconds overall.
- Conversations are saved in your browser only (localStorage). **Clear** empties the current one.
- Theo (`team-builder`) can advise on changes to the team but cannot edit files here. Use `/improve-team` in Claude Code for that.

### Rough cost per question (Estimate)
Each agent's prompt is about 9–18k tokens, and it's cached for 5 minutes, so follow-ups are cheaper.
- One Sonnet agent: about $0.03–0.06 for the first question, then about $0.02.
- One Opus agent: about $0.08–0.15, then about $0.04.
- Whole team (3–5 experts + routing + merge): about $0.30–0.80.

Check real spend in the Anthropic Console under **Usage**.

---

## Run it on your computer (optional)

```bash
cd web
npm install
```

Then start the app together with the function, using the Netlify CLI, from the **repo root**, with your key set for this one command (so it isn't saved in any file):

```bash
cd .. && ANTHROPIC_API_KEY=sk-ant-... npx netlify-cli dev
```

`npm run dev` alone starts only the front end, so chat calls will fail with "Can't reach the chat function".

### Checks

```bash
npm run build           # reads the repo and builds the app into web/dist
npm run test:function   # offline test of the function against a mock Claude API (no key needed)
```

---

## Files

| Path | Purpose |
|---|---|
| `../netlify.toml` | Tells Netlify how to build and deploy (base `web`, publish `dist`, functions folder, rebuild rule) |
| `scripts/build-data.mjs` | Build step: reads agents, skills, knowledge and docs from the repo |
| `src/generated/agents.json` | Generated public agent list for the browser (git-ignored) |
| `server-data/agents.mjs` | Generated full prompts for the function only (git-ignored) |
| `netlify/functions/chat.mjs` | The Netlify Function at `/api/chat` that calls the Claude API |
| `src/App.jsx`, `src/api.js`, `src/styles.css` | The React app |
| `scripts/test-function.mjs` | Offline test of the function |

## Troubleshooting

| You see | Fix |
|---|---|
| Yellow banner "ANTHROPIC_API_KEY is not set" | Add the variable (step 3), then **Trigger deploy**. |
| "The Claude API rejected the API key" | The key is wrong or was revoked. Create a new one and update the variable. |
| "This API key is not allowed to use that model" / "Model not found" | Your account can't use that model. Set `MODEL_OPUS` (etc.) to a model you can use. |
| "The Claude API rejected the request: … fallbacks …" | Set `DISABLE_FALLBACKS=1` and redeploy. |
| "Cut off by the 60-second limit" | Ask "continue", or ask a narrower question. Opus agents are slowest. |
| Asked for a password you didn't set | `APP_PASSWORD` is set on Netlify. Remove it to turn the password off. |
| Changes to an agent don't show up | Check that the deploy ran (**Deploys** tab). The sidebar footer shows the build date. |

Legal, tax, insurance and veterinary answers are research support, not professional advice. A Florida-licensed professional must confirm them before money is committed.
