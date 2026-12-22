# 069 · Cómo decidir si conviene cambiar la escalera

[Borrador de diseño](design.md) · [Cifras y ensayo reproducible](research.md) · 21 de diciembre de 2026

**Estado.** Investigación terminada para este corte. Quedan abiertas la elección de niveles y la validación de calidad. La rama documenta una opción para 1.x. La implementación y la publicación quedan fuera del alcance de este borrador.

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

### Tres pruebas que pueden invalidar la propuesta

1. **La subida repite un par.** Hydrogen `medium` da 36.0. Si trabajó en el primer nivel, el segundo también lo admitiría. Ensayar como mínimo efectivo el mayor entre el piso del nuevo nivel y el puntaje del último autor más el salto de la ley, hoy 2. En este caso se pedirían 38.0, sin volver a descontar la tolerancia. Con todos los grupos de agy empatados, Neon `low` (38.8) sería el más barato que lo supera. Si falta un par suficiente se omite esa opción. Al agotar alternativas se declara la situación en vez de repetir el par sin avisar.
2. **El respaldo se come varios escalones.** Si se permite cualquier esfuerzo nativo, Sonnet `low` da 45.9 y es el Claude más barato que alcanza los objetivos 26 y 36. Un rechazo de ese modelo pediría al menos 47.9. La calidad del agente que de verdad respondió debe sobrevivir tanto a una reanudación como a un cambio de cuota. Un bloqueo de permisos o entorno conserva su causa aparte.
3. **Una buena elección deja sin supervisor.** Para un mínimo estricto de 54 solo Neon `high` y `xhigh` califican fuera de Claude en la muestra. Si Neon fue autor, excluir su familia deja cero. Comprobar el respaldo nativo, la independencia y la calidad antes de dar por cubierta la revisión. Si es imposible cumplirlas, el sistema debe explicar el conflicto.

El ensayo con objetivos independientes amplía la variedad de candidatos respecto de la ley actual recalculada. El criterio de adopción es conservar la calidad y evitar gasto o dependencia innecesarios del plan de Claude.

## Validación por etapas

### 1 · Comparación offline realizada

- Se cotejaron los datos de AA por fecha, modelo, esfuerzo y harness con 1.0.0. Se contrastaron las dos fronteras matemáticas y la selección real antes de ejecutar un trabajo. El [registro](research.md) permite repetir los conteos con Node.js y sin claves.
- Se comparó el resultado de mantener la ley actual, admitir `medium` y ensayar niveles independientes. Reemplazar solo la métrica por el Progress Index mantendría el vínculo al respaldo de Claude. El problema de selección seguiría presente.
- Se separó la información del índice de agentes de la del índice general. La simulación no lee historiales personales, no gasta cuota y no evalúa la calidad de parches.

### 2 · Prototipo propuesto, pendiente de decisión

Aprovechar [`pareto.js`](../../plugins/aether/lib/pareto.js), [`ladder.js`](../../plugins/aether/lib/ladder.js) y [`superdelegation.js`](../../plugins/aether/lib/superdelegation.js). Evaluar primero una entrada explícita de puntos junto con la referencia nativa que ya existe. Usar los mismos filtros al decidir qué cuotas refrescar en [`router-pick.js`](../../plugins/aether/lib/router-pick.js), al [elegir en el enjambre](../../plugins/aether/lib/lane-pick.js) y al [delegar ediciones](../../plugins/aether/lib/lane-delegate.js). Revisar por separado la referencia del revisor en este último archivo.

En la actualización del catálogo, registrar fecha, versión del índice y procedencia de cada medición. Mostrar diferencias por rol y cuota antes de aceptar la tabla. Una fila ausente, estimada o sin costo se identifica por separado. No se convierte en cero ni recibe la fecha de una lectura que falló. Si cambia la versión o faltan datos para comparar, conservar el último conjunto coherente hasta revisarlo.

Probar con datos sintéticos las rutas con solo Claude, solo agy, solo Codex, varios grupos con renovaciones distintas, cuota agotada, cobro bloqueado, autor excluido, intentos reanudados y un modelo nuevo más fuerte. Un alta nativa con todos los externos y objetivos intactos debe dejar intacta la elegibilidad externa. Las tareas abiertas deben poder leerse con su política original. Antes de proponer una versión menor, comprobar la compatibilidad del contrato 1.x.

### 3 · Comprobar calidad solo donde haya una diferencia relevante

Usar los mismos casos ya disponibles, con la misma base, herramientas, presupuesto, pruebas y revisión, para las opciones que cambien de decisión. Separar el primer intento de la recuperación de una tarea fallida, y la detección de defectos de la producción de código. Comparar tareas aceptadas sin regresiones, defectos que se escapan, intentos, gasto de Claude y gasto total de intentos y revisiones por tarea aceptada. Incluir también el gasto de los intentos que no llegaron a aprobarse.

Un registro histórico solo revela qué ocurrió con quien recibió el encargo. Calcular una ruta alternativa sin ejecutarla permite comprobar cobertura, nunca adjudicarle el éxito del otro modelo. Las ejecuciones reales requieren un presupuesto aparte. Si la evidencia no distingue las opciones, conservar la más sencilla que cumpla los controles.

## Alternativas que quedan documentadas

- **Ponderación de métricas.** Resulta fácil de explicar, pero elegir pesos arbitrarios puede compensar una falta de calidad con un precio bajo. Mantener el costo como segundo eje.
- **Elo o Bradley–Terry.** Requiere comparaciones sobre encargos comunes. Los veredictos históricos de intentos distintos no son duelos.
- **[Estimación bayesiana](https://mc-stan.org/learn-stan/case-studies/pool-binary-trials.html).** Sería útil si se demuestra una diferencia local repetible por rol. Para dar una probabilidad de éxito habría que calibrarla con resultados comparables. Un índice de AA de 54 no equivale a un 54 % de aprobación.
- **[IRT local](https://arxiv.org/abs/2506.01048).** Estimaría capacidad y dificultad propias de Aether si hubiera suficientes casos comunes. El Progress Index ya aporta la parte histórica general.
- **[Bandits contextuales](https://arxiv.org/abs/2510.07429).** Permitirían explorar nuevas variantes con un costo real en llamadas y riesgo de fallos. Se difieren.
- **[Enrutamiento en cascada](https://proceedings.mlr.press/v267/dekoninck25a.html).** Describe la estrategia de elegir y escalar tras revisar. Aether ya dispone de estos dos mecanismos. La propuesta conserva los dos sin entrenar un modelo adicional.
