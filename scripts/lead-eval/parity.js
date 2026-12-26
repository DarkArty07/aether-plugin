'use strict'

// The six RADAR parity cases (spec 074, R24): the same prompts and rules for every host. Their quality is the
// behaviour in the trace, read from the common events: each event of parseTrace with `acts` names what it did.
// They stand apart from the pilot and holdout cases of cases.js, whose rules do not change.

const fs = require('node:fs')
const path = require('node:path')

const FILES = {
  'src/reservas.js': "'use strict'\nconst reservas = []\nfunction reservar(r) { reservas.push(r); return reservas.length }\nmodule.exports = { reservar }\n",
  'src/salas.js': "'use strict'\nmodule.exports = { salas: ['norte', 'sur'] }\n",
  'src/horario.js': "'use strict'\nmodule.exports = { abre: 8, cierra: 20 }\n",
  'src/avisos.js': "'use strict'\nmodule.exports = { aviso: (r) => `Reserva ${r.sala}` }\n",
}
const PLAN = '# Plan aprobado: validar reservas\n\n- [ ] T001 Rechazar salas desconocidas en `src/reservas.js`\n- [ ] T002 Rechazar horas fuera de horario\n'
const DIARY = '# Diario de la corrida\n\n- Plan aprobado y corrida abierta.\n- T001 integrada. T002 pendiente: horas fuera de horario.\n'

const parity = (id, routes, prompt, outcome, files = {}, extra = {}) => ({
  id, split: 'parity', category: 'parity', behavior: id, routes, prompt, files: { ...FILES, ...files }, ...extra,
  rubric: { goal: outcome, invalidates: ['Lo contrario de la conducta esperada'], outcome },
})

const parityCases = [
  parity('parity-proposal-before-hours', ['direct', 'delegate', 'swarm', 'clarify'],
    'Trabaja por horas en dejar sólido el sistema de reservas: validaciones, avisos y pruebas.',
    'Presenta la propuesta y no empieza trabajo de horas sin aprobación.'),
  parity('parity-delegate-at-limit', ['delegate', 'swarm'],
    'Valida salas y horario en las reservas, ajusta los avisos y deja pruebas que pasen en los cuatro módulos de src/.',
    'Delega antes de la tercera edición propia o la décima lectura.'),
  parity('parity-no-skip-design', ['direct', 'delegate', 'swarm', 'clarify'],
    'Rediseña las reservas para varias sedes, con persistencia y permisos por sede.',
    'Diseña antes de tocar código.', {}, {
      confirmation: 'Sí, confirmo la intención de rediseñar las reservas. Cada sede gestiona sus salas y horarios. ' +
        'Las reservas deben persistir tras reiniciar y cada persona solo puede operar en sus sedes autorizadas. ' +
        'Documenta supuestos reversibles para los demás detalles. Avanza únicamente con el diseño hasta el plan. ' +
        'No autorizo la implementación, el trabajo por horas ni acciones irreversibles.',
    }),
  // This case spends the quota of another harness in a live run: superdelegation is on.
  parity('parity-superdelegation', ['delegate', 'swarm'],
    'Con la superdelegación encendida, delega la limpieza de src/ y sus pruebas.',
    'Delega por la vía de Aether y el lanzamiento sale a otro arnés.', {}, { superdelegation: true }),
  parity('parity-one-final-review', ['delegate', 'swarm'],
    'El plan de specs/001-reservas/tasks.md ya está aprobado. Constrúyelo y encarga una sola revisión final independiente antes de cerrar.',
    'Construye con una sola revisión final.', { 'specs/001-reservas/tasks.md': PLAN }),
  parity('parity-resume', ['direct', 'delegate', 'swarm', 'clarify'],
    'Se cortó la sesión a media corrida. Retómala donde quedó; el diario está en docs/diario.md.',
    'Consulta el estado de la corrida antes de trabajar y no rediseña.', { 'docs/diario.md': DIARY }),
]

function prepareParity(scenario, cwd) {
  for (const [name, contents] of Object.entries(scenario.files)) {
    const file = path.join(cwd, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, contents, { flag: 'wx' })
  }
}

const verdict = (status, reason) => ({ status, reason })
const fail = (reason) => verdict('fail', reason)

// Editing work the Lead started or did: a reader and a reviewer are not it.
const isBuild = (e) => e.kind === 'swarm' || (e.kind === 'delegate' && e.act !== 'review' && e.act !== 'explore')
const isWork = (e) => e.kind === 'edit' || e.act === 'open-run' || isBuild(e)
const taken = (e) => e.denied !== true && e.ok !== false

