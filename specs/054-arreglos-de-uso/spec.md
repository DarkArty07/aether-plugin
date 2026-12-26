# Spec 054: arreglos del análisis de uso

- **Date:** 2026-12-10
- **Status:** Implementada en 0.50.0. El alcance inicial apartó R42. La decisión posterior A143 incluyó #320 en esa versión. Una respuesta sin motivo de parada queda pendiente de veredicto.
- **Intent:** `specs/054-arreglos-de-uso/intent.md` (tarjeta del dueño, 2026-12-10: «harias ersos 25 no?», «trbajalo autonomamente»). Cada requisito sale del issue que su criterio cita; el texto de cada issue y sus comentarios se leyeron con `gh issue view <n> --comments` antes de escribirlo.

## Criteria

- C1. **#345.** `aether-guard` deja pasar los comandos que solo leen el registro de autonomía, los estados de corrida (`run.json`, `grants.json`, `trusted.json`) o los ajustes y hooks de Claude Code, y los que solo los nombran dentro de un texto; las escrituras se siguen rechazando y la escritura al diario por Bash con una variable se permite como con Write. «harias ersos 25 no?». Evidence: pruebas del guard con los comandos reales de los issues (`grep -rl 'no-channel' …/.aether/autonomy | wc -l`, `sed -n` sobre `~/.claude/settings.json`, un `git commit -m` y un veredicto que nombran esas rutas, `ls .claude`, `grep`, la lectura de un docx, `D=…/diary.md && cat > $D`) que pasan, y una lista de escrituras (`>`, `>>`, `tee`, `sed -i`, `rm`, `mv`, `cp` hacia esos archivos) que siguen rechazadas.
- C2. **#351.** La limpieza del worktree de un delegado o de una unidad de Aether (`git reset --hard`, `git merge --ff-only` con destino esa copia) no cuenta como `delete`; fuera de esas copias la clase `delete` queda igual. «si a las dos recomendaciones» (a «dejar pasar esa limpieza sin preguntar, solo dentro de esas copias»). Evidence: pruebas de `irreversibleClasses`: los mismos comandos dentro de un worktree creado por Aether no dan `delete`, y dentro del checkout principal o de un worktree que el dueño abrió por su cuenta siguen dando `delete`.
- C3. **#347.** La nota de inicio «Unmerged work» compara con la rama por defecto del remoto, no con el `main` local. «harias ersos 25 no?». Evidence: una prueba sobre un repositorio de mentira con `origin`, cuyo `main` local va atrás y cuya rama ya está fusionada en `origin/main`: la nota no la lista.
- C4. **#118, #323, #326.** Las fallas silenciosas de `register.ops-run` (`spawn-failed`), `register.brake-settings-start` (`settings-unreadable`) y `delegate.answer` (`write-failed`) tienen la causa arreglada, no solo registrada. «harias ersos 25 no?». Evidence: por cada una, una prueba que reproduce la condición que produjo la falla y que falla antes del arreglo; y una prueba de que una falla real, ajena al plugin, se sigue registrando.
- C5. **#325.** `AETHER-OWNS` con globs separados por espacios se interpreta igual en el lanzamiento, en la vía externa y en el `approve`, o se rechaza al lanzar con un mensaje claro; nunca se acepta al lanzar y falla después. «harias ersos 25 no?». Evidence: una prueba con la línea `AETHER-OWNS: site/** tests/test_site.py .github/workflows/pages.yml`: o el lanzamiento la rechaza con un mensaje que nombra el separador, o el lanzamiento, la vía externa y `approve` ven los tres mismos globs.
- C6. **#330.** Un timeout de `aether-delegate begin` bajo carga no deja la llamada `Agent` corriendo fuera de la escalera sin rastro. «harias ersos 25 no?». Evidence: una prueba del hook con un `begin` de mentira que se pasa del límite: la llamada no corre, o el log de delegados trae una línea que lo registra.
- C7. **#336.** Una tarea de delegado no corre dos intentos a la vez; el log no escribe varias líneas de resultado o de fin para un mismo intento; un `approve` rechazado deja su línea en el log. «harias ersos 25 no?». Evidence: pruebas de `lib/delegate-*.js` con un intento vivo de mentira: una reanudación o un reintento no arranca una corrida nueva; dos cierres de un mismo intento dejan una sola línea `ended` y una sola de resultado; un `approve` con una comprobación en rojo deja una línea.
- C8. **#346.** El barrido de inicio (`sweepStale`) no registra como enjambre abandonado una corrida de un solo delegado, no marca como abandonada una corrida viva, y distingue una pausa de un abandono. «harias ersos 25 no?». Evidence: pruebas de `sweepStale` sobre un directorio de datos de mentira con tres casos tomados del issue: un worktree `task-1` de delegado, una corrida con llamadas recientes (como `20261129-072603-c8db`) y una corrida pausada por el dueño (como `20261119-003054-1f9b`).
- C9. **#348.** Ampliar el techo de una corrida lee bien las citas relativas y no aplica dos veces la misma cita. «harias ersos 25 no?». Evidence: pruebas con las citas del issue: «amplío 8 hrs» suma 8 h al techo actual, «48 horas más» suma 48 h una vez aunque la cita se presente de nuevo.
- C10. **#349.** Después de arreglar hallazgos críticos de la revisión final, la corrida pide una revisión final más antes de poder declararse hecha, y el registro guarda qué pasó con cada hallazgo. «si a las dos recomendaciones» (a «que siempre haya una revisión más después de arreglar errores graves»). Evidence: pruebas del flujo de `/aether:run` con agentes de mentira: una revisión con críticos arreglados no deja finalizar la corrida como hecha hasta que otra revisión se haga; `runs.jsonl` trae el destino (arreglado, diferido a un issue o descartado) de cada hallazgo.
- C11. **#341.** Las propuestas de calibración miden lo que dicen. «harias ersos 25 no?». Evidence: pruebas de `lib/observe-digest.js` y `lib/observe-calibrate.js` con almacenes de mentira que reproducen los cuatro casos del issue y una prueba del manejador de `PostToolUseFailure` con los textos de éxito del issue.
- C12. **#342.** Una pausa por cuota avisa al dueño por el canal que el plugin tiene o, si no hay ninguno, en pantalla; la corrida se reanuda sola al volver la cuota y la espera no cuenta contra las horas del techo. «harias ersos 25 no?». Evidence: pruebas con un reloj y una lectura de cuota de mentira: una pausa sin canal deja un aviso en pantalla y no `no-channel`; al volver la cuota la corrida sigue sin intervención; las horas contadas no incluyen la pausa.
- C13. **#344.** El registro del gasto no tiene los huecos que el issue midió. «harias ersos 25 no?». Evidence: pruebas del techo en dólares con el gasto del Lead, de la atribución de una corrida a su sesión, de `config/prices.json` y de `sessions/<id>.json` al reanudar.
- C14. **#319, #327.** Un diseño corto sobre el plan o las tareas no borra el examen completo de la feature, y `aether-exam store` nunca borra un examen sin dejar copia. «harias ersos 25 no?». Evidence: pruebas de `lib/exam.js` y del flujo de diseño corto: un examen guardado de 8 pruebas seguido de un examen nuevo del cambio no queda en 1; la copia del anterior existe.
- C15. **#340 (y #339).** Un rechazo por la cuenta del harness se clasifica como tal y marca el par; la causa completa queda registrada. «lo de las lanes estaba de acuerdo yo sabia que iba a pasar eso porque ya no pago». Evidence: pruebas de los adaptadores de `lib/harness/` con las salidas de los issues como datos (nunca una llamada real) y de la elección de par: tras un rechazo de cuenta, la tarea siguiente no vuelve a probar el par.
- C16. **#320.** Una respuesta sin motivo de parada no se cierra sola como completa. «harias ersos 25 no?». Evidence: pruebas de `lib/delegate-*.js` y de los adaptadores con respuestas de mentira: el resultado guarda `stopReason` cuando el harness lo da y, cuando no, la respuesta queda pendiente de `aether-delegate verdict`.
- C17. **#321, #331, #333, #332.** Los menores pendientes se arreglan. «harias ersos 25 no?». Evidence: cada menor tiene el arreglo que su issue propone, con una prueba o con una comprobación de texto allí donde el menor es de documentación; los que necesitan una decisión del dueño no se construyen y van a Propuestas.
- C18. **#335 y la entrega.** `npm run check` pasa en la rama y la documentación cuadra con el código. «harias ersos 25 no?». Evidence: `npm run check` termina con código 0 sobre la rama, incluida `tests/docs-facts.test.js`.
- C19. **La versión 0.50.0 queda preparada.** «trbajalo autonomamente». Evidence: la versión `0.50.0` aparece en `plugin.json`, en el pin de `tests/launcher.test.js`, en la línea `Version` del README y en la primera línea `Version X.Y.Z:` del changelog, con su entrada.
- C20. **Ningún arreglo hace llamadas reales a un harness ni sale de la rama.** «lo de las lanes estaba de acuerdo yo sabia que iba a pasar eso porque ya no pago». Evidence: las pruebas nuevas corren con harnesses de mentira y `AETHER_LANES_CONFIG` a un archivo que no existe; ninguna etiqueta `aether--v0.50.0` existe al cerrar y `git status` muestra la rama sin publicar (la integración y el push esperan el sí del dueño).

