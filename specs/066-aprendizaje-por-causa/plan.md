# Plan: Aprender de las causas, no del número de avisos

Spec: `specs/066-aprendizaje-por-causa/spec.md` (C1 a C5, R1 a R23, S1 a S14, A1 a A11). Este plan no repite la spec: cita sus ids.

## Technical context

- Node.js 22, CommonJS, sin dependencias. Las pruebas son `node --test "tests/*.test.js"` sobre repositorios desechables (`tests/helpers.js`: `tempDir`, `makeRepo`). La clasificación es determinista: sin modelos, sin red, sin leer conversaciones (R22).
- Hoy `plugins/aether/lib/lessons.js` (633 líneas) hace todo: el libro `.agents/lessons.jsonl` por worktree, la lista pendiente compartida `.aether/lessons-pending.jsonl` del checkout principal, el renombrado a copia privada `*.work` al ingerir, la inyección por alcance (`matchLessons`), los candidatos y el aviso de arranque. `bin/aether-lessons` solo llama a `lessons.main`.
- Los puntos que capturan hallazgos: `lib/delegate-task.js` (veredicto `fix`, evidencia `task:` y `attempt:`), `lib/wt-ladder.js` (evidencia `run:` y `task:`) y `lib/report.js` (`review:k`, `finding:n`, `fate:`; guarda `--issue` en `findings.json` y hoy no lo pasa). Los puntos que entregan reglas: `lib/delegate-task.js` (anexa `lessonsSection` a `args.prompt`) y `lib/plan-compile.js` con `lib/plan.js` (la sección del brief del enjambre, escrita al compilar). El implementador nativo y el de otro harness empiezan ambos con `worktrees.ensure` (`lib/worktrees.js`; `lane-work.js` `prepareImplementer` lo llama), y ese es el único punto común donde un brief llega a una unidad.
- Los avisos: `lessons.startupNotice` (leído por `lib/session-start.js`) y `lib/continuity-hook.js` (`pendingLessonsNotice`).
- Los módulos de `lib/` se declaran en `docs/reference/components.md` (familia o sueltos) y su cabecera lleva `// Family: <x>.`; los comentarios no citan decisiones `A<n>` que `docs/decisions.md` no tenga (los helpers de `tests/guards-helpers.js` lo comprueban), así que el código cita `spec 066 R<n>`. Reglas del repo en `.specify/plan-rules.json`: un módulo nuevo en `lib/` obliga a tocar `docs/reference/components.md`.
- No hay `.specify/memory/constitution.md`.

## Gate

- Nothing speculative, and nothing for a hypothetical need. Resultado: pasa. Cada pieza nueva sirve a un requisito (tabla de Complexity); sin servicios, sin `gh`, sin migraciones, sin umbrales nuevos (A3).
- No abstraction, option, file or dependency that no requirement asks for. Resultado: pasa con las excepciones de `## Complexity`, cada una pedida por un requisito; no hay dependencias.

## Design

Léase junto con los ids de la spec. «Archivos de casos» son archivos locales de solo agregar, una línea por escritura, junto a la lista pendiente en `<mainRoot>/.aether/` (A7), y se escriben con `fs.appendFileSync` de una línea como `appendPending`: la misma seguridad que la lista (R19).

### D1. Un módulo de casos aparte y la familia `lessons`. Serves: C1, C2, C5

`lib/lessons-cases.js` (nuevo, `// Family: lessons.`) agrupa y guarda el estado de los casos; `lib/lessons-delivery.js` (nuevo, `// Family: lessons.`) guarda las entregas y evalúa las reincidencias; `lib/lessons.js` sigue siendo la orquestadora (cambia su cabecera a `// Family: lessons.`, sale de la lista de sueltos y entra como orquestadora de la fila `lessons | lessons- | ... | lessons.js` de `components.md`). Los módulos nuevos usan `require('./lessons.js')` de forma perezosa dentro de las funciones, para `normalizeRule`, `normalizeScope` y `readEntries` (precedente: `continuity-hook.js` hace lo mismo con `pendingFindings`); `lessons.js` los requiere arriba. Razón: `lessons.js` ya es la mayor parte de la CLI y no debe crecer sin medida.

