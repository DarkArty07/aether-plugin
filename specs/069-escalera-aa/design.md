# 069 · Escalera de Pareto con niveles independientes de Claude

**Diseño de Aether 1.1.0** · 22 de diciembre de 2026. El alcance aprobado es la implementación local de los niveles independientes y el registro de uso. La [especificación](spec.md) recoge las decisiones de implementación sobre [1.0.0](../../docs/contributing.md#release) en `3ebe1c8`. El comparador conserva el ensayo original. Los datos de Artificial Analysis (AA) son del 21 de diciembre de 2026.

**Recomiendo que Aether defina cuánta capacidad pide cada nivel y elija después quién lo cubre.** Claude Code sigue siendo el respaldo. El lanzamiento de un Sonnet más fuerte actualizaría las opciones nativas sin subir de golpe el mínimo de entrada para Codex, Antigravity, Grok o Muse.

Conservamos Haiku disponible. Su posible retirada se evaluará por separado y queda pospuesto el aprendizaje con datos personales. Para el primer ensayo bastan las cifras de AA y las reglas de cuota que ya tiene Aether.

[Comparador interactivo](comparador.html) · [Antes y después](#antes-y-después) · [Ganancias](#qué-gana-aether-y-qué-falta-demostrar) · [Funcionamiento](#cómo-se-resuelve-una-tarea) · [Etapas propuestas](#etapas-propuestas) · [Datos y reproducción](research.md) · [Plan de validación](plan.md)

El comparador se abre en el navegador sin conexión. Activa y desactiva Haiku, cambia las cuotas disponibles y elige una celda para ver los modelos con su esfuerzo y costo.

## Antes y después

| Decisión | Antes, en Aether 1.0.0 | Después, en la propuesta |
|---|---|---|
| 1. Qué representa un escalón | Un modelo y un esfuerzo de Claude, por ejemplo Haiku `high`. | Un objetivo de inteligencia de AA y una opción nativa de respaldo, guardados por separado. |
| 2. Cómo se construye la escalera | Se calcula la frontera de Claude y se revisa antes de guardarla. Solo `high` y `xhigh` pueden ser escalones. | Se aprueban los objetivos para una versión del índice. Pareto sirve para escoger las opciones que los cubren y evaluar respaldos. |
| 3. Qué ocurre si sale un modelo | Al recalcular, un Claude más barato puede desplazar a los dos Haiku y cambiar el mínimo de todos. | Se actualiza su ficha y se muestra qué decisiones cambiarían. Los objetivos se mantienen hasta revisar la política. |
| 4. Quién entra al primer intento | Cada externo debe alcanzar el puntaje de la referencia de Claude menos un punto para implementar. | Se aplica la misma tolerancia al objetivo del nivel. Se conserva el filtro de rol, instalación, permisos, exclusiones, cobro y cuota. |
| 5. Quién gana entre los admitidos | Se descartan alternativas dominadas dentro de cada grupo. Se prioriza la renovación semanal más próxima y después el costo por tarea. | Se conserva el mismo selector y el mismo orden. Un candidato de Codex sigue sin poder eliminar a otro de una cuota distinta. |
| 6. Qué pasa tras un rechazo | Se avanza una posición de Claude. El agente externo que respondió puede superar ya la exigencia siguiente. | Se avanza una posición y se exige al siguiente al menos dos puntos más que al autor real. Se conservan el trabajo y los hallazgos. |
| 7. Quién supervisa | El enjambre calcula un escalón superior, con piso en el tercero y tope en el último. | Conserva esa regla y comprueba además el puntaje y la familia del autor efectivo. No hay tolerancia para el supervisor. |
| 8. Qué pasa al agotarse una cuota | Se prueban las alternativas permitidas y se recurre al Claude del escalón. | Se mantiene el mismo mínimo en cada sustitución, incluido el respaldo nativo. Se informa si no se puede cubrir. |
| 9. Qué se puede auditar | Se registran escalón, elección, exclusiones y resultado según el flujo. | También se explica qué mínimo se pidió, qué combinación respondió y qué cambio impuso el último rechazo. |
| 10. Cómo se aprende | El catálogo se actualiza a petición del dueño. Hay registros locales de intentos y veredictos. | Se conserva ese flujo. Se usan resultados comparables para validar la política antes de considerar ajustes personales. |
| 11. Cómo entra un nuevo harness | Sus pares se comparan con los puntos del Claude de referencia. | Se comprueban los roles, las herramientas y las cuotas que admite. Cada par compite por los niveles que alcanza sin cambiar los mínimos para los demás. |

## Qué gana Aether y qué falta demostrar

El impacto es una estimación para priorizar las pruebas. Los conteos de la simulación miden disponibilidad. Para comprobar el ahorro y la calidad hacen falta tareas comparables.

| Ganancia potencial | Impacto estimado | Evidencia disponible y cómo comprobarla |
|---|---|---|
| 1. Aprovechar más suscripciones | Muy alto | Con 5.6, el primer nivel admite cuatro harnesses frente a dos al recalcular la ley actual. Medir cuántas tareas resuelve cada plan antes de que se renueve. |
| 2. Reducir el consumo de Claude | Muy alto | Una solución externa podría evitar una llamada nativa de implementación. Contar también los rescates y revisiones que sigan usando Claude. |
| 3. Conservar alternativas al cambiar de generación | Muy alto | Con y sin Haiku se mantienen las mismas 23 opciones iniciales. La variante con `medium` pasa de 25 a 6. Repetir la prueba al cambiar el catálogo. |
| 4. Reducir el costo por tarea aceptada | Alto | Sumar los intentos, revisiones y trabajos fallidos. El [ejemplo de costos](#cuándo-podría-salir-más-caro) muestra cómo se puede perder la ventaja. |
| 5. Mejorar los reintentos | Alto | El siguiente autor tendría que superar al anterior en dos puntos. Comprobar qué defectos corrige y cuántas tareas requieren otra subida. |
| 6. Mantener diversidad de proveedores | Alto | Incluso con solo Grok y Muse habilitados hay opciones iniciales. Probar la pérdida de una cuota y comprobar que se conserva el mínimo. |
| 7. Simplificar el primer prototipo | Alto | Se reutilizan el selector y dos campos de AA. El ensayo funciona sin entrenar un evaluador, subir conversaciones ni reunir días de telemetría. Medir el trabajo de mantener los objetivos. |
| 8. Facilitar la incorporación de modelos y harnesses | Alto | Verificar qué niveles puede cubrir cada alta sin alterar la elegibilidad de los demás. Seguir comprobando la compatibilidad del adaptador y los permisos por rol. |
| 9. Explicar cada decisión | Medio-alto | Comprobar que el informe permita reconstruir el mínimo, las exclusiones, la elección y la causa de cada subida. |
| 10. Personalizar la selección en el futuro | Alto | Comparar ajustes por rol con los objetivos fijos en tareas reservadas para evaluación. Conservar la regla sencilla si el ajuste no aporta una mejora repetible. |

En los niveles segundo y tercero hay 17 y 9 opciones por separado frente a 6 y 3 con `medium`. El autor de un intento fallido puede elevar el mínimo y reducir esas cifras en una tarea concreta.

### Qué significa el antes

La versión publicada sigue leyendo **Haiku `high`, Haiku `xhigh`, Sonnet `high`, Opus `high` y Opus `xhigh`** de [ladder.json](../../plugins/aether/config/ladder.json). No se redujo sola a dos escalones. Las cuatro filas siguientes usan el mismo corte de AA y sustituyen en memoria los Sonnet y Opus nativos por 5.6.

| Escenario de actualización | Opciones por nivel con Haiku | Primer nivel sin Haiku |
|---|---:|---:|
| Conservar los cinco nombres guardados y actualizar sus cifras | 22 → 20 → 3 → 0 → 0 | Se debe sustituir el primer escalón |
| Recalcular la ley actual de `high` y `xhigh` | 3 → 0 | 3 |
| Incluir `medium` en esa ley | 25 → 6 → 3 → 1 → 0 | 6 |
| **Separar la exigencia de Claude** | **23 → 17 → 9 → 3 → 0** | **23** |

Cada opción es una combinación de harness, modelo y esfuerzo que pasa el selector de `implementer` con cuotas abiertas. Hay 48 filas comparables de 54. **Las 20 alternativas adicionales se cuentan frente al recálculo de dos escalones.** Frente a conservar los cinco nombres con 5.6, el primer nivel gana una opción y el segundo pierde tres. La ventaja aparece en los niveles intermedios y al retirar Haiku. En la preselección de delegados, que aplica el filtro de `reviewer`, el primer nivel pasa de 3 a 12 frente a recalcular la ley.

Sonnet 5.6 `low` supera a los dos Haiku guardados y cuesta menos por tarea del índice. La [ley actual](../../plugins/aether/lib/pareto.js) permite que los descarte aunque `low` no sea un esfuerzo candidato. Por su parte, Opus `xhigh` supera a Opus `high` en 0.8 puntos, por debajo del salto mínimo de 2. De ahí salen los dos escalones de la segunda fila.

## Cómo se resuelve una tarea

**Prueba inicial para implementación con superdelegación activa.** Los siguientes objetivos son valores de ensayo en la escala v5.1. Las columnas por harness muestran su opción más barata cuando todas las renovaciones empatan y nadie ha fallado. No se fuerza una cadena de modelos.

| Nivel | Objetivo AA | Mínimo externo | Codex | Antigravity | Candidatos externos |
|---|---:|---:|---|---|---:|
| 1 | 26 | 25 | Terra `low` | Hydrogen `medium` | 23 |
| 2 | 36 | 35 | Sol `low` | Hydrogen `medium` | 17 |
| 3 | 46 | 45 | Sol `medium` | Hydrogen `high` | 9 |
| 4 | 54 | 53 | Sol `max` | Neon `high` | 3 |
| 5 | 61 | 60 | — | — | 0 |

1. **Al abrir la tarea**, fijar la versión de política y el corte de datos. Una tarea ordinaria comienza en el nivel 1. Las autorizaciones verificadas del dueño conservan su recorrido en Claude.
2. **Antes de elegir**, calcular el mínimo externo. En un primer intento es el objetivo menos un punto. Tras un rechazo por calidad se toma el mayor entre ese mínimo del nivel siguiente y el puntaje del autor más dos. Se compara en décimas y se aplica la tolerancia una sola vez.
3. **Al seleccionar**, volver a usar [la elección por cuota](../../plugins/aether/lib/superdelegation.js). Una cuota agotada o un fallo al arrancar conserva el nivel. Si falta un externo, se busca un respaldo nativo permitido que alcance el objetivo íntegro y cualquier mejora exigida. Los permisos y los límites de gasto siguen vigentes.
4. **Al revisar**, comprobar el resultado y a quién se debe. Mantener la revisión explícita del Lead en las ediciones delegadas y la supervisión del enjambre en su propio flujo. La familia del autor se excluye donde se exige independencia.
5. **Al cerrar o continuar**, conservar el veredicto y los hallazgos actuales. Un rechazo de calidad sube, una falta de contexto se resuelve en su nivel y una causa de bloqueo repetida conserva su freno. Al agotar la escalera, informar la causa al Lead. Se conserva el límite de cinco posiciones de la versión publicada.

**Límite de supervisión.** Si el autor es Opus `high` de 61.2 puntos, ninguna otra familia medida alcanza ese mínimo. Una tarea que necesite supervisión independiente estricta se debe identificar antes de lanzar ese intento. El [plan](plan.md) detalla cómo tratarlo.

**Ejemplo con Antigravity.** Hydrogen `medium` entrega un parche y obtiene un rechazo. Sus 36 puntos ya cubren el mínimo de 35 del segundo nivel. Se le exigen 38 al siguiente. Con las cuotas de Antigravity empatadas entra Neon `low` con 38.8. Si el primer intento solo sufrió un error de arranque, sigue vigente el mínimo de 25.

### Cuándo podría salir más caro

Con solo Codex, la ley recalculada iría directamente a Sol `max`, con 1.142 USD por tarea del índice. La propuesta probaría Terra `low`, Sol `low`, Sol `medium` y Sol `max`, en ese orden si los tres primeros fallaran por calidad.

| Si la tarea terminara en… | Costo acumulado ilustrativo en USD de AA |
|---|---:|
| Terra `low` | 0.078 |
| Sol `low` | 0.298 |
| Sol `medium` | 0.772 |
| Sol `max` | 1.914 |

Al cuarto intento se habrían sumado 0.772 USD sobre la entrada directa. Es una suma de promedios de laboratorio, sin considerar diferencias de contexto, revisiones, caché entre intentos ni el valor del trabajo recuperado. Para decidir importan el costo total por tarea aceptada, el consumo de Claude, la calidad y el tiempo hasta aprobarla.

## Qué información de AA usaríamos

| Dato de Artificial Analysis | Uso en la propuesta |
|---|---|
| Intelligence Index | Medir la capacidad de cada modelo y esfuerzo en la misma versión del índice. |
| Costo por tarea del índice | Comparar los precios de los candidatos dentro de la cuota aplicable. |
| Progress Index | Revisar cambios entre generaciones con la escala histórica de AA. |
| Coding Agent Index | Contrastar el rendimiento del agente completo cuando se dispone de la combinación exacta. |
| Evaluaciones individuales | Investigar discrepancias y entender qué componentes pesan en el costo. |

Solo los dos primeros datos intervienen en la selección. La [investigación](research.md#qué-se-puede-usar-directamente) explica por qué exigir el índice de agentes dejaría fuera, entre otros, a Terra `low` y Hydrogen `medium`.

## Etapas propuestas

Los números de versión son tentativos. Cada etapa depende de los [criterios de validación](plan.md#validación-por-etapas) y de conservar el contrato de Aether 1.x.

| Versión posible | Alcance | Condición para avanzar |
|---|---|---|
| **1.1.0** | Separar los objetivos del respaldo de Claude y exigir una mejora sobre el autor efectivo tras un rechazo. Conservar Haiku durante el piloto. | Comparar la política con las alternativas en tareas comunes, validar calidad, gasto, supervisión y reanudación, y comprobar la reversión antes de publicar. |
| **1.2.0** | Calibrar los objetivos con resultados reales de Aether por rol y tipo de tarea. | Confirmar en casos reservados que los ajustes conservan la calidad y reducen el costo por tarea aceptada o el consumo de Claude sin empeorar el otro indicador. |
| **1.3.0** | Evaluar una personalización estadística opcional si persisten diferencias locales. | Adoptarla únicamente si supera de forma repetible a los objetivos fijos y justifica el trabajo adicional de mantenerla. |

La retirada de Haiku se decidiría por separado. La [estimación bayesiana, la IRT local y la exploración automática](plan.md#alternativas-que-quedan-documentadas) quedan como alternativas para estudiar si aparecen limitaciones concretas.

## Alcance de la decisión

- **Conservar** la selección por cuota, el control del presupuesto, las excepciones del dueño, las tareas en curso, la vía nativa con superdelegación apagada y los puestos de diseño. El Lead y la revisión final siguen su política actual.
- **Ensayar** los objetivos independientes y la mejora después de un fallo en casos comparables. Verificar primero que cada ruta tenga respaldo y, cuando proceda, supervisión válida. Un nivel sin cobertura debe quedar visible.
- **Posponer** el retiro de Haiku, cambios en los esfuerzos nativos, el entrenamiento de un puntaje propio, el alta de modelos y la compra de servicios. La actualización del catálogo 5.6 se puede revisar por separado.

La [investigación](research.md) incluye la cobertura de los índices de AA, los datos de origen y una prueba sin red. El [plan](plan.md) define integración, comprobaciones, causas para descartar la propuesta y reversión. La [comparación gráfica de Pareto](pareto.svg) ilustra por qué conservar fronteras por grupo. El borrador no cambia configuraciones ni aprueba una publicación.
