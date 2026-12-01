# Spec 047: el Lead con otro modelo, sin perder los servicios de Anthropic

- **Date:** 2026-12-01
- **Status:** Draft
- **Intent:** `specs/047-lead-other-model/intent.md` (tarjeta del dueño, 2026-12-01: «vamos con arntrpic, trbajalo enun worktree porque esta trbajando otra seion»).

## Criteria

- C1. Un comando nuevo, aparte de `aeth`, abre el modo Aether con el hilo principal del Lead respondido por un modelo que no es Claude. «Quiero uno extra. Uno que permita usar otro LLM para el lead en lugar de claude code». Evidence: pruebas del módulo del plugin con un `$` de mentira y un servidor local de mentira que habla `/v1/messages`: un paso del hilo principal recibe la respuesta del servidor (texto y llamadas de herramienta) y no llama a `next`; una prueba del lanzador (con un `claude` de mentira en el `PATH`) muestra que abre la sesión del Lead con las variables del plugin; una sesión real con un punto de acceso, que corre el Lead y el dueño ve, queda para la verificación final.
- C2. La sesión conserva todos los servicios de Anthropic: Remote Control, WebSearch, WebFetch y lo demás que da la cuenta; no cambia `ANTHROPIC_BASE_URL` ni el inicio de sesión. «sin que se apaguen las funciones de los servidores de antropic es decir el rc y todo lo dema.s». Evidence: una prueba del lanzador que corre con `ANTHROPIC_BASE_URL` definida y sin definir y comprueba que `claude` la recibe igual que la dejó el entorno; una prueba del módulo que comprueba que ninguna petición al punto de acceso lleva credenciales de Anthropic y que las herramientas de la sesión (WebSearch, WebFetch y las MCP) se ofrecen al modelo y las ejecuta la sesión; una sesión real donde el dueño o el Lead usa `/remote-control` y una búsqueda web con el modelo externo activo.
- C3. Solo el hilo principal del Lead va al otro modelo. Los delegados, los agentes de Aether (Writer, Judge, Examiner, el enjambre) y los flujos de trabajo siguen yendo a donde van hoy. «Solo cambia de modelo el hilo principal del Lead» (lo que el dueño confirmó, punto 2 de la tarjeta). Evidence: una prueba del módulo: un paso con `agentId` definido pasa por `next` sin tocarse y sin petición al punto de acceso; una prueba con el módulo del plugin `aether` cargado a la vez muestra que un paso de agente del `ops` lo responde el mod de `aether` como hoy.
- C4. La llamada al otro modelo usa el protocolo de mensajes de Anthropic (`/v1/messages`) contra un punto de acceso que el usuario configura: dirección, modelo y, si hace falta, una clave. Ningún archivo del plugin nombra Aether Router ni depende de él. «mi proyecto aether router NUNCA va a ser publico […] el uncio requisito seria darle un protocolo de llamadas», «vamos con arntrpic». Evidence: una prueba con un servidor local de mentira que recibe y valida la forma de la petición (ruta, cabeceras, cuerpo con `stream`, `model`, `system`, `messages`, `tools`); una prueba que busca `router` sin distinguir mayúsculas en todo `plugins/aether-ext/` y no halla nada.
- C5. Vive en este repositorio como segundo plugin del mismo marketplace, separado del plugin `aether`. Con el plugin nuevo sin instalar o sin usar, `aeth` y el plugin `aether` se comportan igual que hoy. «La A es buena». Evidence: `claude plugin validate --strict` pasa sobre `plugins/aether-ext` y sobre el marketplace; `git diff` contra `main` no toca ningún archivo de `plugins/aether/`; las pruebas existentes de `plugins/aether` pasan sin cambios en su contenido.
- C6. En una sesión que no se abrió con el comando nuevo, el plugin nuevo no hace nada: la misma regla de reposo que guarda el plugin `aether`. «el marketplace lo instala para toda sesión, y `aeth` no debe cambiar» (criterio 6 de la tarjeta). Evidence: pruebas del módulo sin la marca de sesión: no registra comando, no pone estado en la barra, no hace petición alguna y deja pasar todo paso por `next`.
- C7. Aprovecha la solución de Erebus en lugar de inventar otra. «la ultima vez lo resolvieron de la sigueinte manera, usaron los hooks y de los mods». Evidence: el plugin engancha `turn.step` desde un módulo de hooks como `bonsai-lead` (comprobado por una prueba que lee su `hooks.json` y su módulo), no importa nada de `specs/047-lead-other-model/reference/`, y la copia de referencia sale del árbol al cerrar la construcción.