### D2. Huella de causa y caso (R1, R3, R4). Serves: C1

Interfaces de `lessons-cases.js` (puras salvo las marcadas):

- `causeKey(entry, { roots = [] } = {}) -> string`: sha1 de `scope.join(',') + '\0' + regla normalizada`, ocho hexadecimales. Antes de normalizar, a la regla y a cada alcance se les quita (a) la raíz de cualquier worktree conocido (`roots`: el checkout principal, el worktree del libro y `git worktree list`, más el patrón de worktrees de unidad que define `lib/run.js`) y toda ruta absoluta que empiece en una de ellas, dejando la ruta relativa, y (b) el número de línea y de columna (`:42`, `:42:7`, `line 42`, `#L42`). La ubicación original NO se pierde: sigue en `evidence` y en el dictamen de cada mención, que no se reescribe. Dos defectos distintos con igual archivo, revisión y número de hallazgo tienen reglas distintas, luego claves distintas (R4); la prueba lo fija con un caso sintético.
- `jobOf(evidence) -> string | null`: `run:<id>` en la evidencia da `run:<id>`; si no, `task:<id>` junto con `session:<sid>` da `task:<id>@<sid>`; cualquier otra cosa, incluida una tarea sin sesión ni ejecución, da `null` (trabajo desconocido). Nunca mira `attempt:`, `review:`, `finding:` ni `fate:` (R11). Es la única definición de «trabajo»; los escritores de entregas la reutilizan con `swarmJob(runId)` y `delegateJob(session, task)`.
- `groupCases(findings, events) -> Case[]`: `findings` son los `pendingFindings` (con `issue` interno, ver D4) y `events` las líneas del archivo de casos. Cada caso: `{ id, cause, scope, jobs, findings, mentions }`, exactamente las seis claves de R2; `id` es `cas-` y ocho hexadecimales; `jobs` son los trabajos distintos y conocidos; `findings` los `pen-`; `mentions` una por hallazgo con las claves de `pending` (`at`, `cause`, `evidence`, `harness`, `id`, `rule` íntegra, `scope`), ordenadas por `at` y luego por `id`. El `id` del caso sale de la huella más baja de sus miembros, de modo que la segunda pasada da los mismos ids.
- Decisiones del Lead (R5): eventos `{ at, event: 'merge', keys: [huella…] }` y `{ at, event: 'split', finding: 'pen-…' }`. `merge` une por huella (unión de conjuntos; una mención futura con una de esas huellas entra al caso unido); `split` da al hallazgo un caso propio (`cas-` de su huella más `\0` y su `pen-`). Se aplican en orden del archivo; la última decisión gana. Por eso sobreviven a una segunda pasada.
- `caseState(events, caseId) -> { id, rule, incident, issue }` (R7, R8, R9): pliega los eventos del caso. `rule` es el id de la regla de `kept` o `null`; `incident` es `open` (por defecto), `corrected` o `dismissed`, y solo cambia con `case close`; `issue` es el número del último vínculo por tiempo entre los eventos `link` y el campo `issue` de las menciones. Los vínculos anteriores quedan en el archivo y no se borran.
- Almacén (con efecto en disco): `appendCaseEvent(mainRoot, event)`, `readCaseEvents(mainRoot)` en `.aether/lessons-cases.jsonl`; `parseIssue(text) -> number` acepta un entero positivo o una dirección que acabe en `/issues/<n>`, y no consulta la red (A8).

### D3. Qué cambia en `ingest` y en la CLI (R2, R6, R17, R23). Serves: C1, C2, C5

