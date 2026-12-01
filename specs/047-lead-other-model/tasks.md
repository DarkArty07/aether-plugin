# Tasks 047: el Lead con otro modelo, sin perder los servicios de Anthropic

**Spec:** [spec.md](spec.md)

## Global Constraints

Every task follows these. The plan (`plan.md`) holds the design; this section holds the choices that tasks share so their pieces fit.

- **Where.** The new plugin is `plugins/aether-ext/`. No task changes any file of `plugins/aether/` (R2): reading it is allowed, writing is not. Nothing is written under `specs/` or `.specify/`. The reference copy `specs/047-lead-other-model/reference/bonsai-lead/` may be read to copy and adapt code, but no file of the plugin imports it or names its path (R18); the Lead deletes it at the close, not a task.
- **Code.** Node 22, no dependencies. The plugin's modules are ESM `.mjs`; its bins have no extension and are CommonJS that load `lib/*.mjs` with a dynamic `import()`. The tests of the repository (`tests/aether-ext-*.test.js`) are CommonJS with `node:test` and `node:assert/strict`, and load `.mjs` with `import(pathToFileURL(path).href)`. The engine tests are TypeScript in `plugins/aether-ext/hooks/*.test.ts`.
- **Words.** Messages, the skill and the guide are in English. No file under `plugins/aether-ext/` contains the word `router` in any case (R18, C4). Do not leave Bonsai-specific code or names in what is copied (GPU, `bonsai-server`, reload, `chat_template_kwargs`, `reasoning_effort`, `fixModelLine`, retries, thinking replay, activity marks, `steps.jsonl`).
- **No HTTP shortcuts.** No source file of `plugins/` may contain the text `fetch` followed by `(`, `globalThis.fetch` or `http.get(` / `https.get(` (`tests/aa-single-reader.test.js` scans for them, even in comments). Use `http.request` and `https.request`.
- **Names.** Plugin `aether-ext`, version `0.1.0`; terminal command `aeth-ext`; command inside the session `/aeth-ext on|off|status`; setup command `/aether-ext:setup` (bin `aeth-ext-setup`). Variables: `AETH_EXT_URL`, `AETH_EXT_MODEL` (both required), `AETH_EXT_KEY` (optional), `AETH_EXT_CTX` (default 200000), `AETH_EXT_MAX_TOKENS` (default 16384), `AETH_EXT_COMPACT_PCT` (default 80), and the mark `AETH_EXT_SESSION=1` that only the launcher sets. A value that is not a positive number falls back to its default.
- **The child's contract (stdin and NDJSON).** `hooks/stream.mjs` reads one JSON object from its standard input: `{ url, model, key?, maxTokens, system, messages, tools, pluginRoot, configDir }`, where each tool is `{ name, description, mcp }`. It writes one JSON object per line to standard output, with these `kind`s: `text` `{ index, text }`, `tool` `{ index, id, name }`, `input` `{ index, json }`, then on success `stop` `{ stopReason, usage }` and `final` `{ answer, toolUses, stopReason, usage }`, where `toolUses` is `[{ name, input }]` and `usage` is `{ input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens }`. On any failure it writes exactly one `error` `{ message, contextExceeded? }`, never `stop` or `final`, and exits with code 1. On success it exits 0. It writes no file and keeps no log.
- **Secrets.** The endpoint's key is sent only in `x-api-key`, only when there is a key, and no Anthropic credential (`ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`) is ever put in a request. The key never appears in a status line, a log line, a command answer, an error text, an argument vector or a file. Error texts name the endpoint by `host` only, never by path or query.
- **Dormancy.** The module decides once, with a memoized promise, whether the session is its own: `AETH_EXT_SESSION` is `1` and `AETH_EXT_URL` and `AETH_EXT_MODEL` are not empty. Otherwise every handler only passes through `next`, writes nothing, spawns nothing and registers nothing.
- **Tests.** Everything is checked with a local fake server and a fake `$`; there is no real network and no spend (R21). When a task changes a pinned string, it also changes the existing tests that pin it, which are in its Owns.
- **Docs facts.** `tests/docs-facts.test.js`, `tests/docs-claims.test.js` and the other documentation tests run in `npm test`; a page or a code span they reject is fixed in the page, not by loosening the test.

## Aether Execution
- Test command: `npm test`
- Max agents: 200

## Checklist

- [ ] T001 [P] [US7] Register the plugin: manifest, marketplace entry, `package.json` scripts and `.gitignore` in `plugins/aether-ext/.claude-plugin/plugin.json` → Task 1
- [ ] T002 [P] [US2] Write the protocol module: SSE decoder, tool selection, message cleaning, `redact` in `plugins/aether-ext/hooks/protocol.mjs` → Task 2
- [ ] T003 [P] [US2] Write the tool-schema reader in `plugins/aether-ext/hooks/schemas.mjs` → Task 3
- [ ] T004 [P] [US8] Write the launcher `aeth-ext` in `plugins/aether-ext/launcher/aeth-ext` → Task 4
- [ ] T005 [P] [US1] Write the setup bin, its library and the skill in `plugins/aether-ext/bin/aeth-ext-setup` → Task 5
- [ ] T006 [US5] Write the child that makes the request in `plugins/aether-ext/hooks/stream.mjs` → Task 6
- [ ] T007 [US1] Write the hooks module and its `hooks.json` in `plugins/aether-ext/hooks/register.mjs` → Task 7
- [ ] T008 [US10] Write the engine tests, in both plugin orders, in `plugins/aether-ext/hooks/register.test.ts` → Task 8
- [ ] T009 [US1] Write the guide page, decision A138 and the range pins in `docs/guide/aether-ext.md` → Task 9
- [ ] T010 [US7] Write the guard test of the plugin's tree in `tests/aether-ext-plugin.test.js` → Task 10

### Task 1: Register the plugin in the marketplace

**Aether:**
- Area: packaging
- Owns: `plugins/aether-ext/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `package.json`, `tests/manifest.test.js`, `.gitignore`
- Depends on: none
- Serves: R1, R2

**Interfaces:**

`plugins/aether-ext/.claude-plugin/plugin.json`: `name: "aether-ext"`, `version: "0.1.0"`, a `description` of one or two sentences (what it does, no word `router`), `author: { "name": "DarkArty07" }`, `license: "MIT"`, `repository` and `homepage` as in `plugins/aether/.claude-plugin/plugin.json`. No `userConfig`, no `dependencies`.

`.claude-plugin/marketplace.json`: the `aether` entry stays exactly as it is; a second entry follows it:

```json
{
  "name": "aether-ext",
  "source": "./plugins/aether-ext",
  "description": "The Lead's main thread answered by another model over the Anthropic messages protocol, with Remote Control, WebSearch and the rest of the account kept. Set it up with /aether-ext:setup, then start it with aeth-ext."
}
```

(That text goes on one line.) It must not contain `Lead on Sonnet` (`tests/launcher.test.js` reads the whole file).

`package.json`: the `description` becomes `Aether Plugin for Claude Code: development scripts. The plugins are plugins/aether and plugins/aether-ext, and neither has dependencies.` and the scripts are:

```json
"test:mod": "claude plugin test plugins/aether && claude plugin test plugins/aether-ext",
"validate": "claude plugin validate plugins/aether --strict && claude plugin validate plugins/aether-ext --strict && claude plugin validate . --strict",
"check": "npm test --silent && npm run --silent test:mod && npm run --silent validate"
```

`.gitignore`: add, after the lines for `plugins/aether/`, a comment line and the two lines `plugins/aether-ext/.claude-plugin/types/` and `plugins/aether-ext/tsconfig.json`.

**Tests (write first):**

In `tests/manifest.test.js`, replace the first test (the marketplace) and the last test (`validate`), and add two:

```js
const EXT_DESCRIPTION =
  "The Lead's main thread answered by another model over the Anthropic messages protocol, with Remote Control, WebSearch and the rest of the account kept. Set it up with /aether-ext:setup, then start it with aeth-ext."

test('the repository is a marketplace that lists the aether plugin and the aether-ext plugin', () => {
  assert.deepEqual(json(ROOT, '.claude-plugin', 'marketplace.json'), {
    name: 'aether-plugin',
    owner: { name: 'DarkArty07' },
    description: 'Aether Plugin: an opt-in Aether mode for Claude Code, built for RADAR: a Lead, a Writer, a Judge and a supervised swarm.',
    plugins: [
      {
        name: 'aether',
        source: './plugins/aether',
        description:
          "Aether mode: the Lead as the owner's right hand, starting on Sonnet and working along three paths (itself, delegate tasks on models it chooses, or the swarm), a Judge on Opus, and a parallel swarm that implements approved plans. Set it up with /aether:setup after installing, then start it with aeth, or with claude --agent aether:lead --effort xhigh.",
      },
      { name: 'aether-ext', source: './plugins/aether-ext', description: EXT_DESCRIPTION },
    ],
  })
})

test('the aether-ext manifest has a version, no dependencies and no options', () => {
  const manifest = json(ROOT, 'plugins', 'aether-ext', '.claude-plugin', 'plugin.json')
  assert.equal(manifest.name, 'aether-ext')
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/)
  assert.equal(manifest.version, '0.1.0')
  assert.equal(manifest.dependencies, undefined)
  assert.equal(manifest.userConfig, undefined)
  assert.equal(manifest.license, 'MIT')
  assert.ok(manifest.description.length > 20)
  assert.doesNotMatch(JSON.stringify(manifest), /router/i)
})

test('validate and test:mod cover both plugins and the marketplace', () => {
  const pkg = json(ROOT, 'package.json')
  assert.match(pkg.description, /plugins\/aether\b.*plugins\/aether-ext/)
  assert.doesNotMatch(pkg.description, /plugin itself/)
  const scripts = pkg.scripts
  assert.equal(scripts.validate, 'claude plugin validate plugins/aether --strict && claude plugin validate plugins/aether-ext --strict && claude plugin validate . --strict')
  assert.equal(scripts['test:mod'], 'claude plugin test plugins/aether && claude plugin test plugins/aether-ext')
  assert.equal(scripts.check, 'npm test --silent && npm run --silent test:mod && npm run --silent validate')
})

test('the types and tsconfig that Claude Code generates for aether-ext are ignored by git', () => {
  const lines = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n')
  assert.ok(lines.includes('plugins/aether-ext/.claude-plugin/types/'))
  assert.ok(lines.includes('plugins/aether-ext/tsconfig.json'))
})
```

**Acceptance:**
- `node --test tests/manifest.test.js` and `node --test tests/launcher.test.js` pass; no other file of `plugins/aether/` changed.
- `npm run validate` passes if the `claude` CLI is available (the module `hooks.json` does not exist yet and is written by Task 7: the manifest alone must validate).
- The marketplace `description` and the whole `aether` entry are still pinned, now by the deepEqual of the whole file with the second entry added; every other test that reads the marketplace is unchanged.
- `package.json`'s `description` names both plugins.

### Task 2: The protocol module

**Aether:**
- Area: protocol
- Owns: `plugins/aether-ext/hooks/protocol.mjs`, `tests/aether-ext-protocol.test.js`
- Depends on: none
- Serves: R11, R12, R13, R14, R21

**Interfaces:**

Copy and adapt `specs/047-lead-other-model/reference/bonsai-lead/hooks/protocol.mjs` into `plugins/aether-ext/hooks/protocol.mjs`, with these exports and nothing else:

```text
export function createSseDecoder(onEmit)        // { feed(chunk: string): void, finish(): null | { error: string } | { answer, toolUses, stopReason, usage } }
export function selectTools(tools, messages)    // tools without `mcp: true`, plus the MCP tools that a tool_result of `messages` loaded with a tool_reference
export function loadedToolNames(messages)       // Set of tool names loaded by tool_reference blocks
export function sanitizeMessages(messages)      // messages the endpoint can take
export function isContextExceeded(status, text) // boolean
export function redact(text, secret)            // string
```

Rules:
- `createSseDecoder(onEmit)` calls `onEmit` with `{ kind: 'text', index, text }`, `{ kind: 'tool', index, id, name }`, `{ kind: 'input', index, json }` as the stream arrives, and `{ kind: 'stop', stopReason, usage }` once, from `finish()` on success. `usage` is `{ input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens }` from `message_start` and `message_delta`. A `tool_use` without an `id` gets a unique id that starts with `toolu_`; a server id is kept. Blocks of type `thinking` are ignored: no event, no field in the result. Lines may arrive split anywhere; `\r\n` is accepted.
- `finish()` returns `{ error }` (and emits no `stop`) when: the server sent an `error` event (the error is its message); no `message_delta` gave a `stop_reason`; the JSON of a `tool_use` block does not parse (an empty input is `{}` and is valid); or no event was recognized at all (error text: `the endpoint did not answer with a Messages stream`). On success `finish()` returns `{ answer, toolUses: [{ name, input }], stopReason, usage }`, where `answer` joins the text blocks in order. A second `finish()` returns `null`.
- `sanitizeMessages` keeps `text`, `tool_use` (`id`, `name`, `input`) and `tool_result` (`tool_use_id`, `content`, `is_error` only when true) blocks; string content stays a string; it drops `thinking` blocks; an `image` becomes a text block `[Image omitted: this model does not receive images. Ask for a description in text or delegate reading it to an agent that can see it.]`; a `document`, `[Document omitted: this model does not receive attached files. Ask for the content as text or delegate reading it.]`; inside a `tool_result`, a `tool_reference` block becomes `Tool loaded: <tool_name>` text, an image or document the same placeholders, and any other block `[Block <type> omitted]`; a message left with no block gets `[{ type: 'text', text: '' }]`. Text is never rewritten (the system's line that names the Claude model stays as it is).
- `redact(text, secret)` replaces every occurrence of `secret` with `***`; with an empty or non-string `secret` it returns `String(text)` unchanged.
- `isContextExceeded(status, text)` is the reference's.

**Tests (write first):**

`tests/aether-ext-protocol.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'protocol.mjs')).href)
const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
const START = ev('message_start', { message: { usage: { input_tokens: 100, cache_read_input_tokens: 20, cache_creation_input_tokens: 5 } } })
const TOOL_STREAM = [
  START,
  ev('content_block_start', { index: 0, content_block: { type: 'text' } }),
  ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hel' } }),
  ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'lo' } }),
  ev('content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Bash' } }),
  ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":' } }),
  ev('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '"ls"}' } }),
  ev('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 7 } }),
  ev('message_stop', {}),
]

