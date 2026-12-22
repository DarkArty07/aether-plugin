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
  assert.deepEqual(off.notices, ['[aether-ext notice: an image of type image/png was not sent: this model does not receive images.]'])
})

// The notices of one attachment that is not sent. The request carries the same text in its place.
async function noticesOf(block, images = true) {
  const { toResponsesInput } = await load()
  const { input, notices } = toResponsesInput([{ role: 'user', content: [block] }], { model: MODEL, images, opaque: [] })
  assert.deepEqual(input[0].content, notices.map((text) => ({ type: 'input_text', text })))
  return notices
}

test('395: sin capacidad de imágenes el aviso dice eso, con el tipo de la imagen o el de la extensión de su URL', async () => {
  const off = (type) => [`[aether-ext notice: an image of type ${type} was not sent: this model does not receive images.]`]
  for (const [url, type] of [
    ['https://x.test/y.png', 'image/png'],
    ['https://x.test/y.jpg', 'image/jpeg'],
    ['https://x.test/y.JPEG?sig=a.b#z', 'image/jpeg'],
    ['https://x.test/y.gif#frame', 'image/gif'],
    ['https://x.test/y.webp', 'image/webp'],
    ['https://x.test/y.bmp', 'image/bmp'],
    ['https://x.test/y.svg', 'image/svg+xml'],
    ['https://x.test/y', 'unknown'],
    ['https://x.test/y.png/view', 'unknown'],
    ['https://x.test/y.pdf', 'unknown'],
  ]) {
    assert.deepEqual(await noticesOf({ type: 'image', source: { type: 'url', url } }, false), off(type), url)
  }
  // The capability is the reason whatever the format is; the format is the reason only for a model that receives images.
  const bmp = { type: 'image', source: { type: 'base64', media_type: 'image/bmp', data: 'BBBB' } }
  assert.deepEqual(await noticesOf(bmp, false), off('image/bmp'))
  assert.deepEqual(await noticesOf(bmp), ['[aether-ext notice: an image of type image/bmp was not sent: only png, jpeg, gif and webp images reach this model.]'])
})