- `ingest` sin bandera y `ingest --from <archivo>`: `recoverStale` como hoy (da de vuelta copias viejas, no escribe en el libro), agrupan con `groupCases` y imprimen `{ cases: [...] }` o `{ cases: [] }`. `--from` no toca la lista compartida. `pending` y `pendingFindings` no cambian de forma ni de ids `pen-` (R22); solo se añade internamente el campo `issue` a los hallazgos, que `pending` no imprime.
- `ingest --keep <id>... --drop <id>...`: `<id>` es `cas-` o `pen-`. Orden de comprobación: uso (mismo id en las dos banderas; `--from` con bandera) sale 2 como hoy; id desconocido sale 1 nombrándolos, antes de renombrar; luego se resuelve cada `pen-` a su caso y un hallazgo en `--keep` con otro del mismo caso en `--drop`, o un caso en las dos banderas, sale 2 con `USAGE` y sin efecto. Después la lista se renombra a la copia privada, como hoy.
  - `--keep` de un caso: una sola `recordLesson` con la regla íntegra de la mención más antigua, el alcance del caso, la causa, la evidencia unida de todas sus menciones, el `harness` de la más antigua y `jobs` igual a los trabajos distintos del caso (D5); todas las menciones salen de la lista pendiente. Con varios casos, el libro se escribe una sola vez (`recordLessons`, lote de lectura-modificación-escritura) y no una vez por caso.
  - `--drop` de un hallazgo retira ese; de un caso, todos los suyos.
  - Cada hallazgo que sale de la lista (conservado o descartado) se agrega íntegro al archivo reversible antes de dar de vuelta los que quedan (D6); cada caso conservado o descartado agrega un evento `kept` o `dropped` al archivo de casos. El resultado conserva las claves actuales (`ingested`, `created`, `updated`, `dropped`, `remaining`, `lessons`) y añade `cases`. Qué cuenta cada una: `ingested` cuenta casos conservados (una regla por caso, sea cual sea el número de hallazgos que el caso reunía), `created` y `updated` cuentan reglas nuevas y reglas ya existentes que el lote tocó, `dropped` cuenta hallazgos descartados (descartar un caso de nueve cuenta nueve) y `remaining` los hallazgos distintos que quedan en la lista. Si algo falla, la copia se devuelve completa, como hoy.
  - Estos verbos y los ids no tocan `pending`, `list`, `match`, `retire` ni `promote` (R22); `retire` y `promote` no cambian el estado de un caso (R8).
- Subcomando nuevo `case`: `case merge <id>...`, `case split <pen-id>`, `case link <id> --issue <número|URL>`, `case close <id> [--as corrected|dismissed]` (por defecto `corrected`) y `case show <id>`. Solo agregan eventos al archivo de casos; ninguno escribe en el libro, llama a `gh` ni a la red (R5, R7, R8, R9). `case show` imprime `{ case: { id, rule, incident, issue, findings } }`, también para un caso que ya no tiene hallazgos pendientes.
- `restore --id <pen-|les->` (D6). `recurrences` (D7). `USAGE` y `SUBCOMMANDS` y la cabecera de `bin/aether-lessons` nombran los verbos nuevos.
- `record` acepta `--job <id>` y `--case <cas-id>` (D5). `pending`, `list`, `match`, `retire`, `promote` y `prune` conservan su salida.

### D4. Un solo vínculo a issue por caso (R7). Serves: C2

`capturePending` acepta `issue` (entero positivo) y lo escribe en la línea pendiente cuando existe; `report.js` lo pasa desde el `--issue` que ya guarda en `findings.json`. El caso toma como vínculo el último por tiempo entre el `issue` de sus menciones y los eventos `link` del Lead; no hay segundo almacén. Un número nuevo distinto gana, y el anterior queda en las líneas de solo agregar. No se crea, consulta ni duplica ningún issue.

### D5. Identidad de trabajo, `hits` y candidatos (R10, R11, R12). Serves: C3

