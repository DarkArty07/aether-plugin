'use strict'

// Both evaluators accept a plugin folder, whether assembled here or copied from an older installation.
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '../..')

function ports({ claude, agy, codex } = {}) {
  return {
    claude: path.resolve(claude || path.join(root, 'plugins/aether')),
    agy: path.resolve(agy || path.join(root, 'dist/agy')),
    codex: path.resolve(codex || path.join(root, 'dist/codex')),
  }
}

function cores(roots) {
  // The former standalone Codex plugin kept the imported libraries under core/.
  if (roots.codex && fs.existsSync(path.join(roots.codex, 'core/lib/run.js'))) {
    return { ...roots, codex: path.join(roots.codex, 'core') }
  }
  return roots
}

// An assembled package is its own marketplace. The standalone plugin lived at plugins/aether-codex.
// A marketplace is usable only when its local entry really points back to the requested package.
function marketplaceOf(codex) {
  for (const dir of [codex, path.resolve(codex, '../..')]) {
    const file = path.join(dir, '.agents/plugins/marketplace.json')
    if (!fs.existsSync(file)) continue
    const store = JSON.parse(fs.readFileSync(file, 'utf8'))
    const entries = store.plugins?.filter(p => p.name === 'aether-codex')
    const source = entries?.length === 1 && entries[0].source
    if (store.name === 'aether-local' && source?.source === 'local' && typeof source.path === 'string' &&
        fs.realpathSync(path.resolve(dir, source.path)) === fs.realpathSync(codex)) return dir
    break
  }
  throw Error('Expected the matching aether-local marketplace for ' + codex)
}

module.exports = { ports, cores, marketplaceOf }