## User scenarios

1. Given el plugin instalado, la dirección y el modelo configurados, When el dueño corre el comando nuevo, Then se abre el Lead de Aether y el hilo principal contesta el modelo externo, con su nombre en la barra de estado.
2. Given esa sesión, When el Lead llama a una herramienta (editar un archivo, correr un comando, lanzar un delegado), Then la sesión la ejecuta como en cualquier otra y el modelo externo recibe el resultado en el paso siguiente.
3. Given esa sesión, When el Lead lanza un delegado en Haiku o corre `/aether:design` o `/aether:run`, Then los delegados y los agentes siguen en Claude como hoy y no hay petición al punto de acceso por ellos.
4. Given esa sesión, When el dueño usa Remote Control o el Lead usa WebSearch o WebFetch, Then funcionan con la cuenta de Anthropic como en una sesión normal.
5. Given que el punto de acceso no responde o corta la respuesta, When llega un paso del hilo principal, Then el paso termina con un error visible que nombra el punto de acceso, no se manda nada a Claude y una llamada de herramienta a medias no se ejecuta.
6. Given la sesión con el modelo externo, When el dueño escribe `/aeth-ext off`, Then el hilo principal vuelve al modelo de Anthropic de la sesión y la barra de estado deja de nombrar el externo; When escribe `/aeth-ext on`, Then vuelve al externo; `/aeth-ext status` dice cuál está activo.
7. Given una sesión abierta con `aeth` o con `claude` a secas y el plugin nuevo instalado, When llegan pasos, Then el plugin nuevo no contesta ninguno y no aparece su comando.
8. Given que falta la dirección o el modelo, When el dueño corre el comando nuevo, Then dice qué variable falta y no abre Claude Code.
9. Given que el contexto se acerca a la ventana configurada del modelo externo, When termina el turno, Then la sesión compacta con el modelo de Anthropic de la sesión y el Lead sigue.
10. Given el plugin `aether` y el nuevo cargados a la vez, When el flujo de trabajo lanza un paso del agente `ops`, Then lo contesta el mod de `aether` y el plugin nuevo lo deja pasar.

## Requirements