- Captura: `delegate-task.js` agrega `session:<sid>` a la evidencia del veredicto `fix` usando la sesión real que ya calcula `sessionOf` (la nombrada o la del último lanzamiento de la tarea), y no agrega nada si es `null`. Nada en la importación asigna sesión (nota 3 del mapa: `jobOf` solo lee la evidencia, y la prueba lo comprueba desde la captura real). `wt-ladder.js` ya trae `run:` y `task:`: el trabajo es la ejecución; no cambia salvo su prueba. `report.js` trae `run:`.
- `recordLesson` acepta `jobs: string[]` (opcional). Con trabajos: la entrada guarda `jobs` (los distintos); `hits` suma uno por trabajo nuevo y nada por un trabajo que ya estaba (la evidencia y `updatedAt` se unen igual). Sin trabajos: `hits` suma uno por llamada como hoy y la entrada nunca produce propuesta. Alta con trabajos: `hits = max(1, jobs.length)`. Se mantienen los campos y el orden de inyección (`hits` ordena `matchLessons`), así que una entrada sin identidad se sigue inyectando como antes (R12).
- `candidates` cuenta `jobs.length` conocidos, no `hits`: propone `skill` con al menos dos y `agents` con al menos tres (`SKILL_PROMOTE_HITS`, `AGENTS_PROMOTE_HITS` conservados, A3), solo para entradas activas. La salida es `{ candidates, unidentified }`: `unidentified` lista, sin destino recomendado, las activas con `hits` de al menos dos y menos trabajos conocidos que los necesarios. `startupNotice` cuenta los candidatos y no las entradas sin identidad. Un `ingest --keep` con un solo trabajo deja una regla activa (R10).

### D6. Archivo reversible y trazable (R17). Serves: C5

`lib/lessons-cases.js` también escribe `.aether/lessons-archive.jsonl`: `{ at, event: 'archive', kind: 'finding'|'lesson', id, reason, before }` con el objeto íntegro (las líneas pendientes originales de un hallazgo, la fila entera del libro de una regla), y `{ at, event: 'restore', id }`. Entran: los hallazgos que dejan la lista por `--keep` o `--drop` (razones `kept` y `dropped`), y toda baja de una regla por `retire` o `prune` (razón `retiredReason`: `stale`, `dead-scope`, `duplicate`, `covered`, o la que dé el Lead). `retire` y `prune` conservan su efecto actual (la fila queda con `status: 'retired'`, lo que sus pruebas fijan) y además guardan la fila anterior. Un duplicado confirmado es el que el Lead retira con `retire --reason duplicate`: entra por ese camino. `recordLesson` no archiva nada: una llamada que repite la regla de una fila solo suma su acierto o su trabajo (R10), no es una depuración. `restore --id`: un hallazgo vuelve a la lista con sus líneas originales (sin duplicarlo si su `pen-` ya está); una regla vuelve a su fila anterior exacta en el libro del worktree; en ambos casos se agrega el evento `restore`. Un `restore` sin entrada de ese id sale con código 1.

### D7. Entrega y reincidencia tras la entrega (R13, R14, R15, R16). Serves: C4

