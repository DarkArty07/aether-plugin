# Tasks · Orquestación del Lead

**Spec:** [spec.md](spec.md)

## Global Constraints

- Estas tareas son hitos de medición y decisión conducidos por el Lead con delegados, no unidades para `/aether:run`. El formato existe para que `aether-plan check` compruebe la trazabilidad con la spec.
- Una marca `[x]` significa hecho y verificado en una rama local. Una tarea omitida por una condición prevista queda sin marcar y se identifica como «No aplicable».
- Cada variante vive en su rama y su worktree. Ninguna se adopta, ninguna toca `main` y ninguna se publica.
- Solo datos sintéticos del piloto. Los seis casos reservados siguen cerrados hasta elegir una candidata, y se abren una sola vez.
- Ninguna sesión con modelos se lanza sin el permiso `paid-call` de sesión del dueño para ese lote, registrado en su propia llamada y revocado al cerrar. Ninguna cifra de esta spec concede permiso.
- No se mueve `.specify/feature.json` del proyecto activo.

## Aether Execution

- Test command: `node --test "tests/lead-eval*.test.js"`
- Max agents: 12

## Checklist

- [x] T001 [P] [US1] Corregir el contador de escrituras por terminal del camino directo (#376) in plugins/aether/lib/continuity-posttool.js → Task 1
- [x] T002 [P] [US1] Neutralizar el texto contradictorio de `Agent` (#377) in plugins/aether/hooks/agent-text.mjs → Task 2
- [x] T003 [US1] Medir con modelos cada corrección del paso 8 por separado y ambas juntas (Haiku y Sonnet) frente a la línea base de los tres modelos in .aether/eval-dev/ → Task 3
- [x] T004 [US1] Construir las variantes 9.2 a 9.6a y medirlas con una repetición in .aether/eval-dev/ → Task 4
- [x] T005 [P] [US2] Simular avisos y bloqueos sobre trazas agregadas (paso 10) in .aether/eval-dev/ → Task 5
- [x] T006 [US1] Construir en sus ramas 9.6b, 10.1 (formas) y 10.2, con `npm run check` verde in plugins/aether/skills/using-aether/SKILL.md → Task 6
- [x] T007 [US2] Congelar y validar el evaluador final del cierre (`b97110b`), con su diagnóstico de delegados in scripts/lead-eval/ → Task 7
- [x] T008 [US1] Ejecutar el lote de 198 intentos con los tres modelos; tres quedaron interrumpidos por el límite de cuota y no se reintentaron in .aether/eval-dev/2026-12-16-h4-cierre/ → Task 8
- [x] T009 [US1] Dictamen local del lote por modelo, caso y bloque con la regla de salida in .aether/eval-dev/ → Task 9
- [x] T010 [US3] Resolver la condición de 10.3 sin activarla: no hay atribución al modelo del delegado y no se probó otro piso in .aether/eval-dev/ → Task 10
- [x] T011 [US3] Conservar la política vigente según el escenario 3 y registrar el dictamen in docs/handoff/ → Task 11
- [ ] T012 [US3] No aplicable por el escenario 3. Los seis casos siguen reservados in .aether/eval-dev/ → Task 12
- [x] T013 [US3] Registrar A154, verificar el árbol integrado y entregar el informe in docs/decisions.md → Task 13

### Task 1: Contador de escrituras por terminal (#376)

**Aether:**
- Area: counter
- Owns: `plugins/aether/lib/continuity-posttool.js`, `tests/continuity-posttool.test.js`
- Depends on: none
- Serves: R1

**Interfaces:** el contador del camino directo resuelve variables de shell y reconoce las escrituras con un guion en línea, `perl -i`, `git apply` y `patch`.

**Tests (write first):** las pruebas rojas de cada escritura de terminal que el contador no veía o contaba mal, en `tests/continuity-posttool.test.js`.

**Acceptance:** hecho en `fix/376-lead-counter`. En una repetición local de trazas, los turnos con aviso bajan un 27 %. La sesión normal sigue dormida.

### Task 2: Texto de `Agent` (#377)

**Aether:**
- Area: agent-text
- Owns: `plugins/aether/hooks/agent-text.mjs`, `plugins/aether/hooks/agent-text.test.ts`, `plugins/aether/hooks/register.js`
- Depends on: none
- Serves: R1

**Interfaces:** el mod neutraliza las directivas «When to use» de la descripción de `Agent` de Claude Code 2.1.348, y conserva la línea citada «When in doubt».

**Tests (write first):** las pruebas del mod sobre ambos parches de `register.js`.

**Acceptance:** hecho en `fix/377-lead-agent-text`. El texto de arranque del Lead es idéntico en las tres ramas del paso 8, y la candidata `candidate/064-lead-orchestration` pasa `npm test`, las pruebas del mod y la validación estricta.

### Task 3: Medir cada corrección del paso 8

**Aether:**
- Area: eval-step8
- Owns: `.aether/eval-dev/*-consolidado.json`, `.aether/eval-dev/regrade/**`
- Depends on: Task 1 — la corrección de #376 existe.
- Depends on: Task 2 — la corrección de #377 existe.
- Serves: R2

**Interfaces:** nueve series de 36 sesiones válidas con el evaluador de la 063: la línea base de Haiku, Sonnet y Opus, y #376, #377 y ambas con Haiku y Sonnet, cada una con su procedencia.

**Tests (write first):** cada serie consolidada conserva los informes originales (comprobado con sha256) y la recalificación se guarda como derivada, sin modificar el original.

**Acceptance:** hecho; no se repite ni requiere otra autorización. Con Sonnet ninguna corrección cambió una ruta; con Haiku hubo entre 2 y 4 cambios por variante, en ambos sentidos, sin base para afirmar mejora ni ruido. En investigación e implementación el Lead trabajó directo en las 108 sesiones, y la calidad de esas entregas quedó sin evaluar. Límite: Opus solo tuvo la línea base y, después, una referencia con ambas correcciones en el piloto de tres modelos, no cada arreglo aislado.

### Task 4: Variantes 9.2 a 9.6a

**Aether:**
- Area: variants
- Owns: `.aether/eval-dev/2026-12-16-key4/**`, `.aether/eval-dev/2026-12-16-94-10/**`, `.aether/eval-dev/2026-12-16-95-96a/**`
- Depends on: Task 1 — parten de la referencia que incluye #376.
- Depends on: Task 2 — parten de la referencia que incluye #377.
- Serves: R3

**Interfaces:** una rama por variante, desde la misma referencia, con su fila A152 experimental.

**Tests (write first):** el presupuesto del arranque (partes de 9 800 caracteres o menos, total de 25 000 o menos, 800 libres en la parte 2) y las frases fijadas por las pruebas de cada rama.

**Acceptance:** hecho. Las variantes 9.2, 9.3, 9.4, 9.5, 9.6a y 10.1 están construidas y medidas con una repetición en tres modelos; ninguna se adopta. Ni 9.2 ni 9.3 mejoraron la referencia.

### Task 5: Simulación de avisos y bloqueos

**Aether:**
- Area: thresholds
- Owns: `.aether/eval-dev/2026-12-16-umbrales.*`
- Depends on: none
- Serves: R4

**Interfaces:** una tabla de umbrales sobre trazas agregadas, que cuenta exposición por escenario sin leer conversaciones.

**Tests (write first):** la comprobación de identificadores y de unicidad de las secuencias antes de agregar.

**Acceptance:** hecho. Con un máximo de quince acciones propias, ninguna de las 117 investigaciones e implementaciones directas encuentra un bloqueo. Decisión propuesta, sin aplicar: mantener desactivado el bloqueo.

### Task 6: Ramas 9.6b, 10.1 (formas) y 10.2

**Aether:**
- Area: variants-h4
- Owns: `plugins/aether/skills/using-aether/SKILL.md`, `plugins/aether/skills/swarm/SKILL.md`, `plugins/aether/lib/route-gate.js`, `tests/swarm-selection.test.js`, `tests/route-gate-forms.test.js`, `tests/early-delegation.test.js`
- Depends on: Task 4 — parten de las mismas referencias.
- Serves: R3

**Interfaces:** 9.6b elige el enjambre por trabajo de coordinación y un delegado por ámbito para encargos independientes; las formas de 10.1 aceptan solo las que el comando real acepta; 10.2 decide la ruta antes del primer cálculo, sin veto.

**Tests (write first):** `tests/swarm-selection.test.js`, `tests/route-gate-forms.test.js` y `tests/early-delegation.test.js`, con las pruebas de presupuesto del arranque.

**Acceptance:** hecho. Revisiones finales: `exp/064-structure` en `6df4eec`, `exp/064-preflight-forms` en `a5b4a22` y `exp/064-guidance` en `9daff43`. `npm run check` completo verde en `6df4eec` (5441 pruebas de Node, las de los dos mods y la validación estricta) y en `9daff43` (5438, mods y validación); en `a5b4a22` lo comprobó quien coordina. `9daff43` solo corrige una prueba de `5f75629`: el texto del arranque de 10.2 es el mismo. Los presupuestos del arranque siguen dentro de sus límites.

### Task 7: Evaluador final del cierre

**Aether:**
- Area: eval-h4
- Owns: `scripts/lead-eval.js`, `scripts/lead-eval/**`, `tests/lead-eval*.test.js`, `docs/contributing.md`
- Depends on: Task 6 — se valida junto a las ramas que va a medir.
- Serves: R6

**Interfaces:** el caso opcional `swarm-two-units` en el piloto, seleccionable por nombre; huella de toda la carpeta del evaluador; denegaciones acumuladas por identificador de uso; veredicto funcional con todas sus comprobaciones; diagnóstico `delegateLog` por fila, solo con conteos.

**Tests (write first):** controles positivos y negativos de los tres casos de enjambre, `compare` y `subset` sobre ellos, el control funcional parcial como `invalid-check`, y el diagnóstico con registros sintéticos (conteos, aislamiento, ausencia, privacidad).

**Acceptance:** hecho. `exp/064-eval-h4` en `b97110b`, huella de suite `74096033a35b`, CLI 2.1.351 y árbol limpio. Pruebas dirigidas en verde y `npm run check` completo verde, comprobado por quien coordina. El plan en seco de cada serie coincidió con el plan fijado, y un solo evaluador y una sola huella sirvieron para todas las referencias y variantes del lote.

### Task 8: Lote de 198 sesiones

**Aether:**
- Area: eval-batch
- Owns: `.aether/eval-dev/2026-12-16-h4-cierre/**`
- Depends on: Task 7 — el evaluador y los planes están fijados.
- Serves: R6, R9

**Interfaces:** una cadena por modelo de 66 sesiones, tres modelos en paralelo con saldos separados, tres bloques con el orden rotado, y un permiso de sesión registrado antes y revocado al terminar.

**Tests (write first):** el plan en seco de cada serie compara suite, revisión, huella de arranque, modelo, esfuerzo y casos con el plan fijado; cada informe se valida (filas completas, ninguna inválida, coste conocido, modelo observado, versión de Claude Code, privacidad).

**Acceptance:** hecho, con un límite de cuota. Fueron 198 intentos y 3 quedaron interrumpidos al llegar el límite: Haiku `workflow` r2 `swarm-two-units`, Sonnet `guidance` r3 `research-382-sessions` y Opus `guidance` r2 `research-sync-cause`. No se repitió ninguna celda iniciada; las 83 sesiones nunca iniciadas se ejecutaron después con las mismas condiciones, y los 23 informes originales quedaron intactos. Límite: esas tres celdas no tienen su repetición válida. El permiso de sesión se revocó al concluir.

### Task 9: Análisis y dictamen del lote

**Aether:**
- Area: eval-verdict
- Owns: `.aether/eval-dev/2026-12-16-h4-dictamen/**`
- Depends on: Task 8 — hacen falta las sesiones.
- Serves: R6, R7

**Interfaces:** informe por modelo, caso y bloque con denominadores, variación entre bloques, coste por acierto y casos en revisión.

**Tests (write first):** las comparaciones solo aceptan pares con el mismo modelo observado, suite, esfuerzo, versión y tope por sesión.

**Acceptance:** dictamen local listo, fuera del control de versiones, en `2026-12-16-h4-comparacion.json` y `2026-12-16-h4-sesiones.csv` bajo `.aether/eval-dev/` de la 063: 195 intentos válidos, 192 en 96 pares (70 de 10.2 y 26 de 9.6b) y 3 sin contraparte. Ni 10.2 ni 9.6b superan R7 en los tres modelos. Las tres celdas sin su repetición válida limitan la evidencia.

### Task 10: Modelo inicial superior (10.3)

**Aether:**
- Area: initial-model
- Owns: `.aether/eval-dev/2026-12-16-h4-modelo-inicial/**`
- Depends on: Task 9 — la atribución sale del dictamen.
- Serves: R5

**Interfaces:** una prueba aparte con la política de delegación fija, que mide la calidad por intento.

**Tests (write first):** el plan en seco no cambia nada salvo el modelo inicial.

**Acceptance:** decisión condicional resuelta sin activarse. El dictamen local no atribuye el fallo al modelo del delegado, así que no procede evaluar otro piso: no se ejecutó ninguna sesión, no se creó el directorio de la prueba y Haiku sigue como inicio de los delegados. No es una prueba de piso realizada. Si más adelante apareciera esa atribución, la prueba se haría aparte, con la política de delegación fija.

### Task 11: Elegir la variante

**Aether:**
- Area: choice
- Owns: `docs/handoff/2026-12-16-eval-orquestacion-dictamen.md`, `tests/close-edit-path.test.js`, `tests/close-early-signals.test.js`, `tests/lead-eval-extra.test.js`
- Depends on: Task 9 — se elige con el dictamen.
- Depends on: Task 10 — con la decisión sobre el modelo inicial.
- Serves: R8

**Interfaces:** una nota con la variante elegida o la decisión de mantener lo vigente, sus pruebas y sus límites.

**Tests (write first):** `tests/docs-facts.test.js` y 15 pruebas de cierre en `tests/close-edit-path.test.js`, `tests/close-early-signals.test.js` y `tests/lead-eval-extra.test.js`.

**Acceptance:** resuelta en el [dictamen](../../docs/handoff/2026-12-16-eval-orquestacion-dictamen.md). Ninguna variante cumple R7 en los tres modelos. El diagnóstico agregado no identifica la causa de los tres fallos funcionales. La guía de delegados explica cómo verificar la integración.

### Task 12: Validar con la reserva

**Aether:**
- Area: reserve
- Owns: `.aether/eval-dev/2026-12-16-reserva/**`
- Depends on: Task 11 — hace falta una candidata elegida.
- Serves: R8, R9

**Interfaces:** una sola apertura de los seis casos reservados para la candidata, comparada con las dos referencias, con los mismos modelos y condiciones.

**Tests (write first):** `npm run check`, la prueba de dormancia y las regresiones de la candidata.

**Acceptance:** no aplicable al cierre del 17 de diciembre. El escenario 3 conserva la política actual y deja cerrada la reserva. Sin política elegida no hay sesiones ni informe de validación con la reserva.

### Task 13: Decisiones e informe de la candidata

**Aether:**
- Area: report
- Owns: `docs/decisions.md`, `docs/index.md`, `docs/handoff/2026-12-16-eval-orquestacion-informe.md`, `tests/docs-032.test.js`, `tests/docs-facts.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js`, `tests/aether-ext-docs.test.js`
- Depends on: Task 12 — registrar la validación si procede o documentar por qué no se abrió la reserva.
- Serves: R8

**Interfaces:** las decisiones adoptadas con su número, y el informe de la candidata con resultados, límites y forma de revertir.

**Tests (write first):** `tests/docs-facts.test.js` y las pruebas que fijan el rango de decisiones (`tests/docs-032.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js`, `tests/aether-ext-docs.test.js`).

**Acceptance:** hecho. Se registró A154, se comprobaron los enlaces y el rango de decisiones y pasó `npm run check`. El [informe de cierre](../../docs/handoff/2026-12-16-eval-orquestacion-informe.md) incluye resultados, límites y reversión. Integrar en `main` o publicar requiere autorización aparte.
