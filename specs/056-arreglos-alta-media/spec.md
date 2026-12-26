# Spec 056: los issues abiertos de prioridad alta y media

- **Date:** 2026-12-11
- **Status:** Implementada en 0.51.0. La versión 0.52.1 incorporó los ajustes de las revisiones finales.
- **Intent:** `specs/056-arreglos-alta-media/intent.md` (tarjeta del dueño, 2026-12-11: «Como me recomiendas resolver los 12 issues de alta y media», «Una spec con todo»). Cada requisito sale del issue que su criterio cita; el texto de cada issue y sus comentarios se leyeron con `gh issue view <n> --comments` antes de escribirlo.

## Criteria

- C1: **#358.** `aether-wt watch` avisa de cada unidad atascada mientras su espera de entrega sigue abierta, también cuando la vigilancia se relanza después de que empezó el atasco. «Como me recomiendas resolver los 12 issues de alta y media» y «Una spec con todo». Evidence: una prueba de la vigilancia con una unidad atascada de mentira, cuya espera sigue abierta, y una vigilancia que arranca después del inicio del atasco: el aviso sale.
- C2: **#357.** Las horas de una corrida autónoma no cuentan el tiempo en que la máquina estuvo suspendida, igual que hoy no cuentan la espera de una pausa de cuota. «Como me recomiendas resolver los 12 issues de alta y media» y «Una spec con todo». Evidence: una prueba con un reloj de mentira que salta 11 h sin que corra nada: las horas de la corrida no suben esas 11 h; una prueba con el mismo reloj sin salto: las horas cuentan completas; y una prueba con la máquina despierta, el temporizador de R2 escribiendo su marca de vida y el reloj avanzando varias horas sin que corra nada más (una espera larga real): esas horas sí cuentan.
- C3: **#356.** El paso de ops del enjambre lo contesta el mod, sin modelo, en un directorio que existe (el del comando mientras exista y, si no, la raíz del proyecto), y no depende de dónde esté la shell del Lead, aunque el prompt nombre los bins de otra versión del plugin. «Como me recomiendas resolver los 12 issues de alta y media» y «Una spec con todo». Evidence: una prueba del mod (`claude plugin test`) con un prompt de ops de la forma `PATH='<dir>/bin':"$PATH" aether-wt …` de otra versión y el directorio del comando ya inexistente: el mod corre el bin de esa versión en la raíz del proyecto y no hace ninguna petición al modelo. Con la opción `ops` apagada el paso lo corre el modelo como antes y este criterio no se cumple ahí.
- C4: **#355.** Una opción de un envoltorio que escribe un archivo (por ejemplo, `/usr/bin/time --output=<ruta>`) cuenta como escritura de su destino, igual que una redirección. «Como me recomiendas resolver los 12 issues de alta y media» y «Una spec con todo». Evidence: pruebas de `aether-guard`: el mismo comando con destino la configuración de Claude Code se rechaza como se rechaza una redirección a esa ruta, en cada forma de la opción de `time` que nombra R5 (`-o <ruta>`, `-o<ruta>`, `--output=<ruta>`, `--output <ruta>`, y con `-a`); y `time` sin opción de archivo sobre una lectura pasa.
- C5: **#353.** `/aether:design` acepta una lista de harnesses vacía cuando superdelegation está apagada y corre con ella. «Como me recomiendas resolver los 12 issues de alta y media» y «Una spec con todo». Evidence: una prueba del workflow de diseño que lo lanza con `harnesses: ""` y superdelegation apagada y lo deja correr más allá de la primera ronda de un asiento: los args se aceptan y esa ronda corre sin fallar por la lista vacía.
- C6: **#336, lo que falta.** Antes de lanzar el rescate de un intento dado por muerto se detiene todo su árbol de procesos; los resultados que dejó en el `.aether/tmp/` de su worktree se guardan antes de limpiarlo; y el registro de delegados anota el inicio de cada corrida. «Como me recomiendas resolver los 12 issues de alta y media» y «Una spec con todo». Evidence: pruebas de `lib/delegate-*.js` con un intento de mentira que deja un proceso hijo vivo y un archivo en su `.aether/tmp/`: al lanzar el rescate el hijo ya no corre, la copia del archivo existe bajo `<data dir>/delegates/` después de la limpieza del worktree, la línea del log que cierra el intento dice dónde está, y el log trae una línea de inicio por cada corrida.
- C7: **#325, lo que falta.** Cuando una tarea que edita hizo bien su trabajo pero su `AETHER-OWNS` quedó mal escrito, el Lead puede aprobarla corrigiendo el Owns; el motivo queda en el registro, no se lanza otro intento, no sube de modelo y siguen corriendo las pruebas y las demás revisiones. «Aprobar corrigiendo Owns». Evidence: pruebas de `aether-delegate` con una tarea de mentira cuyo Owns quedó mal: la aprobación con el Owns corregido cierra la tarea con su línea de motivo en el log, que trae también el Owns anterior y el corregido, sin intento nuevo ni cambio de peldaño; con una comprobación en rojo se rechaza; y el hook de parada deja de pedirle el veredicto.
- C8: **#350.** Un plan puede declarar una sola vez, por patrón (por ejemplo, `*.uid`), los archivos que genera la herramienta del proyecto; un archivo que coincide con el patrón y está junto a un archivo del Owns de la unidad cuenta como suyo, en el enjambre y en los delegados, y uno que coincide pero no está junto a un archivo del Owns sigue fuera de su alcance. «Patrón en el plan». Evidence: pruebas de `aether-plan` y de la comprobación de Owns de unidades y de delegados con un plan de mentira que declara `*.uid`: el `.uid` junto a un archivo del Owns pasa, el `.uid` en otra carpeta no.
- C9: **#341, punto 5.** Las propuestas de calibración usan solo los datos de los últimos 30 días, no todo el histórico. «Últimos 30 días». Evidence: una prueba de `lib/observe-calibrate.js` con un almacén de mentira que trae fallos de hace 40 días y ninguno reciente: `aether-observe proposals` no los propone; con los mismos fallos de hace 10 días sí.
- C10: **#343, la barra.** Mientras corre un enjambre, un delegado o una corrida autónoma, una barra del mod, que no llama al modelo, muestra las unidades hechas y las que están en curso, y hace cuánto pasó lo último; aparece sola mientras hay trabajo largo y se va cuando termina. «Barra en la sesión». Evidence: pruebas del mod (`claude plugin test`) con un estado de mentira: la barra muestra los números y el tiempo, aparece con trabajo en curso, desaparece sin él, y no hace ninguna llamada al modelo.
- C11: **#343, el mensaje periódico.** Mientras corre ese trabajo largo, el Lead escribe al dueño un resumen corto cada 30 minutos, y deja de hacerlo cuando el trabajo termina; es una excepción nueva a la regla de no programar despertadores mientras se espera a un delegado. «Mensaje periódico del Lead» y «Cada 30 min». Evidence: comprobaciones de texto de las reglas del Lead (`using-aether` y la skill de corridas autónomas) que nombran el intervalo, el fin con el trabajo y la excepción a la regla de los despertadores; Ninguna parte del sistema programa el aviso (R19), así que no hay mecanismo con reloj que probar: la prueba es el texto de las reglas.
- C12: **La documentación cuadra y la rama pasa.** «Una spec con todo». Evidence: `npm run check` termina con código 0 sobre la rama, incluida `tests/docs-facts.test.js`, y las guías y los registros de decisiones dicen lo que ahora hace el código.
- C13: **Ningún arreglo hace llamadas reales a un harness ni sale de la rama.** «Una spec con todo» y la tarjeta: los planes externos ya no están pagados. Evidence: las pruebas nuevas corren con harnesses de mentira y `AETHER_LANES_CONFIG` a un archivo que no existe; al cerrar no hay etiqueta de versión nueva y la rama no está publicada.
- C14: **#343, el despertador del resumen no es una falta.** La observación no cuenta el despertador de 30 minutos del resumen periódico como `rule-broken:no-wakeup-for-delegate`; cualquier otro `ScheduleWakeup` con un delegado abierto se sigue contando. «Cada 30 min». Evidence: pruebas de `lib/observe-detect.js` (nuevos casos en `tests/observe-detect.test.js`; los existentes, incluido el que exige el hallazgo con dos despertadores, siguen pasando sin cambio): con un delegado abierto, el despertador del resumen no produce hallazgo y uno cualquiera sí; `tests/observe-issue.test.js`, que lee ese id, sigue pasando.

