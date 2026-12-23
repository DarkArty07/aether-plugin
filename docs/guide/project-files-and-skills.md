---
title: Project files, skills, and continuity
description: The rule of AGENTS.md and CLAUDE.md, the map of .aether/, the four kinds of skills, session continuity, and project tidying
order: 19
---

# Project files, skills, and continuity

This guide covers the file organization and continuity model of Aether: how project instructions are structured, the layout of the local `.aether/` directory, how skills are categorized and assigned, how session continuity keeps track of your work, and how project clutter is tidied.

## The rule of the files

Aether organizes project instructions into three distinct tiers so every coding harness and agent finds what it needs without context bloat:

1. `AGENTS.md` is the map that any agent reads when entering the project. It describes the project's purpose, architecture, working rules, and shared conventions across coding harnesses, delegates, and swarm units.
2. `CLAUDE.md` is `@AGENTS.md` plus what is only Claude's; `GEMINI.md` is `@AGENTS.md` plus instructions specific to Gemini/Antigravity. Any general rule belongs in `AGENTS.md` so external harnesses and other agents see it too; only harness-specific directives belong in `CLAUDE.md` or `GEMINI.md`. When those files contain only `@AGENTS.md`, external harnesses receive `AGENTS.md` directly.
3. Path-specific rules live in `.claude/rules/`. These modular rules are loaded by Claude Code only when interacting with matching file paths, keeping instructions targeted and avoiding bloated system prompts.

Both `CLAUDE.md`, `GEMINI.md` and `AGENTS.md` observe a guideline limit of 200 lines. If any of them exceeds 200 lines (or `CLAUDE.md` / `GEMINI.md` omits `@AGENTS.md`), the Lead's post-edit hook issues an advisory notification. This limit only warns and never blocks your work.

## The map of .aether/

All local runtime state, temporary briefs, and unit worktrees live inside the `.aether/` directory at the project root. This directory is entirely ignored by version control and never committed to git.

The state directory follows a documented layout maintained by `plugins/aether/lib/tree-map.js`. Every project where Aether runs includes a `.aether/README.md` file describing this structure:

| Path | What it holds | Writer | Duration | In Git |
|---|---|---|---|---|
| `README.md` | Map of the .aether state directory layout and policies | aether-session-start | permanent | never |
| `autonomy/` | Autonomy grants, runs, ceilings and diaries | aether-autonomy | permanent | never |
| `continuity/` | Harness-agnostic session continuity notes | aether-session-start, aether-continuity | 30 days or until branch merged | never |
| `broken-runs/` | Quarantined state of corrupted or interrupted runs | aether-plan | until cleaned | never |
| `pending.jsonl` | Log of irreversible commands pending owner grant | aether-guard | permanent | never |
| `lessons-pending.jsonl` | Auto-captured delegate and swarm rulings awaiting settlement by `aether-lessons ingest --keep` or `--drop`; in the main checkout, shared by every worktree | aether-delegate, aether-wt, aether-report | until settled | never |
| `lessons-cases.jsonl` | Cases of captured rulings: the Lead's merges, splits, issue links, closings and rules | aether-lessons | permanent | never |
| `lessons-delivery.jsonl` | Which rules each delegate and swarm unit was given, or left out | aether-delegate, aether-wt | permanent | never |
| `lessons-archive.jsonl` | Reversible archive of settled findings and retired rules, restored with aether-lessons restore | aether-lessons | permanent | never |
| `runs/` | State directories for active and completed runs | aether-plan | until cleaned | never |
| `worktrees/` | Unit worktrees for run tasks (<run>/<task>) | aether-wt | until the run ends | never |
| `worktrees/lanes/` | Disposable worktrees for read-only lane calls (<run>/<call>) | aether-lane | until the call ends | never |
| `worktrees/exams/` | Disposable worktrees where acceptance exams run (<feature>-<id>) | aether-exam | until the exam ends | never |
| `work/seats/` | Work and worktrees for design seat rounds (<id>/) | aether-lane | 7 days | never |
| `work/delegates/` | Work and worktrees for external harness delegates (<id>/) | aether-delegate | 7 days | never |
| `tmp/` | Temporary task briefs, packages and seat messages | aether-plan, aether-wt, aether-lane | 24 hours | never |
| `exam/` | Hidden acceptance exam while written by Examiner | Examiner | until the run ends | never |
| `lanes/` | Legacy read-only lane worktrees (migrated to worktrees/lanes/) | legacy | migrated on startup | never |
| `exams/` | Legacy exam worktrees (migrated to worktrees/exams/) | legacy | migrated on startup | never |
| `seats/` | Legacy design seat work (migrated to work/seats/) | legacy | migrated on startup | never |
| `delegates/` | Legacy delegate work (migrated to work/delegates/) | legacy | migrated on startup | never |

