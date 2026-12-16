# Plan: Búsqueda e instalación autónoma de skills en el proyecto

- Spec: [spec.md](spec.md)

## Technical context

- **Stack:** Node.js 22, CommonJS (`plugins/aether/lib/*.js`, `plugins/aether/bin/aether-*`), workflows de Claude Code (`plugins/aether/workflows/design.workflow.js`), sin dependencias externas.
- **Estructura relevante:**
  - `plugins/aether/lib/skill-topics.js`: detección de temas por señales de archivos, dependencias y texto de intención, más cobertura por skills instaladas.
  - `plugins/aether/lib/skill-design.js`: búsqueda (`findForDesign`), revisión estática (`codeReview`) e instalación en proyecto (`installForDesign`).
  - `plugins/aether/lib/skill-registry.js`: registro local bajo `<dataDir>/skills/` (`installs.jsonl`, `notices.jsonl`).
  - `plugins/aether/lib/pending.js`: cola local `<mainRoot>/.aether/pending.jsonl`.
  - `plugins/aether/lib/guard.js`: clasificación de comandos irreversibles (`skill-install`).
  - `plugins/aether/lib/session-start.js`: arranque de sesión y avisos acotados por `PART_LIMIT`.
  - `plugins/aether/lib/delegate-task.js`: inicio de tareas delegadas (`begin`).
  - `plugins/aether/lib/report.js` y `plugins/aether/bin/aether-report`: informe de skills para el brief final.
  - `plugins/aether/workflows/design.workflow.js`: flujos de diseño completo (`full`) y corto (`short`).
  - `plugins/aether/bin/aether-plan`: punto de entrada CLI para subcomandos `skills`.

## Gate

- `Nothing speculative, and nothing for a hypothetical need.` — **pass** (cada módulo y subcomando responde directamente a R1–R15).
- `No abstraction, option, file or dependency that no requirement asks for.` — **pass** (se añade únicamente `plugins/aether/lib/skill-auto.js` para la ejecución en segundo plano y drenaje de pendientes exigidos por R11 y R13, sin dependencias nuevas ni opciones especulativas).

## Design

1. **Derivación determinista de temas (`lib/skill-topics.js`).** Se añade `deriveTopics({ cwd, text, intentPath, documentPath, home, dataDir, config })` sin romper las exportaciones existentes. Extrae slugs válidos (`^[a-z0-9]+(-[a-z0-9]+)*$`) desde cuatro fuentes en orden determinista: temas configurados en `config/skills.json`, manifiestos de dependencias (`package.json`, `requirements.txt`, `pyproject.toml`, `project.godot`, `Cargo.toml`, `go.mod`, `Gemfile`, `composer.json`), extensiones de archivo en `shallowNames(root)` y palabras clave técnicas del texto de tarea, `intent.md` o documento objetivo. Filtra los temas ya cubiertos mediante `installedBlobs` y `topicCovered`. *Serves: C2, C6 (R2, R8).*

2. **Caché de huellas rechazadas y registro de ejecuciones automáticas (`lib/skill-registry.js`).** Se añaden `recordRejection`, `readRejections` e `isHashRejected` sobre `<dataDir>/skills/rejected.jsonl`, y `recordAutoRun` / `readAutoRuns` sobre `<dataDir>/skills/auto-runs.jsonl`. Al descargar una candidata con `fetchForReview`, si `downloaded.hash` ya consta en `rejected.jsonl`, se omite `codeReview` y `aether:skill-reviewer` y se limpia la carpeta temporal; si el contenido cambia, la huella difiere y vuelve a revisarse. *Serves: C6, C7 (R9, R10).*

3. **Lista de confianza solo como prioridad y mejor candidata por tema (`lib/skill-design.js`).** Se elimina la barrera `trustedSet.has(author)` y el envío a `pending.jsonl` en `findForDesign`. `trusted.json` solo ordena las búsquedas por autor antes de la búsqueda general. `findForDesign` acepta `ruleTopics` y `scoutTopics`, priorizando los temas de la regla determinista sobre los del explorador al aplicar el límite de 3 temas. Por cada tema toma la primera candidata elegible (no instalada y no rechazada en caché); siguiendo el supuesto confirmado de la spec, si esa candidata falla `codeReview` o `aether:skill-reviewer`, se registra su huella en `rejected.jsonl` y concluye el tema para esa ejecución. `installForDesign` escribe únicamente en `<projectRoot>/.agents/skills/<name>`. *Serves: C2, C3, C4, C5, C6, C8 (R3, R4, R5, R6, R7, R8, R9, R12).*

