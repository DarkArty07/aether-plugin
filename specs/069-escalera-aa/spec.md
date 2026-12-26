# 069 · Niveles de capacidad independientes en Aether 1.1.0

El [diseño comparativo](design.md) explica la decisión. El [estudio](research.md) y el [comparador](comparador.html) conservan la simulación original. La implementación se integró en `main` y lleva la etiqueta `aether--v1.1.0` en `14f2add`. Las cifras y los respaldos de esta página corresponden al catálogo de Claude de aquella versión. La [074](../074-aether-2-monorepo/spec.md) añade las escaleras de cada anfitrión.

## Qué entra en 1.1.0

**R1. Alcance.** Con `superdelegation` activado se aplican los objetivos a los delegados nuevos aptos y a las unidades nuevas del enjambre que tienen harnesses disponibles en el plan. El Lead, los puestos de diseño, la revisión final, las autorizaciones del dueño y el trabajo exclusivo de Claude conservan sus políticas. Un delegado que edita consulta el rol `implementer` desde la comprobación inicial. La lectura usa `reviewer`. El revisor de una edición mantiene una referencia propia y el Lead da el veredicto.

**R2. Datos.** [La política](../../plugins/aether/config/ladder.json) usa el corte del 21 de diciembre de 2026 del Intelligence Index v5.1 y costo medio por tarea de AA. [El catálogo](../../plugins/aether/config/pairs.json) distingue Sonnet y Opus 5.6 nativos de los modelos 5.5 que ofrece agy. Los precios de 5.5 siguen disponibles para el historial. La actualización local comprueba las fechas de inteligencia y costo antes de escribir. La fecha de lectura de la página por sí sola resulta insuficiente.

**R3. Elección.** Cada posición tiene un objetivo fijo. Para implementar o leer se concede un punto de tolerancia. La elección conserva los permisos de rol, las marcas, el bloqueo por facturación, las cuotas, los descartes por dominancia dentro de una cuota y la prioridad de renovación antes del costo. La siguiente tabla supone cuotas disponibles con idéntica renovación, cada nivel consultado por separado y sin rechazos.

| Nivel | Objetivo | Mínimo externo | Candidatos comparables | Con excepciones del dueño | Respaldo nativo |
|---|---:|---:|---:|---:|---|
| 1 | 26 | 25 | 23 | 26 | Haiku `high` |
| 2 | 36 | 35 | 17 | 18 | Sonnet `high` |
| 3 | 46 | 45 | 9 | 10 | Sonnet `high` |
| 4 | 54 | 53 | 3 | 3 | Sonnet `high` |
| 5 | 61 | 60 | 0 | 0 | Opus `high` |

De 54 filas, 48 tienen mediciones y costo comparables. Cuatro esfuerzos de Spark conservan la estimación autorizada a partir de Haiku. Wonder Full usa la referencia de Opus 5.5 `high` con costo desconocido. La medición de Spark `max` del 1 de diciembre queda fuera de las decisiones por niveles. Los conteos miden elegibilidad para implementar antes de comprobar supervisión. Un par es una combinación de harness, modelo y esfuerzo.

**R4. Rechazos.** Una subida por veredicto exige el máximo entre el mínimo del siguiente nivel y el puntaje del autor efectivo más dos. Los cálculos usan décimas. Si Hydrogen `medium` entregó el resultado con 36, el nivel dos pedirá 38. Si la respuesta fue un rescate de Claude, se usa el respaldo que intervino. Una negativa de cuota, una repetición sin veredicto o una comprobación interrumpida no añaden por sí mismas una mejora pendiente. Se conservan los límites de intentos y de bloqueos repetidos.