async function decode(chunks) {
  const { createSseDecoder } = await load()
  const emitted = []
  const decoder = createSseDecoder((m) => emitted.push(m))
  for (const chunk of chunks) decoder.feed(chunk)
  return { emitted, result: decoder.finish() }
}

test('a text block and a tool_use block become text, tool, input and stop events and a result', async () => {
  const { emitted, result } = await decode(TOOL_STREAM)
  assert.deepEqual(emitted.map((m) => m.kind), ['text', 'text', 'tool', 'input', 'input', 'stop'])
  assert.deepEqual(emitted[2], { kind: 'tool', index: 1, id: 'toolu_1', name: 'Bash' })
  assert.deepEqual(result, {
    answer: 'Hello',
    toolUses: [{ name: 'Bash', input: { command: 'ls' } }],
    stopReason: 'tool_use',
    usage: { input_tokens: 100, output_tokens: 7, cache_read_input_tokens: 20, cache_creation_input_tokens: 5 },
  })
  assert.deepEqual(emitted[5], { kind: 'stop', stopReason: 'tool_use', usage: result.usage })
})

test('the stream may be cut anywhere, and CRLF is accepted', async () => {
  const text = TOOL_STREAM.join('').replace(/\n/g, '\r\n')
  const slices = text.match(/[\s\S]{1,5}/g)
  const { result } = await decode(slices)
  assert.equal(result.answer, 'Hello')
  assert.deepEqual(result.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
})

test('thinking blocks are ignored: no event, no field', async () => {
  const { emitted, result } = await decode([
    START,
    ev('content_block_start', { index: 0, content_block: { type: 'thinking' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'thinking_delta', thinking: 'secret thought' } }),
    ev('content_block_delta', { index: 0, delta: { type: 'signature_delta', signature: 'sig' } }),
    ev('content_block_start', { index: 1, content_block: { type: 'text' } }),
    ev('content_block_delta', { index: 1, delta: { type: 'text_delta', text: 'ok' } }),
    ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } }),
  ])
  assert.deepEqual(emitted.map((m) => m.kind), ['text', 'stop'])
  assert.equal('thinking' in result, false)
  assert.equal(result.answer, 'ok')
  assert.equal(result.stopReason, 'end_turn')
})

test('a tool_use with no id gets a unique toolu_ id, and a server id is kept', async () => {
  const { emitted, result } = await decode([
    START,
    ev('content_block_start', { index: 0, content_block: { type: 'tool_use', name: 'Read' } }),
    ev('content_block_start', { index: 1, content_block: { type: 'tool_use', name: 'Read' } }),
    ev('content_block_start', { index: 2, content_block: { type: 'tool_use', id: 'srv_7', name: 'Read' } }),
    ev('message_delta', { delta: { stop_reason: 'tool_use' } }),
  ])
  const ids = emitted.filter((m) => m.kind === 'tool').map((m) => m.id)
  assert.match(ids[0], /^toolu_/)
  assert.match(ids[1], /^toolu_/)
  assert.notEqual(ids[0], ids[1])
  assert.equal(ids[2], 'srv_7')
  assert.deepEqual(result.toolUses.map((t) => t.input), [{}, {}, {}])
})

test('finish() returns an error, and emits no stop, for a stream that is not whole', async () => {
  const cases = {
    'an error event': [START, ev('error', { error: { message: 'overloaded' } })],
    'no stop_reason': [START, ev('content_block_start', { index: 0, content_block: { type: 'text' } }), ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'half' } })],
    'a tool call cut in the middle': [
      START,
      ev('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 't', name: 'Bash' } }),
      ev('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":' } }),
      ev('message_delta', { delta: { stop_reason: 'tool_use' } }),
    ],
    'no event at all': ['hello world\n'],
    'nothing': [],
  }
  for (const [name, chunks] of Object.entries(cases)) {
    const { emitted, result } = await decode(chunks)
    assert.equal(typeof result.error, 'string', name)
    assert.equal(emitted.some((m) => m.kind === 'stop'), false, name)
    assert.equal(result.toolUses, undefined, name)
  }
  assert.equal((await decode([START, ev('error', { error: { message: 'overloaded' } })])).result.error, 'overloaded')
  assert.match((await decode(['hello world\n'])).result.error, /did not answer with a Messages stream/)
})

test('selectTools offers MCP tools only after ToolSearch loaded them', async () => {
  const { selectTools, loadedToolNames } = await load()
  const tools = [{ name: 'WebSearch', mcp: false }, { name: 'WebFetch' }, { name: 'mcp__a__one', mcp: true }, { name: 'mcp__a__two', mcp: true }]
  assert.deepEqual(selectTools(tools, []).map((t) => t.name), ['WebSearch', 'WebFetch'])
  const loaded = [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'x', content: [{ type: 'tool_reference', tool_name: 'mcp__a__two' }] }] }]
  assert.deepEqual([...loadedToolNames(loaded)], ['mcp__a__two'])
  assert.deepEqual(selectTools(tools, loaded).map((t) => t.name), ['WebSearch', 'WebFetch', 'mcp__a__two'])
  assert.deepEqual(selectTools(undefined, undefined), [])
})

test('sanitizeMessages keeps text, tool_use and tool_result, drops thinking and replaces media', async () => {
  const { sanitizeMessages } = await load()
  const out = sanitizeMessages([
    { role: 'user', content: 'plain' },
    { role: 'assistant', content: [
      { type: 'thinking', thinking: 'hmm' },
      { type: 'text', text: 'You are powered by the model named Sonnet 5.5.' },
      { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' }, extra: 1 },
    ] },
    { role: 'user', content: [
      { type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: [{ type: 'text', text: 'boom' }, { type: 'image', source: {} }, { type: 'tool_reference', tool_name: 'mcp__a__b' }, { type: 'weird' }] },
      { type: 'image', source: {} },
      { type: 'document', source: {} },
    ] },
    { role: 'assistant', content: [{ type: 'thinking', thinking: 'only thought' }] },
  ])
  assert.equal(out[0].content, 'plain')
  assert.deepEqual(out[1].content, [
    { type: 'text', text: 'You are powered by the model named Sonnet 5.5.' },
    { type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'ls' } },
  ])
  const result = out[2].content[0]
  assert.equal(result.is_error, true)
  assert.equal(result.tool_use_id, 'tu1')
  assert.deepEqual(result.content[0], { type: 'text', text: 'boom' })
  assert.match(result.content[1].text, /Image omitted/)
  assert.equal(result.content[2].text, 'Tool loaded: mcp__a__b')
  assert.equal(result.content[3].text, '[Block weird omitted]')
  assert.match(out[2].content[1].text, /Image omitted/)
  assert.match(out[2].content[2].text, /Document omitted/)
  assert.deepEqual(out[3].content, [{ type: 'text', text: '' }])
  assert.equal('is_error' in sanitizeMessages([{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'a', content: 'ok' }] }])[0].content[0], false)
})

test('isContextExceeded recognizes a context overflow, but not a 503', async () => {
  const { isContextExceeded } = await load()
  assert.equal(isContextExceeded(400, 'request exceeds the available context size'), true)
  assert.equal(isContextExceeded(400, '{"error":{"type":"exceed_context_size_error"}}'), true)
  assert.equal(isContextExceeded(400, 'context length exceeded'), true)
  assert.equal(isContextExceeded(500, 'internal error'), false)
  assert.equal(isContextExceeded(503, 'exceeds the available context'), false)
  assert.equal(isContextExceeded(400, undefined), false)
})

test('redact hides every occurrence of the secret and leaves a text with no secret alone', async () => {
  const { redact } = await load()
  assert.equal(redact('bad key sk-1 and sk-1 again', 'sk-1'), 'bad key *** and *** again')
  assert.equal(redact('nothing here', 'sk-1'), 'nothing here')
  assert.equal(redact('keep', ''), 'keep')
  assert.equal(redact('keep', undefined), 'keep')
  assert.equal(redact(42, 'x'), '42')
})
```

**Acceptance:**
- `node --test tests/aether-ext-protocol.test.js` passes.
- `protocol.mjs` exports exactly the six names above; it imports nothing outside `node:` modules and has no `reasoning`, `bonsai`, `MODEL_LINE` or effort mapping.

### Task 3: The tool-schema reader

**Aether:**
- Area: protocol
- Owns: `plugins/aether-ext/hooks/schemas.mjs`, `tests/aether-ext-schemas.test.js`
- Depends on: none
- Serves: R11, R12, R21

**Interfaces:**

Copy and adapt `specs/047-lead-other-model/reference/bonsai-lead/hooks/schemas.mjs` into `plugins/aether-ext/hooks/schemas.mjs`. Exports: `tsTypeToJsonSchema(raw)`, `parseObjectBody(body)`, `parseInterfaceMap(src, interfaceName)` (unchanged) and:

```text
export function loadToolSchemas(pluginRoot, configDir) // Map<string, JSON Schema>
```

Behavior of `loadToolSchemas`:
1. Built-in tools: read `BuiltinToolInputs` from `<pluginRoot>/.claude-plugin/types/claude-code-tools/index.d.ts`; if that file does not exist, from the same relative path in the newest generated types of any plugin of the cache, `<configDir>/plugins/cache/*/*/*/.claude-plugin/types/claude-code-tools/index.d.ts` (newest by the file's modification time). MCP tools: `McpToolInputs` from `claude-code-mcp/index.d.ts`, with the same two places in the same order.
2. When `pluginRoot` or `configDir` is empty or missing, the place is skipped.
3. `ToolSearch` always has its fixed schema `{ type: 'object', properties: { query: string, max_results: number }, required: ['query'] }` unless the types gave one.
4. It writes nothing to disk (no cache file) and names no path of any machine or of the owner's home (the reference's `~/.local/share/claude-aether/...` candidates and `mcp-schemas.json` cache are removed). A tool with no schema is simply absent from the Map; the caller uses `{ type: 'object', additionalProperties: true }`.

**Tests (write first):**

`tests/aether-ext-schemas.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const FILE = path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'schemas.mjs')
const load = () => import(pathToFileURL(FILE).href)

const TOOLS = `declare module 'claude-code' {
  interface BuiltinToolInputs {
    Bash: {
      /** The command to run */
      command: string
      timeout?: number
      mode?: "plain" | "login"
    }
    Empty: {}
  }
}
`
const MCP = `declare module 'claude-code' {
  interface McpToolInputs {
    "mcp__srv__ask": {
      question: string
      limit?: number
    }
  }
}
`

