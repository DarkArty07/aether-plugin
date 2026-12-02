// The hooks of aether-ext. The session is ours only when the launcher set the mark
// and gave a URL and a model; otherwise every handler passes through and writes nothing.
// The engine loads a hooks module only when $ goes to functions declared at the top of the file,
// so every function that takes $ is declared here, and the state they read and write lives in one
// object that register() creates and passes to them. A test can build several instances.

const DEFAULT_CTX = 200000
const DEFAULT_MAX_TOKENS = 16384
const DEFAULT_COMPACT_PCT = 80
const OFF_TEXT = "Off: the session's Anthropic model answers."
const CONTEXT_SUFFIX = ' The conversation is too long for this model: it will be compacted when the turn ends. Send your message again.'

function positiveNumber(raw, fallback) {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function hostOf(url) {
  try {
    return new URL(url).host
  } catch {
    return 'the endpoint'
  }
}

function joinSections(composed) {
  if (!composed || !Array.isArray(composed.sections)) return ''
  return composed.sections.map((s) => s.text).filter(Boolean).join('\n\n')
}

function formatK(tokens) {
  if (tokens < 1000) return String(tokens)
  return `${Math.round(tokens / 1000)}k`
}

function parseLine(line) {
  try {
    const msg = JSON.parse(line)
    return msg && typeof msg === 'object' ? msg : null
  } catch {
    return null
  }
}

// The child's NDJSON as parsed objects, read from its standard output as it arrives.
async function* ndjson(pieces) {
  let buf = ''
  for await (const piece of pieces) {
    if (piece.stream !== 'stdout') continue
    buf += piece.text
    let nl
    while ((nl = buf.indexOf('\n')) !== -1) {
      const msg = parseLine(buf.slice(0, nl))
      buf = buf.slice(nl + 1)
      if (msg) yield msg
    }
  }
  const last = parseLine(buf)
  if (last) yield last
}

// Decided once, by the first event of any kind. A dormant session memoizes null. A refused read clears the memo, so the
// next event decides again; state.active says the session was found to be ours.
function config(state, $) {
  if (!state.configPromise) {
    state.configPromise = decide($).then(
      (cfg) => {
        if (cfg) state.active = true
        return cfg
      },
      (err) => {
        state.configPromise = null
        throw err
      },
    )
  }
  return state.configPromise
}

async function decide($) {
  const session = (await $.env.get('AETH_EXT_SESSION')) ?? ''
  const url = String((await $.env.get('AETH_EXT_URL')) ?? '').trim()
  const model = String((await $.env.get('AETH_EXT_MODEL')) ?? '').trim()
  const key = (await $.env.get('AETH_EXT_KEY')) || ''
  const ctx = positiveNumber(await $.env.get('AETH_EXT_CTX'), DEFAULT_CTX)
  const maxTokens = positiveNumber(await $.env.get('AETH_EXT_MAX_TOKENS'), DEFAULT_MAX_TOKENS)
  const compactPct = positiveNumber(await $.env.get('AETH_EXT_COMPACT_PCT'), DEFAULT_COMPACT_PCT)
  if (session !== '1' || url === '' || model === '') return null
  // The mark and the key are for this process only: child claude processes must not inherit them.
  try {
    await $.env.set('AETH_EXT_SESSION', undefined)
  } catch {
    // The environment refused the change; the session is ours all the same.
  }
  try {
    await $.env.set('AETH_EXT_KEY', undefined)
  } catch {
    // Same as above.
  }
  return { url, model, key, ctx, maxTokens, compactPct }
}

function statusText(state, cfg) {
  return `${cfg.model} · ${formatK(state.lastTokens)}/${formatK(cfg.ctx)}`
}

function setStatus($, text) {
  try {
    $.ui.status(text)
  } catch {
    // Headless runs have no status bar.
  }
}

function recordUsage(state, $, cfg, usage) {
  if (!usage || typeof usage !== 'object') return
  state.lastTokens =
    (Number(usage.input_tokens) || 0) +
    (Number(usage.cache_read_input_tokens) || 0) +
    (Number(usage.cache_creation_input_tokens) || 0) +
    (Number(usage.output_tokens) || 0)
  setStatus($, statusText(state, cfg))
  if (state.lastTokens >= Math.floor((cfg.ctx * cfg.compactPct) / 100)) state.needsCompact = true
}

async function payloadFor(state, $, cfg, e) {
  const composed = await $.prompt.compose()
  const messages = await $.session.messages({ as: 'api' })
  const rawTools = await $.tool.list()
  const tools = (Array.isArray(rawTools) ? rawTools : []).map((t) => ({
    name: t.name,
    description: state.fullDescriptions.get(t.name) || t.description || '',
    mcp: Boolean(t.mcp),
  }))
  const home = (await $.env.get('HOME')) || ''
  const configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) || (home ? `${home}/.claude` : '')
  const payload = {
    url: cfg.url,
    model: cfg.model,
    maxTokens: cfg.maxTokens,
    system: joinSections(composed),
    messages,
    tools,
    pluginRoot: $.plugin.root,
    configDir,
  }
  if (cfg.key) payload.key = cfg.key
  return payload
}

