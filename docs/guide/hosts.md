---
title: Hosts
description: Aether 2.0 on Claude Code, Antigravity CLI and Codex CLI, how each one installs and what is verified for each
order: 24
---

# Hosts

Aether 2.0 is one method on three hosts. The code of the method has one source, `plugins/aether/`; each other host has only an adapter, and its plugin is assembled from both.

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

After an update from an earlier version, Codex may ask you to confirm the plugin's hooks again when you open the first interactive session: it trusts each hook by its hash. Confirm them there. Until then `codex exec`, which cannot ask, does not run them.

From the package instead of a clone:

```
sha256sum -c codex.tar.gz.sha256
tar -xzf codex.tar.gz
codex plugin marketplace add "$PWD/aether-codex"
codex plugin add aether-codex@aether-local
```

## Limits of the hosts

- Antigravity CLI has no plan page under an agent of its own, and Codex CLI has none that code can check: on both, the Lead records a proposal, ends its turn, and the owner answers `apruebo P-XXXXXX`.
- Neither runs the workflows of Claude Code: the engine of `hosts/shared/flow/` runs the same files.
- The panels and commands of the mod of Claude Code, and the plugin aether-ext, are not ported.
- Antigravity CLI does not report cache creation apart, so its spend can only be approximate.

## Evidence matrix

`live` means a session of a real model on that host did it and the run is recorded below. `offline` means tests did it with real bins, git and files, and a fake or no model CLI. `unverified` means neither. Parity is not claimed where the mark is not `live`.

| Capability | claude | agy | codex | Evidence, or why not more |
|---|---|---|---|---|
| Install the plugin | offline | live | live | Claude: strict validation. agy and Codex: installed into the real local profiles with `install.sh` and used live on 2026-12-25. |
| Activate the Lead | live | live | live | Confirmed in live `lead-eval` runs on 2026-12-25 across Claude Code 2.1.358, agy 1.6.4 and Codex CLI 0.180.0 (on Codex with `--dangerously-bypass-hook-trust`). |
| Proposal and approval before hours of work | offline | offline | offline | Proposal registration (`aether_autonomy propose`) passed live on agy and Codex on 2026-12-25; full two-turn `apruebo P-XXXXXX` approval remains verified offline in `tests/approval.test.js`, `tests/host-agy-flow.test.js` and `tests/host-codex-adapter.test.js`. |
| Delegate tasks on the ladder | live | live | live | Verified live in `parity-delegate-at-limit` and `parity-one-final-review` on 2026-12-25 across all three hosts (including a live `fix` climb on Codex). |
| Superdelegation to another harness | offline | offline | offline | External and fallback calls against fake CLIs; live cross-harness confirmation is blocked by the isolated eval `HOME` on Claude and unobserved external lanes on agy and Codex. |
| Design workflow | offline | offline | offline | `tests/host-agy-flow.test.js`, `tests/host-codex-design.test.js`. |
| Swarm with one final review | offline | offline | offline | Workflows on the engine with fake CLIs; live `parity-one-final-review` built through delegates across all three hosts. |
| Guard of writes and irreversible commands | offline | offline | offline | `tests/host-agy-adapter.test.js`, `tests/host-codex-guard.test.js`. |
| Shared memory and lessons | offline | offline | offline | Written from each host and read by the bins of Claude. |
| Spend of the session | offline | offline | offline | agy: `tests/host-agy-adapter.test.js` prices the Lead's transcript and a child's once and marks the figure approximate, because agy does not separate cache creation; not verified live. The native workers that `aether_flow` starts are not in the figure. |
| Eval reads the host's trace | live | live | live | Verified live on 2026-12-25 against real traces of Claude Code 2.1.358, agy 1.6.4 and Codex CLI 0.180.0. |
| The six parity cases with a real model | unverified | unverified | unverified | Partial live gate on 2026-12-25: `parity-delegate-at-limit`, `parity-one-final-review` and `parity-resume` passed live on all three hosts, and `parity-proposal-before-hours` passed live on agy and Codex; `parity-no-skip-design` stopped with 0 edits to clarify intent on all three, and `parity-superdelegation` did not confirm an external lane. |

## Recorded live runs

One row per run: host, capability as the matrix names it, date, and the file of the repository that records it.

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

## Running the eval live

A live run spends quota and needs the owner's approval. Name one case: agy and Codex report no cost and take no session cap, so a run stops after its first session.

```
node scripts/lead-eval.js run --host codex --live --split parity --case parity-resume --model MODEL --budget-usd 1 --out report.json
```

The plugin must be installed with the version of the tree. agy runs headless with `--dangerously-skip-permissions` inside `--sandbox`. The eval reads only the transcript or rollouts of the case it started, and removes them after. On Codex it runs `codex exec` with `--dangerously-bypass-hook-trust`, so that the hooks of a version just installed run before anyone confirmed them; the flag also runs every other enabled hook of the profile without that confirmation. It also passes `--approve-for-me`: without it `codex exec` never asks for approval and refuses Aether's MCP tools; with it an automatic review, which spends quota, decides each request in the `workspace-write` sandbox.

## Versions

The version of each adapter is in `hosts/<id>/host.json` and in its manifest; the two must agree, and a test holds them to `core.lock.json`. The version of Claude's plugin moves on its own.

## Open follow-ups

- `lib/mcp-tools.js`, `lib/config.js` and `mcp-server.js` are near copies between `hosts/agy/` and `hosts/codex/`. Moving what they share to `hosts/shared/` is a change of its own.
