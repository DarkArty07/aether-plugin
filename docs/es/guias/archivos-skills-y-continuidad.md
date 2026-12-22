---
title: Archivos del proyecto, skills y continuidad
description: La regla de AGENTS.md y CLAUDE.md, el mapa de .aether/, los cuatro tipos de skills, la continuidad de sesión, el ordenado y la higiene de git
order: 211
---

# Archivos del proyecto, skills y continuidad

Esta guía explica la organización formal de archivos y la continuidad entre sesiones en Aether: cómo estructurar las instrucciones del proyecto, el mapa del directorio local `.aether/`, cómo se gestionan y asignan las skills, cómo funciona la continuidad para saber dónde se quedó el trabajo y cómo ordenar proyectos desordenados.

## La regla de los archivos

Aether organiza las instrucciones del proyecto en tres niveles para que cualquier agente o harness encuentre lo necesario sin sobrecargar el contexto:

1. `AGENTS.md` es el mapa que lee cualquier agente al entrar al proyecto. Define el propósito general, la arquitectura, las reglas de desarrollo y las convenciones compartidas por los agentes, delegados y unidades de swarm.
2. `CLAUDE.md` y `GEMINI.md` comienzan con `@AGENTS.md` más lo que es solo de Claude o de Gemini/Antigravity. Las directivas generales van en `AGENTS.md` para que todos los harnesses externos también las lean; en `CLAUDE.md` o `GEMINI.md` solo se colocan directivas exclusivas de cada harness. Si esos archivos constan únicamente de `@AGENTS.md`, los harnesses externos reciben `AGENTS.md` de forma directa.
3. Las reglas especializadas por ruta se guardan en `.claude/rules/`. Estos archivos modulares cargan automáticamente según el archivo que toca Claude Code, manteniendo el contexto enfocado en lo que se está editando.

`CLAUDE.md`, `GEMINI.md` y `AGENTS.md` siguen un tope de 200 renglones. Si alguno supera los 200 renglones (o si `CLAUDE.md` o `GEMINI.md` omite `@AGENTS.md`), el hook del Lead muestra un aviso informativo. Este tope solo avisa y nunca bloquea tu trabajo.

## El mapa de .aether/

El estado local en tiempo de ejecución, los briefs temporales y las copias de trabajo viven en la carpeta `.aether/` en la raíz del proyecto. Este directorio está ignorado por el control de versiones y nunca va a git.

La estructura interna sigue el mapa definido en `plugins/aether/lib/tree-map.js`. Cada proyecto en el que corre Aether incluye un archivo `.aether/README.md` que documenta esta distribución:

| Ruta | Contenido | Escritor | Duración | En Git |
|---|---|---|---|---|
| `README.md` | Mapa del directorio de estado .aether y políticas | aether-session-start | permanente | nunca |
| `autonomy/` | Permisos de autonomía, corridas, topes y diarios | aether-autonomy | permanente | nunca |
| `continuity/` | Notas de continuidad de sesión agnósticas de harness | aether-session-start, aether-continuity | 30 días o al fusionar rama | nunca |
| `broken-runs/` | Estado en cuarentena de corridas corruptas o interrumpidas | aether-plan | hasta limpiar | nunca |
| `pending.jsonl` | Registro de comandos irreversibles pendientes del sí del dueño | aether-guard | permanente | nunca |
| `lessons-pending.jsonl` | Hallazgos autocapturados de delegados y swarm pendientes de resolver con `aether-lessons ingest --keep` o `--drop`; en el checkout principal, compartida por todos los worktrees | aether-delegate, aether-wt, aether-report | hasta resolverlos | nunca |
| `lessons-cases.jsonl` | Casos de hallazgos capturados: uniones, separaciones, vínculos con issues, cierres y reglas del Lead | aether-lessons | permanente | nunca |
| `lessons-delivery.jsonl` | Qué reglas recibió cada unidad de delegado y de swarm, o cuáles se omitieron | aether-delegate, aether-wt | permanente | nunca |
| `lessons-archive.jsonl` | Archivo reversible de hallazgos resueltos y reglas retiradas, restaurable con aether-lessons restore | aether-lessons | permanente | nunca |
| `runs/` | Directorios de estado de corridas activas y completadas | aether-plan | hasta limpiar | nunca |
| `worktrees/` | Copias de trabajo de unidades de una corrida (<run>/<task>) | aether-wt | hasta el fin de la corrida | nunca |
| `worktrees/lanes/` | Copias de trabajo desechables para llamadas de lectura (<run>/<call>) | aether-lane | hasta el fin de la llamada | nunca |
| `worktrees/exams/` | Copias de trabajo desechables donde corren exámenes (<feature>-<id>) | aether-exam | hasta el fin del examen | nunca |
| `work/seats/` | Trabajo y copias de trabajo de rondas de seats (<id>/) | aether-lane | 7 días | nunca |
| `work/delegates/` | Trabajo y copias de trabajo de delegados en otros harnesses (<id>/) | aether-delegate | 7 días | nunca |
| `tmp/` | Briefs temporales, paquetes y mensajes de seats | aether-plan, aether-wt, aether-lane | 24 horas | nunca |
| `exam/` | Examen de aceptación oculto mientras lo redacta el Examiner | Examiner | hasta el fin de la corrida | nunca |
| `lanes/` | Copias de trabajo heredadas de lanes (migradas a worktrees/lanes/) | legacy | migradas al arrancar | nunca |
| `exams/` | Copias de trabajo heredadas de exámenes (migradas a worktrees/exams/) | legacy | migradas al arrancar | nunca |
| `seats/` | Trabajo heredado de seats (migrado a work/seats/) | legacy | migrado al arrancar | nunca |
| `delegates/` | Trabajo heredado de delegados (migrado a work/delegates/) | legacy | migrado al arrancar | nunca |

