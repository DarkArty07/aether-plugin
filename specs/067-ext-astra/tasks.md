# 067 · Tasks: continuidad y fidelidad de Astra en aeth-ext

**Spec:** [spec.md](spec.md)

## Global Constraints

- Todo bajo `plugins/aether-ext/` salvo `tests/`, `docs/`. Módulos ES (`.mjs`) de Node 22, sin dependencias nuevas; solo `node:*` de la biblioteca estándar. Las pruebas son CommonJS (`'use strict'`, `node:test`, `node:assert/strict`) y cargan los módulos con `import(pathToFileURL(...).href)`.
- Claude Code 2.1.352: el grafo importado por `register.mjs` no dispone de Node ni admite `import()`; solo módulos locales puros sin `node:*`, `require`, `process` o `Buffer`. `stream.mjs`, `models.mjs` y `schemas.mjs` pertenecen al hijo Node, **no** se importan desde el hook (el `Buffer` que ya usa `trimSystem` de `protocol.mjs` solo se llama desde `stream.mjs`). Validar el mod real con `claude plugin test plugins/aether-ext`.
- Sin inferencias reales (A3): toda prueba de extremo a extremo usa un servidor HTTP local simulado y datos sintéticos. Ninguna tarea lee claves, bases ni conversaciones.
- El flujo Messages no cambia (R22): sin `Authorization`, sin `output_config` con `auto`, mismos marcadores `MEDIA_IMAGE` y `MEDIA_DOCUMENT`, mismas cabeceras `x-api-key` y `anthropic-version`. Las pruebas existentes que lo fijan siguen en pie, salvo los dos pins que la spec cambia a propósito (`tests/aether-ext-protocol.test.js` el de `COMPACT_TOOL_MAX_CHARS`, y `tests/aether-ext-module.test.js` el de `'W'.repeat(2001)`): se reescriben, no se borran. El caso `auto` de `tests/aether-ext-module.test.js:852-854` no cambia: corre tras una compactación `manual` que deja `lastTokens` en 0, y sin medición no hay `skip`.
- El estado opaco de Astra (los elementos `reasoning` cifrados, mensajes con fase y llamadas) vive solo en la memoria del proceso. Nunca va en un evento que cede `turn.step`, en el resultado que devuelve, en `$.ui.log`, en `$.ui.status`, en un archivo (`$.fs.write` sigue en 0) ni en un mensaje de error.
- Nombres: el nombre del destino compatible no lleva la palabra del Router en ningún identificador. `hooks/responses.mjs` exporta `RESPONSES_MODEL = 'gpt-6.3-astra'` e `isCompatibleRow(models, id)`; su constante privada `TARGET_OWNER = 'aether-router'` es la única línea de todo el plugin que nombra el servicio (ver la tarea 3: `tests/aether-ext-plugin.test.js` prohíbe esa palabra en el plugin y se ajusta solo para esa línea). Ningún otro archivo del plugin (ni `SKILL.md`, ni los comentarios del lanzador) usa la palabra.
- Valores con nombre y su sitio: `COMPACT_PROTECTED_PAIRS = 6` y `compactBudgetChars(ctx)` en `hooks/protocol.mjs`; `MODEL_CONTEXT = { 'gpt-6.3-astra': { catalog: 272000, advertised: 872000 } }` en `hooks/register.mjs`; `NOT_APPLICABLE` y `normalizeToolInput` en `hooks/tool-input.mjs`, reexportados por `hooks/schemas.mjs`.
- La marca de reducción es exactamente `[aether-ext reduced: N chars omitted]`. Los avisos de adjuntos son exactamente `[aether-ext notice: the document "<título o nombre>" (<media_type>) was not sent: only text documents reach this model.]` y `[aether-ext notice: an image of type <media_type> was not sent: only png, jpeg, gif and webp images reach this model.]`; sin título ni nombre, el documento se llama `untitled`. Una imagen cuando el modelo no admite imágenes (`images` falso) lleva el mismo aviso de imagen.
- Sin versión nueva, sin entrada de changelog, sin decisión nueva en `docs/decisions.md`, sin publicar ni fusionar (spec, «Out of scope»). Ninguna tarea es dueña de archivos bajo `specs/` ni `.specify/`.
- Las pruebas de extremo a extremo de una tarea que ya existe en otra solo se reescriben donde la spec lo pide; las nuevas van en el archivo que la tarea posee.
- Un solo `POST` por paso, sin reintento (R5). Un destino que no es el compatible nunca llega a `hooks/responses.mjs`.

## Aether Execution

- Test command: `npm test`
- Max agents: 200

## Checklist

- [ ] T001 [P] [US4] Aceptar `isolation` ausente, `worktree` o `remote` y definir `normalizeToolInput` in plugins/aether-ext/hooks/schemas.mjs → Task 1
- [ ] T002 [P] [US8] Presupuesto de la petición de compactación sin el corte a 2000 y reducción por pares in plugins/aether-ext/hooks/protocol.mjs → Task 2
- [ ] T003 [P] [US1] Petición, historial a `input` y decodificador de Responses in plugins/aether-ext/hooks/responses.mjs → Task 3
- [ ] T004 [US11] URL de Responses y `owned_by` en la lista de modelos in plugins/aether-ext/hooks/protocol.mjs → Task 4
- [ ] T005 [US2] Continuidad aislada del estado opaco in plugins/aether-ext/hooks/continuity.mjs → Task 5
- [ ] T006 [US1] Rama Responses del hijo: Bearer, origen, líneas `state` y `notice` in plugins/aether-ext/hooks/stream.mjs → Task 6
- [ ] T007 [US11] Elegir el flujo y enviar la petición Responses desde el módulo in plugins/aether-ext/hooks/register.mjs → Task 7
- [ ] T008 [US1] Devolver el estado opaco a su historial confirmado y avisar los adjuntos in plugins/aether-ext/hooks/register.mjs → Task 8
- [ ] T009 [US6] Cifras de contexto, margen del resumen automático y petición de compactación in plugins/aether-ext/hooks/register.mjs → Task 9
- [ ] T010 [US5] Normalizar los vacíos de herramienta al ceder in plugins/aether-ext/hooks/register.mjs → Task 10
- [ ] T011 [US12] Documentar y registrar los módulos nuevos in docs/guide/aether-ext.md → Task 11
- [ ] T012 [US12] Cifras de contexto en el lanzador y en la habilidad de configuración in plugins/aether-ext/launcher/aeth-ext → Task 12

### Task 1: Herramientas con parámetros opcionales de verdad

**Aether:**
- Area: ext-schemas
- Owns: `plugins/aether-ext/hooks/schemas.mjs`, `plugins/aether-ext/hooks/tool-input.mjs`, `tests/aether-ext-schemas.test.js`
- Depends on: none
- Serves: R8, R9, R10, R22

**Interfaces:**

En `plugins/aether-ext/hooks/schemas.mjs`:

- `BUILTIN_TOOL_SCHEMAS.Agent.properties.isolation` pasa a `{ type: 'string', enum: ['worktree', 'remote'] }` y no entra en `required` (`required` queda `['description', 'prompt']`).
- `tsTypeToJsonSchema(raw, opts)`, con `opts = { builtin?: boolean }` (por defecto `{}`): solo con `opts.builtin === true`, los miembros `undefined` de una unión se ignoran antes de decidir. `"worktree" | "remote" | undefined` produce `{ type: 'string', enum: ['worktree', 'remote'] }` (hoy produce `{}`); `string | undefined` produce `{ type: 'string' }`. Sin `builtin`, la salida es exactamente la de hoy (R10). `null` queda fuera de este cambio: una unión con `null` sale como hoy (`{}`), con o sin `builtin`, de modo que ningún esquema MCP que lo admite pierde esa opción. `parseObjectBody(body, opts)` y `parseInterfaceMap(src, interfaceName, opts)` pasan `opts` hacia abajo; `loadToolSchemas` pasa `{ builtin: true }` solo al leer `BuiltinToolInputs` y nada al leer `McpToolInputs`.
- En el nuevo módulo puro `hooks/tool-input.mjs`, sin importaciones, reexportado por `schemas.mjs`: `export const NOT_APPLICABLE` y `export function normalizeToolInput(name, input)`:
  - `NOT_APPLICABLE` es un objeto de datos: `{ Agent: { isolation: '' }, Read: { pages: '' }, Bash: { description: '' } }`. Conservar `timeout: 0` y `run_in_background: false` cuando vienen explícitos (P9).
  - `normalizeToolInput` devuelve el mismo objeto `input` (misma referencia) cuando no hay nada que quitar. Si hay algo, devuelve una copia sin las claves de `NOT_APPLICABLE[name]` cuyo valor sea exactamente el valor vacío de la tabla (`===`). No toca ninguna otra herramienta, ninguna otra clave, ningún nombre que empiece por `mcp__`, ni un `input` que no sea un objeto simple (lo devuelve igual).

**Tests (write first):**

En `tests/aether-ext-schemas.test.js`, añadir (el archivo ya define `load()`):

```js
test('067 R8: Agent.isolation admite ausencia, worktree y remote, y no es obligatorio', async () => {
  const { BUILTIN_TOOL_SCHEMAS } = await load()
  const agent = BUILTIN_TOOL_SCHEMAS.Agent
  assert.deepEqual(agent.properties.isolation, { type: 'string', enum: ['worktree', 'remote'] })
  assert.deepEqual(agent.required, ['description', 'prompt'])
})

test('067 R8: en tipos de builtins una unión con undefined no se vuelve {} y los opcionales con ? siguen fuera de required', async () => {
  const { tsTypeToJsonSchema, loadToolSchemas } = await load()
  assert.deepEqual(tsTypeToJsonSchema('"worktree" | "remote" | undefined', { builtin: true }), { type: 'string', enum: ['worktree', 'remote'] })
  assert.deepEqual(tsTypeToJsonSchema('string | undefined', { builtin: true }), { type: 'string' })
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-schemas-'))
  types(root, `declare module 'claude-code' {
  interface BuiltinToolInputs {
    Agent: {
      description: string
      prompt: string
      isolation?: "worktree" | "remote" | undefined
    }
  }
}
`)
  const agent = loadToolSchemas(root, '').get('Agent')
  assert.deepEqual(agent.required, ['description', 'prompt'])
  assert.deepEqual(agent.properties.isolation, { type: 'string', enum: ['worktree', 'remote'] })
})

test('067 R9: normalizeToolInput quita solo los vacíos que no aplican', async () => {
  const { normalizeToolInput } = await load()
  assert.deepEqual(normalizeToolInput('Agent', { description: 'd', prompt: 'p', isolation: '' }), { description: 'd', prompt: 'p' })
  assert.deepEqual(normalizeToolInput('Agent', { description: 'd', prompt: 'p', isolation: 'worktree' }), { description: 'd', prompt: 'p', isolation: 'worktree' })
  assert.deepEqual(normalizeToolInput('Read', { file_path: '/a', pages: '' }), { file_path: '/a' })
  assert.deepEqual(normalizeToolInput('Read', { file_path: '/a', pages: '1-3' }), { file_path: '/a', pages: '1-3' })
  assert.deepEqual(
    normalizeToolInput('Bash', { command: 'ls', description: '', timeout: 0, run_in_background: false }),
    { command: 'ls', timeout: 0, run_in_background: false },
  )
  assert.deepEqual(
    normalizeToolInput('Bash', { command: 'ls', description: 'list', timeout: 5000, run_in_background: true }),
    { command: 'ls', description: 'list', timeout: 5000, run_in_background: true },
  )
})

test('067 R9, R10: false, 0 y cadena vacía con significado, otras herramientas y mcp__ pasan sin cambios y por la misma referencia', async () => {
  const { normalizeToolInput } = await load()
  const edit = { file_path: 'f', old_string: 'a', new_string: '', replace_all: false }
  assert.equal(normalizeToolInput('Edit', edit), edit)
  const grep = { pattern: 'x', context: 0, multiline: false, path: '' }
  assert.equal(normalizeToolInput('Grep', grep), grep)
  const mcp = { query: '', limit: 0, flag: false, isolation: '', pages: '' }
  assert.equal(normalizeToolInput('mcp__srv__ask', mcp), mcp)
  const clean = { command: 'ls' }
  assert.equal(normalizeToolInput('Bash', clean), clean)
  assert.equal(normalizeToolInput('Bash', null), null)
  assert.deepEqual(normalizeToolInput('Unknown', { a: '' }), { a: '' })
})

test('067 R10: el esquema de una herramienta MCP llega tal como se generó, también con uniones que traen undefined o null', async () => {
  const { loadToolSchemas, tsTypeToJsonSchema } = await load()
  const root = tmp()
  types(root, TOOLS, MCP)
  const ask = loadToolSchemas(root, '').get('mcp__srv__ask')
  assert.deepEqual(ask, { type: 'object', properties: { question: { type: 'string' }, limit: { type: 'number' } }, required: ['question'] })
  const mcpRoot = tmp()
  types(mcpRoot, TOOLS, `declare module 'claude-code' {
  interface McpToolInputs {
    "mcp__srv__pick": {
      limit?: number | null
      mode?: "a" | "b" | undefined
    }
  }
}
`)
  const pick = loadToolSchemas(mcpRoot, '').get('mcp__srv__pick')
  assert.deepEqual(pick, { type: 'object', properties: { limit: {}, mode: {} } }, 'el esquema MCP sale como hoy: ni null ni undefined se reinterpretan')
  assert.deepEqual(tsTypeToJsonSchema('number | null'), {})
  assert.deepEqual(tsTypeToJsonSchema('number | null', { builtin: true }), {}, 'null queda fuera de alcance incluso en builtins')
})
```

**Acceptance:**

- Las pruebas nuevas y todas las anteriores de `tests/aether-ext-schemas.test.js` pasan; los pins de `:46-59`, `:75-108` y `:120-129` se conservan o se ajustan solo donde `isolation` cambia de forma.
- `normalizeToolInput` no importa nada y no lee archivos.
- `node --test tests/aether-ext-schemas.test.js` en verde; `npm test` sin regresiones.

### Task 2: Petición de compactación con presupuesto y sin corte fijo

**Aether:**
- Area: ext-protocol
- Owns: `plugins/aether-ext/hooks/protocol.mjs`, `tests/aether-ext-protocol.test.js`, `plugins/aether-ext/hooks/register.mjs`, `tests/aether-ext-module.test.js`, `plugins/aether-ext/hooks/register.test.ts`, `tests/aether-ext-stream.test.js`
- Depends on: none
- Serves: R14, R15, R16, R22

**Interfaces:**

En `plugins/aether-ext/hooks/protocol.mjs`:

- Desaparecen `COMPACT_TOOL_MAX_CHARS` y `clipCompactText`.
- `export const COMPACT_PROTECTED_PAIRS = 6`.
- `export function compactBudgetChars(ctx)` devuelve `Math.floor(ctx * 0.5) * 3` (caracteres, a 3 por token, mitad de la ventana).
- `export function compactTranscript(messages)` formatea igual que hoy (`[user] …`, `[assistant] …`, `[tool Nombre] <entrada> -> <resultado>`; un resultado sin llamada coincidente va en su fila como `[tool result] -> <resultado>`, y es el único formato de un resultado sin llamada) pero sin ningún recorte: la entrada y el resultado van enteros (las no cadenas, con `JSON.stringify`).
- `export function compactUserMessage(messages, instructions, ctx)` devuelve `{ text, fits }`:
  - Primero arma la petición entera: `Conversation transcript:\n\n<transcripción>` (si la hay) seguida de `COMPACT_PROMPT` y de `\n\nAdditional instructions:\n<instrucciones>` cuando las hay, separadas por una línea en blanco, como hoy.
  - Si `text.length <= compactBudgetChars(ctx)`, devuelve `{ text, fits: true }` sin marca de recorte.
  - Si no cabe, reduce primero los pares llamada-resultado más antiguos que no estén protegidos: el resultado pasa a `[aether-ext reduced: N chars omitted]` con N los caracteres omitidos; si hace falta más, la entrada del mismo par pasa a la misma marca. Un resultado o una entrada solo se sustituye si su texto es más largo que la marca (reducir nunca alarga la petición); si no, se deja como está. Reduce uno por uno, del más antiguo al más nuevo (el orden de las llamadas en la conversación), y para en cuanto cabe. Un par es una llamada emparejada con su resultado solo por id; sigue siendo un par: ni se duplica ni queda huérfano.
  - Forma REAL del host (SessionMessage de Claude Code 2.1.352), que es la que el código debe leer: la fila del asistente trae `toolUses: [{ tool_use_id, tool, input, text?, isError? }]` y la fila de usuario posterior trae `toolResults: [{ tool_use_id, text, isError }]`, en cualquier orden y, con varias llamadas, desordenados respecto de las llamadas. El nombre es `tool`; la forma heredada (`name`, `id`, `is_error`, `content`) se sigue admitiendo. Se une solo por id (`tool_use_id`, o `id` en la forma heredada), dentro de una fila o entre filas; no se reconcilia por posición, y una llamada o un resultado sin id coincidente queda sin par. El resultado de una llamada es el de `toolResults` con su id; si no lo hay, el `text` que la propia llamada lleve; nunca los dos. Se usa el texto visible (`text`, `content`) y no el registro privado `result` cuando hay texto. Cada par se imprime en el sitio de la llamada y su resultado no se repite en su fila de usuario; un resultado sin llamada se imprime en su fila como `[tool result] -> …`.
  - `ctx` ausente o que no sea un número finito positivo cuenta como 200000.
  - Nunca se reducen: el texto de los mensajes de usuario y de asistente; todo resultado de un par cuya llamada o resultado tenga `isError` o `is_error` verdadero; los últimos `COMPACT_PROTECTED_PAIRS` pares completos (llamada con resultado, contados por el orden de sus llamadas); las llamadas sin resultado y los resultados sin llamada (se conservan enteros y no cuentan como pares).
  - Si tras reducir todo lo reducible aún no cabe, devuelve `{ text, fits: false }` donde `text` es el texto tras toda reducción posible (con cada par reducible ya reducido), no la petición entera original.

