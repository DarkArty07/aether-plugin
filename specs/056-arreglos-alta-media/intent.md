# Tarjeta de intención: 056, los issues abiertos de prioridad alta y media

## Palabras del dueño

- El 2026-12-11, con los 34 issues abiertos delante: «ordenalos por prioridad».
- Sobre los 12 que el Lead puso en prioridad alta y media: «Como me recomiendas resolver los 12 issues de alta y media».
- Sobre las decisiones que quedaban: «Hazmer las preguntas con opocioens y reocmendaciones para que peuda escoger». Eligió una opción en cada pregunta; sus respuestas están abajo, en «Respuestas a las preguntas».
- Sobre la ruta eligió «Una spec con todo», y después aprobó el plan en el modo de plan de Claude Code.

## Lo que el dueño confirmó

De los 12 issues, 5 (#325, #335, #336, #341 y #344) ya tienen su arreglo principal en 0.50.0, de la spec 054. Siguen abiertos solo por lo que quedó fuera de esa spec, y cada uno lo dice en su último comentario. Esta feature construye:

- los 5 fallos nuevos, #353, #355, #356, #357 y #358, abiertos después de la corrida de la spec 054;
- lo que falta de #336;
- y lo que el dueño acaba de decidir en #325, #341, #343 y #350.

Cada issue tiene su evidencia y sus comentarios en GitHub. El Writer lee cada uno con `gh issue view <n> --comments` antes de escribir su requisito. Los planes externos (agy, codex, muse) ya no están pagados, así que ningún arreglo hace llamadas reales a un harness.

## Criterios (qué y por qué)

Cada criterio cita el issue que lo origina. El porqué es la evidencia de uso de ese issue.

### Enjambre y corridas autónomas
- **#358.** `aether-wt watch` avisa de cada unidad atascada mientras su espera de entrega sigue abierta, también cuando la vigilancia se relanza después de que empezó el atasco. Por qué: en la corrida `20261210-165712-b6d6`, task-32 se atascó, venció su espera de 30 minutos y quedó bloqueada sin que la vigilancia relanzada lo avisara.
- **#357.** Las horas de una corrida autónoma no cuentan el tiempo en que la máquina estuvo suspendida, igual que hoy no cuentan la espera de una pausa de cuota. Por qué: en la corrida `auto-20261210-155141-9c35`, Windows suspendió la máquina unas 11 h. El reloj marcó 18,1 h de un tope de 24 h, casi la mitad era la suspensión, y hubo que ampliar el tope dos veces.
- **#356.** El paso de ops del enjambre corre en un directorio que el workflow conoce y no depende de dónde esté la shell del Lead. Por qué: task-32 falló por infraestructura porque el agente ops corrió en el worktree, ya borrado, de task-14.

### Guard y diseño
- **#355.** Una opción de un envoltorio que escribe un archivo (por ejemplo, `/usr/bin/time --output=<ruta>`) cuenta como escritura de su destino, igual que una redirección. Por qué: hoy esa lectura puede escribir la configuración de Claude Code sin que el guard la vea como escritura.
- **#353.** `/aether:design` acepta una lista de harnesses vacía cuando superdelegation está apagada. Por qué: el diseño de la spec 054 se rechazó al lanzar por esa lista vacía, que con superdelegation apagada no se usa.

### Delegados
- **#336, lo que falta.**
  1. Antes de lanzar el rescate de un intento que se dio por muerto, se detiene todo el árbol de procesos de ese intento.
  2. Los resultados que el intento dejó en el `.aether/tmp/` de su worktree se guardan antes de limpiarlo.
  3. El registro de delegados anota el inicio de cada corrida.

  Por qué: un intento dado por muerto siguió vivo y ocupando la única GPU de la máquina, sus resultados se perdieron al limpiar el worktree, y el registro no permite saber cuántas corridas arrancó una tarea.
- **#325, lo que falta.** Cuando una tarea que edita hizo bien su trabajo pero su `AETHER-OWNS` quedó mal escrito, el Lead puede aprobarla corrigiendo el Owns. El motivo queda en el registro, no se lanza otro intento, no sube de modelo y siguen corriendo las pruebas y las demás revisiones. Por qué: hoy las únicas salidas son `fix`, que sube a otro modelo, o fusionar a mano sin veredicto, y entonces el hook de parada sigue pidiendo el veredicto. Decisión del dueño: «Aprobar corrigiendo Owns».

### Unidades y archivos generados
- **#350.** Un plan puede declarar una sola vez, por patrón (por ejemplo, `*.uid`), los archivos que genera la herramienta del proyecto. Un archivo que coincide con el patrón y está junto a un archivo del Owns de la unidad cuenta como suyo, tanto en el enjambre como en los delegados. Uno que coincide pero no está junto a un archivo del Owns sigue fuera de su alcance. Por qué: los `.uid` que Godot crea junto a cada recurso bloquearon unidades que habían hecho bien su trabajo, cinco veces del 18 de noviembre al 10 de diciembre. Decisión del dueño: «Patrón en el plan».

### Observación
- **#341, punto 5.** Las propuestas de calibración usan solo los datos de los últimos 30 días, no todo el histórico. Por qué: con todo el histórico siguen saliendo propuestas por fallos de versiones que ya se arreglaron. Decisión del dueño: «Últimos 30 días».

### Señal de avance
- **#343.**
  1. Mientras corre un enjambre, un delegado o una corrida autónoma, una barra del mod, que no llama al modelo, muestra las unidades hechas y las que están en curso, y hace cuánto pasó lo último. Aparece sola mientras hay trabajo largo y se va cuando termina.
  2. Mientras corre ese trabajo largo, el Lead escribe al dueño un resumen corto cada 30 minutos, y deja de hacerlo cuando el trabajo termina. Esto es una excepción nueva a la regla de no programar despertadores mientras se espera a un delegado.

  Por qué: en 54 de 129 sesiones el dueño pidió el estado o saludó a mitad de sesión porque no veía nada hasta la notificación. Decisión del dueño: «Barra en la sesión» y «Mensaje periódico del Lead», «Cada 30 min».

## Qué queda fuera

- **#335.** El dueño decidió «Dejarlo como está»: `npm run validate` sigue aceptando solo las dos advertencias nombradas (R47 de la spec 054). El Lead cierra el issue aparte.
- **#344, punto 1.** Por qué la sesión `478a15c8` no dejó registro: lo investiga aparte un delegado de solo lectura.
- Los issues de prioridad baja (#354, #321, #331, #333 y #326) y los que están para decidir (#322, #226, #218 y los inventarios y mediciones).
- Llamadas reales a un harness externo.
- Subir la versión, fusionar a `main`, hacer push o publicar: cada una espera el sí del dueño.

## Respuestas a las preguntas

1. Señal de avance (#343): «Barra en la sesión (Recomendado)» y «Mensaje periódico del Lead».
2. Archivos generados (#350): «Patrón en el plan (Recomendado)».
3. `npm run validate` (#335): «Dejarlo como está (Recomendado)».
4. Calibración (#341): «Últimos 30 días (Recomendado)».
5. Owns mal escrito (#325): «Aprobar corrigiendo Owns (Recomendado)».
6. Frecuencia del mensaje periódico: «Cada 30 min (Recomendado)».
7. Ruta: «Una spec con todo (Recomendado)».

## Supuestos que el dueño aprobó con el plan

1. Si en el cliente remoto del dueño no se ve la barra, el mensaje de cada 30 minutos cubre ese caso.
2. Los archivos generados se declaran en cada plan, no en una configuración global del proyecto.
3. La aprobación que corrige el Owns sirve solo para tareas que editan.
4. La versión que salga será 0.51.0, y se publica solo con el sí del dueño.