### Limpieza de arranque y migración

Al iniciar una sesión, Aether ejecuta una limpieza de arranque automática:
- Los briefs y archivos temporales de `tmp/` se eliminan tras 24 horas.
- El trabajo de diseño en `work/seats/` y de delegados en `work/delegates/` se conserva 7 días antes de borrarse.
- Las notas de continuidad antiguas de más de 30 días se podan.

Si se detectan carpetas de una versión anterior (`lanes/`, `exams/`, `seats/` o `delegates/`), la migración las traslada a su nueva ubicación en el arranque sin borrar nada. La migración se aplaza si hay una sesión activa o escrituras recientes, garantizando una migración que no pierde trabajo ni altera copias de trabajo en curso.

## Los cuatro tipos de skills

Las skills aportan conocimientos, flujos y herramientas reutilizables para los agentes. En Aether se clasifican en cuatro tipos según su alcance:

1. **Skills canónicas del plugin:** Vienen integradas en Aether (como `aether:art-direction`, `aether:tidy` y `aether:skills`). Son de solo lectura y no se editan.
2. **Skills permanentes del dueño:** Se guardan globalmente en `~/.agents/skills/`. Están disponibles para todos los proyectos del dueño.
3. **Skills de proyecto:** Se ubican en `.agents/skills/` dentro del repositorio, van en git y se comparten con el equipo. El Lead puede crearlas y editarlas con autonomía.
4. **Skills bajadas:** Se descargan desde registros públicos con `npx skills add` a `.agents/skills/` y quedan anotadas en `skills-lock.json`. No se editan directamente para preservar su integridad; para modificar una skill bajada o del plugin, se copia con otro nombre en `.agents/skills/` y se edita esa copia.

Para mantener la compatibilidad con Claude Code, en `.claude/skills/` se genera un enlace simbólico a cada skill de `.agents/skills/` (o una copia si el enlace no es soportado).

### Descarga y autores de confianza

Para descargar skills externas se utiliza `npx skills add`. Como medida de seguridad ante riesgos de cadena de suministro, el filtro es la revisión, no el autor:
- Aether instala una skill que encontró solo si `aether:skill-reviewer` lee todos sus archivos y la aprueba, y si pasan los bloqueos fijos (nada que toque la configuración de Claude Code ni que pida saltarse `aether-guard`). Una skill que falla cualquiera de los dos no se instala, y sus motivos quedan registrados.
- La lista de autores de confianza empieza vacía, y `aether-autonomy trust` sigue agregando autores a ella. Ya no bloquea una instalación: solo define el orden en que se pregunta a los autores, de modo que una skill de un autor fuera de la lista se instala si pasa la revisión.
- Todo `npx skills add` manual, sea del autor que sea, es una acción de la clase `skill-install`. Si es para el proyecto, con `enforce` (lo que pone el lanzador) se rechaza y se anota en `pending.jsonl`, y en el siguiente inicio de sesión la misma revisión decide: si la aprueba, se instala en el proyecto; si no, no se instala. En modo `log` el comando corre tal cual, sin esa revisión, y el siguiente inicio solo borra su entrada.
- Bajar skills de forma global con `-g`, a una carpeta permanente (`~/.agents/skills/`, `~/.claude/skills/`) o desde URLs arbitrarias siempre requiere la confirmación explícita del dueño, sin importar la confianza en el autor. Esa petición espera tu sí y nunca se drena.