- `lessons.js` expone `matchLessonsDetailed(root, opts) -> { selected, omitted }`; `matchLessons` devuelve `selected` y no cambia. `omitted` son las reglas que coinciden y no entraron por el máximo de reglas o de caracteres.
- Archivo de entregas `.aether/lessons-delivery.jsonl` (A11): `{ at, job, task, lesson, state: 'delivered'|'omitted', via: 'delegate'|'swarm' }`. Lo escribe `lessons-delivery.js` con `recordDelivery(mainRoot, lines)`.
- Delegado suelto: en `delegate-task.js`, justo después de agregar la línea `launch` al registro (mismo `time` y sesión), una línea por regla del `lessonsText` realmente anexado a `args.prompt` (`delivered`) y por cada omitida (`omitted`); `job = delegateJob(session, task)`. Si el lanzamiento se rechaza o no hay sesión, no se escribe nada. Los reintentos son lanzamientos nuevos con la misma tarea y sesión; la evaluación toma la primera entrega por `(regla, trabajo, tarea)`, así los reintentos no cambian la señal.
- Unidad del enjambre: al compilar, `plan-compile.js` escribe para cada tarea un manifiesto `<run dir>/lessons/<tarea>.json` con los ids de las reglas del brief y las omitidas, sin contar como entrega (R14: compilar un plan, o una regla solo elegible, no es entrega). `worktrees.ensure(cwd, runId, taskId)` es el punto donde el brief llega al implementador (nativo y de otro harness); al terminar su preparación lee el manifiesto y agrega las líneas `delivered`/`omitted` con `job = swarmJob(runId)`. Sin manifiesto no escribe nada. El mensaje de `implementerPrompt` del `workflow` no se toca (las pruebas del workflow usan agentes simulados y no pasan por `ensure`).
- `recurrences(entregas, menciones, reglas) -> { flagged, omitted, noEvidence }` (pura; la compone `lessons.js` leyendo los archivos): una mención se enlaza con una regla cuando su huella coincide con `causeKey` de la regla o con el evento `rule` que escribe `record --case`; su trabajo es `jobOf(evidence)`. Para cada par (mención, regla): `delivered` si hay una entrega `delivered` de esa regla al mismo trabajo y tarea (si la mención no trae `task:`, a cualquier tarea de ese trabajo) con `at` anterior al `at` de la mención; `omitted` si solo hay entradas `omitted` anteriores; `noEvidence` en cualquier otro caso (sin líneas, entrega posterior a la observación, trabajo desconocido). `flagged` son las reglas con una mención `delivered`: la regla se señala para revisión. `omitted` y `noEvidence` se muestran aparte; solo `delivered` y `omitted` son evaluables (R16).
- `aether-lessons recurrences` imprime `{ recurrences: { flagged, omitted, noEvidence } }`. La instrucción de cierre de `skills/using-aether/SKILL.md` lo corre antes del informe y dice que el silencio no es éxito.

### D8. Avisos por casos (R18). Serves: C5

`startupNotice` cuenta casos pendientes con el mismo texto de hoy en inglés y en español (las expresiones regulares de las pruebas no cambian) y una sola línea; `continuity-hook.js` cuenta casos frescos y guarda en `notifiedPendingLessons` los ids de caso (`cas-`). Los textos de recordatorio de Stop no cambian. `session-start.js` no cambia: su recorte de la línea de lecciones ya existe.

### D9. Concurrencia por worktree (R19). Serves: C5

Los archivos de casos, de entregas y de archivo solo agregan una línea por llamada: una línea que otra sesión agrega durante una depuración o una unión no se pierde. La lista pendiente sigue el renombrado a copia privada. El libro de cada worktree se escribe una vez por `ingest` (lote) y se lee fresco justo antes de escribirlo, sin tocar el de otro worktree; no se añade bloqueo (ver Risks).

### D10. Documentación y cierre (R22). Serves: C1, C3

`USAGE` y la cabecera del bin, las dos guías (`docs/guide/project-files-and-skills.md` y `docs/es/guias/archivos-skills-y-continuidad.md`) con la diferencia entre previsualizar con `ingest` y validar con `--keep` o `record`, `docs/reference/components.md` (fila de `aether-lessons`, la familia `lessons` y sus tres miembros) y `skills/using-aether/SKILL.md` línea 166 (previsualizar, decidir casos, vincular, cerrar, `recurrences`).

### D11. Mapa del árbol y guarda de limpieza. Serves: C5

Los tres archivos nuevos de `.aether/` (`lessons-cases.jsonl`, `lessons-delivery.jsonl`, `lessons-archive.jsonl`) se declaran en `lib/tree-map.js` (entradas de `LAYOUT` y nombres de `LAYOUT_NAMES`, git `never`, duración `permanent`) y entran a la lista `forbidden` de `lib/tree-clean.js` junto a `lessons-pending.jsonl`, de modo que una limpieza nunca borre el archivo reversible, las decisiones del Lead ni el registro de entregas (R17, R19). `tests/project-files-docs.test.js` exige que las dos guías nombren cada entrada de `LAYOUT`, así que las filas de la tabla de disposición de las guías se añaden en la misma tarea que las entradas; el resto de la prosa de las guías es de la tarea de documentación (D10).

