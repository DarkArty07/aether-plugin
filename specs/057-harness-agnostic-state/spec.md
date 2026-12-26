# Spec 057: estándar universal de estado multi-harness

- **Date:** 2026-12-13
- **Status:** Implementada en 0.51.0. La [070](../070-paridad-lead/spec.md) evalúa el acceso entre CLI y la [074](../074-aether-2-monorepo/spec.md) reúne los adaptadores en un núcleo común.
- **Intent:** `specs/057-harness-agnostic-state/intent.md`

## Criteria

- **C1: Continuidad compartida por proyecto en `.aether/continuity/`.** `continuityDir` apunta a `<mainRoot>/.aether/continuity`, `legacyContinuityDir` apunta al directorio histórico bajo memoria de Claude, `openNote` excluye `.aether/` en git y registra `harness`, `notice` fusiona ambos directorios y selecciona el comando de reanudación según `note.harness` (`claude --resume`, `agy --resume`, `codex resume`), y `harnessProcess` reconoce procesos padre de `claude`, `agy`/`antigravity` y `codex` manteniendo `claudeProcess`.
- **C2: Estado de usuario en `~/.aether/` con respaldo perezoso.** `run.sharedDir(env)` resuelve `AETHER_SHARED_DIR || AETHER_DATA_DIR || ~/.aether`; `run.sharedReadDirs(env, explicitDir)` devuelve la ruta compartida seguida de las rutas legacy de `installDirs` sin duplicados; `exam.js`, `skill-rules.js`, `autonomy.js`, `worktrees.js`, `report.js` y `session-start.js` (`billingNotice`) leen la vista combinada de forma perezosa y escriben lo nuevo en `sharedDir` (manteniendo aislamiento total cuando las pruebas pasan `AETHER_DATA_DIR`); `appendRecord` estampa `harness`; `guard.js` protege `trusted.json` en `sharedDir`.
- **C3: Lectura de transcripciones y aprobación de planes en Claude, Agy y Codex.** `voice.js` soporta detección automática y explícita de formato Claude, Agy (`USER_EXPLICIT`/`USER_INPUT`, `<USER_REQUEST>`) y Codex (`response_item`/`event_msg`), además de `findAgyTranscript` (`AGY_APP_DATA_DIR` / `~/.gemini/antigravity-cli/brain/<id>/...`) y `findCodexTranscript` (`CODEX_HOME` / `~/.codex/sessions`); `autonomy.js` `approvedPlanEntry` acepta tanto `ExitPlanMode` de Claude como `exit_plan_mode` seguido de `Plan mode is off.` en transcripciones de Agy, y estampa `harness` en `start()` y `grant()`.
- **C4: Regla de `GEMINI.md` y documentación coherente.** `lib/tree-check.js` reporta `gemini-no-import` y `gemini-too-long` en `checkProjectFiles` y dispara en `posttool` al editar `GEMINI.md`; `skills/using-aether/SKILL.md`, `docs/guide/project-files-and-skills.md`, `docs/reference/components.md`, `AGENTS.md`, `docs/decisions.md` (**A145**) y `docs/index.md` quedan alineados dentro de sus límites de tamaño.
- **C5: Verificación completa.** `tests/harness-agnostic-state.test.js` verifica C1–C4 sin llamadas reales ni salida a home real, y `npm run check` pasa completo con código 0.

## Requirements

