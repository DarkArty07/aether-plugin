# Plan de implementación

El medidor añade contadores cerrados a cada solicitud principal. El flujo de aprobación emite únicamente la clase del resultado. SessionEnd usa el medidor, el reporte de gasto y las observaciones de la sesión para crear una fila atómica local. La lectura y el cálculo comparativo se ejecutan a petición. Se conservan los costos por actor y los conteos de calidad con sus denominadores.

Congelar la referencia de la instalación existente una sola vez antes de la actualización. Comparar sesiones cerradas sin mezclar instalaciones de desarrollo y uso normal. La [guía de seguimiento](../../docs/handoff/2026-12-17-medicion-organica.md) define la fórmula, los límites de interpretación y la revisión por versión.

Probar el aislamiento y los cierres repetidos con archivos descartables. Usar pruebas locales del mod y controles funcionales del proceso de integración. Verificar el catálogo y la versión instalada sin abrir sesiones de modelo.
