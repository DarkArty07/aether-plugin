# Plan 058: política universal de aprendizaje y registro de errores

- **Feature:** `specs/058-learning-and-errors`
- **Branch:** `feat/058-learning-and-errors` (forked from `feat/057-harness-agnostic-state`)

## Architecture

1. **Core store & CLI (`plugins/aether/lib/lessons.js`, `plugins/aether/bin/aether-lessons`)**
   - Uses lower-level modules only (`common.js`, `git.js`, `globs.js`, `run.js`) so no module cycles arise (`R14`).
   - Reuses `readTextOrEmpty`, `parseJson`, `writeAtomic`, `patternsOverlap`, `matchesAny`, `currentHarness`, `ensureExcluded`.
   - Manages two files:
     - `<mainRoot>/.agents/lessons.jsonl`: tracked universal rules ledger (`id`, `status`, `scope`, `rule`, `cause`, `evidence`, `hits`, `harness`, `createdAt`, `updatedAt`, `lastHitAt`, `promotedTo`, `retiredReason`).
     - `<mainRoot>/.aether/lessons-pending.jsonl`: git-excluded auto-captured rulings awaiting `aether-lessons ingest`.
2. **Surgical injection**
   - `delegate-task.js` (`begin`): injects matching active lessons for `brief.owns` on editing delegates right after `skillsSection`.
   - `plan.js` (`renderBrief`) & `plan-compile.js`: injects matching active lessons for task `owns` into compiled swarm briefs.
3. **Auto-capture & cleanup**
   - `delegate-task.js` (`verdict` with `kind === 'fix'`), `wt-ladder.js` (`ladderCommand` with `opts.verdict === 'fix'`), and `report.js` (`recordFinding`) call best-effort `capturePending`.
   - `tree-map.js` & `tree-clean.js` protect `lessons-pending.jsonl` inside `.aether/`.
   - `session-start.js` appends one compact `startupNotice` line during `startup` only when `candidates` or `pending` entries exist.
4. **Documentation, bootstrap & tests**
   - `skills/using-aether/SKILL.md` (Part 3), `docs/reference/components.md`, EN/ES guides, `AGENTS.md`, `docs/decisions.md` (**A146**), `docs/index.md`, test pins (`16` commands of `bin/`, `A1–A146`, `lessons-pending.jsonl`), and `tests/lessons.test.js`.

## Verification

- `node --test tests/lessons.test.js tests/guards.test.js tests/docs-facts.test.js tests/project-files-docs.test.js tests/session-start-parts.test.js tests/bootstrap-names.test.js tests/tree-map.test.js`
- Full `npm run check` (`npm test && npm run test:mod && npm run validate`)