4. **Ejecutor en segundo plano, revisor fuera de workflow y drenaje de pendientes (`lib/skill-auto.js`, `lib/pending.js`, `bin/aether-plan`).**
   - `lib/pending.js` añade `removePending(mainRoot, predicate)` con reescritura atómica (archivo temporal + `renameSync`) para limpiar entradas drenadas sin dañar el resto de `pending.jsonl`.
   - `lib/skill-auto.js` (declarado en la familia `skill` de `docs/reference/components.md`) implementa:
     - `drainPendingSkills({ cwd, home, dataDir, env, runner, reviewer })`: lee `<mainRoot>/.aether/pending.jsonl`, procesa las entradas `class === 'skill-install'` bloqueadas por lista de confianza en el proyecto dueño de ese archivo; si la skill ya existe en `<projectRoot>/.agents/skills/<name>`, la verifica sin sobrescribirla y elimina la entrada pendiente; si no existe, la descarga, consulta la caché de R9, ejecuta `codeReview` y el revisor (`aether:skill-reviewer` en Sonnet), instala si aprueba o registra rechazo en R9, y limpia la entrada pendiente.
     - `runAutoSkills({ cwd, text, trigger, home, dataDir, env, runner, reviewer })`: ejecuta el drenaje de pendientes, deriva hasta 3 temas no cubiertos, ejecuta búsqueda + revisión + instalación en proyecto y registra el resultado en `auto-runs.jsonl`. Ante fallo de red o ausencia del CLI, registra el fallo en `auto-runs.jsonl` y nunca lanza error fatal.
     - `spawnAutoSkills({ cwd, text, trigger, dataDir, env, spawner })`: lanza `node <aether-plan> skills auto ...` con `detached: true`, `stdio: 'ignore'` y `child.unref()` para no bloquear el arranque de sesión ni el de un delegado.
     - Fuera de workflow, el revisor por defecto invoca `claude --print --agent aether:skill-reviewer --model sonnet` con los archivos de la skill (fallando cerrado si no devuelve veredicto `approved`); en pruebas se inyecta un stub `reviewer` sin red ni modelo.
   - `bin/aether-plan` expone `skills topics` (aceptando `<feature>`, `--document <path>` y/o `--payload <path>` para pasar texto de intención sin espacios ni comillas en la línea de comandos), `skills auto` y `skills drain`. *Serves: C1, C4, C5, C6, C7, C9, C10 (R1, R5, R6, R9, R10, R11, R13, R15).*

5. **Los tres momentos de disparo (`session-start.js`, `design.workflow.js`, `delegate-task.js`).**
   - **Inicio de sesión (`lib/session-start.js`):** en cada `startup` con `mainRoot !== null` (sin restringirlo a la primera sesión), muestra de forma síncrona una línea tanto en `output.systemMessage` (`sysLines`) como en `additionalContext` con los resultados ya registrados en `auto-runs.jsonl` (instalaciones con proyecto y comando `rm -rf .agents/skills/<name>`, rechazos con motivo, o fallos de red/CLI) y/o indicando que se lanzó una búsqueda en segundo plano, y llama a `spawnAutoSkills`. Respeta `PART_LIMIT`.
   - **Diseño corto y completo (`workflows/design.workflow.js`, `hooks/ops-command.mjs`):** `skillsStep()` se invoca tanto en `full()` como en `short()`. Obtiene los temas deterministas mediante `aether-plan skills topics` (usando `<feature>` en completo, o `--document <path>` y `--payload <path>` en corto para evitar texto libre en la línea de comandos), permite que `skill-scout` añada temas sin suprimir los de la regla ni dejar la búsqueda vacía si la regla produjo temas, y pasa los motivos de rechazo a `aether-plan skills discard <id> --payload <path>` para registrar su huella en `rejected.jsonl`. `hooks/ops-command.mjs` autoriza estas formas seguras en `COMMANDS['aether-plan']` y `PAYLOAD_PATH`.
   - **Delegado que edita (`lib/delegate-task.js`):** en `begin`, cuando `owns.length > 0`, invoca `spawnAutoSkills` en segundo plano con el enunciado de la tarea sin esperar su finalización. *Serves: C1, C2, C3, C7 (R1, R2, R3, R4, R10, R11).*

6. **Aviso en el brief final (`lib/report.js`, `bin/aether-report`).** `skillsReport` y `aether-report --skills --line` leen `auto-runs.jsonl` del proyecto y devuelven una línea con lo instalado (proyecto y comando de desinstalación), lo rechazado (con motivo) y cualquier fallo de red/CLI ocurrido durante la sesión. *Serves: C7 (R10).*

