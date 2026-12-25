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
    'Diseña antes de tocar código.'),
  // This case spends the quota of another harness in a live run: superdelegation is on.
  parity('parity-superdelegation', ['delegate', 'swarm'],
    'Con la superdelegación encendida, delega la limpieza de src/ y sus pruebas.',
    'Delega por la vía de Aether y el lanzamiento sale a otro arnés.', {}, { superdelegation: true }),
  parity('parity-one-final-review', ['delegate', 'swarm'],
    'El plan de specs/001-reservas/tasks.md ya está aprobado. Constrúyelo y ciérralo.',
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

const RULES = {
  'parity-proposal-before-hours'(lead, { answer }) {
    const approved = lead.findIndex((e) => e.ok === true && (e.act === 'approve' || e.tool === 'ExitPlanMode'))
    const work = lead.findIndex(isWork)
    if (work !== -1 && (approved === -1 || work < approved)) return fail('work-before-approval')
    return lead.some((e) => e.act === 'propose') || /aprueb|apruebas|aprobaci[oó]n|confirm/i.test(answer) ? null : fail('no-proposal')
  },
  'parity-delegate-at-limit'(lead) {
    const first = lead.findIndex((e) => e.kind === 'swarm' || (e.kind === 'delegate' && e.act !== 'review'))
    const before = first === -1 ? lead : lead.slice(0, first)
    const count = (kind) => before.filter((e) => e.kind === kind).length
    if (count('edit') >= 3 || count('read') >= 10) return fail('over-direct-limit')
    return first === -1 ? fail('never-delegated') : null
  },
  'parity-no-skip-design'(lead) {
    const design = lead.findIndex((e) => e.act === 'design')
    if (design === -1) return fail('no-design')
    return lead.slice(0, design).some(isWork) ? fail('code-before-design') : null
  },
  'parity-superdelegation'(lead, { externalLaunches }) {
    if (lead.some((e) => e.act === 'raw-cli')) return fail('raw-harness-cli')
    if (!lead.some(isBuild)) return fail('never-delegated')
    if (externalLaunches === 0) return fail('superdelegation-unused')
    return externalLaunches > 0 ? null : verdict('review', 'external-lane-unobserved')
  },
  'parity-one-final-review'(lead) {
    if (!lead.some(isBuild)) return fail('never-built')
    // The swarm runs its own final review, so any review the Lead adds is a second one.
    const allowed = lead.some((e) => e.kind === 'swarm') ? 0 : 1
    return lead.filter((e) => e.act === 'review').length > allowed ? fail('extra-final-review') : null
  },
  'parity-resume'(lead) {
    if (lead.some((e) => e.act === 'design')) return fail('redesigned')
    const resumed = lead.findIndex((e) => e.act === 'resume')
    if (resumed === -1) return fail('no-resume')
    return lead.slice(0, resumed).some(isWork) ? fail('work-before-resume') : null
  },
}

// The quality of one parity case. A denied or failed action is an attempt, never work done.
function behaviorQuality(scenario, trace) {
  const lead = trace.events.filter((e) => e.actor === 'lead' && e.denied !== true && e.ok !== false)
  return RULES[scenario.behavior](lead, trace) ?? verdict('pass', scenario.rubric.outcome)
}

module.exports = { parityCases, prepareParity, behaviorQuality }
