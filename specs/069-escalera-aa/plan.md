# 069 · Cómo decidir si conviene cambiar la escalera

[Diseño](design.md) · [Cifras y ensayo reproducible](research.md) · Decisión del 22 de diciembre de 2026, datos del día 21

**Estado al 22 de diciembre.** El dueño eligió implementar 1.1.0 en una rama separada. La [especificación](spec.md) y las [tareas](tasks.md) describen la entrega. Las secciones siguientes conservan la evaluación que motivó el diseño. La validación con días de uso, el ajuste de objetivos y la personalización quedan aplazados. La entrega posterior quedó registrada en la etiqueta `aether--v1.1.0` (`14f2add`).

## El cambio mínimo que vale la pena probar

La pregunta actual es cuánto puntúa el Claude que ejecutaría este paso. La propuesta es que Aether guarde una exigencia de calidad independiente para cada nivel y resuelva por separado qué agente puede cubrirla. Así un nuevo Sonnet puede mejorar la alternativa nativa sin retirar automáticamente a Terra o Hydrogen.

| Decisión | Propuesta para un prototipo posterior | Qué se conserva |
|---|---|---|
| Cuándo subir | Tras un rechazo atribuible al resultado, buscar el siguiente nivel y exigir mejora sobre el par que trabajó | El veredicto, el trabajo previo y los hallazgos acompañan la subida |
| Quién participa | Aplicar los mínimos del rol a cada par admitido, disponible y con medición comparable | Herramientas autorizadas, exclusiones, barreras de cuota y facturación, modelos que pidió el dueño |
| Quién trabaja | Comparar calidad y costo dentro del grupo, priorizar la cuota que se renueva antes y después el menor costo | Una sola función de elección, el orden actual y la tolerancia de un punto al implementar |
| Quién supervisa | Exigir al menos el nivel de supervisión previsto y la calidad del autor efectivo, tomando el mayor valor | Piso estricto, separación de autores cuando procede y restricciones del rol |
| Qué pasa sin externos | Elegir un respaldo nativo que cubra la exigencia. Si ninguno puede, informar el límite | Funcionamiento sin suscripciones adicionales y sin saltos de calidad hacia abajo |

Con superdelegación apagada se mantiene la vía nativa. El modelo solicitado explícitamente por el dueño sigue en Claude conforme a la autorización vigente. El Lead no cambia de anfitrión. El revisor de delegados, el supervisor del enjambre y los puestos de diseño tienen circuitos diferentes. Ningún resultado de implementación basta por sí solo para acreditar a un revisor.

## De dónde salieron los cinco objetivos del ejemplo

Se mantuvieron cinco posiciones para poder comparar la forma de la escalera publicada. Se eligieron valores redondos de v5.1 que prueban puntos de corte del catálogo. **Son hipótesis de diseño, no un ajuste estadístico ni cinco umbrales que AA recomiende.** Sería posible usar menos posiciones. Los niveles se fijarían al publicar una política y se revisarían al cambiar de escala, sin recalcularlos a partir de los habilitados en cada máquina.

| Objetivo | Mínimo al implementar | Primer Codex por costo | Primer agy por costo | Pregunta que pone a prueba |
|---:|---:|---|---|---|
| 26 | 25 | Terra `low` | Hydrogen `medium` | ¿Puede conservarse una entrada económica con otros harnesses aunque salga Haiku? |
| 36 | 35 | Sol `low` | Hydrogen `medium` | ¿Se evita repetir una elección que ya falló? |
| 46 | 45 | Sol `medium` | Hydrogen `high` | ¿Hay un escalón intermedio sin ir directo a Sol `max`? |
| 54 | 53 | Sol `max` | Neon `high` | ¿Qué opciones externas quedan en un nivel alto? |
| 61 | 60 | — | — | ¿Se respeta un nivel que solo alcanza la vía nativa? |

Las filas son consultas independientes a [`choose`](../../plugins/aether/lib/superdelegation.js), por harness, con cuotas disponibles y empate en renovación. Al cambiar el objetivo inicial de 26 a 26.1 cae Terra `low`, que puntúa 25.0. Al bajar el último de 61 a 60 entra Neon `xhigh`, con 59.1. De ahí la importancia de comprobar sensibilidad y medir la calidad antes de fijar los cortes.

### Cómo fijar los objetivos de una versión

Antes de adoptarlos, variar cada objetivo un punto a ambos lados. En el [ensayo reproducible](research.md) el número de candidatos por posición cambia de esta manera.

| Variante | Nivel 1 | Nivel 2 | Nivel 3 | Nivel 4 | Nivel 5 |
|---|---:|---:|---:|---:|---:|
| Un punto menos | 23 | 18 | 10 | 3 | 1 |
| Objetivos propuestos | 23 | 17 | 9 | 3 | 0 |
| Un punto más | 22 | 16 | 9 | 2 | 0 |

