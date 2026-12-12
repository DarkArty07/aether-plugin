# Tasks 056: los issues abiertos de prioridad alta y media

**Spec:** [spec.md](spec.md)

## Global Constraints

Every task follows these. `plan.md` holds the design and the reasons (D1 to D16); this section holds the choices that tasks share so their pieces fit. Line numbers in the tasks and in the plan are read positions on branch `feat/056-arreglos-alta-media` (2026-12-11): confirm them before editing.

- **Test first.** Each task starts with the tests it lists, run and seen to fail for the reason of its issue, then the code. A test that already passes on the old code (plan D1) is kept when it pins a behavior that must stay, and the task says so in the last line of its commit message.
- **Pinned tests.** When a task changes a text, a verb, a count, a usage string or a file list that an existing test pins, it changes that test, and the test is in its Owns. Before editing, search `tests/` for a fragment of the old text and for `readdirSync` of any folder the task adds a file to. The pins named in `plan.md` `## Files` are a start, not a complete list.
- **No real calls (R21).** No test or code path of this work calls agy, codex, grok, cursor or muse, or spends quota. Tests use `tempDir` and `makeRepo` from `tests/helpers.js` (which points `AETHER_LANES_CONFIG` at a missing file), fake processes and injected clocks (`now`, `sleep`, `mock.clock`), never the owner's data directory or checkout.
- **Nothing outside the branch (C13).** No task pushes, merges to `main`, tags, publishes, installs or changes the version. No task writes under `specs/` or `.specify/`.
- **Words.** Messages of the plugin, code comments, test names and docs are in English, like the rest of the plugin; the diary lines of autonomous runs stay in Spanish as today. Where a task gives a text, use it as written.
- **No new dependency; bins stay thin.** Node 22, CommonJS in `plugins/aether/lib` and `bin`. A bin parses arguments and calls `lib/`; `tests/bins-thin.test.js` keeps every bin at 160 lines or fewer with no `fs` (except stdin) and no `child_process`. `bin/aether-delegate` is at 159 lines: move any argument parsing a task adds into `lib/`. The mod (`plugins/aether/hooks/*`) never imports `lib/`: it calls the bins with `$.process.run`.
- **New modules are declared.** A new file of `plugins/aether/lib/` declares its family or loose place in its header comment, and has its row in `docs/reference/components.md` (that file is in the Owns of the task that creates the module).
- **Guards over new files.** `tests/guards.test.js` runs over every `lib/`, `bin/` and `hooks/*.js|mjs` file: each new file (`hooks/awake.mjs`, `hooks/progress.mjs`, `lib/progress.js`) opens with a header comment of at least 6 words that says what it is (and, in `lib/`, its family or `Family: loose`), cites only decisions and specs that exist, and leaves no name unused. A task that creates one of them runs `node --test tests/guards.test.js` before it ends.
- **Test commands.** `npm test` runs `tests/*.test.js`; `node --test tests/<file>.test.js` runs one file; the mod's `.test.ts` run with `claude plugin test plugins/aether` (`npm run test:mod`). A task whose Owns holds a `.test.ts` runs that command before it ends. The Lead runs `npm run check` when it integrates.
- **Reversible defaults** (all from `plan.md` `## Assumptions`): the mark of the mod is written every 60 s and a gap over 10 min is a suspension (`AWAKE_BEAT_MS`, `AWAKE_GAP_MS`), counted also between the last mark of a closed session and the first of the session that resumes the run (plan question 8, option a, chosen by the owner); the mod runs the bin that an ops prompt names (`node <binDir>/<bin>`, no change to `PATH`), and its own when the prompt names none; the saved results live in `<data dir>/delegates/kept/<key>-<attempt>/`; the new log line is `run-start` and its `run` is `<pid>-<time>`; the approval fix is `--owns` (repeatable) with `--owns-reason`, both or none; the plan declares generated files as `- Generated files: \`*.uid\`` under `## Aether Execution`, a pattern with no `/` matches the base name, and «next to» is the same folder as an Owns entry (or below it when the entry has `**`); the calibration window is `CALIBRATION_DAYS = 30` counted from the `now` of the reading; the summary wakeup is marked by the prompt prefix `aether-summary:` and kept as the boolean `summary`; the bar refreshes every 60 s and is one line.

## Aether Execution
- Test command: `npm test`
- Max agents: 200

## Checklist

- [ ] T001 [P] [US1] Stop announcing a delegation wait that has closed, in `plugins/aether/lib/wt-watch.js` → Task 1
- [ ] T002 [P] [US2] Record the beats and take the suspended time out of the hours in `plugins/aether/lib/autonomy.js` → Task 2
- [ ] T003 [US2] Write the mod timer that beats once a minute in `plugins/aether/hooks/awake.mjs` → Task 3
- [ ] T004 [US3] Let the mod answer the ops step whatever bin directory its prompt names, so it never depends on the Lead's shell directory, in `plugins/aether/hooks/register.js` → Task 4
- [ ] T005 [P] [US4] Count the output file of `time` as a write target in `plugins/aether/lib/bash-parse.js` and `plugins/aether/lib/guard.js` → Task 5
- [ ] T006 [P] [US5] Accept `harnesses: ""` with superdelegation off in `plugins/aether/workflows/design.workflow.js` → Task 6
- [ ] T007 [P] [US6] Stop the whole process tree of a dead attempt before the rescue in `plugins/aether/lib/lane-process.js` → Task 7
- [ ] T008 [US6] Write one `run-start` line per run in `plugins/aether/lib/delegate-run.js` → Task 8
- [ ] T009 [US6] Keep `.aether/tmp/` before a worktree is cleaned in `plugins/aether/lib/common.js` → Task 9
- [ ] T010 [US7] Approve a delegate task correcting its Owns in `plugins/aether/lib/delegate-task.js` → Task 10
- [ ] T011 [P] [US8] Declare and validate generated files in `plugins/aether/lib/plan.js` and write `ownsCover` in `plugins/aether/lib/globs.js` → Task 11
- [ ] T012 [US8] Use `ownsCover` in the swarm's Owns checks in `plugins/aether/lib/worktrees.js` → Task 12
- [ ] T013 [US8] Use `ownsCover` in the delegates' Owns check in `plugins/aether/lib/delegate-checks.js` → Task 13
- [ ] T014 [P] [US9] Calibrate on the last 30 days in `plugins/aether/lib/observe-calibrate.js` → Task 14
- [ ] T015 [P] [US12] Do not count the summary wakeup as a broken rule in `plugins/aether/lib/observe-detect.js` → Task 15
- [ ] T016 [P] [US10] Build the progress line from disk in `plugins/aether/lib/progress.js` → Task 16
- [ ] T017 [US10] Show the progress bar from the mod in `plugins/aether/hooks/progress.mjs` → Task 17
- [ ] T018 [P] [US11] Say the 30-minute summary and its wakeup exception in `plugins/aether/skills/using-aether/SKILL.md` → Task 18
- [ ] T019 [US6] Say the delegate and observation changes in `docs/guide/delegates.md` and `docs/guide/observe.md` → Task 19
- [ ] T020 [US1] Say the swarm, autonomy, bar and ops changes in `docs/guide/lanes.md`, `docs/guide/autonomy.md`, `docs/guide/troubleshooting.md` and `docs/reference/components.md` → Task 20
- [ ] T021 [US1] Write decision A144 and move the range in `docs/decisions.md` → Task 21
- [ ] T022 [US2] Add the `aether-autonomy beat` verb in `plugins/aether/lib/autonomy-command.js` → Task 22
- [ ] T023 [US7] Pin that the Stop hook no longer asks for the verdict of a corrected approval in `plugins/aether/lib/continuity-hook.js` → Task 23

### Task 1: `aether-wt watch` does not announce a wait that has closed

**Aether:**
- Area: swarm-watch
- Owns: `plugins/aether/lib/wt-watch.js`, `tests/wt-watch.test.js`, `tests/wt-stuck-sessions.test.js`
- Depends on: none
- Serves: R1

**Interfaces:** `watchCommand` and `newestWriteMs` keep their names and signatures (`lib/wt-watch.js:173`). A wait is **open** when its record in `<run>/stuck/` has state `waiting` and `Date.parse(record.at) + stuckWaitSeconds * 1000 > now`, with the watch's injected clock and `stuckWaitSeconds` from `loadSwarmConfig()` (`lib/wt-config.js`). A `waiting` record whose wait is not open is not announced as stuck. `readStuckRecords` (`:84`) is read as it is. **The silence rule and the `ended` closing do not change** (plan D1): the stuck announcement still happens only when the run is not silent, as `wt-watch.js:166-167` says a dead run's leftover wait is not a stuck unit. `wt-stuck.js` is not touched: `stuckBegin` and `stuckWaitSeconds` keep their names and duration.