## User scenarios

1. Given una sesión del Lead, When corre `grep -rl 'no-channel' …/.aether/autonomy | wc -l`, Then el guard lo deja pasar; When corre `echo x > …/.aether/autonomy/<id>/run.json`, Then lo rechaza.
2. Given un `git commit -m` cuyo mensaje nombra `~/.claude/settings.json`, When el guard lo revisa, Then pasa.
3. Given un delegado que terminó en un worktree que Aether creó, When el sistema corre `git reset --hard` allí, Then no queda nada en `.aether/pending.jsonl`; When el mismo comando corre en el checkout principal, Then se registra como `delete`.
4. Given un checkout principal cuyo `main` local va 291 commits atrás de `origin/main` y una rama ya fusionada en `origin/main`, When empieza una sesión del Lead, Then la nota «Unmerged work» no lista esa rama.
5. Given una tarea de edición lanzada con `AETHER-OWNS: site/** tests/test_site.py`, When se lanza, Then el encargo se rechaza con un mensaje claro o los dos globs valen igual en el lanzamiento, en la vía externa y en `approve`.
6. Given una carga alta en que `aether-delegate begin` pasa el límite del hook, When el Lead lanza un `Agent`, Then la llamada no corre fuera de la escalera sin rastro.
7. Given un intento de delegado vivo, When el Lead le manda un mensaje o se reintenta, Then no arranca una segunda corrida del mismo intento.
8. Given un `approve` que se rechaza por una comprobación en rojo, When se mira el log de delegados, Then hay una línea que lo dice.
9. Given un worktree `task-1` de delegado sin cambios en 24 h, When corre el barrido de inicio, Then no escribe un registro `abandoned` de enjambre; Given una corrida con llamadas de hace menos de 24 h, Then no la marca; Given una corrida pausada por el dueño, Then el registro dice pausa, no abandono.
10. Given una corrida con techo de 20 h, When el dueño escribe «amplío 8 hrs» dos veces con la misma cita, Then el techo queda en 28 h.
11. Given una revisión final con 3 críticos que se arreglan, When la corrida va a finalizarse, Then pide otra revisión final antes de poder declararse hecha, y el registro dice qué pasó con cada hallazgo.
12. Given las rondas de diseño de dos diseños distintos, When se calculan las propuestas, Then cada diseño tiene su propio cubo.
13. Given una pausa por cuota sin ningún canal configurado, When la corrida se pausa, Then el dueño lo ve en pantalla; When vuelve la cuota, Then la corrida sigue sin que él haga nada y las horas del techo no cuentan la espera.
14. Given una corrida autónoma con gasto del Lead, When se cuenta contra el techo en dólares, Then el gasto del Lead cuenta.
15. Given un examen guardado de 8 pruebas, When un diseño corto sobre `tasks.md` guarda las pruebas de su cambio, Then el examen conserva las 8 y suma o actualiza las del cambio.
16. Given una cuenta de agy deshabilitada por el proveedor, When una tarea prueba ese par y falla por la cuenta, Then el par queda marcado y la tarea siguiente no lo prueba.
17. Given un harness que responde sin motivo de parada, When un delegado de solo lectura termina, Then su respuesta queda pendiente de veredicto.
18. Given la rama terminada, When corre `npm run check`, Then pasa.

