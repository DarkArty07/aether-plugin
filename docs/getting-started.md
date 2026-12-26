---
title: Getting started
description: Install Aether, start Aether mode, and learn what happens to your first request, how to let it work for hours and how to read its brief
order: 1
---

# Getting started

This guide is for someone who has just installed Aether, or is about to. At its end you will have Aether mode running, you will know what happens to your first request, and you will know how to read the brief that ends it. For the same steps one at a time, with what you see at each, read [Install and start Aether](tutorials/install-and-start.md) ([en español](es/index.md)).

## Use Aether mode

These steps cover Claude Code. For Antigravity CLI and Codex CLI, see [Hosts](guide/hosts.md) for the installers, launchers and approval steps. You can ask the Lead for the same work in plain language on all three.

Aether mode is opt-in: you install the plugin once, and you choose Aether mode each time you start a session.

### Requirements

- Claude Code 2.1.294 or later;
- Node.js 22;
- git 2.36 or later;
- for superdelegation, the CLI of each harness you turn on: `agy`, `codex`, `grok`, `cursor-agent` or `muse`.

### Install

One line installs the plugin and opens Claude Code with its setup:

```
claude plugin install aether --marketplace DarkArty07/aether-plugin && claude "/aether:setup"
```

1. Paste the line in a terminal.
2. Answer the setup's questions, then close the terminal.
3. Open a new terminal in your project's folder and type `aeth`.
4. Tell the Lead what you want.

On the days after, only step 3.

