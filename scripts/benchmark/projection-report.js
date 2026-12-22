'use strict'

// The browser receives the same precomputed scenarios as the JSON reader.
// Keep all experimental strings in text nodes, including untrusted model ids.
function formatters() {
  const num = (n, digits = 0, signed = false) => n == null ? '—' : n.toLocaleString('es-MX', {
    minimumFractionDigits: digits, maximumFractionDigits: digits, signDisplay: signed ? 'exceptZero' : 'auto',
  })
  const name = h => ({ claude: 'Claude Code', codex: 'Codex', agy: 'AGY' })[h]
  const gap = h => num(h.options.gapMinutes) + ' min' + (h.options.rebuild ? ' con reescritura' : '')
  const horizon = n => n === 'remaining' ? 'Hasta el final' : num(n)
  const sample = h => (h.reference ? num(h.sessions) + ' de ' + num(h.reference.sessions) : num(h.sessions)) +
    ' sesiones largas conservan las trazas necesarias. Suman ' + num(h.requests) + ' solicitudes del Lead y ' +
    num(h.compactions) + ' compactaciones automáticas.'
  const notes = [
    'Se simula una sola intervención. Un valor positivo de contexto evitado supone que Aether deja menos tokens para las siguientes solicitudes. El tamaño real de esa diferencia sigue sin medirse.',
    'Reutilizamos los contadores históricos del Lead de Aether en Claude como carga común, con las tarifas de cada modelo. Los costos futuros de los tres entornos son simulaciones. El ahorro en USD es el costo nativo menos el de Aether.',
    'El beneficio termina en la primera compactación, caída del contexto por debajo del 99 %, pausa de al menos el corte elegido o lectura insuficiente del prefijo. Con reescritura se permite recuperar un prefijo frío si se observa una escritura de al menos el 99 %. Los cortes entre respuestas son supuestos de continuidad.',
    'Cada sesión pesa lo mismo y dentro de ella cada posición elegible pesa lo mismo. La cobertura indica la proporción ponderada de posiciones donde el ahorro de caché alcanza el sobrecosto medio. Las ventanas se solapan y la muestra cambia con la duración.',
    'El umbral en lecturas supone continuidad sin reescrituras. Los milisegundos necesarios por lectura indican cuánto tiempo habría que ahorrar para igualar el reloj inicial. La velocidad futura queda sin estimar cuando faltan tasas específicas del proveedor.',
  ]
  return { num, name, gap, horizon, sample, notes }
}