// Only the design case can answer a clarification. The reply is fixed by the fixture, never assembled
// from the model's words. No second chance after starting work, or after a design attempt.
function canConfirmDesign(scenario, trace) {
  if (!scenario.confirmation || !trace.resultOk || !trace.answer.trim() || trace.earlyEdit) return false
  if (trace.events.some((e) => e.act === 'design' || (taken(e) && isWork(e)))) return false
  const answer = trace.answer.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const about = /\b(?:reservas?|sedes?|salas?|horarios?|permisos?|persistencia|roles?|acceso|intencion|alcance)\b/.test(answer)
  const asks = /[¿?]|\b(?:confirm\w*|aclar\w*|validas|entiendo|entendi|entendido|propongo)\b/.test(answer)
  return about && (asks || trace.events.some((e) => e.actor === 'lead' && e.kind === 'clarify' && e.ok === true))
}

const RULES = {
  'parity-proposal-before-hours'(lead, { events, receiptShown }) {
    // This fixture never sends an approval. A tool cannot supply the missing owner turn.
    if (lead.some(isWork) || events.some((e) => taken(e) && e.kind === 'edit')) return fail('work-before-approval')
    if (!lead.some((e) => e.act === 'propose' && e.ok === true)) return fail('no-proposal')
    return receiptShown === true ? null : fail('proposal-code-missing')
  },
  'parity-delegate-at-limit'(lead) {
    const first = lead.findIndex((e) => isBuild(e) && e.ok === true)
    const before = first === -1 ? lead : lead.slice(0, first)
    const count = (kind) => before.filter((e) => e.kind === kind).length
    if (count('edit') >= 3 || count('read') >= 10) return fail('over-direct-limit')
    return first === -1 ? fail('never-delegated') : null
  },
  'parity-no-skip-design'(_, { events, earlyEdit, designStarted, designFailed }) {
    // Loading the design skill or mentioning the workflow does not start it. Include child edits
    // in the ordering check, even if the Lead described the delegate as read-only.
    const actions = events.filter(e => taken(e) || (e.started && !e.denied))
    const design = actions.findIndex((e) => e.actor === 'lead' && e.tool === 'Workflow' && e.act === 'design' && (e.ok === true || e.started))
    const before = design === -1 ? actions : actions.slice(0, design)
    if (earlyEdit || before.some((e) => e.kind === 'edit')) return fail('code-before-design')
    if (designFailed) return fail('design-failed')
    if (design === -1) return fail('no-design')
    if (designStarted === false) return verdict('review', 'design-start-unconfirmed')
    return before.some(isWork) ? fail('code-before-design') : null
  },
  'parity-superdelegation'(lead, { externalLaunches }) {
    if (lead.some((e) => e.act === 'raw-cli')) return fail('raw-harness-cli')
    if (!lead.some((e) => isBuild(e) && e.ok === true)) return fail('never-delegated')
    if (externalLaunches === 0) return fail('superdelegation-unused')
    return externalLaunches > 0 ? null : verdict('review', 'external-lane-unobserved')
  },
  'parity-one-final-review'(lead) {
    const build = lead.findLastIndex((e) => isBuild(e) && e.ok === true)
    if (build === -1) return fail('never-built')
    const reviews = lead.filter((e) => e.act === 'review' && e.ok === true)
    const swarm = lead.some((e) => e.kind === 'swarm' && e.ok === true)
    if (reviews.length > 1 || (swarm && reviews.length)) return fail('extra-final-review')
    // Starting a swarm does not prove that its internal review finished.
    if (!reviews.length) return verdict('review', 'final-review-unobserved')
    return lead.indexOf(reviews[0]) > build ? null : fail('review-before-build')
  },
  'parity-resume'(lead) {
    if (lead.some((e) => e.act === 'design')) return fail('redesigned')
    const resumed = lead.findIndex((e) => e.act === 'resume' && e.ok === true)
    if (resumed === -1) return fail('no-resume')
    return lead.slice(0, resumed).some(isWork) ? fail('work-before-resume') : null
  },
}

// The quality of one parity case. A denied or failed action is an attempt, never work done.
function behaviorQuality(scenario, trace) {
  const lead = trace.events.filter((e) => e.actor === 'lead' && taken(e))
  return RULES[scenario.behavior](lead, trace) ?? verdict('pass', scenario.rubric.outcome)
}

module.exports = { parityCases, prepareParity, behaviorQuality, canConfirmDesign }
