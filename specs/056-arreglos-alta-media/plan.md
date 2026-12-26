# Plan 056: los issues abiertos de prioridad alta y media

- **Date:** 2026-12-11
- **Status:** Plan de la entrega 0.51.0. Véase el [estado de la especificación](spec.md).
- **Spec:** `specs/056-arreglos-alta-media/spec.md` (C1 a C14, R1 a R22). Este plan no repite la spec: cada decisión nombra los requisitos y criterios que sirve.

## Technical context

- **Pila.** Node.js 22, CommonJS, sin dependencias (`AGENTS.md`). La lógica va en `plugins/aether/lib/`, los bins solo leen argumentos (`tests/bins-thin.test.js`: cada bin de 160 líneas o menos y sin `fs` ni `child_process`). El mod (`plugins/aether/hooks/*.js|mjs|jsx`) nunca importa `lib/`: llama a los bins con `$.process.run`, y se prueba con `claude plugin test` (`npm run test:mod`), no con `npm test`.
- **Pruebas.** `npm test` (`node --test "tests/*.test.js"`) sobre repos desechables de `tests/helpers.js` (`tempDir`, `makeRepo`, que ya apunta `AETHER_LANES_CONFIG` a un archivo inexistente); los workflows corren con agentes de mentira. `npm run check` = `npm test` + `npm run test:mod` + `npm run validate`.
- **Reglas del plan** (`.specify/plan-rules.json`): todo módulo nuevo de `plugins/aether/lib/**` y todo bin nuevo se declara en `docs/reference/components.md`; una decisión nueva en `docs/decisions.md` mueve el rango que fijan `docs/index.md` y las pruebas de docs (hoy `A1–A143`, en `tests/docs-032.test.js`, `tests/docs-facts.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js` y `tests/aether-ext-docs.test.js`).
- **API del mod comprobada** en `plugins/aether/.claude-plugin/types/claude-code/index.d.ts` (archivo que Claude Code genera al cargar el mod, no se versiona y no está en este worktree; se leyó en el checkout principal): `$.ui.status(text|undefined)` es **una por plugin** («One per plugin; `undefined` removes it»); `$.clock.every(ms, fn)` (`:3458`) llama `fn` cada `ms` hasta `cancel()`, y una recarga del plugin cancela sus esperas pendientes; `$.clock.now()` devuelve ms de época; el evento `session.end` existe (`:4417`; `register.js:718` ya lo usa); `$.process.run(argv, {cwd, env, timeoutMs})` (`env` se superpone al del proceso anfitrión); `mock.clock` existe para probar (`hooks/quota-brake.test.ts`). Con esto queda cerrada la comprobación de la pregunta 9.
- **Estructura.** Sin constitución del proyecto (`.specify/memory/constitution.md` no existe). Una sola rama, `feat/056-arreglos-alta-media`, en su worktree.

## Gate

Sin constitución, los dos controles de la plantilla:

- `Nothing speculative, and nothing for a hypothetical need.` Resultado: **pasa.** Cada cambio sale de un criterio de la spec; lo que la spec deja a este plan (el nombre de la marca del despertador, la forma del comando de `--owns`, el valor de la lista vacía) se resuelve con el valor más pequeño que sirve y queda en Assumptions.
- `No abstraction, option, file or dependency that no requirement asks for.` Resultado: **pasa con cinco piezas justificadas en Complexity**: un verbo nuevo de `aether-autonomy` (R2), un módulo y un verbo de `aether-report` (R17), un tipo de línea del log de delegados (R9), un archivo de marcas del intento (R7) y una marca booleana en el evento de observación (R22). Ninguna es opcional para su requisito; se anotan porque la spec no las nombra.

## Design

Las decisiones van por requisito. Al final de la sección, «Orden y propiedad de archivos» dice qué decisiones comparten archivo, para que el reparto en tareas no ponga a dos escritores sobre el mismo.

### D1. `aether-wt watch` avisa mientras la espera sigue abierta (R1; Serves: C1)

Hoy `watchCommand` (`lib/wt-watch.js:145-165`) busca los registros `waiting` solo cuando la corrida no está en silencio (`if (!silent)`), y no mira si la espera sigue abierta: un registro `waiting` cuya espera ya cerró se anuncia como atasco abierto.

- Una espera está **abierta** cuando su registro está en `waiting` y `Date.parse(record.at) + stuckWaitSeconds * 1000 > now` (con el reloj inyectado de la vigilancia; `stuckWaitSeconds` de `loadSwarmConfig()`, que ya lo lee `wt-config.js`). Un registro `waiting` cuya espera ya cerró no se avisa.
- **La regla de silencio no cambia.** `wt-watch.js:166-167` dice que una unidad que dejó esperando una corrida muerta es un flujo muerto que nadie atenderá: una corrida en silencio informa silencio, no una unidad atascada. Con el reloj real, además, el registro vive en la carpeta de la corrida (`<run>/stuck/`), que `newestActivityMs` recorre: un registro de menos de `stuckWaitSeconds` (1800 s) es una escritura de menos de 1800 s, y `watchSilenceSeconds` es 2400 s, así que una espera abierta ya implica una corrida que no está en silencio. Invertir el orden solo cambiaría algo con un reloj inyectado o un salto de reloj, y entonces `at + 1800 > now` lee la espera como cerrada: no corrige nada real. Por eso el aviso de la primera espera abierta sigue dependiendo de que la corrida no esté en silencio.
- **Lo que sí cambia con el reloj real:** una espera cerrada ya no se anuncia como atasco abierto. Esa es la prueba que falla con el código actual.
- **La causa del issue no se reproduce desde el código** (la corrida `20261210-165712-b6d6`: task-32 se atascó, venció su espera de 30 minutos y la vigilancia relanzada no avisó). Primero se escribe la prueba de la secuencia (la vigilancia termina en silencio, se relanza, el registro nace después, con reloj real y con reloj inyectado); si el código actual ya la pasa, se informa y se conserva como prueba que fija el comportamiento. C1 se prueba así: una vigilancia relanzada con la espera abierta avisa (fija lo que ya hace) y una con la espera cerrada no avisa (lo nuevo). Si la causa real era otra (el salto de reloj de una suspensión estira la espera), D2 no la corrige y queda en Risks.
- No se toca `wt-stuck.js`: `stuckBegin` y `stuckWaitSeconds` conservan nombres y duración (Assumptions de la spec).
- **Pruebas existentes que cambian.** `tests/wt-watch.test.js` crea sus registros con `at: '2026-11-12T00:00:00.000Z'` y el reloj real: con la regla de espera abierta esa espera ya cerró. El ayudante `put` pasa a un `at` reciente; los demás casos no cambian (Task 1).

### D2. Las horas de la corrida no cuentan la suspensión (R2, R3; Serves: C2)

Pregunta 1, sin respuesta del dueño: se construye la recomendada, una **marca de vida del mod**, porque en WSL Windows pausa toda la máquina virtual y los relojes de Linux pueden no mostrar la pausa.