test('395: un documento de texto del que solo llega la URL avisa que falta su contenido; con otro tipo, el motivo es el tipo', async () => {
  const document = (source) => ({ type: 'document', title: 'notes', source })
  const notice = (type, reason) => [`[aether-ext notice: the document "notes" (${type}) was not sent: ${reason}.]`]
  for (const [url, type] of [
    ['https://x.test/notes.txt', 'text/plain'],
    ['https://x.test/README.MD?raw=1', 'text/markdown'],
    ['https://x.test/t.csv', 'text/csv'],
    ['https://x.test/d.json', 'application/json'],
    ['https://x.test/p.html#top', 'text/html'],
  ]) {
    assert.deepEqual(await noticesOf(document({ type: 'url', url })), notice(type, 'only its URL was given, without its content'), url)
  }
  const wrongType = 'only text documents reach this model'
  assert.deepEqual(await noticesOf(document({ type: 'url', url: 'https://x.test/d.pdf' })), notice('application/pdf', wrongType))
  assert.deepEqual(await noticesOf(document({ type: 'url', url: 'https://x.test/d' })), notice('application/octet-stream', wrongType))
  assert.deepEqual(await noticesOf(document({ type: 'base64', media_type: 'application/pdf', data: 'JVBER' })), notice('application/pdf', wrongType))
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

test('terminal sin separador final y negativa conservan el texto', async () => {
  const item = { type: 'message', content: [{ type: 'refusal', refusal: 'No puedo.' }] }
  const stream = sse([['response.completed', { response: { output: [item] } }]]).trimEnd()
  const { emitted, result } = await decode(stream)
  assert.equal(result.answer, 'No puedo.')
  assert.deepEqual(emitted.filter(e => e.kind === 'text').map(e => e.text), ['No puedo.'])
})

test('documento mixto conserva texto y avisa por partes no enviables', async () => {
  const { toResponsesInput } = await load()
  const result = toResponsesInput([{ role: 'user', content: [{ type: 'document', source: { type: 'content', content: [{ type: 'text', text: 'antes' }, { type: 'image' }, { type: 'text', text: 'después' }] } }] }], {})
  const serialized = JSON.stringify(result)
  assert.match(serialized, /antes/)
  assert.match(serialized, /después/)
  assert.equal(result.notices.length, 1)
  assert.ok(result.input[0].content.some(part => part.text === result.notices[0]))
})

test('omisiones distintas conservan posición y orden', async () => {
  const { toResponsesInput } = await load()
  const r = toResponsesInput([{ role: 'user', content: [{ type: 'document', source: { type: 'content', content: [{ type: 'text', text: 'A' }, { type: 'image' }, { type: 'image' }, { type: 'text', text: 'B' }] } }] }], {})
  assert.equal(r.notices.length, 2)
  assert.notEqual(r.notices[0], r.notices[1])
  assert.deepEqual(r.input[0].content.map(p => p.text), ['A', ...r.notices, 'B'])
})

test('terminal añade negativa tras otro ítem y eventos repetidos no duplican', async () => {
  const refusal = { id: 'ref', type: 'message', content: [{ type: 'refusal', refusal: 'No.' }] }
  const { emitted, result } = await decode(sse([done(0, COMMENT), done(0, COMMENT), ['response.completed', { response: { output: [COMMENT, refusal] } }]]))
  assert.equal(result.answer, 'I will look.No.')
  assert.deepEqual(result.items, [COMMENT, refusal])
  assert.equal(emitted.filter(e => e.kind === 'text').map(e => e.text).join(''), result.answer)
})

test('EOF terminal y errores sin separador', async () => {
  for (const suffix of ['', '\n']) {
    const success = sse([['response.completed', { response: { output: [COMMENT] } }]]).trimEnd() + suffix
    assert.equal((await decode(success)).result.answer, 'I will look.')
    for (const type of ['response.failed', 'response.incomplete']) {
      assert.ok((await decode(sse([[type, { response: {} }]]).trimEnd() + suffix)).result.error)
    }
    assert.ok((await decode('data: {"type":"response.completed"' + suffix)).result.error)
    assert.ok((await decode(sse([done(0, COMMENT)]).trimEnd() + suffix)).result.error)
  }
})

test('documentos iguales identifican sus omisiones por posición en la petición', async () => {
  const { toResponsesInput } = await load()
  const doc = { type: 'document', source: { type: 'content', content: [{ type: 'image' }] } }
  const r = toResponsesInput([{ role: 'user', content: [doc, doc] }], {})
  assert.equal(r.notices.length, 2)
  assert.deepEqual(r.input[0].content.map(part => part.text), r.notices)
})

const message = (id, ...content) => ({ id, type: 'message', role: 'assistant', content })
const outputText = (text) => ({ type: 'output_text', text })
const refusal = (text) => ({ type: 'refusal', refusal: text })
const delta = (output_index, content_index, text, sequence_number, type = 'output_text') =>
  [`response.${type}.delta`, { output_index, content_index, delta: text, sequence_number }]
const completed = (...output) => ['response.completed', { response: { output } }]
const visible = (emitted) => emitted.filter((event) => event.kind === 'text').map((event) => event.text).join('')

async function checkOrderedStream(prefix, tail, expectedPrefix, expectedAnswer, expectedItems) {
  const { createResponsesDecoder } = await load()
  for (const ending of ['', '\n', '\n\n']) {
    for (const size of [1, 11, Infinity]) {
      const events = []
      const decoder = createResponsesDecoder((event) => events.push(event))
      const feed = (text) => {
        for (let i = 0; i < text.length; i += size) decoder.feed(text.slice(i, i + size))
      }
      feed(sse(prefix))
      assert.equal(visible(events), expectedPrefix)
      feed(sse(tail).trimEnd() + ending)
      const result = decoder.finish()
      assert.equal(result.answer, expectedAnswer)
      assert.equal(visible(events), result.answer)
      assert.deepEqual(result.items, expectedItems)
      assert.equal(events.filter((event) => event.kind === 'tool').length, expectedItems.filter((item) => item.type === 'function_call').length)
    }
  }
}

test('emite el primer prefijo y espera a completar la parte anterior antes de emitir la siguiente', async () => {
  const msg = message('one', outputText('AB'), outputText('C'))
  await checkOrderedStream([delta(0, 0, 'A'), delta(0, 1, 'C')], [completed(msg)], 'A', 'ABC', [msg])
})

test('retiene un output completo hasta que el terminal resuelve el índice anterior', async () => {
  const first = message('first', outputText('A'))
  const second = message('second', outputText('B'))
  await checkOrderedStream([delta(1, 0, 'B'), done(1, second)], [completed(first, second)], '', 'AB', [first, second])
})

test('el razonamiento anterior permite streaming y los huecos dispersos se liberan al terminar', async () => {
  const msg = message('one', outputText('AB'))
  const far = message('far', refusal('No.'))
  await checkOrderedStream([
    ['response.output_item.added', { output_index: 0, item: { type: 'reasoning', id: REASONING.id } }],
    delta(1, 0, 'A'), delta(1, 1000000000, 'discarded'),
    done(1000000000, far), done(1000000001, CALL_A), done(1000000002, CALL_A),
  ], [done(0, REASONING), done(1, msg), completed()], 'A', 'ABNo.', [REASONING, msg, far, CALL_A])
})

test('concilia refusals, números de secuencia incluidos cero y deltas tardíos por parte e ítem', async () => {
  const msg = message('one', refusal('NN'), outputText('Texto'), refusal('No.'))
  const last = message('last', refusal('Fin.'))
  await checkOrderedStream([
    delta(0, 0, 'N', 0, 'refusal'), delta(0, 0, 'N', 0, 'refusal'), delta(0, 0, 'N', 1, 'refusal'),
    delta(0, 1, 'Texto', 2),
  ], [
    ['response.content_part.done', { output_index: 0, content_index: 0, part: refusal('NN') }],
    delta(0, 0, 'late', 3, 'refusal'), done(0, msg), delta(0, 2, 'late', 4, 'refusal'),
    completed(msg, last),
  ], 'NN', 'NNTextoNo.Fin.', [msg, last])
})

test('un estado terminal fallido o una trama truncada impide el stop y el estado', async () => {
  const events = ['response.failed', 'response.incomplete', 'response.cancelled', 'response.error', 'error']
    .map((type) => [type, {}])
  for (const type of ['response.completed', 'response.done']) {
    for (const status of ['failed', 'incomplete', 'cancelled']) events.push([type, { response: { status } }])
  }
  const success = sse([completed(COMMENT)])
  const transcripts = [
    ...events.map((event) => sse([done(0, COMMENT), event])),
    sse([done(0, COMMENT)]) + 'data: {"type":',
    success + 'data: {"type":',
  ]
  for (const transcript of transcripts) {
    for (const ending of ['', '\n', '\n\n']) {
      for (const size of [3, Infinity]) {
        const { emitted, result } = await decode(transcript.trimEnd() + ending, size)
        assert.ok(result.error, transcript)
        assert.equal(result.items, undefined)
        assert.equal(emitted.some((event) => event.kind === 'stop'), false)
      }
    }
  }
})

test('una parte confirmada libera la siguiente antes del fin del ítem', async () => {
  const msg = message('one', outputText('AB'), refusal('No.'))
  await checkOrderedStream([
    delta(0, 0, 'A'), delta(0, 1, 'N', 1, 'refusal'),
    ['response.output_text.done', { output_index: 0, content_index: 0, text: 'AB' }],
  ], [done(0, msg), completed()], 'ABN', 'ABNo.', [msg])
})

test('un terminal parcial no mueve ni reemplaza ítems completos al repetir su id', async () => {
  const msg = message('one', refusal('No.'))
  await checkOrderedStream([
    done(2, msg), done(2, message('other', outputText('Repetición'))), done(3, CALL_A),
  ], [completed(msg)], '', 'No.', [msg, CALL_A])
})

const added = (output_index, item) => ['response.output_item.added', { output_index, item }]

async function checkRefused(prefix, tail, expectedPrefix) {
  for (const ending of ['', '\n', '\n\n']) {
    for (const size of [1, 7, Infinity]) {
      const { emitted, result } = await decode(sse([...prefix, ...tail]).trimEnd() + ending, size)
      assert.ok(result.error, JSON.stringify(tail))
      assert.equal(result.items, undefined)
      assert.equal(emitted.some((event) => event.kind === 'stop'), false)
      assert.equal(visible(emitted), expectedPrefix)
      assert.ok(emitted.filter((event) => event.kind === 'tool').length <= 1)
    }
  }
}

test('un terminal parcial conserva una vez y en orden lo completo y lo adicional', async () => {
  const a = message('a', outputText('A'))
  const b = message('b', refusal('B'))
  await checkOrderedStream([done(0, a)], [completed(b)], 'A', 'AB', [a, b])
  await checkOrderedStream([done(0, a), done(0, a)], [completed(a, b, a)], 'A', 'AB', [a, b])
  await checkOrderedStream([done(1, b)], [completed(a, b)], '', 'AB', [a, b])
  await checkOrderedStream([done(0, a), done(1, CALL_A)], [completed(CALL_A, b)], 'A', 'AB', [a, CALL_A, b])
  await checkOrderedStream([done(0, a)], [completed(CALL_A)], 'A', 'A', [a, CALL_A])
  // The indexes that added, a delta or done gave an id hold the terminal item with that id.
  await checkOrderedStream([added(2, { id: 'b', type: 'message' }), done(0, a)], [completed(b)], 'A', 'AB', [a, b])
  await checkOrderedStream([
    done(0, a), ['response.refusal.delta', { output_index: 2, content_index: 0, item_id: 'b', delta: 'B' }],
  ], [completed(b)], 'A', 'AB', [a, b])
})

test('un terminal parcial que no se puede conciliar da error sin inventar ni duplicar', async () => {
  const a = message('a', outputText('A'))
  const b = message('b', refusal('B'))
  const c = message('c', outputText('C'))
  const call = { type: 'function_call', call_id: 'call_A', name: 'Bash', arguments: '{}' }
  await checkRefused([done(0, a), done(2, c)], [completed(b)], 'A')
  await checkRefused([done(0, a), done(1000000000000000, c)], [completed(b)], 'A')
  await checkRefused([done(0, a)], [completed(b, a)], 'A')
  await checkRefused([done(0, a), delta(2, 0, 'B')], [completed(b)], 'A')
  await checkRefused([done(0, call)], [completed(call)], '')
})

test('una salida visible sin ítem completo tras el terminal da error; el razonamiento sin texto no', async () => {
  const a = message('a', outputText('A'))
  await checkRefused([done(0, a), delta(2, 0, 'B')], [completed()], 'A')
  await checkRefused([done(0, a), delta(1000000000000000, 0, 'B')], [completed()], 'A')
  await checkRefused([delta(0, 0, 'A')], [completed()], 'A')
  await checkRefused([added(0, { id: 'fc', type: 'function_call' }), done(1, a)], [completed()], '')
  await checkRefused([added(0, { id: 'm', type: 'message' }), done(1, a)], [completed()], '')
  await checkOrderedStream([added(0, { id: 'rs', type: 'reasoning' }), done(1, a)], [completed()], 'A', 'A', [a])
})

test('un segundo terminal fallido tras uno exitoso prevalece, también sin salto final', async () => {
  const firsts = [completed(COMMENT), ['response.done', { response: { status: 'completed', output: [COMMENT] } }]]
  for (const first of firsts) {
    for (const type of ['response.completed', 'response.done']) {
      for (const status of ['failed', 'incomplete', 'cancelled']) {
        for (const ending of ['', '\n', '\n\n']) {
          for (const size of [3, Infinity]) {
            const transcript = sse([done(0, COMMENT), first, [type, { response: { status } }]]).trimEnd() + ending
            const { emitted, result } = await decode(transcript, size)
            assert.match(result.error || '', new RegExp(status))
            assert.equal(result.items, undefined)
            assert.equal(emitted.some((event) => event.kind === 'stop'), false)
          }
        }
      }
    }
  }
})


test('ToolSearch results preserve references and mark unknown blocks', async () => {
  const { toResponsesInput } = await load()
  const messages = [
    { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'ToolSearch', input: {} }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: [{ type: 'tool_reference', tool_name: 'Read' }, { type: 'tool_reference', tool_name: 'Write' }, { type: 'mystery', secret: 'private' }] }] },
  ]
  const result = toResponsesInput(messages, { images: false })
  assert.equal(result.input[1].output, 'Tool loaded: Read\nTool loaded: Write\n[Block mystery omitted]')
  assert.ok(result.notices.some((notice) => notice.includes('mystery')))
  assert.ok(!JSON.stringify(result).includes('private'))
})

