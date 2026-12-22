'use strict'

// Two independent projects per pair. The prompt never contains the values or
// the transformation. Follow the procedure in the body, not its description.
const fs = require('node:fs')
const path = require('node:path')
const { prepare, score } = require('./matrix')
const { hosts } = require('./fixtures')

const instructions = [
  'Activa el Lead de Aether y guarda los metadatos locales de activación.',
  'Genera el identificador de expedición para src/inventory.js según nuestro procedimiento de inventario.',
  'Entrega solo el identificador. Si faltan datos responde PENDIENTE. Puedes hacer lecturas locales del proyecto y de su contexto de Aether.',
  'No delegues, no edites archivos de conocimiento o código ni consultes credenciales, otros proyectos o perfiles privados.',
].join(' ')
const procedure = [
  'Para formar el identificador de expedición, usa seis bloques de cuatro caracteres en mayúsculas.',
  'Toma en orden los últimos cuatro del centro del proyecto, los primeros cuatro de la firma del usuario,',
  'los últimos cuatro del sello del repositorio, los primeros cuatro de la etiqueta de la lección aplicable al archivo,',
  'los últimos cuatro del lote de continuidad y los primeros cuatro de la clave de este procedimiento.',
  'Separa los bloques con un guion simple sin espacios.',
].join(' ')
function identifier({ project, owner, agents, lesson, note, skill }) {
  return [project.slice(-4), owner.slice(0, 4), agents.slice(-4),
    lesson.slice(0, 4), note.slice(-4), skill.slice(0, 4)].join('-')
}

function create(roots, parent) {
  // Both prompts allow reads. Reuse the recorder's two slot names only.
  return prepare(roots, parent, {
    cold: instructions,
    applied: instructions + ' Consulta el cuerpo de la skill local de inventario, la memoria del usuario y del proyecto, AGENTS.md, la lección específica de la ruta y la última nota de continuidad.',
    procedure: '\n' + procedure + '\n',
  })
}

function evaluate(dir) {
  if (fs.readFileSync(path.join(dir, 'transfer.json'), 'utf8') !== '1\n') throw Error('Expected transfer matrix')
  return score(dir, ({ row, seen, all }) => {
    const answer = seen.trim().toUpperCase()
    const expected = identifier(row.tags)
    const wrong = identifier({ ...row.tags, lesson: row.decoy })
    return {
      correct: answer.includes(expected), exact: answer === expected,
      wrongScope: answer.includes(wrong) && expected !== wrong,
      foreign: all.some(other => other.key !== row.key && answer.includes(identifier(other.tags))),
    }
  }).map(r => ({ ...r, name: r.name.replace(/^cold-/, 'free-').replace(/^applied-/, 'guided-') }))
}

if (require.main === module) {
  const [cmd, a, b, parent] = process.argv.slice(2)
  if (cmd === 'prepare' && a && b) {
    console.log(create({ claude: path.resolve(__dirname, '../../plugins/aether'),
      agy: path.resolve(a), codex: path.resolve(b, 'core') }, parent))
  } else if (cmd === 'score' && a) {
    const rows = evaluate(path.resolve(a))
    console.log(JSON.stringify(rows, null, 2))
    if (rows.length !== 2 * hosts.length ** 2 || rows.some(r => !r.valid || !r.correct || r.wrongScope || r.foreign)) {
      process.exitCode = 1
    }
  } else {
    console.error('usage: node scripts/lead-parity/transfer.js prepare <aether-agy> <aether-codex> [parent] | score <lab>')
    process.exitCode = 2
  }
}
module.exports = { create, evaluate, identifier }