function types(root, tools, mcp) {
  fs.mkdirSync(path.join(root, '.claude-plugin', 'types', 'claude-code-tools'), { recursive: true })
  fs.writeFileSync(path.join(root, '.claude-plugin', 'types', 'claude-code-tools', 'index.d.ts'), tools)
  if (mcp) {
    fs.mkdirSync(path.join(root, '.claude-plugin', 'types', 'claude-code-mcp'), { recursive: true })
    fs.writeFileSync(path.join(root, '.claude-plugin', 'types', 'claude-code-mcp', 'index.d.ts'), mcp)
  }
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ext-schemas-'))
const files = (dir) => fs.readdirSync(dir, { recursive: true }).sort()

test('the tool types of the plugin itself become JSON Schemas, with required and enums', async () => {
  const { loadToolSchemas } = await load()
  const root = tmp()
  types(root, TOOLS, MCP)
  const schemas = loadToolSchemas(root, '')
  const bash = schemas.get('Bash')
  assert.equal(bash.type, 'object')
  assert.deepEqual(bash.required, ['command'])
  assert.equal(bash.properties.command.type, 'string')
  assert.equal(bash.properties.timeout.type, 'number')
  assert.deepEqual(bash.properties.mode, { type: 'string', enum: ['plain', 'login'] })
  assert.equal(schemas.get('Empty').type, 'object')
  assert.deepEqual(schemas.get('mcp__srv__ask').required, ['question'])
})

test('without its own types the newest generated types of another plugin in the cache are used', async () => {
  const { loadToolSchemas } = await load()
  const config = tmp()
  const old = path.join(config, 'plugins', 'cache', 'mkt', 'other', '1.0.0')
  const fresh = path.join(config, 'plugins', 'cache', 'mkt', 'third', '2.0.0')
  types(old, TOOLS.replace('Bash', 'OldTool'))
  types(fresh, TOOLS.replace('Bash', 'NewTool'))
  const past = new Date(Date.now() - 86400000)
  fs.utimesSync(path.join(old, '.claude-plugin', 'types', 'claude-code-tools', 'index.d.ts'), past, past)
  const schemas = loadToolSchemas(path.join(tmp(), 'no-types'), config)
  assert.ok(schemas.has('NewTool'))
  assert.equal(schemas.has('OldTool'), false)
})

test('with no types anywhere only ToolSearch has a schema', async () => {
  const { loadToolSchemas } = await load()
  const schemas = loadToolSchemas(tmp(), tmp())
  assert.deepEqual([...schemas.keys()], ['ToolSearch'])
  assert.deepEqual(schemas.get('ToolSearch').required, ['query'])
  assert.equal(schemas.get('Bash'), undefined)
  assert.doesNotThrow(() => loadToolSchemas('', ''))
})

test('reading the types writes nothing', async () => {
  const { loadToolSchemas } = await load()
  const root = tmp()
  const config = tmp()
  types(root, TOOLS, MCP)
  const before = [files(root), files(config)]
  loadToolSchemas(root, config)
  assert.deepEqual([files(root), files(config)], before)
})

test('the source names no machine path and no cache file', () => {
  const source = fs.readFileSync(FILE, 'utf8')
  assert.doesNotMatch(source, /\/home\/|claude-aether|mcp-schemas|homedir/)
  assert.doesNotMatch(source, /router/i)
})
```

**Acceptance:**
- `node --test tests/aether-ext-schemas.test.js` passes.
- `schemas.mjs` imports only `node:fs` and `node:path`.

### Task 4: The launcher

**Aether:**
- Area: launcher
- Owns: `plugins/aether-ext/launcher/aeth-ext`, `tests/aether-ext-launcher.test.js`
- Depends on: none
- Serves: R3, R4, R5, R21

**Interfaces:**

`plugins/aether-ext/launcher/aeth-ext`: an executable POSIX `sh` script (mode 0755, `#!/bin/sh`), outside `bin/` so it never reaches the `PATH` of the Bash tool. In this order:
1. If `AETH_EXT_URL` is unset or empty: print `aeth-ext: AETH_EXT_URL is not set. Set it to the endpoint's Messages URL, for example https://host/v1/messages.` to standard error and `exit 2`. Then the same for `AETH_EXT_MODEL`: `aeth-ext: AETH_EXT_MODEL is not set. Set it to the model name the endpoint expects.` Claude Code is not started.
2. Find the launcher of Aether mode with `command -v aeth`, and if there is none, `command -v aether-lead`. If neither exists: `aeth-ext: neither aeth nor aether-lead is on the PATH. Install the aether plugin and run /aether:setup.` on standard error, `exit 1`.
3. `export AETH_EXT_SESSION=1` and `AETHER_IRREVERSIBLE="${AETHER_IRREVERSIBLE:-enforce}"` (exported).
4. `exec "$LAUNCHER" "$@"`.
It sets, unsets and changes no other variable: not `ANTHROPIC_BASE_URL`, not `ANTHROPIC_API_KEY`, not any credential. `AETH_EXT_KEY`, `AETH_EXT_CTX`, `AETH_EXT_MAX_TOKENS` and `AETH_EXT_COMPACT_PCT` pass through as they are. The file has no word `router` and does not name `--plugin-dir` except in its header comment, which says a development tree is passed as an argument: `aeth-ext --plugin-dir <worktree>/plugins/aether-ext`.

**Tests (write first):**

`tests/aether-ext-launcher.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const LAUNCHER = path.join(ROOT, 'plugins', 'aether-ext', 'launcher', 'aeth-ext')
const AETHER_LAUNCHER = path.join(ROOT, 'plugins', 'aether', 'launcher', 'aether-lead')

// A directory with fake commands. Each fake writes its name, its arguments and its environment to LOG.
function sandbox(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-launcher-'))
  const bin = path.join(dir, 'bin')
  fs.mkdirSync(bin)
  const log = path.join(dir, 'log.txt')
  for (const name of names) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n{ echo "CMD:${name}"; for a in "$@"; do echo "ARG:$a"; done; env | sed 's/^/ENV:/'; } > "${log}"\n`, { mode: 0o755 })
  }
  return { dir, bin, log }
}
const run = (sb, env, args = []) =>
  spawnSync('/bin/sh', [LAUNCHER, ...args], { env: { PATH: `${sb.bin}:/usr/bin:/bin`, HOME: sb.dir, ...env }, encoding: 'utf8' })
const logged = (sb) => (fs.existsSync(sb.log) ? fs.readFileSync(sb.log, 'utf8').split('\n') : [])
const GOOD = { AETH_EXT_URL: 'https://ext.test/v1/messages', AETH_EXT_MODEL: 'ext-model' }

test('the launcher file is executable, starts with a shell line and names no router', () => {
  assert.ok(fs.statSync(LAUNCHER).mode & 0o111)
  const text = fs.readFileSync(LAUNCHER, 'utf8')
  assert.ok(text.startsWith('#!/bin/sh\n'))
  assert.doesNotMatch(text, /router/i)
})

test('a missing or empty AETH_EXT_URL stops with exit 2, names the variable and starts nothing', () => {
  for (const env of [{ AETH_EXT_MODEL: 'm' }, { AETH_EXT_URL: '', AETH_EXT_MODEL: 'm' }]) {
    const sb = sandbox(['aeth'])
    const r = run(sb, env)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /AETH_EXT_URL/)
    assert.deepEqual(logged(sb), [])
  }
})

test('a missing or empty AETH_EXT_MODEL stops with exit 2, names the variable and starts nothing', () => {
  for (const env of [{ AETH_EXT_URL: 'https://x/v1/messages' }, { AETH_EXT_URL: 'https://x/v1/messages', AETH_EXT_MODEL: '' }]) {
    const sb = sandbox(['aeth'])
    const r = run(sb, env)
    assert.equal(r.status, 2)
    assert.match(r.stderr, /AETH_EXT_MODEL/)
    assert.deepEqual(logged(sb), [])
  }
})

test('with both variables it runs aeth with every argument, the mark and the irreversible guard on enforce', () => {
  const sb = sandbox(['aeth'])
  const r = run(sb, { ...GOOD, AETH_EXT_KEY: 'sk-ext-1' }, ['--resume', 'abc', '-p', 'two words'])
  assert.equal(r.status, 0)
  const lines = logged(sb)
  assert.ok(lines.includes('CMD:aeth'))
  assert.deepEqual(lines.filter((l) => l.startsWith('ARG:')), ['ARG:--resume', 'ARG:abc', 'ARG:-p', 'ARG:two words'])
  for (const want of ['ENV:AETH_EXT_SESSION=1', 'ENV:AETH_EXT_URL=https://ext.test/v1/messages', 'ENV:AETH_EXT_MODEL=ext-model', 'ENV:AETH_EXT_KEY=sk-ext-1', 'ENV:AETHER_IRREVERSIBLE=enforce']) {
    assert.ok(lines.includes(want), want)
  }
})

test('an AETHER_IRREVERSIBLE the shell already set is kept', () => {
  const sb = sandbox(['aeth'])
  run(sb, { ...GOOD, AETHER_IRREVERSIBLE: 'log' })
  assert.ok(logged(sb).includes('ENV:AETHER_IRREVERSIBLE=log'))
})

test('ANTHROPIC_BASE_URL and the account credentials reach the next command as the shell left them, or stay absent', () => {
  const kept = { ANTHROPIC_BASE_URL: 'http://other.test:9/anthropic', ANTHROPIC_API_KEY: 'k1', ANTHROPIC_AUTH_TOKEN: 't2', CLAUDE_CODE_OAUTH_TOKEN: 'o3' }
  const sb = sandbox(['aeth'])
  run(sb, { ...GOOD, ...kept })
  const lines = logged(sb)
  for (const [k, v] of Object.entries(kept)) assert.ok(lines.includes(`ENV:${k}=${v}`), k)
  const bare = sandbox(['aeth'])
  run(bare, GOOD)
  const bareLines = logged(bare)
  for (const k of Object.keys(kept)) assert.equal(bareLines.some((l) => l.startsWith(`ENV:${k}=`)), false, k)
  assert.equal(bareLines.some((l) => l.startsWith('ENV:AETH_EXT_KEY=')), false)
})

test('it prefers aeth, falls back to aether-lead, and says what to install when there is neither', () => {
  const both = sandbox(['aeth', 'aether-lead'])
  run(both, GOOD)
  assert.ok(logged(both).includes('CMD:aeth'))
  const fallback = sandbox(['aether-lead'])
  run(fallback, GOOD)
  assert.ok(logged(fallback).includes('CMD:aether-lead'))
  const none = sandbox([])
  const r = run(none, GOOD)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /\/aether:setup/)
})

test("through the real aether launcher it opens the Lead session and passes the mark on", () => {
  const sb = sandbox(['claude'])
  fs.symlinkSync(AETHER_LAUNCHER, path.join(sb.bin, 'aeth'))
  const r = run(sb, GOOD, ['--plugin-dir', '/tmp/tree/plugins/aether-ext'])
  assert.equal(r.status, 0)
  const lines = logged(sb)
  assert.ok(lines.includes('CMD:claude'))
  const args = lines.filter((l) => l.startsWith('ARG:'))
  assert.ok(args.includes('ARG:--agent') && args.includes('ARG:aether:lead'))
  assert.ok(args.includes('ARG:--effort') && args.includes('ARG:xhigh'))
  assert.ok(args.includes('ARG:--permission-mode'))
  assert.deepEqual(args.slice(-2), ['ARG:--plugin-dir', 'ARG:/tmp/tree/plugins/aether-ext'])
  for (const want of ['ENV:AETH_EXT_SESSION=1', 'ENV:AETH_EXT_URL=https://ext.test/v1/messages', 'ENV:AETH_EXT_MODEL=ext-model', 'ENV:AETHER_IRREVERSIBLE=enforce']) {
    assert.ok(lines.includes(want), want)
  }
})
```

**Acceptance:**
- `node --test tests/aether-ext-launcher.test.js` passes.
- The launcher runs the same from bash, zsh and fish (it is a `sh` script that the shell executes), and the header comment says how to use it and how to try a development tree.

### Task 5: The setup bin, its library and the skill

**Aether:**
- Review: xhigh — it writes an executable into a folder of the owner's PATH and must never overwrite a command that is not its own
- Area: setup
- Owns: `plugins/aether-ext/bin/aeth-ext-setup`, `plugins/aether-ext/lib/setup.mjs`, `plugins/aether-ext/skills/setup/SKILL.md`, `tests/aether-ext-setup.test.js`
- Depends on: none
- Serves: R17, R21

**Interfaces:**

Adapt the rule of `plugins/aether/lib/first-setup.js` (read only), reduced: no `--name`, no `--permissions`.

`plugins/aether-ext/lib/setup.mjs` exports:

```text
export const MARKER = '# aether-ext-setup stub'
export const STUB_NAME = 'aeth-ext'
export class SetupError extends Error { exitCode }                     // 2 usage, 3 name taken
export function renderStub()                                           // the POSIX sh text of the stub, first line #!/bin/sh, second line MARKER
export function setup({ dir, check, env })                             // returns the result object; throws SetupError
```

`setup` behavior:
- `dir` defaults to `<HOME>/.local/bin` (from `env.HOME`). `env` is a plain object (the bin passes `process.env`). `configDir` is `env.CLAUDE_CONFIG_DIR` or `<HOME>/.claude`.
- The target is `<dir>/aeth-ext`. A free path is written with the `wx` flag (the folder is created if missing) with mode 0755. A file that has `MARKER` and is at most 64 KiB is replaced in place (`replaced: true`). Any other existing file of that name, a directory, or an executable named `aeth-ext` found elsewhere on `env.PATH` that is not a stub with the marker, throws `SetupError` with exit code 3 and a message that names the path, and nothing is written.
- With `check: true` nothing is written or created, and the same rules and exit codes apply.
- It returns `{ path, dir, onPath, shellHint, replaced, written, launcher, launcherVersion }`: `onPath` is whether `dir` is a `PATH` entry; `shellHint` is one text with the line for each shell (`bash`/`zsh`: `export PATH="<dir>:$PATH"`; `fish`: `fish_add_path <dir>`); `written` is false with `check`; `launcher` and `launcherVersion` are the newest `<configDir>/plugins/cache/*/aether-ext/<X.Y.Z>/launcher/aeth-ext` (by version order, release folders `\d+\.\d+\.\d+` only) and its version, or `null` and `null`.

The stub text: a POSIX `sh` script that finds the newest installed launcher, ordered by version number so that `0.10.0` is newer than `0.9.0` (for example `ls -d "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"/plugins/cache/*/aether-ext/[0-9]*.[0-9]*.[0-9]*/launcher/aeth-ext 2>/dev/null | sort -V | tail -n 1`), and `exec`s it with `"$@"`. When there is none it prints `aeth-ext: the aether-ext plugin is not installed. Install it with /plugin install aether-ext and run /aether-ext:setup.` to standard error and exits 1. The stub does not set any variable and does not read the key.

`plugins/aether-ext/bin/aeth-ext-setup`: `#!/usr/bin/env node`, mode 0755, thin. Options `--dir <dir>` and `--check`; any other option is a usage error (exit 2). It prints the result of `setup` as one JSON object on standard output; on `SetupError` it prints the message on standard error and exits with the error's code.