## User scenarios

1. Given una unidad atascada (`blocked-outside-owns`) con su espera de 30 min abierta, When se relanza `aether-wt watch` después de que el atasco empezó, Then la vigilancia avisa de esa unidad.
2. Given una corrida autónoma en la que la máquina estuvo suspendida 11 h, When se calculan sus horas, Then esas 11 h no cuentan contra el tope; Given una corrida sin suspensión, Then cada hora cuenta; Given la máquina despierta y el Lead esperando horas a un delegado largo, Then esas horas cuentan completas.
3. Given que la shell del Lead quedó dentro de un worktree ya borrado y la opción `ops` encendida, When el workflow del enjambre pide un comando de ops, Then el mod lo corre en la raíz del proyecto y no muere con «Working directory … no longer exists».
4. Given `/usr/bin/time --output=<ruta de settings de Claude Code> cat x`, When el guard lo revisa, Then lo rechaza como a una redirección a esa ruta; Given `/usr/bin/time cat x`, Then pasa.
5. Given superdelegation apagada, When se lanza `/aether:design` con `harnesses: ""`, Then los args se aceptan y la primera ronda de un asiento corre sin fallar por la lista vacía.
6. Given un intento de delegado dado por muerto que dejó un servidor vivo y resultados en `.aether/tmp/`, When empieza el rescate, Then el servidor ya no corre, los resultados siguen a mano tras limpiar el worktree y el log tiene una línea de inicio de cada corrida.
7. Given una tarea que edita con `AETHER-OWNS` mal escrito y trabajo correcto, When el Lead la aprueba corrigiendo el Owns con un motivo, Then la tarea queda aprobada con el motivo en el log, sin intento nuevo ni subida de modelo, y el hook de parada no pide más veredicto; When una comprobación está en rojo, Then la aprobación se rechaza.
8. Given un plan que declara `*.uid` y una unidad cuyo Owns cubre `res/a.gd`, When Godot crea `res/a.gd.uid`, Then la unidad pasa la comprobación de Owns; When crea `otra/b.gd.uid` lejos del Owns, Then queda fuera de su alcance.
9. Given un almacén con fallos de hace 40 días, When se piden las propuestas de calibración, Then no salen por ellos.
10. Given un enjambre con 3 unidades hechas y 2 en curso, When se mira la sesión, Then la barra dice 3 hechas, 2 en curso y hace cuánto pasó lo último; When el enjambre termina, Then la barra se va.
11. Given trabajo largo en curso, When pasan 30 minutos, Then el Lead escribe un resumen corto; When el trabajo termina, Then no vuelve a escribirlo.
12. Given un delegado abierto y el despertador de 30 minutos del resumen, When la observación revisa la sesión, Then no registra una regla rota; Given un despertador cualquiera con un delegado abierto, Then sigue registrándose como hoy.

