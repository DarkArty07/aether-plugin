# Tasks: Aprender de las causas, no del número de avisos

**Spec:** [spec.md](spec.md)

## Global Constraints

- Node.js 22, CommonJS, no dependencies. Every classification is deterministic: no model call, no network, no `gh`, no reading of conversations (R22).
- Comments in code cite `spec 066 R<n>`, never an `A<n>` decision that `docs/decisions.md` does not hold. Each new `lib/` module starts with a header comment of at least six words that ends in `// Family: lessons.`; `plugins/aether/lib/lessons.js` changes to `// Family: lessons.` too.
- The files of cases, deliveries and the reversible archive live next to the pending list, in `<mainRoot>/.aether/` (`lessons-cases.jsonl`, `lessons-delivery.jsonl`, `lessons-archive.jsonl`). They are append-only and each write is one `fs.appendFileSync` of one JSON line, as `appendPending` does. A reader skips a malformed line and never throws on it.
- Timestamps in those files and in the pending list are ISO strings (`new Date(now).toISOString()`).
- Case ids are `cas-` and eight hexadecimal characters. Finding ids stay `pen-` and eight hexadecimal characters, computed as today; lesson ids stay `les-…`. The keys and ids that `pending`, `list`, `match`, `retire` and `promote` print do not change (R22).
- A new `lib/` module requires `./lessons.js` lazily inside its functions (`lessons.js` requires the new modules at the top), so the cycle never breaks at load time.
- Case event shapes, one per line of `lessons-cases.jsonl`, all with `at`: `{ event: 'merge', keys: [huella…] }`, `{ event: 'split', finding: 'pen-…' }`, `{ event: 'link', case, issue }`, `{ event: 'close', case, as: 'corrected'|'dismissed' }`, `{ event: 'kept', case, keys, lesson }`, `{ event: 'dropped', case, keys }` and `{ event: 'rule', case, keys, lesson }`.
- Delivery line shape: `{ at, job, task, lesson, state: 'delivered'|'omitted', via: 'delegate'|'swarm' }`. Archive line shapes: `{ at, event: 'archive', kind: 'finding'|'lesson', id, reason, before }` and `{ at, event: 'restore', id }`.
- A job is the text `jobOf` returns: `run:<id>` or `task:<id>@<session>`; `null` is an unknown job and never counts.
- Tests use throwaway git repositories (`tests/helpers.js`: `tempDir`, `makeRepo`) and synthetic data only. No test reads the real `.aether/lessons-pending.jsonl` of any checkout.
- No task writes under `specs/` or `.specify/`.
- The Lead runs R21 (the isolated copy of the 201 observations) locally after the build; it is not a task.

## Aether Execution

- Test command: `npm test`
- Max agents: 200

## Checklist

- [ ] T001 [US1] Cause fingerprint, job identity, case grouping, case state, issue parsing and the case and archive stores in plugins/aether/lib/lessons-cases.js → Task 1
- [ ] T002 [US9] Delivery store and the pure recurrence evaluation in plugins/aether/lib/lessons-delivery.js → Task 2
- [ ] T003 [US1] [US4] [US5] [US6] Case preview, `ingest --keep|--drop`, `case` verbs, issue capture and the startup count by cases in plugins/aether/lib/lessons.js → Task 3
- [ ] T004 [US11] Reversible archive for `retire`, `prune`, duplicate merge and `ingest` removals, and `restore` in plugins/aether/lib/lessons.js → Task 4
- [ ] T005 [US7] [US12] Job identity: `record --job --case`, `candidates` and the promotion notice in plugins/aether/lib/lessons.js → Task 5
- [ ] T006 [US9] [US10] [US14] `matchLessonsDetailed` and `aether-lessons recurrences` in plugins/aether/lib/lessons.js → Task 6
- [ ] T007 [P] [US11] Register the three new `.aether/` files in the map and in the tidy guard, in plugins/aether/lib/tree-map.js → Task 7
- [ ] T008 [P] [US5] [US8] Carry the `--issue` of a deferred finding into the capture in plugins/aether/lib/report.js → Task 8
- [ ] T009 [P] [US13] Real session in the evidence of a delegate `fix` and the delivery lines of a delegate in plugins/aether/lib/delegate-task.js → Task 9
- [ ] T010 [P] [US9] [US10] Delivery manifest at compile and delivery lines at `ensure` in plugins/aether/lib/plan-compile.js → Task 10
- [ ] T011 [P] [US4] Continuity notice counts cases in plugins/aether/lib/continuity-hook.js → Task 11
- [ ] T012 The documentation and the closing instruction in plugins/aether/skills/using-aether/SKILL.md → Task 12
- [ ] T013 [US11] The full cycle with restore, concurrency and two worktrees in tests/lessons-cycle.test.js → Task 13

### Task 1: Cases, fingerprints, jobs and the case and archive stores

**Aether:**
- Area: lessons
- Owns: `plugins/aether/lib/lessons-cases.js`, `tests/lessons-cases.test.js`, `plugins/aether/lib/lessons.js`, `docs/reference/components.md`, `tests/components-docs.test.js`
- Depends on: none
- Serves: R1, R2, R3, R4, R5, R7, R8, R9, R17, R19

**Interfaces:**

`plugins/aether/lib/lessons-cases.js` (new, header ends `// Family: lessons.`). The only edit to `lessons.js` is its header comment: `// Family: none.` becomes `// Family: lessons.`. In `docs/reference/components.md` add the family row `| lessons | \`lessons-\` | \`lessons-cases.js\` | \`lessons.js\` |` (the Members cell lists only the members that exist; Task 2 adds `lessons-delivery.js`) and remove `lessons.js` from the line `Loose modules (no family): …`.

```text
causeKey(entry, { roots = [] } = {}) -> string   // eight hex: sha1(scope.join(',') + '\0' + normalized rule).slice(0, 8)
```
Before normalizing, from the rule and from every scope entry remove (a) every root of `roots` (an absolute worktree root, with or without a trailing slash) and any absolute path that starts at one of them, leaving the relative path, and (b) line and column numbers: `:42`, `:42:7`, `line 42`, `#L42`. `entry` has `scope` (array) and `rule` (text). The original text is never rewritten.

```text
jobOf(evidence: string[]) -> string | null
swarmJob(runId) -> 'run:<runId>'
delegateJob(session, task) -> 'task:<task>@<session>'
```
`jobOf`: an item `run:<id>` gives `run:<id>`; otherwise an item `task:<id>` together with an item `session:<sid>` gives `task:<id>@<sid>`; anything else (a task alone, `attempt:`, `review:`, `finding:`, `fate:`) gives `null`. It never looks at `attempt:`, `review:`, `finding:` or `fate:`.

```text
groupCases(findings, events, { roots = [] } = {}) -> Case[]
// Case = { id, cause, scope, jobs, findings, mentions }  (exactly these six keys)
```
`findings` are objects `{ id, at, scope, rule, cause, evidence, harness, issue? }` (the shape `pendingFindings` returns, plus the optional internal `issue`); `events` are the lines of the case file. `cause` is the case's cause text (the cause of its oldest mention), `scope` the scope of its oldest mention, `jobs` the distinct known jobs (`jobOf` of each mention's evidence, `null` dropped), `findings` the `pen-` ids, `mentions` one entry per finding with exactly the keys `at, cause, evidence, harness, id, rule, scope` (the rule whole, the evidence and the scope as captured), sorted by `at` and then by `id`. The case `id` is `cas-` plus the lowest `causeKey` of its members, so a second pass gives the same ids. Events apply in file order and the last decision wins: `merge` unites by key (a finding whose key is in a merged set joins that case, also a later one); `split` gives that finding its own case whose id is built from its key and its `pen-` id.

```text
caseState(events, caseId, mentions = []) -> { id, rule, incident, issue }
```
`rule` is the `lesson` of the last `kept` or `rule` event of the case, else `null`; `incident` is `'open'` by default and only a `close` event changes it (`corrected` or `dismissed`, the last one wins); `issue` is the number of the latest link by time among the `link` events of the case and the `issue` field of `mentions`, else `null`.

```text
parseIssue(text) -> number   // a positive integer, or a URL that ends in /issues/<n>; anything else throws Error. It never uses the network.
casesPath(mainRoot), archivePath(mainRoot) -> string
appendCaseEvent(mainRoot, event) -> void      // adds `at` when missing
readCaseEvents(mainRoot) -> object[]
appendArchive(mainRoot, record) -> void
readArchive(mainRoot) -> object[]
```

**Tests (write first):** `tests/lessons-cases.test.js`

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { tempDir } = require('./helpers.js')
const cases = require('../plugins/aether/lib/lessons-cases.js')

const finding = (n, over = {}) => ({
  id: `pen-0000000${n}`,
  at: `2026-12-14T10:0${n}:00.000Z`,
  scope: ['src/a.js'],
  rule: 'Missing null guard on config lookup',
  cause: 'review-ruling',
  evidence: ['run:run-a', 'task:task-1', `review:${n}`, 'finding:1'],
  harness: 'claude',
  ...over,
})

test('R1 R2: nine mentions of one defect in one run are one case with nine sources, dates and rulings', () => {
  const list = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => finding(n))
  const out = cases.groupCases(list, [])
  assert.equal(out.length, 1)
  const [one] = out
  assert.deepEqual(Object.keys(one).sort(), ['cause', 'findings', 'id', 'jobs', 'mentions', 'scope'])
  assert.match(one.id, /^cas-[0-9a-f]{8}$/)
  assert.deepEqual(one.jobs, ['run:run-a'])
  assert.equal(one.findings.length, 9)
  assert.equal(one.mentions.length, 9)
  assert.deepEqual(Object.keys(one.mentions[0]).sort(), ['at', 'cause', 'evidence', 'harness', 'id', 'rule', 'scope'])
  assert.deepEqual(one.mentions.map((m) => m.at), list.map((f) => f.at))
  assert.ok(one.mentions.every((m) => m.rule === 'Missing null guard on config lookup'))
})

test('R3: another worktree root and another line number give the same case and keep the original place', () => {
  const a = finding(1, { rule: 'Guard null in /work/a/src/a.js:42', scope: ['/work/a/src/a.js'] })
  const b = finding(2, { rule: 'Guard null in /work/b/src/a.js:77', scope: ['/work/b/src/a.js'] })
  assert.equal(cases.causeKey(a, { roots: ['/work/a', '/work/b'] }), cases.causeKey(b, { roots: ['/work/a', '/work/b'] }))
  const out = cases.groupCases([a, b], [], { roots: ['/work/a', '/work/b'] })
  assert.equal(out.length, 1)
  assert.deepEqual(out[0].mentions.map((m) => m.rule), ['Guard null in /work/a/src/a.js:42', 'Guard null in /work/b/src/a.js:77'])
  assert.deepEqual(out[0].mentions.map((m) => m.scope), [['/work/a/src/a.js'], ['/work/b/src/a.js']])
  for (const [x, y] of [['see line 10', 'see line 99'], ['foo.js#L3', 'foo.js#L8'], ['foo.js:1:2', 'foo.js:30:4']]) {
    assert.equal(cases.causeKey({ scope: ['*'], rule: x }), cases.causeKey({ scope: ['*'], rule: y }), `${x} / ${y}`)
  }
})

test('R4: two different defects with the same file, review and finding number are two cases', () => {
  const one = finding(1, { rule: 'Missing null guard on config lookup' })
  const two = finding(2, { rule: 'Unclosed handle when the parse fails', evidence: one.evidence })
  assert.notEqual(cases.causeKey(one), cases.causeKey(two))
  assert.equal(cases.groupCases([one, two], []).length, 2)
})

