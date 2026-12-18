# 067 · Plan: continuidad y fidelidad de Astra en aeth-ext

Spec: `specs/067-ext-astra/spec.md` (C1 a C6, R1 a R22, A1 a A7). Este plan no repite la spec: cita sus requisitos por id.

## Technical context

- **Pila.** `plugins/aether-ext/`: módulos ES (`.mjs`) de Node 22 sin dependencias, probados con `node --test` desde `tests/*.test.js` (CommonJS) y con `claude plugin test plugins/aether-ext` (`hooks/register.test.ts`). No se añade ninguna dependencia (spec, «Fuera»). El motor de hooks de Claude Code 2.1.352 no tiene Node (tipos del mod, líneas 18–36): `register.mjs` y todo su grafo importan solo módulos locales puros. Los hijos independientes sí pueden usar Node. Validar la carga con `claude plugin test plugins/aether-ext`.
- **Estructura que importa.** `hooks/register.mjs` es el módulo de hooks: vive en el proceso del complemento, guarda el estado de la sesión en el objeto `state` que crea `register()` y lanza hijos con `$.process.spawn`. `hooks/stream.mjs` es el hijo que hace una sola petición y escribe NDJSON (`text`, `tool`, `input`, `stop`, `final`, `error`). `hooks/models.mjs` es el hijo que lee `/v1/models`. `hooks/protocol.mjs` (sanitizado, decodificador SSE de Messages, compactación, `modelsUrlFrom`, `sanitizeModels`) y `hooks/schemas.mjs` (esquemas de herramientas) son puros.
- **Hallazgo que fija el alcance.** El flujo Responses no existe en el plugin: una búsqueda de `responses`, `owned_by` y `encrypted_content` no encuentra nada. R1 a R7, R17 y R18 son código nuevo (un constructor de petición, un decodificador, un estado opaco por sesión); no son ediciones de código existente. El flujo Messages queda como está (R22).
- **Pruebas existentes que se leen y se respetan.** Los helpers de servidor simulado de `tests/aether-ext-module.test.js` (`serve`, `realSpawn`, `mount`, `step`) y de `tests/aether-ext-stream.test.js`; el módulo real `stream.mjs` corre en las pruebas de extremo a extremo con `realSpawn`.
- **Comandos.** `node --test tests/aether-ext-*.test.js`, `npm test`, `npm run test:mod`, `npm run check`. Sin inferencias reales (A3).

## Gate

Sin `.specify/memory/constitution.md` en este repositorio: no hay principios de constitución que comprobar.

- Nothing speculative, and nothing for a hypothetical need. **Pass.** Cada pieza sirve un requisito citado en Design; no hay opción nueva de usuario, ni variable de entorno nueva, ni versión, ni decisión nueva en `docs/decisions.md` (publicar y versionar están fuera de la spec).
- No abstraction, option, file or dependency that no requirement asks for. **Pass, con filas en Complexity.** Los tres módulos nuevos (`responses.mjs`, `continuity.mjs`, `tool-input.mjs`) y cuatro mecanismos concretos (huella del historial confirmado, aviso al usuario, memoria de reconocimiento del destino, normalización de entradas de herramienta) se justifican en `## Complexity` con el requisito que los pide.

## Design

### D1. Elección del flujo (R6, R19, R22). Serves: C1, C6

- Un módulo nuevo `hooks/responses.mjs` (puro, sin red ni archivos) exporta la constante `RESPONSES_MODEL = 'gpt-6.3-astra'` y `isCompatibleRow(models, id)`: verdadero cuando la lista tiene una fila con ese `id` cuyo `owned_by` es `TARGET_OWNER`, una constante privada `const TARGET_OWNER = 'aether-router'` en una línea propia. Ningún identificador lleva la palabra del servicio.
- **Excepción a la regla de la spec 047 (R18/C4).** Esa regla prohíbe que un archivo de `plugins/aether-ext/` nombre el servicio, y `tests/aether-ext-plugin.test.js:40-43` la fija con `/router/i` sobre todos los archivos. R6 de esta spec pide reconocer el destino por el texto `owned_by: aether-router`, así que ese texto debe existir en algún sitio. La excepción es mínima: una sola línea de `hooks/responses.mjs` (la de `TARGET_OWNER`), y la prueba de `:40-43` se reescribe para aceptar exactamente esa línea y ninguna otra palabra del servicio (en texto o en ruta). La integración sigue sin depender de la instalación del servicio: solo lee un campo de `/v1/models`.
- `hooks/protocol.mjs` gana `responsesUrlFrom(rawUrl)`, hermana de `modelsUrlFrom`: cambia el final `/messages` por `/responses`, conserva origen, ruta previa y consulta, y devuelve `null` si la URL no termina en `/messages`, no es http(s) o el origen cambiaría. `sanitizeModels` conserva `owned_by` solo cuando es una cadena imprimible de hasta 200 caracteres; una fila sin `owned_by` mantiene exactamente la forma de hoy (`{ id }` o `{ id, context_length }`).
- `register.mjs` gana `wireFor(state, $, cfg, model)`: devuelve `'responses'` solo si (a) `model === RESPONSES_MODEL`, (b) `responsesUrlFrom(cfg.url)` no es nulo y (c) `/v1/models`, leído con el `fetchModelList` existente en el origen configurado, trae la fila de ese modelo con `owned_by: aether-router`. El `fetchModelList` solo corre si (a) y (b) ya se cumplen: ningún otro modelo envía jamás un GET. En cualquier otro caso devuelve `'messages'` (A1 de la spec). El resultado se guarda en `state.wire` (un `Map` por `origen|modelo`), solo si se logró leer una lista válida. Tras un fallo transitorio, el paso actual usa Messages y el siguiente puede volver a consultar el catálogo, nunca repetir el POST.
- `payloadFor` y la compactación (`session.compact`) usan `wireFor`; los dos cambios los hace la misma tarea (la del módulo que elige el flujo), de modo que el flujo de la compactación existe antes de cualquier prueba que compacte con Astra. Con `'responses'` el payload lleva `wire: 'responses'`, `url` ya derivada y `origin` del destino configurado. Los subagentes, la sesión apagada y la durmiente salen antes de `payloadFor` como hoy (S10), y un destino no compatible nunca llega a `responses.mjs`.

