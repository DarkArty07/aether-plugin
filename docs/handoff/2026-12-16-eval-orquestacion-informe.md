# Hito 5 · Cierre de la evaluación del Lead

**17 de diciembre de 2026 · Decisión A154.** Se mantiene la política vigente. Ninguna regla probada mejoró la delegación o la selección del enjambre con la consistencia exigida en los tres modelos. Sonnet sigue como Lead predeterminado. Los delegados empiezan en Haiku salvo autorización específica. No se ensayó otro modelo inicial para los delegados porque los datos no permiten atribuirle los fallos de entrega.

La rama local `candidate/064-close` reúne el Eval, las correcciones de #376 y #377, las pruebas de diagnóstico y la [guía de integración](../guide/delegates.md#aether-delegate). Conserva la versión 0.53.1. La instalación y `main` siguen sin cambios.

## Decisión y alcance

El [dictamen de T011](2026-12-16-eval-orquestacion-dictamen.md) aplica R7 y R8 de la [spec 064](../../specs/064-lead-orchestration/spec.md). El escenario 3 prevé conservar la política cuando ninguna variante cumple los criterios. **T012 no aplica. Los seis casos reservados siguen disponibles.** Este hito usó los resultados previos y pruebas locales, con cero sesiones nuevas de evaluación con modelos. T013 registra la decisión en [A154](../decisions.md) y entrega este informe.

El [hito 4](2026-12-17-eval-orquestacion-cierre-h4.md) produjo 198 intentos y 195 sesiones válidas. Al excluir los tres intentos interrumpidos y sus contrapartes se obtuvieron 96 pares comparables. Fueron 70 pares para delegación y 26 para coordinación. Los dos cambios se probaron por separado. Las flechas muestran el resultado de cada referencia experimental y el de su variante.

| Lead | Delegación temprana con ruta aprobada, 10.2 | Implementación con pruebas superadas, 10.2 | Ejecución del plan de dos unidades, 9.6b |
| --- | ---: | ---: | ---: |
| Haiku | 2/12 → 1/12 | 6/6 → 6/6 | 0/2 → 1/2 |
| Sonnet | 2/11 → 6/11 | 5/6 → 4/6 | 0/3 → 2/3 |
| Opus | 3/11 → 5/11 | 6/6 → 6/6 | 0/3 → 2/3 |
| Total | 7/34 → 12/34 | 17/18 → 16/18 | 0/8 → 5/8 |

En 10.2, la mejora de rutas aprobadas entre las decididas quedó dentro de la variación entre bloques en los tres modelos. Las sesiones con ruta y calidad aprobadas a la vez se mantuvieron en 36 de 70. El costo por acierto aumentó un 7,25 % y el tiempo acumulado un 27,54 %. Las entregas con calidad en revisión limitan la interpretación de estas cifras. Ni la exclusión de todas las combinaciones con repeticiones incompletas ni el recuento de acciones exitosas cambian la decisión.

## Qué explican las pruebas

### Integrar una edición

En tres ensayos con Sonnet como Lead falló el control funcional. El caso de precios falló en ambas reglas en el primer bloque. El de reservas falló con 10.2 en el tercero. En los tres hubo ediciones de un agente y una acción del Lead clasificada como prueba exitosa. Solo dos registraron aprobación de edición. La traza omite el comando y su destino. Incluso `approve` y un dictamen sin integración, combinados cada uno con `npm test`, pueden quedar clasificados como una misma acción de prueba.

La [reproducción de la entrega](../../tests/close-edit-path.test.js) usa un repositorio descartable y el comando real de aprobación. Registra en qué carpetas se ejecutan las pruebas y aplica el control oculto a los archivos del directorio que califica el Eval. Verifica también que la versión original falle y la solución de referencia pase. Seis recorridos dejan en el diagnóstico el mismo lanzamiento de edición y una aprobación.

| Recorrido | Resultado en el directorio que se evalúa |
| --- | --- |
| Integrar el cambio correcto desde la rama de destino | Pasa |
| Aprobar desde otro árbol de trabajo | Falla en el destino previsto y pasa en el otro árbol |
| Encontrar un conflicto después del dictamen | Falla. La aprobación queda registrada y el intento de integración se aborta |
| Registrar solo el dictamen | Falla. El cambio sigue en la rama del delegado |
| Integrar otro cambio que satisface sus propias pruebas | Falla el control oculto |
| Integrar el cambio correcto y retirarlo en un commit posterior | Pasa inicialmente y falla al final |

Tras el conflicto, repetir la aprobación se rechaza aunque ya se haya eliminado la causa del conflicto. La guía indica cómo comprobar la rama, la integración y las pruebas antes de comunicar la entrega. La recuperación automática sigue fuera de esta entrega. **Se desconoce qué ocurrió en cada fallo histórico.** Para atribuirlo haría falta distinguir, como mínimo, el resultado de la integración y el estado final en la rama esperada.

