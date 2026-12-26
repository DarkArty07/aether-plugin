# Criterios de aceptación

**Implementada en 1.1.3.** La [comprobación local de identidad](../../scripts/benchmark/check.js) compara las causas de las lecciones de los tres anfitriones.

- R1. La barra sigue las sesiones de relanzamiento. El barrido respeta el trabajo activo, los archivos sin integrar y los procesos cuya identidad se desconoce.
- R2. Un corte por tiempo conserva el peldaño. Si todas las pruebas fallidas están fuera del alcance, repetir la verificación una vez sin consultar otro modelo. Si persiste el fallo externo, conservar la unidad para revisión.
- R3. Mover una línea o reordenar el alcance conserva la causa. Cambiar un código de estado o puerto puede cambiarla. Una separación deliberada debe sobrevivir a la unión de otros casos.
- R4. Mantener las decisiones y los registros de versiones anteriores. Restaurar debe ser reversible. Las preparaciones y relanzamientos de un mismo trabajo no deben multiplicar las señales de promoción.
- R5. Los tres anfitriones deben producir la misma identidad para cada caso sintético. La falta de datos reales sigue visible en los informes de costo.
