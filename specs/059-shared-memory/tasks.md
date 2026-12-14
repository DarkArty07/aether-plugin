# Tasks: 059-shared-memory

- [x] **T1:** Create `specs/059-shared-memory/` Spec Kit files and update `.specify/feature.json`. (`Owns: specs/059-shared-memory/**, .specify/feature.json`)
- [x] **T2:** Implement `plugins/aether/lib/memory.js` and executable `plugins/aether/bin/aether-memory`. (`Owns: plugins/aether/lib/memory.js, plugins/aether/bin/aether-memory`)
- [x] **T3:** Wire conditional `startupNotice` into `plugins/aether/lib/session-start.js`. (`Owns: plugins/aether/lib/session-start.js`)
- [x] **T4:** Update `SKILL.md`, `AGENTS.md`, `docs/reference/components.md`, EN/ES guides, `docs/decisions.md` (**A147**), `docs/index.md`, and test pins (`17` bins, `A1–A147`). (`Owns: plugins/aether/skills/using-aether/SKILL.md, AGENTS.md, docs/**, tests/*.test.js`)
- [x] **T5:** Add `tests/memory.test.js` covering C1–C3 and pass full `npm run check`. (`Owns: tests/memory.test.js`)