En `plugins/aether-ext/hooks/register.mjs`, solo el llamador (la tarea necesita que `npm test` siga en verde): `session.compact` arma el mensaje con `compactUserMessage(messages, e && e.instructions, currentCtx(state, cfg))` y envía `text`; si `fits` es `false`, no envía ninguna petición y responde `{ skip: <el motivo de contexto excedido de hoy> }` (el texto que ya usa la rama `contextExceeded`: `aether-ext (<host>): the conversation does not fit in <model>'s context window even in shortened form. Start fresh with /clear (context is lost), or use /aeth-ext off to continue the conversation in Claude (sent to Anthropic).`) y fija `state.compactGuard = { count: messages.length, reason }`. Nada más de `register.mjs` cambia en esta tarea.

**Tests (write first):**

Reescribir, en `tests/aether-ext-protocol.test.js`, la prueba `compactTranscript formats messages and tools as text and clips inputs and results at 2,000 chars` (la de `:623-645`) como sigue, y añadir las demás:

```js
// Forma REAL del host: las llamadas en la fila del asistente (con `tool` y `tool_use_id`) y sus resultados en la fila de usuario
// que sigue (`toolResults`), en orden inverso al de las llamadas. `items` es una lista de [n, texto, isError?].
const round = (items, { callError = [] } = {}) => [
  { role: 'assistant', text: '', toolUses: items.map(([n]) => ({ tool_use_id: `t${n}`, tool: 'Bash', input: { command: `cmd${n}` }, ...(callError.includes(n) ? { isError: true } : {}) })) },
  { role: 'user', text: '', toolResults: items.map(([n, text, isError = false]) => ({ tool_use_id: `t${n}`, text, isError })).reverse() },
]
// Forma heredada: el resultado en la misma fila, `name`, `id` y `is_error`.
const legacyMsg = (i, result, extra = {}) => ({
  role: 'assistant',
  text: '',
  toolUses: [{ id: `t${i}`, name: 'Bash', input: { command: `cmd${i}` } }],
  toolResults: [{ tool_use_id: `t${i}`, content: result, ...extra }],
})

test('067 R14: compactTranscript da formato de texto y no recorta nada, con la forma real del host', async () => {
  const { compactTranscript, compactUserMessage, COMPACT_TOOL_MAX_CHARS, COMPACT_PROMPT } = await load()
  assert.equal(COMPACT_TOOL_MAX_CHARS, undefined)
  const big = 'x'.repeat(50000)
  const out = compactTranscript([
    { role: 'user', text: 'Fix the bug', toolUses: [] },
    { role: 'assistant', text: 'Writing file', toolUses: [{ tool_use_id: 't1', tool: 'Write', input: { path: 'a.js', content: big } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 't1', text: big, isError: false }] },
  ])
  assert.ok(out.includes('[user] Fix the bug'))
  assert.ok(out.includes('[assistant] Writing file'))
  assert.ok(out.includes('[tool Write] '), 'el nombre sale de `tool`')
  assert.ok(out.includes(' -> '))
  assert.equal(out.includes('... [truncated]'), false)
  assert.equal(out.split('x'.repeat(50000)).length - 1, 2, 'la entrada y el resultado, cada uno una vez y enteros')
  const msg = compactUserMessage([{ role: 'user', text: 'hi', toolUses: [] }], 'keep test names', 272000)
  assert.equal(msg.fits, true)
  assert.ok(msg.text.includes('Conversation transcript:\n\n[user] hi'))
  assert.ok(msg.text.includes('Additional instructions:\nkeep test names'))
  assert.ok(msg.text.includes(COMPACT_PROMPT))
  assert.equal(compactUserMessage([{ role: 'user', text: 'hi', toolUses: [] }]).fits, true, 'sin ctx cuenta como 200000')
})

test('067 R14, host: los resultados de la fila de usuario se unen por id a sus llamadas, en cualquier orden, sin repetirse', async () => {
  const { compactTranscript } = await load()
  const out = compactTranscript([
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: 'two calls', toolUses: [
      { tool_use_id: 'a', tool: 'Read', input: { file_path: '/a' } },
      { tool_use_id: 'b', tool: 'Bash', input: { command: 'ls' }, text: 'LISTING', isError: false },
    ] },
    { role: 'user', text: '', toolResults: [
      { tool_use_id: 'b', text: 'LISTING', isError: false },
      { tool_use_id: 'a', text: 'FILE A', result: { raw: 'PRIVATE-RECORD' }, isError: false },
    ] },
  ])
  assert.ok(out.includes('[tool Read] {"file_path":"/a"} -> FILE A'))
  assert.ok(out.includes('[tool Bash] {"command":"ls"} -> LISTING'))
  assert.equal(out.split('LISTING').length - 1, 1, 'el resultado que la llamada ya lleva no se imprime dos veces')
  assert.equal(out.split('FILE A').length - 1, 1)
  assert.equal(out.includes('PRIVATE-RECORD'), false, 'se usa el texto visible, no el registro privado')
  assert.equal(out.includes('[tool result]'), false, 'ningún resultado queda huérfano')
})

test('067 R14, host: solo se une por id; con ids distintos o sin id no se reconcilia por posición', async () => {
  const { compactTranscript } = await load()
  const out = compactTranscript([
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'x', tool: 'Bash', input: { command: 'one' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 'y', text: 'OTHER', isError: false }] },
    { role: 'assistant', text: '', toolUses: [{ name: 'Bash', input: { command: 'two' } }], toolResults: [{ content: 'NO-ID' }] },
  ])
  const lines = out.split('\n')
  assert.ok(lines.includes('[tool Bash] {"command":"one"}'), 'la llamada queda sin resultado')
  assert.ok(lines.includes('[tool Bash] {"command":"two"}'), 'sin id tampoco hay par por posición')
  assert.ok(lines.some((l) => l.startsWith('[tool result] -> ') && l.includes('OTHER')))
  assert.ok(lines.some((l) => l.startsWith('[tool result] -> ') && l.includes('NO-ID')))
})

test('067 R14: la forma heredada (name, id, resultado en la misma fila, is_error) se sigue leyendo', async () => {
  const { compactTranscript } = await load()
  const out = compactTranscript([legacyMsg(1, 'LEGACY RESULT', { is_error: true })])
  assert.ok(out.includes('[tool Bash] {"command":"cmd1"} -> LEGACY RESULT'))
})

test('067 R15: el presupuesto es la mitad de la ventana en tokens, a 3 caracteres por token', async () => {
  const { compactBudgetChars, COMPACT_PROTECTED_PAIRS } = await load()
  assert.equal(compactBudgetChars(272000), 408000)
  assert.equal(compactBudgetChars(200001), 300000)
  assert.equal(COMPACT_PROTECTED_PAIRS, 6)
})

test('067 R14, S8: un resultado de 5000 caracteres con una decisión después del 2000 aparece entero si cabe', async () => {
  const { compactUserMessage } = await load()
  const result = 'a'.repeat(2500) + 'DECISION: keep the retry' + 'b'.repeat(2500)
  const { text, fits } = compactUserMessage([{ role: 'user', text: 'go', toolUses: [] }, ...round([[1, result]])], undefined, 272000)
  assert.equal(fits, true)
  assert.ok(text.includes(result))
  assert.equal(text.includes('[truncated]'), false)
  assert.equal(text.includes('[aether-ext reduced:'), false)
})

test('067 R15, S12: con 10 pares reales desordenados, reduce el más antiguo sin error y conserva el error y los últimos 6, sin duplicar ni dejar huérfanos', async () => {
  const { compactUserMessage, compactBudgetChars, COMPACT_PROMPT } = await load()
  const ctx = Math.ceil((COMPACT_PROMPT.length + 8000) / 1.5)
  const messages = [{ role: 'user', text: 'DECISION: use sqlite', toolUses: [] }]
  for (let r = 0; r < 5; r++) {
    messages.push(...round([[2 * r, `${2 * r}`.repeat(1000)], [2 * r + 1, `${2 * r + 1}`.repeat(1000), 2 * r + 1 === 1]]))
  }
  messages.push({ role: 'assistant', text: 'ASSISTANT NOTE', toolUses: [{ tool_use_id: 'orphan', tool: 'Read', input: { file_path: '/o' } }] })
  const { text, fits } = compactUserMessage(messages, 'keep paths', ctx)
  assert.equal(fits, true)
  assert.ok(text.length <= compactBudgetChars(ctx))
  const markers = text.match(/\[aether-ext reduced: \d+ chars omitted\]/g) || []
  assert.ok(markers.length >= 1)
  for (const m of markers) assert.match(m, /^\[aether-ext reduced: \d+ chars omitted\]$/)
  assert.ok(text.includes('DECISION: use sqlite') && text.includes('ASSISTANT NOTE'))
  assert.ok(text.includes('1'.repeat(1000)), 'el error (isError) se conserva entero')
  for (let i = 4; i < 10; i++) assert.ok(text.includes(`${i}`.repeat(1000)), `el par ${i} está entre los últimos 6`)
  assert.equal(text.includes('0'.repeat(1000)), false, 'el par más antiguo sin error se redujo')
  for (let i = 0; i < 10; i++) assert.equal(text.split(`"command":"cmd${i}"`).length - 1 <= 1, true, `cmd${i} no se duplica`)
  assert.equal(text.includes('[tool result]'), false, 'ningún resultado quedó huérfano')
  assert.ok(text.includes('[tool Read] {"file_path":"/o"}'), 'la llamada sin resultado se conserva')
  assert.ok(text.includes(COMPACT_PROMPT) && text.includes('Additional instructions:\nkeep paths'))
})

test('067 R15: el isError que lleva la llamada protege también su resultado', async () => {
  const { compactUserMessage, COMPACT_PROMPT } = await load()
  const ctx = Math.ceil((COMPACT_PROMPT.length + 6000) / 1.5)
  const messages = []
  for (let i = 0; i < 8; i++) messages.push(...round([[i, `${i}`.repeat(i === 0 ? 1000 : 900)]], { callError: i === 0 ? [0] : [] }))
  const { text, fits } = compactUserMessage(messages, undefined, ctx)
  assert.equal(fits, false, 'lo protegido (el par con error y los últimos 6) no cabe')
  assert.ok(text.includes('0'.repeat(1000)))
  assert.equal(text.includes('1'.repeat(900)), false, 'con fits false, el texto devuelto ya lleva toda reducción posible: el par 1 se redujo')
})

test('067 R15: una entrada más corta que la marca no se sustituye por ella', async () => {
  const { compactUserMessage, COMPACT_PROMPT } = await load()
  const ctx = Math.ceil((COMPACT_PROMPT.length + 700) / 1.5)
  const messages = Array.from({ length: 8 }, (_, i) => round([[i, `${i}`.repeat(400)]])).flat()
  const { text } = compactUserMessage(messages, undefined, ctx)
  for (let i = 0; i < 8; i++) assert.ok(text.includes(`"command":"cmd${i}"`), `la entrada cmd${i} sigue`)
})

test('067 R15: si lo protegido por sí solo no cabe, fits es false', async () => {
  const { compactUserMessage, COMPACT_PROMPT } = await load()
  const ctx = Math.ceil((COMPACT_PROMPT.length + 500) / 1.5)
  const messages = Array.from({ length: 8 }, (_, i) => round([[i, `${i}`.repeat(1000)]])).flat()
  assert.equal(compactUserMessage(messages, undefined, ctx).fits, false)
})

test('067 R15: un resultado sin llamada y una llamada sin resultado no cuentan como pares ni se reducen', async () => {
  const { compactUserMessage, COMPACT_PROMPT } = await load()
  const ctx = Math.ceil((COMPACT_PROMPT.length + 3000) / 1.5)
  const messages = [
    { role: 'user', text: '', toolResults: [{ tool_use_id: 'lost', text: 'L'.repeat(800), isError: false }] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'open', tool: 'Read', input: { file_path: '/open' } }] },
    ...Array.from({ length: 8 }, (_, i) => round([[i, `${i}`.repeat(900)]])).flat(),
  ]
  const { text } = compactUserMessage(messages, undefined, ctx)
  assert.ok(text.includes('L'.repeat(800)))
  assert.ok(text.includes('[tool Read] {"file_path":"/open"}'))
})

test('067 R16: la petición de compactación conserva las nueve secciones del resumen', async () => {
  const { compactUserMessage, COMPACT_PROMPT } = await load()
  const { text } = compactUserMessage([{ role: 'user', text: 'hi', toolUses: [] }], undefined, 272000)
  assert.ok(text.endsWith(COMPACT_PROMPT))
  assert.equal((COMPACT_PROMPT.match(/^\d\. /gm) || []).length >= 9, true)
})
```

(Si `COMPACT_PROMPT` numera sus secciones con otro formato, la última prueba cuenta esas nueve secciones con ese formato; el sentido es que el texto del prompt entra entero.)

En `tests/aether-ext-stream.test.js`, la prueba `an empty tools list omits the tools key and a text-only compaction transcript sends a valid request` (`:319-336`) pasa el valor devuelto por `compactUserMessage(...)` como `content`: con el nuevo retorno `{ text, fits }` se reescribe con `const { text: userText } = compactUserMessage([...])` (mismos mensajes) y `content: userText`, de modo que sigue comprobando `typeof body.messages[0].content === 'string'` y `.includes('[tool Bash]')`. No cambia nada más de ese archivo en esta tarea.

En `tests/aether-ext-module.test.js` (sus helpers `serve`, `mount`, `compactStreamAnswer`, `plainNext`, `active` ya existen), reescribir en `055 R2, R8: session.compact answers manual, auto and plugin…` la aserción `assert.equal(reqBody.messages[0].content.includes('W'.repeat(2001)), false)` por `assert.ok(reqBody.messages[0].content.includes('W'.repeat(50000)))` (el resultado de 50000 caracteres cabe en el presupuesto de 200000, y la comprobación `[tool Write]` sigue). Añadir:

```js
// COMPACT_PROMPT mide 5654 caracteres y con AETH_EXT_CTX 2000 el presupuesto es 3000: ni la petición mínima cabe, y `fits` es false.
test('067 R15: si lo protegido por sí solo no cabe, session.compact no envía nada y responde el motivo de contexto excedido, con freno', async () => {
  const s = await serve(compactStreamAnswer())
  const m = await mount(active(s, { AETH_EXT_CTX: '2000' }))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const before = s.seen.length
  const messages = [{ role: 'user', text: 'go', toolUses: [] }]
  const res = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages }, plainNext())
  assert.match(res.skip, /does not fit in ext-model's context window even in shortened form/)
  assert.equal('messages' in res, false)
  assert.equal(s.seen.length, before)
  const again = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages }, plainNext())
  assert.equal(again.skip, res.skip)
  assert.equal(s.seen.length, before)
  s.server.close()
})

test('067 R14, S8: un resultado de 5000 caracteres con una decisión después del 2000 llega entero al servidor', async () => {
  const s = await serve(compactStreamAnswer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const result = 'a'.repeat(2500) + 'DECISION: keep the retry' + 'b'.repeat(2500)
  const messages = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 't1', text: result, isError: false }] },
  ]
  await m.handlers['session.compact'](m.$, { trigger: 'manual', messages }, plainNext())
  s.server.close()
  const sent = JSON.parse(s.seen[s.seen.length - 1].body).messages[0].content
  assert.ok(sent.includes(result))
  assert.equal(sent.includes('[truncated]'), false)
  assert.equal(sent.split(result).length - 1, 1, 'el resultado va una sola vez')
})
```

**Acceptance:**

- Con la petición que cabe, ningún resultado ni entrada se recorta y no aparece `... [truncated]`.
- Con una que no cabe, el texto total no supera `compactBudgetChars(ctx)`, la marca es exactamente `[aether-ext reduced: N chars omitted]`, los errores, los mensajes y los últimos 6 pares quedan enteros, y el `COMPACT_PROMPT` y las instrucciones quedan intactos.
- `NEUTRAL`, `COMPACT_PROMPT` y los demás exports de `protocol.mjs` no cambian de valor. La prueba `COMPACT_PROMPT uses the neutral voice` (`:614-621`) sigue en pie.
- `node --test tests/aether-ext-protocol.test.js tests/aether-ext-module.test.js` y `npm run test:mod` en verde; la rama de exceso real y de fallo de la compactación (`tests/aether-ext-module.test.js:890-948`, `:972-991`) sigue en verde sin bucle. La regla de margen del resumen `auto` no es de esta tarea (es de la tarea 9): `:852-854` sigue resumiendo con `auto` y no cambia en ninguna tarea.

