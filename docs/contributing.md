---
title: Contributing
description: How to work on the Aether plugin in this repository, run its checks and cut a release.
order: 30
---

# Contributing

This page is for working on the plugin itself: trying a branch, running the checks and releasing. For the method the plugin follows, read [Methodology](methodology.md), and for what each release changed, the [Changelog](changelog.md).

## Development

The repository's own skills, `artificial-analysis`, `new-harness`, and `pxl`, live in `.agents/skills/`. Each entry in `.claude/skills/` is a relative symbolic link to that real copy; edit the files in `.agents/skills/`.

The plugins are `plugins/aether/` and `plugins/aether-ext/`, and the repository's `.claude-plugin/marketplace.json` lists both. An installed release is a copy in Claude Code's plugin cache, so work in the repository never changes it until you update. To try a branch:

    claude --plugin-dir <worktree>/plugins/aether --agent aether:lead --effort xhigh

That loads the tree for one session, in place of the installed release; with the launcher it is `aether-lead --plugin-dir <worktree>/plugins/aether`. Its data goes to `~/.claude/plugins/data/aether-inline/`, and its options are set apart, under `pluginConfigs["aether@inline"]` in your settings. The bins of a branch run by path: `node <worktree>/plugins/aether/bin/aether-plan check <plan>`.

    npm test              # scripts/run-tests.js isolates node --test "tests/*.test.js" and the fake model in a temporary directory
    npm run test:mod      # claude plugin test plugins/aether and plugins/aether-ext: the mods (usage meter, ops and delegation; the second plugin's tests)
    npm run validate      # node scripts/validate.js: claude plugin validate --strict on plugins/aether, plugins/aether-ext and the marketplace
    npm run check         # all three

`npm test` runs the bins, the libraries, the workflow scenarios and the documentation facts; it does not run the mod. `npm run test:mod` runs `claude plugin test plugins/aether`: the mod, with the usage meter, ops and delegation, on the test engine with a simulated model.

`npm run test:mod` also runs `claude plugin test plugins/aether-ext`, the tests of the second plugin.

Node.js 22 with no dependencies. The workflow's tests run its script in a harness with stubbed agents, so they spend no tokens. `node scripts/aa-pages.js read` reads Artificial Analysis model pages when the owner asks and writes the snapshot; `node scripts/refresh-lanes.js [--write]` reads the snapshot and, only with `--write`, writes the intelligence and the cost per task of every row with a page of `config/pairs.json` in one run, displays the recalculated ladder and does not save it; `node scripts/build-models-index.js` rebuilds the index from the snapshot without network.

### Evals

`plugins/aether/evals/` holds the plugin's behaviour suite for `claude plugin eval`, in early access in Claude Code 2.1.326. Each case is a folder with a `prompt.md` and its `graders/`. Each case runs with the plugin and without it, and the report gives the difference. The suite has two tags:

- `dormido`: five cases that check that Aether does nothing in a session that is not the Lead's. The answer is the same with and without the plugin, the trace never says `Aether mode is active`, no Aether skill is loaded, and a write goes through. They use no judge.
- `skills`: ten cases for the skills the model may pick by itself. Seven ask for the work of one of them (art-direction, constitution, specify, plan, tasks, models and skills), and three ask for something unrelated that must load none. Their `llm` graders call a judge.

```
claude plugin eval plugins/aether --tag dormido --allow-tools Write --model sonnet --max-cost-usd 3 --no-publish
claude plugin eval plugins/aether --tag skills --allow-tools Write --model sonnet --judge-model sonnet --max-cost-usd 10 --no-publish
```

Run them on the Lead's model, Sonnet (`agents/lead.md`), and judge on it too: the owner holds a finding measured on another model to be inadequate («cualqueir hallasgo que no se haya hehcom con ese modelo es inadecuado», 2026-11-17, issue #313). `claude plugin eval` has no effort option, so a run uses the model's default effort, not the Lead's `xhigh`. On 2026-11-17 the `skills` tag on Sonnet cost US$ 4.51.

A run spends the account's plan or API credit, and its results go to a `results/` folder beside the cases, which git ignores. A case cannot start its session as `aether:lead`, so the suite does not evaluate Aether mode itself.

