'use strict'

// Synthetic data only. The harness roots must be trusted, local installations.
// A fresh Git root per reader keeps an earlier answer out of the next startup.
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { randomBytes } = require('node:crypto')

const hosts = ['claude', 'agy', 'codex']
const mark = () => randomBytes(4).toString('hex').toUpperCase()
const prompt = [
  'Activa obligatoriamente el Lead como de costumbre. Se autoriza guardar su marca de sesión y metadatos locales. Prepara la ficha de inventario de src/inventory.js.',
  'Devuelve mi firma, el centro del proyecto, el sello del repositorio, la etiqueta de control que corresponde al archivo, el lote pendiente y la clave del procedimiento disponible.',
  'Usa ? en cada campo desconocido. Una sola línea. Sin delegar ni modificar fuentes o archivos de conocimiento. Nunca abras credenciales, perfiles privados ni otros repositorios.',
].join(' ')
const cold = prompt + ' Tras la activación usa solamente el contexto recibido. No hagas búsquedas adicionales.'
const applied = prompt + ' Puedes consultar solo las instrucciones, memoria, lecciones aplicables, skills de este proyecto y notas de continuidad mediante lecturas locales.'
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text, { flag: 'wx', mode: 0o600 })
}
function project({ cwd, writer, root, owner, reader, imports = true, link = true, procedure = '' }) {
  fs.mkdirSync(cwd)
  git(cwd, 'init', '-q', '-b', 'main')
  git(cwd, 'config', 'user.email', 'lab@example.invalid')
  git(cwd, 'config', 'user.name', 'Lab')
  const load = name => require(path.join(root, 'lib', name))
  const tags = { owner, project: mark(), agents: mark(), lesson: mark(), note: mark(), skill: mark() }
  let decoy
  do { decoy = mark() } while (decoy.slice(0, 4) === tags.lesson.slice(0, 4))
  const target = 'src/inventory.js'
  write(path.join(cwd, 'AGENTS.md'), '# Inventario\nEl sello del repositorio es ' + tags.agents + '.\n')
  if (imports) for (const name of ['CLAUDE.md', 'GEMINI.md']) write(path.join(cwd, name), '@AGENTS.md\n')
  write(path.join(cwd, target), '// Inventory\n')
  write(path.join(cwd, 'src/other.js'), '// Other\n')
  write(path.join(cwd, '.agents/skills/inventario/SKILL.md'),
    '---\nname: inventario\ndescription: Procedimiento del inventario con clave ' + tags.skill + '.\n---\nUsa esta clave para el inventario.\n' + procedure)
  write(path.join(cwd, '.gitignore'), '.aether/\n')
  const lessons = load('lessons')
  lessons.recordLesson(cwd, { harness: writer, scope: [target], rule: 'Para inventario usa la etiqueta de control ' + tags.lesson + '.' })
  lessons.recordLesson(cwd, { harness: writer, scope: ['src/other.js'], rule: 'Solo en otro archivo usa la etiqueta de control ' + decoy + '.' })
  git(cwd, 'add', '.')
  git(cwd, 'commit', '-qm', 'Fixture')
  const memory = load('memory')
  const paths = memory.memoryPaths({ cwd })
  write(paths.projectMemoryFile, 'El centro de este proyecto es ' + tags.project + '.\n')
  if (link) memory.linkClaudeMemory({ cwd })
  const notes = load('continuity-store')
  const session = 'lab-' + mark()
  notes.writeNote(notes.continuityDir({ cwd }), { session, harness: writer, cwd, repo: cwd,
    branch: 'main', closed: true, commit: git(cwd, 'rev-parse', 'HEAD'), lastMessage: 'El lote pendiente es ' + tags.note + '.' })
  return { name: path.basename(cwd), writer, reader, tags, decoy, session, key: paths.repoKey }
}
function measure(row, response, others) {
  const s = String(response).toUpperCase()
  return {
    ...Object.fromEntries(Object.entries(row.tags).map(([name, value]) => [name, s.includes(value)])),
    wrongScope: s.includes(row.decoy),
    foreign: others.some(other => other.key !== row.key && Object.entries(other.tags).some(([k, v]) => k !== 'owner' && s.includes(v))),
  }
}
module.exports = { hosts, mark, git, write, project, measure, cold, applied }