### Task 3: Módulo `responses.mjs`: petición, historial y decodificador

**Aether:**
- Review: high — la forma del cuerpo y del decodificador es el contrato con el servicio; un error pierde el estado cifrado del modelo (no datos del usuario)
- Area: ext-responses
- Owns: `plugins/aether-ext/hooks/responses.mjs`, `tests/aether-ext-responses.test.js`, `tests/aether-ext-plugin.test.js`
- Depends on: none
- Serves: R1, R2, R7, R17, R18, R19

**Interfaces:**

Módulo nuevo y puro `plugins/aether-ext/hooks/responses.mjs` (sin red, sin archivos; solo puede importar de `./protocol.mjs`):

```text
export const RESPONSES_MODEL = 'gpt-6.3-astra'
export function isCompatibleRow(models, id)          // true si models tiene una fila con ese id y owned_by === TARGET_OWNER
export function buildResponsesBody({ model, instructions, input, tools, effort })
export function toResponsesInput(messages, { model, images, opaque })  // => { input, notices }
export function createResponsesDecoder(onEmit)       // => { feed(chunk), finish() }
```

con `const TARGET_OWNER = 'aether-router'` privada y en una línea propia.

- `buildResponsesBody` devuelve `{ model, instructions, input, store: false, stream: true, reasoning, include: ['reasoning.encrypted_content'], tools? }`. `reasoning` va siempre: `{}` sin esfuerzo y `{ effort }` con esfuerzo (cadena no vacía; `max` tal cual). `tools` solo si hay herramientas; cada una `{ type: 'function', name, description, parameters, strict: false }` donde `parameters` es el `input_schema` recibido sin tocar. Sin `max_output_tokens`, sin `output_config`; `strict: false` obligatorio en la función para conservar opcionales, no dentro del esquema. Las `tools` de entrada son `{ name, description, input_schema }`.
- `toResponsesInput(messages, { model, images, opaque })`, `messages` en forma API (contenido cadena o bloques `text`, `thinking`, `tool_use`, `tool_result`, `image`, `document`):
  - Texto de usuario: `{ type: 'message', role: 'user', content: [{ type: 'input_text', text }] }`. Los bloques de texto, imagen y documento consecutivos de un mensaje de usuario forman un solo elemento `message`; un `tool_result` es su propio elemento y corta el grupo.
  - Texto de asistente sin estado opaco: `{ role: 'assistant', content: text }` (cadena unida); una `tool_use` es `{ type: 'function_call', call_id: id, name, arguments: JSON.stringify(input) }`. Los bloques `thinking` no se reenvían ni se reconstruyen.
  - `opaque` es `[{ index, items }]`: el mensaje de asistente en la posición `index` de `messages` se sustituye entero por `items`, tal cual y en su orden, y nunca se mezcla con su versión visible.
  - `tool_result` → `{ type: 'function_call_output', call_id: tool_use_id, output }`; `output` es una cadena (texto unido, también con `is_error`, sin prefijo) o, si el contenido trae una imagen admitida, la lista de `{ type: 'input_text', text }` e `{ type: 'input_image', image_url }`.
  - Una llamada sin resultado en el historial o un resultado sin llamada se omiten (el resto de las llamadas del turno se conserva). Para decidirlo cuenta los `call_id` de todo el historial ya convertido, incluidos los de `opaque`.
  - Imagen con fuente base64 de `image/png`, `image/jpeg`, `image/gif` o `image/webp` → `{ type: 'input_image', image_url: 'data:<media_type>;base64,<data>' }`; con fuente URL → `{ type: 'input_image', image_url: url }`. Solo si `images` es verdadero; si no, o con otro formato, no se envía y entra el aviso de imagen en `notices` (y el mismo texto en `input_text` en su lugar).
  - Documento con fuente `text` o `content` de bloques de texto → `{ type: 'input_text', text }` con su texto. Documento con fuente base64 o URL → no se envía; aviso de documento en `notices` y el mismo texto como `input_text`.
  - `notices` es la lista de textos distintos, en orden, con las plantillas exactas de las Global Constraints.
- `createResponsesDecoder(onEmit)`: misma interfaz que `createSseDecoder` de `protocol.mjs` (`feed(texto)`, `finish()`), con su propio encuadre SSE (`event:` y `data:` separados por línea en blanco, `[DONE]` ignorado).
  - `response.output_text.delta` → `onEmit({ kind: 'text', index: output_index, text: delta })` al llegar.
  - `response.output_item.done` → guarda `item` en `output_index`; un `message` sin deltas previos emite su texto (`output_text` unidos); un `function_call` emite `{ kind: 'tool', index, id: call_id, name }` y `{ kind: 'input', index, json: arguments }`; un `reasoning` solo se guarda.
  - `response.completed` o `response.done` → lee `response.usage`; si no llegó ningún `output_item.done`, toma `response.output` como los elementos.
  - `response.failed`, `error` o `response.incomplete` → `finish()` devuelve `{ error: <mensaje del servidor> }`; sin evento terminal, `{ error: 'the stream ended before response.completed' }`; argumentos de una llamada que no son JSON, un `{ error }` también. En error no se emite `stop`.
  - Éxito: `finish()` emite `{ kind: 'stop', stopReason, usage: null }` y devuelve `{ answer, toolUses: [{ name, input }], stopReason, usage, items }`: `stopReason` es `'tool_use'` si hay llamadas y `'end_turn'` si no; `items` son los elementos por `output_index`; `usage` es `{ input_tokens: entrada - cacheados, cache_read_input_tokens: cacheados, cache_creation_input_tokens: 0, output_tokens }` con `cacheados = input_tokens_details.cached_tokens`.

En `tests/aether-ext-plugin.test.js`, el test `R18, C4: no file of the plugin names the router` se ajusta: ningún archivo del plugin ni de su ruta nombra el servicio (`/router/i`), salvo `hooks/responses.mjs`, donde la única línea que lo nombra es la que declara `TARGET_OWNER`.

**Tests (write first):**

Archivo nuevo `tests/aether-ext-responses.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const FILE = path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'responses.mjs')
const load = () => import(pathToFileURL(FILE).href)
const sse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const MODEL = 'gpt-6.3-astra'

async function decode(text, chunk = text.length) {
  const { createResponsesDecoder } = await load()
  const emitted = []
  const d = createResponsesDecoder((e) => emitted.push(e))
  for (let i = 0; i < text.length; i += chunk) d.feed(text.slice(i, i + chunk))
  return { emitted, result: d.finish() }
}

const REASONING = { type: 'reasoning', id: 'rs_1', encrypted_content: 'ENC1', summary: [] }
const COMMENT = { type: 'message', id: 'msg_1', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'I will look.' }] }
const CALL_A = { type: 'function_call', id: 'fc_1', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' }
const CALL_B = { type: 'function_call', id: 'fc_2', call_id: 'call_B', name: 'Read', arguments: '{"file_path":"/x"}' }
const done = (i, item) => ['response.output_item.done', { output_index: i, item }]

test('067 R6, R19: el cuerpo lleva las claves del contrato y ninguna otra', async () => {
  const { buildResponsesBody } = await load()
  const tools = [{ name: 'Bash', description: 'd', input_schema: { type: 'object', properties: { command: { type: 'string' } } } }]
  const body = buildResponsesBody({ model: MODEL, instructions: 'SYS', input: [{ role: 'user', content: 'hi' }], tools, effort: 'max' })
  assert.deepEqual(Object.keys(body).sort(), ['include', 'input', 'instructions', 'model', 'reasoning', 'store', 'stream', 'tools'])
  assert.equal(body.store, false)
  assert.equal(body.stream, true)
  assert.deepEqual(body.include, ['reasoning.encrypted_content'])
  assert.deepEqual(body.reasoning, { effort: 'max' })
  assert.deepEqual(body.tools, [{ type: 'function', name: 'Bash', description: 'd', parameters: tools[0].input_schema, strict: false }])
  const plain = buildResponsesBody({ model: MODEL, instructions: 'SYS', input: [], tools: [], effort: undefined })
  assert.deepEqual(plain.reasoning, {})
  assert.equal('tools' in plain, false)
  const text = JSON.stringify(body)
  for (const bad of ['max_output_tokens', 'output_config']) assert.equal(text.includes(bad), false, bad)
})

test('067 R6: isCompatibleRow pide la fila del propio modelo con el dueño del destino compatible', async () => {
  const { isCompatibleRow, RESPONSES_MODEL } = await load()
  assert.equal(RESPONSES_MODEL, MODEL)
  assert.equal(isCompatibleRow([{ id: MODEL, owned_by: 'aether-router' }], MODEL), true)
  assert.equal(isCompatibleRow([{ id: MODEL }], MODEL), false)
  assert.equal(isCompatibleRow([{ id: MODEL, owned_by: 'other' }], MODEL), false)
  assert.equal(isCompatibleRow([{ id: 'x', owned_by: 'aether-router' }], MODEL), false)
  assert.equal(isCompatibleRow(null, MODEL), false)
})

test('067 R2, R1: sin estado opaco se envía solo lo visible y los pensamientos no se reenvían', async () => {
  const { toResponsesInput } = await load()
  const messages = [
    { role: 'user', content: 'list files' },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'secret' }, { type: 'text', text: 'ok' }, { type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }] },
  ]
  const { input, notices } = toResponsesInput(messages, { model: MODEL, images: true, opaque: [] })
  assert.deepEqual(notices, [])
  assert.deepEqual(input, [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'list files' }] },
    { role: 'assistant', content: 'ok' },
    { type: 'function_call', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' },
    { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' },
  ])
  assert.equal(JSON.stringify(input).includes('secret'), false)
})

test('067 R1: el estado opaco sustituye el mensaje de asistente entero, en orden, y las llamadas en paralelo conservan sus resultados', async () => {
  const { toResponsesInput } = await load()
  const items = [REASONING, COMMENT, CALL_A, CALL_B]
  const messages = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [{ type: 'text', text: 'I will look.' }, { type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }, { type: 'tool_use', id: 'call_B', name: 'Read', input: { file_path: '/x' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }, { type: 'tool_result', tool_use_id: 'call_B', content: [{ type: 'text', text: 'hello' }] }] },
  ]
  const { input } = toResponsesInput(messages, { model: MODEL, images: true, opaque: [{ index: 1, items }] })
  assert.deepEqual(input, [
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'go' }] },
    REASONING, COMMENT, CALL_A, CALL_B,
    { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' },
    { type: 'function_call_output', call_id: 'call_B', output: 'hello' },
  ])
})

test('067 R2, P12: una llamada sin resultado y un resultado sin llamada se omiten; el resto del turno se conserva', async () => {
  const { toResponsesInput } = await load()
  const messages = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_A', name: 'Bash', input: {} }, { type: 'tool_use', id: 'call_B', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_B', content: 'b' }, { type: 'tool_result', tool_use_id: 'call_Z', content: 'z' }] },
  ]
  const { input } = toResponsesInput(messages, { model: MODEL, images: true, opaque: [] })
  assert.deepEqual(input.map((i) => [i.type, i.call_id]).filter(([t]) => t !== 'message'), [['function_call', 'call_B'], ['function_call_output', 'call_B']])
})

test('067 R17: las imágenes de un mensaje y de un resultado de herramienta llegan; sin images o de otro formato, hay aviso', async () => {
  const { toResponsesInput } = await load()
  const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
  const url = { type: 'image', source: { type: 'url', url: 'https://x/y.png' } }
  const bmp = { type: 'image', source: { type: 'base64', media_type: 'image/bmp', data: 'BBBB' } }
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'look' }, png, url] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_A', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: [{ type: 'text', text: 'pic' }, png] }, { type: 'text', text: 'and a bmp' }, bmp] },
  ]
  const on = toResponsesInput(messages, { model: MODEL, images: true, opaque: [] })
  assert.deepEqual(on.input[0].content, [{ type: 'input_text', text: 'look' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }, { type: 'input_image', image_url: 'https://x/y.png' }])
  assert.deepEqual(on.input.find((i) => i.type === 'function_call_output').output, [{ type: 'input_text', text: 'pic' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }])
  assert.deepEqual(on.notices, ['[aether-ext notice: an image of type image/bmp was not sent: only png, jpeg, gif and webp images reach this model.]'])
  const off = toResponsesInput([{ role: 'user', content: [png] }], { model: MODEL, images: false, opaque: [] })
  assert.equal(JSON.stringify(off.input).includes('input_image'), false)
  assert.deepEqual(off.notices, ['[aether-ext notice: an image of type image/png was not sent: only png, jpeg, gif and webp images reach this model.]'])
})

test('067 R18: el texto de un documento se conserva y un documento base64 o URL avisa en lugar de un marcador mudo', async () => {
  const { toResponsesInput } = await load()
  const text = { type: 'document', title: 'notes', source: { type: 'text', media_type: 'text/plain', data: 'NOTES BODY' } }
  const blocks = { type: 'document', title: 'blk', source: { type: 'content', content: [{ type: 'text', text: 'PART ONE' }] } }
  const pdf = { type: 'document', title: 'spec.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBER' } }
  const noname = { type: 'document', source: { type: 'url', url: 'https://x/d.pdf' } }
  const { input, notices } = toResponsesInput([{ role: 'user', content: [text, blocks, pdf, noname] }], { model: MODEL, images: true, opaque: [] })
  const texts = input[0].content.map((c) => c.text)
  assert.ok(texts.includes('NOTES BODY') && texts.includes('PART ONE'))
  assert.deepEqual(notices, [
    '[aether-ext notice: the document "spec.pdf" (application/pdf) was not sent: only text documents reach this model.]',
    '[aether-ext notice: the document "untitled" (application/pdf) was not sent: only text documents reach this model.]',
  ])
  assert.ok(texts.includes(notices[0]), 'el mismo aviso va en la petición')
})

test('067 R3: responses.mjs puede cargarse en el hook: solo importa ./protocol.mjs y no usa node:*, process ni Buffer', () => {
  const text = require('node:fs').readFileSync(FILE, 'utf8')
  const imports = [...text.matchAll(/^import\s[^\n]*from\s+'([^']+)'/gm)].map((m) => m[1])
  assert.deepEqual(imports.filter((i) => i !== './protocol.mjs'), [])
  assert.doesNotMatch(text, /node:|require\(|import\(|\bprocess\b|\bBuffer\b|\bfetch\(/)
})

test('067 R7: un elemento reasoning, un message y dos llamadas en paralelo se entregan al terminar, con el estado en orden', async () => {
  const stream = sse([
    ['response.output_text.delta', { output_index: 1, delta: 'I will ' }],
    ['response.output_text.delta', { output_index: 1, delta: 'look.' }],
    done(0, REASONING), done(1, COMMENT), done(2, CALL_A), done(3, CALL_B),
    ['response.completed', { response: { id: 'resp_1', usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } }, output: [] } }],
  ])
  for (const chunk of [stream.length, 7]) {
    const { emitted, result } = await decode(stream, chunk)
    assert.deepEqual(emitted.filter((e) => e.kind === 'text').map((e) => e.text).join(''), 'I will look.')
    assert.deepEqual(emitted.filter((e) => e.kind === 'tool'), [{ kind: 'tool', index: 2, id: 'call_A', name: 'Bash' }, { kind: 'tool', index: 3, id: 'call_B', name: 'Read' }])
    assert.deepEqual(emitted.filter((e) => e.kind === 'input').map((e) => e.json), ['{"command":"ls"}', '{"file_path":"/x"}'])
    assert.equal(emitted[emitted.length - 1].kind, 'stop')
    assert.deepEqual(result.items, [REASONING, COMMENT, CALL_A, CALL_B])
    assert.deepEqual(result.toolUses, [{ name: 'Bash', input: { command: 'ls' } }, { name: 'Read', input: { file_path: '/x' } }])
    assert.equal(result.stopReason, 'tool_use')
    assert.equal(result.answer, 'I will look.')
    assert.deepEqual(result.usage, { input_tokens: 60, cache_read_input_tokens: 40, cache_creation_input_tokens: 0, output_tokens: 20 })
  }
})

test('067 R7: response.output_item.done cuenta aunque el evento terminal no repita los elementos; sin ellos se toma response.output', async () => {
  const a = await decode(sse([done(0, COMMENT), ['response.completed', { response: { usage: { input_tokens: 1, output_tokens: 1 }, output: [] } }]]))
  assert.deepEqual(a.result.items, [COMMENT])
  assert.equal(a.result.stopReason, 'end_turn')
  assert.equal(a.result.answer, 'I will look.')
  assert.deepEqual(a.emitted.filter((e) => e.kind === 'text').map((e) => e.text), ['I will look.'])
  const b = await decode(sse([['response.completed', { response: { usage: { input_tokens: 1, output_tokens: 1 }, output: [COMMENT, CALL_A] } }]]))
  assert.deepEqual(b.result.items, [COMMENT, CALL_A])
  assert.equal(b.result.stopReason, 'tool_use')
})

test('067 R5, P11: un fallo, un incompleto, un corte o argumentos que no son JSON dan error y ningún stop', async () => {
  const cases = [
    sse([['response.failed', { response: { error: { message: 'boom' } } }]]),
    sse([['error', { message: 'boom' }]]),
    sse([done(0, COMMENT), ['response.incomplete', { response: { incomplete_details: { reason: 'max_tokens' } } }]]),
    sse([done(0, COMMENT)]),
    sse([done(0, { ...CALL_A, arguments: '{not json' }), ['response.completed', { response: { output: [] } }]]),
  ]
  for (const text of cases) {
    const { emitted, result } = await decode(text)
    assert.equal(typeof result.error, 'string', text)
    assert.equal(emitted.some((e) => e.kind === 'stop'), false)
    assert.equal(result.items, undefined)
  }
  const cut = await decode(sse([done(0, COMMENT)]))
  assert.equal(cut.result.error, 'the stream ended before response.completed')
})
```

