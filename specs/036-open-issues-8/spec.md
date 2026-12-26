# Spec 036: issues abiertos, tanda 8

- **Date:** 2026-11-12
- **Status:** Implementada en 0.42.0. Las [pruebas de duración](../../tests/report-timings.test.js) cubren la medición del trabajo por unidad.
- **Intent:** `specs/036-open-issues-8/intent.md` (tarjeta confirmada por el dueño; la evidencia de cada issue está copiada en `specs/036-open-issues-8/evidence/issue-NNN.md`).

## Criteria

Urgentes:

- C1 (#257): El enjambre no se traba por una nota del agente ops. Si el agente ops devuelve la línea JSON del bin y después agrega texto propio, el flujo lee esa línea JSON y la unidad sigue, en `run.workflow.js` y en `design.workflow.js`; una salida sin ninguna línea JSON se trata como hoy. «arreglas los urgentes unicamente d emanera autonome». Evidence: pruebas de los dos flujos con un agente ops simulado que agrega una nota antes y después de la línea JSON, y una prueba de la salida sin JSON.
- C2 (#255): Un commit sobre HEAD desacoplado no se pierde. Si un implementador de otro harness deja su trabajo en un commit sobre HEAD desacoplado, el resultado, la revisión y la fusión ven ese trabajo, o el intento se rechaza con un motivo claro que nombra la causa, nunca con una rama vacía; el resultado nombra la rama y su commit tal como están; y el brief que lee un delegado de otro harness no le pide `checkout --detach`: nada de lo que el sistema o las reglas del Lead ponen en el brief se lo pide. «arreglas los urgentes unicamente d emanera autonome». Evidence: una prueba sobre un repositorio desechable con un implementador simulado que commitea sobre HEAD desacoplado (por delante de la rama y fuera de ella), y una prueba que busca `checkout --detach` en el brief que el sistema arma para un delegado de otro harness que edita y en las skills.
- C3 (#235): Refrescar las cifras no cambia, sin que nadie lo decida, qué par sirve cada escalón. El refresco de `config/pairs.json` deja una sola fecha para todas las filas con página en Artificial Analysis, y las filas estimadas (Muse Spark de `low` a `xhigh`) guardan su distancia con su fila de Claude de referencia (R10). «arreglas los urgentes unicamente d emanera autonome». Evidence: pruebas del refresco con páginas simuladas: una pasada deja una sola fecha; subir 0,3 puntos la referencia de Claude no saca ni mete a Muse Spark en ningún escalón.

No urgentes:

- C4 (#256, #236, #232): Menores diferidos. Cada hallazgo menor queda arreglado o se descarta en esta spec con su motivo; las dudas de #236 ya decididas no se reabren y las comprobaciones de #232 que solo valen en una sesión real quedan fuera. «los no urgentes que no necesitan de mi atenciones». Evidence: una prueba por hallazgo arreglado y la lista de descartes de esta spec.
- C5 (#215): Los textos de los agentes piden solo lo que alguien lee. «los no urgentes que no necesitan de mi atenciones». Evidence: pruebas sobre `agents/*.md` y los campos que los workflows leen.
- C6 (#209): El informe de una corrida dice en qué se fue el tiempo. «los no urgentes que no necesitan de mi atenciones». Evidence: una corrida con el flujo simulado y su informe con las duraciones.
- C7 (#224): Las propuestas de calibración se ven. «los no urgentes que no necesitan de mi atenciones». Evidence: pruebas del verbo nuevo y de la nota de arranque.
- C8 (#136): Una sola lista de harness. «los no urgentes que no necesitan de mi atenciones». Evidence: `tests/harness-lists.test.js` y las pruebas de los bins, con el comportamiento sin cambios.
- C9 (#203): Una sola preparación de datos y un solo almacén de marcas para elegir el par. «los no urgentes que no necesitan de mi atenciones». Evidence: pruebas de los tres que piden un par y de las marcas.
- C10 (#201): Dos procedimientos fijos son un comando. «los no urgentes que no necesitan de mi atenciones». Evidence: pruebas de cada comando sobre repositorios desechables y de las skills.

Para todo:

- C11: Probado sin gastar tokens. «todo d emanera autonoma» (palabra 1 de la tarjeta, sección 1); nada se publica sin su sí (la tarjeta, sección 4). Evidence: `npm run check` pasa; ninguna prueba hace una llamada de pago.
- C12: El arranque no crece. Las partes de `skills/using-aether` están en su límite (#241). Evidence: `tests/session-start-parts.test.js` pasa y el tamaño de cada parte no es mayor que el de la base 0.41.0; donde un comando reemplaza prosa, la parte es menor.

## User scenarios

1. **Nota del ops (C1).** Dado un agente ops que contesta `{"accepted":true,...}` seguido de «(Note: the command output did not print an exit code)», cuando la escalera de una unidad lee esa respuesta, entonces toma la línea JSON y la unidad sigue sin quedar bloqueada.
2. **Sin JSON (C1).** Dado un agente ops que contesta solo texto, cuando el flujo lo lee, entonces el resultado es el mismo error de salida ilegible de hoy.
3. **HEAD desacoplado por delante (C2).** Dado un implementador de muse que commitea sobre HEAD desacoplado, descendiente de la rama de su unidad, cuando termina el intento, entonces la rama de la unidad apunta a ese commit, el revisor recibe un paquete con ese trabajo, `aether-wt merge` fusiona y el resultado nombra la rama y ese commit.
4. **HEAD desacoplado fuera de la rama (C2).** Dado un commit sobre HEAD desacoplado que no desciende de la rama de la unidad, cuando termina el intento, entonces el intento se rechaza con un motivo que nombra la causa, y ni el revisor ni la fusión reciben una rama vacía.
5. **Brief de otro harness (C2).** Dado un delegado que edita en otro harness, cuando `aether-delegate begin` arma su brief a partir de un prompt del Lead sin esa línea, entonces el archivo de brief que lee el delegado no contiene `checkout --detach`, y el brief del delegado de Claude conserva la indicación de su base.
6. **Refresco (C3).** Dadas páginas simuladas con la escala de Claude 0,3 puntos más arriba, cuando se corre el refresco, entonces todas las filas con página llevan la misma fecha y Muse Spark `high` sigue sirviendo el mismo escalón que antes.
7. **Propuestas de calibración (C7).** Dada una lectura de la observación con 22 propuestas, cuando arranca una sesión del Lead, entonces las notas de arranque dicen en una línea que hay 22 y nombran el comando; y cuando se corre el comando, muestra las propuestas y las fricciones sin cambiar la configuración.
8. **Freno de cuota (C10).** Dada una corrida del enjambre abierta y una pausa por cuota, cuando el Lead corre el comando del freno, entonces guarda cada corrida, registra `quota-saved` y, si toca, hace el push, en una sola llamada; parar los flujos y los delegados en marcha sigue siendo del Lead.
9. **Aprobar una edición (C10).** Dada una tarea que edita, cuando el Lead corre el comando de aprobar, entonces se da el veredicto, se fusiona y se corre la prueba en la rama; si la rama es `main` o `master` y no hay permiso, no fusiona.

## Requirements

- R1: Una respuesta del agente ops se lee tomando, desde la última línea hacia arriba, la primera que empieza con `{` y se parsea como un objeto JSON; el texto antes y después se ignora. Vale en `opsOnce` de `run.workflow.js` y en la lectura equivalente de `design.workflow.js`, y en las demás lecturas de una respuesta ops de esos dos flujos. Sirve a: C1
- R2: Una respuesta ops sin ninguna línea que sea un objeto JSON da el mismo error y el mismo mensaje de salida ilegible que hoy. Sirve a: C1
- R3: Las pruebas de los flujos (`run.workflow.js` y `design.workflow.js`) cubren una nota del agente ops antes y después de la línea JSON, y la salida sin JSON. Sirve a: C1, C11
- R4: Después de un intento de un implementador de otro harness, si HEAD del worktree está desacoplado, por delante de la rama de la unidad y la rama es su ancestro, la rama avanza a HEAD antes de cualquier comprobación de Owns y antes de que se arme el paquete de revisión, el resultado y la fusión. En la ruta del enjambre, `lib/lane-calls.js` corre `work.checkOwns` (que compara la rama de la unidad, no HEAD) antes de `finishImplementer`; por eso el paso que mueve la rama o rechaza el intento (R5) va en `lib/lane-work.js` y se corre antes de `checkOwns`, y `finishImplementer` lo vuelve a respetar. Lo leen las dos rutas: la del delegado (`aether-delegate` → `lib/delegate-run.js` → `lib/lane-delegate.js`, que es donde ocurrió #255) y la del enjambre (`lib/lane-calls.js`, que tiene el mismo defecto: `finishImplementer` lee `HEAD` y arma el paquete desde la rama). Sirve a: C2
- R5: Si HEAD está desacoplado y no desciende de la rama de la unidad, el intento se rechaza con un motivo que nombra la causa (el commit y la rama); nunca se entrega al revisor ni a la fusión una rama sin commits propios cuando el trabajo existe en otro sitio. Sirve a: C2
- R6: El resultado de una unidad de otro harness nombra su rama y el commit en que la rama está, no el HEAD del worktree: la línea `Branch: … at …` que arma `lib/delegate-run.js` (`editsText`), con el `head` que `lib/lane-delegate.js` le entrega, y el `head` que `finishImplementer` da al enjambre. Sirve a: C2
- R7: El archivo de brief que lee un delegado de otro harness que edita (`externalPrompt` de `lib/delegate-task.js`, que `lib/delegate-run.js` pasa como `--brief`) no lleva la orden `checkout --detach` por obra del sistema. En 0.39.3 y en 0.41.0 ese texto no recibe `startSection` (solo `laneSections`) y ninguna skill ni agente trae la línea; la línea de #255 venía en el prompt que el Lead escribió (el prompt de la llamada guardado en `delegates/in/` y el brief de la tarea `oi7-t2-tree-line` de la sesión 6d88bc21 la traen por igual, con el commit base). Esta spec no reescribe el prompt del Lead: `aether-delegate begin` no quita líneas del prompt. R7 es una guarda de regresión (ya se cumple): la sección «Where your worktree starts» (`startSection`) sigue solo en el prompt del delegado de Claude y de su rescate, que la necesitan, y no entra en el brief del par externo. Cuando el prompt del Lead trae `checkout --detach` para un par externo que edita, `aether-delegate begin` lo dice en una nota al Lead, sin cambiar el brief. Quitar la línea del prompt queda en Proposals. Sirve a: C2
- R8: Hay pruebas sobre repositorios desechables y un implementador simulado para R4, R5 y R6 en las dos rutas: la del delegado (`aether-delegate`, `lib/delegate-run.js` y `lib/lane-delegate.js`) y la del enjambre (`lib/lane-calls.js` y `aether-wt merge`); una prueba de que un commit desacoplado que toca archivos fuera de Owns termina como `violation` en las dos rutas, con la rama movida antes de esa comprobación; una prueba de `lib/delegate-task.js` para R7 que comprueba que el brief de un par externo que edita no lleva `checkout --detach` y que el de Claude conserva `startSection`, y otra de la nota al Lead cuando el prompt trae la línea (la nota es la parte nueva; esa prueba falla hoy). Sirve a: C2, C11
- R9: El refresco de `config/pairs.json` lee y escribe, en una misma corrida, de todas las filas que tienen página en Artificial Analysis (no solo las de Claude) los campos `intelligence`, `costPerTaskUsd` y las cifras de código (`code`, `codeCostPerTaskUsd`, `codeMinutesPerTask`), y deja una sola fecha en esas filas (`checked` y `codeChecked`). Esto revierte el R17 de la spec 032, que dejó la inteligencia y el costo por tarea en la escala anterior hasta que se refrescaran todas las filas juntas (la parte 2 que esa spec anunciaba); R10 es lo que lo permite sin mover los escalones. Sirve a: C3
- R10: Una fila estimada, sin página (Muse Spark `low`, `medium`, `high` y `xhigh`), guarda en `config/pairs.json` dos campos propios: `estimateOf`, el id de su fila de Claude de referencia, que es la fila `claude/haiku@<el mismo esfuerzo>` (Haiku 5.5 es el modelo de Claude cuyo escalón sirve Spark `high`, #235), y `estimateDistance`, los puntos de inteligencia de la fila menos los de esa referencia (hoy, 28,7 − 29,6 = −0,9 en `high`); su cifra se obtiene de la referencia más esa distancia; un movimiento parejo de la escala de Claude mueve la fila estimada igual y no cambia qué par sirve cada escalón. La nota `ownerDecision` de esas cuatro filas se actualiza para describir este método (distancia de la fila de Haiku del mismo esfuerzo) y conserva la decisión del dueño de 2026-10-27 y la estimación de 2026-10-30 como historia fechada, ya no como el método vigente (la participación sobre el máximo de 36,4 de Spark). Sirve a: C3
- R11: El refresco sigue sin escribir la escalera: muestra la recalculada y no la guarda, y solo corre cuando el dueño lo pide. Sus pruebas usan páginas simuladas y no hacen ninguna llamada de red. Sirve a: C3, C11
- R12: Cada hallazgo menor de `evidence/issue-256.md`, `evidence/issue-236.md` y `evidence/issue-232.md` (excepto las dudas ya decididas de #236 y las comprobaciones de #232 que solo valen en una sesión real) queda arreglado con una prueba que falla sin el arreglo, o se descarta con su motivo (ya resuelto en 0.40 o 0.41, o ya no aplica). Sirve a: C4, C11
- R13: Los descartes de R12 se anotan en esta spec, un hallazgo por línea con su motivo, en el apartado «Descartes de C4» de Assumptions, que el Writer llena al escribir el plan; el Judge del plan revisa esa lista contra esta spec y contra las copias de `evidence/`. Sirve a: C4
- R14: Para cada uno de los puntos 1 a 5 de `evidence/issue-215.md` (calificar cada criterio en el supervisor, comparar el `Head`, la evidencia roja y verde del implementador, el arreglo de cada hallazgo del revisor, las rutas y la salida de `check` del Writer), la petición se quita del texto del agente o recibe un campo del esquema de respuesta que el workflow lee. Sirve a: C5
- R15: Las cifras sin fuente de los textos de los agentes y de `skills/tasks/SKILL.md` («10-100x», «about 2.5 times») se quitan o llevan su fuente. Sirve a: C5
- R16: Los presupuestos de turnos de `agents/judge.md`, `agents/reviewer.md` y `agents/implementer.md` se presentan como guía o se quitan, y ninguno contradice lo que `lib/seats.js` dice del límite por tiempo en otro harness. Sirve a: C5
- R17: Una prueba lee `agents/*.md` y los esquemas de los workflows y falla si un texto de agente pide una salida que ningún campo recibe, para los puntos de R14. Sirve a: C5, C11
- R18: El informe de una corrida registra y muestra la duración de cada pasada del gate, de las pruebas de cada fusión, de la línea base (`aether-plan compile`) y de las esperas, con la espera de cuota y la espera de una unidad trabada por separado. Sirve a: C6
- R19: El informe totaliza esas duraciones para que se vea cuánto del reloj no fue ningún modelo; una corrida sin esos datos (registros antiguos) se informa como hoy, sin error. Sirve a: C6, C11
- R20: `aether-observe` tiene un verbo nuevo que muestra la última lectura (`observe/read.json`): las propuestas de calibración y las fricciones, sin contenido de conversaciones. Sirve a: C7
- R21: Las notas de arranque (no las partes del arranque) dicen en una línea cuántas propuestas de calibración hay y nombran ese comando; sin lectura o sin propuestas no dicen nada. Sirve a: C7, C12
- R22: La calibración sigue sin cambiar la configuración por su cuenta, y ver las propuestas no escribe nada. Sirve a: C7
- R23: Los nombres de los harness y su orden viven en un solo módulo de `lib/`. Las cinco listas fijas (`EXTERNAL`, `RENEWABLE`, `DELEGATE_HARNESSES`, `HARNESSES`, `ALLOWED_HARNESSES`), las líneas de uso y los mensajes de error de `aether-delegate renew` y de `renewReading` la leen de ahí. Sirve a: C8
- R24: Las pruebas toman la lista de ese módulo en lugar de repetirla, y `tests/harness-lists.test.js` sigue como guardián de que nadie la escribe a mano; el comportamiento (nombres, orden, mensajes) no cambia. Sirve a: C8, C11
- R25: Una sola función de `lib/` prepara los datos que van a `choose` de `lib/superdelegation.js` para los delegados, el enjambre y los asientos de diseño; `viewOf`, `harnessView` y la envoltura de `lib/seats.js` la usan. La elección de par no cambia. Sirve a: C9
- R26: Las marcas de par viven en un solo almacén. Cada marca que existe en `lanes/marks/` o en `router/lanes/marks/` se sigue leyendo o se migra, y ninguna se pierde ni cambia de efecto. Sirve a: C9
- R27: Las reglas del Lead dicen que leer la cuota de Muse gasta una llamada real. Sirve a: C9, C12
- R28: Un comando de un bin que ya existe hace el freno de cuota: guarda cada corrida del enjambre (`aether-wt save`), registra `quota-saved` y, si toca, hace el push con su permiso. No para lo que corre: un bin no puede detener una corrida de la herramienta Workflow ni un delegado `Agent`, que son del Lead (`TaskStop`); la pausa por cuota que ya leen los flujos y las puertas sigue como está, y las llamadas de lane se siguen deteniendo con `aether-lane stop`. La skill conserva esa línea de parar y nombra el comando para el resto. Sirve a: C10
- R29: Un comando de un bin que ya existe aprueba una edición: da el veredicto, fusiona y corre la prueba en la rama; cuando la rama es `main` o `master` comprueba el permiso (`aether-autonomy check merge-main`) y nunca fusiona sin él. Sirve a: C10
- R30: Las skills nombran cada comando en lugar de contar sus pasos; los demás procedimientos de #201 (el «sí» con el guard en `enforce`, la frase de gasto del cierre, `aether-autonomy status`, el lanzamiento del diseño) no cambian. Sirve a: C10, C12
- R31: Las pruebas de R1 a R30 corren en `npm test` o en el mod sin gastar tokens, y `npm run check` pasa. Sirve a: C11
- R32: Ninguna parte de `skills/using-aether` crece respecto de la base 0.41.0 y todas siguen dentro de 9.800 caracteres; las partes que un comando reemplaza (R28, R29) y las líneas que R27 agrega quedan, en suma, más cortas. Sirve a: C12

## Proposals

- Quitar de la llamada de `aether-delegate begin` toda línea que contenga `checkout --detach` del prompt que escribió el Lead para un par externo que edita. Amplía C2 más allá de lo que la tarjeta dice (solo lo que el sistema o las reglas del Lead ponen en el brief); R4 y R5 bastan sin él. Requiere el sí del dueño.

## Assumptions

- #257: la lectura que busca la última línea JSON vale también para las otras lecturas de una respuesta ops de los dos flujos (`paused`, `tick`), no solo para `opsOnce`; es el mismo defecto. Reversible: limitar R1 a `opsOnce` y su copia.
- #255: si HEAD está desacoplado y por delante de la rama, la rama avanza a HEAD; si HEAD no desciende de la rama, se rechaza el intento con su motivo (supuesto del Lead). La línea `checkout --detach` de #255 no salió de `startSection`: el brief de un par externo (`externalPrompt`) nunca la recibió, ni en 0.39.3 ni en 0.41.0; salió del prompt que el Lead escribió (evidencia en el registro de datos: `delegates/in/` y `delegates/briefs/` de la tarea `oi7-t2-tree-line`). No se sabe por qué el Lead la escribió; el supuesto es que la copió de lo que vio de un delegado de Claude. El delegado de Claude necesita `startSection` y la conserva. R7 queda como guarda de regresión más una nota al Lead; quitar la línea del prompt del Lead no se hace sin el sí del dueño (está en Proposals), y R4 y R5 bastan sin él.
- #235: una sola fecha para las filas con página y distancia guardada para las estimadas (supuesto del Lead). Reversible. La advertencia del resumen del refresco de que las otras filas conservan su fecha anterior deja de decirse, porque ya no es cierta.
- #224: el comando es un verbo nuevo de `aether-observe`, y el aviso va en las notas de arranque (supuesto del Lead). Reversible.
- #203: el almacén de marcas que queda lo elige el Writer en el plan; las marcas del otro se migran o se siguen leyendo hasta que caduquen (supuesto del Lead). Reversible.
- #201: el comando de aprobar una edición nunca fusiona en `main` o `master` sin el permiso de `aether-autonomy check merge-main` (supuesto del Lead). Reversible.
- #232, #236 y #256: los hallazgos que hoy ya no aplican se descartan en esta spec; los que son una duda decidida por el dueño o por el Lead no se reabren. Reversible: cualquiera de los descartes puede volver a ser un arreglo.
- #209: las duraciones se guardan en el registro de la corrida que ya existe y el informe las suma por clase; el formato es del plan. Reversible.
- Descartes de C4 (R13; 15 hallazgos, uno por línea; los demás hallazgos `applies` de `evidence/triage-256.md` y `triage-232-236.md` se arreglan en las tareas 4 a 14 del plan; el #236 6 lo reescribe la documentación de R9, tarea 4):
  - #256 8: ya resuelto en 0.40 o 0.41 (commit 290a3c2; `docs/guide/troubleshooting.md:174`).
  - #232 1: ya resuelto (`guard.js` expande `~`/`$HOME`, consume `git -C` y trata globs desnudos; `continuity-posttool.js` recoge redirecciones y el último argumento de `cp`/`mv`).
  - #232 3: duda decidida de #236 («`haiku` fijo en `REFUSED_ARGS` no decide un escalón»): un lanzamiento rechazado no hace trabajo, así que no se reabre.
  - #232 4: ya resuelto (los lanzamientos rechazados devuelven una nota de no hacer trabajo, `delegate-task.js` `autonomyRefusedPlan`).
  - #232 5: ya resuelto (`tests/baseline.test.js:201` cubre los topes de tiempo, costo y cuota con el id de la corrida).
  - #232 9: ya resuelto (`examine()` documenta que un fallo no deshace la aprobación).
  - #232 11: ya resuelto (los modos corto y de correcciones y los rechazos están cubiertos en `tests/workflow-design.test.js`).
  - #232 15: ya resuelto (`autonomy.js` devuelve `{found, records}` con `linesOf` inyectable).
  - #232 18: solo vale en una sesión real (Stop `additionalContext`): fuera de alcance.
  - #232 19: solo vale en una sesión real (`ExitPlanMode` sin dueño): fuera de alcance.
  - #232 20: solo vale en una sesión real (`prompt_id` de PostToolUse en la versión instalada): fuera de alcance.
  - #232 21: solo vale en una sesión real (tres partes de reglas y el aviso de la décima lectura): fuera de alcance.
  - #232 22: ya resuelto (la regla perdida se restauró en la revisión final; no queda nada accionable).
  - #232 23: ya no aplica (esa región de `specs/031-lead-behavior/tasks.md` ya no tiene la frase citada).
  - #236 C: ya resuelto (la frase del changelog sobre `AETHER_PAIRS_CONFIG` está en `docs/changelog.md:75` y la fija `tests/docs-032.test.js:30`).
- #201 (R28): el comando del freno no detiene flujos ni delegados porque un bin no puede; lo hace el Lead con `TaskStop`. Reversible: que el comando también corra `aether-lane stop <run>`.

## Irreversible actions

None. La corrida no publica una versión, no fusiona a `main` y no hace push; esas acciones esperan el sí del dueño (tarjeta, sección 4). Las pruebas no hacen llamadas de pago.

## Out of scope

- Los issues que el dueño tiene que decidir (#193, #195, #196, #197, #210, #212, #213, #223, #234, #1, #103, #202, #220, #222, #226, #132, #262) y los que solo registran datos (#147, #207, #211, #216, #218, #219, #225).
- Cambiar la escalera, sus escalones o la regla de repetición.
- Leer de verdad las páginas de Artificial Analysis o hacer cualquier llamada de pago.
- Las comprobaciones de #232 que solo se pueden hacer en una sesión real, y las dudas de #236 ya decididas.
- Las demás secuencias de #201 fuera del freno de cuota y de aprobar una edición.
- Publicar una versión, fusionar a `main` o hacer push.
