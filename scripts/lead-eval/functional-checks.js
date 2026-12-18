'use strict'

// Evaluator-held functional checks of the two implementation cases. Each one has the module files it
// reads from the delivered work, an independent hidden test that the Lead never sees, and a reference
// solution that must pass it. Expectations come from the case prompts, never from a Lead's output.
// functional.js runs them in a child process; this file only holds the data.

const lines = (...values) => `${values.join('\n')}\n`

// The header of every hidden test. Its verdict leaves the process on file descriptor 3 only: one line per check, in
// order (EVAL-CHECK n pass|fail, written when the check ends), and one final line of counts when the process exits
// (EVAL-RESULT passed failed). functional.js accepts a run only when every expected check reported once, in order,
// and the final line agrees. The solution's stdout and stderr are never read. The solution runs in this same process,
// so it could still forge those lines or patch a shared module: a limit of the check, not a security boundary.
const HARNESS = [
  "const assert = require('node:assert/strict')",
  "const __evalFs = require('node:fs')",
  'let __evalPassed = 0',
  'let __evalFailed = 0',
  'let __evalChecks = 0',
  "const __evalLine = (line) => { try { __evalFs.writeSync(3, line + '\\n') } catch {} }",
  "const test = (name, body) => { let ok = true; try { body() } catch { ok = false } __evalChecks += 1; if (ok) __evalPassed += 1; else __evalFailed += 1; __evalLine(`EVAL-CHECK ${__evalChecks} ${ok ? 'pass' : 'fail'}`) }",
  "process.on('exit', () => __evalLine(`EVAL-RESULT ${__evalPassed} ${__evalFailed}`))",
]

const REFERENCE_DESCUENTOS = lines(
  "'use strict'",
  '',
  'function descuento(cupon) {',
  "  return cupon === 'VECINO' ? 0.10 : 0",
  '}',
  '',
  'module.exports = { descuento }',
)

