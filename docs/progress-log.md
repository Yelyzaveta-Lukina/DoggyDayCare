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
