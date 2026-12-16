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

- **R1. Referencia.** Con un remoto `origin`, cada barrido empieza con `git fetch --prune origin`, con `GIT_TERMINAL_PROMPT=0` y un límite de 15 s; si falla, sigue con las refs de seguimiento que ya tiene (las del último fetch) y su línea lo dice. Sin remoto no hay fetch ni línea de fetch.
  - Con remoto, la referencia es la primera que resuelve de las entradas `origin/*` de `MAIN_REFS` (`origin/HEAD`, `origin/main`, `origin/master`). Si ninguna resuelve, no se quita nada y la línea lo dice.
  - La rama principal local es el destino de `origin/HEAD`, o `main`, o `master`.
  - Sin remoto, la referencia es la rama principal local (la primera que resuelve de `main` y `master`).
  - Con remoto, una fusión local a `main` que todavía no se empujó no está en `origin/main` y por eso no cuenta: el barrido espera al `push` (R9 b también corre tras él). No se acepta la rama local como referencia, porque un `main` local adelantado puede tener commits que el dueño no ha publicado ni revisado.
- **R2. Worktrees.** Un worktree enlazado (nunca el checkout principal) se quita con `git worktree remove <ruta>`, sin `--force`, cuando se cumplen todas estas condiciones:
  - (a) su HEAD está contenido en la referencia (`git merge-base --is-ancestor`);
  - (b) está limpio (`git status --porcelain` vacío), sin fusión, rebase ni cherry-pick a medias, y no está `locked`. Los archivos ignorados sí cuentan, porque `git worktree remove` los borra con la carpeta (`.env`, bases locales, cachés): el worktree se quita solo si lo único ignorado que contiene es regenerable. Son regenerables:
    - la lista fija: `node_modules`, `dist`, `build`, `coverage`, `.next`, `.turbo`, `.cache`, `__pycache__`, `.pytest_cache`, `.venv`, `target`. Se comparan por nombre de directorio en cualquier nivel de la ruta ignorada: `packages/x/node_modules/` cuenta;
    - lo que Claude Code genera al cargar un plugin con `--plugin-dir`: `tsconfig.json` y `.claude-plugin/types/` dentro de `plugins/*/` (las entradas de `.gitignore:15-21` de este repo que Claude Code escribe en cada carga).
    - Con cualquier otro archivo ignorado (también `.superpowers/`, que puede guardar borradores) se conserva y su línea nombra la ruta de la primera de esas cosas (`conservado: archivos ignorados, p. ej. .env`). Esa línea sigue la regla de una vez de R10: se nombra solo la primera vez que se ve el worktree con esa punta. No hay lista de regenerables por repo (S7);
  - (c) no está bajo `<checkout principal>/.aether/`, cuyos worktrees ya barren `sweepRun`, `sweepStale` y `cleanProject`;
  - (d) no es reciente (R4);
  - (e) nadie lo usa (R6).
  - Las entradas `prunable` se limpian con `git worktree prune`.
  - Un delegado de Claude que todavía corre no deja proceso propio en `.claude/worktrees/agent-<id>`, pero no hace falta una regla aparte: mientras no tenga commits, R4 lo protege 24 h, y con commits sin fusionar (b) y (a) lo conservan. La vía rápida para esos worktrees es R7.
- **R3. Ramas locales.** Una rama local se borra cuando se cumplen todas estas condiciones:
  - (a) no está protegida: la rama principal y el destino de `origin/HEAD`, `main`, `master`, `develop`, `dev`, `trunk`, `staging`, `production`, `prod`, `stable`, `gh-pages`, `release/*`, `hotfix/*` (las de despliegue suelen ir detrás de `main`, contenidas en ella, y borrarlas en el remoto puede romper el hosting o la CI), y toda rama cuyo par publicado `origin/<mismo nombre>` exista (ese par se trata en R8);
  - (b) no está abierta en ningún worktree;
  - (c) su punta está contenida en la referencia;
  - (d) no es reciente (R4);
  - (e) si es `aether/<corrida>/…`, la carpeta `.aether/runs/<corrida>` ya no existe; mientras exista, decide la maquinaria de la corrida.
  - Se borra con `git branch -d`. Cuando git lo rechaza solo porque la rama no está fusionada en el HEAD del checkout (el checkout está en otra rama), se borra con `git update-ref -d refs/heads/<rama> <punta comprobada>`, que no hace nada si la rama se movió, y se quita su sección `branch.<rama>` de la configuración. Nunca con `-D`.