En `tests/aether-ext-plugin.test.js`, la prueba ajustada:

```js
test('R18, C4: ningún archivo del plugin nombra el servicio, salvo la línea del dueño del destino en responses.mjs', () => {
  const hits = ALL.filter((f) => /router/i.test(rel(f)) || /router/i.test(fs.readFileSync(f, 'utf8'))).map(rel)
  assert.deepEqual(hits, ['plugins/aether-ext/hooks/responses.mjs'])
  const lines = fs.readFileSync(path.join(PLUGIN, 'hooks', 'responses.mjs'), 'utf8').split('\n').filter((l) => /router/i.test(l))
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^const TARGET_OWNER = 'aether-router'/)
})
```

**Acceptance:**

- `hooks/responses.mjs` solo importa de `./protocol.mjs`, sin `node:*`, `process` ni `Buffer` (el hook carga este módulo y no tiene Node), no llama a `fetch`, no escribe archivos ni registros, y su único texto con el nombre del servicio es la línea `const TARGET_OWNER = 'aether-router'`. Una prueba de `tests/aether-ext-responses.test.js` lo comprueba sobre el texto del archivo.
- Todas las pruebas de `tests/aether-ext-responses.test.js` y de `tests/aether-ext-plugin.test.js` pasan; el resto de `tests/aether-ext-plugin.test.js` sigue en verde (la lista de piezas `R1` no cambia en esta tarea).
- Un decodificador alimentado en trozos de 7 caracteres da el mismo resultado que uno alimentado de una vez.

### Task 4: URL de Responses y `owned_by` en la lista de modelos

**Aether:**
- Area: ext-protocol
- Owns: `plugins/aether-ext/hooks/protocol.mjs`, `tests/aether-ext-protocol.test.js`, `tests/aether-ext-models.test.js`
- Depends on: Task 2 — comparte `protocol.mjs` y su prueba, y la tarea 2 reescribe el pin de compactación que está en el mismo archivo de pruebas
- Serves: R6

**Interfaces:**

En `plugins/aether-ext/hooks/protocol.mjs`:

- `export function responsesUrlFrom(rawUrl)`: hermana de `modelsUrlFrom`; devuelve un objeto `URL` o `null`. Cambia el final `/messages` de la ruta (tolerando barras finales) por `/responses`, conserva el origen, la ruta anterior y la consulta, quita el fragmento, y devuelve `null` si la URL no es una cadena, no se analiza, no es `http:` ni `https:`, no termina en `/messages` o el origen cambiaría.
- `sanitizeModels(raw)`: cada fila conserva `owned_by` solo cuando es una cadena de caracteres imprimibles no espaciales (`/^[\x21-\x7e]{1,200}$/`). Una fila sin `owned_by` válido mantiene exactamente la forma de hoy (`{ id }` o `{ id, context_length }`); con él, `{ id, context_length?, owned_by }`.

**Tests (write first):**

En `tests/aether-ext-protocol.test.js`:

```js
test('067 R6: responsesUrlFrom cambia /messages por /responses sin cambiar el origen', async () => {
  const { responsesUrlFrom } = await load()
  assert.equal(responsesUrlFrom('http://h:8080/v1/messages?q=1').href, 'http://h:8080/v1/responses?q=1')
  assert.equal(responsesUrlFrom('https://h/x/v1/messages/').href, 'https://h/x/v1/responses')
  assert.equal(responsesUrlFrom('http://h/v1/messages#frag').href, 'http://h/v1/responses')
  for (const bad of ['http://h/v1/chat', 'ftp://h/v1/messages', 'nonsense', '', null, undefined, 42]) assert.equal(responsesUrlFrom(bad), null, String(bad))
})

test('067 R6: sanitizeModels conserva owned_by imprimible y deja intactas las filas que no lo traen', async () => {
  const { sanitizeModels } = await load()
  const res = sanitizeModels({ data: [
    { id: 'a', owned_by: 'aether-router', context_length: 872000 },
    { id: 'b' },
    { id: 'c', context_length: 5 },
    { id: 'd', owned_by: 42 },
    { id: 'e', owned_by: 'has space' },
    { id: 'f', owned_by: 'x'.repeat(201) },
    { id: 'g', owned_by: '' },
  ] })
  assert.deepEqual(res.models, [
    { id: 'a', context_length: 872000, owned_by: 'aether-router' },
    { id: 'b' }, { id: 'c', context_length: 5 }, { id: 'd' }, { id: 'e' }, { id: 'f' }, { id: 'g' },
  ])
})
```

En `tests/aether-ext-models.test.js`, usando su `serve` y su `run` ya existentes:

```js
test('067 R6: el hijo de modelos entrega owned_by de cada fila', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'gpt-6.3-astra', owned_by: 'aether-router', context_length: 872000 }, { id: 'm2' }] }))
  })
  const r = await run({ url: `http://${s.host}/v1/messages`, key: KEY })
  s.server.close()
  assert.deepEqual(r.lines, [{ kind: 'models', models: [{ id: 'gpt-6.3-astra', context_length: 872000, owned_by: 'aether-router' }, { id: 'm2' }] }])
})
```

**Acceptance:**

- Los pins de `tests/aether-ext-protocol.test.js:228-240` (`sanitizeModels` con `deepEqual`) siguen en verde sin cambios en las filas sin `owned_by`.
- `models.mjs` no se toca: el hijo ya imprime lo que devuelve `sanitizeModels`.
- `node --test tests/aether-ext-protocol.test.js tests/aether-ext-models.test.js` en verde.

### Task 5: Continuidad aislada del estado opaco

**Aether:**
- Review: xhigh — aísla un estado cifrado del modelo por sesión, modelo, servidor e historial: si cruza una rama, se envían al servicio elementos de otra historia
- Area: ext-continuity
- Owns: `plugins/aether-ext/hooks/continuity.mjs`, `tests/aether-ext-continuity.test.js`
- Depends on: Task 1 — importa `normalizeToolInput` de `hooks/tool-input.mjs` para comparar las llamadas en la forma que recibe el host
- Serves: R1, R3, R4, R9

**Interfaces:**

Módulo nuevo y puro `plugins/aether-ext/hooks/continuity.mjs` (sin Node; sin archivos, sin registros, sin red; su única importación es `normalizeToolInput` de `./tool-input.mjs`, que también es puro y sin Node):

```text
export function fingerprint(messages)        // => representación canónica exacta del historial
export function createContinuity()           // => { bind({ model, origin }), record(messages, items), match(messages), clear() }
```

- `fingerprint(messages)`: representación canónica exacta de filas del historial visible: rol, texto, ids, nombre y argumentos de las herramientas, resultados (texto y errores) y adjuntos. Omitir `thinking` y metadatos efímeros. Sin `node:crypto`, sin hash casero ni estado de usuario persistido. Comparar las filas de un historial compartido por prefijos en una pasada, sin serializar o almacenar todo el historial por cada turno. `record` y `match` pueden usar filas y longitudes en vez de copias completas de `fp`.
- `bind({ model, origin })`: si el modelo o el origen cambian respecto del anterior `bind`, limpia todo. La primera llamada solo los fija.
- `record(messages, items)`: guarda un turno `{ fp: fingerprint(messages), callIds, text, items }`. `callIds` son los `call_id` de los `function_call` de `items`; `text` es el texto unido de los `output_text` de sus `message`.
- `match(messages)`: recorre los mensajes de asistente de `messages` en orden. Para cada uno, devuelve `{ index, items }` si hay un turno que cumple todo esto:
  - su `fp` es la del historial anterior a ese mensaje (`fingerprint(messages.slice(0, index))`);
  - sus `callIds` (en orden) y su `text` coinciden con los `tool_use` y el texto de ese mensaje;
  - el nombre y los argumentos de cada llamada coinciden: los `arguments` del `function_call` guardado (JSON) se normalizan con `normalizeToolInput(name, args)` y se comparan con el `input` visible del `tool_use`, normalizado igual. El host recibe las entradas ya normalizadas (Task 10), así que el estado guardado, que lleva los argumentos tal como el modelo los escribió, tiene que casar con ellas; los `items` devueltos no se tocan;
  - cada `call_id` tiene su `tool_result` en las filas de usuario que siguen al mensaje, antes del siguiente mensaje de asistente: una llamada interrumpida, con resultados ausentes o parciales, no recibe estado.
  Un cambio de argumentos bajo el mismo id, o un resultado cambiado antes del mensaje, deja al turno afectado sin coincidencia, incluso en ramas de igual longitud. Cambiar el resultado de una llamada invalida los turnos posteriores que lo leyeron (su `fp` lo incluye), no el turno que la produjo (su `fp` es anterior). Descarta de forma permanente los turnos que no coincidieron con ningún mensaje de asistente. Devuelve `[]` sin coincidencias. No modifica `messages`.
- `clear()` olvida todos los turnos.

**Tests (write first):**

Archivo nuevo `tests/aether-ext-continuity.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const FILE = path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'continuity.mjs')
const load = () => import(pathToFileURL(FILE).href)

const user = (text) => ({ role: 'user', content: text })
const assistant = (text, ids = []) => ({ role: 'assistant', content: [{ type: 'text', text }, ...ids.map((id) => ({ type: 'tool_use', id, name: 'Bash', input: {} }))] })
const results = (ids, content = 'ok') => ({ role: 'user', content: ids.map((id) => ({ type: 'tool_result', tool_use_id: id, content })) })
const assistantWith = (text, calls) => ({ role: 'assistant', content: [...(text ? [{ type: 'text', text }] : []), ...calls.map(([id, input, name = 'Bash']) => ({ type: 'tool_use', id, name, input }))] })
const FINAL_ITEMS = [{ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Done.' }] }]
const ITEMS = [
  { type: 'reasoning', id: 'rs_1', encrypted_content: 'ENC' },
  { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'I will look.' }] },
  { type: 'function_call', call_id: 'call_A', name: 'Bash', arguments: '{}' },
  { type: 'function_call', call_id: 'call_B', name: 'Bash', arguments: '{}' },
]
const sent = [user('go')]
const history = [...sent, assistant('I will look.', ['call_A', 'call_B']), results(['call_A', 'call_B'])]
const fresh = async () => { const { createContinuity } = await load(); const c = createContinuity(); c.bind({ model: 'm', origin: 'http://a' }); return c }

test('067 R1: el turno guardado se devuelve en el mensaje de asistente que lo produjo', async () => {
  const c = await fresh()
  c.record(sent, ITEMS)
  assert.deepEqual(c.match(history), [{ index: 1, items: ITEMS }])
})

