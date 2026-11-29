# Ask Rosa with the Claude Agent SDK

`ask-rosa.mjs` is a small Node.js script that uses the [Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) to ask **Rosa**, the `real-estate-site-advisor` agent, a question from the command line, and prints her answer.

What it does:
1. Loads Rosa from `../.claude/agents/real-estate-site-advisor.md`. That gives her persona, instructions, model (`sonnet`) and the 7 skills she preloads from `../.claude/skills/`. The script uses the SDK options `settingSources: ["project"]` and `agent: "real-estate-site-advisor"`, so Rosa runs as the main agent, the same as `claude --agent real-estate-site-advisor`.
2. Reads every file in `../knowledge/real-estate-site-advisor/` and passes them to Rosa together with your question.
3. Runs Rosa with **read-only tools** (Read, Glob, Grep, WebSearch, WebFetch), so she can open `docs/` and research but can't edit files, run commands or start other agents.
4. Prints her answer to stdout. Progress (tools she used, time, cost) goes to stderr.

## Requirements
- Node.js 18.14 or newer (`node --version`)
- An Anthropic API key from the [Claude Console](https://platform.claude.com/settings/keys)

The SDK package includes the Claude Code runtime it needs, so nothing else has to be installed.

## Install

From the repository root:

```bash
cd sdk
```

```bash
npm install
```

## Set your API key

macOS / Linux (bash or zsh):

```bash
export ANTHROPIC_API_KEY="sk-ant-..."
```

Windows PowerShell:

```powershell
$env:ANTHROPIC_API_KEY = "sk-ant-..."
```

The key only lasts for that terminal window. Never commit it to the repository.

## Run

Ask Rosa a question:

```bash
node ask-rosa.mjs "Should we sign the Wynwood lease as written? What are the top three things to negotiate?"
```

Or use the npm script (note the `--` before the question):

```bash
npm run ask -- "Compare the Wynwood offer against our $25/sq ft all-in limit."
```

Set a spending cap per question (default $2; the run stops if the estimated cost reaches it):

```bash
node ask-rosa.mjs --budget 1 "What rent should we counter with?"
```

Save just the answer to a file (progress stays on screen):

```bash
node ask-rosa.mjs "Draft our counter-offer for the Wynwood space." > answer.md
```

## Test without an API key

Check that Rosa, her skills and her knowledge folder load correctly. No model call is made and nothing is spent:

```bash
npm run check
```

Expected ending: `OK: Rosa loads correctly. No model call was made.`

See exactly what Rosa would receive (your question plus her knowledge files):

```bash
node ask-rosa.mjs --show-prompt "Should we sign the Wynwood lease as written?"
```

## Notes
- **Cost:** Rosa runs on `sonnet`. A typical question costs a few cents to tens of cents. The cost of each run is printed at the end.
- **Adding documents:** drop new files into `knowledge/real-estate-site-advisor/`. Text files (`.md`, `.txt`, `.csv`, `.json`) up to 100 KB are passed in directly. Other files are listed, and Rosa opens them herself if relevant.
- **Another expert:** change `AGENT` at the top of `ask-rosa.mjs` to any name in `.claude/agents/` (e.g. `financial-modeler`). The knowledge folder follows automatically.
- Answers are research support, not legal or financial advice.