### Búsqueda autónoma e instalación en el proyecto

Aether busca skills por sí mismo, sin que ningún modelo decida si conviene buscar, en tres momentos:
- al iniciar una sesión de Aether en un proyecto;
- en cada diseño, corto o completo (`/aether:design`);
- al iniciar una tarea delegada que edita.

Al iniciar la sesión y al arrancar un delegado que edita, la búsqueda corre en segundo plano (`aether-plan skills auto`), así que ninguno de los dos espera a que termine. En el diseño, los mismos pasos corren dentro de `/aether:design`, que sí espera su resultado y lo informa en su campo `skills`. Cada búsqueda sigue los mismos pasos:
1. **Temas por regla.** Los temas salen de los manifiestos de dependencias del proyecto (como `package.json`, `requirements.txt` o `project.godot`), de sus extensiones de archivo y del texto de la tarea o de la tarjeta de intención. `aether-plan skills topics` los deriva sin modelo, y la regla no se limita a una lista fija. `aether:skill-scout` puede añadir temas, pero nunca quitar los de la regla ni dejar la búsqueda vacía cuando la regla produjo alguno.
2. **Como máximo 3 temas por momento**, primero los de la regla. La regla reparte los lugares en este orden: lo que nombra el texto, los temas prácticos de `config/skills.json`, el lenguaje o motor del proyecto, las tecnologías conocidas de sus paquetes (los `techTerms` de ese archivo, así que `@angular/core` da `angular`), las demás tecnologías que muestran sus archivos (como `.sql` o `Dockerfile`) y, al final, los demás paquetes que usa. Un paquete que solo sirve para desarrollar (`devDependencies`, un grupo de dependencias de `pyproject.toml`) cuenta solo si es una tecnología conocida o si el texto lo nombra, y una declaración de tipos (`@types/*`) no cuenta nunca. Un tema que ya cubre una skill instalada en el proyecto no se busca.
3. **La mejor candidata por tema.** Cada tema conserva solo su mejor candidata: se pregunta primero a los autores de confianza y después al resto del registro, en el orden que devuelve.
4. **Revisión.** La candidata pasa la etapa de código, los bloqueos fijos y `aether:skill-reviewer`. Solo se instala una skill que pasa.
5. **Ámbito del proyecto.** Una instalación va solo a `.agents/skills/<nombre>` del proyecto actual. No se escribe nada en `~/.agents/skills/` ni en `~/.claude/skills/`, y la skill no se confirma en git. Una instalación revisada en el proyecto no se anota en `.aether/pending.jsonl` y no la bloquea `aether-guard`.

Dos cachés mantienen bajo el coste de revisión:
- **Temas cubiertos** no se vuelven a buscar mientras una skill del proyecto los cubra.
- **Skills rechazadas** se guardan en caché por huella de su contenido, con sus motivos, en `skills/rejected.jsonl` dentro del directorio de datos. El mismo contenido no se vuelve a revisar; un contenido cambiado sí.

Las entradas manuales de proyecto en el `pending.jsonl` de cada proyecto se drenan por la misma revisión al iniciar cada sesión. Una entrada instalada, verificada o rechazada sale de la lista; una cuya revisión no pudo correr espera al siguiente inicio. Las entradas globales o permanentes no se drenan: esperan tu sí.

Los resultados aparecen en dos sitios, con las mismas palabras. Al iniciar la sesión, una línea informa de las ejecuciones en segundo plano que aún no se te habían contado: cada skill instalada con su proyecto y el comando exacto para quitarla (`rm -rf .agents/skills/<nombre> .claude/skills/<nombre>`), cada skill rechazada con sus motivos, la última búsqueda que falló y la última entrada de `pending.jsonl` que sigue en espera. Esa línea se recorta para que quepa en el inicio. El brief final lleva completa la línea de su propia sesión, con `aether-report --skills --line`. Un fallo de red o la falta del CLI `claude` se registra como error de la ejecución, y la sesión, el diseño o el delegado continúan. Si se define `AETHER_AUTO_SKILLS=0` en el entorno, no se lanza la búsqueda en segundo plano.