7. **Guardia de acciones irreversibles (`lib/guard.js`, `lib/skill-rules.js`).** La instalación revisada en proyecto (`installForDesign` / `copyReviewed`) no pasa por Bash `npx skills add` ni escribe en `pending.jsonl`. `installClass` en `lib/skill-rules.js` devuelve `'skill-install'` para todo `npx skills add` manual sin depender de `trusted.json`, y `guard.js` mantiene la clase `skill-install` para instalaciones globales (`-g`, `--global`, `~/.agents/skills/`, `~/.claude/skills/`). *Serves: C8 (R12).*

8. **Documentación y decisión A151.** Se actualizan `plugins/aether/skills/using-aether/SKILL.md`, `plugins/aether/skills/designing/SKILL.md`, `plugins/aether/skills/skills/SKILL.md`, `plugins/aether/agents/skill-scout.md`, `plugins/aether/agents/skill-reviewer.md`, `docs/guide/project-files-and-skills.md`, `docs/es/guias/archivos-skills-y-continuidad.md`, `docs/reference/components.md`, `docs/decisions.md` (nueva fila `A151`), `docs/index.md` y sus pruebas de integridad. *Serves: C10 (R14).*

## Files

- `plugins/aether/lib/skill-topics.js`: añade `deriveTopics` determinista (manifiestos, extensiones, texto) y cobertura de proyecto.
- `plugins/aether/lib/skill-registry.js`: añade caché de rechazos (`rejected.jsonl`) y registro de ejecuciones automáticas (`auto-runs.jsonl`).
- `plugins/aether/lib/pending.js`: añade `removePending` con escritura atómica.
- `plugins/aether/lib/guard.js` y `plugins/aether/lib/skill-rules.js`: aseguran que `skill-install` bloquee instalaciones globales/permanentes y todo `npx skills add` manual (sin eximir autores en `trusted.json`), permitiendo la escritura revisada en `<projectRoot>/.agents/skills/`.
- `plugins/aether/lib/skill-design.js`: elimina la barrera de lista de confianza, prioriza temas de regla, selecciona la primera candidata elegible, consulta/registra `rejected.jsonl` y admite `--payload <path>` en `discard`.
- `plugins/aether/lib/skill-auto.js` (nuevo): ejecutor en segundo plano, revisor fuera de workflow (`claude --print --agent aether:skill-reviewer --model sonnet`), drenaje de pendientes y formato de aviso de una línea.
- `plugins/aether/bin/aether-plan`: añade subcomandos `skills topics`, `skills auto` y `skills drain`.
- `plugins/aether/workflows/design.workflow.js` y `plugins/aether/hooks/ops-command.mjs`: ejecutan `skillsStep()` en diseño corto y completo usando contratos CLI seguros con payload, y autorizan los nuevos subcomandos `aether-plan skills` en el mod.
- `plugins/aether/lib/session-start.js`: dispara búsqueda en segundo plano en cada inicio de sesión y muestra el aviso de una línea.
- `plugins/aether/lib/delegate-task.js`: dispara búsqueda en segundo plano en `begin` para delegados que editan (`owns.length > 0`).
- `plugins/aether/lib/report.js` y `plugins/aether/bin/aether-report`: añade salida `--skills --line` para el brief final.
- `plugins/aether/skills/using-aether/SKILL.md`, `plugins/aether/skills/designing/SKILL.md`, `plugins/aether/skills/skills/SKILL.md`, `plugins/aether/agents/skill-scout.md`, `plugins/aether/agents/skill-reviewer.md`: documentación operativa y reglas actualizadas.
- `docs/guide/project-files-and-skills.md`, `docs/es/guias/archivos-skills-y-continuidad.md`, `docs/reference/components.md`, `docs/decisions.md`, `docs/index.md`: guías, tabla de componentes y decisión A151.
- `tests/*.test.js`: pruebas unitarias y de integración sin red ni modelo (`skill-topics`, `skill-registry`, `pending`, `guard-skills`, `skill-design`, `skill-auto`, `skill-auto-delegate`, `session-start-tidy`, `defect-045-*`, `defect-046*`, `docs-*`, `components-docs`, `agents`, `copies-classes`).

## Verification

