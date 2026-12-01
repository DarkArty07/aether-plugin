const DEFAULT_URL = 'http://127.0.0.1:18080/v1/messages'
const DEFAULT_MODEL = 'bonsai'
const DEFAULT_CTX = 262144
const DEFAULT_MAX_TOKENS = 16384
const DEFAULT_COMPACT_PCT = 80

let enabled = true
let seq = 0
let needsCompact = false
let lastTokens = 0
let lastEffort = 'xhigh'
// Lo que el paso en curso ya entregó, por si el hook falla y su .catch tiene que cerrar el turno.
let stepMaxIndex = -1
let stepPayloadFile = null

// Full descriptions observed via tool.describe ($.tool.list truncates at 300 chars).
const fullDescriptions = new Map()
// Current turn's thinking per step index so Bonsai keeps reasoning across tool calls.
const turnThinking = new Map()

function positiveNumber(raw, fallback) {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? n : fallback
}

function joinSections(composed) {
  if (!composed || !Array.isArray(composed.sections)) return ''
  return composed.sections.map((s) => s.text).filter(Boolean).join('\n\n')
}

function formatK(tokens) {
  if (tokens < 1000) return String(tokens)
  return `${Math.round(tokens / 1000)}k`
}

async function readConfig($) {
  const home = (await $.env.get('HOME')) || ''
  const xdgState = (await $.env.get('XDG_STATE_HOME')) || (home ? `${home}/.local/state` : '')
  const stateDir = (await $.env.get('EREBUS_BONSAI_STATE_DIR')) || (xdgState ? `${xdgState}/erebus-bonsai-lead` : `${$.plugin.root}/.state`)
  const url = (await $.env.get('EREBUS_BONSAI_URL')) || DEFAULT_URL
  const model = (await $.env.get('EREBUS_BONSAI_MODEL')) || DEFAULT_MODEL
  const ctx = positiveNumber(await $.env.get('EREBUS_BONSAI_CTX'), DEFAULT_CTX)
  const maxTokens = positiveNumber(await $.env.get('EREBUS_BONSAI_MAX_TOKENS'), DEFAULT_MAX_TOKENS)
  const compactPct = positiveNumber(await $.env.get('EREBUS_BONSAI_AUTO_COMPACT_PCT'), DEFAULT_COMPACT_PCT)
  const autoReload = (await $.env.get('EREBUS_BONSAI_AUTO_RELOAD')) ?? '1'
  const serverBin = (await $.env.get('EREBUS_BONSAI_SERVER_BIN')) || ''
  return { stateDir, url, model, ctx, maxTokens, compactPct, autoReload, serverBin }
}

function setStatus($, text) {
  try {
    $.ui.status(text)
  } catch {
    // Headless/-p runs have no status bar.
  }
}

function updateStatus($, ctx) {
  if (!enabled) {
    setStatus($, undefined)
    return
  }
  const tokensPart = lastTokens > 0 ? ` · ${formatK(lastTokens)}/${formatK(ctx)}` : ` · ${formatK(ctx)}`
  setStatus($, `Bonsai 2 (AtomicChat)${tokensPart} · ${lastEffort}`)
}

