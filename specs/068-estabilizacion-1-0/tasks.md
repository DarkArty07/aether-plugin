# Tasks: estabilizar Aether 1.0.0 para Claude Code

**Spec:** [spec.md](spec.md)

## Global Constraints

- Node.js 22, CommonJS, no dependencies. Tests use `node:test` and `node:assert/strict`, on the throwaway repositories of `tests/helpers.js` (`tempDir`, `makeRepo`), the fixtures of `tests/run-session-fixture.js` and `tests/plan-fixtures.js`, and the stubbed agents of `tests/workflow-harness.js`.
- No test and no unit touches the network, a real provider, a paid call, the owner's real `~/.aether`, `~/.claude` or `.aether/` records, or GitHub. Every record a test needs is synthetic and lives in a `tempDir` or an `AETHER_DATA_DIR` of its own (R4, R14). Never run `bin/aether-lane` or `scripts/lane-smoke.js`.
- No unit writes under `specs/` or `.specify/`, and none edits `plugins/aether-ext/**`.
- The surface does not grow: no new module under `plugins/aether/lib/`, no new `bin/` command, no new verb or flag of an existing bin, no new class of irreversible action in the guard (R5). Internal helpers stay private to their file. The one new product file of the whole plan is `scripts/rollout-check.js`.
- Line numbers in the plan are reading positions of 2026-12-20 on `release/1.0.0`: confirm them in the file before editing.
- A diagnosis the plan marks as a hypothesis (#394, #384, #360 and every C5 issue) is confirmed by a test that reproduces the symptom with synthetic evidence before any product code changes. If the test passes unchanged, the issue is not real: the test stays as its evidence and no product code changes.
- A C5 test file starts with this two-line evidence note, and the unit's report repeats it per issue (the Lead publishes it on the issue; no unit writes to GitHub):

      // #NNN <real | no real | no verificable con sustitutos>. <the risk in one line>.
      // Evidencia: <the test that shows it, or the limit verified with substitutes and what the real provider would still have to show>.

- A real C5 issue is fixed only when it reaches data protection, the validity of limits, the verification of the work or the certification of the release (R13). Any other real finding becomes a documented `todo` test (`test(name, { todo: '<why>' }, …)`) and is named in the report. No global sandbox permission is opened.
- Existing tests keep passing unless a task changes the behavior they pin; the task that changes it owns and updates that test. Each task runs the whole `npm test` before it is done.
- Old data formats are read as before: nothing written before 1.0.0 changes shape or becomes unreadable.
- Tests that start child processes use `process.execPath` and short fixed timeouts; no test waits in real time on a clock (pass `now` values).
- Docs prose follows `tests/docs-facts.test.js`: every code span that names a repository path must exist, and no new page is added.

## Aether Execution

- Test command: `npm test`
- Max agents: 200

## Checklist

El [cierre de 1.0.0](../../docs/handoff/2026-12-21-aether-1.0.0.md) confirma la entrega en `3af6fe8`. Para T012 a T016 la marca indica que se hizo la comprobación solicitada. El informe indica qué riesgos quedaron abiertos.

- [x] T001 [P] [US1] Credit worked time in `recordBeat` so a late beat does not become a suspension in `plugins/aether/lib/autonomy.js` → Task 1
- [x] T002 [US2] Keep the run's spend from falling when the swarm is finalized in `plugins/aether/lib/autonomy.js` → Task 2
- [x] T003 [US3] Make status and refusal agree at each ceiling and gate in `plugins/aether/lib/autonomy.js` → Task 3
- [x] T004 [P] [US4] [US5] Keep an irreversible action denied in enforce when its pending entry cannot be written in `plugins/aether/lib/guard.js` → Task 4
- [x] T005 [P] [US6] Lock the pending list so a removal keeps a concurrent entry in `plugins/aether/lib/pending.js` → Task 5
- [x] T006 [P] [US7] Lock every read-modify-write of the lessons ledger and its pending list in `plugins/aether/lib/lessons.js` → Task 6
- [x] T007 [US8] Restore an archived lesson per working copy and keep the replaced version in `plugins/aether/lib/lessons.js` → Task 7
- [x] T008 [P] [US9] Advance a reused unit branch to the integration tip in `plugins/aether/lib/worktrees.js` → Task 8
- [x] T009 [P] [US10] Defer the final review until the whole plan is integrated in `plugins/aether/lib/plan-compile.js` → Task 9
- [x] T010 [US9] Prepare new and resumed units through `ensure` before counting attempts in `plugins/aether/workflows/run.workflow.js` → Task 10
- [x] T011 [US9] [US10] Cover three tasks in two `--only` batches with an interruption in `tests/workflow-resume-batches.test.js` → Task 11
- [x] T012 [US11] Verify #344, #223 and #368 in `tests/c5-autonomy.test.js` → Task 12
- [x] T013 [P] [US11] Verify #321 in `tests/c5-skills.test.js` → Task 13
- [x] T014 [P] [US11] Verify #362 and #385 in `tests/c5-test-env.test.js` → Task 14
- [x] T015 [P] [US11] Verify #396 in `tests/c5-codex.test.js` → Task 15
- [x] T016 [P] [US11] Verify #360 in `tests/c5-gate-load.test.js` → Task 16
- [x] T017 [P] [US13] Cover the non-Lead, direct, delegate and swarm scenarios with simulated agents in `tests/candidate-scenarios.test.js` → Task 17
- [x] T018 [P] [US12] [US13] Add the disposable-environment rollout check in `scripts/rollout-check.js` → Task 18
- [x] T019 [P] [US12] Declare the 1.x contract, the update and the rollback in `docs/contributing.md` → Task 19
- [x] T020 [US12] Set the version to 1.0.0 everywhere it is the current version in `plugins/aether/.claude-plugin/plugin.json` → Task 20

### Task 1: Worked time is not a suspension

**Aether:**
- Area: autonomy
- Owns: `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/autonomy-command.js`, `tests/autonomy-awake.test.js`, `tests/autonomy-abandoned-run.test.js`, `tests/autonomy.test.js`
- Depends on: none
- Serves: R1, R4

**Interfaces:**

- `recordBeat(mainRoot, session, now, { dataDir = runDataDir() } = {})` in `lib/autonomy.js`: a fourth optional argument, so the beat can read the delegate log. `autonomy-command.js` passes the `dataDir` it already holds. The return value stays `{ beat: false }` or `{ beat: true, run: <id> }`.
- Credited work (private helper, name free, for example `workedMarksOf(mainRoot, run, paths, dataDir)` returning a sorted array of epoch ms): (a) the timestamps of the launch and result lines of `<dataDir>/delegates/log.jsonl` that belong to the run's sessions (read with `delegateAttemptWindows` or `readAllEntries` from `lib/delegate-log.js`; reuse them, write no new reader of that file), and (b) the modification times of the files under `<mainRoot>/.aether/runs/<id>/` of the swarm runs whose launch session is one of the run's sessions or records none (find where `lib/run.js` records the session).
- Rule when `recordBeat` closes a gap `[last, now]` (only when `now - last > AWAKE_GAP_MS`): take the credited marks inside `(last, now)`, sorted: `m1 … mk`. With none, push `[last, now]` as today. With some: (a) every stretch between consecutive points of `last, m1, …, mk` that is longer than `WORK_GAP_MS` is pushed as a gap (a suspension with work before and after it stays discounted: a swarm sends no beats, so after the machine wakes its integrations land before the next beat); the shorter stretches were awake; (b) the final stretch `[mk, now]` is pushed only when `now - mk > AWAKE_GAP_MS`. `WORK_GAP_MS` is a private constant of `autonomy.js`, 60 minutes: well above the spacing of about 15 minutes of the #394 integrations, far below an overnight suspension. The trimmed gaps are what is written to `awake.json`, so they do not change when `.aether/runs/<id>/` is later deleted by `aether-report finalize`.
- `awakeGapsAt` applies the same trim to its provisional `[last, now]` gap, read-only (it may return more than one gap for it). `pausedMsOf` does not change. Gaps already written are read as they are and not rewritten.

**Tests (write first):** add to `tests/autonomy-awake.test.js`, using `setupRuns`, `A`, `MIN`, `HOUR`, `T0` of `tests/run-session-fixture.js` and the file's `beatsEvery`, `readAwake`, `statusAt`. Each test fails on the current code.

```js
// Writes `n` synthetic integration files of a swarm run whose mtimes are spread between `from` and `to`.
function integrations(s, id, n, from, to) {
  const dir = path.join(s.repo.dir, '.aether', 'runs', id, 'units')
  fs.mkdirSync(dir, { recursive: true })
  for (let i = 0; i < n; i++) {
    const at = new Date(from + Math.round(((to - from) * i) / (n - 1)))
    const file = path.join(dir, `task-${i + 1}.json`)
    fs.writeFileSync(file, '{}\n')
    fs.utimesSync(file, at, at)
  }
}

test('13 integrations inside a long gap are worked time, not a suspension (#394)', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'swarm-synthetic-1', 13, T0 + 30 * MIN, T0 + 3 * HOUR + 25 * MIN)
  autonomy.recordBeat(s.repo.dir, A, T0 + 3 * HOUR + 30 * MIN, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [], 'the last work is 5 minutes before the beat: no gap is left')
  const status = statusAt(s, A, T0 + 3 * HOUR + 30 * MIN)
  assert.equal(status.hours.paused, 0)
})

test('only the tail after the last credited work is kept when it is longer than the gap limit', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'swarm-synthetic-1', 3, T0 + 20 * MIN, T0 + HOUR)
  autonomy.recordBeat(s.repo.dir, A, T0 + 3 * HOUR, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + HOUR, T0 + 3 * HOUR]])
})

test('a real 11 h suspension with work before and after it is still discounted (#357)', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  integrations(s, 'swarm-synthetic-1', 3, T0 + 10 * MIN, T0 + 40 * MIN) // work before the suspension
  integrations(s, 'swarm-synthetic-2', 3, T0 + 11 * HOUR + 40 * MIN, T0 + 12 * HOUR + 10 * MIN) // integrations after waking
  autonomy.recordBeat(s.repo.dir, A, T0 + 12 * HOUR + 15 * MIN, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0 + 40 * MIN, T0 + 11 * HOUR + 40 * MIN]])
  assert.equal(statusAt(s, A, T0 + 12 * HOUR + 15 * MIN).hours.paused, 11)
})

test('a gap with no credited work is kept whole (a real suspension)', (t) => {
  const s = setupRuns(t)
  const a = s.open(A, {}, T0)
  autonomy.recordBeat(s.repo.dir, A, T0, { dataDir: s.dataDir })
  autonomy.recordBeat(s.repo.dir, A, T0 + 2 * HOUR, { dataDir: s.dataDir })
  assert.deepEqual(readAwake(s.repo, a.run.id).gaps, [[T0, T0 + 2 * HOUR]])
})

test('a delegate-log launch and result inside the gap count as worked time', (t) => {
  // Write two synthetic lines of <dataDir>/delegates/log.jsonl (the shape delegate-log.js reads) for session A
  // at T0 + 40 min and T0 + 100 min, then a beat at T0 + 105 min: no gap is left.
})

test('the trimmed gap survives deleting the swarm run directory (finalize)', (t) => {
  // As the first test, then fs.rmSync(path.join(s.repo.dir, '.aether', 'runs'), { recursive: true }):
  // statusAt reports the same pausedMs as before the deletion.
})

test('two overlapping quota pauses and a suspension count each moment once', (t) => {
  // A quota pause [T0 + 1 h, T0 + 2 h] and a kept gap [T0 + 90 min, T0 + 3 h]: pausedMs is 2 h, not 2 h 30 min.
})

test('a gap written by an older version is read as it is and not rewritten', (t) => {
  // Write awake.json = { last, gaps: [[T0, T0 + 2 * HOUR]] } by hand; a later beat leaves that gap unchanged.
})

test('the provisional gap of the grace window uses the same trim, read-only', (t) => {
  // staleSince set, now inside the grace window, credited work inside [last, now]: awakeGapsAt returns the trimmed
  // gap and awake.json is not modified.
})
```

The three comment-only tests above are written in full by the implementer in the same style (open run, synthetic evidence, `recordBeat` with `{ dataDir: s.dataDir }`, assert on `awake.json` and `status`).

**Acceptance:**
- The 13-integration case leaves no suspension; a gap without work is kept whole; only the tail after the last work is kept when it exceeds `AWAKE_GAP_MS`; a stretch longer than `WORK_GAP_MS` between two credited marks is kept (the 11 h suspension with work before and after still reads `hours.paused` 11).
- A trimmed gap is stored at close time and does not change if the swarm run directory disappears.
- Two overlapping pauses count once; gaps written before this change read and behave as before.
- `autonomy-command.js` passes `dataDir`; `npm test` is green.

### Task 2: The run's spend does not fall when the swarm is finalized

**Aether:**
- Area: autonomy
- Owns: `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/report.js`, `plugins/aether/lib/run.js`, `tests/autonomy-spend-once.test.js`, `tests/autonomy-swarm-spend.test.js`, `tests/autonomy-spend-sessions.test.js`, `tests/harness-agnostic-state.test.js`, `tests/wt-sweep.test.js`, `tests/autonomy-spend-finalize.test.js`
- Depends on: Task 1 — both change `autonomy.js`, and the two tasks must not run in the same wave
- Serves: R2, R4

**Interfaces:**

- No new function is part of the contract. The behavior: `autonomy.status(mainRoot, { session, dataDir, now })` reports `usd.spent` (read where `swarmSpend` and `spendSplitOf` build it) and that figure must not decrease when `aether-report finalize` removes `.aether/runs/<id>/`.
- Hypotheses, to be discarded by the test in this order: (1) `finalize` writes the `finalized` record of `runs.jsonl` to `run.sharedDir()` or to `options.dataDir`, and `swarmSpend` (which gets an explicit `dataDir`) reads `sharedReadDirs(env, dataDir)`, which does not include the shared directory unless `AETHER_SHARED_DIR` is set; (2) the record fails `inWindow` or `matchesSession`; (3) `keep` drops the record for lacking `lanes.totals.run.totalUsd`. Fix the cause the test shows, in `autonomy.js`, `report.js` or `run.js`. Do not add a persisted "maximum seen" mark.
- Attribution rule that must hold: one record per run id (`keep`, the larger reading), shared and private data both read by default, an explicit `AETHER_DATA_DIR` configuration reads no other directory, and another session or repository is never added.

**Tests (write first):** new file `tests/autonomy-spend-finalize.test.js`. Build the evidence with the fixture of `tests/autonomy-swarm-spend.test.js` (a run open, a swarm run with a synthetic figure of US$ 124.03 spread across lane totals, `AETHER_DATA_DIR` and `AETHER_SHARED_DIR` in a `tempDir`). Every test starts from the status before finalizing and compares after.

```js
test('usd.spent does not drop when aether-report finalize removes the swarm run (#384)', (t) => {
  // before = status(...).usd.spent  -> 124.03 (to the cent)
  // run `finalize` for the swarm run through lib/report.js (the function the bin calls), which deletes .aether/runs/<id>/
  // after = status(...).usd.spent
  assert.ok(after >= before - 0.005, `spent went from ${before} to ${after}`)
})

test('the finalized record in the shared directory is read by default', (t) => {})
test('a finalized record only in the private directory is read', (t) => {})
test('the same record in both directories counts once', (t) => {})
test('an explicit AETHER_DATA_DIR reads no record of another directory', (t) => {})
test('a record of another session or another repository is not added', (t) => {})
test('each call is attributed once: a swarm still on disk and its finalized record are not summed', (t) => {})
```

Write the six comment-bodied tests in full in the same style; each asserts a figure to the cent. If the first test passes on the current code, keep it as evidence and report that the descent was not reproduced; still keep the matrix tests.

**Acceptance:**
- The descent is reproduced and fixed at its cause, or shown not to reproduce, with the matrix of attribution tests passing either way.
- No persisted "maximum seen" figure exists; `npm test` is green.

### Task 3: Status and refusal agree at each ceiling

**Aether:**
- Area: autonomy
- Owns: `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/delegate-task.js`, `plugins/aether/lib/delegate-run.js`, `plugins/aether/lib/delegate-chain.js`, `plugins/aether/lib/seat-calls.js`, `plugins/aether/workflows/design.workflow.js`, `tests/ceiling-parity.test.js`, `tests/autonomy-refusal.test.js`, `tests/workflow-design.test.js`
- Depends on: Task 2 — `autonomy.js` and the spend figure must be settled before the `cost` ceiling is pinned
- Serves: R3, R4

**Interfaces:**

- `statusOfRun(...)` sets `stop` (`quota`, `time` or `cost`) and `launchRefusal(cwd, { session, dataDir, now })` returns the refusal from it; they stay the single door. `launchRefusal` also returns `unreadable` for an unreadable run state; that is not a ceiling and is outside the parity.
- The gates that must go through `launchRefusal`: `aether-delegate begin` (`delegate-task.js`), `aether-plan compile` (`plan-compile.js`, which this task does not own and does not edit), the opening of `/aether:design` (`seat-calls.js` and `design.workflow.js`), and the attempts of `delegate-run.js` and `delegate-chain.js`. A gate that does not use `launchRefusal` is moved onto it; no second door is created. If `plan-compile.js` shows a defect, report it in the unit report instead of editing it.

**Tests (write first):** new file `tests/ceiling-parity.test.js`. For each ceiling `['time', 'cost', 'quota']`, build a synthetic Lead-session run at that ceiling (open run with `hours` or `usd` small, or a quota pause, with fixed `now`) and one under it. For each gate, in both directions:

```js
for (const ceiling of ['time', 'cost', 'quota']) {
  test(`at the ${ceiling} ceiling, status.stop and every gate refuse together`, (t) => {
    const s = setupAtCeiling(t, ceiling)            // helper of the file, builds the synthetic run
    const status = autonomy.status(s.repo.dir, { session: s.session, dataDir: s.dataDir, now: s.now })
    assert.equal(status.stop, ceiling)
    for (const gate of gates(s)) {                  // begin, compile, design opening
      const r = gate()
      assert.equal(r.refused, true, `${gate.label} must refuse at ${ceiling}`)
      assert.match(r.reason, reasonOf(ceiling))     // the reason of that ceiling, not a fixed text
    }
  })
  test(`under the ${ceiling} ceiling, status has no stop and no gate refuses`, (t) => {
    // same helper with the run under its limit: status.stop is falsy and every gate lets the launch through.
  })
}
test('a session that is not a Lead session is not refused, with or without a ceiling', (t) => {})
```

`gates(s)` calls `aether-delegate begin` through `lib/delegate-task.js`, `aether-plan compile` through `lib/plan-compile.js`, and the design opening through `lib/seat-calls.js`, each with an environment of its own (`AETHER_DATA_DIR`, session variable). Write `setupAtCeiling`, `gates` and `reasonOf` in the file.

**Acceptance:**
- For each of the three ceilings, status shows the ceiling if and only if every gate refuses; no gate refuses without it and none lets a launch through with it.
- Any gate found outside `launchRefusal` is moved onto it; `npm test` is green.

### Task 4: An irreversible action stays denied when its pending entry cannot be written

**Aether:**
- Review: xhigh — a failed registration must not open an irreversible action (push, publish, delete) in `enforce`
- Area: guard
- Owns: `plugins/aether/lib/guard.js`, `tests/guard.test.js`, `tests/guard-merge-main.test.js`, `tests/guard-skills.test.js`, `tests/guard-pending-fail.test.js`
- Depends on: none
- Serves: R5

**Interfaces:**

- `recordAndDecide` in `lib/guard.js` (near line 1387) today does `if (!appendPending(...)) return null`. With `mode === 'enforce'` and a failed `appendPending`, it returns a denial in the shape of its other `enforce` denials, whose reason says that the pending entry could not be written and that the action stays denied. With `mode === 'log'` it still returns `null`. `repoPaths` failing still returns `null`. The `ensureExcluded` and `appendPending` calls run inside a `try`: in `enforce`, an exception from either also denies (`decideBash` today catches every exception and lets the action through). No guard path calls `readPending` before `recordAndDecide` (only `skill-auto.js` and `observe-read.js` do), so a directory at `.aether/pending.jsonl` does not throw `EISDIR` earlier; the first test confirms it. No change to classification, classes, granted actions, reads, or the inactivity outside a Lead session.

**Tests (write first):** new file `tests/guard-pending-fail.test.js`, built on the helpers of `tests/guard.test.js` (a Lead session, `AETHER_IRREVERSIBLE=enforce`). To make the pending list impossible to write, create `.aether/pending.jsonl` as a directory in the throwaway repo.

```js
test('enforce: a push with no grant is denied when .aether/pending.jsonl cannot be written (#220)', (t) => {
  const repo = leadRepo(t)
  fs.mkdirSync(path.join(repo.dir, '.aether', 'pending.jsonl'), { recursive: true })
  const r = guardBash(repo, 'git push origin main', { AETHER_IRREVERSIBLE: 'enforce' })
  assert.equal(denied(r), true)
  assert.match(reasonOf(r), /pending/i)
})
test('log mode: the same failure changes nothing', (t) => { /* not denied, as today */ })
test('enforce: an authorized action (grant recorded) is not denied when the list is unwritable', (t) => {})
test('enforce: a legitimate read is not denied when the list is unwritable', (t) => {})
test('a session that is not a Lead session is not denied when the list is unwritable', (t) => {})
test('enforce with a writable list: the entry is still recorded and the action denied', (t) => {})
test('enforce: a failure of the exclude file (a directory at .git/info/exclude) also leaves the action denied', (t) => {})
test('the classes of irreversible actions are the same as before this change', (t) => {
  // lib/autonomy.js exports CLASSES (the guard exports no list); compare as a set so the order does not matter
  assert.deepEqual([...new Set(require('../plugins/aether/lib/autonomy.js').CLASSES)].sort(), ['credentials', 'delete', 'deploy', 'merge-main', 'paid-call', 'publish', 'push', 'skill-install'])
})
```

Write `leadRepo`, `guardBash`, `denied` and `reasonOf` from what `tests/guard.test.js` already uses, and write the comment-bodied tests in full.

**Acceptance:**
- The first test and the exclude-file test fail before the change and pass after; the others pass before and after.
- No class of action is added; `npm test` is green.

### Task 5: A pending removal keeps a concurrent entry

**Aether:**
- Review: xhigh — a lost pending line loses a decision that protects the owner's data
- Area: guard
- Owns: `plugins/aether/lib/pending.js`, `tests/pending.test.js`, `tests/skill-auto.test.js`, `tests/pending-concurrent.test.js`
- Depends on: none
- Serves: R6

**Interfaces:**

- `appendPending(mainRoot, entry)` and `removePending(mainRoot, predicate)` in `lib/pending.js` both take `withLock(pendingFile(mainRoot), fn)` from `lib/common.js`. The lock is the existing best-effort one: when it is not obtained within `waitMs`, the function runs without it, so the guard never blocks. Return values and the `false`/`0` failure behavior are unchanged. `drainPendingSkills` does not change.

**Tests (write first):** new file `tests/pending-concurrent.test.js`, with real child processes (`child_process.spawn` of `process.execPath`).

```js
test('removePending keeps an entry of another class appended at the same time (#374)', async (t) => {
  const root = tempDir(t)
  // 300 entries { kind: 'skill', n } and 300 entries { kind: 'push', n }
  // child A removes every kind === 'skill' entry; child B appends 100 more { kind: 'push' } entries at the same time
  // after both exit: every push entry is present (300 + 100), no skill entry is left, no line is broken
})
test('two children appending 200 lines each leave 400 whole lines', async (t) => {})
test('with the list free, appendPending does not wait (under 200 ms)', (t) => {})
test('a lock held by a dead process does not block appendPending (the lock goes stale or the call runs without it)', (t) => {})
```

Write the three comment-bodied tests in full. The existing tests of `pending.test.js` and `skill-auto.test.js` stay green.

**Acceptance:**
- No entry appended during a removal is lost, of any class; a free list costs no wait.
- `npm test` is green.

### Task 6: The lessons ledger loses no concurrent write

**Aether:**
- Review: xhigh — a lost write of the lessons ledger loses the owner's learned rules
- Area: lessons
- Owns: `plugins/aether/lib/lessons.js`, `tests/lessons.test.js`, `tests/lessons-cycle.test.js`, `tests/lessons-cases.test.js`, `tests/lessons-concurrent.test.js`
- Depends on: none
- Serves: R7

**Interfaces:**

- A private helper in `lib/lessons.js`, `withLedger(ledgerRoot, fn)`, equal to `withLock(lessonsPath(ledgerRoot), fn)`. It wraps each read-modify-write of the ledger: `recordLesson`, `recordCases`, `retireLesson`, `pruneLessons`, `promoteLesson` and, for Task 7, `restoreArchived`. The lessons pending list takes `withLock(pendingPath(mainRoot), …)` in `appendPending`/`capturePending` additions and around the `renameSync` to `.work` and the read of the copy in `ingestPending`. The lock is not re-entrant: no function holds two locks at once, and `withLedger` is not nested.
- Readers never see a half file (`writeAtomic` already guarantees it); data written before 1.0.0 keeps its format.

**Tests (write first):** new file `tests/lessons-concurrent.test.js`, with real child processes that require `plugins/aether/lib/lessons.js` and run one operation each on the same `tempDir` ledger.

```js
test('two recordLesson calls at the same time keep both lessons and their history (#393)', async (t) => {
  // N = 20 children, each records a different rule; afterwards 20 rows, each with its own event
})
test('recordLesson and retireLesson at the same time keep both effects', async (t) => {})
test('a reader looping on readLessons while children write never sees broken JSON', async (t) => {})
test('capturePending while ingestPending renames the list loses no captured entry', async (t) => {})
test('a ledger written before 1.0.0 (no new field) is read and updated without losing a row', (t) => {})
```

Write the four comment-bodied tests in full, with at most 4 s total per test and a deterministic count of rows as the assertion.

**Acceptance:**
- The concurrent tests fail on the current code (lost rows) and pass after; `npm test` is green.

### Task 7: Restoring a lesson does not mix working copies

**Aether:**
- Review: xhigh — restoring the wrong history overwrites a rule of the owner's ledger
- Area: lessons
- Owns: `plugins/aether/lib/lessons.js`, `tests/lessons.test.js`, `tests/lessons-cycle.test.js`, `tests/lessons-restore.test.js`
- Depends on: Task 6 — same file, and `restoreArchived` runs inside `withLedger`
- Serves: R8

**Interfaces:**

- New archive entries of a lesson (written by `retireLesson` and `pruneLessons`, and by the replacement below) carry `ledger`: the real path of the working copy whose ledger changed (`fs.realpathSync(ledgerRoot)`).
- `restoreArchived(mainRoot, ledgerRoot, id)` picks the last archive entry of `id` whose `ledger` equals the real path of `ledgerRoot`; only when no entry of that id has a `ledger` (data from before 1.0.0) does it use the last one without `ledger`. An entry with another `ledger` is never used. It throws `no archive entry for id: <id>` when none applies.
- Before it replaces a current row that differs from the restored one, it archives the current row with `reason: 'restored-over'` and its `ledger`, so the replaced version is recoverable. All inside `withLedger`.
- Only these integrity risks of #392 and #393 are treated.

**Tests (write first):** new file `tests/lessons-restore.test.js`, with two working copies (`makeRepo` plus a `git worktree add`, or two `tempDir` ledgers sharing one `mainRoot` archive).

```js
test('restoring id X in copy A does not use the history of copy B (#392)', (t) => {
  // both copies hold a lesson with the same id and different text; each retires it; restore in A brings A's text
})
test('the current row it replaces is archived and restorable', (t) => {
  // restore over a changed current row; the archive holds event archive, reason restored-over, with that row; restore of it works
})
test('archive entries without ledger (older data) are restored as before', (t) => {})
test('an entry of another copy is not used even when it is the only one for the id', (t) => {
  assert.throws(() => restoreArchived(main, ledgerA, 'x'), /no archive entry for id: x/)
})
test('two concurrent restores of different ids in the same copy keep both', async (t) => {})
```

Write the comment-bodied tests in full.

**Acceptance:**
- Restoring never mixes histories and the replaced version stays recoverable; pre-1.0.0 archives restore as before.
- `npm test` is green.

### Task 8: A reused unit branch receives the integration advance

**Aether:**
- Area: worktrees
- Owns: `plugins/aether/lib/worktrees.js`, `tests/worktrees-ensure.test.js`, `tests/aether-wt.test.js`
- Depends on: none
- Serves: R9

**Interfaces:**

- `ensure(cwd, runId, taskId)` in `lib/worktrees.js`. When the unit's branch already existed (the worktree is reused, or the branch is re-attached), after `commitOwnedWork` it checks whether the branch contains the tip of the integration branch (`graph.integration.branch`); if not, it runs `git merge --no-edit <integration>` in the unit worktree.
- The returned object keeps `{ path, branch, created, salvaged }` and gains fields only when something happens: `advanced: true` when the merge advanced the branch, or `conflict: [files]` when the merge conflicted (then `git merge --abort` has run and the branch, the worktree and `patches/<task>.patch` are untouched). A local change that blocks the merge is reported as `conflict`. In the ordinary case the object is exactly as today, so `deepEqual(ensure(...), { ...r, created: false })` still holds.

**Tests (write first):** add to `tests/worktrees-ensure.test.js`, using `makeRepo`, `compile`, `plan`, `task`, `commitIn`.

```js
test('ensure advances a reused unit branch to the integration tip', (t) => {
  const repo = makeRepo(t)
  const args = compile(repo, plan([task(1), task(2)]))
  const first = ensure(repo.dir, args.runId, 'task-1')
  commitIn(repo, repo.dir, 'other.txt', 'integrated by another unit\n', 'integrate other')   // makeRepo leaves repo.dir on feature/x, the integration branch: it moves on
  const again = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(again.advanced, true)
  assert.equal(repo.git('-C', first.path, 'merge-base', '--is-ancestor', 'feature/x', 'HEAD'), '')
  assert.ok(fs.existsSync(path.join(first.path, 'other.txt')))
})
test('ensure keeps the unit own commits when it advances the base', (t) => {})
test('ensure reports a conflict, aborts the merge and leaves the branch intact', (t) => {
  // unit and integration both change the same line of the same file
  // r.conflict deepEquals ['clash.txt']; git status of the unit worktree is clean; the unit branch tip is unchanged
})
test('ensure with nothing to advance returns exactly the old shape', (t) => {
  assert.deepEqual(ensure(repo.dir, args.runId, 'task-1'), { ...r, created: false })
})
test('a recreated worktree of a stored branch advances too', (t) => {})
test('aether-wt ensure prints advanced and conflict as JSON fields', (t) => {})
```

Write the comment-bodied tests in full.

**Acceptance:**
- A reused branch behind the integration tip is advanced; a conflict is reported with the merge aborted and nothing lost; the old return shape is untouched when nothing happens.
- `npm test` is green.

### Task 9: The final review waits for the whole plan

**Aether:**
- Area: workflow
- Owns: `plugins/aether/lib/plan-compile.js`, `plugins/aether/workflows/run.workflow.js`, `tests/aether-plan.test.js`, `tests/compile-run-launches.test.js`, `tests/plan-relaunch.test.js`, `tests/workflow-review-once.test.js`, `tests/workflow-review-scope.test.js`, `tests/workflow-final-review-cycle.test.js`, `tests/workflow-final-slices.test.js`, `tests/workflow-plan-tasks.test.js`, `tests/workflow.test.js`
- Depends on: none
- Serves: R10

**Interfaces:**

- `aether-plan compile` adds `planTasks` to the workflow arguments: the ids of every task of the plan (`parsed.tasks`), also when `--only` is used.
- `readArgs` in `run.workflow.js` validates `planTasks` as a list of ids that match `TASK_ID` and reports a bad value as it does for `earlierUnits`.
- `launchComplete()` additionally requires that every id of `planTasks` is merged in this launch, listed in `earlierUnits`, or in `alreadyMerged`. Without `planTasks` (arguments of an older compile) it behaves as today. `input.review === true` still forces the review. `reviewScope()` is unchanged. A complete run (without `--only`) has `planTasks` equal to its own units and does not change.

**Tests (write first):** new file `tests/workflow-plan-tasks.test.js` with `runWorkflow` of `tests/workflow-harness.js`, plus checks added to `tests/aether-plan.test.js`.

```js
test('compile --only lists the whole plan in planTasks', (t) => {
  const args = compile(repo, plan([task(1), task(2), task(3)]), ['--only', 'task-1,task-2'])
  assert.deepEqual(args.planTasks, ['task-1', 'task-2', 'task-3'])
})
test('a batch that integrates all of its own units does not review while the plan has tasks left (#361)', async (t) => {
  // args with planTasks of 3 tasks, only task-1 and task-2 launched and merged
  // result.review is deferred, no reviewer agent ran, the reason names task-3
})
test('the last batch integrates everything and the integrated set is reviewed once', async (t) => {
  // earlierUnits holds task-1 and task-2 (merged); this launch merges task-3: exactly one reviewer call over all three
})
test('input.review === true forces the review with tasks left', async (t) => {})
test('arguments without planTasks behave as before', async (t) => {})
test('a complete run (no --only) reviews as before', async (t) => {})
test('a planTasks entry that is not a task id is rejected', async (t) => {})
```

Write the comment-bodied tests in full, following the fixtures of `tests/workflow-review-once.test.js` and `tests/workflow-review-scope.test.js`.

In `tests/workflow.test.js`, change only the `relaunchOf` fixture used by the two relaunch cases («a relaunch of one haiku task never reviews on Sonnet…» and «a relaunch that merges a task whose review is xhigh runs Opus at xhigh»): the relaunch must carry the evidence that task-1 of the first launch was integrated (as `earlierUnits` or `alreadyMerged` do in a real relaunch), because with `planTasks` those cases would otherwise defer the review. Do not force `review` and keep every assertion of both cases as it is.

**Acceptance:**
- A `--only` batch with plan tasks still undone defers the final review with a reason that names them; the batch that completes the plan reviews the integrated set once; an explicit `review: true` is respected; an old argument set behaves as before.
- `npm test` is green.

### Task 10: Prepare new and resumed units before counting an attempt

**Aether:**
- Area: workflow
- Owns: `plugins/aether/workflows/run.workflow.js`, `plugins/aether/agents/implementer.md`, `plugins/aether/lib/lane-calls.js`, `plugins/aether/lib/lane-work.js`, `plugins/aether/lib/lane-command.js`, `plugins/aether/hooks/ops-command.mjs`, `plugins/aether/hooks/ops.test.ts`, `tests/ops-command.test.js`, `tests/workflow-harness.js`, `tests/workflow.test.js`, `tests/workflow-block-hint.test.js`, `tests/workflow-ladder.test.js`, `tests/workflow-foreign-tests.test.js`, `tests/workflow-stuck.test.js`, `tests/workflow-run-rescue.test.js`, `tests/workflow-resume-unit.test.js`, `tests/workflow-lanes.test.js`, `tests/workflow-superdelegation.test.js`, `tests/lane-work.test.js`, `tests/aether-lane.test.js`
- Depends on: Task 8 — uses the `advanced` and `conflict` fields of `ensure`
- Depends on: Task 9 — same file, `run.workflow.js`
- Serves: R9, R19

**Interfaces:**

- In `work(unit)` of `run.workflow.js`, prepare both new and resumed units through `ops` with `aether-wt ensure <run> <unit>` before counting the attempt. This includes a stored branch with no recorded attempt. Retry only a transient lock or unavailable verified base, at most three calls. Never guess the base, launch an implementer, count an attempt or climb the ladder if preparation fails.
- With `conflict`, the unit ends with `finish(unit, 'blocked', 'blocked-base-conflict: <files>')`, with no attempt counted and nothing recorded in the ladder, so it does not count against the agent and does not climb. `blocked-base-conflict` is not in `STUCK_REASONS`, so it does not open the Lead's wait; the unit's branch and patch stay for recovery (`workLocationHint`).
- Native and external implementers use the prepared unit worktree without a second base acquisition. Do not accept an arbitrary worktree path or bypass the normal `ensure` for a standalone call. Preserve the brief and any carried patch.
- The mod's allowlist: `COMMANDS['aether-wt']` in `plugins/aether/hooks/ops-command.mjs` accepts merge, status, salvage, remove, diff, sweep, ladder, gate, stuck, stuck-tick and stuck-end, and not `ensure`, so in a real run the mod would refuse the step. Add `{ checks: [word('ensure'), is(RUN), is(TASK)] }` to that list (same form as `status`, `salvage` and `remove`). Add the form `` [`aether-wt ensure ${RUN} task-1`, ['ensure', RUN, 'task-1']] `` to the list of `tests/ops-command.test.js` (the test «every aether-wt command the workflow sends parses to its argument vector»), and one test to `plugins/aether/hooks/ops.test.ts` that an ops agent's `aether-wt ensure` runs in the mod as `['ensure', RUN, 'task-1']`, like the existing merge test. Run `npm run test:mod`.
- `tests/workflow-harness.js` answers the `aether-wt ensure` command as one more `aether-wt` command, returning a JSON object the test controls (`{ path, branch, created: false, salvaged: false }` plus `advanced` or `conflict` when set).

**Tests (write first):** new file `tests/workflow-resume-unit.test.js` with `runWorkflow`. The existing workflow tests that use their own `ops` handlers are listed in Owns and updated for the new command.

```js
test('the exact ensure prompt the workflow sends is accepted by the mod (parseOpsPrompt)', async (t) => {
  // import plugins/aether/hooks/ops-command.mjs as tests/workflow-stuck.test.js does; take the ops prompt the harness recorded
  // for the ensure step and assert parseOpsPrompt(prompt) names aether-wt with args ['ensure', run, 'task-1'] and is not refused
})
test('a unit with attempts > 0 calls ensure before its next attempt', async (t) => {
  // ladder state with one rejected attempt for task-1; the recorded ops commands include 'aether-wt ensure <run> task-1' before the implementer
})
test('an advanced base is used and the attempt runs as usual', async (t) => {})
test('a base conflict blocks the unit as blocked-base-conflict with no attempt counted and no ladder step', async (t) => {
  assert.equal(unit.status, 'blocked')
  assert.match(unit.reason, /^blocked-base-conflict: /)
  assert.equal(ladder.attemptsOf('task-1'), 1, 'the earlier attempt only')
  assert.equal(calls.implementer, 0)
})
test('blocked-base-conflict does not open the Lead wait (it is not a STUCK reason)', async (t) => {})
test('a unit with no recorded attempt is prepared before the implementer, including a stored branch', async (t) => {})
test('transient contention recovers once; persistent contention spends no attempt and a conflict is not retried', async (t) => {})
test('the unit branch and patch are named in the block message for recovery', async (t) => {})
```

Write the comment-bodied tests in full.

**Acceptance:**
- Both new and resumed units pass through `ensure` first, even with a stored branch and no attempts. Transient contention can recover before one implementation. Persistent contention or a conflict blocks the unit explicitly without an attempt or a climb and leaves its work recoverable.
- The mod accepts `aether-wt ensure` (`tests/ops-command.test.js` and `npm run test:mod` green), and the prompt the workflow sends parses.
- The whole set `tests/workflow-*.test.js` passes; `npm test` is green.

### Task 11: Three tasks in two `--only` batches with an interruption

**Aether:**
- Area: workflow
- Owns: `tests/workflow-resume-batches.test.js`, `tests/workflow-harness.js`
- Depends on: Task 10 — it exercises the resume step and the harness answer for `ensure`
- Serves: R11, R9, R10

**Interfaces:**

- The file uses `runWorkflow` and the stubbed agents of `tests/workflow-harness.js`, `compile`/`plan`/`task` of the fixtures, and no model call. It may extend `tests/workflow-harness.js` only to script an interruption between batches.

**Tests (write first):**

```js
test('three tasks in two --only batches, an interruption and a resume with an advanced base (#363, #361)', async (t) => {
  // Batch 1: compile with --only task-1,task-2; run; an interruption leaves task-2 stored (patch, attempt recorded)
  //   -> no final review (planTasks has task-3), result.review is deferred and names task-3
  // The integration branch advances by hand (a commit that another unit would have integrated)
  // Batch 2: compile with --only task-2,task-3 (earlierUnits has task-1); task-2 is resumed:
  //   -> ensure is called for task-2 and its base advances; task-3 runs; all three are merged
  //   -> exactly one final review, over the three integrated units
})
test('a resumed unit whose base conflicts ends blocked, with no attempt on the ladder, and the batch defers the review', async (t) => {})
test('batch 1 interrupted before any integration is relaunched without paying twice for a stored patch', async (t) => {})
```

Write the second and third test in full.

**Acceptance:**
- The three tests pass; batch 1 never reviews, batch 2 reviews once over the whole integrated set, the resumed unit goes through `ensure`, and a conflict blocks it with no attempt counted.
- No model call is made; `npm test` is green.

### Task 12: Evidence for #344, #223 and #368

**Aether:**
- Review: xhigh — #223 is the scope and revocation of the owner's grants, and a wrong fix would widen permissions
- Area: autonomy
- Owns: `tests/c5-autonomy.test.js`, `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/autonomy-command.js`, `tests/autonomy-per-session.test.js`, `tests/autonomy-refusal.test.js`, `tests/autonomy-spend-sessions.test.js`
- Depends on: Task 3 — all three issues live in `autonomy.js`, which Task 3 changes
- Serves: R12, R13, R14

**Interfaces:**

- The deliverable is `tests/c5-autonomy.test.js` with the evidence note of the global constraints for each of #344, #223 and #368. Product code changes only where a test shows a real impediment that reaches the validity of limits or data protection (R13).
- Aspects to cover: #344 background spend (lanes and delegates run in the background, `autonomy.js` near the spend attribution) is attributed to the run once and to the right session; #223 scope and revocation of a permission (`autonomy.js` near lines 419 and 431): the contract of today, not a new one: the registry is the file `grants.json` in the autonomy folder of the repository (`{ grants, revoked }`), a grant has `scope` `repo` (the default; it covers any session of the repository) or `session` (it covers only that session), and covers only its class and repository; `revoke` without `all` removes only the session-scoped grants of that class and session, with `all` every grant of the class, and never another class; the registry gains no entry on a revoke. A test must not invent a per-session scope for repository grants: if reading `grant`, `revoke` and `check` (near lines 419 and 431) shows a real defect, a fix that would narrow or widen grants is not made under this label: it is a `todo` test and a question in the report; #368 a refused opening (`launchRefusal`, near line 1446) leaves no fictitious autonomy: no run file, no grant and no status of an open run.

**Tests (write first):**

```js
// #344 <verdict>. Background spend is attributed to the run once and to its own session.
// Evidencia: <the tests below>.
test('#344: a background lane call and a background delegate each count once in usd.spent', (t) => {})
test('#344: background spend of another session is not added', (t) => {})
test('#223: a session-scoped grant covers only its session; a repo-scoped grant covers the repository for any session; neither covers another class or another repository', (t) => {})
test('#223: revoke without --all removes only the session-scoped grants of that class and session; --all removes every grant of the class; no other class changes', (t) => {})
test('#368: a refused opening writes no run file and no grant, and status reports no run', (t) => {})
test('#368: a refused opening after a ceiling leaves the previous run untouched', (t) => {})
```

Write each test in full on synthetic runs (`setupRuns`) and fill the verdict line of each note from the result.

**Acceptance:**
- One evidence note per issue, with the verdict `real`, `no real` or `no verificable con sustitutos`, and a test behind each.
- A real impediment is fixed with its own failing test first, and anything else real is a `todo` test; `npm test` is green.

### Task 13: Evidence for #321

**Aether:**
- Area: skills
- Owns: `tests/c5-skills.test.js`, `plugins/aether/lib/skill-auto.js`, `plugins/aether/lib/model-listing.js`, `tests/skill-auto.test.js`, `tests/skill-auto-delegate.test.js`, `tests/model-listing.test.js`
- Depends on: Task 5 — both own `tests/skill-auto.test.js` and use the pending list the retirement of skills reads
- Serves: R12, R13, R14

**Interfaces:**

- The deliverable is `tests/c5-skills.test.js` with the evidence note for #321. Aspects: the review a skill goes through on install (`skill-auto.js` near line 275): a skill is not installed or trusted before its review ends and a review that fails or times out installs nothing; and the environment of the model listing (`lib/model-listing.js`): the call that lists models gets a clean, explicit environment and does not leak the owner's variables or keys. No real provider is called; the process runner is a substitute.
- Product code changes only for a real impediment to data protection or the verification of the work.

**Tests (write first):**

```js
// #321 <verdict>. <the risk>.
// Evidencia: <the tests below>.
test('#321: a skill that fails its review is not installed and not trusted', (t) => {})
test('#321: a review that times out installs nothing and records the skill as pending', (t) => {})
test('#321: a skill reviewed and approved is installed once', (t) => {})
test('#321: the model listing runs with an explicit environment and carries no key of the owner', (t) => {
  // a substitute runner records the env it was given; assert no *_API_KEY or *_TOKEN variable of process.env is in it
})
```

Write each test in full with substitutes, with `AETHER_AUTO_SKILLS` set as the existing tests do.

**Acceptance:**
- One evidence note with its verdict and tests; any real impediment is fixed test-first or left as a documented `todo`.
- No network or provider call; `npm test` is green.

### Task 14: Evidence for #362 and #385

**Aether:**
- Area: test-env
- Owns: `tests/c5-test-env.test.js`, `tests/helpers.js`, `tests/env-scrub.test.js`
- Depends on: none
- Serves: R12, R13, R14

**Interfaces:**

- The deliverable is `tests/c5-test-env.test.js` with one evidence note each for #362 (the tests' own temporaries: `tests/helpers.js` near lines 68 and 84, `tempDir`, the scratch `HOME`, and what is left in `os.tmpdir()` after a run) and #385 (independence of inherited session variables: `CLAUDE_CODE_SESSION_ID`, `CODEX_SESSION_ID` and `AGY_SESSION_ID` set to a synthetic id in the parent environment must not change the result of the tests; the issue's repro fails 5 tests with a synthetic id).
- A real finding is fixed in `tests/helpers.js` (scrub the variables it does not yet scrub); no global cleaning of temporaries is added (out of scope).

**Tests (write first):**

```js
// #362 <verdict>. <the risk>.
// Evidencia: <the tests below>.
test('#362: a test that uses tempDir leaves no directory behind after its run', (t) => {
  // child process: require helpers, make a tempDir, finish; the directory is gone when the child exits
})
test('#362: the scratch HOME of the helper is removed at process exit', (t) => {})
// #385 <verdict>. <the risk>.
// Evidencia: <the tests below>.
for (const name of ['CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID', 'AGY_SESSION_ID']) {
  test(`#385: a child that loads the helper with ${name} set does not see it`, (t) => {})
}
test('#385: with the three variables set in the parent, the session-dependent lib of the helper behaves as with none', (t) => {})
```

Write each test in full as a child process started with `process.execPath`, setting the variables in its environment.

**Acceptance:**
- One evidence note per issue with its verdict; a real finding is fixed in `tests/helpers.js` with the test that showed it.
- `tests/env-scrub.test.js` still passes; `npm test` is green.

### Task 15: Evidence for #396

**Aether:**
- Area: codex
- Owns: `tests/c5-codex.test.js`, `plugins/aether/lib/harness/codex.js`, `tests/harness-codex.test.js`, `tests/harness-codex-quota.test.js`
- Depends on: none
- Serves: R12, R13, R14

**Interfaces:**

- The deliverable is `tests/c5-codex.test.js` with the evidence note for #396: a task whose tests are complete and which fails only because of the Codex executor's sandbox must be a real block, not an agent failure and not a plain retry; and the validation runs on the host. Cover the way `lib/harness/codex.js` builds its command and classifies a sandbox restriction (network only for calls that edit, near lines 114-119), with a doubled executor as `tests/harness-codex.test.js` does.
- `codex.js:114-119` is not changed unless a test shows a real impediment and the change is limited to that case. No global sandbox permission is opened. No call to the real Codex.

**Tests (write first):**

```js
// #396 <verdict>. <the risk>.
// Evidencia: <the tests below>.
test('#396: an executor output that reports a sandbox restriction is classified as a block of the executor, not as a failure of the agent', (t) => {})
test('#396: the same output on a task with complete tests does not climb the ladder', (t) => {})
test('#396: a sandbox restriction is not retried as if it were a plain failure', (t) => {})
test('#396: the command line grants network only to calls that edit, as before', (t) => {})
test('#396: the validation of the task runs on the host, not inside the executor', (t) => {})
```

Write each test in full with the doubles of `tests/harness-codex.test.js`.

**Acceptance:**
- One evidence note with the verdict and the limit verified with substitutes (what the real executor would still have to show); a real impediment is fixed with a minimal change and its own test.
- No paid call, no global permission; `npm test` is green.

### Task 16: Evidence for #360

**Aether:**
- Area: gate
- Owns: `tests/c5-gate-load.test.js`, `plugins/aether/lib/ladder.js`, `plugins/aether/lib/wt-gate.js`, `tests/ladder-gate-cut.test.js`, `tests/wt-gate.test.js`
- Depends on: none
- Serves: R12, R13, R14

**Interfaces:**

- The deliverable is `tests/c5-gate-load.test.js` with the evidence note for #360: a gate cut by time under machine load (`GATE_CUT` in `lib/ladder.js` near line 17, the cut in `lib/wt-gate.js` near line 18) must be told apart from a defect of the work, so a saturated machine does not push a good unit up the ladder.
- Product code changes only for a real impediment to the verification of the work, test first.

**Tests (write first):**

```js
// #360 <verdict>. <the risk>.
// Evidencia: <the tests below>.
test('#360: a gate cut by time is reported as a cut, not as a failing test of the work', (t) => {})
test('#360: a cut gate is retried or marked unverified and does not climb the ladder as a defect', (t) => {})
test('#360: a gate that fails an assertion within the time is a defect of the work', (t) => {})
test('#360: the cut is decided by the clock value passed in, with no real waiting', (t) => {})
```

Write each test in full with fixed clock values and a doubled test runner.

**Acceptance:**
- One evidence note with its verdict; a real impediment is fixed test-first; no real waiting in any test.
- `npm test` is green.

### Task 17: Scenarios with simulated agents and executor

**Aether:**
- Area: scenarios
- Owns: `tests/candidate-scenarios.test.js`
- Depends on: Task 10 — the swarm scenario uses the harness answer for `ensure`
- Serves: R18

**Interfaces:**

- One new file with four tests that group, without repeating the existing suites, what already has doubles: a session that is not a Lead (reuse the shape of `tests/dormant-030.test.js` for the guard, the session start and `aether-observe`); the Lead's direct use (`aether-delegate begin` and a verdict); delegation with `runDelegate` simulated, with only Claude and with a simulated external executor; a complete swarm with `runWorkflow`, with only Claude and with a simulated `lane` (`onPairs`). No real call.

**Tests (write first):**

```js
test('a session that is not a Lead has no effect: no write, no pending entry, no observe record, no bootstrap', (t) => {})
test('direct use: aether-delegate begin opens a task and a verdict closes it', (t) => {})
test('delegation: a delegate runs with only Claude and with a simulated external executor', (t) => {
  // both cases: begin, run (simulated), verdict approve; the log has one launch and one result each
})
test('swarm: a two-task plan runs to a merged integration with only Claude and with a simulated lane', (t) => {
  // both cases: both units merged, one final review, no model call outside the stubs
})
```

Write each test in full with the existing doubles and fixtures.

**Acceptance:**
- The four scenarios pass with no network, no provider call and no real model; each case asserts a concrete record (a log line, a merged unit, an absent write).
- `npm test` is green.

### Task 18: The rollout check in disposable environments

**Aether:**
- Area: release
- Owns: `scripts/rollout-check.js`, `tests/rollout-check.test.js`
- Depends on: none
- Serves: R17

**Interfaces:**

- `scripts/rollout-check.js`, run by hand (`node scripts/rollout-check.js [--candidate <commit>]`), outside `npm test`; its entry runs only when `require.main === module` and the file exports its pure helpers and `GRANTS_KEY` for the test: `compareSeeded(before, after) -> { ok: boolean, problems: string[] }` (compares the seeded state by content: both arguments map a path relative to the environment root to its text; the permissions registry is the real one, `grants.json` inside the autonomy folder of `.aether`, whose path relative to the root is the string constant exported as `GRANTS_KEY`; one problem per changed or missing path, and a registry whose `grants` list gained entries is one problem that says the permissions widened) and `buildPlan({ candidate, baseline = 'fd0ff21' }) -> [{ name, env: 'clean' | 'update' | 'rollback' }]`.
- It makes two local clones (`git clone --local`) of the repository: `baseline` (0.56.0, `fd0ff21`) and the candidate commit (default `HEAD`). Each environment has its own `CLAUDE_CONFIG_DIR`, `HOME` and `AETHER_DATA_DIR` under a temporary directory. Environments: clean (installs the candidate), update (installs 0.56.0, seeds state, installs the candidate), rollback (reinstalls the 0.56.0 clone over the updated environment). Installation by `claude plugin marketplace add <path>` and `claude plugin install`; no network, no `aether--v1.0.0` tag, no step of the maintenance guide that downloads a tag. Verify empirically how the CLI treats two marketplaces of the same name in separate config dirs; when updating by local path is not possible, print that as `FAIL` with the reason instead of falling back to the network.
- Seeded state before the update: options, the `autonomy` permissions registry, `~/.aether/memory/`, `.agents/lessons.jsonl`, a plan under `specs/`, `.aether/continuity/`. After the update and after the rollback the seeded state is still there by content and the permissions registry has gained no entry.
- Output: one line per check, `ok <name>` or `FAIL <name>: <reason>`; exit code 1 when any fails. The script reads only `AETHER_DATA_DIR` among the `AETHER_*` variables, mentions no list of harness names, and removes its temporary directory on exit.

**Tests (write first):** `tests/rollout-check.test.js`, importing the helpers with no CLI.

```js
const { compareSeeded, buildPlan, GRANTS_KEY } = require('../scripts/rollout-check.js')
test('compareSeeded accepts identical state', () => {
  assert.deepEqual(compareSeeded({ 'a.json': '{}' }, { 'a.json': '{}' }), { ok: true, problems: [] })
})
test('compareSeeded reports a changed, a missing and a widened permissions registry', () => {
  const empty = '{"grants":[],"revoked":[]}'
  const widened = '{"grants":[{"class":"push","scope":"repo"}],"revoked":[]}'
  const r = compareSeeded({ 'a.json': '1', 'b.json': '2', [GRANTS_KEY]: empty }, { 'a.json': '9', [GRANTS_KEY]: widened })
  assert.equal(r.ok, false)
  assert.equal(r.problems.length, 3, 'a.json changed, b.json missing, permissions widened')
})
test('buildPlan lists the clean, update and rollback environments in order and uses no tag and no network', () => {
  const plan = buildPlan({ candidate: 'abc1234' })
  assert.deepEqual(plan.map((s) => s.env), ['clean', 'update', 'rollback'])
  assert.ok(!JSON.stringify(plan).includes('aether--v1.0.0'))
})
test('requiring the script runs nothing and prints nothing', () => {})
```

Write the last test in full (a child process that requires the file and checks empty output and exit code 0). `tests/env-scrub.test.js` and `tests/harness-literals.js` scan `scripts/`: the file must keep to the global rules above.

**Acceptance:**
- The pure helpers are tested; `node scripts/rollout-check.js` can be run by the Lead and prints one `ok`/`FAIL` line per check and exits non-zero on any failure.
- `tests/env-scrub.test.js` and the harness-literals test stay green; `npm test` is green.

### Task 19: The 1.x contract, the update and the rollback in the docs

**Aether:**
- Area: docs
- Owns: `docs/contributing.md`, `docs/guide/maintenance.md`, `tests/docs-facts.test.js`
- Depends on: none
- Serves: R16

**Interfaces:**

- `docs/contributing.md`: replace the sentence of the Release section (line 118) «While the major version is 0, a minor version (`0.Y.0`) may break compatibility, and the changelog says so explicitly.» with the 1.x policy, in English and in these words: «From 1.0.0, a minor version (`1.Y.0`) does not break the compatible contract and only a major version (`X.0.0`) may; support for other hosts arrives in major versions, not in minor ones.» Update the Release steps so the procedure matches (the four places of the version stay).
- `docs/guide/maintenance.md`: declare the 1.x contract (the `aether-*` bins, the format of `spec`, `plan` and `tasks`, the `userConfig` options, the formats of `~/.aether/` and `.agents/`), the update from 0.56.0 and the rollback to 0.56.0 (reinstall 0.56.0; data written by 1.0.0 is only guaranteed readable as far as 0.56.0 already reads it). Lines 27, 74 and 82 of that page (the tag example) do not change. The page names no path under `scripts/` that does not exist.
- `tests/docs-facts.test.js` near line 793-797: the test «R18: contributing.md tells apart npm test and npm run test:mod, and states the 0.x policy» now pins the 1.x sentence above (rename the test to say 1.x). The changelog chain of that file (lines 664-684) and line 660 are not changed here.

**Tests (write first):** edit the test of `tests/docs-facts.test.js` and add one more.

```js
test('R18: contributing.md tells apart npm test and npm run test:mod, and states the 1.x policy', () => {
  const text = read('docs/contributing.md')
  assert.match(text, /From 1\.0\.0, a minor version \(`1\.Y\.0`\) does not break the compatible contract and only a major version \(`X\.0\.0`\) may/)
  assert.doesNotMatch(text, /While the major version is 0/)
})
test('maintenance.md declares the 1.x contract, the update from 0.56.0 and the rollback to 0.56.0', () => {
  const text = read('docs/guide/maintenance.md')
  for (const need of ['1.x', '0.56.0', 'rollback', '~/.aether/', '.agents/', 'aether-plan']) assert.ok(text.includes(need), need)
})
```

**Acceptance:**
- Both pages state the 1.x contract, the update, the rollback and the major-only policy; the old 0.x sentence is gone from `docs/contributing.md`.
- `tests/docs-facts.test.js` passes (front matter, links and code spans intact); `npm test` is green.

### Task 20: Version 1.0.0

**Aether:**
- Area: release
- Owns: `plugins/aether/.claude-plugin/plugin.json`, `README.md`, `docs/changelog.md`, `docs/roadmap.md`, `site/index.html`, `tests/launcher.test.js`, `tests/codex-release.test.js`, `tests/docs-facts.test.js`, `tests/site.test.js`
- Depends on: Task 11 — the changelog tells what was fixed
- Depends on: Task 12 — the changelog tells what was fixed
- Depends on: Task 13 — the changelog tells what was fixed
- Depends on: Task 14 — the changelog tells what was fixed
- Depends on: Task 15 — the changelog tells what was fixed
- Depends on: Task 16 — the changelog tells what was fixed
- Depends on: Task 17 — the changelog tells what was fixed
- Depends on: Task 19 — shares `tests/docs-facts.test.js` and the 1.x wording
- Serves: R15

**Interfaces:**

- The version `1.0.0` is set, as the current version of the main plugin, in: `plugins/aether/.claude-plugin/plugin.json`; `tests/launcher.test.js` (lines 130-132, the test title and the pin); the README's `Version` line and badge (lines 14 and 16); a new first entry `Version 1.0.0:` at the top of the changelog, above the `Version 0.56.0:` entry, which and all the history stay untouched, and which tells what was fixed (C1 to C6) and states the 1.x contract; both version labels of `site/index.html` (lines 86 and 413); `docs/roadmap.md` lines 3 and 9; `tests/codex-release.test.js` lines 10-35; `tests/docs-facts.test.js` line 660. `plugins/aether-ext` keeps its own version. The chain check of the changelog in `docs-facts` (lines 664-684) is not changed.
- The `Version` line of the README stays single and equal to `plugin.json`; the README stays within 160 lines.

**Tests (write first):** edit the pins so they fail until the version is changed.

```js
// tests/launcher.test.js
test('the manifest is version 1.0.0, and the documents say so', () => {
  assert.equal(manifest.version, '1.0.0')
})
// tests/codex-release.test.js
assert.equal(JSON.parse(read('plugins/aether/.claude-plugin/plugin.json')).version, '1.0.0')
assert.ok(read('tests/launcher.test.js').includes("'1.0.0'"))
assert.ok(readme.includes('Version 1.0.0 ('))
assert.ok(firstVersion.startsWith('Version 1.0.0: '))
// tests/docs-facts.test.js line 660
assert.ok(allChangelogVersions[0].startsWith('Version 1.0.0: '))
```

Edit the real assertions in place, keeping every other word of those tests; update the roadmap and site expectations (`tests/codex-release.test.js` line 35, `tests/site.test.js` when it pins a version label) to 1.0.0.

**Acceptance:**
- The same `1.0.0` appears in every place of R15; the history and `aether-ext` are untouched.
- `npm test` (docs, launcher, release and site tests) is green.