### Startup cleanup and migration

At session startup, Aether runs an automated cleanup:
- Ephemeral task briefs and messages in `tmp/` are purged after 24 hours.
- Completed design seat work in `work/seats/` and delegate runs in `work/delegates/` are retained for 7 days before removal.
- Stale continuity notes older than 30 days are pruned.

If an older installation layout is detected (such as legacy `lanes/`, `exams/`, `seats/`, or `delegates/` folders), Aether migrates them to their new locations during startup without deleting anything. Migration is deferred if an active session or recent disk write is detected, ensuring uncommitted work in progress is never lost.

## The four kinds of skills

Skills provide reusable domain knowledge, workflows, and tools for agents. In Aether, skills fall into four distinct categories:

1. **Plugin canonical skills:** Built into Aether (such as `aether:art-direction`, `aether:tidy`, and `aether:skills`). These are read-only and cannot be edited.
2. **Owner permanent skills:** Installed globally in `~/.agents/skills/`. Available across all projects on your machine.
3. **Project skills:** Stored in `.agents/skills/` inside the repository. Tracked in git and shared with your team. The Lead can create and edit project skills autonomously.
4. **Downloaded skills:** Fetched from public registries like skills.sh using `npx skills add`. These reside in `.agents/skills/` and are tracked in `skills-lock.json`. Downloaded skills are read-only to preserve package integrity. To modify a downloaded skill or a plugin skill, copy it to a new directory under `.agents/skills/` and edit the copy.

To ensure compatibility with Claude Code, `.claude/skills/` contains a symlink to each skill in `.agents/skills/` (or a directory copy if symlinks are unsupported).

### Downloading and trusted authors

