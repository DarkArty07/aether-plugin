# Plan 057: estándar universal de estado multi-harness

- **Date:** 2026-12-13
- **Status:** Plan de la entrega 0.51.0. Véase el [estado de la especificación](spec.md).
- **Spec:** `specs/057-harness-agnostic-state/spec.md` (C1 a C5, R1 a R11)

## Technical context

- **Pila:** Node.js 22, CommonJS, sin dependencias.
- **Reglas del proyecto:** Toda nueva variable `AETHER_*` leída por `lib/`, `bin/`, `hooks/`, `workflows/` o `scripts/` debe agregarse en orden alfabético a `AETHER_VARIABLES` en `tests/helpers.js` (`tests/env-scrub.test.js`). No agregar ayudantes a `lib/common.js` sin actualizar `tests/common.test.js`. Todo archivo bajo `lib/` mantiene cabecera con familia y sin nombres muertos (`tests/guards.test.js`). `docs/decisions.md` solo agrega **A145** al final sin alterar `A1–A144` (`tests/docs-facts.test.js`), actualizando el rango `A1–A145` en `docs/index.md` y las pruebas que lo fijan.

## Design

### D1. Continuidad por proyecto en `.aether/continuity/` (R1–R3; Serves: C1)
- `plugins/aether/lib/continuity-store.js`: `continuityDir` pasa a `path.join(projectRoot(options.cwd), '.aether', 'continuity')`; `legacyContinuityDir` conserva el antiguo `path.join(memoryDir(options), 'continuity')`; se agregan `HARNESS_PROCESSES`, `harnessProcess` y `readNotesMerged` sin romper la firma ni el retorno `{ pid, start }` de `claudeProcess`.
- `plugins/aether/lib/continuity-hook.js`: `openNote` ejecuta `ensureExcluded` para `<mainRoot>/.aether` y guarda `harness: currentHarness(env)`.
- `plugins/aether/lib/continuity-notice.js`: agrega `resumeCommand(note)` (`claude --resume`, `agy --resume`, `codex resume`) y fusiona `[dir, legacyDir]` vía `readNotesMerged`.
- `plugins/aether/lib/session-start.js`: pasa `legacyDir` a `notice()` y copia perezosamente la nota legacy en `resume` cuando aún no existe en `.aether/continuity/`.
- `plugins/aether/lib/tree-map.js` y `lib/tree-clean.js`: declaran y protegen `continuity/`. Se ajustan `tests/continuity-store.test.js`, `tests/continuity-posttool.test.js` y `tests/tree-map.test.js` para los pines de la ruta nueva.

### D2. Estado de usuario compartido en `~/.aether/` con migración perezosa (R4–R7; Serves: C2)
- `plugins/aether/lib/run.js`: exporta `currentHarness(env)`, `sharedDir(env)` (`AETHER_SHARED_DIR || AETHER_DATA_DIR || path.join(home, '.aether')`) y `sharedReadDirs(env, explicitDir)`. `appendRecord` escribe `{ harness: currentHarness(), ...record }` (ajustando `tests/wt-sweep.test.js:186` que fija exactamente las llaves del registro en `runs.jsonl`). `tests/helpers.js` registra `AETHER_HARNESS` y `AETHER_SHARED_DIR`.
- `plugins/aether/lib/skill-rules.js`, `autonomy.js`, `autonomy-command.js`, `guard.js`: `trustedFile` usa `sharedDir()` por defecto; `readTrusted` consulta `sharedReadDirs` comprobando `fs.existsSync` antes de abrir archivos (conservando una única lectura cuando el archivo existe en un solo directorio, `tests/defect-046b-amendment.test.js`); `trustAuthor` siembra desde `readTrusted` en el primer guardado; `autonomy-command.js` escribe `trust` en `sharedDir(env)`; `guard.js` protege `trustedFile(sharedDir(env))`.
- `plugins/aether/lib/exam.js`: `store` por defecto usa `run.sharedDir()`; `idsCheckout`, `runExam` y `list` resuelven entre `run.sharedReadDirs(process.env, dataDir)`.
- `plugins/aether/lib/worktrees.js`, `report.js`, `autonomy.js`, `session-start.js`: leen `runs.jsonl` en `sharedReadDirs`; `finalize` y `sweepStale` usan `run.sharedDir()` cuando no se pasa `dataDir`; `billingNotice` consolida marcas de facturación entre `sharedReadDirs(env)`.
- `lib/router-quota.js`, `lib/lane-readings.js`, `lib/lane-marks.js`, `lib/lane-command.js`: sus APIs explícitas siguen recibiendo `dataDir`, mientras `lane-command.js` (`billingClearCommand`) puede limpiar marcas sin cambiar la API pública esperada por los tests existentes.

### D3. Transcripción y aprobación de planes multi-harness (R8–R9; Serves: C3)
- `plugins/aether/lib/voice.js`: soporta Agy (`USER_EXPLICIT` + `USER_INPUT`, extracción de `<USER_REQUEST>`), Codex (`response_item` y `event_msg`), autodetección en `ownerMessages`, `findAgyTranscript` y `findCodexTranscript`, más fallback en `findTranscript` y `main`.
- `plugins/aether/lib/autonomy.js`: `approvedPlanEntry` acepta además el par `PLANNER_RESPONSE` (`tool_calls: [{ name: 'exit_plan_mode', args: { plan } }]`) + `GENERIC` (`Plan mode is off.`), y `start()` / `grant()` estampan `harness: currentHarness()`.

### D4. `GEMINI.md`, docs y decisión `A145` (R10–R11; Serves: C4, C5)
- `plugins/aether/lib/tree-check.js`: valida `GEMINI.md` (`gemini-no-import` y `gemini-too-long`) y dispara en `posttool` al editar `GEMINI.md`.
- Documentación y reglas: `skills/using-aether/SKILL.md`, `docs/guide/project-files-and-skills.md`, `docs/reference/components.md`, `AGENTS.md`, `docs/decisions.md` (**A145**), `docs/index.md` y los 5 tests que fijan `A1–A145`.
- Pruebas integrales en `tests/harness-agnostic-state.test.js` y validación completa con `npm run check`.

## Verification

- `npm run check` (`npm test` + `npm run test:mod` + `npm run validate`) con código de salida 0 en `.worktrees/057-harness-agnostic-state`.
- Ninguna llamada real ni escritura fuera de repos temporales y `SCRATCH_HOME`.