test('R5: a merge and a split survive a second pass', () => {
  const p1 = finding(1, { rule: 'Missing null guard on config lookup' })
  const p2 = finding(2, { rule: 'The config lookup has no null check' })
  assert.equal(cases.groupCases([p1, p2], []).length, 2)
  const keys = [cases.causeKey(p1), cases.causeKey(p2)]
  const merged = [{ at: '2026-12-14T11:00:00.000Z', event: 'merge', keys }]
  const first = cases.groupCases([p1, p2], merged)
  assert.equal(first.length, 1)
  assert.deepEqual(cases.groupCases([p1, p2], merged).map((c) => c.id), first.map((c) => c.id))
  const split = [...merged, { at: '2026-12-14T12:00:00.000Z', event: 'split', finding: p2.id }]
  assert.equal(cases.groupCases([p1, p2], split).length, 2)
})

test('R4 R5: jobOf reads only run, or task with session; attempts, reviews and findings never make a job', () => {
  assert.equal(cases.jobOf(['run:run-a', 'task:task-1', 'review:2']), 'run:run-a')
  assert.equal(cases.jobOf(['task:t-1', 'session:s-1', 'attempt:3']), 'task:t-1@s-1')
  assert.equal(cases.jobOf(['task:t-1', 'attempt:3']), null)
  assert.equal(cases.jobOf(['review:1', 'finding:2', 'fate:discarded']), null)
  assert.equal(cases.jobOf([]), null)
  assert.equal(cases.swarmJob('run-a'), 'run:run-a')
  assert.equal(cases.delegateJob('s-1', 't-1'), 'task:t-1@s-1')
})

test('R7 R8 R9: the state of a case: the latest link wins, closing is separate from the rule', () => {
  const id = 'cas-00000001'
  const events = [
    { at: '2026-12-14T10:00:00.000Z', event: 'link', case: id, issue: 11 },
    { at: '2026-12-14T11:00:00.000Z', event: 'kept', case: id, keys: ['aaaaaaaa'], lesson: 'les-1' },
    { at: '2026-12-14T12:00:00.000Z', event: 'link', case: id, issue: 96 },
  ]
  assert.deepEqual(cases.caseState(events, id), { id, rule: 'les-1', incident: 'open', issue: 96 })
  const closed = [...events, { at: '2026-12-14T13:00:00.000Z', event: 'close', case: id, as: 'corrected' }]
  assert.deepEqual(cases.caseState(closed, id), { id, rule: 'les-1', incident: 'corrected', issue: 96 })
  assert.equal(cases.caseState([], id, [{ issue: 55 }]).issue, 55)
  assert.equal(cases.caseState([], id).issue, null)
})

test('R7: parseIssue takes an integer or an issue URL and nothing else, with no network', () => {
  assert.equal(cases.parseIssue('96'), 96)
  assert.equal(cases.parseIssue('https://github.com/o/r/issues/97'), 97)
  for (const bad of ['', 'abc', '0', '-3', '1.5', 'https://example.com/pull/4']) assert.throws(() => cases.parseIssue(bad), undefined, bad)
})

test('R19: the case and archive stores add one line per call and skip a malformed line', (t) => {
  const root = tempDir(t)
  cases.appendCaseEvent(root, { event: 'merge', keys: ['a', 'b'] })
  cases.appendCaseEvent(root, { event: 'link', case: 'cas-00000001', issue: 5 })
  fs.appendFileSync(cases.casesPath(root), 'not json\n')
  cases.appendCaseEvent(root, { event: 'close', case: 'cas-00000001', as: 'dismissed' })
  assert.deepEqual(cases.readCaseEvents(root).map((e) => e.event), ['merge', 'link', 'close'])
  assert.ok(cases.readCaseEvents(root).every((e) => typeof e.at === 'string'))
  cases.appendArchive(root, { event: 'archive', kind: 'finding', id: 'pen-00000001', reason: 'dropped', before: [{ rule: 'x' }] })
  assert.equal(cases.readArchive(root).length, 1)
  assert.equal(cases.readArchive(tempDir(t)).length, 0)
})
```

**Acceptance:**
- `node --test tests/lessons-cases.test.js` passes.
- `lessons.js` header says `// Family: lessons.` and `docs/reference/components.md` declares the family `lessons` with orchestrator `lessons.js`; the whole suite stays green (the header and family checks of `tests/guards-helpers.js` pass).
- Nothing in `lessons-cases.js` runs a process, reads the network or reads a conversation.

### Task 2: Delivery store and the recurrence evaluation

**Aether:**
- Area: lessons
- Owns: `plugins/aether/lib/lessons-delivery.js`, `tests/lessons-delivery.test.js`, `docs/reference/components.md`
- Depends on: Task 1 — `jobOf` and `causeKey` define the job of a mention and the cause that links it to a rule, and the `lessons` family row is created there
- Serves: R13, R14, R15, R16, R19

**Interfaces:**

`plugins/aether/lib/lessons-delivery.js` (new, header ends `// Family: lessons.`; add `lessons-delivery.js` to the Members cell of the `lessons` row in `docs/reference/components.md`).

```text
deliveryPath(mainRoot) -> string              // <mainRoot>/.aether/lessons-delivery.jsonl
recordDelivery(mainRoot, lines: object[]) -> void   // one fs.appendFileSync of one JSON line per element, adding `at` when missing
readDeliveries(mainRoot) -> object[]          // skips malformed lines
recurrences(deliveries, mentions, rules, { links = [], roots = [] } = {}) -> { flagged, omitted, noEvidence }
```

`mentions` are pending findings (`{ id, at, scope, rule, cause, evidence, … }`), `rules` are ledger rows (`{ id, scope, rule, … }`), `links` are the `rule` events of the case file (`{ case, keys, lesson }`). A mention is tied to a rule when `causeKey(mention, {roots})` equals `causeKey(rule, {roots})`, or when a link whose `lesson` is the rule's id has that key in its `keys`. The job of a mention is `jobOf(mention.evidence)`; its task is the `task:` item of its evidence, or none. For each (mention, rule) pair, the first delivery line (earliest `at`) of each (lesson, job, task) is the one that counts, so retries never change the signal. The pair is `delivered` when such a `delivered` line exists for that rule and the same job and task (the same job and any task when the mention has no `task:`) with `at` earlier than the mention's `at`; `omitted` when there are only earlier `omitted` lines; `noEvidence` otherwise (no line, a line later than the mention, or an unknown job). Rows are `{ lesson, mention, job, task }`; `flagged` holds the `delivered` pairs, `omitted` the omitted ones and `noEvidence` the rest (its rows may have `job: null`).

**Tests (write first):** `tests/lessons-delivery.test.js`

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { tempDir } = require('./helpers.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')

const RULE = { id: 'les-aaaaaaaa', scope: ['src/a.js'], rule: 'Check null before use' }
const mention = (over = {}) => ({
  id: 'pen-00000001',
  at: '2026-12-14T12:00:00.000Z',
  scope: ['src/a.js'],
  rule: 'Check null before use',
  cause: 'review-ruling',
  evidence: ['run:run-a', 'task:task-1', 'review:2'],
  harness: 'claude',
  ...over,
})
const line = (over = {}) => ({ at: '2026-12-14T10:00:00.000Z', job: 'run:run-a', task: 'task-1', lesson: RULE.id, state: 'delivered', via: 'swarm', ...over })

test('R13 R16: delivered, omitted and without evidence are three different states', () => {
  const out = delivery.recurrences([line()], [mention()], [RULE])
  assert.equal(out.flagged.length, 1)
  assert.deepEqual(out.flagged[0], { lesson: RULE.id, mention: 'pen-00000001', job: 'run:run-a', task: 'task-1' })
  const omitted = delivery.recurrences([line({ state: 'omitted' })], [mention()], [RULE])
  assert.equal(omitted.omitted.length, 1)
  assert.equal(omitted.flagged.length, 0)
  const none = delivery.recurrences([], [mention()], [RULE])
  assert.equal(none.noEvidence.length, 1)
  assert.equal(none.flagged.length + none.omitted.length, 0)
})

test('R14: an eligible rule or a compiled plan that left no delivery line does not count', () => {
  const out = delivery.recurrences([], [mention(), mention({ id: 'pen-00000002', evidence: ['task:t-9', 'session:s-1'] })], [RULE])
  assert.equal(out.flagged.length, 0)
  assert.equal(out.noEvidence.length, 2)
})

test('R15 S14: a delivery dated after the observation does not flag; one before does', () => {
  const later = delivery.recurrences([line({ at: '2026-12-14T13:00:00.000Z' })], [mention()], [RULE])
  assert.equal(later.flagged.length, 0)
  assert.equal(later.noEvidence.length, 1)
  assert.equal(delivery.recurrences([line({ at: '2026-12-14T11:59:59.000Z' })], [mention()], [RULE]).flagged.length, 1)
})

test('R15: retries do not change the signal: the first delivery of a rule to a job and task is the one that counts', () => {
  const retries = [line({ at: '2026-12-14T11:00:00.000Z' }), line({ at: '2026-12-14T12:30:00.000Z' }), line({ at: '2026-12-14T13:00:00.000Z', state: 'omitted' })]
  assert.equal(delivery.recurrences(retries, [mention()], [RULE]).flagged.length, 1)
  const late = [line({ at: '2026-12-14T12:30:00.000Z' }), line({ at: '2026-12-14T11:00:00.000Z', state: 'omitted' })]
  const out = delivery.recurrences(late, [mention()], [RULE])
  assert.equal(out.flagged.length, 0, 'the earliest line is omitted, so it is not a delivery')
  assert.equal(out.omitted.length, 1)
})

test('R16: another job, another task and an unknown job are not evaluable', () => {
  const other = delivery.recurrences([line({ job: 'run:run-b' })], [mention()], [RULE])
  assert.equal(other.noEvidence.length, 1)
  const sameJobOtherTask = delivery.recurrences([line({ task: 'task-2' })], [mention()], [RULE])
  assert.equal(sameJobOtherTask.noEvidence.length, 1)
  const unknown = delivery.recurrences([line()], [mention({ evidence: ['task:task-1', 'review:1'] })], [RULE])
  assert.equal(unknown.noEvidence.length, 1)
  assert.equal(unknown.noEvidence[0].job, null)
})

test('a mention without task: matches any task of its run', () => {
  const out = delivery.recurrences([line({ task: 'task-3' })], [mention({ evidence: ['run:run-a', 'review:final'] })], [RULE])
  assert.equal(out.flagged.length, 1)
})

test('a rewritten rule is tied to its mentions by a rule event, not only by its own text', () => {
  const reworded = { id: 'les-bbbbbbbb', scope: ['src/a.js'], rule: 'Always guard the config lookup' }
  const m = mention({ rule: 'Missing null guard on config lookup' })
  const key = require('../plugins/aether/lib/lessons-cases.js').causeKey(m)
  const d = [line({ lesson: reworded.id })]
  assert.equal(delivery.recurrences(d, [m], [reworded]).flagged.length, 0)
  const linked = delivery.recurrences(d, [m], [reworded], { links: [{ event: 'rule', case: 'cas-00000001', keys: [key], lesson: reworded.id }] })
  assert.equal(linked.flagged.length, 1)
})