`plugins/aether-ext/skills/setup/SKILL.md`: front matter `name: setup`, a `description`, `disable-model-invocation: true`. The body tells the Lead what to do: run `node "${CLAUDE_PLUGIN_ROOT}/bin/aeth-ext-setup"` (and `--check` first when the owner wants to see before it writes), read the JSON, and show the owner a final screen in the owner's language: where `aeth-ext` was installed, the `shellHint` when `onPath` is false, and the variables to set — `AETH_EXT_URL` (the endpoint's Messages URL), `AETH_EXT_MODEL`, `AETH_EXT_KEY` (optional), `AETH_EXT_CTX` (the model's window, default 200000) — with the line to set them in bash, zsh and fish (`set -Ux AETH_EXT_URL ...`). The skill does not write them to any file. It says that `aeth-ext` needs `aeth` or `aether-lead` on the PATH. It names no router.

**Tests (write first):**

`tests/aether-ext-setup.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawnSync } = require('node:child_process')

const ROOT = path.join(__dirname, '..')
const PLUGIN = path.join(ROOT, 'plugins', 'aether-ext')
const BIN = path.join(PLUGIN, 'bin', 'aeth-ext-setup')
const MARKER = '# aether-ext-setup stub'

function home() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-setup-'))
  fs.mkdirSync(path.join(dir, 'config'))
  return dir
}
function setup(h, args = [], extraEnv = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], {
    env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config'), ...extraEnv },
    encoding: 'utf8',
  })
  let json = null
  try { json = JSON.parse(r.stdout) } catch { /* the failures print no JSON */ }
  return { ...r, json }
}
function cached(h, version, body) {
  const dir = path.join(h, 'config', 'plugins', 'cache', 'mkt', 'aether-ext', version, 'launcher')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'aeth-ext'), `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return path.join(dir, 'aeth-ext')
}

test('the bin and the stub are executable files, and the stub keeps the marker on its second line', () => {
  assert.ok(fs.statSync(BIN).mode & 0o111)
  const h = home()
  const r = setup(h, ['--dir', path.join(h, 'bin')])
  assert.equal(r.status, 0, r.stderr)
  const stub = path.join(h, 'bin', 'aeth-ext')
  assert.ok(fs.statSync(stub).mode & 0o111)
  const lines = fs.readFileSync(stub, 'utf8').split('\n')
  assert.equal(lines[0], '#!/bin/sh')
  assert.equal(lines[1], MARKER)
})

test('a free path gets the stub, the folder is created, and the JSON says where and how to put it on the PATH', () => {
  const h = home()
  const dir = path.join(h, 'new', 'bin')
  const r = setup(h, ['--dir', dir])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.path, path.join(dir, 'aeth-ext'))
  assert.equal(r.json.dir, dir)
  assert.equal(r.json.onPath, false)
  assert.equal(r.json.replaced, false)
  assert.equal(r.json.written, true)
  assert.equal(r.json.launcher, null)
  assert.equal(r.json.launcherVersion, null)
  assert.match(r.json.shellHint, new RegExp(`export PATH="${dir}:\\$PATH"`))
  assert.match(r.json.shellHint, new RegExp(`fish_add_path ${dir}`))
  assert.equal(setup(h, ['--dir', dir], { PATH: `${dir}:/usr/bin:/bin` }).json.onPath, true)
})

test('running it again replaces its own stub in place', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'aeth-ext'), `#!/bin/sh\n${MARKER}\necho old\n`, { mode: 0o755 })
  const r = setup(h, ['--dir', dir])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.replaced, true)
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'aeth-ext'), 'utf8'), /echo old/)
})

test('a file of that name that is not its own stays untouched and ends with exit 3', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'aeth-ext'), '#!/bin/sh\necho mine\n', { mode: 0o755 })
  const r = setup(h, ['--dir', dir])
  assert.equal(r.status, 3)
  assert.match(r.stderr, new RegExp(path.join(dir, 'aeth-ext').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(fs.readFileSync(path.join(dir, 'aeth-ext'), 'utf8'), '#!/bin/sh\necho mine\n')
})

test('a command of that name elsewhere on the PATH, not its own, stops it before it writes', () => {
  const h = home()
  const other = path.join(h, 'other')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'aeth-ext'), '#!/bin/sh\necho theirs\n', { mode: 0o755 })
  const dir = path.join(h, 'bin')
  const r = setup(h, ['--dir', dir], { PATH: `${other}:/usr/bin:/bin` })
  assert.equal(r.status, 3)
  assert.equal(fs.existsSync(path.join(dir, 'aeth-ext')), false)
})

test('--check writes nothing and applies the same rules', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  const r = setup(h, ['--dir', dir, '--check'])
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.written, false)
  assert.equal(fs.existsSync(dir), false)
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(dir, 'aeth-ext'), 'not a stub\n', { mode: 0o755 })
  assert.equal(setup(h, ['--dir', dir, '--check']).status, 3)
})

test('an unknown option is a usage error with exit 2', () => {
  const h = home()
  const r = setup(h, ['--name', 'other'])
  assert.equal(r.status, 2)
  assert.equal(fs.existsSync(path.join(h, '.local')), false)
})

test('the default folder is ~/.local/bin', () => {
  const h = home()
  const r = setup(h)
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.json.path, path.join(h, '.local', 'bin', 'aeth-ext'))
})

test('the stub runs the newest installed launcher by version, with every argument, and ignores a folder that is not a release', () => {
  const h = home()
  cached(h, '0.9.0', 'echo "v0.9.0 $@"')
  const newest = cached(h, '0.10.0', 'echo "v0.10.0 $@"')
  cached(h, 'abc123def456', 'echo "hash $@"')
  const dir = path.join(h, 'bin')
  const installed = setup(h, ['--dir', dir])
  assert.equal(installed.json.launcher, newest)
  assert.equal(installed.json.launcherVersion, '0.10.0')
  const r = spawnSync('/bin/sh', [path.join(dir, 'aeth-ext'), 'a', 'b c'], { env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config') }, encoding: 'utf8' })
  assert.equal(r.stdout.trim(), 'v0.10.0 a b c')
})

test('the stub with no installed launcher says how to install it and exits with 1', () => {
  const h = home()
  const dir = path.join(h, 'bin')
  setup(h, ['--dir', dir])
  const r = spawnSync('/bin/sh', [path.join(dir, 'aeth-ext')], { env: { PATH: '/usr/bin:/bin', HOME: h, CLAUDE_CONFIG_DIR: path.join(h, 'config') }, encoding: 'utf8' })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /\/aether-ext:setup/)
})

test('the skill is for the owner only, runs the bin, lists the variables and the shells, and names no router', () => {
  const skill = fs.readFileSync(path.join(PLUGIN, 'skills', 'setup', 'SKILL.md'), 'utf8')
  assert.match(skill, /^---\n[\s\S]*?\nname: setup\n[\s\S]*?\n---\n/)
  assert.match(skill, /disable-model-invocation: true/)
  assert.match(skill, /aeth-ext-setup/)
  for (const name of ['AETH_EXT_URL', 'AETH_EXT_MODEL', 'AETH_EXT_KEY', 'AETH_EXT_CTX']) assert.ok(skill.includes(name), name)
  for (const shell of ['bash', 'zsh', 'fish']) assert.ok(skill.includes(shell), shell)
  assert.doesNotMatch(skill, /router/i)
})
```

**Acceptance:**
- `node --test tests/aether-ext-setup.test.js` passes.
- Nothing outside `<dir>` is written, and no shell startup file is edited by the bin or by the skill.
- The stub sets no variable and passes `"$@"` unchanged.

### Task 6: The child that makes the request

**Aether:**
- Review: xhigh — the endpoint's key must never reach Anthropic, a log or an error text, and no Anthropic credential may reach the endpoint
- Area: protocol
- Owns: `plugins/aether-ext/hooks/stream.mjs`, `tests/aether-ext-stream.test.js`
- Depends on: Task 2 — it imports `protocol.mjs` (decoder, `selectTools`, `sanitizeMessages`, `isContextExceeded`, `redact`)
- Depends on: Task 3 — it imports `loadToolSchemas` from `schemas.mjs`
- Serves: R10, R11, R13, R14, R21

**Interfaces:**

`plugins/aether-ext/hooks/stream.mjs` is a Node script run as `node stream.mjs` with the payload on standard input and the NDJSON contract of Global Constraints on standard output. Adapted from `specs/047-lead-other-model/reference/bonsai-lead/hooks/stream-bonsai.mjs` without GPU, reload, retries, activity marks, log files, state directory and effort mapping.

- Reads all of standard input as JSON `{ url, model, key?, maxTokens, system, messages, tools, pluginRoot, configDir }`. A payload that does not parse, or has no `url` or `model`, writes one `error` line and exits 1 (the error text does not echo the payload).
- Builds `tools` as `selectTools(input.tools, input.messages)` mapped to `{ name, description, input_schema }`, where `input_schema` is `loadToolSchemas(input.pluginRoot, input.configDir).get(name)` or `{ type: 'object', additionalProperties: true }`.
- Sends one request with `http.request` or `https.request` by the URL's protocol: method `POST`, the URL's path and query as given, headers `Content-Type: application/json`, `Content-Length`, `anthropic-version: 2023-06-01` and, only when `key` is a non-empty string, `x-api-key: <key>`. No other header that carries a credential, whatever is in the process environment. The body is `JSON.stringify({ model, max_tokens, stream: true, system, messages: sanitizeMessages(messages), tools })` and has no other key; `max_tokens` is `maxTokens` when it is a positive number, else 16384.
- On a 200 response it feeds each chunk to `createSseDecoder`, prints each event as a line as it arrives, and on end calls `finish()`: a `{ error }` result becomes one `error` line (redacted); otherwise it prints `final` (the decoder already emitted `stop`). On a status other than 200 it reads the body and prints one `error` line whose message is `<host> answered <status>: <first 300 characters of the body>` with `contextExceeded: true` when `isContextExceeded(status, body)`; a refused or unreachable connection is `cannot connect to <host> (<code>)`; a connection that closes before the stream ends is `<host> cut the stream`. `<host>` is `new URL(url).host`. Every message goes through `redact(message, key)` and then through a second cut that replaces, in the text, the URL's pathname (unless it is `/`), its search string and the value part of the search (the search without its `?`) with `***`, so that a body that echoes the endpoint's path or query does not carry it into the message; the cut applies to the body excerpt as well as to every other message. None contains the path, the query or the key.
- Any `{ error }` of the decoder (an `error` event of the stream, a stream with no stop reason, a tool call that does not parse, or a 200 that is not a Messages stream) is reported as `<host>: <the decoder's error>`, redacted.
- It writes no file, creates no directory, and reads no environment variable for its configuration.

**Tests (write first):**

`tests/aether-ext-stream.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')

const STREAM = path.join(__dirname, '..', 'plugins', 'aether-ext', 'hooks', 'stream.mjs')
const KEY = 'sk-ext-secret-123'

const sse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const OK = sse([
  ['message_start', { message: { usage: { input_tokens: 50, cache_read_input_tokens: 10 } } }],
  ['content_block_start', { index: 0, content_block: { type: 'text' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hi' } }],
  ['content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_9', name: 'Bash' } }],
  ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"ls"}' } }],
  ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 4 } }],
  ['message_stop', {}],
])

function serve(handler) {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      seen.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      handler(req, res)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, port: server.address().port, host: `127.0.0.1:${server.address().port}` })))
}
const ok = (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(OK)
}
const payload = (port, extra = {}) => ({
  url: `http://127.0.0.1:${port}/v1/messages?q=secretquery`,
  model: 'ext-model',
  key: KEY,
  maxTokens: 777,
  system: 'SYS',
  messages: [{ role: 'user', content: 'hi' }],
  tools: [{ name: 'WebSearch', description: 'search', mcp: false }, { name: 'WebFetch', description: 'fetch', mcp: false }, { name: 'mcp__a__b', description: 'x', mcp: true }],
  pluginRoot: '',
  configDir: '',
  ...extra,
})
function run(input, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-stream-'))
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [STREAM], { cwd: home, env: { PATH: process.env.PATH, HOME: home, TMPDIR: home, ...env } })
    let out = ''
    child.stdout.on('data', (c) => (out += c))
    child.stdin.end(typeof input === 'string' ? input : JSON.stringify(input))
    child.on('close', (code) => resolve({ code, home, lines: out.split('\n').filter(Boolean).map((l) => JSON.parse(l)) }))
  })
}
function failed(r, host) {
  const errors = r.lines.filter((l) => l.kind === 'error')
  assert.equal(errors.length, 1, JSON.stringify(r.lines))
  assert.equal(r.code, 1)
  assert.ok(errors[0].message.includes(host), errors[0].message)
  for (const leak of [KEY, '/v1/messages', 'secretquery']) assert.ok(!errors[0].message.includes(leak), `${leak} in ${errors[0].message}`)
  assert.equal(r.lines.some((l) => l.kind === 'final' || l.kind === 'stop'), false)
  return errors[0]
}

