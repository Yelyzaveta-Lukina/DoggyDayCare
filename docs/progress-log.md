# Progress Log

A running record of what has been built and decided, so any new session (or person) can pick up where we left off.

## 2026-11-25: Session 1

**Built (all on `main`)**
1. Research pack `docs/01`–`08` plus the index `docs/README.md` (market, customers, competitors, costs, permits, staffing, marketing, risks).
2. `docs/expert-roster.md`: 19 expert roles and 30 shared skills.
3. Claude Code team: 21 subagents in `.claude/agents/` (19 experts + `expert-orchestrator` + `team-builder`) and 34 skills in `.claude/skills/`. Wiring is checked by `.claude/skills/agent-skill-authoring/scripts/validate_team.py`.
4. `CLAUDE.md` (how the team works) and `docs/how-to-talk-to-your-experts.md` (example prompts).
5. `docs/agent-brains.md`: models (9 opus / 10 sonnet / 2 haiku), personas (e.g. Rosa, Frank, Zoe), and knowledge folders `knowledge/<agent>/` that agents read before answering.
6. Sample (training) documents in `knowledge/real-estate-site-advisor/`: a Wynwood landlord offer and a broker listing.

**Work done with the team**
- Rosa (`real-estate-site-advisor`) reviewed the sample Wynwood offer. Verdict: **do not sign as written**. See `deliverables/real-estate-site-advisor/2026-11-25-wynwood-lease-review.md`.

**Open threads / possible next steps**
- Run `/consult-experts` on the Wynwood offer so the zoning, build-out, attorney and finance experts weigh in together.
- A Brickell lease document was mentioned but was never committed to GitHub. Add it to `knowledge/real-estate-site-advisor/` if it exists.
- Replace the sample documents with real quotes and listings as they arrive.
- Open questions remain in each `docs/0X` file (e.g. confirming the state law behind the county licence change, and franchise presence in Miami-Dade).

## 2026-11-29: Session 2
- Packaged Rosa (`real-estate-site-advisor`) as a standalone claude.ai skill: `exports/rosa-real-estate-site-advisor.zip`, with the unzipped source in `exports/rosa-real-estate-site-advisor/`. It contains Rosa's persona and instructions (`SKILL.md`), her 7 skills as `methods/`, her knowledge files plus the Wynwood lease review (`knowledge/`), and the 6 research files she relies on (`research/`). Upload it in Claude under Customize > Skills.
- The package is a snapshot. If Rosa's agent, skills or knowledge change, rebuild the zip.
- Added `sdk/ask-rosa.mjs`, a Claude Agent SDK script that loads Rosa from `.claude/agents/` (`agent` + `settingSources: ["project"]`), passes in her knowledge folder, runs her with read-only tools, and prints her answer. `npm run check` was verified here: it loads 21/21 agents, Rosa on sonnet, 7 skills, 3 knowledge files, and makes no model call. **A live question has not been run yet**, because no API key was available in this environment.

## 2026-11-29: Repository renamed
- The GitHub repository was renamed from `Experts21` to **`DoggyDayCare`** (`https://github.com/Yelyzaveta-Lukina/DoggyDayCare`). Nothing in the project depends on the name; old links redirect.
- Where to start next session: read `CLAUDE.md`, this log and `docs/README.md`. Open threads are listed under Session 1 above (orchestrated review of the Wynwood offer, the missing Brickell document, replacing sample documents with real ones, a live API-key test of `sdk/ask-rosa.mjs`).

## 2026-11-29: Session 3 (post-rename clean-up)
- `CLAUDE.md` title updated from "Experts21" to **DoggyDayCare**. A search found no other references to the old name (the git remote already points to `DoggyDayCare`; the Rosa export zip had none).
- `docs/expert-roster.md`: R01 is now labelled **Engagement Lead** (strategy and go/no-go), not "orchestrator". Routing is done by `expert-orchestrator` (R20). S01 is now counted as used by all 21 agents.
- `docs/README.md`: replaced the superseded "Suggested agent roster" with a pointer to `expert-roster.md`, `CLAUDE.md` and this log.
- Added a `.gitignore` (`node_modules/`, `.env`, `.claude/settings.local.json`, OS files) so `npm install` in `sdk/` and local secrets are never committed.
- Checked: validator OK (21 agents, 34 skills), and the Rosa export matches the live files (no rebuild needed).
- **Ready for the next step.** Open threads are unchanged: (1) `/consult-experts` on the Wynwood offer; (2) add the Brickell lease document if it exists; (3) replace the sample documents with real ones; (4) do a live API-key test of `sdk/ask-rosa.mjs`; (5) work through the open questions in `docs/0X`.

## 2026-11-29: Session 4 (web app)
- Added **`web/`**, a React (Vite) web app to talk to the team. The sidebar lists all 21 agents with their name, role, personality (voice) and model. There is a chat window per agent, and **Ask the whole team** routes through Marisol: she picks the experts (structured JSON), wave-1 experts run in parallel and wave-2 experts see their answers, then she merges one answer.
- **Built from the repo at build time** (`web/scripts/build-data.mjs`): agent files, preloaded skills, `knowledge/<agent>/`, the research files each agent names, and `CLAUDE.md`. Full prompts and knowledge documents are bundled **only into the Netlify Function** (`web/netlify/functions/chat.mjs`, path `/api/chat`). The browser gets only public metadata.
- **The API key never reaches the browser.** The function reads `ANTHROPIC_API_KEY` from Netlify's environment variables. An optional `APP_PASSWORD` protects the public URL. Models map `opus/sonnet/haiku` to `claude-opus-5-5 / claude-sonnet-5-5 / claude-haiku-5-5`, with prompt caching on each agent's system prompt and server-side refusal fallbacks on Opus and Sonnet.
- Each call is capped at ~55 s because Netlify synchronous functions stop at 60 s, so a whole-team run is several calls (route → experts → merge).
- Added **`netlify.toml`** at the repo root (base `web`, `npm run build`, publish `dist`, Node 22). Its `ignore` rule also rebuilds when `.claude/`, `knowledge/`, `docs/` or `CLAUDE.md` change. Deploy steps are in `web/README.md`.
- Tested: `npm run build` passes; `netlify build --offline` passes and bundles `chat.mjs` with the agent data; `npm run test:function` passes 10 offline checks against a mock Claude API; a Playwright run of the built site (mock API) covered a single-expert chat, a whole-team run (3 experts, 2 waves, merge) and the phone layout, with no page errors. **Not tested with a real API key** (none is available here). The first live run on Netlify is the real test.
- Next: deploy on Netlify (follow `web/README.md`), set `ANTHROPIC_API_KEY` and `APP_PASSWORD`, and run one single-expert and one whole-team question.