test('R19: recordDelivery adds one line per element and readDeliveries skips a bad line', (t) => {
  const root = tempDir(t)
  delivery.recordDelivery(root, [line(), line({ lesson: 'les-cccccccc', state: 'omitted' })])
  require('node:fs').appendFileSync(delivery.deliveryPath(root), '{bad\n')
  delivery.recordDelivery(root, [line({ task: 'task-2' })])
  assert.equal(delivery.readDeliveries(root).length, 3)
  assert.ok(delivery.readDeliveries(root).every((l) => typeof l.at === 'string'))
})
```

**Acceptance:**
- `node --test tests/lessons-delivery.test.js` passes; the module is a member of the `lessons` family in `docs/reference/components.md` and the header check passes.
- `recurrences` is pure: it reads no file and writes none.

### Task 3: Case preview, `ingest --keep|--drop`, `case` verbs, issue capture and the notice by cases

**Aether:**
- Review: xhigh — a wrong `--keep` or `--drop` or a lost concurrent line would destroy or never store the owner's project memory
- Area: lessons
- Owns: `plugins/aether/lib/lessons.js`, `plugins/aether/bin/aether-lessons`, `tests/lessons.test.js`, `tests/session-start.test.js`
- Depends on: Task 1 — it groups with `groupCases`, stores events with `appendCaseEvent` and archives with `appendArchive`
- Serves: R1, R2, R5, R6, R7, R8, R9, R17, R18, R19, R22, R23

**Interfaces:**

In `lessons.js` (`require('./lessons-cases.js')` at the top):

- `pendingFindings(mainRoot)` and `pending` keep their keys and ids; internally each finding also carries `issue` when the pending line has one; `pending` does not print it.
- `capturePending(mainRoot, { rule, scope, cause, evidence, harness, issue }, opts)`: `issue` is an optional positive integer written to the pending line only when it is one.
- `ingestPending(mainRoot, { from, now, ledgerRoot, keep, drop, afterRename })` keeps its name and options; its result keeps `ingested, created, updated, dropped, remaining, lessons` and adds `cases`.
  - Without `--keep`/`--drop` (with or without `--from`): `recoverStale` as today, then prints `{ cases: [...] }` (`{ cases: [] }` when nothing is pending); it writes nothing to the ledger and, with `--from`, does not touch the shared list.
  - Check order for `--keep`/`--drop` (ids are `cas-` or `pen-`): usage errors exit 2 (`--from` with a flag; one id under both flags); an unknown id exits 1 naming the unknown ids, before renaming; then each `pen-` resolves to its case and a finding under `--keep` with another finding of the same case under `--drop`, or a case in both flags, exits 2 with the usage and no effect. Then the list is renamed to the private copy, as today.
  - `--keep` of a case: one `recordLesson` with the whole rule of the oldest mention, the scope of the case, its cause, the evidence of all its mentions united, the harness of the oldest, and `jobs` = the distinct known jobs of the case (Task 5 stores them; here pass `jobs` already, `recordLesson` ignores an unknown option until Task 5). With several cases the ledger is written once (a batch), not once per case. All the case's findings leave the list.
  - `--drop` of a finding removes it; of a case, all its findings.
  - What the result keys count: `ingested` counts the cases kept (one rule per case, however many findings the case held; a lone `pen-` id kept counts its whole case as one), `created` and `updated` count the rules the batch created or updated, `dropped` counts the findings dropped (dropping a case of nine counts nine), `remaining` the distinct findings left in the list.
  - Every finding that leaves the list (kept or dropped) is appended whole to the archive before the remaining ones are given back: `appendArchive(mainRoot, { event: 'archive', kind: 'finding', id: 'pen-…', reason: 'kept'|'dropped', before: [the original pending lines of that finding] })`; each kept or dropped case appends a `kept` or `dropped` event to the case file. If anything fails the private copy is given back whole, as today.
- New subcommand `case`: `case merge <id>...` (ids are `cas-`; resolves to the keys of those cases and appends one `merge` event), `case split <pen-id>`, `case link <id> --issue <number|URL>` (`parseIssue`; a bad value exits 2 with the usage), `case close <id> [--as corrected|dismissed]` (default `corrected`), `case show <id>`. They only append events; none writes the ledger or runs a process. `case show` prints `{ case: { id, rule, incident, issue, findings } }`, also for a case with no pending findings left. An unknown case id exits 1.
- `startupNotice(mainRoot, opts)` counts cases (not findings) with the same texts as today, English «N pending ruling(s) in .aether/lessons-pending.jsonl (aether-lessons pending)» and Spanish «N hallazgo(s) pendiente(s) en .aether/lessons-pending.jsonl (aether-lessons pending)», in one line.
- `USAGE`, `SUBCOMMANDS` and the header of `bin/aether-lessons` name `case`.

**Tests (write first):** add to `tests/lessons.test.js` (it already defines `cli`, `rulesOf`, `copiesOf`; add `seedNine`), and change the existing tests R23 lists.

```js
const BASE = Date.parse('2026-12-14T10:00:00Z')
function seedNine(repo, over = {}) {
  for (let k = 1; k <= 9; k++) {
    lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', cause: 'review-ruling', harness: 'claude', evidence: ['run:run-a', 'task:task-1', `review:${k}`, 'finding:1'], ...over }, { now: BASE + k * 60000 })
  }
}
const caseOf = (r, ruleText) => r.json.cases.find((c) => c.mentions.some((m) => m.rule === ruleText))

test('S1 R2: ingest with no flag previews one case with nine sources and writes nothing to the ledger', (t) => {
  const repo = makeRepo(t)
  assert.deepEqual(cli(repo.dir, ['ingest']).json, { cases: [] })
  seedNine(repo)
  const r = cli(repo.dir, ['ingest'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.cases.length, 1)
  assert.deepEqual(Object.keys(r.json.cases[0]).sort(), ['cause', 'findings', 'id', 'jobs', 'mentions', 'scope'])
  assert.equal(r.json.cases[0].mentions.length, 9)
  assert.deepEqual(r.json.cases[0].jobs, ['run:run-a'])
  assert.deepEqual(lessons.readLessons(repo.dir), [])
  assert.equal(fs.existsSync(path.join(repo.dir, '.agents', 'lessons.jsonl')), false)
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 9, 'the list is untouched')
  const again = cli(repo.dir, ['ingest'])
  assert.deepEqual(again.json.cases.map((c) => c.id), r.json.cases.map((c) => c.id), 'a second pass is stable')
})

test('S1 R23: ingest --from previews the cases of that file and leaves the shared list and the ledger alone', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const copy = path.join(tempDir(t), 'copy.jsonl')
  fs.copyFileSync(lessons.pendingPath(repo.dir), copy)
  const before = fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8')
  const r = cli(repo.dir, ['ingest', '--from', copy])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.cases.length, 1)
  assert.equal(fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8'), before)
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

test('S4 R6: a raw case with no rule from the Lead leaves the memory unchanged', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  cli(repo.dir, ['ingest'])
  assert.deepEqual(lessons.readLessons(repo.dir), [])
  assert.deepEqual(cli(repo.dir, ['ingest']).json.cases[0].findings.length, 9)
})

test('R23: --keep of a case records one rule once, with the oldest ruling whole, and archives every mention', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  const r = cli(repo.dir, ['ingest', '--keep', id])
  assert.equal(r.status, 0, r.stderr)
  const rows = lessons.readLessons(repo.dir)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].rule, 'Missing null guard on config lookup')
  assert.equal(r.json.remaining, 0)
  assert.equal(fs.existsSync(lessons.pendingPath(repo.dir)), false)
  const archived = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-archive.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(archived.filter((a) => a.kind === 'finding' && a.reason === 'kept').length, 9)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.rule, rows[0].id)
})

test('R23: --keep by pen id resolves to its case, and --drop of a case drops every finding and archives them', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', cause: 'review-ruling' }, { now: BASE + 1e6 })
  const out = cli(repo.dir, ['ingest']).json.cases
  const nine = out.find((c) => c.findings.length === 9)
  const one = out.find((c) => c.findings.length === 1)
  const r = cli(repo.dir, ['ingest', '--keep', nine.findings[3], '--drop', one.id])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.ingested, 1, 'one case kept, not nine findings')
  assert.equal(r.json.created, 1)
  assert.equal(r.json.updated, 0)
  assert.equal(r.json.dropped, 1, 'one finding dropped')
  assert.equal(lessons.readLessons(repo.dir).length, 1)
  assert.equal(r.json.remaining, 0)
  const archive = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-archive.jsonl'), 'utf8')
  assert.match(archive, /"reason":"dropped"/)
})

test('R23: an incompatible selection exits 2 with the usage and no effect; an unknown id exits 1', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const c = cli(repo.dir, ['ingest']).json.cases[0]
  const before = fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8')
  for (const args of [
    ['ingest', '--keep', c.findings[0], '--drop', c.findings[1]],
    ['ingest', '--keep', c.id, '--drop', c.id],
    ['ingest', '--keep', c.id, '--drop', c.findings[0]],
  ]) {
    const r = cli(repo.dir, args)
    assert.equal(r.status, 2, args.join(' '))
    assert.match(r.stderr, /usage: aether-lessons/)
  }
  const unknown = cli(repo.dir, ['ingest', '--keep', 'cas-deadbeef'])
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /cas-deadbeef/)
  assert.equal(fs.readFileSync(lessons.pendingPath(repo.dir), 'utf8'), before)
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

test('S3 R5: case merge joins paraphrases and case split separates them, and both survive another pass', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup' }, { now: BASE })
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'The config lookup has no null check' }, { now: BASE + 1000 })
  const two = cli(repo.dir, ['ingest']).json.cases
  assert.equal(two.length, 2)
  const m = cli(repo.dir, ['case', 'merge', two[0].id, two[1].id])
  assert.equal(m.status, 0, m.stderr)
  const merged = cli(repo.dir, ['ingest']).json.cases
  assert.equal(merged.length, 1)
  assert.deepEqual(cli(repo.dir, ['ingest']).json.cases.map((c) => c.id), merged.map((c) => c.id))
  assert.equal(cli(repo.dir, ['case', 'split', merged[0].findings[1]]).status, 0)
  assert.equal(cli(repo.dir, ['ingest']).json.cases.length, 2)
  assert.deepEqual(lessons.readLessons(repo.dir), [])
})

test('S5 R7: case link stores the issue of the Lead with no process and no network; the issue of a deferred finding is the same record', (t) => {
  const repo = makeRepo(t)
  const empty = tempDir(t, 'nopath-')
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Deferred problem', issue: 55 }, { now: BASE })
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.issue, 55)
  const linked = cli(repo.dir, ['case', 'link', id, '--issue', 'https://github.com/o/r/issues/96'], { PATH: empty })
  assert.equal(linked.status, 0, linked.stderr)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.issue, 96)
  assert.equal(cli(repo.dir, ['case', 'link', id, '--issue', '97'], { PATH: empty }).status, 0)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.issue, 97)
  const lines = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-cases.jsonl'), 'utf8').trim().split('\n')
  assert.equal(lines.length, 2, 'the earlier link stays in the append-only file')
  assert.equal(cli(repo.dir, ['case', 'link', id, '--issue', 'nope']).status, 2)
  assert.equal(lessons.pendingFindings(repo.dir)[0].issue, 55)
  assert.equal(cli(repo.dir, ['pending']).json.pending[0].issue, undefined, 'pending does not print the issue')
})

