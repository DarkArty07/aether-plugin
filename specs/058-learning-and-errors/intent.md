# Tarjeta de intención: 058, política universal de aprendizaje y registro de errores

## Palabras del dueño

- «La nueva version de aether plugin deberia incluir este estandar universal. y agrego uno. La politica de aprendizaje y errores. Actualmente hay algoa si en todo el repo que le enseñe al agente a manejar errores para no volverlos a cometer?» (2026-12-13)
- «Apruebo lo que me recomiendas adelante procede a trabajar de manera autónoma» (2026-12-13, sobre la propuesta Opción A: `058-learning-and-errors` sobre `057`)

## Lo que el dueño confirmó

Hasta hoy Aether detecta errores repetidos de forma efímera por similitud de hallazgos o guarda datos internos de métricas y fricciones, pero ningún mecanismo convierte los errores reales, fallos de revisión y veredictos de corrección en **reglas concretas, versionadas en el proyecto y reutilizables entre harnesses**. Para cerrar ese hueco sin inflar el arranque ni duplicar lógica:

1. **Registro estructurado agnóstico de harness (`.agents/lessons.jsonl`) y CLI (`aether-lessons`).** Un archivo JSONL en `.agents/lessons.jsonl` (versionable con el proyecto, legible por Claude Code, `aether-ext`, Agy CLI y Codex) administrado por `plugins/aether/lib/lessons.js` y `plugins/aether/bin/aether-lessons` (`record`, `list`, `match`, `candidates`, `promote`, `retire`, `prune`, `ingest`). Deduplica reglas equivalentes sumando `hits` y acumulando evidencia.
2. **Inyección quirúrgica (cero bloat).** En lugar de cargar todas las lecciones en el arranque, las lecciones activas que coinciden con las rutas tocadas (o alcance `*`) se inyectan de forma acotada (`MAX_INJECT = 5`, `MAX_INJECT_CHARS = 1500`) solo al compilar briefs de swarm (`plan-compile.js` / `plan.js`) y al lanzar delegados que editan (`delegate-task.js`).
3. **Captura automática limpia para git.** Cuando un delegado recibe veredicto `fix` (`delegate-task.js`), un unit worktree recibe `fix` en el ladder (`wt-ladder.js`) o una revisión final resuelve un hallazgo (`report.js`), el hallazgo se captura automáticamente en `.aether/lessons-pending.jsonl` (siempre excluido de git) para revisarse e ingerirse con `aether-lessons ingest`.
4. **Escalera de promoción y poda automática.** Las lecciones recurrentes sugieren promoción (`hits >= 2` hacia skill en `.agents/skills/`, `hits >= 3` hacia regla permanente en `AGENTS.md` o guard). Las lecciones obsoletas (`hits <= 1` > 90 días) o de alcance muerto (`dead-scope`) se retiran con `aether-lessons prune`, y `session-start.js` emite a lo sumo un aviso compacto cuando hay candidatas o capturas pendientes.

## Criterios (qué y por qué)

- **C1.** `.agents/lessons.jsonl` y `plugins/aether/bin/aether-lessons` (`lib/lessons.js`) registran, deduplican por regla normalizada + scope, listan, filtran, retiran y promueven lecciones de manera determinista y agnóstica de harness.
- **C2.** `delegate-task.begin` (tareas de edición) y `plan-compile.js` / `plan.renderBrief` inyectan de forma quirúrgica únicamente las lecciones activas relevantes al alcance (`Owns` / `*`), acotadas en cantidad y caracteres, sin modificar prompts cuando no existen lecciones.
- **C3.** `delegate-task.verdict` (`fix`), `wt-ladder.ladderCommand` (`fix`) y `report.recordFinding` capturan hallazgos automáticamente en `.aether/lessons-pending.jsonl` sin ensuciar `git status`, `aether-lessons ingest` las incorpora en `.agents/lessons.jsonl`, y `tree-map.js` / `tree-clean.js` protegen el archivo.
- **C4.** `aether-lessons candidates` identifica candidatas (`skill` con `hits >= 2`, `agents` con `hits >= 3`), `promote` las marca `promoted`, `prune` retira lecciones obsoletas (`> 90` días con `hits <= 1`) y `dead-scope`, y `session-start` avisa en una línea solo cuando hay candidatas o capturas pendientes.
- **C5.** Docs (`AGENTS.md`, `docs/reference/components.md`, guías EN/ES, `docs/decisions.md` **A146**, `docs/index.md`), bootstrap (`SKILL.md`), pins, `tests/lessons.test.js` y `npm run check` pasan completo con código 0.

## Qué queda fuera

- Promoción automática sin intervención del Lead/dueño que modifique `AGENTS.md` o cree skills sin revisión.
- Envío de lecciones a servidores externos.
- Fusión a `main`, `push`, cambio de versión o etiquetas.