test('the request is a POST of a Messages call with the key in x-api-key and nothing else', async () => {
  const s = await serve(ok)
  const r = await run(payload(s.port))
  s.server.close()
  assert.equal(r.code, 0)
  const req = s.seen[0]
  assert.equal(req.method, 'POST')
  assert.equal(req.url, '/v1/messages?q=secretquery')
  assert.equal(req.headers['content-type'], 'application/json')
  assert.equal(req.headers['anthropic-version'], '2023-06-01')
  assert.equal(req.headers['x-api-key'], KEY)
  assert.equal(req.headers.authorization, undefined)
  const body = JSON.parse(req.body)
  assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'stream', 'system', 'tools'])
  assert.equal(body.stream, true)
  assert.equal(body.model, 'ext-model')
  assert.equal(body.max_tokens, 777)
  assert.equal(body.system, 'SYS')
  assert.deepEqual(body.messages, [{ role: 'user', content: 'hi' }])
  assert.deepEqual(body.tools.map((t) => t.name), ['WebSearch', 'WebFetch'])
  for (const t of body.tools) assert.deepEqual(Object.keys(t).sort(), ['description', 'input_schema', 'name'])
  assert.deepEqual(body.tools[0].input_schema, { type: 'object', additionalProperties: true })
})

test('max_tokens falls back to 16384, and a key left out sends no credential header at all', async () => {
  const s = await serve(ok)
  await run(payload(s.port, { key: undefined, maxTokens: 'x' }))
  s.server.close()
  assert.equal(JSON.parse(s.seen[0].body).max_tokens, 16384)
  assert.equal(s.seen[0].headers['x-api-key'], undefined)
  assert.equal(s.seen[0].headers.authorization, undefined)
})

test('no Anthropic credential of the environment reaches the request, in a header or in the body', async () => {
  const s = await serve(ok)
  await run(payload(s.port, { key: undefined }), { ANTHROPIC_API_KEY: 'sk-ant-AAA', ANTHROPIC_AUTH_TOKEN: 'tok-BBB', CLAUDE_CODE_OAUTH_TOKEN: 'oauth-CCC' })
  s.server.close()
  const everything = JSON.stringify(s.seen[0].headers) + s.seen[0].body
  for (const secret of ['sk-ant-AAA', 'tok-BBB', 'oauth-CCC']) assert.ok(!everything.includes(secret), secret)
})

test('a good stream prints text, tool, input, stop and final, in that order, and exits 0', async () => {
  const s = await serve(ok)
  const r = await run(payload(s.port))
  s.server.close()
  assert.deepEqual(r.lines.map((l) => l.kind), ['text', 'tool', 'input', 'stop', 'final'])
  assert.deepEqual(r.lines[1], { kind: 'tool', index: 1, id: 'toolu_9', name: 'Bash' })
  const final = r.lines[4]
  assert.equal(final.answer, 'Hi')
  assert.deepEqual(final.toolUses, [{ name: 'Bash', input: { command: 'ls' } }])
  assert.equal(final.stopReason, 'tool_use')
  assert.deepEqual(final.usage, { input_tokens: 50, output_tokens: 4, cache_read_input_tokens: 10, cache_creation_input_tokens: 0 })
})

test('an endpoint that does not connect ends the step with an error that names the host', async () => {
  const s = await serve(ok)
  const port = s.port
  await new Promise((resolve) => s.server.close(resolve))
  failed(await run(payload(port)), `127.0.0.1:${port}`)
})

test('a 500 ends with an error that names the host and the status, and hides the key the body echoed', async () => {
  const s = await serve((req, res) => {
    res.writeHead(500, { 'content-type': 'text/plain' })
    res.end(`boom: bad credential ${KEY} at /v1/messages`)
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.match(e.message, /500/)
  assert.ok(e.message.includes('***'))
  assert.ok(e.message.startsWith(`${s.host} answered 500: boom: bad credential ***`), e.message)
  assert.notEqual(e.contextExceeded, true)
})

test('a 400 that says the context does not fit is marked contextExceeded', async () => {
  const s = await serve((req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end('{"error":{"message":"request exceeds the available context size"}}')
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.equal(e.contextExceeded, true)
})

test('a stream cut in the middle of a tool call ends with an error and no final', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(sse([
      ['message_start', { message: { usage: { input_tokens: 5 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'tool_use', id: 't', name: 'Bash' } }],
      ['content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":"r' } }],
    ]))
    setTimeout(() => res.destroy(), 30)
  })
  failed(await run(payload(s.port)), s.host)
  s.server.close()
})

test('a 200 that is not a Messages stream is an error', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' })
    res.end('hello, I am a web page')
  })
  failed(await run(payload(s.port)), s.host)
  s.server.close()
})

test('an error event of the stream is reported with the key hidden', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sse([['error', { error: { type: 'overloaded_error', message: `overloaded for ${KEY}` } }]]))
  })
  const e = failed(await run(payload(s.port)), s.host)
  s.server.close()
  assert.ok(e.message.includes('overloaded'))
})

test('a payload that is not JSON ends with one error line and does not echo it', async () => {
  const r = await run('this is { not json ' + KEY)
  assert.equal(r.code, 1)
  assert.equal(r.lines.length, 1)
  assert.equal(r.lines[0].kind, 'error')
  assert.ok(!r.lines[0].message.includes(KEY))
})

test('the child writes no file anywhere, on success or on failure', async () => {
  const s = await serve(ok)
  const good = await run(payload(s.port))
  s.server.close()
  assert.deepEqual(fs.readdirSync(good.home), [])
  const down = await run(payload(s.port))
  assert.deepEqual(fs.readdirSync(down.home), [])
})
```

**Acceptance:**
- `node --test tests/aether-ext-stream.test.js` passes.
- `stream.mjs` has no `fetch` call, no `process.env` read for configuration, no `fs` write and no log; `grep -i router` finds nothing.
- Every error text, in every case of the tests, contains the host and neither the key, the path nor the query.

### Task 7: The hooks module

**Aether:**
- Review: xhigh — it decides which session may send the conversation to an endpoint, and it must delete the mark and the key from the environment that child `claude` processes inherit
- Area: module
- Owns: `plugins/aether-ext/hooks/register.mjs`, `plugins/aether-ext/hooks/hooks.json`, `tests/aether-ext-module.test.js`
- Depends on: Task 1 — the plugin needs its manifest for the engine to load the module
- Depends on: Task 6 — the module spawns `stream.mjs`, and the tests run it for real against a fake server
- Serves: R6, R7, R8, R9, R11, R13, R14, R15, R16, R19, R21

**Interfaces:**

`plugins/aether-ext/hooks/hooks.json`:

```json
{
  "modules": ["./register.mjs"]
}
```

`plugins/aether-ext/hooks/register.mjs` exports `register(on)`; all state is created inside `register` (not at module level), so a test can create several instances. Adapted from `specs/047-lead-other-model/reference/bonsai-lead/hooks/register.mjs`.

State of one instance: `config` promise (memoized), `enabled` (true at start), `needsCompact`, `lastTokens`, a map of full tool descriptions.

Configuration (the first event of any kind decides, once): read with `$.env.get` the names `AETH_EXT_SESSION`, `AETH_EXT_URL`, `AETH_EXT_MODEL`, `AETH_EXT_KEY`, `AETH_EXT_CTX`, `AETH_EXT_MAX_TOKENS`, `AETH_EXT_COMPACT_PCT`, written as literals. The session is active only when the mark is `'1'` and the URL and the model are non-empty. When active, remove the mark and the key from the process environment with `$.env.set('AETH_EXT_SESSION', undefined)` and `$.env.set('AETH_EXT_KEY', undefined)` (each in a `try`), and keep the configuration in the closure: `{ url, model, key, ctx, maxTokens, compactPct }` with defaults 200000, 16384 and 80 for a missing or non-positive-number value. The negative answer is memoized too: a dormant instance reads the environment once, never again.

Handlers (`on(...)`):
- `session.start`: `const res = await next(e)`. Dormant: return `res`. Active: register the command `{ name: 'aeth-ext', description: 'Turn the external model of the Lead on or off, or ask which is active (on, off, status).', argumentHint: 'on|off|status' }` with `$.command.register` and set the status with `$.ui.status`, each in a `try`. Return `res`.
- `command.run` with `{ command: 'aeth-ext' }`: dormant returns `{ text: 'aeth-ext is not active in this session.' }`. Active: argument `on` → enabled, status set, text `External model <model> active (<host>).`; `off` → disabled, status set to `undefined`, text `Off: the session's Anthropic model answers.`; `status` → `External model <model> active (<host>).` or `Off: the session's Anthropic model answers.`; anything else → `Usage: /aeth-ext on|off|status`. `<host>` is the URL's host.
- `tool.describe`: `const res = await next(e)`; when active and `res.description` is a non-empty string, remember it by `e.tool`; return `res`.
- `turn.step` (an `async function*`): dormant, disabled, or `e.agentId !== undefined` → `return yield* next(e)`. Otherwise: build the payload from `$.prompt.compose()` (the `sections` texts, non-empty ones joined with a blank line), `$.session.messages({ as: 'api' })`, `$.tool.list()` mapped to `{ name, description: <remembered full text or t.description>, mcp: Boolean(t.mcp) }`, and the configuration (`url`, `model`, `key`, `maxTokens`), `pluginRoot: $.plugin.root` and `configDir` (`CLAUDE_CONFIG_DIR` or `<HOME>/.claude`, read with `$.env.get('CLAUDE_CONFIG_DIR')` and `$.env.get('HOME')`). Spawn `$.process.spawn({ argv: ['node', '<root>/hooks/stream.mjs'], input: JSON.stringify(payload) })` with no `env` and no key in `argv`. Read its NDJSON from the `stdout` pieces. Yield each `text` as it comes; hold `tool` and `input` until the end; remember `stop` and `final`. On a `final`: yield the held tool chunks, then `{ kind: 'stop', stopReason, usage: null }`, and return `{ turnId, index, answer, toolUses, stopReason, usage: null }`. Keep `final.usage` only inside: `lastTokens = input_tokens + cache_read_input_tokens + cache_creation_input_tokens + output_tokens`, set the status, and set `needsCompact` when `lastTokens >= Math.floor(ctx * compactPct / 100)`. On an `error` line, a missing `final`, or a child that ends without output: yield one text block at index `<highest index seen> + 1` with the error text (the child's message, or `aether-ext: <host> did not answer.`), then `{ kind: 'stop', stopReason: 'end_turn', usage: null }`, and return the same shape with `toolUses: []`; no held tool chunk is yielded and `next` is not called. A `contextExceeded` error sets `needsCompact` and its text ends with ` The conversation is too long for this model: it will be compacted when the turn ends. Send your message again.`
- The same `on('turn.step', ...)` call has `.catch(async function* ($, e, next) { ... })`: when `next.called`, `return yield* next(e)`; otherwise yield a text `aether-ext failed (<message>). This step was not sent to Anthropic. Try again, or use /aeth-ext off.` (index 0 or the highest seen + 1), a `stop` with `end_turn` and `usage: null`, and return the result shape with `toolUses: []`.
- `turn.complete`: `const res = await next(e)`; when active, enabled, `e.agentId === undefined` and `needsCompact`: set `needsCompact = false`, `try { $.ui.log(...); await $.session.compact(); lastTokens = 0; set status } catch {}`. Return `res`.
- Status text while enabled: `<model> · <used>/<ctx>` with `k` units (`170k/200k`, `0/200k`, values under 1000 as plain numbers). It never contains the key or the URL. Every `$.ui.status` is in a `try`.

**Tests (write first):**

`tests/aether-ext-module.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const cp = require('node:child_process')
const http = require('node:http')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..')
const PLUGIN_ROOT = path.join(ROOT, 'plugins', 'aether-ext')
const MOD = pathToFileURL(path.join(PLUGIN_ROOT, 'hooks', 'register.mjs')).href
const KEY = 'sk-ext-secret-123'
const MESSAGES = [{ role: 'user', content: 'list the files' }]
const TOOLS = [{ name: 'Bash', description: 'short', mcp: false }, { name: 'WebSearch', description: 'search', mcp: false }, { name: 'mcp__a__b', description: 'x', mcp: true }]
const STEP = { turnId: 't1', index: 0, model: 'claude-sonnet-5-5', effort: 'xhigh' }

