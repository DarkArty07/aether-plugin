# Tasks 057: estándar universal de estado multi-harness

**Spec:** [spec.md](spec.md)

## Aether Execution
- Test command: `npm test`
- Max agents: 100

## Checklist

- [ ] T001 [US1] Move `continuityDir` to `.aether/continuity/`, keep `legacyContinuityDir`, add `harnessProcess`, `readNotesMerged`, `resumeCommand`, exclusion on `openNote`, and update `tree-map.js` / `tree-clean.js`
- [ ] T002 [US2] Add `currentHarness`, `sharedDir`, `sharedReadDirs` in `lib/run.js`, scrub `AETHER_HARNESS` and `AETHER_SHARED_DIR` in `tests/helpers.js`, migrate `runs.jsonl`, `trusted.json`, `exam.js` and `billingNotice` lazily to `~/.aether/`
- [ ] T003 [US3] Support Agy CLI and Codex transcripts in `lib/voice.js` and Agy plan approvals plus `harness` stamps in `lib/autonomy.js`
- [ ] T004 [US4] Check `GEMINI.md` in `lib/tree-check.js` and update `using-aether`, guides, `components.md`, `AGENTS.md`, `docs/decisions.md` (`A145`) and decision-range pins
- [ ] T005 [US5] Add `tests/harness-agnostic-state.test.js` and pass full `npm run check`