- R1: El repositorio trae `plugins/aether-ext/` con su `.claude-plugin/plugin.json` (nombre `aether-ext`), sin dependencias (Node 22, módulos `.mjs`), y `.claude-plugin/marketplace.json` lo lista como segundo plugin junto a `aether`; `claude plugin validate --strict` pasa sobre el plugin y sobre el marketplace. Serves: C5
- R2: Construir el plugin nuevo no cambia ningún archivo de `plugins/aether/` ni la forma en que `aeth` y el plugin `aether` se comportan. Serves: C5
- R3: Un comando de terminal nuevo, `aeth-ext` (nombre propuesto, ver Assumptions), abre el modo Aether como `aeth` (el Lead como agente de la sesión, mismo esfuerzo y modo de permisos, con el irreversible `enforce`) y pasa a `claude` el resto de sus argumentos; carga el plugin nuevo y marca la sesión como suya. Serves: C1
- R4: El comando exige la dirección y el modelo del punto de acceso, y acepta una clave; si falta la dirección o el modelo, sale con un mensaje que nombra la variable que falta y no abre Claude Code. La clave es opcional. Serves: C4
- R5: El comando nunca define, cambia ni quita `ANTHROPIC_BASE_URL` ni las otras variables que mueven el destino de Anthropic, y no toca el inicio de sesión ni las credenciales de la cuenta. Serves: C2
- R6: El módulo del plugin contesta solo en la sesión que abrió el comando nuevo (la marca de sesión); sin la marca no registra comando, no pone estado en la barra, no hace ninguna petición y deja pasar todo por `next`. Serves: C6
- R7: Un proceso de `claude` que lance la sesión marcada (un delegado en Claude, un agente de un flujo) no queda marcado: solo contesta el modelo externo en la sesión que abrió el comando. Serves: C3
- R8: Solo el hilo principal va al modelo externo: un paso con `agentId` definido (delegados, agentes de flujos, `ops`) pasa por `next` sin cambios y sin petición al punto de acceso. Serves: C3
- R9: Cuando el plugin `aether` y el nuevo están cargados a la vez, los dos enganchan `turn.step` sin pisarse: los pasos que contesta el mod de `aether` (A30) siguen contestándose como hoy y el hilo principal lo contesta el plugin nuevo. Serves: C3, C5
- R10: Un paso del hilo principal se manda al punto de acceso como una petición de mensajes de Anthropic: `POST` a la dirección configurada (que apunta a `/v1/messages`), con `stream: true`, el modelo configurado, el `system`, los `messages` y las `tools` del paso, la cabecera `anthropic-version` y, solo si hay clave, la clave en `x-api-key`. Serves: C4
- R11: La respuesta en flujo del punto de acceso (texto y bloques `tool_use`) se convierte en el resultado del paso; las llamadas de herramienta las ejecuta la sesión y su resultado vuelve al modelo externo en el paso siguiente, con los mismos nombres de herramienta que ve una sesión normal. Serves: C1
- R12: Las herramientas de la sesión (incluidas WebSearch, WebFetch y las MCP que se cargan con ToolSearch) se ofrecen al modelo externo como en una sesión normal y las ejecuta la sesión con la cuenta de Anthropic; el plugin no las reemplaza ni las apaga. Serves: C2
- R13: Ni la petición al punto de acceso ni su registro llevan credenciales de Anthropic, y la clave del punto de acceso no va nunca a Anthropic ni aparece en la barra de estado, los mensajes de error ni los archivos que escribe el plugin. Serves: C2, C4
- R14: Si el punto de acceso falla (no conecta, responde con error, corta el flujo o devuelve algo que no es el protocolo), el paso termina con un error visible que nombra el punto de acceso; no pasa en silencio a Claude, no se manda nada a Anthropic por ese paso y una llamada de herramienta que venía a medias no se ejecuta. Serves: C1
- R15: Dentro de la sesión, el comando `/aeth-ext` con `on`, `off` y `status` apaga y vuelve a encender el modelo externo para el hilo principal: con `off` el hilo vuelve al modelo de Anthropic de la sesión, con `on` vuelve al externo y `status` dice cuál está activo; el estado de la barra nombra el modelo externo solo mientras está activo. Serves: C1
- R16: La compactación la hace el modelo de Anthropic de la sesión: con la ventana de contexto del modelo externo configurable (valor por defecto en Assumptions) y un porcentaje de aviso configurable, la sesión compacta al terminar el turno que supera ese porcentaje, y un turno que ya no cabe se compacta y pide repetir el mensaje. Serves: C2
- R17: Un comando de configuración del plugin (`/aether-ext:setup`) instala `aeth-ext` en una carpeta del `PATH` del usuario, dice qué variables fijar (dirección, modelo, clave opcional, ventana) y no sobrescribe un comando de ese nombre que no sea el suyo. Serves: C1
- R18: Ningún archivo de `plugins/aether-ext/` nombra Aether Router ni lo necesita para funcionar, y ningún archivo del plugin importa algo de `specs/047-lead-other-model/reference/`. Serves: C4, C7
- R19: El módulo del plugin engancha `turn.step` desde su `hooks.json` como lo hace `bonsai-lead`, y la copia de referencia (`specs/047-lead-other-model/reference/`) se borra del árbol en la última tarea de la construcción, tras pasar las pruebas. Serves: C7
- R20: Una página de la guía en `docs/` (con su `title`, `description` y `order`, enlazada desde `docs/index.md`) explica el comando, las variables, lo que conserva y los límites conocidos, y una decisión nueva en `docs/decisions.md` recoge la separación en un segundo plugin, el protocolo de Anthropic y la regla de reposo; las pruebas de documentos pasan. Serves: C1, C5
- R21: Las pruebas del plugin nuevo corren con `npm test` y `npm run check`, con un servidor local de mentira y un `$` de mentira, sin red real ni gasto; todo lo que dice un criterio como evidencia tiene su prueba. Serves: C1, C4, C6

