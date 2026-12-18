# Cómo evaluar Aether después de la 0.54.0

**17 de diciembre de 2026 · Decisiones A154 y A155.** La versión reúne el evaluador del Lead, los arreglos de los issues [376](https://github.com/DarkArty07/aether-plugin/issues/376) y [377](https://github.com/DarkArty07/aether-plugin/issues/377) y la medición pasiva. El [plan](2026-12-15-eval-orquestacion-lead.md), el [cierre experimental](2026-12-17-eval-orquestacion-cierre-h4.md) y el [dictamen final](2026-12-16-eval-orquestacion-informe.md) conservan las razones. La primera entrega de esta serie lleva la política vigente. Sonnet sigue como Lead y los delegados empiezan en Haiku salvo autorización. Las reglas 10.2 y 9.6b y el bloqueo de trabajo directo siguen fuera del producto. Los seis casos reservados permanecen cerrados.

## Qué queremos contrastar

Una investigación que devuelve un resumen corto puede dejar menos historial en el Lead y evitar solicitudes completas. El ahorro bruto aproximado de lectura es la suma de los tokens de caché evitados en cada solicitud futura, multiplicada por la tarifa de lectura por millón y dividida entre un millón. A ese ahorro se le debe restar el cambio de costo de coordinar y ejecutar el encargo. Una compactación puede acortar la vida de ese bloque o desplazar el costo de reconstruir la caché. Contar llamadas de herramientas no revela cuántas solicitudes facturó el modelo.

En un ejemplo de sensibilidad, dejar 20.000 tokens netos fuera del hilo de Sonnet habría necesitado 31 relecturas completas para compensar el sobrecosto medio de los seis encargos cortos que cambiaron de ruta. Una solicitud adicional que releyera 350.000 tokens elevaría esa cifra a 48. El cálculo compara A151 y 10.2. Ninguna es la política publicada. Se plantearon como hipótesis exploratorias reducciones del 5 % del costo del Lead y del 2 % del total. No son previsiones ni umbrales de aprobación.

## Qué queda registrado

La [guía de observación](../guide/observe.md#cost-and-quality-trends) describe los archivos locales, sus límites y el borrado. El medidor existente añade conteos por categoría a los pasos del Lead. En el cierre se cruzan sus solicitudes, las de agentes, el gasto externo, los registros de delegados y las señales de calidad disponibles. Se mantiene una fila por sesión. Si se reanuda, el cierre siguiente reemplaza esa fila. Los datos históricos de referencia quedan fijos. Las sesiones que atraviesan una actualización se excluyen del contraste.

El registro separa la aprobación de una edición de su integración en el directorio donde se ejecutó la aprobación y del resultado de las pruebas posteriores. Un resultado verde solo acredita el comando elegido. No demuestra que la solución final satisfaga al dueño. Las preguntas son propuestas de uso de la herramienta y las interrupciones son señales de herramientas interrumpidas. Ninguna revela por sí sola si hubo una corrección humana.

## Revisión a los 7 días, a los 15 días o después de cinco versiones

Desde la raíz del repositorio se puede revisar la instalación habitual sin abrir una sesión de modelo.

```sh
node scripts/costs.js --days 7
node scripts/costs.js --days 15 --long
node scripts/costs.js --long --model sonnet --json
node scripts/costs.js --version 0.54.0 --json
node scripts/costs.js --json
```

1. Revisar las versiones y el número de sesiones comparables. La ventana se aplica al último cierre y mantiene fija la referencia. El filtro de modelo selecciona sesiones de una sola familia. Examinar también la vista general para detectar cambios en la proporción de sesiones largas.
2. Comparar costo medio y mediano, costo por cien solicitudes, solicitudes por sesión, tokens releídos por solicitud, escrituras y avisos previos a compactación. Separar el Lead del total con agentes y otros entornos. Revisar el número de encargos, intentos y escaladas.
3. Para cada grupo de modelo, esfuerzo, franja de contexto y tarifa, multiplicar la media anterior por la cantidad de sesiones nuevas comparables. Sumar esos importes esperados y calcular `100 × (observado / esperado − 1)`. Una cifra negativa indica reducción. La comparación omite grupos sin referencia y deja el porcentaje vacío si el denominador es cero.
4. Contrastar los fallos de herramientas por cien solicitudes, las correcciones por dictamen, los reintentos por lanzamiento y los controles fallidos por control disponible. Revisar por separado las aprobaciones sin integración y las pruebas fallidas tras integrar. Los campos nuevos de actividad y entrega carecen de referencia anterior. Su evolución se compara entre versiones que sí los registren.
5. Si la entrega empeora, revisar casos concretos con permiso antes de atribuir el cambio a una regla. Una caída del costo del Lead con un aumento del total puede ser una transferencia de trabajo. Un cambio de tarea, duración, proyecto o proveedor también puede alterar el resultado. Los datos sirven para formular hipótesis y decidir si conviene otra evaluación controlada.

El archivo de referencia se creó antes de actualizar la instalación. La ventana histórica incluye varias versiones. No se debe volver a ejecutar la captura en cada revisión. Sin una referencia previa siguen disponibles los agregados de cada versión. Ninguna revisión se envía a un servicio externo.
