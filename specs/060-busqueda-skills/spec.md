# Búsqueda e instalación autónoma de skills en el proyecto

- Date: 2026-12-15
- Status: Draft
- Intent: [intent.md](intent.md)

## Criteria

- C1: El sistema busca skills de forma autónoma, sin consultar a ningún modelo si conviene buscar, en tres momentos: al iniciar una sesión de Aether en un proyecto, en cada diseño (corto o completo) y en cada tarea delegada que edita. «lo que me molesta es que no las busque», «esos tres son buenos». Evidencia: pruebas automatizadas que ejecutan los tres momentos con un stub de búsqueda y verifican que la búsqueda se dispara en todos ellos sin intervención ni veto de un modelo.
- C2: Los temas de búsqueda se derivan por regla de los archivos y dependencias del proyecto (manifiestos como `package.json`, `requirements.txt` o `project.godot`, y extensiones de archivo) y del texto de la tarea o la tarjeta de intención, sin limitarse a una lista fija de 6 temas; el explorador puede añadir temas, pero nunca quitar los generados por la regla ni dejar la búsqueda vacía cuando la regla produjo temas. «lo que no quiero es apelar al sesgo de los modelos de "Lo se todo" y por eso no me instalar las skills quiero corregir eso». Evidencia: pruebas con proyectos sintéticos y distintos textos de tarea/tarjeta donde la regla produce temas y un explorador que devuelve vacío o intenta filtrarlos no impide que se busquen.
- C3: Por cada tema se instala únicamente la mejor skill que devuelva la búsqueda, con un máximo de 3 temas por momento. «La mejore de la busqueda». Evidencia: pruebas con respuestas de búsqueda de múltiples candidatos y más de 3 temas que verifican que se procesan como máximo 3 temas y se instala solo la mejor candidata por tema.
- C4: El sistema instala skills exclusivamente en el ámbito del proyecto actual; nunca instala de forma autónoma para todos los proyectos ni deja skills permanentes en `~/.agents/skills/` o `~/.claude/skills/`. «Que vaya por proyectos por todos los poryectos no me convence. Porque siempre trabajo en individulizacion de proyectos.» Evidencia: pruebas que verifican que toda instalación autónoma escribe únicamente en el directorio de skills del proyecto y deja intactos los directorios globales del usuario.
- C5: La revisión de seguridad y contenido por `aether:skill-reviewer` (leyendo todos los archivos de la skill) junto con los bloqueos fijos existentes (nada que toque la configuración de Claude Code ni pida saltarse `aether-guard`) es el único filtro de instalación; la lista de confianza deja de ser barrera y solo prioriza a qué autores se consulta primero, y toda skill rechazada no se instala. «Necesito que se instalen de manbera autonoma skills a pesar de noe star en la lista de confianza yo no tengo tiempo de ahce runa lsita de confianza», «Si exacti dejha de ser barrera». Evidencia: pruebas con skills de autores fuera de la lista de confianza que verifican que se instalan si pasan la revisión y los bloqueos fijos, que se rechazan si fallan cualquiera de los dos, y que los autores de confianza se priorizan en el orden de búsqueda.
- C6: El sistema evita repetir trabajo y gasto de revisión innecesario: un tema que ya cuenta con una skill instalada en el proyecto no se vuelve a buscar, y una skill rechazada no se vuelve a revisar mientras su contenido no cambie. «no apsa nada que revise. se considera ese gasto que debe ser poco a mi parecer». Evidencia: pruebas que ejecutan dos rondas consecutivas y verifican que ni un tema ya cubierto ni una skill rechazada con contenido sin cambios vuelven a invocar la búsqueda o al revisor, mientras que un cambio de contenido sí vuelve a revisarse.
- C7: El dueño recibe un aviso de una línea al iniciar la sesión y otra en el brief final con lo que se instaló y en qué proyecto, lo que se rechazó y por qué, y el comando exacto para quitar cada skill instalada. «Si esta bien ese aviso». Evidencia: pruebas que inspeccionan la salida de inicio de sesión y el brief y comprueban que incluyen las instalaciones con proyecto y comando de desinstalación, y los rechazos con su motivo.
- C8: Instalar una skill en el proyecto tras superar la revisión deja de tratarse como acción irreversible: ni `aether-guard` ni `.aether/pending.jsonl` la bloquean; la clase `skill-install` se reserva únicamente para instalaciones globales (todos los proyectos) o permanentes solicitadas explícitamente por el dueño. «Necesito que se instalen de manbera autonoma skills a pesar de noe star en la lista de confianza», «Que vaya por proyectos por todos los poryectos no me convence». Evidencia: pruebas de `aether-guard` y del flujo de instalación que verifican que la instalación en proyecto no genera entrada en `pending.jsonl` ni bloqueo, mientras que una instalación global o permanente sin permiso sí queda sujeta a `skill-install`.
- C9: Las tres skills actualmente pendientes (`wshobson/agents` / `nodejs-backend-patterns`, `gamedev-skills/awesome-gamedev-agent-skills` / `godot-ui-control` y `github/awesome-copilot` / `github-issues`) pasan por la revisión y se instalan en su proyecto correspondiente si la aprueban. «Necesito que se instalen de manbera autonoma skills». Evidencia: registro de revisión de las tres skills pendientes e instalación efectiva en su proyecto para las aprobadas (o registro del motivo de rechazo para las que no la pasen), sin dejarlas bloqueadas por lista de confianza.
- C10: La documentación y las pruebas del repositorio reflejan el nuevo comportamiento: se actualizan `skills/using-aether/SKILL.md` (tabla de clases y sección Skills), la skill `aether:skills`, `agents/skill-scout.md`, las guías en inglés y español y una nueva decisión en `docs/decisions.md`; las pruebas simulan búsqueda y revisión sin red ni llamadas pagadas, y `npm run check` pasa. «Adelante trabaklo». Evidencia: `npm run check` pasa en verde y los archivos de documentación listados contienen las reglas y la decisión actualizadas.