### Orden de trabajo

1 `lessons-cases.js`; 2 `lessons-delivery.js`; 3 núcleo de `lessons.js` (casos, `ingest`, `case`, archivo, `restore`, `capturePending(issue)`); 4 trabajos (`record --job --case`, `candidates`, `startupNotice`); 5 `matchLessonsDetailed` y `recurrences`; después, en paralelo, los escritores (`report.js`; `delegate-task.js`; `plan-compile.js` con `worktrees.js`) y `continuity-hook.js`; al final la documentación y la prueba del ciclo completo. Las pruebas existentes de `tests/lessons.test.js` y `tests/session-start.test.js` cambian en el mismo paso que el código que las rompe, y esos dos archivos tienen un solo dueño por oleada.

## Files

| Archivo | Qué y por qué |
| --- | --- |
| `plugins/aether/lib/lessons-cases.js` (nuevo) | D2, D3, D6: huella, trabajo, casos, eventos, vínculo, archivo reversible |
| `plugins/aether/lib/lessons-delivery.js` (nuevo) | D7: archivo de entregas y `recurrences` |
| `plugins/aether/lib/lessons.js` | D3 a D7: `ingest`, `case`, `restore`, `recurrences`, `record --job --case`, `candidates`, `startupNotice`, `capturePending(issue)`, `matchLessonsDetailed`, `retire` y `prune` con archivo; cabecera de familia |
| `plugins/aether/bin/aether-lessons` | cabecera con los verbos nuevos |
| `plugins/aether/lib/report.js` | D4: pasa `issue` a `capturePending` |
| `plugins/aether/lib/delegate-task.js` | D5 y D7: `session:` en la evidencia y líneas de entrega |
| `plugins/aether/lib/plan-compile.js`, `plugins/aether/lib/worktrees.js` | D7: manifiesto al compilar y entrega en `ensure` (`plan.js` no cambia: `renderBrief` ya recibe las reglas) |
| `plugins/aether/lib/continuity-hook.js` | D8: cuenta por casos |
| `plugins/aether/lib/tree-map.js`, `plugins/aether/lib/tree-clean.js` | D11: declaran los tres archivos nuevos de `.aether/` y la limpieza no los borra |
| `plugins/aether/skills/using-aether/SKILL.md` | D10: instrucción de cierre |
| `docs/reference/components.md`, `docs/guide/project-files-and-skills.md`, `docs/es/guias/archivos-skills-y-continuidad.md` | D1, D10 y D11 (filas de la tabla de disposición) |
| `tests/lessons-cases.test.js`, `tests/lessons-delivery.test.js`, `tests/lessons-cycle.test.js` (nuevos) | R1 a R5, R7, R9, R13 a R17, R19, R20 |
| `tests/lessons.test.js`, `tests/session-start.test.js`, `tests/continuity-hook.test.js`, `tests/report.test.js`, `tests/wt-ladder.test.js`, `tests/worktrees-ensure.test.js`, `tests/tree-map.test.js`, `tests/tree-clean.test.js` | cambian las pruebas que enumera R23; el resto debe seguir pasando |

## Verification

Comando: `npm test` (`node --test "tests/*.test.js"`); una sola prueba: `node --test --test-name-pattern="<texto>" tests/lessons-cases.test.js`. Antes de integrar: `npm run check`.