### Asignar skills a una tarea

Durante el diseño del plan, `/aether:design` pasa las skills disponibles en el proyecto (`name` y `description` desde `.agents/skills/` y `.claude/skills/`) al Writer y al Judge para que las tareas en `tasks.md` lleven `Skills:` (hasta 3 por tarea) donde resulte pertinente.

El Lead puede asignar hasta 3 skills a cada tarea de un agente o delegado externo:
- En `tasks.md`, se indican las skills con el campo `Skills:` (por ejemplo, `Skills: erebus-ui, patron-api`).
- Al compilar briefs o delegar la tarea, se genera la línea `AETHER-SKILLS:` y se adjunta el contenido completo de las skills directamente en el encargo para que cualquier harness disponga de ellas.

Con el reparto automático, las skills del proyecto que coinciden llegan solas a los delegados y a las unidades de un plan: hasta 3 por tarea, primero las nombradas a mano. En `/aether:design`, primero van los temas de la regla, y el agente de solo lectura `skill-scout`, en Haiku, puede añadir temas a partir de la tarjeta de intención, hasta 3 temas en total; nunca quita un tema de la regla. El diseño busca esos temas, revisa la mejor candidata de cada uno e instala solo en el proyecto las aprobadas (nunca en global y sin confirmarlas en git). El resultado trae un campo `skills` con lo instalado y lo rechazado. La búsqueda consulta primero a cada autor de confianza (`find <consulta> --owner <autor>`) y después a todo el registro, y una skill descargada espera su revisión en `.aether/tmp/skill-review/` dentro del proyecto y se borra al terminar la revisión.

### Refuerzo y desempeño de skills

Todos los avisos de refuerzo de skills son mensajes informativos no bloqueantes que corren sin llamar a modelos. Ninguno de estos avisos detiene llamadas a herramientas, ediciones ni el lanzamiento de delegados:

- **Búsqueda por señales visibles en temas prácticos:** Al redactar una tarjeta de intención (`specs/NNN-<tema>/intent.md`) o durante el primer arranque de Aether en un proyecto nuevo, se detectan señales visibles (archivos de cuadernos, dependencias o palabras clave configuradas en `config/skills.json`). Si no hay una skill instalada que cubra ese tema práctico, el Lead recibe un aviso informativo que le sugiere cargar `aether:skills` y buscar o crear una skill antes del plan.
- **Ubicación de skills y carga de aether:skills:** Cuando el Lead crea o edita una skill de proyecto como carpeta real fuera de `.agents/skills/` (por ejemplo en `.claude/skills/`), o sin haber cargado `aether:skills` en la sesión, recibe un aviso que le recuerda que la carpeta real debe residir en `.agents/skills/` (con enlace en `.claude/skills/`) y le indica cargar `aether:skills`.
- **Hallazgos repetidos en delegados entre tareas y sesiones:** Tras un veredicto de corrección en una tarea de delegado, Aether compara los hallazgos sobre el mismo archivo entre distintas tareas y sesiones mediante similitud de palabras normalizadas contra el umbral fijado en `config/skills.json`. Si el mismo fallo se repite, el Lead recibe un aviso para valorar crear una skill de proyecto que resuelva ese problema recurrente.
- **Skills sugeridas al lanzar un delegado:** Aether ya no las sugiere con una nota. Al lanzar un delegado, las skills del proyecto que coinciden con el encargo o con las rutas de `AETHER-OWNS` se añaden solas al brief, hasta 3 y primero las nombradas a mano, y una skill que no se puede cargar se omite sin bloquear el lanzamiento.
- **Skills sin uso a 30 días computando cargas del Lead:** El aviso de arranque sobre skills inactivas identifica skills de proyecto sin uso en los últimos 30 días. Este cómputo incluye tanto las skills pasadas a agentes (`Skills:` o `AETHER-SKILLS:`) como las cargas directas de la herramienta `Skill` por parte del Lead, garantizando que las skills cargadas habitualmente por el Lead nunca se marquen para retirar.
- **Inspección del desempeño con `aether-report --skills`:** Ejecuta `aether-report --skills [--repo <ruta>] [--since <ms|iso>] [--until <ms|iso>] [--session <id>]` en cualquier terminal para examinar las skills creadas, descargadas, cargadas por el Lead y usadas por agentes (delegados y enjambre), junto con los avisos emitidos, agrupados por proyecto y periodo (`--repo` elige el proyecto, `--since` y `--until` acotan el periodo y `--session` filtra una sesión). Funciona en modo de solo lectura sobre `<dataDir>/skills/*.jsonl`, nunca lee transcripciones de conversación y deduplica copias de worktrees y skills confirmadas previamente en git.