## Requirements

### Enjambre y corridas autónomas

- R1: Mientras la espera de entrega de una unidad atascada sigue abierta, `aether-wt watch` avisa de esa unidad, incluso cuando la vigilancia se lanzó o se relanzó después de que empezó el atasco; una unidad que ya no está atascada o cuya espera ya cerró no se avisa como abierta. Sirve a: C1
- R2: Las horas que cuenta una corrida autónoma contra su tope no incluyen el tiempo en que la máquina estuvo suspendida, descontado de la misma forma que la espera de una pausa de cuota. El tiempo con la máquina despierta cuenta completo, incluida una espera larga del Lead a un delegado. Quien escribe la marca de vida es un temporizador del mod, que vive mientras vive la sesión y la escribe cada pocos minutos en un archivo de la carpeta de la corrida con un nombre propio (`awake.json`; no `heartbeat.json`, que el enjambre ya escribe en `lib/run.js`); un hueco entre dos marcas mayor que un umbral cuenta como suspensión y se descuenta, y sin hueco no se descuenta nada. Sirve a: C2
- R3: El tiempo de suspensión que se descuenta se suma a la cifra `paused` (horas en pausa) que el estado de la corrida ya informa; no se añade ningún campo nuevo. Sirve a: C2
- R4: Con la opción `ops` encendida, el mod contesta el paso de ops del enjambre y lo corre en un directorio que existe (el `cwd` del comando mientras exista y, si no, la raíz del proyecto), con el bin que el prompt nombra aunque sea el de otra versión del plugin, sin depender del directorio de la shell del Lead. El workflow no cambia, y con la opción `ops` apagada el paso sigue en el modelo y R4 no se cumple ahí. Sirve a: C3

