# Tarjeta de intención: 057, estándar universal de estado multi-harness

## Palabras del dueño

- «Sería hacer cambios a aether plugin no? cual seria el mejor estandar para que cuando use un harness se comprata la invormacion. Es decir que de lo mismo usar el harness de agy o el de claude, o en un futuro codex. Como podriamos hacerlos para sacar los mejor de cada cosas. En este caso seria un cambio para aetherplugin» (2026-12-13)
- «Apruebo lo que me recomiendas adelante procede a trabajar de manera autónoma» (2026-12-13, sobre la propuesta Opción A: primero `057-harness-agnostic-state`, luego `058-learning-and-errors`)

## Lo que el dueño confirmó

Aether hoy funciona como plugin de Claude Code (`.claude/` y `~/.claude/plugins/data/aether-*/`), lo que ata la continuidad, el estado de usuario, la verificación de voz/planes y las reglas de proyecto a rutas y formatos exclusivos de Claude Code. Para poder usar el mismo repositorio indistintamente desde Claude Code (`aether:lead`), `aether-ext`, el futuro `aether-agy` (Antigravity CLI) o Codex sin perder contexto ni duplicar aprobaciones:

1. **Continuidad por proyecto compartida en el repo (git-ignored).** Mover las notas de continuidad desde el directorio privado de memoria de Claude (`~/.claude/projects/<slug>/memory/continuity/`) hacia `.aether/continuity/` dentro de `mainRoot`, con exclusión automática en `.git/info/exclude`, lectura combinada con el directorio legacy de Claude durante la transición, detección genérica del proceso padre (`claude`, `agy`/`antigravity`, `codex`) y comando `--resume` adaptado al harness de cada nota.
2. **Estado compartido a nivel de usuario en `~/.aether/`.** Desacoplar los datos transversales del usuario (`runs.jsonl`, `skills/trusted.json`, `exams/`, caché/marcas de cuotas cuando se usa el directorio por defecto) hacia `~/.aether/` (respetando `AETHER_SHARED_DIR` y `AETHER_DATA_DIR` para aislamiento de pruebas), con migración perezosa (escritura nueva en `~/.aether/` y lectura combinada desde `~/.aether/` + `installDirs(dataDir)` sin mover archivos en `SessionStart`).
3. **Transcripción y aprobación de planes multi-harness.** Extender `lib/voice.js` para detectar y leer conversaciones de Claude JSONL, Agy CLI (`brain/<sessionId>/.system_generated/logs/transcript.jsonl`, registros `USER_EXPLICIT`/`USER_INPUT` con `<USER_REQUEST>`), y Codex (`sessions/**/rollout-*.jsonl`), y extender `lib/autonomy.js` para reconocer aprobaciones de plan en formato Agy (`exit_plan_mode` seguido de `Plan mode is off.`), estampando `harness` en corridas y concesiones.
4. **Orden de archivos para múltiples harnesses.** Enseñar a `lib/tree-check.js` a verificar `GEMINI.md` junto con `CLAUDE.md` y `AGENTS.md` (exigir `@AGENTS.md` cuando exista `AGENTS.md` y advertir por encima de 200 líneas), documentar el estándar y registrar la decisión **A145**.

## Criterios (qué y por qué)

- **C1.** Las notas de continuidad del proyecto viven en `<mainRoot>/.aether/continuity/` (excluidas de git), guardan el `harness` de la sesión, detectan procesos de `claude`, `agy`/`antigravity` y `codex`, emiten el comando de reanudación según el harness de la nota y leen notas previas tanto de `.aether/continuity/` como del directorio legacy de Claude sin perder historial.
- **C2.** El estado compartido a nivel de usuario (`runs.jsonl`, `skills/trusted.json`, `exams/`) resuelve por defecto a `~/.aether/` (o `AETHER_SHARED_DIR` / `AETHER_DATA_DIR` en pruebas), lee con respaldo perezoso el `dataDir` histórico del plugin y copia `trusted.json` bajo escritura perezosa sin mover archivos en `SessionStart`. `runs.jsonl` estampa `harness` en cada línea nueva y `aether-guard` protege tanto `~/.aether/skills/trusted.json` como la ruta legacy.
- **C3.** `lib/voice.js` descubre y extrae mensajes del dueño de sesiones Claude, Agy CLI y Codex, y `lib/autonomy.js` verifica tanto citas del dueño como aprobaciones de modo plan en transcripciones de Agy CLI (`exit_plan_mode` + `Plan mode is off.`), estampando `harness` en `run.json` y `grants.json`.
- **C4.** `lib/tree-check.js` revisa `GEMINI.md` (que importe `@AGENTS.md` y no exceda 200 líneas) en `checkProjectFiles` y en el hook post-edición; la guía de archivos/continuidad, `skills/using-aether/SKILL.md`, `docs/reference/components.md`, `AGENTS.md` y `docs/decisions.md` (**A145**) reflejan el estándar.
- **C5.** Nuevas pruebas unitarias e integración (`tests/harness-agnostic-state.test.js`) y la suite completa `npm run check` terminan con código 0, sin llamadas reales ni cambios fuera de la rama.

## Qué queda fuera

- Instalación y runtime específico de Antigravity CLI (`aether-agy`, repositorio separado).
- La política de aprendizaje y registro de errores `.agents/lessons.jsonl` (spec `058-learning-and-errors`, siguiente fase).
- Migración física (mover/copiar todos los archivos históricos) de `~/.claude/plugins/data/` en `SessionStart`.
- Fusión a `main`, `push`, cambio de versión o etiquetas.
