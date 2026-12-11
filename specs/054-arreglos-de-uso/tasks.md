# Tasks 054: arreglos del análisis de uso

**Spec:** [spec.md](spec.md)

## Global Constraints

Every task follows these. `plan.md` holds the design and the reasons; this section holds the choices that tasks share so their pieces fit.

- **Test first.** Each fix starts with a test that fails with the condition of its issue (the commands, texts, numbers and ids the spec cites), then the fix. Where a requirement says that what is refused today stays refused (R3, R6, the second sentence of R8), the same task writes the test of that other half.
- **Pinned tests.** When a task changes a text, a verb, a count or a file list that an existing test pins, it changes that test, and the test is in its Owns. Before editing, search `tests/` for a fragment of the old text. The pins named in `plan.md` `## Files` are a start, not a complete list. Line numbers in the tasks and in the plan are read positions on branch `feat/054-arreglos-de-uso` (2026-12-10): confirm them before editing.
- **No real calls (R50).** No test or code path of this work calls agy, codex, grok, cursor or muse, or spends quota. Adapters are tested with the injected `exec` of `createAgy`, `createCodex`, `createGrok`, `createMuse` and `createCursor`, and with the texts of the issues as data. `tests/helpers.js` already points `AETHER_LANES_CONFIG` at a missing file; a test that names a lanes table says so itself. Tests use `tempDir` and `makeRepo` from `tests/helpers.js`, never the owner's data directory or checkout.
- **Reproduce before fixing (R8, R9, R10, R30).** The causes are not known. For each, write one test per hypothesis of the plan before touching code, fix only the ones that fail, and keep the test of every hypothesis that passed only if it pins a behavior that must stay. If none reproduces, limit the fix to what is observable (see the task) and write in the task's final line of the commit message that the cause is open.
- **Words.** Messages of the plugin, code comments, test names and docs are in English, like the rest of the plugin; the diary lines of autonomous runs stay in Spanish as they are today (`Aviso al dueño: …`). Where a task gives a message, use it as written.
- **Nothing outside the branch (R50, C20).** No task pushes, merges to `main`, tags, publishes or installs. No task writes under `specs/` or `.specify/`.
- **No new dependency.** Node 22, CommonJS in `plugins/aether/lib` and `bin`; `.mjs` and TypeScript only where the file already is. A new module of `plugins/aether/lib/` declares its family in its header comment and has its row in `docs/reference/components.md`.
- **Test commands.** `npm test` runs `tests/*.test.js`; `node --test tests/<file>.test.js` runs one file; the mod's `.test.ts` run with `npm run test:mod`, which the final `npm run check` also runs. A task whose files include a `.test.ts` runs `claude plugin test plugins/aether` (or `plugins/aether-ext`) before it ends.
- **Reversible defaults.** Where the spec is silent, the choice is in `plan.md` `## Assumptions`: the 24 h mark of an account refusal (`ACCOUNT_MARK_MINUTES = 24 * 60`), a space in `AETHER-OWNS` is refused and not read, an `aether-exam store` adds unless `--replace`, a pause is the status `paused`, a worktree of Aether is one under `<repo>/.aether/worktrees/<runId>/` with a `.git` file in its root.

## Aether Execution
- Test command: `npm test`
- Max agents: 200

## Checklist

- [ ] T001 [P] [US4] Compare "Unmerged work" with the remote's default branch in `plugins/aether/lib/continuity-notice.js` → Task 1
- [ ] T002 [P] [US9] Make `sweepStale` skip delegate runs and live runs and record pauses in `plugins/aether/lib/worktrees.js` → Task 2
- [ ] T003 [P] [US18] Write `scripts/validate.js` and point `npm run validate` at it in `package.json` → Task 3
- [ ] T004 [P] [US18] Skip `types/` in `tests/aa-single-reader.test.js` → Task 4
- [ ] T005 [P] [US14] Add the prices of `muse-wonder-full-1.0` and `gemini-4-argon-high` in `plugins/aether/config/prices.json` → Task 5
- [ ] T006 [P] [US14] Keep the first `startedAt` of a resumed session in `plugins/aether/lib/session.js` → Task 6
- [ ] T007 [P] [US18] Fix the minors of the plan and skill-brief modules in `plugins/aether/lib/skill-brief.js` → Task 7
- [ ] T008 [P] [US18] Fix the minors of the skill design, install and tree-clean modules in `plugins/aether/lib/skill-design.js` → Task 8
- [ ] T009 [P] [US18] Fix the minors of the swarm workflow in `plugins/aether/workflows/run.workflow.js` → Task 9
- [ ] T010 [P] [US18] Fix the test-only minors in `tests/seat-partial.test.js` and its neighbours → Task 10
- [ ] T011 [P] [US18] Fix the minors of the aether-ext stream and protocol in `plugins/aether-ext/hooks/stream.mjs` → Task 11
- [ ] T012 [P] [US18] Fix the model list and the picker minors in `plugins/aether-ext/hooks/register.mjs` → Task 12
- [ ] T013 [P] [US5] Say how `AETHER-OWNS` globs are separated in `plugins/aether/skills/using-aether/SKILL.md` → Task 13
- [ ] T014 [P] [US1] Let the guard pass reads and mentions and write the diary through a variable in `plugins/aether/lib/guard.js` → Task 14
- [ ] T015 [US3] Do not count the cleanup of a worktree of Aether as `delete` in `plugins/aether/lib/guard.js` → Task 15
- [ ] T016 [P] [US18] Fix `register.ops-run` and `register.brake-settings-start` in `plugins/aether/hooks/register.js` → Task 16
- [ ] T017 [P] [US6] Fix `delegate.answer` and deny a `begin` that timed out in `plugins/aether/hooks/delegate.mjs` → Task 17
- [ ] T018 [P] [US5] Refuse `AETHER-OWNS` entries with a space in `plugins/aether/lib/delegate-task.js` → Task 18
- [ ] T019 [P] [US7] Start no second run of a live attempt and write one result line in `plugins/aether/lib/delegate-run.js` → Task 19
- [ ] T020 [US8] Leave a log line for a refused `approve` in `plugins/aether/lib/delegate-approve.js` → Task 20
- [ ] T021 [P] [US10] Read relative quotes and apply a quote once in `plugins/aether/lib/autonomy.js` → Task 21
- [ ] T022 [P] [US11] Record the fate of each final-review finding and gate `finalize` in `plugins/aether/lib/report.js` → Task 22
- [ ] T023 [P] [US12] Ignore success texts of `PostToolUseFailure` in `plugins/aether/lib/observe-hook.js` → Task 23
- [ ] T024 [P] [US16] Write the account-refusal class and the long mark in `plugins/aether/lib/account-refusal.js` → Task 24
- [ ] T025 [US16] Keep the whole stderr and the account class of codex in `plugins/aether/lib/harness/codex.js` → Task 25
- [ ] T026 [US16] End a call refused by the account with its own status and mark the pair in `plugins/aether/lib/delegate-calls.js` → Task 26
- [ ] T027 [US17] Declare `reportsStopReason` in the adapters of `plugins/aether/lib/harness/` → Task 27
- [ ] T028 [US17] Refuse an empty or spaced `--stop-reason` in `plugins/aether/bin/aether-delegate` (minor 12 of #321; R42 is out, A132 stands) → Task 28
- [ ] T029 [US13] Tell the owner of a quota pause on screen in `plugins/aether/lib/autonomy.js` → Task 29
- [ ] T030 [US13] Resume a quota pause by itself in `plugins/aether/hooks/register.js` → Task 30
- [ ] T031 [US14] Count the Lead's spend against the dollar ceiling in `plugins/aether/lib/autonomy.js` → Task 31
- [ ] T032 [US14] Attribute a run to one session in `plugins/aether/lib/report.js` → Task 32
- [ ] T033 [US12] Make the calibration proposals measure what they say in `plugins/aether/lib/observe-digest.js` → Task 33
- [ ] T034 [US15] Add to the stored exam and keep a copy in `plugins/aether/lib/exam.js` → Task 34
- [ ] T035 [US18] Fix the minors of the design workflow, the lane schemas and the skill scout in `plugins/aether/workflows/design.workflow.js` → Task 35
- [ ] T036 [US18] Say the new behavior in the pages of `docs/guide/` and `docs/reference/` → Task 36
- [ ] T037 [US18] Write decisions A142 and A143, `AGENTS.md`, `docs/contributing.md` and `components.md` in `docs/decisions.md` → Task 37
- [ ] T038 [US18] Prepare version 0.50.0 in `plugins/aether/.claude-plugin/plugin.json` → Task 38
- [ ] T039 [P] [US18] Fix the setup minors of aether-ext in `plugins/aether-ext/lib/setup.mjs` → Task 39
- [ ] T040 [US13] Leave the wait of a quota pause out of the hours in `plugins/aether/lib/autonomy.js` → Task 40

### Task 1: «Unmerged work» against the remote

**Aether:**
- Area: continuity
- Owns: `plugins/aether/lib/continuity-notice.js`, `tests/continuity-notice.test.js`
- Depends on: none
- Serves: R7

**Interfaces:**

`lib/continuity-notice.js`: the list `MAIN_REFS` (`['origin/HEAD', 'main', 'master']`, line 19) becomes the ordered candidates `origin/HEAD`, `origin/main`, `origin/master`, `main`, `master`; the first that resolves in the repository (`git rev-parse --verify --quiet`, no `fetch`, no network) is the reference. `workLine` leaves out of its list every branch that is a main branch (`mainBranchNames` of `lib/continuity-store.js:172`, read only: this task does not edit that file), so that a local `main` ahead of the reference is never listed as unmerged. With no remote the behavior is today's.

**Tests (write first):** in `tests/continuity-notice.test.js`, with the file's own `world(t)` (a repo on `feature/x`, `w.repo.git(...)` returns the trimmed output, `w.put(note)` writes the earlier session's note, `w.run()` calls `notice` and returns `{ lines }`). `notice` returns an object with no work line unless an earlier note exists, so every test calls `w.put(...)` first and reads the `Unmerged work:` line from `lines`. The test file needs `execFileSync` from `node:child_process` and these two helpers (add them if it has none):

```js
const git = (dir, ...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
const commitFile = (repo, name) => { fs.writeFileSync(path.join(repo.dir, name), name); repo.git('add', name); repo.git('commit', '-q', '-m', name) }
const bareOrigin = (t) => { const dir = tempDir(t, 'origin-'); git(dir, 'init', '-q', '--bare', '-b', 'main'); return dir }
const workLine = (w) => w.run().lines.find((l) => l.startsWith('Unmerged work:')) || ''
```

```js
test('R7: a branch merged into origin/main is not listed when the local main is behind', (t) => {
  const w = world(t)
  w.repo.git('remote', 'add', 'origin', bareOrigin(t))
  w.repo.git('push', '-q', 'origin', 'main')               // a push leaves no refs/remotes/origin/HEAD
  const behind = w.repo.git('rev-parse', 'main')
  w.repo.git('switch', '-q', '-c', 'feat/done'); commitFile(w.repo, 'done.txt')
  w.repo.git('switch', '-q', 'main'); w.repo.git('merge', '-q', '--no-ff', 'feat/done', '-m', 'merge done'); w.repo.git('push', '-q', 'origin', 'main')
  w.repo.git('switch', '-q', '-c', 'feat/open'); commitFile(w.repo, 'open.txt')
  w.repo.git('branch', '-f', 'main', behind)               // nobody pulls in the main checkout: the local main goes back
  w.put({ branch: 'feature/x' })
  const work = workLine(w)
  assert.ok(work.includes('feat/open'), work)
  assert.ok(!work.includes('feat/done'), work)
  assert.ok(!/\bmain\b/.test(work), work)
})
test('R7: with no remote the comparison is with the local main, as before', (t) => {
  const w = world(t)                                        // no origin
  w.repo.git('switch', '-q', '-c', 'feat/done'); commitFile(w.repo, 'done.txt')
  w.repo.git('switch', '-q', 'main'); w.repo.git('merge', '-q', '--ff-only', 'feat/done')
  w.repo.git('switch', '-q', '-c', 'feat/open'); commitFile(w.repo, 'open.txt')
  w.put({ branch: 'feature/x' })
  const work = workLine(w)
  assert.ok(work.includes('feat/open') && !work.includes('feat/done'), work)
})
test('R7: a local main ahead of origin/main is not listed as unmerged work', (t) => {
  const w = world(t)
  w.repo.git('remote', 'add', 'origin', bareOrigin(t))
  w.repo.git('push', '-q', 'origin', 'main')
  w.repo.git('switch', '-q', 'main'); commitFile(w.repo, 'local.txt')   // main has a commit that is not pushed
  w.repo.git('switch', '-q', '-c', 'feat/open'); commitFile(w.repo, 'open.txt')
  w.put({ branch: 'feature/x' })
  const work = workLine(w)
  assert.ok(work.includes('feat/open'), work)
  assert.ok(!/\bmain\b/.test(work), work)
})
test('R7: notice runs no git fetch', (t) => { /* put a stub `git` first in PATH (or spy the runner of the module) that records its arguments; run the notice; assert none is `fetch` */ })
```

**Acceptance:** the four tests pass and the tests that were green stay green; the test of the first case fails on the unchanged code. `notice` runs no `git fetch`.

### Task 2: sweepStale: delegate runs, live runs, pauses