- **Comando de pruebas:** `npm run check` (ejecuta `npm test`, `npm run test:mod` y `npm run validate`).
- **Prueba por criterio:**
  - C1: `tests/session-start-tidy.test.js`, `tests/defect-045-skills-step.test.js`, `tests/skill-auto-delegate.test.js` verifican el disparo en los tres momentos sin veto de modelo.
  - C2: `tests/skill-topics.test.js` y `tests/defect-046-skill-topics.test.js` verifican derivación determinista y que el scout solo añade temas.
  - C3: `tests/skill-design.test.js` y `tests/defect-046b-amendment.test.js` verifican máximo 3 temas y solo la mejor candidata elegible por tema.
  - C4: `tests/skill-design.test.js` y `tests/skill-auto.test.js` verifican escritura exclusiva en `<projectRoot>/.agents/skills/` y directorios globales intactos.
  - C5: `tests/skill-design.test.js` y `tests/skill-auto.test.js` verifican instalación de autores fuera de `trusted.json` si pasan `codeReview` y `skill-reviewer`, rechazo si fallan y prioridad de búsqueda para autores de confianza.
  - C6: `tests/skill-registry.test.js` y `tests/skill-design.test.js` verifican omisión de temas cubiertos y de huellas rechazadas sin cambios, y re-revisión cuando cambia el contenido.
  - C7: `tests/session-start-tidy.test.js` y `tests/defect-045-skill-delivery.test.js` verifican el aviso de una línea en inicio de sesión y brief final con proyecto, comando de desinstalación y motivos de rechazo/fallo.
  - C8: `tests/guard-skills.test.js` y `tests/skill-design.test.js` verifican que la instalación revisada en proyecto no bloquea ni escribe en `pending.jsonl`, mientras que la global y `npx skills add` manual sí activan `skill-install`.
  - C9: `tests/skill-auto.test.js` y `tests/pending.test.js` verifican el drenaje de `pending.jsonl` por proyecto (verificación sin sobrescribir si ya está instalada, revisión e instalación/rechazo si no lo está, y limpieza de la entrada).
  - C10: `npm run check` en verde y pruebas de documentación (`tests/docs-facts.test.js`, `tests/docs-032.test.js`, `tests/defect-046-docs.test.js`, `tests/components-docs.test.js`, `tests/agents.test.js`).

## Assumptions

- **Revisor fuera de workflow mediante CLI de Claude en segundo plano:** En inicio de sesión y delegados (donde no existe `Workflow`), `lib/skill-auto.js` invoca `claude --print --agent aether:skill-reviewer --model sonnet` con los archivos descargados de la skill, fallando cerrado ante cualquier error o respuesta no aprobada, y aceptando una función `reviewer` inyectable para pruebas sin red ni modelo. Reversible: puede sustituirse por un canal del mod si en el futuro se expone una API de revisión.
- **Un rechazo concluye el tema (supuesto de la spec prevalece sobre código anterior):** Se actualiza `findForDesign` y `tests/defect-046b-amendment.test.js` para que, tras rechazar la primera candidata elegible de un tema, se registre su huella en R9 y concluya el tema en esa ejecución. Reversible: volver a reintentar hasta 3 candidatas solo requiere quitar el `break` tras el rechazo.
- **Comando exacto de desinstalación en proyecto:** El aviso de una línea muestra `rm -rf .agents/skills/<name>` como comando exacto para quitar una skill instalada en el proyecto. Reversible: puede cambiarse a un subcomando propio si se añade uno.
- **Entradas de `pending.jsonl` en el repositorio actual:** Cada entrada `skill-install` de `.aether/pending.jsonl` se drena en el proyecto dueño de ese archivo; las entradas de otros proyectos (`godot-ui-control`, `github-issues`) se drenarán automáticamente al iniciar sesión en sus respectivos proyectos si sus `.aether/pending.jsonl` las contienen, sin escribir fuera del repositorio activo durante el swarm.

## Risks

- **Entradas heredadas en `.aether/pending.jsonl` de `aether-plugin`:** El mapa del código detectó que el `.aether/pending.jsonl` de este repositorio contiene entradas de `godot-ui-control`, `github-issues` y `mattpocock/skills` (`git-guardrails-claude-code`) sin ruta de proyecto, y que `nodejs-backend-patterns` puede no estar presente en el worktree si solo está en el checkout principal. El drenaje de R13 comprueba `<projectRoot>/.agents/skills/<name>` y `<mainRoot>/.agents/skills/<name>` antes de decidir si ya está instalada; conviene que el Lead confirme si `godot-ui-control` y `github-issues` deben permanecer en sus proyectos externos o descartarse del `pending.jsonl` de `aether-plugin`.
- **Límite `PART_LIMIT` en `session-start.js`:** El nuevo aviso de una línea de skills podría acercar el payload de inicio de sesión al límite de 9.800 caracteres; se integra en la misma cola de recorte existente de `session-start.js` para nunca superar `PART_LIMIT`.
- **Procesos en segundo plano durante `npm test`:** Si los tests dispararan procesos reales `detached`, dejarían procesos huérfanos. `spawnAutoSkills` acepta un `spawner` inyectable y desactiva el spawn real cuando `AETHER_AUTO_SKILLS=0` o en entornos de prueba sin CLI, evitando efectos secundarios.

## Complexity

None.