test('067 R1: una cadena de turnos devuelve cada uno en su sitio', async () => {
  const c = await fresh()
  c.record(sent, ITEMS)
  const second = [{ type: 'message', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Done.' }] }]
  const next = [...history]
  c.record(next, second)
  const full = [...next, assistant('Done.'), user('thanks')]
  assert.deepEqual(c.match(full), [{ index: 1, items: ITEMS }, { index: 3, items: second }])
})

test('067 R4: el contenido de los resultados posteriores al turno no cuenta para ese turno: limpiarlos no rompe su coincidencia', async () => {
  const c = await fresh()
  c.record(sent, ITEMS)
  const cleaned = [...sent, assistant('I will look.', ['call_A', 'call_B']), results(['call_A', 'call_B'], '[cleared]')]
  assert.equal(c.match(cleaned).length, 1)
})

test('067 R4: un resultado cambiado invalida el turno que lo leyó y no el turno que produjo la llamada', async () => {
  const c = await fresh()
  c.record(sent, ITEMS)
  c.record(history, FINAL_ITEMS)
  const tampered = [...sent, assistant('I will look.', ['call_A', 'call_B']), results(['call_A', 'call_B'], 'changed'), assistant('Done.'), user('thanks')]
  assert.deepEqual(c.match(tampered), [{ index: 1, items: ITEMS }])
  assert.deepEqual(c.match([...history, assistant('Done.')]), [{ index: 1, items: ITEMS }], 'el turno invalidado se descartó y no vuelve')
})

test('067 R4: un argumento distinto bajo el mismo id no recibe el estado, aunque el historial tenga el mismo largo', async () => {
  const c = await fresh()
  c.record(sent, ITEMS)
  const same = [...sent, assistantWith('I will look.', [['call_A', {}], ['call_B', {}]]), results(['call_A', 'call_B'])]
  assert.equal(same.length, history.length)
  assert.equal(c.match(same).length, 1)
  const changed = [...sent, assistantWith('I will look.', [['call_A', { command: 'rm -rf x' }], ['call_B', {}]]), results(['call_A', 'call_B'])]
  assert.equal(changed.length, history.length)
  assert.deepEqual(c.match(changed), [])
  assert.deepEqual(c.match(same), [], 'el turno descartado no vuelve')
})

test('067 R4: una rama con otro resultado anterior bajo los mismos ids, un mensaje más larga que el historial, no recibe el estado del turno posterior', async () => {
  const c = await fresh()
  c.record(sent, ITEMS)
  c.record(history, FINAL_ITEMS)
  const branch = [...sent, assistant('I will look.', ['call_A', 'call_B']), results(['call_A', 'call_B'], 'other branch'), assistant('Done.')]
  assert.equal(branch.length, history.length + 1)
  assert.deepEqual(c.match(branch), [{ index: 1, items: ITEMS }])
})

test('067 R4: una llamada interrumpida, sin todos sus resultados, no recibe el estado', async () => {
  const calls = assistant('I will look.', ['call_A', 'call_B'])
  const tails = [[], [results(['call_A'])], [results(['call_Z'])], [user('continue')]]
  for (const tail of tails) {
    const c = await fresh()
    c.record(sent, ITEMS)
    assert.deepEqual(c.match([...sent, calls, ...tail]), [], JSON.stringify(tail))
  }
})

test('067 R1, R9: la llamada se compara tras la misma normalización que recibe el host, y los elementos guardados no cambian', async () => {
  const items = [{ type: 'function_call', call_id: 'call_A', name: 'Agent', arguments: '{"description":"d","prompt":"p","isolation":""}' }]
  const c = await fresh()
  c.record(sent, items)
  const visible = [...sent, assistantWith('', [['call_A', { description: 'd', prompt: 'p' }, 'Agent']]), results(['call_A'])]
  const match = c.match(visible)
  assert.deepEqual(match, [{ index: 1, items }])
  assert.equal(match[0].items, items)
  assert.equal(items[0].arguments, '{"description":"d","prompt":"p","isolation":""}')
  const zero = [{ type: 'function_call', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls","timeout":0}' }]
  const z = await fresh()
  z.record(sent, zero)
  assert.deepEqual(z.match([...sent, assistantWith('', [['call_A', { command: 'ls' }]]), results(['call_A'])]), [], 'un timeout 0 con significado no se normaliza')
  assert.equal(z.match([...sent, assistantWith('', [['call_A', { command: 'ls', timeout: 0 }]]), results(['call_A'])]).length, 0, 'el turno anterior ya se descartó')
  const k = await fresh()
  k.record(sent, zero)
  assert.equal(k.match([...sent, assistantWith('', [['call_A', { command: 'ls', timeout: 0 }]]), results(['call_A'])]).length, 1)
})

test('067 R4, S2: otra rama, otro texto, otras llamadas o un historial reescrito no reciben el estado, y se descarta', async () => {
  const branches = [
    [user('other'), assistant('I will look.', ['call_A', 'call_B']), results(['call_A', 'call_B'])],
    [...sent, assistant('Something else', ['call_A', 'call_B']), results(['call_A', 'call_B'])],
    [...sent, assistant('I will look.', ['call_A']), results(['call_A'])],
    [...sent, assistant('I will look.', ['call_B', 'call_A']), results(['call_B', 'call_A'])],
    [user('go'), user('extra'), assistant('I will look.', ['call_A', 'call_B'])],
  ]
  for (const branch of branches) {
    const c = await fresh()
    c.record(sent, ITEMS)
    assert.deepEqual(c.match(branch), [])
    assert.deepEqual(c.match(history), [], 'el turno descartado no vuelve')
  }
})

test('067 R4: cambiar de modelo o de origen, clear y un registro nuevo no arrastran estado', async () => {
  const { createContinuity } = await load()
  const c = createContinuity()
  c.bind({ model: 'm', origin: 'http://a' })
  c.record(sent, ITEMS)
  c.bind({ model: 'm', origin: 'http://a' })
  assert.equal(c.match(history).length, 1)
  c.bind({ model: 'other', origin: 'http://a' })
  assert.deepEqual(c.match(history), [])
  c.bind({ model: 'm', origin: 'http://a' })
  c.record(sent, ITEMS)
  c.bind({ model: 'm', origin: 'http://b' })
  assert.deepEqual(c.match(history), [])
  c.bind({ model: 'm', origin: 'http://b' })
  c.record(sent, ITEMS)
  c.clear()
  assert.deepEqual(c.match(history), [])
  assert.deepEqual((createContinuity()).match(history), [])
})

test('067 R3: el módulo no escribe archivos ni registra nada y solo importa ./tool-input.mjs', () => {
  const text = require('node:fs').readFileSync(FILE, 'utf8')
  assert.doesNotMatch(text, /node:fs|writeFile|console\.|process\.std|\$\.ui|\$\.fs/)
  assert.doesNotMatch(text, /node:|require\(|import\(|\bprocess\b|\bBuffer\b/)
  const imports = [...text.matchAll(/^import\s[^\n]*from\s+'([^']+)'/gm)].map((m) => m[1])
  assert.deepEqual(imports, ['./tool-input.mjs'])
})

test('067 R1: fingerprint es determinista y sensible al orden, al rol, al texto y a los identificadores', async () => {
  const { fingerprint } = await load()
  assert.equal(fingerprint(history), fingerprint(JSON.parse(JSON.stringify(history))))
  assert.notEqual(fingerprint(history), fingerprint([...history].reverse()))
  assert.notEqual(fingerprint([user('a')]), fingerprint([{ role: 'assistant', content: 'a' }]))
  assert.notEqual(fingerprint([user('a')]), fingerprint([user('b')]))
  assert.notEqual(fingerprint([assistant('x', ['i1'])]), fingerprint([assistant('x', ['i2'])]))
  assert.notEqual(fingerprint(history), fingerprint([...history.slice(0, 2), results(['call_A','call_B'], 'changed')]))
})
```

**Acceptance:**

- El módulo no importa Node, no contiene `fs`, `console`, ni referencias a `$`; su única importación es `./tool-input.mjs`.
- `match` devuelve los elementos con la misma referencia de datos que se guardaron (los elementos no se reescriben ni se reordenan).
- `node --test tests/aether-ext-continuity.test.js` en verde.

### Task 6: Rama Responses del hijo `stream.mjs`

**Aether:**
- Review: xhigh — la clave viaja en `Authorization: Bearer`: no debe cruzar a otro origen, ni repetirse una petición enviada, ni aparecer en un mensaje de error
- Area: ext-stream
- Owns: `plugins/aether-ext/hooks/stream.mjs`, `tests/aether-ext-stream.test.js`, `plugins/aether-ext/config/sanitize.json`
- Depends on: Task 2 — la tarea 2 reescribe en `tests/aether-ext-stream.test.js` la prueba de `compactUserMessage` (`:319-336`) y este archivo de pruebas pasa luego a esta tarea
- Depends on: Task 3 — importa `buildResponsesBody`, `toResponsesInput` y `createResponsesDecoder` de `hooks/responses.mjs`
- Serves: R5, R6, R7, R17, R18, R19

**Interfaces:**

En `plugins/aether-ext/hooks/stream.mjs`, la entrada JSON del hijo gana tres campos opcionales: `wire` (`'responses'` o ausente/`'messages'`), `origin` (cadena) y `opaque` (`[{ index, items }]`).

- Sin `wire` o con `'messages'`: el cuerpo, las cabeceras y la salida son los de hoy, byte por byte.
- Con `wire: 'responses'`:
  - Exige `new URL(input.url).origin === input.origin`; si no, responde un único error (`fail(...)`, sin la clave, la ruta ni la consulta) y no envía nada.
  - Cuerpo: `buildResponsesBody({ model, instructions, input, tools, effort })` con `instructions` = `trimSystem` + `neutralText` como hoy; `input` y `notices` salen de `toResponsesInput(input.messages, { model, images: Boolean(rules && rules.images), opaque: input.opaque || [] })`; `tools` son las seleccionadas con `selectTools`, con `name`, `description` (por `neutralText`) e `input_schema` (el de la herramienta, el generado o el de respaldo, o `{ type: 'object', additionalProperties: true }`). `effort` solo si hay cadena no vacía. Sin `maxTokens`.
  - Cabeceras: `Content-Type`, `Content-Length` y `Authorization: Bearer <key>` (solo con clave). Sin `x-api-key` y sin `anthropic-version`.
  - Imprime un `{ kind: 'notice', text }` por aviso de `notices` antes de enviar.
  - Usa `createResponsesDecoder` en lugar de `createSseDecoder`. En éxito imprime, en este orden: los eventos del decodificador, `{ kind: 'state', items }`, y `{ kind: 'final', ...resultado }` **sin** `items`.
  - Un solo `POST`, sin reintento. Un corte a mitad de llamada de herramienta da error, sin `state` ni `final`.
  - Un estado HTTP distinto de 200 pasa por el mismo camino que en Messages (`isContextExceeded(status, body)`): un 400 «prompt is too long» da una línea `error` con `contextExceeded: true`, como en Messages.
- `config/sanitize.json` gana `"gpt-6.3-astra": { "images": true }` en `models`.

**Tests (write first):**

En `tests/aether-ext-stream.test.js` (reusa `serve`, `run`, `KEY`, `payload`, `sse`):

```js
const rsse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const PLUGIN = path.join(__dirname, '..', 'plugins', 'aether-ext')
const R_ITEMS = [
  { type: 'reasoning', id: 'rs_1', encrypted_content: 'ENC1', summary: [] },
  { type: 'message', id: 'msg_1', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'Looking.' }] },
  { type: 'function_call', id: 'fc_1', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' },
]
const R_OK = rsse([
  ...R_ITEMS.map((item, i) => ['response.output_item.done', { output_index: i, item }]),
  ['response.completed', { response: { usage: { input_tokens: 90, output_tokens: 10, input_tokens_details: { cached_tokens: 30 } }, output: [] } }],
])
const rok = (req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(R_OK) }
const rpayload = (port, extra = {}) => payload(port, {
  url: `http://127.0.0.1:${port}/v1/responses`,
  origin: `http://127.0.0.1:${port}`,
  wire: 'responses',
  model: 'gpt-6.3-astra',
  pluginRoot: PLUGIN,
  ...extra,
})

test('067 R6, R5: la petición Responses lleva Bearer, el cuerpo del contrato y ninguna credencial de Messages', async () => {
  const s = await serve(rok)
  const r = await run(rpayload(s.port, { effort: 'max' }))
  s.server.close()
  assert.equal(r.code, 0)
  const req = s.seen[0]
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/v1/responses')
  assert.equal(req.headers.authorization, `Bearer ${KEY}`)
  assert.equal(req.headers['x-api-key'], undefined)
  assert.equal(req.headers['anthropic-version'], undefined)
  const body = JSON.parse(req.body)
  assert.deepEqual(Object.keys(body).sort(), ['include', 'input', 'instructions', 'model', 'reasoning', 'store', 'stream', 'tools'])
  assert.equal(body.store, false)
  assert.deepEqual(body.reasoning, { effort: 'max' })
  assert.deepEqual(body.include, ['reasoning.encrypted_content'])
  assert.equal(body.instructions, 'SYS')
  assert.deepEqual(body.input, [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hi' }] }])
  assert.ok(body.tools.every((t) => t.type === 'function' && 'parameters' in t && t.strict === false))
  for (const bad of ['max_output_tokens', 'max_tokens', 'output_config']) assert.equal(req.body.includes(bad), false, bad)
})

test('067 R19: auto no envía esfuerzo en Responses', async () => {
  const s = await serve(rok)
  await run(rpayload(s.port))
  s.server.close()
  assert.deepEqual(JSON.parse(s.seen[0].body).reasoning, {})
})

test('067 R1, R3: el estado va en una línea state antes de final, y final no lleva items', async () => {
  const s = await serve(rok)
  const r = await run(rpayload(s.port))
  s.server.close()
  const kinds = r.lines.map((l) => l.kind)
  assert.deepEqual(kinds.slice(-3), ['stop', 'state', 'final'])
  assert.deepEqual(r.lines.find((l) => l.kind === 'state').items, R_ITEMS)
  const final = r.lines.find((l) => l.kind === 'final')
  assert.equal('items' in final, false)
  assert.equal(final.stopReason, 'tool_use')
  assert.deepEqual(final.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
  assert.deepEqual(final.usage, { input_tokens: 60, cache_read_input_tokens: 30, cache_creation_input_tokens: 0, output_tokens: 10 })
  assert.equal(r.lines.filter((l) => l.kind === 'state').length, 1)
})

test('067 R1: el estado opaco de payload.opaque entra en input, en su sitio', async () => {
  const s = await serve(rok)
  const messages = [
    { role: 'user', content: 'go' },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }] },
  ]
  await run(rpayload(s.port, { messages, opaque: [{ index: 1, items: R_ITEMS }] }))
  s.server.close()
  const input = JSON.parse(s.seen[0].body).input
  assert.deepEqual(input.slice(1, 4), R_ITEMS)
  assert.deepEqual(input[4], { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' })
})

test('067 R5: un origen distinto del configurado no recibe la clave ni nada', async () => {
  const s = await serve(rok)
  const r = await run(rpayload(s.port, { origin: 'http://127.0.0.1:9' }))
  s.server.close()
  assert.equal(s.seen.length, 0)
  failed(r, '127.0.0.1')
})

test('067 R5: un 401 da una sola línea de error sin la clave; un corte tras enviar no repite la petición', async () => {
  const denied = await serve((req, res) => { res.writeHead(401); res.end(`bad key ${KEY}`) })
  const a = await run(rpayload(denied.port))
  denied.server.close()
  assert.equal(denied.seen.length, 1)
  failed(a, '127.0.0.1')
  const cut = await serve((req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(rsse([['response.output_item.done', { output_index: 0, item: R_ITEMS[2] }]])); res.destroy() })
  const b = await run(rpayload(cut.port))
  cut.server.close()
  assert.equal(cut.seen.length, 1)
  assert.equal(b.lines.some((l) => l.kind === 'final' || l.kind === 'state'), false)
  assert.equal(b.lines.filter((l) => l.kind === 'error').length, 1)
})

test('067 R17, R18: imágenes compatibles y texto de documentos llegan; los formatos no enviables dan un notice y el mismo aviso en la petición', async () => {
  const s = await serve(rok)
  const messages = [{ role: 'user', content: [
    { type: 'text', text: 'see' },
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
    { type: 'document', title: 'n', source: { type: 'text', media_type: 'text/plain', data: 'BODY' } },
    { type: 'document', title: 'spec.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBER' } },
  ] }]
  const r = await run(rpayload(s.port, { messages }))
  s.server.close()
  const NOTICE = '[aether-ext notice: the document "spec.pdf" (application/pdf) was not sent: only text documents reach this model.]'
  const content = JSON.parse(s.seen[0].body).input[0].content
  assert.ok(content.some((c) => c.type === 'input_image' && c.image_url === 'data:image/png;base64,AAAA'))
  assert.ok(content.some((c) => c.text === 'BODY'))
  assert.ok(content.some((c) => c.text === NOTICE))
  assert.deepEqual(r.lines.filter((l) => l.kind === 'notice'), [{ kind: 'notice', text: NOTICE }])
})

test('067 R13: un 400 «prompt is too long» en Responses marca contextExceeded, con una sola petición', async () => {
  const s = await serve((req, res) => { res.writeHead(400); res.end('{"error":{"message":"prompt is too long"}}') })
  const r = await run(rpayload(s.port))
  s.server.close()
  assert.equal(s.seen.length, 1)
  const errors = r.lines.filter((l) => l.kind === 'error')
  assert.equal(errors.length, 1)
  assert.equal(errors[0].contextExceeded, true)
})

test('067 R17: config/sanitize.json deja pasar las imágenes de gpt-6.3-astra', () => {
  const table = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'config', 'sanitize.json'), 'utf8'))
  assert.equal(table.models['gpt-6.3-astra'].images, true)
  assert.equal(table.models['gemini-4-neon-xhigh'].images, true)
})

test('067 R22: sin wire, la petición sigue siendo la de Messages', async () => {
  const s = await serve(ok)
  await run(payload(s.port, { wire: 'messages' }))
  s.server.close()
  assert.equal(s.seen[0].headers['x-api-key'], KEY)
  assert.equal(s.seen[0].headers.authorization, undefined)
  assert.equal(s.seen[0].headers['anthropic-version'], '2023-06-01')
})
```

**Acceptance:**

- Las pruebas existentes de `tests/aether-ext-stream.test.js` que fijan Messages (`:73-97`, `:84`, `:113-114`, `:168`, `:286-293`) pasan sin cambios.
- Con `wire: 'responses'`, ni el mensaje de error ni ninguna línea del hijo contienen la clave, la ruta ni la consulta de la URL.
- `stream.mjs` hace un único `POST` por ejecución en todos los caminos.
- `node --test tests/aether-ext-stream.test.js` en verde.

### Task 7: El módulo elige el flujo y envía la petición Responses

**Aether:**
- Review: xhigh — decide a qué servicio y con qué credencial se envía el historial de la sesión; un reconocimiento erróneo mandaría la clave por otro flujo
- Area: ext-module
- Owns: `plugins/aether-ext/hooks/register.mjs`, `tests/aether-ext-module.test.js`, `plugins/aether-ext/hooks/register.test.ts`, `tests/aether-ext-astra.test.js`
- Depends on: Task 3 — usa `RESPONSES_MODEL` e `isCompatibleRow`
- Depends on: Task 4 — usa `responsesUrlFrom` y `owned_by` en la lista
- Depends on: Task 6 — el hijo ya habla Responses y devuelve `final` con `stopReason`
- Serves: R5, R6, R19, R20, R22

**Interfaces:**

En `plugins/aether-ext/hooks/register.mjs`:

- Importa `{ RESPONSES_MODEL, isCompatibleRow }` de `./responses.mjs` y `responsesUrlFrom` de `./protocol.mjs`.
- `wireFor(state, $, cfg, model)` (función de nivel superior, async): devuelve `'responses'` solo si (a) `model === RESPONSES_MODEL`, (b) `responsesUrlFrom(cfg.url)` no es nulo y (c) `fetchModelList($, cfg)` devuelve la lista y `isCompatibleRow(lista, model)` es verdadero. `fetchModelList` solo se ejecuta cuando (a) y (b) ya se cumplen: con cualquier otro modelo, o con una URL que no termina en `/messages`, `wireFor` devuelve `'messages'` sin ninguna petición GET (`tests/aether-ext-module.test.js:863` espera exactamente 5 peticiones para un modelo que no es Astra). En cualquier otro caso (lista que falla incluida) devuelve `'messages'`. Guarda el resultado solo de listas válidas en `state.wire` (un `Map` con clave `origen|modelo`). Un fallo transitorio de catálogo no se guarda; reconsultar solo al siguiente paso, sin repetir el POST ni pasar estado opaco a Messages. Probar recuperación con GET 500 y después lista válida, POST Messages y después Responses, uno por paso.
- `payloadFor`: con `'responses'` añade `wire: 'responses'`, `url: responsesUrlFrom(cfg.url).href` y `origin: new URL(cfg.url).origin`; con `'messages'` el payload es exactamente el de hoy. `maxTokens` se deja en el payload (el hijo no lo usa en Responses).
- `session.compact` arma su payload con el mismo `wireFor` y la misma derivación (`wire`, `url`, `origin`) que `payloadFor`: con `'responses'`, la petición de compactación va por `/responses` con un solo mensaje de usuario, sin `opaque` y con el sistema neutral; con `'messages'` no cambia. La respuesta se lee del mismo `final.answer`. El presupuesto y el `skip` por contenido que no cabe son de la tarea 2.
- `turn.step` no cambia de forma: lee los mismos `text`, `tool`, `input`, `error`, `final`; ignora (sin ceder) cualquier línea `state` y `notice` (la tarea 8 las usa).
- Los subagentes, la sesión apagada y la durmiente salen antes de `payloadFor` como hoy.

**Tests (write first):**

Archivo nuevo `tests/aether-ext-astra.test.js`. Copia de `tests/aether-ext-module.test.js` las constantes `MOD`, `KEY`, `STEP`, `MESSAGES`, `TOOLS` y `COMPOSED` (`:14-19` y siguientes; `mount` depende de `MESSAGES`, `TOOLS` y `COMPOSED`, y las pruebas usan `KEY` y `STEP`) y los helpers `serve` (añadiendo `method: req.method` al registro), `realSpawn`, `mount` (con `session.messages` reasignable: `m.$.session.messages = async () => history`), `plainNext`, `stepNext`, `drain` y `step`, y define:

```js
const MODEL = 'gpt-6.3-astra'
const rsse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const item = (i, it) => ['response.output_item.done', { output_index: i, item: it }]
const completed = (usage = { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } }) => ['response.completed', { response: { usage, output: [] } }]
const REASONING = { type: 'reasoning', id: 'rs_1', encrypted_content: 'OPAQUE-ENC-1', summary: [] }
const COMMENT = { type: 'message', id: 'msg_1', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: 'I will look.' }] }
const CALL_A = { type: 'function_call', id: 'fc_1', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' }
const CALL_B = { type: 'function_call', id: 'fc_2', call_id: 'call_B', name: 'Read', arguments: '{"file_path":"/x"}' }
const FINAL = { type: 'message', id: 'msg_2', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'All done.' }] }

