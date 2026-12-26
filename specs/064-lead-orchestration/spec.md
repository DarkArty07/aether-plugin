# Orquestación del Lead

- **Date:** 2026-12-16
- **Status:** Closed on 2026-12-17 under scenario 3. The Eval and fixes #376 and #377 shipped in 0.54.0. The experimental routing rules stayed out and the six holdout cases remained reserved. See the [closing report](../../docs/handoff/2026-12-16-eval-orquestacion-informe.md).
- **Intent:** [intent.md](intent.md)

## Criteria

- **C1. Decidir con evidencia.** La [spec 063](../063-lead-eval/intent.md) nació de «Necesitamos hacer un Eval? para no estar depedniendo de la intuicion?». Cada cambio de política se acepta o se descarta por una comparación con referencia, repeticiones y denominadores. Evidencia: informes de la misma suite, modelo y condiciones, con su variación entre repeticiones.
- **C2. Cada tarea llega a su responsable antes de ejecutarse y llega bien resuelta.** Es la pregunta del plan. Evidencia: rutas aprobadas entre los casos decididos, y la calidad de la entrega comprobada con pruebas ocultas o rúbrica.
- **C3. El efecto de cada cambio queda aislado.** Una variable por rama, comparada con la misma referencia, nunca con una variante hermana. Evidencia: una rama y una nota de decisión por variante, y el registro de sus presupuestos medidos.
- **C4. Privacidad, permisos y gasto intactos.** Datos sintéticos, conversaciones privadas, ninguna llamada de pago sin autorización. Evidencia: informes sin identificadores ni contenido, y el registro de cada permiso concedido y revocado.
- **C5. Sin evidencia suficiente se mantiene lo vigente.** Evidencia: el informe de la candidata dice qué quedó demostrado y qué no.

## User scenarios

1. **Variante frente a referencia.** *Dado* una variante construida en su rama y una referencia con el mismo ejecutor, *cuando* se ejecutan los mismos casos con Haiku, Sonnet y Opus en bloques alternados, *entonces* el informe compara por modelo, caso y bloque, con el denominador de cada tasa, y la mejora solo cuenta si supera la variación entre repeticiones.
2. **Una medición no es válida.** *Dado* una sesión con modelo observado distinto, versión cambiada, gasto desconocido, datos protegidos o resultado inválido, *cuando* el lote lo detecta, *entonces* se detiene la serie afectada, se conserva la fuente original y no se repite ninguna celda ya iniciada.
3. **No hay evidencia para adoptar.** *Dado* que ninguna variante cumple el criterio de salida o la mejora no es consistente entre modelos, *cuando* se cierra el hito 5, *entonces* se mantiene la política vigente, se documenta la incertidumbre y la reserva no se abre. Este es el escenario que se aplicó al cerrar el hito 5.

## Requirements

