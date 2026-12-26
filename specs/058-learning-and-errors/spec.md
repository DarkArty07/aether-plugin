# Spec 058: política universal de aprendizaje y registro de errores

- **Date:** 2026-12-14
- **Status:** Implementada en 0.51.0. La [066](../066-aprendizaje-por-causa/spec.md) cuenta trabajos independientes y la [073](../073-resume-and-lessons/spec.md) conserva el historial entre anfitriones.
- **Intent:** `specs/058-learning-and-errors/intent.md`

## Criteria

- **C1: Almacén `.agents/lessons.jsonl` y CLI `aether-lessons`.** `lib/lessons.js` + `bin/aether-lessons` implementan `record`, `list`, `match`, `candidates`, `promote`, `retire`, `prune` e `ingest` con IDs deterministas (`les-<8hex>`), deduplicación por alcance + regla normalizada (`hits += 1` y mezcla de `evidence`), estampado de `harness`, y salida JSON por stdout (código 2 con `USAGE` si falta subcomando o argumento inválido).
- **C2: Inyección quirúrgica en delegados y enjambre.** `matchLessons(mainRoot, { paths, max = 5, maxChars = 1500 })` selecciona solo lecciones `active` cuyo scope coincida con las rutas tocadas o `*` (específicas antes que `*`, luego mayor `hits`, luego más reciente), excluyendo `promoted` y `retired`. `delegate-task.begin` (cuando `edits && brief.owns.length > 0`) y `plan-compile.js` / `plan.renderBrief` adjuntan `lessonsSection` solo cuando hay coincidencias.
- **C3: Autocaptura limpia para git en `.aether/lessons-pending.jsonl` e ingesta.** `delegate-task.verdict` (`fix`), `wt-ladder.ladderCommand` (`fix`) y `report.recordFinding` llaman `capturePending`, que excluye `.aether/` antes de escribir `.aether/lessons-pending.jsonl` y nunca falla ni rompe el flujo principal. `ingestPending` incorpora las capturas en `.agents/lessons.jsonl` y borra `.aether/lessons-pending.jsonl`. `tree-map.js` y `tree-clean.js` registran y protegen `lessons-pending.jsonl`.
- **C4: Escalera de promoción, poda y aviso en arranque.** `candidates()` recomienda `'skill'` desde `hits >= 2` y `'agents'` desde `hits >= 3`; `promoteLesson` marca `status: 'promoted'` con destino (`skill|agents|hook`); `pruneLessons` retira lecciones de alcance inexistente (`dead-scope`) y lecciones de 1 solo hit con más de 90 días (`stale`), con soporte `--dry-run`; `session-start.js` añade un aviso compacto al contexto en `startup` únicamente cuando existen candidatas o capturas pendientes.
- **C5: Documentación, pines y verificación.** Se actualizan `SKILL.md` (dentro del límite de 3 partes y `BASE`), `AGENTS.md`, `docs/reference/components.md` (`16` comandos de `bin/`, `lessons.js`), las guías EN/ES (tabla `.aether/` y sección de aprendizaje), `docs/decisions.md` (**A146**), `docs/index.md`, pines de pruebas y `tests/lessons.test.js`, pasando `npm run check` completo.

## Requirements

- **R1 (C1):** `bin/aether-lessons` es ejecutable (`0o755`) y delega en `lib/lessons.js` (`// Family: none.`, sin ciclos ni helpers duplicados ni símbolos muertos).
- **R2 (C1):** `recordLesson` normaliza reglas (minúsculas, sin diacríticos, espacios colapsados) y scopes (rutas POSIX ordenadas y únicas, `['*']` por defecto), incrementando `hits` y reactivando lecciones `retired` si vuelven a ocurrir.
- **R3 (C2):** `matchLessons` respeta el orden (específica antes que wildcard, luego `hits` descendente, luego `lastHitAt` descendente, luego `id` ascendente) y acota por `max` (`5`) y `maxChars` (`1500`).
- **R4 (C2):** Ni `delegate-task.begin` ni `plan.renderBrief` alteran sus prompts cuando no existen lecciones activas aplicables.
- **R5 (C3):** `capturePending` invoca `ensureExcluded` antes de escribir en `.aether/lessons-pending.jsonl` y captura errores internamente sin lanzar excepciones. `ingestPending` limpia el archivo pendiente tras ingerirlo.
- **R6 (C4):** `promoteLesson` valida `--to skill|agents|hook` y `--target <path>`, pasando la lección a `promoted` para sacarla de `matchLessons` y `candidates`. `pruneLessons` distingue `dead-scope` y `stale` (> 90 días con `hits <= 1`).
- **R7 (C4, C5):** `session-start.js` agrega `startupNotice` en `startup` dentro del presupuesto `PART_LIMIT`, se actualiza la documentación con **A146** y `tests/lessons.test.js` prueba C1–C4 end-to-end sin llamadas reales ni salir del árbol temporal.

## Assumptions

- Las rutas específicas en `scope` se evalúan con `plugins/aether/lib/globs.js` (`patternsOverlap` y `matchesAny`). Reversible.
- La promoción a skill o `AGENTS.md` es propuesta/guiada (`candidates` + aviso en arranque) y ejecutada con `aether-lessons promote`, evitando ediciones autónomas sorpresa sobre `AGENTS.md`. Reversible.

## Irreversible actions

None. Todo permanece en la rama `feat/058-learning-and-errors` sin merge a `main`, sin push ni etiquetas.
