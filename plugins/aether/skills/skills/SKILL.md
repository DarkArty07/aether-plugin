---
name: skills
description: "Use when searching, finding, downloading, reviewing, creating, or maintaining skills, or assigning skills to delegate tasks and swarm units in a plan."
---

## User Input

```text
$ARGUMENTS
```

## Overview

Skills provide targeted domain knowledge, procedures, and rules for agents. Only the Lead finds, downloads, or creates skills.

## The Four Types of Skills

Every skill belongs to one of four types, each with its designated location and editing policy:

1. **Aether skills:** Canonical skills provided by the Aether plugin (such as `aether:plan` or `aether:skills`). These are built-in and read-only. Never edit an aether skill in place; to adapt one, copy it with another name into a project or permanent directory.
2. **Permanent skills:** The owner's personal skills stored in `~/.agents/skills/`. They apply across all projects. Creating or editing permanent skills requires the owner's consent.
3. **Project skills:** Stored in `.agents/skills/` within the repository and tracked in git. The directory `.claude/skills/` acts as a symlink pointing to the real copy in `.agents/skills/`. The Lead creates and updates project skills autonomously.
4. **Downloaded skills:** Third-party skills installed into `.agents/skills/`. Never edit downloaded skills in place; to modify or customize them, copy it with another name.

## Finding and Downloading Skills

The system already searches the practical topics in the background at each Aether startup, each design and each delegate task that edits; its `Aether skills:` line says what it installed or rejected, and the uninstall command of each. Search for a skill by hand only when the visible-signals notice fires: on the first Aether startup in a new project (the notice appears there only when the background search did not start), or when writing `specs/NNN-<topic>/intent.md`. Also search by hand whenever the Lead enters a new practical topic where step-by-step operational procedures matter (such as Machine Learning or Google Colab).

Skills are for practical processes and repeatable procedures. The API documentation of a library is looked up with Context7, not by installing a skill. When Context7 is not connected, read the library's own documentation.

The Lead searches and installs external skills using the `skills.sh` ecosystem:
- Search for available skills: `npx skills@1.9.0 find <query>`
- Download and install a skill: `npx skills@1.9.0 add <source>`

The version is pinned so that `npx` does not fetch and run whatever was published last; raise it by hand when a newer release is needed.

### The Review Rule

Always read the whole skill before installing it. Inspect:
- Any scripts or executable code contained within the skill directory.
- The permissions and tools requested by the skill.
- Which agents will receive the skill and whether its instructions alter established constraints.

### Trust and the `skill-install` Class

Installing skills is governed by the `skill-install` irreversible autonomy class:
- The trusted authors list is stored at `<data dir>/skills/trusted.json`. It starts empty and only orders the search: it blocks nothing.
- To trust an author, the owner runs or authorizes:
  ```bash
  aether-autonomy trust --author <author> --quote "<their words>"
  ```
  Only `aether-autonomy trust` writes to `trusted.json`, verifying the owner's exact words.
- `trusted.json` is a priority only: the autonomous search asks its authors first, and an author outside it is reviewed the same way. It never blocks an install.
- An autonomous install in the project, after the fixed blocks and `aether:skill-reviewer` approve it, needs no confirmation and is not committed. A global install (`-g`, all projects), a permanent one in `~/.agents/skills/` or `~/.claude/skills/`, and any manual `npx skills add` is classified as `skill-install`. Under `enforce`, a manual project install is refused and stays in `.aether/pending.jsonl` until the next background search (at session start or an editing delegate) or `aether-plan skills drain` reviews it and installs or rejects it, with no step of the owner (in `log` mode it runs unreviewed, and the drain only clears its entry); only a global or permanent install waits for the owner's explicit confirmation.
- Each project installation is tracked in `skills-lock.json`. Every skill invocation and usage is recorded in `<data dir>/skills/uses.jsonl`.

## When to Create a Skill

The Lead creates skills in four circumstances:
1. When an error repeats across multiple tasks.
2. When the project requires a custom method, framework pattern, or specialized workflow.
3. When the owner explicitly requests it.
4. When searching returns no suitable skill, or none passes review: write the project skill in `.agents/skills/<name>/SKILL.md` (with its symlink in `.claude/skills/<name>`) with what it learned.

Scope determines where to create the skill:
- **Project level (`.agents/skills/`):** Created autonomously by the Lead without prompting the owner; reported in the run brief.
- **Permanent level (`~/.agents/skills/`):** Requires the owner's prior approval under `skill-install`.

If a skill proves ineffective or obsolete over time, the Lead proposes removing it.

## Limits and Assigning Skills to Tasks

Skills loaded into an agent context must stay focused:
- **Size limit:** Each `SKILL.md` must not exceed 500 lines.
- **Task limit:** Each task receives at most 3 skills, with a total combined size of at most 1,500 lines.

### Automatic delivery

The system hands the matching project skills to delegates and to the units of a plan by itself: up to 3 per task, the ones named by hand first. The `add AETHER-SKILLS:` notice is no longer needed for them: a manual `AETHER-SKILLS:` name still wins and stays strict, and the automatic matches fill the free places. In `/aether:design`, the read-only Haiku agent `skill-scout` reads the intent card and returns up to 3 search topics, on any subject. The rule derives the topics from the project and the card, and the scout may only add to them. The search installs the best reviewed candidate of each topic, at most 3 topics, in the project only (never global, not committed); `trusted.json` only sets the order of the authors asked.

### In Plans (`tasks.md`)
In `tasks.md`, specify skills using the `Skills:` field in the task's Aether metadata block:
```markdown
**Aether:**
- Review: high
- Area: frontend
- Owns: src/components/**
- Skills: ui-patterns, design-tokens
- Depends on: none
- Serves: R1
```

### In Assignments
The Lead or workflow compiler renders the skills for the unit brief using the `AETHER-SKILLS:` line:
```text
AETHER-SKILLS: ui-patterns, design-tokens
```
The exact skill contents are appended to the assignment brief.

### Project-wide Role Skills in `AGENTS.md`

To assign a skill to every task of a given role across the project (R46):
- Add a short `## Skills` section to the project's `AGENTS.md`.
- In that section, list which skills each task class or role receives by default.
- The Lead reads this section when drafting task assignments and compiles them into the `Skills:` field and `AETHER-SKILLS:` line. No automatic hook injects them.
