# Especificaciones de Aether

La [074](074-aether-2-monorepo/spec.md) reúne Claude Code, Antigravity CLI y Codex CLI en este repositorio. Sus [tareas](074-aether-2-monorepo/tasks.md#checklist) identifican la implementación. Para saber qué se comprobó con modelos reales, consulta la [matriz de anfitriones](../docs/guide/hosts.md#evidence-matrix).

## Qué mide cada evaluación

| Pregunta | Dónde buscar |
|---|---|
| ¿Quién eligió la ruta y quién hizo el trabajo? | [Eval del Lead](063-lead-eval/spec.md) y [decisión sobre la política](064-lead-orchestration/spec.md) |
| ¿Qué consume una sesión habitual? | [Medición local](065-organic-costs/spec.md) y [objetivos de superdelegación](069-escalera-aa/spec.md) |
| ¿Qué conocimiento se conserva al cambiar de CLI? | [Estudio histórico](070-paridad-lead/informe.md) y [comprobación del núcleo compartido](070-paridad-lead/spec.md) |
| ¿Cómo cambia la entrega al activar Aether en una misma CLI? | [Benchmark por pares](071-benchmark/spec.md) |
| ¿Qué capacidades de la integración se han observado en cada CLI? | [Resultados del monorepo](../docs/guide/hosts.md#recorded-live-runs) |

## Cómo leer el catálogo

[074 a 068](#aether-20-y-la-serie-1x) · [067 a 054](#estado-compartido-evaluación-y-mantenimiento) · [050 a 041](#ext-diseño-y-control-de-corridas) · [038 a 025](#enjambre-continuidad-y-calidad) · [024 a 013](#instalación-delegación-y-observación) · [012 a 001](#primeros-flujos-y-selección-de-ejecutores)

Cada fila enlaza la especificación original o, en los diseños breves, `design.md`. La versión corresponde a la entrega documentada en el [historial](../docs/changelog.md) o a la etiqueta de Git que contiene el trabajo. Ext identifica el plugin separado `aether-ext` de Claude Code. En la 074, 2.0.0 corresponde a los dos adaptadores.

Las tarjetas de intención, planes, cifras y listas antiguas conservan el contexto de su fecha. Una casilla vacía puede corresponder a trabajo publicado. Cada fila incluye una prueba local para consultar el comportamiento actual o confirmar la retirada de una función. La numeración conserva los saltos del repositorio.

### Aether 2.0 y la serie 1.x

| Especificación | Versión | Alcance y cambios posteriores | Prueba |
|---|---|---|---|
| [074 · Aether 2.0 en tres anfitriones](074-aether-2-monorepo/spec.md) | 2.0.0 | Integración en `main`. [Matriz en vivo](../docs/guide/hosts.md#evidence-matrix) por capacidad. | [lead-eval-hosts](../tests/lead-eval-hosts.test.js) |
| [073 · Reanudación e historial de lecciones](073-resume-and-lessons/spec.md) | 1.1.3 | Identidad de las causas entre anfitriones. | [lessons-history](../tests/lessons-history.test.js) |
| [072 · Confiabilidad de las sesiones](072-session-reliability/spec.md) | 1.1.2 | Mediciones incompletas y recuperación de registros. | [autonomy-integrity](../tests/autonomy-integrity.test.js) |
| [071 · Aether Benchmark](071-benchmark/spec.md) | 1.1.1 | Piloto y proyección. Sigue abierta la [comparación de sesiones largas](071-benchmark/tasks.md). | [benchmark](../tests/benchmark.test.js) |
| [070 · Paridad del Lead](070-paridad-lead/spec.md) | 1.1.1 | [Estudio con 1.1.0](070-paridad-lead/informe.md). La 074 evalúa la integración. | [lead-parity](../tests/lead-parity.test.js) |
| [069 · Niveles de superdelegación](069-escalera-aa/spec.md) | 1.1.0 | Objetivos independientes. Calibración aplazada. | [levels](../tests/levels.test.js) |
| [068 · Estabilización de Claude Code](068-estabilizacion-1-0/spec.md) | 1.0.0 | [Cierre de la versión](../docs/handoff/2026-12-21-aether-1.0.0.md). | [candidate-scenarios](../tests/candidate-scenarios.test.js) |

### Estado compartido, evaluación y mantenimiento

| Especificación | Versión | Alcance y cambios posteriores | Prueba |
|---|---|---|---|
| [067 · Continuidad de Astra](067-ext-astra/spec.md) | Ext 0.5.0 | Ext 0.5.1 cambió el umbral de compactación. | [aether-ext-astra](../tests/aether-ext-astra.test.js) |
| [066 · Lecciones por causa y trabajo](066-aprendizaje-por-causa/spec.md) | 0.55.0 | La 073 amplía el historial. | [lessons-cases](../tests/lessons-cases.test.js) |
| [065 · Costo y calidad en sesiones reales](065-organic-costs/spec.md) | 0.54.0 | Resúmenes locales para comparar versiones. | [observe-trends](../tests/observe-trends.test.js) |
| [064 · Orquestación del Lead](064-lead-orchestration/spec.md) | 0.54.0 | [Escenario 3](../docs/handoff/2026-12-16-eval-orquestacion-informe.md). Se mantuvo la política y T012 no aplicó. | [continuity-posttool](../tests/continuity-posttool.test.js) |
| [063 · Evaluación del Lead](063-lead-eval/spec.md) | 0.54.0 | Piloto y reserva. La 074 añade la serie `parity`. | [lead-eval](../tests/lead-eval.test.js) |
| [062 · Higiene de Git](062-git-hygiene/design.md) | 0.53.0 | Conservar ramas activas y trabajo pendiente. | [git-hygiene](../tests/git-hygiene.test.js) |
| [061 · Lecciones al cierre](061-lessons-settle/design.md) | 0.53.0 | La 066 agrupa hallazgos por causa. | [lessons-cycle](../tests/lessons-cycle.test.js) |
| [060 · Búsqueda e instalación de skills](060-busqueda-skills/spec.md) | 0.56.0 | Instalación revisada por proyecto. Los resultados de C9 dependen de cada proyecto. | [skill-auto](../tests/skill-auto.test.js) |
| [059 · Memoria compartida](059-shared-memory/spec.md) | 0.52.0 | Índices del dueño y del proyecto en `~/.aether/memory/`. | [memory](../tests/memory.test.js) |
| [058 · Registro de lecciones y errores](058-learning-and-errors/spec.md) | 0.51.0 | La 066 cambia el recuento de repeticiones. | [lessons](../tests/lessons.test.js) |
| [057 · Estado compartido entre CLI](057-harness-agnostic-state/spec.md) | 0.51.0 | La 070 comprueba el acceso entre proyectos y worktrees. | [harness-agnostic-state](../tests/harness-agnostic-state.test.js) |
| [056 · Fallos de prioridad alta y media](056-arreglos-alta-media/spec.md) | 0.51.0 | Correcciones adicionales en 0.52.1. | [autonomy-awake](../tests/autonomy-awake.test.js) |
| [055 · Compactación y resumen de Ext](055-ext-compact-recap/design.md) | Ext 0.3.7 | Sustituye R16 de la 047. | [aether-ext-module](../tests/aether-ext-module.test.js) |
| [054 · Fallos encontrados durante el uso](054-arreglos-de-uso/spec.md) | 0.50.0 | La versión incluye el cambio de #320 que el plan había apartado. | [guard-readonly](../tests/guard-readonly.test.js) |

### Ext, diseño y control de corridas

| Especificación | Versión | Alcance y cambios posteriores | Prueba |
|---|---|---|---|
| [050 · Instrucciones neutras de Ext](050-ext-neutral-prompt/design.md) | Ext 0.3.0 | Cambia el texto que recibe el modelo externo. | [aether-ext-protocol](../tests/aether-ext-protocol.test.js) |
| [049 · Selector de modelo de Ext](049-ext-model-picker/design.md) | Ext 0.2.0 | Cambio de modelo durante la conversación. | [aether-ext-models](../tests/aether-ext-models.test.js) |
| [048 · Neon y avisos de modelos](048-model-watch-neon/design.md) | 0.49.0 | Avisos persistentes y marcas de facturación. | [model-watch-dismiss](../tests/model-watch-dismiss.test.js) |
| [047 · Lead con otro modelo](047-lead-other-model/spec.md) | Ext 0.1.0 | Segundo plugin de Claude Code. Las 049, 050, 055 y 067 amplían el diseño. | [aether-ext-plugin](../tests/aether-ext-plugin.test.js) |
| [046 · Temas de búsqueda por intención](046-skill-topics-from-card/design.md) | 0.48.0 | La 060 amplía la búsqueda al proyecto. | [defect-046-skill-topics](../tests/defect-046-skill-topics.test.js) |
| [045 · Correcciones de cinco incidencias](045-defect-issues/spec.md) | 0.48.0 | Incluye la entrega de skills al delegado y al enjambre. | [defect-045-skill-delivery](../tests/defect-045-skill-delivery.test.js) |
| [044 · Turnos de diseño y revisiones](044-design-turns-and-reviews/spec.md) | 0.47.0 | La enmienda de reapertura salió en 0.47.1. | [delegate-auto-close](../tests/delegate-auto-close.test.js) |
| [043 · Modelos nuevos y límites de la corrida](043-new-models-and-run-fixes/spec.md) | 0.46.0 | Detección de cambios de catálogo. | [model-watch](../tests/model-watch.test.js) |
| [042 · Archivos a cargo y bloqueos](042-owns-and-blocked/design.md) | 0.45.0 | La pregunta del delegado y su parche vuelven al Lead. | [delegate-blocked](../tests/delegate-blocked.test.js) |
| [041 · Una corrida por sesión](041-run-per-session/spec.md) | 0.45.0 | Cada sesión conserva sus propios límites. | [autonomy-per-session](../tests/autonomy-per-session.test.js) |

### Enjambre, continuidad y calidad

| Especificación | Versión | Alcance y cambios posteriores | Prueba |
|---|---|---|---|
| [038 · Páginas de Artificial Analysis e Hydrogen](038-aa-pages-hydrogen/design.md) | 0.44.0 | Las páginas sustituyen la API para actualizar cifras. | [aa-pages](../tests/aa-pages.test.js) |
| [037 · Avisos de skills](037-skills-reinforcement/spec.md) | 0.43.0 | Refuerza la 030. | [continuity-posttool-skills](../tests/continuity-posttool-skills.test.js) |
| [036 · Fallos del enjambre y de los informes](036-open-issues-8/spec.md) | 0.42.0 | Incluye los tiempos del trabajo por unidad. | [report-timings](../tests/report-timings.test.js) |
| [035 · Ampliación de archivos a cargo](035-widen-owns/design.md) | 0.41.0 | Extiende la entrega de la 034. | [aether-wt-stuck](../tests/aether-wt-stuck.test.js) |
| [034 · Recuperación de unidades bloqueadas](034-unstick-unit/spec.md) | 0.40.0 | El resto del enjambre puede continuar. | [wt-stuck](../tests/wt-stuck.test.js) |
| [033 · Lectura de cambios locales](033-open-issues-a/design.md) | 0.39.0 | Copia de trabajo para delegados externos de lectura. | [delegate-snapshot](../tests/delegate-snapshot.test.js) |
| [032 · Escalera de Pareto](032-pareto-ladder/spec.md) | 0.37.0 | La 069 separa los objetivos de las tareas superdelegadas. | [pareto](../tests/pareto.test.js) |
| [031 · Controles sobre el trabajo del Lead](031-lead-behavior/spec.md) | 0.36.0 | Avisos de veredicto y límites de trabajo propio. | [delegate-mod](../tests/delegate-mod.test.js) |
| [030 · Skills, archivos y continuidad](030-skills-tree-continuity/spec.md) | 0.35.0 | Las 057 y 059 actualizan las ubicaciones. | [using-aether-030](../tests/using-aether-030.test.js) |
| [029 · Conservación del trabajo de diseño](029-seat-work-kept/design.md) | 0.34.0 | El Writer puede recuperar una entrega parcial. | [seat-partial](../tests/seat-partial.test.js) |
| [028 · Verificación de integraciones pendientes](028-merge-open-cases/design.md) | 0.32.1 | Comprobación con `aether-wt settle`. | [worktrees-merge](../tests/worktrees-merge.test.js) |
| [027 · Primera auditoría y modo plan](027-audit-fixes/spec.md) | 0.31.2 | La 054 ajusta las lecturas permitidas. | [guard-heredoc](../tests/guard-heredoc.test.js) |
| [026 · Auditoría del proyecto](026-project-audit/spec.md) | 0.31.0 | La reverificación se añadió en 0.32.0. | [audit-pipeline](../tests/audit-pipeline.test.js) |
| [025 · Instrucciones de arranque por partes](025-prompts-maintenance/design.md) | 0.30.1 | Entrega de las reglas del Lead en Claude Code. | [session-start-parts](../tests/session-start-parts.test.js) |

### Instalación, delegación y observación

| Especificación | Versión | Alcance y cambios posteriores | Prueba |
|---|---|---|---|
| [024 · Instalación, arranque y guías](024-install-launch-learn/spec.md) | 0.30.0 | La [prueba interactiva T21](024-install-launch-learn/tasks.md) quedó a cargo del dueño. | [launcher](../tests/launcher.test.js) |
| [023 · Actualización de cifras de modelos](023-aa-refresh/spec.md) | 0.28.0 | La 038 reemplaza el procedimiento original. | [refresh-lanes](../tests/refresh-lanes.test.js) |
| [022 · Codex como ejecutor externo](022-codex-harness/spec.md) | 0.27.0 | La 074 incorpora Codex también como anfitrión del Lead. | [harness-codex](../tests/harness-codex.test.js) |
| [021 · Autorización de modelo](021-owner-model-authorization/design.md) | 0.26.0 | En 0.32.0 se añadió la elección del esfuerzo. | [delegate-authorize](../tests/delegate-authorize.test.js) |
| [020 · Incidencias automáticas en desarrollo](020-dev-auto-issue/design.md) | 0.25.0 | Requiere que el dueño habilite la opción. | [observe-issue](../tests/observe-issue.test.js) |
| [019 · Escalera común del enjambre y los delegados](019-swarm-one-ladder/spec.md) | 0.24.0 | Las 032 y 069 revisan los peldaños y los objetivos. | [ladder-one-source](../tests/ladder-one-source.test.js) |
| [018 · Comandos entre comillas](018-guard-quoted-text/design.md) | 0.22.0 | Distingue texto literal y sustituciones ejecutables. | [guard](../tests/guard.test.js) |
| [017 · Limpieza para la apertura del proyecto](017-public-ready-cleanup/spec.md) | 0.22.0 | Retirada de `lanes` y `seats` como opciones. | [guards-layers](../tests/guards-layers.test.js) |
| [016 · Modelo y esfuerzo por rol](016-model-effort-policy/spec.md) | 0.21.0 | Las 019 y 032 cambian la política de escalado. | [ladder](../tests/ladder.test.js) |
| [015 · Observación en modo de desarrollo](015-observe-dev-switch/design.md) | 0.20.1 | Selección explícita del modo. | [observe](../tests/observe.test.js) |
| [014 · Autoobservación](014-self-observation/spec.md) | 0.20.0 | Las 015 y 020 delimitan el modo de desarrollo. | [observe-detect](../tests/observe-detect.test.js) |
| [013 · Escalera de delegados](013-delegate-ladder/spec.md) | 0.19.0 | Sustituye el decisor de la 006. | [delegate-task](../tests/delegate-task.test.js) |

### Primeros flujos y selección de ejecutores

| Especificación | Versión | Alcance y cambios posteriores | Prueba |
|---|---|---|---|
| [012 · Gasto de la sesión](012-session-cost/spec.md) | 0.17.0 | La 065 añade tendencias y la 072 distingue mediciones incompletas. | [spend](../tests/spend.test.js) |
| [011 · Freno de cuota](011-quota-brake/spec.md) | 0.16.0 | Pausa y reanudación de corridas. | [quota-brake](../tests/quota-brake.test.js) |
| [010 · Delegados que editan](010-delegates-that-edit/spec.md) | 0.15.0 | La 013 incorpora los veredictos a la escalera. | [delegate-approve](../tests/delegate-approve.test.js) |
| [009 · Superdelegación](009-superdelegation/spec.md) | 0.14.0 | Reúne la selección de carriles y puestos de diseño. | [superdelegation](../tests/superdelegation.test.js) |
| [008 · Muse como ejecutor externo](008-muse-harness/spec.md) | 0.13.0 | Adaptador de llamadas a Muse. | [harness-muse](../tests/harness-muse.test.js) |
| [007 · Primer arranque](007-first-setup/design.md) | 0.12.4 | La 024 cambió el nombre de la skill a `setup`. | [first-setup](../tests/first-setup.test.js) |
| [006 · Decisor de delegados](006-delegate-router/spec.md) | 0.12.0 | Retirado en 0.19.0 por la 013. | [router-removed](../tests/router-removed.test.js) |
| [005 · Flujo de diseño](005-aether-design/spec.md) | 0.11.0 | La 074 ejecuta el mismo flujo en los tres anfitriones. | [workflow-design](../tests/workflow-design.test.js) |
| [004 · Documentación y guía de inicio](004-docs-reconciliation/spec.md) | 0.11.0 | Comprobación de referencias contra el árbol. | [docs-facts](../tests/docs-facts.test.js) |
| [003 · Tres rutas del Lead](003-super-lead/spec.md) | 0.10.0 | La 013 pasa la selección de modelo al sistema. | [continuity-posttool](../tests/continuity-posttool.test.js) |
| [002 · Carriles según cuota](002-quota-aware-lanes/spec.md) | 0.10.0 | La 009 modifica la prioridad de selección. | [lane-quota](../tests/lane-quota.test.js) |
| [001 · Puestos de diseño](001-design-seats/spec.md) | 0.9.0 | La 009 sustituye los perfiles iniciales. | [seats-design](../tests/seats-design.test.js) |