## User scenarios

### Escenario 1: Inicio de sesión en un proyecto sin skills para sus tecnologías
- **Dado** un proyecto con manifiestos (por ejemplo `package.json` o `project.godot`) y sin skills instaladas para esos temas.
- **Cuando** el dueño inicia una sesión de Aether en ese proyecto.
- **Entonces** el sistema deriva los temas por regla sin preguntar a ningún modelo, lanza en segundo plano la búsqueda de hasta 3 temas priorizando autores de confianza (enviando la mejor candidata de cada tema a `aether:skill-reviewer` y a los bloqueos fijos e instalando en el proyecto las aprobadas aunque su autor no esté en la lista de confianza), y muestra de forma síncrona el aviso de una línea con los resultados ya registrados de ejecuciones en segundo plano completadas (o indicando que la búsqueda se lanzó en segundo plano), mientras los resultados de esta búsqueda aparecen en el brief final y en inicios de sesión posteriores.

### Escenario 2: Diseño corto o completo
- **Dado** un diseño completo con una tarjeta de intención (`intent.md`) o un diseño corto con texto `intent` en línea y documento objetivo (aunque no exista `intent.md`), cuyo contenido menciona tecnologías o dominios sin skill instalada en el proyecto.
- **Cuando** arranca el diseño.
- **Entonces** el sistema extrae temas por regla del proyecto y de la tarjeta de intención (o del texto `intent` en línea y del documento objetivo en diseño corto), permite que el explorador añada temas adicionales pero nunca elimine los de la regla, limita el lote a 3 temas, revisa la mejor candidata de cada tema e instala en el proyecto las aprobadas.

### Escenario 3: Tarea delegada que edita
- **Dado** una tarea delegada de edición cuyo enunciado y archivos del proyecto corresponden a un tema sin skill instalada.
- **Cuando** comienza la tarea delegada.
- **Entonces** el delegado arranca de inmediato sin esperar la revisión, mientras el sistema ejecuta en segundo plano la búsqueda, revisión e instalación en el proyecto para que la skill aprobada quede disponible para las tareas siguientes.

