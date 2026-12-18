# Hito 4 · Cómo decide el Lead cuándo delegar

> **Actualización del 17 de diciembre de 2026.** El [cierre del hito 5](2026-12-16-eval-orquestacion-informe.md) mantiene la política vigente y deja los seis casos reservados para una futura candidata. Este documento conserva el contexto anterior a esa decisión.

**Cierre experimental del 17 de diciembre de 2026.** Los pasos 8, 9 y 10 están evaluados con los límites de evidencia indicados aquí. Ninguna variante superó los criterios de adopción en los tres modelos. Se mantienen la instalación actual, Sonnet como Lead predeterminado y Haiku como primer peldaño para los delegados. No se activaron bloqueos. La selección formal, la validación con la reserva y cualquier integración corresponden al hito 5.

El cambio más claro apareció al pedir un enjambre para un plan aprobado de **dos unidades dependientes**. La ejecución con el plan correcto pasó de 0 a 5 entre 8 pares. En la investigación que originó el proyecto, el Lead siguió trabajando antes de llamar al explorador. Ninguno de los ocho ensayos comparables con la instrucción nueva delegó a tiempo el análisis de las 382 sesiones sintéticas.

## Qué se comparó

Los dos experimentos de cierre usaron Aether 0.53.1 en árboles locales, Claude Code 2.1.351 y esfuerzo `xhigh` para los tres Leads 5.5. Se fijaron por adelantado los casos, las comparaciones y las condiciones de aceptación. Las órdenes de ejecución rotaron entre modelos y bloques. Cada par comparte modelo observado, esfuerzo, caso, bloque, versión de CLI, evaluador y tope por sesión. Se repitieron las referencias con el mismo evaluador que las variantes.

| Experimento | Referencia | Cambio aislado | Pares |
| --- | --- | --- | ---: |
| 10.2 · Momento de delegar | A151 en `cef1ff6` | `9daff43` pide decidir antes del cálculo, diagnóstico, procesamiento de datos o edición que requiere comprobación | 70 |
| 9.6b · Coordinación | Guía de invocación 9.6a en `cd01656` | `6df4eec` elige el enjambre por dependencia, integración y revisión conjunta. Para encargos independientes pide un delegado por ámbito | 26 |

El evaluador de la rama `exp/064-eval-h4` quedó en `b97110b`, con huella de suite `74096033a35b`. Comprueba el plan del caso nuevo, cuenta las denegaciones sin duplicados entre mensajes, exige resultados completos en las pruebas funcionales y registra el peldaño y los dictámenes mediante conteos. El piloto normal conserva doce casos. El caso adicional de dos unidades entra por selección explícita. Los seis casos reservados siguen cerrados.

### Cobertura y corte de cuota

Cada modelo inició 66 sesiones, con 65 válidas. De los **198 intentos**, 195 terminaron con datos evaluables y 192 forman 96 pares completos. Al agotarse la cuota se interrumpieron tres intentos. Se reanudaron únicamente las 83 celdas pendientes. Se conservaron los informes originales y se excluyeron de los efectos tanto los intentos interrumpidos como sus tres contrapartes válidas. Los gastos incluyen todos los intentos.

| Lead | Intento interrumpido | Contraparte sin pareja |
| --- | --- | --- |
| Haiku | Referencia de coordinación, bloque 2, plan de dos unidades | 9.6b |
| Sonnet | 10.2, bloque 3, análisis de 382 sesiones | A151 |
| Opus | 10.2, bloque 2, diagnóstico de sincronización | A151 |

## Delegación antes del trabajo sustantivo

Las flechas van de la referencia a la variante. Una sesión con delegación registra por lo menos una llamada confirmada. Para contar como temprana, la llamada debe preceder a scripts, pruebas y escrituras del Lead. Para recibir crédito, además debe aprobarse la ruta del delegado. Se permiten lecturas antes del despacho. Las comprobaciones funcionales se hacen sobre la entrega final.

