# 069 · Una escalera que sobreviva al cambio de modelos

**Propuesta para discutir · 21 de diciembre de 2026 · Base Aether 1.0.0, `3ebe1c8`.** Una posible 1.1.0 si se conserva el [contrato 1.x](../../docs/contributing.md#release). Número tentativo. Esta investigación deja intacta la versión publicada.

**Recomiendo separar el nivel que pide una tarea del modelo que la ejecutaría en Claude Code.** Para probarlo bastan el Intelligence Index de Artificial Analysis (AA), su costo por tarea y las reglas de cuota de Aether. La primera versión se puede evaluar sin recoger telemetría personal nueva.

La pregunta del dueño es si al retirar Haiku también perderíamos modelos útiles de otros harnesses. La respuesta depende de quién fija el mínimo de entrada. Conservar Haiku en el catálogo y conservar un primer nivel económico son decisiones independientes.

En la conversación previa se estudiaron cinco pasos fijos, tres con un reintento por modelo y una ley que también admite `medium`. Las dos primeras opciones alteran la secuencia o el número de intentos. La tercera incluye un Haiku más económico, pero el siguiente lanzamiento de Claude podría volver a desplazarlo. Este estudio conserva el rechazo como señal de subida y aísla el problema del mínimo de entrada.

## Qué cambia con 5.6

La [ley de Pareto](../../plugins/aether/lib/pareto.js) busca escalones entre filas de Claude. Los esfuerzos admisibles son `high` y `xhigh`, pero cualquier esfuerzo de Claude puede descartar un candidato más caro. Después [el selector](../../plugins/aether/lib/superdelegation.js) exige a cada externo la inteligencia del escalón menos un punto, o el valor completo para supervisar. La comparación de costos dentro de cada cuota sucede **después** de ese filtro. A65, A121 y A127 describen el origen de estas reglas en el [registro de decisiones](../../docs/decisions.md).

Con el corte del 21 de diciembre, Sonnet 5.6 `low` supera a los dos Haiku de la escalera en inteligencia y cuesta menos por tarea del índice. Puede desplazarlos aunque él mismo quede fuera por esfuerzo. Opus `xhigh` solo añade 0.8 puntos al `high`, por debajo del salto de 2. Recalcular daría dos escalones. La instalación sigue leyendo los cinco guardados.

| Ensayo con la misma información de AA | Objetivos de inteligencia, en orden | Pares externos disponibles para implementar en cada nivel |
|---|---|---|
| Recalcular con la ley actual y 5.6 | 54.2 → 61.2 | 3 → 0 |
| Incluir también `medium` en la ley de Claude | 22.1 → 49.1 → 54.2 → 58.9 → 61.2 | 25 → 6 → 3 → 1 → 0 |
| Separar los objetivos de los nombres de modelo | 26 → 36 → 46 → 54 → 61 | 23 → 17 → 9 → 3 → 0 |

Los valores de la última fila son **un ensayo de sensibilidad**, pendientes de calibración. Cada nivel se evaluó de forma aislada con las cuotas abiertas. Un par es una combinación de harness, modelo y esfuerzo. Los conteos miden disponibilidad. Para saber cuántas tareas se resolverían y cuánto ahorraríamos haría falta una prueba de resultados. [Datos, supuestos y método de reproducción](research.md).

Con la primera opción solo entran Sol `max` y Neon `high` o `xhigh` al primer escalón. Además, [el piso del supervisor](../../plugins/aether/lib/ladder.js) se limita al último escalón cuando hay menos de tres. En el enjambre, ambos intentos pedirían supervisión de nivel Opus `high` y ningún externo medido llegaría.

El resultado más útil del tercer ensayo es que **Terra `low` y Hydrogen `medium` siguen disponibles aunque se retire Haiku**. Al exigir 26 puntos se admite a quien alcance 25. Un usuario sin esos harnesses sigue teniendo un respaldo nativo. Las diferencias de capacidad y costo de ese respaldo no cambian el requisito de entrada de los demás.

## Qué aporta AA

- **El [Progress Index v1](https://artificialanalysis.ai/methodology/progress-index) ya aplica teoría de respuesta al ítem (IRT).** Sirve para seguir la capacidad general entre generaciones. AA calcula cada esfuerzo por separado. No conocemos la dificultad de los encargos de Aether en esa escala.
- **El [Coding Agent Index v2.1](https://artificialanalysis.ai/agents/coding-agents) compara ejecuciones del agente completo.** Útil para contrastar decisiones de implementación. Solo cubre 25 de las 54 combinaciones estudiadas, contando el alias de Wonder. Exigirlo para entrar excluiría, entre otros, a Hydrogen `medium` y Terra `low`.
- **La gráfica del dueño muestra una selección.** Aplicar una frontera única a las 48 combinaciones medibles del catálogo deja 17 de Claude y Codex. Calcularla por los seis grupos externos y la vía nativa conserva 39. Si se agota la cuota de Codex, por ejemplo, las opciones de agy siguen disponibles.

![Con una frontera global quedan 17 pares. Con una por grupo quedan 39 y hay alternativas en los cinco harnesses.](pareto.svg)

El caso que más cambia la interpretación es Gemini 4 Neon `xhigh`. AA muestra 59 puntos de agente en Antigravity CLI y 59 para Opus 5.6 `high` en Claude Code, redondeados. En el índice general sus cifras son 59.1 y 61.2. Ese empate aparente merece revisión, pero no acredita que Neon pueda supervisar a Opus. [Comparación de Antigravity](https://artificialanalysis.ai/agents/coding-agents/comparisons/antigravity-cli-vs-codex) y [comparación de Claude Code](https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-codex/).

## Decisiones que conviene separar

1. **Actualización del catálogo.** Verificar los identificadores, los precios de 5.6 y los alias disponibles en cada harness. Los [precios oficiales](https://www.anthropic.com/claude-opus-5-6-and-sonnet-5-6) siguen los de 5.5 por token. Aether 1.0.0 carece de esas dos entradas en [su tabla de precios](../../plugins/aether/config/prices.json). El costo de un benchmark no sustituye la tarifa de una petición.
2. **Cambio de selección.** Probar objetivos independientes, mantener una sola regla por cuota y comprobar que cada rechazo produzca una mejora real. La [propuesta de validación](plan.md) incluye los casos donde dos niveles escogerían el mismo modelo.
3. **Personalización futura.** Dejar Bayes, IRT propia y exploración automática como opciones si se demuestra una carencia concreta. AA permite iniciar la selección sin historial. Solo la experiencia de Aether puede medir el costo de integrar una solución, el trabajo de corrección y los errores que escaparon al revisor.

**Este borrador no aprueba los umbrales, el retiro de Haiku, el cambio de reintentos, una suscripción ni un lanzamiento.** Las reglas y los archivos de la instalación permanecen sin cambios.