### Escenario 4: Caché de temas cubiertos y skills rechazadas
- **Dado** un proyecto que ya tiene una skill instalada para el tema A y una skill rechazada previamente para el tema B cuyo contenido no ha cambiado.
- **Cuando** ocurre cualquiera de los tres momentos de búsqueda.
- **Entonces** el sistema no vuelve a buscar el tema A ni vuelve a invocar al revisor para la skill rechazada del tema B; si el contenido de la skill rechazada cambia en una búsqueda futura, sí vuelve a revisarla.

### Escenario 5: Fallo de red o ausencia del CLI de skills
- **Dado** un entorno sin conexión a red o sin el CLI de skills disponible.
- **Cuando** se dispara la búsqueda autónoma en cualquiera de los tres momentos.
- **Entonces** el trabajo del usuario y del delegado continúa normalmente sin bloquearse, y el aviso informa que la búsqueda no pudo completarse.

### Escenario 6: Instalación en proyecto frente a instalación global
- **Dado** una skill aprobada por revisión que el sistema instala en el proyecto actual, y aparte una petición de instalación global en `~/.agents/skills/` o `~/.claude/skills/`.
- **Cuando** se evalúan ambas acciones frente a `aether-guard`.
- **Entonces** la instalación en el proyecto procede sin requerir permiso de acción irreversible ni escribir en `.aether/pending.jsonl`, mientras que la instalación global o permanente sigue clasificada como `skill-install` y requiere autorización explícita del dueño.

### Escenario 7: Resolución de las tres skills pendientes
- **Dado** las tres skills hoy bloqueadas en pendientes por no pertenecer a la lista de confianza (`nodejs-backend-patterns`, `godot-ui-control` y `github-issues`).
- **Cuando** pasan por el flujo de revisión sin barrera de lista de confianza.
- **Entonces** cada una es evaluada por `aether:skill-reviewer` y los bloqueos fijos, instalándose en su proyecto si resulta aprobada o registrando su rechazo con motivo si no lo es.

## Requirements