const sse = (events) => events.map(([t, d]) => `event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`).join('')
const streamOf = (usage) => sse([
  ['message_start', { message: { usage } }],
  ['content_block_start', { index: 0, content_block: { type: 'text' } }],
  ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Hello' } }],
  ['content_block_start', { index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Bash' } }],
  ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"ls"}' } }],
  ['message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } }],
])
function serve(handler) {
  const seen = []
  const server = http.createServer((req, res) => {
    const chunks = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      seen.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      handler(req, res)
    })
  })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, seen, port: server.address().port, host: `127.0.0.1:${server.address().port}` })))
}
const answer = (usage = { input_tokens: 1000 }) => (req, res) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(streamOf(usage))
}

// What the child prints, as the engine's process.spawn gives it: the real stream.mjs, run for real.
function realSpawn({ argv, env, input }) {
  const child = cp.spawn(process.execPath, argv.slice(1), { env: { PATH: process.env.PATH, ...(env || {}) } })
  child.stdin.end(input)
  return (async function* () {
    for await (const chunk of child.stdout) yield { stream: 'stdout', text: chunk.toString('utf8') }
  })()
}

async function mount(envInit, { spawn = realSpawn } = {}) {
  const { register } = await import(MOD)
  const handlers = {}
  const catches = {}
  const on = (name, a, b) => {
    const fn = typeof a === 'function' ? a : b
    handlers[typeof a === 'function' ? name : `${name}:${a.command}`] = fn
    return { catch(c) { catches[name] = c; return this } }
  }
  register(on)
  const env = new Map(Object.entries(envInit))
  const calls = { envGets: 0, envSets: [], status: [], logs: [], commands: [], compacts: 0, writes: 0, runs: 0, spawns: [] }
  const $ = {
    plugin: { root: PLUGIN_ROOT },
    env: {
      get: async (n) => { calls.envGets++; return env.get(n) },
      set: async (n, v) => { calls.envSets.push(n); if (v === undefined) env.delete(n); else env.set(n, v) },
    },
    ui: { status: (t) => calls.status.push(t), log: (t) => calls.logs.push(t) },
    command: { register: async (c) => { calls.commands.push(c) } },
    session: { messages: async () => MESSAGES, compact: async () => { calls.compacts++ } },
    prompt: { compose: async () => ({ sections: [{ text: 'SYS A' }, { text: '' }, { text: 'SYS B' }] }) },
    tool: { list: async () => TOOLS },
    fs: { write: async () => { calls.writes++ } },
    process: { run: async () => { calls.runs++ }, spawn: (init) => { calls.spawns.push(init); return spawn(init) } },
  }
  return { $, handlers, catches, calls, env }
}
const plainNext = () => { const next = async () => { next.called++; return { passed: true } }; next.called = 0; return next }
const stepNext = () => { const next = async function* () { next.called++; return { passed: true } }; next.called = 0; return next }
async function drain(gen) {
  const chunks = []
  let s = await gen.next()
  while (!s.done) { chunks.push(s.value); s = await gen.next() }
  return { chunks, result: s.value }
}
const step = (m, e = STEP, next = stepNext()) => drain(m.handlers['turn.step'](m.$, e, next)).then((r) => ({ ...r, next }))
const active = (s, extra = {}) => ({ AETH_EXT_SESSION: '1', AETH_EXT_URL: `http://${s.host}/v1/messages`, AETH_EXT_MODEL: 'ext-model', AETH_EXT_KEY: KEY, HOME: '/home/u', ...extra })

test('R6: without the mark, or without a URL or a model, nothing answers, registers, writes or spawns', async () => {
  const cases = [
    { AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: 'm' },
    { AETH_EXT_SESSION: '0', AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: 'm' },
    { AETH_EXT_SESSION: '1', AETH_EXT_MODEL: 'm' },
    { AETH_EXT_SESSION: '1', AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: '' },
  ]
  for (const envInit of cases) {
    const m = await mount(envInit)
    const start = plainNext()
    await m.handlers['session.start'](m.$, {}, start)
    const { chunks, next } = await step(m)
    const complete = plainNext()
    await m.handlers['turn.complete'](m.$, { turnId: 't1' }, complete)
    assert.equal(start.called, 1)
    assert.equal(next.called, 1)
    assert.equal(complete.called, 1)
    assert.deepEqual(chunks, [])
    assert.deepEqual([m.calls.commands, m.calls.status, m.calls.spawns, m.calls.envSets], [[], [], [], []])
    assert.equal(m.calls.writes + m.calls.runs + m.calls.compacts, 0)
    assert.match((await m.handlers['command.run:aeth-ext'](m.$, { args: 'on' })).text, /not active/)
  }
})

test('R6: the answer "not mine" is memoized: the environment is read once', async () => {
  const m = await mount({ AETH_EXT_URL: 'http://x/v1/messages', AETH_EXT_MODEL: 'm' })
  await step(m)
  const reads = m.calls.envGets
  assert.ok(reads > 0)
  m.env.set('AETH_EXT_SESSION', '1')
  await step(m)
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.equal(m.calls.envGets, reads)
  assert.deepEqual(m.calls.spawns, [])
})

test('R7: an active session removes the mark and the key from the environment, and a module that starts afterwards is dormant', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.deepEqual([...m.calls.envSets].sort(), ['AETH_EXT_KEY', 'AETH_EXT_SESSION'])
  assert.equal(m.env.has('AETH_EXT_SESSION'), false)
  assert.equal(m.env.has('AETH_EXT_KEY'), false)
  const child = await mount(Object.fromEntries(m.env))
  const { chunks, next } = await step(child)
  s.server.close()
  assert.equal(next.called, 1)
  assert.deepEqual(chunks, [])
  assert.deepEqual(child.calls.spawns, [])
  assert.equal(s.seen.length, 0)
})

test('R8: a step with an agentId passes through next and makes no request', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  const { next, chunks } = await step(m, { ...STEP, agentId: 'agent-1' })
  s.server.close()
  assert.equal(next.called, 1)
  assert.deepEqual(chunks, [])
  assert.equal(m.calls.spawns.length, 0)
  assert.equal(s.seen.length, 0)
})

test('R11, R12, R10: a main step goes to the endpoint and comes back as text, a tool call and a stop, with no next', async () => {
  const s = await serve(answer({ input_tokens: 1000 }))
  const m = await mount(active(s))
  await m.handlers['tool.describe'](m.$, { tool: 'Bash' }, async () => ({ description: 'FULL Bash description' }))
  const { chunks, result, next } = await step(m)
  s.server.close()
  assert.equal(next.called, 0)
  assert.deepEqual(chunks.map((c) => c.kind), ['text', 'tool', 'input', 'stop'])
  assert.deepEqual(chunks[3], { kind: 'stop', stopReason: 'tool_use', usage: null })
  assert.deepEqual(result, { turnId: 't1', index: 0, answer: 'Hello', toolUses: [{ name: 'Bash', input: { command: 'ls' } }], stopReason: 'tool_use', usage: null })
  const body = JSON.parse(s.seen[0].body)
  assert.equal(body.model, 'ext-model')
  assert.equal(body.system, 'SYS A\n\nSYS B')
  assert.deepEqual(body.messages, MESSAGES)
  assert.deepEqual(body.tools.map((t) => t.name), ['Bash', 'WebSearch'])
  assert.equal(body.tools[0].description, 'FULL Bash description')
  assert.equal(body.max_tokens, 16384)
  assert.equal(s.seen[0].headers['x-api-key'], KEY)
})

test('R13: the key goes to the child only through its standard input, and appears nowhere the owner or Anthropic can read', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { chunks } = await step(m)
  await m.handlers['command.run:aeth-ext'](m.$, { args: 'status' })
  s.server.close()
  const init = m.calls.spawns[0]
  assert.ok(!JSON.stringify(init.argv).includes(KEY))
  assert.ok(!JSON.stringify(init.env || {}).includes(KEY))
  assert.ok(init.input.includes(KEY))
  const visible = JSON.stringify([m.calls.status, m.calls.logs, chunks])
  assert.ok(!visible.includes(KEY))
  assert.equal(m.calls.writes, 0)
  assert.equal(m.calls.runs, 0)
})

test('R14: an endpoint that does not connect ends the step with a visible text that names the host, and no tool call is delivered', async () => {
  const s = await serve(answer())
  const env = active(s)
  await new Promise((resolve) => s.server.close(resolve))
  const m = await mount(env)
  const { chunks, result, next } = await step(m)
  assert.equal(next.called, 0)
  assert.deepEqual(chunks.map((c) => c.kind), ['text', 'stop'])
  assert.ok(chunks[0].text.includes(s.host))
  assert.ok(!chunks[0].text.includes(KEY))
  assert.ok(!chunks[0].text.includes('/v1/messages'))
  assert.deepEqual(chunks[1], { kind: 'stop', stopReason: 'end_turn', usage: null })
  assert.deepEqual(result.toolUses, [])
  assert.equal(result.usage, null)
})

test('R14: a stream cut inside a tool call delivers no tool call', async () => {
  const s = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(sse([
      ['message_start', { message: { usage: { input_tokens: 5 } } }],
      ['content_block_start', { index: 0, content_block: { type: 'text' } }],
      ['content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Part' } }],
      ['content_block_start', { index: 1, content_block: { type: 'tool_use', id: 't', name: 'Bash' } }],
      ['content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: '{"command":"r' } }],
    ]))
    setTimeout(() => res.destroy(), 30)
  })
  const m = await mount(active(s))
  const { chunks, result } = await step(m)
  s.server.close()
  assert.equal(chunks.some((c) => c.kind === 'tool' || c.kind === 'input'), false)
  assert.equal(chunks[chunks.length - 1].kind, 'stop')
  assert.equal(chunks[chunks.length - 1].stopReason, 'end_turn')
  assert.ok(chunks.map((c) => c.text || '').join('').includes(s.host))
  assert.deepEqual(result.toolUses, [])
})

test('R14: a failure of the hook itself closes the step with a visible text and does not go on to Claude', async () => {
  const s = await serve(answer())
  const m = await mount(active(s), { spawn: () => { throw new Error('spawn exploded') } })
  const caught = await drain(m.catches['turn.step'](m.$, STEP, Object.assign(stepNext(), { called: false, error: new Error('spawn exploded') })))
  s.server.close()
  assert.ok(caught.chunks[0].text.includes('spawn exploded'))
  assert.match(caught.chunks[0].text, /not sent to Anthropic/)
  assert.deepEqual(caught.chunks[caught.chunks.length - 1], { kind: 'stop', stopReason: 'end_turn', usage: null })
  assert.deepEqual(caught.result.toolUses, [])
  const passed = stepNext()
  passed.called = true
  const again = await drain(m.catches['turn.step'](m.$, STEP, passed))
  assert.deepEqual(again.result, { passed: true })
})

test('R16: a turn that ends above the percentage of the window compacts once, though the step result says usage null', async () => {
  const s = await serve(answer({ input_tokens: 170000 }))
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  const { result } = await step(m)
  assert.equal(result.usage, null)
  assert.ok(m.calls.status[m.calls.status.length - 1].includes('170k/200k'), m.calls.status.join('|'))
  const complete = plainNext()
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, complete)
  s.server.close()
  assert.equal(complete.called, 1)
  assert.equal(m.calls.compacts, 1)
  assert.ok(!String(m.calls.status[m.calls.status.length - 1]).includes('170k'))
  await m.handlers['turn.complete'](m.$, { turnId: 't2' }, plainNext())
  assert.equal(m.calls.compacts, 1)
})

test('R16: a turn below the percentage does not compact, and a subagent turn never does', async () => {
  const s = await serve(answer({ input_tokens: 1000 }))
  const m = await mount(active(s))
  await step(m)
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext())
  s.server.close()
  assert.equal(m.calls.compacts, 0)
  const big = await serve(answer({ input_tokens: 190000 }))
  const n = await mount(active(big))
  await step(n)
  await n.handlers['turn.complete'](n.$, { turnId: 't1', agentId: 'agent-1' }, plainNext())
  assert.equal(n.calls.compacts, 0)
  await n.handlers['turn.complete'](n.$, { turnId: 't2' }, plainNext())
  big.server.close()
  assert.equal(n.calls.compacts, 1)
})