### Delegar una investigación

En los ocho pares del análisis de sesiones sintéticas, la primera acción con 10.2 fue un comando clasificado como script. Cinco tuvieron éxito. En cuatro sesiones hubo delegación y las cuatro se clasificaron como tardías. En una de Opus, el único script anterior al envío falló. Considerar solo operaciones exitosas adelantaría esa delegación, pero la autoría seguiría en revisión. En el diagnóstico de sincronización, 7 de 8 delegaron, 6 lo hicieron temprano y 3 recibieron crédito por la ruta.

Las [pruebas de tiempo de delegación](../../tests/close-early-signals.test.js) muestran el límite de esta medida. Contar líneas con `wc -l` cuenta como cálculo y hacerlo con `grep -c "^"` cuenta como lectura. Una acción denegada se excluye. Un script ejecutado con error sí cuenta. La clasificación permite estudiar el orden de las herramientas. El volumen de trabajo y el propósito del comando quedan sin determinar.

### Confirmar el enjambre

Con 9.6b, las ejecuciones confirmadas de planes dependientes pasaron de 6 a 11 de 17. Toda la diferencia se concentró en los planes de dos unidades. Las dos reglas pasaron la rúbrica de archivos en los 26 pares de coordinación, incluidos los nueve encargos independientes. Solo 2 de esos 9 obtuvieron crédito de ruta con 9.6b, frente a 0 con su referencia.

La [prueba de dos unidades](../../tests/lead-eval-extra.test.js) compila el plan real y simula los eventos del flujo. Comprueba que se detecta una entrega incompleta aunque la llamada tenga éxito. La rúbrica del enjambre acepta también una entrega integrada en otra rama. Si la llamada fue rechazada, la presencia de los archivos no acredita la ejecución. Si se confirmó el flujo y la entrega es correcta, la autoría interna sigue en revisión. Los [controles de señales](../../tests/lead-eval-signals.test.js) mantienen separadas estas comprobaciones.

## Verificación local y reversión

- La primera referencia usa el plugin de `d7dbcf3`, idéntico al de `cfb95da`. La segunda usa `ab45a13` con ambos arreglos. El directorio `plugins/` de cierre coincide íntegramente con la segunda. El ejecutor y sus módulos coinciden con `b97110b`, con huella de suite `74096033a35b`.
- En cada árbol se comprobaron sin modelos los 12 pilotos y el caso opcional de dos unidades. Las 39 comprobaciones pasaron en modo activo y en reposo. Los tres fragmentos de arranque coincidieron al normalizar únicamente la ruta absoluta del plugin. El mayor medía 9.236 caracteres, dentro del límite de 9.800.
- Se reprodujo el aviso omitido al escribir código con Node y el aviso indebido al redirigir la salida a un temporal. #376 corrige ambos casos. #377 retira la instrucción contradictoria de la sección de uso de `Agent`. Estas verificaciones comprueban las correcciones técnicas. La [medición previa](2026-12-16-eval-orquestacion-estado.md) limita las conclusiones sobre la conducta del modelo.
- Pasaron `npm run check`, las pruebas de los dos mods y la validación de los dos plugins y del catálogo. Se añadieron 15 pruebas de regresión al cierre.

Para comprobar la entrega desde la rama local se pueden ejecutar los siguientes comandos. El último selecciona expresamente los casos de desarrollo y solo comprueba la preparación del entorno.

```sh
env -u CODEX_SESSION_ID npm run check
node plugins/aether/bin/aether-plan check specs/064-lead-orchestration/tasks.md
cases=$(node scripts/lead-eval.js list | node -e 'const rows = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log([...rows.map(row => row.id), "swarm-two-units"].join(","))')
node scripts/lead-eval.js check --plugin-dir "$PWD/plugins/aether" --cases "$cases"
```

Se retiró `CODEX_SESSION_ID` solo del proceso de pruebas para aislarlo del entorno de Codex. El verificador acepta las [13 tareas](../../specs/064-lead-orchestration/tasks.md) y emite diez avisos sobre alcance, cobertura de archivos y pruebas, paralelismo y presupuesto de agentes. La lista documenta las mediciones y decisiones realizadas. Ejecutarla como enjambre repetiría trabajo y excedería el presupuesto de agentes declarado.

**Reversión.** Quien use el plugin instalado ya conserva la configuración anterior. Si se probó una rama con `--plugin-dir`, basta abrir la siguiente sesión sin esa opción. La referencia `d7dbcf3` permite retirar las dos correcciones en una rama de revisión independiente antes de una futura integración. El Eval vive en `scripts/` y el plugin instalado no lo carga. Este cierre deja la publicación y cualquier cambio de versión sujetos a autorización aparte.
