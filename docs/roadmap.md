---
title: Roadmap
description: Where Aether stands at version 1.0.0, what waits for the owner, the effort rule per task and what is deferred.
order: 32
---

# Roadmap

**Now:** version 1.0.0 is the first stable release for Claude Code, under the 1.x contract (spec 068).

Version 0.56.0 introduced automatic search and reviewed installation of project skills (spec 060, A157). See the [changelog](changelog.md).

The RADAR roadmap: version 0.8 builds its phases 1, 2a and 2b. What remains waits for the owner: a real call per harness and role on Cursor, and turning each one on (Grok's one role was checked on 2026-10-13, and Codex's models on 2026-10-30; turning them on is in Now above); a measured design session with the Writer and the Judge against the 0.7 Designer; and a rerun of trial 2 in Aether mode with its techniques.

**Effort.** Every unit starts on the first rung of `config/ladder.json` (Haiku `high`).
- The default is `high` on every model. A failed attempt moves the unit up one rung of the ladder, and each rung runs at its own effort.
- After the fifth rung the task is deferred.
- The supervisor reviews at `high`, and a task's Review line can raise it.
- `aether-report` shows the cost and the time of each role, model and effort. `scripts/check-effort.js` checks, from a session's transcripts, that each agent ran at the effort its call asked for.

These are deferred until the trials justify them:
- a second opinion from another provider on high-risk documents, and a rescue seat for a stopped unit;
- hiding the preset skills in normal sessions;
- notifications;
- a notice of a new version at the start of a Lead session (spec 024, Propuestas);
- several parallel attempts on critical units;
- marketplace publishing.
