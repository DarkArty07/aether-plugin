# Plan: estabilizar Aether 1.0.0 para Claude Code

- Spec: `specs/068-estabilizacion-1-0/spec.md` (C1 a C6, R1 a R19, S1 a S13). Este plan no repite la spec: cada decisión cita sus criterios.
- Las líneas de código son posiciones de lectura del 2026-12-20 sobre `release/1.0.0` (496d951); las tareas las confirman antes de editar.
- Línea base medida hoy en esta rama: `npm test` 6001 de 6001 en verde, 212 s. `npm run test:mod`: 216 de 216 en el plugin `aether` y 25 de 25 en `aether-ext`; `npm run validate` pasa (con los dos avisos aceptados). Medido hoy en esta rama: R19 no parte de ninguna falla previa y el plan no añade tareas de corrección.

## Technical context

- Node.js 22, CommonJS, sin dependencias. Pruebas con `node:test` (`npm test`), mods con `claude plugin test` (`npm run test:mod`), validación con `npm run validate`.
- Módulos que se tocan: `plugins/aether/lib/{autonomy,autonomy-command,guard,pending,lessons,worktrees,plan-compile}.js`, `plugins/aether/workflows/run.workflow.js`, el mod `plugins/aether/hooks/ops-command.mjs` (lista de órdenes que `ops` acepta) y, solo si la verificación de C5 muestra un impedimento real, `skill-auto.js`, `model-listing.js`, `harness/codex.js`, `wt-gate.js`, `ladder.js`.
- Pruebas sobre repositorios desechables de `tests/helpers.js` (`tempDir`, `makeRepo`) y agentes simulados de `tests/workflow-harness.js`. Ninguna prueba nueva toca registros reales, la red ni un proveedor de pago (R4, R14).
- Utilidades que se reutilizan y no se reescriben: `withLock` y `writeAtomic` (`lib/common.js`), `mergeWindows` y `awakeGapsAt` (`lib/autonomy.js`), `delegateAttemptWindows` y `readAllEntries` (`lib/delegate-log.js`), `launchRefusal` como única puerta de rechazo, `reviewScope` y la puerta `input.review === true || launchComplete()` del flujo, `git apply` de `lib/lane-work.js`.
- No existe `.specify/memory/constitution.md`. Las reglas del repositorio que cuentan: `.specify/plan-rules.json` (registro de módulos y bins nuevos en `docs/reference/components.md`; este plan no crea ninguno) y las pruebas de documentación de `tests/docs-facts.test.js`.

## Gate

