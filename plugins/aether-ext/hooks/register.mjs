// The hooks of aether-ext. The session is ours only when the launcher set the mark
// and gave a URL and a model; otherwise every handler passes through and writes nothing.
// The engine loads a hooks module only when $ goes to functions declared at the top of the file,
// so every function that takes $ is declared here, and the state they read and write lives in one
// object that register() creates and passes to them. A test can build several instances.

import { compactUserMessage, modelsUrlFrom, NEUTRAL, neutralSystem, parseMcpServer, PICKER_NEXT_VALUE, PICKER_PREV_VALUE, paginatePickerModels, pickerInitialPage, responsesUrlFrom, selectTools } from './protocol.mjs'
import { isCompatibleRow, RESPONSES_MODEL } from './responses.mjs'
import { createContinuity } from './continuity.mjs'
import { normalizeToolInput } from './tool-input.mjs'

const DEFAULT_CTX = 200000
const DEFAULT_MAX_TOKENS = 16384
const AUTO_COMPACT_LIMIT = 400000
const OFF_TEXT = "Off: the session's Anthropic model answers."
const CONTEXT_SUFFIX = ' The conversation is too long for this model. Compaction will be attempted when the turn ends with shortened tool outputs; if that fails, the notice will say what to do.'
const PICKER_PANE_ID = 'aeth-ext-models'
const PICKER_SELECT_KEY = 'aeth-ext-model-select'
const EFFORT_PANE_ID = 'aeth-ext-effort'
const EFFORT_SELECT_KEY = 'aeth-ext-effort-select'
const EFFORT_LEVELS = ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
const ARGUMENT_HINT = 'on|off|status|models [text]|model <id>|effort [level]'
const USAGE_TEXT = `Usage: /aeth-ext ${ARGUMENT_HINT}`
// The catalog sizes the summary request, not the point at which we ask for it.
const MODEL_CONTEXT = { 'gpt-6.3-astra': { catalog: 272000, advertised: 872000 } }
const MODEL_CMD_PREFIX = '<local-command-stdout>Set model to '

// The held tool events with the arguments that do not apply removed. The chunks of an index are joined, parsed and
// normalized; only when something changed do they become one input event, after the tool event. Anything that does
// not parse, or did not change, goes on as the child sent it.
function normalizeHeld(held) {
  const names = new Map()
  const chunks = new Map()
  for (const c of held) {
    if (c.kind === 'tool') names.set(c.index, c.name)
    else if (c.kind === 'input') chunks.set(c.index, (chunks.get(c.index) || '') + (typeof c.json === 'string' ? c.json : ''))
  }
  const replaced = new Map()
  for (const [index, json] of chunks) {
    let parsed
    try { parsed = JSON.parse(json) } catch { continue }
    const normalized = normalizeToolInput(names.get(index), parsed)
    if (normalized !== parsed) replaced.set(index, { kind: 'input', index, json: JSON.stringify(normalized) })
  }
  if (replaced.size === 0) return held
  const out = []
  for (const c of held) {
    if (c.kind === 'input' && replaced.has(c.index)) {
      const r = replaced.get(c.index)
      if (r) { out.push(r); replaced.set(c.index, null) }
    } else out.push(c)
  }
  return out
}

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

// The reason of a compaction that does not fit the model window, even shortened (the same text for a refused request and a fit check).
function contextExceededReason(host, model) {
  return `aether-ext (${host}): the conversation does not fit in ${model}'s context window even in shortened form. Start fresh with /clear (context is lost), or use /aeth-ext off to continue the conversation in Claude (sent to Anthropic).`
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
  const rawCtx = Number(await $.env.get('AETH_EXT_CTX'))
  const ctxExplicit = Number.isSafeInteger(rawCtx) && rawCtx > 0 ? rawCtx : null
  const maxTokens = positiveNumber(await $.env.get('AETH_EXT_MAX_TOKENS'), DEFAULT_MAX_TOKENS)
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
  return { url, model, key, ctxExplicit, maxTokens }
}