- **Quien escribe.** Un temporizador del mod (`plugins/aether/hooks/awake.mjs`, `registerAwake(on)`, una línea en `register.js`) que arma `$.clock.every(60_000, …)` cuando empieza la sesión del Lead (`classic.SessionStart` con `agent_type` `aether:lead`, como `registerPanel`) y lo cancela en `session.end`. Marca una vez al armarse, antes del primer tick, y luego en cada tick: llama `node bin/aether-autonomy beat --session <id>` con `$.process.run`; no llama al modelo ni lee `lib/`.
- **Qué escribe.** El verbo `beat` (lógica en `lib/autonomy.js`, bin delgado) busca la corrida abierta de esa sesión y escribe `awake.json` en la carpeta de la corrida (`.aether/autonomy/<id>/awake.json`; el nombre aparte evita chocar con el `heartbeat.json` que el enjambre escribe en `lib/run.js:68`). Forma: `{ "last": <ms>, "gaps": [[desde, hasta], …] }`. Si el hueco entre `last` y ahora pasa de 10 minutos, añade `[last, now]` a `gaps`; luego pone `last = now`. Eso incluye el hueco entre la última marca de una sesión cerrada y la primera de la sesión que retoma la corrida con `aether-autonomy continue`: también se descuenta (pregunta 8, el dueño eligió la opción a, «También se descuenta»). `aether-autonomy continue` también marca: `continueRun` (`lib/autonomy.js`) llama la misma lógica de `recordBeat` para la sesión nueva en cuanto vuelve a atar la corrida, de modo que el hueco de la sesión cerrada queda escrito en ese instante y no cuenta ni el minuto hasta el primer tick (si no, `statusOfRun` podría dar `stop = 'time'` y pedir al Lead cerrar la corrida en su tope justo después de retomarla). Sin corrida abierta de esa sesión no hace nada. `awake.json` no cuenta como actividad para `lastActivity` (que solo mira `diary` y `run.json`).
- **Quién descuenta.** `pausedMsOf(run, now)` de `lib/autonomy.js:825` suma hoy los intervalos de `quotaPauses`; pasa a unir (`mergeWindows`, ya usado) esos intervalos con los `gaps` de `awake.json`, de modo que una suspensión dentro de una pausa de cuota no se cuenta dos veces. `statusOfRun` (`:1275-1295`) lee `awake.json` con el `paths` que ya recibe y entrega la unión; `hours.elapsed` baja por ello y `hours.paused` (R3) la incluye, sin campo nuevo.
- **Sin hueco no se descuenta nada**, y una espera larga con la máquina despierta cuenta completa: el temporizador sigue escribiendo la marca cada minuto, así que no hay hueco. Si el mod no corre (sesión sin mod) no hay marca y todo queda como hoy. Mientras la sesión está cerrada no hay marcas, y el hueco hasta la primera marca de la sesión que retoma la corrida se descuenta (pregunta 8a).
- **No se espeja en `lib/run-timings.js`**: sus intervalos (`quotaIntervals`, `timingWallMs`) miden esperas del enjambre, no las horas de la corrida autónoma, y R3 pide solo la cifra `paused` del estado de la corrida.

### D3. El paso de ops lo contesta el mod aunque el prompt nombre los bins de otra versión (R4; Serves: C3)