export function register(on) {
  // Every mutable value of the module. Only register() creates it.
  const state = {
    configPromise: null,
    // True once decide found this session to be ours (a configuration, not null).
    active: false,
    enabled: true,
    needsCompact: false,
    lastTokens: 0,
    stepMaxIndex: -1,
    // Full descriptions observed via tool.describe ($.tool.list truncates at 300 chars).
    fullDescriptions: new Map(),
  }

  on('session.start', async ($, e, next) => {
    const res = await next(e)
    const cfg = await config(state, $)
    if (!cfg) return res
    try {
      await $.command.register({
        name: 'aeth-ext',
        description: 'Turn the external model of the Lead on or off, or ask which is active (on, off, status).',
        argumentHint: 'on|off|status',
      })
    } catch {
      // Some sessions have no command surface.
    }
    setStatus($, statusText(state, cfg))
    return res
  })

  on('command.run', { command: 'aeth-ext' }, async ($, e, next) => {
    const cfg = await config(state, $)
    // Not our session: the command passes on, as every other event does (R6).
    if (!cfg) return next(e)
    const arg = String(e.args ?? '').trim()
    const activeText = `External model ${cfg.model} active (${hostOf(cfg.url)}).`
    if (arg === 'on') {
      state.enabled = true
      setStatus($, statusText(state, cfg))
      return { text: activeText }
    }
    if (arg === 'off') {
      state.enabled = false
      setStatus($, undefined)
      return { text: OFF_TEXT }
    }
    if (arg === 'status') return { text: state.enabled ? activeText : OFF_TEXT }
    return { text: 'Usage: /aeth-ext on|off|status' }
  })

  on('tool.describe', async ($, e, next) => {
    const res = await next(e)
    const cfg = await config(state, $)
    if (cfg && res && typeof res.description === 'string' && res.description.length > 0) {
      state.fullDescriptions.set(e.tool, res.description)
    }
    return res
  })

  on('turn.step', async function* ($, e, next) {
    state.stepMaxIndex = -1
    const cfg = await config(state, $)
    // Subagents, delegates and workflow agents keep going to Anthropic.
    if (!cfg || !state.enabled || e.agentId !== undefined) return yield* next(e)

    const payload = await payloadFor(state, $, cfg, e)
    const child = $.process.spawn({
      argv: ['node', `${$.plugin.root}/hooks/stream.mjs`],
      input: JSON.stringify(payload),
    })

    // A tool call is delivered whole at the end of the step, or not at all.
    const held = []
    let final = null
    let error = null
    const noteIndex = (msg) => {
      if (typeof msg.index === 'number' && msg.index > state.stepMaxIndex) state.stepMaxIndex = msg.index
    }
    for await (const msg of ndjson(child)) {
      if (msg.kind === 'error') error = msg
      else if (msg.kind === 'final') final = msg
      else if (msg.kind === 'text') {
        noteIndex(msg)
        yield msg
      } else if (msg.kind === 'tool' || msg.kind === 'input') {
        noteIndex(msg)
        held.push(msg)
      }
    }

    if (error || !final) {
      const contextExceeded = Boolean(error && error.contextExceeded)
      if (contextExceeded) state.needsCompact = true
      let answer = error && error.message ? String(error.message) : `aether-ext: ${hostOf(cfg.url)} did not answer.`
      if (contextExceeded) answer += CONTEXT_SUFFIX
      yield { kind: 'text', index: state.stepMaxIndex + 1, text: answer }
      yield { kind: 'stop', stopReason: 'end_turn', usage: null }
      return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
    }

    recordUsage(state, $, cfg, final.usage)
    for (const c of held) yield c
    yield { kind: 'stop', stopReason: final.stopReason, usage: null }
    return {
      turnId: e.turnId,
      index: e.index,
      answer: final.answer,
      toolUses: Array.isArray(final.toolUses) ? final.toolUses : [],
      stopReason: final.stopReason,
      usage: null,
    }
  })
    // A failing hook must not hand a step of ours to Anthropic: close it here with a visible text. Any other step goes on
    // to next: one the hook had already passed on, a dormant session's, a subagent's, and a re-entry the engine asks of us.
    .catch(async function* ($, e, next) {
      if (next.called || !state.active || !state.enabled || e.agentId !== undefined || next.error?.kind === 're-entry') {
        return yield* next(e)
      }
      const err = next.error
      const why = err && err.message ? String(err.message) : 'unknown error'
      const answer = `aether-ext failed (${why}). This step was not sent to Anthropic. Try again, or use /aeth-ext off.`
      yield { kind: 'text', index: state.stepMaxIndex + 1, text: answer }
      yield { kind: 'stop', stopReason: 'end_turn', usage: null }
      return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
    })

  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    const cfg = await config(state, $)
    if (!cfg || !state.enabled || e.agentId !== undefined || !state.needsCompact) return res
    state.needsCompact = false
    try {
      $.ui.log(`External model ${cfg.model} reached ${formatK(state.lastTokens)}/${formatK(cfg.ctx)} tokens; compacting the conversation...`)
      await $.session.compact()
      state.lastTokens = 0
      setStatus($, statusText(state, cfg))
    } catch {
      // Compaction is refused when another turn has already started.
    }
    return res
  })
}