function currentModel(state, cfg) {
  return state.chosen ?? cfg.model
}

// La ventana que declara el modelo manda. El lanzador solo conoce el modelo inicial.
function currentCtx(state, cfg) {
  const model = currentModel(state, cfg)
  const declared = state.windows?.get(model)
  if (declared) return declared
  const configured = model === cfg.model ? cfg.ctxExplicit : null
  const advertised = MODEL_CONTEXT[model]?.advertised
  return configured && advertised ? Math.min(configured, advertised) : configured ?? advertised ?? DEFAULT_CTX
}

function compactAt(state, cfg) {
  return Math.min(AUTO_COMPACT_LIMIT, currentCtx(state, cfg))
}

// El presupuesto del resumen es independiente del momento del corte.
function summaryCtx(state, cfg) {
  const model = currentModel(state, cfg)
  const configured = model === cfg.model ? cfg.ctxExplicit : null
  const ctx = currentCtx(state, cfg)
  return Math.min(ctx, configured ?? MODEL_CONTEXT[model]?.catalog ?? ctx)
}

function contextText(state, cfg) {
  const ctx = currentCtx(state, cfg)
  const threshold = compactAt(state, cfg)
  const limit = threshold < ctx ? `, compact at ${formatK(threshold)}` : ''
  const model = currentModel(state, cfg)
  const advertised = state.windows?.get(model) ?? MODEL_CONTEXT[model]?.advertised
  const note = advertised && MODEL_CONTEXT[model] ? ` (advertised max ${formatK(advertised)}, effective window not verified)` : ''
  return `${formatK(ctx)} ctx${limit}${note}`
}

function statusText(state, cfg) {
  const effort = state.effort ? ` · ${state.effort}` : ''
  const threshold = compactAt(state, cfg)
  const label = threshold < currentCtx(state, cfg) ? ' to compact' : ''
  return `${currentModel(state, cfg)}${effort} · ${formatK(state.lastTokens)}/${formatK(threshold)}${label}`
}

function effortPart(state) {
  return state.effort ? `, effort ${state.effort}` : ''
}

function activeText(state, cfg) {
  return `External model ${currentModel(state, cfg)} active (${hostOf(cfg.url)}, ${contextText(state, cfg)}${effortPart(state)}).`
}

function offStatusText(state, cfg) {
  return `${OFF_TEXT} (Last external: ${currentModel(state, cfg)}, ${contextText(state, cfg)}${effortPart(state)}.)`
}

// null means auto: no effort is sent, so the endpoint's default applies.
function setEffort($, state, cfg, level) {
  state.effort = level
  if (state.enabled) setStatus($, statusText(state, cfg))
}

function effortConfirmation(level) {
  return level ? `External effort set to ${level}.` : "External effort set to auto (the model's default; none is sent)."
}

function formatEffortListText(state) {
  return `External effort levels: ${EFFORT_LEVELS.join(', ')}. Current: ${state.effort || 'auto'}. Use /aeth-ext effort <level>.`
}

function setStatus($, text) {
  try {
    $.ui.status(text)
  } catch {
    // Headless runs have no status bar.
  }
}

function logMessage($, text) {
  try {
    $.ui.log(text)
  } catch {
    // Some surfaces have no log.
  }
}

function invalidatePicker($) {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // Pane may already be closed.
  }
}

function turnOffFromClaude(state, $) {
  if (!state.enabled) return
  state.enabled = false
  state.continuity.clear()
  setStatus($, undefined)
  logMessage($, 'External model off (Claude model chosen). Use /aeth-ext models or /aeth-ext on to go back.')
}

function appendText(message) {
  if (!message || typeof message !== 'object') return ''
  const c = message.content
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  return c.map((b) => (b && b.type === 'text' && typeof b.text === 'string' ? b.text : '')).join('')
}

