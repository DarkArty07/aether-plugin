---
name: autonomous-runs
description: Use in Aether mode when the owner gives permission to work for hours, or when session start says an autonomous run is open. Covers the start, the diary, the ceilings, the done and honest-stop rules, resuming, and the brief.
---

# Autonomous runs

The permission that opens a run, the irreversible classes, the grant registry, the repetition rule and the opening of every brief are in the "Autonomous runs" section of the Aether mode bootstrap (`using-aether`).

**Start:**
1. In an interactive session, show the owner the run's plan in plan mode first, as "Plans" in the bootstrap says: the intent with their quotes, the criteria, the resources (hours and dollars), the route, the assumptions, what will wait for them, and the estimated cost and time: "Costo y tiempo estimados" gives one line per part — design, exam, swarm units, final reviews (one per swarm launch), delegate tasks, and the Lead's own turns — each with its source (`runs.jsonl` for units; `aether-report --spend` of earlier sessions for the Lead's own turns; `aether-report --seats` and earlier run reports for the rest), or says no history exists for that part. The proposed dollar ceiling covers the estimate; when it cannot, the plan says which scope fits the ceiling so the owner chooses. Present it with `ExitPlanMode` and wait for the owner to approve before running `aether-autonomy start`. The command checks the session transcript and refuses to open a run unless an `ExitPlanMode` approval follows any run already opened in that session. An earlier run’s approval cannot open another: present the plan again and wait for another approval. When they answer with changes, put them in the plan and present it again. In `claude -p` there is no plan dialog. Write the proposal under `.aether/autonomy/` as in "Plans", record it with `aether-autonomy propose <file>`, show the proposal and the approval line with its code, and end your turn. Only a later owner message in the same saved session approving that code allows `aether-autonomy start --proposal P-XXXXXX --quote "apruebo P-XXXXXX"`. Without a transcript, approval cannot be verified. Skip this step only when resuming an open run.
2. Write down the intent: quote the owner's words, and derive the success criteria C1 to Cn. Ask the owner only when the intent is materially ambiguous and no default can be defended.
3. For a proposal, use only the command with `--proposal` above. If the owner set ceilings before the plan in a session without a terminal, include them in the proposal. For an interactive plan, run `aether-autonomy start --quote "<the owner's permission>"`, adding `--hours N` or `--usd N` for a figure the owner wrote after approving the plan. The approved plan names its ceilings on one line labelled `Topes:` (or `Ceilings:`), with one hours figure (`N h`) and one dollar figure (`US$ N` or `USD N`), for example `- **Topes:** 10 h y US$ 300`; only that line is read, so figures elsewhere in the plan, such as the estimates, are not read. Approving a plan that names them counts as the owner's figure, so `start` opens with them; a `--hours` or `--usd` flag wins over the plan's figure. The defaults are 8 hours and US$ 50. The command checks the quote against the owner's own messages: copy at least 12 characters of a message they typed, exactly as `aether-voice` shows them; their answer to the plan dialog is not such a message.
4. If start is refused, report why and end your turn without editing, delegating or launching a swarm. A successful start prints the run's id and its diary. Fill in "Intención" with the owner's quotes and C1 to Cn, and start.

**Permission prompts.** A Claude Code permission prompt stops a run like a question: the session waits at it. A run assumes the owner started the session so that its tools do not prompt, with a permission mode or allow rules of their choice (what the swarm needs is under "Permissions" in the `aether:swarm` skill). Never turn permissions off or change the session's permission mode on your own. If this session has prompted for a tool call, write in the diary that the run will wait at the next prompt.

**The diary,** `.aether/autonomy/<run id>/diary.md`, is yours. Write it in the owner's language, and update it after every decision:
- **Intención:** the owner's quotes, and C1 to Cn.
- **Topes:** the hours and the dollars, with their source.
- **Decisiones:** `D<n>: qué se decidía · opciones · elección · fundamento (cita o Cn) · quién`.
- **Descubrimientos.**
- **Espera tu sí:** each item as in the brief's "Espera tu sí" below.
- **Propuestas:** what goes beyond the intent; it is not worked.
- **Estado:** the current step, each `/aether:design` launch and its result (who took each round is in its `rounds`), the spec and the plan, the swarm runs, and the next step.

Outside a run there is no diary: what this skill says to note in it goes in your next reply to the owner, or in the short brief. After `EnterWorktree`, Claude Code refuses `Write` to the main checkout's diary; write the diary and brief with Bash there, or enter the worktree with `cd` instead of `EnterWorktree`. Anything that must last the whole run (scripts, markers) goes in `.aether/autonomy/<id>/`, next to the diary, never in `.aether/tmp`.

**Keep going.** While a run is open, never end a turn unless something pending will wake you (a `/aether:design` workflow or a native Writer you started, a delegate task, a lane call, a swarm workflow, a background command) or the run has ended. If nothing is pending and work remains, do the next step in the same turn. An open run with nothing pending is the session waiting for the owner, which is what a run exists to avoid.

**The summary.** While the run's swarm, delegate task or other long work runs, schedule one `ScheduleWakeup` of 1800 seconds (30 minutes) whose `prompt` starts with `aether-summary:`. When it wakes you, write the owner a short summary of the run in chat, and schedule another while the work goes on. The wakeup stops when the work ends: schedule none then. It is the exception to the no-wakeup rule of `using-aether`; nothing in the system schedules it.

**A delegate waiting on its own background work does not count as pending.** When a delegate task's last notification says it stopped waiting on its own background work, nothing may ever wake you from it: the delegate may never resume. Before you end the turn, start a fallback wakeup of your own: a background command that sleeps 15 to 20 minutes. When it wakes you, check the delegate: if it has not reported, resume it with a message asking for its report, or do the step it was waiting on yourself and take its work as it stands.

**Scope.** Compare everything new with the intent. What goes beyond it goes to "Propuestas" and is not worked. Minor findings of the final review are deferred.

**Ceilings.** `aether-delegate begin`, `aether-plan compile` and `/aether:design` check the open run themselves and refuse to start new work when its `stop` is `time`, `cost` or `quota` (you need not run `aether-autonomy status` before each launch; use it only to inspect the run). A run belongs to the session that opened it. When a launch is refused or `status` reports `stop` as `time` or `cost`, start nothing new. Let what is running finish (a swarm run or a delegate task), or save it as patches, and never leave a merge half done. Then run `aether-autonomy end --outcome ceiling` and give the brief. When a launch is refused for `quota`, follow **The quota brake** below: stop what is running, run `aether-autonomy quota-brake`, wait for the reset, and leave the run open (use `aether-autonomy end --outcome ceiling|incomplete|done` for your own run's `time`/`cost` stop, and `aether-autonomy end <id> --outcome incomplete` to close an old run another session left open — never `end` without an id for another session's run). When the owner widens the ceilings in their own words during a run, run `aether-autonomy extend --hours N --usd N|unlimited --quote "<their words>"` with their quote; do not end and reopen the run.

**The quota brake.** When `status` reports `stop: "quota"`, the run is paused, not ended: never run `aether-autonomy end --outcome ceiling` for it, and start nothing new of the run. Stop every workflow, delegate task and lane call that is running at once — TaskStop for workflows and native agents, `aether-lane stop <run> [<call>]` for lane calls — without letting any of them run to the end of its work; only the atomic step already executing and the saving itself may finish. Then run `aether-autonomy quota-brake`: it ends the delegate chain of each stopped task — `aether-lane stop` does the same for the run it stops — so never hunt or end delegate processes by hand after the brake. It saves each in-flight swarm (skipping any run swept as abandoned and naming it in `skipped`), records the saved state, and pushes unmerged unit branches when `brakepush` is on and a `push` grant covers it. Note the pause, its reset and resume hours and the saved units in Estado, and end the turn: the plugin's own message wakes you after the reset, and then you read the diary, check that `status` no longer reports the quota stop, relaunch the same swarm run with `aether-plan compile <plan.md> --run <runId>` (the units already merged are not relaunched, and each saved unit continues from its branch) and go on. The brake is off only when the owner said so in words the registry verified: record them with `aether-autonomy brake-off --quote "<the owner's words>"`; silence, a plugin message or your own inference never turn it off.

**Cost.** `aether-autonomy status` reads the cost of each swarm launch of the run by itself, finished or stopped, the way `aether-report --run <runId>` gives it (`lanes.totals.run.totalUsd`): record nothing for a swarm. Record only each external seat round that /aether:design reports in "rounds", with its "lane" line: `aether-autonomy spend <usd> --source seat/<id>`; when that line says `$?`, record nothing.

A new figure for a `seat/<id>` label already recorded replaces the old one. The figure adds up every run of `aether-wt` that starts while the run is open: each swarm launch and each attempt of a delegate task on another harness, each with its lanes, the external seats you record, every native agent of the session inside its window, and the Lead's own turns over the whole run, from its start, inside and outside those windows. Each request counts once even when windows overlap. In a handover each Lead counts during its own interval. Report `usd.incomplete` with the figure when the meter is missing or a request cannot be read or priced. Treat the measured amount as provisional and keep the time ceiling in force. A delegate task on Claude counts only inside those windows: the hours ceiling is the real guard. Each swarm launch that ends with everything merged pays its own final review, so launching in batches pays one per batch.

**Done** when every criterion has its evidence in the diary (a test, an output or a file), the test command passes on the branch that holds the build, or fails only on the swarm run's baseline (a build by delegate tasks has no baseline, so its tests must pass), the exam has no failing test, and no critical or important finding stays open: from the swarm's final review, or, for a plan built by delegate tasks, from your review of their diffs. Then apply the irreversible steps that `check` covers, such as the merge to `main`, leave the rest in "Espera tu sí", run `aether-autonomy end --outcome done`, and give the brief. Stop there: no extra improvements.

**Honest stop.** When everything left waits for the owner, or every remaining line fell under the repetition rule, run `aether-autonomy end --outcome incomplete` and give the brief. Say what is missing and why.

**Resuming.** After a compaction or a restart, session start tells you when a run is open. When the session start notice says another session's run is open and it is yours from a restart, run `aether-autonomy continue <id>` before anything else (it needs no quote), then read its diary. Otherwise read its diary, run `aether-autonomy status`, and continue from "Estado". If a `/aether:design` launch was lost, launch it again as the `failed` result of the `aether:designing` skill says. When the open run is paused by the quota brake and its resume hour has not come, say so, name that hour, start nothing of the run, and end the turn: the plugin re-arms the resume after the session's first model call, and its message wakes you at that hour. When it has passed, resume as the quota-brake paragraph says.

**An unreadable run state.** When an `aether-autonomy` command fails naming a `run.json` or `grants.json` it cannot read, aether-guard refuses an edit of that file. Set that file aside with `aether-autonomy quarantine grants`, or `aether-autonomy quarantine run <id>` for a run (never with Bash: aether-guard refuses every Bash command that names `grants.json` or `run.json`, and the verb only moves a file that cannot be read, so a readable run cannot be set aside to reset its ceilings). It moves the file, or the run's folder, into `.aether/broken-runs/`. Write what you moved and why in the diary, and go on. Do not treat it as a reason to stop.

**The brief** goes to `.aether/autonomy/<run id>/brief.md`, in the owner's language, and you show it in chat:

    # Brief: <run id>
    **Resultado:** cumplida | parcial | no terminada — <el tope alcanzado, si lo hubo>
    ## Espera tu sí
    - <acción> · <clase> · <por qué> · si dices que no: <qué pasa> · se revierte: <cómo> · se ejecutará: `<comando exacto>`
    ## Supuestos
    - <supuesto> · <base> · <reversible o no>
    ## Criterios
    - C1 <criterio>: cumplido | parcial | no — <evidencia>
    ## RADAR
    - Rápido: <tiempo, reintentos y subidas de modelo, y the `times` of each `/aether:design`>
    - Autónomo: <veces que te interrumpí y por qué>
    - Delegación: <llamadas y tokens en otros harness; por grupo de cuota, el saldo al empezar y al terminar y su próximo reinicio (aether-report: lanes.run.groups.<grupo>.balance); asientos ocupados por modelos externos, de cuántas rondas>
    - Asequible: <US$, cuota usada, y el modelo y el esfuerzo de cada tarea delegada>
    - Robusto: <tests, examen, hallazgos, veredictos del Juez>
    ## Hice
    ## Decidí
    ## Descubrí
    ## Qué no verifiqué
    ## No terminé
    ## Propuestas
    ## Tiempo y costo
    - Trabajó solo <h> h de <tope> h, y te consultó <n> veces.
    - US$ <gasto> de US$ <tope>. La cifra suma cada lanzamiento del swarm y cada intento de una tarea delegada en otro harness, con sus lanes, los asientos externos y los agentes nativos que corrieron dentro de su ventana, turnos del Lead incluidos; cada petición cuenta una vez aunque las ventanas se solapen.
    - Sesión <id>: US$ <total> a precio de lista (Lead US$ <lead>, agentes US$ <agentes>). El total incluye las llamadas a otros harness (<n> llamadas, US$ <harness>) y no es la cifra del tope.

The session line of Tiempo y costo comes from `aether-report --spend --session <id de esta sesión> --line --run`, in the format of using-aether; its clause «y no es la cifra del tope» tells it from the ceiling line above it. It goes in every closing brief, whatever the Resultado.

"Hice" names the branch and the commits. "Decidí" gives each decision with its grounds, above all where you departed from the Judge. "No terminé" says what was tried and why it stopped. The owner's «sí» to an item of "Espera tu sí" authorizes that action once, and you run it; if their words are general, also record a grant; under `enforce`, record their reply as "Recording the owner's authorizations" in the bootstrap says.