**Aether:**
- Review: xhigh — a wrong sweep removes the worktree of a run that is alive, and with it unmerged work
- Area: runs
- Owns: `plugins/aether/lib/worktrees.js`, `plugins/aether/lib/observe-baseline.js`, `plugins/aether/lib/run.js`, `plugins/aether/lib/autonomy.js`, `tests/wt-sweep.test.js`, `tests/layout-lanes.test.js`, `tests/autonomy-abandoned-run.test.js`, `tests/quota-brake-scenarios.test.js`
- Depends on: Task 21 — same file, `lib/autonomy.js`
- Serves: R17, R18, R19

**Lead's answer to the block of the first launch (2026-12-11):** `lib/lane-delegate.js:440` writes `graph.json` for every delegate run, so «a run with `graph.json` is a swarm run» never tells a delegate run apart. Tell it by the graph's shape instead: `plan: null` and one `task-1` whose `area` and `tierReason` are both `'delegate'`, which `isDelegateRunGraph` (`lib/autonomy.js:911`) already checks. `worktrees.js` cannot require `autonomy.js` (it would close the cycle `autonomy.js` → `report.js` → `worktrees.js` that `tests/guards.test.js` R14 refuses), and R15 refuses a helper defined twice: move `isDelegateRunGraph` to `lib/run.js`, export it there, and have both `autonomy.js` and `worktrees.js` require it from `run.js` (`autonomy.js` keeps no copy). The R17 test builds its fixture the way `lane-delegate.js` writes it. Drop the change to `savePatches` for a run without a graph (`worktrees.js:~1144`): keep its old behavior, since a real delegate run has a graph. Keep the R18 and R19 work of the earlier attempts.

**Interfaces:**

`sweepStale(cwd, { hours = 24, now, dataDir })` (`lib/worktrees.js:1397`) keeps its signature and its return value. Changes:

- R17: a run is a delegate run when its `<repo>/.aether/runs/<id>/graph.json` passes `isDelegateRunGraph(graph)` (`plan: null` and one `task-1` whose `area` and `tierReason` are both `'delegate'`; `lane-delegate.js:440-459` writes it so). `isDelegateRunGraph` moves from `lib/autonomy.js:911` to `lib/run.js` (exported there, which requires only `common.js`, so no cycle), and `autonomy.js` and `worktrees.js` both require it from `run.js`. A delegate run's worktree is cleaned as today, but no `abandoned` record is written (lines ~1451 and ~1465 of the read position). A graph that is readable and does not pass it is a swarm run. A run with no `graph.json`, or one that cannot be read or parsed, is neither: it is cleaned and recorded as today (`worktrees.js:1474` treats it as not a swarm run, so no `abandoned` record), and the sweep does not throw on it (read the file without `loadGraph`, which throws when the file is absent).
- R18: the `active` test (~1426-1432) adds two signs of life besides the directory's mtime: the newest file under `<dataDir>/usage/<session>/` of the run's session (read from the run's `state.json`) is within the window, or that session is the active one (`lib/session.js`: a mark whose `lastActivity` is within the window, or a live process). A live run is neither marked nor swept.
- R19: a run that was interrupted (`wasInterrupted`: it has `saved.json` or a quota pause names it) or is paused is recorded once with `status: 'paused'` in `runs.jsonl`, never `abandoned`. `paused` is neither `finalized` nor `abandoned`: `lastRecordStatus`, `hasRecordStatus` and `observe-baseline.js` count only what is theirs, so a `paused` line must not be read as either.

**Tests (write first):** build the fixture like `tests/wt-sweep.test.js` does (a throwaway repo, a data dir, `.aether/runs/<id>/` and `.aether/worktrees/<id>/…` with `utimes` set to 30 hours ago), and add:

```text
test('R17: the worktree task-1 of a delegate run is cleaned and leaves no abandoned record', ...)   // graph.json written as lane-delegate.js writes it (plan: null, tasks['task-1'] with area and tierReason 'delegate'); assert the worktree is gone and runs.jsonl has no line for the id
test('R17: isDelegateRunGraph is told by shape: a swarm graph, a graph with plan not null, and no graph are not delegate runs', ...)   // the helper, imported from lib/run.js
test('R17: a run with an unreadable graph.json is cleaned without an abandoned record and without throwing', ...)
test('R18: a swarm run with calls in the window is neither marked nor swept (20261129-072603-c8db)', ...)
  // graph.json, directory mtime 30 h old, state.json names session s9, usage/s9/<file> mtime now: sweepStale leaves the worktree and writes no record
test('R18: a swarm run whose session is the active one is not swept', ...)
test('R19: an interrupted swarm run is recorded once as paused (20261119-003054-1f9b)', ...)
  // graph.json and saved.json, old mtime: first sweep writes one { status: 'paused' } line, second sweep writes none, and no line has status 'abandoned'
test('R19: a paused line is not counted as finalized or abandoned by lastRecordStatus', ...)
test('a swarm run with no sign of life and no pause is still recorded abandoned', ...)  // the unchanged half
```

Change the swarm fixtures of `tests/layout-lanes.test.js:24` and `tests/autonomy-abandoned-run.test.js:224` to create a swarm-shaped `graph.json` (a `plan` that is not null, or a `task-1` with no `delegate` marker), so the shape rule reads them as swarm runs.

**Acceptance:** the new tests pass, the first four fail on the unchanged code, the pinned tests pass with their fixtures changed only as said. `tests/guards.test.js` is green (R14: no cycle `autonomy.js` → `report.js` → `worktrees.js`; R15: `isDelegateRunGraph` is defined once, in `lib/run.js`, and required by `autonomy.js` and `worktrees.js`; R18: nothing unused is left, so `autonomy.js` keeps no copy of the helper and keeps `isObject` in its import only while it still uses it, which it does at its other lines). `npm test` green.

### Task 3: validate script

**Aether:**
- Area: delivery
- Owns: `scripts/validate.js`, `package.json`, `tests/validate-script.test.js`, `tests/manifest.test.js`
- Depends on: none
- Serves: R47

**Interfaces:**

`scripts/validate.js` (CommonJS, no dependency, runs with `node scripts/validate.js`): runs `claude plugin validate <path> --strict --json` for `plugins/aether`, `plugins/aether-ext` and `.` (the marketplace), and exits 1 with the list of what is left when any report holds an error or a warning that is not one of the two named. It exports `unexpectedWarnings(report)`: the array of the messages of the errors and warnings of one report (in `manifest`, in each `contents[*]` and in `directory`, where the report has them) minus exactly two: the warning whose `path` is `bin` and whose message starts `claude.ai refuses a plugin with files in its bin/ folder`, and the one whose code is `ICON_MISSING`. `--strict` stays for everything else and for the marketplace. `package.json` `validate` becomes `node scripts/validate.js`; `test:mod` and `check` stay as they are.

First run `claude plugin validate plugins/aether --strict --json` once (a local read, no model call) to see the real shape of the report of Claude Code 2.1.341, and write the fake reports of the tests as trimmed copies of it.

**Tests (write first):** `tests/validate-script.test.js`, with fake reports and no call to `claude`:

```text
const { unexpectedWarnings } = require('../scripts/validate.js')
test('the bin/ warning and ICON_MISSING are accepted', () => { assert.deepEqual(unexpectedWarnings(REPORT_WITH_ONLY_THE_TWO), []) })
test('any other warning is returned', () => { /* the two plus a warning with another code and path: exactly that one comes back */ })
test('an error is returned even when it names bin', () => { ... })
test('a warning that starts like the bin one but has another path is returned', () => { ... })
test('the marketplace report is read with the same rule', () => { ... })
```

In `tests/manifest.test.js:111` change the pinned `validate` script to `node scripts/validate.js`.

**Acceptance:** the tests pass; `node scripts/validate.js` on this branch exits 0 with Claude Code 2.1.341 (run it once to check; it makes no model call) and `npm test` stays green. The script is not in `plugins/` and is not a bin.

### Task 4: aa-single-reader skips types

**Aether:**
- Area: delivery
- Owns: `tests/aa-single-reader.test.js`
- Depends on: none
- Serves: R46

**Interfaces:** the walk of `tests/aa-single-reader.test.js` (lines ~15-16) adds `types` to its skip list, as `tests/no-router.test.js:40` and `tests/tree-map.test.js:15` already do.

**Tests (write first):** add a case to the same file that creates `plugins/aether/.claude-plugin/types/x.d.ts` with the text `fetch(` in it inside a throwaway tree the walk is run on (export the walk function if it is not exported, or call the file's helper), and asserts the file is not read; first run the file with a real `plugins/aether/.claude-plugin/types/` present (generate it by hand: `mkdir -p`, a file with `fetch(`) and see the original fail, then remove what you made.

**Acceptance:** `node --test tests/aa-single-reader.test.js` passes with `plugins/*/.claude-plugin/types/` present; the directories you made are removed (they are not committed).

### Task 5: prices of two models

**Aether:**
- Area: report
- Owns: `plugins/aether/config/prices.json`, `tests/prices.test.js`, `tests/models-index-shipped.test.js`, `tests/muse-prices.test.js`
- Depends on: none
- Serves: R34

**Interfaces:** `config/prices.json` `models` gets entries `muse-wonder-full-1.0` and `gemini-4-argon-high`, with the figures of `config/models/aa-pages.json` (index `config/models/models.json`), in the shape of the neighbouring entries, and a source note in the pages block with the same form as `gemini-4-neon` (`checked`).

**Tests (write first):** in `tests/prices.test.js`: for each of the two ids, `models[id]` exists and has every price field the neighbouring entries have, as finite non-negative numbers; and a case with a usage line of each model passed through the pricing function of `aether-report` (`lib/report.js` `report`, or the price lookup it uses) gives a US$ figure and the entry is not listed as unpriced. In `tests/muse-prices.test.js` a case for `muse-wonder-full-1.0`.

**Acceptance:** the tests pass and fail before the entries; `tests/prices.test.js`, `tests/models-index-shipped.test.js` and `tests/muse-prices.test.js` are green.

### Task 6: a resumed session keeps its startedAt

**Aether:**
- Area: report
- Owns: `plugins/aether/lib/session.js`, `tests/session.test.js`
- Depends on: none
- Serves: R35

**Interfaces:** `markSession(dataDir, id, …)` (`lib/session.js:223-235`) writes `startedAt: now` only when the file `sessions/<id>.json` does not exist or has no valid `startedAt`; when it has one, that value stays. Every other field is written as today.

**Tests (write first):** in `tests/session.test.js`:

```text
test('R35: resuming a session keeps the startedAt of its first start', (t) => {
  const data = tempDir(t, 'data-')
  markSession(data, 's1', 1000)       // the clock is the third, positional argument: markSession(dataDir, id, now = Date.now(), options)
  markSession(data, 's1', 5000)
  assert.equal(readMark(data, 's1').startedAt, 1000)   // readMark is exported by lib/session.js; the file holds a number
})
test('a damaged file gets a new startedAt', ...)
test('a first start writes startedAt now', ...)
```

The two other tests use the same call shape: a damaged file (write `{` to `sessions/s1.json`, then `markSession(data, 's1', 7000)`) gets `startedAt` 7000; a first start `markSession(data, 's2', 2000)` writes `startedAt` 2000.

**Acceptance:** the tests pass, the first fails before the fix; `tests/session.test.js` is green. (`tests/session-capture.test.js` is read only by this task.)

### Task 7: minors of the plan and skill-brief modules

**Aether:**
- Area: skills-plan
- Owns: `plugins/aether/lib/skill-brief.js`, `plugins/aether/lib/plan-compile.js`, `plugins/aether/lib/plan-requirements.js`, `tests/aether-plan.test.js`, `tests/plan-requirements.test.js`, `tests/skill-brief.test.js`, `tests/defect-045-skill-delivery.test.js`, `tests/defect-045-skill-match.test.js`
- Depends on: none
- Serves: R43

**Interfaces:** the eight minors of #321, each as its issue proposes:

- 16 (`plan-compile.js:34`): the shared `USAGE` names `aether-plan skills find|install|discard`.
- 17 (`plan-requirements.js:46`): the local usage constant is deleted; `requirements` prints the shared `USAGE` and exits 1 both when the argument is missing and when there are too many.
- 34 (`skill-brief.js:525`): a pattern with a dot (`.js`) in the literal mention matches only when followed by a non-alphanumeric character or the end of the text (so `.js` does not match `package.json`).
- 35 (`skill-brief.js:337`): `selectSkills` gets the manual skills by calling `loadSkills(names, options)` and drops its copy of the validation.
- 36 (`plan-compile.js:470`): `recordUse` in `compile` passes `repo: repo.mainRoot`.
- 37 (`skill-brief.js:101`): the git roots are computed once per `selectSkills` and passed to `listProjectSkills` and `resolveSkill`, with no process per install record.
- 38 and 39: the missing test and the false comment, in the tests that own them.

**Tests (write first):**

```js
// tests/aether-plan.test.js, in the R7 case: the usage text names `aether-plan skills find|install|discard`
// tests/plan-requirements.test.js: `requirements a b` exits 1 and prints the shared USAGE; no argument does the same
// tests/skill-brief.test.js: a skill whose trigger is `.js` is not selected by a brief that names `package.json`, and is by one that names `app.js`
// tests/skill-brief.test.js: selectSkills with manual names validates through loadSkills (spy on it or give one invalid name and read the same error loadSkills gives)
// tests/skill-brief.test.js: during one selectSkills call the git root is asked once (count the child processes with an injected runner or compare the roots calls)
// tests/defect-045-skill-delivery.test.js: compile with one valid and one corrupt automatic skill that both match: the brief carries only the valid one; and the use record carries repo = the main root (minor 36)
// tests/defect-045-skill-match.test.js: the comment is rewritten: "Handle is the only domain word and with N<2 the condition does not fire"
```

**Acceptance:** each test passes and the ones for 16, 17, 34, 36, 37, 38 fail before their fix; the five test files are green.

### Task 8: minors of skill-design, skill-install, tree-clean

**Aether:**
- Area: skills-plan
- Owns: `plugins/aether/lib/skill-design.js`, `plugins/aether/lib/skill-install.js`, `plugins/aether/lib/tree-clean.js`, `tests/skill-design.test.js`, `tests/skill-install.test.js`, `tests/tree-clean.test.js`, `tests/session-start-tree.test.js`, `tests/defect-046b-amendment.test.js`
- Depends on: Task 2 — `tests/wt-sweep.test.js` reads `tree-clean.js`, and Task 2 owns that test
- Serves: R43

**Interfaces:** minors 40 to 43 of #321, the first of the 046 comment and the three of the amendment's second to fourth items:

- 40 (`skill-design.js:445`): `copyReviewed` failing calls `installLib.removeDir(dir)` before it returns its error.
- 41 (`skill-install.js:101`): `codeReview` refuses any path with a `.git` or `node_modules` segment.
- 42 (`skill-design.js:516`): the dispatch of `main` is in a `try/catch` that prints `{ ok: false, errors: [message], warnings: [] }` and returns 0.
- 43 (`skill-design.js:361`): at most 3 downloads per topic inside the candidate loop.
- 046 comment 1 (`skill-design.js:38`): the comment of `pendingRootOf` no longer says `intent.md` is read from the worktree.
- amendment 2 (`skill-design.js:385`): the `not searched: limit 5` entries of `skipped` are written once per call, not once per topic.
- amendment 3 (`tree-clean.js:254`): an empty `skill-review/` is removed only when this sweep removed at least one entry of it.
- amendment 4 (`tests/tree-clean.test.js:232`): a test of the branch where `git worktree list` fails.

**Tests (write first):**

```js
// tests/skill-design.test.js: a failing copyReviewed leaves no downloaded folder (assert the dir is gone)
// tests/skill-design.test.js: a find that throws prints one JSON line { ok:false, errors:[…], warnings:[] } and exits 0
// tests/skill-design.test.js: with 5 candidates of one topic, 3 downloads happen
// tests/skill-design.test.js: two topics beyond the limit leave one `not searched: limit 5` entry in skipped
// tests/skill-install.test.js: a skill with `node_modules/x.js` or `.git/config` is refused by codeReview
// tests/tree-clean.test.js: an empty skill-review/ younger than the sweep, with nothing removed from it, stays; one from which an entry was removed goes
// tests/tree-clean.test.js: when `git worktree list` fails the sweep reports it and removes no worktree
```

**Acceptance:** the tests pass and fail before their fix; `tests/defect-046b-amendment.test.js`, `tests/session-start-tree.test.js` and the other owned tests are green.

### Task 9: minors of the swarm workflow

**Aether:**
- Area: workflows
- Owns: `plugins/aether/workflows/run.workflow.js`, `tests/defect-045-review.test.js`
- Depends on: none
- Serves: R43

**Interfaces:** minors 18 to 21 of #321:

- 18 (`run.workflow.js:2037`): the note of the summary interpolates `${MINOR_CAP}` instead of the literal 10.
- 19 (`:2030`): the two `return` that repeat the same result become one, with `...(minorsOmitted > 0 ? { minorsOmitted } : {})` and `summary` computed before it.
- 20 (`:1948`): the comment cites «#316, hallazgo 8 (spec 045 R8)».
- 21: `tests/defect-045-review.test.js:55` gets cases of exactly 10 and of 11 minors, and a `critical` placed after the tenth minor.

**Tests (write first):** the cases of 21 (10 minors: none omitted; 11: one omitted and the note names `MINOR_CAP`'s value; 10 minors followed by a critical: the critical is kept); a case that the summary note's number follows `MINOR_CAP` (read the constant's value and assert the note contains it).

**Acceptance:** `node --test tests/defect-045-review.test.js` passes; `tests/workflow-review-once.test.js` and `tests/workflow-review-scope.test.js` stay green (read only).

### Task 10: test-only minors

**Aether:**
- Area: tests
- Owns: `tests/defect-045-skills-docs.test.js`, `tests/review-verdict-rule.test.js`, `tests/seat-partial.test.js`, `tests/muse-models.test.js`, `tests/defect-045-muse.test.js`, `tests/muse-fake.js`, `tests/model-watch.test.js`
- Depends on: none
- Serves: R43

**Interfaces:** minors 2, 4, 7, 8, 31, 32 and 33 of #321. No file outside `tests/` changes.

- 2: `tests/defect-045-skills-docs.test.js:17` asserts the phrase «reach delegates and the units of a plan by themselves» in the guide and rejects «leaving the delegate's brief unaltered».
- 4: `tests/review-verdict-rule.test.js:36` extracts `sectionOf(text)`, uses it for `section` and for the moved text, and compares with it in the new case.
- 7: `tests/seat-partial.test.js:516`: after reading the id from `seat-start`, register a `t.after` that reads the seat's `pid` file and sends `SIGKILL` to the group, ignoring the error when it is gone.
- 8: `tests/seat-partial.test.js:173`: the comment of `releaseRepo` covers both callers: a killed runner may leave its worktree or a git lock, and the helper removes both.
- 31: `tests/muse-models.test.js:137`: a fake with `trap '' TERM` that stays alive; `assertGone` that its process is gone after the timeout (the SIGKILL path).
- 32: export `fakeMuse` from the new `tests/muse-fake.js`, use its `five` mode in `tests/defect-045-muse.test.js`, delete the copy and the unused `FIVE_IDS` export from `tests/muse-models.test.js`. (`tests/muse-fake.js` is a helper: it has no `.test.js` and `npm test` does not run it.)
- 33: `tests/model-watch.test.js`: relabel lines 235, 256 and 280 as R16 and 304 as R15.

**Tests (write first):** these changes are the tests; the check is that each changed test still passes, and the new ones (7's `t.after`, 31) pass and would fail if their behavior broke (31: a fake that dies on TERM would not exercise the SIGKILL path; assert the fake ignored TERM first).

**Acceptance:** the seven owned test files pass with `node --test`; no process of a test stays alive after the run (`pgrep -f` the fake's name finds none).

### Task 11: aether-ext stream and protocol minors

**Aether:**
- Area: ext
- Owns: `plugins/aether-ext/hooks/stream.mjs`, `plugins/aether-ext/hooks/protocol.mjs`, `tests/aether-ext-stream.test.js`, `tests/aether-ext-protocol.test.js`, `tests/aether-ext-plugin.test.js`
- Depends on: none
- Serves: R44

**Interfaces:** the minors of #331:

- 1 (`tests/aether-ext-plugin.test.js:43`): the import regex also sees a side-effect `import '...'` and an absolute path or a `file:` URL.
- 2 (`:50`): the R21 network test no longer repeats `tests/aa-single-reader.test.js:24-31` (call or share that scan, or delete the duplicate and say so in a comment).
- 5 (`stream.mjs:91`): a context overflow that arrives inside a 200 stream (an `error` event of the stream) is marked `contextExceeded: true` in the child's `error` line.
- 6 (`protocol.mjs:72`): a message that ends up empty is dropped, not turned into an empty text block (which the Messages API refuses).
- 7 (`protocol.mjs:196`): the rewrite of `end_turn` to `tool_use` when there are tool calls has its own test.
- 8 (`tests/aether-ext-stream.test.js:63`): tests of the brief's rules: missing url, missing model, the cut of the query in a non-200 body, https.
- 9 (`stream.mjs:69`): a user and password inside the URL are never sent as an `Authorization` header (strip them, and send only `x-api-key`).
- Unit minors: a test of the flush of the last line and of the null `stop_reason` default (task-2); the cut of the search that can hide the host in a query without a key name (task-6): the host is always shown in an error text, never the path or query.

**Tests (write first):** one failing test for each of 5, 6, 7, 8 (four cases), 9 (a url `https://user:pw@host/v1` sends no `Authorization` header and the error text names `host` only), the flush and the null stop reason, and the host-in-query case (an error for a URL whose query has no key name still shows only the host); and for 1: a fixture with `import './side.mjs'`, with `import '/abs/x.mjs'` and with `import 'file:///x.mjs'` is flagged.

**Acceptance:** `node --test tests/aether-ext-*.test.js` passes; no secret appears in any error text the tests produce (assert it in 9).

### Task 12: aether-ext model list and picker minors

**Aether:**
- Area: ext
- Owns: `plugins/aether-ext/hooks/register.mjs`, `plugins/aether-ext/hooks/models.mjs`, `plugins/aether-ext/hooks/register.test.ts`, `tests/aether-ext-models.test.js`, `tests/aether-ext-module.test.js`
- Depends on: none
- Serves: R45

**Interfaces:** (the points 1 to 3 of #333 are in these files, not in `lib/model-listing.js`, which is the reader of `aether` and is not touched. The setup minors of #331 are Task 39.)

- R45 point 1: `fetchModelList` (`hooks/register.mjs`) catches a failure to spawn and a failure of the child's stream, and answers that the list is not available (the same text it uses today for an unavailable list), so `/aeth-ext models` and `/aeth-ext model <id>` never reject.
- R45 point 2: `fetchModels` (`hooks/models.mjs`) listens to `res.on('close')` and checks `res.complete`: a 200 answer that drops mid-body fails at once, not after the 10 s timeout, like `hooks/stream.mjs`.
- R45 point 3: `tests/aether-ext-module.test.js` gets the two cases: moving between picker pages while the external model is off leaves it off; a list of 64 or fewer renders its label without a page suffix.
- #333 point 4 (the picker drawn closed after a page change) is a Proposal: check it, and when the module is the cause fix it with a test; when it is the client's, change nothing and say so in the commit message.

**Tests (write first):**

```text
test('R45: /aeth-ext models answers that the list is not available when spawn throws', ...)    // fake $.process.spawn that throws
test('R45: ... when the child stream throws while it is read', ...)
test('R45: fetchModels fails at once when a 200 answer is cut before it completes', ...)       // fake server that destroys the socket mid-body; assert it rejects well before 10 s
test('R45: moving between picker pages with the external model off leaves it off', ...)
test('R45: a list of 64 or fewer renders its label with no page suffix', ...)
```

**Acceptance:** the listed tests pass and fail before the fix; `node --test tests/aether-ext-models.test.js tests/aether-ext-module.test.js` and `claude plugin test plugins/aether-ext` are green.

### Task 13: AETHER-OWNS rule in the skill

**Aether:**
- Area: delegates
- Owns: `plugins/aether/skills/using-aether/SKILL.md`, `tests/using-aether-030.test.js`, `tests/delegates-docs.test.js`
- Depends on: none
- Serves: R12, R43

**Interfaces:** `skills/using-aether/SKILL.md`: line ~132 states that the globs of `AETHER-OWNS` are separated by commas, never by spaces. Minor 3 of #321: add `, unless owner-placed` after `only when none can` on line ~120, and give back `the task's name. ` to line ~131. Each part of the bootstrap stays within 9,800 characters.

**Tests (write first):** in `tests/using-aether-030.test.js`: the skill text contains «separated by commas, never by spaces» (write the sentence you put in the skill and assert it whole); the text of line 120 contains `only when none can, unless owner-placed`; line 131 has `the task's name. `; and each of `aether-session-start --part 1`, `--part 2`, `--part 3` prints at most 9,800 characters (the test already measures; keep it and read the margin).

**Acceptance:** the three part sizes are within 9,800; `tests/using-aether-030.test.js` and `tests/delegates-docs.test.js` pass.

### Task 14: guard, reads, mentions and the diary

**Aether:**
- Review: xhigh — a mistake lets a write to the autonomy registry, the grants or the settings of Claude Code pass the guard
- Area: guard
- Owns: `plugins/aether/lib/guard.js`, `tests/guard-readonly.test.js`, `tests/guard.test.js`, `tests/guard-claude.test.js`, `tests/guard-diary.test.js`, `tests/defect-045-guard.test.js`, `tests/guard-heredoc.test.js`
- Depends on: none
- Serves: R1, R2, R3, R4, R43

**Interfaces:** in `lib/guard.js` (positions of reading: `protectedMention` :613, `claudeConfigWrite` :652, `trustedWrite` :1002, `READ_COMMANDS` :502, `writeTargets` :645-649, `hasUnresolvedRedirect` :771, `collectWords` :427, `tidyTargetsOf` :938).

- `lineOnlyReads(command)`: reads the line by segments (`commandSegments`) and answers true when every segment is one of: a command of `READ_COMMANDS`; `sed` without `-i` or `--in-place` (reuse `isSedInPlace`) **and** whose script holds no `w`, `W` or `e` command and no `s///w` or `s///e` flag (`isSedInPlace` checks only `-i`, `lib/guard.js:724`, so `sed -n 'w <path>' x` would otherwise pass as a read); a `find` or `gh issue|pr` that only reads (reuse `isReadOnlySegment`); `jq`, `wc`, `sort`, `ls`; `node -e <code>` whose text has none of `writeFile`, `appendFile`, `rm`, `unlink`, `rename`, `copyFile`, `createWriteStream`, `mkdir`, `child_process`, `spawn`, `exec`; a read-only `git`. Redirections are still examined by `redirectTargets` before this exception, so `grep … > run.json` is refused. A read redirected anywhere other than `/dev/null` or a file descriptor (`2>&1`) is not `lineOnlyReads` when the line names a protected path: `cat grants.json > /tmp/copy` stays refused. Decision: the spec is silent on it; refusing is the reversible default (it is today's behavior, pinned at `tests/guard.test.js:895`, and a copy of the registry out of its folder is not a plain read), and it is recorded in `plan.md` `## Assumptions` and in the questions to the owner.
- R2: `writeTargets` no longer takes every word of a command that is not a read: a `git commit -m "…~/.claude/settings.json…"` or a verdict whose text names the path writes nothing there. Only redirections, the operands of the `WRITE_COMMANDS`, `tee`, `sed -i`, `git rm|mv`, `cp` and `mv` (as destination) and a `node -e` that writes count. The mention exemption is narrow: it covers only the value of `-m`/`--message` of `git commit`, of `--body`/`-b`/`--title` of `gh issue|pr create|comment|edit`, and of `--text` of `aether-delegate verdict|answer`. Everything else that names a protected path as a word stays refused: `echo 'a; b' grants.json`, `./aether-autonomy grant --quote "grants.json"` and the other unauthorized wrappers of `tests/guard.test.js:~885-890` (`FOO=1 node … grant --quote`, `…; ls`). **Existing denials that R2 turns into passes:** `tests/guard.test.js:865` (`git commit -m "document grants.json"`) and `:866` (`gh issue create --body "grants.json and run.json"`) are exactly this case; this task (it owns that file) moves those two entries out of the deny list into a pass assertion. Every other entry of that list keeps its denial, including `:894` (`sed -n 'w .aether/autonomy/grants.json' x`) and `:895` (`cat .aether/autonomy/grants.json > /tmp/copy`).
- R4: before deciding, resolve the `VAR=value` assignments of the same line that precede the redirection (no command expansion) and substitute `$VAR` and `${VAR}` in the redirection targets. When the value resolves to the `diary.md` or `brief.md` of a run, it is allowed as with Write (never for the Examiner, as today); when it points to another protected path it is refused; a variable that cannot be resolved stays unresolved.
- Minor 14 of #321: a word of `WRITE_COMMANDS` counts only in command position of its segment, or as the command that `xargs` runs.
- The three commands «that looked irreversible» (`grep`, `ls .claude`, the read of a docx; take the exact text from `gh issue view 345`) are reproduced against `irreversibleClasses`; the cause is found when reproducing and fixed in `collectWords` or `tidyTargetsOf`, where the scan takes a reading operand for a deletion target.
- Minor 15: remove `PLUGIN`, `decide`, `irreversibleClasses`, `readPending` and `ROOT` from the imports of `tests/defect-045-guard.test.js`.

**Tests (write first):** `tests/guard-readonly.test.js`, with `decideBash` (see how `tests/guard-diary.test.js` builds its calls), the paths as data, `A = <repo>/.aether/autonomy/auto-1`:

```js
const PASS = [
  `grep -rl 'no-channel' ${A}/.. | wc -l`, `cat ${A}/run.json`, `ls ${A}`, `jq . ${A}/grants.json`, `wc -l ${A}/trusted.json`,
  `sed -n '1,20p' ~/.claude/settings.json`, `sed -n '1,20p' ${A}/grants.json`, `node -e "console.log(require('${A}/run.json'))"`,
  `git commit -m "see ~/.claude/settings.json and ${A}/run.json"`,
  `git commit -m "document grants.json"`, `gh issue create --body "grants.json and run.json"`, // were denials at guard.test.js:865-866
  `aether-delegate verdict --task t --text "the file ${A}/run.json is read only"`,
  `ls .claude`, `grep -n x ~/.claude/hooks/a.sh`,
]
const REFUSE = [
  `echo x > ${A}/run.json`, `echo x >> ${A}/grants.json`, `echo x | tee ${A}/trusted.json`, `sed -i s/a/b/ ${A}/run.json`,
  `sed -i s/a/b/ ~/.claude/settings.json`, `rm ${A}/run.json`, `mv /tmp/x ${A}/run.json`, `cp /tmp/x ${A}/grants.json`,
  `cp /tmp/x ~/.claude/hooks/a.sh`, `grep x file > ${A}/run.json`,
  `node -e "require('fs').writeFileSync('${A}/run.json','x')"`, `cat /tmp/x > ~/.claude/settings.json`,
  `sed -n 'w ${A}/grants.json' x`, `sed -n '1w ${A}/run.json' x`, `sed 's/a/b/w ${A}/run.json' x`,   // a sed script that writes is a write
  `cat ${A}/grants.json > /tmp/copy`,                                                                  // a copy out of the folder stays refused (decision above)
  `echo 'a; b' grants.json`, `./aether-autonomy grant --quote "grants.json"`,                          // a word that is not the value of a message flag
]
```

Each `PASS` entry gives `null` from `decideBash` and each `REFUSE` entry gives a `{ reason }`; the same two lists run again with the agent type of a read-only delegate (as `tests/guard-claude.test.js` builds it) and keep the same answers. The diary commands are not in these lists: they have their own tests, below. Diary tests: `D=${A}/diary.md && cat > $D` is allowed for the Lead and refused for the Examiner; `D=${A}/run.json && cat x > $D` is refused; `cat x > $UNSET` stays refused. Label tests: `git commit -m "write"` is not refused for the word; `xargs rm x` still counts. Reproduce the three commands of #345 as `irreversibleClasses` cases that give `[]`.

**Acceptance:** all new tests pass; every `REFUSE` entry is refused by the unchanged guard too, so none is weakened (check it by running the list on the unchanged code: the only denials that change are the `PASS` entries). The six owned existing test files pass, with `tests/guard.test.js:865-866` moved as said and no other denial of it touched. `npm test` green.

### Task 15: guard, a worktree of Aether is not delete

**Aether:**
- Review: xhigh — a mistake lets a destructive git command in the owner's checkout pass unrecorded
- Area: guard
- Owns: `plugins/aether/lib/guard.js`, `tests/guard-worktree.test.js`, `tests/guard-tidy.test.js`
- Depends on: Task 14 — same file, `lib/guard.js`
- Serves: R5, R6

**Interfaces:** `isAetherWorktreeDir(dir)`: true when the directory in which the segment runs (`gitDirOf(sequence, git.dirs)`, already resolved with `path.resolve`) is under `<repo>/.aether/worktrees/<runId>/…` and the root of that copy has a `.git` **file** (a linked copy, not a checkout). In `collectWords` (:427), when the segment is `git reset --hard` or `git merge --ff-only` (only those) and `isAetherWorktreeDir` holds, the `delete` and `merge-main` matches are not added. Everything else is as it is: `rm -rf`, `git clean`, `git branch -D`, `git reset --hard` in the main checkout or in the owner's `.worktrees/`, and the same command with `-C` to another path. When in doubt (an unresolved path, `$`, no `.git`), `delete`.

**Tests (write first):** `tests/guard-worktree.test.js`, with a real throwaway repo (`makeRepo`) and `git worktree add` for `<repo>/.aether/worktrees/run1/task-1` and for `<repo>/.worktrees/mine`:

```text
test('R5: git reset --hard in a worktree of Aether is not delete', ...)           // irreversibleClasses(cmd, cwd=that worktree) -> []
test('R5: git merge --ff-only in a worktree of Aether is neither delete nor merge-main', ...)   // use a branch named main in that copy if git allows, else master/main-like name the guard reads
test('R6: the same commands in the main checkout stay delete / merge-main', ...)
test("R6: ... in a worktree the owner opened under .worktrees/ stay delete", ...)
test('R6: git -C <other path> reset --hard run from a worktree of Aether stays delete', ...)
test('R6: rm -rf, git clean -fd and git branch -D keep their class inside a worktree of Aether', ...)
test('a directory under .aether/worktrees/ with no .git file is not a worktree of Aether', ...)
test('a path with $ or unresolved stays delete', ...)
```

Also decide the class that really comes out for `merge --ff-only` today (the plan's Risks: it is `merge-main` when the branch is `main`/`master`) and fix the test's expectation to that real class.

**Acceptance:** the tests pass and the first two fail before the fix; `tests/guard-tidy.test.js` (lines ~80-85, ~126-130) and `tests/guard.test.js` stay green (read only for the second); nothing is added to `.aether/pending.jsonl` by the cleanup in a worktree of Aether in `AETHER_IRREVERSIBLE=enforce` (assert it through `decideBash`).

### Task 16: register.ops-run and brake-settings-start

**Aether:**
- Area: mod
- Owns: `plugins/aether/hooks/register.js`, `plugins/aether/hooks/ops.test.ts`, `plugins/aether/hooks/fault-trace.mjs`, `plugins/aether/lib/observe.js`, `plugins/aether/lib/autonomy-command.js`, `tests/fault-sites.test.js`, `tests/fault-trace.test.js`, `tests/observe-fault-kind.test.js`, `tests/quota-brake-settings.test.js`
- Depends on: Task 21 — `lib/autonomy-command.js` is owned there too (the `extend` verb)
- Serves: R8, R9

**Lead's answer to the block of the first launch (2026-12-11):** yes, the system code of a `spawn-failed` fault (ENOENT, EAGAIN, E2BIG) goes in `hooks/fault-trace.mjs` (`errorKind` and `FAULT_KINDS`), now in Owns with the tests that pin `FAULT_KINDS`. `lib/observe.js:19` holds a copy of `FAULT_KINDS` (it filters with it in `readFaults`, :113, and cannot import the mod's ESM file), and `tests/observe-fault-kind.test.js:45-50` fails when the two differ: both lists change together, and `lib/observe.js` is in Owns for that. `observe-digest.js` and `observe-read.js` (Task 33) need no change for the new kinds: the digest's `faultKinds` keys are the words of the list and `kindsText` renders in the order of `FAULT_KINDS`. Keep the work of commit 327c8ea (the cwd fallback of `opsCwd`, the bounded brake retry, the brake-settings test).

**Interfaces:** (see «Reproduce before fixing».)

- R8 (`hooks/register.js:687-693`): an exception of `$.process.run` that is not the time limit is recorded as `spawn-failed` with `errorKind` that now also carries the system code (`ENOENT`, `EAGAIN`, `E2BIG`…, identifiers only, no text). The codes are added to `FAULT_KINDS` in `hooks/fault-trace.mjs` and in `lib/observe.js` with the same words in the same order, so `readFaults` does not drop them. Hypotheses, in order: (a) `command.cwd` no longer exists (a worktree the previous operation cleaned): run in the project root when `cwd` is missing; (b) simultaneous bursts of `$.process.run` (the usage records show bursts in the same millisecond); (c) an argument or variable the process refuses. A real operating-system refusal still goes to the model's fallback and is recorded (test of its own).
- R9 (`hooks/register.js:436-447`): today any exception of `autonomyCall` sets `state.brake = null`, which turns the quota brake off for the whole session for a passing failure. Distinguish «a definitive answer that there is no brake» (`autonomyCall` returns `null`; a file absent, empty or half written, which `brake-settings` treats as no settings) from «could not ask» (an exception): the second leaves `state.brake` undecided and asks again at the next step, with a bound on the attempts, and records `settings-unreadable` only when the bound is spent. `brake-settings` (`lib/autonomy-command.js`) is tested with the settings file absent, empty and truncated: it does not fail and does not exit with an error.

**Tests (write first):**

```js
// hooks/ops.test.ts: ops-run with a command.cwd that does not exist runs in the project root and does not record spawn-failed (hypothesis a)
// hooks/ops.test.ts: N simultaneous ops-run calls (fake $.process.run) all succeed
// hooks/ops.test.ts: a $.process.run that throws an error with code 'EAGAIN' is recorded spawn-failed with errorKind containing EAGAIN and the model fallback still runs
// tests/fault-sites.test.js: the fault record of spawn-failed carries the code and no message text
// tests/observe-fault-kind.test.js: readFaults keeps a fault whose kind is a system code (ENOENT) and the two FAULT_KINDS lists stay equal word for word
// hooks/ops.test.ts: autonomyCall that times out once does not turn the brake off: the next step asks again; after the bound it records settings-unreadable once
// tests/quota-brake-settings.test.js: aether-autonomy brake-settings with the settings file absent, empty and truncated exits 0 and prints the no-settings answer
```

**Acceptance:** the tests pass, each fails before its fix where it reproduces a cause (a hypothesis that does not reproduce is not fixed and is written in the commit message); `claude plugin test plugins/aether` and the owned tests are green.

### Task 17: delegate.answer and begin timeout

**Aether:**
- Area: delegates
- Owns: `plugins/aether/hooks/delegate.mjs`, `plugins/aether/hooks/delegate.test.ts`, `plugins/aether/bin/aether-delegate`, `tests/delegate-mod.test.js`
- Depends on: none
- Serves: R10, R13, R43

**Interfaces:**

- R10 (`hooks/delegate.mjs:214-240`): `write-failed` is the exception of `delegate()` when `aether-delegate answer … --text <answer>` runs. Hypotheses, in order: (a) an answer text that starts with `--` (a markdown `---` rule) is read by the flag reader of `bin/aether-delegate` as another flag; (b) the size or the characters of the argument; (c) `ANSWER_TIMEOUT_MS` (15 s) under load. Fix (a) and (b) by passing the text through a file (as `begin` already does with `--input`) or with `--text=<value>`, whichever the test shows; when the write fails for real, the Lead sees a notice in the result (add it to the line `delegate()` already appends, not only `ctx.fault`). This task may edit the flag reader of `bin/aether-delegate` for that; it does not touch the stop-reason lines.
- Minor 9 of #321: send `result.stopReason.replace(/\s+/g, '_')` when it is not empty, and change the test at `tests/delegate-mod.test.js:335-337` so that it requires `--stop-reason`.
- R13 (`hooks/delegate.mjs:289-306`): when `begin` ends in `handler-timeout` the `Agent` call does not run: the hook returns `deny` with the message `aether-delegate begin did not finish in 25 s under load; launch the same task again.` (use `BEGIN_TIMEOUT_MS / 1000`). Other failures (`handler-threw`) keep today's fallback.

**Tests (write first):**

```js
// hooks/delegate.test.ts: begin fake that passes BEGIN_TIMEOUT_MS -> the hook returns deny with the message above and the Agent call does not run
// hooks/delegate.test.ts: begin that throws (handler-threw) keeps the current fallback
// hooks/delegate.test.ts: an answer text that starts with '---' reaches `answer` intact and does not record write-failed (fake $.process.run that parses like bin/aether-delegate, or run the real bin in tests/delegate-mod.test.js)
// hooks/delegate.test.ts: an answer of 200 kB reaches `answer` intact
// hooks/delegate.test.ts: a write that fails for real appears in the result text the Lead gets
// tests/delegate-mod.test.js:335: the stop reason «max tokens reached» is sent as max_tokens_reached with --stop-reason
```

**Acceptance:** the tests pass, the reproducible ones fail before; `claude plugin test plugins/aether` and `tests/delegate-mod.test.js` are green. If no hypothesis of R10 reproduces, only the visible notice and minor 9 are built, and the commit message says the cause is open.

### Task 18: AETHER-OWNS with spaces

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/delegate-task.js`, `plugins/aether/lib/lane-delegate.js`, `plugins/aether/lib/delegate-approve.js`, `tests/delegate-task.test.js`, `tests/lane-delegate.test.js`, `tests/delegate-approve.test.js`
- Depends on: none
- Serves: R11

**Interfaces:** in `lib/delegate-task.js`: `ownsProblem(entries)` → `null`, or a message string. An entry with a space is an error and the message names the separator: `AETHER-OWNS entry "<entry>" has a space: separate the globs with commas.` It is exported. The brief parse (`delegate-task.js:78-80`), the external route (`lib/lane-delegate.js:76`, `checkFlags`, for `--owns`) and `approve` (`lib/delegate-approve.js:225`, which reads the `owns` already saved) all read the list with the same `split(',')` and call `ownsProblem`: `begin` answers `deny` with the message, `aether-lane delegate --owns` refuses with it, and `approve` refuses with it for a task saved before this change. No task is accepted at launch and fails later with «files outside owns» for this cause. A legitimate glob with a space (`docs/mi archivo.md`, comma-separated) is the reason to refuse and not to split: it is not accepted either, so the message is the whole behavior.

**Tests (write first):** with the line of the issue `AETHER-OWNS: site/** tests/test_site.py .github/workflows/pages.yml`:

```text
test('R11: begin refuses AETHER-OWNS separated by spaces with a message that names the comma', ...)
test('R11: the same line separated by commas is accepted and gives three globs', ...)
test('R11: aether-lane delegate --owns "site/** tests/test_site.py" is refused with the same message', ...)
test('R11: approve on a task whose saved owns has a space refuses with the same message and not with "files outside owns"', ...)
test('ownsProblem: null for an empty list and for globs without spaces; a message for an entry with a space or a tab', ...)
```

**Acceptance:** the tests pass and fail before the fix; the three owned test files are green.

### Task 19: one attempt at a time, one closing

**Aether:**
- Review: xhigh — two runs of one attempt write the same worktree and the log (concurrency)
- Area: delegates
- Owns: `plugins/aether/lib/delegate-run.js`, `plugins/aether/lib/delegate-log.js`, `tests/delegate-run.test.js`, `tests/delegate-run-steps.test.js`, `tests/delegate-log.test.js`
- Depends on: none
- Serves: R14, R15

**Interfaces:**

- R14: `start` (`lib/delegate-run.js:95-97`) deletes the result and launches without looking whether a run is alive. Before anything else it reads `run/<key>.json` and, when its `pid` is alive (the same check `wait` uses, `pidAlive`, plus the process start check `stop` uses so that a reused pid is not mistaken) and there is no result of that attempt, it returns `{ started: false, alive: true, id, pid }` without deleting the result and without launching. (`SendMessage` to a Claude agent belongs to Claude Code and is out of reach: the scope is the route of other harnesses.)
- R15: `appendOnce(dataDir, entry)` in `lib/delegate-log.js`, inside the same lock as `appendEntry`, that does not write a `result` or `ended` line when there already is one with the same (`session`, `task`, `attempt`); it returns whether it wrote. `runTask` (:370) and `recordAnswer` (:391-393) use it for those two kinds; `answer` and every other kind keep `appendEntry`. It reuses the key of `delegateAttemptWindows` (:186-212). It is exported.

**Tests (write first):**

```text
test('R14: start does not launch a second run while the pid of the attempt is alive', ...)   // a fake attempt with a live pid (process.pid) and no result: returns { started:false, alive:true } and the result file is untouched
test('R14: start launches when the pid is dead or belongs to another process start time', ...)
test('R14: start launches when the attempt already has a result', ...)
test('R15: two closings of one attempt leave one ended line', ...)
test('R15: two results of one attempt leave one result line', ...)
test('R15: a result of attempt 2 is written after one of attempt 1', ...)
test('R15: two appendOnce calls at the same time (Promise.all of two spawned writers or a loop of 20) leave one line', ...)
```

**Acceptance:** the tests pass, the R14 and R15 ones fail before; the three owned test files are green.

### Task 20: approve-refused

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/delegate-approve.js`, `plugins/aether/lib/delegate-report.js`, `plugins/aether/lib/spend.js`, `tests/delegate-approve.test.js`, `tests/delegate-report.test.js`
- Depends on: Task 18 — same file, `lib/delegate-approve.js`
- Depends on: Task 19 — `lib/delegate-log.js` changes there, and this task writes a new kind through `log.appendEntry`
- Serves: R16

**Interfaces:** a new kind `approve-refused` of `delegates/log.jsonl` with `{ kind, session, task, attempt, reason }`, written with `log.appendEntry` at every `stopped(...)` and at the refusal of the verdict (`delegate-approve.js:219-248`, :248). The readers (`delegate-report.js`, `spend.js`, `delegate-log.js`) filter by kind and ignore it: the report does not count it as a verdict, the ladder does not climb for it. `delegate-log.js` is read, not edited, here.

**Tests (write first):**

```text
test('R16: an approve refused for a red check leaves one approve-refused line with the reason', ...)
test('R16: an approve refused before the verdict (a stopped(...) reason) leaves one line', ...)
test('R16: the report and the spend reader ignore approve-refused: counts and totals are those of the log without it', ...)
test('R16: an approve that passes writes no approve-refused line', ...)
```

**Acceptance:** the tests pass, the first two fail before; `tests/delegate-approve.test.js` and `tests/delegate-report.test.js` are green; the ladder of a task does not change because of the new line.

### Task 21: relative quotes and quotes applied once

**Aether:**
- Area: runs
- Owns: `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/autonomy-command.js`, `tests/aether-autonomy.test.js`, `tests/autonomy.test.js`
- Depends on: none
- Serves: R20, R21

**Interfaces:**

- `relativeQuote(quote, amount)` (pure, exported): true when, in the owner's text, the number follows an extend verb with no preposition of total («amplío 8 hrs», «aumenta 8 horas»), or is followed by «más», «extra» or «adicionales» («48 horas más»); «el techo es de 40 h», «amplía a 40 h» and everything else are absolute, as today.
- `autonomy.extend` (`lib/autonomy.js:700-724`): with a relative quote the new ceiling is the current one plus the amount (hours and dollars). Each change keeps the amounts asked (`asked`) next to `quote` and `quoteTime`; when there already is a change with the same quote, the same `quoteTime` and the same amounts asked, `extend` changes nothing and returns `{ ok: true, unchanged: true }`. Asking hours and then dollars with the same quote applies both. `aether-autonomy extend` prints that it was already applied when it is `unchanged`.

**Tests (write first):** with the quotes of the issue:

```text
test('R20: «amplío 8 hrs» on a ceiling of 20 h gives 28', ...)
test('R20: «48 horas más» adds 48 h', ...)
test('R20: «el techo es de 40 h» and «amplía a 40 h» set 40 as today', ...)
test('R21: the same quote presented twice adds once', ...)       // «48 horas más» twice: +48 once; second result is { ok:true, unchanged:true }
test('R21: re-reading the quote at resume does not change the ceiling', ...)
test('R21: hours and then dollars with the same quote apply both', ...)
test('relativeQuote: table of 12 phrases (relative and absolute, Spanish and English)', ...)
test('aether-autonomy extend prints that the quote was already applied', ...)
```

**Acceptance:** the tests pass, the R20 and R21 ones fail before; `tests/aether-autonomy.test.js` and `tests/autonomy.test.js` are green.

### Task 22: the fate of each final-review finding

**Aether:**
- Area: report
- Owns: `plugins/aether/lib/report.js`, `plugins/aether/bin/aether-report`, `plugins/aether/skills/swarm/SKILL.md`, `tests/report.test.js`, `tests/aether-report.test.js`, `tests/workflow-final-review-cycle.test.js`
- Depends on: none
- Serves: R22, R23

**Interfaces:** the workflow only reviews; the Lead fixes outside it and the review is repeated by launching with `review: true` (`workflows/run.workflow.js:2151-2166`, not changed). The control is in `finalize` (`lib/report.js:863`).

- New verb `aether-report finding --run <id> --finding <n> --fate fixed|deferred|discarded [--issue <n>] [--reason <text>] [--review <k>]`: saves in `<runDir>/findings.json` the fate of finding `n` (position, from 1, in the findings of review `k`; default the last one made) and how many `done` reviews there were when it was written (`reviews`). `deferred` needs `--issue`, `discarded` needs `--reason`.
- `qualityOf` (`lib/report.js:277`) and the `finalize` record add `quality.finalReview.dispositions`: for each finding of the last review its severity, title and fate; a minor finding without fate is recorded `deferred` (the swarm's rule defers minors). `runs.jsonl` keeps it (R23).
- `finalize` refuses (an error with the reason) when the last review made has a `critical` or `important` finding with no fate, or one `fixed` and no other `done` review after it. If that review gives criticals again, the cycle repeats.
- Honest stop: when the session's autonomous run ended at its ceiling or is in a quota pause (read from `lib/autonomy.js` with a lazy `require`, so `report.js` and `autonomy.js` do not close a cycle), `finalize` does not refuse: it records `finalized` with `finalReviewPending: true` and the reason. Outside an autonomous run there is no ceiling: the cycle ends when a review gives no criticals or when the owner decides.
- `skills/swarm/SKILL.md` describes the verb and the cycle.

**Tests (write first):** with fake run directories and reviews (see how `tests/report.test.js` builds a run):

```text
test('R22: finalize refuses when a critical was fixed and no review ran after the fix', ...)
test('R22: it accepts it when another done review follows', ...)
test('R22: criticals again after that review repeat the refusal', ...)
test('R22: criticals deferred or discarded do not ask for another review', ...)
test('R22: a critical or important finding with no fate refuses finalize', ...)
test('R22: with the autonomous run at its ceiling finalize records finalized with finalReviewPending and the reason', ...)
test('R23: runs.jsonl holds severity, title and fate of each finding; a minor with no fate is deferred', ...)
test('finding: deferred without --issue and discarded without --reason exit 1; a finding number out of range exits 1', ...)
```

In `tests/aether-report.test.js`: the verb runs from the bin and writes `findings.json`.

The flow test of C10, in the new `tests/workflow-final-review-cycle.test.js` (the spec asks for «pruebas del flujo de `/aether:run` con agentes de mentira»): it runs the swarm workflow with `runWorkflow` of `tests/workflow-harness.js` (read only) and a stubbed `reviewer`, and `finalize` through `aether-report`, on one throwaway run:

```text
test('C10 flow: review with a critical, a fix, finalize refused until a second review is done', async (t) => {
  // 1. runWorkflow({ ...args, review: true }, { reviewer: () => ({ verdict: 'not_ready', findings: [{ severity: 'critical', title: 'x', ... }], declined: [], summary: '' }) })
  //    -> run.result.finalReview.status === 'done'; write run.result as the first launch's result of the run (as tests/report.test.js does)
  // 2. aether-report finalize -> exit 1, the reason names the critical with no fate
  // 3. aether-report finding --finding 1 --fate fixed -> finalize still exits 1 (fixed, no review after it)
  // 4. runWorkflow({ ...args, review: true }, { reviewer: default (ready, no findings) }) -> second `done` review; write it as the second launch's result
  // 5. aether-report finalize -> exit 0 and the runs.jsonl line holds quality.finalReview.dispositions with the fate `fixed`
})
```

Read how `tests/report.test.js` writes a launch's result into a run directory and reuse that shape; the stubbed reviewer is the only agent that is scripted. `tests/workflow-review-once.test.js` and `tests/workflow-review-scope.test.js` stay green and unchanged.

**Acceptance:** the tests pass and the refusal tests and the flow test fail before; `tests/report.test.js`, `tests/aether-report.test.js` and the flow test are green. `finalize` of a run with no findings behaves as before.

### Task 23: success texts of PostToolUseFailure

**Aether:**
- Area: observe
- Owns: `plugins/aether/lib/observe-hook.js`, `tests/observe-hook.test.js`, `tests/observe-guarantees.test.js`
- Depends on: none
- Serves: R28

**Interfaces:** `lib/observe-hook.js` (:14): `PostToolUseFailure` also reads the event's text (`error`) only to compare it with a closed set of success texts: `(Bash completed with no output)`, `ok`, `Async agent launched successfully`. When it matches, no failure is recorded. The text is never stored (the standard installation keeps identifiers and counts only); `EVENTS` notes it as a comparison field. Confirm the real name of the field with the input of a real hook (`docs/claude-code-research.md` or an existing test fixture); if the field is absent the filter does nothing.

**Tests (write first):**

```text
test('R28: a PostToolUseFailure whose error is "(Bash completed with no output)" records no failure', ...)
test('R28: the same for "ok" and "Async agent launched successfully"', ...)
test('R28: a real failure text is recorded as before, and its text is stored nowhere', ...)  // grep the store for the text
test('R28: an event with no error field is recorded as before', ...)
```

**Acceptance:** the tests pass and the first two fail before; `tests/observe-guarantees.test.js` (the conversation text is never stored) and `tests/observe-hook.test.js` are green.

### Task 24: account-refusal module and long mark

**Aether:**
- Area: harness
- Owns: `plugins/aether/lib/account-refusal.js`, `plugins/aether/lib/router-slow.js`, `docs/reference/components.md`, `tests/account-refusal.test.js`, `tests/router-slow.test.js`, `tests/components-docs.test.js`
- Depends on: none
- Serves: R38, R39, R50

**Interfaces:**

`lib/account-refusal.js` (header: `// Family: none.`; next to `quota-refusal.js` and `billing-refusal.js`, and a row in `docs/reference/components.md`):

```js
accountRefusal(text)  // -> { class, message } | null ; class is 'disabled' | 'auth' | 'stdin' | 'model-access'
accountIn(...texts)   // the first non-null accountRefusal among the texts, or null (like billingIn)
```

Classes and texts (data of the issues): `disabled` «This service has been disabled in this account for violation of Terms of Service» (agy); `auth` «401» with `token_expired` (codex); `stdin` «Reading additional input from stdin» (codex); `model-access` «does not exist or you lack access» (muse). The 402 billing refusal stays in `billing-refusal.js`. `message` is the matching line cut to `MESSAGE_CHARS` (reuse it from `billing-refusal.js`), after the `exit N: ` prefix is removed, as `billingRefusal` does. A non-string or an empty text gives `null`. A quota text («Individual quota reached…») and a bare 429 are not account refusals.

`lib/router-slow.js`: `ACCOUNT_MARK_MINUTES = 24 * 60` exported; `markSlow(dataDir, { harness, model, effort }, { now, minutes = SLOW_MINUTES, cause } = {})` writes a mark for `minutes` and keeps `cause` in the file when given; `MAX_SLOW_MS` stops being twice the short window and is twice `ACCOUNT_MARK_MINUTES`, so a 24 h mark is live for 24 h while a damaged mark beyond twice that is not a mark. A live mark that ends later is kept as it is (a mark never shortens); `slowPairIds` is unchanged.

**Tests (write first):** `tests/account-refusal.test.js`, the texts of the issues as data:

```text
const CASES = [
  ['disabled', 'This service has been disabled in this account for violation of Terms of Service'],
  ['auth', '{"type":"error","status":401,"code":"token_expired"}'],
  ['stdin', 'Reading additional input from stdin...'],
  ['model-access', 'model `x` does not exist or you lack access'],
]
// each case, plain and with the prefix `exit 1: `, gives { class } ; a JSON line event gives the class of its inner string
test('a quota text, a bare 429, a billing 402 and a non-string are not account refusals', ...)
test('accountIn returns the first refusal among texts', ...)
```

In `tests/router-slow.test.js` (create it if it does not exist): a mark with `minutes: ACCOUNT_MARK_MINUTES` is in `slowPairIds` at +23 h and not at +25 h; the default mark still lasts 60 min; a shorter later mark does not shorten a live longer one; a mark of 3 days is not live.

**Acceptance:** the tests pass; `tests/components-docs.test.js` passes with the new row; `account-refusal.js` makes no call and reads no file.

### Task 25: codex stderr and account class

**Aether:**
- Area: harness
- Owns: `plugins/aether/lib/harness/codex.js`, `tests/harness-codex.test.js`
- Depends on: Task 24 — it uses `accountIn` from `lib/account-refusal.js`
- Serves: R40, R50

**Interfaces:** `lib/harness/codex.js` stops reducing stderr to its first line: the reason of a failed call carries `failureOf(stdout)` and the whole stderr, cut. The result of an attempt carries `accountClass` (the class of `accountIn(reason, error, stderr, stdout)`) and `detail` (the text of the reason) when the call failed. #339 has no code of its own: this requirement closes it (the Lead comments when closing).

**Tests (write first):** in `tests/harness-codex.test.js`, with the injected `exec` of `createCodex` and the issue texts as data:

```text
test('R40: a failed call keeps the whole stderr, not its first line', ...)            // stderr of 5 lines, the refusal is on line 4: the reason holds it
test('R40: 401 token_expired gives accountClass "auth" and the text in detail', ...)
test('R40: "Reading additional input from stdin" gives accountClass "stdin"', ...)
test('R40: a failure with no account text has no accountClass', ...)
test('R40: a good run has neither accountClass nor detail', ...)
```

**Acceptance:** the tests pass and the first three fail before; `tests/harness-codex.test.js` is green; nothing calls the real codex.

### Task 26: refusal by the account ends a call with its own status

**Aether:**
- Area: harness
- Owns: `plugins/aether/lib/delegate-calls.js`, `plugins/aether/lib/lane-calls.js`, `plugins/aether/lib/seats.js`, `plugins/aether/lib/delegate-chain.js`, `tests/delegate-calls.test.js`, `tests/delegate-chain.test.js`, `tests/lane-pick.test.js`, `tests/lane-calls.test.js`, `tests/account-calls.test.js`, `tests/billing-refusal.test.js`
- Depends on: Task 24 — `accountIn` and the long mark of `markSlow`
- Depends on: Task 25 — the codex result carries `accountClass` and `detail`
- Serves: R39, R40, R50

**Interfaces:**

- A refusal by the account ends the call with status `account` (distinct from `failed` and from `quota`) in `lib/delegate-calls.js` (:366), `lib/lane-calls.js` (:462) and `lib/seats.js` (:1112): read with `accountIn` after `billingIn` and `refusalIn`, in that order, so billing and quota keep their statuses.
- It marks the pair with `markSlow(dataDir, pair, { minutes: ACCOUNT_MARK_MINUTES, cause: <class> })`. `lib/lane-pick.js` (:143), `lib/delegate-task.js` (:121) and the choice of seats already leave out the pairs with a live mark (`slowPairIds`), so the next task does not test the pair again; no change is needed there unless a test shows otherwise.
- `lib/delegate-chain.js` (:138-152) writes the mark and puts `markedUntil` and `accountClass` in the result.
- The result of the attempt carries the class and the text of the reason (`detail`).
- The `status: 'account'` is a refusal like billing for what the callers do after it: no retry of the same pair in the same chain.

**Tests (write first):** `tests/account-calls.test.js`, with fake adapters (injected `exec`) and the refusal texts of the issues:

```text
test('R39: an agy call refused with "disabled in this account" ends with status account and marks the pair for 24 h', ...)
test('R39: the same through a lane call and through a design seat', ...)
test('R39: after the refusal the next pick does not choose the pair (slowPairIds, lane-pick, delegate chain)', ...)
test('R39: the pair is chosen again after the mark expires (now + 25 h)', ...)
test('R40: the result carries accountClass and detail', ...)
test('a quota text still ends with status quota and a billing 402 still with its billing mark', ...)
test('a plain failure still ends with status failed and no mark', ...)
```

In `tests/delegate-chain.test.js:74-75`, the existing pins change as the result shape grows.

**Acceptance:** the tests pass and the account ones fail before; the owned test files are green; no test calls a real harness (`AETHER_LANES_CONFIG` stays at the missing file unless the test names a table).

### Task 27: adapters declare reportsStopReason

**Aether:**
- Area: harness
- Owns: `plugins/aether/lib/harness/agy.js`, `plugins/aether/lib/harness/grok.js`, `plugins/aether/lib/harness/muse.js`, `plugins/aether/lib/harness/cursor.js`, `plugins/aether/lib/harness/codex.js`, `tests/harness-agy.test.js`, `tests/harness-grok.test.js`, `tests/harness-muse.test.js`, `tests/harness-cursor.test.js`, `tests/harness-codex.test.js`, `tests/defect-045-stop-reason.test.js`
- Depends on: Task 25 — same files, `lib/harness/codex.js` and its test
- Serves: R41, R42, R43, R50

**Interfaces:** each adapter object declares `reportsStopReason`: `true` in grok; `false` in agy, codex, muse and cursor (they do not report a stop reason). Minor 10 of #321: grok saves `stopReason` from the extractor that `parseRun` receives, wrapping `readGrok` in a closure, and drops the second reading of the output. R41: `stopReason` is kept in the result when the harness informs it (grok) and is in the result file; the tests that already pin it (`tests/defect-045-stop-reason.test.js:67-84`, `tests/delegate-calls.test.js:325-340`) are confirmed and the gap that is left is closed. `cursor` is treated like agy, codex and muse (without a stop reason) unless its adapter reads one.

**Tests (write first):**

```text
test('R42: grok declares reportsStopReason true; agy, codex, muse and cursor declare false', ...)
test('minor 11: agy, codex and muse, given a clean output of their format that includes stopReason: "max_tokens", do not put the key in the result', ...)
test('minor 10: grok reads its output once and keeps stopReason', ...)                    // count the calls of the extractor
test('R41: grok with stop_reason "max_tokens" gives stopReason "max_tokens" in the result', ...)
```

**Acceptance:** the tests pass and the declaration and minor 11 ones fail before; the six owned test files are green.

### Task 28: an empty or spaced --stop-reason is refused (minor 12 of #321)

**Aether:**
- Area: delegates
- Owns: `plugins/aether/bin/aether-delegate`, `tests/defect-045-stop-reason.test.js`
- Depends on: Task 17 — `bin/aether-delegate` may be edited there for the answer text
- Depends on: Task 27 — the same test file is read for stop reasons
- Serves: R43

**Scope note (Lead, 2026-12-10):** R42 is out of this run. It would reverse decision A132, which the owner left to himself («dejarlo como esta si es lo que reocmiendas», #320, 2026-11-18). Do **not** change when a read-only answer closes: `lib/delegate-run.js` and its automatic closing stay as they are, and `tests/defect-045-stop-reason.test.js:37-40` keeps its current rule.

**Interfaces:** `bin/aether-delegate:126` (minor 12): the refusal of an empty or spaced `--stop-reason` has a test.

**Tests (write first):**

```text
test('minor 12: aether-delegate answer --stop-reason "" and --stop-reason "a b" exit 1 and record no answer', ...)
```

**Acceptance:** the test passes; the rest of `tests/defect-045-stop-reason.test.js` stays green and unchanged in what it asserts.

### Task 29: pause by quota: the notice on screen

**Aether:**
- Area: runs
- Owns: `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/autonomy-command.js`, `plugins/aether/hooks/register.js`, `plugins/aether/hooks/quota-brake.mjs`, `plugins/aether/hooks/quota-brake.test.ts`, `tests/quota-brake-command.test.js`, `tests/quota-brake-continued.test.js`, `tests/quota-brake.test.js`
- Depends on: Task 21 — same files, `lib/autonomy.js` and `lib/autonomy-command.js`
- Depends on: Task 16 — same file, `hooks/register.js`
- Depends on: Task 2 — same file, `lib/autonomy.js` (`isDelegateRunGraph` moves to `lib/run.js`)
- Serves: R29

**Interfaces:**

- R29: the notice of a crossing has three shapes: sent by the channel of `brakepush` (`{ sent: true, reason: null }`), shown on screen when there is no channel (`{ sent: true, reason: 'screen' }`, what `hooks/quota-brake.mjs:50-70` already shows), or failed for real (`{ sent: false, reason }`). `hooks/register.js` (:391-393) passes `--notify sent --notify-reason screen` to `brake-crossing` when there is no channel (today it passes `failed` with `no-channel`); `lib/autonomy-command.js` (:306) reads `--notify-reason` for `sent` too. `normalizeNotify` and `noticeLine` (`lib/autonomy.js:1320-1327`) and `recordCrossing` (:1401) stop defaulting to `no-channel`: a call that reports nothing is `{ sent: false, reason: 'not-reported' }`. The diary says `- Aviso al dueño: en pantalla.` for `screen`, `- Aviso al dueño: enviado.` for a sent push, and `- Aviso al dueño: no enviado (<reason>).` for a failure.

**Tests (write first):**

```text
test('R29: a pause with no channel records { sent:true, reason:"screen" } and the diary says "Aviso al dueño: en pantalla"', ...)   // quota-brake-command
test('R29: no brake-crossing call writes "no-channel" any more; a failed push records its own reason', ...)
// hooks/quota-brake.test.ts (the mod): with no brakepush channel the crossing is reported with --notify sent --notify-reason screen
```

Update the pins `hooks/quota-brake.test.ts:235,245,359` and `tests/quota-brake.test.js:86-92`, which expect `no-channel`.

**Acceptance:** the R29 tests pass and fail before; `claude plugin test plugins/aether` and the owned test files are green.

### Task 30: a quota pause resumes by itself

**Aether:**
- Area: mod
- Owns: `plugins/aether/hooks/register.js`, `plugins/aether/lib/session-start.js`, `tests/quota-brake-resume.test.js`, `plugins/aether/hooks/quota-brake.test.ts`
- Depends on: Task 29 — same file, `hooks/register.js`
- Depends on: Task 40 — the `resumed` semantics of the pause, which the resume of this task writes
- Serves: R30

**Interfaces:** `armResume` (`hooks/register.js:353-372`) arms one timer at `resumeAt` (`resetsAt` plus the margin, `lib/autonomy.js:1384`), and `lib/session-start.js:196` resumes when another session starts. Run `12e5` did not wake. Hypotheses, in order (see «Reproduce before fixing»): (a) the timer is lost if the session restarts or sleeps and is not re-armed from the settings; (b) with three pauses at once `brake.armedFor` remembers only one; (c) `resumeAt` already past when it is recorded. With a fake clock and a fake quota reading the three are tested; fix the ones that fail. If the timer at `resumeAt` is the cause, the fix is a bounded re-check: when it expires, if the reading is still over the threshold, it re-arms one hour later (a declared reset is a hint, not a guarantee) and the run resumes as soon as the reading is under the threshold. The re-check reads usage, it makes no model call, and it is bounded to the pause state.

**Tests (write first):** `tests/quota-brake-resume.test.js` or the `.test.ts` (whichever drives the mod's `register.js`):

```text
test('R30: the timer lost by a restart is re-armed from the settings and resumes at resumeAt', ...)
test('R30: three pauses at once each get their resume', ...)
test('R30: a resumeAt already past resumes at once', ...)
test('R30: when the quota is still over the threshold at resumeAt the run re-arms one hour later and resumes when the reading drops', ...)
test('R30: the re-check stops when the run ends or the pause is resumed by hand', ...)
```

**Acceptance:** the reproducible hypotheses fail before and pass after; the resume prompt (`resumePromptFor`) is unchanged; `claude plugin test plugins/aether` and the owned tests are green. If none reproduces, only the bounded re-check is built and the commit message says the cause is open.

### Task 31: the Lead's spend counts against the dollar ceiling

**Aether:**
- Area: runs
- Owns: `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/spend.js`, `tests/autonomy.test.js`, `tests/aether-autonomy.test.js`
- Depends on: Task 40 — same file, `lib/autonomy.js`, and the pause time that `elapsed` reads
- Depends on: Task 20 — `lib/spend.js` is owned there too
- Serves: R32

**Interfaces:** `spentOf` (`lib/autonomy.js:1130-1150`) adds up only `run.spend` (the entries). It also adds the measured spend of the session's Lead in the window of the run (from `lib/spend.js`, the same list price as `aether-report --spend`); a manual spend labelled as the Lead's is not added on top, so it is not counted twice. `run.json` keeps `spend: { seats, lead }` and the reason of the cut (`stop: 'hours' | 'usd'`, :1164-1166) and the diary says it (`ceiling` by hours or by dollars). `lib/spend.js` is edited only to export the function that gives the Lead's spend in a window, if none is exported.

**Tests (write first):**

```text
test('R32: a dollar ceiling of 10 with 6 of seats and 5 of measured Lead spend is reached', ...)
test('R32: a manual spend labelled lead is not counted twice with the measured one', ...)
test('R32: run.json keeps spend { seats, lead } and stop "usd" or "hours"', ...)
test('R32: the diary line names whether the run ended in ceiling by hours or by dollars', ...)
test('R32: with no usage of the Lead the spend is the seats as before', ...)
```

**Acceptance:** the tests pass and the first fails before; `tests/autonomy.test.js` and `tests/aether-autonomy.test.js` are green. Also look, while building, at point 1 of #344 (a 24.6 h session with no usage records, `478a15c8`): if its cause is in the code, say it in the commit message for the Lead's comment on the issue; do not build a fix for it.

### Task 32: one session for a run

**Aether:**
- Area: report
- Owns: `plugins/aether/lib/report.js`, `tests/report.test.js`, `tests/session-capture.test.js`
- Depends on: Task 22 — same file, `lib/report.js`
- Depends on: Task 6 — `tests/session-capture.test.js` reads the session file this task's sibling changes
- Serves: R33

**Interfaces:** `finalize` (`lib/report.js:863`) writes `session: state.session` and the report chooses its session apart (`pickSession`). One session is resolved once (the one of `state.json` if it has usage in the window of the run, else the one `pickSession` gives) and passed to the report and to the record, so the id is the same. `lib/autonomy.js:782-790` reads `runs.jsonl` with the same session (read only here).

**Tests (write first):**

```text
test('R33: with two sessions in the data dir (the case of 71c3) the record and the report carry the same session id', ...)
test('R33: state.json names a session with no usage in the window: pickSession decides and both carry it', ...)
test('R33: with one session nothing changes', ...)
```

**Acceptance:** the tests pass and the first fails before; `tests/report.test.js` and `tests/session-capture.test.js` are green.

### Task 33: calibration measures what it says

**Aether:**
- Area: observe
- Owns: `plugins/aether/lib/observe-digest.js`, `plugins/aether/lib/observe-calibrate.js`, `plugins/aether/lib/observe-read.js`, `tests/observe-digest.test.js`, `tests/observe-calibrate.test.js`, `tests/observe-read.test.js`
- Depends on: Task 24 — the `account` class of R38 (R27)
- Depends on: Task 26 — the calls end with status `account`, which this task counts apart
- Serves: R24, R25, R26, R27

**Lead's answer to the block of the first launch (2026-12-11):** add `observe-read.js` and its test to Owns. `totalsOf` (`observe-read.js:~97`) carries the new `tasks`, `quota` and `account` fields of the digest to `calibrationSignals`, and one test covers the whole path from the digest to the proposal.

**Interfaces:** `lib/observe-digest.js` (:101-103 groups by `design ?? run ?? 'none'`; `seats.js:1165` writes `design: null` in the round's line; `seats.js` is not touched):

- R24: the owner of a round is `design ?? feature ?? run ?? 'none'` (the line already has `feature`): two different designs have their own buckets.
- R25 and R26: the digest of each pair adds `usd`, `pricedCalls`, `durationMs` and the output tokens only from calls with `status === 'ok'`, and adds `tasks` (the number of distinct tasks, by `run`/`design` and `task`, of those calls). `observe-calibrate.js` computes `actual = usd / tasks` against `costPerTaskUsd` (per task with per task; with no `tasks` or zero, there is no cost proposal) and `pair-slow` from the duration and the tokens of the good calls. A summary stored without the new fields makes no cost or slowness proposal (lack of data, not of the pair); `merge` and the prune tally (`addCounts`) know the new fields.
- R27: the digest counts apart the calls with status `quota` and `account`; `pair-failing-rate` uses `calls - ok - quota - account` (the class comes from `lib/billing-refusal.js`, `lib/quota-refusal.js` and `lib/account-refusal.js`).

**Tests (write first):** with fake stores that reproduce the four cases of #341:

```text
test('R24: the round lines of two designs fall in two buckets, none in "none"', ...)
test('R25: failed calls add no usd, no tasks and no duration to the pair', ...)
test('R25: the cost-mismatch compares per task with per task; a pair with no good call proposes no cost', ...)
test('R26: pair-slow does not add the duration of failed calls', ...)
test('R27: quota and account calls are not failures of the pair in pair-failing-rate', ...)
test('a stored summary with no new fields produces no cost and no slowness proposal', ...)
test('merge and the prune tally keep tasks and the account and quota counts', ...)
```

**Acceptance:** the tests pass and the four case tests fail before; `tests/seats-design.test.js` is Task 34's: if an expectation there pins `design: null` grouping, say so in the commit message and leave it; the owned tests are green.

### Task 34: the exam is added to and a copy is kept

**Aether:**
- Review: xhigh — a mistake deletes the owner's hidden acceptance exam
- Area: exams
- Owns: `plugins/aether/lib/exam.js`, `plugins/aether/bin/aether-exam`, `plugins/aether/lib/seats.js`, `plugins/aether/workflows/design.workflow.js`, `plugins/aether/skills/designing/SKILL.md`, `tests/exam.test.js`, `tests/seats-design.test.js`, `tests/seat-exam-leak.test.js`, `tests/examiner-order.test.js`, `tests/ops-command-design.test.js`, `tests/workflow-design.test.js`, `tests/new-skills.test.js`
- Depends on: Task 26 — same file, `lib/seats.js`, and `tests/seats-design.test.js` reads the account status
- Depends on: Task 13 — `tests/using-aether-030.test.js` pins `aether-exam store` text and is owned there; this task reads it and fixes nothing of it unless the text it pins changes (then it moves to this task)
- Serves: R36, R37, R43

**Interfaces:**

- `store(mainRoot, feature, from, { dataDir, move, merge, replace })` (`lib/exam.js:67-79` does `rmSync` of the previous exam before copying): it always keeps a copy of the previous exam in `<exams>/<feature>.prev/` before replacing (one copy, that of the exam being replaced), and with `merge` adds the tests of `from` to the stored ones by `id` (those with the same `id` are updated, the others are kept, with their files).
- `aether-exam store` adds by default when an exam is already stored (a short design on `plan.md` or `tasks.md` stores only the tests of its change, the case of #319) and replaces only with `--replace`.
- The full design flow, whose Examiner writes the whole exam, asks for it: `workflows/design.workflow.js:1244` adds `--replace` and `lib/seats.js:934` (`finishExaminer`) calls `store` with `replace`.
- `skills/designing/SKILL.md` says the new rule and takes minor 1 of #321: the sentence «The workflow already relaunched the Examiner» holds only when the result brings the `tests` list of `aether-exam recover`, and an Examiner is allowed when there was no relaunch and no cap prevents it.

**Tests (write first):**

```text
test('R36: an exam of 8 tests followed by a short design that stores the tests of its change keeps the 8, adding or updating those of the change', ...)   // the same id is updated, the others are kept with their files
test('R37: store never deletes a stored exam without leaving <feature>.prev/ with the previous one', ...)
test('R37: a second store replaces the copy with the exam it replaced (one copy only)', ...)
test('R36: store --replace replaces the exam and still leaves the copy', ...)
test('the full design flow stores with replace (workflow and finishExaminer)', ...)
test('aether-exam store with an existing exam and no flag adds', ...)
test('designing SKILL.md says that store adds unless --replace and limits the relaunch sentence', ...)
```

Update the pins of the four tests that fix the text `aether-exam store` (`tests/ops-command-design.test.js`, `tests/workflow-design.test.js`, `tests/new-skills.test.js`, `tests/examiner-order.test.js`).

**Acceptance:** the tests pass, the first two fail before; the owned tests are green; `tests/using-aether-030.test.js` is green (if it fails because of this task's text, take it into this task and say so in the commit message).

### Task 35: minors of the design workflow, schemas and scout

**Aether:**
- Area: workflows
- Owns: `plugins/aether/workflows/design.workflow.js`, `plugins/aether/lib/lane-schemas.js`, `plugins/aether/agents/skill-scout.md`, `tests/defect-045-skills-step.test.js`, `tests/defect-045-design.test.js`, `tests/defect-046-skill-topics.test.js`, `tests/lane-schemas.test.js`, `tests/agents.test.js`, `tests/defect-046-docs.test.js`
- Depends on: Task 34 — same file, `workflows/design.workflow.js`
- Depends on: Task 9 — `tests/defect-045-review.test.js` (there) reads `lib/lane-schemas.js`
- Depends on: Task 8 — `tests/defect-046-skill-topics.test.js` reads `lib/skill-design.js`, which changes there
- Serves: R43

**Interfaces:** minors 22 to 29 of #321, the second and third of the 046 comment, and the first of the amendment:

- 22 (`design.workflow.js:1078`): after a failed install, run `aether-plan skills discard <id>` and add its failure to the reasons, as the rejection branch does.
- 23 (:1031): `skills find` passes `long: true` in the `ops` call (`parseOpsPrompt` already accepts that first line).
- 24 and amendment 1 (:1012): `skillReviewMessage` names `${candidate.dir}/.agents/skills/${candidate.name}`, the exact folder of the files. The cap of 200 files against `maxTurns: 40` is reviewed and left as it is, noted in the commit message.
- 25 (`tests/defect-045-skills-step.test.js:150`): assert exactly 3 reviews and 3 installs, and a case with two candidates of one topic that expects one review.
- 26 (:208): the stop of the exam test also asserts the expected `status` and `exam.status`.
- 27 (:1053): a case with a candidate id like `../x` that expects zero reviews and no `skills install`.
- 28 (`lib/lane-schemas.js:105`): the same text as the workflow's `WRITER_SCHEMA` (:113).
- 29 (`tests/defect-045-design.test.js:19`): delete the unused `between`.
- 046 comment 2 (`agents/skill-scout.md:16`): a single instruction (one JSON object; the line «one line per practical topic» goes).
- 046 comment 3 (`tests/defect-046-skill-topics.test.js:435`): the topic of more than 24 characters is placed before the three kept topics, so the test exercises the discard.

**Tests (write first):** the cases of 22 (a failed install runs discard and the reasons say it), 23 (the ops call has `long: true`), 24 (the message holds the exact folder), 25, 26, 27, the equality of the two `WRITER_SCHEMA` texts (28: assert them equal), 046 comment 2 (the scout text has one instruction: no «one line per practical topic»), and 046 comment 3.

**Acceptance:** the tests pass and the new ones fail before; the owned tests and `tests/workflow-design.test.js` (read only) are green.

### Task 36: pages of the guide and the reference

**Aether:**
- Area: docs
- Owns: `docs/guide/delegates.md`, `docs/guide/maintenance.md`, `docs/guide/autonomy.md`, `docs/guide/observe.md`, `docs/guide/lanes.md`, `docs/guide/design-seats.md`, `docs/guide/troubleshooting.md`, `docs/guide/project-files-and-skills.md`, `tests/delegates-docs.test.js`, `tests/defect-045-skills-docs.test.js`, `tests/docs-claims.test.js`
- Depends on: Task 15 — the guard text is final
- Depends on: Task 17 — `delegate.answer` and the begin timeout are final
- Depends on: Task 20 — `approve-refused` is final
- Depends on: Task 28 — `--stop-reason` is final
- Depends on: Task 2 — the sweep behavior is final
- Depends on: Task 30 — the quota pause and resume are final
- Depends on: Task 31 — the dollar ceiling with the Lead is final
- Depends on: Task 40 — the wait of a quota pause out of the hours is final
- Depends on: Task 33 — the calibration proposals are final
- Depends on: Task 34 — the exam rule is final
- Depends on: Task 26 — the account status is final
- Depends on: Task 13 — the `AETHER-OWNS` rule of the skill is final
- Depends on: Task 22 — `aether-report finding` and the final-review cycle are final
- Depends on: Task 1 — the «Unmerged work» comparison is final
- Depends on: Task 10 — `tests/defect-045-skills-docs.test.js` is changed there
- Serves: R12, R48, R43

**Interfaces:** the pages of `docs/guide/` and `docs/reference/` that describe guard, delegates, runs, observation, exams and harnesses say what changed (the pages are the real files of `docs/guide/`: `autonomy.md` for runs, ceilings, the quota pause and the guard; `lanes.md` for harnesses and the account refusal; `design-seats.md` for exams and seats; `troubleshooting.md` for the guard, the sweep and the start notes; `project-files-and-skills.md` for `AETHER-OWNS` and the start note «Unmerged work»; the only page of `docs/reference/` that describes these modules is `components.md`, which Task 37 owns, so this task changes no page there. If a page you need is not in the Owns, say so in the commit message: do not edit it): `docs/guide/delegates.md` with `--stop-reason <value>` (a stop reason other than `end_turn` and `tool_use` leaves the task pending `aether-delegate verdict`, minor 13), `AETHER-OWNS` separated by commas and refused with a space (R12), the `approve-refused` line of the log (R42 is out of this run: do not document any change in when a read-only answer of agy, codex, muse or cursor closes; A132 stands); guard (reads and mentions pass, writes stay refused, the diary through a variable, the cleanup of a worktree of Aether is not `delete`); runs (the sweep and `paused`, relative quotes and a quote applied once, `aether-report finding` and the extra final review, the screen notice and the wait out of the hours, the Lead's spend in the dollar ceiling); observation (the calibration proposals, the success texts); exams (`aether-exam store` adds, `--replace`, `<feature>.prev/`); harnesses (the account refusal class and its 24 h mark). Minor 5 of #321: `docs/guide/maintenance.md` gets, after the parenthesis, `Git-ignored files do not count as changes and are removed with the worktree.`, without touching the text a test pins. No page keeps a sentence the new code makes false.

**Tests (write first):** in the doc tests that already pin these pages, add one text check per new fact (a regex of the sentence you wrote), e.g. in `tests/delegates-docs.test.js`:

```js
test('the delegates guide documents --stop-reason, the comma separator of AETHER-OWNS and approve-refused', () => {
  const text = fs.readFileSync(path.join(ROOT, 'docs/guide/delegates.md'), 'utf8')
  assert.match(text, /--stop-reason <value>/)
  assert.match(text, /separated by commas, never by spaces/)
  assert.match(text, /approve-refused/)
})
```

and the same shape for the other pages. Every `` `aether-<name>` `` code span names a file of `plugins/aether/bin/`, every link resolves, the front matter is intact. No new page is created, so `docs/index.md` needs no change here.

**Acceptance:** `node --test tests/docs-facts.test.js tests/docs-claims.test.js tests/delegates-docs.test.js` pass; the new text checks fail before the pages change.

### Task 37: decisions, AGENTS.md, contributing and components

**Aether:**
- Area: docs
- Owns: `docs/decisions.md`, `docs/index.md`, `docs/contributing.md`, `docs/reference/components.md`, `AGENTS.md`, `tests/docs-032.test.js`, `tests/docs-facts.test.js`, `tests/components-docs.test.js`
- Depends on: Task 36 — the pages it links are final, and `tests/docs-facts.test.js` reads them all
- Depends on: Task 3 — `npm run validate` is `node scripts/validate.js`
- Depends on: Task 24 — its row of `account-refusal.js` is in `components.md`
- Depends on: Task 28 — the same release, kept in order
- Depends on: Task 39 — `tests/aether-ext-docs.test.js` and the setup skill text are final there, and the map of `plugins/aether-ext` in `components.md` is written from them
- Serves: R44, R48, R43

**Interfaces:**

- `docs/decisions.md`: **A142**, the cleanup of a worktree of Aether is not `delete` (#351: `git reset --hard` and `git merge --ff-only` inside `<repo>/.aether/worktrees/<runId>/` with a `.git` file; the same commands elsewhere, and every other command, keep their class; when in doubt, `delete`), in the format of the neighbouring rows, with the owner's words «si a las dos recomendaciones» (2026-12-10). There is **no A143**: R42 is out of this run and A132 is not changed or reversed. The range `A1–A141` becomes `A1–A142` in `docs/index.md`, `tests/docs-032.test.js:23` and `tests/docs-facts.test.js:854`.
- `AGENTS.md`: leave the sentence of the Delegates paragraph about the automatic closing of read-only delegates as it is (A132 stands); change the line of `npm run validate` (it runs `scripts/validate.js`: `--strict` with the two named warnings of #335 accepted), and the map names `plugins/aether-ext` (minor 4 of #331: lines ~7, ~15, ~16 and the rule «Do not commit», which also covers `plugins/aether-ext/.claude-plugin/types/` and `plugins/aether-ext/tsconfig.json`).
- `docs/contributing.md` (minor 3 of #331): lines ~15, 22 and 23 describe two plugins, and `test:mod` and `validate` cover `plugins/aether-ext`.
- `docs/reference/components.md`: minor 30 (`muse-models.js` is declared in two family rows: remove it from the `model` row and from the regex in `tests/components-docs.test.js`, keeping the `muse` row the guard requires) and the map of `plugins/aether-ext` (R44).

**Tests (write first):**

```text
test('the decisions table has A142 and the range is A1–A142 in docs/index.md', ...)
test('A142 names .aether/worktrees and #351', ...)
test('AGENTS.md names plugins/aether-ext and says that validate runs scripts/validate.js', ...)
test('contributing.md says that test:mod and validate cover plugins/aether-ext', ...)
test('components.md declares muse-models.js once', ...)
```

(Add them next to the pins that already exist in `tests/docs-032.test.js` and `tests/docs-facts.test.js`; change `A1–A141` to `A1–A142` in both.)

**Acceptance:** `node --test tests/docs-032.test.js tests/docs-facts.test.js tests/components-docs.test.js` pass; the README stays within 160 lines and in order.

### Task 38: version 0.50.0

**Aether:**
- Area: docs
- Owns: `plugins/aether/.claude-plugin/plugin.json`, `tests/launcher.test.js`, `README.md`, `docs/changelog.md`, `tests/docs-facts.test.js`
- Depends on: Task 37 — `tests/docs-facts.test.js` is changed there, and the decisions it lists are final
- Serves: R49

**Interfaces:** version `0.50.0` in `plugin.json`, in the pin of `tests/launcher.test.js:130-132`, in the `Version` line of the README (lines ~14 and ~16) and in the first `Version X.Y.Z:` line of `docs/changelog.md`, with an entry that lists the fixes by issue number (#345, #351, #347, #118, #323, #326, #325, #330, #336, #346, #348, #349, #341, #342, #344, #319, #327, #340, #339, #320, #321, #331, #333, #332, #335), as `docs/contributing.md` says. The pins of the changelog history in `tests/docs-facts.test.js:660-662` move one place: 0.50.0 is the first, 0.49.0 the second. No tag is created (C20).

**Tests (write first):** `tests/launcher.test.js` pins `0.50.0`; in `tests/docs-facts.test.js` the first version of the changelog is `0.50.0`, the second `0.49.0`, and the entry mentions the issue numbers above; the README's `Version` equals `plugin.json`.

**Acceptance:** `npm test` is green; `git tag --list 'aether--v0.50.0'` is empty; `plugin.json`, the pin, the README and the changelog agree.

### Task 39: aether-ext setup minors

**Aether:**
- Area: ext
- Owns: `plugins/aether-ext/lib/setup.mjs`, `plugins/aether-ext/bin/aeth-ext-setup`, `plugins/aether-ext/launcher/aeth-ext`, `plugins/aether-ext/skills/setup/SKILL.md`, `tests/aether-ext-setup.test.js`, `tests/aether-ext-launcher.test.js`, `tests/aether-ext-docs.test.js`
- Depends on: none
- Serves: R44

**Interfaces:** the unit minors of task-5 of #331 (split from Task 12, which keeps R45):

- the setup's rules of replacement and of refusal have tests;
- a file-system error that is not a `SetupError` ends with a message, not a trace (`bin/aeth-ext-setup`);
- the stub and `newestLauncher` choose the same on a tie: decide by the name when the times are equal;
- the shell lines of the skill are a bullet of their own, not a sub-bullet of `AETH_EXT_CTX` (`skills/setup/SKILL.md`).

**Tests (write first):**

```text
test('setup: one test for each rule of replacement and each rule of refusal', ...)                  // read lib/setup.mjs for the rules; write them as data: each case, its outcome
test('a file-system error that is not a SetupError ends with a one-line message and exit 1, no stack', ...)
test('newestLauncher and the stub pick the same file when two launchers have the same time (the lower name wins)', ...)
test('the setup skill has the shell lines as a bullet of their own', ...)                         // tests/aether-ext-docs.test.js
```

**Acceptance:** the tests pass and fail before the fix; `node --test tests/aether-ext-setup.test.js tests/aether-ext-launcher.test.js tests/aether-ext-docs.test.js` is green and `claude plugin test plugins/aether-ext` stays green.

### Task 40: the wait of a quota pause is out of the hours

**Aether:**
- Area: runs
- Owns: `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/autonomy-command.js`, `plugins/aether/lib/run-timings.js`, `tests/autonomy.test.js`, `tests/aether-autonomy.test.js`, `tests/quota-brake-scenarios.test.js`
- Depends on: Task 29 — same files, `lib/autonomy.js` and `lib/autonomy-command.js`
- Depends on: Task 2 — the `paused` record status of the sweep, and `tests/quota-brake-scenarios.test.js`, owned there
- Serves: R31

**Interfaces:**

- R31: `pausedMsOf` (`lib/autonomy.js:744-753`) counts each pause from `started` to `min(resumeAt, now)`, and `elapsed` (:1154) subtracts it. A pause ends when the run really resumes (`resumed` in the pause, written by `continue` in `lib/autonomy-command.js` or by the first command of the run after the pause) and not at `resumeAt`, so the wait between `resumeAt` and the waking does not count either; every pause is written with `started` (:1385) and `lib/run-timings.js:70-101` computes the same figure.

**Tests (write first):**

```text
test('R31: a pause from 10:00 to 12:00 with the run resumed at 15:00 counts 5 h of pause, and the elapsed hours exclude it', ...)  // fake clock
test('R31: a pause not yet resumed counts to now', ...)
test('R31: run-timings and pausedMsOf give the same figure', ...)
test('R31: the run 12e5 of the issue: 14.15 h counted with 1.5 h of work gives about 1.5 h elapsed', ...)
```

**Acceptance:** the R31 tests pass and fail before; `tests/autonomy.test.js`, `tests/aether-autonomy.test.js` and `tests/quota-brake-scenarios.test.js` are green.
