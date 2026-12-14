# Tarjeta de intención: 059, memoria compartida multi-harness (~/.aether/memory y aether-memory)

## Palabras del dueño

- «Claude.md y memory .md tambien lo leera el futuro lead armado en antrigravity?» (2026-12-14)
- «quiero unifiicar archivos de memoria y demas para que si arranco lo mismo que el lead de agy sepa lo mismo que el de claude. Como podria hacerlo?» (2026-12-14)
- «trabjaa autonomamente no me este preguntando actulzia la instalacion local y termina lo que necesito hasta lograr lo que quiero» (2026-12-14)

## Lo que el dueño confirmó

Aether ya unificó el estado por proyecto (`AGENTS.md`, `.agents/skills/`, `.agents/lessons.jsonl`, `.aether/continuity/`) y el estado de usuario (`~/.aether/{runs.jsonl,skills/trusted.json,exams/}`), pero la memoria viva de Claude Code (`~/.claude/CLAUDE.md` y `~/.claude/projects/<slug>/memory/MEMORY.md` junto con sus notas por tema) seguía siendo privada de Claude Code. Para que tanto Claude Code como Agy CLI lean y mantengan la misma memoria sin copiar ni duplicar archivos a mano:

1. **Capa única de verdad bajo `~/.aether/memory/`.**
   - Preferencias globales del dueño en `~/.aether/memory/OWNER.md` (incluible con `@~/.aether/memory/OWNER.md` desde `~/.claude/CLAUDE.md` y legible desde cualquier harness mediante `aether-memory show` o regla global).
   - Memoria por proyecto en `~/.aether/memory/<repoKey>/`, usando el `repoKey(mainRoot)` existente de `lib/exam.js` (`MEMORY.md`, notas `.md` por tema, subcarpetas como `archive/`).
2. **CLI `aether-memory` (`lib/memory.js`, `bin/aether-memory`).**
   - `path`: devuelve las rutas resueltas del proyecto, memoria compartida, memoria de Claude y estado del enlace simbólico.
   - `show [--max-lines N]`: devuelve vistas acotadas (por defecto 80 líneas por archivo) de `OWNER.md` y `MEMORY.md` del proyecto en JSON limpio.
   - `init-owner`: crea `~/.aether/memory/OWNER.md` con plantilla mínima idempotente si no existe aún (`created: true|false`).
   - `link [--dry-run]`: migra de forma segura e idempotente el directorio de memoria de Claude (`memoryDir`) hacia `~/.aether/memory/<repoKey>/` copiando archivos y subcarpetas faltantes sin perder datos ni sobrescribir conflictos, sustituyendo la carpeta real por un enlace simbólico único y reportando conflictos explícitos sin tocar disco.
3. **Aviso no intrusivo en arranque (`session-start.js`).**
   - Cuando existe memoria en el directorio de Claude como carpeta real (no symlink) y todavía no está enlazada al almacenamiento compartido `~/.aether/memory/<repoKey>/`, `session-start` emite en `startup` un aviso breve (`aether-memory link`) respetando `PART_LIMIT`.

## Criterios (qué y por qué)

- **C1.** `lib/memory.js` y `bin/aether-memory` implementan `path`, `show`, `init-owner` y `link` sobre `~/.aether/memory/` (usando `sharedDir` y `repoKey`), con validación de argumentos (exit 2 + `USAGE`).
- **C2.** `linkClaudeMemory` realiza migración segura árbol completo (subdirectorios y symlinks), detecta conflictos por contenido distinto antes de tocar nada, es idempotente cuando ya apunta al destino compartido y soporta `--dry-run`.
- **C3.** `session-start.js` añade un aviso corto en `startup` solo cuando `claudeMemoryDir` es carpeta real sin enlazar y queda espacio en `PART_LIMIT`; se actualizan bootstrap, docs (`components.md`, guías EN/ES, `AGENTS.md`, `docs/decisions.md` **A147**, `docs/index.md`) y pines de pruebas pasando `npm run check`.

## Qué queda fuera

- Sincronización en red o en la nube entre máquinas distintas.
- Sobrescritura automática destructiva cuando existen dos archivos con distinto contenido entre Claude y `~/.aether/memory/<repoKey>/`.