### Guard y diseño

- R5: `aether-guard` trata como escritura de su destino la opción de archivo del envoltorio `time` (GNU, también como `/usr/bin/time`), con las mismas reglas que una redirección a esa ruta, incluida la configuración de Claude Code (settings y hooks). Las formas de la opción son `-o <ruta>`, `-o<ruta>`, `--output=<ruta>`, `--output <ruta>` y sus abreviaturas únicas de `getopt` (`--out=<ruta>`); `-a` o `--append` solo cambian cómo se escribe, así que con `-o` (también agrupados, `-ao <ruta>`) el destino sigue contando como escritura. Los demás envoltorios que el guard conoce (`sudo`, `env`, `timeout`, `nice`, `nohup`, `exec`, `command`, `builtin`) no tienen una opción que escriba un archivo y no cambian; `time` sin opción de archivo delante de una lectura sigue pasando. Sirve a: C4
- R6: El validador de los args de `/aether:design` acepta una lista de harnesses vacía cuando superdelegation está apagada; con una lista no vacía exige el mismo formato de siempre. Con superdelegation apagada y la lista vacía, cada ronda de un asiento corre: el comando del asiento no recibe una opción sin valor ni falla por ella (el plan decide si la omite o le da un valor). Sirve a: C5

### Delegados

- R7: Antes de lanzar el rescate de un intento dado por muerto, el sistema detiene todo el árbol de procesos de ese intento, no solo su proceso principal. Sirve a: C6
- R8: Los resultados que un intento dejó en el `.aether/tmp/` de su worktree se guardan en un lugar que sobrevive a la limpieza del worktree antes de limpiarlo, y la línea del log que cierra el intento dice dónde quedaron. Sirve a: C6
- R9: El registro de delegados escribe una línea al inicio de cada corrida, con el instante, la tarea, el número de intento y la corrida, de modo que se pueda contar cuántas corridas arrancó una tarea y cuándo se solapan. Sirve a: C6
- R10: El Lead puede aprobar una tarea que edita corrigiendo su Owns: la aprobación lleva el Owns corregido y un motivo, y la línea del log de delegados registra el motivo, el Owns anterior y el Owns corregido. No lanza otro intento y no sube de peldaño. Sirve a: C7
- R11: La aprobación que corrige el Owns sigue corriendo las pruebas y las demás comprobaciones, y se rechaza si alguna está en rojo; los archivos fuera del Owns corregido siguen contando como fuera de alcance. Sirve a: C7
- R12: La aprobación que corrige el Owns solo vale para una tarea que edita; para una de solo lectura se rechaza con un mensaje claro. Una vez aprobada, el hook de parada no pide más el veredicto de esa tarea. Sirve a: C7

### Unidades y archivos generados

- R13: Un plan puede declarar una sola vez, por patrón (por ejemplo, `*.uid`), los archivos que genera la herramienta del proyecto, y `aether-plan` lo valida al comprobar y lo lleva a todas las unidades del plan. Sirve a: C8
- R14: En el enjambre, un archivo que coincide con el patrón declarado y está junto a un archivo del Owns de la unidad cuenta como de la unidad en la comprobación de Owns; uno que coincide pero no está junto a un archivo del Owns sigue fuera de su alcance. Sirve a: C8
- R15: En los delegados, la comprobación de Owns aplica la misma regla del patrón declarado que el enjambre. Sirve a: C8

