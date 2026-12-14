# Plan 059: memoria compartida multi-harness (~/.aether/memory y aether-memory)

- **Feature:** `specs/059-shared-memory`
- **Branch:** `main`

## Architecture

1. **Core store & CLI (`plugins/aether/lib/memory.js`, `plugins/aether/bin/aether-memory`)**
   - Uses lower-level modules only (`common.js`, `git.js`, `run.js`, `exam.js`, `continuity-store.js`) so `session-start.js` can require `memory.js` without cycles (`R14`).
   - Resolves shared base `<sharedDir>/memory/` (`~/.aether/memory/` by default) with global `OWNER.md` and per-project `<repoKey>/` (`MEMORY.md` + topic files and subdirs).
   - `initOwner`: idempotently creates minimal `OWNER.md` header template if absent.
   - `readSharedMemory`: returns bounded previews (`DEFAULT_MAX_LINES = 80`) of `OWNER.md` and `<repoKey>/MEMORY.md`.
   - `linkClaudeMemory`: recursively inspects `claudeMemoryDir`, checks conflicts cleanly before mutating disk, copies missing files/subdirs via `fs.copyFileSync` + temp-backup swap, and replaces `claudeMemoryDir` with a symlink pointing to `projectDir`.
2. **Startup notice (`plugins/aether/lib/session-start.js`)**
   - Appends `memoryNotice` in `startup && mainRoot !== null` when `claudeMemoryDir` is a real directory (`isDirectory() && !isSymbolicLink()`) rather than already linked.
   - Trims `memoryLine` after `lessonsLine` in the `PART_LIMIT` loop.
3. **Bootstrap, docs, pins & tests**
   - `plugins/aether/skills/using-aether/SKILL.md` (Part 3), `AGENTS.md`, `docs/reference/components.md`, EN/ES guides, `docs/decisions.md` (**A147**), `docs/index.md`, test pins (`17` / `seventeen` commands of `bin/`, `A1–A147`), and `tests/memory.test.js`.

## Verification

- `node --test tests/memory.test.js tests/guards.test.js tests/docs-facts.test.js tests/project-files-docs.test.js tests/session-start-parts.test.js tests/bootstrap-names.test.js tests/continuity-hook.test.js tests/components-docs.test.js tests/observe-bin.test.js`
- Full `npm run check` (`npm test && npm run test:mod && npm run validate`)
