# Tarjeta de intención: 060, Aether busca e instala skills por sí mismo (issue #359)

## Palabras del dueño

- «Necesito que se instalen de manbera autonoma skills a pesar de noe star en la lista de confianza yo no tengo tiempo de ahce runa lsita de confianza» (2026-12-11, issue #359)
- «lo que no quiero es apelar al sesgo de los modelos de "Lo se todo" y por eso no me instalar las skills quiero corregir eso» (2026-12-15)
- «lo que me molesta es que no las busque» (2026-12-15)
- «esos tres son buenos» (2026-12-15, sobre los tres momentos de búsqueda)
- «Que vaya por proyectos por todos los poryectos no me convence. Porque siempre trabajo en individulizacion de proyectos.» (2026-12-15)
- «La mejore de la busqueda» (2026-12-15, sobre cuántas skills por tema)
- «no apsa nada que revise. se considera ese gasto que debe ser poco a mi parecer» (2026-12-15)
- «Si exacti dejha de ser barrera» (2026-12-15, sobre la lista de confianza)
- «Si esta bien ese aviso» (2026-12-15)
- «Adelante trabaklo» (2026-12-15)

## Lo que el dueño confirmó

Hoy, en 0.52.1, casi nunca se instala una skill, y hay dos causas.

**1. Buscar depende de que un modelo crea que hace falta.**
- Solo el diseño completo busca. Ahí `aether:skill-scout` (Haiku) lee la tarjeta y puede contestar que no hay tema práctico.
- Al iniciar la sesión, `lib/skill-topics.js` (`detectUncoveredTopics`, con 6 temas fijos en `config/skills.json`) detecta un tema sin skill, pero solo avisa. El Lead decide si busca.
- El diseño corto, las tareas delegadas y el trabajo directo nunca buscan.

Ese juicio del modelo es el sesgo de «lo sé todo» que el dueño quiere quitar.

**2. La lista de confianza es una barrera.** En `lib/skill-design.js` (línea ~455), un autor que no está en `trusted.json` hace que la skill quede en `.aether/pending.jsonl` con la clase `skill-install` y nunca se instale. Hoy hay tres pendientes así:
- `wshobson/agents`, `nodejs-backend-patterns`;
- `gamedev-skills/awesome-gamedev-agent-skills`, `godot-ui-control`;
- `github/awesome-copilot`, `github-issues`.

Lo que el dueño quiere es que el sistema, no un modelo, busque, revise e instale skills en el proyecto, y que se lo avise.

## Criterios (qué y por qué)

- **C1. Buscar sin preguntarle al modelo.** El sistema busca en tres momentos, y en ninguno un modelo decide si se busca:
  - al iniciar una sesión de Aether en un proyecto;
  - en cada diseño, corto o completo;
  - en cada tarea delegada que edita.

  Por qué: «lo que me molesta es que no las busque», «esos tres son buenos».
- **C2. Temas por regla.** Los temas salen de los archivos y las dependencias del proyecto (manifiestos como `package.json`, `requirements.txt` o `project.godot`, y extensiones de archivo) y del texto de la tarea o la tarjeta, no de una lista fija de 6. El explorador puede añadir temas, pero no puede quitar los que da la regla ni dejar la búsqueda vacía cuando la regla dio temas. Por qué: «lo que no quiero es apelar al sesgo de los modelos de "Lo se todo"».
- **C3. Una por tema.** Por cada tema se instala la mejor skill que devuelva la búsqueda, y como máximo 3 temas en cada momento. Por qué: «La mejore de la busqueda».
- **C4. Solo en el proyecto.** El sistema instala solo en el proyecto. Nunca instala para todos los proyectos ni deja una skill permanente en `~/.agents/skills/` o `~/.claude/skills/` por sí mismo. Por qué: «Que vaya por proyectos por todos los poryectos no me convence».
- **C5. La revisión es el único filtro.** Una skill se instala si `aether:skill-reviewer` la aprueba tras leer todos sus archivos, y si pasa los bloqueos fijos que ya existen (nada que toque la configuración de Claude Code ni que pida saltarse aether-guard). La lista de confianza deja de ser barrera y solo decide a qué autores se busca primero. Una skill rechazada no se instala. Por qué: «Necesito que se instalen de manbera autonoma skills a pesar de noe star en la lista de confianza» y «Si exacti dejha de ser barrera».
- **C6. No pagar dos veces lo mismo.** Revisar cuesta y se acepta. Aun así:
  - un tema que ya tiene una skill instalada en el proyecto no se vuelve a buscar;
  - una skill rechazada no se vuelve a revisar mientras su contenido no cambie.

  Por qué: «no apsa nada que revise. se considera ese gasto que debe ser poco a mi parecer».
- **C7. El aviso.** El dueño recibe una línea al iniciar la sesión y otra en el brief, con:
  - lo que se instaló y en qué proyecto;
  - lo que se rechazó y por qué;
  - el comando para quitar cada skill instalada.

  Por qué: «Si esta bien ese aviso».
- **C8. Instalar en el proyecto deja de ser irreversible.** Ni aether-guard ni `pending.jsonl` frenan la instalación en el proyecto que hace el sistema tras la revisión. La clase `skill-install` queda solo para instalar en todos los proyectos o de forma permanente, y eso solo ocurre cuando el dueño lo pide. Por qué: C4 y C5.
- **C9. Los pendientes.** Las tres skills que hoy están pendientes pasan por la revisión, y se instalan en su proyecto si la aprueba. Por qué: «Necesito que se instalen de manbera autonoma skills».
- **C10. Documentación y pruebas.** Se actualizan:
  - las reglas del Lead (`skills/using-aether/SKILL.md`, la tabla de clases y la sección Skills);
  - la skill `aether:skills`;
  - `agents/skill-scout.md`;
  - las guías en inglés y en español;
  - una decisión nueva en `docs/decisions.md`.

  Las pruebas simulan la búsqueda y la revisión, sin red ni llamadas pagadas, y `npm run check` pasa.

## Respuestas a las preguntas de diseño

- **Cuándo se busca:** en los tres momentos de C1. El dueño los aprobó así: «esos tres son buenos».
- **Proyecto o todos los proyectos:** solo en el proyecto (C4).
- **Cuántas skills por tema:** la mejor de la búsqueda (C3).
- **Quién revisa:** `aether:skill-reviewer` en Sonnet, como hoy (C5).
- **Gasto de la revisión:** se acepta y debe ser poco (C6).
- **La lista de confianza:** deja de ser barrera (C5).
- **El aviso:** como en C7.

## Supuestos del Lead (reversibles)

- **Un delegado no espera la revisión de una skill nueva.** Arranca de inmediato, y la skill aprobada sirve a las tareas siguientes.
- **Al iniciar la sesión y al empezar un delegado, el sistema lanza la búsqueda y la revisión en segundo plano, no el Lead.** La spec y el plan eligen el mecanismo sin devolverle esa decisión a un modelo. Por ejemplo: el mod, un proceso del hook o un asiento de otro harness.
- **Si la búsqueda falla** porque no hay red o porque el CLI de skills no está, el trabajo sigue sin la skill y el aviso lo dice.

## Qué queda fuera

- Instalar para todos los proyectos o como skill permanente por iniciativa del sistema.
- Asignar a cada delegado, por regla, la skill que coincide con su tarea. Es otra mejora y no se trabaja aquí.
- Cambiar el modelo del revisor de skills o el contenido de sus bloqueos fijos.
- Instalar skills nuevas en este repositorio fuera de C9.