test('S6 R8 R9: closing a corrected incident keeps the rule active and the incident closed; retire and promote leave the case state alone', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  cli(repo.dir, ['ingest', '--keep', id])
  const closed = cli(repo.dir, ['case', 'close', id])
  assert.equal(closed.status, 0, closed.stderr)
  const shown = cli(repo.dir, ['case', 'show', id]).json.case
  assert.equal(shown.incident, 'corrected')
  assert.ok(shown.rule)
  assert.equal(lessons.readLessons(repo.dir)[0].status, 'active')
  cli(repo.dir, ['retire', '--id', shown.rule])
  assert.deepEqual(cli(repo.dir, ['case', 'show', id]).json.case, shown)
  assert.equal(cli(repo.dir, ['case', 'close', id, '--as', 'dismissed']).status, 0)
  assert.equal(cli(repo.dir, ['case', 'show', id]).json.case.incident, 'dismissed')
})

test('R18: the startup line counts cases, once, with the same text in both languages', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error' }, { now: BASE + 1e6 })
  const en = lessons.startupNotice(repo.dir, { spanish: false })
  const es = lessons.startupNotice(repo.dir, { spanish: true })
  assert.match(en, /2 pending ruling\(s\) in \.aether\/lessons-pending\.jsonl \(aether-lessons pending\)/)
  assert.match(es, /2 hallazgo\(s\) pendiente\(s\) en \.aether\/lessons-pending\.jsonl \(aether-lessons pending\)/)
  assert.equal(en.split('\n').length, 1)
})
```

Also change, in `tests/lessons.test.js`, exactly the existing tests that R23 lists for the flagless `ingest`: the `ingestPending` call without a flag in C3 (use `keep` of every id), «a flagless ingest keeps every finding» (rename it; its body uses only `--keep`), «after a flagless ingest that keeps everything…» (empty the list with `--keep` of every id), the two R3 tests at the 10-minute copy and the age of the copy (the recovery check goes through `--keep <id>` instead of a flagless `ingest`). Leave the other tests of the file unchanged.

**Acceptance:**
- `node --test tests/lessons.test.js tests/session-start.test.js tests/continuity-hook.test.js` passes; the tests R23 lists as unchanged (CLI of `record`, `list`, `match`, `retire`, `promote`, R3 recovery and concurrent line, R4 per-worktree ledgers, `--keep` and `--drop` by id, `pending`, the startup texts) keep passing.
- `ingest` without flags writes nothing to `.agents/lessons.jsonl` and no file in `.agents/` appears.
- The ledger is written once per `ingest`, not once per case.

### Task 4: Reversible archive and `restore`

**Aether:**
- Review: xhigh — a bad archive or restore would lose or duplicate project rules the Lead already validated
- Area: lessons
- Owns: `plugins/aether/lib/lessons.js`, `plugins/aether/bin/aether-lessons`, `tests/lessons.test.js`
- Depends on: Task 3 — it builds on the archive records `ingest` already writes and on the same file
- Serves: R17, R19, R20, R22

**Interfaces:**

- `retireLesson` and `pruneLessons` keep their effect (the row stays with `status: 'retired'` and its `retiredReason`), and before changing a row each appends `{ event: 'archive', kind: 'lesson', id: 'les-…', reason: <retiredReason: stale | dead-scope | duplicate | covered | the text the Lead gave>, before: <the whole previous row> }` to the archive with `appendArchive`. `prune --dry-run` archives nothing.
- A duplicate the Lead confirms is retired with `retire --reason duplicate`, which archives the row with that reason like any other `retire`. `recordLesson` archives nothing: a `record` of a rule that already has a row (same id, or same scope key and normalized rule) only adds its hit or its job (R10), and that is not a purge. The archive is written next to the pending list, in the main checkout (`repoPaths(ledgerRoot).mainRoot`), whatever worktree holds the ledger.
- New verb `restore --id <pen-… | les-…>`: for a `pen-` the original pending lines go back to the list (`appendPending`), without duplicating a finding whose `pen-` id is already there; for a `les-` the row returns exactly as it was (`before`) to the ledger of the worktree, replacing the row now in its place or adding it when absent; both append `{ event: 'restore', id }`. Output `{ restored: { id, kind } }`. An id with no archive entry exits 1 naming it. When an id was archived more than once, the latest `archive` entry is restored.
- `USAGE`, `SUBCOMMANDS` and the bin header name `restore`.

**Tests (write first):** add to `tests/lessons.test.js` (uses `cli`, `seedNine`, `BASE` from Task 3):

```js
const readArchive = (dir) => {
  const f = path.join(dir, '.aether', 'lessons-archive.jsonl')
  return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []
}

test('S11 R17: retire keeps its effect, archives the previous row whole and restore puts it back exactly', (t) => {
  const repo = makeRepo(t)
  const { lesson } = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Check null before use', now: BASE })
  const before = JSON.parse(JSON.stringify(lessons.readLessons(repo.dir)[0]))
  const r = cli(repo.dir, ['retire', '--id', lesson.id, '--reason', 'covered'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(lessons.readLessons(repo.dir)[0].status, 'retired')
  const [entry] = readArchive(repo.dir).filter((a) => a.kind === 'lesson')
  assert.equal(entry.id, lesson.id)
  assert.equal(entry.reason, 'covered')
  assert.deepEqual(entry.before, before)
  const back = cli(repo.dir, ['restore', '--id', lesson.id])
  assert.equal(back.status, 0, back.stderr)
  assert.deepEqual(lessons.readLessons(repo.dir)[0], before)
  assert.ok(readArchive(repo.dir).some((a) => a.event === 'restore' && a.id === lesson.id))
})

test('S11 R17: prune archives each retired row with its reason, and a dry run archives nothing', (t) => {
  const repo = makeRepo(t)
  lessons.recordLesson(repo.dir, { scope: ['src/gone.js'], rule: 'Legacy deleted file rule', now: Date.now() })
  const dry = cli(repo.dir, ['prune', '--dry-run'])
  assert.equal(dry.status, 0, dry.stderr)
  assert.equal(readArchive(repo.dir).length, 0)
  const real = cli(repo.dir, ['prune'])
  assert.equal(real.status, 0, real.stderr)
  const [entry] = readArchive(repo.dir)
  assert.equal(entry.kind, 'lesson')
  assert.equal(entry.reason, 'dead-scope')
})

test('S11 R17: a duplicate the Lead retires is archived with its reason; a repeated record is not a purge and archives nothing', (t) => {
  const repo = makeRepo(t)
  const { lesson } = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Check null before use', now: BASE })
  lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'check  null before use', now: BASE + 1000 })
  assert.equal(lessons.readLessons(repo.dir).length, 1, 'the repeated record united into the one row')
  assert.deepEqual(readArchive(repo.dir), [], 'a repeated record archives nothing')
  const before = JSON.parse(JSON.stringify(lessons.readLessons(repo.dir)[0]))
  assert.equal(cli(repo.dir, ['retire', '--id', lesson.id, '--reason', 'duplicate']).status, 0)
  const dup = readArchive(repo.dir).filter((a) => a.kind === 'lesson' && a.reason === 'duplicate')
  assert.equal(dup.length, 1)
  assert.deepEqual(dup[0].before, before)
})

test('S11 R17: a finding dropped with ingest --drop is restored whole, and a second restore does not duplicate it', (t) => {
  const repo = makeRepo(t)
  seedNine(repo)
  const c = cli(repo.dir, ['ingest']).json.cases[0]
  const mention = c.mentions[2]
  assert.equal(cli(repo.dir, ['ingest', '--drop', c.id]).status, 0)
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 0)
  const back = cli(repo.dir, ['restore', '--id', mention.id])
  assert.equal(back.status, 0, back.stderr)
  const restored = cli(repo.dir, ['pending']).json.pending
  assert.equal(restored.length, 1)
  assert.deepEqual(restored[0], { at: mention.at, cause: mention.cause, evidence: mention.evidence, harness: mention.harness, id: mention.id, rule: mention.rule, scope: mention.scope })
  cli(repo.dir, ['restore', '--id', mention.id])
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 1)
})

test('R17: restoring an id the archive does not hold exits 1 and names it', (t) => {
  const repo = makeRepo(t)
  const r = cli(repo.dir, ['restore', '--id', 'les-deadbeef'])
  assert.equal(r.status, 1)
  assert.match(r.stderr, /les-deadbeef/)
  assert.equal(cli(repo.dir, ['restore']).status, 2)
})
```

**Acceptance:**
- `node --test tests/lessons.test.js` passes, including every test left from Task 3 and the pre-existing ones for `retire` (`status: 'retired'`) and `prune` (`pruned`).
- No archive line is ever rewritten or removed.

### Task 5: Job identity in `record`, `candidates` and the promotion notice

**Aether:**
- Area: lessons
- Owns: `plugins/aether/lib/lessons.js`, `plugins/aether/bin/aether-lessons`, `tests/lessons.test.js`, `tests/session-start.test.js`
- Depends on: Task 4 — same file, and `record` already writes archives
- Serves: R10, R11, R12, R22, R23

**Interfaces:**

- `recordLesson(root, { …, jobs })`: optional `jobs: string[]`. With jobs the row stores `jobs` (the distinct ones); `hits` grows by one per new job and by nothing for a job already there (evidence and `updatedAt` still unite); a new row gets `hits = max(1, jobs.length)`. Without jobs `hits` grows one per call as today, the row keeps whatever `jobs` it had, and a row that never had jobs has none. Field order and injection order (`hits` orders `matchLessons`) are unchanged.
- CLI `record --job <id>` (repeatable) passes `jobs`; `record --case <cas-id>` appends a `rule` event `{ event: 'rule', case, keys, lesson }` to the case file, where `keys` are the keys of that case's current mentions (pending findings) and, when none remain, the `causeKey` of the recorded rule. `ingest --keep` passes the case's distinct known jobs as `jobs`.
- `candidates(mainRoot) -> { candidates, unidentified }`. It counts the distinct known jobs of each active row (`jobs.length`), not `hits`: `skill` with at least two (`SKILL_PROMOTE_HITS`) and `agents` with at least three (`AGENTS_PROMOTE_HITS`), only for active rows. `unidentified` lists, with no recommended destination, active rows with `hits` of at least two and fewer known jobs than the two needed. The CLI prints `{ candidates, unidentified }`. `startupNotice` counts only `candidates` for the promotion notice (a row in `unidentified` never counts). A single-job `--keep` leaves an active rule.

**Tests (write first):** change and add in `tests/lessons.test.js` and `tests/session-start.test.js`. Update the C4 `candidates` tests that call `record` without a job (give each positive case jobs: skill needs two distinct jobs, agents three), and the test at lines 682-698 of `tests/session-start.test.js` so its rule has enough distinct jobs, plus a variant with unidentified mentions that expects no promotion notice. Add:

```js
test('S7 R10: record --job adds one hit per distinct job; skill at two jobs, rule at three', (t) => {
  const repo = makeRepo(t)
  const rec = (job, rule = 'Check null before use') => cli(repo.dir, ['record', '--rule', rule, '--scope', 'src/a.js', '--job', job])
  assert.equal(rec('run:run-a').status, 0)
  rec('run:run-a')
  assert.equal(lessons.readLessons(repo.dir)[0].hits, 1, 'the same job again adds nothing')
  assert.deepEqual(cli(repo.dir, ['candidates']).json, { candidates: [], unidentified: [] })
  rec('task:t-1@s-1')
  let c = cli(repo.dir, ['candidates']).json
  assert.equal(c.candidates.length, 1)
  assert.equal(c.candidates[0].recommendedTarget, 'skill')
  rec('task:t-1@s-2')
  c = cli(repo.dir, ['candidates']).json
  assert.equal(c.candidates[0].recommendedTarget, 'agents')
})

