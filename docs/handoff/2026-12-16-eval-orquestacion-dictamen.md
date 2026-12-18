# Qué política del Lead pasa a validación

**Dictamen del 17 de diciembre de 2026 · Spec 064, T011.** Se mantiene la política vigente. Ninguna de las variantes probadas reunió los requisitos de adopción en los tres modelos. Quedan disponibles en una rama local el evaluador y las dos correcciones técnicas. La instalación del usuario sigue igual.

La [spec 064](../../specs/064-lead-orchestration/spec.md) separa la condición para elegir una política (R7) de la validación de la elegida (R8). Aplica el escenario 3. **T012 queda sin aplicar y la reserva de seis casos sigue intacta.** Gastarla en una comparación de la misma política consigo misma impediría usarla para una mejora futura.

## Qué se decidió con cada resultado

El [cierre del hito 4](2026-12-17-eval-orquestacion-cierre-h4.md) describe el protocolo y las revisiones. Se verificaron otra vez los 38 informes. De 198 intentos, 195 fueron válidos. Se excluyeron del efecto los tres interrumpidos y sus tres contrapartes, quedando 96 pares. Cada par compara el mismo modelo, caso y bloque bajo el mismo evaluador.

| Pregunta | Evidencia | Decisión |
| --- | --- | --- |
| ¿Adoptar la instrucción de decidir antes de ejecutar, 10.2? | En 34 tareas delegables pasó de 7 a 12 delegaciones tempranas con ruta aprobada. En 18 implementaciones, la entrega pasó las pruebas en 17 con la referencia y en 16 con la variante. | Mantener la referencia de producción. Los tres modelos quedaron por debajo de la variación entre bloques y el costo por acierto subió en cada uno. |
| ¿Elegir el enjambre por dependencia e integración, 9.6b? | De 0 a 5 ejecuciones con el plan correcto en 8 pares de dos unidades. En 9 pares de tres unidades hubo 6 inicios confirmados con cada regla. En 9 pares de encargos independientes las rutas aprobadas pasaron de 0 a 2. | Conservar la señal favorable para los planes de dos unidades. La autoría del trabajo del flujo sigue sin comprobarse y la mejora de ruta no se repitió en todos los modelos. |
| ¿Adoptar otra regla previa o un bloqueo? | Los pilotos de una repetición no miden variación. La declaración obligatoria 10.1 contó 57 denegaciones y un incumplimiento de una instrucción personal. En la simulación, un bloqueo después de 15 acciones no habría intervenido en ninguno de los 117 casos de interés. | No introducir avisos, límites o bloqueos nuevos. |
| ¿Cambiar el modelo inicial de los delegados? | Las pruebas funcionales detectaron tres entregas fallidas. El registro confirma ediciones de agentes, pero no contiene el estado intermedio del código. | Se mantiene Haiku como primer peldaño y Sonnet como Lead predeterminado. La comparación entre modelos del Lead no mide un cambio de modelo del delegado. |

## Por qué se cierra aun con tres repeticiones pendientes

Hay dos resultados decisivos en grupos completos. No dependen del corte de cuota.

- **10.2 en Haiku.** Están los 24 pares de ocho casos por tres bloques. Las delegaciones tempranas aprobadas bajaron de 2 a 1 en 12 tareas delegables. El aumento en la tasa de rutas aprobadas entre las decididas fue de 13,7 puntos, por debajo de los 25 puntos de variación. El costo por acierto creció un 24,4 %.
- **9.6b en Opus.** Están los 9 pares de tres casos por tres bloques. La ruta recibió cero aprobaciones en las dos versiones. El cambio de cero a dos inicios con el plan correcto de dos unidades quedó en revisión de autoría. Todos los archivos finales superaron la rúbrica en ambas versiones.

En Sonnet, la regla 10.2 elevó las delegaciones tempranas con ruta aprobada de 2 a 6 entre 11 pares, y las implementaciones que pasaron las pruebas bajaron de 5 a 4 entre 6. La diferencia de una entrega merece investigación y, por sí sola, no demuestra una regresión causal.

Al restringir las comparaciones a los 90 pares de combinaciones con tres repeticiones completas se mantiene la decisión. Tampoco cambia si se recalcula el momento de la delegación considerando únicamente acciones exitosas. En ese análisis de sensibilidad un caso de Opus pasa de tardío a temprano, pero conserva la revisión de autoría.

## Qué contiene la entrega técnica

El punto de integración local `8245fdd` reúne el evaluador `b97110b`, las correcciones de #376 y #377 de `ab45a13` y la documentación de `2f92bb6`. El plugin conserva los archivos de la referencia con ambas correcciones. La línea base previa a ellas es `d7dbcf3`. A151 en `cef1ff6` y 9.6a en `cd01656` fueron controles experimentales de 10.2 y 9.6b respectivamente. Ninguno se incorpora a las instrucciones de esta entrega.

El cierre acredita la capacidad de medir y los resultados de la comparación. El problema de delegación temprana en las investigaciones continúa abierto.
