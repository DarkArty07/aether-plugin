# Lectura de Artificial Analysis para la propuesta 069

[Diseño](design.md) · [Ensayo y criterios de aceptación](plan.md) · 21 de diciembre de 2026, hora de Ciudad de México

## De la gráfica al catálogo

La captura compartida muestra 30 de 826 modelos y etiqueta varias versiones por su esfuerzo más alto. La línea punteada es una referencia para comparar costo y calidad. No describe las suscripciones del usuario. En Aether importan los esfuerzos intermedios y, para una misma familia, el harness que realmente la ofrece.

Se reutilizaron 53 páginas de modelos de la misma lectura del día 21. Se verificaron los 53 bloques contra el identificador de su propia página y el resultado del [lector de Aether](../../scripts/aa-pages.js). En 52 se pudo comprobar que la suma de los nueve costos ponderados coincidía con el total a menos de 0.000001 USD. Spark 1.3 carecía de índice general y costo total. El número de páginas y el de pares difieren porque la captura incluye versiones anteriores y el catálogo contiene estimaciones y alias.

Para la simulación se tomó [la tabla de 1.0.0](../../plugins/aether/config/pairs.json) y se sustituyeron únicamente las versiones nativas de Sonnet y Opus por 5.6 en memoria. Se usaron las mediciones del mismo corte para toda la comparación. Las filas de Claude en agy permanecieron en 5.5. Se omitieron las cuatro estimaciones de Spark, Spark `max` por falta de cifras y Wonder Full `high` por tomar una referencia indirecta. Es una restricción de este estudio. No se revocan excepciones del dueño.

| Harness | Pares del catálogo | Índice general y costo | Progress Index | Índice de agentes y costo |
|---|---:|---:|---:|---:|
| Claude Code | 15 | 15 | 15 | 11 |
| Codex | 15 | 15 | 15 | 7 |
| Antigravity CLI (agy) | 14 | 14 | 14 | 4 |
| Grok Build | 3 | 3 | 3 | 1 |
| Muse Code | 7 | 1 | 2 | 2 |
| **Total** | **54** | **48** | **49** | **25** |

Los totales incluyen el alias de catálogo `muse-wonder-1.0` → `muse-wonder`. Sin esa correspondencia habría 24 coincidencias de agente. Cursor sigue sin pares. De los 25, 24 tienen también el índice general y costo. El adicional es Spark `max`. Combinar las columnas por disponibilidad daría 49 filas, pero las dos escalas miden trabajos diferentes.

**Recomendación para la primera versión.** Mantener en producción los dos campos que exige A127, el índice general y su costo por tarea. Usar el Progress Index para detectar cambios de escala y el índice de agentes para investigar discrepancias. Ninguna de estas cifras estima la probabilidad de aprobar una tarea de Aether. En concreto, Hydrogen `medium` y Terra `low` carecen de medición de agente aplicable en este corte y quedarían excluidos si fuera obligatoria.

## Qué se puede usar directamente

### Una escala común para elegir hoy