test('R16: the window and the percentage come from the environment, and a bad value falls back', async () => {
  const s = await serve(answer({ input_tokens: 600 }))
  const m = await mount(active(s, { AETH_EXT_CTX: '1000', AETH_EXT_COMPACT_PCT: '50' }))
  await step(m)
  await m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext())
  assert.equal(m.calls.compacts, 1)
  const bad = await mount(active(s, { AETH_EXT_CTX: 'abc', AETH_EXT_COMPACT_PCT: '-5', AETH_EXT_MAX_TOKENS: '0' }))
  await step(bad)
  s.server.close()
  await bad.handlers['turn.complete'](bad.$, { turnId: 't1' }, plainNext())
  assert.equal(bad.calls.compacts, 0)
  assert.equal(JSON.parse(s.seen[1].body).max_tokens, 16384)
})

test('R16: a context that no longer fits compacts at the end of the turn and asks to send the message again; a refused compaction is swallowed', async () => {
  const s = await serve((req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end('{"error":{"message":"request exceeds the available context size"}}')
  })
  const m = await mount(active(s))
  m.$.session.compact = async () => { m.calls.compacts++; throw new Error('another turn started') }
  const { chunks } = await step(m)
  s.server.close()
  assert.match(chunks[0].text, /compact/i)
  assert.match(chunks[0].text, /Send your message again/)
  await assert.doesNotReject(m.handlers['turn.complete'](m.$, { turnId: 't1' }, plainNext()))
  assert.equal(m.calls.compacts, 1)
})

test('R15: /aeth-ext registers on session start, names the model in the status, and on, off and status work', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  await m.handlers['session.start'](m.$, {}, plainNext())
  assert.equal(m.calls.commands[0].name, 'aeth-ext')
  assert.equal(m.calls.commands[0].argumentHint, 'on|off|status')
  assert.ok(String(m.calls.status[m.calls.status.length - 1]).startsWith('ext-model'))
  const run = (args) => m.handlers['command.run:aeth-ext'](m.$, { args })
  assert.match((await run('status')).text, /External model ext-model active/)
  assert.match((await run('off')).text, /Off: the session's Anthropic model answers/)
  assert.equal(m.calls.status[m.calls.status.length - 1], undefined)
  const off = await step(m)
  assert.equal(off.next.called, 1)
  assert.equal(m.calls.spawns.length, 0)
  assert.match((await run('status')).text, /^Off/)
  assert.match((await run('on')).text, /External model ext-model active/)
  assert.ok(String(m.calls.status[m.calls.status.length - 1]).startsWith('ext-model'))
  assert.match((await run('bogus')).text, /Usage: \/aeth-ext on\|off\|status/)
  const on = await step(m)
  s.server.close()
  assert.equal(on.next.called, 0)
  assert.equal(m.calls.spawns.length, 1)
})

test('R15: a session without a screen, where the command and the status are refused, still starts and answers', async () => {
  const s = await serve(answer())
  const m = await mount(active(s))
  m.$.command.register = async () => { throw new Error('no screen') }
  m.$.ui.status = () => { throw new Error('no status bar') }
  const start = plainNext()
  await assert.doesNotReject(m.handlers['session.start'](m.$, {}, start))
  const { chunks } = await step(m)
  s.server.close()
  assert.equal(chunks[chunks.length - 1].kind, 'stop')
})
```

**Acceptance:**
- `node --test tests/aether-ext-module.test.js` passes with no network and no spend.
- `register.mjs` has no module-level state, no `fs` or `process.run` call, no write of the key, and `grep -i router` finds nothing in `plugins/aether-ext/`.
- The mark and the key are removed by `$.env.set(..., undefined)` on the first event of an active session, and a dormant session reads the environment once.

### Task 8: The engine tests, in both plugin orders

**Aether:**
- Area: module
- Owns: `plugins/aether-ext/hooks/register.test.ts`
- Depends on: Task 7 — it tests the real module under the engine's test harness
- Serves: R6, R8, R9, R16, R21

**Interfaces:**

`plugins/aether-ext/hooks/register.test.ts`: tests for `claude plugin test plugins/aether-ext`, in the style of `plugins/aether/hooks/ops.test.ts` (`import { expect, mock, test } from 'claude-code/testing'`, `mock.env`, a `step($, fields)` helper that reads `$.turn.step` to the end). The plugin under test is `aether-ext` itself; the inline plugin that stands for the `aether` mod is a self-contained `Plugin` (`{ name, tier, register }` that closes over nothing of the file), loaded with `tier: 'prepend'` (outside the plugin under test) in one test and `tier: 'append'` (inside it) in the other. It reproduces what matters of `plugins/aether/hooks/register.js`: for a step with `agentId: 'agent-ops'` and `index: 0` it answers `ops answered by aether` itself with `usage: null`; for any other step it yields from `next` and, when the result has a `usage`, writes `/fake-aether/usage/<turnId>` with `$.fs.write` carrying the usage's model name (the shape of `meteredStep`). The engine stubs `process.spawn` for the plugin's child: they yield the child's NDJSON lines (`text`, `tool`, `input`, `stop`, `final` with `usage`) as `{ stream: 'stdout', text }` pieces. Adjust the shapes of stubs and events to the types in `plugins/aether/.claude-plugin/types/claude-code/index.d.ts` (read only) without changing what each test asserts.

**Tests (write first):**

```ts
import { expect, mock, test } from 'claude-code/testing'

// Tests for plugins/aether-ext: the main thread goes to the external model, a step with an agentId does not,
// and the plugin lets the aether mod answer its own steps in either order. Run them with
// `claude plugin test plugins/aether-ext`.