Skills from internet registries are installed using `npx skills add`. To protect your environment against supply chain risks, the review is the filter, not the author:
- A skill found by Aether is installed only when `aether:skill-reviewer` reads every file of it and approves it, and when the fixed blocks pass (nothing that touches Claude Code's configuration and nothing that asks to bypass `aether-guard`). A skill that fails either is not installed, and its reasons are recorded.
- The trusted authors registry starts empty, and `aether-autonomy trust` still adds to it. It no longer blocks an install: it only sets the order in which authors are asked first, so a skill from an author outside the list is installed when it passes the review.
- Every manual `npx skills add`, whatever the author, is classified under the `skill-install` class. For a project, under `enforce` (the launcher's default) it is refused and logged to `pending.jsonl`, and at the next session start the same review decides: approved, it is installed in the project; rejected, it is not. In `log` mode the command runs as typed, without that review, and the next start only clears its entry.
- Installing skills globally with `-g`, into a permanent folder (`~/.agents/skills/`, `~/.claude/skills/`) or from arbitrary URLs always requires explicit owner confirmation, regardless of author trust. Such a request waits for your yes and is never drained.

### Autonomous search and project installs

Aether searches for skills by itself, with no model deciding whether to search, at three moments:
- when an Aether session starts in a project;
- at each design, short or full (`/aether:design`);
- when a delegate task that edits starts.

At session start and when an editing delegate starts, the search runs in the background (`aether-plan skills auto`), so neither waits for it. At design, the same steps run inside `/aether:design`, which waits for them and reports the result in its `skills` field. Each search follows the same steps:
1. **Topics by rule.** The topics come from the project's dependency manifests (such as `package.json`, `requirements.txt` or `project.godot`), its file extensions and the text of the task or of the intent card. `aether-plan skills topics` derives them with no model, and the rule is not limited to a fixed list. `aether:skill-scout` may add topics, but it can never remove the rule's topics, nor leave the search empty when the rule produced some.
2. **At most 3 topics per moment**, the rule's first. The rule gives the places in this order: what the text names, the practical topics of `config/skills.json`, the language or engine of the project, the known technologies of its packages (the `techTerms` of that file, so `@angular/core` gives `angular`), the other technologies its files show (such as `.sql` or `Dockerfile`), and last the other packages it uses. A package that only serves development (`devDependencies`, a dependency group of `pyproject.toml`) counts only when it is a known technology or the text names it, and a type declaration (`@types/*`) never counts. A topic that an installed project skill already covers is not searched.
3. **The best candidate per topic.** Each topic keeps only its best candidate: trusted authors are asked first, then the rest of the registry in the order it returns.
4. **Review.** The candidate passes the code stage, the fixed blocks and `aether:skill-reviewer`. Only a skill that passes is installed.
5. **Project scope.** An install goes only to `.agents/skills/<name>` in the current project. Nothing is written to `~/.agents/skills/` or `~/.claude/skills/`, and the skill is not committed. A reviewed project install is not recorded in `.aether/pending.jsonl` and is not blocked by `aether-guard`.

Two caches keep the review cost low:
- **Covered topics** are not searched again while a project skill covers them.
- **Rejected skills** are cached by a hash of their content, with their reasons, in `skills/rejected.jsonl` under the data directory. The same content is not reviewed again; a changed content is reviewed again.

The manual project entries in each project's `pending.jsonl` drain through the same review at each session start. An entry that is installed, verified or rejected leaves the list; one whose review could not run waits for the next start. Global or permanent entries never drain: they wait for your explicit yes.

You see the results in two lines, written with the same words. At session start, one line reports the background runs you have not been told about: each installed skill with its project and the exact command that removes it (`rm -rf .agents/skills/<name> .claude/skills/<name>`), each rejected skill with its reasons, the newest search that failed, and the newest `pending.jsonl` entry that still waits. That line is cut to fit the start. The final brief carries the line of its own session in full, from `aether-report --skills --line`. A network failure or a missing `claude` CLI is recorded as an error of the run, and the session, the design or the delegate goes on. Setting `AETHER_AUTO_SKILLS=0` in the environment stops the background launch.

### Assigning skills to tasks

During plan design, `/aether:design` passes the project's available skills (`name` and `description` from `.agents/skills/` and `.claude/skills/`) to the Writer and the Judge so tasks in `tasks.md` carry `Skills:` (up to 3 per task) where relevant.

The Lead can equip agents and external harness delegates with up to 3 relevant skills per task:
- In `tasks.md`, specify skills using the `Skills:` field (e.g., `Skills: erebus-ui, patron-api`).
- When compiling briefs or delegating tasks, the `AETHER-SKILLS:` line is injected, and the full content of each skill is embedded directly into the brief so any harness has access.

With automatic delivery, the matching project skills reach delegates and the units of a plan by themselves: up to 3 per task, the ones named by hand first, so the `add AETHER-SKILLS:` notice is no longer needed for them. In `/aether:design`, the topics come first from the rule, and the read-only Haiku agent `skill-scout` may add topics from the intent card, up to 3 topics in all; it never removes a rule's topic. The design searches those topics, reviews the best candidate of each, and installs the approved ones in the project only (never global, not committed). The result carries a `skills` field with what was installed and what was rejected. The search asks each trusted author first (`find <query> --owner <author>`) and then the whole registry, and a downloaded skill waits for its review in `.aether/tmp/skill-review/` inside the project and is deleted when the review ends.

### Skill reinforcement and performance

All skill reinforcement notices are non-blocking advisory messages that run without invoking a model. None of these checks halts a tool call, an edit, or a delegate launch:

- **Practical-topic search on visible signals:** When writing an intent card (`specs/NNN-<topic>/intent.md`) or on the first startup of Aether in a new project, Aether scans for visible signals of practical topics (such as notebook files, framework dependencies, or domain keywords configured in `config/skills.json`). If no installed skill covers the topic, the Lead receives an advisory notice prompting it to load `aether:skills` and locate or create a practical skill before generating the plan.
- **Skill location and guidance on creation:** When the Lead creates or edits a project skill as a real folder outside `.agents/skills/` (for example, in `.claude/skills/`), or without having loaded `aether:skills` in the session, it receives a non-blocking notice reminding it that the real directory must reside in `.agents/skills/` (with a symlink in `.claude/skills/`) and advising it to load `aether:skills`.
- **Repeated delegate findings across tasks and sessions:** When a delegate attempt fails with corrective findings, Aether compares findings on the same file across tasks and sessions using normalized word similarity against the threshold configured in `config/skills.json`. If a similar defect recurs, the Lead receives an advisory notice suggesting that the recurring problem be captured as a project skill.
- **Suggested project skills on delegate launch:** Aether no longer suggests them in a note. When a delegate launches, the project skills that match its prompt or owned paths (`AETHER-OWNS`) are added to its brief by themselves, up to 3 with the ones named by hand first, and a skill that cannot be loaded is left out without blocking the launch.
- **30-day idle skills counting Lead loads:** The startup check for unused skills identifies project skills with no activity in the last 30 days. This check counts both skills assigned to agents (`Skills:` or `AETHER-SKILLS:`) and direct `Skill` tool loads by the Lead, preventing frequently loaded skills from being flagged for removal.
- **Inspecting skill performance with `aether-report --skills`:** Run `aether-report --skills [--repo <path>] [--since <ms|iso>] [--until <ms|iso>] [--session <id>]` in any shell to inspect created, downloaded, Lead-loaded, and agent-used skills (delegates and swarm) alongside emitted notices, grouped by project and time period (`--repo` picks the project, `--since` and `--until` bound the period, and `--session` filters one session). It operates in read-only mode over `<dataDir>/skills/*.jsonl`, never touches conversation transcripts, and deduplicates worktree copies and previously committed git skills.

## Project lessons and error memory

The Lead records recurring defects, review rulings, and guardrails in `.agents/lessons.jsonl` (git-tracked, shared across harnesses) via `aether-lessons`, from the worktree of the work, and commits the ledger with that work.

- **Capture & settle:** Corrective verdicts (`aether-delegate verdict --verdict fix`, `aether-wt ladder`) and review rulings append candidates to `.aether/lessons-pending.jsonl`, the pending list in the main checkout. It is git-excluded and shared by every worktree. Before the closing report, the Lead settles them from the work's worktree. `aether-lessons ingest` with no flag is a preview: it prints the pending findings grouped in cases (one case per defect, with its sources, dates and verdicts) and writes nothing to the ledger or to the memory. Run `aether-lessons recurrences` while findings are pending: it shows rules whose problem came back after delivery, and silence is not success. `aether-lessons ingest --keep <id>` (a `cas-` case id or a `pen-` finding id) and `record` (`aether-lessons record`) are what validate a reusable rule into the project memory, `.agents/lessons.jsonl`: one rule per case, with one hit per distinct job. `--drop <id>` archives a finding reversibly, and `aether-lessons restore --id <id>` brings it back. Findings that are not named stay in the list. To reword a finding, the Lead runs one `aether-lessons record --rule '<rule>' --case <cas-id> --job <job> --scope <scope>`, with the case's scope from the preview and one `--job` for each job the preview lists for that case (none when it lists none), then runs `ingest --drop <cas-id>` while the case is still pending. Without `--case` the rule is never tied to its case, without `--job` it is never proposed, and without `--scope` it applies to every task. The Lead records its decisions on cases with `aether-lessons case merge|split|link|close|show`: `case merge` joins findings into one case, `case split` separates one, and `case link <cas-id> --issue <n>` links an existing issue without creating or checking it. `case close <cas-id> --as corrected|dismissed` closes an incident, and a correction does not erase what was learned. `aether-lessons candidates` proposes a project skill with two jobs and a project rule or check with three, and lists entries with no job identity apart.
- **History.** A file reference may move to a new line without changing the lesson. Different HTTP status codes and ports stay distinct. A split finding stays separate until its own case is explicitly merged. A restore archives the row it replaces. Repeated preparation of a swarm unit records each delivery once. The recurrence report groups mentions by rule and job. The local history stays available for older work. Merging two cases keeps paths from both. A malformed line in the tracked ledger stays on disk. Readers can still show the valid rows. Before saving, repair the line named by the command and retry.
- **Delivery evidence.** The swarm records the brief when it prepares a unit. This confirms what was available to the unit. It cannot show whether a worker finished reading it. A finding from a final review without a task can match a delivery from any unit in the run. The local delivery log is retained for recurrence checks and has no age limit.
- **Reminder and startup line:** At Stop, the Lead is reminded once per case and per session that findings are pending, with the same steps. The startup line names `aether-lessons pending` instead of `ingest`, and the person sees it too, since it goes into `systemMessage`.
- **Where the ledger lives:** `.agents/lessons.jsonl` is read and written in the worktree the command runs from, not always in the main checkout. A rule kept on a branch reaches `main` when that branch merges. Delegate briefs and swarm plan compilation read the ledger of the worktree they run from. In a repository with one checkout, nothing changes.
- **Surgical injection:** Only active rules matching the files touched (`*` or overlapping `Owns` globs, capped at 5 rules / 1,500 chars) are injected into editing delegate briefs and compiled swarm unit briefs (`aether-lessons match`).
- **Promotion ladder & pruning:** `aether-lessons candidates` surfaces rules ready to graduate (two distinct known jobs to a project skill in `.agents/skills/`, three to `AGENTS.md` or a guard); `aether-lessons promote` marks them `promoted`. `aether-lessons prune` retires single-hit rules older than 90 days or referencing paths no longer in the repository.

## Continuity

Aether provides seamless session continuity across restarts, compactions, and unexpected terminal closures.

### Session notes and privacy

During an active Lead session, every turn, context compaction, and session termination writes a session note in the harness-agnostic `.aether/continuity/` directory under the project root (excluded from Git; legacy notes in `memory/continuity/` inside the project's Claude memory directory are still read lazily as a fallback).
- What it stores: the harness that ran the session, the Lead's most recent response, the latest compaction summary, the current git branch and commit hash, session and process IDs, startup timestamp, and termination or interruption reasons.
- Privacy: conversation snippets and working notes remain exclusively on your local machine in `.aether/continuity/`. They are never transmitted over the network or uploaded to external registries.

User-level cross-harness state (`runs.jsonl`, `skills/trusted.json`, `exams/`) lives in `~/.aether/` by default (with lazy fallback reads from the legacy plugin data directories so existing data keeps working without moving files at startup). Shared cross-harness memory lives under `~/.aether/memory/` (`OWNER.md` included from `~/.claude/CLAUDE.md` via `@~/.aether/memory/OWNER.md`, plus `<repoKey>/MEMORY.md` and topic files), managed by `aether-memory` (`path`, `show`, `init-owner`, `link`) so Claude Code and Agy CLI read the same memory without copying files.

### Startup status notice

When starting a new Lead session, Aether reads the most recent session note across `.aether/continuity/` and legacy `memory/continuity/` and prints a concise 3-to-5-line status notice:
- Where work left off in the previous session.
- Git changes and commits made since the last note.
- Any branches with unmerged work or incomplete delegate tasks.
- If the previous session closed unexpectedly due to a terminal crash, the notice reports the interruption and provides the exact resume command for that session's harness:
  `claude --resume <id>` (or `agy --resume <id>` / `codex resume <id>`)

### 30-day pruning

Session notes do not accumulate indefinitely. On each startup, notes older than 30 days and notes corresponding to git branches that have already been merged into the default branch are automatically deleted, while always preserving the project's latest note.

The notice's «Unmerged work» line compares each branch with the remote's default branch: the first of `origin/HEAD`, `origin/main`, `origin/master`, `main` and `master` that exists is the reference, and branches named `main` or `master` are never listed. A local `main` that is ahead of the remote does not appear there.

## Tidying with /aether:tidy

Over time, projects accumulate stale configuration files, duplicated skills, and disorganized root directories. The `/aether:tidy` skill audits and cleans up this clutter safely.

When invoked, `/aether:tidy`:
- Identifies `CLAUDE.md` files that fail to import `AGENTS.md` or exceed 200 lines.
- Detects legacy files in `.aether/` and duplicated skills between `.agents/skills/` and global folders.
- In inspection mode, produces a clear read-only report detailing proposed changes without touching any files.
- Modifying or removing tracked project files requires owner approval under the `delete` irreversible action class, ensuring no work is removed without explicit consent.

## Related pages

- [Autonomy](autonomy.md): owner grants, ceilings, and irreversible action classes.
- [Components](../reference/components.md): full reference of agents, skills, hooks, and workflows.
- [Versión en español](../es/guias/archivos-skills-y-continuidad.md): esta misma guía traducida al español.