- R1: El sistema debe disparar la búsqueda autónoma de skills sin consultar a ningún modelo si conviene buscar en tres momentos: inicio de sesión de Aether en un proyecto, cada diseño (corto y completo) y cada tarea delegada que edita. Sirve a: C1.
- R2: El sistema debe derivar temas candidatos de forma determinista a partir de los manifiestos de dependencias, extensiones de archivo presentes en el proyecto y el texto de la tarea o tarjeta de intención (en un diseño corto sin archivo `intent.md`, a partir del texto `intent` en línea y del documento objetivo), sin restringirse a una lista fija de 6 temas. Sirve a: C2.
- R3: Cuando intervenga el explorador de skills (`aether:skill-scout`), sus resultados solo podrán añadir temas a los generados por la regla determinista; nunca podrá suprimir temas de la regla ni dejar la búsqueda vacía si la regla produjo al menos un tema. Sirve a: C2.
- R4: En cada momento de búsqueda el sistema debe procesar como máximo 3 temas no cubiertos —priorizando los temas derivados por la regla determinista sobre los añadidos por el explorador al aplicar el límite de 3— y seleccionar únicamente la mejor skill elegible devuelta por la búsqueda para cada tema (omitiendo candidatas ya rechazadas en caché con contenido sin cambios según R9). Sirve a: C3.
- R5: Toda instalación autónoma debe escribir únicamente en el directorio de skills del proyecto actual y nunca en ubicaciones globales o permanentes del usuario (`~/.agents/skills/`, `~/.claude/skills/`). Sirve a: C4.
- R6: Una skill candidata debe pasar los bloqueos fijos existentes (no modificar configuración de Claude Code ni pedir saltarse `aether-guard`) y la aprobación de `aether:skill-reviewer` tras leer todos sus archivos; si aprueba ambos filtros se instala en el proyecto aunque su autor no esté en la lista de confianza, y si falla cualquiera de los dos no se instala. Sirve a: C5.
- R7: La lista de confianza (`trusted.json`) debe usarse únicamente para ordenar o priorizar a qué autores se consulta primero en la búsqueda, nunca para bloquear la instalación ni enviar la skill a `.aether/pending.jsonl`. Sirve a: C5.
- R8: El sistema debe omitir la búsqueda para cualquier tema que ya cuente con una skill instalada en el proyecto. Sirve a: C6.
- R9: El sistema debe registrar la huella del contenido de cada skill rechazada junto con su motivo y omitir futuras revisiones de esa misma skill mientras su contenido no cambie. Sirve a: C6.
- R10: El sistema debe emitir un aviso de una línea al iniciar la sesión —informando de forma síncrona los resultados ya registrados de ejecuciones en segundo plano completadas y/o que se ha iniciado una búsqueda en segundo plano— y otro en el brief final (donde figuran los resultados de la búsqueda lanzada durante la sesión, incluidos el inicio de sesión y los delegados), indicando las skills instaladas y en qué proyecto, las skills rechazadas y su motivo, el comando para desinstalar cada skill instalada y, si la búsqueda falló por red o falta de CLI, ese fallo. Sirve a: C7.
- R11: Al iniciar una sesión o al lanzar una tarea delegada de edición, la búsqueda y revisión deben ejecutarse en segundo plano sin bloquear el arranque de la sesión ni del delegado ni devolver al Lead la decisión de lanzarlas; los resultados de esa búsqueda en segundo plano se registran para mostrarse en el brief final y en inicios de sesión posteriores, y si la búsqueda falla por red o ausencia del CLI, el trabajo debe continuar sin error fatal. Sirve a: C1, C7.
- R12: La ruta de instalación revisada del sistema en el proyecto (tras superar los bloqueos fijos y la aprobación de `aether:skill-reviewer` según R6) debe quedar excluida de las acciones irreversibles bloqueadas por `aether-guard` y no debe registrarse en `.aether/pending.jsonl`; en cambio, la clase `skill-install` debe seguir aplicándose a las instalaciones globales (todos los proyectos) o permanentes y a los comandos manuales directos de Bash `npx skills add` no revisados (incluidos los sin fuente o por URL) para no socavar R6. Sirve a: C8.
- R13: El sistema debe drenar las entradas pendientes de clase `skill-install` bloqueadas por lista de confianza en el `.aether/pending.jsonl` de cada proyecto, resolviendo cada entrada en el directorio de proyecto dueño de ese `.aether/pending.jsonl` (sin escribir fuera del repositorio activo durante la ejecución en este repositorio): si la skill ya está instalada en ese proyecto (como `wshobson/agents` / `nodejs-backend-patterns`, ya instalada en este repositorio), se verifica sin sobrescribirla y se limpia la entrada pendiente residual; si no está instalada (como `gamedev-skills/awesome-gamedev-agent-skills` / `godot-ui-control` y `github/awesome-copilot` / `github-issues` en sus respectivos proyectos), pasa por el flujo de revisión (`aether:skill-reviewer` y bloqueos fijos), se instala en ese proyecto si la aprueba o se registra su rechazo en R9, y se limpia la entrada pendiente. Sirve a: C9.
- R14: Deben actualizarse `skills/using-aether/SKILL.md` (tabla de clases y sección Skills), `skills/designing/SKILL.md`, la skill `aether:skills`, `agents/skill-scout.md`, `agents/skill-reviewer.md`, las guías de usuario en inglés y en español y añadirse una nueva decisión en `docs/decisions.md` que documente el cambio. Sirve a: C10.
- R15: La suite de pruebas debe cubrir todos los requisitos anteriores simulando la búsqueda y la revisión sin red ni llamadas pagadas, y `npm run check` debe pasar en verde. Sirve a: C10.