Para el prototipo, elegir solo los cambios que alteran un autor, un supervisor o la posibilidad de ejecutar. Compararlos con las mismas tareas, reservar una parte de los casos para comprobar la elección y publicar tanto los fallos como los aciertos. Si dos posiciones envían siempre los mismos encargos al mismo par tras aplicar la mejora mínima, ensayar suprimir una y medir el efecto de perder ese intento. Congelar los objetivos al aprobar la versión. No reajustarlos por cada actualización de Claude ni por las cuotas de una máquina.

### Tres pruebas que pueden invalidar la propuesta

1. **La subida repite un par.** Hydrogen `medium` da 36.0. Si trabajó en el primer nivel, el segundo también lo admitiría. Ensayar como mínimo efectivo el mayor entre el piso del nuevo nivel y el puntaje del último autor más el salto de la ley, hoy 2. En este caso se pedirían 38.0, sin volver a descontar la tolerancia. Con todos los grupos de agy empatados, Neon `low` (38.8) sería el más barato que lo supera. Si falta un par suficiente se omite esa opción. Al agotar alternativas se declara la situación en vez de repetir el par sin avisar.
2. **El respaldo se come varios escalones.** Si se permite cualquier esfuerzo nativo, Sonnet `low` da 45.9 y es el Claude más barato que alcanza los objetivos 26 y 36. Un rechazo de ese modelo pediría al menos 47.9. La calidad del agente que de verdad respondió debe sobrevivir tanto a una reanudación como a un cambio de cuota. Un bloqueo de permisos o entorno conserva su causa aparte.
3. **Una buena elección deja sin supervisor.** Para un mínimo estricto de 54 solo Neon `high` y `xhigh` califican fuera de Claude en la muestra. Si Neon fue autor, excluir su familia deja cero. Comprobar el respaldo nativo, la independencia y la calidad antes de dar por cubierta la revisión. Si es imposible cumplirlas, el sistema debe explicar el conflicto.

El ensayo con objetivos independientes amplía la variedad de candidatos respecto de la ley actual recalculada. El criterio de adopción es conservar la calidad y evitar gasto o dependencia innecesarios del plan de Claude.

## Reglas del prototipo

### Elegir y respaldar

- **Entrada.** Guardar la política y la versión del índice con los cinco objetivos. Conservar la tabla de pares y el par nativo separado del mínimo. Calcular los puntos en décimas. Usar la ley de dos puntos y la tolerancia de uno ya configuradas en Aether.
- **Implementación externa.** Para el nivel `i` pedir `max(objetivo[i] − 1, mejora pendiente)`. Sin rechazo previo se omite el segundo término. Después de un rechazo de calidad, la mejora pendiente es el puntaje del autor real más dos. No permitir que una alternativa por cuota o un par preferido eludan ese mínimo.
- **Respaldo.** Para el piloto usar solo los esfuerzos nativos ya admitidos por la ley, `high` y `xhigh`. Probar el Claude permitido de menor costo que alcance `max(objetivo[i], mejora pendiente)`. Con las mediciones de 5.6 y sin fallos previos daría Haiku `high`, Sonnet `high` en los tres niveles intermedios y Opus `high` en el último. Se validaría cada respaldo y su precio antes de habilitarlo. Esto explica por qué cinco posiciones no garantizan cinco intentos nativos distintos.
- **Ausencia de Haiku.** La simulación retira sus filas para comprobar el filtro externo. Para hacerlo en producción haría falta aprobar un nuevo inicio nativo y revisar las autorizaciones. En el piloto conservar el inicio en Haiku y las rutas exclusivas de Claude. Nunca interpretar la ausencia de una fila como permiso para usar Sonnet.
- **Casos que se mantienen.** Conservar la política nativa actual cuando la superdelegación está apagada y las tareas colocadas por el dueño en Claude. Distinguir un rechazo con hallazgos de una repetición sin veredicto, de una cuenta sin cuota y de una petición de contexto. Mantener el bloqueo por causas repetidas. Al llegar al límite, detener la escalada y mostrar el motivo. No ampliar el presupuesto de llamadas.

### Revisar con la información del autor

El supervisor del enjambre toma el objetivo de la posición siguiente con piso en la tercera y tope en la quinta. Los valores iniciales serían 46, 46, 54, 61 y 61. Se exige como mínimo el mayor entre ese valor y la puntuación del autor efectivo, sin tolerancia. Respetar además el esfuerzo de revisión que pida el plan. Para el respaldo nativo se conserva el esfuerzo mayor entre el previsto para revisar y `Review`. Una exigencia expresa de revisión superior conserva como mínimo los puntos de su referencia. Validar las excepciones nativas de familia que permite 1.0.0 por separado. Una revisión de la misma familia no cuenta como independiente.