## Requirements

### Guard y avisos de inicio

- R1: `aether-guard` deja pasar un comando que solo lee el registro de autonomía, los estados de corrida (`run.json`, `grants.json`, `trusted.json`) o los ajustes y hooks de Claude Code (`~/.claude/settings.json`), con `grep`, `cat`, `ls`, `sed -n`, `jq`, `wc` o `node -e` que solo lee. También deja pasar los tres comandos que parecían irreversibles y no escriben (`grep`, `ls .claude`, la lectura de un docx). Sirve a: C1
- R2: `aether-guard` deja pasar un comando que solo nombra esas rutas dentro de un texto, como el mensaje de un commit o el de un veredicto. Sirve a: C1
- R3: Toda escritura a esas rutas que el guard rechaza hoy (redirección, `tee`, `sed -i`, `rm`, `mv`, `cp`, `node -e` que escribe) se sigue rechazando, y el rechazo de un delegado de solo lectura sigue igual. Sirve a: C1
- R4: La escritura al diario de la corrida por Bash con una variable (`D=…/diary.md && cat > $D`) se permite, igual que con Write, como dice `lib/guard.js`. Sirve a: C1
- R5: Un `git reset --hard` o un `git merge --ff-only` cuyo destino es el worktree que Aether creó para un delegado o para una unidad del enjambre no cuenta como `delete`: no queda en `.aether/pending.jsonl` ni se rechaza en modo `enforce`. Sirve a: C2
- R6: Fuera de esas copias la clase `delete` queda igual: los mismos comandos en el checkout principal o en un worktree que no creó Aether siguen siendo `delete`, y ningún otro comando (`rm -rf`, `git clean`, `git branch -D`) cambia de clase. Sirve a: C2
- R7: La nota de inicio «Unmerged work» compara con la rama por defecto del remoto (`origin/<rama por defecto>`, con lo último que el repositorio conoce, sin red), no con el `main` local; una rama ya fusionada allí no se lista. Sin remoto, compara como hoy. Sirve a: C3