- **R4. Lo recién creado se respeta.** El dueño pidió quitar lo que «nadie usa»; un worktree o una rama recién creados para trabajo nuevo todavía no tienen commits y su punta ya está en `main`, y sin esta regla el primer barrido los quitaría. Es reciente cuando se creó hace menos de 24 h y no tiene commits propios. «Se creó» se lee de la entrada más vieja de su reflog. «Sin commits propios» quiere decir que su punta es el commit de esa entrada.
  - Lo reciente no se toca: así sobrevive un worktree recién creado para trabajo nuevo, cuya punta es la de `main`.
  - Una rama con commits propios ya contenidos en la referencia no es reciente: su trabajo ya llegó a `main`.
  - Sin reflog, la edad es la de la carpeta del worktree, o, para una rama suelta, la fecha de su commit punta.
- **R5. Checkout principal al día.** Tras el fetch, el checkout principal avanza con `git -C <checkout> merge --ff-only <sha de la referencia>` cuando se cumplen todas estas condiciones:
  - está en la rama principal;
  - está limpio y sin operaciones a medias;
  - su rama es ancestro estricto de la referencia;
  - ninguna otra sesión trabaja en él (R6, contando como «en él» un directorio dentro del checkout que no esté dentro de un worktree enlazado). La sesión que barre no cuenta como otra: se excluyen su proceso y su id de sesión (R6), porque un proceso de claude conserva el directorio con que se lanzó, normalmente el checkout principal, aunque el Lead haya hecho `cd` a un worktree.
  - Si no se cumplen, no se toca y la línea dice cuántos commits va atrás y por qué no avanzó.
  - Ese avance no trae nada que no esté ya en la rama principal del remoto, así que no es `merge-main`.
- **R6. Nadie lo usa.** Una carpeta está en uso cuando ocurre cualquiera de estas tres cosas:
  - es o contiene el directorio de trabajo de la sesión que barre (el `cwd` de la entrada del hook, o `process.cwd()` en el comando);
  - una sesión de Aether viva del mismo repo (`repoSessions`, estado `alive`), que no sea la que barre, registró su último `cwd` dentro de ella;
  - algún proceso cuyo nombre esté en `HARNESS_PROCESSES`, que no sea el de la sesión que barre, tiene su `/proc/<pid>/cwd` dentro de ella.
  - La sesión que barre queda fuera de lo segundo y lo tercero: su proceso es el primer ancestro que `harnessProcess` encuentra desde el proceso que barre, y su id es el de la entrada del hook cuando existe. Se pasan a `repoSessions` como `exceptProcess` y `except`, y el recorrido de `/proc` salta ese pid. Esa sesión sigue contando por el primer punto, solo para los worktrees (R2), nunca para el checkout principal (R5).
  - Hoy `touchSession` (`plugins/aether/lib/session.js:153`) solo reescribe `lastActivity` y el hook de continuidad (`plugins/aether/lib/continuity-hook.js:136`) no le pasa directorio. Esta especificación cambia las dos cosas: `touchSession` guarda además el `cwd` que se le pase, y el hook le pasa el `cwd` de su entrada. Una marca sin `cwd` (de una versión anterior) se tolera: esa sesión solo cuenta por su proceso.
  - Sin `/proc`, se usa solo lo que se pueda leer y la línea lo dice.
- **R7. Al cerrar una tarea delegada.** Cuando `aether-delegate approve` fusiona y sus pruebas pasan:
  - con un delegado de Claude, quita solo el worktree que se le pasó con `--worktree` y su rama, con `git worktree remove` sin forzar y, de R2, solo (b) y (c) (las de «limpio» y archivos ignorados incluidas). En lugar de R2 (a), que exige `origin/main` y casi nunca se cumple al aprobar, la condición es que el HEAD del delegado esté contenido en el HEAD del checkout justo después de la fusión (la misma prueba que usa `git branch -d`, que es la que quita la rama). No aplican la edad de R4 ni el uso de R6, porque el dueño ya aprobó esa tarea. Si alguna condición falla, se conserva y `cleanup` dice por qué;
  - con un delegado de otro harness, la corrida sale de `result.branch` (`aether/<corrida>/<tarea>`, que `delegate-approve.js:237` ya lee con `taskLib.unitOf`) y corre `sweepRun(cwd, <corrida>, { finish: true })`. `sweepRun` solo quita las unidades ya fusionadas de esa corrida; las unidades todavía en curso de la misma corrida, sus ramas y la carpeta de la corrida se conservan;
  - no quita nada más: ni los worktrees de intentos anteriores de la tarea ni los de una tarea declarada `infeasible`, que pueden tener trabajo sin fusionar (ver «Fuera»);
  - con la rama del checkout en la principal, corre el barrido completo (R1 a R8 y R10; R9 solo dice cuándo corre).
  - Lo quitado se agrega a la salida JSON de `approve` como `cleanup`.
  - Con las pruebas en rojo no quita nada.
