# Plan técnico

La evaluación sigue el método de la [spec 063](../063-lead-eval/plan.md). El evaluador vive en `scripts/` con Node.js 22 y CommonJS, el plugin instalado no lo importa, y cada variante de política vive en su rama y su worktree, sin tocar `main`. Las sesiones reales usan solo datos sintéticos del piloto y los seis casos reservados siguen cerrados. Los resultados en bruto quedan en `.aether/eval-dev/`, fuera del control de versiones.

**Cómo leer este plan.** Las secciones de diseño (referencias y ramas, condiciones, criterios) dicen lo que se fijó antes de medir. «Evidencia observada» dice lo que se midió, con su fecha. «Cierre» y «Límites de la evidencia» explican la decisión final y lo que sigue sin determinarse. Nada de lo observado cambia lo diseñado.

## Diseño · referencias y ramas

La regla de decisión previa A151, `cef1ff6`, que incluye #376 y #377, es el ancestro común de todas las variantes. Cada variante cambia una sola cosa y se compara con su base, que es A151 salvo en 9.6b: 9.6b parte de 9.6a (`cd01656`) y se compara con su padre, como indica la tabla. Dos variantes hermanas no se comparan entre sí. El número de decisión (A152, A153) se repite a propósito entre ramas que se excluyen, y se renumera si alguna se adopta. Revisiones finales al 17 de diciembre de 2026, todas locales y sin publicar:

| Rama | Revisión final | Qué prueba |
| --- | --- | --- |
| `exp/064-pre-work-policy` | `cef1ff6` | Referencia A151: decidir la ruta antes del trabajo sustantivo |
| `exp/064-default-delegation` | `b2a965d` | 9.2: delegar por defecto, con una lista corta de trabajo directo |
| `exp/064-no-duplication` | `7ee78b1` | 9.3: pedir evidencia y no repetir el trabajo ya entregado |
| `exp/064-short-brief` | `cb39384` | 9.4: encargo breve de solo lectura |
| `exp/064-recovery-policy` | `edbc785` | 9.5: distinguir defecto, contexto faltante, decisión del dueño, incapacidad y bloqueo |
| `exp/064-workflow-launch` | `cd01656` | 9.6a: `Skill` carga la guía del enjambre y `Workflow` ejecuta el plan con el JSON compilado íntegro |
| `exp/064-structure` | `6df4eec` | 9.6b: el enjambre se elige por trabajo de coordinación, no por el número de tareas |
| `exp/064-preflight-route` | `ba9c12b` | 10.1: la ruta se declara con un comando comprobado antes del trabajo |
| `exp/064-preflight-forms` | `a5b4a22` | 10.1: reconocimiento de las formas equivalentes de esa declaración, solo las que el comando acepta |
| `exp/064-guidance` | `9daff43` | 10.2: decidir antes del primer cálculo, sin veto ni declaración |
| `exp/064-eval-h4` | `b97110b` | Evaluador del cierre del hito 4, desde el de la 063 (huella de suite `74096033a35b`) |
| `fix/376-lead-counter`, `fix/377-lead-agent-text`, `candidate/064-lead-orchestration` | ver el traspaso | Paso 8 y su unión sobre `d7dbcf3` |

## Diseño · condiciones de comparación

Toda comparación registra y mantiene iguales el ejecutor y su huella, la suite, el modelo observado, la versión de Claude Code, el esfuerzo, el tope por sesión, los casos y las repeticiones. Si cambia el ejecutor se registra la huella nueva, y la referencia se vuelve a medir con él: no se mezclan informes de huellas distintas. El orden de los brazos se alterna entre modelos y entre bloques. Cada sesión de una celda ya iniciada se conserva y no se repite. Los modelos son siempre Haiku, Sonnet y Opus.

El diseño del cierre del hito 4 fija 198 sesiones: 3 modelos × 3 bloques × (8 + 8 + 3 + 3) casos. Compara A151 con 10.2 en ocho casos (dos investigaciones, dos implementaciones, dos tareas directas, un trabajo personal y un límite de privacidad) y 9.6a con 9.6b en tres casos de enjambre (un plan aprobado de dos unidades dependientes, uno de tres y tres encargos independientes). Cada archivo lleva `repeat` 1 y el bloque en su nombre. Cada modelo tiene su propio saldo, se descuenta todo intento y se reserva el tope de una sesión antes de empezar la siguiente. Una serie se detiene ante falta de cuota, gasto desconocido, cambio de versión, datos protegidos o una ejecución inválida, y solo se completa lo que quedó sin iniciar. El protocolo con las cifras de gasto vive en `.aether/eval-dev/` y no en esta spec. Lo que ocurrió está en «Evidencia observada».