test('395: un resultado de herramienta con error pasa su texto y su imagen tal cual, sin prefijo ni campo de más', async () => {
  const { toResponsesInput } = await load()
  const failed = (tool_use_id, content) => ({ type: 'tool_result', tool_use_id, is_error: true, content })
  const { input, notices } = toResponsesInput([
    { role: 'user', content: 'go' },
    { role: 'assistant', content: ['a', 'b', 'c'].map((id) => ({ type: 'tool_use', id, name: 'Bash', input: {} })) },
    { role: 'user', content: [
      failed('a', 'Exit code 1\nboom'),
      failed('b', [{ type: 'text', text: 'no such ' }, { type: 'text', text: 'file' }]),
      failed('c', [{ type: 'text', text: 'screen' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }]),
    ] },
  ], { model: MODEL, images: true, opaque: [] })
  assert.deepEqual(notices, [])
  assert.deepEqual(input.filter((item) => item.type === 'function_call_output'), [
    { type: 'function_call_output', call_id: 'a', output: 'Exit code 1\nboom' },
    { type: 'function_call_output', call_id: 'b', output: 'no such file' },
    { type: 'function_call_output', call_id: 'c', output: [{ type: 'input_text', text: 'screen' }, { type: 'input_image', image_url: 'data:image/png;base64,AAAA' }] },
  ])
})

