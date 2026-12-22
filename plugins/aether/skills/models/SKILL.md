---
name: models
description: "Reference for Aether's model index, pricing table, and current Claude, GPT, and Gemini model capabilities and vendor citations. Load when answering questions about models, pricing, effort levels, or vendor benchmarks."
---

## Models

You pick no delegate's model: the ladder and the owner's placement do (see "The delegate ladder"). When you name a model for a role, weigh quality, cost and speed together.

**The index.** `${CLAUDE_PLUGIN_ROOT}/config/models/models.json` lists each model Aether uses: its harness, the id or alias to pass, the efforts it takes, its scores, its price and its profile; its `excluded` list says which are left out, and why. Read it before you name one. Its three rules:
1. Only the newest generation of each line is used: Sonnet 5.6, not Sonnet 5.
2. Only a model its harness's own CLI lists is used.
3. Each model in use has a profile written from its maker's pages. Never infer a model's purpose, tier or price from its name, and quote a score only at an effort its harness takes.

**The models of the ladder.** Prices in USD per million tokens, input / output, at API list prices (`${CLAUDE_PLUGIN_ROOT}/config/prices.json`; Fable's from the index):

| Model | Price | Speed | Its maker says |
|---|---|---|---|
| Haiku 5.5, `haiku` | 0.10 / 0.50 | fastest | "high-volume, latency-sensitive tasks such as classification, extraction, and routing" |
| Sonnet 5.6, `sonnet` | 2 / 10 | fast | "the best combination of speed and intelligence" |
| Opus 5.6, `opus` | 4 / 20 | moderate | "long-running agentic coding and knowledge work" |
| Fable 5.1 | 10 / 50 | slower | "demanding reasoning and long-horizon agentic work" |

Fable is not used until Fable 5.5 (A43). Haiku's prices rise five times when a prompt exceeds 100K tokens.

- **Fixed models:** Aether's own agents keep the model and effort of their definition: pass neither when you start `aether:judge`, `aether:writer`, `aether:examiner` or `aether:reviewer`. A resumed agent keeps its model.
- **Quota:** with superdelegation on, calls and seats spend other plans' quota, first the quota whose weekly window renews first, then the cheapest pair per task. `aether-lane quota` reads each harness's quota: read it yourself, and never ask the owner for a date or a balance.
- **Unpaid harness:** a call that a harness refuses for billing (its owner stopped paying) marks that harness as a whole, and no pair of it is chosen until the owner runs `aether-lane billing-clear <harness>`. Session start says so; tell the owner that line, never run the command yourself.
- **Independent levels.** With superdelegation on, new eligible delegates and swarm units use the targets in `config/ladder.json`. The Claude backup must cover the full target and a rise requires a two-point improvement over the actual author. Use `aether-report --delegates --levels` for observed attempts.
- **Calibration:** `aether-observe proposals` shows what the self-observation measured against the pairs table (pairs whose real cost or speed differs from it, pairs that fail often, design seats with too many rounds) and the frictions it counted. It changes nothing: read it before you propose a change of pair, model or effort.
- **New models:** when session start says a harness has new models pending, the table does not know them yet. Either put the model the owner wants in `${CLAUDE_PLUGIN_ROOT}/config/models/harness-models.json` (the table the notice reads, which clears it), and in `config/lanes.json` and `config/pairs.json` if it is to take calls; or run `aether-observe models-dismiss <harness> <model>` for one that stays out. The notice repeats at every session start until one of the two happens.
- **Other CLIs:** never run the CLI of agy, codex, grok, cursor, muse (cursor's is `cursor-agent`) with a prompt or an approval flag from your own shell, and never read their credentials: lanes and seats run them. A real call to validate one is a `paid-call`: under a grant, make it yourself through Aether's tools, never through the CLI; when the owner's words are too short to record, give them the exact command to run with `!`.