El [Intelligence Index v5.1](https://artificialanalysis.ai/methodology/intelligence-benchmarking) dedica un cuarto del peso a cada área de trabajo intelectual, programación, ciencia y conocimiento general. El [costo por tarea](https://artificialanalysis.ai/evaluations/artificial-analysis-intelligence-index) usa los pesos de las evaluaciones, los precios por tipo de token y la caché. No mide el costo de una tarea aprobada por Aether ni el saldo de un plan.

El [cambio del 18 de diciembre](https://artificialanalysis.ai/articles/artificial-analysis-intelligence-index-v5-1) sustituyó una evaluación de física y actualizó dos de trabajo intelectual. AA informó una caída media cercana a tres puntos. Una versión nueva del índice puede mover tanto los escalones como los precios de referencia aunque el modelo conserve su nombre. La tabla de 1.0.0 mezcla comprobaciones del 1 y del 18 de diciembre. No se calcularon diferencias de capacidad mezclando esas fechas.

**Ejemplo de costo.** En el corte guardado, [Haiku 5.5](https://artificialanalysis.ai/models/claude-haiku-5-5) `high` costó 0.836 USD por tarea del índice. Aproximadamente el 55 % de ese total correspondió a las dos evaluaciones de ciencia. Las lecturas y escrituras de caché representaron el 76 % del total. Son dos desgloses del mismo gasto, sus porcentajes se solapan. La composición del costo actual no basta para atribuirle una causa al cambio desde noviembre.

### Una escala para revisar cambios históricos

El [Progress Index v1](https://artificialanalysis.ai/evaluations/artificial-analysis-progress-index) estima capacidad general y dificultad a partir de evaluaciones compartidas, incluidas algunas retiradas. [La metodología](https://artificialanalysis.ai/methodology/progress-index) estima cada esfuerzo por separado. La vista por lanzamiento resume el mejor esfuerzo. Se encontró `progressIndex` en las 53 páginas, incluso en Spark, y Aether todavía no lo extrae.

Como control de mantenimiento, permite preguntar si el orden de dos versiones cambia al medirlas sobre una escala histórica. Por ejemplo, Sol `max` sube por encima de Sonnet `high` en esta escala (354.6 frente a 352.6), aunque en el índice general obtiene 53.8 frente a 54.2. Un cambio de orden exige revisar la comparación. Dos puntos de una escala no representan dos de la otra. AA recomienda el índice general para la selección actual. Su estimación IRT tampoco asigna una dificultad a una tarea privada de Aether.

### Evidencia específica de programación

El [Coding Agent Index v2.1](https://artificialanalysis.ai/methodology/coding-agents-benchmarking/) da el mismo peso a cambios en repositorios, trabajo en terminal y preguntas sobre código. Promedia tres ejecuciones por tarea. El precio es de API y el tiempo mide la actividad del agente. Las filas corresponden a variantes de agente, modelo y esfuerzo. La versión del CLI, los permisos y el entorno del usuario pueden diferir.

| Variante observada | Puntos de agente | USD por tarea de agente | Qué cambia con respecto a mirar solo el modelo |
|---|---:|---:|---|
| Claude Code · Sonnet 5.6 `medium` | 50 | 0.66 | Referencia económica para implementación |
| Codex · GPT-6.2 Sol `xhigh` | 50 | 0.90 | Comparte la puntuación redondeada de Sonnet `medium` |
| Codex · GPT-6.2 Sol `max` | 49 | 1.22 | En este corte, subir desde `xhigh` cuesta más sin mejorar el resultado observado |
| Antigravity CLI · Gemini 4 Neon `xhigh` | 59 | 6.86 | Mayor resultado de preguntas sobre código que Opus `high` |
| Claude Code · Opus 5.6 `high` | 59 | 2.06 | Mayor resultado de cambios en repositorios que Neon `xhigh` |

Fuentes del cruce consultadas el 21 de diciembre, [Claude Code y Codex](https://artificialanalysis.ai/agents/coding-agents/comparisons/claude-code-vs-codex/), [Antigravity CLI y Codex](https://artificialanalysis.ai/agents/coding-agents/comparisons/antigravity-cli-vs-codex) y [Grok Build y Muse Code](https://artificialanalysis.ai/agents/coding-agents/comparisons/grok-build-vs-muse-code). Se contó Haiku solo en `max`, Sol en cinco esfuerzos, Terra y Luna solo en `max`, Neon e Hydrogen en `high` y `xhigh`, Grok en `xhigh`, Spark y Wonder en `max`. Los diez pares nativos de Sonnet y Opus 5.6 están cubiertos. Wonder Full `max` carece de costo y no coincide con el esfuerzo configurado. Una diferencia de un punto redondeado no prueba una ventaja estadística.

Neon `xhigh` y Opus 5.6 `high` coinciden en 59 puntos redondeados del índice de agentes. En el índice general tienen 59.1 y 61.2 respectivamente. Merece contrastarlos en tareas comunes, pero el empate redondeado no acredita que Neon pueda supervisar a Opus.

**La oportunidad de la captura.** [Muse Ember 1.1](https://artificialanalysis.ai/models/muse-ember-1-1) `max` figura con 37 puntos y unos 0.09 USD por tarea general. En el [comparador de Muse Code](https://artificialanalysis.ai/agents/coding-agents/comparisons/grok-build-vs-muse-code) tiene 46 puntos y unos 0.077 USD por tarea de agente. Merece comprobar su disponibilidad antes de añadir otra capa de selección. Quedó fuera de las simulaciones porque falta en el catálogo de Aether. Su presencia en AA no verifica el acceso de una cuenta.

## Una prueba del costo de programar

Las páginas guardadas tienen `frontiercode20` y `terminalBench41` para los 53 modelos con esfuerzo. El lector actual busca la versión 4.0 de Terminal-Bench, ausente en las diez páginas 5.6. Por eso un dato ausente del lector no implica que AA haya dejado de evaluar el modelo. También hay un desglose de costo por evaluación en `intelligenceIndexCostPerTask.evaluations` para las 52 páginas completas.

Como comprobación exploratoria, se aisló el 25 % de programación de la [metodología v5.1](https://artificialanalysis.ai/articles/artificial-analysis-intelligence-index-v5-1). La fracción de FrontierCode pesa 15 % del índice y la de Terminal-Bench 10 %. Reescalamos sus dos resultados a 100 y su costo a una tarea de esa mezcla.

```text
puntos de programación = 60 × frontiercode20 + 40 × terminalBench41
USD por tarea de esa mezcla = (aporte ponderado de FrontierCode + aporte ponderado de Terminal-Bench) / 0.25
```

Cada aporte se toma de `weightedCostPerTask` con los identificadores `frontiercode-2-0` y `terminalbench-4-1`. Los dos ya llevan el peso aplicado. Se usó la precisión original antes de redondear. Es un cálculo de este estudio, distinto del Coding Agent Index de tres evaluaciones.

| Modelo y esfuerzo | Puntos generales | USD generales | Puntos de programación derivados | USD de programación derivados |
|---|---:|---:|---:|---:|
| Haiku 5.5 `high` | 26.3 | 0.836 | 23.0 | 0.890 |
| Sonnet 5.6 `medium` | 49.1 | 0.741 | 49.8 | 0.767 |
| Sonnet 5.6 `high` | 54.2 | 1.425 | 54.3 | 1.390 |
| Opus 5.6 `low` | 58.7 | 1.443 | 58.5 | 1.347 |
| Opus 5.6 `medium` | 58.9 | 1.622 | 58.2 | 1.452 |

Sonnet `medium` mantiene la ventaja sobre Haiku `high` en los dos cortes. Entre Sonnet `high` y Opus `low` se invierte el orden de costo. Por eso conviene presentar este contraste durante el mantenimiento. Hacerlo obligatorio implicaría reabrir A127 y depender de dos evaluaciones que cambian de versión. No hay prueba de que el cambio reduzca correcciones en Aether.

## Fuentes y datos para repetir el ensayo

Cada celda contiene inteligencia v5.1 / USD ponderados por tarea del índice. Los enlaces llevan a la familia. Se usó el registro del esfuerzo correspondiente, con una décima en inteligencia y tres decimales en dólares. Un guion indica que ese par quedó fuera de la muestra. Los costos publicados pueden moverse aun dentro de una versión. Estos son los del corte local del 21 de diciembre, sin sustituirlos con los de artículos de lanzamiento.

| Identificador de Aether y página AA | low | medium | high | xhigh | max |
|---|---:|---:|---:|---:|---:|
| [claude/haiku](https://artificialanalysis.ai/models/claude-haiku-5-5) | 17.2 / 0.184 | 22.1 / 0.463 | 26.3 / 0.836 | 31.2 / 1.329 | 34.1 / 2.281 |
| [claude/sonnet](https://artificialanalysis.ai/models/claude-sonnet-5-6) | 45.9 / 0.556 | 49.1 / 0.741 | 54.2 / 1.425 | 57.4 / 2.829 | 59.1 / 7.886 |
| [claude/opus](https://artificialanalysis.ai/models/claude-opus-5-6) | 58.7 / 1.443 | 58.9 / 1.622 | 61.2 / 2.198 | 62.0 / 3.477 | 64.8 / 11.558 |
| [agy/gemini-4-neon](https://artificialanalysis.ai/models/gemini-4-neon) | 38.8 / 1.016 | 50.5 / 2.179 | 56.8 / 4.389 | 59.1 / 7.521 | — |
| [agy/gemini-4-hydrogen](https://artificialanalysis.ai/models/gemini-4-hydrogen) | 22.0 / 0.410 | 36.0 / 0.903 | 46.8 / 2.165 | 49.9 / 3.606 | — |
| [grok/grok-4.7](https://artificialanalysis.ai/models/grok-4-7) | 27.8 / 4.276 | — | 33.3 / 11.312 | 34.0 / 14.886 | — |
| [agy/claude-sonnet-5-5](https://artificialanalysis.ai/models/claude-sonnet-5-5) | 23.1 / 0.628 | 27.9 / 0.941 | 37.7 / 1.980 | — | — |
| [agy/claude-opus-5-5](https://artificialanalysis.ai/models/claude-opus-5-5) | 31.8 / 1.164 | 44.7 / 2.912 | 47.6 / 4.167 | — | — |
| [muse/muse-wonder-1.0](https://artificialanalysis.ai/models/muse-wonder) | — | — | — | — | 39.9 / 7.826 |
| [codex/gpt-6.2-sol](https://artificialanalysis.ai/models/gpt-6-2-sol) | 35.9 / 0.220 | 47.9 / 0.474 | 51.1 / 0.648 | 51.8 / 0.733 | 53.8 / 1.142 |
| [codex/gpt-6.1-terra](https://artificialanalysis.ai/models/gpt-6-1-terra) | 25.0 / 0.078 | 33.7 / 0.204 | 37.9 / 0.312 | 41.1 / 0.459 | 47.0 / 1.082 |
| [codex/gpt-6-luna](https://artificialanalysis.ai/models/gpt-6-luna) | 8.9 / 0.005 | 16.3 / 0.052 | 18.8 / 0.106 | 20.6 / 0.160 | 24.4 / 0.270 |

Cada punto de la [gráfica](pareto.svg) está en la tabla. La comparación global elimina un par si otro cuesta igual o menos y alcanza igual o más inteligencia, con al menos una mejora estricta. Quedan 6 pares de Claude y 11 de Codex. Al limitar la comparación a cada `harness + group` quedan 10 de Claude, 11 de Codex, 14 de agy (4 Neon, 4 Hydrogen, 6 Claude), 3 de Grok y 1 de Muse. Es una frontera matemática previa a aplicar el filtro de un trabajo. En particular, **39 no es el número de candidatos del primer paso**.

El selector de 1.0.0 aplica además la tolerancia de un punto al comparar rivales de una cuota, después de filtrar por rol y mínimo. En la prueba de implementación, sin piso efectivo, conserva 27 externos. Las pruebas por nivel usan esta función real y dejan la rama intacta.

![La frontera global retiene 17 pares y las fronteras por grupo retienen 39.](pareto.svg)

### Comparación de las políticas con el mismo catálogo

En las cuatro filas se comparan pares elegibles para `implementer` antes de una falla concreta, con la misma disponibilidad y la misma tolerancia. Las excepciones del dueño sin cifras directas aplicables permanecen fuera de este ejercicio. Los cinco nombres guardados se leen de `ladder.json` y se puntúan con el mismo corte de 5.6. Esto aísla el efecto de conservar la estructura. No se mezclan con los resultados de 5.5 de diciembre.

| Ensayo | Objetivos de AA | Codex, agy, Grok, Muse en el primer nivel | Opciones por nivel |
|---|---|---|---|
| Mantener nombres | 26.3, 31.2, 54.2, 61.2, 62 | 7, 12, 2, 1 | 22, 20, 3, 0, 0 |
| Recalcular la ley | 54.2, 61.2 | 1, 2, 0, 0 | 3, 0 |
| Admitir `medium` | 22.1, 49.1, 54.2, 58.9, 61.2 | 8, 14, 2, 1 | 25, 6, 3, 1, 0 |
| Niveles independientes | 26, 36, 46, 54, 61 | 8, 12, 2, 1 | 23, 17, 9, 3, 0 |

- **Sin Haiku.** La ley original sigue en 3 y 0. La variante con `medium` empieza en Sonnet 5.6 `medium` y pasa a 6, 3, 1 y 0. Los cinco objetivos independientes devuelven los mismos candidatos en el mismo orden con y sin Haiku. Se compararon los 16 subconjuntos de cuatro harnesses en los cinco niveles, 80 comparaciones, incluida la situación sin ninguno. Cada harness habilitado tiene todos sus grupos abiertos. Esto aísla la elegibilidad externa. Falta verificar la posibilidad de ejecutar y supervisar el respaldo nativo.
- **Disponibilidad parcial.** De las 15 combinaciones no vacías de harnesses, 12 tienen al menos una opción inicial al recalcular la ley y 15 con niveles independientes. Las tres adicionales son Grok, Muse y ambos juntos. Las combinaciones no tienen por qué ser igual de probables.
- **Límite por rol.** La preselección de delegados de [router-pick.js](../../plugins/aether/lib/router-pick.js) filtra por `reviewer`. En ese filtro hay 3 opciones iniciales con la ley recalculada y 12 con el objetivo de 26. La edición en [lane-delegate.js](../../plugins/aether/lib/lane-delegate.js) vuelve a elegir con `implementer`. Los 23 no se pueden atribuir a todas las llamadas del Lead. Tampoco implican que el supervisor o el revisor esté disponible.
- **Costo del ejemplo.** Solo Codex, renovación empatada, sin exclusiones previas. Tras cada rechazo de calidad se simula el salto de dos puntos con el autor real, sin otros cambios de cuota. La suma incluye una tarea promedio de AA por intento y ninguna llamada de revisión. Los tres primeros costos son 0.078, 0.220 y 0.474 USD. El cuarto añade 1.142 USD.

### Reproducción sin red

Ejecutar desde la raíz del worktree en Node.js 22. El ejemplo toma las cifras de la tabla anterior y reutiliza las funciones del plugin. Para inyectar una exigencia independiente en la interfaz actual se añade una referencia nativa ficticia solo durante la llamada en memoria. Nunca se ejecuta un modelo. Las cuentas corresponden al catálogo y a las reglas de la base `3ebe1c8`.

```sh
node <<'JS'
const fs = require('node:fs')
const { pairs: catalog } = require('./plugins/aether/config/pairs.json')
const { law, rungs } = require('./plugins/aether/config/ladder.json')
const lanes = require('./plugins/aether/config/lanes.json')
const { ladderFrom } = require('./plugins/aether/lib/pareto.js')
const { choose } = require('./plugins/aether/lib/superdelegation.js')
const md = fs.readFileSync('specs/069-escalera-aa/research.md', 'utf8')
const pairs = []
for (const line of md.split('\n').filter(s => s.startsWith('| [') && s.includes('](https://artificialanalysis.ai/models/'))) {
  const key = line.split('[')[1].split(']')[0]
  const cells = line.split('|').slice(2, 7).map(s => s.trim())
  for (const [i, effort] of ['low','medium','high','xhigh','max'].entries()) {
    if (cells[i] === '—') continue
    const [intelligence, costPerTaskUsd] = cells[i].split(' / ').map(Number)
    const base = catalog.find(p => p.id === key + '@' + effort)
    if (!base || !Number.isFinite(intelligence + costPerTaskUsd)) throw Error(key)
    pairs.push({ ...base, intelligence, costPerTaskUsd })
  }
}
const frontier = group => pairs.filter(p => !pairs.some(q =>
  group(p) === group(q) && q.intelligence >= p.intelligence && q.costPerTaskUsd <= p.costPerTaskUsd &&
  (q.intelligence > p.intelligence || q.costPerTaskUsd < p.costPerTaskUsd)))
console.log(pairs.length, frontier(() => 0).length, frontier(p => p.harness + '/' + p.group).length)
const harnesses = Object.fromEntries(Object.keys(lanes.harnesses).map(h => [h, {installed:true, groups:{}}]))
const assert = require('node:assert/strict')
const names = ['codex', 'agy', 'grok', 'muse']
function candidates(intelligence, data = pairs, enabled = names, role = 'implementer') {
  const ref = {id:'claude/lab@high', harness:'claude', model:'lab', effort:'high', family:'lab', intelligence}
  const views = Object.fromEntries(enabled.map(h => [h, harnesses[h]]))
  return choose({pairs:[...data,ref], reference:ref, harnesses:views, role, lanes})
    .candidates.filter(c => c.why === null)
}
const levels = (data, policy) => ladderFrom(data, policy).map(r => r.intelligence)
const sameNames = rungs.map(r => pairs.find(p => p.id === 'claude/'+r.model+'@'+r.effort).intelligence)
const medium = {...law, candidateEfforts:['medium','high','xhigh']}
const independent = [26,36,46,54,61]
const without = pairs.filter(p => p.harness !== 'claude' || p.model !== 'haiku')
for (const data of [pairs, without]) {
  const policies = [levels(data,law), levels(data,medium), independent]
  if (data === pairs) policies.unshift(sameNames)
  for (const goals of policies) {
    const first = candidates(goals[0],data)
    console.log(goals, names.map(h => first.filter(p => p.harness === h).length),
      goals.map(t => candidates(t,data).length))
  }
}
for (const d of [-1,0,1]) console.log('sensibilidad',d,independent.map(t=>candidates(t+d).length))
let checks = 0, before = 0, after = 0
const first = levels(pairs,law)[0]
for (let mask=0; mask<16; mask++) {
  const enabled = names.filter((h,i) => mask & (1 << i))
  for (const t of independent) {
    assert.deepEqual(candidates(t,pairs,enabled),candidates(t,without,enabled))
    checks++
  }
  if (candidates(first,pairs,enabled).length) before++
  if (candidates(independent[0],pairs,enabled).length) after++
}
console.log(checks, before, after, [first,26].map(t => candidates(t,pairs,names,'reviewer').length))
for (const h of ['codex','agy']) {
  let minimum = 0, total = 0
  for (const target of independent) {
    const floor = Math.max(target - 1, minimum)
    const pick = candidates(floor+1,pairs,[h])[0]
    if (!pick) break
    total += pick.costPerTaskUsd
    console.log(h, floor, pick.id, total.toFixed(3))
    minimum = Math.round((pick.intelligence+law.minJumpPoints)*10)/10
  }
}
console.log(candidates(0).length, candidates(61.2,pairs,names,'supervisor').length)
JS
```

Se esperan 48, 17 y 39, las cuatro filas de la comparación, las tres políticas recalculables sin Haiku, la sensibilidad de los cinco niveles a un punto de diferencia, 80 comprobaciones, 12 y 15 escenarios cubiertos y 3 y 12 candidatos en el filtro de `reviewer`. Siguen las dos rutas de ejemplo y al final 27 y 0. El `+1` del ejemplo compensa la tolerancia que el selector vigente aplica internamente. En el producto se propone pasar el mínimo ya calculado. Para comprobar independencia del supervisor se necesitan las familias reales de 5.6.

## Otras opciones de AA

El [Data Playground de AA Pro](https://artificialanalysis.ai/features) permite combinar evaluaciones, asignarles pesos y exportar datos. Solo puntúa modelos con resultados en todos los componentes elegidos. Es útil para explorar combinaciones a mano si ya se tiene acceso. [Optima](https://artificialanalysis.ai/optima) permite diseñar pruebas propias y cobra por ejecución y evaluación. En esta investigación se usaron las páginas públicas y la captura local, sin contratar servicios, importar trazas ni ejecutar pruebas pagadas.

Se mantiene la actualización a petición del dueño. La discusión sobre distribución de datos y consultas automatizadas sigue en la [referencia del proyecto](../../docs/reference/artificial-analysis.md#what-the-terms-of-use-allow) y en los [términos de AA](https://artificialanalysis.ai/terms-of-use). La propuesta evita añadir descargas automáticas al plugin.