test('S12 R12: an entry with no job identity stays active and is injected, but is never proposed, and is listed apart', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 3; i++) cli(repo.dir, ['record', '--rule', 'No identity rule', '--scope', 'src/a.js'])
  const row = lessons.readLessons(repo.dir)[0]
  assert.equal(row.hits, 3)
  assert.equal(row.status, 'active')
  assert.equal(lessons.matchLessons(repo.dir, { paths: ['src/a.js'] }).length, 1)
  const c = cli(repo.dir, ['candidates']).json
  assert.deepEqual(c.candidates, [])
  assert.equal(c.unidentified.length, 1)
  assert.equal(c.unidentified[0].id, row.id)
  assert.equal(c.unidentified[0].recommendedTarget, undefined, 'an unidentified entry has no recommended destination')
})

test('R10 R12: old calls without job mixed with one job do not reach two known jobs', (t) => {
  const repo = makeRepo(t)
  cli(repo.dir, ['record', '--rule', 'Mixed rule', '--scope', 'src/a.js'])
  cli(repo.dir, ['record', '--rule', 'Mixed rule', '--scope', 'src/a.js'])
  cli(repo.dir, ['record', '--rule', 'Mixed rule', '--scope', 'src/a.js', '--job', 'run:run-a'])
  const c = cli(repo.dir, ['candidates']).json
  assert.deepEqual(c.candidates, [])
  assert.equal(c.unidentified.length, 1)
})

test('S8 R11: three tasks of one run are one job; a single job keeps a validated rule and proposes nothing', (t) => {
  const repo = makeRepo(t)
  for (const task of ['task-a', 'task-b', 'task-c']) {
    lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', cause: 'swarm-fix', evidence: ['run:run-a', `task:${task}`] }, { now: BASE + task.charCodeAt(5) })
  }
  const c = cli(repo.dir, ['ingest']).json.cases
  assert.equal(c.length, 1)
  assert.deepEqual(c[0].jobs, ['run:run-a'])
  assert.equal(cli(repo.dir, ['ingest', '--keep', c[0].id]).status, 0)
  const row = lessons.readLessons(repo.dir)[0]
  assert.equal(row.status, 'active')
  assert.deepEqual(row.jobs, ['run:run-a'])
  assert.deepEqual(cli(repo.dir, ['candidates']).json.candidates, [])
})

test('S7 R11: four attempts and two reviews of one delegate task in one session are one job; two sessions are two', (t) => {
  const repo = makeRepo(t)
  const base = { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', cause: 'verdict-fix' }
  for (let a = 1; a <= 4; a++) lessons.capturePending(repo.dir, { ...base, evidence: ['task:t-1', 'session:s-1', `attempt:${a}`] }, { now: BASE + a })
  for (const k of [1, 2]) lessons.capturePending(repo.dir, { ...base, evidence: ['task:t-1', 'session:s-1', `review:${k}`] }, { now: BASE + 10 + k })
  let cs = cli(repo.dir, ['ingest']).json.cases
  assert.equal(cs.length, 1)
  assert.deepEqual(cs[0].jobs, ['task:t-1@s-1'])
  lessons.capturePending(repo.dir, { ...base, evidence: ['task:t-1', 'session:s-2', 'attempt:1'] }, { now: BASE + 99 })
  cs = cli(repo.dir, ['ingest']).json.cases
  assert.deepEqual(cs[0].jobs.sort(), ['task:t-1@s-1', 'task:t-1@s-2'])
  cli(repo.dir, ['ingest', '--keep', cs[0].id])
  assert.equal(cli(repo.dir, ['candidates']).json.candidates.length, 1)
})

test('R12: a task with no session and no run is an unknown job and is not counted', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Orphan task rule', evidence: ['task:t-9', 'attempt:1'] }, { now: BASE })
  const [one] = cli(repo.dir, ['ingest']).json.cases
  assert.deepEqual(one.jobs, [])
  cli(repo.dir, ['ingest', '--keep', one.id])
  assert.equal(lessons.readLessons(repo.dir)[0].hits, 1)
  assert.deepEqual(cli(repo.dir, ['candidates']).json.candidates, [])
})

test('R10: the startup promotion notice appears with enough jobs, in both languages, and not with mentions without a job', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 3; i++) lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'No identity rule', now: BASE + i })
  assert.doesNotMatch(lessons.startupNotice(repo.dir, { spanish: false }) || '', /ready to promote/)
  for (const j of ['run:run-a', 'run:run-b']) lessons.recordLesson(repo.dir, { scope: ['src/b.js'], rule: 'Identified rule', jobs: [j], now: BASE + 100 })
  assert.match(lessons.startupNotice(repo.dir, { spanish: false }), /1 lesson\(s\) ready to promote/)
})
```

The recommendation key of a candidate row is `recommendedTarget` (`lessons.js` `candidates` and the existing test of C4 use it); do not rename it, and a row of `unidentified` carries no `recommendedTarget`.

**Acceptance:**
- `node --test tests/lessons.test.js tests/session-start.test.js` passes with the changed tests and the new ones.
- `record` without `--job` behaves as before for `hits` and injection; `list`, `match`, `retire`, `promote` keep their output.

### Task 6: `matchLessonsDetailed` and `aether-lessons recurrences`

**Aether:**
- Area: lessons
- Owns: `plugins/aether/lib/lessons.js`, `plugins/aether/bin/aether-lessons`, `tests/lessons.test.js`
- Depends on: Task 5 — same file, and the job counts feed what a rule is
- Depends on: Task 2 — `recurrences` and the delivery store
- Serves: R13, R14, R15, R16, R22

**Interfaces:**

- `matchLessonsDetailed(root, opts) -> { selected, omitted }`: the same selection and options as `matchLessons`; `omitted` are the matching active rules that did not enter because of the maximum count or the character limit. `matchLessons` returns exactly `selected`, unchanged.
- CLI `recurrences`: reads the deliveries (`readDeliveries(mainRoot)`), the pending findings, the ledger rows (`readLessons(ledgerRoot)`) and the `rule` events of the case file, calls `recurrences(...)` of `lessons-delivery.js` and prints `{ recurrences: { flagged, omitted, noEvidence } }`. It writes nothing. `USAGE`, `SUBCOMMANDS` and the bin header name `recurrences`.

**Tests (write first):** add to `tests/lessons.test.js`:

```js
const delivery = require('../plugins/aether/lib/lessons-delivery.js')

test('R13: matchLessonsDetailed splits what entered the brief from what the limits left out; matchLessons is unchanged', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 7; i++) lessons.recordLesson(repo.dir, { scope: ['*'], rule: `Global rule number ${i}`, now: BASE + i * 1000 })
  const d = lessons.matchLessonsDetailed(repo.dir, { paths: ['src/a.js'] })
  assert.equal(d.selected.length, 5)
  assert.equal(d.omitted.length, 2)
  assert.deepEqual(lessons.matchLessons(repo.dir, { paths: ['src/a.js'] }).map((l) => l.id), d.selected.map((l) => l.id))
  const tight = lessons.matchLessonsDetailed(repo.dir, { paths: ['src/a.js'], max: 10, maxChars: 300 })
  assert.equal(tight.selected.length + tight.omitted.length, 7)
  assert.ok(lessons.lessonsSection(tight.selected).length <= 300)
})

test('S9 S10 S14 R16: recurrences flags a rule delivered before the problem returned, and keeps omitted and without evidence apart', (t) => {
  const repo = makeRepo(t)
  const a = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', now: BASE }).lesson
  const b = lessons.recordLesson(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', now: BASE }).lesson
  const c = lessons.recordLesson(repo.dir, { scope: ['src/c.js'], rule: 'Pin the cache key', now: BASE }).lesson
  const at = (ms) => new Date(BASE + ms).toISOString()
  delivery.recordDelivery(repo.dir, [
    { at: at(1000), job: 'run:run-a', task: 'task-1', lesson: a.id, state: 'delivered', via: 'swarm' },
    { at: at(1000), job: 'run:run-a', task: 'task-2', lesson: b.id, state: 'omitted', via: 'swarm' },
  ])
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', evidence: ['run:run-a', 'task:task-1'] }, { now: BASE + 5000 })
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', evidence: ['run:run-a', 'task:task-2'] }, { now: BASE + 5000 })
  lessons.capturePending(repo.dir, { scope: ['src/c.js'], rule: 'Pin the cache key', evidence: ['run:run-a', 'task:task-3'] }, { now: BASE + 5000 })
  const r = cli(repo.dir, ['recurrences'])
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(r.json.recurrences.flagged.map((x) => x.lesson), [a.id])
  assert.deepEqual(r.json.recurrences.omitted.map((x) => x.lesson), [b.id])
  assert.deepEqual(r.json.recurrences.noEvidence.map((x) => x.lesson), [c.id])
  assert.equal(fs.existsSync(path.join(repo.dir, '.aether', 'lessons-pending.jsonl')), true, 'recurrences writes nothing')
})

test('S14: an observation older than the delivery does not flag the rule', (t) => {
  const repo = makeRepo(t)
  const a = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', now: BASE }).lesson
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', evidence: ['run:run-a', 'task:task-1'] }, { now: BASE + 1000 })
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE + 9000).toISOString(), job: 'run:run-a', task: 'task-1', lesson: a.id, state: 'delivered', via: 'swarm' }])
  const r = cli(repo.dir, ['recurrences']).json.recurrences
  assert.equal(r.flagged.length, 0)
  assert.equal(r.noEvidence.length, 1)
})

test('R16: a rule rewritten by the Lead and tied with record --case is flagged by its case', (t) => {
  const repo = makeRepo(t)
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', evidence: ['run:run-a', 'task:task-1'] }, { now: BASE + 5000 })
  const id = cli(repo.dir, ['ingest']).json.cases[0].id
  const rec = cli(repo.dir, ['record', '--rule', 'Always guard the config lookup', '--scope', 'src/a.js', '--job', 'run:run-a', '--case', id])
  assert.equal(rec.status, 0, rec.stderr)
  const lesson = lessons.readLessons(repo.dir)[0]
  delivery.recordDelivery(repo.dir, [{ at: new Date(BASE + 1000).toISOString(), job: 'run:run-a', task: 'task-1', lesson: lesson.id, state: 'delivered', via: 'swarm' }])
  assert.deepEqual(cli(repo.dir, ['recurrences']).json.recurrences.flagged.map((x) => x.lesson), [lesson.id])
})
```

**Acceptance:**
- `node --test tests/lessons.test.js` passes; `matchLessons` output is byte-identical to before for every existing caller.
- `aether-lessons recurrences` writes no file.

### Task 7: Register the new `.aether/` files in the map and the tidy guard

**Aether:**
- Review: xhigh — the tidy guard decides which files of `.aether/` a cleanup may delete; a missing entry would let a tidy erase the reversible archive
- Area: state
- Owns: `plugins/aether/lib/tree-map.js`, `plugins/aether/lib/tree-clean.js`, `tests/tree-map.test.js`, `tests/tree-clean.test.js`, `tests/project-files-docs.test.js`, `tests/harness-agnostic-state.test.js`, `tests/session-start-tree.test.js`, `docs/guide/project-files-and-skills.md`, `docs/es/guias/archivos-skills-y-continuidad.md`
- Depends on: none
- Serves: R17, R19

**Interfaces:**

In `tree-map.js`: three `LAYOUT` entries next to `lessons-pending.jsonl`, with these paths (backticked in both guides' table, each with a row): `lessons-cases.jsonl` (what: `Cases of captured rulings: the Lead's merges, splits, issue links, closings and rules`; writer: `aether-lessons`; lasts `permanent`; git `never`; legacy false), `lessons-delivery.jsonl` (what: `Which rules each delegate and swarm unit was given, or left out`; writer `aether-delegate, aether-wt`; lasts `permanent`; git `never`) and `lessons-archive.jsonl` (what: `Reversible archive of settled findings and retired rules, restored with aether-lessons restore`; writer `aether-lessons`; lasts `permanent`; git `never`); the three names are added to `LAYOUT_NAMES`. In `tree-clean.js` the three paths join the `forbidden` list beside `lessons-pending.jsonl`, so `isSafeToDelete` refuses them. Add the three rows to the layout tables of both guides (the guides' wider prose about `lessons` is Task 12's). The guide rows stay in this task because `tests/project-files-docs.test.js` fails any `LAYOUT` entry that the guides do not name, so the entries and their rows must land together.

