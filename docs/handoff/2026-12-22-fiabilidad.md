# Entrega de Aether 1.1.2 y 1.1.3

El primer parche abarca el registro de gasto, los delegados, la preparación del enjambre, la extensión y el Eval. El segundo abarca la reanudación, las pruebas por unidad y el historial de aprendizaje. Los criterios reproducibles están en las especificaciones [072](../../specs/072-session-reliability/spec.md) y [073](../../specs/073-resume-and-lessons/spec.md).

## Cómo verificar una instalación

1. Comprobar las versiones cargadas en una sesión nueva de cada CLI. Una sesión abierta puede seguir usando código previo.
2. Ejecutar `node scripts/benchmark.js check --ports --claude <plugin> --agy <plugin> --codex <plugin>` desde la raíz. Usar las rutas de los plugins instalados. Las mediciones de almacenamiento, tarifas e identidad de las causas usan datos sintéticos.
3. Comprobar en una corrida real el indicador `usd.incomplete`. Solo se puede contrastar el gasto con una referencia si hay medidores legibles para ese período. El historial de un proceso que nunca registró actividad sigue sin estar disponible.

## Límites de la evidencia

La verificación sintética no mide la velocidad del proveedor ni la calidad de un modelo en una sesión prolongada. El caso `direct-config-value` del Eval con Sonnet 5.6 y esfuerzo máximo comprueba el comportamiento de una tarea pequeña. Para comparar costos de sesiones largas siguen haciendo falta pares reales de carga comparable.

Las políticas de selección de modelos y autorización se mantienen. Las lecciones guardadas siguen en el proyecto. Los datos personales, los registros de entregas y los resultados en bruto quedan fuera de esta entrega. Los sitios de demostración requieren aprobación independiente para publicarse.