### D2. Petición Responses (R1, R2, R6, R19). Serves: C1, C6

`stream.mjs` ramifica por `input.wire`: sin `wire` o con `'messages'` el cuerpo, las cabeceras y la salida son los de hoy, byte por byte. Con `'responses'`, `responses.mjs` exporta `buildResponsesBody({ model, instructions, input, tools, effort })`:

```
{ model, instructions, input, store: false, stream: true,
  reasoning: { effort? }, include: ["reasoning.encrypted_content"], tools? }
```

Sin `max_output_tokens`, sin `output_config`, con `strict: false` explícito en cada función de Responses, fuera de `parameters`, para mantener opcionales los parámetros (R8). `reasoning` va siempre y lleva `effort` solo si hay esfuerzo (`max` explícito se envía tal cual; `auto` no envía nada: R19). `tools` solo si hay herramientas, cada una `{ type: 'function', name, description, parameters, strict: false }` con el mismo esquema que hoy (el de la herramienta, el generado o el de respaldo; el esquema MCP llega sin tocar, R10). El `system` pasa por `trimSystem` y `neutralText` como hoy.

### D3. Conversión del historial a `input` (R1, R2, R17, R18). Serves: C1, C5

`responses.mjs` exporta `toResponsesInput(messages, { model, images, opaque })`, que devuelve `{ input, notices }`:

- Texto de usuario: `{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }`. Texto de asistente sin estado opaco: `{ role: 'assistant', content: text }`.
- Un mensaje de asistente cuyo índice figura en `opaque` (`[{ index, items }]`) se sustituye entero por `items`, tal como los entregó el modelo y en su orden (razonamiento cifrado, mensajes con su fase, llamadas con su `call_id`). Es la continuidad de R1. Nunca se mezcla con la versión visible del mismo mensaje.
- Sin estado, o con estado que no coincide, solo se envía lo que existe: texto como arriba y cada `tool_use` como `{ type: 'function_call', call_id: id, name, arguments: JSON.stringify(input) }`. Los bloques `thinking` del historial no se reenvían ni se reconstruyen (R2).
- Cada `tool_result` es `{ type: 'function_call_output', call_id: tool_use_id, output }`. Una llamada sin resultado en el historial (por ejemplo, tras una interrupción) o un resultado sin llamada se omiten: la API rechaza ambos y reconstruirlos sería inventar. El resto de las llamadas del mismo turno se conserva.
- Imágenes (R17): un bloque `image` con fuente base64 de `png`, `jpeg`, `gif` o `webp` pasa a `{ type: 'input_image', image_url: 'data:<media_type>;base64,<data>' }`; con fuente URL, a `{ type: 'input_image', image_url: url }`. En un resultado de herramienta, `output` es la lista de `input_text` e `input_image` cuando hay una imagen, y una cadena cuando no. Esto solo ocurre si `images` es verdadero: `config/sanitize.json` gana `"gpt-6.3-astra": { "images": true }`.
- Documentos (R18): un documento con fuente de texto, o con contenido de bloques de texto, conserva su texto como `input_text`. Un documento con fuente base64 o URL, o una imagen de formato no admitido, no se envía: en su lugar va un aviso visible, con estas plantillas exactas:
  - `[aether-ext notice: the document "<título o nombre>" (<media_type>) was not sent: only text documents reach this model.]`
  - `[aether-ext notice: an image of type <media_type> was not sent: only png, jpeg, gif and webp images reach this model.]`
  Un aviso nunca imita contenido visto. El texto de los mensajes ordinarios no cambia.
- Flujo Messages: `sanitizeMessages` y sus marcadores `MEDIA_IMAGE` y `MEDIA_DOCUMENT` no se tocan (R22).

### D4. Decodificador Responses (R7, R3). Serves: C1

