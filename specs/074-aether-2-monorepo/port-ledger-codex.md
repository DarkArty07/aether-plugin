# Port ledger: Codex

Origen: `aether-codex` `7d189a8`, leído con `git show`; el árbol sin confirmar no se usó. Los archivos de `core/` iguales byte a byte a `aether-plugin` 1.1.3 (`69bfede`) no figuran (76): el ensamblador los toma de `plugins/aether/`.

## Archivos de `aether-codex`

| Archivo | Origen | Destino | Motivo |
|---|---|---|---|
| `.agents/plugins/marketplace.json` | `7d189a8` | adaptador | `.agents/plugins/marketplace.json`, mismos nombres `aether-local` y `aether-codex`; origen `./` |
| `.gitignore` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `LICENSE` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `README.md` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `aeth-codex` | `7d189a8` | adaptador | `launcher/aeth-codex`: nombra `using-aether` y exporta `AETHER_CODEX_LEAD=1` |
| `docs/design.md` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `docs/lead.md` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `docs/live-validations.md` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `docs/migration-analysis.md` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `docs/usage.md` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `package.json` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `plugins/aether-codex/.codex-plugin/plugin.json` | `7d189a8` | adaptador | `.codex-plugin/plugin.json`, versión 2.0.0 |
| `plugins/aether-codex/.mcp.json` | `7d189a8` | adaptador | `.mcp.json`: servidor `node scripts/mcp-server.js` en la raíz del plugin, sin depender del `PATH` |
| `plugins/aether-codex/LICENSE` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `plugins/aether-codex/NOTICE` | `7d189a8` | descartado | documento o metadato del repositorio; los documentos de la 2.0 son F6 |
| `plugins/aether-codex/bin/aether-codex` | `7d189a8` | descartado | CLI propia; los bins son los del núcleo |
| `plugins/aether-codex/core/bin/aether-plan` | `7d189a8` | núcleo | difiere de 1.1.3; rige el archivo del núcleo |
| `plugins/aether-codex/core/lib/common.js` | `7d189a8` | núcleo | parche de texto; ahora `runShell` del puerto |
| `plugins/aether-codex/core/lib/git.js` | `7d189a8` | núcleo | parche de texto; ahora `gitOptions` del puerto |
| `plugins/aether-codex/core/lib/wt-gate.js` | `7d189a8` | núcleo | parche de texto; ahora `normalizeTapPath` del puerto |
| `plugins/aether-codex/core/origin.json` | `7d189a8` | descartado | registro de la copia; lo sustituye `core.lock.json` |
| `plugins/aether-codex/examples/tasks.md` | `7d189a8` | descartado | plantilla del núcleo (`speckit/`) |
| `plugins/aether-codex/hooks/codex.js` | `7d189a8` | adaptador | reescrito en `lib/codex-hooks.js` y `lib/codex-guard.js` sobre el guard y la continuidad del núcleo |
| `plugins/aether-codex/hooks/hooks.json` | `7d189a8` | adaptador | `hooks/hooks.json`; fuera `PostModelRequest`, `PostCompact` e `Interrupt` |
| `plugins/aether-codex/lib/cleanup.js` | `7d189a8` | descartado | limpieza del núcleo: `aether-wt cleanup` e higiene |
| `plugins/aether-codex/lib/continuity.js` | `7d189a8` | descartado | aviso propio que no ordenaba delegar (C3); rige `lib/continuity-posttool.js` del núcleo |
| `plugins/aether-codex/lib/coordinator.js` | `7d189a8` | descartado | lo sustituye `flow/` |
| `plugins/aether-codex/lib/design.js` | `7d189a8` | descartado | sin diseño breve (C2); rige `design.workflow.js` |
| `plugins/aether-codex/lib/edits.js` | `7d189a8` | descartado | rutas protegidas del puerto (`protectedPaths`) |
| `plugins/aether-codex/lib/executors.js` | `7d189a8` | descartado | lo sustituyen `worker.js` y `lib/harness/` |
| `plugins/aether-codex/lib/knowledge-server.js` | `7d189a8` | descartado | lo sustituye `scripts/mcp-server.js` (de `aether-agy` 67bc838); se conserva la lectura de `_meta.threadId` |
| `plugins/aether-codex/lib/knowledge.js` | `7d189a8` | descartado | memoria y lecciones del núcleo, por `aether_memory` |
| `plugins/aether-codex/lib/lead.js` | `7d189a8` | descartado | el diario daba por abierto el trabajo (C5); rigen `lib/approval.js` y `lib/autonomy.js` |
| `plugins/aether-codex/lib/metrics.js` | `7d189a8` | descartado | gasto del núcleo, con `lib/codex-spend.js` |
| `plugins/aether-codex/lib/notify.js` | `7d189a8` | descartado | avisos del propio flujo; sin contrato que los pida |
| `plugins/aether-codex/lib/private-paths.js` | `7d189a8` | descartado | clasificador sobre el texto del comando (C6); lo sustituye la regla sobre rutas resueltas de `lib/codex-credentials.js` |
| `plugins/aether-codex/lib/project.js` | `7d189a8` | descartado | puerto `lib/host/codex.js` (`dataDir`, `sessionId`) |
| `plugins/aether-codex/lib/requests.js` | `7d189a8` | descartado | autorización en terminal aparte; la sustituye el recibo (plan.md §6) |
| `plugins/aether-codex/lib/sandbox.js` | `7d189a8` | adaptador | `lib/codex-sandbox.js` (`runTest`); `workerCommand` se descarta: el trabajador usa el sandbox de `codex exec` |
| `plugins/aether-codex/lib/swarm.js` | `7d189a8` | descartado | escalera de 3 esfuerzos (C4); rigen `run.workflow.js` y `config/ladder.json` |
| `plugins/aether-codex/prompts/design/examiner.md` | `7d189a8` | descartado | roles del núcleo (`agents/*.md`) |
| `plugins/aether-codex/prompts/design/judge.md` | `7d189a8` | descartado | roles del núcleo (`agents/*.md`) |
| `plugins/aether-codex/prompts/design/writer-plan.md` | `7d189a8` | descartado | roles del núcleo (`agents/*.md`) |
| `plugins/aether-codex/prompts/design/writer-spec.md` | `7d189a8` | descartado | roles del núcleo (`agents/*.md`) |
| `plugins/aether-codex/skills/aether/SKILL.md` | `7d189a8` | descartado | lo sustituye `using-aether` del núcleo con las secciones de `text/` |
| `plugins/aether-codex/skills/aether/agents/openai.yaml` | `7d189a8` | descartado | metadato de la skill propia |
| `scripts/discovery.js` | `7d189a8` | descartado | empaquetado, instalación o validación propias; los instaladores son F6 |
| `scripts/import-core.js` | `7d189a8` | descartado | importador con parches; lo sustituye `scripts/assemble.js` |
| `scripts/install-local.sh` | `7d189a8` | descartado | empaquetado, instalación o validación propias; los instaladores son F6 |
| `scripts/offline-worker.js` | `7d189a8` | descartado | empaquetado, instalación o validación propias; los instaladores son F6 |
| `scripts/package.js` | `7d189a8` | descartado | empaquetado, instalación o validación propias; los instaladores son F6 |
| `scripts/smoke-install.sh` | `7d189a8` | descartado | empaquetado, instalación o validación propias; los instaladores son F6 |
| `scripts/validate.js` | `7d189a8` | descartado | empaquetado, instalación o validación propias; los instaladores son F6 |
| `tests/design.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/executors.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/fixture.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/host.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/knowledge.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/launcher.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/lead.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/lessons-history.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/pipeline.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/pricing.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |
| `tests/swarm.test.js` | `7d189a8` | descartado | probaba la reimplementación; sus contratos están en `tests/host-codex-*.test.js` |

## Traído de `aether-agy` `67bc838` (vía `hosts/agy/`)

`lib/mcp-tools.js`, `lib/config.js`, `scripts/mcp-server.js`, `bin/aether-config` y `text/sections/*.md`, adaptados a Codex. Son copias: un arreglo en los de `agy` debe repetirse aquí hasta que suban a `hosts/shared/`.

## Datos derivados

`config/pairs.json` es la tabla del núcleo con los grupos de cuota cambiados (`claude` externo, `codex` nativo); una prueba falla si sus cifras divergen. `config/lanes.json` es la del núcleo sin `codex`, con `claude`.

## Subió al núcleo

| Cambio | Motivo |
|---|---|
| `hooks/ops-command.mjs` y `workflows/run.workflow.js`: un modelo nativo puede llevar punto | `gpt-6.1-terra` se rechazaba y la superdelegación desde Codex nunca salía |
| `lib/lane-delegate.js` y `lib/report.js`: las pruebas corren por `host().runShell` | el sandbox de Codex las cubre; en Claude es el mismo `sh -c` |