function applySwitch(state, $, cfg, id) {
  state.chosen = id
  state.enabled = true
  state.continuity.clear()
  const threshold = compactAt(state, cfg)
  const warning = state.lastTokens >= threshold
    ? ` Conversation is already at ${formatK(state.lastTokens)}/${formatK(threshold)} tokens; consider running /compact.`
    : ''
  // No arrastrar al nuevo modelo la medición, el corte pendiente o el fallo del anterior.
  state.lastTokens = 0
  state.usageCount = 0
  state.needsCompact = false
  state.compactGuard = null
  setStatus($, statusText(state, cfg))
  return warning
}

async function fetchModelList(state, $, cfg, timeoutMs) {
  const payload = { url: cfg.url, timeoutMs }
  // Una consulta fallida no debe retrasar cada paso de Messages. Astra reintenta
  // el reconocimiento del protocolo por separado y el selector siempre puede actualizar la lista.
  state.windows ??= new Map()
  if (cfg.key) payload.key = cfg.key
  let models = null
  let error = null
  try {
    const child = $.process.spawn({
      argv: ['node', `${$.plugin.root}/hooks/models.mjs`],
      input: JSON.stringify(payload),
    })
    for await (const msg of ndjson(child)) {
      if (msg.kind === 'error') error = msg.message || 'unknown error'
      else if (msg.kind === 'models' && Array.isArray(msg.models)) models = msg.models
    }
  } catch {
    // A reader that cannot start, or whose output breaks, leaves the list unavailable: the command still answers.
    return { ok: false, message: 'the model list reader failed' }
  }
  if (error || !models) return { ok: false, message: error || 'no response' }
  // El lector solo conserva context_length si es un entero positivo seguro.
  for (const model of models) {
    if (model.context_length) state.windows.set(model.id, model.context_length)
  }
  return { ok: true, models }
}

// The wire of a request. Responses is used only for the compatible destination of Astra: its model, a URL that ends in
// /messages, and a valid model list that names the model as compatible. Only a valid list is kept (per origin and model);
// a failed list means Messages for this step, and the next step asks again.
async function wireFor(state, $, cfg, model) {
  if (model !== RESPONSES_MODEL || !responsesUrlFrom(cfg.url)) return 'messages'
  const key = `${new URL(cfg.url).origin}|${model}`
  if (state.wire.has(key)) return state.wire.get(key)
  const listRes = await fetchModelList(state, $, cfg)
  if (!listRes.ok) return 'messages'
  const wire = isCompatibleRow(listRes.models, model) ? 'responses' : 'messages'
  state.wire.set(key, wire)
  return wire
}

// The fields a child payload takes for its wire. Messages payloads are returned as they are.
function withWire(payload, wire, cfg) {
  if (wire !== 'responses') return payload
  return { ...payload, wire, url: responsesUrlFrom(cfg.url).href, origin: new URL(cfg.url).origin }
}

function formatModelListText(models, host) {
  const ids = models.map((m) => (m.context_length ? `${m.id} (${formatK(m.context_length)})` : m.id)).join(', ')
  return `Models on ${host}: ${ids}. Use /aeth-ext model <id> to switch.`
}

function recordUsage(state, $, cfg, usage) {
  if (!usage || typeof usage !== 'object') return
  state.lastTokens =
    (Number(usage.input_tokens) || 0) +
    (Number(usage.cache_read_input_tokens) || 0) +
    (Number(usage.cache_creation_input_tokens) || 0) +
    (Number(usage.output_tokens) || 0)
  setStatus($, statusText(state, cfg))
  state.needsCompact = state.lastTokens >= compactAt(state, cfg)
}