`responses.mjs` exporta `createResponsesDecoder(onEmit)` con la misma interfaz `{ feed, finish }` que `createSseDecoder`. Tiene su propio encuadre SSE (unas veinte líneas repetidas, a propósito: el decodificador de Messages queda intacto). Eventos:

- `response.output_text.delta`: emite `{ kind: 'text', index: output_index, text }` al llegar.
- `response.output_item.done`: guarda el elemento tal cual en su `output_index`. Un `message` que no recibió deltas emite su texto; un `function_call` emite `{ kind: 'tool', index, id: call_id, name }` y `{ kind: 'input', index, json: arguments }` completos. Un elemento `reasoning` solo se guarda.
- `response.completed` (o `response.done`): lee la utilización y toma `response.output` solo si no llegó ningún `output_item.done` (R7: el evento terminal puede no repetir los elementos).
- `response.failed`, `error` o `response.incomplete`: `finish()` devuelve `{ error }` con el mensaje del servidor; sin evento terminal, `{ error: 'the stream ended before response.completed' }`; argumentos que no son JSON, el mismo error que en Messages.
- Éxito: `finish()` emite `stop` y devuelve `{ answer, toolUses: [{ name, input }], stopReason, usage, items }`, con `stopReason = 'tool_use'` si hay llamadas y `'end_turn'` si no. La utilización se mapea al formato que ya lee `recordUsage`: `input_tokens` menos `input_tokens_details.cached_tokens`, más `cache_read_input_tokens` igual a esos cacheados, y `output_tokens`, de modo que `lastTokens` no cuenta dos veces.
- `stream.mjs` imprime, antes de `final`, `{ kind: 'state', items }` y después `final` **sin** `items`. El estado opaco viaja solo por esa línea.

### D5. Continuidad aislada (R1, R3, R4). Serves: C1

Módulo nuevo `hooks/continuity.mjs` (puro, sin Node ni escrituras): `createContinuity()` devuelve `{ bind({ model, origin }), record(messages, items), match(messages), clear() }`.

- `bind` limpia todo cuando cambia el modelo o el origen. La sesión es la instancia de `register()`, que ya tiene su propio `state`.
- `record(messages, items)` guarda un turno `{ fp, callIds, text, items }`, con `fp = fingerprint(messages)`, `callIds` de los `function_call` y `text` de los `output_text` de los `message`.
- Comparar el historial visible confirmado de manera exacta, no con un hash débil ni con solo los ids. `fingerprint(messages)` representa una secuencia de filas canónicas (texto, rol, argumentos y nombre, ids, resultados, errores, adjuntos; sin `thinking` ni metadatos volátiles). Mantener en memoria una sola copia de las filas compartidas y los elementos por paso, no un historial completo por turno. Comparar en una pasada y eliminar las coincidencias a partir del primer cambio. Confirmar también el propio mensaje asistente (texto, ids, nombres y argumentos normalizados de D7: `continuity.mjs` importa `normalizeToolInput` de `./tool-input.mjs`, el mismo módulo puro que usa `register.mjs`, y normaliza igual los `arguments` guardados y el `input` visible, sin tocar los elementos guardados). Una llamada cuyos resultados no están todos en las filas de usuario que siguen no recibe estado. Si cambian argumentos, adjuntos o resultados previos bajo el mismo id no reutilizar el estado que dependía de ellos. No importar Node ni generar huellas con un algoritmo casero.
- `match(messages)` devuelve `[{ index, items }]` solo para los pasos con historial anterior y respuesta visible coincidentes. Invalidar también pasos incompletos (faltan resultados) y descendientes de un paso modificado. Ninguna reutilización por mera semejanza o igualdad de longitud. Un turno confirmado se conserva si se agrega contenido nuevo al final.
- En `register.mjs`: `payloadFor` (solo en Responses) llama a `bind` y pone `payload.opaque = match(messages)`; `turn.step` guarda la línea `state` del hijo y, solo si llegó `final`, llama a `record(payload.messages, items)`. Un flujo cortado, un error o una interrupción no registran nada. La compactación correcta, el cambio de modelo (`applySwitch`) y el cambio de origen llaman a `clear`, igual que salir de la integración, reiniciar/cargar sesión, cambiar de protocolo o abortar un paso. Registrar el estado solo después de validar la respuesta.
- `turn.step` no cede nunca la línea `state`: ni los eventos que cede ni el resultado devuelto llevan `items`; el único `ui.log` del módulo no los menciona; el módulo no escribe archivos (A7).

### D6. Credenciales y repetición (R5). Serves: C1

- En Responses, `sendRequest` envía `Authorization: Bearer <key>` y `Content-Type`; no envía `x-api-key` ni `anthropic-version`. En Messages las cabeceras no cambian (las pruebas que fijan «sin `Authorization`» siguen en pie).
- `stream.mjs` exige `new URL(input.url).origin === input.origin` en Responses; si no, responde un error sin enviar nada. El usuario y la contraseña de la URL se siguen quitando, y `scrub` redacta la clave en cualquier mensaje. Node no sigue redirecciones: la clave no cruza a otro origen.
- Una petición ya enviada no se repite: `stream.mjs` hace un solo `POST` sin reintento y `turn.step` ante un corte cede el texto de error y no vuelve a llamar. Un corte a mitad de llamada de herramienta da error y no da `final` ni estado.