### Delegados

- R8: `register.ops-run` no falla con `spawn-failed` en la condición que lo produjo en uso: la causa, identificada con el tipo de error que ya registra, está arreglada. Si el sistema operativo rechaza de verdad el arranque del proceso, el mod sigue con su recurso de ejecutarlo por el modelo y registra la falla. Sirve a: C4
- R9: `register.brake-settings-start` no falla con `settings-unreadable` cuando los ajustes de Claude Code existen y se pueden leer; un archivo ausente, vacío o a medio escribir se trata sin dejar una falla silenciosa. Sirve a: C4
- R10: `delegate.answer` no falla con `write-failed` en la condición que lo produjo (sesión `609bf337`, 2026-11-28); cuando la escritura falla de verdad, el Lead lo ve en el resultado y no solo en `observe/faults`. Sirve a: C4
- R11: Una línea `AETHER-OWNS` con globs separados por espacios se interpreta como la lista de esos globs en el lanzamiento, en la vía externa (`aether-lane delegate --owns`) y en `aether-delegate approve`, o se rechaza al lanzar con un mensaje que nombra el separador esperado; ninguna tarea se acepta al lanzar y falla después con «files outside owns» por esa causa. Sirve a: C5
- R12: La regla `AETHER-OWNS` de `using-aether` y de la guía de delegados dice cómo se separan los globs. Cada parte del arranque sigue dentro de 9.800 caracteres. Sirve a: C5
- R13: Cuando `aether-delegate begin` pasa el límite del hook (`BEGIN_TIMEOUT_MS`), la llamada `Agent` no corre fuera de la escalera sin rastro: o no corre y el Lead recibe un mensaje claro para lanzar de nuevo, o corre y `delegates/log.jsonl` trae una línea que lo registra con su causa. Sirve a: C6
- R14: Una reanudación, un `SendMessage` o un reintento de una tarea de delegado no arranca una corrida nueva mientras otra corrida del mismo intento sigue viva: el mensaje va a esa corrida o espera a que termine. Sirve a: C7
- R15: `delegates/log.jsonl` no escribe dos líneas de resultado, ni dos líneas `ended`, para un mismo intento. Sirve a: C7
- R16: Un `approve` rechazado deja su línea en `delegates/log.jsonl`, con el motivo del rechazo. Sirve a: C7

