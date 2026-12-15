# Diseño corto 061: los hallazgos capturados se resuelven al cierre y el libro de lecciones viaja con el trabajo

## Intención

El dueño pidió en la spec 058 que el agente aprendiera de sus errores. El 2026-12-15 preguntó en qué quedó y mandó aplicar la recomendación del Lead:

- «en una de las recientes actualziaciones pedi que se mejorar el comprotamiento de aprendizje derrores yq ue los anotara el agetne los detectara etc. En que quedo eso?»
- «No ha nahabido parnedizjaes proque he usado poco. Que me reocmeindas hacer cambios y que no. Aprender errores hay que usarlo no?»
- «y sobre las lecciones aplica las reocmencaciones tu. como quedaria que cmabios harias?»

La recomendación que mandó aplicar, con las palabras que el Lead le dio: «Lecciones, un arreglo chico: que pasar los pendientes al libro no dependa de que alguien se acuerde» y «No rediseñar las lecciones».

Hechos en que se apoya (issue #370; código leído en `origin/main` 855af0b el 2026-12-15):

- La captura automática escribe en la lista de pendientes `.aether/lessons-pending.jsonl` del checkout principal desde tres puntos: `plugins/aether/lib/delegate-task.js:1073`, `plugins/aether/lib/wt-ladder.js:155-161` y `plugins/aether/lib/report.js:1013`.
- Nada pasa los pendientes al libro: `ingestPending` (`plugins/aether/lib/lessons.js:166`) solo se llama desde `aether-lessons ingest`. Pasa todas las líneas juntas y borra el archivo; una línea que otra sesión agrega entre la lectura y el borrado se pierde.
- Los pendientes que existen hoy son instrucciones de una tarea («solo se inspeccionaron ciertas líneas, revisa tales archivos»), no reglas del proyecto: pasarlos todos sin revisar llenaría de ruido un archivo que va en git y que se inyecta a los delegados.
- El libro se lee y se escribe siempre en el checkout principal: `lessonsPath(mainRoot)` (`lessons.js:32`), con `mainRoot` resuelto en `main` (`lessons.js:424`), en `delegate-task.js:754-758`, en `plan-compile.js:468` y en `session-start.js:647`. Cuando el Lead trabaja en un worktree, que es la regla del dueño, una lección registrada queda como cambio sin guardar del checkout principal y no entra a la rama del trabajo.
- El aviso de arranque es un conteo que solo recibe el Lead (`session-start.js:643-648`, `:669`); no entra en `systemMessage` y es de lo primero que se recorta (`:690-694`).
- El aviso de Stop ya existe para otra cosa: `plugins/aether/lib/continuity-hook.js:118-131` devuelve `additionalContext` con los resultados de delegados sin veredicto, una vez por resultado, y lo anota en `notifiedUnverdicted`.
- En la práctica: desde la 0.51.0 hubo 19 veredictos de delegados, todos `approved`; no existe `.agents/lessons.jsonl` en ningún proyecto del dueño, y los 3 pendientes de otro repositorio llevan desde el 2026-12-14 sin pasar.

## Requisitos

- **R1. Listar.** `aether-lessons pending` imprime en JSON los hallazgos de la lista de pendientes, cada uno con un id corto y estable (`pen-` más los primeros 8 hexadecimales del SHA-1 de su alcance, su regla normalizada y su `at`), su alcance, regla, causa, evidencia, harness y fecha. Con la lista vacía imprime `{"pending":[]}` y sale con 0. Dos líneas con el mismo id cuentan como un hallazgo y se resuelven juntas.
- **R2. Resolver uno por uno.** `aether-lessons ingest` acepta `--keep <id>` y `--drop <id>`, repetibles como `--scope`. Los de `--keep` pasan al libro igual que hoy (`recordLesson`), los de `--drop` salen de la lista sin registrarse, y los que no se nombran se quedan en la lista. Un id que no existe sale con código 1, nombra los ids desconocidos y no cambia nada. El mismo id en las dos banderas, o cualquiera de las dos junto con `--from`, sale con código 2 y el uso. Sin banderas conserva su significado de hoy: pasan todos.
- **R3. Sin pérdidas entre sesiones.** Ninguna resolución pierde un hallazgo que otra sesión captura mientras corre. `ingest` sin `--from`, con banderas o sin ellas, renombra primero la lista a una copia privada en la misma carpeta, trabaja sobre esa copia, devuelve a la lista los hallazgos que se quedan con un `append` por línea y borra la copia. Una captura que llega en medio cae en la lista nueva y se conserva. Cuando no se queda ningún hallazgo no se agrega nada y no se crea el archivo: tras un `ingest` sin banderas la lista no existe. El nombre de la copia lleva el pid y el instante del renombrado (`lessons-pending.jsonl.<pid>.<ms>.work`), y la edad de la copia se mide con ese instante, nunca con la fecha de modificación: un renombrado conserva la del último `append`, y una lista vieja daría una copia recién hecha que parece de días. Una copia con más de 10 minutos desde su renombrado es el resto de una corrida que murió: `pending` e `ingest` devuelven primero sus líneas a la lista y la borran; una copia más joven no se toca.
- **R4. El libro viaja con el trabajo.** El libro se lee y se escribe en el worktree del directorio desde donde se llama (`repoPaths(cwd).worktree`), no siempre en el checkout principal. Vale para todos los subcomandos de `aether-lessons` que leen o escriben el libro, incluido `prune` (su `git ls-files` y la revisión de alcances muertos corren en ese worktree, que es el que tiene los archivos de la rama), para la inyección al lanzar un delegado (el directorio del Lead), para la compilación del plan (el worktree de integración) y para el conteo de lecciones listas para promover del aviso de arranque. La lista de pendientes sigue en `.aether/` del checkout principal, compartida por todos los worktrees y excluida de git. En un repositorio con un solo checkout las dos carpetas son la misma y nada cambia.
- **R5. Recordatorio al cierre.** En el Stop de una sesión del Lead, cuando la lista tiene hallazgos de los que esa sesión no ha sido avisada, el `additionalContext` del hook lleva una línea de lecciones, después del aviso de delegados sin veredicto cuando hay los dos. Dice cuántos son y qué hacer, todo desde el worktree del trabajo: correr `aether-lessons pending`, conservar con `aether-lessons ingest --keep <id>` los que sean una regla reutilizable del proyecto (o registrarla con otras palabras con `aether-lessons record` y soltar el original), soltar los demás con `--drop <id>`, y guardar `.agents/lessons.jsonl` en la rama del trabajo. La nota de continuidad anota los ids avisados (`notifiedPendingLessons`), así que cada hallazgo se avisa una vez por sesión. Sale en español o en inglés como el aviso de delegados, y una falla de este aviso nunca impide escribir la nota.
- **R6. Aviso de arranque.** La línea de lecciones del arranque nombra `aether-lessons pending` en lugar de `aether-lessons ingest`, en los dos idiomas, y en `startup` entra también en `systemMessage`, para que la persona la vea. Conserva su lugar en el recorte por presupuesto.
- **R7. La regla del Lead.** En `plugins/aether/skills/using-aether/SKILL.md:166` la primera oración se reemplaza por estas dos, y la oración de `aether-memory` que la sigue se queda igual:
  «Before the closing report, from the work's worktree, settle the captured findings: `aether-lessons pending` lists them; keep each reusable project rule with `aether-lessons ingest --keep <id>` (reword it with `aether-lessons record`), drop the rest with `--drop <id>`, and commit `.agents/lessons.jsonl` with the work. Promote recurring lessons (`aether-lessons candidates`, `aether-lessons promote`) to a project skill or `AGENTS.md`.»
  Cada parte del arranque sigue dentro de sus 9.800 caracteres. Si la parte se pasa, solo se acorta este párrafo; ninguna otra regla de la skill se toca.
- **R8. Documentos.** Las dos guías (`docs/guide/project-files-and-skills.md`, sección «Project lessons and error memory», y `docs/es/guias/archivos-skills-y-continuidad.md`, su par) dicen quién resuelve los hallazgos y cuándo, dónde vive el libro y los subcomandos nuevos. `docs/reference/components.md` nombra `pending` en la fila de `aether-lessons`. `docs/decisions.md` gana la fila de esta decisión, con el siguiente número libre y las palabras del dueño citadas, y `docs/index.md` y las pruebas que fijan el rango «A1–A<n>» (hoy `A1–A148`; todas las que da `grep -rln "A1–A148" tests/`: `tests/docs-032.test.js`, `tests/docs-facts.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js` y `tests/aether-ext-docs.test.js`) se mueven con ella. `docs/changelog.md` gana su entrada.

## Supuestos

- **S1.** Los hallazgos los resuelve el Lead con su criterio; nada los pasa al libro por sí solo. Base: los pendientes reales son texto de una tarea, no reglas. Reversible.
- **S2.** El recordatorio es contexto, no un bloqueo del cierre: va por el mismo canal que el aviso de delegados sin veredicto. Reversible.
- **S3.** El recordatorio habla de todos los hallazgos del repositorio, no solo de los que capturó esa sesión: las líneas no guardan sesión y cualquier Lead puede resolverlos.
- **S4.** Una lección registrada en una rama no se ve en otra hasta que se fusiona, como cualquier archivo en git.
- **S5.** Las copias privadas con más de 10 minutos no entran en el conteo de los avisos; vuelven a la lista en el siguiente `pending` o `ingest`.
- **S6.** `ingest --from <archivo>` no toca la lista compartida: lee ese archivo como hoy y no lo borra.
- **S7.** Si una corrida de `ingest` muere después de registrar algún `--keep` y antes de borrar su copia, recuperar la copia devuelve esas líneas a la lista, y conservarlas de nuevo suma un hit de más. Se acepta: es raro, y el Lead puede soltarlas al verlas repetidas.

## Fuera

- Capturar los errores del propio Lead, los comandos que fallan o las correcciones del dueño: la memoria compartida y la auto-observación ya los cubren, y el dueño aceptó no rediseñar.
- Que `promote` cree la skill o la línea de `AGENTS.md`, y la poda automática.
- Filtrar las capturas mecánicas («la puerta falló», «el intento no terminó») y la doble captura de un mismo hallazgo: con R2 el Lead las suelta al resolver.
- El código de salida de `--max 0` y `--days x`.
- Portar el cambio a `aether-agy`, que es otro repositorio.
- Versión, etiqueta, fusión a `main` e instalación.

## Archivos y pruebas

- `plugins/aether/lib/lessons.js`: `pending`, las banderas de `ingest`, la copia privada y las dos raíces (libro en el worktree, pendientes en el checkout principal). `plugins/aether/bin/aether-lessons` solo si su uso lo pide.
- `plugins/aether/lib/delegate-task.js`, `plugins/aether/lib/plan-compile.js` (con su prueba de compilación desde un worktree de integración: el libro que lee es el de ese worktree) y `plugins/aether/lib/session-start.js`: la raíz del libro (R4) y el aviso de arranque (R6).
- `plugins/aether/lib/continuity-hook.js`: el recordatorio de Stop (R5).
- `plugins/aether/skills/using-aether/SKILL.md` y los documentos de R8.
- `tests/lessons.test.js`: ids de `pending`; `--keep`, `--drop` y hallazgos sin nombrar; id desconocido; banderas inválidas; una línea agregada entre el renombrado y la devolución sobrevive (la prueba usa una opción interna de `ingestPending`, `afterRename`, que se llama justo después del renombrado y donde la prueba agrega la línea); una copia privada de más de 10 minutos desde su renombrado se recupera; una lista con la fecha de modificación vieja que se acaba de renombrar no se devuelve por un `pending` concurrente; tras un `ingest` sin banderas que no deja nada la lista no existe; desde un worktree enlazado `record` escribe el libro de ese worktree y no toca el del checkout principal, la inyección de un delegado lanzado desde ese worktree lee ese libro, y los pendientes siguen compartidos; `prune` desde un worktree enlazado revisa los alcances contra los archivos de ese worktree; los textos nuevos del aviso de arranque.
- La prueba del Stop de continuidad que ya cubre los delegados sin veredicto: el recordatorio sale una vez por hallazgo y por sesión, en los dos idiomas, y convive con el otro aviso.
- La prueba del arranque de sesión: la línea de lecciones entra en `systemMessage` en `startup`, y el conteo de lecciones listas para promover se calcula con el libro del worktree desde donde arranca la sesión.
- Antes de la entrega: `node --test` de los archivos tocados y `npm run check` completo en la rama.

## Convivencia con la rama 060

Otra sesión construye la spec 060 (búsqueda de skills) al mismo tiempo. Si toca `using-aether/SKILL.md`, `session-start.js`, `docs/decisions.md` o `.specify/feature.json`, la que entre segunda a `main` fusiona `origin/main` en su rama, renumera su decisión y repite las pruebas.