### D7. Herramientas opcionales y entradas vacías (R8, R9, R10). Serves: C2

La lectura del código confirma el camino: ni el decodificador ni el historial fabrican vacíos. `toolUses` es `JSON.parse` de lo que el modelo escribió, y `sanitizeMessages` reenvía `b.input`. Los vacíos vienen de la salida del modelo (la causa de fondo no está probada, como dice #389); por eso se corrige en el esquema y en la salida, y solo en las herramientas conocidas.

- `schemas.mjs`, esquemas: `BUILTIN_TOOL_SCHEMAS.Agent.isolation` pasa a `{ type: 'string', enum: ['worktree', 'remote'] }` y no entra en `required`. Con tipos generados de builtins (`BuiltinToolInputs`), `tsTypeToJsonSchema(raw, { builtin: true })` ignora los miembros `undefined` de una unión: `"worktree" | "remote" | undefined` produce el `enum`, no `{}`. `null` queda fuera de este cambio, y los esquemas de `McpToolInputs` se leen sin esa opción: salen como hoy (R10). Las propiedades con `?` siguen fuera de `required`.
- `hooks/tool-input.mjs`, módulo local puro, exporta `normalizeToolInput(name, input)` (reexportar en `schemas.mjs` para el hijo y sus pruebas; el hook nunca importa `schemas.mjs` pues tiene `node:fs`), con una tabla de datos `NOT_APPLICABLE` de pares herramienta-clave y el valor vacío que no aplica: `Agent.isolation: ''`, `Read.pages: ''`, `Bash.description: ''`. Quita solo esas claves y solo con ese valor; no toca ninguna otra herramienta ni clave, no toca nombres `mcp__*` (R10) y no toca `false` ni `0` en Bash ni `''` de otras claves (por ejemplo `Edit.new_string: ''` o `Edit.replace_all: false`). Devuelve el mismo objeto cuando no cambia nada.
- `register.mjs`, en `turn.step`, antes de ceder los eventos retenidos de herramienta: agrupa los eventos `input` por `index`, une su `json`, lo analiza, aplica `normalizeToolInput` con el nombre del evento `tool` del mismo índice y, solo si algo cambió, cede un único `input` con el JSON normalizado. Si el JSON no se analiza o no cambió, cede los eventos originales sin tocarlos. Lo mismo se aplica a cada `toolUses[i].input` del resultado devuelto. Es el mismo código para Messages y Responses.

### D8. Cifras de contexto y resumen automático (R11, R12, R13). Serves: C3

- `register.mjs` gana una tabla de datos `MODEL_CONTEXT = { 'gpt-6.3-astra': { catalog: 272000, advertised: 872000 } }`. `decide` devuelve `ctxExplicit` (el usuario fijó `AETH_EXT_CTX` con un número válido) y `ctx = explícito ?? MODEL_CONTEXT[model]?.catalog ?? 200000`. `applySwitch` usa para un modelo de la tabla `explícito ?? catalog` y nunca el `context_length` de la lista; para cualquier otro modelo queda exactamente como hoy (la lista, o 200000), así que el `32k` de `alpha-1` sigue valiendo.
- La cifra prudente alimenta el umbral `floor(ctx × compactPct / 100)` de `recordUsage` y de `applySwitch`, y la línea de estado. Para un modelo de la tabla, `activeText`, `statusText` y la confirmación de `/aeth-ext model` añaden «(advertised max 872k, effective window not verified)»; la lista de modelos sigue mostrando el `context_length` anunciado como lo que es.
- `session.compact`, después de la guarda `compactGuard` y solo con `trigger === 'auto'`: si `state.lastTokens > 0`, la medición no es vieja (`messages.length >= state.usageCount`; `usageCount` es el número de mensajes **en forma de sesión** de la petición que produjo la medición, es decir `(await $.session.messages()).length` sin `as: 'api'`, que es la forma que recibe `session.compact`: una ronda de herramienta puede tener números de filas distintos en las dos formas, y comparar las dos formas haría ver siempre vieja una medición real) y `lastTokens < floor(ctx × compactPct / 100)`, responde `{ skip: 'aether-ext: not compacting yet (<medido> of <umbral> tokens measured; below the integration threshold)' }` y no envía ninguna petición. `manual`, `plugin` y las instrucciones del usuario no pasan por esta regla.
- Sin medición confiable (uso 0, tras compactación, cambio de modelo o historial más corto que `usageCount`) no hay `skip` por margen y el resumen se hace con el modelo externo, con el freno `compactGuard` existente contra repeticiones (R13, A6). `applySwitch` pone `lastTokens` a 0 (hoy no lo hace), pero después de calcular su aviso de `/compact` con el `lastTokens` anterior: el aviso se calcula primero, se guarda el texto y solo entonces se pone a 0 el contador (el pin `tests/aether-ext-module.test.js:461-466` lo exige). Ante exceso real de contexto el camino existente (`needsCompact`, `compactGuard`) no cambia.

### D9. Petición de compactación (R14, R15, R16). Serves: C4

- `protocol.mjs`: `COMPACT_TOOL_MAX_CHARS` y `clipCompactText` desaparecen. `compactUserMessage(messages, instructions, ctx)` devuelve `{ text, fits }`. Presupuesto con nombre `compactBudgetChars(ctx) = floor(ctx × 0.5) × 3` caracteres, sobre la petición entera (transcripción más instrucciones, `COMPACT_PROMPT` incluido). Si cabe, todo va entero, sin la marca `... [truncated]`.
- Si no cabe, se reducen primero los pares llamada-resultado más antiguos que no estén protegidos: el resultado pasa a `[aether-ext reduced: N chars omitted]`, con N los caracteres omitidos; si hace falta más, la entrada del mismo par pasa a la misma marca. Un resultado o una entrada solo se sustituye si es más largo que la marca: reducir nunca alarga la petición. El par sigue siendo un par (la llamada y su resultado quedan, uno con marca): ni se duplica ni queda huérfano. Nunca se reducen: el texto de los mensajes del usuario y del asistente, todo resultado con `is_error` verdadero y los últimos 6 pares completos (valores con nombre `COMPACT_PROTECTED_PAIRS = 6`). Las llamadas sin resultado y los resultados sin llamada se conservan y no cuentan como pares.
- Si lo protegido por sí solo no cabe, `fits` es `false` y `text` es el texto tras toda reducción posible. `session.compact` entonces no envía nada: responde `skip` con el mismo motivo de contexto excedido de hoy y fija `compactGuard`.
- En la forma `SessionMessage` del host (Claude Code 2.1.352), el asistente trae `toolUses[{tool_use_id,tool,input,text?,isError?}]` y el mensaje de usuario posterior trae `toolResults[{tool_use_id,text,isError}]`, aun en orden diferente. Un par se une solo por id (`tool_use_id`, o `id` en la forma heredada), dentro de una fila o entre filas; no se reconcilia por posición, y una llamada o un resultado sin id coincidente queda sin par. El resultado de una llamada es el de `toolResults` con su id y, si no lo hay, el `text` que la llamada lleve; nunca los dos. Se usa el texto visible (`text`), no el registro privado `result` si hay texto. Cada par se imprime en el sitio de la llamada y su resultado no se repite en su fila de usuario. Se admiten también las formas heredadas (`name`, `id`, resultado en la misma fila) y los errores `isError`/`is_error`, de la llamada o del resultado. Los `handle` del host no se usan (P16).
- `register.mjs` pasa `currentCtx(state, cfg)` a `compactUserMessage`. `COMPACT_PROMPT`, `NEUTRAL` y `system = NEUTRAL.intro.text` no cambian (R16). En Responses la petición de compactación usa el mismo `wireFor` (un solo mensaje de usuario, sin `opaque`).

### D10. Avisos de adjuntos al usuario (R18, A4). Serves: C5

`stream.mjs` imprime `{ kind: 'notice', text }` por cada aviso de D3; `turn.step` lo recibe, lo pasa por `logMessage` (que ya existe) una vez por texto distinto y por paso, y no lo cede como texto del modelo. El mismo texto ya está en la petición, así que el modelo no confunde un marcador con contenido visto.

### D11. Documentación (R11, R21). Serves: C3, C6

`docs/guide/aether-ext.md` describe: el destino compatible y cuándo se usa Responses; la continuidad y que el estado opaco queda en la memoria del proceso; las tres cifras de contexto (872000 anunciado, 272000 del catálogo, ventana efectiva sin comprobar) y la regla de `AETH_EXT_CTX`; el presupuesto de compactación y su marca; los adjuntos y sus avisos; la línea de credenciales (`x-api-key` en Messages, `Authorization: Bearer` en Responses y en la lista de modelos). Sigue conteniendo `200000`, `16384`, `80` y `authorization: Bearer`.

## Files

Todos bajo `plugins/aether-ext/` salvo indicación.

| Archivo | Acción | Por qué | Pruebas que lo fijan |
| --- | --- | --- | --- |
| `hooks/responses.mjs` | nuevo | D1 a D4: constantes, `isCompatibleRow`, `buildResponsesBody`, `toResponsesInput`, decodificador | nuevas (`tests/aether-ext-responses.test.js`) |
| `hooks/tool-input.mjs` | nuevo | D7: tabla y normalización sin Node para el hook | `tests/aether-ext-schemas.test.js` y tests del host |
| `hooks/continuity.mjs` | nuevo | D5: estado opaco, huella y coincidencia; importa `tool-input.mjs` (la tarea 5 depende de la 1) | nuevas (`tests/aether-ext-continuity.test.js`) |
| `hooks/protocol.mjs` | cambia | `responsesUrlFrom`, `owned_by` en `sanitizeModels` (D1); presupuesto de compactación (D9) | `tests/aether-ext-protocol.test.js:228-240` (sanitizeModels deepEqual), `:623-645` (fija `COMPACT_TOOL_MAX_CHARS` en 2000, la marca y que no haya 2001 caracteres: cambia con D9), `:614-621` (COMPACT_PROMPT, se conserva) |
| `hooks/stream.mjs` | cambia | rama Responses, Bearer, origen, líneas `state` y `notice` (D2, D6, D10) | `tests/aether-ext-stream.test.js:73-97` (claves del cuerpo Messages), `:84`, `:113-114`, `:286-293` (Messages sin `Authorization`), `:168` (corte a mitad de llamada), `:319-336` (pasa el retorno de `compactUserMessage` como `content`; con `{ text, fits }` lo reescribe la tarea 2, que posee el archivo, y la tarea 6 depende de ella) |
| `hooks/schemas.mjs` | cambia | `Agent.isolation`, uniones con `undefined`, `normalizeToolInput` (D7) | `tests/aether-ext-schemas.test.js:46-59`, `:75-108`, `:120-129` |
| `hooks/register.mjs` | cambia | `wireFor`, continuidad, normalización al ceder, avisos, cifras de contexto, margen, presupuesto (D1, D5, D7, D8, D9, D10) | `tests/aether-ext-module.test.js:412-435` (`32k` de alpha-1: se conserva), `:837-877` (compactación: el `auto` de `:852-854` no cambia, porque corre tras una compactación `manual` que deja `lastTokens` en 0 y sin medición no hay `skip`; la ausencia de 2001 caracteres de `:873-875` pasa a presencia), `:890-948`, `:972-991`, `:1113-1121`, `:1124-1143`; `hooks/register.test.ts:146-160` |
| `config/sanitize.json` | cambia | `gpt-6.3-astra` con `images: true` (D3) | `tests/aether-ext-protocol.test.js:555-557` (entrada de gemini) |
| `launcher/aeth-ext` | cambia (comentarios) | cifras de contexto en la ayuda (D11) | `tests/aether-ext-launcher.test.js` |
| `skills/setup/SKILL.md` | cambia | línea de `AETH_EXT_CTX` (D11) | `tests/aether-ext-setup.test.js:168` |
| `docs/guide/aether-ext.md` | cambia | D11 | `tests/aether-ext-docs.test.js:12-35`, `:77-92` |
| `docs/reference/components.md` | cambia | los dos módulos nuevos del complemento | `tests/components-docs.test.js:150` |
| `tests/aether-ext-responses.test.js`, `tests/aether-ext-continuity.test.js` | nuevos | pruebas de unidad de D1 a D5 | — |
| `tests/aether-ext-astra.test.js` | nuevo | pruebas de extremo a extremo con servidor local simulado (R20) | — |
| `tests/aether-ext-protocol.test.js`, `tests/aether-ext-stream.test.js`, `tests/aether-ext-schemas.test.js`, `tests/aether-ext-module.test.js`, `tests/aether-ext-docs.test.js` | cambian | los pines de la tabla de arriba | — |
| `tests/aether-ext-plugin.test.js` | cambia | `:40-43` (`R18, C4`: prohíbe `/router/i` en el texto y en la ruta de todo archivo del plugin) se reescribe para admitir solo la línea `TARGET_OWNER` de `hooks/responses.mjs` (D1, excepción a la spec 047 R18/C4); la lista de piezas `R1` gana los dos módulos | — |

No se tocan `hooks/mcp.mjs`, `hooks/models.mjs`, `hooks/hooks.json`, `.claude-plugin/plugin.json` ni `plugins/aether/**`. Ninguna tarea posee archivos bajo `specs/` ni `.specify/`. La regla de registro de `.specify/plan-rules.json` que aplica es la de `docs/reference/components.md`, que ya está en la tabla.

## Verification

Comando: `npm test` (incluye `tests/aether-ext-*.test.js`), `npm run test:mod` (los hooks del complemento) y `npm run check` al final (C6). Las pruebas de extremo a extremo usan servidores HTTP locales simulados; no hay inferencias reales.

- **C1.** (a) Servidor simulado que responde con elementos `reasoning` cifrados, un `message` con fase y dos `function_call` en paralelo, y luego con otro turno: la segunda y la tercera petición reales del adaptador llevan los elementos originales en orden, con fases, `call_id` y cada llamada seguida de su resultado. (b) El valor opaco no aparece en lo que cede `turn.step`, en el resultado devuelto, en `calls.logs`, en `calls.status`, y `calls.writes` es 0. (c) Dos ramas del mismo hilo, compactación, `applySwitch`, un segundo `mount` (reinicio) y un paso sin `final` no llevan estado de otra historia, modelo u origen. (d) Un estado ausente o que no coincide envía solo lo visible, sin datos inventados. (e) Un corte tras enviar la petición deja una sola petición en el servidor. (f) El Bearer llega al origen configurado y, con un segundo `mount` hacia otro origen, ese origen no recibe el del primero; un 401 da una sola línea de error sin la clave. (g) `response.output_item.done` cuenta aunque el evento terminal no repita los elementos.
- **C2.** Pruebas de `schemas` con tipos generados y de respaldo (`isolation` ausente, `worktree`, `remote`; vacío rechazado por el esquema); pruebas de `normalizeToolInput` con Agent `isolation: ''`, Read `pages: ''` y Bash con sus claves vacías (se quitan), con `false`, `0` y `''` de otras claves (se conservan) y con una herramienta `mcp__…` con argumentos vacíos o en cero (pasa sin cambios). Se ejecutan en los flujos Messages y Responses con `mount` y servidor simulado.
- **C3.** Simulación de los dos cortes con `lastTokens` 201617 y 215617, ctx 272000 y 80 %: `session.compact` con `auto` responde `skip` con motivo y el servidor no ve ninguna petición; con 217600 o más resume; con uso ausente, tras compactar, tras cambio de modelo o con historial más corto no hay `skip` por margen; exceso real y fallo activan `compactGuard` sin bucle y sin perder historial; `manual` y `plugin` no pasan por la regla; con y sin `AETH_EXT_CTX` fijado. Las mismas pruebas con un modelo de otro destino (Messages) prueban R12 a R13 en los dos flujos. La línea de estado muestra 272k para Astra y `32k` para alpha-1 sigue igual.
- **C4.** Un resultado de 5000 caracteres con una decisión después del carácter 2000 aparece entero en la petición de compactación que llega al servidor simulado; con contenido que no cabe: presupuesto total, marca exacta, sin duplicados ni huérfanos, errores, mensajes y últimos 6 pares completos, nueve secciones y sistema neutral intactos; si lo protegido no cabe, `skip` sin petición. En Messages y en Responses.
- **C5.** La petición real al servidor simulado contiene la imagen de un mensaje y la de un resultado de herramienta, el texto del documento, y el aviso exacto para un documento base64 y para una imagen de formato no admitido; el mismo aviso llega a `calls.logs`. Messages conserva sus marcadores actuales.
- **C6.** Pruebas existentes de Messages sin cambios (sin `Authorization`, sin `output_config` con `auto`, destinos no compatibles, sesión apagada, subagentes); `max` explícito llega como `reasoning.effort` y `auto` no envía esfuerzo; la exclusión de Astra de la delegación sigue fijada por `tests/codex-models.test.js:37-41` y `tests/prices.test.js:47`; `npm test`, `npm run test:mod` y `npm run check` en verde.

## Assumptions

- **P1.** Reconocimiento del destino: la fila de `/v1/models` del propio modelo con `owned_by: aether-router`. No basta que haya otras filas del Router. Reversible (cambia `isCompatibleRow`).
- **P2.** La URL de Responses es la de Messages con `/messages` cambiado por `/responses`. Si no termina en `/messages`, se usa Messages.
- **P3.** Declarar `strict: false` en la envoltura de cada función de Responses, sin mutar ni relajar `parameters` ni adjuntar esa propiedad a Messages. Fuente: https://developers.openai.com/api/docs/guides/function-calling (2026-12-18); omitirlo permite que Responses normalice opciones a obligatorias.
- **P4.** `reasoning` va siempre; solo lleva `effort` si hay esfuerzo. No se pide resumen de razonamiento.
- **P5.** La utilización de Responses se traduce al formato de Messages que ya lee `recordUsage`, restando los cacheados del total de entrada.
- **P6.** R11 y R12 limitan el cambio de cifra a los modelos de la tabla `MODEL_CONTEXT` (hoy solo Astra). Los demás modelos mantienen su cifra de hoy (la lista o 200000). Resuelve la nota 3 del mapa: el pin `32k` de alpha-1 se conserva. Reversible: añadir un modelo a la tabla.
- **P7.** Solo cachear listas válidas por origen y modelo. Si falla la consulta usar Messages para ese paso y volver a intentar la detección en el próximo paso, nunca la inferencia.
- **P8.** La huella del historial y la comparación de texto de D5 son la definición de «historial confirmado». Si el anfitrión reescribe el texto de un mensaje de asistente, el estado de ese turno no se usa y se envía solo lo visible (seguro por R2).
- **P9.** Solo quitar `isolation: ''` de Agent, `pages: ''` de Read y `description: ''` de Bash. No se acreditó que timeout 0 ni run_in_background false fueran inválidos: preservarlos expresamente.
- **P10.** Un resultado con `is_error` va a Responses como su texto, sin marca de error (la API no la tiene); no se inventa un prefijo.
- **P11.** `response.incomplete` se trata como error del flujo: sin `final` y sin estado.
- **P12.** Una llamada sin resultado, o un resultado sin llamada, se omiten de `input` (D3).
- **P13.** Sin versión nueva, sin entrada de changelog y sin decisión nueva en `docs/decisions.md`: publicar y versionar quedan fuera de la spec.
- **P14.** La utilización de `lastTokens` vieja es la de una petición con más mensajes de sesión de los que hay ahora (`messages.length < usageCount`, los dos contados en forma de sesión). Un retroceso al mismo largo no se detecta; el freno `compactGuard` lo cubre.
- **P15.** Los dos archivos de pruebas de extremo a extremo copian los helpers de servidor y de `mount` en lugar de compartirlos: el repositorio ya los repite por archivo.
- **P16.** `session.compact` no devuelve mensajes recientes del host por `handle`: R15 protege los últimos 6 pares dentro de la petición de compactación, y devolver un sufijo sin resumir cambiaría la decisión 1 de la spec 055 (un solo mensaje de resumen) sin que la spec lo pida. Reversible: añadir ese sufijo exige un requisito nuevo en la spec.

## Risks

- **El contrato del Router es parcial.** La tarjeta comprueba `/v1/models`, el Bearer y las claves del cuerpo, no la forma exacta de `function_call_output` con imágenes ni de los elementos devueltos tal cual. Plan: las pruebas fijan la forma elegida; la forma real se valida con una inferencia en otra sesión, que esta spec excluye.
- **Estado opaco por el hijo.** El estado viaja del hijo al módulo por la salida estándar del proceso, y el payload con `opaque` por su entrada. Se supone, por A7, que el anfitrión no las escribe en la transcripción. No está verificado; si se descubre lo contrario, hay que decirlo y mover el estado a un archivo fuera de la transcripción, lo que R3 prohíbe: se pararía y se preguntaría.
- **Causa de los vacíos sin probar (#389).** Normalizar la salida y corregir el esquema puede no explicarlos del todo. La tabla `NOT_APPLICABLE` es estrecha a propósito: no toca valores con significado.
- **La spec tiene una frase ambigua en R15.** «Un par se reduce entero o no se toca» y «se sustituye el resultado y, si hace falta, la entrada» se leen aquí como: el par sigue siendo par (llamada y resultado presentes), con el resultado o con el resultado y la entrada sustituidos por la marca. Si el dueño quiere otra lectura, cambia solo la reducción de D9.
- **La evidencia de C2 no pasa por el validador del anfitrión.** C2 pide que el validador de Claude Code acepte las llamadas normalizadas. Ninguna tarea maneja ese validador (`register.test.ts` no lo ejerce): las pruebas fijan `normalizeToolInput` y lo que `turn.step` cede, y que el validador acepte ese resultado se supone a partir de #389. Pregunta abierta para el Lead.
- **Fallo de catálogo.** El siguiente paso puede recuperar Responses sin repetir una inferencia ni cruzar estado entre protocolos (P7).
- **Texto del anfitrión distinto del cedido.** Si Claude Code guarda el texto del asistente de otra forma que como lo cedimos, `match` no coincide y se pierde la continuidad sin error (se envía lo visible). Las pruebas de extremo a extremo lo cubren con la forma de `messages` del simulador; en el anfitrión real, una medición posterior lo confirmará.
- **Forma de los mensajes de sesión.** Los tipos instalados de Claude Code 2.1.352 (`SessionCompactInput`, `SessionMessage`, `ToolUseSummary`, `ToolResultSummary`) confirman la misma forma de sesión en ambas lecturas, con resultados en mensajes de usuario y también reflejados en la llamada; las pruebas deben representar ambas filas. No inferir que toda ronda ocupa dos mensajes.
- **Un 400 «prompt is too long» en Responses.** La tarea 6 reutiliza el camino de estados HTTP de Messages (`isContextExceeded`), y una prueba lo fija; que el Router responda así en Responses no está verificado.
- **El retroceso al mismo largo de historial** (P14) no se detecta por la medición; la huella de D5 sí protege el estado opaco.
- **Los pins que cambian** (`tests/aether-ext-module.test.js:873-875` y `tests/aether-ext-protocol.test.js:623-645`) cambian por la intención de la spec (C3, C4); las tareas que los poseen los reescriben, no los borran.

## Complexity

| Violation | Why needed | Simpler alternative rejected because |
| --- | --- | --- |
| Módulo nuevo `continuity.mjs` con la huella `fingerprint` del historial confirmado | R1 y R4 piden devolver el estado opaco solo a su historial confirmado y aislarlo de ramas, compactación, reinicios e interrupciones | Casar solo por `call_id` no cubre los turnos de respuesta final sin llamadas y no distingue ramas con el mismo texto; guardar un contador de mensajes se rompe con cualquier reescritura del historial |
| `tool-input.mjs` puro | R8–R10: el hook de Claude Code no tiene Node y no admite importar el lector de esquemas de disco | Duplicar las tablas de normalización permitiría que el historial visible y la confirmación discreparan |
| Línea `notice` del hijo y `logMessage` en `turn.step` | R18 y A4 piden que el aviso de un adjunto no enviable llegue al usuario, no solo al modelo | Dejar el aviso solo dentro de la petición oculta al usuario que un formato no se envió, y un error cortaría el turno, que A4 descarta |
| Memoria del reconocimiento del destino (`state.wire`) | R6 pide reconocer el destino con `/v1/models` y R5 pide no repetir llamadas innecesarias; sin memoria se leería la lista en cada paso | Leer la lista en cada paso añade un proceso y hasta 10 s de espera por paso |
| Normalización de entradas de herramienta que une los eventos `input` retenidos | R9 pide que los vacíos incompatibles no lleguen al validador; los eventos llegan en trozos y solo se pueden normalizar enteros | Normalizar cada trozo parcial es imposible; normalizar en el hijo cambiaría el contrato de eventos de Messages que R22 pide conservar |
