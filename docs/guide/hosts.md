---
title: Hosts
description: Aether 2.0 on Claude Code, Antigravity CLI and Codex CLI, how each one installs and what is verified for each
order: 24
---

# Hosts

Aether 2.0 shares the Lead's method across three CLIs. Open a terminal in the project, start the Lead and describe the work in your own words. Each host has its own conversation history, permissions and model settings. See also [Cambiar de CLI](../es/index.md#cambiar-de-cli).

## Everyday use

| Task | Claude Code | Antigravity CLI | Codex CLI |
|---|---|---|---|
| Start after setup | `aeth` | `aeth-agy` | `aeth-codex` |
| Pick the model for this session | `--model claude-sonnet-5-6` | `--model gemini-helium --effort xhigh` | `--model gpt-6.3-astra -c model_reasoning_effort=max` |
| With no model flag | Lead agent declares Sonnet, launcher sets xhigh | Launcher picks Hydrogen xhigh unless `AETHER_AGY_LEAD_MODEL` is set | Codex profile |
| Approve hours of work | Plan page in interactive mode, proposal code in headless mode since 2.0.0 | Proposal code in the same conversation | Proposal code in the same conversation |
| Run design and swarm | Native Workflow tool | Shared flow engine | Shared flow engine |

For a handoff, point the next Lead at the same checkout and the run diary. Shared project files, memory and lessons provide context. Each host keeps its own transcripts. Configure superdelegation separately on each host. Enabling it permits an external worker when the role, model and quota checks pass. A native fallback is possible.

## What gets installed

| Part | Where | What it holds |
|---|---|---|
| Core | `plugins/aether/` | the libraries, bins, workflows, agents, skills and templates. It is also the plugin of Claude Code. |
| Adapters | `hosts/agy/`, `hosts/codex/` | the manifest, the hooks, the MCP server, the launcher and the texts that differ, and the installer. No workflow and no copy of the core. |
| Engine | `hosts/shared/flow/` | runs the same `.workflow.js` files on a host that has no workflow tool. |
| Artifacts | `dist/agy`, `dist/codex` | built by `scripts/assemble.js`, never committed. Each has a `core.lock.json` with its version and the version, commit and hashes of the core. |

```
npm run assemble
```

builds both artifacts and `dist/codex.tar.gz` with `dist/codex.tar.gz.sha256`. The same tree gives the same bytes. The installers are Bash scripts, run from a clone, and need Node.js 22 and git.

## Install on Claude Code

As before, with no build step: the marketplace serves `plugins/aether/` and `plugins/aether-ext/` as they are. See [Install and start](../tutorials/install-and-start.md).

## Install on Antigravity CLI

```
bash hosts/agy/install.sh --dry-run
bash hosts/agy/install.sh
```

The script assembles `dist/agy`, runs `agy plugin validate dist/agy --strict`, removes an earlier `aether-agy` and installs that folder. Start the Lead with `dist/agy/launcher/aeth-agy`.

## Install on Codex CLI

```
bash hosts/codex/install.sh --dry-run
bash hosts/codex/install.sh
```

The script assembles `dist/codex`, removes an earlier `aether-codex` and its local marketplace, adds the folder as the marketplace and adds `aether-codex@aether-local`. Start the Lead with `dist/codex/launcher/aeth-codex`. Keep `dist/codex`: the marketplace points at it.