- **R8. Ramas remotas.** En el barrido, una rama `origin/<b>` no protegida (lista de R3 a) y contenida en la referencia se borra con `git push origin --delete <b>` solo si `check(mainRoot, 'push', { session })` (`plugins/aether/lib/autonomy.js:455`) la cubre. Si no, se lista una vez con ese comando exacto.
  - Lo recién creado se respeta también aquí, pero sin leer «commits propios» en el reflog de la ref de seguimiento, que solo anota cada `push` o `fetch`. Una rama remota es reciente cuando se cumplen las dos cosas:
    - su punta está en la línea de primeros padres de la referencia (`git rev-list --first-parent <referencia>`), es decir, no llegó a `main` como segundo padre de un commit de fusión;
    - su ref de seguimiento `refs/remotes/origin/<b>` tiene menos de 24 h: la entrada más vieja de su reflog o, sin reflog, la fecha de su commit punta.
  - Lo reciente no se borra: pudo empujarse hace poco, sin commits, para empezar trabajo. Una rama cuyo trabajo llegó a `main` por un commit de fusión no es reciente y se borra en el mismo barrido que sigue al `push` de `main`, si hay autorización. El costo aceptado: una rama que llegó a `main` por avance rápido y que este clon vio hace menos de 24 h espera al primer barrido después de esas 24 h, y si esa sesión no tiene autorización de `push`, solo se lista. En un clon nuevo todas las refs de seguimiento son de hoy, pero esperan solo las de punta en la línea de primeros padres (sin commits propios o llegadas por avance rápido); las llegadas por commit de fusión se borran sin esperar.
  - La sesión es la del `session_id` de la entrada del hook, también en `SessionStart`, que lo trae; en el comando a mano se toma del entorno si está y, si no, no hay autorización y la rama se lista. La autorización es la de `check` tal como la usa el guard, sin reimplementar sus reglas (vigencia, sesión de la autorización); lo que el guard acepta o rechaza, el barrido lo acepta o rechaza igual.
- **R9. Cuándo corre.**
  - **(a) Al abrir sesión.** En `startup`, una vez por repo cada 10 minutos (con una marca de tiempo como `stampDue` de `tree-clean.js:60`), solo en la invocación de notas (sin `--part`), después de `sweepStale` y `cleanProject`, y solo en una sesión de Lead de Aether (la misma prueba que ya usan `session-start` y el guard).
  - **(b) Al llevar trabajo a `main`.** En el `PostToolUse` de un `Bash` de una sesión de Aether cuyo comando `irreversibleClasses` marca como `merge-main` o `push`. Un `merge-main` local aún sin empujar no hace quitar nada (R1); el barrido de después del `push` lo recoge.
  - Ninguno de los dos disparadores hace algo en una sesión sin Lead de Aether: ni `fetch`, ni marca, ni línea (el pie dormido es invariante del diseño).
  - **(c) En `approve`,** como dice R7.
  - **(d) A mano,** con `aether-wt hygiene [--dry-run] [--no-fetch]`. Imprime el JSON con lo quitado, lo conservado con su motivo, el estado del checkout y la línea. `--dry-run` no cambia nada, ni siquiera las marcas de R10.
  - Una falla del barrido nunca impide el resto del hook.
- **R10. Una línea, y lo no fusionado una vez.**
  - Formato: «Higiene de git: quité N worktree(s) y M rama(s) que main ya contiene; adelanté main X commit(s)», más, si aplica, «; no toqué K sin fusionar: a, b, c (+n)», en español o en inglés como los demás avisos.
  - Al abrir sesión va a `systemMessage` y a `additionalContext`; en los demás casos, al contexto del Lead.
  - Lo que se conserva por no estar fusionado se nombra solo la primera vez que se ve con esa punta. La marca va en `<dir compartido>/hygiene/<repoKey>.json`, con `sharedDir` (`~/.aether/`, spec 057), para que la misma lista no se repita desde otro harness.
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
- **R13. La regla en `OWNER.md` y el vínculo con el multiharness.** El dueño pidió «conectar esto con la universalzicion de los archvios para multiharness»: ese archivo es `~/.aether/memory/OWNER.md` (decisión A147, spec 059), que Claude Code incluye desde `~/.claude/CLAUDE.md` y los demás harness leen directo o con `aether-memory show`. Por eso la regla vive ahí y los otros harness la siguen sin código nuevo aquí: la leen y la cumplen con los mismos comandos de git (`git worktree remove` sin forzar, `git branch -d`, avance rápido). La limpieza automática de R9 es solo de las sesiones de Lead de Aether, y el reporte no promete limpieza automática fuera de Aether.
  - Texto: la línea «Nunca hacer `pull` ni cambiar de rama en el checkout principal…» gana una sola excepción, el avance rápido a `origin/main` de R5 (en `main`, limpio y sin otra sesión); y una línea nueva dice que, tras llevar trabajo a `main`, se quitan sin preguntar los worktrees y las ramas locales ya contenidos en `main` (limpios y sin uso), con comandos que no pierden trabajo, nunca `-D` ni `--force`, y se informa en una línea.
  - Quién lo edita: el Lead, al terminar la rama y fuera del repo (el Writer escribe solo bajo `specs/`, y `OWNER.md` no se versiona). Cómo se comprueba: el Lead corre `aether-memory show` y verifica que ambas líneas estén, y lo cuenta en su reporte. Esa comprobación no es una prueba del repo, que no puede leer el `~/.aether/` del dueño.
  - La marca de R10 va en el directorio compartido por la misma razón: una lista de «sin fusionar» ya mostrada por un harness no se repite en otro.