## Proposals

None.

## Assumptions

- **Un delegado no espera la revisión de una skill nueva:** El delegado arranca de inmediato y la skill aprobada queda disponible para las tareas siguientes. Base: supuesto confirmado del Lead en `intent.md` para no añadir latencia al delegado. Reversible: se puede hacer bloqueante para tareas concretas si el dueño lo prefiere.
- **Ejecución en segundo plano gestionada por el sistema en inicio de sesión y delegados:** El sistema (no el Lead ni otro modelo) lanza la búsqueda y revisión en segundo plano al iniciar sesión y al arrancar un delegado de edición. Base: supuesto confirmado del Lead en `intent.md` alineado con C1. Reversible: el mecanismo concreto de segundo plano puede cambiarse sin alterar el contrato.
- **Degradación silenciosa con aviso ante fallo de red o ausencia del CLI:** Si no hay red o el CLI de skills no está disponible, el trabajo sigue sin bloquearse y el aviso lo comunica. Base: supuesto confirmado del Lead en `intent.md`. Reversible: puede convertirse en error configurable si el dueño lo pide.
- **Criterio de «mejor skill» y comportamiento ante rechazo:** Se omiten las candidatas ya registradas como rechazadas con contenido sin cambios en la caché de R9 y se toma la primera candidata elegible del resultado ordenado de búsqueda (priorizando autores de confianza según R7 y luego el orden devuelto por la búsqueda). Si esa primera candidata elegible es rechazada por `aether:skill-reviewer` o por los bloqueos fijos, se registra el rechazo en R9 y concluye el tema para esa ejecución sin probar candidatas adicionales. Base: regla determinista que acota el coste de revisión por tema, coherente con C3, C5 y C6. Reversible: puede añadirse respaldo a las siguientes candidatas (hasta N intentos) o ajustarse el desempate sin cambiar el flujo.
- **Persistencia de la huella de rechazos en estado local:** El registro de contenido rechazado (huella y motivo) se guarda en el estado local de Aether para evitar re-revisar la misma versión entre sesiones. Base: necesario para cumplir C6 entre ejecuciones. Reversible: borrar o invalidar el registro vuelve a permitir la revisión.
- **Resolución de entradas pendientes por proyecto propietario de `.aether/pending.jsonl`:** Cada entrada pendiente de clase `skill-install` se resuelve en el directorio de proyecto que contiene su `.aether/pending.jsonl`, sin que la ejecución del swarm en este repositorio escriba en repositorios externos; así, `godot-ui-control` y `github-issues` se drenan automáticamente al iniciar sesión en sus respectivos proyectos. Base: `.aether/pending.jsonl` es local por proyecto y C4 restringe toda instalación al proyecto activo. Reversible: si el dueño indica rutas explícitas de esos proyectos, el drenaje puede ejecutarse también de forma puntual sobre ellas.

## Irreversible actions

- `paid-call`: La resolución real (fuera de las pruebas simuladas de R15) de skills pendientes no instaladas como `gamedev-skills/awesome-gamedev-agent-skills` (`godot-ui-control`) y `github/awesome-copilot` (`github-issues`) en sus respectivos proyectos descarga sus archivos y ejecuta la revisión con `aether:skill-reviewer` (Sonnet) al iniciar sesión o drenar pendientes en cada proyecto (`claude --agent aether:skill-reviewer` invocado por el flujo de revisión de Aether). No se realizan escrituras fuera de este repositorio ni llamadas reales durante la construcción y pruebas de esta spec.

## Out of scope

- Instalar skills para todos los proyectos o como skill permanente por iniciativa del sistema.
- Asignar automáticamente a cada delegado, por regla, la skill que coincide con su tarea.
- Cambiar el modelo de `aether:skill-reviewer` (Sonnet) o el contenido de sus bloqueos fijos.
- Instalar skills nuevas en este repositorio fuera de las tres pendientes de C9.