### Observación

- R16: Las propuestas de calibración se calculan solo con los datos de los últimos 30 días; lo anterior no entra en ninguna propuesta. Sirve a: C9
- R22: `lib/observe-detect.js` no registra como `rule-broken:no-wakeup-for-delegate` el despertador de 30 minutos del resumen de R19; cualquier otro `ScheduleWakeup` con un delegado abierto se sigue registrando, así que `observe-issue.js` no abre issues por el resumen. La observación estándar no guarda contenido de conversación (spec 014 R10): el plan decide cómo se distingue ese despertador (una marca o clase, nunca el texto). Sirve a: C14

### Señal de avance

- R17: Mientras hay un enjambre, un delegado o una corrida autónoma en curso, el mod muestra una barra con las unidades hechas, las unidades en curso y el tiempo desde lo último que pasó. La barra se arma solo con el estado en disco, sin llamar al modelo. Sirve a: C10
- R18: La barra aparece sola cuando empieza trabajo largo y desaparece cuando termina. Sirve a: C10
- R19: Mientras corre ese trabajo largo, el Lead escribe al dueño un resumen corto cada 30 minutos y deja de hacerlo cuando el trabajo termina; las reglas del Lead lo nombran como excepción a la regla de no programar despertadores mientras se espera a un delegado, sin cambiar esa regla para el resto de los casos. El aviso lo programa el propio Lead con su despertador (`ScheduleWakeup`); ninguna parte del sistema (ni el mod ni un hook) lo dispara, y por eso lo único que se comprueba es el texto de las reglas; que la observación no lo tome por una falta lo fija R22. Sirve a: C11

### Entrega

- R20: Las guías y los registros de decisiones describen el comportamiento nuevo de R1 a R19 y R22, y `npm run check` pasa en la rama. Sirve a: C12
- R21: Ninguna prueba nueva hace una llamada real a un harness externo; usan harnesses de mentira y `AETHER_LANES_CONFIG` a un archivo que no existe. Sirve a: C13

## Proposals

Estos puntos salen de los issues pero no sirven a un criterio de la tarjeta. No se construyen.

- **#355, otros menores del mismo lote.** `sed` con un delimitador propio (`\%`), envoltorios que el guard no conoce (`stdbuf`, `flock`…) y `sort -T`. Por qué: el issue los nombra como hallazgos del mismo lote, pero la tarjeta pide solo la opción de archivo de un envoltorio.
- **#341, puntos 1 a 4 y fragmentos de éxito.** Ya tienen su arreglo en la spec 054; el texto de `PostToolUseFailure` que son éxitos no lo pide la tarjeta. Por qué: la tarjeta toma de #341 solo el punto 5.
- **#343, aviso en transcripciones tras compactar.** El issue cita que el dueño pide el resumen tras una compactación (ver #226). Por qué: la tarjeta pide la barra y el mensaje periódico, y #226 es un punto por decidir.

## Assumptions