| Criterio | Qué lo prueba |
| --- | --- |
| C1 | `tests/lessons-cases.test.js`: nueve menciones de un trabajo dan un caso con sus nueve fuentes, fechas y dictámenes; otra raíz de worktree y otro número de línea dan el mismo caso y conservan `evidence` original; dos defectos con igual archivo, revisión y número de hallazgo dan dos casos; `case merge` y `case split` sobreviven a una segunda pasada; las seis claves de R2 y `pending` sin cambios |
| C2 | `ingest` sin bandera y `--from` no escriben en el libro ni en la memoria; `case link` no ejecuta ningún proceso ni red (el entorno de la prueba pone un `PATH` sin `gh`); `case close --as corrected` más `--keep` deja la regla activa y la incidencia cerrada; `retire` y `promote` no cambian el estado de un caso |
| C3 | `record --job` suma uno por trabajo distinto; `candidates` con dos y tres trabajos; cuatro intentos y dos revisiones de una tarea cuentan uno; tres tareas de `run:run-a` cuentan uno; sin identidad (tres menciones) sigue activa, se inyecta y aparece en `unidentified`; dos sesiones con la misma tarea son dos trabajos y dos intentos de una sesión uno, comprobado desde la captura real de `aether-delegate verdict`; tarea sin sesión ni ejecución es desconocida |
| C4 | `tests/lessons-delivery.test.js`: delegados y unidades en los tres estados; regla solo elegible o plan solo compilado no cuentan; reintentos no cambian la señal; entrega posterior a la observación no señala y anterior sí; `tests/worktrees-ensure.test.js` para la entrega en `ensure` |
| C5 | `tests/lessons-cycle.test.js` (R20, datos sintéticos): ciclo completo con `restore` y `ingest --drop`; escritura concurrente en `afterRename` durante `--keep`, `--drop` y `case merge`; libro en dos worktrees sin pisarse; una sola línea de arranque que cuenta casos; las pruebas R3 y R4 y las de arranque que no cambian siguen pasando |
| R21 | No es una tarea: el Lead corre en local, sobre una copia aislada de la lista pendiente de 201 entradas (nunca versionada ni leída por el diseño, el examen ni las unidades). `ingest --from <copia>` es solo una previsualización: no escribe libro, así que por sí solo no prueba que ningún caso se promueva. Pasos: (1) `aether-lessons ingest --from <copia>` dos veces y comparar las salidas (la segunda pasada es estable) y que cada caso mantiene sus `findings`; (2) en un repositorio desechable (`git init` en un directorio temporal, nunca el checkout real) sembrado con una copia de esa copia como `.aether/lessons-pending.jsonl`, `ingest --keep` de todos los casos en una sola llamada y luego `candidates`: cada regla del libro debe traer `jobs` igual a los trabajos conocidos de su caso y `candidates` solo puede contener reglas cuyo caso tenga al menos dos trabajos conocidos (un caso con un solo trabajo no aparece); (3) la lista original no cambió (huella antes y después) |

## Assumptions

- P1. Los trabajos son los textos de `jobOf`: `run:<id>` y `task:<id>@<sid>`. Reversible.
- P2. `retire` y `prune` conservan su efecto actual (fila `retired` en el libro) y además guardan la fila previa en el archivo reversible; así las pruebas que fijan `status: 'retired'` y `pruned` pasan y la depuración sigue siendo reversible. Reversible.
- P3. `ingest` sin bandera mantiene `recoverStale`, la única escritura que ya hace sobre la lista, y nada más.
- P4. El «encargo efectivo» de una unidad del enjambre es el brief al que apunta el implementador cuando empieza (`ensure`); el de un delegado, el `args.prompt` con que se lanza.
- P5. Una mención sin `task:` (revisión final del enjambre) se compara con las entregas de cualquier tarea de su ejecución.
- P6. `incident` es `open` hasta `case close`; `ingest --keep` no lo cierra porque regla e incidencia son cosas distintas (R9).
- P7. `case link --issue` acepta un entero o una URL de issue de GitHub; todo lo demás sale con código 2.
- P8. `record --case <cas-id>` enlaza una regla redactada con su caso (evento `rule`) para que su reincidencia se pueda evaluar; sin él, solo cuenta la coincidencia de huella.
- P9. Esta entrega no agrega una decisión numerada a `docs/decisions.md`; la spec no la pide.