## Supuestos

- **S1.** Los nombres protegidos de R3 a cubren las ramas de larga vida de los proyectos del dueño. Una rama así que no esté en la lista y quede contenida en `main` se borra; no se pierde ningún commit, solo el nombre. Reversible: se recrea desde `main`.
- **S2.** Una sesión que trabaja en un worktree solo con `cd` desde otro directorio, sin proceso propio ahí y sin ser de Aether, no se detecta. Si ese worktree está limpio y su HEAD ya está en `main`, puede quitarse. No se pierde trabajo, solo la carpeta.
- **S3.** Las sesiones de otros harness (Codex, Antigravity) siguen la misma regla por `OWNER.md` (R13), que el Lead actualiza fuera del repo. El código de la higiene no se porta aquí (ver «Fuera»).
- **S4.** El límite de 15 s del fetch y la marca de 10 minutos bastan para no frenar el arranque.
- **S5.** `git merge-base --is-ancestor` no ve las fusiones que reescriben commits (squash o rebase). Una rama así se lista como sin fusionar, una sola vez, y el dueño decide. Sus proyectos fusionan con commit de fusión: en este repo, 506 de los 936 commits de primer padre de `origin/main` son fusiones, y en `project pawn`, 14 de 51 (lectura del 2026-12-15). Si alguno usa squash, una especificación aparte puede añadir la equivalencia por parche (`git cherry`). Reversible: solo deja más ramas listadas.
- **S6.** R4 (24 h para lo recién creado) es una elección conservadora mía, no una frase del dueño: protege el worktree que acaba de abrir para trabajo nuevo. Si el dueño prefiere quitarlo también, se baja el plazo a 0.
- **S7.** No hay archivo de regenerables por repo: un worktree con `.superpowers/` u otro ignorado fuera de las dos listas de R2 (b) se conserva y se nombra una vez. Hoy ningún worktree de este repo tiene `.superpowers/` (lectura del 2026-12-15). Si el dueño quiere que esos también se quiten, una lista por repo sería otra especificación. Reversible: solo deja worktrees conservados.

## Fuera

- Portar esto a `aether-agy`, que es otro repositorio.
- Quitar los worktrees de intentos anteriores de una tarea delegada, o de una tarea `infeasible`: pueden guardar trabajo sin fusionar, y el dueño aprobó no tocar lo no fusionado. Si hace falta, sería otro punto aprobado aparte, con un parche que cubra también los archivos sin seguimiento.
- Limpiar ahora los otros proyectos del dueño: pasará al abrir sesión en cada uno con la versión nueva.
- Un barrido en cada `Stop`.
- Cambiar cómo el guard clasifica los comandos que escribe el Lead.
- Versión, etiqueta, fusión a `main` e instalación.

## Archivos y pruebas

- **Código:**
  - un módulo nuevo `plugins/aether/lib/git-hygiene.js` (R1 a R6, R8, R10), con el verbo `hygiene` en `plugins/aether/bin/aether-wt`;
  - `plugins/aether/lib/session.js` y `plugins/aether/lib/continuity-hook.js` (el `cwd` de R6);
  - `plugins/aether/lib/delegate-approve.js` (R7);
  - `plugins/aether/lib/session-start.js` (R9 a);
  - `plugins/aether/lib/continuity-posttool.js` (R9 b).