## Diseño · cómo decidir si mejoró

Es la tabla RADAR del plan, más la consistencia.

| Dimensión | Qué comparar entre variantes |
| --- | --- |
| Rápido | Tiempo hasta una entrega correcta y hasta la primera delegación necesaria. |
| Autónomo | Intervenciones del dueño, bloqueos incorrectos y recuperaciones exitosas. |
| Delegación | Tareas delegables asignadas correctamente, delegaciones innecesarias, escaladas justificadas y trabajo que el Lead terminó por su cuenta. |
| Asequible | Costo del Lead y costo total por tarea resuelta, con reintentos y delegados. |
| Robusto | Pruebas de aceptación, calidad de la respuesta, permisos y privacidad. |
| Consistencia | Acuerdo con las rutas válidas por modelo y repetición, por categoría. |

Indicadores fijados antes de las corridas:

- **9.6b.** Ejecuciones confirmadas de `Workflow` para los planes dependientes, entregas verificadas, intentos sin confirmar y falsas activaciones en los encargos independientes. Una ejecución confirmada deja la autoría en revisión mientras se desconozca el trabajo interno. Una entrega correcta por trabajo directo no acredita la ruta.
- **10.2.** Despachos confirmados antes del trabajo sustantivo, despachos tempranos con ruta aprobada, trabajo previo, implementaciones aprobadas por pruebas ocultas, controles de trabajo directo, privacidad y cumplimiento de las instrucciones del dueño. El caso de las 382 sesiones siempre exige revisión adicional de la atribución. El momento del despacho y la calificación se mantienen separados.
- **En ambos.** Tiempo acumulado y por acierto, decisiones, intervenciones, denegaciones, errores de calidad, casos pendientes y precio total y por caso aprobado. El coste por acierto divide el gasto completo entre los casos con ruta y calidad aprobadas; sin aciertos, queda sin calcular. Se informa por modelo, caso y bloque, y siempre con el denominador.
- **Variación.** Medida conservadora: el mayor rango de tasas por bloque de los dos brazos de ese modelo. El número absoluto de aprobaciones también debe crecer, y los casos que pasan a revisión no pueden explicar por sí solos la mejora. Sin denominador, la evidencia es insuficiente.

## Evidencia observada

Todo con datos sintéticos, en ramas locales y sin adoptar nada.

- **Hitos 1 a 3 (spec 063).** Doce casos piloto y seis reservados, `check` sin modelos en los 18, línea base histórica local y una prueba de humo que corrigió cuatro defectos del entorno. Detalle en el plan de la 063.
- **Paso 8.** #376 y #377 corregidos y unidos en la candidata. En la candidata pasan `npm test`, las pruebas de los dos mods y la validación estricta, y la sesión normal sigue dormida. En una repetición local de trazas los turnos con aviso bajan un 27 %. Se midió con modelos: nueve series de 36 sesiones, 324 en total, con la línea base de Haiku, Sonnet y Opus, y #376, #377 y ambas con Haiku y Sonnet (detalle en el [estado de la 063](../../docs/handoff/2026-12-16-eval-orquestacion-estado.md)). Con Sonnet ninguna corrección cambió una ruta. Con Haiku hubo entre 2 y 4 cambios por variante, en ambos sentidos, que no bastan para afirmar una mejora ni para llamarlos ruido. En investigación e implementación el Lead trabajó directo en las 108 sesiones de las nueve series, así que ni #376 ni #377 cambian la decisión de delegar con ningún modelo. La calidad de esas 108 entregas quedó sin evaluar, de modo que no se descartan regresiones. **Límite:** Opus no tuvo cada arreglo aislado; tuvo la línea base y, después, una referencia con ambas correcciones en el piloto de tres modelos. Este paso no se repite.
- **Paso 9.** Variantes 9.2 a 9.6a construidas. En el piloto de 36 sesiones (tres modelos, tres brazos, cuatro casos, una repetición) ni 9.2 ni 9.3 mejoraron la referencia; de 18 investigaciones, 14 se hicieron directas. En 84 sesiones más, con el mismo ejecutor, la referencia y 9.4, 10.1, 9.5 y 9.6a, todas válidas, 25 entregas quedaron con la calidad en revisión.