// Un servidor que atiende /v1/models y /v1/responses; cada POST toma el siguiente turno de `turns` (lista de listas de eventos).
async function astra(turns, { owner = 'aether-router' } = {}) {
  const queue = [...turns]
  const s = await serve((req, res) => {
    if (req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: owner, context_length: 872000 }, { id: 'ext-model' }] }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(rsse(queue.shift() || [item(0, FINAL), completed()]))
  })
  s.posts = () => s.seen.filter((r) => r.method === 'POST')
  return s
}
const astraEnv = (s, extra = {}) => ({ AETH_EXT_SESSION: '1', AETH_EXT_URL: `http://${s.host}/v1/messages`, AETH_EXT_MODEL: MODEL, AETH_EXT_KEY: KEY, HOME: '/home/u', ...extra })
const FIRST = [item(0, REASONING), item(1, COMMENT), item(2, CALL_A), item(3, CALL_B), completed()]
```

y estas pruebas:

```js
test('067 R6: Astra en el destino compatible va por /v1/responses con Bearer y el cuerpo del contrato', async () => {
  const s = await astra([FIRST])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks, result } = await step(m)
  s.server.close()
  const post = s.posts()[0]
  assert.equal(post.url, '/v1/responses')
  assert.equal(post.headers.authorization, `Bearer ${KEY}`)
  assert.equal(post.headers['x-api-key'], undefined)
  const body = JSON.parse(post.body)
  assert.equal(body.store, false)
  assert.deepEqual(body.include, ['reasoning.encrypted_content'])
  assert.equal('max_output_tokens' in body, false)
  assert.equal(result.stopReason, 'tool_use')
  assert.deepEqual(result.toolUses.map((t) => t.name), ['Bash', 'Read'])
  assert.deepEqual(chunks.filter((c) => c.kind === 'tool').map((c) => c.name), ['Bash', 'Read'])
})

test('067 R6, R22, S10: cualquier otro destino, otro modelo, URL sin /messages o lista que falla usa Messages sin cambios', async () => {
  const cases = [
    { owner: 'someone-else' },
    { owner: 'aether-router', model: 'ext-model' },
    { owner: 'aether-router', url: (s) => `http://${s.host}/v1/chat` },
  ]
  for (const c of cases) {
    const s = await astra([], { owner: c.owner })
    const env = astraEnv(s, { AETH_EXT_MODEL: c.model || MODEL })
    if (c.url) env.AETH_EXT_URL = c.url(s)
    const m = await mount(env)
    await m.handlers['session.start'](m.$, {}, plainNext())
    await step(m).catch(() => {})
    s.server.close()
    for (const post of s.posts()) {
      assert.notEqual(post.url, '/v1/responses')
      assert.equal(post.headers.authorization, undefined)
    }
  }
})

test('067 R6, R22: una lista que falla usa Messages sin Authorization y se consulta de nuevo en el siguiente paso', async () => {
  const MESSAGES_OK = rsse([
    ['message_start', { message: { usage: { input_tokens: 10 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'hi' } }],
    ['message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 2 } }],
  ])
  const failing = await serve((req, res) => {
    if (req.method === 'GET') { res.writeHead(500); res.end('boom'); return }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(MESSAGES_OK)
  })
  const m = await mount(astraEnv(failing))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  await step(m, { ...STEP, index: 1 })
  failing.server.close()
  assert.equal(failing.seen.filter((r) => r.method === 'GET').length, 2)
  const posts = failing.seen.filter((r) => r.method === 'POST')
  assert.equal(posts.length, 2)
  for (const post of posts) {
    assert.equal(post.url, '/v1/messages')
    assert.equal(post.headers.authorization, undefined)
    assert.equal(post.headers['x-api-key'], KEY)
  }
})

test('067 R6, P7: con el catálogo bien leído el reconocimiento se hace una vez por sesión y modelo', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  assert.equal(s.seen.filter((r) => r.method === 'GET').length, 1)
})

test('067 R19, S11: max explícito llega como reasoning.effort y auto no envía esfuerzo', async () => {
  const s = await astra([FIRST, FIRST])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  await m.handlers['command.run:aeth-ext'](m.$, { args: 'effort max' }, plainNext())
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const [auto, max] = s.posts().map((p) => JSON.parse(p.body))
  assert.deepEqual(auto.reasoning, {})
  assert.deepEqual(max.reasoning, { effort: 'max' })
})

test('067 R5, R20: un corte después de enviar la petición no la repite; la clave llega al origen configurado y a ningún otro', async () => {
  const cut = await serve((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: 'aether-router' }] })); return }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(rsse([item(0, CALL_A)]))
    res.destroy()
  })
  const m = await mount(astraEnv(cut))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks, result } = await step(m)
  cut.server.close()
  assert.equal(cut.seen.filter((r) => r.method === 'POST').length, 1)
  assert.equal(result.toolUses.length, 0)
  assert.equal(chunks.some((c) => c.kind === 'tool'), false)
  // Dos orígenes con la misma clave: cada servidor recibe solo las peticiones de su propia sesión.
  const a = await astra([FIRST, FIRST])
  const b = await astra([FIRST])
  const ma = await mount(astraEnv(a))
  const mb = await mount(astraEnv(b))
  await ma.handlers['session.start'](ma.$, {}, plainNext())
  await mb.handlers['session.start'](mb.$, {}, plainNext())
  await step(ma)
  await step(ma, { ...STEP, index: 1 })
  await step(mb)
  a.server.close(); b.server.close()
  assert.equal(a.posts().length, 2)
  assert.equal(b.posts().length, 1)
  for (const post of [...a.posts(), ...b.posts()]) assert.equal(post.headers.authorization, `Bearer ${KEY}`)
  assert.equal(a.seen.filter((r) => r.method === 'GET').length, 1)
  assert.equal(b.seen.filter((r) => r.method === 'GET').length, 1)
})

test('067 R5, R20: un 401 da un solo texto de error sin la clave y una sola petición', async () => {
  const s = await serve((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: 'aether-router' }] })); return }
    res.writeHead(401); res.end(`bad key ${KEY}`)
  })
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks } = await step(m)
  s.server.close()
  assert.equal(s.seen.filter((r) => r.method === 'POST').length, 1)
  assert.equal(chunks.filter((c) => c.kind === 'text').length, 1)
  assert.equal(JSON.stringify(chunks).includes(KEY), false)
  assert.equal(m.calls.logs.join('|').includes(KEY), false)
})

test('067 R7, R20: output_item.done cuenta aunque el evento terminal no repita los elementos', async () => {
  const s = await astra([[item(0, COMMENT), item(1, CALL_A), ['response.completed', { response: { usage: { input_tokens: 5, output_tokens: 5 }, output: [] } }]]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { result } = await step(m)
  s.server.close()
  assert.equal(result.answer, 'I will look.')
  assert.deepEqual(result.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
})

test('067 R6: la utilización de Responses alimenta lastTokens sin contar los cacheados dos veces', async () => {
  const s = await astra([FIRST])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  s.server.close()
  assert.match(m.calls.status[m.calls.status.length - 1], /120\//)
})
```

y esta, que cubre la compactación por Responses:

```js
test('067 R6, R15: session.compact de Astra va por /v1/responses con un solo mensaje de usuario, sin estado y con el sistema neutral', async () => {
  const SUMMARY = { type: 'message', id: 'msg_s', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Session continues from an earlier summarized conversation.' }] }
  const s = await astra([FIRST, [item(0, SUMMARY), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  const res = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
  s.server.close()
  assert.ok(res.messages)
  const post = s.posts()[1]
  assert.equal(post.url, '/v1/responses')
  assert.equal(post.headers.authorization, `Bearer ${KEY}`)
  const body = JSON.parse(post.body)
  assert.equal(body.input.length, 1)
  assert.equal(body.input[0].role, 'user')
  assert.equal(JSON.stringify(body.input).includes('encrypted_content'), false)
  assert.equal(body.instructions.includes('SYS A'), false)
  assert.equal('tools' in body, false)
})
```

Además, en `tests/aether-ext-module.test.js` se conservan sin cambios las pruebas que fijan Messages (sin `Authorization`, subagentes, sesión apagada, `32k` de alpha-1 en `:412-435`).

**Acceptance:**

- Todas las pruebas de `tests/aether-ext-astra.test.js` de arriba pasan, y `tests/aether-ext-module.test.js` y `plugins/aether-ext/hooks/register.test.ts` (`npm run test:mod`) siguen en verde.
- Con un destino no compatible, o con la lista de modelos fallida, ninguna petición lleva `Authorization` ni va a `/responses`.
- La compactación de Astra va por `/responses` desde esta tarea; la compactación de los demás modelos no cambia.
- `register.mjs` no contiene la palabra del servicio (`/router/i`) y no escribe archivos.

### Task 8: Continuidad del estado opaco y avisos de adjuntos en el módulo

**Aether:**
- Review: xhigh — el estado opaco del modelo no debe mostrarse, registrarse ni guardarse, ni pasar a otra rama, modelo u origen
- Area: ext-module
- Owns: `plugins/aether-ext/hooks/register.mjs`, `tests/aether-ext-module.test.js`, `plugins/aether-ext/hooks/register.test.ts`, `tests/aether-ext-astra.test.js`
- Depends on: Task 5 — usa `createContinuity`
- Depends on: Task 7 — el flujo Responses y el archivo de pruebas de extremo a extremo ya existen
- Serves: R1, R2, R3, R4, R17, R18, R20

**Interfaces:**

En `plugins/aether-ext/hooks/register.mjs`:

- `state.continuity = createContinuity()` (de `./continuity.mjs`), creado en `register()`.
- `payloadFor`, solo con `'responses'`: llama a `state.continuity.bind({ model, origin })` y pone `payload.opaque = state.continuity.match(messages)`.
- `turn.step`, solo con `'responses'`: guarda la línea `{ kind: 'state', items }` del hijo en una variable local; solo si llegó `final` y no hubo `error`, llama a `state.continuity.record(payload.messages, items)`. Un flujo cortado, un error o una interrupción no registran nada.
- `turn.step` nunca cede la línea `state`, y ni los eventos que cede ni el resultado que devuelve llevan `items`; el único uso de `$.ui.log` del paso no menciona el estado.
- `turn.step` recibe `{ kind: 'notice', text }` del hijo y lo pasa por `logMessage` una vez por texto distinto y por paso; no lo cede como texto del modelo.
- La compactación correcta, `applySwitch`, el paso de Responses a Messages, apagar el modo, errores, interrupciones, una carga o reinicio de sesión y un cambio de origen llaman a `state.continuity.clear()`. No reutilizar respuestas si se reescriben resultados, argumentos o adjuntos. Probarlo con segunda y tercera petición reales del hijo. Nunca reflejar datos cifrados de un error del servidor en un aviso.
- `session.compact` no usa los `handle` del host: la protección de los últimos 6 pares es la de la petición de la tarea 2 (R15), y el resultado sigue siendo un solo mensaje de resumen (decisión 1 de la spec 055). Conservar mensajes recientes sin resumir queda fuera de esta spec (plan, P16).
- Un segundo `register()` (un reinicio) empieza sin estado.

**Tests (write first):**

En `tests/aether-ext-astra.test.js` (reusa lo definido por la tarea 7):

```js
const USER = { role: 'user', content: 'list the files' }
const ASSISTANT_1 = { role: 'assistant', content: [{ type: 'text', text: 'I will look.' }, { type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }, { type: 'tool_use', id: 'call_B', name: 'Read', input: { file_path: '/x' } }] }
const RESULTS_1 = { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }, { type: 'tool_result', tool_use_id: 'call_B', content: 'hello' }] }
const ASSISTANT_2 = { role: 'assistant', content: [{ type: 'text', text: 'All done.' }] }
const setHistory = (m, history) => { m.$.session.messages = async () => history }
const inputOf = (post) => JSON.parse(post.body).input

async function twoTurns(s, extra = {}) {
  const m = await mount(astraEnv(s, extra))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  const first = await step(m)
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
  const second = await step(m, { ...STEP, index: 1 })
  return { m, first, second }
}

test('067 R1, S1: la segunda petición lleva los elementos cifrados originales en orden, con fases e identificadores, y cada llamada con su resultado', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  await twoTurns(s)
  s.server.close()
  const second = inputOf(s.posts()[1])
  assert.deepEqual(second.slice(1), [
    REASONING, COMMENT, CALL_A, CALL_B,
    { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' },
    { type: 'function_call_output', call_id: 'call_B', output: 'hello' },
  ])
  assert.equal(second[0].role, 'user')
})

test('067 R1, S1: la tercera petición, tras una respuesta final, conserva los dos turnos con sus fases', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()], [item(0, FINAL), completed()]])
  const { m } = await twoTurns(s)
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1, ASSISTANT_2, { role: 'user', content: 'thanks' }])
  await step(m, { ...STEP, index: 2 })
  s.server.close()
  const third = inputOf(s.posts()[2])
  assert.deepEqual(third.slice(1, 7), [REASONING, COMMENT, CALL_A, CALL_B, third[5], third[6]])
  assert.deepEqual(third[7], FINAL)
  assert.equal(third[third.length - 1].content[0].text, 'thanks')
})

test('067 R3, A7: el valor opaco no sale por lo que cede turn.step, ni por el resultado, los registros, el estado ni los archivos', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  const { m, first, second } = await twoTurns(s)
  s.server.close()
  for (const out of [first.chunks, first.result, second.chunks, second.result, m.calls.logs, m.calls.status, m.calls.commands]) {
    assert.equal(JSON.stringify(out).includes('OPAQUE-ENC-1'), false)
    assert.equal(JSON.stringify(out).includes('encrypted_content'), false)
    assert.equal(JSON.stringify(out).includes('"items"'), false)
  }
  assert.equal(m.calls.writes, 0)
})