**Tests (write first):**

```js
// tests/tree-map.test.js: replace the LAYOUT_NAMES assertion (line 31) with the new sorted list
assert.deepEqual([...map.LAYOUT_NAMES].sort(), ['README.md', 'autonomy', 'broken-runs', 'continuity', 'delegates', 'exam', 'exams', 'lanes', 'lessons-archive.jsonl', 'lessons-cases.jsonl', 'lessons-delivery.jsonl', 'lessons-pending.jsonl', 'pending.jsonl', 'runs', 'seats', 'tmp', 'work', 'worktrees'])

// tests/tree-clean.test.js: add
test('R17: tidy never deletes the cases, delivery and archive files of the lessons', (t) => {
  const repo = makeRepo(t)
  const dir = path.join(repo.dir, '.aether')
  fs.mkdirSync(dir, { recursive: true })
  const old = new Date(Date.now() - 400 * 24 * 60 * 60 * 1000)
  for (const name of ['lessons-cases.jsonl', 'lessons-delivery.jsonl', 'lessons-archive.jsonl']) {
    const f = path.join(dir, name)
    fs.writeFileSync(f, '{}\n')
    fs.utimesSync(f, old, old)
    assert.equal(treeClean.isSafeToDelete(f, repo.dir), false, name)
  }
  treeClean.cleanProject(repo.dir, { now: Date.now(), dataDir: tempDir(t, 'data-') })
  for (const name of ['lessons-cases.jsonl', 'lessons-delivery.jsonl', 'lessons-archive.jsonl']) assert.equal(fs.existsSync(path.join(dir, name)), true, name)
})
```
In the test, import `makeRepo`/`tempDir` and `treeClean` the way the file already does (and use whatever export name `tree-clean.js` has for the safety check; if it does not export `isSafeToDelete`, assert only the second half).

**Acceptance:**
- `node --test tests/tree-map.test.js tests/tree-clean.test.js tests/project-files-docs.test.js tests/harness-agnostic-state.test.js tests/session-start-tree.test.js` passes; both guides name each new entry in backticks.
- No existing `LAYOUT` entry changes.

### Task 8: The `--issue` of a deferred finding reaches the capture

**Aether:**
- Area: report
- Owns: `plugins/aether/lib/report.js`, `tests/report.test.js`, `tests/wt-ladder.test.js`
- Depends on: Task 3 — `capturePending` accepts `issue` there
- Serves: R7, R11

**Interfaces:**

In `report.js` the call that captures a final-review finding passes `issue` to `capturePending(mainRoot, { …, issue })` when the `--issue` that `recordFinding` already stores in `findings.json` for that finding is a positive integer, and nothing otherwise. `wt-ladder.js` does not change: its capture already carries `run:<id>` and `task:<id>`; only its test changes.

**Tests (write first):**

```js
// tests/report.test.js
test('R7: the issue of a deferred finding reaches the pending line and the case', (t) => {
  // build a run with result.json as the C3 test of tests/lessons.test.js does, with one finding
  // recordFinding(repo.dir, runId, { finding: 1, fate: 'deferred', issue: 96 })
  // then: lessons.pendingFindings(repo.dir)[0].issue === 96, and a finding recorded with no issue has issue undefined
})

// tests/wt-ladder.test.js
test('R11: the swarm fix capture carries run and task, and its job is the run', (t) => {
  // ladderCommand(...) with verdict 'fix' and one finding, as in tests/lessons.test.js C3
  // const f = lessons.pendingFindings(repo.dir)[0]
  // assert.deepEqual(f.evidence, [`run:${runId}`, 'task:task-1'])
  // assert.equal(require('../plugins/aether/lib/lessons-cases.js').jobOf(f.evidence), `run:${runId}`)
})
```
Write both bodies in full in the test files using the fixtures the existing tests of those files already use (`report-fixtures.js` for the run with a result and a finding; the C3 pattern for the ladder); the comments above name the exact assertions.

**Acceptance:**
- `node --test tests/report.test.js tests/wt-ladder.test.js tests/report-fixed.test.js` passes.
- A finding with no `--issue` produces a pending line with no `issue` key, exactly as today.

### Task 9: The session in a delegate's `fix` evidence and the delivery lines of a delegate

**Aether:**
- Area: delegate
- Owns: `plugins/aether/lib/delegate-task.js`, `tests/delegate-lessons.test.js`
- Depends on: Task 6 — `matchLessonsDetailed` says which rules were left out
- Depends on: Task 2 — `recordDelivery` writes the lines
- Serves: R11, R13, R14, R15

**Interfaces:**

- In `delegate-task.js`, the `fix` verdict capture adds `session:<sid>` to its evidence, using the `session` that `sessionOf` already computes (the named one or the one of the task's last launch), and nothing when it is `null`: evidence becomes `['task:<id>', 'session:<sid>', 'attempt:<n>']`.
- In `begin`, right after the `launch` line is appended to the log (same `time`, same session), for a task that edits and has owned paths: one delivery line per rule of the `lessonsText` actually appended to `args.prompt` (`state: 'delivered'`) and one per omitted rule (`state: 'omitted'`), with `job = delegateJob(session, task)`, `task`, `via: 'delegate'`, written with `recordDelivery(mainRoot, lines)` where `mainRoot` is the main checkout. Matching uses `matchLessonsDetailed(ledgerRoot, { paths: brief.owns })`. If the launch is refused, or there is no session, nothing is written. The text of the prompt does not change. Note for the tests: a pending id (`pen-…`) hashes scope, rule and `at`, so captures of one defect need a different `deps.now()` each to stay separate findings.

**Tests (write first):** `tests/delegate-lessons.test.js`

The id of a pending finding is the hash of its scope, its normalized rule and its `at` (`lessons.js` `pendingId`), and the capture of a `fix` verdict takes `at` from `deps.now()`. A fixed clock would make every capture of one defect the same finding, keeping only the first evidence, so `deps.now` here advances one second on each call.

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const { tempDir, makeRepo } = require('./helpers.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const cases = require('../plugins/aether/lib/lessons-cases.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const delegateTask = require('../plugins/aether/lib/delegate-task.js')

const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }
const clock = () => { let n = 1_700_000_000_000; return () => (n += 1000) }
const deps = (t, repo) => ({ dataDir: tempDir(t, 'data-dl-'), cwd: repo.dir, now: clock(), settings: NATIVE, newId: () => 'gen', pickPair: async () => ({ pick: null, quota: [] }) })
const prompt = (task) => `AETHER-TASK: ${task}\nAETHER-OWNS: src/a.js\nAETHER-TESTS: npm test\nWork.`
const call = (session, text) => ({ ...(session ? { session } : {}), event: { subagent_type: 'general-purpose', description: 'work', prompt: text } })
const begin = (session, task, d) => delegateTask.begin(call(session, prompt(task)), d)
const fix = (task, d, over = {}) => delegateTask.verdict({ task, verdict: 'fix', findings: ['src/a.js:5: Missing null guard on config lookup'], ...over }, d)

test('R13: a delegate gets one delivered line per rule that entered its prompt, and one omitted per rule the limits left out', async (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 7; i++) lessons.recordLesson(repo.dir, { scope: ['*'], rule: `Global rule number ${i}`, now: Date.parse('2026-12-01T10:00:00Z') + i * 1000 })
  const d = deps(t, repo)
  const begun = await begin('s-1', 't-1', d)
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.filter((l) => l.state === 'delivered').length, 5)
  assert.equal(lines.filter((l) => l.state === 'omitted').length, 2)
  assert.ok(lines.every((l) => l.via === 'delegate' && l.job === 'task:t-1@s-1' && l.task === 't-1'))
  const delivered = lines.filter((l) => l.state === 'delivered').map((l) => l.lesson)
  for (const row of lessons.readLessons(repo.dir)) assert.equal(begun.args.prompt.includes(row.rule), delivered.includes(row.id))
})

test('R14: a launch with no rule to carry, a read-only launch and a launch with no session write no delivery', async (t) => {
  const repo = makeRepo(t)
  const d = deps(t, repo)
  await begin('s-1', 't-empty', d)
  assert.deepEqual(delivery.readDeliveries(repo.dir), [], 'an editing task with no rule in the ledger delivers nothing')
  lessons.recordLesson(repo.dir, { scope: ['*'], rule: 'Global rule', now: Date.parse('2026-12-01T10:00:00Z') })
  const readOnly = await delegateTask.begin(call('s-1', 'AETHER-TASK: t-read\nRead the code and answer.'), d)
  assert.ok(!(readOnly.args.prompt ?? '').includes('Global rule'), 'a read-only task gets no rules')
  assert.deepEqual(delivery.readDeliveries(repo.dir), [], 'a read-only task delivers nothing')
  await delegateTask.begin(call(undefined, prompt('t-nosession')), d)
  assert.deepEqual(delivery.readDeliveries(repo.dir), [], 'with no session there is no job to deliver to')
})

test('R15: a retry is a new launch of the same task and session; the first delivery is the one the evaluation takes', async (t) => {
  const repo = makeRepo(t)
  const rule = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate the checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  const d = deps(t, repo)
  await begin('s-1', 't-1', d)
  await fix('t-1', d, { findings: ['src/a.js:5: Validate the checksum'] })
  await begin('s-1', 't-1', d)
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.filter((l) => l.state === 'delivered').length, 2, 'the retry is a second launch with a second delivery')
  const out = delivery.recurrences(lines, lessons.pendingFindings(repo.dir), lessons.readLessons(repo.dir))
  assert.equal(out.flagged.length, 1, 'the observation came after the first delivery, and the retry does not make a second signal')
  assert.equal(out.flagged[0].lesson, rule.id)
  assert.equal(out.flagged[0].job, 'task:t-1@s-1')
  assert.equal(out.omitted.length, 0)
  assert.equal(out.noEvidence.length, 0)
})

