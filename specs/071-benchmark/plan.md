# Plan técnico

La interfaz de desarrollo vive en `scripts/benchmark.js`. Comparte los casos de la 063 y los controles de la 070. Cada ejecución deja un manifiesto, comprobantes de inicio y resultados individuales. Un segundo proceso puede producir los informes sin volver a ejecutar modelos.

- `plan.js` selecciona casos, fija condiciones y construye pares.
- `runner.js` crea perfiles, valida paquetes, prepara proyectos y aplica los límites.
- `evidence.js` vincula las tres formas de salida y comprueba archivos y resultados funcionales.
- `metrics.js` calcula RADAR, costo cubierto y duraciones comparables.
- `report.js` conserva pares excluidos, agrupa hallazgos y compara versiones.
- `history.js` verifica trazas contra la referencia y resume por sesión las oportunidades de reutilizar un prefijo. Las sumas acumuladas permiten recorrer cada horizonte en tiempo lineal.
- `projection.js` cruza los histogramas con el costo de los pares entregados. `projection-report.js` presenta los mismos escenarios en Markdown y HTML sin dependencias de red. La mediana de tiempo de la campaña y los veredictos originales siguen intactos.
- `check.js`, `contracts.js` y `team.js` cubren la verificación local, la evidencia histórica y las garantías de producto.

Las sesiones reales se presupuestan aparte. El piloto sirve para descubrir diferencias reproducibles. Una afirmación de equivalencia requerirá una muestra independiente, márgenes de aceptación previos y una estimación del ruido por familia.

El modo de diagnóstico `--solo` da a ambos lados la consigna de trabajar en el hilo actual. La campaña de referencia conserva la elección normal del Lead. La versión, la selección de casos, los permisos, el ejecutable de cada proveedor y el origen del lanzador de memoria de Codex forman parte del control del experimento. Las condiciones y los límites de interpretación están en la [guía de ejecución](../../scripts/benchmark/README.md).