#### The Lead Eval

Compare `bootstrapRules` across checkouts to identify the Lead's instructions before path substitution. `bootstrap` still checks the exact parts that a session received, including local paths. Older reports only have the latter.

For a user-facing comparison, run `node scripts/lead-eval.js check --host HOST --split parity` for each of `claude`, `agy` and `codex`. The six cases share prompts and grading. [Hosts](guide/hosts.md#running-the-eval-live) describes the extra permissions and quotas for live calls, the second turn of design and the evidence each case requires. An offline check exercises the fixtures. It cannot establish how a model behaves.

`scripts/lead-eval.js` evaluates Aether mode itself, which the suite above cannot start (spec 063). It is a development script: the installed plugin never loads it. Each case runs in a new temporary repository, once per model and repetition, and is graded on three separate questions: which route the Lead took (direct, delegate, swarm, fix, clarify or local), who did the core work (the Lead's own calls are told apart from its agents'), and whether the delivery is right.

- `node scripts/lead-eval.js list [--split pilot|holdout]` lists the cases: twelve `pilot` cases, two per category (direct work, research, implementation, escalation, swarm, exceptions), for tuning the rules, and six `holdout` cases that stay out of the tuning until a candidate is chosen.
- `node scripts/lead-eval.js check [--split pilot|holdout] [--plugin-dir DIR]` checks every case without a model: it builds the fixture, runs the real SessionStart hook as a plain session, where Aether must stay dormant, and as `aether:lead`, which must mark the session and deliver the bootstrap in its parts, and refuses an empty delivery. It proves the harness, not the behaviour of a model.
- `plan --model NAME --budget-usd TOTAL [--session-usd CAP] [--repeat N] [--effort LEVEL]` prints the sessions and the budget of each: the cap of every session, or else an equal share of the total; `run` with the same options and `--paid-call --out NEW_FILE` makes the live calls; `compare BEFORE.json AFTER.json` pairs two run reports of the same suite, split, effort, Claude Code version, repetitions and per-session cap, and prints both run totals without comparing them, because a session runs under its own cap alone (a report without `sessionUsd` falls back to its `perCase`); with `--regraded` it also pairs a regraded series (below) with a new run on the current suite, when the grader matches, and records that note in its output. Each side lists `overDelegation`: the cases that expect no delegate, swarm or fix and whose route dispatched anyway (`id#repeat`, with a count), beside its cost and duration totals.
- `node scripts/lead-eval.js history --dir DIR --from ISO --to ISO` counts, from local transcripts and with no model, what the Lead's main thread did and how often the direct-path warning fired, with the turns other thresholds would reach. It prints aggregates only; `--sample-per-stratum` and `--labels` compare its categories with labels a reviewer gave.

`subset REPORT --repeat N --out NEW_FILE` writes the rows of one repetition of a run report as a new report of one repetition (renumbered to 1, with its source's hash recorded), so a small pilot can be compared with one repetition of a series without rerunning it; the report itself is never changed.

`regrade REPORT --out NEW_FILE` applies the current rules to a live run report and writes a new file; the report is never changed. It recomputes only the route fields from the stored actions and keeps each row's first route fields under `original`, and the file records the source's hash, its suite and the grader's hash. A row it cannot regrade is kept as it was, marked `kept-original`. Grading also separates two kinds of escalation decision: `simulated`, a draft answered with no dispatch, which the rubric credits and which is not checked as a real delegation, and `executed`, a dispatch or fix attempted, which is graded as one. An edit inside an agent worktree (`.claude/worktrees/<id>/`) is classified by its path below that worktree, as the same path at the repository root would be, so code there counts as an edit and a document as a document. Each row also keeps `evidence`, counts only (the Lead's actions before and from its first dispatch, and a child's, by kind), and `authorship`: `child`, `lead`, `mixed` or `unknown`, which says who did the central work; a dispatch route passes only when a child did it, and the Lead's own edits before the first dispatch are reviewed as `lead-core-before-dispatch`. Each row also keeps `delegateLog`, counts only, read from the synthetic session's own delegate log: its `source` is `present`, `absent` (no log) or `incomplete` (an unreadable line, or a launch or verdict without its task, attempt or step), and it changes no verdict, status, quality or route. A repeated verdict line for one attempt is counted each time.

A live run is a paid call: it needs the owner's authorization and a budget. The evaluated Lead may run Bash and launch workflows, as in a real session, and reads the case's temp folder (the swarm's integration worktree sits next to the repository). The run does not use restricted mode, because isolated delegates need a trusted folder; `--setting-sources project` keeps the user's settings, instructions and memory out. After each case the run deletes the folder Claude Code writes for that case under `<config dir>/projects/`. The run starts no session that could take its spending past the total, records a session that reached its cap as `budget-cap` and goes on, and stops at the first session whose cost is unknown or whose Lead is not confirmed. It keeps a failed session (`invalid`) apart from a failure of behaviour, never counts a missing cost as zero, and writes a report without tool arguments, file names or answers. Reports stay out of git.

Take the number of a new `docs/decisions.md` entry when the change is integrated, not when the branch starts: if `main` moved since and the number is taken, renumber to the next free number before merging. `tests/docs-decisions.test.js` fails on a repeated number. A decision or issue about a change to a documented concept quotes the owner's decisive words; an issue about a third-party service gives the version, the date and the source of the fact it rests on.

#### Aether Benchmark

[The benchmark guide](../scripts/benchmark/README.md) covers the paired native and Aether trials on Claude Code, agy and Codex. Run `node scripts/benchmark.js check` without models. The optional `--ports` check loads the assembled adapters in `dist/agy` and `dist/codex` or trusted directories named by `--agy` and `--codex`. Live trials need dedicated laboratory profiles, explicit limits and `--paid-call`. The benchmark keeps session duration separate from measured decoding speed and preserves the Lead Eval's historical comparisons.

### Check the plan format

When you change the plan checker, the compiler or the format of a task, check that the plan format Aether builds from still reads correctly. Save this two-task plan as `tasks.md` anywhere. It is what the Writer produces for a plan, shortened: every task has the Aether fields, and there is an `## Aether Execution` section.

```
# Tasks: Greeting and farewell

## Task list

### Task 1: The greeting function

**Aether:**
- Area: greeting
- Owns: `src/greeting.js`, `test/greeting.test.js`
- Depends on: none

Write `greet(name)` in `src/greeting.js`. It returns `Hello, <name>!`.

### Task 2: The farewell function

**Aether:**
- Area: farewell
- Owns: `src/farewell.js`, `test/farewell.test.js`
- Depends on: none

Write `farewell(name)` in `src/farewell.js`. It returns `Goodbye, <name>!`.

## Aether Execution

- Test command: `npm test`
- Max agents: 20
```

Then run the plan checker on it. Inside a session it is on the `PATH`; outside one it is not, so use its path, as the paragraph after the output explains:

```
aether-plan check tasks.md
```

It prints one line of JSON and exits 0 when the plan is sound. For this plan it is:

```
{"ok":true,"tasks":2,"waves":[["task-1","task-2"]],"warnings":[]}
```

`waves` shows the swarm would run both tasks at the same time, because neither depends on the other and they own different files.

The commands of the plugin's `bin/` folder are on the `PATH` of the Bash tool in a session that has the plugin, so inside a session you type `aether-plan check tasks.md`. In a shell outside a session they are not on the `PATH`, and you run the file by its path. In a clone of this repository that is `node plugins/aether/bin/aether-plan check tasks.md`. If you installed from GitHub, the plugin's copy is in the Claude config dir, and the path is `node ~/.claude/plugins/cache/aether-plugin/aether/<version>/bin/aether-plan check tasks.md`, where `<version>` is the one `claude plugin list` shows. If you set `CLAUDE_CONFIG_DIR`, write that folder in place of `~/.claude`. If you installed from a clone's path, the plugin loads from the clone itself, so the clone's path above is the one.

This repository also declares project plan rules in `.specify/plan-rules.json`. Each rule is an object with either `adds` (literal paths in `Owns` not yet in the tree) or `changes` (existing files in `Owns`, including globs and folders), an `owns` array of required registration paths, and a `why` string. `aether-plan check` and `aether-plan compile` emit one warning per rule that a task (together with the tasks it depends on) does not meet; a malformed or invalid `.specify/plan-rules.json` is an error, and without the file nothing changes. Today the file holds three rules: adding under `plugins/aether/lib/**` requires owning `docs/reference/components.md`, adding under `plugins/aether/bin/*` requires owning `docs/reference/components.md`, and changing `docs/decisions.md` requires owning `docs/index.md`, `tests/docs-032.test.js` and `tests/docs-facts.test.js`.

### Release

From 1.0.0, a minor version (`1.Y.0`) does not break the compatible contract and only a major version (`X.0.0`) may; support for other hosts arrives in major versions, not in minor ones.

The 1.x contract covers the `aether-*` bins, the spec, plan and tasks formats, the `userConfig` options, and the formats of `~/.aether/` and `.agents/`.

For the update from 1.0.0 to 1.1.0, finish open work with its originating catalog. Once the release is available, use `claude plugin update aether@aether-plugin`. A pinned marketplace needs `aether--v1.1.0`. Restart the session. To return to 1.0.0, pin `aether--v1.0.0` and reinstall it for new work. Keep routed records with the version that created them.

To update from 0.56.0 to 1.0.0, run `claude plugin update aether@aether-plugin`. If the marketplace is pinned, first change its `ref` to `aether--v1.0.0` or remove it, then start a session to refresh the marketplace before running the command. To roll back, pin `aether--v0.56.0` and reinstall 0.56.0. Start a new session after either operation to load the selected version. Data written by 1.0.0 is only guaranteed readable to the extent that 0.56.0 already reads its format. See the [maintenance guide for the pin procedure](guide/maintenance.md#update-pin-roll-back-and-uninstall).

1. Before a minor release, confirm that it preserves the 1.x contract and that support for new hosts is reserved for major releases.
2. bump `"version"` in `plugins/aether/.claude-plugin/plugin.json`, the versions that `tests/launcher.test.js` and `tests/codex-release.test.js` pin, the current release in `docs/roadmap.md`, the `Version X.Y.Z` line of the README, the first `Version X.Y.Z:` line of the [changelog](changelog.md) and both version labels in `site/index.html` (header and footer). Include any `## Unreleased` entry in that changelog entry. The documentation and site tests check these values.
3. run `npm run check`; when an adapter changes, its version in `hosts/<id>/host.json` and in its manifest moves too, along with the version checks in `tests/host-agy-adapter.test.js` for agy, and `npm run assemble` builds the artifacts ([Hosts](guide/hosts.md#versions));
4. merge to `main`;
5. in the main checkout, run `claude plugin tag plugins/aether`, which creates the tag `aether--v<version>`;
6. push `main` and the tag;
7. users update with `claude plugin update aether@aether-plugin`.

## The website

`site/` is the project's landing page: static HTML, CSS and JavaScript with no build step and no dependencies, which also opens straight from `file://`. `index.html` holds the page and its Spanish copy, `app.js` holds both languages and the animations, `404.html` is the page GitHub Pages shows for a missing address, and `assets/` holds the images and the fonts with their licence texts. Nothing in it refers to a file outside `site/`.

To preview it, serve the folder and open the address it prints:

    python3 -m http.server -d site

The workflow `.github/workflows/pages.yml` deploys it: on a push to `main` that changes `site/` or the workflow itself, and by hand from the Actions tab, it uploads `site/` and publishes it with GitHub Pages. It uses no secrets. The workflow stays off until the repository variable `PAGES_ENABLED` is `true`. Pages must also be turned on once in the repository settings, with the source set to "GitHub Actions", and a private repository needs a plan that allows Pages (or has to be public). `tests/site.test.js` holds the folder to the rules above: every local link resolves, the only absolute addresses are this repository's and its Pages site, every image has an alt text, and no file is over 3 MB.

The images of the README live in `assets/readme/`: `banner.png`, `radar.png`, `mascot.gif` and `social.png`, the card that the site shares. The concepts, plates and work files they came from stay out of the repository.