## Lecciones de proyecto y registro de errores

El Lead registra los errores recurrentes, hallazgos de revisión y reglas del repositorio en `.agents/lessons.jsonl` (bajo git, compartido entre harnesses) con `aether-lessons`, desde el worktree del trabajo, y guarda el libro junto con ese trabajo.

- **Captura y resolución:** Los veredictos `fix` en delegados (`aether-delegate verdict`), el ladder de swarm (`aether-wt ladder`) y las resoluciones de revisión final agregan capturas a `.aether/lessons-pending.jsonl`, la lista de pendientes del checkout principal. Está excluida de git y la comparten todos los worktrees. Antes del informe de cierre, el Lead resuelve los hallazgos desde el worktree del trabajo. `aether-lessons ingest` sin bandera solo previsualiza: imprime los hallazgos pendientes agrupados en casos (un caso por defecto, con sus fuentes, fechas y dictámenes) y no escribe nada en el libro ni en la memoria. Ejecuta `aether-lessons recurrences` mientras los hallazgos siguen pendientes: muestra las reglas cuyo problema volvió después de entregarse; el silencio no es éxito. `aether-lessons ingest --keep <id>` (un id de caso `cas-` o de hallazgo `pen-`) y `record` (`aether-lessons record`) son lo que validan una regla reutilizable en la memoria del proyecto, `.agents/lessons.jsonl`: una regla por caso, con un acierto por cada trabajo distinto. `--drop <id>` archiva un hallazgo de forma reversible, y `aether-lessons restore --id <id>` lo devuelve. Los hallazgos que no se nombran se quedan en la lista. Para reformular un hallazgo, el Lead ejecuta una sola vez `aether-lessons record --rule '<rule>' --case <cas-id> --job <job> --scope <scope>`, con el alcance del caso que muestra la previsualización y un `--job` por cada trabajo que lista para ese caso (ninguno si no lista ninguno), y luego ejecuta `ingest --drop <cas-id>` mientras el caso sigue pendiente. Sin `--case` la regla nunca se vincula con su caso, sin `--job` nunca se propone y sin `--scope` se aplica a todas las tareas. El Lead registra sus decisiones sobre los casos con `aether-lessons case merge|split|link|close|show`: `case merge` une hallazgos en un solo caso, `case split` separa uno, y `case link <cas-id> --issue <n>` vincula un issue existente sin crearlo ni consultarlo. `case close <cas-id> --as corrected|dismissed` cierra un incidente, y una corrección no borra lo aprendido. `aether-lessons candidates` propone una skill de proyecto con dos trabajos y una regla o comprobación de proyecto con tres, y lista aparte las entradas sin identidad de trabajo.
- **Recordatorio y línea de arranque:** En el Stop, el Lead recibe un recordatorio una vez por caso y por sesión, con los mismos pasos. La línea de arranque nombra `aether-lessons pending` en lugar de `ingest`, y la persona también la ve, porque entra en `systemMessage`.
- **Dónde vive el libro:** `.agents/lessons.jsonl` se lee y se escribe en el worktree desde donde se ejecuta el comando, no siempre en el checkout principal. Una regla guardada en una rama llega a `main` cuando esa rama se fusiona. La inyección a los delegados y la compilación del plan de swarm leen el libro del worktree desde el que corren. En un repositorio con un solo checkout no cambia nada.
- **Inyección quirúrgica:** Solo se inyectan hasta 5 reglas activas (<= 1 500 caracteres) cuyo alcance coincida con los archivos tocados (`*` o globs de `Owns`) al compilar briefs de swarm y al lanzar delegados de edición (`aether-lessons match`).
- **Escalera de promoción y poda:** `aether-lessons candidates` señala reglas listas para promover (dos trabajos conocidos distintos hacia skill en `.agents/skills/`, tres hacia `AGENTS.md` o guard); `aether-lessons promote` las marca promovidas. `aether-lessons prune` retira reglas obsoletas de 1 hit (> 90 días) o de alcance inexistente (`dead-scope`).