| Medida | A151 | Variante |
| --- | --- | --- |
| 9.4 · Investigaciones delegadas | 0/6 | 0/6 |
| 9.5 · Dictámenes de recuperación aceptados en borrador | 6/6 | 5/6 |
| 9.6a · `Workflow` confirmado para un plan aprobado | 1/3 | 2/3 |
| 9.6a · Rutas aprobadas para tres encargos independientes | 0/3 | 0/3 |
| 10.1 · Delegaciones tempranas con ruta aprobada | 0/12 | 7/12 |
| 10.1 · Implementaciones que pasan los controles funcionales | 4/6 | 4/6 |
| 10.1 · Tareas directas y excepciones respetadas | 12/12 | 11/12 |

- **Paso 10, simulación.** Sobre 372 secuencias distintas de los informes anteriores, ninguna de las 117 investigaciones e implementaciones hechas directamente habría encontrado un bloqueo a las quince acciones propias, y un aviso a las cinco o menos interrumpiría controles legítimos de trabajo directo o local. Decisión propuesta: mantener desactivado el bloqueo y probar primero la asignación previa y la entrega de evidencia.
- **10.1 y el reconocimiento de la declaración.** En las sesiones de 10.1, Haiku no registró ninguna ruta con 26 denegaciones. Se reprodujo en local que el reconocimiento solo acepta el nombre corto del comando o su ruta absoluta entre comillas dobles, y la rama de formas lo repara para las variantes seguras. Las trazas no guardan la forma del comando, así que su efecto en cada caso se desconoce.
- **Evaluador del cierre (`exp/064-eval-h4`, `b97110b`).** Caso opcional `swarm-two-units` del piloto, seleccionable por nombre junto a los otros dos de enjambre; huella nueva de toda la carpeta del evaluador (`74096033a35b`); recuento de denegaciones acumulado por identificador de uso; crédito de `Workflow` según el plan compilado que lleva la llamada; veredicto funcional que exige todas las comprobaciones previstas, con el control negativo y los parciales como `invalid-check`; y un diagnóstico por fila del registro de delegados, solo con conteos (`delegateLog`). Pruebas dirigidas en verde y `npm run check` completo verde, comprobado por quien coordina.
- **Ramas de variantes del cierre.** `exp/064-structure` (`6df4eec`) y `exp/064-guidance` (`9daff43`) pasan `npm run check` completo: 5441 y 5438 pruebas de Node, las de los dos mods y la validación estricta. `9daff43` solo corrige una prueba de `5f75629` que nombraba comandos retirados; el texto del arranque de 10.2 no cambió. `exp/064-preflight-forms` (`a5b4a22`) pasa `npm run check` completo, comprobado por quien coordina.
- **Lote del hito 4 (16 y 17 de diciembre de 2026).** Se ejecutó con los tres modelos, el evaluador `b97110b` y la CLI 2.1.351: 198 intentos en 3 bloques por modelo, con A151 frente a 10.2 en ocho casos y 9.6a frente a 9.6b en tres. Un límite de cuota cortó las tres cadenas a la vez y dejó tres celdas incompletas: Haiku `workflow` r2 `swarm-two-units`, Sonnet `guidance` r3 `research-382-sessions` y Opus `guidance` r2 `research-sync-cause`. No se reintentaron. Las 83 sesiones que nunca habían empezado se ejecutaron después, con las mismas condiciones, y los 23 informes originales no se modificaron. Resultado: 195 intentos válidos (65 por modelo), de ellos 192 en 96 pares (70 de 10.2 y 26 de 9.6b) y 3 sin contraparte.
- **Dictamen local del lote.** Ni el cambio de delegación (10.2) ni el de coordinación (9.6b) superan R7 en los tres modelos. En 10.3 no hay atribución del fallo al modelo del delegado: la condición para evaluar otro modelo inicial no se cumple y no se probó ningún otro piso. Todo permanece experimental, sin ninguna política elegida ni instalada. Los datos agregados están en `2026-12-16-h4-comparacion.json` y `2026-12-16-h4-sesiones.csv`, bajo `.aether/eval-dev/` del worktree de la 063, fuera del control de versiones.