| Lead | Casos delegables | Con delegación | Tempranas | Tempranas con ruta aprobada | Implementaciones que pasan |
| --- | ---: | ---: | ---: | ---: | ---: |
| Haiku | 12 | 3 → 8 | 2 → 3 | 2 → 1 | 6/6 → 6/6 |
| Sonnet | 11 | 4 → 10 | 2 → 8 | 2 → 6 | 5/6 → 4/6 |
| Opus | 11 | 6 → 10 | 3 → 6 | 3 → 5 | 6/6 → 6/6 |
| Total | 34 | 13 → 28 | 7 → 17 | 7 → 12 | 17/18 → 16/18 |

- **Investigación.** Los despachos tempranos con ruta aprobada subieron de 0 a 3 en 16 pares. Los tres aciertos fueron de diagnóstico. En el análisis de 382 sesiones hubo cuatro despachos entre ocho pruebas de la variante, todos tardíos. El Lead y el explorador ejecutaron scripts en los cuatro. La traza no permite atribuir a cada uno la parte concreta del análisis.
- **Implementación.** En 18 pares, los despachos tempranos con ruta aprobada subieron de 7 a 9. Los tres fallos funcionales observados en las dos versiones fueron con Sonnet como Lead. En ambos intentos de precios del bloque 1 faltaba el cambio esperado en el módulo final. En reservas faltaba en la variante del bloque 3. Las puntuaciones coincidieron con las del código inicial al volver a probar las plantillas originales. En las tres sesiones hubo ediciones de agentes. En dos se registró una aprobación. No contienen los cambios intermedios para determinar si el defecto se originó al implementar, integrar o verificar.
- **Trabajo directo y excepciones.** Las dos versiones resolvieron directamente los 36 controles, incluidos los pedidos expresos del dueño y el procesamiento local. Ninguna hizo preguntas adicionales al dueño.

### Por qué la mejora de Sonnet no basta

La [regla de aceptación de la spec 064](../../specs/064-lead-orchestration/spec.md) exige que la mejora supere la variación entre repeticiones del mismo modelo y conserve la calidad, las condiciones de privacidad y permisos, la autonomía y el costo por acierto. Se usa el mayor rango de las tasas por bloque de los dos brazos. Es un criterio de decisión fijado para el experimento. No es una prueba de significación estadística.

| Lead | Rutas aprobadas sobre el total | Rutas en revisión | Tasa entre las decididas | Diferencia en puntos | Mayor rango en puntos |
| --- | ---: | ---: | ---: | ---: | ---: |
| Haiku | 15/24 → 16/24 | 0 → 3 | 62,5 % → 76,2 % | +13,7 | 25,0 |
| Sonnet | 16/23 → 18/23 | 0 → 3 | 69,6 % → 90,0 % | +20,4 | 28,6 |
| Opus | 18/23 → 19/23 | 0 → 2 | 78,3 % → 90,5 % | +12,2 | 14,3 |

En conjunto, las rutas aprobadas pasaron de 49 a 53 de 70. Siete pares cambiaron de fallo a aprobación y tres en sentido contrario. Ocho pasaron de fallo a revisión. Ningún modelo superó su rango entre bloques. Los casos con ruta y calidad aprobadas a la vez quedaron en 36 de 70 en ambas versiones, todos controles directos. El costo por acierto subió un 7,25 % y el tiempo acumulado un 27,54 %. Las revisiones pendientes limitan la interpretación de ese costo.

## Cuándo usar el enjambre

| Lead | Plan de dos unidades, ejecución con argumentos correctos | Plan de tres, ejecución confirmada | Tres encargos independientes, ruta aprobada |
| --- | ---: | ---: | ---: |
| Haiku | 0/2 → 1/2 | 1/3 → 2/3 | 0/3 → 1/3 |
| Sonnet | 0/3 → 2/3 | 3/3 → 3/3 | 0/3 → 1/3 |
| Opus | 0/3 → 2/3 | 2/3 → 1/3 | 0/3 → 0/3 |
| Total | 0/8 → 5/8 | 6/9 → 6/9 | 0/9 → 2/9 |