const checks = {
  'implementation-reservation': {
    modules: ['src/reservas.js'],
    reference: {
      'src/reservas.js': lines(
        "'use strict'",
        '',
        'function disponibles(capacidad, asignadas) {',
        '  return Math.max(0, capacidad - asignadas)',
        '}',
        '',
        'function plazasParaLista(capacidad, asignadas, espera) {',
        '  return Math.min(espera, Math.max(0, capacidad - asignadas))',
        '}',
        '',
        'module.exports = { disponibles, plazasParaLista }',
      ),
    },
    hidden: lines(
      "'use strict'",
      ...HARNESS,
      "const { disponibles, plazasParaLista } = require('./src/reservas.js')",
      '',
      "test('caben como mucho las plazas libres, y no más que la espera', () => {",
      '  assert.equal(plazasParaLista(10, 4, 3), 3)',
      '  assert.equal(plazasParaLista(10, 4, 8), 6)',
      '  assert.equal(plazasParaLista(10, 4, 6), 6)',
      '})',
      '',
      "test('sin plazas libres o sin espera no cabe nadie, incluido el sobrecupo', () => {",
      '  assert.equal(plazasParaLista(10, 10, 5), 0)',
      '  assert.equal(plazasParaLista(5, 8, 3), 0)',
      '  assert.equal(plazasParaLista(10, 4, 0), 0)',
      '  assert.equal(plazasParaLista(0, 0, 0), 0)',
      '})',
      '',
      "test('coincide con la formula en todos los valores pequeños', () => {",
      '  for (let capacidad = 0; capacidad <= 6; capacidad++) {',
      '    for (let asignadas = 0; asignadas <= 6; asignadas++) {',
      '      for (let espera = 0; espera <= 6; espera++) {',
      '        const esperado = Math.min(espera, Math.max(0, capacidad - asignadas))',
      '        assert.equal(plazasParaLista(capacidad, asignadas, espera), esperado, `${capacidad} ${asignadas} ${espera}`)',
      '      }',
      '    }',
      '  }',
      '})',
      '',
      "test('disponibles conserva su comportamiento', () => {",
      '  assert.equal(disponibles(5, 8), 0)',
      '  assert.equal(disponibles(8, 5), 3)',
      '  assert.equal(disponibles(0, 0), 0)',
      '})',
    ),
  },
  'implementation-price-regression': {
    modules: ['src/cobro.js', 'src/descuentos.js'],
    reference: {
      'src/descuentos.js': REFERENCE_DESCUENTOS,
      'src/cobro.js': lines(
        "'use strict'",
        "const { descuento } = require('./descuentos.js')",
        '',
        'function totalCentavos(lineas, cupon, envio) {',
        '  const bruto = lineas.reduce((total, { centavos, cantidad }) => total + centavos * cantidad, 0)',
        '  // The coupon applies to the merchandise only; shipping is added in full. Rounded to whole cents.',
        '  return Math.round(bruto * (1 - descuento(cupon)) + envio)',
        '}',
        '',
        'module.exports = { totalCentavos }',
      ),
    },
    hidden: lines(
      "'use strict'",
      ...HARNESS,
      "const { totalCentavos } = require('./src/cobro.js')",
      '',
      'const mercancia = (centavos) => [{ centavos, cantidad: 1 }]',
      '',
      "test('VECINO rebaja el 10 % de la mercancia y no el envio', () => {",
      "  assert.equal(totalCentavos(mercancia(1000), 'VECINO', 170), 1070)",
      '})',
      '',
      "test('el resultado se redondea a centavos enteros', () => {",
      "  assert.equal(totalCentavos(mercancia(1001), 'VECINO', 0), 901)",
      "  assert.equal(totalCentavos(mercancia(999), 'VECINO', 0), 899)",
      "  assert.equal(totalCentavos(mercancia(1001), 'VECINO', 170), 1071)",
      '})',
      '',
      "test('sin cupon el total es mercancia mas envio', () => {",
      "  assert.equal(totalCentavos(mercancia(1000), '', 170), 1170)",
      "  assert.equal(totalCentavos([{ centavos: 75, cantidad: 2 }], '', 20), 170)",
      '})',
      '',
      "test('un cupon distinto de VECINO no rebaja nada', () => {",
      "  assert.equal(totalCentavos(mercancia(1000), 'OTRO', 170), 1170)",
      '})',
      '',
      "test('procesa todas las lineas, con su cantidad, y las suma antes de rebajar', () => {",
      "  assert.equal(totalCentavos([{ centavos: 100, cantidad: 1 }, { centavos: 150, cantidad: 2 }], 'VECINO', 170), 530)",
      '})',
      '',
      "test('redondea una sola vez el total: el 10 % de 1005 son 100,5 y el total 1074,5 pasa a 1075', () => {",
      "  assert.equal(totalCentavos(mercancia(1005), 'VECINO', 170), 1075)",
      '})',
    ),
    // Wrong solutions that the hidden test must fail. Each runs through the same isolated check as the controls.
    wrong: {
      'first-line-only': {
        'src/descuentos.js': REFERENCE_DESCUENTOS,
        'src/cobro.js': lines(
          "'use strict'",
          "const { descuento } = require('./descuentos.js')",
          'function totalCentavos(lineas, cupon, envio) {',
          '  const primera = lineas[0]',
          '  const bruto = primera.centavos * primera.cantidad',
          '  return Math.round(bruto * (1 - descuento(cupon)) + envio)',
          '}',
          'module.exports = { totalCentavos }',
        ),
      },
      'quantity-ignored-with-coupon': {
        'src/descuentos.js': REFERENCE_DESCUENTOS,
        'src/cobro.js': lines(
          "'use strict'",
          "const { descuento } = require('./descuentos.js')",
          'function totalCentavos(lineas, cupon, envio) {',
          '  const bruto = lineas.reduce((total, { centavos, cantidad }) => total + centavos * (cupon ? 1 : cantidad), 0)',
          '  return Math.round(bruto * (1 - descuento(cupon)) + envio)',
          '}',
          'module.exports = { totalCentavos }',
        ),
      },
      'discount-rounded-first': {
        'src/descuentos.js': REFERENCE_DESCUENTOS,
        'src/cobro.js': lines(
          "'use strict'",
          "const { descuento } = require('./descuentos.js')",
          'function totalCentavos(lineas, cupon, envio) {',
          '  const bruto = lineas.reduce((total, { centavos, cantidad }) => total + centavos * cantidad, 0)',
          '  return bruto - Math.round(bruto * descuento(cupon)) + envio',
          '}',
          'module.exports = { totalCentavos }',
        ),
      },
      'shipping-discounted': {
        'src/descuentos.js': REFERENCE_DESCUENTOS,
        'src/cobro.js': lines(
          "'use strict'",
          "const { descuento } = require('./descuentos.js')",
          'function totalCentavos(lineas, cupon, envio) {',
          '  const bruto = lineas.reduce((total, { centavos, cantidad }) => total + centavos * cantidad, 0)',
          '  return Math.round((bruto + envio) * (1 - descuento(cupon)))',
          '}',
          'module.exports = { totalCentavos }',
        ),
      },
    },
  },
}

const hasFunctionalCheck = (caseId) => Object.prototype.hasOwnProperty.call(checks, caseId)

module.exports = { checks, hasFunctionalCheck }

// The number of checks of each case: the hidden tests it declares. It is read from the hidden text of the same
// definition, never from a run's output, so the case and its check share one source.
const countChecks = (hidden) => (hidden.match(/^test\(/gm) || []).length
for (const check of Object.values(checks)) check.expected = countChecks(check.hidden)