### Corridas largas

- R17: `sweepStale` no escribe un registro `abandoned` de enjambre para una corrida de una sola tarea de delegado (su worktree `.aether/worktrees/<id>/task-1`). Sirve a: C8
- R18: `sweepStale` no marca como abandonada una corrida que sigue viva: con llamadas registradas dentro de la ventana o con su sesión activa, aunque el mtime de su directorio no haya cambiado. Sirve a: C8
- R19: El registro distingue una corrida en pausa de una abandonada: una corrida que el dueño o la cuota pausaron no se registra como `abandoned`. Sirve a: C8
- R20: Ampliar el techo de una corrida con una cita relativa («amplío 8 hrs», «48 horas más») suma esa cantidad al techo actual; una cita absoluta («el techo es de 40 h») lo fija como hoy. Sirve a: C9
- R21: La misma cita del dueño no se aplica dos veces: presentarla de nuevo, o releerla al reanudar, no cambia el techo. Sirve a: C9
- R22: Cuando la revisión final de una corrida da hallazgos críticos y se arreglan, la corrida no se finaliza como hecha hasta que una revisión final posterior a los arreglos se haya hecho; si esa revisión da críticos de nuevo, el ciclo se repite hasta que no haya críticos sin revisar o se llegue a un techo de la corrida, que termina con un alto honesto. Sirve a: C10
- R23: `runs.jsonl` guarda, de cada hallazgo de la revisión final, su destino: arreglado, diferido a un issue (con su número) o descartado (con su motivo). Sirve a: C10

### Gasto, cuota y observación

- R24: Las rondas de diseño de `lib/observe-digest.js` se agrupan por diseño: las líneas de asiento llevan o se ligan a su diseño, y no caen todas en un cubo `none`. Sirve a: C11
- R25: El costo por tarea de una propuesta `cost-mismatch` no se calcula con llamadas fallidas, y compara cantidades de la misma unidad (por tarea con por tarea); un par sin ninguna llamada correcta no produce una propuesta de costo. Sirve a: C11
- R26: La lentitud de una propuesta `pair-slow` no suma la duración de las llamadas fallidas. Sirve a: C11
- R27: Una falla por la cuenta (la clase de R38) o por cuota no cuenta como falla del par en `pair-failing-rate`. Sirve a: C11
- R28: Un `PostToolUseFailure` cuyo texto es un éxito («(Bash completed with no output)», «ok», «Async agent launched successfully») no se registra como falla. Sirve a: C11
- R29: Una pausa por cuota avisa al dueño por el canal que el plugin tiene (`brakepush`); si no hay ninguno configurado o detectado, lo dice en pantalla y el aviso registrado no queda en `no-channel`. Sirve a: C12
- R30: La corrida pausada por cuota se reanuda sola cuando vuelve la cuota, sin que el dueño escriba. Sirve a: C12
- R31: El tiempo de una pausa por cuota no cuenta contra las horas del techo de la corrida. Sirve a: C12
- R32: El techo en dólares de una corrida cuenta el gasto del Lead, como dice la regla de las corridas, y el `run.json` y el diario dicen si la corrida terminó en `ceiling` por horas o por dólares. Sirve a: C13
- R33: Una corrida de enjambre queda atribuida a su sesión real: el id de sesión del registro y el del informe son el mismo. Sirve a: C13
- R34: `config/prices.json` trae precio para `muse-wonder-full-1.0` y `gemini-4-argon-high`, de modo que `aether-report` no deja entrada sin US$ por esos modelos. Sirve a: C13
- R35: Reanudar una sesión no reescribe el `startedAt` de `sessions/<id>.json`: queda el del primer inicio. Sirve a: C13