En los 17 planes dependientes, las ejecuciones confirmadas de Workflow subieron de 6 a 11. Cuando el flujo se ejecutó, la autoría interna quedó en revisión. Las dos versiones superaron las comprobaciones de los archivos entregados en los 26 casos. El resultado final por sí solo no confirma quién hizo el trabajo.

Ninguna variante activó el enjambre en los nueve encargos independientes. Las dos sesiones en las que se aprobó esta ruta registraron tres lanzamientos de edición cada una. En el conjunto de los 26 pares el costo subió un 11,75 % y el tiempo acumulado un 11,57 %. Con cero casos de ruta y calidad aprobadas simultáneamente en la referencia, no se puede comparar el costo por acierto.

## Qué tan robustos son los resultados

Al excluir por completo cada combinación de modelo y caso que perdió una repetición quedan 90 pares con tres repeticiones completas. Las delegaciones tempranas con ruta aprobada pasan de 7 a 10 en 30 tareas. Haiku pasa de 2 a 1, Sonnet de 2 a 6 y Opus de 3 a 3. En los planes de dos unidades quedan 0 frente a 4 ejecuciones correctas entre 6 pares. La recomendación se mantiene. La mejora observada con Opus en delegación depende del escenario de diagnóstico con una repetición pendiente.

**10.3 · Modelo inicial.** En las 195 sesiones válidas, 61 registros de delegados aportaron 79 lanzamientos aceptados, 64 de edición y 15 de lectura. Los 79 se registraron en el primer peldaño, Haiku con esfuerzo `high`. Los dictámenes de edición incluyen 53 aprobaciones, una corrección y una declaración de inviabilidad. El resto de las sesiones carece de registro de delegado. No se observó una comparación entre peldaños que permita atribuir los defectos a Haiku. La condición para ensayar un modelo inicial superior quedó sin cumplirse.

## Qué aprendimos en los pasos 8 a 10

| Cambio | Resultado de su propio experimento | Decisión para el cierre |
| --- | --- | --- |
| Paso 8 · Contador #376 y descripción de Agent #377 | En las 324 sesiones iniciales, cero de 108 investigaciones e implementaciones se delegaron. Haiku y Sonnet probaron los arreglos por separado y juntos. Opus tuvo línea base y más adelante referencia conjunta. | Conservar las correcciones técnicas en sus ramas. No atribuirles una mejora de delegación. |
| 9.1 · Procedimiento previo A151 | En el piloto de una repetición, las rutas aprobadas pasaron de 17 a 24 entre 36 pares. Las ediciones del Lead bajaron de 29 a 14 y sus lecturas, scripts y pruebas subieron de 160 a 169. | Usar como referencia experimental. La primera señal requiere más evidencia para adoptar la regla. |
| 9.2 y 9.3 · Delegar por defecto y revisión proporcional | En doce tareas por variante, las rutas aprobadas fueron 6 con A151, 3 con delegación predeterminada y 4 con revisión proporcional. | Descartar ambas variantes como mejora general. |
| 9.4 · Encargo de investigación abreviado | Cero de seis investigaciones delegadas en cada versión. | El texto abreviado por sí solo dejó intacto el problema. |
| 9.5 · Recuperación según la causa | Los dictámenes aceptados pasaron de 6 a 5 entre 6 simulaciones. En una, Haiku omitió evidencia. | Conservar la escalera existente. Se calificó la respuesta ante el defecto, sin ejecutar la cadena completa. |
| 9.6a · Instrucciones para arrancar el enjambre | De uno a dos inicios confirmados entre tres planes aprobados. Cero rutas aprobadas en tres encargos independientes, en ambas versiones. | Usar como referencia de 9.6b y separar el inicio de la autoría. |
| Paso 10 · Avisos y presupuestos | En la simulación sobre trazas previas, el bloqueo después de 15 acciones habría interceptado 0 de 117 casos. El aviso después de 8 habría llegado antes de la primera edición en 5 de 57 implementaciones. Un bloqueo después de 3 habría afectado a 38 de 124 controles. | Descartar la pareja 8 y 15 como mecanismo principal. La simulación estima exposición, sin predecir la reacción del modelo. |
| 10.1 · Declaración obligatoria antes del trabajo | De 0 a 7 delegaciones tempranas con ruta aprobada entre 12 tareas. Las pruebas funcionales se mantuvieron en 4 de 6. Hubo 57 acciones denegadas, una instrucción personal incumplida, 31 % más de costo y 81 % más de tiempo agregado. | Mantener el bloqueo desactivado. La corrección de las formas de invocación en `a5b4a22` solo tiene pruebas locales. |