Pregunta 5: el dueño eligió la recomendada, «El mod contesta el paso (Recomendado)», y con esa respuesta dio el sí que afloja la regla de la issue 008. Las otras dos opciones (reintento que estrecha C3, o dejar #356 fuera) quedan descartadas.

El mod ya corre el comando en `command.cwd` y, si ese directorio no existe, en la raíz del proyecto (`hooks/register.js` `opsCwd`, probado en `hooks/ops.test.ts:247`). El fallo del issue («Working directory … no longer exists») ocurre en la **ruta del modelo**: cuando el mod declina el prompt, el agente ops lo corre con su Bash, y el Bash muere antes de ejecutar el `cd` si la shell del agente quedó en un worktree borrado. Hoy el mod declina un prompt cuando `binDir` (la forma `PATH='<dir>/bin':"$PATH" …` de la issue 008) no es el `bin` del propio mod (`register.js` `opsCommand`, `:299`); una corrida compilada con otra versión, como la del issue, cae siempre ahí. `agent()` de un workflow no admite `cwd` (`docs/claude-code-research.md` F26), así que el workflow no puede fijar el directorio del agente; el mod sí.

- **Cambio.** `opsCommand` deja de devolver `null` cuando `binDir` es otro: devuelve el comando con su `binDir`. En el paso que lo corre (`register.js:731`) el ejecutable es `<binDir ?? $.plugin.root + '/bin'>/<bin>`, con `node` y por ruta, que es como la issue 008 manda correr los bins de la versión que compiló; así el mod sigue usando los bins de esa versión y no los suyos. El `cwd` sigue siendo `opsCwd(command.cwd)`: el del comando mientras exista y, si no, `CLAUDE_PROJECT_DIR`. No se cambia `PATH`: los bins llaman a `lib/` por ruta.
- **El directorio debe parecer una instalación de Aether.** El parser solo asegura la forma del texto; el mod nunca corre un programa de un directorio tomado de un prompt sin comprobarlo. Antes de correrlo exige con `$.fs.exists` que existan `<binDir>/../.claude-plugin/plugin.json` y `<binDir>/<bin>` (la disposición de un plugin instalado, también en el caché de plugins); si no, el paso pasa al modelo como hoy. Es una comprobación de existencia: no prueba que el plugin sea el de Aether (Risks).
- **Lo que no cambia.** `hooks/ops-command.mjs` (su `COMMAND_LINE` ya acepta solo un `binDir` sin comilla que termina en `/bin` y solo los cuatro bins de su lista), `opsPrompt` y el workflow. Un `binDir` que no existe hace fallar la carga del bin (`LOAD_FAILURE`): el respaldo de hoy entrega el prompt al modelo.
- **Prueba primero** en `hooks/ops.test.ts` (`claude plugin test`): prompt con la forma `PATH` de otra versión y `cwd` que ya no existe → el mod lo corre con el bin de esa versión en la raíz del proyecto y no hace ninguna petición al modelo; un `binDir` sin `.claude-plugin/plugin.json` al lado no se corre.
- **Spec.** La spec se enmendó (C3, R4, Assumptions) para decir lo que se construye: el mod contesta el paso en `opsCwd`; el workflow no cambia y no hay prueba a nivel del workflow.
- **Límite.** Con la opción `ops` apagada (decisión del dueño, `plugin.json`) el paso lo corre el modelo como antes, y R4 no se cumple ahí (Risks).

### D4. `time --output` cuenta como escritura de su destino (R5; Serves: C4)

- `lib/bash-parse.js`: `time` deja de estar en `PLAIN_WRAPPERS` (hoy `time -o f cat x` lee `f` como el comando, `:48-51`). Una función de opciones de `time` reconoce las formas de R5: `-o <ruta>`, `-o<ruta>`, `--output=<ruta>`, `--output <ruta>`, las abreviaturas únicas de `getopt` (`--o`, `--ou`, `--out`, `--outp`, `--outpu`), `-a`/`--append` (sin valor), `-p`, `-v`, `-q`, y los grupos (`-ao <ruta>`); `-f`/`--format` toman un valor que no es destino. Devuelve el resto de palabras (lo que hoy da `dropWrappers`) y los destinos de salida; se exporta una vista de esos destinos (`wrapperOutputs(words)`).
- `lib/guard.js`: `writeTargets` (`:1003-1007`) añade esos destinos también cuando el comando es de lectura (`READ_COMMANDS`, hoy solo cuentan las redirecciones), y `segmentTargets` (`:1144-1151`) los añade en la rama `exempt` (un `find` de solo lectura tras `time`). Con eso `claudeConfigWrite` (`:1010-1023`) y las demás reglas de escritura los ven como a una redirección. `isReadSegment` (`:784-800`) ya trata el prefijo con `-` como «no es lectura»: no cambia, y `time` sin opción sobre una lectura sigue pasando.
- Los demás envoltorios (`sudo`, `env`, `timeout`, `nice`, `nohup`, `exec`, `command`, `builtin`) no cambian.

### D5. `/aether:design` acepta `harnesses: ""` con superdelegation apagada (R6; Serves: C5)

Elección del dueño pendiente (pregunta 3); se construye la recomendada.

- `workflows/design.workflow.js:273`: `harnesses` se acepta si `HARNESSES` lo cumple, o si es la cadena vacía y `superdelegation` es `off`; con superdelegation `on` la lista vacía se sigue rechazando. `ARGS_SHAPE` (`:250`) lo dice.
- `:718`: con la lista vacía el comando del asiento lleva `--harnesses none` en lugar de una opción sin valor. Con superdelegation apagada la lista no la lee nadie (los asientos solo la consultan con `on`), y `none` cumple el formato que ya validan `hooks/ops-command.mjs:51`, `lib/seat-calls.js:37` y `:95`, de modo que **el mod y el comando del asiento no cambian**.

### D6. El rescate detiene todo el árbol del intento (R7; Serves: C6)

`stopRunFile` (`lib/delegate-run.js:502-540`) solo recibe el archivo del run (`{ pid, startedAt, attempt }`) y hoy sale sin hacer nada cuando el pid ya no existe, que es justo el caso de `died` (`wait`, `:436-455`): el corredor murió y sus hijos quedan huérfanos, de modo que recorrer los descendientes del pid no encuentra nada. Un hijo que salió de su grupo (agy lanza sus comandos en sesiones propias) se queda vivo.

- **Qué intentos llevan marca `AETHER_LANE_CALL`** (leído en el código): el delegado de solo lectura en otro harness (`lib/delegate-calls.js:282`, `marker = delegate/${id}`, pasado a `laneEnv` en `:174`; ya lo usan `killGroup` y `lanes.killMarked(marker)` en `:296` y `:341`) y el delegado que edita, cuyas llamadas de lane llevan `<runId>/<call>` (`lib/lane-calls.js:144`) con un `runId` nuevo por intento (`lib/lane-delegate.js:420`, que acepta `deps.newRunId`). Un intento nativo de Claude no pasa por `laneEnv`: no lleva marca, y solo se le alcanza por los descendientes mientras su corredor vive.
- **Cómo aprende la parada la marca.** El proceso `aether-delegate run` (`runTask`) escribe, al empezar el intento, un archivo aparte `run/<clave>.marks` (extensión distinta de `.json`, para que `stopAll` no lo tome por un archivo de run y para no competir con el `run/<clave>.json` que `start` escribe tras el spawn) con `{ markers: ['delegate/<id>'], prefixes: ['<runId de lane>/'] }`. Para el delegado que edita, `runEdits` genera el `runId` con `run.newRunId()` y lo pasa por `deps.newRunId` a `delegateCommand`, de modo que el prefijo se conoce antes de que nazca una llamada. `delegate-calls.js` exporta `delegateMarker(id)` y lo usa en `:282`; `delegate-run.js` usa la misma función (una sola definición del formato). `start` borra el archivo `.marks` del intento anterior al lanzar.
- `lib/lane-process.js` (familia `lane`, ya con `markedProcesses`/`killMarked`) gana el recorrido de descendientes por `/proc` (`descendantsOf(pid)`), tomado **antes** de enviar señales.
- `stopRunFile` termina el árbol: el pid (si vive y se verifica como hoy), sus descendientes, y los procesos que llevan las marcas del archivo `.marks` (`markedProcesses(marker)` y `markedProcesses(prefix, { prefix: true })`), con `SIGTERM`, la espera de gracia y `SIGKILL` a los que sigan. Cuando el pid ya no existe, sigue barriendo las marcas (hoy sale antes); su valor de retorno no cambia.
- `wait` que devuelve `died` barre las marcas del intento antes de entregar el control al rescate, y `start` que detiene la corrida de un intento anterior (`:119`) pasa por `stopRunFile`, que ya las barre. La marca es la del intento (`delegate/<id>` es la misma para todos los intentos de la tarea): se barre antes de lanzar el siguiente, nunca mientras un corredor del mismo intento vive.

### D7. Los resultados de `.aether/tmp/` se guardan antes de limpiar (R8; Serves: C6)

Hay dos limpiezas de worktree de un intento: la del delegado de solo lectura en otro harness (`lib/delegate-calls.js` `cleanUp`, `:293-300`, que hoy hace `removeWorktree`) y la del delegado que edita (`lib/lane-delegate.js` `salvagePatch`, `:208`, que hoy llama `wt.removeUnit`). Elección pendiente (pregunta 7): se cubren las dos.

- Un ayudante en `lib/common.js` copia `<worktree>/.aether/tmp/` a `<data dir>/delegates/kept/<clave-de-sesión-y-tarea>-<intento>/` (la clave que ya usa `delegate-log.fileKey` para los archivos del lanzamiento), antes de quitar el worktree, y devuelve la ruta o `null` si no había nada. Un fallo al copiar no impide la limpieza ni el resultado del intento.
- La ruta viaja en el `entry` del resultado como `kept` (`delegate-run.js`: `runReadOnly` y `runEdits` ya devuelven `entry`, que `runTask` esparce en la línea `result`), de modo que **la línea del log que cierra el intento dice dónde quedó**.

### D8. El log anota el inicio de cada corrida (R9; Serves: C6)

Elección del dueño pendiente (pregunta 2). «Corrida» es un proceso `aether-delegate run` (así numera el issue sus cuatro corridas). `runTask` (`lib/delegate-run.js:366`) escribe, antes de hacer nada, una línea `{ kind: 'run-start', time, session, task, attempt, run }` con `appendEntry` (no `appendOnce`: cada corrida deja la suya), donde `run` es `<pid>-<time>`. No se cambia la línea `launch` (una por intento, no por corrida).

- Los lectores del log que iteran por `kind` (`delegate-report.js`, `observe-*`, `spend.js`) deben ignorar el tipo nuevo; la tarea comprueba cada uno y lo fija con pruebas (`tests/delegate-report.test.js`).

### D9. Aprobar corrigiendo el Owns (R10, R11, R12; Serves: C7)

- **Comando** (forma que fija el plan, pregunta 6): `aether-delegate approve --task <id> [--worktree <path>] --owns <glob> [--owns <glob>]… --owns-reason <text>` y la misma pareja de opciones en `aether-delegate verdict --verdict approve`. Las dos opciones van juntas: una sola se rechaza.
- `lib/delegate-task.js` `verdict` y `approveError` (`:957-998`, `:860-900`) reciben `owns` y `ownsReason`. Con ellos, `approveError` **no usa el resultado en caché**: vuelve a medir `changedFiles(worktree, base)` contra el Owns corregido y **vuelve a correr las pruebas** (R11); sin worktree (o sin el de la unidad externa, `result.worktree`) rechaza con `NO_WORKTREE`. Un archivo fuera del Owns corregido rechaza la aprobación igual que hoy. El Owns corregido pasa por `ownsProblem` (`:66-72`).
- La línea `verdict` (`:994-997`) añade `ownsFix: { reason, from: <Owns del lanzamiento>, to: <Owns corregido> }`. No se llama a `ladderLib.judge` con otra cosa que `approve`: no hay intento nuevo ni cambio de peldaño.
- `lib/delegate-approve.js` `approve` (`:226-255`) pasa las opciones a `verdict`; una tarea de solo lectura con `--owns` se rechaza con un mensaje claro («el Owns solo se corrige en una tarea que edita; juzga esta con `aether-delegate verdict`»).
- **Hook de parada** (`lib/continuity-hook.js:87-121`, `delegate-report.js` `unverdictedDelegates`): una línea `verdict` aprobada ya cuenta como veredicto; la tarea lo fija con una prueba y solo toca el código si no fuera así.

### D10. Archivos generados por patrón (R13, R14, R15; Serves: C8)

- **Declaración** (R13): en `## Aether Execution` de `tasks.md`, una línea `- Generated files: \`*.uid\`` (uno o varios patrones separados por comas). `lib/plan.js` `parseExecution` la lee a `execution.generated` (lista, vacía por defecto) y añade error si un patrón está vacío, es absoluto, lleva `..` o `\`. `lib/plan-compile.js` (`:502`) escribe la lista en cada tarea compilada (`task.generated`), de modo que viaja en `graph.json`/`units.json` a todas las unidades.
- **Una sola regla** (R14, R15), en `lib/globs.js`: `ownsCover(file, owns, generated = [])` es verdadero si `matchesAny(file, owns)`, o si el archivo coincide con un patrón de `generated` y está **junto a un archivo del Owns**. «Coincide» compara el nombre base (el patrón `*.uid` casa `res/a.gd.uid`); un patrón con `/` se compara con la ruta entera. «Junto a» (supuesto de la spec: la misma carpeta) se calcula con la carpeta estática de cada entrada del Owns (la ruta hasta el primer segmento con comodín; si hay un `**` después, también sus subcarpetas): `res/a.gd` y `res/*.gd` dan `res`; `res/a.gd.uid` está junto, `otra/b.gd.uid` no.
- **Enjambre** (R14): `ownsCover(file, task.owns, task.generated)` en el filtro `outside` del merge (`lib/worktrees.js:915`), en `commitOwnedWork` (`:150`, para que el `.uid` se confirme con su unidad y no quede en `left`), en `wt-stuck.js:59-60`, en el control de `wt-gate.js:174` y en `lane-work.js:441`.
- **Delegados** (R15): `lib/delegate-checks.js` `checkEdits` gana el parámetro `generated`; sus tres llamadas (`delegate-run.js:235`, `delegate-task.js:874` y `:892`) lo pasan. Un delegado no tiene plan propio: lee la lista del plan de la feature actual con `readGenerated(cwd)` (en `lib/plan.js`: `.specify/feature.json` → `<feature_directory>/tasks.md` → `execution.generated`; sin archivo, sin línea o con error de lectura devuelve `[]`, que es el comportamiento de hoy).

### D11. Las propuestas de calibración usan 30 días (R16; Serves: C9)

`calibrationSignals` es pura y no conoce el reloj; el recorte va donde se arman sus entradas. `lib/observe-calibrate.js` exporta `CALIBRATION_DAYS = 30` y dos ayudantes puros, `recentEntries(delegateEntries, now, days)` (por `time`, número o ISO) y `recentSessions(sessions, now, days)` (por el `last` de cada sesión del resumen). `lib/observe-read.js` `readObservations` (`:329-345`) los aplica a `delegateEntries` y a las `sessions` que alimentan `totalsOf(…, 'lanes' | 'seats')` **solo para la calibración** (los demás detectores de `readObservations` no se tocan). Reutiliza la ventana de la poda (`pruneObserve`, `days = 30` en `observe-digest.js`) sin cambiarla.

### D12. El despertador del resumen no es una falta (R22; Serves: C14)

Elección pendiente (pregunta 4). La observación estándar no guarda texto (spec 014 R10), así que se guarda una **clase**, no el texto: `lib/observe-hook.js` (`:80-86`) pone `raw.summary = true` en el evento de un `ScheduleWakeup` cuyo `tool_input.prompt` empieza por el prefijo fijo `aether-summary:` (la regla del Lead de D14 lo escribe así) y no guarda más. `lib/observe-detect.js` `detectRuleBroken` (`:182-200`) salta los eventos con `summary === true`; cualquier otro `ScheduleWakeup` con un delegado abierto se cuenta como hoy, con el mismo id `rule-broken:no-wakeup-for-delegate:<session>`. Los casos existentes de `tests/observe-detect.test.js` (incluido el de dos despertadores) siguen pasando sin cambio; `tests/observe-issue.test.js` lee el mismo id.

### D13. Barra de avance del mod (R17, R18; Serves: C10)

`$.ui.status` es una por plugin y `aether-ext` ya usa la suya (`plugins/aether-ext/hooks/register.mjs:125-131`): **no hay conflicto y no se hace nada para evitarlo** (el supuesto de la spec lo prevé). La barra de Aether es la de su plugin.

- **Estado en disco, sin modelo.** Un módulo nuevo `lib/progress.js`, `progressOf({ cwd, dataDir, session, now })`, devuelve `{ active, text }`: 
  - **enjambre** de la sesión (`.aether/runs/*/state.json` con `session` igual, con `graph.json`, sin `launch-end.json`): unidades hechas = `worktrees.mergedUnits`, en curso = worktrees de unidad existentes (`.aether/worktrees/<run>/`) no fusionados, y el tiempo desde lo último que pasó = la escritura más reciente de la carpeta de la corrida (`wt-watch.newestWriteMs`);
  - **delegado** abierto de la sesión (línea `launch` sin veredicto de cierre en `log.jsonl`): solo el conteo de abiertos y el tiempo desde su última línea;
  - **corrida autónoma** abierta de la sesión: sus horas de `autonomy.status` y su tope.
  `active` es falso sin ninguno. El texto es una línea corta, p. ej. `Aether · enjambre 3 hechas, 2 en curso · último hace 4 min`.
- **Verbo.** `aether-report --progress [--session <id>]` imprime una línea JSON (mismo patrón que `--spend`, `bin/aether-report`).
- **Mod.** `plugins/aether/hooks/progress.mjs` (`registerProgress(on)`, una línea en `register.js`): en la sesión del Lead arma `$.clock.every(60_000, …)` que llama el verbo y hace `$.ui.status(text)` si `active`, o `$.ui.status(undefined)` si no (aparece sola con trabajo largo y se va al terminar, R18); se cancela en `session.end`. Cero llamadas al modelo.

### D14. Reglas del Lead: resumen cada 30 minutos (R19; Serves: C11)

`skills/using-aether/SKILL.md:116` («schedule no wakeup … The exception is the fallback of the `aether:autonomous-runs` skill») añade la excepción: mientras corre trabajo largo (un enjambre, un delegado o una corrida autónoma) el Lead programa **un** `ScheduleWakeup` de 1800 segundos cuyo `prompt` empieza por `aether-summary:`, escribe al dueño un resumen corto cuando despierta, reprograma otro mientras el trabajo siga y deja de hacerlo cuando termina; fuera de eso la regla no cambia. `skills/autonomous-runs/SKILL.md` repite la excepción para la corrida autónoma (la línea exacta se confirma al editar: el archivo no menciona `ScheduleWakeup` hoy). La skill de `using-aether` se inyecta en partes de 9 800 caracteres como máximo (`tests/session-start-parts.test.js`): el texto añadido va corto y la tarea mide el margen. Nada del sistema programa el aviso: lo único comprobable es el texto (`tests/using-aether-030.test.js`, `tests/skill-rules.test.js`, `tests/skill-idle.test.js`).

### D15. Documentación y registros (R20; Serves: C12)

- `docs/guide/delegates.md` (Owns corregido, `kept`, `run-start`, árbol detenido y el límite del intento nativo de Claude sin marca), `docs/guide/observe.md` (30 días, el despertador del resumen), `docs/guide/lanes.md` (archivos generados del plan, la barra, `watch`), `docs/guide/autonomy.md` (la suspensión no cuenta, `aether-autonomy beat`), `docs/guide/troubleshooting.md` (el mod contesta el paso de ops aunque el prompt nombre los bins de otra versión, `--harnesses none`), `docs/reference/components.md` (módulo `lib/progress.js`, verbo `beat`, verbo `--progress`, `hooks/awake.mjs`, `hooks/progress.mjs`).
- `docs/decisions.md`: **una** decisión nueva, **A144**, con las palabras del dueño de la tarjeta; mueve el rango a `A1–A144` en `docs/index.md` y en las cinco pruebas que lo fijan (ver Technical context).
- Sin cambio de versión ni de `docs/changelog.md`: el `Version X.Y.Z` de la primera línea lo fijan `plugin.json`, el pin de `tests/launcher.test.js` y el README, y la spec no sube la versión (Assumptions de la spec).

### D16. Pruebas sin llamadas reales (R21; Serves: C13)

Las pruebas nuevas usan `tests/helpers.js` (repos desechables, `AETHER_LANES_CONFIG` a un archivo inexistente), procesos de mentira y relojes inyectados (`now`, `sleep`, `mock.clock`). Ninguna llama a `scripts/lane-smoke.js` ni a un harness real. Al cerrar no hay etiqueta ni push.

### Orden y propiedad de archivos

Dos tareas de una misma ola no pueden poseer el mismo archivo; estos son los cruces, y el reparto en tareas los sirve con dependencias:

| Archivo | Decisiones | Orden |
| --- | --- | --- |
| `lib/delegate-run.js`, `lib/delegate-calls.js` | D6, D8, D7, D10 (R15, `:235`) | D6 → D8 → D7 → D10-delegados |
| `lib/delegate-task.js`, `lib/delegate-approve.js` | D9, D10 (R15) | D9 → D10-delegados |
| `lib/globs.js`, `lib/delegate-checks.js`, `lib/plan.js` | D10 (enjambre) y D10 (delegados) | D10-enjambre → D10-delegados |
| `hooks/register.js` | D2-mod (una línea), D3 (`opsCommand` y la línea que corre el comando), D13-mod (una línea) | D2-mod → D3 → D13-mod |
| `lib/autonomy.js`, `bin/aether-autonomy`, `lib/autonomy-command.js` | D2 | sola |
| `lib/observe-hook.js`, `lib/observe-detect.js` | D12 | sola; independiente de D14 porque el prefijo `aether-summary:` está fijado aquí |
| `docs/guide/*`, `docs/reference/components.md` | D15 (guías) | tras el código que describen |
| `docs/decisions.md`, `docs/index.md` y las pruebas que fijan el rango | D15 (A144) | sola; no depende del código |

Independientes entre sí desde el principio: D1, D2-lib, D4, D5, D6, D10-enjambre, D11, D12, D13-lib, D14.

## Files

Creados: `plugins/aether/hooks/awake.mjs` y `plugins/aether/hooks/awake.test.ts` (D2), `plugins/aether/hooks/progress.mjs` y `plugins/aether/hooks/progress.test.ts` (D13), `plugins/aether/lib/progress.js` (D13), y las pruebas nuevas de `tests/` de cada decisión.

Cambiados, con la decisión que los toca:

- `lib/wt-watch.js` (D1) · `lib/autonomy.js`, `lib/autonomy-command.js`, `bin/aether-autonomy` (D2) · `hooks/register.js` (D2 y D13: solo el `import` y la llamada de registro; D3: `opsCommand` y la línea que corre el comando) · `lib/bash-parse.js`, `lib/guard.js` (D4) · `workflows/design.workflow.js` (D5) · `lib/lane-process.js`, `lib/delegate-run.js` (D6, D7, D8, D10) · `lib/delegate-calls.js` (D6: `delegateMarker`; D7) · `lib/common.js`, `lib/lane-delegate.js` (D7) · `lib/delegate-task.js`, `lib/delegate-approve.js`, `bin/aether-delegate` (D9, D10) · `lib/plan.js`, `lib/plan-compile.js`, `lib/globs.js`, `lib/delegate-checks.js`, `lib/worktrees.js`, `lib/wt-stuck.js`, `lib/wt-gate.js`, `lib/lane-work.js` (D10) · `lib/observe-calibrate.js`, `lib/observe-read.js` (D11) · `lib/observe-hook.js`, `lib/observe-detect.js` (D12) · `bin/aether-report` (D13) · `skills/using-aether/SKILL.md`, `skills/autonomous-runs/SKILL.md` (D14) · las guías, `docs/reference/components.md`, `docs/decisions.md`, `docs/index.md` (D15).
- **Pruebas existentes que fijan lo que cambia** (van en el `Owns` de la tarea que lo cambia): `tests/wt-watch.test.js`, `tests/wt-stuck.test.js`, `tests/wt-stuck-sessions.test.js` (D1); `tests/autonomy.test.js`, `tests/autonomy-quota-sessions.test.js`, `tests/aether-autonomy.test.js`, `tests/report-timings.test.js` (D2); `hooks/ops.test.ts` (D3; `tests/ops-command.test.js` fija el parser, que no cambia); `tests/guard-readonly.test.js`, `tests/guard-claude.test.js`, `tests/bash-parse.test.js`, `tests/guard.test.js` (D4); `tests/workflow-design.test.js` (D5); `tests/delegate-run.test.js`, `tests/delegate-task.test.js`, `tests/delegate-report.test.js` (D6 a D8); `tests/delegate-approve.test.js`, `tests/delegate-approve-rerun.test.js`, `tests/continuity-posttool.test.js` (D9); `tests/aether-plan.test.js`, `tests/plan-rules.test.js`, `tests/plan-scope.test.js`, `tests/worktrees-merge.test.js`, `tests/delegate-checks.test.js`, `tests/workflow-stuck.test.js` (D10); `tests/observe-calibrate.test.js`, `tests/observe-digest.test.js` (D11); `tests/observe-detect.test.js`, `tests/observe-hook.test.js`, `tests/observe-issue.test.js` (D12); `tests/spend-bin.test.js` y las que fijan el uso de `aether-report` (D13); `tests/using-aether-030.test.js`, `tests/skill-rules.test.js`, `tests/skill-idle.test.js`, `tests/session-start-parts.test.js` (D14); `tests/docs-facts.test.js`, `tests/docs-032.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js`, `tests/aether-ext-docs.test.js`, `tests/observe-docs.test.js` (D15). El Writer de las tareas busca en `tests/` el texto viejo y los `readdirSync` de cada cambio antes de fijar los `Owns`.

## Verification

Comando de prueba del plan: `npm test`. Las pruebas del mod se corren con `npm run test:mod` (`claude plugin test plugins/aether` y `plugins/aether-ext`); lo corre el Lead al integrar, junto con `npm run validate`; el cierre es `npm run check` con código 0 (C12).

| Criterio | Qué lo prueba |
| --- | --- |
| C1 | `tests/wt-watch.test.js`: registro `waiting` con la espera cerrada (`at` de hace 31 min, reloj real) → no se avisa como atasco (falla con el código actual); registro `waiting` con la espera abierta y reloj inyectado a 29 y a 31 min de `at` → avisa y no avisa; la secuencia del issue (la vigilancia termina en silencio, se relanza, el registro nace después) → el aviso sale, y se informa si ya pasaba con el código actual. La corrida muerta (corrida en silencio con una espera abierta) sigue dando `silent`. |
| C2 | `tests/autonomy.test.js`: reloj de mentira que salta 11 h sin marca → `hours.elapsed` no sube esas 11 h y `hours.paused` las incluye; mismo reloj sin salto → horas completas; marcas cada minuto durante varias horas → horas completas; el hueco entre la última marca de una sesión cerrada y la primera de la sesión que retoma la corrida se descuenta (pregunta 8a). una corrida cerrada 11 h con tope de 8 h y retomada con `continue` no da `stop` justo después (`continueRun` marca). `hooks/awake.test.ts` (`claude plugin test`): el temporizador llama a `beat` al armarse y cada minuto, y se cancela con la sesión, sin llamar al modelo. |
| C3 | `hooks/ops.test.ts` (`claude plugin test`): prompt con la forma `PATH` de otra versión y el `cwd` del comando borrado → el mod corre el bin de esa versión en la raíz del proyecto y no hace ninguna petición al modelo; un `binDir` sin `.claude-plugin/plugin.json` al lado, o que no existe, pasa al modelo como hoy. No hay prueba a nivel del workflow: la spec se enmendó a lo construido. |
| C4 | `tests/guard-claude.test.js`, `tests/guard-readonly.test.js`, `tests/bash-parse.test.js`: cada forma de R5 hacia la configuración de Claude Code se rechaza como una redirección; `time cat x` pasa. |
| C5 | `tests/workflow-design.test.js`: `harnesses: ""` con `off` se acepta y la ronda del asiento corre con `--harnesses none`; con `on` se rechaza; `'AGY'` se sigue rechazando. |
| C6 | `tests/delegate-run.test.js`, `tests/delegate-task.test.js`: corredor de mentira que muere dejando un hijo marcado vivo en otra sesión (sobrevive hoy, porque el pid ya no existe) y un archivo en `.aether/tmp/` → tras `died` y al lanzar el rescate el hijo ya no corre; la copia existe bajo `<data dir>/delegates/kept/` tras la limpieza y la línea `result` la nombra; una línea `run-start` por corrida. |
| C7 | `tests/delegate-approve.test.js`, `tests/delegate-task.test.js`: aprobación con Owns corregido → verdict con `ownsFix`, sin intento ni cambio de peldaño; prueba en rojo → rechazada; archivo fuera del Owns corregido → rechazada; tarea de solo lectura → mensaje claro; el hook de parada deja de pedir el veredicto (`tests/continuity-posttool.test.js` o el de Stop que se localice). |
| C8 | `tests/aether-plan.test.js` (la línea se valida y llega a cada tarea), `tests/worktrees-merge.test.js` y `tests/delegate-checks.test.js` con un plan que declara `*.uid`: `res/a.gd.uid` junto al Owns pasa, `otra/b.gd.uid` no. |
| C9 | `tests/observe-calibrate.test.js` y un caso de `readObservations`: fallos de hace 40 días no producen propuesta, los mismos de hace 10 días sí. |
| C10 | `hooks/progress.test.ts`: estado de mentira con 3 hechas y 2 en curso → `$.ui.status` con los números y el tiempo; sin trabajo → `undefined`; cero peticiones al modelo. `tests/progress.test.js`: `progressOf` y `aether-report --progress`. |
| C11 | `tests/using-aether-030.test.js`, `tests/skill-rules.test.js`: el texto nombra los 30 minutos, el fin con el trabajo, la excepción y el prefijo; `tests/session-start-parts.test.js`: las partes siguen en 9 800 caracteres. |
| C12 | `npm run check` con código 0; `tests/docs-facts.test.js`, `tests/observe-docs.test.js`. |
| C13 | Todas las pruebas nuevas usan harnesses de mentira; `git tag` no gana etiquetas y la rama no está publicada. |
| C14 | `tests/observe-detect.test.js` (casos nuevos: despertador con `summary: true` no da hallazgo, uno cualquiera sí; los existentes sin cambio), `tests/observe-hook.test.js` (se guarda la marca y no el texto), `tests/observe-issue.test.js`. |

## Assumptions

- **D2.** Marca cada 60 s y umbral de hueco de 10 min; son constantes, reversibles. Todo hueco de más de 10 minutos entre dos marcas se descuenta, también el que hay entre cerrar una sesión y retomar la corrida (pregunta 8, opción a, elegida por el dueño).
- **D3.** El mod corre `node <binDir>/<bin>` sin tocar `PATH`; si no, `node <su propio bin>`. Reversible (pregunta 5).
- **D5.** El valor que lleva el comando del asiento con lista vacía es `none`, no la omisión de la opción. Reversible (pregunta 3).
- **D6.** Los hijos de un intento se reconocen por el árbol de `/proc` mientras su corredor vive y por la marca `AETHER_LANE_CALL` (la del delegado de solo lectura en otro harness y la de las llamadas de lane del que edita) cuando ya murió; un intento nativo de Claude no tiene marca. El archivo `run/<clave>.marks` es el nombre elegido, reversible. Solo Linux, como `lane-process.js`.
- **D7.** La carpeta de resultados guardados es `<data dir>/delegates/kept/<clave>-<intento>/`.
- **D8.** La línea nueva se llama `run-start` y su campo `run` es `<pid>-<time>`.
- **D9.** `--owns` repetible y `--owns-reason` en `approve` y en `verdict`; los dos juntos o ninguno.
- **D10.** La declaración vive en `## Aether Execution` de `tasks.md` como `- Generated files:`; «junto a» es la misma carpeta (o debajo, con `**`) de una entrada del Owns, como dice la spec; un patrón sin `/` se compara con el nombre base.
- **D11.** Los 30 días se cuentan desde el `now` con que se arma la lectura.
- **D12.** La marca del despertador del resumen es el prefijo `aether-summary:` en su `prompt`, guardado como el booleano `summary`.
- **D13.** La barra se refresca cada 60 s y es una línea; la unidad de un enjambre es la tarea del plan, la de un delegado suelto es solo el tiempo (supuesto de la spec).
- **D15.** Una sola decisión nueva, A144, para todo el lote.

## Risks

- **D1 puede no reproducir el fallo del issue.** El código ya avisa de un registro `waiting` cuando la corrida no está en silencio, y con el reloj real una espera abierta implica una corrida no silenciosa (el registro está en la carpeta de la corrida y `stuckWaitSeconds` 1800 < `watchSilenceSeconds` 2400). La causa real del issue (task-32 atascó, venció su espera, la vigilancia relanzada no avisó) no se ve desde el código. D1 no invierte la regla de la corrida muerta; solo deja de anunciar una espera cerrada. C1 con reloj real solo cambia ese caso; el resto se prueba con reloj inyectado. Si la causa fue un salto de reloj (la suspensión estira la espera y `at + stuckWaitSeconds` parece vencido), D2 no lo corrige y queda como observación del Lead.
- **D2 y la sesión cerrada (respuesta 8a).** Con todo hueco de más de 10 minutos descontado, una corrida que el dueño deja cerrada días no consume horas de su tope en ese tiempo: el tope de horas no la limita por tiempo de reloj. Es la opción que el dueño eligió; se dice en la guía de autonomía.
- **D3.** El workflow no puede fijar el directorio del agente ops (la causa está en su Bash), así que R4 solo se cumple cuando el mod contesta el paso. Tres límites: con la opción `ops` apagada lo corre el modelo, y un bin que no carga (`LOAD_FAILURE`) también pasa al modelo; ahí el fallo del issue puede repetirse, y es una decisión del dueño (opción `ops`) o un fallo ya raro. Lo que se afloja es la regla de la issue 008 (antes el mod declinaba un `binDir` ajeno): el mod ahora corre por ruta el bin que el prompt nombra, con las mismas garantías del parser (un `binDir` sin comilla, que termina en `/bin`, y solo los cuatro bins de su lista), y por eso la opción pide el sí del dueño (pregunta 5). El mod corre un programa de un directorio tomado del prompt: antes comprueba que el directorio tenga al lado `.claude-plugin/plugin.json` y que el bin exista, pero es solo existencia; un directorio que cumpla la forma sin ser Aether se correría, y el dueño acepta ese riesgo con su respuesta 5b (el prompt lo arma el workflow del enjambre, no un tercero). Si el dueño elige la opción a, C3 se estrecha a «se recupera al segundo intento» y la spec cambia.
- **D4.** Los destinos de `time` se leen por la gramática de `getopt` de GNU `time`; una variante BSD (`time -l`) no los tiene y no se trata. Riesgo de falsos rechazos si una opción valorada se interpreta mal: las pruebas de lectura (`time cat x` pasa) lo acotan.
- **D6.** Matar por marca alcanza a procesos del mismo usuario que hereden `AETHER_LANE_CALL` del intento; es la misma marca que `killMarked` ya usa para las llamadas de lane. Un intento nativo de Claude cuyo corredor murió no se puede alcanzar (sin marca, y sus hijos ya no cuelgan de su pid): se dice en la guía. El archivo `.marks` lo escribe el corredor al empezar; un corredor que murió antes de escribirlo no deja marcas que barrer.
- **D7.** La limpieza de un delegado que edita pasa por `wt.removeUnit` en `lane-delegate.js`; si el borrado ocurre también en otro camino (`aether-wt remove`) quedaría sin cubrir. Se declara en la prueba y en la guía, no se amplía.
- **D8.** Un tipo de línea nuevo en `log.jsonl` puede romper un lector que asume los tipos conocidos; por eso la tarea revisa cada lector y lo prueba.
- **D10.** `generated` viaja en `graph.json`; las corridas compiladas antes del cambio no lo traen y se comportan como hoy. Un delegado sin `.specify/feature.json` apuntando a un plan con la línea no cambia.
- **D13.** `mergedUnits` ejecuta git cada minuto por enjambre abierto; si pesa, el refresco se alarga (constante). `aether-ext` y Aether tendrán cada una su línea: si el cliente remoto del dueño no dibuja dos, el mensaje de 30 minutos (D14) cubre el hueco (supuesto de la spec).
- **D14.** El texto nuevo compite por los 9 800 caracteres de cada parte del arranque; si no cabe, se acorta el texto, no se sube el límite.
- **Validación.** La spec manda que `npm run check` pase, y `npm run validate` ya acepta dos advertencias nombradas (spec 054 R47); no se toca (#335 queda fuera).

## Questions for the owner

El dueño contestó el 2026-12-11 la 5 («El mod contesta el paso (Recomendado)», opción b) y la 8 («También se descuenta», opción a). Las preguntas 1, 2, 3, 4, 6 y 7 no las contestó: el plan construye la recomendada de cada una, como decisión reversible del Lead. Lo que la spec ya deja como aprobado por el dueño (alcance de #325, declaración de #350 por plan, el mensaje de 30 minutos como respaldo de la barra) no se vuelve a preguntar. Se contestan con el número y la letra, por ejemplo «1a, 2a, 5b».

1. **Cómo se detecta la suspensión de la máquina (D2, #357).**
   - a) Una marca de vida que escribe el mod cada minuto; un hueco de más de 10 minutos entre dos marcas es una suspensión. **Recomendada:** el mod vive con la sesión y no depende de cómo WSL maneje sus relojes (Windows pausa toda la máquina virtual). Cuesta un verbo `aether-autonomy beat` y un temporizador del mod.
   - b) Comparar el reloj con `/proc/uptime` al calcular las horas. Sin verbo ni temporizador, pero en WSL los relojes de Linux pueden no mostrar la pausa de Windows, y entonces no cumple C2.
   - c) Dejar #357 fuera de esta spec.
2. **Cómo se anota el inicio de cada corrida del delegado (D8, #336).**
   - a) Una línea nueva `run-start` en el log. **Recomendada:** cuenta corridas y muestra su solapamiento, que es lo que mide el issue.
   - b) Reutilizar la línea `launch`: no cambia el log, pero cuenta intentos, no corridas, y no muestra el solapamiento (no cumple R9).
   - c) Un archivo aparte por corrida bajo `<data dir>/delegates/`. Deja el log como está, pero hay que leer dos sitios para contar.
3. **Qué lleva el comando del asiento de diseño con la lista vacía (D5, #353).**
   - a) `--harnesses none`. **Recomendada:** el mod y el comando del asiento ya aceptan `none` y no cambian.
   - b) Omitir la opción: pide cambiar el parser del mod y `lib/seat-calls.js` para aceptar el comando más corto.
4. **Cómo distingue la observación el despertador del resumen (D12, #343).**
   - a) El prompt empieza por `aether-summary:` y se guarda solo un booleano `summary`. **Recomendada:** guarda una clase, nunca el texto (spec 014 R10).
   - b) Distinguirlo por su retardo de 1800 s: se guardaría el retardo, y otro despertador de 30 minutos quedaría sin contar.
   - c) Contarlo como falta y filtrarlo al abrir issues: la observación seguiría registrando faltas falsas.
5. **El paso de ops y la shell del Lead (D3, #356).**
   - a) Aceptar el reintento: el workflow reconoce el texto «Working directory … no longer exists» y repite el paso una vez (también en la pausa de plazo y en `stuck-tick`; su prueba va en `tests/run-workflow-paths.test.js`). Estrecha C3 a «se recupera al segundo intento» y la spec cambia: no cumple R4 como está escrito.
   - b) El mod contesta el prompt de ops aunque el `binDir` sea el de otra versión: corre por ruta el bin que el prompt nombra, en `opsCwd` (el directorio del comando o la raíz del proyecto). **Recomendada:** es la única que cumple R4 tal como está. Afloja la regla de la issue 008 y por eso pide su propio sí; con la opción `ops` apagada el paso sigue en el modelo.
   - c) Dejar #356 fuera de esta spec.
6. **Forma del comando que aprueba corrigiendo el Owns (D9, #325).**
   - a) `--owns` (repetible) y `--owns-reason`, juntas, en `aether-delegate approve` y en `verdict --verdict approve`. **Recomendada:** las dos vías que el Lead ya usa aceptan la misma pareja.
   - b) Solo en `approve`: menos superficie, pero `verdict --verdict approve` no puede corregir.
   - c) Un verbo nuevo `approve-owns`.
7. **Qué limpiezas guardan los resultados de `.aether/tmp/` (D7, #336).**
   - a) La del delegado de solo lectura en otro harness y la del que edita. **Recomendada:** las dos quitan el worktree y las dos pierden esa carpeta.
   - b) Solo la del delegado de solo lectura.
   - c) Además `aether-wt remove`: amplía el alcance de #336 y de la spec.
8. **La suspensión frente a la sesión cerrada (D2).**
   - a) Descontar todo hueco largo, también el que hay entre cerrar una sesión y retomar la corrida con `aether-autonomy continue`. Más simple (sin `--since`), pero descuenta más que «suspendida». **Elegida por el dueño.**
   - b) Descontar solo el hueco dentro de una misma sesión del mod. **Recomendada:** se ciñe a «suspendida»; el tiempo entre cerrar y retomar cuenta como hoy. El temporizador pasa `--since` con la hora en que se armó y `beat` ignora una marca anterior.
9. **Comprobado, sin pregunta.** `$.clock.every` y `session.end` existen en el archivo de tipos del checkout principal (ver Technical context); las Tasks 3 y 17 se pueden construir.

## Complexity

| Violation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Verbo nuevo `aether-autonomy beat` y `awake.json` (D2). | R2: la marca de vida de la sesión debe escribirla algo que viva con la sesión (el mod) sin importar `lib/`; el mod solo puede llamar a un bin. | Comparar el reloj con `/proc/uptime` dentro de `statusOfRun` no necesita bin, pero en WSL los relojes de Linux pueden no mostrar la pausa de Windows: no cumple C2 (pregunta 1). |
| Módulo `lib/progress.js` y verbo `aether-report --progress`; módulos `hooks/progress.mjs` y `hooks/awake.mjs` (D2, D13). | R17 y R18: la barra se arma con el estado en disco y el mod nunca importa `lib/`; sin un verbo que junte los tres orígenes (enjambre, delegados, corrida), el mod tendría que repetir su lectura. | Poner la lectura en `register.js` rompe la regla de que el mod no lee `lib/` y repite lógica que ya viven en `worktrees.js`, `delegate-log.js` y `autonomy.js`. |
| Tipo de línea `run-start` en `log.jsonl` (D8). | R9: contar corridas y su solapamiento exige guardar su inicio, que hoy no se guarda (issue 336). | Reutilizar `launch` cuenta intentos, no corridas, y no muestra el solapamiento que el issue mide (pregunta 2). |
| Archivo `run/<clave>.marks` y `delegateMarker(id)` (D6). | R7: tras la muerte del corredor, sus hijos huérfanos solo se reconocen por la marca `AETHER_LANE_CALL`, y la parada solo tiene el archivo del run. | Derivar la marca del archivo del run no es posible (solo guarda el pid); recorrer `/proc` sin marca no encuentra hijos huérfanos de un pid muerto. |
| Marca booleana `summary` en el evento de observación (D12). | R22: el detector debe distinguir el despertador del resumen sin guardar texto de la conversación (spec 014 R10). | Excepcionar por la hora o por el texto del prompt obliga a guardar uno de los dos; el booleano guarda una clase. |
