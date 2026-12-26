# Tareas: Aether 2.0 en un monorepo

**Spec:** [spec.md](spec.md)

## Global Constraints

- Claude (`aether`, `aether-ext`) no cambia de conducta. No se edita una prueba existente para tolerar un cambio.
- Sin dependencias nuevas. Node 22, CommonJS.
- Las pruebas existentes no figuran en Owns a propósito: si una queda roja, el cambio alteró Claude y se corrige el código. Las listas declaradas de las pruebas de documentación sí pueden crecer, con su razón (por ejemplo, el nombre `aether-flow`).
- `aether-codex` y `aether-agy` son de solo lectura. Cada archivo traído anota repositorio y SHA de origen.
- Ninguna tarea hace llamadas pagadas, `push`, fusión a `main`, publicación ni instalación en la configuración real.
- Las pruebas nuevas van planas en `tests/` (`npm test` corre `tests/*.test.js`); sus ayudas, en `tests/hosts/`.
- Todo contrato de un fallo conocido se ve fallar contra el código defectuoso antes de arreglarlo, y el commit anota ese resultado.
- La compuerta en vivo (plan.md §8) no es una tarea: necesita aprobación aparte.

## Aether Execution

- Test command: `npm run check`
- Max agents: 200

## Checklist

Las marcas identifican entregas integradas en `main`. El [registro por fase](plan.md#9-fases-integradas) vincula cada tarea con su commit y sus pruebas. La [verificación con modelos reales](../../docs/guide/hosts.md#evidence-matrix) se acredita por anfitrión y capacidad.

F0: red de seguridad
- [x] T001 [P] [US5] Trazas de oro de Claude en `tests/golden-claude.test.js` → Task 1
- [x] T002 [P] [US5] Arnés y CLIs falsas en `tests/hosts/` → Task 2

F1: frontera y ensamblado
- [x] T003 [US2] Puerto de anfitrión en `plugins/aether/lib/host/` → Task 3
- [x] T004 [US4] Ensamblador y validación en `scripts/assemble.js` → Task 4

F2: motor y aprobación
- [x] T005 [US1] Recibo de aprobación en `plugins/aether/lib/approval.js` → Task 6
- [x] T006 [US2] Motor `aether-flow` en `hosts/shared/flow/` → Task 5

F3: agy
- [x] T007 [P] [US4] Adaptador en `hosts/agy/` → Task 7
- [x] T008 [US3] Delegados, superdelegación y escalera de agy → Task 8
- [x] T009 [US1] Diseño, revisión final y corrida autónoma de agy → Task 9

F4: Codex
- [x] T010 [P] [US4] Adaptador en `hosts/codex/` → Task 10
- [x] T011 [US2] Ruta de diseño y guard de Codex → Task 11

F5 y F6
- [x] T012 [US5] `lead-eval` multianfitrión en `scripts/lead-eval/` → Task 12
- [x] T013 [US4] Instaladores, documentos y versiones → Task 13

### Task 1: Trazas de oro de Claude
**Aether:**
- Area: eval
- Owns: `tests/golden-claude.test.js`, `tests/hosts/golden/**`
- Depends on: none
- Serves: R18

**Interfaces:** `record(scenario) → [{agentType, model, effort, promptSha, label}]`; `UPDATE_GOLDEN=1` regraba.

**Tests (write first):**
- Escenarios de `run`: dos olas, rechazo que sube peldaño, STUCK, relanzamiento con `--only`, carril externo que no arranca.
- Escenarios de `design`: completo y breve.
- Hooks: salida de `SessionStart` en sesión normal y en sesión Lead; decisiones del guard sobre una tabla fija.
- Comparación exacta contra `tests/hosts/golden/*.json`.

**Acceptance:** `node --test tests/golden-claude.test.js` pasa dos veces seguidas con el mismo resultado y sin tocar código de producción.

### Task 2: Arnés y CLIs falsas
**Aether:**
- Area: eval
- Owns: `tests/hosts/harness.js`, `tests/hosts/fakes/**`, `tests/hosts/help/**`, `tests/host-harness.test.js`
- Depends on: none
- Serves: R23

**Interfaces:** `fakeCli(name, script) → {binDir, calls()}`; cada llamada guarda `{argv, cwd, env, stdin}`; la ayuda capturada con versión vive en `tests/hosts/help/<cli>-<versión>.txt`.

**Tests (write first):**
- Una bandera ausente de la ayuda capturada hace fallar la llamada.
- El guion devuelve salida estructurada, fallo de cuota o tiempo agotado.
- `calls()` conserva el orden y la carpeta.
- Ninguna llamada alcanza una CLI real: `PATH` solo trae las falsas y las herramientas del sistema necesarias.

**Acceptance:** `node --test tests/host-harness.test.js` pasa.

### Task 3: Puerto de anfitrión
**Aether:**
- Review: xhigh — toca librerías de las que depende Claude
- Area: core
- Owns: `plugins/aether/lib/**`, `docs/reference/components.md`, `tests/host-port.test.js`
- Depends on: Task 1 — las trazas de oro detectan un cambio de conducta
- Serves: R13, R18

**Interfaces:** la del plan §3. `host()` lee `host.json` junto a la raíz del plugin; sin archivo devuelve `claude`.

**Tests (write first):**
- Sin `host.json`, cada función del puerto devuelve el valor actual (rutas, sesión, rutas protegidas, opciones de git).
- Con un puerto de prueba, `aether-wt gate` usa su `runShell`.
- Las pruebas existentes pasan sin cambios.

**Acceptance:** `npm run check` en verde; trazas de oro idénticas.

### Task 4: Ensamblador y validación
**Aether:**
- Review: xhigh — decide qué se distribuye
- Area: build
- Owns: `scripts/assemble.js`, `scripts/validate.js`, `hosts/core.json`, `tests/assemble.test.js`, `tests/validate-script.test.js`, `.gitignore`
- Depends on: Task 3 — el núcleo debe elegir anfitrión sin parches
- Serves: R13, R14, R19, R22

**Interfaces:** `assemble(hostId, outDir) → {files, lock}`; `checkArtifact(dir, hostId) → [{rule: 'V1'..'V8', path, message}]`.

**Tests (write first):** con un anfitrión de juguete en una carpeta temporal, cada regla V1 a V8 del plan §4 tiene un caso que la viola y uno que la cumple. En particular: un byte cambiado en un archivo de núcleo (V1), un `lib/x.js` en el adaptador (V2), una sección original modificada (V4), un `require` sin destino (V5). Ensamblar dos veces da los mismos hashes. El marketplace de Claude no cambia.

**Acceptance:** `npm run validate` en verde.

### Task 5: Motor de workflows
**Aether:**
- Review: xhigh — sostiene todo el swarm fuera de Claude
- Area: flow
- Owns: `hosts/shared/flow/**`, `plugins/aether/workflows/**`, `tests/host-flow.test.js`
- Depends on: Task 4 — corre sobre un artefacto
- Depends on: Task 2 — usa las CLIs falsas
- Depends on: Task 6 — consulta el recibo antes de lanzar un swarm
- Serves: R2, R3, R5, R8, R9, R18

**Interfaces:** `aether-flow start <design|run> --args <json> | wait <id> | status <id> | stop <id> | resume <id>`; trabajador `run({role, tier, effort, schema, prompt, cwd}) → {result, usage}`; `args.host = {tiers, roles}` opcional.

**Tests (write first):**
- `run` de dos unidades en un repo temporal llega a revisión final con trabajador falso.
- `aether:ops` se ejecuta sin llamar al trabajador; un comando fuera de la lista permitida se niega.
- Un rol que edita sin worktree resuelto falla y el principal queda limpio.
- Cortar el proceso y `resume`: las llamadas terminadas no se repiten.
- Externo que no arranca: no consume `maxAgents` ni suma a `external`.
- Sin `args.host`, las trazas de oro no cambian.
- `start run` sin recibo ni corrida abierta se niega; en una ruta con diseño, sin registro de diseño aprobado también.
- La ruta del `prompt.md` del workflow es la de `lib/lane-calls.js`.

**Acceptance:** `node --test tests/host-flow.test.js tests/golden-claude.test.js` pasa.

### Task 6: Recibo de aprobación
**Aether:**
- Review: xhigh — es la compuerta antes de horas de trabajo
- Area: autonomy
- Owns: `plugins/aether/lib/approval.js`, `plugins/aether/lib/autonomy.js`, `plugins/aether/lib/autonomy-command.js`, `plugins/aether/lib/guard.js`, `plugins/aether/bin/aether-autonomy`, `docs/reference/components.md`, `tests/approval.test.js`, `tests/autonomy*.test.js`, `tests/guard*.test.js`
- Depends on: Task 4 — usa el puerto y el núcleo ensamblable
- Depends on: Task 2 — usa las muestras
- Serves: R3, R4, R18

**Interfaces:** `propose(file, session) → {code}`; `approve({code, quote, session}) → {ok, reason}`; `start(..., {proposal})`.

**Tests (write first):** para transcripts de los tres formatos: aprobación posterior abre; se niega si no hay mensaje, si es anterior a la propuesta, si lo escribió el modelo o el sistema, si está negada, si falta el código, si el archivo cambió o si el código ya se usó. Con `nativePlanApproval: true` la regla actual de `ExitPlanMode` no cambia. El guard niega escribir `proposals.jsonl`.

**Acceptance:** `npm run check` en verde.

### Task 7: Adaptador agy
**Aether:**
- Area: agy
- Owns: `hosts/agy/**`, `specs/074-aether-2-monorepo/port-ledger-agy.md`, `tests/host-agy-adapter.test.js`, `tests/hosts/fixtures/agy/**`
- Depends on: Task 5 — usa el motor
- Depends on: Task 6 — usa el recibo
- Serves: R12, R14, R15, R17, R20

**Interfaces:** `hosts/agy/host.json`, `lib/host/agy.js`, `worker.js`, agentes con `tools:` completos y `hooks:`, servidor MCP, lanzador `aeth-agy`, tabla de peldaños (7).

**Tests (write first):**
- El artefacto pasa V1 a V8; el manifiesto solo tiene claves admitidas.
- Cada hook resuelve desde la carpeta de su JSON y responde en el formato de `agy`.
- Sesión sin Aether: cero efectos.
- Memoria y lecciones escritas desde agy se leen con el bin de Claude.
- Ningún término de Claude fuera de la lista de excepciones.

**Acceptance:** `node --test tests/host-agy-adapter.test.js` pasa; el registro clasifica cada archivo distinto del port.

### Task 8: Delegados, superdelegación y escalera de agy
**Aether:**
- Review: xhigh — hoy un delegado puede editar el repo principal
- Area: agy
- Owns: `hosts/agy/**`, `plugins/aether/lib/delegate-*.js`, `plugins/aether/lib/lane-*.js`, `plugins/aether/lib/harness/**`, `tests/host-agy-delegate.test.js`
- Depends on: Task 7 — necesita el adaptador
- Serves: R1, R2, R7, R8, R10

**Interfaces:** el lector `parseBrief` del núcleo como única fuente del contrato; `lib/harness/claude.js` como carril externo para anfitriones que no son Claude.

**Tests (write first):**
- D6: `AETHER-OWNS` solo en el mensaje usa worktree; argumentos y mensaje contradictorios se niegan; la llamada lleva `--agent`.
- D2: los tres roles corren en un carril externo falso; si no arranca, respaldo y contadores intactos.
- D7: subir los 7 peldaños produce 7 pares `--model` distintos.

**Acceptance:** cada contrato falla contra `aether-agy` `67bc838` y pasa con el artefacto.

### Task 9: Diseño, revisión final y autonomía de agy
**Aether:**
- Review: high — flujos que hoy están rotos
- Area: agy
- Owns: `hosts/agy/**`, `tests/host-agy-flow.test.js`
- Depends on: Task 8 — comparte el adaptador
- Serves: R3, R4, R5, R9

**Interfaces:** skills de agy que llaman `aether_flow` y `aether-autonomy propose`.

**Tests (write first):**
- D3: diseño breve con `design.md` llega al Judge.
- D4: dos tandas `--only` dan una sola revisión final.
- D5: `SessionStart`, `propose`, `start`: sin mensaje del dueño se niega, con él abre; reanudar y cerrar con brief.
- El swarm sin recibo ni corrida se niega.

**Acceptance:** contratos rojos antes y verdes después.

### Task 10: Adaptador Codex
**Aether:**
- Area: codex
- Owns: `hosts/codex/**`, `specs/074-aether-2-monorepo/port-ledger-codex.md`, `tests/host-codex-adapter.test.js`, `tests/hosts/fixtures/codex/**`
- Depends on: Task 5 — usa el motor
- Depends on: Task 6 — usa el recibo
- Serves: R1, R3, R4, R6, R7, R10, R11, R12, R14, R15, R17, R21

**Interfaces:** `host.json`, `lib/host/codex.js` (con `runShell` en Bubblewrap), `worker.js`, `hooks/`, servidor MCP, `.codex-plugin/plugin.json`, marketplace, lanzador `aeth-codex`, tabla de al menos 5 peldaños.

**Tests (write first):**
- V1 a V8 y ningún parche por sustitución de texto.
- C3: la tercera edición ordena delegar.
- C4: un peldaño, una pareja de modelo y esfuerzo distinta.
- C5: diario completo sin mensaje del dueño: se niega.
- D2, D4, D6 repetidos sobre este artefacto con `codex` falso.
- `aether-report --spend` sobre un rollout de muestra.

**Acceptance:** `node --test tests/host-codex-adapter.test.js` pasa. El [registro de origen](port-ledger-codex.md) identifica la revisión usada y el tratamiento de los cambios sin commit.

### Task 11: Ruta de diseño y guard de Codex
**Aether:**
- Review: xhigh — cambia qué puede leerse
- Area: codex
- Owns: `hosts/codex/**`, `tests/host-codex-guard.test.js`, `tests/host-codex-design.test.js`
- Depends on: Task 10 — necesita el adaptador
- Serves: R5, R16

**Interfaces:** `lib/host/codex.js` `protectedPaths()` y regla de credenciales sobre rutas resueltas.

**Tests (write first):**
- C6: las seis consultas pasan y cada par equivalente da igual decisión: `git -C . ls-files -- .claude/skills`, `git -C . grep -n Aether -- .claude/skills`, `rg -F --context 2 '.claude/' docs`, `rg -F --heading '.claude/' docs`, `rg --stats -F '.claude/' README.md`, `grep --context=2 -F '.claude/' README.md`.
- Leer `.env` o `~/.codex/auth.json` sigue negado.
- Un rol de solo lectura no escribe.
- C1: aprobar el plan nativo sin diseño aprobado no lanza el swarm de una ruta con diseño.
- C2: diseño breve con Judge.

**Acceptance:** contratos rojos contra `7d189a8` y verdes con el artefacto.

### Task 12: Eval multianfitrión
**Aether:**
- Area: eval
- Owns: `scripts/lead-eval.js`, `scripts/lead-eval/**`, `tests/lead-eval*.test.js`
- Depends on: Task 9 — evalúa agy
- Depends on: Task 11 — evalúa Codex
- Serves: R11, R24, R25

**Interfaces:** `--host claude|agy|codex`; `driver = {liveArgs, parseTrace → eventos comunes}`; el informe marca `live`, `offline` o `unverified`.

**Tests (write first):**
- La misma traza de conducta en tres formatos da la misma nota.
- Casos nuevos: propuesta antes de horas, delegar al límite, no saltarse el diseño, superdelegación usada, una revisión final, reanudar.
- Sin `--live` no se lanza ningún proceso de modelo.
- Los casos actuales de Claude conservan su resultado con `regrade`.

**Acceptance:** `node --test "tests/lead-eval*.test.js"` pasa.

### Task 13: Instaladores, documentos y versiones
**Aether:**
- Area: docs
- Owns: `README.md`, `AGENTS.md`, `docs/**`, `hosts/*/install*`, `package.json`, `.github/workflows/**`, `tests/host-dist.test.js`, `tests/docs-facts.test.js`, `tests/docs-032.test.js`
- Depends on: Task 12 — documenta lo que el eval comprueba
- Serves: R15, R19, R20, R21, R22, R25

**Interfaces:** `npm run assemble`; `hosts/<id>/install.sh [--dry-run]`; guía con la matriz de evidencia.

**Tests (write first):**
- `install.sh --dry-run` de cada anfitrión usa solo rutas de `dist/` y no escribe en la carpeta personal.
- El paquete de Codex y su SHA-256 se reproducen.
- La versión de cada artefacto coincide en manifiesto y `core.lock.json`.

**Acceptance:** `npm run check` en verde y la matriz no declara `live` sin una corrida registrada.