- **#358 (R1).** «Atascada» y «espera de entrega abierta» son los estados que `aether-wt` ya tiene (`blocked-outside-owns` y `stuckWaitSeconds`); el requisito no cambia sus nombres ni su duración. Base: el issue. Reversible.
- **#357 (R2, R3).** El salto de una suspensión se descuenta igual que la espera de una pausa de cuota. Cómo se detecta la suspensión queda por elegir por el dueño (en WSL, Windows pausa toda la máquina virtual y los relojes de Linux pueden no mostrar la pausa); por defecto (recomendado), una marca de vida que escribe un temporizador del mod cada pocos minutos, donde un hueco grande cuenta como suspensión, porque el mod vive con la sesión y no depende de cómo WSL maneje sus relojes (R2); alternativas: comparar el reloj con `/proc/uptime`, o dejarlo al plan. Base: el issue y la recomendación al dueño. Reversible. El dueño eligió en la pregunta 8 del plan («También se descuenta», opción a): todo hueco de más de 10 minutos entre dos marcas de `awake.json` se descuenta del tope de horas, también el que hay entre cerrar una sesión y retomar la corrida con `aether-autonomy continue`.
- **#356 (R4).** El workflow no puede fijar el directorio del agente ops (`agent()` no admite `cwd`), así que el cambio va en el mod: el dueño eligió, en la pregunta 5 del plan, «El mod contesta el paso (Recomendado)», con lo que se afloja la regla de la issue 008 (el mod corre por ruta el bin de la versión que el prompt nombra). El directorio es el del comando mientras exista y, si no, la raíz del proyecto. Base: la respuesta del dueño al plan y «Qué se espera» del issue. Reversible.
- **#353 (R6).** Con superdelegation encendida una lista vacía se sigue rechazando como hoy; la tarjeta pide aceptarla con superdelegation apagada. Base: la tarjeta. El dueño puede ampliarlo.
- **#336 (R8).** Los resultados guardados quedan bajo el directorio de datos de delegados (`<data dir>/delegates/`), junto a los archivos del lanzamiento. Base: la ubicación que AGENTS.md da a los archivos de cada lanzamiento. Reversible.
- **#325 (R10 a R12).** Que la aprobación valga solo para tareas que editan está aprobado por el dueño con el plan. La forma del comando (una opción de `aether-delegate verdict approve` con el Owns corregido y el motivo) la fija el plan. Base: la tarjeta.
- **#350 (R13 a R15).** «Junto a un archivo del Owns» significa en la misma carpeta que un archivo que el Owns de la unidad cubre. Los archivos generados se declaran en cada plan, no en una configuración global (aprobado por el dueño). Un delegado no tiene plan propio: lee la declaración del plan de la feature actual, la que apunta `.specify/feature.json`, y sin plan declarado se comporta como hoy. Base: la tarjeta. Reversible.
- **#341 (R16).** Los 30 días se cuentan hacia atrás desde el momento en que se calculan las propuestas. Base: la tarjeta. Reversible.
- **#343 (R17 a R19).** Si en el cliente remoto del dueño no se ve la barra, el mensaje de cada 30 minutos cubre ese caso (aprobado por el dueño). El mensaje periódico va por la vía de despertar que las reglas del Lead permitan; el aviso lo programa el Lead con `ScheduleWakeup` (R19). Sin elección del dueño aún, por defecto (recomendado): mientras corre trabajo largo la barra de Aether tiene prioridad sobre la de `aether-ext`, porque `$.ui.status` recibe un solo texto y parece una sola línea (el plan lo comprueba primero: si cada plugin tiene la suya, no hay conflicto y no se hace nada); y la unidad de la barra es la tarea del plan de la corrida (para un delegado suelto, solo el tiempo transcurrido). Reversible.
- **#343 (R22).** La observación hoy cuenta todo `ScheduleWakeup` con un delegado abierto (`observe-detect.js`, `detectRuleBroken`); R19 crea una excepción, así que el detector debe conocerla. Reversible.
- **Versión.** La versión que salga será 0.51.0 y se publica solo con el sí del dueño (aprobado con el plan); esta spec no sube la versión ni toca las cuatro ubicaciones de la versión. Base: la tarjeta, «Qué queda fuera».

## Irreversible actions

None. El trabajo vive en la rama `feat/056-arreglos-alta-media` y en su worktree; integrar a `main`, hacer push, etiquetar, subir la versión, publicar o instalar esperan el sí del dueño y no son parte de esta spec.

## Out of scope

- **#335.** El dueño decidió «Dejarlo como está»: `npm run validate` sigue aceptando solo las dos advertencias nombradas (R47 de la spec 054). El Lead cierra el issue aparte.
- **#344, punto 1.** Por qué la sesión `478a15c8` no dejó registro: lo investiga aparte un delegado de solo lectura.
- Los issues de prioridad baja (#354, #321, #331, #333 y #326) y los que están para decidir (#322, #226, #218 y los inventarios y mediciones).
- Llamadas reales a un harness externo.
- Subir la versión, fusionar a `main`, hacer push o publicar.
- Todo lo que está en Proposals.