test('S13 R11: the fix capture carries the real session: two sessions with one task name are two jobs, two attempts in one session are one', async (t) => {
  const repo = makeRepo(t)
  const d = deps(t, repo)
  await begin('s-1', 't-1', d)
  await fix('t-1', d)
  await begin('s-1', 't-1', d)
  await fix('t-1', d)
  await begin('s-2', 't-1', d)
  await fix('t-1', d, { session: 's-2' })
  const found = lessons.pendingFindings(repo.dir)
  assert.equal(found.length, 3, 'the clock advances, so each capture is its own finding')
  const jobs = found.map((f) => cases.jobOf(f.evidence))
  assert.deepEqual([...new Set(jobs)].sort(), ['task:t-1@s-1', 'task:t-1@s-2'])
  assert.equal(jobs.filter((j) => j === 'task:t-1@s-1').length, 2)
  assert.equal(jobs.filter((j) => j === 'task:t-1@s-2').length, 1)
  assert.ok(found.every((f) => f.evidence.some((e) => /^session:s-[12]$/.test(e))))
})

test('S13: a task launched with no session has an unknown job: the capture adds no session of its own', async (t) => {
  const repo = makeRepo(t)
  const d = deps(t, repo)
  await delegateTask.begin(call(undefined, prompt('t-nosession')), d)
  await fix('t-nosession', d, { findings: ['src/a.js:5: Orphan finding'] })
  const found = lessons.pendingFindings(repo.dir)
  assert.equal(found.length, 1)
  assert.deepEqual(found[0].evidence, ['task:t-nosession', 'attempt:1'])
  assert.equal(cases.jobOf(found[0].evidence), null)
})
```

**Acceptance:**
- `node --test tests/delegate-lessons.test.js tests/lessons.test.js tests/delegate-task.test.js tests/delegate-brief.test.js` passes.
- The prompt text of a launch is byte-identical to before; only the log of deliveries and the evidence change.

### Task 10: The swarm delivery manifest at compile and the delivery lines at `ensure`

**Aether:**
- Area: swarm
- Owns: `plugins/aether/lib/plan-compile.js`, `plugins/aether/lib/worktrees.js`, `tests/worktrees-ensure.test.js`, `tests/lessons-swarm-delivery.test.js`
- Depends on: Task 6 — `matchLessonsDetailed` separates the brief's rules from the omitted ones
- Depends on: Task 2 — `recordDelivery` writes the lines
- Serves: R13, R14, R15

**Interfaces:**

- `plan-compile.js`, where it renders each unit's brief from `matchLessons(repo.worktree, { paths: t.owns })`, uses `matchLessonsDetailed` (the brief text is identical) and writes `<runDir>/lessons/<task id>.json` with `{ task, delivered: [lesson ids of the brief], omitted: [lesson ids left out] }` for every unit. Writing the manifest is not a delivery: no line of `lessons-delivery.jsonl` is written at compile.
- `worktrees.js` `ensure(cwd, runId, taskId)`, once its preparation ends (both the created and the already-existing worktree), reads that manifest and appends one line per id with `recordDelivery(mainRoot, …)`: `{ job: swarmJob(runId), task: taskId, lesson, state: 'delivered'|'omitted', via: 'swarm' }`. With no manifest (a run compiled before this change) it writes nothing. The return value of `ensure` does not change.

**Tests (write first):** `tests/lessons-swarm-delivery.test.js`, plus one case in `tests/worktrees-ensure.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const { ensure } = require('../plugins/aether/lib/worktrees.js')

function seeded(t) {
  const repo = makeRepo(t)
  const a = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' }), task(2, { owns: 'src/other.js' })]))
  return { repo, args, a }
}

test('R14: compiling a plan writes a manifest but delivers nothing', (t) => {
  const { repo, args, a } = seeded(t)
  const manifest = JSON.parse(fs.readFileSync(path.join(args.runDir, 'lessons', 'task-1.json'), 'utf8'))
  assert.deepEqual(manifest, { task: 'task-1', delivered: [a.id], omitted: [] })
  assert.deepEqual(delivery.readDeliveries(repo.dir), [])
})

test('R13: ensure is where the brief reaches the unit, and there the delivery is written with the run as the job', (t) => {
  const { repo, args, a } = seeded(t)
  const before = ensure(repo.dir, args.runId, 'task-1')
  assert.equal(before.created, true)
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.length, 1)
  assert.deepEqual({ job: lines[0].job, task: lines[0].task, lesson: lines[0].lesson, state: lines[0].state, via: lines[0].via }, { job: `run:${args.runId}`, task: 'task-1', lesson: a.id, state: 'delivered', via: 'swarm' })
  ensure(repo.dir, args.runId, 'task-2')
  assert.equal(delivery.readDeliveries(repo.dir).filter((l) => l.task === 'task-2').length, 0, 'a unit with no matching rule has nothing to deliver')
})

test('R13: a rule the limits left out is written as omitted', (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 7; i++) lessons.recordLesson(repo.dir, { scope: ['*'], rule: `Global rule number ${i}`, now: Date.parse('2026-12-01T10:00:00Z') + i * 1000 })
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' })]))
  ensure(repo.dir, args.runId, 'task-1')
  const lines = delivery.readDeliveries(repo.dir)
  assert.equal(lines.filter((l) => l.state === 'delivered').length, 5)
  assert.equal(lines.filter((l) => l.state === 'omitted').length, 2)
})

test('R14: a run compiled with no manifest is without evidence, never delivered', (t) => {
  const { repo, args } = seeded(t)
  fs.rmSync(path.join(args.runDir, 'lessons'), { recursive: true, force: true })
  ensure(repo.dir, args.runId, 'task-1')
  assert.deepEqual(delivery.readDeliveries(repo.dir), [])
})

test('R15: three tasks of one run are one job, so a retry of ensure does not make a new job', (t) => {
  const { repo, args } = seeded(t)
  ensure(repo.dir, args.runId, 'task-1')
  ensure(repo.dir, args.runId, 'task-1')
  const jobs = new Set(delivery.readDeliveries(repo.dir).map((l) => l.job))
  assert.deepEqual([...jobs], [`run:${args.runId}`])
})
```
In `tests/worktrees-ensure.test.js` the existing deep-equal on the return of `ensure` must keep passing unchanged.

**Acceptance:**
- `node --test tests/lessons-swarm-delivery.test.js tests/worktrees-ensure.test.js tests/plan-compile-env.test.js tests/lessons.test.js` passes; the brief text of every unit is byte-identical to before.
- The workflow's `implementerPrompt` is not touched.

### Task 11: The continuity notice counts cases

**Aether:**
- Area: continuity
- Owns: `plugins/aether/lib/continuity-hook.js`, `tests/continuity-hook.test.js`
- Depends on: Task 3 — cases come from `groupCases` and the case file
- Serves: R18

**Interfaces:**

In `continuity-hook.js` the pending-lessons notice (`pendingLessonsNotice`) counts fresh **cases** (the cases of `ingest` previews not yet notified) and stores the case ids (`cas-…`) in `notifiedPendingLessons`; a case with a mention added after it was notified is fresh again only if it is a new case id. The reminder texts of Stop (including `aether-lessons pending`, `aether-lessons ingest --keep <id>`, `aether-lessons ingest --drop <id>`) do not change; only the number they carry does.

**Tests (write first):** in `tests/continuity-hook.test.js`, next to the existing lessons test (around lines 293-303):

```js
test('R18: nine mentions of one defect and one of another are two cases in the notice, and are told once', () => {
  // as the existing test: a workspace w with lessons.capturePending(w.repo.dir, …)
  for (let k = 1; k <= 9; k++) lessons.capturePending(w.repo.dir, { scope: ['src/a.js'], rule: 'Missing null guard on config lookup', evidence: ['run:run-a', `review:${k}`] }, { now: Date.parse('2026-12-14T10:00:00Z') + k * 1000 })
  lessons.capturePending(w.repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error' }, { now: Date.parse('2026-12-14T11:00:00Z') })
  // the Stop hook context: /\b2\b.*(ruling|hallazgo)/ and still names aether-lessons pending, ingest --keep <id> and ingest --drop <id>
  // a second Stop with no new case says nothing about lessons; a 10th mention of the same defect is not a new case
})
```
Write the body with the helpers the neighbouring test (`w`, `ctx1`) already uses.

**Acceptance:**
- `node --test tests/continuity-hook.test.js tests/continuity-notice.test.js` passes with the existing assertions on the reminder texts unchanged.

### Task 12: The documentation and the closing instruction

**Aether:**
- Area: docs
- Owns: `plugins/aether/skills/using-aether/SKILL.md`, `docs/guide/project-files-and-skills.md`, `docs/es/guias/archivos-skills-y-continuidad.md`, `docs/reference/components.md`, `tests/lessons-docs.test.js`
- Depends on: Task 6 — the verbs it documents (`case`, `restore`, `recurrences`, `record --job --case`) exist
- Depends on: Task 7 — it edits the same two guides after the layout rows are added
- Depends on: Task 11 — the notice it describes counts cases
- Serves: R6, R22

**Interfaces:**

- `docs/guide/project-files-and-skills.md` (line 101 «Capture & settle») and `docs/es/guias/archivos-skills-y-continuidad.md` (line 102 «Captura y resolución»): rewrite the paragraph, in each language, so it says: `ingest` with no flag only previews the pending findings grouped in cases and writes nothing to the ledger; `ingest --keep <id>` (a `cas-` or a `pen-` id) or `record` is what validates a rule into the project memory (one rule per case, one hit per distinct job); `--drop` archives reversibly and `restore --id` brings it back; `case merge|split|link|close|show` records the Lead's decisions, linking an existing issue without creating or checking it; `candidates` proposes a skill with two jobs and a project rule with three and lists entries with no job identity apart; `recurrences` shows rules whose problem came back after delivery and says that silence is not success. Also fix the table row of `lessons-pending.jsonl` if its wording says `--drop` discards.
- `docs/reference/components.md`: the `aether-lessons` row names `case`, `restore`, `recurrences` and the preview/validation difference, and the `lessons` family row is complete (`lessons-cases.js`, `lessons-delivery.js`, orchestrator `lessons.js`).
- `plugins/aether/skills/using-aether/SKILL.md`, the line that begins «Before the closing report, from the work's worktree, settle the captured findings» (line 166): preview the cases with `aether-lessons ingest`, decide the doubtful ones with `case merge` or `case split`, keep a reusable rule with `ingest --keep <id>` (reword with `record`), drop the rest with `--drop <id>`, link an existing issue with `case link <id> --issue <n>`, close an incident with `case close <id>`, run `aether-lessons recurrences` before the report and say that silence is not success, commit `.agents/lessons.jsonl`; keep «Promote recurring lessons (`aether-lessons candidates`, `aether-lessons promote`)». The skill is injected in parts of at most 9,800 characters: the new text must keep every part within the limit.

**Tests (write first):** `tests/lessons-docs.test.js`

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { PLUGIN } = require('./helpers.js')

const ROOT = path.join(__dirname, '..')
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8')

test('R22: both guides document the preview, the validation, the cases, restore and recurrences', () => {
  for (const [rel, words] of [
    [['docs', 'guide', 'project-files-and-skills.md'], ['ingest', '--keep', '`record`', 'case merge', 'case link', 'case close', 'restore', 'recurrences', 'preview']],
    [['docs', 'es', 'guias', 'archivos-skills-y-continuidad.md'], ['ingest', '--keep', '`record`', 'case merge', 'case link', 'case close', 'restore', 'recurrences', 'previsualiza']],
  ]) {
    const text = read(...rel)
    for (const w of words) assert.ok(text.includes(w), `${rel.join('/')} has ${w}`)
  }
})

test('R22: the closing instruction names the new verbs and says silence is not success', () => {
  const skill = read('plugins', 'aether', 'skills', 'using-aether', 'SKILL.md')
  for (const w of ['aether-lessons ingest', 'case merge', 'case link', 'case close', 'aether-lessons recurrences', 'silence is not success', 'aether-lessons candidates']) assert.ok(skill.includes(w), w)
})

test('R22: components.md names the verbs and the three members of the lessons family', () => {
  const text = read('docs', 'reference', 'components.md')
  for (const w of ['case', 'restore', 'recurrences', 'lessons-cases.js', 'lessons-delivery.js']) assert.ok(text.includes(w), w)
})
```

**Acceptance:**
- `node --test tests/lessons-docs.test.js tests/docs-facts.test.js tests/components-docs.test.js tests/project-files-docs.test.js tests/session-start-parts.test.js tests/session-start.test.js` passes; every part of the injected bootstrap stays within 9,800 characters.
- `aether-lessons` is the only `aether-<name>` code span in the new prose that is a file of `plugins/aether/bin/`; no relative link breaks.

### Task 13: The full cycle with restore, concurrency and two worktrees

**Aether:**
- Review: xhigh — it is the proof that a settle, a restore and a concurrent write lose no project memory
- Area: lessons
- Owns: `tests/lessons-cycle.test.js`
- Depends on: Task 4 — the archive and `restore`
- Depends on: Task 5 — job counts and `candidates`
- Depends on: Task 6 — `recurrences`
- Depends on: Task 9 — the real delegate capture with session
- Depends on: Task 10 — the real swarm delivery at `ensure`
- Serves: R17, R19, R20

**Interfaces:** none new: the task only adds the cycle test. Every capture the test makes needs its own `at` (a pending id hashes scope, rule and `at`): the delegate captures use a clock that advances on each call and the swarm captures a different `now` each. When the test finds a defect in earlier work, the implementer fixes nothing outside `tests/lessons-cycle.test.js` and reports the failing assertion.

**Tests (write first):** `tests/lessons-cycle.test.js`

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawn, spawnSync } = require('node:child_process')
const { PLUGIN, tempDir, makeRepo, compile } = require('./helpers.js')
const { task, plan } = require('./plan-fixtures.js')
const lessons = require('../plugins/aether/lib/lessons.js')
const cases = require('../plugins/aether/lib/lessons-cases.js')
const delivery = require('../plugins/aether/lib/lessons-delivery.js')
const delegateTask = require('../plugins/aether/lib/delegate-task.js')
const { ensure } = require('../plugins/aether/lib/worktrees.js')

