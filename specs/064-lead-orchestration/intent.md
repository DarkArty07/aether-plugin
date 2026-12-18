# Orquestación del Lead

Esta es la segunda spec del [plan de dos specs, cinco hitos y doce pasos](../../docs/handoff/2026-12-15-eval-orquestacion-lead.md). La [spec 063](../063-lead-eval/intent.md) construyó el evaluador y midió la línea base. La 064 compara las reglas de trabajo directo, delegación y enjambre en el hito 4. En el hito 5 elige una política y, si reúne los criterios de adopción, la valida con la reserva.

**Pregunta.** ¿Qué cambio hace que cada tarea llegue a su responsable antes de que el Lead empiece a ejecutarla, y llegue bien resuelta al dueño? La unidad de comparación es un mismo encargo, con el mismo modelo, bajo dos reglas. La entrega se conserva aunque la ruta haya sido errónea, y cualquier resultado sin evidencia queda pendiente.

**Lo que el dueño ya decidió y rige aquí.**

- Todo Eval de comportamiento se ejecuta con Haiku, Sonnet y Opus a la vez. Fable queda fuera por su coste.
- Las llamadas de pago solo se hacen con su autorización explícita por lote. Elegir por razonamiento y con cifras existentes es lo normal; medir es la excepción.
- Las conversaciones son privadas. Los informes llevan agregados y datos sintéticos.
- El trabajo vive en ramas y worktrees locales. Nada va a `main`, se publica ni sube de versión sin su sí.

**Estado de partida (16 de diciembre de 2026).** Es experimentación. Ninguna variante está adoptada, los seis casos reservados siguen cerrados, y las versiones 0.54.1 y 0.55.0 del plan son provisionales: al iniciar cada entrega se comprueban las ramas y etiquetas vigentes y se elige el siguiente número libre.

**Estado al cierre (17 de diciembre de 2026).** Ninguna variante cumplió R7 en los tres modelos. Se mantiene la política vigente y los seis casos reservados siguen disponibles, como prevé el escenario 3. La [decisión A154](../../docs/decisions.md) y el [informe](../../docs/handoff/2026-12-16-eval-orquestacion-informe.md) registran los resultados y sus límites. La entrega sigue en la rama local.