`/aether:setup` first checks, without asking, Claude Code, Node, git, Dynamic workflows and which harness CLIs you have. Then it asks two questions, sometimes one: how `aeth` handles permissions (work autonomously, the recommended answer; Claude Code's auto mode; or ask before each tool), and, only when it found harness CLIs, whether to send them work while their quota lasts (the default is no, only Claude). If the name `aeth` belongs to something that is not Aether's, it asks for another. It saves the answers, the permission mode in `aeth` itself and the harnesses as the plugin's options, puts `aeth` in a folder of your `PATH`, and ends on a screen with one line per check, the fix of each that failed, and what to type next. Run it again whenever you want to change an answer.

To install without the setup, run only the first part, `claude plugin install aether --marketplace DarkArty07/aether-plugin`, and add `--config superdelegation=true` to send everything that is not the Lead to other harnesses (`superdelegation`, off by default; see [Options](guide/options.md#options)). In a session, `/plugin install aether --marketplace DarkArty07/aether-plugin` does the same and lets you choose the scope. After either, run `/aether:setup` once, in a session started with plain `claude`, to get `aeth`.

Aether 0.8 no longer needs superpowers. If you keep it for other work, it still enters every session where it is enabled and asks for its own skills, so turn it off for an Aether session:

```
claude --agent aether:lead --effort xhigh --settings '{"enabledPlugins":{"superpowers@claude-plugins-official":false},"theme":"custom:aether:aether"}'
```

The `theme` entry gives that session the plugin's own color theme, Aether, and nothing else changes in your settings (see [Start](#start)). `aeth` passes both settings for you.

To install from a clone of this repository instead of GitHub, pass the clone's path to `--marketplace`: the plugin then loads from that folder, in place. To update, pin, roll back or uninstall it, see [Update, pin, roll back and uninstall](guide/maintenance.md#update-pin-roll-back-and-uninstall).

### Check that it worked

Inside a session, type `/aether:doctor`. It runs `aether-doctor` and shows a fixed report: a summary line, one line for each check (`✓` ok, `·` information, `!` warning, `✗` error) and, for each problem, the exact fix. It checks Claude Code, Node and git against the Requirements, the version of Aether installed, the `aeth` command and whether its folder is on your `PATH`, Dynamic workflows, the harness CLIs you have and whether the folder is a git repository. It changes nothing, and it also works in a session started with plain `claude`.

Outside a session, two more commands check the install, and neither needs a model. To try the install without touching your own Claude Code configuration, run the install above and each command below with `CLAUDE_CONFIG_DIR` pointing at the same empty folder. A command run without it reads your own configuration, and one run with another folder finds nothing installed.

In any shell, ask Claude Code which plugins are installed:

```
claude plugin list
```

`aether@aether-plugin` is listed with its version, and its `Status:` is `enabled`.

Then, in the same shell, ask which options the plugin has:

```
claude plugin configure aether@aether-plugin
```

It shows the plugin's eight options (`superdelegation`, `harnesses`, `ops`, `deadlines`, `quotabrake`, `brakepush`, `observedev` and `autoissue`), and says which you have set. An option you have not set uses its default (the table is in [Options](guide/options.md#options)); the install prints a notice that some options are not yet set, and that is expected.

### Start

`aeth` starts Aether mode in the folder you open it in. `/aether:setup` puts it in `~/.local/bin` when that is on your `PATH`; otherwise next to `claude`, when that folder is inside your home and you can write to it; otherwise in `~/.local/bin`, and then it prints the line that puts that folder on your `PATH`. `aeth -c` continues the last conversation, `aeth --resume` lets you pick an older one and `aeth -p "<task>"` runs one task. The command runs the launcher of the newest installed release each time, so a plugin update needs no second setup. Its name is `aeth` unless you name another (`/aether:setup <name>`).

The permission mode is the answer you gave in the setup. `autonomous`, the default, bypasses permissions (`bypassPermissions`), so neither the Lead nor the swarm's agents stop at a permission prompt; `auto` is Claude Code's auto mode; `ask` is the manual mode, where every tool asks. The command passes the mode to the launcher in `AETHER_PERMISSION_MODE`, and a value your shell sets wins, so `AETHER_PERMISSION_MODE=auto aeth` changes one session. The launcher starts with `--permission-mode bypassPermissions` unless `AETHER_PERMISSION_MODE` says otherwise.

With no prompts, aether-guard is the only check left on a push, a `gh pr merge` or a forced delete, so the launcher sets `AETHER_IRREVERSIBLE=enforce`: the guard refuses an irreversible command that no grant covers, instead of only recording it. A value already set in your shell is kept, so `AETHER_IRREVERSIBLE=log aether-lead` (or `AETHER_IRREVERSIBLE=log aeth`) only records them. The launcher is one `exec claude` after those defaults, with no setup of its own, so it is the same in bash, fish and zsh.

What the setup's command will and will not do:
- It never replaces a file that is not its own. When the name is already a file in that directory, or a command on your `PATH`, it writes nothing and asks for another name; `aether-first-setup --name <name>` does the same from a shell. A name is letters, digits, `.`, `_` and `-`, at most 64 characters, and not `claude`, because the launcher runs `claude` and a command of that name would call itself.
- It replaces its own command, so running it again refreshes it, and it still recognizes the command of an earlier version as its own.
- It edits no shell file. When its folder is not on your `PATH`, it prints the line to add for bash, zsh and fish, and you add it. It reads the `PATH` of the session that runs it, which may differ from your terminal's, so open a new terminal after the setup and type the command; if it is not found there, add the line. `aether-first-setup --check` says what it would do and writes nothing.

Without the short command, Aether mode is chosen per session with the long form:

```
claude --agent aether:lead --effort xhigh
```

The Lead is the agent `aether:lead`, which starts on Sonnet; the owner may switch with `/model`. `--effort xhigh` sets its effort, because a plugin cannot. The command passes it on every start, so the Lead does not depend on the settings file. It is the same in every shell, and it uses your usual Claude Code permission settings.

In a clone of this repository, `scripts/aether-lead` is the same launcher as `aeth`. Link it once under any name on your `PATH`, and the link keeps working because the script finds the launcher from its own resolved path:

```
ln -s "$PWD/scripts/aether-lead" ~/.local/bin/aether-lead
```

Then `aether-lead` does what `aeth` does, with the clone's launcher, `aether-lead --dev` starts development mode, and `aether-lead --plugin-dir <worktree>/plugins/aether` tries a development tree in place of the installed release.

To make Aether mode the default in one repository, put this in its `.claude/settings.local.json`:

```
{ "agent": "aether:lead" }
```

Plain `claude` then starts Aether mode there, and `claude --agent claude` starts normal mode. This file can hold `xhigh` as `effortLevel`, but the command of Start passes `--effort xhigh` itself, so it is the way that always starts the Lead there.

Plain `claude` stays normal mode: the plugin is dormant there. Its hooks do nothing, its usage meter records nothing, and its agents are not offered.

### The welcome line

When `aeth` opens the Lead, Claude Code shows one line, once, as the session starts: «Aether 0.30.0 · Lead ready · tell me what you want, or type /aether:help to see what I can do». The number is the installed version, and the line comes in Spanish when your locale is Spanish. `/aether:help` lists what Aether adds, by what you want to do.

### The theme

The plugin ships a color theme, Aether (`plugins/aether/themes/aether.json`): the violet of Claude Aether in place of Claude's orange, a deep indigo for the messages, and a color for each permission mode and for each of the eight subagent colors. The launcher selects it in the session's `--settings`, as does the superpowers command of Install, so it applies while that session runs and is never written to your settings files. A plain `claude` session keeps your own theme.

To have it in a repository where Aether mode is the default, add `"theme": "custom:aether:aether"` to the same `.claude/settings.local.json`. The `/theme` picker lists it as Aether, from aether; choosing it there sets it for every session of that account, which is what a session-only start avoids. The theme needs a terminal with true color. The syntax colors of code blocks and diffs are Claude Code's own and do not change with it.

## Your first request

Tell the Lead what you want. What it does with the request depends on its size, and for work that needs a design it goes in this order:

1. **It writes back its understanding.** The Lead explores the context, asks you only what the code cannot answer, and writes back what it understood, keeping what you said apart from what it assumes. It waits for your confirmation, for example «sí, es buena idea». A correction that leaves your intent as it was goes into the note; one that changes it gets a new note, written back once more. (`using-aether`, «Understanding the intent».)
2. **It asks the clarifying questions, at most five.** Before anything is written, one question at a time, and only about a choice that is hard to reverse, surprising or a real trade-off. What the intent leaves open and a default can settle, the Lead assumes and records, and does not ask. Your answers go into the intent card. (`using-aether`, «Designing» and «Assumptions instead of questions».)
3. **It tells you what is worth knowing.** Before a spec and a plan it names a better option if it sees one, the scope, and the estimated cost and time from the runs finished so far, or says there is no history yet. (`using-aether`, «The route by size and risk».)
4. **It writes the intent card.** `specs/NNN-<topic>/intent.md` holds your words as you said them, the understanding you confirmed, the criteria (what and why, each tied to a quote of yours), what is out, and your answers to the questions. Only the Lead writes the card. A small or reversible change needs no document: the Lead does it itself, or hands it to one delegate. (`using-aether`, «Designing» and «The route by size and risk».)
5. **`/aether:design` runs the design by itself.** The Lead launches this workflow with the card and has no turn until it ends. The Writer writes the spec and the Judge reviews it; the Writer then writes the plan and the tasks, `aether-plan check` passes and the Judge reviews them; last, the Examiner writes the hidden exam. A document gets at most two revisions. With `superdelegation` on, each write of a document, each review and the exam go to another harness first, and to the native agent last, and a seat that cannot answer passes the round to the native agent without the Lead; with it off, which is the default, every seat is the native agent (see [Design seats](guide/design-seats.md#design-seats) and [Lanes](guide/lanes.md#lanes)). It needs the Workflow tool (see [When something fails](#when-something-fails)).
6. **The Lead acts on one of four results.** `approved`: the paths of the spec, the plan and the tasks, each verdict of the Judge as given, the `Complexity` table and the proposals; the Lead then chooses how to build. `clarify`: questions the card did not settle, each marked `[NEEDS CLARIFICATION]`; the Lead asks you, writes your answers into the card and launches again. `dispute`: a third review that did not approve, or a `reject`, with both positions or the Judge's direction; the Lead rethinks the card or puts the dispute on your list, and never overrides the Judge. `failed`: the step and why. (`using-aether`, «Designing».)
7. **The Lead chooses how to build it, and says why.** The direct path, the Lead itself, for a very bounded change; a delegate task, one subagent, for real but bounded work and for a plan of one or two tasks, which starts on Haiku and rises to Sonnet and then to Opus only when it must (the system holds the step, and the Lead cannot skip one: see [Delegates](guide/delegates.md)); or the swarm, `/aether:run`, for a plan of three or more tasks or one with a task on Opus. (`using-aether`, «The three paths».)
8. **It stops at the plan with a short brief.** Without your permission to work for hours, the Lead stops here. The brief opens with what waits for your yes, and recommends how to build it: itself, a delegate task on a model it names, or the swarm. Your yes starts the build. (`using-aether`, «Autonomous runs» and «The execution method».)

**The brakes.** The design is held to what you asked, and the Lead does not conduct it, so its checks are in the documents:
- each criterion comes from your words, each requirement serves a criterion, and each task names the requirements it serves with a `Serves` line, which `aether-plan check` verifies;
- the plan has a gate, and a `Complexity` table that justifies anything beyond what a requirement asks, with the simpler alternative rejected;
- a choice your card does not settle and that is hard to reverse is marked `[NEEDS CLARIFICATION]` and returned to you as a question, not guessed;
- each finding of the Judge is `missing`, `extra` or `wrong`: what goes beyond your intent is a defect, as much as what is missing.

Give it permission to work for hours (see [Work for hours](#work-for-hours)), and it runs to the end, chooses the method itself, and gives you the brief.

The swarm needs:
- **a plan with Aether fields** on every task:

      **Aether:**
      - Area: backend
      - Owns: `src/api/**`, `test/api.test.js`
      - Depends on: none

- **an `## Aether Execution` section**, holding the test command and the agent budget;
- **a separate integration worktree on a feature branch.** The Lead creates it with `git worktree add <path> -b <branch>`;
- **permissions that let the agents run `git`, `aether-wt`, `aether-lane` and the tests**, and edit files under `.aether/worktrees/`, without asking each time.

How the method works from end to end is in [Methodology](methodology.md); what Aether is for is in [Purpose](purpose.md). Superdelegation, which sends a swarm's calls to the other coding plans you pay for, is in [Lanes](guide/lanes.md#lanes).

## Work for hours

Without your permission the Lead stops at the plan. With it, the Lead starts a run and works to the end of the job without asking you again. Give the permission in your own words, for example «trabaja por horas» or «no cuentes conmigo hasta acabar». That sentence also confirms your intent, so the Lead does not ask again.

What the Lead does then:
- **It loads the skill `autonomous-runs`** and follows it. A `clarify` result of the design does not stop it: the Lead takes the reversible side of each question as an assumption and puts the question in «Espera tu sí».
- **It starts a run** with `aether-autonomy start --quote "<your permission>"`. The quote is checked against your own messages in the session, and needs at least 12 of your characters.
- **It keeps to two ceilings,** 8 hours and US$ 50, unless you name others: say a number and it is used.
- **It keeps a diary** at `.aether/autonomy/<run id>/diary.md`, and updates it after every decision.
- **It keeps working** while work remains, and does not end a turn with nothing pending.
- **It stops** when the work is done, when it reaches a ceiling, or honestly, when everything left waits for your yes or repeated without progress.
- **It writes the brief** at `.aether/autonomy/<run id>/brief.md` and shows it in chat.

Irreversible actions, such as a push, a merge to `main`, a publish or a deploy, are not covered by the permission to work for hours. They wait on your list in the brief unless you authorized that class of action in general words, which the Lead records as a standing grant.

The dollar figure of a run covers the swarm, the calls on other harnesses, the external seats, and the Lead's own turns measured from the usage meter in the run's window; the time ceiling is still the real guard.

A permission prompt of Claude Code stops a run like a question: the session waits at it. Start a session meant for a run with a permission mode or allow rules that cover its tools, or with `aeth`, which by default bypasses permissions and refuses irreversible commands that no grant covers (see [Start](#start)). The plugin itself never turns permissions off.

The full contract, with the grants and the guard, is in [Autonomy](guide/autonomy.md#autonomy).

## Read the brief

The brief of a run has a fixed order. The first line under its title is the result: `**Resultado:**` with `cumplida`, `parcial` or `no terminada`, and the ceiling that was reached, if any. Then come the two sections that ask something of you, «Espera tu sí» and «Supuestos», then the criteria and the RADAR lines, and last the sections of reference. Read «Espera tu sí» first.

**«Espera tu sí»** is your list: what only you can decide, and the irreversible actions nobody authorized. Each item has the same six parts:

«acción · clase · por qué · si dices que no · cómo se revierte · el comando exacto»

Read it as: what the Lead wants to do, which class of irreversible action it is, why it is needed, what happens if you say no, how to undo it, and the exact command that will run. A failure that has a fallback, such as a lane out of quota, never reaches this list: the Lead handles it and records it.

**«Supuestos»** are what your intent did not cover and the Lead decided to assume: the assumption, its basis, and whether it can be reversed. They are ordered by how likely you are to veto them, the most likely first, so read from the top and stop when you agree with the rest.

After them come «Criterios», the criteria with their evidence, and the **RADAR** lines, one for each of Aether's five goals:
- **Rápido:** the time, the retries and the climbs to a stronger model;
- **Autónomo:** how many times the Lead interrupted you, and why;
- **Delegación:** the calls and tokens run on other harnesses, and the quota left;
- **Asequible:** the dollars, the quota used, and the model and effort of each delegated task;
- **Robusto:** the tests, the exam, the findings and the Judge's verdicts.

The brief goes on with what the Lead did (the branch and the commits), what it decided and why, what it found, **«Qué no verifiqué»** (what the Lead could not check, which is where to be skeptical), what it did not finish, proposals beyond your intent, and the time and cost. Outside a run the brief is short: the intent, the paths of the spec and the plan, the decisions, your list, the assumptions, what was not verified, and the RADAR lines that apply.

What to answer:
- **Say yes to an item** and the Lead runs that action, once. If your words are general («todos los merges a main», «siempre»), it also records a grant, so it does not ask again for that class.
- **Say no** and what the item's «si dices que no» part describes happens: the Lead goes on with what does not depend on it.
- **With `AETHER_IRREVERSIBLE=enforce`,** the guard refuses the action even after your yes until a grant covers it. The Lead records your reply as a grant for the session, runs the action, and revokes the grant. When your reply is shorter than 12 characters, the brief holds the exact command for you to run yourself.

## When something fails

Run `/aether:doctor` first. It checks what Aether needs, changes nothing and gives the exact fix of each problem it finds. The most common ones, each with its remedy, follow; the full list is in [Troubleshooting](guide/troubleshooting.md).

- **The design or the swarm does not start, and the session has no `Workflow` tool.** `/aether:design` and the swarm are dynamic workflows, and workflows are off. Turn on Dynamic workflows in `/config` and start a new session. If they are on there and the tool is still missing, run `aether-doctor`: a stored login older than your plan turns workflows off, and `claude auth login` fixes it. The Lead tells you this and does not design by hand. If you already have an approved plan, the Lead can build it task by task, each as a delegate task.
- **The session stops and waits, and nothing is running.** A permission prompt of Claude Code is waiting for you, and a run waits at it like at a question. Answer it, and start the next session with a permission mode or allow rules that cover the tools, or with `aeth` (see [Start](#start)).
- **A command was refused, or it is on your list.** With `AETHER_IRREVERSIBLE=enforce`, aether-guard refuses a `git push`, a `gh pr merge`, a publish, a deploy, a forced delete or a credentials command that no grant covers, and appends it to `.aether/pending.jsonl`. It reaches you in the brief's «Espera tu sí»; answer it there. With `AETHER_IRREVERSIBLE=log` the command ran and was only recorded. A local `git merge` is not recorded either way: git undoes it, and the push that would publish it is recorded.
- **`aether-plan check` prints `"ok":false`.** Its `errors` name the task and the rule: a missing `**Aether:**` block, a missing `## Aether Execution` section or `Test command`, or two tasks that run at the same time and own the same file. Fix what it names, and run it again.
- **Nothing happens that looks like Aether.** The session was started with plain `claude`, where the plugin is dormant: its hooks do nothing and its agents are not offered. Start it with `aeth`, or with `claude --agent aether:lead --effort xhigh` (see [Start](#start)).
