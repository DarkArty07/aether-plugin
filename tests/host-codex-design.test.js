'use strict'

// The design route on Codex CLI (spec 074, task 11), on the assembled artifact, with a fake `codex`. C1 and C2 were
// seen to fail against aether-codex 7d189a8, as the commit of this file records.

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { writePlan } = require('./helpers.js')
const { fixture, mcp, rollout } = require('./hosts/fixtures/codex/artifact.js')

const proposal = (route) => `# Propuesta
## Intención
«escribe el archivo»
## Criterios
- npm run check en verde
## Recursos
- 3 h, US$ 7
## Ruta
${route}
## Supuestos
- ninguno
## Qué esperará de ti
nada
## Costo y tiempo estimados
US$ 5, 2 h
`

const PLAN = `# Plan

## Aether Execution

- Test command: \`true\`
- Max agents: 8

### Task 1: One
**Aether:**
- Review: high — the fixture
- Area: a
- Owns: \`task-1.txt\`
- Depends on: none

Write task-1.txt.

**Acceptance:** the file exists.
`

const FEATURE = 'specs/001-toy'

async function approve(f, route) {
  const call = mcp(f)
  const said = rollout(f)
  said.owner('haz la propuesta')
  const file = path.join(f.scratch, 'proposal.md')
  fs.writeFileSync(file, proposal(route))
  const answer = await call('aether_autonomy', { action: 'propose', file })
  const { proposed } = answer
  assert.ok(proposed, JSON.stringify(answer))
  await new Promise((resolve) => setTimeout(resolve, 20))
  said.owner(`apruebo ${proposed.code}`)
  const out = await call('aether_autonomy', { action: 'approve', proposal: proposed.code, quote: `apruebo ${proposed.code}` })
  assert.ok(out.approved, JSON.stringify(out))
}

const write = (f, file, text) => {
  fs.mkdirSync(path.dirname(path.join(f.repo.dir, file)), { recursive: true })
  fs.writeFileSync(path.join(f.repo.dir, file), text)
}

test('C1: approving the plan of a route with design launches no swarm while no design is approved', async (t) => {
  for (const route of ['Con spec y plan', 'Diseño breve']) {
    const f = fixture(t)
    write(f, `${FEATURE}/spec.md`, '# Spec\n')
    write(f, `${FEATURE}/tasks.md`, PLAN)
    writePlan(f.repo.dir, PLAN)
    await approve(f, route)
    const out = await mcp(f)('aether_flow', { action: 'start', name: 'run', planPath: path.join(f.repo.dir, FEATURE, 'tasks.md') })
    assert.match(out.refused || out.error || '', /no approved design/, JSON.stringify(out))
    assert.equal(f.codex.calls().length, 0)
  }
})

test('C2: a short design with design.md reaches the Judge, and its approval is on record', async (t) => {
  const f = fixture(t)
  write(f, `${FEATURE}/intent.md`, '# Intent\n\nWrite two files.\n')
  write(f, `${FEATURE}/design.md`, '# Design\n\nTwo files.\n')
  const call = mcp(f)
  const args = { feature: FEATURE, session: 'codex-session', repoRoot: f.repo.dir, superdelegation: 'off', harnesses: '', mode: 'short', document: `${FEATURE}/design.md`, intent: `${FEATURE}/intent.md`, author: 'gpt-6.2-sol' }
  const started = await call('aether_flow', { action: 'start', name: 'design', args })
  assert.ok(started.id, JSON.stringify(started))
  const done = await call('aether_flow', { action: 'wait', id: started.id, maxSeconds: 120 })
  assert.equal(done.result?.status, 'approved', JSON.stringify(done))
  // Sol wrote the document. The seat chooses the other native family at the Judge's effort.
  assert.deepEqual(f.codex.calls().filter((c) => c.role === 'judge').map((c) => [c.model, c.effort, c.sandbox]), [['gpt-6.1-terra', 'high', 'read-only']])
  assert.equal(require(path.join(f.out, 'lib', 'approval.js')).designApproved(f.repo.dir, FEATURE), true)
})
