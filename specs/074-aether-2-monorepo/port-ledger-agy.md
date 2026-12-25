# Registro del port de agy (spec 074, task 7)

Origen: `aether-agy` `67bc838`, `plugins/aether-agy/`. Comparado el 2026-12-25 contra `plugins/aether/`. Aquí están los 117 archivos distintos o ausentes en el núcleo; los idénticos no se traen porque el ensamblador los toma del núcleo.

Sobre las mejoras propias de agy 0.2.x: la reanudación del swarm la cubre el diario de `aether-flow` (`resume`) y el historial de lecciones es el del núcleo. Las funciones que solo tenía la copia de agy en `lib/` (`ownsRefusedPlan`, `firstStartedAt`, `pendingRootOf`, `addQuotedPackages`, `leadMeasuredUsd`) aparecen en la historia del núcleo, así que no suben nada.

## Se queda en el adaptador (`hosts/agy/`) (24)

| Archivo | En el núcleo | Destino |
|---|---|---|
| `bin/aether-config` | ausente en el núcleo | igual |
| `config/defaults.json` | ausente en el núcleo | igual |
| `config/ladder.json` | distinto | reemplazo de datos (7 peldaños) |
| `config/lanes.json` | distinto | reemplazo de datos |
| `config/pairs.json` | distinto | reemplazo de datos |
| `launcher/aeth-agy` | ausente en el núcleo | igual |
| `lib/agy-hooks.js` | ausente en el núcleo | `lib/agy-hooks.js` (guard por `lib/agy-guard.js`) |
| `lib/agy-quotabrake.js` | ausente en el núcleo | `lib/agy-quotabrake.js` (con `quotaCacheFile`) |
| `lib/agy-spend.js` | ausente en el núcleo | igual |
| `lib/config.js` | ausente en el núcleo | igual |
| `lib/guard.js` | distinto | solo sus funciones de agy, en `lib/agy-guard.js`; el resto es el guard del núcleo (que ahora exporta sus lectores) |
| `lib/harness/agy.js` | distinto | solo `quotaCacheFile`, en `lib/agy-quotabrake.js`; el adaptador de carril es el del núcleo |
| `lib/mcp-tools.js` | ausente en el núcleo | `lib/mcp-tools.js` (contrato único, worktree obligatorio, `--agent`, `aether_flow`, `propose`/`approve`) |
| `lib/run.js` | distinto | solo `dataDir`, en `lib/host/agy.js`; lo demás, el del núcleo |
| `mcp_config.json` | ausente en el núcleo | `mcp_config.json` (suma `aether_flow` y `aether_autonomy`) |
| `plugin.json` | ausente en el núcleo | `plugin.json` (versión 2.0.0) |
| `scripts/hook-runner.js` | ausente en el núcleo | igual |
| `scripts/hooks/examiner.json` | ausente en el núcleo | igual |
| `scripts/hooks/implementer.json` | ausente en el núcleo | igual |
| `scripts/hooks/lead.json` | ausente en el núcleo | igual |
| `scripts/hooks/readonly.json` | ausente en el núcleo | igual |
| `scripts/hooks/writer.json` | ausente en el núcleo | igual |
| `scripts/mcp-server.js` | ausente en el núcleo | igual |
| `scripts/statusline-quota.js` | ausente en el núcleo | igual |

## Sube al núcleo (1)

| Archivo | En el núcleo | Destino |
|---|---|---|
| `lib/harness/claude.js` | ausente en el núcleo | `plugins/aether/lib/harness/claude.js` (carril externo, task 8) |

## Se descarta (92)

| Archivo | En el núcleo | Destino |
|---|---|---|
| `README.md` | ausente en el núcleo | manda el núcleo o el ensamblador |
| `agents/aether-examiner.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-implementer.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-judge.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-lead.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-mapper.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-reviewer.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-skill-reviewer.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-skill-scout.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-supervisor.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `agents/aether-writer.md` | ausente en el núcleo | el cuerpo sale del núcleo; la cabecera queda en `text/agents/` |
| `bin/aether-continuity` | distinto | manda el núcleo o el ensamblador |
| `bin/aether-delegate` | distinto | manda el núcleo o el ensamblador |
| `bin/aether-lessons` | distinto | manda el núcleo o el ensamblador |
| `bin/aether-plan` | distinto | manda el núcleo o el ensamblador |
| `bin/aether-report` | distinto | manda el núcleo o el ensamblador |
| `bin/aether-wt` | distinto | manda el núcleo o el ensamblador |
| `config/skills.json` | distinto | `techTerms` no lo lee el núcleo |
| `lib/audit-verify.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/autonomy-command.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/autonomy.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/bash-parse.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/common.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/continuity-hook.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/continuity-posttool.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/delegate-approve.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/delegate-authorize.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/delegate-chain.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/delegate-report.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/delegate-run.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/delegate-task.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/doctor.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/git-hygiene.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/git.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/harness/index.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/ladder.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/lane-calls.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/lane-command.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/lane-delegate.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/lane-pick.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/lane-work.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/lanes.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/model-listing.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/muse-models.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/observe-detect.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/observe-hook.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/observe-issue.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/observe.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/pairs.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/pareto.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/pending.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/plan-compile.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/plan-design.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/prices.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/report.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/router-pick.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/seats.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/session-start.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/session.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/skill-design.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/skill-install.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/skill-registry.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/skill-rules.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/skill-topics.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/spend.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/superdelegation.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/tree-map.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/voice.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/worktrees.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/wt-gate.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `lib/wt-ladder.js` | distinto | manda el núcleo: es la copia derivada (D1) |
| `skills/aether-art-direction/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-audit/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-audit/topics.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-autonomous-runs/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-constitution/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-designing/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-doctor/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-help/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-memory/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-models/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-plan/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-setup/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-skills/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-specify/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-swarm/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-tasks/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/aether-tidy/SKILL.md` | ausente en el núcleo | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `skills/using-aether/SKILL.md` | distinto | se genera desde la skill del núcleo con las sustituciones de `host.json` |
| `speckit/commands/speckit.tasks.md` | distinto | manda el del núcleo |
| `workflows/design.py` | ausente en el núcleo | lo sustituyen los workflows del núcleo con `aether-flow` (D2, D3, D4, D7) |
| `workflows/run.py` | ausente en el núcleo | lo sustituyen los workflows del núcleo con `aether-flow` (D2, D3, D4, D7) |