const BIN = path.join(PLUGIN, 'bin', 'aether-lessons')
const BASE = Date.parse('2026-12-14T10:00:00Z')
const NATIVE = { lanes: false, harnesses: [], deadlines: { quotaMs: 1 } }

function cli(cwd, args, env = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, ...env } })
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json: r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null }
}
const linked = (t, repo, branch) => {
  const dir = tempDir(t, 'aether-linked-')
  repo.git('worktree', 'add', '-q', dir, '-b', branch)
  return dir
}
const nine = (repo, evidence = ['run:run-a', 'task:task-1'], rule = 'Missing null guard on config lookup', scope = ['src/a.js']) => {
  for (let k = 1; k <= 9; k++) lessons.capturePending(repo.dir, { scope, rule, cause: 'review-ruling', evidence: [...evidence, `review:${k}`] }, { now: BASE + k * 60000 })
}

test('C5: the whole cycle: preview, drop, restore, keep, link, close, retire, restore, and the second pass changes nothing', (t) => {
  const repo = makeRepo(t)
  nine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error', evidence: ['run:run-a'] }, { now: BASE + 1e7 })
  const first = cli(repo.dir, ['ingest']).json.cases
  assert.equal(first.length, 2)
  assert.deepEqual(cli(repo.dir, ['ingest']).json.cases, first, 'the second pass is identical')
  const small = first.find((c) => c.findings.length === 1)
  const big = first.find((c) => c.findings.length === 9)
  assert.equal(cli(repo.dir, ['ingest', '--drop', small.id]).status, 0)
  assert.equal(cli(repo.dir, ['restore', '--id', small.findings[0]]).status, 0)
  assert.equal(cli(repo.dir, ['pending']).json.pending.length, 10)
  assert.equal(cli(repo.dir, ['ingest', '--keep', big.id]).status, 0)
  const row = lessons.readLessons(repo.dir)[0]
  assert.equal(cli(repo.dir, ['case', 'link', big.id, '--issue', '96'], { PATH: tempDir(t, 'nopath-') }).status, 0)
  assert.equal(cli(repo.dir, ['case', 'close', big.id]).status, 0)
  const shown = cli(repo.dir, ['case', 'show', big.id]).json.case
  assert.deepEqual({ rule: shown.rule, incident: shown.incident, issue: shown.issue }, { rule: row.id, incident: 'corrected', issue: 96 })
  const snapshot = JSON.parse(JSON.stringify(row))
  cli(repo.dir, ['retire', '--id', row.id, '--reason', 'stale'])
  cli(repo.dir, ['restore', '--id', row.id])
  assert.deepEqual(lessons.readLessons(repo.dir)[0], snapshot)
  const archive = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-archive.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.ok(archive.some((a) => a.kind === 'finding' && a.reason === 'kept'))
  assert.ok(archive.some((a) => a.event === 'restore'))
})

test('R19: a line another session adds during --keep, --drop and a merge is not lost', (t) => {
  const repo = makeRepo(t)
  nine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error' }, { now: BASE + 1e7 })
  const [x, y] = lessons.pendingFindings(repo.dir).filter((f) => f.scope[0] === 'src/b.js' || f.evidence.includes('review:1'))
  lessons.ingestPending(repo.dir, { keep: [x.id], afterRename: () => lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Late during keep' }) })
  lessons.ingestPending(repo.dir, { drop: [y.id], afterRename: () => lessons.capturePending(repo.dir, { scope: ['*'], rule: 'Late during drop' }) })
  const rules = lessons.readPending(repo.dir).map((e) => e.rule)
  assert.ok(rules.includes('Late during keep'))
  assert.ok(rules.includes('Late during drop'))
})

test('R19: eight case links written in parallel leave eight whole lines', async (t) => {
  const repo = makeRepo(t)
  for (let i = 0; i < 8; i++) lessons.capturePending(repo.dir, { scope: [`src/f${i}.js`], rule: `Distinct defect number ${i}` }, { now: BASE + i * 1000 })
  const ids = cli(repo.dir, ['ingest']).json.cases.map((c) => c.id)
  await Promise.all(ids.map((id, i) => new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [BIN, 'case', 'link', id, '--issue', String(100 + i)], { cwd: repo.dir })
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`exit ${code}`))))
  })))
  const lines = fs.readFileSync(path.join(repo.dir, '.aether', 'lessons-cases.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(lines.length, 8)
  assert.deepEqual(lines.map((l) => l.issue).sort(), [100, 101, 102, 103, 104, 105, 106, 107])
})

test('R19: each worktree keeps its own ledger and a --keep from one does not touch the other', (t) => {
  const repo = makeRepo(t)
  const wt = linked(t, repo, 'other')
  lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Main ledger rule' })
  lessons.recordLesson(wt, { scope: ['src/a.js'], rule: 'Other ledger rule' })
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Settled from the other worktree', evidence: ['run:run-a'] }, { now: BASE })
  const id = cli(wt, ['ingest']).json.cases[0].id
  assert.equal(cli(wt, ['ingest', '--keep', id]).status, 0)
  assert.deepEqual(lessons.readLessons(repo.dir).map((l) => l.rule), ['Main ledger rule'])
  assert.deepEqual(lessons.readLessons(wt).map((l) => l.rule).sort(), ['Other ledger rule', 'Settled from the other worktree'])
})

test('C3 R11: counted from the real captures, two sessions give two jobs, three tasks of one run give one, and only two jobs propose a skill', async (t) => {
  const repo = makeRepo(t)
  // The clock advances on each call: a pending id hashes scope, rule and `at`, so a fixed clock would merge every capture into one finding.
  let tick = 1_700_000_000_000
  const deps = { dataDir: tempDir(t, 'data-cy-'), cwd: repo.dir, now: () => (tick += 1000), settings: NATIVE, newId: () => 'gen-cy', pickPair: async () => ({ pick: null, quota: [] }) }
  const begin = (session) => delegateTask.begin({ session, event: { subagent_type: 'general-purpose', description: 'w', prompt: 'AETHER-TASK: t-1\nAETHER-OWNS: src/a.js\nAETHER-TESTS: npm test\nWork.' } }, deps)
  for (const s of ['s-1', 's-1', 's-2']) {
    await begin(s)
    await delegateTask.verdict({ task: 't-1', verdict: 'fix', session: s, findings: ['src/a.js:5: Missing null guard on config lookup'] }, deps)
  }
  assert.equal(lessons.pendingFindings(repo.dir).length, 3, 'three real captures, each its own finding')
  const [c] = cli(repo.dir, ['ingest']).json.cases
  assert.equal(c.findings.length, 3)
  assert.deepEqual(c.jobs.sort(), ['task:t-1@s-1', 'task:t-1@s-2'])
  cli(repo.dir, ['ingest', '--keep', c.id])
  assert.equal(cli(repo.dir, ['candidates']).json.candidates.length, 1)
  ;['task-a', 'task-b', 'task-c'].forEach((k, i) => lessons.capturePending(repo.dir, { scope: ['src/z.js'], rule: 'Swarm defect', evidence: ['run:run-a', `task:${k}`] }, { now: BASE + i * 1000 }))
  const swarm = cli(repo.dir, ['ingest']).json.cases[0]
  assert.equal(swarm.findings.length, 3, 'three tasks, each its own finding, in one case')
  assert.deepEqual(swarm.jobs, ['run:run-a'])
  cli(repo.dir, ['ingest', '--keep', swarm.id])
  assert.equal(cli(repo.dir, ['candidates']).json.candidates.length, 1, 'one run proposes nothing new')
})

test('C4: a rule delivered to a unit and a problem that comes back after it is flagged; a plan only compiled is not', (t) => {
  const repo = makeRepo(t)
  const rule = lessons.recordLesson(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', now: Date.parse('2026-12-01T10:00:00Z') }).lesson
  repo.git('add', '.agents')
  repo.git('commit', '-q', '-m', 'add lessons')
  const args = compile(repo, plan([task(1, { owns: 'src/a.js' })]))
  lessons.capturePending(repo.dir, { scope: ['src/a.js'], rule: 'Validate alpha checksum', evidence: [`run:${args.runId}`, 'task:task-1'] }, { now: Date.now() + 60000 })
  assert.equal(cli(repo.dir, ['recurrences']).json.recurrences.flagged.length, 0, 'compiled only: not a delivery')
  ensure(repo.dir, args.runId, 'task-1')
  const r = cli(repo.dir, ['recurrences']).json.recurrences
  assert.deepEqual(r.flagged.map((x) => x.lesson), [rule.id])
})

test('R18: the startup line is one line and counts cases', (t) => {
  const repo = makeRepo(t)
  nine(repo)
  lessons.capturePending(repo.dir, { scope: ['src/b.js'], rule: 'Close the handle on error' }, { now: BASE + 1e7 })
  const line = lessons.startupNotice(repo.dir, { spanish: false })
  assert.equal(line.split('\n').length, 1)
  assert.match(line, /2 pending ruling\(s\)/)
})
```

**Acceptance:**
- `node --test tests/lessons-cycle.test.js` passes, and so does the whole `npm test`.
- The tests use synthetic data only and never read the real pending list of any checkout.