- **R1 (C1):** `continuityDir({ cwd })` devuelve `<projectRoot(cwd)>/.aether/continuity`; `legacyContinuityDir({ cwd, env, home })` conserva el cómputo anterior bajo memoria de Claude. `openNote` garantiza `.git/info/exclude` mediante `ensureExcluded` y añade `harness: currentHarness(env)` a la nota.
- **R2 (C1):** `continuity-store.js` exporta `HARNESS_PROCESSES` (`claude`, `agy`, `codex`), `harnessProcess` (devuelve `{ pid, start, harness }`) y `readNotesMerged(dirs)` (deduplica por `session` eligiendo la nota más reciente y ordena descendente por `updatedAt`). `continuity-notice.js` emite `claude --resume <id>`, `agy --resume <id>` o `codex resume <id>` mediante `resumeCommand(note)`.
- **R3 (C1):** `session-start.js` pasa `legacyDir` a `notice()`, migra perezosamente en `resume` cuando la nota solo existe en `legacyDir`, y `tree-map.js` / `tree-clean.js` registran y protegen `.aether/continuity/`.
- **R4 (C2):** `run.js` exporta `currentHarness(env)` (`AETHER_HARNESS` > variables de entorno de Agy > Codex > `'claude'`), `sharedDir(env)` y `sharedReadDirs(env, explicitDir)`. `tests/helpers.js` depura `AETHER_HARNESS` y `AETHER_SHARED_DIR` en `AETHER_VARIABLES`.
- **R5 (C2):** `appendRecord` en `run.js` añade `harness: currentHarness()` por defecto sin mutar el objeto recibido. `worktrees.js`, `report.js` y `autonomy.js` leen `runs.jsonl` a través de `sharedReadDirs`.
- **R6 (C2):** `skill-rules.js` (`trustedFile`, `readTrusted`) combina autores confiables de `sharedReadDirs` (comprobando `fs.existsSync` antes de leer), `autonomy.js` (`trustAuthor`) copia perezosamente los autores previos cuando crea `trusted.json` por primera vez, y `guard.js` (`isTrustedTarget`) protege `trustedFile(sharedDir(env))`.
- **R7 (C2):** `exam.js` almacena en `run.sharedDir()` por defecto y busca/lista exámenes en `run.sharedReadDirs(process.env, dataDir)` manteniendo aislamiento cuando se pasa un `dataDir` explícito en pruebas. `session-start.js` (`billingNotice`) agrega marcas de facturación entre `sharedReadDirs(env)`.
- **R8 (C3):** `voice.js` agrega `extractAgyUserText`, `agyOwnerMessages`, `codexOwnerMessages`, `detectTranscriptFormat`, `findAgyTranscript` y `findCodexTranscript`; `ownerMessages` autodetecta el formato cuando `harness === 'auto'`, y `findTranscript` respeta `harness` con respaldo ordenado.
- **R9 (C3):** `autonomy.js` `approvedPlanEntry` acepta aprobaciones de Agy (`PLANNER_RESPONSE` con tool call `exit_plan_mode` seguido de registro `GENERIC` `DONE` con `"Plan mode is off."`) respetando `latestStarted`; `start()` y `grant()` estampan `harness: currentHarness()`.
- **R10 (C4):** `tree-check.js` añade detección `gemini-no-import` y `gemini-too-long` en `GEMINI.md` en inglés y español, y reacciona en `posttool` al editar `GEMINI.md`.
- **R11 (C4, C5):** Se actualizan `SKILL.md` (dentro del límite de 34 000 bytes y 3 partes <= 9 800 caracteres), `docs/guide/project-files-and-skills.md`, `docs/reference/components.md`, `AGENTS.md` (<= 200 líneas), `docs/decisions.md` (`A145`), `docs/index.md` y sus pruebas fijas, más `tests/harness-agnostic-state.test.js`, y `npm run check` sale con código 0.

## Assumptions

- Las variables de entorno que identifican sesiones de otros harnesses son `AETHER_HARNESS` (override explícito), `ANTIGRAVITY_CLI_ALIAS` / `AGY_SESSION_ID` / `GEMINI_CLI` para Agy, y `CODEX_SESSION_ID` para Codex. Reversible.
- Las pruebas que no fijan `AETHER_SHARED_DIR` y usan `AETHER_DATA_DIR` mantienen su aislamiento automáticamente porque `sharedDir(env)` prioriza `AETHER_SHARED_DIR || AETHER_DATA_DIR` antes de `~/.aether`. Reversible.
- La migración desde `~/.claude/...` es perezosa (solo lectura combinada + escritura nueva en destino compartido); no se mueven archivos en `SessionStart`. Reversible.

## Irreversible actions

None. Todo vive en la rama `feat/057-harness-agnostic-state` sin merge a `main`, sin push, sin tags ni llamadas de pago.