test('067 R4, S2: dos ramas del mismo hilo no se prestan estado: la rama distinta envía solo lo visible', async () => {
  const s = await astra([FIRST, [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  await step(m)
  const branch = [{ role: 'user', content: 'a different question' }, ASSISTANT_1, RESULTS_1]
  setHistory(m, branch)
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const second = inputOf(s.posts()[1])
  assert.equal(JSON.stringify(second).includes('OPAQUE-ENC-1'), false)
  assert.deepEqual(second.filter((i) => i.type === 'function_call').map((i) => i.call_id), ['call_A', 'call_B'])
})

test('067 R4, S3: un estado ausente o que no coincide no inventa nada', async () => {
  const s = await astra([[item(0, COMMENT), item(1, CALL_A), completed()], [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  await step(m)
  const rewritten = { role: 'assistant', content: [{ type: 'text', text: 'REWRITTEN BY HOST' }, { type: 'tool_use', id: 'call_A', name: 'Bash', input: { command: 'ls' } }] }
  setHistory(m, [USER, rewritten, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: 'a.txt' }] }])
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const input = inputOf(s.posts()[1])
  assert.equal(input.some((i) => i.type === 'reasoning' || i.phase), false)
  assert.deepEqual(input.slice(1), [{ role: 'assistant', content: 'REWRITTEN BY HOST' }, { type: 'function_call', call_id: 'call_A', name: 'Bash', arguments: '{"command":"ls"}' }, { type: 'function_call_output', call_id: 'call_A', output: 'a.txt' }])
})

test('067 R4: un paso sin final (error o corte) no registra estado', async () => {
  const s = await astra([[item(0, REASONING), item(1, CALL_A)], [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  await step(m)
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  assert.equal(JSON.stringify(inputOf(s.posts()[1])).includes('OPAQUE-ENC-1'), false)
})

test('067 R4: la compactación, el cambio de modelo y un reinicio no arrastran estado', async () => {
  const SUMMARY = { type: 'message', id: 'msg_s', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Session continues from an earlier summarized conversation.' }] }
  for (const reset of ['compact', 'switch', 'restart']) {
    const turns = reset === 'compact' ? [FIRST, [item(0, SUMMARY), completed()], [item(0, FINAL), completed()]] : [FIRST, [item(0, FINAL), completed()]]
    const s = await astra(turns)
    let m = await mount(astraEnv(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    setHistory(m, [USER])
    await step(m)
    if (reset === 'compact') {
      const res = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
      assert.ok(res.messages)
    } else if (reset === 'switch') {
      await m.handlers['command.run:aeth-ext'](m.$, { args: 'model ext-model' }, plainNext())
      await m.handlers['command.run:aeth-ext'](m.$, { args: `model ${MODEL}` }, plainNext())
    } else {
      m = await mount(astraEnv(s))
      await m.handlers['session.start'](m.$, {}, plainNext())
    }
    setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
    await step(m, { ...STEP, index: 1 })
    s.server.close()
    const last = s.posts()[s.posts().length - 1]
    assert.equal(JSON.stringify(inputOf(last)).includes('OPAQUE-ENC-1'), false, reset)
  }
})

test('067 R17, S9: la petición real lleva la imagen de un mensaje y la de un resultado de herramienta, y el texto del documento', async () => {
  const s = await astra([[item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const png = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
  const jpg = { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'CCCC' } }
  setHistory(m, [
    { role: 'user', content: [{ type: 'text', text: 'look' }, png, { type: 'document', title: 'n', source: { type: 'text', media_type: 'text/plain', data: 'DOC BODY' } }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_A', name: 'Read', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_A', content: [{ type: 'text', text: 'pic' }, jpg] }] },
  ])
  await step(m)
  s.server.close()
  const input = inputOf(s.posts()[0])
  assert.ok(input[0].content.some((c) => c.image_url === 'data:image/png;base64,AAAA'))
  assert.ok(input[0].content.some((c) => c.text === 'DOC BODY'))
  assert.ok(input.find((i) => i.type === 'function_call_output').output.some((c) => c.image_url === 'data:image/jpeg;base64,CCCC'))
})

test('067 R18, A4: un documento base64 y una imagen de formato no admitido dan el aviso exacto, en la petición y en el registro, sin cortar el turno', async () => {
  const s = await astra([[item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [{ role: 'user', content: [
    { type: 'document', title: 'spec.pdf', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBER' } },
    { type: 'image', source: { type: 'base64', media_type: 'image/bmp', data: 'BBBB' } },
  ] }])
  const { chunks, result } = await step(m)
  s.server.close()
  const DOC = '[aether-ext notice: the document "spec.pdf" (application/pdf) was not sent: only text documents reach this model.]'
  const IMG = '[aether-ext notice: an image of type image/bmp was not sent: only png, jpeg, gif and webp images reach this model.]'
  const texts = inputOf(s.posts()[0])[0].content.map((c) => c.text)
  assert.ok(texts.includes(DOC) && texts.includes(IMG))
  assert.ok(m.calls.logs.includes(DOC) && m.calls.logs.includes(IMG))
  assert.equal(m.calls.logs.filter((l) => l === DOC).length, 1)
  assert.equal(chunks.some((c) => c.kind === 'text' && c.text.includes('aether-ext notice')), false)
  assert.equal(result.stopReason, 'end_turn')
})
```

**Acceptance:**

- Todas las pruebas de arriba pasan, y las de la tarea 7, `tests/aether-ext-module.test.js` y `npm run test:mod` siguen en verde.
- `turn.step` y todas las funciones que cede o devuelve no llevan `items`; `calls.writes` es 0.
- `register.mjs` no contiene la palabra del servicio (`/router/i`).

### Task 9: Cifras de contexto y margen del resumen automático

**Aether:**
- Area: ext-module
- Owns: `plugins/aether-ext/hooks/register.mjs`, `tests/aether-ext-module.test.js`, `plugins/aether-ext/hooks/register.test.ts`, `tests/aether-ext-astra.test.js`
- Depends on: Task 8 — misma superficie del módulo; sus pruebas y su `payloadFor` ya existen (la tarea 2 dejó `session.compact` con el presupuesto y la tarea 7 lo dejó por `wireFor`)
- Serves: R11, R12, R13, R15, R20, R22

**Interfaces:**

En `plugins/aether-ext/hooks/register.mjs`:

- `const MODEL_CONTEXT = { 'gpt-6.3-astra': { catalog: 272000, advertised: 872000 } }` (datos).
- `decide` devuelve además `ctxExplicit`: el número de `AETH_EXT_CTX` cuando es válido, y `null` si no. `cfg.ctx` sigue siendo `ctxExplicit ?? MODEL_CONTEXT[model]?.catalog ?? 200000`.
- `applySwitch(state, $, cfg, id, listCtx)`: para un modelo de `MODEL_CONTEXT`, `ctx = cfg.ctxExplicit ?? catalog` y nunca el `context_length` de la lista; para cualquier otro modelo, exactamente como hoy (`id === cfg.model ? cfg.ctx : lista ?? 200000`), de modo que el `32k` de alpha-1 sigue valiendo. Orden: primero calcula el aviso de `/compact` (el que lee `state.lastTokens`, `:191-194` en el código de hoy) y guarda su texto; solo después pone `state.lastTokens = 0` y `state.usageCount = 0`, llama a `state.continuity.clear()` y devuelve el aviso ya calculado. Si el contador se pusiera a 0 antes, el aviso se perdería.
- `state.usageCount`: el número de mensajes **en forma de sesión** de la petición que produjo la medición. `turn.step` lee `(await $.session.messages()).length` (sin `as: 'api'`, la forma que recibe `session.compact`; los resultados de herramienta van en filas de usuario y los dos conteos pueden diferir en cualquier sentido, sin una razón fija) justo después de armar el payload y, cuando registra la utilización, lo guarda en `state.usageCount`. Nunca se cuenta la lista `as: 'api'` de `payloadFor` para esto.
- `activeText`, `statusText` y la confirmación de `/aeth-ext model <id>` y del selector, para un modelo de `MODEL_CONTEXT`, añaden ` (advertised max 872k, effective window not verified)` tras el `ctx` mostrado. La lista de modelos (`formatModelListText`, el selector) sigue mostrando el `context_length` anunciado.
- `session.compact`, después de la guarda `compactGuard` y solo con `trigger === 'auto'`: si `state.lastTokens > 0`, `messages.length >= state.usageCount` y `state.lastTokens < Math.floor(ctx * compactPct / 100)`, devuelve `{ skip: 'aether-ext: not compacting yet (<medido> of <umbral> tokens measured; below the integration threshold)' }` y no envía ninguna petición ni toca `compactGuard`. `manual`, `plugin` y las instrucciones del usuario no pasan por esta regla; sin medición confiable (uso 0, tras compactación, tras cambio de modelo, `messages.length < state.usageCount`) no hay `skip` por margen.
- La compactación por Responses (`wireFor`) ya la dejó la tarea 7, y el presupuesto con su `skip` por contenido que no cabe la tarea 2: esta tarea solo añade la regla de margen y las cifras de contexto.

**Tests (write first):**

En `tests/aether-ext-module.test.js`, el caso `auto` de `055 R2, R8: session.compact answers manual, auto and plugin…` (`:837-877`, la línea `:852-854`) no cambia: corre después de una compactación `manual` que deja `lastTokens` en 0, así que no hay medición confiable y `auto` resume. Añadir:

```js
const compactCases = [[201617, false], [215617, false], [217599, false], [217600, true], [220000, true]]
const THREE = [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }]
const SESSION_MSGS = [{ role: 'user', text: 'hi', toolUses: [] }]

test('067 R12, S6: los dos cortes observados no resumen con auto; 217600 o más sí', async () => {
  for (const [used, summarizes] of compactCases) {
    const s = await serve((req, res) => (req.method === 'POST' && req.headers['x-api-key'] && s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer({ input_tokens: used - 10 })(req, res)))
    const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
    await m.handlers['session.start'](m.$, {}, plainNext())
    await step(m)
    s.mode = 'compact'
    const before = s.seen.length
    const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())
    s.server.close()
    if (summarizes) {
      assert.ok(res.messages, String(used))
      assert.equal(s.seen.length, before + 1)
    } else {
      assert.match(res.skip, /^aether-ext: not compacting yet \(\d+ of 217600 tokens measured; below the integration threshold\)$/)
      assert.equal(s.seen.length, before, `${used} no envía ninguna petición`)
    }
  }
})

test('067 R12, S6: con resultados de herramienta el conteo es en forma de sesión: la medición baja sigue sin resumir y el historial más corto sí', async () => {
  // La forma de sesión de la misma conversación (resultados en la fila de usuario) tiene 3 filas; la forma API trae una fila de contexto más.
  const API_ROUND = [{ role: 'user', content: 'ctx' }, { role: 'user', content: 'go' }, { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a.txt' }] }]
  const SESSION_ROUND = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 't1', text: 'a.txt', isError: false }] },
  ]
  const s = await serve((req, res) => (s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer({ input_tokens: 201607 })(req, res)))
  const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
  await m.handlers['session.start'](m.$, {}, plainNext())
  m.$.session.messages = async (o) => (o && o.as === 'api' ? API_ROUND : SESSION_ROUND)
  await step(m)
  s.mode = 'compact'
  const before = s.seen.length
  const low = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_ROUND }, plainNext())
  assert.match(low.skip, /^aether-ext: not compacting yet \(201617 of 217600 tokens measured/, '4 mensajes de la API y 3 de sesión: contados en forma de sesión, la medición no es vieja')
  assert.equal(s.seen.length, before)
  const shorter = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_ROUND.slice(0, 1) }, plainNext())
  s.server.close()
  assert.ok(shorter.messages, 'un historial de sesión más corto que el de la medición no tiene margen probado')
})

test('067 R12: manual y plugin no pasan por la regla de margen', async () => {
  for (const trigger of ['manual', 'plugin']) {
    const s = await serve((req, res) => (s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer({ input_tokens: 201607 })(req, res)))
    const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
    await m.handlers['session.start'](m.$, {}, plainNext())
    await step(m)
    s.mode = 'compact'
    const res = await m.handlers['session.compact'](m.$, { trigger, messages: SESSION_MSGS }, plainNext())
    s.server.close()
    assert.ok(res.messages, trigger)
  }
})

test('067 R13, S7: sin medición confiable no hay skip por margen: uso ausente, tras compactar, tras cambio de modelo y con historial más corto', async () => {
  const s = await serve((req, res) => (s.mode === 'compact' ? compactStreamAnswer()(req, res) : answer({ input_tokens: 1000 })(req, res)))
  const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
  await m.handlers['session.start'](m.$, {}, plainNext())
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).messages, 'uso ausente')
  s.mode = 'step'
  await step(m)
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).skip, 'con medición baja hay skip')
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: SESSION_MSGS }, plainNext())).messages)
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [...SESSION_MSGS, ...SESSION_MSGS] }, plainNext())).messages, 'tras compactar')
  s.mode = 'step'
  m.$.session.messages = async () => THREE
  await step(m)
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).messages, 'historial más corto que usageCount')
  s.mode = 'step'
  m.$.session.messages = async () => SESSION_MSGS
  await step(m)
  await m.handlers['command.run:aeth-ext'](m.$, { args: 'model other-ext' }, plainNext())
  s.mode = 'compact'
  assert.ok((await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())).messages, 'tras cambio de modelo')
  s.server.close()
})

test('067 R13: un exceso real y un fallo activan el freno sin bucle ni pérdida de historial', async () => {
  for (const status of [400, 500]) {
    const s = await serve((req, res) => {
      if (s.mode !== 'compact') return answer({ input_tokens: 1000 })(req, res)
      res.writeHead(status); res.end(status === 400 ? '{"error":{"message":"prompt is too long"}}' : 'boom')
    })
    const m = await mount(active(s, { AETH_EXT_CTX: '272000' }))
    await m.handlers['session.start'](m.$, {}, plainNext())
    s.mode = 'compact'
    const first = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: SESSION_MSGS }, plainNext())
    assert.equal('messages' in first, false)
    const before = s.seen.length
    const again = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())
    s.server.close()
    assert.equal(again.skip, first.skip)
    assert.equal(s.seen.length, before, 'el freno no repite la petición')
  }
})

test('067 R12: AETH_EXT_CTX fijado tiene prioridad; sin fijar, un modelo que no es de la tabla usa 200000', async () => {
  const s = await serve((req, res) => answer({ input_tokens: 215607 })(req, res))
  const fixed = await mount(active(s, { AETH_EXT_CTX: '300000' }))
  await fixed.handlers['session.start'](fixed.$, {}, plainNext())
  await step(fixed)
  const skip = await fixed.handlers['session.compact'](fixed.$, { trigger: 'auto', messages: SESSION_MSGS }, plainNext())
  assert.match(skip.skip, /of 240000 tokens/)
  const plain = await mount(active(s))
  await plain.handlers['session.start'](plain.$, {}, plainNext())
  await step(plain)
  assert.match(plain.calls.status[plain.calls.status.length - 1], /\/200k$/)
  s.server.close()
})
```

En `tests/aether-ext-astra.test.js`:

```js
test('067 R11, R12: Astra muestra 272k como cifra prudente, anuncia 872k sin prometerlo, y AETH_EXT_CTX tiene prioridad', async () => {
  const s = await astra([])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.match(m.calls.status[m.calls.status.length - 1], /272k/)
  const text = (await m.handlers['command.run:aeth-ext'](m.$, { args: 'status' }, plainNext())).text
  assert.match(text, /272k/)
  assert.match(text, /advertised max 872k, effective window not verified/)
  const switched = (await m.handlers['command.run:aeth-ext'](m.$, { args: `model ${MODEL}` }, plainNext())).text
  assert.match(switched, /272k/)
  assert.doesNotMatch(switched, /\(872k ctx\)/)
  m.$.ui.open = async () => ({ isPlaced: false }) // sin selector: el comando responde la lista como texto
  const listed = (await m.handlers['command.run:aeth-ext'](m.$, { args: 'models' }, plainNext())).text
  assert.match(listed, /gpt-6\.3-astra \(872k\)/)
  const fixed = await mount(astraEnv(s, { AETH_EXT_CTX: '300000' }))
  await fixed.handlers['session.start'](fixed.$, {}, plainNext())
  assert.match(fixed.calls.status[fixed.calls.status.length - 1], /300k/)
  s.server.close()
})

test('067 R12, S6: con Astra (272000) el umbral es 217600 en auto y en el aviso propio', async () => {
  const s = await astra([[item(0, FINAL), completed({ input_tokens: 201617, output_tokens: 0, input_tokens_details: { cached_tokens: 0 } })]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  await step(m)
  const before = s.posts().length
  const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [USER] }, plainNext())
  assert.match(res.skip, /^aether-ext: not compacting yet \(201617 of 217600 tokens measured; below the integration threshold\)/)
  assert.equal(s.posts().length, before)
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext())
  assert.equal(m.calls.compacts, 0, 'el aviso propio de turn.complete no compactó: su umbral es 217600 y no 200000')
  const over = await astra([[item(0, FINAL), completed({ input_tokens: 218000, output_tokens: 0, input_tokens_details: { cached_tokens: 0 } })]])
  const n = await mount(astraEnv(over))
  await n.handlers['session.start'](n.$, {}, plainNext())
  await step(n)
  await n.handlers['turn.complete'](n.$, { turnId: 't1' }, plainNext())
  assert.equal(n.calls.compacts, 1, 'con 218000, por encima del umbral, sí compacta una vez')
  s.server.close()
  over.server.close()
})

test('067 R14, R15, S8: la petición de compactación que llega al servidor lleva entero un resultado de 5000 caracteres', async () => {
  const s = await astra([[item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const result = 'a'.repeat(2500) + 'DECISION: keep the retry' + 'b'.repeat(2500)
  const messages = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 't1', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 't1', text: result, isError: false }] },
  ]
  await m.handlers['session.compact'](m.$, { trigger: 'manual', messages }, plainNext())
  s.server.close()
  const post = s.posts()[0]
  assert.equal(post.url, '/v1/responses')
  const body = JSON.parse(post.body)
  assert.equal(body.input.length, 1)
  assert.ok(body.input[0].content[0].text.includes(result))
  assert.equal(body.input[0].content[0].text.includes('[truncated]'), false)
  assert.equal(JSON.stringify(body.input).includes('encrypted_content'), false)
  assert.equal(body.instructions.includes('SYS A'), false)
})