async function ensureMcpSchemas(state, $, tools, messages, home, configDir) {
  const active = selectTools(tools, messages)
  const missingServers = []
  for (const t of active) {
    if (!t || (!t.mcp && !String(t.name || '').startsWith('mcp__'))) continue
    if (state.mcpSchemas.has(t.name)) continue
    const server = parseMcpServer(t.name)
    if (server && !state.mcpProbed.has(server) && !missingServers.includes(server)) {
      missingServers.push(server)
    }
  }
  if (missingServers.length === 0) return

  for (const server of missingServers) state.mcpProbed.add(server)

  let cwd = ''
  let root = ''
  try {
    cwd = (await $.session.cwd()) || ''
  } catch {
    // Session cwd is optional in minimal test harnesses.
  }
  try {
    root = (await $.session.root()) || ''
  } catch {
    // Session root is optional in minimal test harnesses.
  }

  try {
    const child = $.process.spawn({
      argv: ['node', `${$.plugin.root}/hooks/mcp.mjs`],
      input: JSON.stringify({ servers: missingServers, cwd, root, home, configDir }),
    })
    for await (const msg of ndjson(child)) {
      if (msg.kind === 'schemas' && msg.schemas && typeof msg.schemas === 'object') {
        for (const [name, schema] of Object.entries(msg.schemas)) {
          if (schema && typeof schema === 'object') state.mcpSchemas.set(name, schema)
        }
      }
    }
  } catch {
    // Best-effort discovery: a failing MCP probe must not block the model step.
  }
}

async function payloadFor(state, $, cfg, e) {
  const composed = await $.prompt.compose()
  const messages = await $.session.messages({ as: 'api' })
  const rawTools = await $.tool.list()
  const baseTools = (Array.isArray(rawTools) ? rawTools : []).map((t) => ({
    name: t.name,
    description: state.fullDescriptions.get(t.name) || t.description || '',
    mcp: Boolean(t.mcp),
  }))
  const home = (await $.env.get('HOME')) || ''
  const configDir = (await $.env.get('CLAUDE_CONFIG_DIR')) || (home ? `${home}/.claude` : '')
  await ensureMcpSchemas(state, $, baseTools, messages, home, configDir)
  const tools = baseTools.map((t) => {
    const discovered = state.mcpSchemas.get(t.name)
    return discovered ? { ...t, input_schema: discovered } : t
  })
  const model = currentModel(state, cfg)
  // Astra ya lee la lista en wireFor. En Messages basta una consulta breve en el
  // primer paso externo si el selector aún no ha leído las ventanas de este destino.
  if (model !== RESPONSES_MODEL && !state.windows && modelsUrlFrom(cfg.url)) {
    await fetchModelList(state, $, cfg, 1500)
  }
  const wire = await wireFor(state, $, cfg, model)
  // The opaque state lives in memory only, for one model and origin; a Messages step has none to give.
  if (wire === 'responses') state.continuity.bind({ model, origin: new URL(cfg.url).origin })
  else state.continuity.clear()
  const payload = withWire({
    url: cfg.url,
    model,
    maxTokens: cfg.maxTokens,
    system: neutralSystem(composed && composed.sections),
    messages,
    tools,
    pluginRoot: $.plugin.root,
    configDir,
  }, wire, cfg)
  if (wire === 'responses') payload.opaque = state.continuity.match(messages)
  if (cfg.key) payload.key = cfg.key
  if (state.effort) payload.effort = state.effort
  return payload
}