- **`tests/git-hygiene.test.js`,** sobre repos de prueba con un remoto desnudo:
  - un worktree fusionado y viejo se quita, y su rama también;
  - uno sin fusionar se queda y se nombra una sola vez;
  - uno sucio, uno `locked` y uno reciente sin commits propios se quedan;
  - uno limpio con un `.env` ignorado se queda y su línea lo dice; uno limpio con solo `node_modules` ignorado se quita;
  - uno limpio con solo `plugins/aether/tsconfig.json` y `plugins/aether/.claude-plugin/types/` ignorados se quita; uno con `.superpowers/` ignorado se conserva y se nombra una vez;
  - la línea `conservado: archivos ignorados` del `.env` sale en el primer barrido y no en el segundo con la misma punta, y vuelve si la punta cambia;
  - un worktree bajo `<checkout>/.aether/` se queda (R2 c);
  - una rama con commits propios ya en `main` se quita aunque sea de hoy;
  - `aether/<corrida>/task-1` contenida en `main` se queda mientras exista `.aether/runs/<corrida>` y se borra cuando ya no existe (R3 e);
  - un worktree en uso se queda: por el `cwd` de quien barre, por la marca de una sesión viva y por un proceso falso en un `/proc` de prueba;
  - R5 avanza cuando el proceso de la propia sesión que barre tiene su `cwd` en el checkout principal y el Lead hizo `cd` a un worktree (lanzado en el checkout principal); no avanza si otro proceso de claude tiene su `cwd` ahí;
  - `touchSession` guarda el `cwd`, y una marca sin `cwd` se lee sin error;
  - tras un `git merge` local a `main` sin `push` no se quita nada; tras el `push`, sí (R1);
  - con remoto sin `origin/HEAD`, `origin/main` ni `origin/master` y con `main` local adelantado, no se quita nada y la línea lo dice; en un repo sin remoto no hay fetch ni línea de fetch fallido (R1);
  - un worktree limpio con solo `packages/x/node_modules/` ignorado se quita (R2 b);
  - `staging` y `gh-pages` contenidas en `main` se quedan, locales y remotas (R3 a, R8);
  - los nombres protegidos y las ramas publicadas se quedan;
  - con el checkout en otra rama, `-d` falla y `update-ref` borra solo la punta comprobada;
  - el checkout avanza estando limpio en `main`, y no avanza sucio, en otra rama o con otra sesión ahí;
  - con autorización de `push`, una rama remota con commits propios, empujada una sola vez y fusionada a `main` con commit de fusión, se borra en el mismo barrido que sigue al `push` de `main`, aunque su ref de seguimiento tenga una sola entrada de reflog y sea de hoy;
  - con autorización de `push`, una rama remota recién empujada sin commits propios (punta en la línea de primeros padres de `main`, ref de menos de 24 h) no se borra; con la ref de más de 24 h, sí; y una que llegó por avance rápido hoy tampoco se borra hasta pasadas las 24 h;
  - la rama remota se borra solo con autorización de `push` (probado con una autorización registrada y sin ella, con el `session_id` de la entrada) y si no se lista con su comando;
  - lo no fusionado se nombra en el primer barrido y no en el segundo con la misma punta, y vuelve a nombrarse si la punta cambia (R10);
  - `--dry-run` no cambia nada;
  - un fetch que falla no detiene el barrido.
- **Pruebas de los disparadores:**
  - `approve` quita el worktree y la rama de un delegado de Claude y la unidad de uno externo, y no quita nada con pruebas en rojo; el del delegado de Claude se quita con el checkout en una rama de trabajo y con `main` local sin empujar, es decir, con el HEAD del delegado fuera de `origin/main` y dentro del HEAD del checkout;
  - `approve` de una unidad externa conserva otra unidad de la misma corrida que sigue en curso y la carpeta de la corrida;
  - `approve` no quita el worktree de un intento anterior de la misma tarea ni el de una tarea `infeasible`; con un worktree sucio o con `.env` ignorado, conserva el del delegado y `cleanup` dice por qué;
  - el arranque corre una vez por marca y pone la línea en `systemMessage`;
  - el `PostToolUse` de un `git push` corre el barrido y el de `git status` no;
  - en una sesión sin Lead de Aether, ni el arranque ni el `PostToolUse` de un `git push` hacen `fetch`, escriben marca ni dan línea.
- Antes de la entrega: `node --test` de los archivos tocados y `npm run check` completo en la rama.

## Convivencia con la rama 061

La rama `feat/061-lessons-settle` (lecciones) toca `session-start.js`, `continuity-hook.js`, `using-aether/SKILL.md`, `docs/decisions.md` y el rango «A1–A<n>». Al unir las dos ramas, la decisión de esta queda después de la de 061 y se repiten las pruebas.