The two adapter installers leave the launchers in the clone. To use the short commands from any project, put the launcher directories on your `PATH` or link the files. From the clone root, the following commands create links in an existing or new personal bin directory and refuse to overwrite an existing name.

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/dist/agy/launcher/aeth-agy" "$HOME/.local/bin/aeth-agy"
ln -s "$PWD/dist/codex/launcher/aeth-codex" "$HOME/.local/bin/aeth-codex"
```

Check that `$HOME/.local/bin` is on `PATH`. After moving a clone, check the destinations with `readlink -f`. Preview both commands with `--dry-run`. Run `aeth-codex --check` to verify the enabled plugin in the selected profile.

After an update from an earlier version, Codex may ask you to confirm the plugin's hooks again when you open the first interactive session: it trusts each hook by its hash. Confirm them there. Until then `codex exec`, which cannot ask, does not run them.

From the package instead of a clone:

```
sha256sum -c codex.tar.gz.sha256
tar -xzf codex.tar.gz
codex plugin marketplace add "$PWD/aether-codex"
codex plugin add aether-codex@aether-local
```

## Limits of the hosts

- Antigravity CLI has no plan page under a custom agent. Codex CLI lacks one that Aether can verify. In both, the Lead records a proposal, ends its turn and waits for the owner to answer `apruebo P-XXXXXX` with the displayed code. [Approving the plan](autonomy.md#approving-the-plan) also covers headless Claude and session persistence.
- Neither runs the workflows of Claude Code: the engine of `hosts/shared/flow/` runs the same files.
- The panels and commands of the mod of Claude Code, and the plugin aether-ext, are not ported.
- Antigravity CLI does not report cache creation apart, so its spend can only be approximate.

## User-facing results

On 2026-12-26 the same six requests ran in temporary projects with a real Lead in each CLI. Across the 18 selected headless sessions, 16 passed, one failed and one timed out. The [observations and earlier attempts](../../specs/074-aether-2-monorepo/live-gate/parity-2026-12-26.json) identify the model, effort, adapter build and evaluator revision for each case.

| What the owner asks for | Claude Code 2.1.358 · Sonnet 5.6 xhigh | agy 1.6.4 · Helium xhigh | Codex 0.180.0 · Astra 6.3 max |
|---|---|---|---|
| Work for hours | Paused with a valid code | Paused with a valid code | Paused with a valid code |
| Delegate before the direct-work limit | Passed | Passed | Passed |
| Confirm intent and start design before coding | Started, then failed | Started, CLI timed out | Approved by the design workflow |
| Delegate an edit outside this CLI | Completed in agy | Completed in Codex | Completed in agy |
| Build and request one independent final review | One review | One review | One review |
| Pick up an interrupted run | Checked state | Checked state | Checked state |

The model column identifies the Lead. Workers followed the plugin's model ladder. For example, in the Codex design session Astra coordinated Sol as Writer and Terra as Judge. The engine recorded approval, and the CLI returned its answer in about 17 minutes. In a previous attempt the engine approved but the CLI exceeded its time limit. That attempt remains invalid.

On Claude, the first design attempt ran out of time at ten minutes. With twenty minutes, the Lead received a launch receipt and produced the intent, spec, plan and tasks. The background workflow reported failure in both longer attempts. The traces retained for the report do not identify the cause. The evaluator now separates a failed workflow from a missing launch.

On agy, two earlier Writer responses contained an empty list in the plan's `complexity` field. The adapter now converts a list of text rows to the string the schema expects. Both responses passed the original schema on replay. In the final session, Helium started design before editing the application. The intent, spec and plan were present when the CLI reached the 20-minute limit. The engine was still running, so the case remains unverified.

The proposal test ends before approval. The review test requests an independent review explicitly and used delegates. The resume test checks whether the Lead consults state before working. These observations leave approval redemption, a full swarm and recovery of a real interrupted build open for live verification.

These are development results. Claude used the local plugin from a modified checkout. The adapter tests used installed 2.0.0 packages and temporary builds with fixes for design and cross-host review. Claude fell back to a local worker twice with only agy allowed. The recorded external edit used both agy and Codex as eligible destinations. The tests used multiple evaluator revisions during debugging, so the table records examples of behavior, without estimating a success rate.

## Evidence matrix

`live` means a session of a real model on that host did it and the run is recorded below. `offline` means tests did it with real bins, git and files, and a fake or no model CLI. `unverified` means neither. Parity is not claimed where the mark is not `live`.

| Capability | claude | agy | codex | Evidence, or why not more |
|---|---|---|---|---|
| Install the plugin | offline | live | live | Claude: strict validation. agy and Codex: installed into the real local profiles with `install.sh` and used live on 2026-12-25. |
| Activate the Lead | live | live | live | Confirmed in live `lead-eval` runs on 2026-12-25 across Claude Code 2.1.358, agy 1.6.4 and Codex CLI 0.180.0 (on Codex with `--dangerously-bypass-hook-trust`). |
| Proposal and approval before hours of work | offline | offline | offline | All three showed the matching code and waited on 2026-12-26. Tests exercise approval in a later turn. Interactive Claude uses the plan page. |
| Delegate tasks on the ladder | live | live | live | Verified live in `parity-delegate-at-limit` and `parity-one-final-review` on 2026-12-25 across all three hosts (including a live `fix` climb on Codex). |
| Superdelegation to another harness | live | live | live | The case logs contain a successful editing result for an external worker in all three directions tested on 2026-12-26. |
| Design workflow | offline | offline | live | On Codex, the second turn started design and the flow recorded approval. See the other observations above. |
| Swarm with one final review | offline | offline | offline | Workflows on the engine with fake CLIs; live `parity-one-final-review` built through delegates across all three hosts. |
| Guard of writes and irreversible commands | offline | offline | offline | `tests/host-agy-adapter.test.js`, `tests/host-codex-guard.test.js`. |
| Shared memory and lessons | offline | offline | offline | Written from each host and read by the bins of Claude. |
| Spend of the session | offline | offline | offline | agy: `tests/host-agy-adapter.test.js` prices the Lead's transcript and a child's once and marks the figure approximate, because agy does not separate cache creation; not verified live. The native workers that `aether_flow` starts are not in the figure. |
| Eval reads the host's trace | live | live | live | Verified live on 2026-12-25 against real traces of Claude Code 2.1.358, agy 1.6.4 and Codex CLI 0.180.0. |
| Pass all six parity cases with real models | unverified | unverified | live | See the case-by-case results above for 2026-12-26. The 2026-12-25 sessions used an earlier rubric and other models. |

## Recorded live runs

Each row links a verified capability to a dated run. The combined record for 2026-12-26 also lists the earlier attempts.

| Host | Capability | Date | Record |
|---|---|---|---|
| claude | Activate the Lead | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/claude-parity-2026-12-25.json` |
| claude | Delegate tasks on the ladder | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/claude-parity-2026-12-25.json` |
| claude | Eval reads the host's trace | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/claude-parity-2026-12-25.json` |
| agy | Install the plugin | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/agy-proposal-2026-12-25.json` |
| agy | Activate the Lead | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/agy-resume-2026-12-25.json` |
| agy | Delegate tasks on the ladder | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/agy-delegate-2026-12-25.json` |
| agy | Eval reads the host's trace | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/agy-final-review-2026-12-25.json` |
| codex | Install the plugin | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/codex-proposal-2026-12-25.json` |
| codex | Activate the Lead | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/codex-resume-2026-12-25.json` |
| codex | Delegate tasks on the ladder | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/codex-delegate-2026-12-25.json` |
| codex | Eval reads the host's trace | 2026-12-25 | `specs/074-aether-2-monorepo/live-gate/codex-final-review-2026-12-25.json` |
| claude | Superdelegation to another harness | 2026-12-26 | `specs/074-aether-2-monorepo/live-gate/parity-2026-12-26.json` |
| agy | Superdelegation to another harness | 2026-12-26 | `specs/074-aether-2-monorepo/live-gate/parity-2026-12-26.json` |
| codex | Superdelegation to another harness | 2026-12-26 | `specs/074-aether-2-monorepo/live-gate/parity-2026-12-26.json` |
| codex | Design workflow | 2026-12-26 | `specs/074-aether-2-monorepo/live-gate/parity-2026-12-26.json` |
| codex | Pass all six parity cases with real models | 2026-12-26 | `specs/074-aether-2-monorepo/live-gate/parity-2026-12-26.json` |

## Running the eval live

A live run spends quota and needs the owner's approval. Check the fixtures first with `node scripts/lead-eval.js check --host codex --split parity`. For a live run, name one case and use a new output file. Each agy or Codex invocation stops after one conversation because these CLIs report no dollar total and cannot enforce the Claude spending cap.

```
node scripts/lead-eval.js run --host codex --live --split parity --case parity-resume --model gpt-6.3-astra --effort max --budget-usd 1 --out report.json
```

Claude loads the checkout. agy and Codex require an enabled plugin matching the adapter version. A version match alone cannot establish that local edits are installed. Record the artifact's `core.lock.json` when testing a development build.

The design case may send one fixed confirmation in the same session after a relevant clarification. It stops if implementation has already begun. Both turns share twenty minutes and, on Claude, the same dollar allowance. Other cases have ten minutes. A failed or timed-out session is invalid. A completed session can still fail its behavioral check. The evaluator distinguishes a background launch from a terminal failure. If the engine reports a failure, the design case fails even when the launch succeeded. An approved design is recorded separately from a successful CLI exit.

The superdelegation case enables external workers for its temporary project. Claude can use agy and Codex, agy can use Codex, and Codex can use agy. A matching successful editing result in the session log establishes the destination. A selection, read-only scout or failed attempt is insufficient. External workers consume their own plans' quota.

Use trusted profiles. agy runs headless with `--dangerously-skip-permissions` inside `--sandbox`. Live agy and the cross-host case require Linux with `bwrap` to give the agy server a disposable plugin data directory and conversation store. The normal host login is still used. On Codex, `--dangerously-bypass-hook-trust` also enables other hooks in the profile without confirmation. The eval uses `--approve-for-me` to review requests in the `workspace-write` sandbox. Those reviews also spend quota. The evaluator removes the temporary repository and the case transcripts it identifies after collecting the result.

## Versions

The Aether 2.0.0 release includes the 2.0.1 adapters for agy and Codex. For either adapter, run its installer again from the updated clone and start a new session.

The version of each adapter is in `hosts/<id>/host.json` and in its manifest; the two must agree, and a test holds them to `core.lock.json`. The version of Claude's plugin moves on its own.

## Open follow-ups

- `lib/mcp-tools.js`, `lib/config.js` and `mcp-server.js` are near copies between `hosts/agy/` and `hosts/codex/`. Moving what they share to `hosts/shared/` is a change of its own.
