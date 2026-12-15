# Diseño corto 062: higiene de git, quitar lo que `main` ya contiene y tener el checkout al día

## Intención

El dueño, el 2026-12-15:

- «el agente me deja mucho desorden si no le pido explcitamente que borre cosas, worktrees que ya no se usan y ramas que ya no se usan. Neceisot que gestione la limpieza del proyecto de manera autonoma despues de llevar los resutlados a main. Simepre tengo que esta rpiendiendo que borre, y luego me deja el chekout desactualaido etc lo que necesito es higiene de git.»
- «tamhbien hay que conectar esto con la universalzicion de los archvios para multiharness.»
- «Como quedaria entonces con la higiene de git ya no me pregutnaria para borrar cosas que ya no se usan?»
- «Trabaja autonomamente», y aprobó en modo plan los criterios C5 a C8 de la corrida `auto-20261215-162406-69dc`, entre ellos que su regla de `OWNER.md` «nunca hacer pull en el checkout principal» quede con una sola excepción: el avance rápido de R5.

Hechos en que se apoya (issue #371; código leído en `origin/main` 855af0b el 2026-12-15):

- `aether-delegate approve` fusiona y prueba, y no quita nada: `plugins/aether/lib/delegate-approve.js:218-263`.
- Lo que sí se limpia hoy es la maquinaria de las corridas:
  - `sweepRun` (`plugins/aether/lib/worktrees.js:1291`, usado por `aether-report finalize` en `plugins/aether/lib/report.js:1067`) quita las unidades fusionadas de una corrida.
  - `sweepStale` (`worktrees.js:1424`, llamado al abrir sesión en `plugins/aether/lib/session-start.js:173-182`) barre las corridas inactivas 24 h.
  - `cleanProject` (`plugins/aether/lib/tree-clean.js:204`) limpia `.aether/tmp` y `.aether/work`.
  - Ninguno toca los worktrees ni las ramas que no son de una corrida (`.worktrees/<nombre>`, `.claude/worktrees/agent-<id>`, `worktree-agent-<id>`, `feat/…`), ni las ramas remotas.
- Nada en el plugin corre `fetch`, `pull` ni un avance rápido. `MAIN_REFS` y `mainRef` (`plugins/aether/lib/continuity-notice.js:18-20`, `:57-62`) resuelven la rama principal sin red.
- Lo que ya existe para saber quién trabaja dónde:
  - `HARNESS_PROCESSES` y `harnessProcess` (`plugins/aether/lib/continuity-store.js:86-118`) reconocen los procesos de claude, agy (antigravity) y codex.
  - `processState` (`:120`) dice si un proceso sigue vivo.
  - `repoSessions` (`plugins/aether/lib/session.js:188`) lista las sesiones de Aether de un repo con su estado. Las marcas guardan `repo` y el proceso `claude`, no el directorio de trabajo.
- `PostToolUse` con matcher que incluye `Bash` ya llega a `aether-continuity posttool` (`plugins/aether/hooks/hooks.json`, `plugins/aether/lib/continuity-posttool.js:187`). `irreversibleClasses` (`plugins/aether/lib/guard.js:583`) reconoce `merge-main` y `push`.
- La decisión A142 (`docs/decisions.md:330`) ya sacó de `delete` la limpieza dentro de los worktrees de Aether.
- `tests/components-docs.test.js` fija 17 comandos en `bin/`, así que la higiene entra como verbo de `aether-wt`, no como comando nuevo.
- En la máquina del dueño (lectura sin red, 2026-12-15):
  - `project pawn` tiene 63 ramas `worktree-agent-<id>`, 59 de ellas ya en `main`; sus worktrees ya no existen salvo uno. Tiene además 5 ramas `aether/<corrida>/task-1` sin fusionar, con su carpeta de corrida.
  - Este checkout va 21 commits atrás de `origin/main`; el de `artemis-pos`, 460.

## Requisitos

- **R1. Referencia.** Cada barrido empieza con `git fetch --prune origin`, con `GIT_TERMINAL_PROMPT=0` y un límite de 15 s; si falla, sigue con las referencias locales y su línea lo dice.
  - La referencia es la primera que resuelve de `MAIN_REFS`.
  - La rama principal local es el destino de `origin/HEAD`, o `main`, o `master`.
  - Sin remoto, la referencia es la rama principal local.
- **R2. Worktrees.** Un worktree enlazado (nunca el checkout principal) se quita con `git worktree remove <ruta>`, sin `--force`, cuando se cumplen todas estas condiciones:
  - (a) su HEAD está contenido en la referencia (`git merge-base --is-ancestor`);
  - (b) está limpio (`git status --porcelain` vacío; los archivos ignorados no cuentan), sin fusión, rebase ni cherry-pick a medias, y no está `locked`;
  - (c) no está bajo `<checkout principal>/.aether/`, cuyos worktrees ya barren `sweepRun`, `sweepStale` y `cleanProject`;
  - (d) no es reciente (R4);
  - (e) nadie lo usa (R6).
  - Las entradas `prunable` se limpian con `git worktree prune`.
  - Un worktree bajo `.claude/worktrees/` se quita en el barrido solo si además lleva 24 h sin actividad (la fecha de modificación más nueva entre la carpeta y su `HEAD` e `index` en la carpeta de git del worktree). Esto es porque un delegado de Claude que todavía corre no deja proceso propio en esa carpeta. La vía rápida para esos worktrees es R7.
- **R3. Ramas locales.** Una rama local se borra cuando se cumplen todas estas condiciones:
  - (a) no está protegida: la rama principal y el destino de `origin/HEAD`, `main`, `master`, `develop`, `dev`, `trunk`, `release/*`, `hotfix/*`, y toda rama cuyo par publicado `origin/<mismo nombre>` exista (ese par se trata en R8);
  - (b) no está abierta en ningún worktree;
  - (c) su punta está contenida en la referencia;
  - (d) no es reciente (R4);
  - (e) si es `aether/<corrida>/…`, la carpeta `.aether/runs/<corrida>` ya no existe; mientras exista, decide la maquinaria de la corrida.
  - Se borra con `git branch -d`. Cuando git lo rechaza solo porque la rama no está fusionada en el HEAD del checkout (el checkout está en otra rama), se borra con `git update-ref -d refs/heads/<rama> <punta comprobada>`, que no hace nada si la rama se movió, y se quita su sección `branch.<rama>` de la configuración. Nunca con `-D`.
- **R4. Lo recién creado se respeta.** Un worktree o una rama es reciente cuando se creó hace menos de 24 h y no tiene commits propios. «Se creó» se lee de la entrada más vieja de su reflog. «Sin commits propios» quiere decir que su punta es el commit de esa entrada.
  - Lo reciente no se toca: así sobrevive un worktree recién creado para trabajo nuevo, cuya punta es la de `main`.
  - Una rama con commits propios ya contenidos en la referencia no es reciente: su trabajo ya llegó a `main`.
  - Sin reflog, la edad es la de la carpeta del worktree, o, para una rama suelta, la fecha de su commit punta.
- **R5. Checkout principal al día.** Tras el fetch, el checkout principal avanza con `git -C <checkout> merge --ff-only <sha de la referencia>` cuando se cumplen todas estas condiciones:
  - está en la rama principal;
  - está limpio y sin operaciones a medias;
  - su rama es ancestro estricto de la referencia;
  - ninguna otra sesión trabaja en él (R6, contando como «en él» un directorio dentro del checkout que no esté dentro de un worktree enlazado).
  - Si no se cumplen, no se toca y la línea dice cuántos commits va atrás y por qué no avanzó.
  - Ese avance no trae nada que no esté ya en la rama principal del remoto, así que no es `merge-main`.
- **R6. Nadie lo usa.** Una carpeta está en uso cuando ocurre cualquiera de estas tres cosas:
  - es o contiene el directorio de trabajo de la sesión que barre (el `cwd` de la entrada del hook, o `process.cwd()` en el comando);
  - una sesión de Aether viva del mismo repo (`repoSessions`, estado `alive`) registró su último `cwd` dentro de ella;
  - algún proceso cuyo nombre esté en `HARNESS_PROCESSES` tiene su `/proc/<pid>/cwd` dentro de ella.
  - Para lo segundo, `touchSession` (`plugins/aether/lib/session.js:153`) guarda el `cwd` que le pasa el hook de continuidad (`plugins/aether/lib/continuity-hook.js:136`).
  - Sin `/proc`, se usa solo lo que se pueda leer y la línea lo dice.
- **R7. Al cerrar una tarea delegada.** Cuando `aether-delegate approve` fusiona y sus pruebas pasan:
  - con un delegado de Claude, quita el worktree que se le pasó con `--worktree` (`git worktree remove` sin forzar) y su rama si queda contenida en el HEAD;
  - con un delegado de otro harness, corre `sweepRun(cwd, <corrida>, { finish: true })` sobre su unidad;
  - en ambos casos quita además los worktrees de los intentos anteriores de esa tarea que la bitácora registre, guardando antes el parche de cada uno en `<data dir>/delegates/<tarea>/attempt-<n>.patch` (los commits del intento sobre su base y lo no guardado);
  - con la rama del checkout en la principal, corre el barrido completo (R2 a R5).
  - Lo quitado se agrega a la salida JSON de `approve` como `cleanup`.
  - Con las pruebas en rojo no quita nada.
  - Un `infeasible` aceptado, o una escalera agotada, guarda los parches y quita los worktrees de todos los intentos de la tarea.
- **R8. Ramas remotas.** En el barrido, una rama `origin/<b>` no protegida (lista de R3 a) y contenida en la referencia se borra con `git push origin --delete <b>` solo si `check(mainRoot, 'push', { session })` (`plugins/aether/lib/autonomy.js:455`) la cubre. Si no, se lista una vez con ese comando exacto.
- **R9. Cuándo corre.**
  - **(a) Al abrir sesión.** En `startup`, una vez por repo cada 10 minutos (con una marca de tiempo como `stampDue` de `tree-clean.js:60`), solo en la invocación de notas (sin `--part`), después de `sweepStale` y `cleanProject`.
  - **(b) Al llevar trabajo a `main`.** En el `PostToolUse` de un `Bash` de una sesión de Aether cuyo comando `irreversibleClasses` marca como `merge-main` o `push`.
  - **(c) En `approve`,** como dice R7.
  - **(d) A mano,** con `aether-wt hygiene [--dry-run] [--no-fetch]`. Imprime el JSON con lo quitado, lo conservado con su motivo, el estado del checkout y la línea. `--dry-run` no cambia nada, ni siquiera las marcas de R10.
  - Una falla del barrido nunca impide el resto del hook.
- **R10. Una línea, y lo no fusionado una vez.**
  - Formato: «Higiene de git: quité N worktree(s) y M rama(s) que main ya contiene; adelanté main X commit(s)», más, si aplica, «; no toqué K sin fusionar: a, b, c (+n)», en español o en inglés como los demás avisos.
  - Al abrir sesión va a `systemMessage` y a `additionalContext`; en los demás casos, al contexto del Lead.
  - Lo que se conserva por no estar fusionado se nombra solo la primera vez que se ve con esa punta. La marca va en `<data dir>/hygiene/<repoKey>.json`.
  - Sin nada que decir no hay línea.
- **R11. Clase irreversible y reglas.**
  - Quitar worktrees y ramas cuyos commits ya están en la referencia, y el avance rápido de R5, no son `delete` ni `merge-main`. Queda como la decisión siguiente a la última de `docs/decisions.md`, con las palabras del dueño.
  - El guard no cambia: `git branch -D` escrito por Bash sigue siendo `delete`.
  - En `plugins/aether/skills/using-aether/SKILL.md`:
    - la fila `delete` de la tabla dice que la higiene de git no entra en ella;
    - una oración pide al Lead, después de llevar trabajo a `main`, salir con `cd` del worktree del trabajo, correr `aether-wt hygiene` y poner su línea en el reporte.
  - Cada parte del arranque sigue dentro de sus 9.800 caracteres; si una se pasa, se acortan solo las oraciones nuevas.
- **R12. Documentos.**
  - `docs/guide/maintenance.md` y su par en español explican la higiene.
  - `docs/reference/components.md` nombra el verbo `hygiene` de `aether-wt`.
  - `docs/decisions.md` lleva la decisión de R11, y `docs/index.md` y las pruebas que fijan el rango «A1–A<n>» se mueven con ella.
  - `docs/changelog.md` gana una entrada «Unreleased».

## Supuestos

- **S1.** Los nombres protegidos de R3 a cubren las ramas de larga vida de los proyectos del dueño. Una rama así que no esté en la lista y quede contenida en `main` se borra; no se pierde ningún commit, solo el nombre. Reversible: se recrea desde `main`.
- **S2.** Una sesión que trabaja en un worktree solo con `cd` desde otro directorio, sin proceso propio ahí y sin ser de Aether, no se detecta. Si ese worktree está limpio y su HEAD ya está en `main`, puede quitarse. No se pierde trabajo, solo la carpeta.
- **S3.** Las sesiones de otros harness (Codex, Antigravity) siguen la misma regla por `OWNER.md`, que el Lead actualiza fuera del repo. Esto no se construye aquí.
- **S4.** El límite de 15 s del fetch y la marca de 10 minutos bastan para no frenar el arranque.

## Fuera

- Portar esto a `aether-agy`, que es otro repositorio.
- Limpiar ahora los otros proyectos del dueño: pasará al abrir sesión en cada uno con la versión nueva.
- Un barrido en cada `Stop`.
- Cambiar cómo el guard clasifica los comandos que escribe el Lead.
- Versión, etiqueta, fusión a `main` e instalación.

## Archivos y pruebas

- **Código:**
  - un módulo nuevo `plugins/aether/lib/git-hygiene.js` (R1 a R6, R8, R10), con el verbo `hygiene` en `plugins/aether/bin/aether-wt`;
  - `plugins/aether/lib/session.js` y `plugins/aether/lib/continuity-hook.js` (el `cwd` de R6);
  - `plugins/aether/lib/delegate-approve.js` y el cierre `infeasible` en `plugins/aether/lib/delegate-task.js` (R7);
  - `plugins/aether/lib/session-start.js` (R9 a);
  - `plugins/aether/lib/continuity-posttool.js` (R9 b).
- **`tests/git-hygiene.test.js`,** sobre repos de prueba con un remoto desnudo:
  - un worktree fusionado y viejo se quita, y su rama también;
  - uno sin fusionar se queda y se nombra una sola vez;
  - uno sucio, uno `locked` y uno reciente sin commits propios se quedan;
  - una rama con commits propios ya en `main` se quita aunque sea de hoy;
  - un worktree en uso se queda: por el `cwd` de quien barre, por la marca de una sesión viva y por un proceso falso en un `/proc` de prueba;
  - los nombres protegidos y las ramas publicadas se quedan;
  - con el checkout en otra rama, `-d` falla y `update-ref` borra solo la punta comprobada;
  - el checkout avanza estando limpio en `main`, y no avanza sucio, en otra rama o con otra sesión ahí;
  - la rama remota se borra solo con autorización de `push` y si no se lista con su comando;
  - `--dry-run` no cambia nada;
  - un fetch que falla no detiene el barrido.
- **Pruebas de los disparadores:**
  - `approve` quita el worktree y la rama de un delegado de Claude y la unidad de uno externo, y no quita nada con pruebas en rojo;
  - los intentos anteriores dejan su parche;
  - el arranque corre una vez por marca y pone la línea en `systemMessage`;
  - el `PostToolUse` de un `git push` corre el barrido y el de `git status` no.
- Antes de la entrega: `node --test` de los archivos tocados y `npm run check` completo en la rama.

## Convivencia con la rama 061

La rama `feat/061-lessons-settle` (lecciones) toca `session-start.js`, `continuity-hook.js`, `using-aether/SKILL.md`, `docs/decisions.md` y el rango «A1–A<n>». Al unir las dos ramas, la decisión de esta queda después de la de 061 y se repiten las pruebas.
