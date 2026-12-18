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