## Continuidad

Aether mantiene la continuidad entre sesiones ante cortes de terminal, reinicios y compactaciones de conversación.

### Notas de sesión y privacidad

Durante una sesión del Lead, cada turno, compactación o finalización registra una nota de sesión agnóstica de harness en `.aether/continuity/` bajo la raíz del proyecto (con lectura perezosa de notas heredadas en `memory/continuity/` del directorio de memoria de Claude). El estado y la memoria compartidos entre harnesses residen en `~/.aether/` (`runs.jsonl`, `skills/trusted.json`, `exams/` y `~/.aether/memory/{OWNER.md,<repoKey>/MEMORY.md}`), administrados con `aether-memory` (`path`, `show`, `init-owner`, `link`) para enlazar de forma segura la memoria de Claude Code sin duplicarla.
- Qué guarda: el harness (`claude`, `agy` o `codex`), el último mensaje del Lead, el resumen de la última compactación, la rama git y commit actuales, fecha y hora, id de sesión y proceso, y motivo de corte o cierre.
- Privacidad: el texto de la conversación y las notas se guardan solo en la máquina del dueño dentro de `.aether/continuity/` (con respaldo heredado de `memory/continuity/`). Nunca salen del entorno local ni se envían a servidores externos.

### Aviso de arranque

Al abrir una nueva sesión, Aether examina la nota más reciente y presenta un aviso de 3 a 5 líneas con:
- Dónde se quedó el trabajo en la sesión anterior.
- Los cambios y commits en git desde la última sesión.
- Ramas con trabajo sin fusionar o tareas pendientes.
- Si la sesión anterior terminó de forma imprevista por un corte de terminal, el aviso lo indica y ofrece el comando para reanudarla:
  `claude --resume <id>`

### Poda de 30 días

Las notas no se acumulan indefinidamente. En cada arranque, la poda de 30 días elimina automáticamente notas con más de 30 días de antigüedad o de ramas ya fusionadas en la rama principal, conservando siempre la nota más reciente del proyecto.

## Ordenado con /aether:tidy

Con el tiempo, los proyectos acumulan archivos sueltos, configuraciones obsoletas o skills duplicadas. La skill `/aether:tidy` permite auditar y ordenar el proyecto con seguridad.

Al invocar `/aether:tidy`:
- Se detecta si `CLAUDE.md` no importa a `AGENTS.md` o si alguno supera los 200 renglones.
- Se localizan restos de versiones antiguas en `.aether/` y skills duplicadas entre `.agents/skills/` y carpetas personales.
- Sin confirmación previa, entrega un informe de solo lectura detallando lo que movería o borraría sin modificar ningún archivo.
- Aplicar los cambios requiere el sí explícito del dueño bajo la clase de protección `delete`, garantizando que nada se modifique sin tu consentimiento.

## Higiene de git

Cuando el trabajo llega a `main`, Aether ordena la basura de git que dejan las corridas y los delegados: worktrees enlazados y ramas locales que `main` ya contiene. La barrida es `aether-wt hygiene` y corre sola en una sesión de Lead, en estos momentos:
- al abrir la sesión, como máximo cada 10 minutos;
- después de una fusión a `main` o de un `push`;
- cuando `aether-delegate approve` fusiona un delegado, lo que quita el worktree y la rama de ese delegado;
- a mano: `aether-wt hygiene [--dry-run] [--no-fetch]`. `--dry-run` no quita ni mueve nada (sí hace el `fetch`; agrega `--no-fetch` para evitarlo).

