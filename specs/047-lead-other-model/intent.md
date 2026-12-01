# Intención 047: el Lead con otro modelo, sin perder los servicios de Anthropic

## Palabras del dueño (2026-12-01)

> «Quiero uno extra. Uno que permita usar otro LLM para el lead en lugar de claude code. asi como lo tenia en erebus project. NO erebus CLI. Erebus Project el lora uqe estabamos haciendo a bonsai 2. Pero sin que se apaguen las funciones de los servidores de antropic es decir el rc y todo lo dema.s Estoy pensando donde alojarlo, como un proyecto aparte, dentro de aether plugin o dentro de aether router que seria el proveedor. estoy pensanod donde»

> «La A es buena pero mi proyecto aether router NUNCA va a ser publico, entocnes em quedo pensando que el uncio requisito seria darle un protocolo de llamadas. Escojemos openai o anthropic?»

> «pero si entendiste que quiero amntener lso servicoc de antropic? reomte control, web search y asi? creo que la ultima vez lo resolvieron de la sigueinte manera, usaron los hooks y de los mods o algfo asi»

> «vamos con arntrpic, trbajalo enun worktree porque esta trbajando otra seion»

«Uno extra» se refiere a los lanzadores: hoy `aeth` es el único y el oficial del plugin.

## Lo que el dueño confirmó

1. Un segundo comando, aparte de `aeth`, abre el modo Aether con el Lead respondido por otro modelo, como hacía `aether-lead-bonsai` en Erebus.
2. Solo cambia de modelo el hilo principal del Lead. La sesión sigue con su cuenta de Anthropic: Remote Control, WebSearch, WebFetch, la compactación y los delegados en Claude.
3. En Erebus esto ya se resolvió con un mod: el plugin `bonsai-lead` engancha `turn.step` y no toca `ANTHROPIC_BASE_URL` ni el inicio de sesión de Anthropic.
4. Lugar: opción A, un segundo plugin dentro de este repositorio y del mismo marketplace, separado del plugin `aether`.
5. Aether Router nunca será público: el plugin no lo nombra ni lo necesita, solo habla un protocolo de llamadas, y el Router es un proveedor más que lo sirve.
6. Protocolo: el de Anthropic (`/v1/messages`). El Router ya lo sirve.

## Criterios (qué y por qué)

1. Un comando nuevo, aparte de `aeth`, abre el modo Aether con el hilo principal del Lead respondido por un modelo que no es Claude. Por qué: «Quiero uno extra. Uno que permita usar otro LLM para el lead en lugar de claude code».
2. La sesión conserva todos los servicios de Anthropic: Remote Control, WebSearch, WebFetch y lo demás que da la cuenta. No cambia `ANTHROPIC_BASE_URL` ni el inicio de sesión. Por qué: «sin que se apaguen las funciones de los servidores de antropic es decir el rc y todo lo dema.s».
3. Solo el hilo principal del Lead va al otro modelo. Los delegados, los agentes de Aether (Writer, Judge, Examiner, el enjambre) y los flujos de trabajo siguen yendo a donde van hoy. Por qué: es lo que el dueño confirmó en el punto 2.
4. La llamada al otro modelo usa el protocolo de mensajes de Anthropic (`/v1/messages`) contra un punto de acceso que el usuario configura: dirección, modelo y, si hace falta, una clave. Ningún archivo del plugin nombra Aether Router ni depende de él. Por qué: «mi proyecto aether router NUNCA va a ser publico […] el uncio requisito seria darle un protocolo de llamadas», «vamos con arntrpic».
5. Vive en este repositorio como segundo plugin del mismo marketplace, separado del plugin `aether`. Con el plugin nuevo sin instalar o sin usar, `aeth` y el plugin `aether` se comportan igual que hoy. Por qué: «La A es buena».
6. En una sesión que no se abrió con el comando nuevo, el plugin nuevo no hace nada: la misma regla de reposo que guarda el plugin `aether`. Por qué: el marketplace lo instala para toda sesión, y `aeth` no debe cambiar (criterio 5).
7. Aprovecha la solución de Erebus en lugar de inventar otra. Por qué: «la ultima vez lo resolvieron […] usaron los hooks y de los mods». Referencia: una copia del plugin `bonsai-lead` y de su lanzador `aether-lead-bonsai`, tomada del commit `88cebc6` de la rama `main` de Erebus, en `specs/047-lead-other-model/reference/bonsai-lead/` (README, `hooks/register.mjs`, `protocol.mjs`, `schemas.mjs`, `stream-bonsai.mjs`). Es material de lectura: el plugin nuevo no la importa, y la copia sale del árbol cuando el plugin nuevo esté construido. El mod `aether` ya usa `turn.step` para otra cosa (decisión A30).

## Fuera

- Manejar la GPU de un modelo local (cargar y descargar Bonsai, `bonsai-server`, la recarga tras inactividad): el punto de acceso es un servidor que corre otro.
- Cualquier cambio en Aether Router.
- El protocolo de OpenAI. Puede llegar después como un segundo protocolo, sin cambiar el primero.
- Entrenar, el LoRA y el propio modelo Bonsai.
- Publicar: push, tag o versión del marketplace esperan la palabra del dueño.

## Respuestas a las preguntas

- ¿Dónde vive? En este repositorio, como segundo plugin del marketplace (opción A).
- ¿Qué protocolo? El de Anthropic.
- ¿Dónde se trabaja? En un worktree, porque otra sesión trabaja en el checkout principal.

## Supuestos del Lead (reversibles)

- El nombre del comando lo propone el Writer, de la familia `aeth-…`, sin nombrar el Router. El dueño puede cambiarlo.
- Si el punto de acceso falla, el paso termina con un error visible y nunca pasa en silencio a Claude, como en `bonsai-lead`: así no se gasta cuota de Claude sin que el dueño lo sepa. Un comando dentro de la sesión apaga y vuelve a encender el modelo externo, como `/bonsai off` y `/bonsai on`.
- La compactación la sigue haciendo el modelo de la sesión en Anthropic, como en `bonsai-lead`.