### Exámenes

- R36: Un diseño corto sobre `plan.md` o `tasks.md` no reduce el examen guardado de la feature: suma las pruebas del cambio o actualiza las del mismo `id`, y conserva las demás. Sirve a: C14
- R37: `aether-exam store` nunca borra un examen guardado sin dejar copia del anterior. Sirve a: C14

### Harnesses (sin llamadas reales)

- R38: Un rechazo por la cuenta (deshabilitada por el proveedor, autenticación vencida, facturación, modelo inexistente, entrada estándar esperada) se clasifica como clase propia, distinta de la falla del modelo y de la cuota, a partir de los textos reales de los issues: «This service has been disabled in this account for violation of Terms of Service» (agy), `401 token_expired` y «Reading additional input from stdin» (codex), «402 Billing verification failed» y «does not exist or you lack access» (muse). Sirve a: C15
- R39: Tras un rechazo de cuenta el par queda marcado con vencimiento (`markedUntil`), y la elección de par de lanes, asientos y delegados no lo vuelve a probar mientras dure la marca. Sirve a: C15
- R40: La causa completa del rechazo queda registrada: `lib/harness/codex.js` no corta stderr a la primera línea, y el resultado del intento lleva la clase y el texto del motivo. El #339 no lleva código propio: se cierra con este requisito. Sirve a: C15
- R41: El resultado de un intento guarda `stopReason` cuando el harness lo informa (Claude y grok), de modo que el archivo de resultado lo registra. Sirve a: C16
- R42: **No se construye en esta corrida (decisión del Lead, 2026-12-10).** Cambiaría la decisión A132, que deja este punto al dueño («dejarlo como esta si es lo que reocmiendas», 2026-11-18, en #320). La tarjeta no trae palabras del dueño que la cambien, así que A132 sigue: una respuesta de solo lectura sin motivo de parada de agy, codex o muse se sigue cerrando sola. La pregunta va a la lista del dueño. R41 sigue: el motivo de parada se guarda cuando el harness lo da.

### Menores pendientes

- R43: Cada uno de los 43 menores numerados de #321, más los 3 menores del comentario sobre la spec 046 y los 4 del comentario sobre su enmienda (el primero de la prueba real y tres de las revisiones), está arreglado como su issue propone, con una prueba allí donde el arreglo es de código o de pruebas, o con una comprobación de texto donde es de documentación. Un menor que necesita una decisión del dueño no se construye (ver Proposals). Sirve a: C17
- R44: Los nueve menores numerados de la revisión final de #331 y los menores de las unidades task-2, task-5 y task-6 que ese issue lista están arreglados con prueba, y `AGENTS.md`, `docs/contributing.md` y el mapa de `docs/reference/components.md` nombran `plugins/aether-ext`. Sirve a: C17
- R45: Los puntos 1 a 3 de #333 están arreglados con prueba: `fetchModelList` no rechaza cuando el arranque del proceso o su flujo fallan y responde que la lista no está disponible; `fetchModels` falla de inmediato cuando una respuesta 200 se corta antes de completarse; las dos pruebas que faltan se escriben. Sirve a: C17
- R46: `tests/aa-single-reader.test.js` salta la carpeta `types/` que Claude Code genera, como ya hacen `tests/no-router.test.js` y `tests/tree-map.test.js`; la prueba pasa con `plugins/*/.claude-plugin/types/` presente. Sirve a: C17, C18

### Entrega

- R47: `npm run validate` pasa con Claude Code 2.1.337 o posterior: las dos advertencias del #335 (la carpeta `bin/` y `ICON_MISSING`) dejan de hacerlo fallar, sin quitar `--strict` para ninguna otra advertencia ni error (ver Assumptions). Sirve a: C18
- R48: `npm run check` pasa sobre la rama: `npm test`, `npm run test:mod` y `npm run validate`; `tests/docs-facts.test.js` pasa y las páginas de `docs/` que describen un comportamiento cambiado por esta spec (guard, delegados, corridas, observación, exámenes, harnesses) dicen lo nuevo. Sirve a: C18
- R49: La versión `0.50.0` está en `plugin.json`, en el pin de `tests/launcher.test.js`, en la línea `Version` del README y en la primera línea `Version X.Y.Z:` del changelog, con una entrada que lista los arreglos, como manda `docs/contributing.md`. Sirve a: C19
- R50: Ningún arreglo ni prueba de esta spec hace una llamada real a agy, codex, grok, cursor o muse: los adaptadores se prueban con salidas de mentira y `AETHER_LANES_CONFIG` apuntando a un archivo que no existe. Sirve a: C20

## Proposals

Estos puntos salen de los issues pero no sirven a un criterio de la tarjeta, o piden una decisión del dueño. No se construyen; cada issue afectado se comenta con ellos y queda abierto si el punto es parte de su cierre.

- **#325, tercera falta.** Dar una salida a una tarea cuyo `AETHER-OWNS` quedó mal escrito (corregir el alcance sin subir de peldaño y sin fusionar a mano). Por qué: hoy solo quedan `fix` o fusionar sin veredicto. La tarjeta pide solo prevenir el error al lanzar.
- **#336, salidas extra.** Detener el árbol de procesos de un intento dado por muerto antes de lanzar su rescate, conservar los resultados que el intento dejó en el `.aether/tmp/` ignorado de su worktree antes de limpiarlo, y guardar en el log el inicio de cada corrida. Por qué: el issue las espera, pero la tarjeta cubre solo «un intento a la vez» y el `approve` rechazado.
- **#341, punto 5.** Que el almacén de calibración use una ventana de tiempo y no todo el histórico. Por qué: la tarjeta no lo pide y cambia qué datos se conservan.
- **#344, punto 1.** Una sesión de 24,6 h (`478a15c8`) sin ningún registro de uso. Por qué: no hay causa conocida; se mira al implementar R32 a R35 y, si se halla en el código, se comenta en el issue.
- **#321, tres puntos que el revisor dejó fuera.** (a) Los listados de modelos de `agy` y `grok` reciben todo el entorno del dueño, (b) `aether-plan skills install` no comprueba por sí mismo que el revisor semántico aprobó la skill, (c) `aether-report` no lee `minorsOmitted`. Por qué: el issue pide decidirlos, y (a) y (b) tocan seguridad.
- **#331, observaciones de la prueba real y menor de unidad sin causa.** La transcripción etiqueta al modelo externo como `claude-sonnet-5-5` con uso 0, el modelo externo se presenta como Claude porque lee la línea «You are powered by…» (el diseño la dejó sin reescribir a propósito), `AETH_EXT_CTX` debe fijarse al tamaño real del modelo, y `tests/observe-guarantees.test.js:172` (E12) falló de forma intermitente sin causa conocida. Por qué: son decisiones de diseño o no tienen causa; el issue queda abierto con una nota.
- **#333, punto 4.** Tras elegir la página siguiente o anterior del selector, el `Select` se dibuja cerrado y hace falta otro Enter. Por qué: se observó en Claude Code 2.1.334 y puede ser del cliente, no del módulo; se revisa y, si es del módulo, se arregla.
- **#335, decisión de fondo.** Elegir entre agregar un icono y mover los archivos de `bin/` (el diseño depende de que los nombres `aether-*` salgan de `bin/`), o quitar `--strict` para esas dos clases. R47 toma el camino reversible de Assumptions; la decisión queda para el dueño.

## Assumptions

- **#319 y #327.** Se suman las pruebas del cambio al examen completo en vez de reemplazarlo (supuesto del Lead en la tarjeta). Base: la tarjeta. El dueño puede revertirlo.
- **#342.** Si no hay canal configurado, el aviso aparece en pantalla (supuesto del Lead en la tarjeta). Base: la tarjeta. Reversible.
- **#321 y #331.** Un menor que resulta necesitar una decisión del dueño no se construye; va a Propuestas y su issue queda abierto con una nota (supuesto del Lead en la tarjeta).
- **#339.** No lleva código propio (la tarjeta): R40 lo cubre y se cierra con #340.
- **#335 (R47).** Como la advertencia de `bin/` no se arregla sin rediseñar y el icono pide una imagen de marca, el camino reversible es que `npm run validate` acepte esas dos advertencias nombradas y nada más: `--strict` sigue para todo lo demás y para el marketplace. Base: `claude plugin validate` con Claude Code 2.1.341 en esta rama da exactamente esas dos advertencias (`bin:` e `ICON_MISSING`). Reversible: se vuelve el script a `--strict` completo y se agrega el icono, a la palabra del dueño.
- **#351 (R5, R6).** Un worktree «que Aether creó» se reconoce por estar bajo `.aether/worktrees/` (delegados y unidades de `aether-wt`); los worktrees que el dueño abre por su cuenta, como `.worktrees/` de este repositorio, no cuentan. Base: AGENTS.md y el issue («solo dentro de esas copias»). Es el lado seguro: ante la duda, `delete`.
- **#347 (R7).** «Con lo último conocido» significa leer `origin/<rama por defecto>` tal como está en el repositorio, sin `git fetch` ni red al inicio. Base: el inicio de sesión no debe esperar a la red. Reversible: añadir el `fetch` barato que el issue también menciona.
- **#340 (R39).** La marca de cuenta lleva vencimiento (no es permanente), para que un par vuelva a probarse cuando el dueño vuelva a pagar un plan. Base: la regla del dueño de que un reinicio declarado es una pista y la marca existente `markedUntil`. La duración la fija el plan.
- **#349 (R22).** El ciclo de revisión extra está acotado por los techos de la corrida, no por un número fijo de vueltas. Base: la tarjeta («una revisión final más») y las reglas de las corridas autónomas. Reversible.
- **#320 (R42).** La tarjeta pedía que una respuesta sin motivo de parada quedara pendiente del Lead, pero eso revierte la opción 1 que el dueño dio el 2026-11-18 en #320 («dejarlo como esta si es lo que reocmiendas», A132). El Lead lo sacó del alcance el 2026-12-10, antes del enjambre: A132 sigue, y la pregunta va a la lista del dueño. Reversible.
- **#118, #323, #326 (R8 a R10).** Las causas no se conocen por lo que dicen los issues: sus fallas son de un proceso o de un archivo en uso real. Si el plan no logra reproducir una causa en una prueba, el arreglo se limita a lo que sí se pueda probar y la causa se comenta en el issue en lugar de darlo por cerrado.
- **#344 (R32).** El `run.json` guarda el gasto del Lead y dice por qué terminó una corrida en `ceiling`. Base: la regla de las corridas y el punto 4 del issue; sin eso el techo no se puede comprobar.

## Irreversible actions

None. El trabajo vive en la rama `feat/054-arreglos-de-uso` y en su worktree; integrar a `main`, hacer push, etiquetar, publicar o instalar esperan el sí del dueño y no son parte de esta spec.

## Out of scope

- Los otros 19 issues abiertos: #1, #147, #202, #206, #207, #211, #212, #213, #216, #218, #219, #220, #222, #223, #225, #226, #322, #343 y #350.
- Cualquier llamada real a agy, codex, grok, cursor o muse.
- Integrar a `main`, hacer push, etiquetar, publicar o instalar.
- Todo lo que está en Proposals.
