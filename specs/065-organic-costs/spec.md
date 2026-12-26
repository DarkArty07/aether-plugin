# Medición pasiva de costo y calidad

**Implementada en 0.54.0.** Véase la [guía de medición local](../../docs/guide/observe.md#cost-and-quality-trends).

- R1. En el modo Lead registrar categorías numéricas de herramientas por solicitud con el medidor existente. El resto de las sesiones permanece inactivo. La medición no altera la ruta ni contiene argumentos, conversaciones, rutas de trabajo o nombres de tareas.
- R2. Al terminar, conservar localmente un resumen por sesión, separado por versión, modelo, esfuerzo, precio y tamaño de contexto. La reanudación no duplica importes. Un fallo de almacenamiento deja operativa la sesión.
- R3. Usar la misma valoración que el informe de gasto, con agentes y entornos externos. Distinguir lecturas y escrituras de caché del Lead. Medir solicitudes, herramientas, delegación, controles, reintentos, escaladas, interrupciones, errores e integración posterior a la aprobación.
- R4. Preservar una referencia local previa. Comparar solo grupos equivalentes. Mostrar el tamaño de muestra, los campos no observables y las exclusiones. Admitir revisión por fecha, duración aproximada por contexto, versión y modelo. La limpieza normal conserva los resúmenes y el olvido explícito los borra.
- R5. Publicar los cambios seleccionados por A154 con el informe y las pruebas. Conservar en privado las cifras del dueño. Las variantes experimentales y el gasto de nuevas evaluaciones quedan fuera.