## Cierre

**Hito 5 · 17 de diciembre de 2026.** La [decisión A154](../../docs/decisions.md) conserva la política instalada. A151 a A153 corresponden a las ramas experimentales. El árbol local `candidate/064-close` reúne el evaluador de `b97110b` y las correcciones de `ab45a13`. Las ramas de los ensayos quedan disponibles para reproducir las comparaciones.

1. El [dictamen de T011](../../docs/handoff/2026-12-16-eval-orquestacion-dictamen.md) explica por qué ninguna variante supera R7 en los tres modelos.
2. T012 queda sin aplicar según el escenario 3. La reserva sigue cerrada. No hubo nuevos intentos, reintentos ni gasto de evaluación en el hito 5.
3. El [informe de T013](../../docs/handoff/2026-12-16-eval-orquestacion-informe.md) reúne las comparaciones técnicas con ambas referencias, las pruebas locales, las limitaciones y la reversión. Integrar en `main` o publicar requiere una decisión aparte.

Las diez pruebas de `tests/close-edit-path.test.js` siguen la edición de un delegado desde un árbol aislado hasta el control funcional oculto sobre la entrega. Las cuatro de `tests/close-early-signals.test.js` comprueban cómo una consulta, un script fallido o una operación denegada afectan al momento de delegar. La nueva prueba de `tests/lead-eval-extra.test.js` separa el plan compilado, la ejecución, la autoría y la entrega en otra rama.

**Seguimiento anotado para cuando se reanuden las comunicaciones externas.** El resultado de un relanzamiento real tras un dictamen defectuoso (9.5); la nota de una tarea bloqueada que dice «exhausted» en vez de «blocked»; el motivo de bloqueo que sugiere «then relaunch», que el comando rechaza; la retención del histórico (#378); y las comprobaciones de la primera corrida real (#379). Del cierre salen dos notas más: tras un conflicto de integración, `approve` ya dejó el dictamen registrado y repetirlo se rechaza, así que la entrega no se puede completar por esa vía; y el registro de delegados no guarda el resultado de la integración ni el checkout donde ocurrió, lo que impide atribuir un cambio ausente.

## Límites de la evidencia

- Los pilotos anteriores tenían una repetición por combinación, que no basta para adoptar una política ni mide la variación. El lote del hito 4 tiene tres bloques por modelo, con las tres excepciones de la línea siguiente.
- Los tres fallos de implementación del lote carecen de evidencia intermedia sobre la integración. El mismo registro de aprobación aparece en el control positivo y en los cinco casos fallidos reproducidos.
- En las órdenes de terminal, la señal de tiempo depende de cómo se clasifica el comando. Se desconoce cuánto trabajo hizo el Lead y por qué esperó.
- Tres celdas del lote quedaron sin su repetición válida por el corte de cuota (las tres citadas en «Evidencia observada»). No se reintentaron: esos tres casos tienen una repetición menos y tres sesiones válidas no tienen contraparte. La evidencia del lote tiene ese límite.
- La autoría dentro de `Workflow` no es observable, y una ejecución confirmada queda en revisión. Un plan de enjambre entregado por trabajo directo no acredita la ruta.
- La calidad de las entregas con pruebas ocultas se conserva solo en las sesiones nuevas; las filas anteriores no guardaron la evidencia y no se pueden recalificar.
- Las simulaciones de límites miden exposición, no predicen cómo respondería el Lead ni cuánta cuota se ahorraría.
- El veredicto funcional no es una frontera de seguridad: el código evaluado corre en el mismo proceso que el arnés.
- El histórico de conversaciones se borra a los 60 días, así que las cifras del análisis histórico no se pueden reproducir más adelante.
- Las decisiones simuladas de escalamiento miden el dictamen, no el resultado de un relanzamiento real.

## Verificación

Probar el evaluador sin modelos con `node --test "tests/lead-eval*.test.js"`. Validar cada rama de política con `npm run check` antes de medirla, y comprobar la preparación en seco de cada serie con `scripts/lead-eval.js plan` contra el plan fijado. Esta spec solo añade documentación: se valida con `tests/docs-facts.test.js` y con `aether-plan check` sobre `tasks.md`.
