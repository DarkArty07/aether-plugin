---
title: Delegates
description: How Aether chooses delegates, handles rejections and records the outcome of each level.
order: 7
---

# Delegates

A delegate task is bounded work that the Lead hands to one subagent. Aether chooses the model and keeps the history. Native work starts on Haiku by default. Superdelegated work starts at the first independent level. This page is how that behaves. The options that touch it (`superdelegation`, `harnesses` and `deadlines`) are in [Options](options.md#options); the rules the Lead follows are in [the delegate ladder](../../plugins/aether/skills/using-aether/SKILL.md#the-delegate-ladder) of its guide; the design is [spec 013](../../specs/013-delegate-ladder/spec.md).

## What it does

- **Only the Lead's delegate tasks.** The mod looks at the `Agent` calls of the Lead whose agent is not an `aether:*` one. The swarm starts every unit on the first rung of `config/ladder.json` and raises it by the same policy as the delegates. The design seats and the swarm's calls follow the `superdelegation` rule in [Lanes](lanes.md#lanes), and the `aether:*` agents keep their own model and effort. The Lead's own model is not touched.
- **The system holds the step.** Haiku starts the native ladder. The rule is that the Lead passes neither a model nor an effort, and what it passes is ignored; the log keeps what it asked for and that it was ignored. The exception is a task the owner placed on Sonnet or Opus in their own words: it starts on that model ([Placing a task](#placing-a-task)). Do not use `fork` for a delegate task: the `Agent` tool ignores `model` on a fork, so it would run on the Lead's model with its whole conversation. No code refuses it; it is a rule for the Lead.
- **The mod does the work.** `plugins/aether/hooks/delegate.mjs` hooks the `Agent` tool and talks to `aether-delegate`, which holds the policy. In a session that is not an Aether session it does nothing. Any failure of the mod (an exception, a bin that fails, an answer it cannot read) leaves the call as the Lead made it. When `begin` fails, a call with no model runs on `haiku` and a note tells the Lead that the task could not be registered; when `begin` times out under load, the call is denied so it does not run outside the ladder, and the Lead is asked to launch the same task again.
- **What was decided can be read.** Every attempt, check and verdict goes to a log in the plugin's data directory, and `aether-report --delegates` shows, per step, how many tasks passed, how many attempts they took, how many were approved and why the rest rose one step (see [The log](#the-log)).

## The ladder

The Pareto ladder's native steps below remain available for Claude-only work and owner placements. [Aether's configuration](../../plugins/aether/config/ladder.json) also sets independent targets for superdelegation.

| Step | Model | Effort |
|---|---|---|
| haiku-high | Haiku | `high` |
| haiku-xhigh | Haiku | `xhigh` |
| sonnet-high | Sonnet | `high` |
| opus-high | Opus | `high` |
| opus-xhigh | Opus | `xhigh` |

The native supervisor sequence is Sonnet `high` for the first two steps, Opus `high` for the third, then Opus `xhigh`. The following rules apply to new work with superdelegation.

### Independent levels in 1.1.0

With `superdelegation` enabled, new eligible delegates and swarm units use a separate requirement for each step. A step name in an old report identifies its position. Look at the actual pair and effort to see who worked.

| Level | AA target | External minimum for implementation | Claude backup before a rejection |
|---|---:|---:|---|
| 1 | 26 | 25 | Haiku 5.5 `high` |
| 2 | 36 | 35 | Sonnet 5.6 `high` |
| 3 | 46 | 45 | Sonnet 5.6 `high` |
| 4 | 54 | 53 | Sonnet 5.6 `high` |
| 5 | 61 | 60 | Opus 5.6 `high` |

A rejection that raises the task also sets a strict minimum of two points above the actual writer. For example, Hydrogen `medium` scored 36.0. After a rejection the next external minimum becomes 38.0, even though the second level alone would accept 35. A quota refusal alone leaves the level unchanged. The [swarm supervisor](lanes.md#lanes) must also be independent and reach the writer's score.

Records without the new policy continue on their original steps. A routed task keeps the policy version and a fingerprint of its measurements. Resume with that version and catalog if Aether detects a change. See [spec 069](../../specs/069-escalera-aa/spec.md).

### Local evidence

Run `aether-report --delegates --levels` to inspect the attempts. Add `--session <id>` or `--since <milliseconds since epoch>` to narrow the report. Collection happens during normal work. The report reads local records and sends nothing.

Each sample gives the level, minimum, selected pair, delivered pair, measured or estimated points, role, verdict, findings count and elapsed time. An approval reopened by the Lead uses the latest verdict. A first-attempt approval can be automatic, which is recorded separately. Interventions count explicit verdicts by the Lead. Call entries include the writer, reviews and failed calls when the local logs can identify them. `listPriceUsd` uses token counts and list prices. A missing reading gives `null`. AA's average cost per task is only a selection input. Read [the limits of these records](../../specs/069-escalera-aa/spec.md) before comparing roles.

- **A rejected attempt rises one step.** When a result is not approved, the task rises one step to the next rung on the ladder, running at that rung's effort. The next launch receives its own earlier work, the patch of an editing task or the earlier answer of a read-only one, and the Lead's findings.
- **A task rises or blocks for these causes:**
  1. a rejected attempt (`fix`) with concrete findings, or an `infeasible` verdict with a reason, rises one step (`failed` or `infeasible`); an `infeasible` verdict without a reason is refused and the step does not move;
  2. repeating the same change outside Owns or the same blocked cause twice blocks the task on the rung it is on (`blocked-outside-owns` or `blocked-same-cause`).
- **A rise hands over the earlier work.** The next step receives the patch or answer from before, the Lead's findings and the reason for the rise. The Lead may instead declare, with a reason, that the work must start from scratch (`--from-scratch`): then the next launch receives no patch and no findings, only the reason, and the log notes it.
- **After Opus xhigh there is no step.** When the fifth rung has failed, the verdict is `exhausted` and the delegate task ends. The Lead defers the task, or puts it on the owner's list, by its repetition rule. A launch of that id afterwards only answers that the task is exhausted; an id that was approved is closed the same way, and new work takes a new id.
- **A relaunch under another id is noted.** A launch with a new id whose owned files and tests match those of a task of the same session that did not end approved is written in the log as a relaunch of that task, and `aether-report --delegates` lists it.

## Placing a task

The owner can put one delegate task on Sonnet or Opus. A task can start above the first step only when the owner's own words name the model and the Lead records them. The design is [spec 021](../../specs/021-owner-model-authorization/design.md), and its decision is A99.

- **Asking.** The owner names the model in their own words, for example «redacta ese archivo de nuevo en español natural; despliega un agente que lo haga en Opus». Words such as «el más fuerte» name no model: the Lead asks which one, and records nothing until the owner does. A model with no step in the ladder is refused, naming the models with a step.
- **Recording.** The Lead runs `aether-delegate authorize --model <sonnet|opus> [--effort <low|medium|high|xhigh|max>] --quote '<their words>' (--task <id> | --scope session)`. A task scope covers only the task whose `AETHER-TASK` id matches; a session scope covers every delegate task of the session. Words about one piece of work are a task scope, and general words about the session's delegates are a session scope. An Opus record also covers asking for Sonnet; a Sonnet record does not cover Opus. The effort is the owner's only when their words name it as they name the model: a record with an effort the model does not take, or one the quote does not name, is refused and nothing is recorded.
- **What is checked.** The quote must be in the messages the owner wrote in this session's transcript, be at least 12 characters, and name the model as a whole word. The check runs again every time a record is used, because the delegates' log is not guarded by `aether-guard`: a line added by hand, with a quote the owner did not write, covers nothing. A failed check writes nothing and prints the error.
- **Launching.** The Lead passes `model` on the `Agent` call of a task that a record covers. Opus without an effort runs on rung 4 (Opus high), with `xhigh` on rung 5 (Opus xhigh); an effort that is not a step takes the first step of the model at the owner's effort. The task starts at the authorized effort when the record names one, else at the effort of its step, and its first `launch` line carries `authorized`. A record made after the task's first launch does not move it; a new id is a new task. When no record covers the call, the task starts on Haiku as usual, the model is ignored and logged, and the Lead gets a note that says so and how to record an authorization.
- **Climbing.** The task then climbs the same ladder from its step: from rung 4 it rises to rung 5, and after rung 5 it is exhausted. The Lead never raises a model on its own reason alone; declaring a task infeasible with a reason still raises it one step.
- **Where it runs.** A task the owner placed runs on Claude, at its model, for every attempt, even with `superdelegation` on. No other harness takes it, and no pair is chosen for it.
- **In the log and the report.** The `authorize` line of `delegates/log.jsonl` holds the scope, the task, the model, the effort when the owner's words name one, the quote and its time. In `aether-report --delegates`, the row of such a task carries `authorized: { model, scope }`, and the brief's Asequible line counts these tasks.
- **Limits.** The effort stays the ladder's unless the owner's own words name one (see Recording): the first launch then runs at that effort, an unjudged launch keeps it unless the ladder raises it further, and a rise returns to the ladder's effort for its step. There is no standing permission for a repository, only for a task or for a session. The swarm and the design seats do not change; this covers the Lead's delegate tasks only.

## The brief of a call

Every delegate call carries these lines in its brief:

- `AETHER-TASK: <id>`: the task's name, of letters, digits, `-` and `_`. Launch the next attempt, a rise, with the same id, and the system adds the earlier work and the findings to the brief; a new id is a new task. A call with no such line gets an id from the system, and a note to the Lead names it, because a verdict is made on an id.
- `AETHER-OWNS: <globs>` and `AETHER-TESTS: <command>`, when the task edits: the files it may touch, separated by commas, never by spaces, and the command that proves it works. A space in `AETHER-OWNS` is refused and not read. Without `AETHER-OWNS:` the task is read-only: touching any file of the checkout fails it, and so does an empty answer.
- **Generated files.** A plan declares the files its tools generate once, under `## Aether Execution` of its `tasks.md`, as `- Generated files: \`*.uid\``. A file that matches a declared pattern and sits next to an Owns entry (in the same folder, or below it when the entry has `**`) is the task's own and does not fail the check as outside its Owns. A pattern with no `/` matches the base name. The declaration is read from the feature's `tasks.md` in the repository the task runs in; a feature with none checks as before.
- `AETHER-TREE: <path>`, for a read-only task about another worktree of the repository: a delegate on another harness then reads a copy of that tree, with its uncommitted work, and not of the Lead's current checkout. A path that is not a worktree of the repository refuses the launch, and names the worktrees. The brief the reader receives replaces the line with one sentence saying its working directory already is a copy of that tree, so it reads there and nowhere else. The Lead's rules at session start do not name this line: it did not fit in the parts that are injected.
- `AETHER-SKILLS: <skills>`: at most three skills assigned to the task, comma-separated. A task with `AETHER-SKILLS:` has those skills injected into the delegate's instructions, and both `uses.jsonl` in the data directory and the delegate log's `launch` record note the skills used.

A delegate that edits and runs on Claude works with `isolation: "worktree"`, which the system puts on the call.

## Who judges

The Lead decides whether the work is good. Before it does, the checks that need no model run, and the result brings them.

- **For a task that edits:** the tests the task named, the files touched outside what the task owns — measured against the commit the work was built on (for a delegate on Claude, where its worktree stood before its own commits, falling back to the commit the launch recorded; for one on another harness, the commit its branch was built on), not the commit the launch recorded — and an empty task, one that changed nothing. Work the delegate itself committed counts.
- **For a read-only task:** that nothing in the checkout changed, where any file touched counts as outside what the task owns, and that the answer is not empty.
- **From another harness** an editing delegate also brings the tests it ran and the verdict of a review by a pair that did not write it. The Lead reads the whole diff only when the checks and the review contradict each other or are missing, as they are for a delegate on Claude, which has no review.

The checks run without a model and before the verdict, so a result that fails one of them cannot be approved. The verdict is one of three, and for a delegate that edits it only counts when it goes through `aether-delegate verdict`; a verdict given any other way does not count, and neither raises the step nor closes the task. A read-only delegate whose checks pass is closed by the system as approved when it answers, without a verdict; when its answer is wrong, `fix` or `infeasible` through `aether-delegate verdict` reopen that approval, and when a check fails on files another writer changed, `approve --ignore '<glob>'` through the same verdict still approves. An answer with no stop reason, or one other than `end_turn` or `tool_use`, stays pending for `aether-delegate verdict`. A stop reason of `tool_use` is not held: an answer that ends on a tool call is taken as an end, as with `end_turn`.

A read-only delegate can be charged with a file that another writer of the same checkout changed while it ran, such as the Writer of a design run, which the delegate did not touch. The refusal names those files and says how to continue: the Lead judges again with `--ignore '<glob>'` for each file that is not the delegate's doing (a file's own path works as the glob). Each `--ignore` leaves out the files it matches, every other changed file still fails the check, and the globs are recorded in the verdict's line of the log. `--ignore` is only for a read-only task: an editing task is checked by what it owns, so the verdict refuses it.

- `approve` closes the task. It is refused when a check failed (when an external attempt failed only on its tests or as empty, passing `--worktree` re-checks it there and decides with that run), and for an editing delegate on Claude it needs the worktree of the attempt, `--worktree`, or the checks of its result. For an editing delegate, `aether-delegate approve --task <id>` gives the verdict, merges into the current branch, and runs the task's tests.
- `fix` rises the task one step, to the next rung at that rung's effort, with the findings, each `--finding 'file:line: what is missing'`.
- `infeasible --reason <text>` declares the task out of reach of this model. Add `--from-scratch`, with a reason, to a `fix` or an `infeasible` only to throw the earlier work away.
- **A corrected Owns.** When the `AETHER-OWNS` the brief named was wrong, for example a typo or a file the work needed, `approve` takes `--owns <glob>` once for each file, with `--owns-reason <text>`; the two go together, or neither is given. With them the system measures the changed files again against the corrected Owns and runs the task's tests again: a red test refuses the approval. The task closes as approved, its `verdict` line carries `ownsFix` (the reason, the Owns it had as `from` and the corrected one as `to`), and no launch or rise follows. Without a worktree to measure, the approval is refused with `NO_WORKTREE`.

## aether-delegate

`aether-delegate` is the bin that holds the ladder. Each verb prints one JSON line. Only `approve` merges, into the current branch, and none of them pushes. The Lead uses `approve`, `verdict` and `authorize`; the mod uses the rest.

For a Claude delegate that edits, run `aether-delegate approve --task <id> --worktree <delegate-worktree>` **from the checkout that must receive the change**. The command records the verdict before attempting the merge. The simpler `verdict --verdict approve` records only the verdict.

Read the returned JSON before reporting delivery. An exit code of zero can accompany a refusal or an aborted merge.

| Result | What to check |
| --- | --- |
| `approved: false` | Read `reason` and resolve the refusal before proceeding. |
| `approved: true`, `merged: false` | The verdict stands. Inspect the integration failure in `reason` and preserve the delegate's commit for recovery. Repeating the verdict on a closed task cannot complete the merge. |
| `merged: true`, `tests: "failed"` | The merge remains in the receiving checkout. Investigate the failed test command there. |
| `merged: true`, `tests: "passed"` | Confirm that `branch` is the intended destination and that `testCommand` covered the requested behavior. A successful merge on another branch leaves the intended checkout unchanged. |

- `begin --session <id> --input <file>`: takes the `Agent` call the mod caught and says how the attempt runs: the step's model and effort, the brief with the findings and the earlier work a rise carries, the isolation of an editing task, and the external pair when there is one. It writes the `launch` entry.
- `verdict --task <id> --verdict <approve, fix or infeasible> [--reason <text>] [--finding <file[:line]: what is missing>]... [--from-scratch] [--worktree <path>] [--ignore <glob>]... [--owns <glob>]... [--owns-reason <text>]`: judges the last attempt, runs the checks before an `approve`, and says what the next launch is. `--owns` and `--owns-reason` correct the Owns of an `approve` ([A corrected Owns](#who-judges)). `--ignore` leaves out of a read-only check the files another writer of the checkout changed.
- `authorize --model <sonnet|opus> [--effort <low|medium|high|xhigh|max>] --quote <the owner's words> (--task <id> | --scope session) [--session <id>]`: records the owner's words that place a task, or the session's delegates, on a model, after checking the quote (see [Placing a task](#placing-a-task)). It writes an `authorize` line to the log and prints it, or prints an error and writes nothing.
- `start --id <id>`, `run --id <id>` and `wait --id <id> --seconds <n>`: launch an attempt that runs on another harness in a process of its own and return at once, do it, and poll for its result for up to `n` seconds (540 at most).
- `answer --session <id> --task <id> --attempt <n> (--text <text> | --input <file>) [--stop-reason <value>]`: records the end of an attempt that ran on Claude: an `answer` line with the final answer of a read-only delegate, so that the verdict can check it, or an `ended` line, with no text, for one that edits. The stop reason is the harness's: a stop reason other than `end_turn` and `tool_use` leaves the task pending `aether-delegate verdict`, and an empty or spaced value is refused and records no answer. Without `--stop-reason`, the stop reason is unknown and the task also stays pending.
- `renew --harness <agy, codex, grok or muse>`: takes a fresh quota reading and saves it where the choice of the pair reads it.

## How a delegate runs

Every delegate task, of reading or of editing, is an `Agent` call, and it shows in Claude Code as an agent at work for as long as it lasts, wherever it runs.

- **On Claude.** A task runs on Claude, using the native step or the level's eligible backup, when `superdelegation` is off, when no pair of another harness reaches the points of the step, when the call names an agent of its own (it has a `subagent_type` other than `general-purpose` or `Explore`, because another harness would not get that agent's instructions or tool limits), or when the pair fails. A task the owner placed on a model always runs on Claude, at that model ([Placing a task](#placing-a-task)). A read-only task works in the Lead's checkout, and when an attempt on Claude ends, read-only or editing, the mod records it with `aether-delegate answer`.
- **On another harness.** With `superdelegation` on and a pair that reaches the points of the step, the mod hands the call to that pair. It starts the attempt, waits for it in turns of at most 540 seconds, and gives the Lead the delegate's text as the agent's answer, without a model request for the delegate's work. The engine kills an agent whose step shows no progress for 600 seconds, so after each wait that did not end the mod yields a line, `[Aether: the delegate is still working, N min so far]`, and the agent stays alive past 10 minutes; the mod waits up to an hour. The measure is in the evidence of spec 013. It was made with a simulated delegate of 18 minutes, not with a real harness.
- **A task that edits** goes through `aether-lane delegate` (see [Delegates that edit](lanes.md#delegates-that-edit)). It runs in a unit worktree outside the Lead's checkout, with the files it owns and the tests to run, and comes back as a branch with the tests it ran and the review of another pair. It never touches the Lead's checkout, and the Lead approves, merges, and runs its tests with `aether-delegate approve`. A rise goes to the next rung, at that rung's effort, carrying its own patch and the findings; when that command finds no candidate, the attempt runs on the level's Claude backup, and climbs the same way.
- **A read-only task** runs in a disposable worktree: a copy of the tree taken at launch, with its uncommitted changes in one commit on top of the repository's history. The tree is the Lead's checkout, or the worktree the brief names with `AETHER-TREE:`. The copy never holds the files git ignores, Aether's own directories, a new `.env` file or the uncommitted edits of a tracked one; it does hold whatever is committed, the history included. If the delegate changed anything there, its answer is thrown away and the task runs on Claude. That check covers the copy only: a delegate that follows an absolute path into your checkout is not caught (see Containment in [Lanes](lanes.md#lanes)). A brief that names, in the Lead's own words, a path the copy cannot hold is not sent out: a path outside the tree, in a nested repository or another worktree under it, ignored by git, in one of Aether's directories, or a `.env` file. When the path lies in another worktree of the same repository, the launch notice tells the Lead that adding `AETHER-TREE: <that worktree>` to the brief would let it run on another harness. That task runs on Claude, which reads the real path, and the launch line of the log says `outside` and the path. Its text starts with a line that names the pair and says why Claude Code lists no tool uses or tokens for it.
- **The limits.** A read-only external delegate has 570 seconds in all and its CLI at most 360 seconds; they are in `plugins/aether/lib/delegate-limits.js`. Its brief also bounds its work: about 20 tool calls, every read and search counting, and then it answers with the best it has and says what it did not check ([issue 035](https://github.com/DarkArty07/aether-plugin/issues/54)). Cursor cannot run a delegate.

## The pair of a step

With `superdelegation` on, the pair for a step is chosen by the same function the swarm and the design seats ask (see [Lanes](lanes.md#lanes)); nothing about it changed with the ladder. The system gives it the Claude pair the step would run on, the step's model at the effort of this launch, and the function answers with the external pair that reaches the points of that pair, one point less at most. Among the pairs that do, the quota whose weekly window renews first goes first, and inside it the pair with the lowest cost per task. Speed decides nothing. What is not spent before the reset is lost. The design seats pass the author rule as an order of reserve: a pair of another family first, then the author's own family, and the native agent only last. The swarm, the final review and `aether-lane delegate` keep it as a bar. An external model takes the step only when that step's role is in the model's `roles` list in the lane table; when no external model lists the role, the native pair takes the call (`allowsRole` in `plugins/aether/lib/superdelegation.js`).

- **Agy, Codex, Grok and Muse.** A delegate may go to agy, codex, grok or muse when that harness is in the `harnesses` option. Cursor cannot. Spec 010 decided «codex y cursor por el momento no los adoptamos». The owner's words of 2026-10-29, «necesito comenzar a trabjar con codex asi como se trbaja con los demas harness», change that decision for Codex.
- **The reserve.** A group with a window under 5 % left is left out.
- **A valid reading.** A reading counts while it is within its life: 10 minutes for agy and for Codex, whose readings launch a process, and 30 minutes for the Grok log line and for Muse's observed allowance, and never past a window reset that came after the reading. A harness without a valid reading is left out of that choice. Muse's reading is the allowance its last call reported, kept in `lanes/quota/muse-observed.json`.
- **Renewing a reading.** A missing or expired reading of agy, Codex, Grok or Muse is renewed, and `begin` waits for it up to the quota limit (3 seconds by default, the `deadlines` option; 20 seconds when Muse is among the harnesses waited for, because its renewal is one minimal call of 5 to 12 seconds), but only for a harness that could serve the step: one whose every group is marked dry, or that has no pair at the points asked, is neither renewed nor waited for. The renewal is `aether-delegate renew`, that saves its reading where the choice reads it, because the lane code saves neither Grok's answer over ACP nor Muse's minimal call. Measured: Grok's takes 0.7 seconds and fits in the limit; agy's takes 5 seconds and never does, so when agy could serve the step and its reading expired, `begin` waits the whole limit and agy stays out of the choice ([issue 025](https://github.com/DarkArty07/aether-plugin/issues/35)); Muse's takes 5 to 12 seconds and lands inside its 20 seconds, or Muse stays out of that choice until the next decision.
- **A mark.** A reading with a balance does not lift the mark of a refusal, because agy's `/usage` does not show its individual limits; a mark that came from a reading is lifted when a fresh reading of its group, taken after the mark, shows every window above the reserve (decision A60). The explicit refusal of agy, "Individual quota reached", leaves a mark for 60 minutes, whatever reset the refusal says: agy's stated reset was wrong once, and a refused call costs no tokens, so the group is tried again every hour. The reset is kept in the mark as stated. The marks of delegates and of the swarm are read by both.
- **No pair reaches the points.** The delegate runs on Claude, as the step's model. A step that asks more than any external pair gives never leaves. Opus at `high` asks 51.7 and Terra max reaches it; Opus at `xhigh` asks 57 and no external pair does, so that step stays on Claude.

agy's reading is not reliable for its Gemini group: it showed 98 % while the calls were refused with "Individual quota reached", because `/usage` does not report the individual limits. The truth is the refusal, and the delegates, the swarm and the design seats all leave a mark of it ([issue 021](https://github.com/DarkArty07/aether-plugin/issues/32), decision A60).

To see the readings the choice would use and the delegates that ran, inside Claude Code, open the [`/harnesses` panel](lanes.md#the-harnesses-panel) in an Aether session: it shows each harness's quota groups with their status, and the five newest delegations of the log.

## When a pair fails

A pair that fails to serve a call is not a rejected attempt. A rejected attempt rises one step on purpose, to the next rung at that rung's effort, on top of its own work (decision A87). A pair that fails at its start, for quota or for time, is replaced and never repeated (decision A72): the task does not climb a rung, and the next pair that reaches the points takes the call.

- **An external delegate is refused at its start,** because its quota is gone and it used no tokens, or because its harness is missing or has no such model. The next candidate the choice ranked takes the call, skipping any whose quota group holds a live mark, up to three tries in all and only while the delegate's 570 seconds allow a CLI of at least 120 seconds. The answer says which pair gave it and which refused first.
- **An external delegate runs out of time.** A delegate killed at its limit is not a refusal: it had started, so no other candidate is tried and the task runs on Claude. Its pair, and only that pair, is kept out of the choice for 60 minutes, and its outcome says `timedOut`. The next delegate of that step goes to the next candidate, or to Claude at once; the same model at another effort, and the rest of its quota, stay available.
- **An external delegate fails in any other way,** including a quota that ran out during the call, a call that used tokens, or a changed file. A checkout with uncommitted changes no longer fails it: the copy carries them. The task runs on Claude, as the step's model. It runs on Claude too when every try was refused. Its final answer ends with one line naming the pair that did not deliver, why, and the Claude model and effort it ran on. When an external delegate answers `BLOCKED` or `NEEDS_CONTEXT`, the attempt ends there: no other pair and no Claude agent tries it. The Lead receives the delegate's full question and any salvaged patch path, and answers by launching the same task again with a corrected scope.
- **A quota refusal** leaves a mark, so the next choice, and the next try of the same delegate, do not use that group again for 60 minutes. The reset that the error states is shown, not held to: a provider may give a reset early, so the pair is tried again every hour (decision A75).
- **A rise keeps the pair.** The next attempt goes to the pair that did the earlier attempt, so that it finds its own work, unless that pair fails for quota, time or start; then the call is replaced as above, and the replacement receives the earlier patch when git accepts it.
- **The rescue stops the whole tree of a dead attempt.** Before the patch of a failed attempt on another harness is salvaged, the process tree of its runner is stopped. While the runner lives, its descendants are found in the process table (on Linux, from `/proc`), including those that left its process group. After it died, the processes that carry the attempt's `AETHER_LANE_CALL` mark, listed in `run/<key>.marks`, are stopped. A native Claude attempt carries no mark, so when its runner dies its children are not reached this way.
- **The mod itself fails.** An exception, a bin that fails or a plan it cannot read leaves the call as the Lead made it, and the task runs on Claude.

## The log

Every launch, result, call, verdict and authorization is a line of `<dataDir>/delegates/log.jsonl`, where `<dataDir>` is the plugin's data directory (see [Data](maintenance.md#data)). The log is shared by every session, each entry is one write under a lock, so two sessions at once do not clash, and a text value of more than 4000 characters is trimmed before it is written. Each entry carries its `time` and its `session`, and these are the kinds:

- `run-start`: each time the runner of an attempt on another harness starts (`aether-delegate start` or `run`), after that attempt's `launch` line and before its `result`, with its task, its attempt and its `run`, which is `<pid>-<time>`. Two runs of one attempt leave two such lines; the `launch` line is still one per attempt. An attempt on Claude has no runner and no `run-start` line.
- `launch`: each attempt of a task: its step, its number, how it was launched (`first`, `rise`, `unjudged` for a launch with no verdict on the last attempt, which repeats the rung, or `refused` for a task already closed), the effort, whether it edits, the files it owns, its tests, what the Lead asked for as model and effort and whether that was ignored, the commit it started from, the repository and the path to the attempt's brief file. When the owner's authorization covers the model, the line also carries `authorized: { model, scope, task, quote, quoteTime }`, and the effort when the record names one.
- `authorize`: the owner's words that place a task, or the session, on a model: the scope, the task, the model, the effort when the owner's words name one, the quote and its time. It precedes the `launch` lines it covers.
- `result`: what an attempt on another harness brought back: whether it worked, the pair, the branch and the worktree of an editing one, the patch, the answer, the checks and the review, and for an attempt that failed, its `reason`, one line of the cause (issue 240).
- `outcome`: each call to a pair, numbered by `attempt` across the task: its status, the harness, model and effort, how long it took, the tokens it used, the quota it spent, and, when it was refused or ran out of time, until when its pair is marked. A delegate that was tried on more than one pair has one entry per try.
- `verdict`: the Lead's verdict through `aether-delegate verdict`: `approved`, `fix`, `infeasible` or `exhausted`, its reason, the findings, the cause of a rise (`failed`, `infeasible` or `exhausted`) and what the next launch is, with whether it carries the earlier work or starts from scratch.
- `relaunch`: a launch with a new id that matches an earlier task that did not end approved, and the task it relaunches.
- `answer`: the final answer of a read-only delegate that ran on Claude, written by the mod through `aether-delegate answer`.
- `ended`: the end of an attempt that edits and ran on Claude, with no text, written by the mod through `aether-delegate answer`.
- `approve-refused`: an `approve` the system refused, for a check that failed or before the verdict, with its reason. The report and the spend do not count it as a verdict, and the ladder does not move for it.

Before a delegate's worktree is removed, the files it left in its `.aether/tmp/` are copied to `<dataDir>/delegates/kept/<key>-<attempt>/`, where `<key>` names the session and the task, and the `result` line carries that path as `kept`. `aether-wt remove` keeps nothing: removing a unit worktree by hand loses those files.

The files of each launch are under `<dataDir>/delegates/`: `external/<id>.json` (how an attempt on another harness runs), `briefs/`, `results/<id>.json`, `patches/` (the work of an editing attempt, which the next attempt starts from), `answers/`, `run/<id>.json` (the process of a started attempt and its log) and `in/` (the `Agent` call the mod hands to `begin`). Sessions idle for 30 days are pruned from `delegates/log.jsonl` at session start after their `outcome` and `launch` lines are archived in `spend/<id>.outcomes.jsonl`, and launch files older than 30 days are deleted too. `aether-report --spend` and `/spend` price a session from `usage/`, `lanes/`, the `outcome` lines of this log and `spend/<id>.outcomes.jsonl` (`plugins/aether/lib/spend.js`), while `aether-report --delegates` reads the retained log. They do not read an older router journal.

## Reading the log

`aether-report --delegates [--session <id>] [--since <ms>]` prints three things as JSON:

- **`delegations`:** one row per task, with when it started, its session and description, where it ran (harness, model and effort, or Claude), the step it ended on, its attempts and, when an attempt on another harness failed, why the task ran on Claude. The `aether:*` agents are not the Lead's delegates and have no row.
- **`delegations` rows of a task the owner placed** carry `authorized: { model, scope }`; no other row has that key.
- **`unverdicted`:** tasks whose latest attempt brought an `answer` or `ended`, a `result` with `ok: true`, or an `outcome` with `status: ok`, without a later verdict; each has `task`, `session`, `attempt` and `step`. The Stop hook warns from this same list once per attempt.
- **`ladder`:** per step of `config/ladder.json`, the tasks that passed through it, its attempts, how many were approved, how many rose one step and for which cause, and the tasks declared infeasible with their reason; and the relaunches, each with the task it relaunches. This is what shows, step by step, how each rung approves and where tasks rise, block or end exhausted.

The `/harnesses` panel draws the five newest rows, and `aether-report --spend` prices the delegates of a session from the log.

## What to know

- **The Lead cannot jump a step on its own.** A model it asks for is ignored, unless the owner named it in their own words and the Lead recorded that with `authorize` ([Placing a task](#placing-a-task)). The way up is one step per rejected attempt: a `fix` with findings or an `infeasible` with a reason rises one step, and the same change outside Owns or the same blocked cause repeated blocks the task on its rung instead.
- **The quota brake ends the chain.** Stopping a delegate run with `aether-lane stop` ends that task's chain process as well as its calls, and `aether-autonomy quota-brake` does the same with the chain of every delegate in flight of the run it pauses, so the Lead looks for no process by hand. A chain checks the pause before launching each pair and launches none while it is recorded; the task is left in a state from which it relaunches when the run resumes.
- **A verdict through `aether-delegate verdict` is what counts for a delegate that edits; a read-only delegate whose checks pass is closed by the system as approved when it answers.** When its answer is wrong, `fix` or `infeasible` reopen that approval, and when a check fails on files another writer changed, `approve --ignore '<glob>'` still approves. An `approve` with a failed check is refused. The Lead cannot close a task on a result that failed its own checks.
- **The numbers are a starting point.** The law data, the supervisor floor and the repeat count live in `config/ladder.json` (`law`, `supervisorFloor`, `repeatBlocked`): they are the owner's starting point, to be watched and calibrated with the report. Change them there; no code changes.
- **Where a task runs.** Aether checks the role, availability and marks on each attempt. An eligible external pair can cover a level. A native backup must reach its full target and any required gain. If no permitted backup reaches both, the task stops with the reason.
