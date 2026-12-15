---
title: Archivos del proyecto, skills y continuidad
description: La regla de AGENTS.md y CLAUDE.md, el mapa de .aether/, los cuatro tipos de skills, la continuidad de sesión y el ordenado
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

Para descargar skills externas se utiliza `npx skills add`. Como medida de seguridad ante riesgos de cadena de suministro:
- La lista de autores de confianza empieza vacía.
- Mientras la lista esté vacía, o ante autores no registrados, toda instalación se clasifica como acción irreversible bajo la clase `skill-install`.
- Si se activa `skill-install`, el comando se anota en `pending.jsonl` y queda en espera del sí explícito del dueño.
- El dueño puede agregar autores de confianza mediante `aether-autonomy trust`.
- Bajar skills de forma global con `-g` o desde URLs arbitrarias siempre requiere la confirmación explícita del dueño.

### Asignar skills a una tarea

Durante el diseño del plan, `/aether:design` pasa las skills disponibles en el proyecto (`name` y `description` desde `.agents/skills/` y `.claude/skills/`) al Writer y al Judge para que las tareas en `tasks.md` lleven `Skills:` (hasta 3 por tarea) donde resulte pertinente.

El Lead puede asignar hasta 3 skills a cada tarea de un agente o delegado externo:
- En `tasks.md`, se indican las skills con el campo `Skills:` (por ejemplo, `Skills: erebus-ui, patron-api`).
- Al compilar briefs o delegar la tarea, se genera la línea `AETHER-SKILLS:` y se adjunta el contenido completo de las skills directamente en el encargo para que cualquier harness disponga de ellas.

Con el reparto automático, las skills del proyecto que coinciden llegan solas a los delegados y a las unidades de un plan: hasta 3 por tarea, primero las nombradas a mano. En `/aether:design`, el agente de solo lectura `skill-scout`, en Haiku, lee la tarjeta de intención y devuelve hasta 3 temas de búsqueda, sobre cualquier materia. `/aether:design` busca las skills de esos temas, revisa las de autores de confianza y las instala solo en el proyecto (nunca en global y sin confirmarlas en git). Las demás quedan en la lista del dueño: el resultado trae un campo `skills`, y un autor que no es de confianza se anota en `.aether/pending.jsonl` con la clase `skill-install`. La búsqueda consulta primero a cada autor de confianza (`find <consulta> --owner <autor>`) y después a todo el registro, y una skill descargada espera su revisión en `.aether/tmp/skill-review/` dentro del proyecto y se borra al terminar la revisión.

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

- **Captura y resolución:** Los veredictos `fix` en delegados (`aether-delegate verdict`), el ladder de swarm (`aether-wt ladder`) y las resoluciones de revisión final agregan capturas a `.aether/lessons-pending.jsonl`, la lista de pendientes del checkout principal. Está excluida de git y la comparten todos los worktrees. Antes del informe de cierre, el Lead resuelve una por una, desde el worktree del trabajo: `aether-lessons pending` las imprime en JSON, cada una con un id corto; `aether-lessons ingest --keep <id>` consolida una regla reutilizable en el libro por regla normalizada y alcance (`hits += 1`), y `--drop <id>` descarta un hallazgo sin registrarlo. Los hallazgos que no se nombran se quedan en la lista. Para conservar un hallazgo con otras palabras, el Lead registra la regla reformulada con `aether-lessons record` y luego suelta el original con `--drop`.
- **Recordatorio y línea de arranque:** En el Stop, el Lead recibe un recordatorio una vez por hallazgo y por sesión, con los mismos pasos. La línea de arranque nombra `aether-lessons pending` en lugar de `ingest`, y la persona también la ve, porque entra en `systemMessage`.
- **Dónde vive el libro:** `.agents/lessons.jsonl` se lee y se escribe en el worktree desde donde se ejecuta el comando, no siempre en el checkout principal. Una regla guardada en una rama llega a `main` cuando esa rama se fusiona. La inyección a los delegados y la compilación del plan de swarm leen el libro del worktree desde el que corren. En un repositorio con un solo checkout no cambia nada.
- **Inyección quirúrgica:** Solo se inyectan hasta 5 reglas activas (<= 1 500 caracteres) cuyo alcance coincida con los archivos tocados (`*` o globs de `Owns`) al compilar briefs de swarm y al lanzar delegados de edición (`aether-lessons match`).
- **Escalera de promoción y poda:** `aether-lessons candidates` señala reglas listas para promover (`hits >= 2` hacia skill en `.agents/skills/`, `hits >= 3` hacia `AGENTS.md` o guard); `aether-lessons promote` las marca promovidas. `aether-lessons prune` retira reglas obsoletas de 1 hit (> 90 días) o de alcance inexistente (`dead-scope`).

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

## Páginas relacionadas

- [Autonomía](../../guide/autonomy.md): permisos, topes y acciones irreversibles.
- [Componentes](../../reference/components.md): mapa completo de agentes, skills, hooks y workflows.
- [English version](../../guide/project-files-and-skills.md): this same guide in English.