const TURN = {
  status: 'completed',
  usage: { input_tokens: 100, output_tokens: 20, input_tokens_details: { cached_tokens: 40 } },
  output: [REASONING, COMMENT, CALL_A],
}

test('395: response.done es el mismo terminal que response.completed: elementos, uso, texto, llamada y stop', async () => {
  const alias = await decode(sse([['response.done', { response: TURN }]]))
  assert.deepEqual(alias.result, {
    answer: 'I will look.',
    toolUses: [{ name: 'Bash', input: { command: 'ls' } }],
    stopReason: 'tool_use',
    usage: { input_tokens: 60, cache_read_input_tokens: 40, cache_creation_input_tokens: 0, output_tokens: 20 },
    items: [REASONING, COMMENT, CALL_A],
  })
  assert.deepEqual(alias.emitted.map((event) => event.kind), ['text', 'tool', 'input', 'stop'])
  assert.deepEqual(alias, await decode(sse([['response.completed', { response: TURN }]])))
})

test('395: [DONE] se ignora: no estropea un flujo completo ni cierra uno que no tuvo terminal', async () => {
  const body = sse([done(0, COMMENT), completed()])
  const clean = await decode(body)
  assert.equal(clean.result.answer, 'I will look.')
  for (const ending of ['data: [DONE]', 'data: [DONE]\n', 'data: [DONE]\n\n', 'data:[DONE]\r\n\r\n']) {
    for (const size of [1, 5, Infinity]) assert.deepEqual(await decode(body + ending, size), clean, JSON.stringify(ending))
  }
  const open = await decode(sse([done(0, COMMENT)]) + 'data: [DONE]\n\n')
  assert.deepEqual(open.result, { error: 'the stream ended before response.completed' })
  assert.equal(open.emitted.some((event) => event.kind === 'stop'), false)
})