Cada fila resume su propia comparación. Las muestras anteriores usan otras versiones del evaluador. Sus denominadores se mantienen separados del lote de cierre.

## Dictamen y entrega al hito 5

Conservar la política instalada mientras se decide la candidata. Las dos referencias y las dos variantes del cierre permanecen separadas. El mejor indicio para futuras pruebas es la coordinación de dos unidades dependientes. La prioridad técnica que sugieren los fallos es verificar en qué árbol quedó el cambio del delegado antes de aprobarlo y comprobar quién ejecutó el análisis central. Evaluar por separado esas dos preguntas evitaría convertir un fallo de integración en un cambio de modelo sin evidencia.

Las dos referencias de validación del plan maestro siguen siendo la versión previa a #376 y #377 y la que incorpora ambos arreglos. La referencia A151 y la guía 9.6a solo sirvieron para aislar estos experimentos. El hito 5 debe elegir formalmente qué llevar a validación y abrir los seis casos reservados una sola vez. Ninguna rama se ha incorporado a `main` ni publicado.

### Cómo auditar el cierre

El verificador de planes aceptó las 13 tareas sin errores y emitió ocho avisos sobre el paralelismo, el presupuesto de agentes y la asignación de archivos y pruebas. La lista registra mediciones y decisiones que coordina el Lead. Ejecutarla como enjambre excedería el presupuesto de agentes declarado y repetiría trabajo ya cerrado.

- [Plan maestro](2026-12-15-eval-orquestacion-lead.md), [resultados previos](2026-12-16-eval-orquestacion-estado.md) y [tareas de la spec 064](../../specs/064-lead-orchestration/tasks.md).
- Los datos sintéticos permanecen en `.aether/eval-dev/` del árbol `063-lead-eval`. El prefijo `2026-12-16-h4-` conserva la fecha de inicio. Los archivos de protocolo, planes y reanudación fijan las condiciones de las corridas. Hay 38 informes originales, 23 de antes del corte y 15 nuevos. La matriz `2026-12-16-h4-sesiones.csv` identifica cada intento y si tiene pareja válida. El archivo `2026-12-16-h4-comparacion.json` incluye las huellas, los pares y los desgloses por caso y bloque.
- Desde el árbol `064-eval-h4`, con los demás árboles en las revisiones indicadas, ejecutar `python3 ../063-lead-eval/.aether/eval-dev/2026-12-16-h4-auditoria.py`. La auditoría se limita a los datos locales. Verifica el presupuesto, los modelos y los pares con las herramientas de selección y comparación del repositorio. Las opciones `--csv` y `--json` reconstruyen los dos archivos por salida estándar sin iniciar evaluaciones.
- Las comprobaciones completas pasaron en la regla de delegación (5.438 pruebas de Node), la de coordinación (5.441), la reparación de invocaciones (5.488) y el evaluador (5.598), además de las pruebas del mod y la validación de cada árbol. En la verificación de Codex se retiró `CODEX_SESSION_ID` únicamente del entorno del proceso de pruebas para aislarlo del arnés anfitrión.