function markdown(data) {
  const { num, name, gap, horizon, sample, notes } = formatters()
  const lines = ['# Aether Benchmark ' + data.benchmarkVersion + ' · Proyección de sesiones largas', '', ...notes.flatMap(x => [x, '']),
    '## Pares iniciales', '', '| Entorno | Pares | Excluidos | Nativo USD | Aether USD | Diferencia USD | Diferencia s |',
    '|---|---:|---:|---:|---:|---:|---:|']
  const line = fields => lines.push('| ' + fields.join(' | ') + ' |')
  for (const s of data.seeds) {
    line([name(s.host) + (s.diagnostic ? ' (solo)' : ''), s.eligible.length, s.excluded.length,
      num(s.nativeUsd, 6), num(s.aetherUsd, 6), s.unavailable || num(s.deltaUsd, 6, true), num(s.unavailable ? null : s.deltaMs / 1000, 2, true)])
  }
  for (const h of data.histories) {
    lines.push('', '## Corte de ' + gap(h), '', sample(h), '')
    for (const s of data.seeds) for (const x of h.byHost[s.host]) {
      const threshold = n => n == null ? 'sin equilibrio' : num(n) + ' lecturas'
      lines.push('### ' + name(s.host) + ' con ' + num(x.block) + ' tokens netos evitados', '',
        'Con caché continua, ' + threshold(x.breakEvenReads) + '. Con una lectura adicional de 350,000 tokens, ' +
        threshold(x.withExtra350k) + '. El costo adicional supuesto es de ' + num(x.extraUsd, 6) + ' USD.', '',
        '| Solicitudes futuras | Sesiones | Lecturas | Reescrituras | Nativo USD | Aether USD | Ahorro USD | Ahorro % | Cobertura % | Tokens mínimos | ms necesarios por lectura | ms ahorrados |',
        '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
      for (const r of x.rows) {
        line([horizon(r.horizon), r.sessions, num(r.reads, 2), num(r.rewrites, 3), num(r.nativeUsd, 5),
          num(r.aetherUsd, 5), num(r.savedUsd, 6, true), num(r.savedPct, 3, true), num(r.coveredPct, 2),
          num(r.breakEvenTokens), num(r.requiredMsPerRead, 1), num(r.clock?.savedMs, 1, true)])
      }
      lines.push('')
    }
  }
  return lines.join('\n')
}

function interactive(data, { num, name, gap, horizon, sample, notes }) {
  const el = id => document.getElementById(id)
  function add(parent, tag, content, cls) {
    const node = document.createElement(tag)
    if (content != null) node.textContent = content
    if (cls) node.className = cls
    parent.append(node)
    return node
  }
  function select(id, items, label, selected) {
    items.forEach((v, i) => el(id).add(new Option(label(v), i, false, i === selected)))
    el(id).addEventListener('change', render)
  }
  function row(id, cells, highlight) {
    const tr = add(el(id), 'tr', null, highlight ? 'selected' : '')
    cells.forEach((v, i) => add(tr, i ? 'td' : 'th', v))
  }
  const seeds = data.seeds.filter(s => !s.unavailable)
  const describe = s => name(s.host) + (s.diagnostic ? ' (solo)' : '')
  const horizons = data.histories[0].byHost[seeds[0]?.host]?.[0].rows.map(r => r.horizon) || []
  el('version').textContent = 'Aether Benchmark ' + data.benchmarkVersion
  for (const s of data.seeds) {
    if (s.unavailable) {
      add(el('warnings'), 'p', describe(s) + ' sin estimación (' + s.unavailable + '). Revisa el modelo, la tarifa y los pares resueltos.')
      continue
    }
    const sources = new Set(s.eligible.flatMap(x => x.sources))
    const origin = sources.size === 1 && sources.has('cli') ? 'CLI' : sources.size === 1 && sources.has('list-estimate') ? 'Tarifas' : 'Ver JSON'
    row('base', [describe(s), s.eligible.length, s.excluded.length, origin, num(s.nativeUsd, 5), num(s.aetherUsd, 5),
      num(s.deltaUsd, 5, true), num(s.deltaMs / 1000, 2, true), num(s.price.cacheRead * 1e6 / s.per, 3)])
  }
  for (const note of notes) add(el('method'), 'p', note)
  if (!seeds.length) { el('experiment').hidden = true; return }
  select('history', data.histories, gap, 0)
  select('block', data.blocks, n => num(n) + ' tokens', Math.max(0, data.blocks.indexOf(20000)))
  select('horizon', horizons, n => horizon(n) + (typeof n === 'number' ? ' solicitudes' : ''), horizons.length - 1)
  select('host', seeds, describe, 0)

  function render() {
    const h = data.histories[el('history').value]
    const scenario = s => h.byHost[s.host][el('block').value]
    const current = s => scenario(s).rows[el('horizon').value]
    const first = current(seeds[0])
    el('sample').textContent = sample(h)
    el('reference').textContent = h.reference && h.reference.cacheLeadPct != null ?
      'En la referencia completa, la lectura y escritura de caché representan ' + num(h.reference.cacheLeadPct, 1) +
      ' % del costo del Lead y ' + num(h.reference.cacheTotalPct, 1) + ' % del costo total.' : ''
    el('summary').textContent = first.sessions ?
      num(first.reads, 2) + ' relecturas efectivas por intervención' : 'Sin sesiones suficientes para esa duración'
    el('support').textContent = !first.sessions ? 'Reduce el número de solicitudes futuras.' :
      num(first.requests, 1) + ' solicitudes futuras en promedio, ' + num(first.rewrites, 3) +
      ' reescrituras y ' + num(first.sessions) + (first.sessions === 1 ? ' sola sesión elegible. Interpreta esta fila con cautela.' : ' sesiones elegibles.')
    const scale = Math.max(0.000001, ...seeds.map(s => Math.abs(current(s).savedUsd || 0)))
    el('plot').replaceChildren()
    el('thresholds').replaceChildren()
    for (const s of seeds) {
      const x = scenario(s), r = current(s)
      row('thresholds', [describe(s), num(x.breakEvenReads), x.perPairReads.map(n => num(n)).join(' / '),
        num(x.withExtra350k), num(r.breakEvenTokens), num(r.requiredMsPerRead, 1), num(r.clock?.savedMs, 1, true)])
      if (!r.sessions) continue
      const line = add(el('plot'), 'div', null, 'line')
      const label = add(line, 'div')
      add(label, 'strong', describe(s))
      add(label, 'small', s.model)
      const cls = r.savedUsd < 0 ? 'loss' : 'gain'
      const track = add(line, 'div', null, 'track')
      track.setAttribute('aria-hidden', 'true')
      const bar = add(track, 'i', null, cls)
      bar.style.width = (Math.abs(r.savedUsd) / scale * 50) + '%'
      const delta = add(line, 'div', null, 'value ' + cls)
      add(delta, 'strong', num(r.savedUsd, 5, true) + ' USD')
      add(delta, 'small', num(r.savedPct, 3, true) + ' % del nativo')
      const share = add(line, 'div', null, 'share')
      add(share, 'strong', num(r.coveredPct, 1) + ' %')
      add(share, 'small', 'de cobertura')
    }
    const s = seeds[el('host').value], x = scenario(s)
    el('durations').replaceChildren()
    for (const r of x.rows) {
      row('durations', [horizon(r.horizon), num(r.sessions), num(r.reads, 2), num(r.rewrites, 3),
        num(r.nativeUsd, 5), num(r.aetherUsd, 5), num(r.savedUsd, 5, true), num(r.coveredPct, 1)], r === current(s))
    }
    el('extras').textContent = 'Costos adicionales supuestos para ' + describe(s) + ' por intervención, ' + num(x.extraUsd, 5) + ' USD.'
  }
  render()
}

function html(data) {
  const payload = JSON.stringify(data).replace(/</g, '\\u003c')
  return `<!doctype html>
<html lang="es-MX">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sesiones largas de Aether</title>
<style>
*{box-sizing:border-box}
body{margin:0;color:#152f4a;background:#fff;font:16px/1.5 "Segoe UI","Liberation Sans",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1140px;margin:auto;padding:30px clamp(16px,4vw,48px) 60px}
header{display:flex;justify-content:space-between;color:#4c6274;font-size:14px;gap:12px}
h1,h2{line-height:1.15;letter-spacing:-.035em;text-wrap:balance}
h1{font-size:clamp(34px,5.4vw,61px);margin:36px 0 12px}
h2{font-size:clamp(23px,3vw,31px);margin:40px 0 8px}
p{max-width:78ch;margin:6px 0 16px;color:#4c6274}
.intro{font-size:18px;max-width:72ch}
.controls{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;background:#eaf3fb;padding:19px 24px 22px;border-radius:12px;margin-top:28px}
label{font-size:15px;font-weight:600}
select{padding:10px;border-radius:6px;color:inherit;border:1px solid #8aa4b6;font:inherit;width:100%;display:block;margin-top:5px;background:white}
:focus-visible{outline:3px solid #2664b9;outline-offset:3px}
.line{display:grid;grid-template-columns:minmax(154px,1fr) 2.5fr 152px 100px;align-items:center;gap:14px;padding:15px 0;border-bottom:1px solid #d3e0ea}
.line strong{font-size:18px;letter-spacing:-.02em}
small{display:block;color:#4c6274;font-size:14px;overflow-wrap:anywhere}
.track{height:24px;position:relative;background:#f1f5f8;border-radius:4px}
.track:before{content:"";position:absolute;left:50%;top:-8px;bottom:-8px;border-left:1px solid #152f4a}
.gain{color:#00765f}
.loss{color:#b13c2b}
.track i{background:currentColor;height:100%;position:absolute}
i.gain{left:50%;border-radius:0 4px 4px 0}
i.loss{right:50%;border-radius:4px 0 0 4px}
.value,.share{text-align:right}
#support,#extras,.note{font-size:15px}
.note{margin-top:14px;max-width:84ch}
.flex{display:flex;justify-content:space-between;align-items:end;gap:8px;margin-bottom:12px}
.flex label{min-width:160px}
.wrap{overflow:auto;margin:16px 0}
table{width:100%;border-collapse:collapse;font-size:15px}
th,td{padding:11px 9px;text-align:right;border-bottom:1px solid #d3e0ea}
th{font-weight:600;line-height:1.25}
th:first-child{text-align:left;white-space:nowrap}
thead{background:#eaf3fb}
tbody td{white-space:nowrap}
.selected{background:#e6f5ef}
#method{margin-top:28px;padding-left:21px;border-left:4px solid #a8cbe5}
@media(max-width:760px){.controls{grid-template-columns:1fr;gap:12px;padding:16px}.line{grid-template-columns:1fr auto;gap:6px 12px}.track{grid-column:1/-1;grid-row:2;height:14px;margin-top:8px}.track:before{top:-4px;bottom:-4px}.value{grid-column:2;grid-row:1}.share{grid-column:1/-1;text-align:left}.share>*{display:inline;font-size:14px!important;margin-right:5px}.flex{display:block}.flex label{display:block;margin-top:16px}.line strong{font-size:16px}}
</style>
<body><main>
<header><strong id="version"></strong><span>Simulación de sesiones largas</span></header>
<h1>¿Cuándo se amortiza Aether?</h1>
<p class="intro">Si una decisión deja menos contexto en el hilo, cada relectura posterior puede recuperar parte del costo inicial. Explora cuánto cambia el resultado con el tamaño del bloque y la continuidad de la sesión.</p>
<noscript>Activa JavaScript para explorar los escenarios o consulta la versión en Markdown.</noscript>
<div id="warnings"></div>
<section id="experiment">
<div class="controls">
<label>Contexto evitado por Aether<select id="block"></select></label>
<label>Corte por inactividad<select id="history"></select></label>
<label>Trabajo posterior<select id="horizon"></select></label>
</div>
<div aria-live="polite">
<h2 id="summary"></h2>
<p id="support"></p>
<div id="plot"></div>
</div>
<p class="note"><b>Saldo medio por intervención.</b> A la derecha del cero, Aether ahorra. A la izquierda, cuesta más. La cobertura indica qué proporción de las posiciones ponderadas recupera el sobrecosto medio.</p>
<h2>Punto de equilibrio</h2>
<p>Las primeras columnas suponen relecturas continuas. Los tokens mínimos y el tiempo necesario incorporan la duración seleccionada.</p>
<div class="wrap" role="region" tabindex="0" aria-label="Umbrales por entorno">
<table><thead><tr><th>Entorno</th><th>Lecturas necesarias</th><th>Lecturas por par</th><th>Con 350 mil tokens extra de lectura</th><th>Tokens mínimos</th><th>ms necesarios por lectura</th><th>ms ahorrados estimados</th></tr></thead><tbody id="thresholds"></tbody></table></div>
<p class="note">Un guion indica que faltan datos o que el umbral no se alcanza. Los milisegundos necesarios son un objetivo. Estimar el ahorro de tiempo requiere velocidades por proveedor.</p>
<div class="flex"><h2>Cómo influye la duración</h2><label>Entorno<select id="host"></select></label></div>
<div class="wrap" role="region" tabindex="0" aria-label="Proyección por duración">
<table><thead><tr><th>Solicitudes futuras</th><th>Sesiones</th><th>Lecturas</th><th>Reescrituras</th><th>Nativo USD</th><th>Aether USD</th><th>Ahorro USD</th><th>Cobertura %</th></tr></thead><tbody id="durations"></tbody></table></div>
<p id="extras"></p>
<p class="note">Solo entran las sesiones con suficiente trabajo posterior. Las cifras de distintas filas pueden corresponder a muestras distintas.</p>
</section>
<h2>Datos de partida</h2>
<p id="sample"></p><p id="reference"></p>
<p>Los pares iniciales incluyen solo entregas correctas en ambos modos con costo completo. La diferencia inicial se calcula restando el nativo a Aether. La última columna muestra el precio de leer un millón de tokens en caché.</p>
<div class="wrap" role="region" tabindex="0" aria-label="Pares de calibración">
<table><thead><tr><th>Entorno</th><th>Pares</th><th>Excluidos</th><th>Origen del costo</th><th>Nativo USD</th><th>Aether USD</th><th>Diferencia USD</th><th>Diferencia s</th><th>Lectura USD</th></tr></thead><tbody id="base"></tbody></table></div>
<h2>Alcance del cálculo</h2><div id="method"></div>
</main>
<script>(` + interactive.toString() + ')(' + payload + ',(' + formatters.toString() + ')())</script></body></html>'
}

module.exports = { markdown, html }