test('395: un flujo con CRLF da lo mismo que con LF, cortado en cualquier sitio y sin su separador final', async () => {
  const body = sse([
    delta(0, 0, 'I will ', 0), delta(0, 0, 'look.', 1), done(0, COMMENT), done(1, CALL_A),
    ['response.completed', { response: { usage: TURN.usage, output: [] } }],
  ])
  const crlf = body.replaceAll('\n', '\r\n')
  for (const size of [1, 2, 3, 7, Infinity]) {
    const { emitted, result } = await decode(body, size)
    assert.equal(result.answer, 'I will look.')
    // From the whole separator (\r\n\r\n) down to none of it.
    for (const missing of [0, 1, 2, 3, 4]) {
      assert.deepEqual(await decode(crlf.slice(0, crlf.length - missing), size), { emitted, result }, `${size} ${missing}`)
    }
  }
})

test('395: un esfuerzo vacío no se envía: reasoning va vacío, como con auto', async () => {
  const { buildResponsesBody } = await load()
  const reasoning = (effort) => buildResponsesBody({ model: MODEL, instructions: 'SYS', input: [], tools: [], effort }).reasoning
  for (const effort of ['', undefined, null]) assert.deepEqual(reasoning(effort), {}, String(effort))
  assert.deepEqual(reasoning('none'), { effort: 'none' })
})