const ENV = { AETH_EXT_SESSION: '1', AETH_EXT_URL: 'http://ext.test/v1/messages', AETH_EXT_MODEL: 'ext-model', AETH_EXT_CTX: '200000', HOME: '/home/u' }
const lines = (events: object[]) => events.map((e) => JSON.stringify(e)).join('\n') + '\n'
const childOutput = (input: number) =>
  lines([
    { kind: 'text', index: 0, text: 'from ext' },
    { kind: 'stop', stopReason: 'end_turn', usage: { input_tokens: input, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
    { kind: 'final', answer: 'from ext', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: input, output_tokens: 3, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } },
  ])

// What stands for the aether mod: self-contained, as an inline plugin's register must be.
const fakeAether = (tier: 'prepend' | 'append') => ({
  name: 'aether-fake',
  tier,
  register(on) {
    on('turn.step', async function* ($, e, next) {
      if (e.agentId === 'agent-ops' && e.index === 0) {
        const answer = 'ops answered by aether'
        yield { kind: 'text', index: 0, text: answer }
        yield { kind: 'stop', stopReason: 'end_turn', usage: null }
        return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
      }
      const result = yield* next(e)
      if (result && result.usage) await $.fs.write(`/fake-aether/usage/${e.turnId}`, JSON.stringify({ model: result.usage.model || e.model }))
      return result
    })
  },
})

function stubs(on, { env = ENV as Record<string, string>, input = 1000 } = {}) {
  const counts = { claudeSteps: 0, spawns: 0, compacts: 0, statuses: 0 }
  const writes: string[] = []
  mock.env(on, env)
  on('session.id', () => ({ value: 's1' }))
  on('fs.write', ($, e) => {
    writes.push(e.path)
    return { value: undefined }
  })
  on('prompt.compose', () => ({ value: { sections: [{ text: 'SYS' }] } }))
  on('session.messages', () => ({ value: [{ role: 'user', content: 'hi' }] }))
  on('tool.list', () => ({ value: [{ name: 'Bash', description: 'run', mcp: false }] }))
  on('process.spawn', async function* () {
    counts.spawns++
    yield { stream: 'stdout', text: childOutput(input) }
  })
  on('ui.status', () => {
    counts.statuses++
    return { value: undefined }
  })
  on('session.compact', () => {
    counts.compacts++
    return { value: undefined }
  })
  // The step that reaches Claude: the engine's bottom.
  on('turn.step', async function* ($, e) {
    counts.claudeSteps++
    return { turnId: e.turnId, index: e.index, answer: 'from claude', toolUses: [], stopReason: 'end_turn', usage: { input_tokens: 5, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-sonnet-5-5' } }
  })
  return { counts, writes }
}

async function step($, fields: Record<string, unknown> = {}) {
  const stream = $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-5', messageCount: 3, ...fields })
  const chunks: any[] = []
  let s = await stream.next()
  while (s.done !== true) {
    chunks.push(s.value)
    s = await stream.next()
  }
  return { chunks, result: s.value }
}

for (const tier of ['prepend', 'append'] as const) {
  test(`with the aether mod ${tier === 'prepend' ? 'outside' : 'inside'} the plugin: the main thread is answered by the external model and no usage entry is written`, { plugins: [fakeAether(tier)] }, async ($, on) => {
    const { counts, writes } = stubs(on)
    const { result } = await step($)
    expect(result.answer).toBe('from ext')
    expect(result.usage).toBe(null)
    expect(counts.spawns).toBe(1)
    expect(counts.claudeSteps).toBe(0)
    expect(writes.filter((p) => p.startsWith('/fake-aether/'))).toEqual([])
  })

  test(`with the aether mod ${tier === 'prepend' ? 'outside' : 'inside'} the plugin: the ops agent is answered by the aether mod and the plugin makes no request`, { plugins: [fakeAether(tier)] }, async ($, on) => {
    const { counts } = stubs(on)
    const { result } = await step($, { agentId: 'agent-ops' })
    expect(result.answer).toBe('ops answered by aether')
    expect(counts.spawns).toBe(0)
    expect(counts.claudeSteps).toBe(0)
  })

  test(`with the aether mod ${tier === 'prepend' ? 'outside' : 'inside'} the plugin: another agent reaches Claude and is metered under Claude's model name`, { plugins: [fakeAether(tier)] }, async ($, on) => {
    const { counts, writes } = stubs(on)
    const { result } = await step($, { agentId: 'agent-x', turnId: 'tx' })
    expect(result.answer).toBe('from claude')
    expect(counts.spawns).toBe(0)
    expect(counts.claudeSteps).toBe(1)
    expect(writes).toContain('/fake-aether/usage/tx')
  })
}

test('a session without the mark does nothing: the step reaches Claude, no request, no status', { plugins: [fakeAether('prepend')] }, async ($, on) => {
  const { counts } = stubs(on, { env: { AETH_EXT_URL: ENV.AETH_EXT_URL, AETH_EXT_MODEL: ENV.AETH_EXT_MODEL, HOME: '/home/u' } })
  const { result } = await step($)
  expect(result.answer).toBe('from claude')
  expect(counts.spawns).toBe(0)
  expect(counts.claudeSteps).toBe(1)
  expect(counts.statuses).toBe(0)
})

test('/aeth-ext off sends the main thread back to Claude and /aeth-ext on to the external model', async ($, on) => {
  const { counts } = stubs(on)
  const off = await $.command.run({ command: 'aeth-ext', args: 'off' })
  expect(JSON.stringify(off)).toContain('Anthropic')
  expect((await step($)).result.answer).toBe('from claude')
  const on2 = await $.command.run({ command: 'aeth-ext', args: 'on' })
  expect(JSON.stringify(on2)).toContain('ext-model')
  expect((await step($)).result.answer).toBe('from ext')
  expect(counts.spawns).toBe(1)
  expect(counts.claudeSteps).toBe(1)
})

test('a turn that ends above the percentage of the window compacts, with the step result at usage null', async ($, on) => {
  const { counts } = stubs(on, { input: 170000 })
  const { result } = await step($)
  expect(result.usage).toBe(null)
  await $.turn.complete({ turnId: 't', answer: 'ok', durationMs: 5, isAborted: false, usage: null })
  expect(counts.compacts).toBe(1)
})

test('a turn below the percentage does not compact', async ($, on) => {
  const { counts } = stubs(on, { input: 1000 })
  await step($)
  await $.turn.complete({ turnId: 't', answer: 'ok', durationMs: 5, isAborted: false, usage: null })
  expect(counts.compacts).toBe(0)
})
```

**Acceptance:**
- `claude plugin test plugins/aether-ext` passes (run `npm run test:mod`), in both orders of the fake aether plugin.
- The test file closes over nothing in the inline plugin's `register`; the real `plugins/aether/hooks/register.js` is not imported or changed.
- `npm test` still passes (this file is not part of it).

### Task 9: The guide page, decision A138 and the range pins

**Aether:**
- Area: docs
- Owns: `docs/guide/aether-ext.md`, `docs/decisions.md`, `docs/index.md`, `docs/contributing.md`, `tests/docs-facts.test.js`, `tests/docs-032.test.js`, `tests/defect-045-docs.test.js`, `tests/defect-046-docs.test.js`, `tests/aether-ext-docs.test.js`
- Depends on: Task 4 — the page documents the launcher and its variables
- Depends on: Task 5 — the page documents `/aether-ext:setup` and the stub
- Depends on: Task 7 — the page documents `/aeth-ext`, R9 and the known limits of the module
- Serves: R20, R21

**Interfaces:**

`docs/guide/aether-ext.md`, in English, with front matter `title: aether-ext: the Lead on another model`, a `description` of one sentence, and `order: 20` (the next after the greatest `order` of `docs/guide/`, today 19; check). It says: what the plugin does; install and setup (`/plugin install aether-ext --marketplace DarkArty07/aether-plugin`, `/aether-ext:setup`, or by hand: copy the launcher `launcher/aeth-ext` of the installed plugin to a folder of the PATH); the command `aeth-ext` and that it needs `aeth` or `aether-lead` on the PATH; the variables and their defaults (`AETH_EXT_URL`, `AETH_EXT_MODEL`, `AETH_EXT_KEY`, `AETH_EXT_CTX` 200000, `AETH_EXT_MAX_TOKENS` 16384, `AETH_EXT_COMPACT_PCT` 80); `/aeth-ext on|off|status`; what is kept (Remote Control, WebSearch, WebFetch and MCP tools run through the session on the Anthropic account; `ANTHROPIC_BASE_URL` untouched; delegates, workflow agents and compaction stay on Claude; the key goes only to the endpoint); and the known limits: (1) while the external model is active the main thread does not pass through `meteredStep`, `workflowStep` or `brakeStep` of the `aether` mod, so the warning that the Lead has no `Workflow` tool is not shown, and with `/aeth-ext off` the mod acts as before (R9); (2) the descriptions of tools may reach the model cut at 300 characters; (3) a plugin reload with the session open loses the mark and leaves the plugin dormant until the session is reopened with `aeth-ext`; (4) the spend of the external model is not in `aether-report`; (5) an endpoint that hangs is stopped by the owner interrupting the turn. It does not write `aether-ext` as a loose code span (the page says `` `aeth-ext` `` for the command and `` `plugins/aether-ext/...` `` for paths; if it must name the plugin in a code span, `tests/docs-facts.test.js` gets the exception below).

`docs/decisions.md`: a new table row `A138` after `A137`, in the format of its neighbours (`| A138 | **<bold title>.** <text> | Decided 2026-12-01; spec 047 |`). Title: `The Lead can run on another model through a second plugin, aether-ext, over the Anthropic messages protocol, and the plugin sleeps in every session the new command did not open.` The text gives the owner's words as given — «Quiero uno extra. Uno que permita usar otro LLM para el lead en lugar de claude code», «sin que se apaguen las funciones de los servidores de antropic es decir el rc y todo lo dema.s», «vamos con arntrpic», «La A es buena», «el uncio requisito seria darle un protocolo de llamadas» — and what was decided: a second plugin of the same marketplace, `aether-ext`, apart from `aether`; the call to the model is the Anthropic messages protocol against an endpoint the user configures; only the main thread of the Lead goes to it, and delegates, agents of workflows and compaction stay on Claude; `ANTHROPIC_BASE_URL` and the login are never changed; the module sleeps unless the session was opened with `aeth-ext` (mark `AETH_EXT_SESSION`, removed from the environment on start so child `claude` processes are not marked); the Lead's step result carries `usage: null` so the `aether` mod records no spend under a Claude model's name; no file of the plugin names Aether Router. It does not use the retired words that `tests/retired-patterns.js` rejects in docs.

`docs/index.md`: under «If you use Aether», a line `- [aether-ext](guide/aether-ext.md): run the Lead's main thread on another model over the Anthropic messages protocol, with Remote Control and WebSearch kept.`; the range `A1–A137` becomes `A1–A138`.

`docs/contributing.md`: after the paragraph that holds the sentence pinned by R18 of `tests/docs-facts.test.js` (do not touch that sentence), add this sentence on its own: `` `npm run test:mod` also runs `claude plugin test plugins/aether-ext`, the tests of the second plugin. ``

`tests/docs-facts.test.js`: add `'docs/guide/aether-ext.md'` to `PAGES`; the line `/A1–A137/` becomes `/A1–A138/`; if the page needs `aether-ext` as a code span, add to `EXCEPTIONS` the key `'aether-ext'` with the reason `"the second plugin's name, not a command of bin/"`. `tests/docs-032.test.js`, `tests/defect-045-docs.test.js` and `tests/defect-046-docs.test.js`: the pin `A1–A137` becomes `A1–A138` (and the test titles that name it), and nothing else changes in them. Before writing, search `tests/` for any other text that pins the decision range or the number of pages of `docs/guide/`.

**Tests (write first):**

`tests/aether-ext-docs.test.js`:

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')
const PAGE = 'docs/guide/aether-ext.md'

test('the guide page has a title, a description and an integer order, and the index links it', () => {
  const text = read(PAGE)
  const front = /^---\n([\s\S]*?)\n---\n/.exec(text)
  assert.ok(front, 'front matter')
  assert.match(front[1], /^title: .+/m)
  assert.match(front[1], /^description: .+/m)
  assert.match(front[1], /^order: \d+$/m)
  assert.match(read('docs/index.md'), /\]\(guide\/aether-ext\.md\)/)
})

test('the page explains the command, the variables with their defaults, /aeth-ext and the setup', () => {
  const text = read(PAGE)
  for (const name of ['aeth-ext', 'AETH_EXT_URL', 'AETH_EXT_MODEL', 'AETH_EXT_KEY', 'AETH_EXT_CTX', 'AETH_EXT_MAX_TOKENS', 'AETH_EXT_COMPACT_PCT', '/aeth-ext on', '/aeth-ext off', '/aeth-ext status', '/aether-ext:setup']) {
    assert.ok(text.includes(name), name)
  }
  for (const value of ['200000', '16384', '80']) assert.ok(text.includes(value), value)
  for (const kept of ['Remote Control', 'WebSearch', 'WebFetch', 'ANTHROPIC_BASE_URL']) assert.ok(text.includes(kept), kept)
})

test('the page declares the known limits, R9 included', () => {
  const text = read(PAGE)
  for (const limit of ['meteredStep', 'workflowStep', 'brakeStep', 'Workflow', '300 characters', 'aether-report']) assert.ok(text.includes(limit), limit)
  assert.match(text, /\/aeth-ext off/)
})

test('decision A138 records the owner words, the second plugin, the protocol and the rule of rest', () => {
  const row = read('docs/decisions.md').split('\n').find((l) => l.startsWith('| A138 |'))
  assert.ok(row, 'A138 is recorded')
  for (const words of ['Quiero uno extra. Uno que permita usar otro LLM para el lead en lugar de claude code', 'vamos con arntrpic', 'La A es buena']) assert.ok(row.includes(words), words)
  for (const fact of ['aether-ext', 'AETH_EXT_SESSION', 'usage: null', 'ANTHROPIC_BASE_URL']) assert.ok(row.includes(fact), fact)
  assert.ok(row.includes('spec 047'))
  assert.doesNotMatch(row, /router/i)
})

test('the decision range reaches A138 in the index, and contributing.md says test:mod also runs aether-ext', () => {
  assert.ok(read('docs/index.md').includes('A1–A138'))
  const contributing = read('docs/contributing.md')
  assert.ok(contributing.includes('`npm run test:mod` also runs `claude plugin test plugins/aether-ext`'))
  assert.ok(contributing.includes('`npm run test:mod` runs `claude plugin test plugins/aether`: the mod, with the usage meter, ops and delegation, on the test engine with a simulated model.'))
})
```

**Acceptance:**
- `npm test` passes in full: the new test, `tests/docs-facts.test.js`, `tests/docs-claims.test.js`, `tests/docs-decisions.test.js`, `tests/docs-032.test.js` and the two `defect-04*-docs` tests.
- The README, the changelog and every other page are untouched; the sentence that `tests/docs-facts.test.js` pins in `docs/contributing.md` is unchanged.

### Task 10: The guard test of the plugin's tree

**Aether:**
- Area: plugin-guard
- Owns: `tests/aether-ext-plugin.test.js`
- Depends on: Task 1 — it reads the manifest
- Depends on: Task 2 — it scans the protocol module
- Depends on: Task 3 — it scans the schema reader
- Depends on: Task 4 — it scans the launcher
- Depends on: Task 5 — it scans the setup bin, library and skill
- Depends on: Task 6 — it scans the child
- Depends on: Task 7 — it reads `hooks.json` and the module
- Depends on: Task 8 — it reads `hooks/register.test.ts`
- Serves: R18, R19, R9, R21

**Interfaces:**

`tests/aether-ext-plugin.test.js` is a Node test (CommonJS, `node:test`) that reads the plugin's files and the real `plugins/aether/hooks/register.js` (read only). It creates no file and calls no network.

**Tests (write first):**

```js
'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const PLUGIN = path.join(ROOT, 'plugins', 'aether-ext')
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8')

// Every file of the plugin, but what Claude Code generates when it loads the module.
function files(dir = PLUGIN, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['types', 'node_modules'].includes(entry.name) && dir.endsWith('.claude-plugin')) continue
    if (entry.name === 'node_modules' || entry.name === 'tsconfig.json') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files(full, out)
    else out.push(full)
  }
  return out
}
const ALL = files()
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/')
const SOURCES = ALL.filter((f) => /\.(mjs|js|ts)$/.test(f))

test('C7, R19: hooks.json loads the module and the module hooks turn.step', () => {
  assert.deepEqual(JSON.parse(read(PLUGIN, 'hooks', 'hooks.json')), { modules: ['./register.mjs'] })
  const module = read(PLUGIN, 'hooks', 'register.mjs')
  assert.match(module, /on\(\s*['"]turn\.step['"]/)
  assert.match(module, /export function register\(/)
})

test('R18, C4: no file of the plugin names the router, in any case, in its text or in its path', () => {
  const hits = ALL.filter((f) => /router/i.test(rel(f)) || /router/i.test(fs.readFileSync(f, 'utf8'))).map(rel)
  assert.deepEqual(hits, [])
})

test('R18: nothing of the plugin imports or names the reference copy, or a file outside the plugin', () => {
  for (const file of SOURCES) {
    const text = fs.readFileSync(file, 'utf8')
    assert.ok(!text.includes('specs/047-lead-other-model/reference'), rel(file))
    for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"](\.[^'"]*)['"]/g)) {
      const target = path.resolve(path.dirname(file), m[1])
      assert.ok(target === PLUGIN || target.startsWith(PLUGIN + path.sep), `${rel(file)} imports ${m[1]}`)
    }
  }
})

test('R21: no source of the plugin asks the network the way aa-single-reader forbids', () => {
  const asking = SOURCES.filter((f) => /\bfetch\s*\(|globalThis\.fetch|https?\.get\(/.test(fs.readFileSync(f, 'utf8'))).map(rel)
  assert.deepEqual(asking, [])
})

test('R1: the plugin ships the pieces the plan lists', () => {
  for (const piece of [
    '.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/register.mjs', 'hooks/stream.mjs', 'hooks/protocol.mjs', 'hooks/schemas.mjs',
    'hooks/register.test.ts', 'launcher/aeth-ext', 'bin/aeth-ext-setup', 'lib/setup.mjs', 'skills/setup/SKILL.md',
  ]) assert.ok(fs.existsSync(path.join(PLUGIN, piece)), piece)
})

test('R9: the real meteredStep of the aether mod still records only when the result carries a usage', () => {
  const source = read(ROOT, 'plugins', 'aether', 'hooks', 'register.js')
  const start = source.indexOf('async function* meteredStep(')
  assert.ok(start >= 0, 'meteredStep exists')
  const body = source.slice(start, start + 1200)
  assert.match(body, /const result = yield\* next\(e\)/)
  assert.match(body, /const usage = result && result\.usage/)
  assert.match(body, /if \(usage\) \{/)
  assert.match(body, /state\.entries\.push\(/)
  // The fake aether plugin of hooks/register.test.ts copies this rule: a change here must change it.
  const fake = read(PLUGIN, 'hooks', 'register.test.ts')
  assert.match(fake, /if \(result && result\.usage\)/)
})

test('R9: the module gives the engine usage null on every step it answers', () => {
  const module = read(PLUGIN, 'hooks', 'register.mjs')
  assert.match(module, /usage:\s*null/)
  assert.doesNotMatch(module, /usage:\s*(?:final|finalResult|result)\.usage/)
})
```

**Acceptance:**
- `node --test tests/aether-ext-plugin.test.js` passes, and `npm test` passes in full.
- The test fails if a file of the plugin names `router`, imports outside the plugin, or asks the network with `fetch(`; and if the `meteredStep` of the `aether` mod stops recording only on a present `usage`.