**R5. Respaldo y supervisión.** El respaldo nativo más económico entre `high` y `xhigh` debe alcanzar el objetivo completo y la mejora pendiente. Para supervisar se pide el mayor entre el puntaje del autor y el objetivo siguiente, con piso en el tercero y tope en el quinto. Se respeta una exigencia superior de `Review`. La familia debe ser distinta. El selector comprueba si puede supervisar al autor antes de enviarlo y vuelve a comprobar la disponibilidad al revisar. Si el autor fuera Opus `high` con 61.2, el catálogo del corte carece de supervisor independiente suficiente. En ese caso la unidad queda bloqueada con el motivo. Un delegado cuyo veredicto corresponde al Lead sí puede usar ese respaldo.

**R6. Continuidad.** Los nombres originales de los cinco pasos siguen siendo identificadores persistentes. Un registro antiguo sin política conserva su recorrido por pasos. Las tareas nuevas guardan versión, huella del catálogo, nivel, objetivo, mínimo, mejora y respaldo. Un cambio incompatible detiene la reanudación con una explicación. Para continuar se restaura la versión y el catálogo originales o se abre una tarea nueva. El registro guarda la huella, sin copiar el catálogo completo. Para volver a la vía nativa basta iniciar trabajo nuevo con la superdelegación apagada.

## Evidencia automática durante el uso

**R7. Lectura.** En una sesión con esta política se conservan las decisiones, entregas y veredictos en los registros locales existentes. La consulta es opcional y de solo lectura.

```sh
plugins/aether/bin/aether-report --delegates --levels
plugins/aether/bin/aether-report --delegates --levels --session "$CLAUDE_CODE_SESSION_ID"
```

- `selected` y `delivered` separan la selección inicial del autor efectivo. Un intento sin entrega confirmada puede quedar sin autor. `basis` distingue medición, estimación y referencia prestada.
- `verdict`, `cause` y `findings` indican el resultado y el número de hallazgos. `interventions` cuenta veredictos explícitos del Lead. `automatic` y `reopened` permiten apartar las aprobaciones automáticas que se corrigieron. `firstTry` marca la aceptación en el primer intento. `timeToApprovalMs` cuenta desde el primer lanzamiento hasta la aprobación e incluye la espera. Un intervalo que empieza a mitad de una tarea puede carecer de esa duración.
- `calls` incluye mediciones vinculadas por sesión, tarea e intento o por ejecución de la edición. `listPriceUsd` estima el importe del intento a precios de lista con los tokens que reporta cada proveedor. Una medición ausente, incompleta o sin precio puede dejar el importe en `null`. Para estimar el costo por aceptación se deben incluir los intentos fallidos y las revisiones. `aether-report --spend` permite contrastar el total de la sesión, incluidos Lead y otros roles.
- En el enjambre se conservan `ladder/task-N.json`, las rondas del resultado y el registro de elecciones y llamadas de la ejecución. El historial incluye autor, supervisor cuando lo hubo, puntajes, mínimo y duración. El informe `--delegates --levels` cubre delegados del Lead. Los tokens del enjambre siguen en las fuentes de gasto del run.

Se conservan los ciclos de retención existentes. El registro de delegados puede podarse después de 30 días de inactividad de la sesión. El informe de niveles omite conversaciones, descripciones, rutas de archivos y texto de hallazgos. No añade envíos de datos ni llamadas para producir muestras. Si una alternativa nunca recibió trabajo, su calidad local sigue siendo desconocida.

## Criterios para retomar el trabajo aplazado

- **1.2.0, tentativa.** Tras varios días de uso, separar por versión, nivel, rol, tipo de tarea y calidad de la medición. Examinar correcciones, reaperturas, regresiones, tiempo, gasto de Claude y gasto total por aceptación. Revisar qué alternativas tuvieron exposición comparable y qué tareas quedaron bloqueadas. Conservar los objetivos si la muestra resulta insuficiente. Validar en tareas reservadas antes de cambiar cualquier umbral.
- **1.3.0, tentativa.** Explorar personalización opcional únicamente si una diferencia local persiste y se reproduce en casos nuevos. Quedan pendientes la elección del método y la decisión de implementarlo.

Los cinco cortes son hipótesis explícitas del proyecto. Ningún dato de uso cambia la política de 1.1.0 por sí solo.