- R1: Los dos defectos del paso 8, el contador de escrituras por terminal (#376) y el texto contradictorio de `Agent` (#377), se reproducen con pruebas, se corrigen en ramas separadas y se unen en una candidata con el texto de arranque idéntico en las tres ramas; la dormancia fuera de Aether se verifica. Sirve a: C3, C4.
- R2: El efecto de cada corrección del paso 8 y el de ambas juntas se mide con modelos frente a la línea base, con el mismo ejecutor, y queda registrado con su límite; la revisión con ambas correcciones es la segunda referencia. Sirve a: C1, C3.
- R3: Las variantes de política del paso 9 viven cada una en su rama desde la misma referencia: clasificación previa, delegación predeterminada, encargos más simples, recuperación de entregas incompletas, selección del enjambre por trabajo de coordinación, y no retomar lo ya delegado. Ninguna medición combina dos variantes. Sirve a: C2, C3.
- R4: Antes de probar avisos o bloqueos se simula sobre trazas agregadas a quién afectarían; solo las variantes prometedoras pasan a sesiones aisladas, con medición de interrupciones injustificadas y de la capacidad de terminar. Sirve a: C2, C4.
- R5: Haiku sigue como punto de partida de los delegados mientras se evalúa la ruta. Un modelo inicial superior se prueba aparte, solo si un problema de calidad se atribuye al modelo del delegado y no al encargo, la integración o la verificación del Lead. Sirve a: C3, C5.
- R6: Toda comparación usa la misma suite, el mismo ejecutor y las mismas condiciones por pares (modelo observado, versión de Claude Code, esfuerzo, tope por sesión, casos), con Haiku, Sonnet y Opus. Los resultados llevan su denominador, separan intentos, fallos y aciertos, y no suman decisiones con distinto grado de evidencia. El calificador no acredita lo que no observa (la autoría dentro de `Workflow`), y un control funcional solo pasa con todas sus comprobaciones previstas. Sirve a: C1, C2.
- R7: Una variante mejora si aumenta las rutas aprobadas entre los casos decididos por encima de la variación entre repeticiones del mismo modelo, con al menos tres repeticiones por caso y modelo, y además conserva la calidad de las pruebas de aceptación y de la rúbrica, no añade fallos de privacidad o permisos, no aumenta las preguntas al dueño y no aumenta el costo por caso resuelto. Para recomendarla como regla general, la mejora debe ser consistente entre los modelos. Ninguna variante se elige por reducir el porcentaje de llamadas propias. Sirve a: C1, C2, C3.
- R8: Se elige la variante más sencilla que cumple R7; si ninguna lo hace, se mantiene el comportamiento vigente y se documenta la incertidumbre. La candidata se valida una sola vez con los seis casos reservados y se compara con las dos referencias, con `npm run check`, la dormancia, las pruebas de regresión, la documentación y las decisiones, e informe con resultados, límites y forma de revertir. Sirve a: C2, C3, C5.
- R9: Los datos de las evaluaciones son sintéticos y las conversaciones reales no entran en informes. Todo gasto lo autoriza el dueño por lote, con un permiso de sesión que se revoca al cerrar; ninguna cifra de gasto concede permiso. Nada llega a `main`, se publica ni sube de versión sin su sí. Sirve a: C4.

## Proposals

None.

## Assumptions

- Las versiones 0.54.1 (paso 8) y 0.55.0 (pasos 9 a 12) son provisionales. Se elige el siguiente número libre al iniciar cada entrega. Reversible: solo cambia un número.
- La referencia vigente es la regla de decisión previa A151 (`cef1ff6`), que ya incluye #376 y #377. El paso 8 ya se midió (R2) y no se repite: nueve series de 36 sesiones, con la línea base de los tres modelos y cada corrección y ambas con Haiku y Sonnet. Opus no tuvo cada arreglo aislado: después tuvo una referencia con ambas correcciones en el piloto de tres modelos. Es un límite de la evidencia y se conserva así. Reversible solo si el dueño pide otra medición.
- Una repetición por combinación solo sirve para decidir qué merece otra prueba, no para elegir una política (R7).
- Los casos de desarrollo que se añadan al piloto, como `swarm-two-units`, son opcionales, se seleccionan por nombre y quedan fuera de la reserva.
- Fable queda fuera de todo Eval de comportamiento por su coste; es una preferencia del dueño y puede revertirla.
- Las decisiones abiertas del plan siguen siendo hipótesis: las cinco consultas directas, el aviso a las ocho llamadas, el bloqueo a las quince, el criterio de tres tareas para el enjambre y el modelo mínimo por proyecto. El porcentaje de trabajo propio sirve para investigar, no para decidir.

## Irreversible actions

- `paid-call`: cada lote de sesiones reales con modelos. Requiere el permiso de sesión del dueño, con su tope; se revoca al cerrar. Esta spec no concede ninguno. El del lote de 198 sesiones se registró para ese lote y se revocó al concluirlo.
- `merge-main`, `push` y `publish`: integrar la candidata, subirla y publicar 0.54.1 o 0.55.0. Solo con el sí del dueño. Esta spec no los pide.
- Abrir la reserva: se hace una sola vez, para la candidata elegida. Una reserva ya vista no vuelve a servir para validar, y por eso se trata como irreversible.

## Out of scope

- Adoptar ninguna variante o cambiar umbrales, bloqueos, avisos o el modelo inicial.
- Combinar variantes en una medición, o atribuir a una variante lo medido contra otra hermana.
- Cambiar los resultados ya publicados de la spec 063 ni los informes originales de las sesiones ya hechas.
- Repetir la medición del paso 8 o pedir otra autorización para ella.
- Abrir la reserva antes de elegir una candidata, usar Fable o mover `.specify/feature.json`.
- Comunicaciones externas, issues o publicación; los hallazgos se anotan en el traspaso hasta que se reanuden.