**Límite concreto.** Si Opus `high` de 61.2 es el autor, ningún externo del corte ni otra familia nativa llega a 61.2. Para una tarea que exige independencia estricta hay que indicar la falta de supervisor antes de gastar en ese intento y dejarla pendiente para el Lead. El quinto nivel sigue siendo útil en flujos con otros requisitos de revisión. Si la cuota cambia después de iniciar, conservar el trabajo pendiente de revisión. El ensayo de 23 opciones solo comprueba el filtro de implementación.

El revisor de la edición delegada conserva su propia [referencia de revisión](../../plugins/aether/lib/lane-delegate.js) y el Lead conserva el veredicto. El primer piloto no amplía los roles de ningún modelo. En 1.0.0 [el filtro previo del delegado](../../plugins/aether/lib/router-pick.js) consultaba `reviewer` y la edición consultaba `implementer`. En 1.1.0, una edición nueva usa `implementer` desde la comprobación de cuota, y un delegado de lectura usa `reviewer`. Comprobar ambas decisiones por separado, registrar el par que terminó la tarea y evitar atribuirle al par preliminar un resultado ajeno.

### Actualizar sin perder el trabajo en curso

Fijar al abrir una tarea el identificador de la política y del catálogo. Conservar el nivel, el mínimo aplicado, la combinación efectiva y sus puntos al guardar el resultado. Los saldos, bloqueos y permisos se vuelven a comprobar en cada intento. Un registro anterior sin esa información sigue bajo su política de origen. El cambio de índice se ensaya sobre todo el catálogo a la vez. Las prioridades de lanzamiento se revisan antes de guardar las cifras.

La renovación de Sonnet y Opus nativos a 5.6 requiere verificar sus identificadores y completar [los precios](../../plugins/aether/config/prices.json) desde [el anuncio de Anthropic](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6). No se traslada esa actualización a los alias de otros harnesses sin comprobarlos. Las tarifas por token y el promedio por tarea de AA cumplen funciones distintas.

## Validación por etapas