export function register(on) {
  on('session.start', async ($, e, next) => {
    const res = await next(e)
    const cfg = await readConfig($)
    try {
      await $.command.register({
        name: 'bonsai',
        description: 'Controla Bonsai 2 local para el Lead (on, off, status).',
        argumentHint: 'on|off|status',
      })
    } catch {
      // Ignore in non-interactive runs.
    }
    updateStatus($, cfg.ctx)
    return res
  })

  on('command.run', { command: 'bonsai' }, async ($, e) => {
    const cfg = await readConfig($)
    const arg = (e.args || '').trim().toLowerCase()
    if (arg === 'on') {
      enabled = true
      updateStatus($, cfg.ctx)
      return { text: `Bonsai 2 local ACTIVO para el Lead (${cfg.url}, ventana ${formatK(cfg.ctx)}).` }
    }
    if (arg === 'off') {
      enabled = false
      updateStatus($, cfg.ctx)
      return { text: 'Bonsai 2 local APAGADO: el Lead ahora usa Anthropic.' }
    }
    const estado = enabled ? 'ACTIVO (Lead en local, delegados/WebSearch/Remote Control en Anthropic)' : 'APAGADO (usando Anthropic)'
    const uso = lastTokens > 0 ? `, último contexto: ${lastTokens} / ${cfg.ctx} tokens` : `, ventana: ${cfg.ctx} tokens`
    return { text: `Bonsai 2: ${estado}${uso}. Servidor: ${cfg.url}` }
  })

  on('tool.describe', async ($, e, next) => {
    const res = await next(e)
    if (res && typeof res.description === 'string' && res.description.length > 0) {
      fullDescriptions.set(e.tool, res.description)
    }
    return res
  })

  on('turn.step', async function* ($, e, next) {
    // Subagents, delegates, and workflow agents pass straight through to Anthropic / Aether's ladder.
    if (!enabled || e.agentId !== undefined) {
      return yield* next(e)
    }

    const cfg = await readConfig($)
    if (typeof e.effort === 'string' && e.effort) lastEffort = e.effort
    updateStatus($, cfg.ctx)

    const composed = await $.prompt.compose()
    const messages = await $.session.messages({ as: 'api' })
    const rawTools = await $.tool.list()
    const tools = (Array.isArray(rawTools) ? rawTools : []).map((t) => ({
      name: t.name,
      description: fullDescriptions.get(t.name) || t.description || '',
      mcp: Boolean(t.mcp),
    }))

    const thoughts = turnThinking.get(e.turnId) || []
    seq += 1
    const payloadFile = `${cfg.stateDir}/tmp/req-${e.turnId}-${e.index}-${seq}.json`
    const payload = {
      pluginRoot: $.plugin.root,
      turnId: e.turnId,
      index: e.index,
      effort: e.effort,
      system: joinSections(composed),
      messages,
      tools,
      turnThinking: thoughts,
    }
    stepMaxIndex = -1
    stepPayloadFile = payloadFile
    await $.fs.write(payloadFile, JSON.stringify(payload))

    const childEnv = {
      EREBUS_BONSAI_URL: cfg.url,
      EREBUS_BONSAI_MODEL: cfg.model,
      EREBUS_BONSAI_MAX_TOKENS: String(cfg.maxTokens),
      EREBUS_BONSAI_STATE_DIR: cfg.stateDir,
      EREBUS_BONSAI_AUTO_RELOAD: cfg.autoReload,
    }
    if (cfg.serverBin) childEnv.EREBUS_BONSAI_SERVER_BIN = cfg.serverBin

    const child = $.process.spawn({
      argv: ['node', `${$.plugin.root}/hooks/stream-bonsai.mjs`, payloadFile],
      env: childEnv,
    })

    let buf = ''
    let finalResult = null
    let errorMsg = null
    // El motor ejecuta todo bloque `tool` que vea pasar: una llamada se entrega entera al final, o no se entrega.
    const pendingTools = []
    let stopChunk = null

    for await (const piece of child) {
      if (piece.stream !== 'stdout') continue
      buf += piece.text
      let nl
      while ((nl = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, nl).trim()
        buf = buf.slice(nl + 1)
        if (!line) continue
        let msg
        try {
          msg = JSON.parse(line)
        } catch {
          continue
        }
        if (msg.kind === 'error') {
          errorMsg = msg.message
          if (msg.contextExceeded) needsCompact = true
        } else if (msg.kind === 'status' && typeof msg.text === 'string') {
          setStatus($, msg.text)
        } else if (msg.kind === 'final') {
          finalResult = msg
        } else if (msg.kind === 'thinking' || msg.kind === 'text') {
          if (typeof msg.index === 'number' && msg.index > stepMaxIndex) stepMaxIndex = msg.index
          yield msg
        } else if (msg.kind === 'tool' || msg.kind === 'input') {
          if (typeof msg.index === 'number' && msg.index > stepMaxIndex) stepMaxIndex = msg.index
          pendingTools.push(msg)
        } else if (msg.kind === 'stop') {
          stopChunk = msg
        }
      }
    }

    if (errorMsg || !finalResult) {
      updateStatus($, cfg.ctx)
      const answer = errorMsg || 'Error: el servidor local de Bonsai 2 no respondió. Revisa con: bonsai-server status'
      stepPayloadFile = null
      // En un bloque nuevo: el 0 suele ser el razonamiento que ya se mostró.
      yield { kind: 'text', index: stepMaxIndex + 1, text: answer }
      yield { kind: 'stop', stopReason: 'end_turn', usage: null }
      return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
    }

    stepPayloadFile = null
    for (const c of pendingTools) yield c
    yield stopChunk || { kind: 'stop', stopReason: finalResult.stopReason, usage: finalResult.usage }

    // Uno por paso, aunque venga vacío: así cada pensamiento vuelve al paso que lo produjo.
    const list = turnThinking.get(e.turnId) || []
    list.push(typeof finalResult.thinking === 'string' ? finalResult.thinking : '')
    turnThinking.set(e.turnId, list)

    if (finalResult.usage) {
      const u = finalResult.usage
      lastTokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
      updateStatus($, cfg.ctx)
      const threshold = Math.floor((cfg.ctx * cfg.compactPct) / 100)
      if (lastTokens >= threshold) {
        needsCompact = true
      }
    } else {
      updateStatus($, cfg.ctx)
    }

    return {
      turnId: e.turnId,
      index: e.index,
      answer: finalResult.answer,
      toolUses: finalResult.toolUses,
      stopReason: finalResult.stopReason,
      usage: finalResult.usage,
    }
  })
    // Si el hook de arriba falla, el motor mandaría el paso a Anthropic con la conversación completa.
    // Este .catch lo impide: cierra el paso con un error local, salvo si el hook ya lo había pasado a Anthropic.
    .catch(async function* ($, e, next) {
      if (next.called) return yield* next(e)
      const file = stepPayloadFile
      stepPayloadFile = null
      if (file) {
        try {
          await $.process.run(['rm', '-f', file])
        } catch {
          // Best-effort cleanup of the request copy.
        }
      }
      const err = next.error
      const why = err && (err.message || err.kind) ? String(err.message || err.kind) : 'falla desconocida'
      const answer = `Error del plugin bonsai-lead (${why}). Este paso no se mandó a Anthropic. Vuelve a intentarlo, o usa /bonsai off para pasar el Lead a Anthropic.`
      yield { kind: 'text', index: stepMaxIndex + 1, text: answer }
      yield { kind: 'stop', stopReason: 'end_turn', usage: null }
      return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage: null }
    })

  on('turn.complete', async ($, e, next) => {
    const res = await next(e)
    turnThinking.delete(e.turnId)
    if (enabled && e.agentId === undefined && needsCompact) {
      needsCompact = false
      const cfg = await readConfig($)
      try {
        $.ui.log(`Bonsai 2 alcanzó ${lastTokens}/${cfg.ctx} tokens; compactando conversación...`)
        await $.session.compact()
        lastTokens = 0
        updateStatus($, cfg.ctx)
      } catch {
        // Compaction may be rejected if another turn already started.
      }
    }
    return res
  })
}