## Proposals

- Pasar el esfuerzo de la sesión (`/effort`) al modelo externo como parámetro de razonamiento del protocolo. Por qué: `bonsai-lead` lo traduce a `reasoning_effort` de la plantilla de Bonsai, pero el dueño no lo pidió y un punto de acceso genérico puede no entenderlo.
- Contar las llamadas del modelo externo en `aether-report`. Por qué: `hooks/register.js` del plugin `aether` registra las peticiones a Anthropic de la sesión; las del modelo externo no pasan por ahí y el informe de gasto no las verá. El dueño no lo pidió y exigiría tocar el plugin `aether`.
- Un segundo protocolo (OpenAI) como opción. Por qué: la tarjeta lo deja fuera para después.

## Assumptions

- **Nombres.** El plugin se llama `aether-ext` y su comando `aeth-ext` (familia `aeth-…`, sin nombrar el Router; la tarjeta deja el nombre al Writer). `/aeth-ext on|off|status` es su comando dentro de la sesión. El dueño puede cambiar los tres nombres.
- **Configuración por variables de entorno.** La dirección, el modelo, la clave y la ventana se leen de `AETH_EXT_URL`, `AETH_EXT_MODEL`, `AETH_EXT_KEY` y `AETH_EXT_CTX`, como `bonsai-lead` lee las suyas. Base: es lo que ya funciona en Erebus y no añade una tabla de opciones al plugin. El dueño puede pedir en su lugar opciones del plugin (`userConfig`).
- **Marca de sesión.** La sesión se marca con una variable que fija el lanzador; cómo se evita que un `claude` lanzado desde la sesión la herede (R7) lo decide el plan.
- **Ventana de contexto por defecto.** 200000 tokens y aviso al 80 %, por ser un valor prudente para un punto de acceso desconocido; `bonsai-lead` usa 262144 porque su modelo es fijo. Reversible con `AETH_EXT_CTX`.
- **Error sin caída a Claude.** Como en `bonsai-lead` y en los supuestos del Lead de la tarjeta: un fallo del punto de acceso termina el paso con un error visible y nunca pasa a Claude, para no gastar cuota sin que el dueño lo sepa; `/aeth-ext off` es la salida explícita.
- **Compactación.** La hace el modelo de Anthropic de la sesión, como en `bonsai-lead` (supuesto del Lead de la tarjeta).
- **Imágenes y PDF.** Si el punto de acceso no acepta imágenes o PDF, el historial se los pasa como un aviso en texto, como `bonsai-lead`; con un modelo que los acepte, puede cambiarse después sin tocar el resto.
- **Límites de la API de plugins.** Las descripciones de las herramientas pueden llegar recortadas al modelo externo, como en `bonsai-lead` (issue #40 de Erebus): es un límite de Claude Code, no del plugin.
- **Lanzador.** Se apoya en `aeth` (o `aether-lead`) en el `PATH` para abrir el modo Aether, como `aether-lead-bonsai` se apoya en `aether-lead`; si no lo halla, sale con un mensaje.
- **Sin gasto en las pruebas.** Todo lo automático usa un servidor local de mentira; la sesión real con un punto de acceso la corre el dueño o el Lead al final y, si gasta una cuota pagada, solo con la palabra del dueño.

## Irreversible actions

None. Push, tag, versión del marketplace y publicación esperan la palabra del dueño y no forman parte de este trabajo; la sesión real de verificación contra un punto de acceso de pago sería un `paid-call` y necesita su concesión aparte.

## Out of scope

- Manejar la GPU de un modelo local (cargar y descargar Bonsai, `bonsai-server`, la recarga tras inactividad): el punto de acceso es un servidor que corre otro.
- Cualquier cambio en Aether Router.
- El protocolo de OpenAI. Puede llegar después como un segundo protocolo, sin cambiar el primero.
- Entrenar, el LoRA y el propio modelo Bonsai.
- Publicar: push, tag o versión del marketplace esperan la palabra del dueño.
- Cualquier cambio en `plugins/aether/` (R2).