La [hoja de ruta tentativa](design.md#etapas-propuestas) distribuye el alcance entre posibles versiones. Las comprobaciones de calidad y compatibilidad se hacen antes de adoptar cada cambio.

### 1 · Comparación offline realizada

- Se cotejaron los datos de AA por fecha, modelo, esfuerzo y harness con 1.0.0. Se contrastaron las dos fronteras matemáticas y la selección real antes de ejecutar un trabajo. El [registro](research.md) permite repetir los conteos con Node.js y sin claves.
- Se comparó el resultado de mantener la ley actual, admitir `medium` y ensayar niveles independientes. Reemplazar solo la métrica por el Progress Index mantendría el vínculo al respaldo de Claude. El problema de selección seguiría presente.
- Se separó la información del índice de agentes de la del índice general. La simulación no lee historiales personales, no gasta cuota y no evalúa la calidad de parches.

**Verificación del estudio del 22 de diciembre.** Pasaron 454 pruebas seleccionadas de la base existente. Se cotejaron las 448 celdas posibles del [comparador](comparador.html) con el selector, incluidos el orden de los candidatos y sus costos. Las 16 combinaciones de harnesses, con y sin Haiku, dan 17 posiciones con Haiku y 11 sin él por combinación. En la política independiente, las 80 comparaciones de cinco niveles por 16 combinaciones conservaron los mismos candidatos al retirar Haiku. Estas pruebas verifican la simulación. La validación de la calidad de las soluciones sigue pendiente.

### 2 · Diseño elegido para 1.1.0

Aprovechar [`pareto.js`](../../plugins/aether/lib/pareto.js), [`ladder.js`](../../plugins/aether/lib/ladder.js) y [`superdelegation.js`](../../plugins/aether/lib/superdelegation.js). Evaluar primero una entrada explícita de puntos junto con la referencia nativa que ya existe. Usar los mismos filtros al decidir qué cuotas refrescar en [`router-pick.js`](../../plugins/aether/lib/router-pick.js), al [elegir en el enjambre](../../plugins/aether/lib/lane-pick.js) y al [delegar ediciones](../../plugins/aether/lib/lane-delegate.js). Revisar por separado la referencia del revisor en este último archivo.

En la actualización del catálogo, registrar fecha, versión del índice y procedencia de cada medición. Mostrar diferencias por rol y cuota antes de aceptar la tabla. Una fila ausente, estimada o sin costo se identifica por separado. No se convierte en cero ni recibe la fecha de una lectura que falló. Si cambia la versión o faltan datos para comparar, conservar el último conjunto coherente hasta revisarlo.

Probar con datos sintéticos las rutas con solo Claude, solo agy, solo Codex, varios grupos con renovaciones distintas, cuota agotada, cobro bloqueado, autor excluido, intentos reanudados y un modelo nuevo más fuerte. Un alta nativa con todos los externos y objetivos intactos debe dejar intacta la elegibilidad externa. Las tareas abiertas deben poder leerse con su política original. Antes de proponer una versión menor, comprobar la compatibilidad del contrato 1.x.

### 3 · Comprobar calidad solo donde haya una diferencia relevante

Usar los mismos casos ya disponibles, con la misma base, herramientas, presupuesto, pruebas y revisión, para las opciones que cambien de decisión. Separar el primer intento de la recuperación de una tarea fallida, y la detección de defectos de la producción de código. Comparar tareas aceptadas sin regresiones, defectos que se escapan, intentos, gasto de Claude y gasto total de intentos y revisiones por tarea aceptada. Incluir también el gasto de los intentos que no llegaron a aprobarse.

Un registro histórico solo revela qué ocurrió con quien recibió el encargo. Calcular una ruta alternativa sin ejecutarla permite comprobar cobertura, nunca adjudicarle el éxito del otro modelo. Las ejecuciones reales requieren un presupuesto aparte. Si la evidencia no distingue las opciones, conservar la más sencilla que cumpla los controles.

### 4 · Criterios para decidir y volver atrás

| Comprobación | Condición para avanzar | Si falla |
|---|---|---|
| Independencia del modelo nativo | Cambiar solo las filas de Claude conserva el conjunto y el orden de candidatos externos al mismo nivel, rol, cuota y autor. | Corregir la selección antes de probar con gasto. |
| Rechazo y recuperación | No se repite un autor por debajo de la mejora exigida, tampoco tras una pausa. Un fallo de arranque no gasta un nivel. | Conservar la política anterior. |
| Controles | Ninguna ruta evita una autorización, un límite, la revisión exigida o una exclusión. Toda ruta sin cobertura deja un motivo verificable. | Descartar esa ruta y conservar el trabajo. |
| Calidad y economía | En casos emparejados, conservar las soluciones válidas, sin defectos críticos nuevos. Exigir mejora en gasto total por tarea aceptada o consumo de Claude, sin empeorar el otro. Contrastar duración, intentos y defectos por tipo de tarea. | Descartar la variante que empeore resultados. Si la muestra no distingue las opciones, mantener la vigente. |
| Compatibilidad | Abrir, reanudar y reportar trabajos antiguos y nuevos, con y sin superdelegación. Probar la vuelta a la política anterior antes de publicar. | No liberar como 1.1.0 si se rompe el contrato de 1.x. |

Comparar con las otras tres filas de la [misma simulación](research.md), en especial conservar los nombres actuales y admitir `medium`. Registrar por separado éxitos, tareas sin solución y casos sin revisor. Con cero soluciones aceptadas el costo por éxito queda sin valor y la variante no pasa. En caso de reversión, devolver las nuevas tareas a la última política y catálogo verificados. Conservar la versión de los trabajos abiertos hasta su cierre o pausarlos con su estado si ya no se puede ejecutar esa versión. No reescribir el historial.

## Alternativas que quedan documentadas

También se consideraron fijar cinco pares de Claude a mano, usar tres modelos con una repetición por modelo y admitir `medium` al calcular la escalera. Conservar los cinco nombres desplaza el problema hacia su próxima retirada. Tres modelos con un reintento cambian el presupuesto de intentos y aún dependen de Claude. Admitir `medium` es la alternativa de menor alcance y se debe conservar como punto de comparación por su buen resultado inicial mientras esté Haiku.

- **Ponderación de métricas.** Resulta fácil de explicar, pero elegir pesos arbitrarios puede compensar una falta de calidad con un precio bajo. Mantener el costo como segundo eje.
- **Elo o Bradley–Terry.** Requiere comparaciones sobre encargos comunes. Los veredictos históricos de intentos distintos no son duelos.
- **[Estimación bayesiana](https://mc-stan.org/learn-stan/case-studies/pool-binary-trials.html).** Sería útil si se demuestra una diferencia local repetible por rol. Para dar una probabilidad de éxito habría que calibrarla con resultados comparables. Un índice de AA de 54 no equivale a un 54 % de aprobación.
- **[IRT local](https://arxiv.org/abs/2506.01048).** Estimaría capacidad y dificultad propias de Aether si hubiera suficientes casos comunes. El Progress Index ya aporta la parte histórica general.
- **[Bandits contextuales](https://arxiv.org/abs/2510.07429).** Permitirían explorar nuevas variantes con un costo real en llamadas y riesgo de fallos. Se difieren.
- **[Enrutamiento en cascada](https://proceedings.mlr.press/v267/dekoninck25a.html).** Describe la estrategia de elegir y escalar tras revisar. Aether ya dispone de estos dos mecanismos. La propuesta conserva los dos sin entrenar un modelo adicional.
