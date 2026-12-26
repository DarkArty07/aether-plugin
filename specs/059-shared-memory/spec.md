# Spec 059: memoria compartida multi-harness (~/.aether/memory y aether-memory)

- **Date:** 2026-12-14
- **Status:** Implementada en 0.52.0. Véanse la [evaluación de transferencia](../070-paridad-lead/spec.md) y la [matriz de anfitriones](../../docs/guide/hosts.md#evidence-matrix).
- **Intent:** `specs/059-shared-memory/intent.md`

## Criteria

- **C1: Almacén `~/.aether/memory/` y CLI `aether-memory`.** `plugins/aether/lib/memory.js` + ejecutable `plugins/aether/bin/aether-memory` (`0o755`) implementan `path`, `show [--max-lines N]`, `init-owner` y `link [--dry-run]`, reutilizando `run.sharedDir`, `exam.repoKey`, `git.repoPaths` y `continuity-store.memoryDir`.
- **C2: Enlace simbólico seguro sin pérdida de datos (`link`).** `linkClaudeMemory` copia recursivamente archivos regulares y subdirectorios desde el directorio de memoria de Claude hacia `~/.aether/memory/<repoKey>/`, omite copias idénticas, aborta con `status: 'conflict'` (sin modificar disco) cuando existen rutas en ambos lados con contenido distinto, reemplaza la carpeta origen por un symlink relativo o absoluto tras respaldo verificable, soporta `--dry-run` y devuelve `already-linked` cuando ya apunta al destino compartido.
- **C3: Aviso en arranque, documentación y verificación.** `session-start.js` agrega un aviso compacto en `startup` únicamente cuando `claudeMemoryDir` es un directorio real distinto de symlink y la memoria compartida no está enlazada aún (`PART_LIMIT` recortado tras `lessonsLine`). Se actualizan `SKILL.md` (Parte 3), `AGENTS.md`, `docs/reference/components.md` (`17` comandos de `bin/`, `memory.js`), guías EN/ES, `docs/decisions.md` (**A147**), `docs/index.md`, pines de pruebas y `tests/memory.test.js`, pasando `npm run check`.

## Requirements

- **R1 (C1):** `lib/memory.js` declara `// Family: none.`, cita `spec 059`, evita ciclos de `require` (`R14`), helpers duplicados (`R15`), símbolos muertos (`R18`) y rutas personales codificadas (`R23`).
- **R2 (C1):** `aether-memory` sin subcomando o con bandera inválida escribe `USAGE` por `stderr` y devuelve código de salida `2`. `show --max-lines N` exige entero positivo (`N >= 1`) y reporta truncamiento por archivo (`truncated: true|false`, `totalLines`).
- **R3 (C2):** Si `claudeMemoryDir` ya es symlink hacia `~/.aether/memory/<repoKey>/`, `linkClaudeMemory` responde `status: 'already-linked'` sin tocar archivos. Si apunta a otro destino, devuelve `status: 'foreign-symlink'` sin sobreescribir. Si falta el directorio origen de Claude, crea el directorio compartido vacío y el symlink padre -> hijo (`status: 'linked'`, `copied: 0`).
- **R4 (C2):** En presencia de conflictos de contenido en `linkClaudeMemory`, ningún archivo en origen o destino se modifica y se listan las rutas relativas en conflicto.
- **R5 (C3):** `startupNotice` en `session-start.js` no altera el contexto cuando `claudeMemoryDir` ya es un symlink o no existe (por ejemplo, proyectos nuevos o entornos ya unificados).
- **R6 (C3):** `tests/memory.test.js` verifica `init-owner`, `path`, `show`, `--max-lines`, árboles anidados en `link`, idempotencia, detección de conflictos sin pérdida, `--dry-run` y el aviso condicional en `session-start.js` dentro de directorios temporales aislados.

## Assumptions

- Los archivos de memoria por tema mantienen estructura de árbol estándar (archivos regulares y directorios dentro de `memory/`); symlinks internos dentro de `memory/` se copian preservando destino o se reportan como conflicto si difieren. Reversible.
- `~/.claude/CLAUDE.md` incluye manualmente o en instalación local `@~/.aether/memory/OWNER.md` sin que `init-owner` toque `~/.claude/` automáticamente desde el CLI (para no editar dotfiles fuera de `~/.aether/` sin petición explícita). Reversible.

## Irreversible actions

None en el repositorio: la vinculación real de `~/.claude/projects/.../memory` del usuario se ejecuta aparte explícitamente tras verificar `npm run check`.