| Comprobación | Resultado |
| --- | --- |
| No hay constitución del proyecto; no hay principios que comprobar uno por uno. | pass (no aplica) |
| Nothing speculative, and nothing for a hypothetical need. | pass: cada cambio nombra su requisito; lo que depende de un diagnóstico sin confirmar (#384, #394, los issues de C5) se condiciona a una prueba que primero lo reproduce |
| No abstraction, option, file or dependency that no requirement asks for. | pass: sin dependencias nuevas; el único archivo nuevo de producto es el guion de R17; los campos y pasos añadidos están en `## Complexity` con su requisito |
| La superficie no cambia fuera de lo pedido: no se añaden clases de acciones al guard, ni verbos nuevos a los bins, ni módulos nuevos en `lib/` (R5, R13). | pass |

## Design

### D1. El tiempo trabajado no retrocede por un latido tardío (R1, S1). Serves: C1

La causa más probable de #394: `recordBeat` cierra el hueco `[último latido, ahora]` cuando el latido siguiente llega más de `AWAKE_GAP_MS` (10 min) después, y un enjambre que trabaja dentro de un turno largo no deja latidos. La corrida pasa a `paused` horas en las que se integró trabajo.

Decisión: el hueco se recorta contra el trabajo acreditado que cae dentro de él, sin borrar una suspensión larga que tenga trabajo antes y después (un enjambre corre dentro de una sola llamada del flujo y no manda latidos; al despertar, las integraciones llegan antes del siguiente latido). Regla: sean `desde` y `hasta` los extremos del hueco y `m1 … mk` las marcas de trabajo acreditado dentro de `(desde, hasta)`, en orden. Sin marcas, el hueco se conserva entero, como hoy. Con marcas: (a) cada tramo entre puntos consecutivos de `desde, m1, …, mk` que dure más de `WORK_GAP_MS` (60 min, constante privada de `autonomy.js`, muy por encima de la separación de unos 15 min de las integraciones del caso #394) se conserva como suspensión; los demás estuvieron despiertos; (b) el tramo final `[mk, hasta]` se conserva solo si dura más de `AWAKE_GAP_MS`. Así 13 integraciones espaciadas unos 15 min no dejan hueco, y una suspensión de 11 h entre trabajo anterior y posterior sigue descontándose (#357).

- Trabajo acreditado, leído en el momento de cerrar el hueco: (a) las marcas de tiempo de los lanzamientos y resultados del registro de delegados de las sesiones de la corrida (`delegate-log.js`), y (b) las fechas de modificación de los archivos bajo `.aether/runs/<id>/` de las corridas de enjambre cuya sesión de lanzamiento es de la corrida (o no registra sesión), que cubren las integraciones, los veredictos de la escalera y los resultados.
- El recorte se calcula y se **guarda** al cerrar el hueco en `recordBeat`, en `awake.json`. Así el tiempo no vuelve a crecer si luego `aether-report finalize` borra el directorio de la corrida de enjambre (C1: «no retroceden por perder evidencia»). El hueco provisional que `awakeGapsAt` devuelve durante la gracia usa el mismo recorte, solo en lectura.
- `pausedMsOf` no cambia: sigue uniendo con `mergeWindows` las pausas de cuota y las suspensiones, de modo que dos pausas solapadas cuentan una vez. Los huecos que ya escribió una versión anterior se leen igual y no se reescriben.
- Límite conocido: una suspensión real de `WORK_GAP_MS` o menos no se descuenta (es el error seguro: la corrida llega antes al tope de horas), y un tramo de más de `WORK_GAP_MS` sin marca de trabajo entre dos marcas se descuenta aunque el enjambre trabajara (el error contrario, acotado: solo un trabajo que no toca ningún archivo ni registro durante más de una hora). El umbral es una constante, reversible.

### D2. El gasto de la corrida se atribuye una vez y no baja al finalizar (R2, S2). Serves: C1

#384: `usd.spent` pasó de 124.03 a 36.98 al ejecutar `aether-report finalize`, que borra `.aether/runs/<id>/`. `swarmSpend` ya lee los registros `finalized` de `runs.jsonl` (`finalizedRecords`, `report.js`), así que el figura se pierde en otro punto. Hipótesis a descartar con la prueba, en este orden: (1) `finalize` escribe el registro en el directorio compartido (`run.sharedDir()`, `~/.aether`) o en `options.dataDir`, y `swarmSpend`, que recibe un `dataDir` explícito, lee `sharedReadDirs(env, dataDir)`, que con directorio explícito no incluye el directorio compartido salvo `AETHER_SHARED_DIR`; (2) el registro no pasa el filtro de ventana o de sesión (`inWindow`, `matchesSession`) cuando `report.speed.run.start` o la sesión de lanzamiento no coinciden; (3) `keep` descarta el registro por no traer `lanes.totals.run.totalUsd`.

Decisión: la tarea empieza con una prueba que reproduce el descenso con evidencia sintética (una corrida abierta, un enjambre con figura conocida, `finalize`, y `status` antes y después) y corrige la causa que la prueba muestre, en `autonomy.js` o en la lectura de `report.js`/`run.js`. No se añade ninguna marca persistente de «máximo visto»: si la causa raíz se corrige, no hace falta, y la regla de atribución única (`keep` por identificador de corrida, mayor lectura) ya evita contar dos veces.

Matriz de pruebas de atribución (S2): el registro está en el directorio compartido por defecto; el registro está solo en el directorio privado; el mismo registro en ambos cuenta una vez; una configuración explícita (`AETHER_DATA_DIR` propio) no lee registros de otro directorio; una sesión ajena y un repositorio ajeno no se suman.

### D3. Estado y rechazo coinciden en cada tope (R3, S3). Serves: C1

`statusOfRun` fija `stop` (`quota`, `time`, `cost`) y `launchRefusal` lo consume, de modo que por construcción coinciden. El riesgo está en los llamadores y en los caminos que no pasan por ahí (`delegate-task.js:716`, `plan-compile.js:335`, `seat-calls.js:114`, `delegate-chain.js:97`, `delegate-run.js:314`, y `/aether:design`, que el mapa no confirmó en `design.workflow.js`).

Decisión: una prueba de paridad por tope y por puerta (`aether-delegate begin`, `aether-plan compile`, la apertura de `/aether:design` por `seat-calls`/`design.workflow.js`) con el mismo estado sintético, en ambos sentidos: con `stop` el lanzamiento se rechaza con el mensaje de ese tope; sin `stop` no se rechaza. La parte medible del estado es `stop` y el motivo del rechazo, no un texto fijo. Si una puerta no usa `launchRefusal`, se la lleva a `launchRefusal` (única puerta); no se crea otra.

### D4. Un registro de pendientes que falla no abre la acción (R5, S4, S5). Serves: C2

`recordAndDecide` (`guard.js:1387`) hace `if (!appendPending(...)) return null`: en `enforce` una acción irreversible sin permiso pasa si el pendiente no se puede escribir.

Decisión: cuando `mode === 'enforce'` y `appendPending` devuelve `false`, la función devuelve una negación con un motivo que dice que el pendiente no pudo anotarse y que la acción sigue denegada; en `mode === 'log'` sigue devolviendo `null`. No cambia nada más: ni la clasificación, ni las clases, ni las acciones autorizadas (`granted`), ni las lecturas, ni la inactividad fuera de una sesión Lead (que el guard decide antes de llegar aquí). Un fallo del propio registro cuenta igual: `ensureExcluded` y `appendPending` corren dentro de un `try`, y una excepción en `enforce` también niega (hoy `decideBash` captura toda excepción y deja pasar). Ninguna ruta del guard llama a `readPending` antes de `recordAndDecide` (lo usan `skill-auto.js` y `observe-read.js`, fuera de la decisión), así que un `.aether/pending.jsonl` que es un directorio no lanza `EISDIR` antes; la prueba lo confirma. `repoPaths` que falla sigue devolviendo `null` (no es una acción identificada como irreversible en un repositorio).

### D5. Retiro de pendientes sin pérdida (R6, S6). Serves: C2

`removePending` lee una foto de `pending.jsonl` y la reescribe con archivo temporal y `renameSync`: una entrada añadida entre los dos pasos se pierde, de cualquier clase.

Decisión: `removePending` y `appendPending` toman el mismo bloqueo `withLock(pendingFile(mainRoot), …)` de `common.js`. El bloqueo es el existente, de mejor esfuerzo (si no se obtiene en `waitMs`, la función corre sin él), así que el guard no se bloquea nunca; la espera solo ocurre bajo contención real. `drainPendingSkills` no cambia: su predicado de igualdad JSON sigue igual.

### D6. Libro de lecciones sin escrituras perdidas (R7, S7). Serves: C3

`recordLesson`, `recordCases`, `retireLesson`, `pruneLessons`, `promoteLesson` y `restoreArchived` leen todas las filas, cambian una y reescriben con `writeLessons` (`writeAtomic`): dos operaciones simultáneas pierden una. Y `capturePending`/`appendPending` añaden a la lista mientras `ingestPending` la renombra a `.work`.

Decisión: un único ayudante interno de `lessons.js`, `withLedger(ledgerRoot, fn)`, que es `withLock(lessonsPath(ledgerRoot), fn)`, envuelve cada lectura-modificación-escritura del libro; y la lista de pendientes toma `withLock(pendingPath(mainRoot), …)` en las añadiduras (`appendPending`, `capturePending`) y alrededor del `renameSync` a `.work` y de la lectura de la copia. El bloqueo no es reentrante: el ayudante no se anida (una operación que escribe el libro y añade a pendientes toma un bloqueo por vez, no ambos a la vez). `writeAtomic` ya impide que un lector vea un archivo a medias; el bloqueo cierra la pérdida de actualizaciones. Los datos de antes de 1.0.0 no cambian de formato.

### D7. Restaurar no mezcla copias de trabajo (R8, S8). Serves: C3

El libro vive en la copia de trabajo (`ledgerRoot`) y el archivo `archive` en el checkout principal (`mainRoot`), indexado por `id`. `restoreArchived` toma la **última** entrada de archivo con ese `id`, sea de la copia que sea, y la escribe sobre la fila vigente sin guardarla.

Decisión: (a) las entradas de archivo de una lección nuevas llevan el campo `ledger` con la ruta real de la copia de trabajo cuyo libro cambió; (b) `restoreArchived` elige la última entrada de ese `id` cuyo `ledger` es el de la copia que restaura, y solo si ninguna lleva `ledger` (datos anteriores a 1.0.0) usa la última sin `ledger`; una entrada con `ledger` de otra copia nunca se usa; (c) antes de reemplazar una fila vigente distinta, la archiva con la razón `restored-over` y su `ledger`, de modo que la versión vigente queda recuperable; (d) todo dentro de `withLedger` (D6). De #392 y #393 solo estos riesgos de integridad.

### D8. Reanudar una unidad con la base avanzada (R9, S9). Serves: C4

`ensure` reutiliza el worktree o la rama de una unidad guardada sin traer lo que otras unidades integraron: el nuevo intento se evalúa sobre una base vieja.

Decisión en dos partes.
- `ensure` (`worktrees.js`), cuando la rama de la unidad ya existía, comprueba si contiene la punta de la rama de integración; si no, la combina (`git merge --no-edit <integración>` en el worktree de la unidad, después de `commitOwnedWork`, que ya conserva el trabajo propio). El resultado añade campos **solo cuando algo ocurre**: `advanced: true`, o `conflict: [archivos]` con el merge ya abortado (`git merge --abort`) y la rama y el worktree intactos, de modo que las pruebas actuales de `ensure` (`deepEqual` con `created: false`) siguen igual. El parche de `patches/<tarea>.patch` no se toca. Un cambio local que impide el merge se informa como `conflict`.
- El flujo (`run.workflow.js`), en `work(unit)` y antes de `unit.attempts++`, para una unidad con `view.attempts > 0` (una unidad ya intentada, es decir, reanudada) llama por `ops` a `aether-wt ensure <run> <unidad>` y lee el JSON. `ensure` ya es un verbo de `bin/aether-wt`, pero el mod solo ejecuta las órdenes de la lista de `COMMANDS['aether-wt']` en `hooks/ops-command.mjs` y hoy no incluye `ensure`: se añade `{ checks: [word('ensure'), is(RUN), is(TASK)] }` (la misma forma que `status`/`salvage`/`remove`), con su prueba en `tests/ops-command.test.js` y en `hooks/ops.test.ts` (`npm run test:mod`). Sin esto el arnés de pruebas respondería y una corrida real rechazaría el paso. Con `conflict`, termina la unidad con `finish(unit, 'blocked', 'blocked-base-conflict: …')` sin contar intento ni registrarlo en la escalera: no cuenta contra la calidad del agente ni asciende. El motivo no está en `STUCK_REASONS`, así que no abre la espera del Lead, y la rama y el parche quedan para recuperar (con `workLocationHint`).
- Una unidad con rama guardada pero sin intento registrado no pasa por el paso previo; el `ensure` de su implementador avanza la base igualmente (comparte la función), y un `conflict` ahí lo ve el implementador como salida del `ensure`. Se acepta porque la escalera de esa unidad no tiene aún intentos que proteger (ver Risks).

### D9. La revisión final espera a todo el plan (R10, S10). Serves: C4

`launchComplete()` solo cuenta las unidades de este lanzamiento: una tanda `--only` que integra todo lo suyo dispara la revisión con unidades del plan sin hacer.

Decisión: `aether-plan compile` añade a los argumentos del flujo `planTasks`, la lista de ids de todas las tareas del plan (`parsed.tasks`). `launchComplete()` exige además que cada id de `planTasks` esté integrado en este lanzamiento, en `earlierUnits` o en `alreadyMerged`. Sin `planTasks` (argumentos de un compile anterior) conserva el comportamiento actual. `input.review === true` sigue forzando la revisión. `reviewScope()` ya reúne lo integrado de este lanzamiento y de los anteriores, así que el cierre revisa el conjunto una sola vez. Una ejecución completa (sin `--only`) tiene `planTasks` igual al conjunto de sus unidades y no cambia. `readArgs` valida `planTasks` como lista de ids con `TASK_ID`.

### D10. Flujo de tres tareas por tandas con interrupción (R11, S9, S10). Serves: C4

Una prueba nueva de flujo con `tests/workflow-harness.js`: tres tareas, tanda 1 con `--only task-1,task-2`, una interrupción, tanda 2 con la base avanzada por una integración a mano y `--only task-3`. Comprueba D8 (la unidad reanudada pasa por `ensure`; un conflicto la bloquea sin intento en la escalera) y D9 (la tanda 1 difiere la revisión; la tanda 2 revisa una vez todo el conjunto). El arnés responde `ensure` como una orden más de `aether-wt`.

### D11. Verificación por issue de C5 (R12, R13, R14, S11). Serves: C5

Cada issue tiene su prueba, en un archivo propio de `tests/` con un encabezado fijo que es la nota de evidencia:

    // #NNN <real | no real | no verificable con sustitutos>. <el riesgo en una línea>.
    // Evidencia: <qué prueba lo muestra, o el límite verificado con sustitutos y qué falta del proveedor real>.

La prueba afirma el comportamiento correcto. Si pasa sin cambios, el issue es «no real» y la prueba queda como su evidencia. Si falla, el issue es «real»: solo se corrige si toca la protección de datos, la vigencia de límites, la verificación del trabajo o la certificación (R13); si no, se deja la prueba marcada como `todo` documentada y se informa. Sin llamadas de pago: Codex y los proveedores se sustituyen por dobles (`harness-codex.test.js` ya muestra la forma) y no se ejecutan `bin/aether-lane` ni `scripts/lane-smoke.js`. No se abre ningún permiso global de sandbox: `codex.js:114-119` (red solo para llamadas que editan) no se toca salvo que la prueba muestre un impedimento real y el cambio sea acotado a ese caso.

Aspectos que cada prueba debe cubrir, tomados de R12:

- #344 atribución del gasto en segundo plano; #223 alcance y revocación de permisos (`autonomy.js:419`, `:431`; el registro es `.aether/autonomy/grants.json`, `{ grants, revoked }`, y un permiso tiene `scope` `repo` (por defecto, vale para cualquier sesión del repositorio) o `session` (vale solo para esa sesión); `revoke` sin `all` quita solo los permisos de sesión de la clase de esa sesión; la prueba fija ese contrato actual y no inventa un alcance por sesión para los permisos de repositorio); #368 un rechazo de apertura (`launchRefusal`, `autonomy.js:1446`) no deja una autonomía ficticia.
- #321 revisión al instalar skills (`skill-auto.js:275`) y entorno del listado de modelos (`lib/model-listing.js`).
- #362 temporales propios de las pruebas (`tests/helpers.js:68`, `:84`) y #385 independencia de variables de sesión heredadas (`CLAUDE_CODE_SESSION_ID`, `CODEX_SESSION_ID`, `AGY_SESSION_ID`; la repro del issue falla 5 pruebas con un id sintético en el entorno).
- #396 bloqueo real frente a restricciones del ejecutor de Codex (la tarea con prueba completa que falla por la sandbox) y validación en el anfitrión.
- #360 una puerta cortada por tiempo bajo carga de la máquina frente a un defecto del trabajo (`ladder.js:17` `GATE_CUT`, `wt-gate.js:18`).

Los comentarios en los issues los publica el Lead al cierre (spec, Assumptions): ninguna tarea escribe en GitHub ni crea notas en `specs/`.

### D12. Entornos desechables: instalación, actualización y vuelta atrás (R17, S12, S13). Serves: C6

Un guion `scripts/rollout-check.js` (fuera de `npm test`; muestra la forma de llamar a la CLI como `scripts/validate.js`). Crea clones locales (`git clone --local`) del repositorio: uno en `fd0ff21` (0.56.0) y otro en el commit candidato. Cada entorno usa su propio `CLAUDE_CONFIG_DIR`, `HOME` y `AETHER_DATA_DIR` bajo un directorio temporal. Tres entornos: limpio (instala la candidata), actualización (instala 0.56.0, siembra estado, instala la candidata) y vuelta atrás (reinstala el clon 0.56.0 sobre el entorno actualizado). La instalación va por `claude plugin marketplace add <ruta>`; no usa red, ni la etiqueta `aether--v1.0.0`, ni el procedimiento de `maintenance.md`. El estado sembrado antes de actualizar: opciones, `autonomy` (permisos), `~/.aether/memory/`, `.agents/lessons.jsonl`, un plan en `specs/`, `.aether/continuity/`. Después de actualizar y de volver atrás se comparan por contenido: lo sembrado sigue ahí y el registro de permisos no gana entradas. Imprime una línea por comprobación (`ok`/`FAIL`) y sale distinto de cero si alguna falla. Lo ejecuta el Lead al cierre sobre el commit candidato y cita su salida en la evidencia de C6.

### D13. Pruebas con agentes y ejecutor simulados (R18, S13). Serves: C6

Un archivo nuevo, `tests/candidate-scenarios.test.js`, que agrupa en cuatro pruebas lo que ya tienen sus dobles sin repetir las suites: sesión no Lead sin efectos (reutiliza la forma de `dormant-030.test.js` para el guard, el inicio de sesión y `aether-observe`), uso directo del Lead con `aether-delegate begin` y veredicto, delegación con `runDelegate` simulado sin ejecutor externo (solo Claude) y con uno simulado, y un swarm completo con `runWorkflow` solo Claude y con `lane` simulado (`onPairs`). Sin llamadas reales.

### D14. Versión, contrato y documentación 1.x (R15, R16, S12). Serves: C6

- Documentación primero (R16): `docs/contributing.md` reemplaza la política de la línea 118 por la de 1.x (una versión menor no rompe el contrato compatible; solo una mayor puede; el soporte a otros anfitriones llega en versiones mayores) y actualiza el procedimiento de la sección Release; `docs/guide/maintenance.md` declara el contrato 1.x (bins `aether-*`, formato de `spec/plan/tasks`, opciones de `userConfig`, formatos de `~/.aether/` y `.agents/`), la actualización desde 0.56.0 y la vuelta atrás a 0.56.0 (reinstalar 0.56.0; los datos de 1.0.0 solo se garantizan legibles hasta lo que 0.56.0 ya lee). El ejemplo de etiqueta de `maintenance.md` (líneas 27, 74, 82) no se toca.
- Versión después (R15), al final, para que el registro de cambios cuente lo corregido: `plugin.json`, `tests/launcher.test.js:130-132`, `README.md:14` y `:16`, entrada 1.0.0 encima de la 0.56.0 en `docs/changelog.md` (la 0.56.0 y la historia quedan), `site/index.html:86` y `:413`, `docs/roadmap.md:3` y `:9`, `tests/codex-release.test.js:10-35` y `tests/docs-facts.test.js:660`. La cadena de changelog de `docs-facts` (664-684) no se toca. `plugins/aether-ext` no cambia. La prueba de `docs-facts.test.js:797` que fija la frase de la política 0.x se actualiza con la de 1.x.

### D15. Cierre de la candidata (R19). Serves: C6

No es una tarea del enjambre: la corre el Lead sobre el commit final, con las puertas existentes: `npm run check` completo, `aether-exam` (examen independiente) y la revisión final del flujo del swarm. Una falla que ya existía antes de este trabajo se corrige igual (tarea de corrección que añade el Lead, con su archivo en Owns).

## Task decomposition (para `tasks.md`)

Orden y dependencias; las que no tienen flecha son independientes.

| Tarea | Requisitos | Depende de | Razón de la dependencia |
| --- | --- | --- | --- |
| T1 horas suspendidas | R1, R4 | ninguna | |
| T2 gasto de la corrida | R2, R4 | T1 | ambos cambian `autonomy.js` |
| T3 paridad de topes | R3, R4 | T2 | `autonomy.js` y el gasto deben estar cerrados antes de fijar el estado de `cost` |
| T4 guard en enforce | R5 | ninguna | |
| T5 retiro de pendientes | R6 | ninguna | |
| T6 libro de lecciones | R7 | ninguna | |
| T7 restaurar lecciones | R8 | T6 | mismo archivo y usa `withLedger` |
| T8 `ensure` avanza la base | R9 | ninguna | |
| T9 revisión final por plan | R10 | ninguna | |
| T10 flujo reanuda y bloquea | R9, R19 | T8, T9 | usa el contrato de `ensure`; mismo `run.workflow.js` que T9; añade `ensure` a la lista del mod y corre `npm run test:mod` |
| T11 prueba de tandas | R11 | T10 | prueba R9 y R10 juntos |
| T12 C5 autonomía | R12, R13, R14 | T3 | #344, #223 y #368 viven en `autonomy.js` |
| T13 C5 skills | R12, R13, R14 | T5 | #321 usa `skill-auto.js` y su retiro |
| T14 C5 entorno de pruebas | R12, R13, R14 | ninguna | #362 y #385 en `tests/helpers.js` |
| T15 C5 Codex | R12, R13, R14 | ninguna | #396 |
| T16 C5 puerta bajo carga | R12, R13, R14 | ninguna | #360 |
| T17 escenarios simulados | R18 | T10 | usa el `ensure` del arnés |
| T18 guion de entornos | R17 | ninguna | |
| T19 documentación 1.x | R16 | ninguna | |
| T20 versión 1.0.0 | R15 | T11, T12, T13, T14, T15, T16, T17, T19 | el changelog cuenta lo corregido y comparte `docs-facts.test.js` con T19 |

## Files

Crea:
- `tests/c5-autonomy.test.js`, `tests/c5-skills.test.js`, `tests/c5-test-env.test.js`, `tests/c5-codex.test.js`, `tests/c5-gate-load.test.js`: una prueba y una nota de evidencia por issue de C5 (D11).
- `tests/workflow-resume-batches.test.js`: R11 (D10).
- `tests/candidate-scenarios.test.js`: R18 (D13).
- `scripts/rollout-check.js`: R17 (D12).

Cambia:
- `plugins/aether/lib/autonomy.js`, `autonomy-command.js` (pasa `dataDir` a `recordBeat`): D1 a D3, y D11 si #344, #223 o #368 son reales. Pruebas: `tests/autonomy-awake.test.js`, `autonomy-spend-once.test.js`, `autonomy-swarm-spend.test.js`, `autonomy-abandoned-run.test.js`, `autonomy.test.js`, `autonomy-per-session.test.js`, `autonomy-refusal.test.js`, `aether-plan.test.js`, `workflow-stuck.test.js`, `aether-wt-stuck.test.js`.
- `plugins/aether/lib/report.js`, `run.js`: solo si D2 muestra allí la causa (lectura de registros finalizados). Pruebas que lo fijan: `harness-agnostic-state.test.js`, `wt-sweep.test.js`.
- `plugins/aether/lib/guard.js` y `tests/guard-merge-main.test.js`, `guard-skills.test.js`, `guard.test.js`: D4.
- `plugins/aether/lib/pending.js`, `tests/pending.test.js`, `tests/skill-auto.test.js`: D5.
- `plugins/aether/lib/lessons.js`, `tests/lessons.test.js`, `tests/lessons-cycle.test.js`: D6 y D7.
- `plugins/aether/lib/worktrees.js`, `tests/worktrees-ensure.test.js`, `tests/aether-wt.test.js`: D8 (parte `ensure`).
- `plugins/aether/hooks/ops-command.mjs`, `tests/ops-command.test.js`, `plugins/aether/hooks/ops.test.ts`: D8 (la orden `aether-wt ensure` entra en la lista de `ops`).
- `plugins/aether/lib/plan-compile.js`, `plugins/aether/workflows/run.workflow.js`, `tests/workflow-harness.js` (responde `ensure`), `tests/aether-plan.test.js`, `tests/workflow-review-once.test.js`, `workflow-review-scope.test.js`, `workflow-final-review-cycle.test.js`, `workflow-block-hint.test.js`, `workflow-ladder.test.js`, `workflow-foreign-tests.test.js`, `workflow-stuck.test.js`: D8 (parte del flujo) y D9.
- `plugins/aether/lib/skill-auto.js`, `model-listing.js`, `harness/codex.js`, `wt-gate.js`, `ladder.js`, `tests/helpers.js` y las pruebas de cada uno (`model-listing.test.js`, `harness-codex.test.js`, `wt-gate.test.js`, `ladder-gate-cut.test.js`): solo si D11 muestra un impedimento real.
- `docs/contributing.md`, `docs/guide/maintenance.md`: D14 (R16).
- `plugins/aether/.claude-plugin/plugin.json`, `README.md`, `docs/changelog.md`, `docs/roadmap.md`, `site/index.html`, `tests/launcher.test.js`, `tests/codex-release.test.js`, `tests/docs-facts.test.js`, `tests/site.test.js`: D14 (R15 y la frase de R16).

No cambia: `plugins/aether-ext/**`, `codex.js:114-119` (salvo lo dicho), `docs/guide/maintenance.md` líneas 27, 74 y 82, la cadena de changelog de `docs-facts.test.js` 664-684.

## Verification

Comando de pruebas: `npm test` (línea base 6001 de 6001). Cierre: `npm run check` (`npm test`, `npm run test:mod`, `npm run validate`).

| Criterio | Qué lo prueba |
| --- | --- |
| C1 | `autonomy-awake.test.js`: 13 integraciones en una ventana sin pausa de cuota y con latido tardío no descuentan 3 h 23 min 52 s; una suspensión sin trabajo se conserva; una suspensión de 11 h con trabajo antes y después se conserva; dos pausas solapadas cuentan una vez. `autonomy-spend-once.test.js`: el gasto de 124.03 no baja a 36.98 tras finalizar y cada llamada cuenta una vez, con la matriz de D2. Una prueba de paridad por tope y puerta (D3), en ambos sentidos. Todo con evidencia sintética y `AETHER_DATA_DIR` temporal. |
| C2 | `guard`: en `enforce` con `.aether/pending.jsonl` imposible de escribir (un directorio en su lugar) la acción irreversible sin permiso queda denegada; en `log`, con acción autorizada, con lectura legítima y en sesión no Lead, nada cambia. `pending`: un retiro y una añadidura de otra clase simultáneos conservan ambas (procesos hijos reales). |
| C3 | `lessons`: dos operaciones simultáneas (procesos hijos) sobre el mismo libro conservan ambas actualizaciones y el historial; un lector en bucle nunca ve JSON roto; archivos con entradas sin `ledger` (anteriores) se leen y restauran. Restaurar con dos copias de trabajo del mismo identificador no mezcla historiales y deja recuperable la versión vigente. |
| C4 | `worktrees-ensure.test.js`: base avanzada, `advanced`; conflicto, `conflict` y rama intacta. `tests/workflow-resume-batches.test.js`: tres tareas, dos tandas `--only`, interrupción y reanudación; sin revisión en la primera, una en la última; la unidad con conflicto queda bloqueada sin intento en la escalera. |
| C5 | Cinco archivos `tests/c5-*.test.js` con una nota de evidencia por issue en su encabezado (D11). El Lead las publica como comentario de cada issue. |
| C6 | `scripts/rollout-check.js` (salida registrada), `candidate-scenarios.test.js`, versión y documentación unificadas (`launcher`, `codex-release`, `docs-facts`, `site`), `aether-exam`, la revisión final y `npm run check` íntegro. |

## Deployment

El proyecto se publica, y es una acción irreversible. La spec la declara en `## Irreversible actions` (merge-main, push, publish) y ninguna tarea la ejecuta. La hace el Lead tras validar la candidata y con la autorización aparte del dueño:

1. integrar `release/1.0.0` en `main` (`git merge --no-ff release/1.0.0` o PR);
2. `git push origin main`;
3. `claude plugin tag plugins/aether` (etiqueta `aether--v1.0.0`) y `git push origin aether--v1.0.0`.

Comprobación: `claude plugin validate --strict` (ya en `npm run validate`) sobre el commit etiquetado, y que `git tag --list 'aether--v1.0.0'` apunte al commit que pasó `npm run check`. Actualizar el plugin del perfil real del dueño es una acción aparte con su autorización.

## Assumptions

- Los topes de C1 son tiempo, gasto y pausa de cuota; `launchRefusal` también devuelve `unreadable` (un estado de corrida ilegible), que no es un tope y queda fuera de la paridad.
- Trabajo acreditado (D1) = lanzamientos y resultados del registro de delegados de las sesiones de la corrida y fechas de modificación de los archivos de las corridas de enjambre de la corrida. Es una elección reversible: se puede ampliar a las fechas de los commits de integración.
- El recorte de D1 se guarda al cerrar el hueco; los huecos ya escritos no se corrigen retroactivamente.
- `planTasks` (D9) es la lista de todas las tareas del plan; una tarea que el Lead decide no ejecutar nunca exige `review: true` para la revisión final.
- La unidad reanudada se detecta por `view.attempts > 0` (D8); es reversible y conservadora.
- Las notas de evidencia de C5 viven en el encabezado de cada prueba y en el informe de la unidad; el Lead las publica en los issues (spec, Assumptions).
- El guion de R17 se prueba por las tareas con la CLI `claude` local, sin red; la corrida de cierre sobre el commit candidato es del Lead.
- «Vuelta atrás» significa reinstalar 0.56.0 y conservar los datos que 0.56.0 ya lee (spec, Assumptions).

## Risks

- **Diagnósticos sin confirmar.** El origen de #384 (`spendSplitOf` no lo explica del todo) y la causa de #394 son hipótesis; #360 no está ubicado en el código de la corrida (sí en `ladder.js:17` y `wt-gate.js:18`). Mitigación: cada una de esas tareas empieza con la prueba que reproduce el síntoma con evidencia sintética, y corrige donde la prueba lo muestre. Si no se reproduce, la nota de evidencia dice «no verificable con sustitutos» y no se cambia código.
- **Dos tareas sobre `autonomy.js` y una sobre `run.workflow.js` en cadena** (T1 a T3 y T9 a T11): alargan la ruta crítica. Se aceptan porque comparten archivo; el resto del plan es paralelo.
- **Latencia del guard.** El bloqueo de D5 está en la ruta de un hook. Es de mejor esfuerzo y solo espera bajo contención; una prueba mide que el guard con la lista libre no espera.
- **`ensure` en el flujo (D8).** Añade un paso de `ops` sin modelo por unidad reanudada, obliga a que el arnés responda `ensure` y a que el mod lo acepte (`ops-command.mjs`); la prueba de flujo comprueba que el texto exacto que envía el flujo lo reconoce `parseOpsPrompt`. Las pruebas de flujo que usan manejadores propios de `ops` pueden necesitar el caso; T10 las lista en Owns y corre el conjunto de `tests/workflow-*.test.js`.
- **Unidad con rama guardada sin intento registrado (D8).** No pasa por el paso previo; su conflicto lo ve el implementador. Si resulta frecuente, es una ampliación acotada: llamar siempre al paso previo.
- **R19: fallas que ya existían.** Las tres puertas de `npm run check` están en verde hoy en esta rama (`npm test` 6001, `npm run test:mod` 216 y 25, `npm run validate`), así que no hay tareas de corrección previas. T10 toca el mod y corre `test:mod`; el resto de R19 (examen, revisión final, `npm run check` sobre el commit final) es del Lead al cierre. Si una puerta falla después, el Lead añade la tarea de corrección.
- **R17 depende de la CLI `claude` y de cómo trata dos marketplaces del mismo nombre** en entornos separados; la tarea lo verifica empíricamente y, si la actualización por ruta local no es posible, lo informa en vez de sustituirla por red.
- **Sobre la spec.** Ninguna contradicción encontrada. Una observación: S3 pide que el estado indique el tope «si y solo si» se rechaza; hoy `isAetherSession` hace que una sesión que no es Lead no sea rechazada aunque la corrida tenga tope. La prueba de paridad se hace en sesión Lead, que es donde ambos existen.

## Complexity

| Violation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Lectura del trabajo acreditado (registro de delegados y fechas de archivos de corridas) y la constante `WORK_GAP_MS` en `recordBeat` | R1: sin ella no se distingue una suspensión real de un latido tardío, y sin el umbral entre marcas una suspensión nocturna con trabajo antes y después se perdería | Elevar `AWAKE_GAP_MS` o ignorar los huecos largos oculta las suspensiones reales (R1 exige conservarlas) |
| Campo `planTasks` en los argumentos del flujo | R10: el flujo no puede leer el disco y no sabe cuántas tareas tiene el plan entero | Deducirlo de `earlierUnits` falla cuando una tarea nunca se lanzó, que es el caso que R10 corrige |
| Paso `ensure` por `ops` en el flujo antes de un intento reanudado | R9: la base avanzada y el conflicto deben verse antes de contar el intento; el implementador no puede bloquear sin que el intento cuente contra la escalera | Dejarlo solo en el `ensure` del implementador hace que el conflicto aparezca como un intento fallido y suba la escalera |
| Campo `ledger` en las entradas de archivo de lecciones y bloqueo `withLedger` | R7 y R8: separar el historial por copia de trabajo y no perder escrituras simultáneas | Un archivo por copia de trabajo cambia el formato de datos escritos antes de 1.0.0, que R7 exige seguir leyendo |
| Bloqueo `withLock` en `appendPending` y `removePending` | R6: conservar una entrada que llega mientras se retira otra | Un registro con una sola línea por operación atómica no resuelve el retiro, que reescribe todo el archivo |
| `scripts/rollout-check.js` | R17: la comprobación necesita la CLI `claude` y no puede entrar en `npm test` | Una prueba de `npm test` exigiría la CLI en cada corrida y rompería la instalación sin ella |