export function register(on) {
  // Every mutable value of the module. Only register() creates it.
  const state = {
    configPromise: null,
    // True once decide found this session to be ours (a configuration, not null).
    active: false,
    enabled: true,
    chosen: null,
    windows: null,
    picker: null,
    // The reasoning effort sent as output_config.effort; null (auto) sends none. Lives in the session only.
    effort: null,
    effortPicker: null,
    needsCompact: false,
    compactGuard: null,
    lastTokens: 0,
    lastExternalStep: null,
    // Messages (session shape) of the request that produced lastTokens; 0 when there is no reliable measurement.
    usageCount: 0,
    stepMaxIndex: -1,
    // Full descriptions observed via tool.describe ($.tool.list truncates at 300 chars).
    fullDescriptions: new Map(),
    // Live JSON Schemas discovered from configured MCP servers, cached per session.
    mcpSchemas: new Map(),
    mcpProbed: new Set(),
    // The wire each origin and model was recognised with, from valid model lists only (key: origin|model).
    wire: new Map(),
    // The opaque state of the model's Responses turns, in memory only (see continuity.mjs).
    continuity: createContinuity(),
  }

  on('session.start', async ($, e, next) => {
    const res = await next(e)
    // A loaded or resumed session starts without the opaque state of the one before.
    state.continuity.clear()
    const cfg = await config(state, $)
    if (!cfg) return res
    try {
      await $.command.register({
        name: 'aeth-ext',
        description: 'Control the external Lead model (on, off, status, models [text], model <id>, effort [level]).',
        argumentHint: ARGUMENT_HINT,
      })
    } catch {
      // Some sessions have no command surface.
    }
    setStatus($, statusText(state, cfg))
    return res
  })

  on('command.run', { command: 'aeth-ext' }, async ($, e, next) => {
    const cfg = await config(state, $)
    // Not our session: the command passes on, as every other event does (R11).
    if (!cfg) return next(e)
    const raw = String(e.args ?? '').trim()
    if (raw === 'on') {
      state.enabled = true
      setStatus($, statusText(state, cfg))
      return { text: activeText(state, cfg) }
    }
    if (raw === 'off') {
      state.enabled = false
      state.continuity.clear()
      setStatus($, undefined)
      return { text: OFF_TEXT }
    }
    if (raw === 'status') {
      const text = state.enabled ? activeText(state, cfg) : offStatusText(state, cfg)
      // The host transcript labels intercepted turns with the host model. Keep provenance in
      // this session only and never feed the external usage into Claude's billing meter.
      return { text: state.lastExternalStep ? `${text} Last successful external step requested ${state.lastExternalStep}.` : text }
    }

    if (raw === 'models' || raw.startsWith('models ')) {
      const filter = raw.slice('models'.length).trim()
      const listRes = await fetchModelList(state, $, cfg)
      if (!listRes.ok) {
        return { text: `Model list of ${hostOf(cfg.url)} is not available (${listRes.message}). Use /aeth-ext model <id> to switch without it.` }
      }
      const filtered = filter
        ? listRes.models.filter((m) => m.id.toLowerCase().includes(filter.toLowerCase()))
        : listRes.models
      if (filtered.length === 0) {
        return { text: `No model on ${hostOf(cfg.url)} matches "${filter}".` }
      }
      const wanted = currentModel(state, cfg)
      const selected = filtered.some((m) => m.id === wanted) ? wanted : undefined
      state.picker = { models: filtered, selected, page: pickerInitialPage(filtered, selected), cfg }
      let opened = null
      try {
        opened = await $.ui.open({ id: PICKER_PANE_ID, title: 'External models', focus: true, closeOnEscape: true, holdToasts: true })
      } catch {
        opened = null
      }
      if (!opened || !opened.isPlaced) {
        state.picker = null
        if (opened && opened.isPlaced === false) {
          try {
            await $.ui.close({ id: PICKER_PANE_ID })
          } catch {
            // Ignore close errors when pane could not be placed.
          }
        }
        return { text: formatModelListText(filtered, hostOf(cfg.url)) }
      }
      return { text: `Choose an external model in the picker (${filtered.length} available).` }
    }

    if (raw === 'model' || raw.startsWith('model ')) {
      const id = raw.slice('model'.length).trim()
      if (!id) return { text: USAGE_TEXT }
      const listRes = await fetchModelList(state, $, cfg)
      if (!listRes.ok) {
        const warn = applySwitch(state, $, cfg, id)
        return { text: `External model switched to ${id} (${contextText(state, cfg)}; list unavailable, id not checked).${warn}` }
      }
      const found = listRes.models.find((m) => m.id === id)
      if (!found) {
        const hints = listRes.models.filter((m) => m.id.toLowerCase().includes(id.toLowerCase())).slice(0, 5).map((m) => m.id)
        return {
          text: hints.length > 0
            ? `Model "${id}" is not in ${hostOf(cfg.url)}'s list. Matching: ${hints.join(', ')}.`
            : `Model "${id}" is not in ${hostOf(cfg.url)}'s list.`,
        }
      }
      const warn = applySwitch(state, $, cfg, found.id)
      return { text: `External model switched to ${found.id} (${contextText(state, cfg)}).${warn}` }
    }

    if (raw === 'effort' || /^effort\s/.test(raw)) {
      const level = raw.slice('effort'.length).trim()
      if (level === '') {
        state.effortPicker = { cfg }
        let opened = null
        try {
          opened = await $.ui.open({ id: EFFORT_PANE_ID, title: 'External effort', focus: true, closeOnEscape: true, holdToasts: true })
        } catch {
          opened = null
        }
        if (!opened || !opened.isPlaced) {
          state.effortPicker = null
          if (opened && opened.isPlaced === false) {
            try {
              await $.ui.close({ id: EFFORT_PANE_ID })
            } catch {
              // Ignore close errors when pane could not be placed.
            }
          }
          return { text: formatEffortListText(state) }
        }
        return { text: `Choose an effort for the external model in the picker (current: ${state.effort || 'auto'}).` }
      }
      if (/\s/.test(level)) return { text: USAGE_TEXT }
      // Any other single token is stored as written: the endpoint decides what it accepts.
      const chosen = level.toLowerCase() === 'auto' ? null : level
      setEffort($, state, cfg, chosen)
      return { text: effortConfirmation(chosen) }
    }

    return { text: USAGE_TEXT }
  })

  on('ui.render', { component: 'Pane', requestId: PICKER_PANE_ID }, async ($, e, next) => {
    const cfg = await config(state, $)
    if (!cfg || !state.picker) return next(e)
    const { Box, Text, Select } = $.ui.resolve(e)
    if (typeof Select !== 'function') return next(e)
    const picker = state.picker
    const pageData = paginatePickerModels(picker.models, picker.page)
    const options = []
    if (pageData.hasPrev) options.push({ value: PICKER_PREV_VALUE, label: `Previous page (${pageData.page} of ${pageData.totalPages})` })
    for (const m of pageData.items) {
      options.push({
        value: m.id,
        label: m.context_length ? `${m.id} (${formatK(m.context_length)})` : m.id,
      })
    }
    if (pageData.hasNext) options.push({ value: PICKER_NEXT_VALUE, label: `Next page (${pageData.page + 2} of ${pageData.totalPages})` })
    const selectedOnPage = pageData.items.some((m) => m.id === picker.selected) ? picker.selected : undefined
    const pageSuffix = pageData.totalPages > 1 ? ` (page ${pageData.page + 1} of ${pageData.totalPages})` : ''
    const selectEl = Select({
      key: PICKER_SELECT_KEY,
      label: `External model${pageSuffix}`,
      options,
      value: selectedOnPage,
      autoFocus: true,
      onSelect: async (value) => {
        if (value === PICKER_PREV_VALUE || value === PICKER_NEXT_VALUE) {
          const delta = value === PICKER_PREV_VALUE ? -1 : 1
          if (state.picker) state.picker.page = Math.max(0, Math.min(pageData.totalPages - 1, pageData.page + delta))
          invalidatePicker($)
          return
        }
        const warn = applySwitch(state, $, picker.cfg, value)
        state.picker = null
        try {
          await $.ui.close({ id: PICKER_PANE_ID })
        } catch {
          // Pane may already be closing.
        }
        logMessage($, `External model switched to ${value} (${contextText(state, picker.cfg)}).${warn}`)
      },
    })
    if (typeof Box === 'function' && typeof Text === 'function') {
      return Box({ flexDirection: 'column', gap: 1, children: [Text({ children: `Endpoint: ${hostOf(cfg.url)}${pageSuffix}` }), selectEl] })
    }
    return selectEl
  })

  on('ui.close', { id: PICKER_PANE_ID }, async ($, e, next) => {
    const res = await next(e)
    if (state.active) state.picker = null
    return res
  })

  on('ui.render', { component: 'Pane', requestId: EFFORT_PANE_ID }, async ($, e, next) => {
    const cfg = await config(state, $)
    if (!cfg || !state.effortPicker) return next(e)
    const { Box, Text, Select } = $.ui.resolve(e)
    if (typeof Select !== 'function') return next(e)
    const picker = state.effortPicker
    const selectEl = Select({
      key: EFFORT_SELECT_KEY,
      label: 'External effort',
      options: EFFORT_LEVELS.map((level) => ({ value: level, label: level === 'auto' ? 'auto (model default)' : level })),
      value: state.effort || 'auto',
      autoFocus: true,
      onSelect: async (value) => {
        const chosen = value === 'auto' ? null : value
        setEffort($, state, picker.cfg, chosen)
        state.effortPicker = null
        try {
          await $.ui.close({ id: EFFORT_PANE_ID })
        } catch {
          // Pane may already be closing.
        }
        logMessage($, effortConfirmation(chosen))
      },
    })
    if (typeof Box === 'function' && typeof Text === 'function') {
      return Box({ flexDirection: 'column', gap: 1, children: [Text({ children: 'Sent as output_config.effort in every request of the main thread and of compaction.' }), selectEl] })
    }
    return selectEl
  })

  on('ui.close', { id: EFFORT_PANE_ID }, async ($, e, next) => {
    const res = await next(e)
    if (state.active) state.effortPicker = null
    return res
  })

  on('classic.PostModelSwitch', async ($, e, next) => {
    const res = await next(e)
    const cfg = await config(state, $)
    if (!cfg || !state.enabled) return res
    if (e && (e.source === 'command' || e.source === 'picker' || e.source === 'sdk')) {
      turnOffFromClaude(state, $)
    }
    return res
  })

  on('session.append', { door: 'command' }, async ($, e, next) => {
    const res = await next(e)
    const cfg = await config(state, $)
    if (!cfg || !state.enabled || !e || e.door !== 'command' || e.agentId !== undefined) return res
    if (appendText(e.message).startsWith(MODEL_CMD_PREFIX)) {
      turnOffFromClaude(state, $)
    }
    return res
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

    // The opaque state is recorded only by a step that ends with its final answer. Any other end of the step (an error,
    // a cut stream, an interruption) leaves nothing behind: the finally clears what the step had matched.
    let recorded = false
    try {
      const payload = await payloadFor(state, $, cfg, e)
      // Session shape, the same as session.compact receives; never the API list of payloadFor.
      const sessionCount = (await $.session.messages()).length
      const child = $.process.spawn({
        argv: ['node', `${$.plugin.root}/hooks/stream.mjs`],
        input: JSON.stringify(payload),
      })

      // A tool call is delivered whole at the end of the step, or not at all.
      const held = []
      // The notices of documents and images that did not reach the model: one log line per distinct text and step.
      const noticed = new Set()
      let final = null
      let error = null
      let opaqueItems = null
      const noteIndex = (msg) => {
        if (typeof msg.index === 'number' && msg.index > state.stepMaxIndex) state.stepMaxIndex = msg.index
      }
      for await (const msg of ndjson(child)) {
        // The trim event (bytes removed) is not shown: it repeated on every request.
        if (msg.kind === 'trim') continue
        if (msg.kind === 'error') error = msg
        else if (msg.kind === 'final') final = msg
        else if (msg.kind === 'state') opaqueItems = msg.items
        else if (msg.kind === 'notice') {
          if (!noticed.has(msg.text)) {
            noticed.add(msg.text)
            logMessage($, msg.text)
          }
        } else if (msg.kind === 'text') {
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
      if (final.usage && typeof final.usage === 'object') state.usageCount = sessionCount
      for (const c of normalizeHeld(held)) yield c
      yield { kind: 'stop', stopReason: final.stopReason, usage: null }
      if (Array.isArray(opaqueItems)) state.continuity.record(payload.messages, opaqueItems)
      recorded = true
      state.lastExternalStep = payload.model
      return {
        turnId: e.turnId,
        index: e.index,
        answer: final.answer,
        toolUses: Array.isArray(final.toolUses)
          ? final.toolUses.map((u) => (u && typeof u === 'object' ? { ...u, input: normalizeToolInput(u.name, u.input) } : u))
          : [],
        stopReason: final.stopReason,
        usage: null,
      }
    } finally {
      if (!recorded) state.continuity.clear()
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

  on('session.compact', async ($, e, next) => {
    const cfg = await config(state, $)
    if (!cfg || !state.enabled || (e && e.agentId !== undefined)) return next(e)
    if (e && e.trigger === 'precompute') {
      return { skip: 'aether-ext: precompute compaction disabled while external model is active.' }
    }
    const messages = Array.isArray(e && e.messages) ? e.messages : []
    const trigger = e && e.trigger
    if ((trigger === 'auto' || trigger === 'plugin') && state.compactGuard && state.compactGuard.count === messages.length) {
      return { skip: state.compactGuard.reason }
    }
    if (trigger === 'auto' && state.lastTokens > 0 && messages.length >= state.usageCount) {
      const threshold = compactAt(state, cfg)
      if (state.lastTokens < threshold) {
        return { skip: `aether-ext: not compacting yet (${state.lastTokens} of ${threshold} tokens measured; below the integration threshold)` }
      }
    }
    const model = currentModel(state, cfg)
    const host = hostOf(cfg.url)
    const { text: request, fits } = compactUserMessage(messages, e && e.instructions, summaryCtx(state, cfg))
    if (!fits) {
      const reason = contextExceededReason(host, model)
      state.compactGuard = { count: messages.length, reason }
      return { skip: reason }
    }
    const wire = await wireFor(state, $, cfg, model)
    const payload = withWire({
      url: cfg.url,
      model,
      maxTokens: cfg.maxTokens,
      system: NEUTRAL.intro.text,
      messages: [{ role: 'user', content: request }],
      tools: [],
      pluginRoot: $.plugin.root,
      configDir: '',
    }, wire, cfg)
    if (cfg.key) payload.key = cfg.key
    if (state.effort) payload.effort = state.effort
    let final = null
    let error = null
    try {
      const child = $.process.spawn({
        argv: ['node', `${$.plugin.root}/hooks/stream.mjs`],
        input: JSON.stringify(payload),
      })
      for await (const msg of ndjson(child)) {
        if (msg.kind === 'error') error = msg
        else if (msg.kind === 'final') final = msg
      }
    } catch (err) {
      const reason = `aether-ext: ${host} compaction failed (${err && err.message ? err.message : 'spawn error'}).`
      state.compactGuard = { count: messages.length, reason }
      return { skip: reason }
    }
    if (error && error.contextExceeded) {
      const reason = contextExceededReason(host, model)
      state.compactGuard = { count: messages.length, reason }
      return { skip: reason }
    }
    const summary = final && typeof final.answer === 'string' ? final.answer.trim() : ''
    if (error || !final || !summary) {
      const reason = error && error.message
        ? String(error.message)
        : !final
          ? `aether-ext: ${host} did not answer during compaction.`
          : `aether-ext: ${host} returned an empty compaction summary.`
      state.compactGuard = { count: messages.length, reason }
      return { skip: reason }
    }
    state.compactGuard = null
    state.lastTokens = 0
    state.usageCount = 0
    state.needsCompact = false
    // The summary replaces the history the opaque state was produced on.
    state.continuity.clear()
    setStatus($, statusText(state, cfg))
    return { messages: [{ role: 'user', text: summary, toolUses: [] }] }
  })

  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    const cfg = await config(state, $)
    if (!cfg || !state.enabled || e.agentId !== undefined || !state.needsCompact) return res
    state.needsCompact = false
    try {
      logMessage($, `External model ${currentModel(state, cfg)} reached ${formatK(state.lastTokens)}/${formatK(compactAt(state, cfg))} tokens; compacting the conversation...`)
      await $.session.compact()
    } catch {
      // Compaction is refused when another turn has already started.
    }
    return res
  })
}