**Why the silence rule stays (plan D1).** The stuck record lives in the run folder, so its own write counts as activity in `newestActivityMs`; with a real clock an open wait (record under 1800 s old) means a run that is not silent (cap 2400 s). The new rule differs from the old one with a real clock only for a closed wait; every other case below uses an injected clock, which the tests state in their names. The cause of the issue (run `20261210-165712-b6d6`) is not reproduced from the code: the sequence test is written first and, if it already passes on the old code, the commit message says so.

**Tests (write first):** in `tests/wt-watch.test.js`, reusing the file's own helpers that build a run directory and a stuck record (read the existing stuck cases first for the layout, `age`, and the clock injection):
1. `a waiting record whose wait is closed is not announced as stuck` (real clock): `put(s, 'task-1', { at: <31 min before now> })` with fresh files (a run that is alive), then an end mark written from the `sleep` callback on the third poll: the result is `ended` (not `stuck`) and the poll count is at least 3. **Fails on the old code**, which returns `stuck` at the first poll.
2. `a wait that is open and one that has closed, with an injected clock`: a record with `at` = T and `now` = T + 29 min → `stuck`; the same record with `now` = T + 31 min → not announced (the end mark ends the watch). Both name «injected clock» in the test name.
3. `watch that ends silent, relaunched, with the record born afterwards` (real clock): first watch on an aged run folder ends `silent`; then `put(s, 'task-1')` (a recent `at`, a fresh file); a second watch returns `stuck`. If this already passes on the old code, keep it as a pin and say so in the commit message.
**Existing cases.** `put` (`tests/wt-watch.test.js:20`) writes `at: '2026-11-12T00:00:00.000Z'` and the cases run on the real clock, so with the open-wait rule that wait is already closed and every case that expects `stuck` would fail. Change `put` so its default is `at: new Date().toISOString()` (a recent, open wait). That is the only edit the existing cases need: the run-that-died case (`:117-123`) keeps both of its `put`s and its expectations (an aged run folder with an open wait still ends `silent`; refreshing the record's file makes the run alive and the watch `stuck`), because the silence rule did not change. The cases with an end mark (`:77`, `:85`) and the attended states (`:219`) read no open wait and do not change. Edit `tests/wt-stuck-sessions.test.js` only if it pins an announcement of a closed wait.

**Acceptance:** `node --test tests/wt-watch.test.js tests/wt-stuck-sessions.test.js` passes; test 1 fails on the old code; tests 2 and 3 are pins of the rule and the sequence.

### Task 2: the hours of a run do not count the suspension

**Aether:**
- Area: autonomy
- Owns: `plugins/aether/lib/autonomy.js`, `tests/autonomy.test.js`, `tests/autonomy-quota-sessions.test.js`, `tests/report-timings.test.js`, `tests/autonomy-awake.test.js`
- Depends on: none
- Serves: R2, R3

**Interfaces:**
- `lib/autonomy.js` exports `AWAKE_BEAT_MS = 60000`, `AWAKE_GAP_MS = 600000` and `recordBeat(mainRoot, session, now)`: finds the open run of `session` (`openRuns`), and in that run's folder (`runPaths(mainRoot, id).dir`) reads or creates `awake.json` shaped `{ "last": <ms>, "gaps": [[from, to], …] }`; if `now - last > AWAKE_GAP_MS` it appends `[last, now]` to `gaps`, also when `last` was written by an earlier session of the run (plan question 8, option a, chosen by the owner: the time between closing a session and resuming the run is discounted too); then sets `last = now`. Returns `{ beat: true, run: <id> }`, or `{ beat: false }` when the session has no open run (and writes nothing). A first beat (no file) writes `{ last: now, gaps: [] }`.
- `pausedMsOf(run, now, gaps = [])` merges the intervals of `quotaPauses` with `gaps` through `mergeWindows`, so a suspension inside a quota pause is counted once. `statusOfRun` reads `awake.json` from its `paths` (`path.join(paths.dir, 'awake.json')`; a missing or broken file is no gaps) and passes `gaps`; `hours.elapsed` goes down by them and `hours.paused` includes them. No new field in the status.
- `awake.json` is not activity: `lastActivity` still reads only `diary` and `run.json`.
- `continueRun` (`lib/autonomy.js:1415-1443`) records a beat for the new session as soon as it has rebound the run: after `writeJsonFile(paths.runFile, run)` in the rebinding branch it calls `recordBeat(mainRoot, session, now)`, so the closed time between sessions (the gap that plan question 8a discounts) is written at the moment of the resume. Without it the closed time counts until the first tick after `continue` (up to 60 s), and in that minute `statusOfRun` (`:1285`, `stop = 'time'`) and the notice at `:1355` can tell the Lead to close the run at its ceiling, the opposite of 8a. The `unchanged` branch (the same session id) does not change: the mod's beat on arming (Task 3) covers it. The return value of `continueRun` does not change.
- The verb `aether-autonomy beat` is Task 22, which calls `recordBeat`.

**Tests (write first):**
In `tests/autonomy-awake.test.js` (new), with a run opened through the helpers of `tests/autonomy.test.js` (read how it builds a run and calls `statusOfRun`) and a fake clock `now`:
1. `a beat with no open run writes nothing`: `recordBeat(root, 'other', t0)` returns `{ beat: false }` and no `awake.json` exists.
2. `first beat writes last and no gaps`: after `recordBeat(root, S, t0)` the file equals `{ last: t0, gaps: [] }`.
3. `a gap over 10 minutes is recorded`: beats at `t0` and `t0 + 11*3600000`: `gaps` equals `[[t0, t0 + 11*3600000]]`.
4. `a gap of 9 minutes is not`: beats at `t0` and `t0 + 9*60000`: `gaps` is `[]`.
5. `suspension of 11 h is not counted`: run started at `t0`; one beat each minute from `t0` to `t0 + 1h` (so there is no gap until then), then the next beat at `t0 + 12h`, `now = t0 + 12h`: `statusOfRun(...).hours` has `elapsed` 1 and `paused` 11 (the only gap is `[t0 + 1h, t0 + 12h]`, 11 h).
6. `no jump, whole hours count`: the same run with a beat every minute for 5 h and `now = t0 + 5h`: `hours.elapsed` 5, `hours.paused` 0.
7. `a long real wait with the machine awake counts` (C2): beats every minute from `t0` to `t0 + 6h` while nothing else runs; `hours.elapsed` 6.
8. `a suspension inside a quota pause is counted once`: a quota pause `[t0+1h, t0+4h]` in the run, beats each minute to `t0 + 2h`, the next beat at `t0 + 3h` (gap `[t0+2h, t0+3h]`), then each minute to `now = t0 + 5h`: `hours.paused` is 3 (not 4).
9. `no awake.json: as before`: `hours` equal to what the old code gives.
10. `a gap across sessions is discounted`: `awake.json` holds `{ last: t0, gaps: [] }`, written by an earlier session of the run; `recordBeat(root, S, t0 + 11h)` from the session that resumed it appends `[t0, t0 + 11h]` to `gaps` and sets `last` to `t0 + 11h` (plan question 8a).
11. `continue records the beat, so the closed time is not counted even for a minute`: a run opened by `start` for session A with a ceiling of 8 h, started at `t0`; beats from A each minute to `t0 + 1h`; then `continueRun(root, id, { session: B, now: t0 + 12h })`. Right afterwards `awake.json` equals `{ last: t0 + 12h, gaps: [[t0 + 1h, t0 + 12h]] }` and `statusOfRun` at `now = t0 + 12h` has `hours.elapsed` 1 and **no `stop`** (no `time` stop, no «close it with: aether-autonomy end --outcome ceiling»). **Fails on the old code**, where `elapsed` is 12 and `stop` is `time`. A second case, `continue from the same session id writes no beat`: `continueRun` with the session that already owns the run leaves `awake.json` as it was.

**Acceptance:** `npm test` passes; tests 5, 7, 8 and 11 fail on the old code.

### Task 3: the mod timer that beats

**Aether:**
- Area: mod
- Owns: `plugins/aether/hooks/awake.mjs`, `plugins/aether/hooks/awake.test.ts`, `plugins/aether/hooks/register.js`
- Depends on: Task 22 — the verb `aether-autonomy beat` it calls
- Serves: R2

**Interfaces:** `hooks/awake.mjs` exports `registerAwake(on)`, where `on` is the same registration function that `registerPanel` receives in `hooks/register.js` (read how the panel starts on `classic.SessionStart` with `agent_type` `aether:lead` and ends on `session.end`). On start it runs one beat at once, before the timer's first tick (so a session that resumes a run with `continue` or is reloaded has its mark on the first second, not a minute later), then arms `$.clock.every(60_000, tick)`; the first beat and each `tick` run `$.process.run(['node', <bin dir>/aether-autonomy, 'beat', '--session', <session id>], { cwd, timeoutMs: 10_000 })` and ignores its failure; on `session.end` it cancels the timer. It makes no model call and imports nothing from `lib/`. `register.js` gets one `import` and one call, `registerAwake(on)`.

**Tests (write first):** `hooks/awake.test.ts`, with the harness of `hooks/quota-brake.test.ts` (`mock.clock`):
1. `a Lead session beats on start and every minute`: right after start, with no clock advance, the fake `$.process.run` was called once with argv ending `beat --session <id>`; after `mock.clock.advance(60_000 * 3)` it was called 4 times in all, every one with argv ending `beat --session <id>`.
2. `a session of another agent arms nothing`: no calls after advancing 10 minutes.
3. `session end cancels the timer`: after `session.end` and 5 more minutes, no new call.
4. `no model request`: the recorded model requests of the run stay at zero.
5. `a failing beat does not throw`: the fake run rejects (also the first beat, at start); the timer keeps going.

**Acceptance:** `claude plugin test plugins/aether` passes and `node --test tests/guards.test.js` passes (the new file has its header comment, plan D2). `register.js` changes only by the import and the call.

### Task 4: the mod answers the ops step whatever bin directory its prompt names

**Aether:**
- Review: xhigh — the mod will run a program from a directory named in a prompt; a wrong check would run another program
- Area: mod
- Owns: `plugins/aether/hooks/register.js`, `plugins/aether/hooks/ops.test.ts`
- Depends on: Task 3 — both tasks edit `hooks/register.js`
- Serves: R4

This task is the plan's recommended option of question 5 (D3) and needs the owner's own yes: it loosens the rule of issue 008. The owner gave that answer («El mod contesta el paso (Recomendado)», 5b); the spec was amended to say what is built (C3, R4: the mod answers the step; the workflow does not change).

**Interfaces:** in `hooks/register.js`:
- `opsCommand(e, $)` (`:293-304`) no longer returns `null` when `command.binDir` differs from `${$.plugin.root}/bin`: it returns the command, with its `binDir`. Its comment says that the mod runs the bin of the version that compiled the run.
- The call that runs the command (`:731`) uses the executable `${command.binDir ?? `${$.plugin.root}/bin`}/${command.bin}`: `$.process.run(['node', <that path>, ...command.args], { cwd: await opsCwd($, command.cwd), timeoutMs: command.timeoutMs })`. `PATH` is not changed. A bin directory that does not exist makes `node` fail with `Cannot find module`, which `LOAD_FAILURE` already hands to the model; that fallback does not change.
- **The directory must look like an Aether install.** Before running a command whose `binDir` is not the mod's own, `register.js` requires `$.fs.exists` to be true for both `<binDir>/../.claude-plugin/plugin.json` (the layout of an installed plugin, also in the plugin cache) and `<binDir>/<bin>`; otherwise the step goes to the model as today. It is an existence check only (plan Risks).
- `hooks/ops-command.mjs`, the workflows and `opsPrompt` do not change: the parser already accepts a `binDir` only as a path with no quote that ends in `/bin`, and only the four bins of its list.

**Tests (write first):** in `hooks/ops.test.ts`, with the file's own `stubs`, `opsPrompt`, `spawn` and `step` helpers (read the case at `:247` for `cwdMissing`, and the cases at `:187` for a failing bin). **The harness is extended in this task:** today `stubs` (`:30`) answers `$.fs.exists` true for every path except `cwdMissing` (and the session's own marks), so a test cannot make one path absent. Add an option `absent = [] as string[]` to `stubs`: `fs.exists` answers `false` for any path in it, and the rest as today; no existing case changes. The PATH form of the command is `PATH='/other/plugins/aether/bin':"$PATH" aether-wt merge ${RUN} task-1`:
1. `a prompt that names another version's bin directory is run by the mod with that bin`: the stub's `$.fs.exists` answers true for `/other/plugins/aether/.claude-plugin/plugin.json` and `/other/plugins/aether/bin/aether-wt`; one run recorded, `runs[0].argv` is `['node', '/other/plugins/aether/bin/aether-wt', 'merge', RUN, 'task-1']`, the answer is the bin's, and `counts.modelSteps` is 0.
2. `the same with the command's directory gone runs in the project root` (C3): `stubs(on, { cwdMissing: '/repo' })`: `runs[0].init.cwd` is `'/home/u/project'`, one run, no model step, no fault recorded.
3. `a prompt whose bin directory is the mod's own still runs the mod's own bin` (the stub's `plugin.root` plus `/bin` in the PATH form, and the plain form with no PATH).
4. `a bin directory that does not exist goes to the model`: `stubs(on, { absent: ['/other/plugins/aether/bin/aether-wt'] })`: the existence check fails before any run, so `runs` is empty and `modelSteps` is 1.
5. `a bin directory with no .claude-plugin/plugin.json beside it is not run`: `PATH='/tmp/evil/bin':"$PATH" aether-wt merge …` with `absent: ['/tmp/evil/.claude-plugin/plugin.json']` (and the bin present): no run, `modelSteps` is 1.
6. `a bin directory with a quote or off the list is not run by the mod`: `PATH='/a'b/bin':"$PATH" aether-wt …` and `PATH='/other/bin':"$PATH" rm -rf /` give no run and go to the model (the parser pins this; the case proves the mod does not run it).
7. `a bin that exists but does not load still goes to the model` (the `LOAD_FAILURE` fallback, which does not change): both existence checks pass (the default), one run is recorded and the stub answers stderr `Error: Cannot find module '/other/plugins/aether/lib/x.js'` with exit 1 and no stdout: `modelSteps` is 1.

**Acceptance:** `claude plugin test plugins/aether` passes; 1 and 2 fail on the old code and 5 pins the check. `node --test tests/ops-command.test.js` passes unchanged. `register.js` changes only in `opsCommand` and in the line that runs the command.

### Task 5: `time --output` is a write

**Aether:**
- Review: xhigh — the guard protects the Claude Code configuration (settings and hooks) of the owner; a wrong parse lets a write through or blocks a read
- Area: guard
- Owns: `plugins/aether/lib/bash-parse.js`, `plugins/aether/lib/guard.js`, `tests/bash-parse.test.js`, `tests/guard-claude.test.js`, `tests/guard-readonly.test.js`, `tests/guard.test.js`
- Depends on: none
- Serves: R5

**Interfaces:**
- `lib/bash-parse.js`: `time` leaves `PLAIN_WRAPPERS` (`:48-51`). A new exported `wrapperOutputs(words)` and the unwrapping read the options of GNU `time`: `-o <path>`, `-o<path>`, `--output=<path>`, `--output <path>`, the unique `getopt` abbreviations (`--o`, `--ou`, `--out`, `--outp`, `--outpu`, with `=<path>` or a separate value), `-a`/`--append` (no value), `-p`, `-v`, `-q`, grouped flags (`-ao <path>`, `-ap`), and `-f <fmt>`/`--format <fmt>` (a value that is not a destination). `--` ends the options. It returns `{ rest, outputs }`: the words after the options (what `dropWrappers` gives today) and the destination paths.
- `lib/guard.js`: `writeTargets` (`:1003-1007`) adds `outputs` also when the command is a read command (`READ_COMMANDS`, where only redirections count today), and `segmentTargets` (`:1144-1151`) adds them in the `exempt` branch. `claudeConfigWrite` (`:1010-1023`) and the other write rules see them as a redirection. `isReadSegment` (`:784-800`) is unchanged: `time cat x` is still a read.
- `sudo`, `env`, `timeout`, `nice`, `nohup`, `exec`, `command` and `builtin` do not change.

**Tests (write first):**
In `tests/bash-parse.test.js`: `wrapperOutputs` gives these destinations (`D` = `/home/u/.claude/settings.json`): `['-o', D, 'cat', 'x']` → `[D]` and rest `['cat','x']`; `['-o'+D, 'cat','x']`; `['--output='+D, …]`; `['--output', D, …]`; `['--out='+D, …]`; `['--outp', D, …]`; `['-a','-o',D,…]`; `['-ao', D, …]`; `['-p','cat','x']` → `[]`; `['-f','%e','cat','x']` → `[]` with rest `['cat','x']`; `['--','cat','x']` → `[]`.
In `tests/guard-claude.test.js` and `tests/guard-readonly.test.js`, for each of these commands the guard refuses with the same decision as `echo hi > D` (use the file's own helper for a refused Claude-config write): `/usr/bin/time --output=D cat x`, `time -o D cat x`, `time -oD cat x`, `time --output D cat x`, `time --out=D cat x`, `time -a -o D cat x`, `time -ao D cat x`, `time -p -o D cat x`, and a pipeline `ls | time -o D cat x`. And passes: `time cat x`, `/usr/bin/time -p cat x`, `time -v git status`, `time -o /tmp/t.txt cat x` (a destination that is not protected follows the rules of a redirection to `/tmp/t.txt`: the same decision as `cat x > /tmp/t.txt`).

**Acceptance:** `npm test` passes; every refusal above fails on the old code and `time cat x` keeps passing. No unrelated wrapper changes.

### Task 6: `/aether:design` accepts an empty harness list with superdelegation off

**Aether:**
- Area: design-workflow
- Owns: `plugins/aether/workflows/design.workflow.js`, `tests/workflow-design.test.js`
- Depends on: none
- Serves: R6

**Interfaces:** in `workflows/design.workflow.js`, the validator of `args.harnesses` (near `:273`) accepts a value that `HARNESSES` accepts, or the empty string when `superdelegation` is `off`; with `superdelegation` `on` the empty string is rejected as today, and a value like `'AGY'` is rejected in both cases. `ARGS_SHAPE` (`:250`) says so. In the command of a seat round (near `:718`), an empty list becomes `--harnesses none`; `hooks/ops-command.mjs`, `lib/seat-calls.js` and the mod do not change (they already accept `none`).

**Tests (write first):** in `tests/workflow-design.test.js`, with the file's harness:
1. `harnesses "" with superdelegation off is accepted and the first seat round runs`: launch with `{ superdelegation: 'off', harnesses: '' }` and the rest of a valid object; the run gets past the validator and the command recorded for the first seat round contains `--harnesses none` and no `--harnesses ` followed by a space and another option.
2. `harnesses "" with superdelegation on is rejected` with the same message the validator gives today for a bad list.
3. `'AGY' is rejected with superdelegation off`.
4. `a non-empty valid list keeps its value in the seat command`.

**Acceptance:** `node --test tests/workflow-design.test.js` passes; 1 fails on the old code.

### Task 7: the rescue stops the whole tree of a dead attempt

**Aether:**
- Review: xhigh — it sends signals to processes; a wrong set kills a process of the owner or of another run
- Area: delegates
- Owns: `plugins/aether/lib/lane-process.js`, `plugins/aether/lib/delegate-run.js`, `plugins/aether/lib/delegate-calls.js`, `tests/delegate-run.test.js`, `tests/lane-process-tree.test.js`
- Depends on: none
- Serves: R7, R21

**What is true today (read before editing).** `stopRunFile(file)` (`lib/delegate-run.js:502`) has only the run file `{ pid, startedAt, attempt }` and returns at once when the pid is gone (`proc.missing`), which is the `died` case of `wait` (`:436-455`): the runner is dead and its children are orphans, so a walk of `/proc` descendants finds nothing. Marked processes are the way. The read-only delegate on another harness carries `AETHER_LANE_CALL = delegate/${id}` (`lib/delegate-calls.js:282`, given to `laneEnv` at `:174`, and already swept by `killGroup`/`lanes.killMarked(marker)` at `:296` and `:341`). The editing delegate's lane calls carry `<runId>/<call>` (`lib/lane-calls.js:144`) with a `runId` new for each attempt (`lib/lane-delegate.js:420`, which accepts `deps.newRunId`). A native Claude attempt does not go through `laneEnv` and carries no mark: it is reached through the descendants only while its runner lives (said in the guide, Task 19).

**Interfaces:**
- `lib/lane-process.js` exports `descendantsOf(pid)`: the pids of all descendants of `pid`, read from `/proc/<pid>/task/*/children` or `/proc/*/stat` (Linux only, as the file already is). Returns `[]` for a pid that does not exist.
- `lib/delegate-calls.js` exports `delegateMarker(id)` returning `delegate/${id}`, and uses it at `:282`; `lib/delegate-run.js` uses the same function, so the format has one definition.
- `lib/delegate-run.js`:
  - `runTask` writes, when the attempt begins, the file `run/<key>.marks` (same folder and `log.fileKey` key as the run file, extension `.marks`, never `.json`, so `stopAll` does not take it for a run file and `start`'s write of `<key>.json` does not race with it) holding `{ attempt, markers: [delegateMarker(id)], prefixes: [<laneRunId> + '/'] }`. `runEdits` makes the lane run id with `const id = run.newRunId()` before it calls `delegateCommand` and passes it as `deps.newRunId = () => id` (`lib/lane-delegate.js:420` calls `deps.newRunId()` only when `typeof deps.newRunId === 'function'`, so a string would be ignored and a different id made); it is merged with the `env` deps it builds today (check that `delegateCommand` reads nothing else from `deps` that an object with only `newRunId` would lose), and `prefixes` is empty for the read-only path. `start` removes the earlier `.marks` file when it launches.
  - `stopRunFile` ends the tree: it first reads the descendants of the pid (while it lives) and the `.marks` file, then sends `SIGTERM` to the pid (verified as today), its descendants and the processes `markedProcesses(marker)` / `markedProcesses(prefix, { prefix: true })` give, waits the existing grace and sends `SIGKILL` to those still alive. When the pid is already gone it still sweeps the marks. Its return value does not change.
  - `wait` that returns `died` sweeps the marks of the attempt before it hands control to the rescue (a function `sweepMarks(dataDir, id, session)` that `stopRunFile` also uses); `start` that stops the run of an earlier attempt (`:119`) goes through `stopRunFile`. A run of the same attempt that is alive is never swept (`start` returns early as today).
- Only processes of the same user that carry the attempt's mark or descend from its pid are signalled; a pid that is not alive is skipped without error. `delegate/<id>` is the same for every attempt of a task, so the sweep always runs before the next attempt launches, never while a runner of the same attempt lives.

**Tests (write first):**
In `tests/lane-process-tree.test.js` (new): spawn a node child that spawns a grandchild with `detached: true` (its own session) and prints both pids; `descendantsOf(parent)` includes the grandchild even though it left the process group; `descendantsOf(999999)` is `[]`. Clean up all pids in `t.after`.
In `tests/delegate-run.test.js`, with the file's fake attempt (read how a dead attempt is built); every child below is a `sleep 300` started by the test, in its own session, with `laneEnv(process.env, marker)` as its environment so it carries the mark, and fake processes only (R21: no harness is called):
1. `rescue after died: a marked grandchild of a dead runner is gone` (a real case that survives today): the run file points at a runner process that has exited and left a marked child alive (the orphan); `.marks` holds `delegate/<id>`; `wait` returns `died`, and right after it `process.kill(childPid, 0)` throws `ESRCH`. Fails on the old code.
2. `the editing path: the child carries <laneRunId>/call-1 and the .marks prefix` — same check through the prefix.
3. `start of a second attempt stops the first attempt's tree`: a live runner with a detached marked child; `start` for attempt 2 leaves both dead.
4. `runTask writes the .marks file`: read-only path has `delegate/<id>` and no prefix; the editing path (a fake `delegateCommand`) has a prefix equal to what `deps.newRunId()` returns when the fake calls it (the test passes a function and the fake `delegateCommand` asserts `typeof deps.newRunId === 'function'`).
5. `a pid that is already gone and no marks does not throw`.
6. `an unrelated process of the same user is not signalled`: a `sleep` with no mark and no ancestry, and one with the mark of another task (`delegate/other`), are alive afterwards.
7. `stopAll ignores the .marks files`.

**Acceptance:** `npm test` passes; 1 and 3 fail on the old code. No test leaves a process alive, and no test calls a real harness.

### Task 8: the log marks the start of each run

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/delegate-run.js`, `plugins/aether/lib/spend.js`, `tests/delegate-report.test.js`, `tests/delegate-run-start.test.js`
- Depends on: Task 7 — same file, `lib/delegate-run.js`, and the test chain of that file
- Serves: R9

**Interfaces:** `runTask` (`lib/delegate-run.js:366`) writes, before anything else, `appendEntry(dataDir, { kind: 'run-start', time, session, task, attempt, run })` with `run = \`${process.pid}-${time}\`` (use `appendEntry`, not `appendOnce`: every run leaves its own line). The `launch` line is unchanged (one per attempt). The readers of the log (`delegate-report.js`, `observe-baseline.js`, `continuity-notice.js`, `skill-repeat.js`, `delegate-log.js`) choose the lines they use by `kind` and already ignore a kind they do not know; this task proves it and does not edit them. `lib/spend.js` is the one reader that widens the span of a session with any line of that session except `approve-refused` (`readOutcomesIn`, near `:337`): this task adds `run-start` to that exception, so a `run-start` line neither counts nor widens the span, as `approve-refused` does (R16 of spec 054).

**Tests (write first):** `tests/delegate-run-start.test.js` (new) and `tests/delegate-report.test.js`:
1. `two runs of one task leave two run-start lines`: call `runTask` twice with a fake runner for the same task and attempt; the log has exactly two `run-start` lines with the same `task` and `attempt` and different `run`, and each line has `time`, `session`, `task`, `attempt`, `run`.
2. `run-start comes before the launch and the result of its run`.
3. `delegate-report ignores run-start`: a log with a `run-start` line gives the same report (unverdicted list, counts) as the same log without it.
4. `run-start does not widen the span of a session whose log holds a broken line`, written as the case of `tests/delegate-report.test.js:338` is for `approve-refused`: the same log with and without a `run-start` line gives the same completeness and the same events through `lib/spend.js`. It fails on the old code.
5. `continuity-notice, skill-repeat and observe-baseline read a log with run-start lines with the same result`: call each reader's public function on both logs. These are pins: a reader that fails here is a finding for the Lead in the task's answer, and the case is not left red in the tree.

**Acceptance:** `npm test` passes; 1 and 4 fail on the old code.

### Task 9: results of `.aether/tmp/` are kept before the worktree is cleaned

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/common.js`, `plugins/aether/lib/delegate-calls.js`, `plugins/aether/lib/lane-delegate.js`, `plugins/aether/lib/delegate-run.js`, `tests/delegate-kept.test.js`, `tests/lane-delegate.test.js`
- Depends on: Task 8 — same file, `lib/delegate-run.js`, and `lib/delegate-calls.js`, whose `delegateMarker` an earlier task added (read it as it stands)
- Serves: R8

**Interfaces:**
- `lib/common.js` exports `keepAttemptResults(worktree, destDir)`: copies `<worktree>/.aether/tmp/` (recursively) to `destDir` and returns `destDir`, or `null` when the folder is missing or empty; a copy that fails returns `null` and never throws.
- Both cleanups call it **before** removing the worktree: `cleanUp` of `lib/delegate-calls.js` (`:293-300`, the read-only delegate on another harness, which calls `removeWorktree`) and `salvagePatch` of `lib/lane-delegate.js` (`:208`, the editing delegate, which calls `wt.removeUnit`). The destination is `<data dir>/delegates/kept/<fileKey(session, task)>-<attempt>/` (`delegate-log.fileKey`).
- The path travels in the attempt's `entry` as `kept`; `runReadOnly` and `runEdits` in `lib/delegate-run.js` already return `entry`, which `runTask` spreads into the `result` line, so the line that closes the attempt carries `kept: "<path>"` (absent when nothing was kept).
- `aether-wt remove` is not covered; the guide says so (task 19).

**Tests (write first):** `tests/delegate-kept.test.js` (new):
1. `keepAttemptResults copies nested files`: a worktree with `.aether/tmp/a.txt` and `.aether/tmp/sub/b.txt`; the dest has both with the same content.
2. `returns null with no folder, with an empty folder`, and `a destination that cannot be written returns null without throwing`.
3. `read-only attempt: the copy exists after cleanUp and the result line names it`: a fake attempt leaves `.aether/tmp/out.json`; after `runTask` the worktree is gone, `<data dir>/delegates/kept/…/out.json` exists, and the last `result` line of the log has `kept` equal to that folder.
4. `editing attempt (salvagePatch): the same`.
5. `an attempt that left nothing has no kept field`.
In `tests/lane-delegate.test.js`, edit only a case that pins the old cleanup order.

**Acceptance:** `npm test` passes; 3 and 4 fail on the old code. A failed copy never changes the outcome of the attempt.

### Task 10: approve a delegate task correcting its Owns

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/delegate-task.js`, `plugins/aether/lib/delegate-approve.js`, `plugins/aether/bin/aether-delegate`, `tests/delegate-task.test.js`, `tests/delegate-approve.test.js`, `tests/delegate-approve-rerun.test.js`, `tests/delegate-owns-fix.test.js`
- Depends on: none
- Serves: R10, R11, R12

**Interfaces:**
- Command: `aether-delegate approve --task <id> [--worktree <path>] --owns <glob> [--owns <glob>]… --owns-reason <text>` and the same pair on `aether-delegate verdict --verdict approve`. The two options go together: one alone is refused with `--owns and --owns-reason go together`. The parsing lives in `lib/` (the bin is at 159 lines).
- `verdict` and `approveError` (`lib/delegate-task.js:957-998`, `:860-900`) receive `owns` and `ownsReason`. With them, `approveError` does **not** use the cached result: it measures `changedFiles(worktree, base)` again against the corrected Owns and **runs the tests again**; without a worktree (or the external unit's `result.worktree`) it refuses with `NO_WORKTREE`. A file outside the corrected Owns refuses as today. The corrected Owns goes through `ownsProblem` (`:66-72`).
- The `verdict` line adds `ownsFix: { reason, from: <Owns of the launch>, to: <corrected Owns> }`. `ladderLib.judge` is called as for any `approve`: no new attempt and no rung change.
- `lib/delegate-approve.js` `approve` (`:226-255`) passes the options to `verdict`; for a read-only task, `--owns` is refused with the exact message `the Owns is corrected only on a task that edits; judge this one with aether-delegate verdict`.
- The Stop hook is Task 23.

**Tests (write first):** `tests/delegate-owns-fix.test.js` (new), with the fake editing task of `tests/delegate-approve.test.js` (read how it builds the launch, the worktree and a green test command), and cases in the existing files where they pin the changed paths:
1. `approve with a corrected Owns closes the task`: a task whose launch Owns was `src/a/**` and whose work changed `src/b/x.js`; `approve --owns 'src/b/**' --owns-reason 'typo in AETHER-OWNS'` is accepted; the log's last line is a `verdict` with `verdict: 'approved'` and `ownsFix` equal to `{ reason: 'typo in AETHER-OWNS', from: ['src/a/**'], to: ['src/b/**'] }`; the log has no new `launch` and no `rise`.
2. `a red test refuses it`: the test command exits 1; refused with the check's reason; no `verdict` line approving.
3. `a file outside the corrected Owns refuses it`.
4. `--owns without --owns-reason (and the reverse) is refused` with `--owns and --owns-reason go together`.
5. `a read-only task is refused` with the exact message above.
6. `no worktree refuses with NO_WORKTREE` and `the tests ran again` (a counter in the fake test command is 1 after the call even though the cached result was green).
7. `verdict --verdict approve --owns … --owns-reason …` behaves as `approve`.

**Acceptance:** `npm test` passes; 1 fails on the old code. `bin/aether-delegate` stays at 160 lines or fewer.

### Task 11: a plan declares generated files once

**Aether:**
- Area: plan
- Owns: `plugins/aether/lib/plan.js`, `plugins/aether/lib/plan-compile.js`, `plugins/aether/lib/globs.js`, `tests/aether-plan.test.js`, `tests/plan-rules.test.js`, `tests/plan-scope.test.js`, `tests/globs.test.js`
- Depends on: none
- Serves: R13

**Interfaces:**
- In `## Aether Execution` of `tasks.md`: a line `- Generated files: \`*.uid\`` with one or several patterns separated by commas. `parseExecution` (`lib/plan.js:107`) reads it into `execution.generated` (a list of strings, `[]` by default) and adds an error for a pattern that is empty, absolute (starts with `/`), contains `..` or contains `\`. The error text: `Generated files: "<pattern>" must be a relative pattern with no "..", no backslash and no empty entry.`
- `lib/plan-compile.js` (`:502`) writes `task.generated` (the list) on every compiled task, so it travels in `graph.json` and `units.json`.
- `lib/plan.js` exports `readGenerated(cwd)`: `.specify/feature.json` → `feature_directory` → `<dir>/tasks.md` → `execution.generated`; a missing file, a missing line or a read error returns `[]`.
- `lib/globs.js` exports `ownsCover(file, owns, generated = [])`: true when `matchesAny(file, owns)`, or when the file matches a pattern of `generated` (a pattern without `/` is compared with the base name, one with `/` with the whole path) **and** is next to a file of the Owns. «Next to» uses the static folder of each Owns entry (the path up to its first wildcard segment, `staticPrefix`): `res/a.gd` and `res/*.gd` give `res`; if a `**` follows, its subfolders count too. So with Owns `res/a.gd`, `res/a.gd.uid` is covered and `otra/b.gd.uid` is not.

**Tests (write first):**
In `tests/globs.test.js`: with `owns = ['res/a.gd']` and `generated = ['*.uid']`: `ownsCover('res/a.gd.uid', …)` true; `ownsCover('otra/b.gd.uid', …)` false; `ownsCover('res/a.gd', …)` true; `ownsCover('res/c.txt', …)` false; with `owns = ['res/**']`, `ownsCover('res/sub/d.gd.uid', …)` true; with `generated = []` the `.uid` is false (same as `matchesAny`); a pattern `gen/*.uid` (with `/`) matches `gen/x.uid` and not `res/x.uid`.
In `tests/aether-plan.test.js`: a tasks file whose Execution section has `- Generated files: \`*.uid\`, \`*.import\`` checks clean, and the compiled tasks all carry `generated: ['*.uid', '*.import']`; `- Generated files: \`/abs/*.uid\``, `\`../x\``, `\`a\\b\``, and an empty entry (`\`*.uid\`, `) each fail with the error above; no line gives `generated: []`.
In `tests/plan-scope.test.js` (or `tests/plan-rules.test.js` where its pins sit): `readGenerated` returns the list for a repo with `.specify/feature.json` pointing at such a plan, and `[]` with no feature file, with no line, and with a broken file.

**Acceptance:** `npm test` passes. Plans compiled before this change carry no `generated` and behave as today.

### Task 12: the swarm counts a generated file next to the Owns as the unit's

**Aether:**
- Area: swarm
- Owns: `plugins/aether/lib/worktrees.js`, `plugins/aether/lib/wt-stuck.js`, `plugins/aether/lib/wt-gate.js`, `plugins/aether/lib/lane-work.js`, `tests/worktrees-merge.test.js`, `tests/wt-stuck.test.js`, `tests/workflow-stuck.test.js`, `tests/wt-gate.test.js`
- Depends on: Task 11 — `ownsCover` and the `generated` list of every task
- Serves: R14

**Interfaces:** replace `matchesAny(file, task.owns)` by `ownsCover(file, task.owns, task.generated)` where the swarm checks the Owns: the `outside` filter of the merge (`lib/worktrees.js:915`), `commitOwnedWork` (`:150`; so the `.uid` is committed with its unit and does not stay in `left`), `lib/wt-stuck.js:59-60`, the check of `lib/wt-gate.js:174` and `lib/lane-work.js:441`. A task with no `generated` behaves as before.

**Tests (write first):**
In `tests/worktrees-merge.test.js`, with a plan whose tasks carry `generated: ['*.uid']` (read how the file builds a unit and its `graph.json`):
1. `a .uid next to the Owns merges with its unit`: the unit's Owns is `res/a.gd`; it creates `res/a.gd` and `res/a.gd.uid`; the merge is accepted, both files are in the unit's commit and nothing is left over.
2. `a .uid far from the Owns is outside`: it also creates `otra/b.gd.uid`; the merge refuses it as outside the Owns (same result as today for any outside file).
3. `without generated, the .uid next to the Owns is outside as today`.
In `tests/wt-stuck.test.js`: a unit that changed only `res/a.gd.uid` next to its Owns is not `blocked-outside-owns`; one that changed `otra/b.gd.uid` is. In `tests/wt-gate.test.js` (if the file exists; otherwise the case goes in `tests/worktrees-merge.test.js`) and `tests/workflow-stuck.test.js`: the same split through the gate's check and the stuck handling.

**Acceptance:** `npm test` passes; 1 fails on the old code.

### Task 13: the delegates apply the declared pattern

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/delegate-checks.js`, `plugins/aether/lib/delegate-run.js`, `plugins/aether/lib/delegate-task.js`, `tests/delegate-checks.test.js`, `tests/delegate-generated.test.js`
- Depends on: Task 9 — last writer of `lib/delegate-run.js`
- Depends on: Task 10 — writer of `lib/delegate-task.js`
- Depends on: Task 11 — `ownsCover` and `readGenerated`
- Serves: R15

**Interfaces:** `checkEdits({ files, owns, tests, generated = [] })` in `lib/delegate-checks.js` computes `outside` with `ownsCover(f, owns || [], generated)`. Its three callers pass `generated`: `lib/delegate-run.js:235` and `lib/delegate-task.js:874` and `:892` (the two of `approveError`, including the re-measure of task 10), each with `readGenerated(cwd)` of the repository where the task runs. A delegate with no feature file or no declaration behaves as today.

**Tests (write first):**
In `tests/delegate-checks.test.js`: `checkEdits({ files: ['res/a.gd', 'res/a.gd.uid'], owns: ['res/a.gd'], generated: ['*.uid'], tests: { passed: true } }).ok` is true; with `files: ['res/a.gd', 'otra/b.gd.uid']` it is false and `outside` is `['otra/b.gd.uid']`; with no `generated` the `.uid` is outside.
In `tests/delegate-generated.test.js` (new): a repo with `.specify/feature.json` pointing at a folder whose `tasks.md` declares `*.uid`; a fake editing delegate whose Owns is `res/a.gd` writes `res/a.gd` and `res/a.gd.uid`: the check of the run (`delegate-run.js`) passes, and `aether-delegate approve` is not refused as outside; a second one writes `otra/b.gd.uid`: refused as outside. A repo without the feature file gives the old result.

**Acceptance:** `npm test` passes; the first case fails on the old code.

### Task 14: calibration proposals use the last 30 days

**Aether:**
- Area: observe
- Owns: `plugins/aether/lib/observe-calibrate.js`, `plugins/aether/lib/observe-read.js`, `tests/observe-calibrate.test.js`, `tests/observe-digest.test.js`, `tests/observe-read.test.js`
- Depends on: none
- Serves: R16

**Interfaces:** `lib/observe-calibrate.js` exports `CALIBRATION_DAYS = 30` and two pure helpers: `recentEntries(delegateEntries, now, days)` (keeps the entries whose `time`, a number or an ISO string, is within `days` days before `now`) and `recentSessions(sessions, now, days)` (by the `last` of each session of the digest). `readObservations` (`lib/observe-read.js:329-345`) applies them to `delegateEntries` and to the `sessions` that feed `totalsOf(…, 'lanes' | 'seats')`, **only for the calibration**: the other detectors of `readObservations` read what they read today. `pruneObserve` and its 30 days are unchanged.

**Tests (write first):**
In `tests/observe-calibrate.test.js`: `recentEntries` keeps a line of 10 days and drops one of 40 days (both as number and as ISO), and keeps one exactly at 30 days; `recentSessions` the same by `last`.
In `tests/observe-read.test.js` (or the existing file where `readObservations` is tested; keep the name of that file in the Owns): a fake store with failures of a pair 40 days before `now` and none recent: `aether-observe proposals` data (`readObservations(...)`) holds no calibration item for it; the same failures 10 days before `now`: it does. A non-calibration finding built from old data (a friction) is unchanged.

**Acceptance:** `npm test` passes; the 40-day case fails on the old code.

### Task 15: the summary wakeup is not a broken rule

**Aether:**
- Area: observe
- Owns: `plugins/aether/lib/observe-hook.js`, `plugins/aether/lib/observe-detect.js`, `tests/observe-detect.test.js`, `tests/observe-hook.test.js`, `tests/observe-issue.test.js`
- Depends on: none
- Serves: R22

**Interfaces:** `lib/observe-hook.js` (`:80-86`) puts `summary: true` in the stored event of a `ScheduleWakeup` whose `tool_input.prompt` starts with the fixed prefix `aether-summary:` (exported as `SUMMARY_WAKEUP_PREFIX`), and stores nothing else of the prompt (spec 014 R10: a class, never the text). `detectRuleBroken` (`lib/observe-detect.js:182-200`) skips the events with `summary === true`; any other `ScheduleWakeup` with an open delegate is counted as today, with the same id `rule-broken:no-wakeup-for-delegate:<session>`.

**Tests (write first):**
In `tests/observe-hook.test.js`: a `ScheduleWakeup` hook input with prompt `aether-summary: write the owner a short summary` is stored with `summary: true` and the stored event contains no part of the prompt text (`assert.equal(JSON.stringify(stored).includes('short summary'), false)`); one with prompt `wait for the delegate` is stored with no `summary` field.
In `tests/observe-detect.test.js`: with an open delegate, a session whose only wakeup event has `summary: true` gives no `rule-broken:no-wakeup-for-delegate` finding; a session with a wakeup with no mark gives it; a session with a summary wakeup and an ordinary one gives it. The existing cases, including the one with two wakeups, pass unchanged. `tests/observe-issue.test.js` still reads the same id.

**Acceptance:** `npm test` passes; the first detect case fails on the old code.

### Task 16: the progress line from disk

**Aether:**
- Area: progress
- Owns: `plugins/aether/lib/progress.js`, `plugins/aether/bin/aether-report`, `tests/progress.test.js`, `tests/spend-bin.test.js`, `docs/reference/components.md`
- Depends on: none
- Serves: R17

**Interfaces:**
- `lib/progress.js` (loose module, declared in `docs/reference/components.md` in the list of loose modules) exports `progressOf({ cwd, dataDir, session, now })` → `{ active: boolean, text: string }`. It reads, with no model: 
  - the swarm of the session (`.aether/runs/*/state.json` whose `session` matches, with `graph.json` and no `launch-end.json`): units done = `worktrees.mergedUnits(cwd, runId)`, in progress = the unit worktrees under `.aether/worktrees/<run>/` not merged, and the time since the last thing that happened = the newest write of the run folder (`wt-watch.newestWriteMs`);
  - the open delegates of the session (a `launch` line with no closing verdict in `<data dir>/delegates/log.jsonl`): their count and the time since their last line;
  - the open autonomous run of the session: its hours and ceiling from `autonomy.status`.
  `active` is false with none of them. The text is one short line, for example `Aether · swarm 3 done, 2 running · last 4 min ago` (for a delegate alone: `Aether · 1 delegate open · last 4 min ago`; for a run: `Aether · run 2.5 of 8 h`), joined with ` | ` when several apply.
- `aether-report --progress [--session <id>]` prints one JSON line `{ "active": …, "text": … }` (same pattern as `--spend`; the logic stays in `lib/`; the bin stays at 160 lines or fewer).

**Tests (write first):** `tests/progress.test.js` (new), with `makeRepo` and a fake data dir:
1. `swarm with 3 done and 2 running`: a run state with a graph of 5 units, 3 merged (their commits on the integration branch) and 2 unit worktrees not merged, newest write 4 min before `now`: `text` contains `3 done`, `2 running` and `4 min`, `active` true.
2. `no work: active false and empty text`.
3. `a finished swarm (launch-end.json present) is not active`.
4. `a swarm of another session is ignored`.
5. `a delegate open and one closed`: only the open one counts.
6. `an open autonomous run shows its hours`.
7. `aether-report --progress --session S` through the bin prints that JSON line and exits 0 with no work (`{"active":false,"text":""}`).
8. `no model request is made` (the module reads files and git only).
In `tests/spend-bin.test.js`, change only a case that pins the usage of `aether-report` if it exists.

**Acceptance:** `npm test` passes, including `tests/components-docs.test.js` and the test that checks every `lib/` module is declared.

### Task 17: the progress bar in the mod

**Aether:**
- Area: mod
- Owns: `plugins/aether/hooks/progress.mjs`, `plugins/aether/hooks/progress.test.ts`, `plugins/aether/hooks/register.js`
- Depends on: Task 3 — both tasks add a line to `hooks/register.js`
- Depends on: Task 4 — it also edits `hooks/register.js`
- Depends on: Task 16 — the verb `aether-report --progress` it calls
- Serves: R17, R18

**Interfaces:** `hooks/progress.mjs` exports `registerProgress(on)`, called from `hooks/register.js` with one import and one line. In the Lead's session (same start and end events as `registerAwake`), `$.clock.every(60_000, tick)`: each tick runs `$.process.run(['node', <bin dir>/aether-report, '--progress', '--session', <id>], { cwd, timeoutMs: 10_000 })`, parses the JSON line, and calls `$.ui.status(text)` when `active` and `$.ui.status(undefined)` when not (it appears alone with long work and goes when it ends); a failing or unreadable call changes nothing. On `session.end` it cancels the timer and clears the status. No model call, no import of `lib/`. `$.ui.status` is one per plugin and `aether-ext` has its own: nothing is done to avoid a conflict.

**Tests (write first):** `hooks/progress.test.ts`, with the harness of `hooks/quota-brake.test.ts` and a fake `$.process.run`:
1. `with work in progress the bar shows numbers and time`: the fake answers `{"active":true,"text":"Aether · swarm 3 done, 2 running · last 4 min ago"}`; after one minute `$.ui.status` was called with that exact text.
2. `without work it clears the bar`: the next answer is `{"active":false,"text":""}`; `$.ui.status(undefined)` was called.
3. `a session of another agent shows nothing`.
4. `session end cancels the timer and clears the bar`.
5. `a rejected or malformed call changes nothing and does not throw`.
6. `no model request` (zero requests recorded).

**Acceptance:** `claude plugin test plugins/aether` passes and `node --test tests/guards.test.js` passes (the new file has its header comment, plan D13). `register.js` changes only by the import and the call.

### Task 18: the Lead's rules say the 30-minute summary

**Aether:**
- Area: lead-rules
- Owns: `plugins/aether/skills/using-aether/SKILL.md`, `plugins/aether/skills/autonomous-runs/SKILL.md`, `tests/using-aether-030.test.js`, `tests/skill-rules.test.js`, `tests/skill-idle.test.js`, `tests/session-start-parts.test.js`, `tests/autonomous-runs-skill.test.js`
- Depends on: none
- Serves: R19

**Interfaces:** the text. In `skills/using-aether/SKILL.md` (the rule near line 116, «schedule no wakeup … The exception is the fallback of the `aether:autonomous-runs` skill») add the second exception: while long work runs (a swarm, a delegate or an autonomous run) the Lead schedules **one** `ScheduleWakeup` of 1800 seconds whose `prompt` starts with `aether-summary:`, writes the owner a short summary when it wakes, schedules another while the work goes on, and stops when it ends; outside that the rule does not change. `skills/autonomous-runs/SKILL.md` repeats the exception for an autonomous run (it does not mention `ScheduleWakeup` today; put it where the skill speaks of waiting). Nothing in the system schedules the notice: the text is the only check. The part that holds the rule must stay within 9,800 characters (`tests/session-start-parts.test.js`): write it short and measure the margin; if it does not fit, shorten the text, never raise the limit.

**Tests (write first):**
In `tests/using-aether-030.test.js` (or `tests/skill-rules.test.js`, where the Lead rule tests live): the text of `using-aether` contains `aether-summary:`, `1800` and `30 minutes`, says the Lead stops when the work ends, and names the exception to the no-wakeup rule (`assert.match(text, /exception/i)` near `ScheduleWakeup`); the old rule sentence is still there unchanged. The same three facts (30 minutes, stops with the work, `aether-summary:`) in `skills/autonomous-runs/SKILL.md`. `tests/session-start-parts.test.js` keeps passing: each part is at most 9,800 characters. `tests/skill-idle.test.js` and `tests/autonomous-runs-skill.test.js` change only where they pin the old text.

**Acceptance:** `npm test` passes; the new text assertions fail on the old text.

### Task 19: the guides for delegates and observation

**Aether:**
- Area: docs
- Owns: `docs/guide/delegates.md`, `docs/guide/observe.md`, `tests/delegate-docs.test.js`, `tests/observe-docs.test.js`
- Depends on: Task 7 — the tree stop
- Depends on: Task 8 — the `run-start` line
- Depends on: Task 9 — the kept results
- Depends on: Task 10 — the Owns correction
- Depends on: Task 13 — the generated files in the delegates
- Depends on: Task 14 — the 30 days
- Depends on: Task 15 — the summary wakeup mark
- Serves: R20

**Interfaces:** pages and what each says (in the words of the code, English, like the rest of the docs):
- `docs/guide/delegates.md`: the Owns correction (`--owns` and `--owns-reason`, the `ownsFix` line), the `kept` path of the result line and `<data dir>/delegates/kept/`, the `run-start` line, the stop of the whole tree before the rescue (by descendants while the runner lives and by the `AETHER_LANE_CALL` marks, `run/<key>.marks`, after it died; a native Claude attempt carries no mark, so a dead runner's children are not reached there), that `aether-wt remove` does not keep results, and the generated-files rule for delegates (read from the feature's plan).
- `docs/guide/observe.md`: calibration on the last 30 days and the summary wakeup that is not counted (a class, not text).

**Tests (write first):** in `tests/observe-docs.test.js` and `tests/delegate-docs.test.js`, one assertion each that the page names its new text (`30 days` and `aether-summary` in observe; `--owns-reason` and `run-start` in delegates), and run them to see them fail. Keep every other docs test green: each page with `title`, `description` and an integer `order`, every link and anchor resolving, every `` `aether-<name>` `` span a file of `plugins/aether/bin/`.

**Acceptance:** `npm test` passes, including `tests/docs-facts.test.js` and `tests/observe-docs.test.js`.

### Task 20: the guides for the swarm, autonomy, the bar and ops

**Aether:**
- Area: docs
- Owns: `docs/guide/lanes.md`, `docs/guide/autonomy.md`, `docs/guide/troubleshooting.md`, `docs/reference/components.md`, `tests/lanes-docs.test.js`, `tests/swarm-stuck-docs.test.js`
- Depends on: Task 1 — what `watch` says now
- Depends on: Task 2 — the hours and `awake.json`
- Depends on: Task 22 — the verb `beat`
- Depends on: Task 3 — the file `hooks/awake.mjs`
- Depends on: Task 4 — the ops step answered by the mod
- Depends on: Task 6 — `--harnesses none`
- Depends on: Task 12 — the generated files in the swarm (and the `- Generated files:` line of Task 11 before it)
- Depends on: Task 16 — `lib/progress.js` and `--progress`, already declared in `components.md`
- Depends on: Task 17 — `hooks/progress.mjs`
- Depends on: Task 18 — the Lead's summary
- Serves: R20

**Interfaces:** pages and what each says:
- `docs/guide/lanes.md`: the `- Generated files:` line of a plan, the progress bar and what `aether-wt watch` warns of (an open wait, also when the watch is relaunched).
- `docs/guide/autonomy.md`: the suspension does not count, the `awake.json` mark, `aether-autonomy beat`, the 10-minute gap, that the time between closing a session and resuming the run is discounted too (the owner's choice, plan question 8a), that a run the owner leaves closed for days does not spend its hour ceiling on that time (the consequence of 8a), and the 30-minute summary of the Lead.
- `docs/guide/troubleshooting.md`: the mod answers the ops step even when the prompt names another version's bins, provided the directory has `.claude-plugin/plugin.json` beside it and holds the bin (and the model path remains with the `ops` option off), and `--harnesses none`.
- `docs/reference/components.md`: the verb `beat`, the verb `--progress`, `hooks/awake.mjs` and `hooks/progress.mjs` (the module `lib/progress.js` is already there from Task 16).

**Tests (write first):** in `tests/lanes-docs.test.js` one assertion that `lanes.md` names `Generated files` and the progress bar, and in `tests/swarm-stuck-docs.test.js` one that the page that speaks of `watch` says an open wait is announced; run them to see them fail. Keep every other docs test green (README of 160 lines or fewer, links, anchors, `aether-<name>` spans, and the test that checks every module and hook file is declared in `components.md`).

**Acceptance:** `npm test` passes, including `tests/docs-facts.test.js` and `tests/components-docs.test.js`.

### Task 21: decision A144 and the range

**Aether:**
- Area: docs
- Owns: `docs/decisions.md`, `docs/index.md`, `tests/docs-032.test.js`, `tests/docs-facts.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js`, `tests/aether-ext-docs.test.js`
- Depends on: none
- Serves: R20, R21

**Interfaces:**
- `docs/decisions.md`: one new row, **A144**, after A143, with the owner's words from the intent card, «Como me recomiendas resolver los 12 issues de alta y media» and «Una spec con todo», what was decided (the points of plan D1 to D14 in a sentence each, with the owner's answers to the plan's questions 1 to 8) and `| Decided 2026-12-11; spec 056; issues #358, #357, #356, #355, #353, #336, #325, #350, #341, #343 |`.
- The range `A1–A143` becomes `A1–A144` in `docs/index.md` (line 71) and in the five tests that pin it (`tests/docs-032.test.js`, `tests/docs-facts.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js`, `tests/aether-ext-docs.test.js`; some also mention A143 in other tests, which stay).
- No version change, no `docs/changelog.md` change.

**Tests (write first):** change the five range pins first to `A1–A144` (they fail), then add the row and the range in `docs/index.md` until they pass.

**Acceptance:** `npm test` passes, including `tests/docs-facts.test.js`; the Lead then runs `npm run check` (code 0) on the branch. Closing check of R21: no test added by this branch names `lane-smoke.js` or calls a real harness (`git diff main --stat -- tests` and a search of the new files for `lane-smoke`).

### Task 22: the `aether-autonomy beat` verb

**Aether:**
- Area: autonomy
- Owns: `plugins/aether/lib/autonomy-command.js`, `plugins/aether/bin/aether-autonomy`, `tests/aether-autonomy.test.js`
- Depends on: Task 2 — `recordBeat` it calls
- Serves: R2

**Interfaces:** the verb `aether-autonomy beat --session <id>` in `lib/autonomy-command.js` calls `recordBeat(mainRoot, session, Date.now())` and prints one JSON line (`{"beat":true,"run":"<id>"}`, or `{"beat":false}`); `--session` is required. It is added to the usage string with this exact tail: `… | beat --session <id> | quarantine grants|run <id> | …`. The bin stays thin.

**Tests (write first):** in `tests/aether-autonomy.test.js`: the `USAGE` constant gets the `beat` tail above; `beat --session <id>` through the bin on a run opened by `start` prints `beat: true` and the run id, and for a session with no open run prints `{"beat":false}`; without `--session` it fails with the usage. Only `tests/aether-autonomy.test.js` pins the usage string (its `USAGE` constant); `tests/autonomous-runs-skill.test.js` (`:63-64`) and `tests/quota-brake-docs.test.js` only match `/aether-autonomy quarantine grants/` and do not change.

**Acceptance:** `npm test` passes; the `beat` cases fail on the old code. `bin/aether-autonomy` stays under 160 lines.

### Task 23: the Stop hook no longer asks for the verdict of a corrected approval

**Aether:**
- Area: delegates
- Owns: `plugins/aether/lib/continuity-hook.js`, `plugins/aether/lib/delegate-report.js`, `tests/continuity-posttool.test.js`
- Depends on: Task 8 — `tests/delegate-report.test.js` and the readers of the log are settled; this task changes `delegate-report.js` only if the Stop hook needs it
- Depends on: Task 10 — the approval that corrects the Owns
- Serves: R12

**Interfaces:** Stop hook (`lib/continuity-hook.js:87-121`, `delegate-report.js` `unverdictedDelegates`): an approved `verdict` line already counts as a verdict, so the one that carries `ownsFix` does too. The test pins it and the code changes only if it does not.

**Tests (write first):** in `tests/continuity-posttool.test.js` (or the Stop notice test that lists unverdicted results, where its helper lives; keep its name in the Owns): `the Stop hook no longer asks for the verdict of the corrected task`: a log with a `launch` and a `result` of an editing task and then a `verdict` line with `verdict: 'approved'` and `ownsFix` → the task is not listed as unverdicted; the same log without the `verdict` line lists it.

**Acceptance:** `npm test` passes; the test fails on the old code only if the hook needed a change, and otherwise stays as a pin (the commit message says which).