## Risks

- `prune` y `retire` no mueven la fila fuera del libro (R17 dice «mueve»); es lo que fijan sus pruebas actuales. Si el dueño quiere el movimiento, se cambia con sus pruebas. Mitigado con P2: nada se pierde y se restaura exacto.
- el supuesto de la spec sobre el trabajo de un delegado depende de que `sessionOf` dé la sesión real; el caso de la tarea sin sesión es trabajo desconocido y no cuenta. La prueba se hace con la captura real de `aether-delegate verdict`, no con una evidencia armada a mano (R11).
- la huella quita raíces y números de línea por heurística (D2). Una paráfrasis o un dictamen que cambie palabras no se agrupa solo: lo une el Lead con `case merge` (A1, A2). Un falso positivo se deshace con `case split`.
- `lessons.js` lee y reescribe el libro entero; otra sesión que escriba el mismo libro del mismo worktree en esa ventana podría perder una fila (existe hoy). Se reduce a una escritura por `ingest`; no se añade bloqueo porque ningún requisito lo pide más allá de R19, y se avisa aquí.
- `skills/using-aether/SKILL.md` se inyecta en partes de 9 800 caracteres (issue 139); el texto nuevo de la línea 166 debe caber y la prueba de partes de `tests/session-start.test.js` lo comprueba.
- la línea de cierre (R22) conserva los textos que fijan `tests/continuity-hook.test.js`; solo cambia el número que cuentan.
- `lib/lessons.js` y los módulos nuevos se requieren en ciclo perezoso (D1); si una prueba carga solo un módulo nuevo, la importación se resuelve en la llamada, no al cargar.
- `lessons.test.js` y `session-start.test.js` los toca más de un paso; el orden de trabajo los serializa, no hay dos dueños en la misma oleada.
- el id `pen-` de un hallazgo se calcula con alcance, regla y `at`: dos capturas con la misma regla, el mismo alcance y el mismo `at` son un solo hallazgo y se conserva la primera evidencia. Las pruebas que capturan hallazgos reales (veredictos `fix` de delegados, ciclo completo) deben usar un reloj que avance en cada llamada y un `at` distinto por captura, o todas colapsarían en una; los briefs de esas tareas lo dicen.
- si la entrega por `ensure` se llama sin manifiesto (corridas compiladas antes de este cambio), el estado es «sin evidencia», nunca «entregada».

## Complexity

| Violation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Dos módulos nuevos de `lib/` (`lessons-cases.js`, `lessons-delivery.js`) y la familia `lessons` en `components.md` | R1 a R5, R7 a R9, R17 (casos, decisiones, archivo) y R13 a R16 (entregas) | meterlo todo en `lessons.js` lo llevaría a más de mil líneas con tres responsabilidades más |
| Subcomando `case` (`merge`, `split`, `link`, `close`, `show`) | R5 (unir y separar), R7 (vincular), R8 y R9 (cerrar la incidencia aparte de la regla) | sin comando el Lead no tiene cómo guardar sus decisiones; editar archivos a mano rompe la seguridad de solo agregar (R19) |
| Verbo `restore` y archivo `lessons-archive.jsonl` | R17 (reversible y trazable, incluido `ingest --drop`) y R20 (la restauración se prueba) | un borrado, o un archivo sin verbo de vuelta, no es reversible |
| Verbo `recurrences` y archivo `lessons-delivery.jsonl` con manifiesto por tarea al compilar | R13 a R16 y A11: sin registro solo existiría «sin evidencia» | recalcular la entrega al leer con el libro de ese momento puede diferir del brief que se compiló y se entregó |
| `record --job` y `record --case` | R10 (un acierto por trabajo distinto) y R15/R16 (enlazar la regla redactada por el Lead con su caso) | contar por llamada incumple R10; sin `--case` una regla reescrita nunca podría señalarse |
