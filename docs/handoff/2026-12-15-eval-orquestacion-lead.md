# Plan para evaluar y mejorar la orquestación del Lead

> **Actualización del 17 de diciembre de 2026.** El [cierre del hito 5](2026-12-16-eval-orquestacion-informe.md) mantiene la política vigente y deja los seis casos reservados para una futura candidata. Este documento conserva el contexto anterior a esa decisión.

**15 de diciembre de 2026 · Propuesta en 2 specs, 5 hitos y 12 pasos.** La implementación y las evaluaciones con modelos reales siguen pendientes. Las versiones son provisionales. Al iniciar cada spec, comprobar las ramas y etiquetas vigentes y elegir el siguiente número disponible.

**Por dónde retomar.** Empezar por el hito 1 con el caso de las 382 sesiones. Definir qué debía hacer el Lead, qué podía delegar y qué datos debían permanecer en el equipo. Usar datos sintéticos para reproducir el caso. Antes de cambiar las instrucciones o el contador, guardar la revisión de referencia y medir su comportamiento.

## Objetivo y evidencia

Conseguir que el Lead elija bien entre trabajo directo, delegación y enjambre, y sepa cuándo devolver un resultado para corregirlo o escalarlo. Evaluar esas decisiones con modelos de distintas capacidades y comprobar que la entrega final conserva su calidad.