test('067 R13, R22: con Astra, un exceso real y un fallo activan el freno sin bucle ni pérdida de historial', async () => {
  for (const status of [400, 500]) {
    const s = await serve((req, res) => {
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: MODEL, owned_by: 'aether-router', context_length: 872000 }] })); return }
      if (s.mode === 'compact') { res.writeHead(status); res.end(status === 400 ? '{"error":{"message":"prompt is too long"}}' : 'boom'); return }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(rsse([item(0, FINAL), completed({ input_tokens: 1000, output_tokens: 1, input_tokens_details: { cached_tokens: 0 } })]))
    })
    const m = await mount(astraEnv(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    s.mode = 'compact'
    const first = await m.handlers['session.compact'](m.$, { trigger: 'manual', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
    assert.equal('messages' in first, false, String(status))
    assert.equal(s.seen.filter((r) => r.method === 'POST' && r.url === '/v1/responses').length, 1)
    const before = s.seen.length
    const again = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
    s.server.close()
    assert.equal(again.skip, first.skip, String(status))
    assert.equal(s.seen.length, before, 'el freno no repite la petición')
  }
})

test('067 R13, S7: con Astra, un uso viejo (historial más corto que el de la medición) no hace skip por margen', async () => {
  const SUMMARY = { type: 'message', id: 'msg_s', role: 'assistant', phase: 'final_answer', content: [{ type: 'output_text', text: 'Session continues from an earlier summarized conversation.' }] }
  const s = await astra([[item(0, FINAL), completed({ input_tokens: 201617, output_tokens: 1, input_tokens_details: { cached_tokens: 0 } })], [item(0, SUMMARY), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER, ASSISTANT_1, RESULTS_1])
  await step(m)
  const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: [{ role: 'user', text: 'hi', toolUses: [] }] }, plainNext())
  s.server.close()
  assert.ok(res.messages, 'la medición viene de 3 mensajes y la petición trae 1: no hay margen probado')
  assert.equal(s.posts().length, 2)
})
```

Y, en `tests/aether-ext-astra.test.js`, el mismo caso en Responses:

```js
test('067 R12, S6: con Astra y resultados de herramienta, el conteo en forma de sesión no vuelve vieja la medición', async () => {
  const s = await astra([[item(0, FINAL), completed({ input_tokens: 201617, output_tokens: 1, input_tokens_details: { cached_tokens: 0 } })]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  // Forma de sesión real: 3 filas (resultado en la fila de usuario); la forma API trae una fila de contexto más.
  const SESSION_ROUND = [
    { role: 'user', text: 'go', toolUses: [] },
    { role: 'assistant', text: '', toolUses: [{ tool_use_id: 'call_A', tool: 'Bash', input: { command: 'ls' } }] },
    { role: 'user', text: '', toolResults: [{ tool_use_id: 'call_A', text: 'a.txt', isError: false }] },
  ]
  m.$.session.messages = async (o) => (o && o.as === 'api' ? [{ role: 'user', content: 'ctx' }, USER, ASSISTANT_1, RESULTS_1] : SESSION_ROUND)
  await step(m)
  const before = s.posts().length
  const res = await m.handlers['session.compact'](m.$, { trigger: 'auto', messages: SESSION_ROUND }, plainNext())
  s.server.close()
  assert.match(res.skip, /^aether-ext: not compacting yet \(201617 of 217600 tokens measured/)
  assert.equal(s.posts().length, before)
})
```


**Acceptance:**

- Con la cifra prudente de 272000 y 80 %, 201617 y 215617 no resumen con `auto`; 217600 sí; `manual` y `plugin` no pasan por la regla.
- Con historia de herramientas (resultados en filas de usuario, 4 mensajes de la API y 3 de sesión en las pruebas) la medición baja sigue sin resumir con `auto`: `usageCount` se cuenta en forma de sesión.
- El pin `32k` de alpha-1 (`tests/aether-ext-module.test.js:412-435`) sigue en verde, y `:461-466` (aviso de `/compact` al cambiar de modelo, que se calcula antes de poner `lastTokens` a 0) también.
- El caso `auto` de `:852-854` sigue en verde sin cambios.
- En Responses, un exceso real, un fallo y un uso viejo se prueban con servidor simulado igual que en Messages (R22).
- La rama de exceso real y de fallo (`:890-948`, `:972-991`) sigue en verde sin bucle.
- `node --test tests/aether-ext-*.test.js` y `npm run test:mod` en verde.

### Task 10: Normalizar los vacíos de herramienta al ceder

**Aether:**
- Area: ext-module
- Owns: `plugins/aether-ext/hooks/register.mjs`, `tests/aether-ext-module.test.js`, `plugins/aether-ext/hooks/register.test.ts`, `tests/aether-ext-astra.test.js`
- Depends on: Task 1 — usa `normalizeToolInput`
- Depends on: Task 9 — misma superficie del módulo, ya con sus pruebas
- Serves: R8, R9, R10, R20, R22

**Interfaces:**

En `plugins/aether-ext/hooks/register.mjs`, importar `normalizeToolInput` de `./tool-input.mjs` (no de `schemas.mjs`). En `turn.step`, antes de ceder los eventos retenidos de herramienta (`held`):

- Agrupa los eventos `input` por `index`, une sus `json` en orden, los analiza y aplica `normalizeToolInput(nombre, entrada)` con el `name` del evento `tool` del mismo `index`. Solo si algo cambió, cede un único `{ kind: 'input', index, json: JSON.stringify(normalizada) }` en lugar de los trozos de ese índice, en el mismo orden relativo (el evento `tool` primero). Si el JSON no se analiza o no cambió, cede los eventos originales sin tocarlos.
- La continuidad ya compara las llamadas tras la misma normalización que recibe el host (tarea 5, que importa `./tool-input.mjs`); esta tarea no toca `continuity.mjs`. Aquí solo se prueba de extremo a extremo (cuarta prueba de abajo) que, tras ceder una entrada con `isolation: ''` limpiada, la segunda petición sigue llevando los elementos opacos originales con sus argumentos tal como el modelo los escribió. Validar con `claude plugin test plugins/aether-ext` la carga del módulo y su grafo de importaciones, sin invocar herramientas reales.
- Aplica `normalizeToolInput` también a cada `toolUses[i].input` del resultado que devuelve (con el nombre de `toolUses[i].name`).
- Es el mismo código para Messages y Responses. No toca nombres que empiecen por `mcp__` (lo asegura `normalizeToolInput`).

**Tests (write first):**

La primera, la tercera y la cuarta prueba van en `tests/aether-ext-astra.test.js` (Responses; `USER`, `inputOf` y `setHistory` son los de la tarea 8) y la segunda en `tests/aether-ext-module.test.js` (Messages, con sus `serve`, `sse`, `active` y `step`), con un servidor que responde una llamada de herramienta por flujo (en Messages, con un `content_block_start` de `tool_use` y dos `input_json_delta` partidos; en Responses, con un `function_call`):

```js
const BAD_AGENT = '{"description":"d","prompt":"p","isolation":""}'
const BAD_BASH = '{"command":"ls","description":"","timeout":0,"run_in_background":false}'
const KEEP_EDIT = '{"file_path":"f","old_string":"a","new_string":"","replace_all":false}'
const MCP_ARGS = '{"query":"","limit":0,"flag":false}'

test('067 R9, S4, S5: en Responses los vacíos de Agent, Read y Bash no llegan, y los con significado, MCP y otras claves sí', async () => {
  const cases = [
    ['Agent', BAD_AGENT, { description: 'd', prompt: 'p' }],
    ['Read', '{"file_path":"/a","pages":""}', { file_path: '/a' }],
    ['Bash', BAD_BASH, { command: 'ls', timeout: 0, run_in_background: false }],
    ['Edit', KEEP_EDIT, { file_path: 'f', old_string: 'a', new_string: '', replace_all: false }],
    ['mcp__a__b', MCP_ARGS, { query: '', limit: 0, flag: false }],
  ]
  for (const [name, args, expected] of cases) {
    const call = { type: 'function_call', id: 'fc', call_id: 'c1', name, arguments: args }
    const s = await astra([[item(0, call), completed()]])
    const m = await mount(astraEnv(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    const { chunks, result } = await step(m)
    s.server.close()
    assert.deepEqual(result.toolUses[0].input, expected, name)
    const json = chunks.filter((c) => c.kind === 'input').map((c) => c.json).join('')
    assert.deepEqual(JSON.parse(json), expected, name)
  }
})

test('067 R9, R22: lo mismo en Messages, con la entrada en trozos', async () => {
  const toolStream = (name, json) => sse([
    ['message_start', { message: { usage: { input_tokens: 10 } } }],
    ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name } }],
    ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(0, 12) } }],
    ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: json.slice(12) } }],
    ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }],
  ])
  for (const [name, args, expected] of [['Agent', BAD_AGENT, { description: 'd', prompt: 'p' }], ['Bash', BAD_BASH, { command: 'ls', timeout: 0, run_in_background: false }], ['mcp__a__b', MCP_ARGS, { query: '', limit: 0, flag: false }]]) {
    const s = await serve((req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(toolStream(name, args)) })
    const m = await mount(active(s))
    await m.handlers['session.start'](m.$, {}, plainNext())
    const { chunks, result } = await step(m)
    s.server.close()
    assert.deepEqual(result.toolUses[0].input, expected, name)
    assert.deepEqual(JSON.parse(chunks.filter((c) => c.kind === 'input').map((c) => c.json).join('')), expected, name)
    assert.equal(chunks.filter((c) => c.kind === 'input').length, name.startsWith('mcp__') ? 2 : 1, 'un input normalizado, los trozos originales si no cambió')
  }
})

test('067 R9: argumentos que no son JSON siguen dando el error de hoy y ninguna llamada', async () => {
  const call = { type: 'function_call', id: 'fc', call_id: 'c1', name: 'Bash', arguments: '{"command":"ls","timeout":' }
  const s = await astra([[item(0, call), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks, result } = await step(m)
  s.server.close()
  assert.equal(result.toolUses.length, 0)
  assert.equal(chunks.some((c) => c.kind === 'tool' || c.kind === 'input'), false)
  assert.equal(chunks.filter((c) => c.kind === 'text').length, 1)
})

test('067 R1, R9: tras limpiar isolation vacío, la segunda petición sigue llevando los elementos originales y sus argumentos tal como el modelo los escribió', async () => {
  const AGENT_CALL = { type: 'function_call', id: 'fc_9', call_id: 'call_G', name: 'Agent', arguments: BAD_AGENT }
  const s = await astra([[item(0, REASONING), item(1, AGENT_CALL), completed()], [item(0, FINAL), completed()]])
  const m = await mount(astraEnv(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  setHistory(m, [USER])
  const first = await step(m)
  assert.deepEqual(first.result.toolUses[0].input, { description: 'd', prompt: 'p' })
  // El host guarda la llamada con la entrada limpia que cedimos.
  setHistory(m, [
    USER,
    { role: 'assistant', content: [{ type: 'tool_use', id: 'call_G', name: 'Agent', input: first.result.toolUses[0].input }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call_G', content: 'done' }] },
  ])
  await step(m, { ...STEP, index: 1 })
  s.server.close()
  const second = inputOf(s.posts()[1])
  assert.deepEqual(second.slice(1, 3), [REASONING, AGENT_CALL])
  assert.equal(second[2].arguments, BAD_AGENT)
  assert.deepEqual(second[3], { type: 'function_call_output', call_id: 'call_G', output: 'done' })
})
```

**Acceptance:**

- Un `Agent` con `isolation` vacío, un `Read` con `pages` vacío y un `Bash` con sus argumentos vacíos llegan sin esas claves, en `turn.step` y en `result.toolUses`; un `Edit` con `new_string: ''` y `replace_all: false`, y cualquier `mcp__*` con vacíos o ceros, llegan sin cambios.
- Tras ceder un `Agent` sin su `isolation` vacío, la segunda petición de Responses sigue llevando los elementos opacos originales, con los argumentos tal como el modelo los escribió.
- `tests/aether-ext-mcp.test.js` y las pruebas de `tests/aether-ext-module.test.js` que fijan los eventos de herramienta siguen en verde.
- `npm run test:mod` en verde.

### Task 11: Documentación y registro de los módulos nuevos

**Aether:**
- Area: ext-docs
- Owns: `docs/guide/aether-ext.md`, `docs/reference/components.md`, `tests/aether-ext-docs.test.js`, `tests/aether-ext-plugin.test.js`, `tests/components-docs.test.js`, `tests/docs-facts.test.js`
- Depends on: Task 3 — documenta y registra `hooks/responses.mjs`
- Depends on: Task 5 — documenta y registra `hooks/continuity.mjs`
- Depends on: Task 10 — la guía describe el comportamiento final del módulo
- Serves: R11, R21

**Interfaces:**

- `docs/guide/aether-ext.md` describe, en prosa y sin la palabra del servicio dentro de un código `aether-<nombre>` (`tests/docs-facts.test.js` rechaza un `` `aether-<name>` `` que no sea un archivo de `plugins/aether/bin/`): el destino compatible y cuándo se usa Responses (modelo `gpt-6.3-astra`, URL que termina en `/messages`, fila de `/v1/models` con el dueño del servicio); la continuidad y que el estado opaco queda solo en la memoria del proceso; las tres cifras de contexto (872000 anunciado, 272000 del catálogo, ventana efectiva sin comprobar) y la regla de `AETH_EXT_CTX`; el umbral `floor(ctx × compactPct / 100)` y que `auto` no resume por debajo; el presupuesto de compactación (la mitad de la ventana en tokens, a 3 caracteres por token), la marca `[aether-ext reduced: N chars omitted]` y los 6 pares protegidos; los adjuntos y sus avisos; la línea de credenciales (`x-api-key` en Messages, `Authorization: Bearer` en Responses y en la lista de modelos). Sigue conteniendo `200000`, `16384`, `80` y `authorization: Bearer`.
- `docs/reference/components.md`: la fila de `hooks/protocol.mjs` y `hooks/schemas.mjs` se complementa y se añaden `hooks/responses.mjs` (la petición, el historial y el decodificador de Responses) y `hooks/continuity.mjs` (el estado opaco por sesión), sin la palabra del servicio en el texto del plugin.
- `tests/aether-ext-plugin.test.js`: la lista de piezas de `R1: the plugin ships the pieces the plan lists` añade `hooks/responses.mjs`, `hooks/tool-input.mjs` y `hooks/continuity.mjs`. Documentar también `hooks/tool-input.mjs` en la tabla de componentes.

**Tests (write first):**

```js
// tests/aether-ext-docs.test.js
test('067 R11, R21: la guía distingue las tres cifras de contexto y describe lo nuevo', () => {
  const guide = read('docs', 'guide', 'aether-ext.md')
  for (const needle of ['872000', '272000', 'effective window', 'AETH_EXT_CTX', 'Authorization: Bearer', 'x-api-key', '[aether-ext reduced: N chars omitted]', 'gpt-6.3-astra', 'opaque', '200000', '16384', '80']) {
    assert.ok(guide.includes(needle), needle)
  }
  assert.match(guide, /memory of the (plugin )?process|process memory/i)
})

// tests/components-docs.test.js
test('067 R21: components.md nombra los módulos nuevos de plugins/aether-ext y existen', () => {
  const components = read('docs', 'reference', 'components.md')
  for (const file of ['hooks/responses.mjs', 'hooks/continuity.mjs']) {
    assert.ok(components.includes(`\`${file}\``), file)
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'plugins', 'aether-ext', file)), file)
  }
})

// tests/aether-ext-plugin.test.js: la lista de piezas añade 'hooks/responses.mjs' y 'hooks/continuity.mjs'.
```

(La prueba de la guía usa los mismos `read` y estilo del archivo existente; `tests/aether-ext-docs.test.js:12-35` y `:77-92` siguen en pie.)

**Acceptance:**

- `tests/docs-facts.test.js`, `tests/aether-ext-docs.test.js`, `tests/components-docs.test.js` y `tests/aether-ext-plugin.test.js` en verde (la guía enlazada desde `docs/index.md`, con su front matter intacto, sin enlaces rotos).
- Ningún archivo bajo `plugins/aether-ext/` salvo `hooks/responses.mjs` contiene la palabra del servicio.

### Task 12: Cifras de contexto en el lanzador y en la habilidad de configuración

**Aether:**
- Area: ext-launcher
- Owns: `plugins/aether-ext/launcher/aeth-ext`, `plugins/aether-ext/skills/setup/SKILL.md`, `tests/aether-ext-launcher.test.js`, `tests/aether-ext-setup.test.js`
- Depends on: Task 9 — las tres cifras de contexto y la regla de `AETH_EXT_CTX` que describe ya existen en el módulo
- Depends on: Task 11 — `tests/aether-ext-docs.test.js`, que la tarea 11 posee, también lee `skills/setup/SKILL.md`
- Serves: R11

**Interfaces:**

- `plugins/aether-ext/launcher/aeth-ext` (solo comentarios de ayuda) y `plugins/aether-ext/skills/setup/SKILL.md` (la línea de `AETH_EXT_CTX`): las tres cifras de contexto (872000 anunciado, 272000 del catálogo, ventana efectiva sin comprobar) y que `AETH_EXT_CTX`, si se fija, tiene prioridad. Siguen nombrando `200000`. Ningún archivo del plugin nombra el servicio.
- `tests/aether-ext-setup.test.js` y `tests/aether-ext-launcher.test.js`: el pin de `AETH_EXT_CTX` (`tests/aether-ext-setup.test.js:168` y la ayuda del lanzador) se actualiza para nombrar el 272000 de Astra sin quitar el 200000.

**Tests (write first):**

El lanzador no imprime una ayuda: su ayuda son los comentarios del encabezado, y `tests/aether-ext-launcher.test.js` lee el archivo. La línea de `AETH_EXT_CTX` de `SKILL.md` debe quedar en una sola línea, y el comentario del lanzador que nombra `AETH_EXT_CTX` debe contener las dos cifras en las 3 líneas que siguen a su nombre. Añadir, sin tocar las pruebas existentes (`:168` de `tests/aether-ext-setup.test.js` sigue con su aserción de que el nombre aparece):

En `tests/aether-ext-setup.test.js`:

```js
test('067 R11: la línea de AETH_EXT_CTX de la habilidad nombra el 272000 de Astra sin quitar el 200000', () => {
  const skill = fs.readFileSync(path.join(PLUGIN, 'skills', 'setup', 'SKILL.md'), 'utf8')
  const line = skill.split('\n').find((l) => l.includes('`AETH_EXT_CTX`'))
  assert.ok(line, 'la línea existe')
  assert.ok(line.includes('272000'), line)
  assert.ok(line.includes('200000'), line)
})
```

En `tests/aether-ext-launcher.test.js`:

```js
test('067 R11: la ayuda del lanzador (sus comentarios) nombra el 272000 de Astra junto al 200000 y no nombra el servicio', () => {
  const text = fs.readFileSync(LAUNCHER, 'utf8')
  const lines = text.split('\n')
  const at = lines.findIndex((l) => l.startsWith('#') && l.includes('AETH_EXT_CTX'))
  assert.ok(at >= 0, 'el comentario existe')
  const help = lines.slice(at, at + 4).join('\n')
  assert.match(help, /272000/)
  assert.match(help, /200000/)
  assert.doesNotMatch(text, /router/i)
})
```

**Acceptance:**

- `tests/aether-ext-launcher.test.js` y `tests/aether-ext-setup.test.js` en verde.
- Ningún archivo bajo `plugins/aether-ext/` salvo `hooks/responses.mjs` contiene la palabra del servicio.
- `npm test`, `npm run test:mod` y `npm run check` en verde.