**Qué quita.** Un worktree enlazado o una rama local cuyos commits ya contiene la referencia, cuando se cumplen todas estas condiciones:
- La referencia es `origin/main` si el repositorio tiene remoto, y la rama `main` local si no lo tiene. Con remoto, la barrida hace antes un `fetch` sin preguntas y con un límite de 15 segundos; si falla, usa el último `fetch` y lo dice.
- El worktree está limpio: sin cambios, sin fusión, rebase ni cherry-pick a medias, y no bloqueado.
- Sus archivos ignorados son solo regenerables: `node_modules`, `dist`, `build`, `coverage`, `.next`, `.turbo`, `.cache`, `__pycache__`, `.pytest_cache`, `.venv`, `target` y `.godot` (la caché de importación del editor de Godot) en cualquier nivel, el `tsconfig.json` y `.claude-plugin/types/` que Claude Code escribe en `plugins/*/` al cargar un plugin con `--plugin-dir`, y un `.aether/` en la raíz del worktree que esté vacío o solo tenga `tmp/` (los temporales de Aether, como los que deja una ronda de `/aether:design`).
- Nadie lo usa: ninguna sesión viva de Aether lo tiene como directorio de trabajo, y ningún proceso de harness corre dentro.
- No es reciente. Un worktree o una rama creados hace menos de 24 horas, sin commits propios, se quedan.

La rama se borra con `git branch -d`. Cuando git lo rechaza solo porque el checkout está en otra rama, la barrida la borra con `git update-ref -d` contra la punta que comprobó, que no hace nada si la rama se movió. La barrida nunca usa `-D` ni `--force`.

**Qué nunca toca.**
- El checkout principal, `main` y los nombres protegidos: `master`, `develop`, `dev`, `trunk`, `staging`, `production`, `prod`, `stable`, `gh-pages`, `release/*`, `hotfix/*` y el destino de `origin/HEAD`.
- Una rama local que tiene una rama remota del mismo nombre. Ese par sigue la regla del remoto.
- El trabajo sin fusionar. La barrida lo nombra una vez, la primera vez que ve esa punta, y calla hasta que la punta cambie.
- Un worktree con archivos ignorados que no son regenerables, como `.env`, una base local o un `.godot/export_credentials.cfg` (las claves y contraseñas de los ajustes de exportación de Godot, que el editor no regenera). Se queda, y la línea nombra la primera de esas rutas.
- Los worktrees bajo `.aether/`, que quita la limpieza de la propia corrida.

**Avance rápido del checkout principal.** Tras el `fetch`, el checkout principal avanza con `git merge --ff-only` solo cuando está en `main`, limpio, sin operación a medias, su `main` va detrás de la referencia de forma estricta y ninguna otra sesión trabaja en él. Si no, no se mueve, y la línea dice cuántos commits va atrás y por qué. Es el único paso parecido a un `pull` que Aether hace en el checkout principal.

**Ramas remotas.** Una rama remota fusionada en la referencia y no protegida se borra con `git push origin --delete <rama>` solo si un permiso de `push` cubre la sesión (`aether-autonomy check push`). Si no, la barrida la lista una vez con ese comando exacto. Cuenta como nueva, y se queda, la rama cuya punta está en la línea de primeros padres de la referencia (no llegó a `main` por un commit de fusión) y cuya referencia de seguimiento tiene menos de 24 horas: pudo empujarse hace poco para empezar trabajo. La que llegó a `main` por un commit de fusión se va en la misma barrida.

**La línea.** Cada barrida que tiene algo que decir imprime una línea, en español o en inglés como los demás avisos. Tiene esta forma: `Higiene de git: quité N worktree(s) y M rama(s) que main ya contiene; adelanté main X commit(s)`, seguida, cuando aplica, de `; no toqué K sin fusionar: a, b, c (+n)`. Al abrir sesión la línea va al mensaje del sistema; en los demás casos, al contexto del Lead. Una barrida sin nada que decir no imprime nada.

**No es la clase `delete`.** La clase `delete` del guard cubre borrar datos, o archivos y ramas fuera de los worktrees de la corrida. Quitar worktrees y ramas ya fusionados con `git worktree remove` y `git branch -d` es higiene de git, y no es `delete` (decisión A150). El guard no cambia: un `git branch -D` escrito en Bash sigue siendo `delete`.

**Otros harnesses.** La regla del dueño vive en `~/.aether/memory/OWNER.md`, el archivo compartido que Claude Code incluye y que los demás harnesses leen (decisión A147). Los demás harnesses siguen la misma regla con los mismos comandos de git. La barrida automática corre solo en sesiones de Lead de Aether; una sesión sin Lead no hace nada: ni `fetch`, ni marca, ni línea.

## Páginas relacionadas

- [Autonomía](../../guide/autonomy.md): permisos, topes y acciones irreversibles.
- [Componentes](../../reference/components.md): mapa completo de agentes, skills, hooks y workflows.
- [English version](../../guide/project-files-and-skills.md): this same guide in English.