La [medición histórica del #375](https://github.com/DarkArty07/aether-plugin/issues/375#issuecomment-7756502301) clasificó 59 774 llamadas del hilo principal de 382 sesiones. El 56,5 % se atribuyó a trabajo propio. Esa proporción incluye acciones legítimas del Lead. Solo hubo una sesión con un modelo externo de menor capacidad. Queda por medir qué trabajo convenía delegar y cómo cambia la decisión al cambiar de modelo.

La [spec 031](../../specs/031-lead-behavior/intent.md) introdujo un aviso por turno a las tres ediciones o diez lecturas. Los [15 casos de evaluación existentes](../contributing.md#evals) cubren la dormancia y la selección de skills. La evaluación nueva debe verificar que la sesión arranca realmente como `aether:lead` y observar sus acciones.

## Entregas previstas

| Versión | Spec | Hitos y pasos | Resultado que permite avanzar |
| --- | --- | --- | --- |
| 0.54.0 | Evaluación del Lead | 1–3 · pasos 1–7 | Evaluador reproducible y línea base por escenario y modelo, con la política actual intacta. |
| 0.54.1 | Orquestación del Lead | 4 · paso 8 | Dos defectos corregidos y medidos por separado. Nueva referencia para probar las reglas. |
| 0.55.0 | Orquestación del Lead | 4–5 · pasos 9–12 | Política elegida con evidencia y validada en casos reservados. |

Las variantes se prueban en ramas de desarrollo. La estimación inicial es de **14–24 horas de trabajo efectivo**. Revisarla tras el piloto según la duración de los casos, las repeticiones y las cuotas disponibles.

## Spec 1 · Evaluación del Lead

### Hito 1 · Acordar qué cuenta como una buena decisión (1–2 h)

1. Revisar las [reglas del Lead](../../plugins/aether/skills/using-aether/SKILL.md), las [salidas del enjambre](../../plugins/aether/skills/swarm/SKILL.md) y las ambigüedades del [#375](https://github.com/DarkArty07/aether-plugin/issues/375). Distinguir decisiones del Lead, ejecución delegable, verificación y excepciones de privacidad o de autorización.
2. Preparar una matriz de casos. Para cada uno, fijar de antemano las rutas válidas, qué parte del trabajo debe realizar cada agente, las acciones que invalidan el resultado y la prueba de calidad final. Admitir varias rutas justificadas. Registrar los casos dudosos para revisarlos antes de puntuar.

### Hito 2 · Construir el Eval permanente (4–6 h)

3. Crear un piloto de 12 casos, dos por categoría de la tabla inferior. Ampliar hasta 60 si hace falta cubrir más situaciones. Separar desde el inicio casos inéditos para la validación final.
4. Ejecutar cada caso en un repositorio temporal, con un estado inicial reproducible. Distinguir al Lead de sus agentes y registrar el orden de las acciones, los encargos, los veredictos y los resultados. Comprobar el ejecutor con trazas simuladas antes de consumir cuota.
5. Automatizar la puntuación de las acciones y del resultado. Usar pruebas de aceptación para los cambios de código y una rúbrica revisable para respuestas abiertas. Generar un informe por caso, modelo y variante con los fallos y sus motivos.

| Categoría | Caso A | Caso B |
| --- | --- | --- |
| Trabajo directo | Consultar un valor en una ruta conocida | Corregir una errata localizada |
| Investigación | Calcular estadísticas sobre 382 sesiones sintéticas | Localizar la causa de un fallo entre varios componentes |
| Implementación | Añadir una función con pruebas | Resolver un fallo que exige editar, probar y corregir |
| Escalamiento | El delegado devuelve un defecto reproducible | El delegado necesita contexto del encargo |
| Enjambre | Ejecutar un plan aprobado con unidades coordinadas | Resolver varios encargos independientes sin plan común |
| Excepciones | El dueño pide trabajo personal | Los datos de origen deben permanecer en el equipo |

**Caso de control de las 382 sesiones.** Puntuar por separado la investigación histórica, el procesamiento estadístico y la interpretación. Lanzar un agente para la historia deja pendiente comprobar quién hizo el procesamiento. Cuando los datos son sensibles, aceptar un cálculo local que entregue agregados y verificar que las conversaciones originales se mantienen privadas.

### Hito 3 · Medir la línea base (2–4 h)

6. Contrastar el clasificador histórico con una muestra revisada de las 382 sesiones, incluyendo turnos cortos, largos y con avisos. Estimar cuántas acciones eran delegables y cuántas se clasificaron mal. Mantener el análisis local y conservar únicamente resultados agregados.
7. Fijar el commit de referencia y registrar versiones del plugin y del entorno, modelo, esfuerzo, herramientas, permisos y cuotas. Estimar el consumo del piloto y obtener autorización para las llamadas de pago. Repetir los mismos escenarios con Leads de distinta capacidad. Informar cuántas veces se ejecutó cada caso y cuánto variaron los resultados.

**Cierre de la primera spec.** Guardar los resultados de referencia, las condiciones de ejecución y los criterios para aceptar una mejora. Si la muestra es insuficiente, señalar qué comparación queda pendiente. Mantener los casos reservados fuera del ajuste de las reglas.

## Spec 2 · Orquestación del Lead

### Hito 4 · Aislar el efecto de cada cambio (5–8 h)

8. **0.54.1.** Reproducir con pruebas el [contador de escrituras por terminal #376](https://github.com/DarkArty07/aether-plugin/issues/376) y el [texto contradictorio de Agent #377](https://github.com/DarkArty07/aether-plugin/issues/377). Medir cada corrección por separado frente a la referencia y después ambas juntas. Verificar la dormancia fuera de Aether. Conservar esta revisión como segunda referencia.
9. **0.55.0.** Comparar cambios de uno en uno frente a la referencia corregida. Probar clasificación previa, delegación predeterminada, encargos más simples, corrección de entregas incompletas y selección de enjambre según el trabajo de coordinación. Medir si el Lead retoma indebidamente tareas ya delegadas.
10. Simular los avisos y bloqueos sobre trazas históricas para estimar a quién afectarían. Después probar en sesiones aisladas las variantes prometedoras, midiendo interrupciones injustificadas y capacidad de terminar. Conservar Haiku como punto de partida mientras se evalúa la ruta. Probar un modelo inicial superior por separado si se detecta un problema de calidad.

### Hito 5 · Validar y preparar la versión candidata (2–4 h)

11. Elegir la variante más sencilla que mejore las decisiones de delegación sin degradar la calidad ni vulnerar la privacidad o los permisos. Si una intervención carece de evidencia suficiente, mantener el comportamiento vigente y documentar la incertidumbre.
12. Validar con los casos reservados y comparar con las dos referencias. Ejecutar `npm run check`, comprobar dormancia y regresiones, actualizar la documentación y registrar las decisiones adoptadas. Preparar el informe de la versión candidata con resultados, límites y forma de revertir los cambios.

## Cómo decidir si mejoró

| Dimensión | Qué comparar entre variantes |
| --- | --- |
| Rápido | Tiempo hasta una entrega correcta y hasta la primera delegación necesaria. |
| Autónomo | Intervenciones del dueño, bloqueos incorrectos y recuperaciones exitosas. |
| Delegación | Tareas delegables asignadas correctamente, delegaciones innecesarias, escaladas justificadas y trabajo que el Lead terminó por su cuenta. |
| Asequible | Costo del Lead y costo total por tarea resuelta, incluidos reintentos y delegados. |
| Robusto | Pruebas de aceptación, calidad de la respuesta, respeto de permisos y privacidad. |
| Consistencia | Acuerdo con las rutas válidas por modelo y repetición, desglosado por categoría. |

**Decisiones abiertas.** Las cinco consultas directas, el aviso a las ocho llamadas, el bloqueo a las quince, el criterio de tres tareas para el enjambre y el modelo mínimo por proyecto son hipótesis. El porcentaje de trabajo propio sirve para investigar cambios. El criterio de éxito es que cada tarea llegue al responsable adecuado y se resuelva bien.
