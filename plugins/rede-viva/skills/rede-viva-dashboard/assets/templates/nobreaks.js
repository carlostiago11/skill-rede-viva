/* ============================================================================
 * MONITORAMENTO DE NOBREAKS (UPS) — Business Text (marcusolsson-dynamictext-panel v5+)
 * Um painel só: cabeçalho com KPIs, um nó por nobreak em volta do hexágono central,
 * card de unidades + indicadores, lista EM ATENÇÃO e 3 gráficos de 6 h (carga, tensão, autonomia).
 * Entrada: context.panelData.series — itens de UPS do Zabbix (consulta do painel, veja SKILL.md).
 * Sem rede, sem eval: só lê os dados que o próprio Grafana entrega ao painel.
 * ========================================================================== */
const CFG = {
  STALE_MS: 6 * 3600 * 1000,       // sem nenhum ponto nesta janela = SEM DADOS (offline). Use a janela da consulta (now-6h)
  HIST_H: 6, BUCKETS: 24,          // gráficos: horas de histórico e quantidade de pontos
  BAT_CRIT: 20, BAT_WARN: 50,      // bateria (%) abaixo disto = crítico / atenção
  RUNTIME_CRIT_MIN: 10,            // autonomia (min) abaixo disto = crítico
  LOAD_WARN: 80,                   // carga (%) acima disto = atenção
  // Nome do host -> código exibido (remove o prefixo) e sigla do site (1º trecho do código).
  CODE_STRIP: /^(ups|nobreak|nbk)[\s_-]+/i,
  SITE_REGEX: /^([^\s_-]+)/,       // grupo 1 do código = sigla do site (nós do mesmo site ficam lado a lado)
  NAMES: {},                       // sigla -> nome do local, ex.: { SITE1: 'Filial Norte' } (aparece no tooltip)
  SITE_ORDER: [],                  // ordem das siglas em volta do hexágono; as demais vêm depois, em ordem alfabética
  // Itens do Zabbix, pelo nome sem o prefixo do template ("APC UPS: Battery capacity" também casa).
  ITEMS: {
    status: /output status$/i, cap: /battery capacity$/i, rt: /battery runtime remaining$/i, load: /output load$/i,
    vin: /input voltage$/i, vout: /output voltage$/i, freq: /input frequency$/i, rep: /battery replace indicator$/i, bst: /battery status$/i,
  },
};
const OUT = { 1: 'desconhecido', 2: 'online', 3: 'na bateria', 4: 'smart boost', 5: 'em espera', 6: 'bypass (software)', 7: 'desligado',
  8: 'reiniciando', 9: 'bypass (chave)', 10: 'bypass (falha)', 11: 'aguardando energia', 12: 'smart trim', 13: 'eco', 14: 'hot standby',
  15: 'teste de bateria', 16: 'bypass emergência', 17: 'static bypass standby', 18: 'economia', 19: 'eConversion', 20: 'charger only' };   // upsBasicOutputStatus (APC PowerNet-MIB)
const ON_BATT = [3, 15], BYPASS = [6, 9, 10, 16, 17];
const C = { ok: '#22e58a', warn: '#ffc21a', bad: '#ff3b4e', cy: '#19d3ee', cy2: '#2dd4bf', tx: '#e8f1fb', dim: '#8ea6c4', bl: '#3b82f6' };
const el = context.element;
const pad = n => String(n).padStart(2, '0');
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const RANK = { crit: 0, batt: 1, nosnmp: 2, warn: 3, ok: 4 };
const arr = v => (v && v.toArray ? v.toArray() : Array.from(v || []));
const okv = x => x !== null && x !== undefined && !isNaN(x);

/* --------------------------------- DADOS ---------------------------------- */
// "host: APC UPS: Battery capacity" -> { host, item }
function splitName(raw) {
  const s = String(raw), i = s.indexOf(': ');
  return i < 0 ? { host: s, item: '' } : { host: s.slice(0, i).trim(), item: s.slice(i + 2).trim() };
}
const nowMs = Date.now(), tTo = nowMs, tFrom = nowMs - CFG.HIST_H * 3600 * 1000;
const hostsMap = {};
((context.panelData && context.panelData.series) || []).forEach(s => {
  const fields = s.fields || [], tf = fields.find(f => f.type === 'time'), times = tf ? arr(tf.values).map(Number) : [];
  fields.filter(f => f.type === 'number').forEach(f => {
    let raw = (f.state && f.state.displayName) || (f.config && f.config.displayNameFromDS) || '';
    if (!raw || /^value$/i.test(raw)) raw = s.name || s.refId || f.name || '';
    const nm = splitName(raw);
    const key = Object.keys(CFG.ITEMS).find(k => CFG.ITEMS[k].test(nm.item));
    if (!key || !nm.host) return;
    const h = hostsMap[nm.host] || (hostsMap[nm.host] = {});       // host com série vazia entra como SEM DADOS
    const vals = arr(f.values), pts = [];
    for (let i = 0; i < vals.length; i++) if (okv(vals[i]) && times[i] != null) pts.push([times[i], +vals[i]]);
    if (!pts.length) return;
    const last = pts[pts.length - 1][0], cur = h[key];
    if (!cur || last > cur.last || (last === cur.last && !/phase/i.test(nm.item) && /phase/i.test(cur.item))) h[key] = { pts, last, item: nm.item };
  });
});
function model() {
  return Object.keys(hostsMap).map(host => {
    const h = hostsMap[host], m = {};
    Object.keys(CFG.ITEMS).forEach(k => { const x = h[k]; m[k] = x && nowMs - x.last <= CFG.STALE_MS ? x.pts[x.pts.length - 1][1] : null; });
    const code = host.replace(CFG.CODE_STRIP, '') || host;
    const sm = CFG.SITE_REGEX.exec(code), site = (sm && sm[1] ? sm[1].toUpperCase() : 'OUTROS');
    const c = { host, code, site, m, reasons: [], hist: h };
    const anyData = ['status', 'cap', 'rt', 'load', 'vin', 'rep', 'bst'].some(k => m[k] != null);
    const minRt = m.rt != null ? m.rt / 60 : null;
    c.onBatt = m.status != null && ON_BATT.indexOf(+m.status) >= 0;
    if (!anyData) {
      c.cls = 'nosnmp'; c.cat = 'off'; c.reasons.push('sem dados');
      const lastAny = Math.max(0, ...Object.keys(h).map(k => h[k].last));
      c.since = lastAny ? Math.floor(lastAny / 1000) : null;      // "sem dados há ..." (desde a última leitura vista)
      return c;
    }
    const crit = [], warn = [];
    if (minRt != null && minRt < CFG.RUNTIME_CRIT_MIN) crit.push(`autonomia ${Math.round(minRt)} min`);
    if (m.cap != null && m.cap < CFG.BAT_CRIT) crit.push(`bateria ${Math.round(m.cap)}%`);
    if (m.status != null && +m.status === 7) crit.push('saída desligada');
    if (m.bst != null && +m.bst === 4) crit.push('falha na bateria');
    if (m.cap != null && m.cap >= CFG.BAT_CRIT && m.cap < CFG.BAT_WARN) warn.push(`bateria ${Math.round(m.cap)}%`);
    if (m.load != null && m.load > CFG.LOAD_WARN) warn.push(`carga ${Math.round(m.load)}%`);
    if (m.rep != null && +m.rep === 2) warn.push('trocar bateria');
    if (m.bst != null && +m.bst === 3) warn.push('bateria baixa');
    if (m.status != null && BYPASS.indexOf(+m.status) >= 0) warn.push(OUT[+m.status]);
    if (m.status != null && +m.status === 8) warn.push('reiniciando');
    if (c.onBatt) warn.unshift('na bateria');
    c.cls = crit.length ? 'crit' : c.onBatt ? 'batt' : warn.length ? 'warn' : 'ok';
    c.cat = c.cls === 'ok' ? 'ok' : 'alert';
    c.reasons = crit.concat(warn);
    if (c.onBatt && h.status) {                                   // desde quando está na bateria: início da sequência final
      const p = h.status.pts; let i = p.length - 1;
      while (i > 0 && ON_BATT.indexOf(p[i - 1][1]) >= 0) i--;
      c.since = Math.floor(p[i][0] / 1000);
    }
    return c;
  });
}
/* histórico de 6 h (carga, tensão de entrada e saída) agregado em buckets: último valor mantido entre coletas */
function buildHist(cards) {
  const N = CFG.BUCKETS, step = (tTo - tFrom) / N;
  const one = pts => {
    const out = []; let j = 0, last = pts[0][1];
    for (let b = 0; b < N; b++) {
      const t = tFrom + step * (b + 1);
      while (j < pts.length && pts[j][0] <= t) { last = pts[j][1]; j++; }
      out.push(last);
    }
    return out;
  };
  const agg = key => {
    const s = cards.filter(c => c.hist[key]).map(c => one(c.hist[key].pts));
    return Array.from({ length: N }, (_, b) => {
      const v = s.map(a => a[b]).filter(x => x != null);
      return v.length ? { max: Math.max(...v), min: Math.min(...v), avg: v.reduce((a, c) => a + c, 0) / v.length } : null;
    });
  };
  return { load: agg('load'), vin: agg('vin'), vout: agg('vout') };
}

/* ------------------------------ DESENHO ------------------------------------- */
const W = 1536, H = 864;
const f1 = v => (+v).toFixed(1);
const avg = a => { const v = a.filter(x => x != null && !isNaN(x)); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; };
const mx = a => { const v = a.filter(x => x != null && !isNaN(x)); return v.length ? Math.max(...v) : null; };
const mn = a => { const v = a.filter(x => x != null && !isNaN(x)); return v.length ? Math.min(...v) : null; };
const fv = (v, dp, u) => (v == null ? '—' : v.toFixed(dp) + (u || ''));
function durShort(sec) {
  sec = Math.max(0, Math.floor(sec));
  const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60);
  if (d) return `${d}d ${pad(h)}h`;
  if (h) return `${h}h ${pad(m)}min`;
  return `${m}min`;
}
const T = (x, y, s, o) => { o = o || {}; return `<text x="${f1(x)}" y="${f1(y)}" fill="${o.fill || C.tx}" font-size="${o.size || 12}" font-weight="${o.w || 500}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.ls ? ` letter-spacing="${o.ls}"` : ''}${o.extra || ''}>${esc(s)}</text>`; };
const panel = (x, y, w, h, title) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="rgba(9,26,48,.72)" stroke="rgba(70,150,210,.24)"/>` +
  (title ? T(x + 18, y + 26, title, { size: 13, w: 700, ls: 0.5 }) : '');
function upsIcon(cx, cy, s, col) {   // torre de UPS
  const w = 15 * s, h = 24 * s;
  return `<g stroke="${col}" stroke-width="${1.5 * s}" fill="rgba(25,211,238,.07)" stroke-linejoin="round" stroke-linecap="round">` +
    `<rect x="${f1(cx - w / 2)}" y="${f1(cy - h / 2)}" width="${f1(w)}" height="${f1(h)}" rx="${2 * s}"/>` +
    `<path d="M${f1(cx - w / 2 + 3 * s)} ${f1(cy - h / 2 + 5 * s)}h${f1(w - 6 * s)}M${f1(cx - w / 2 + 3 * s)} ${f1(cy - h / 2 + 9 * s)}h${f1(w - 6 * s)}M${f1(cx - w / 2 + 3 * s)} ${f1(cy + 4 * s)}h${f1(4 * s)}"/></g>`;
}
function statusIcon(kind, cx, cy, r, col) {
  if (kind === 'ok') return `<g fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="${cx}" cy="${cy}" r="${r}"/><path d="M${cx - r * .45} ${cy + r * .05}l${r * .3} ${r * .35}l${r * .6} ${-r * .7}"/></g>`;
  if (kind === 'alert') return `<g fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="M${cx} ${cy - r}L${cx + r * 1.05} ${cy + r * .85}H${cx - r * 1.05}Z"/><path d="M${cx} ${cy - r * .35}v${r * .65}M${cx} ${cy + r * .55}v.1"/></g>`;
  return `<g fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round"><circle cx="${cx}" cy="${cy}" r="${r}"/><path d="M${cx - r * .4} ${cy - r * .4}l${r * .8} ${r * .8}M${cx + r * .4} ${cy - r * .4}l${-r * .8} ${r * .8}"/></g>`;
}
function smooth(pts) {
  if (pts.length < 2) return '';
  let d = `M${f1(pts[0][0])} ${f1(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    d += ` C${f1(p1[0] + (p2[0] - p0[0]) / 6)} ${f1(p1[1] + (p2[1] - p0[1]) / 6)} ${f1(p2[0] - (p3[0] - p1[0]) / 6)} ${f1(p2[1] - (p3[1] - p1[1]) / 6)} ${f1(p2[0])} ${f1(p2[1])}`;
  }
  return d;
}
/* gráfico de linhas com área, eixo Y e grade */
function chart(x, y, w, h, series, ymin, ymax, ticks, fmtTick, uid) {
  let s = '';
  const sy = v => y + h - (Math.max(ymin, Math.min(ymax, v)) - ymin) / (ymax - ymin) * h;
  ticks.forEach(t => { s += `<line x1="${x}" x2="${x + w}" y1="${f1(sy(t))}" y2="${f1(sy(t))}" stroke="rgba(120,170,220,.16)"/>` + T(x - 8, sy(t) + 4, fmtTick(t), { size: 10, fill: C.dim, anchor: 'end' }); });
  series.forEach((sr, k) => {
    const pts = []; sr.data.forEach((v, i) => { if (v != null) pts.push([x + w * i / (sr.data.length - 1), sy(v)]); });
    if (pts.length < 2) return;
    const d = smooth(pts);
    if (sr.fill) s += `<path d="${d} L${f1(pts[pts.length - 1][0])} ${f1(y + h)} L${f1(pts[0][0])} ${f1(y + h)}Z" fill="url(#${uid}${k})"/>`;
    s += `<path d="${d}" fill="none" stroke="${sr.col}" stroke-width="${sr.sw || 2}" stroke-linejoin="round" stroke-linecap="round" filter="url(#nbk-glow)"/>`;
  });
  return s;
}
function areaGrad(id, col, op) { return `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity="${op}"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient>`; }
function tile(x, y, w, h, kind, label, value, unit, frac, col) {
  let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="rgba(6,20,38,.8)" stroke="rgba(70,150,210,.2)"/>`;
  const ix = x + 24, iy = y + 26, ic = `fill="none" stroke="${col}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"`;
  const icons = {
    bat: `<rect x="${ix - 10}" y="${iy - 7}" width="18" height="14" rx="2" ${ic}/><path d="M${ix + 9} ${iy - 3}v6M${ix - 5} ${iy + 1}h8M${ix - 1} ${iy - 3}v8" ${ic}/>`,
    gauge: `<path d="M${ix - 11} ${iy + 6}a11 11 0 1 1 22 0" ${ic}/><path d="M${ix} ${iy + 6}l5 -8" ${ic}/>`,
    plug: `<path d="M${ix - 4} ${iy - 9}v6M${ix + 4} ${iy - 9}v6M${ix - 7} ${iy - 3}h14v5a7 7 0 0 1 -14 0zM${ix} ${iy + 9}v4" ${ic}/>`,
    clock: `<circle cx="${ix}" cy="${iy}" r="10" ${ic}/><path d="M${ix} ${iy - 5}v5l4 3" ${ic}/>`,
    wave: `<path d="M${ix - 12} ${iy}h4l3 -7l5 14l3 -7h5" ${ic}/>`,
  };
  s += icons[kind] || '';
  s += T(x + 44, y + 26, label, { size: 11, fill: C.dim });
  s += T(x + 16, y + 56, value, { size: 22, w: 600 }) + (unit ? T(x + 16 + (String(value).length * 12.4) + 4, y + 56, unit, { size: 15, w: 500 }) : '');
  s += `<rect x="${x + 16}" y="${y + h - 16}" width="${w - 32}" height="5" rx="2.5" fill="rgba(120,170,220,.2)"/>`;
  s += `<rect x="${x + 16}" y="${y + h - 16}" width="${f1(Math.max(0, Math.min(1, frac || 0)) * (w - 32))}" height="5" rx="2.5" fill="${col}"/>`;
  return s;
}
function veinSvg(d, len, col, state, k) {
  let s = `<path d="${d}" fill="none" stroke="${col}" stroke-width="9" opacity=".10" stroke-linecap="round"/>` +
    `<path d="${d}" fill="none" stroke="#071426" stroke-width="5" stroke-linecap="round"/>`;
  if (state === 'bad') return s + `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-dasharray="3 12" stroke-linecap="round"><animate attributeName="opacity" values="1;.2;1" dur="1.2s" repeatCount="indefinite"/></path>`;
  s += `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" opacity=".6" stroke-linecap="round"/>`;
  const n = Math.max(2, Math.round(len / 80)), dur = Math.max(2, len / 55);
  for (let i = 0; i < n; i++) {
    s += `<circle r="${i % 3 === 0 ? 3.4 : 2.6}" fill="${col}" filter="url(#nbk-glow)"><animateMotion path="${d}" dur="${f1(dur)}s" begin="-${f1(dur * i / n)}s" repeatCount="indefinite"/></circle>`;
  }
  return s;
}

function render(cards, data, hist) {
  const n = cards.length;
  const cnt = k => cards.filter(c => c.cat === k).length;
  const nOk = cnt('ok'), nAl = cnt('alert'), nOff = cnt('off');
  const pct = n ? nOk / n : 0;
  const hubCol = !n ? C.dim : (nOk === 0 || pct < 0.7) ? C.bad : (nAl || nOff) ? C.warn : C.ok;
  const hubTxt = hubCol === C.ok ? 'ONLINE' : hubCol === C.warn ? 'ATENÇÃO' : 'CRÍTICO';
  const nowS = Math.floor(Date.now() / 1000);

  let s = `<defs>
  <linearGradient id="nbk-bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#040b17"/><stop offset=".55" stop-color="#061427"/><stop offset="1" stop-color="#03101e"/></linearGradient>
  <pattern id="nbk-grid" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="rgba(70,150,210,.07)"/></pattern>
  <filter id="nbk-glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="nbk-glow2" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="7" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <linearGradient id="nbk-ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22e58a"/><stop offset="1" stop-color="#19d3ee"/></linearGradient>
  ${areaGrad('nbk-a0', C.ok, 0.35)}${areaGrad('nbk-a1', C.cy, 0.25)}${areaGrad('nbk-b0', C.ok, 0.30)}${areaGrad('nbk-b1', C.bl, 0.28)}
  </defs>
  <rect width="${W}" height="${H}" fill="url(#nbk-bg)"/><rect width="${W}" height="${H}" fill="url(#nbk-grid)"/>`;

  /* ── cabeçalho ── */
  s += upsIcon(54, 50, 1.45, C.cy) + T(100, 52, 'MONITORAMENTO DE NOBREAKS', { size: 25, w: 600 }) +
    T(100, 74, 'DISPONIBILIDADE  •  ENERGIA  •  CONTINUIDADE', { size: 12, fill: C.dim, ls: 1.5 });
  const kp = (x, kind, label, v, col, bg) => `<rect x="${x}" y="16" width="168" height="76" rx="7" fill="${bg}" stroke="${col}" stroke-opacity=".75"/>` +
    statusIcon(kind, x + 36, 54, 15, col) + T(x + 70, 34, label, { size: 11, fill: col, w: 700 }) + T(x + 70, 66, String(v), { size: 34, w: 700, fill: kind === 'alert' ? C.warn : kind === 'off' ? C.bad : C.ok }) +
    T(x + 70, 84, `DE ${n} UNIDADES`, { size: 9.5, fill: C.dim, ls: 0.6 });
  s += kp(973, 'ok', 'ONLINE', nOk, C.ok, 'rgba(34,229,138,.07)') + kp(1155, 'alert', 'ALERTA', nAl, C.warn, 'rgba(255,194,26,.07)') + kp(1337, 'off', 'OFFLINE', nOff, C.bad, 'rgba(255,59,78,.08)');

  /* ── centro: um nó por nobreak (sem agrupar por regional) ── */
  s += `<rect x="18" y="115" width="1082" height="530" rx="10" fill="rgba(9,26,48,.5)" stroke="rgba(70,150,210,.18)"/>`;
  const CX = 559, CY = 380, RX = 452, RYY = 205;
  const ord = k => { const i = CFG.SITE_ORDER.indexOf(k); return i < 0 ? 99 : i; };
  const units = cards.slice().sort((a, b) => ord(a.site) - ord(b.site) || a.code.localeCompare(b.code, 'pt-BR', { numeric: true }));
  const veins = [], nodes = [];
  units.forEach((c, i) => {
    const a = (-90 + 360 * i / units.length) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const nx = CX + RX * ca, ny = CY + RYY * sa, R = 21;
    const col = c.cat === 'off' || c.cls === 'crit' ? C.bad : c.cat === 'alert' ? C.warn : C.ok;
    const dx = CX - nx, dy = CY - ny, dist = Math.hypot(dx, dy), ux = dx / dist, uy = dy / dist;
    const p0 = [nx + ux * (R + 4), ny + uy * (R + 4)], p1 = [CX - ux * 88, CY - uy * 78], L = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const side = (i % 2 ? 1 : -1) * L * 0.05, px = -uy, py = ux;
    const d = `M${f1(p0[0])} ${f1(p0[1])} C${f1(p0[0] + ux * L * .35 + px * side)} ${f1(p0[1] + uy * L * .35 + py * side)} ${f1(p1[0] - ux * L * .35 + px * side)} ${f1(p1[1] - uy * L * .35 + py * side)} ${f1(p1[0])} ${f1(p1[1])}`;
    veins.push(veinSvg(d, L, col, c.cat === 'off' ? 'bad' : 'ok', i));
    const m = c.m, tip = `${c.host}\n${CFG.NAMES[c.site] || c.site}\n` + (c.cat === 'off' ? c.reasons.join(', ') :
      `status: ${m.status != null ? OUT[+m.status] || m.status : '—'}\nbateria ${fv(m.cap, 0, '%')} · carga ${fv(m.load, 0, '%')} · autonomia ${m.rt != null ? Math.round(m.rt / 60) + ' min' : '—'}\nentrada ${fv(m.vin, 0, ' V')} · saída ${fv(m.vout, 0, ' V')}` + (c.reasons.length ? '\n' + c.reasons.join(', ') : ''));
    const outx = nx + ca * (R + 9), outy = ny + sa * (R + 9), right = ca > 0.3, left = ca < -0.3;
    const anc = right ? 'start' : left ? 'end' : 'middle', ly = sa > 0.6 ? outy + 12 : sa < -0.6 ? outy - 2 : outy + 4;
    nodes.push(`<g><title>${esc(tip)}</title><circle cx="${f1(nx)}" cy="${f1(ny)}" r="${R + 8}" fill="${col}" opacity=".08" filter="url(#nbk-glow2)"/>` +
      `<circle cx="${f1(nx)}" cy="${f1(ny)}" r="${R}" fill="#06152a" stroke="${col}" stroke-width="2.6"${c.cat === 'ok' ? '' : ' filter="url(#nbk-glow)"'}>${c.cat === 'ok' ? '' : '<animate attributeName="stroke-opacity" values="1;.35;1" dur="1.3s" repeatCount="indefinite"/>'}</circle>` +
      upsIcon(nx, ny, 0.72, C.cy) + T(outx, ly, c.code.length > 10 ? c.code.slice(0, 9) + '…' : c.code, { size: 11, w: 700, anchor: anc }) + `</g>`);
  });
  s += veins.join('') + nodes.join('');
  const hx = [0, 60, 120, 180, 240, 300].map(d => { const a = d * Math.PI / 180; return `${f1(CX + 92 * Math.cos(a))},${f1(CY + 82 * Math.sin(a))}`; }).join(' ');
  s += `<polygon points="${hx}" fill="rgba(6,24,44,.92)" stroke="${hubCol}" stroke-width="2.4" filter="url(#nbk-glow)"><animate attributeName="stroke-opacity" values="1;.55;1" dur="2.6s" repeatCount="indefinite"/></polygon>` +
    upsIcon(CX, CY - 32, 1.5, C.cy) + T(CX, CY + 12, 'NOBREAKS', { size: 17, w: 700, anchor: 'middle' }) + T(CX, CY + 30, `${n} UNIDADES`, { size: 11, fill: C.dim, anchor: 'middle' }) +
    `<circle cx="${CX - 36}" cy="${CY + 52}" r="7" fill="${hubCol}"/>` + T(CX - 24, CY + 57, hubTxt, { size: 13, w: 700, fill: hubCol }) +
    T(CX + 40, CY + 57, `${Math.round(pct * 100)}%`, { size: 12, fill: C.dim });

  /* ── direita: unidades + indicadores de desempenho (um card só) ── */
  const PXX = 1112, PWW = 406;
  s += panel(PXX, 115, PWW, 530, 'UNIDADES E INDICADORES');
  const row = (y, kind, col, label, v) => statusIcon(kind, PXX + 30, y, 10, col) + T(PXX + 56, y + 5, label, { size: 13 }) + T(PXX + PWW - 18, y + 5, String(v), { size: 14, w: 700, fill: col, anchor: 'end' }) +
    `<line x1="${PXX + 16}" x2="${PXX + PWW - 16}" y1="${y + 14}" y2="${y + 14}" stroke="rgba(120,170,220,.12)"/>`;
  s += row(160, 'ok', C.ok, 'ONLINE', nOk) + row(190, 'alert', C.warn, 'ALERTA', nAl) + row(220, 'off', C.bad, 'OFFLINE', nOff);
  const caps = cards.map(c => c.m.cap), loads = cards.map(c => c.m.load), vins = cards.map(c => c.m.vin), vouts = cards.map(c => c.m.vout), rts = cards.map(c => c.m.rt != null ? c.m.rt / 60 : null), fr = cards.map(c => c.m.freq);
  const tw = 187, th = 78, tx0 = PXX + 12, ty0 = 246;
  const cap = avg(caps), ld = avg(loads), vi = avg(vins), vo = avg(vouts), rt = avg(rts), fq = avg(fr);
  s += tile(tx0, ty0, tw, th, 'bat', 'CARGA DA BATERIA', cap == null ? '—' : Math.round(cap), cap == null ? '' : '%', (cap || 0) / 100, C.ok) +
    tile(tx0 + tw + 10, ty0, tw, th, 'gauge', 'CARGA DAS UPS', ld == null ? '—' : Math.round(ld), ld == null ? '' : '%', (ld || 0) / 100, C.cy) +
    tile(tx0, ty0 + th + 8, tw, th, 'plug', 'TENSÃO DE ENTRADA', vi == null ? '—' : Math.round(vi), vi == null ? '' : 'V', (vi || 0) / 260, C.cy) +
    tile(tx0 + tw + 10, ty0 + th + 8, tw, th, 'plug', 'TENSÃO DE SAÍDA', vo == null ? '—' : Math.round(vo), vo == null ? '' : 'V', (vo || 0) / 260, C.cy) +
    tile(tx0, ty0 + 2 * (th + 8), tw, th, 'clock', 'AUTONOMIA ESTIMADA', rt == null ? '—' : Math.round(rt), rt == null ? '' : 'min', (rt || 0) / Math.max(1, mx(rts) || 1), C.cy) +
    tile(tx0 + tw + 10, ty0 + 2 * (th + 8), tw, th, 'wave', 'FREQUÊNCIA', fq == null ? '—' : Math.round(fq), fq == null ? '' : 'Hz', (fq || 0) / 70, C.cy);
  const ay = ty0 + 3 * (th + 8) + 14;
  s += `<line x1="${PXX + 16}" x2="${PXX + PWW - 16}" y1="${ay - 10}" y2="${ay - 10}" stroke="rgba(120,170,220,.2)"/>` + T(PXX + 18, ay + 6, 'EM ATENÇÃO', { size: 11, w: 700, fill: C.dim, ls: 1.5 });
  const att = cards.filter(c => c.cat !== 'ok').sort((a, b) => RANK[a.cls] - RANK[b.cls] || a.code.localeCompare(b.code, 'pt-BR', { numeric: true }));
  const maxA = Math.max(1, Math.floor((640 - (ay + 22)) / 18) + 1);
  if (!att.length) s += T(PXX + 18, ay + 30, 'Nenhuma unidade em atenção', { size: 12, fill: C.ok });
  att.slice(0, att.length > maxA ? maxA - 1 : maxA).forEach((c, i) => {
    const y = ay + 28 + i * 18, col = c.cat === 'off' || c.cls === 'crit' ? C.bad : C.warn;
    s += `<circle cx="${PXX + 24}" cy="${y - 4}" r="4" fill="${col}"><animate attributeName="opacity" values="1;.35;1" dur="1.4s" repeatCount="indefinite"/></circle>` +
      T(PXX + 38, y, c.code.length > 10 ? c.code.slice(0, 9) + '…' : c.code, { size: 12, w: 700 }) +
      T(PXX + 128, y, (c.reasons[0] || '').slice(0, 20), { size: 11, fill: C.dim }) +
      (c.since ? T(PXX + PWW - 18, y, durShort(nowS - c.since), { size: 11, fill: col, anchor: 'end', extra: ` data-ago="${c.since}"` }) : '');
  });
  if (att.length > maxA) s += T(PXX + 38, ay + 28 + (maxA - 1) * 18, `+ ${att.length - maxA + 1} outras`, { size: 11, fill: C.dim });

  /* ── gráficos inferiores ── */
  const by = 658, bh = 184;
  s += panel(18, by, 542, bh, 'CARGA DAS UPS') + panel(572, by, 523, bh, 'TENSÃO DE ENTRADA E SAÍDA') + panel(1112, by, 406, bh, 'AUTONOMIA DA BATERIA');
  const col2 = (arr, k) => (arr || []).map(p => (p ? p[k] : null));
  if (hist && hist.load.some(Boolean)) {
    s += chart(70, by + 44, 340, 110, [{ data: col2(hist.load, 'avg'), col: C.cy, fill: true, sw: 2 }, { data: col2(hist.load, 'max'), col: C.ok, fill: true, sw: 2 }], 0, 100, [0, 25, 50, 75, 100], v => v + '%', 'nbk-a');
  } else s += T(240, by + 100, 'sem histórico', { size: 12, fill: C.dim, anchor: 'middle' });
  const lg = (x, y, col, label, v) => `<circle cx="${x}" cy="${y - 4}" r="4.5" fill="${col}"/>` + T(x + 12, y, label, { size: 12 }) + T(x + 108, y, v, { size: 12, w: 600, anchor: 'end' });
  s += lg(448, by + 78, C.ok, 'Máxima', fv(mx(loads), 0, '%')) + lg(448, by + 108, C.cy, 'Média', fv(ld, 0, '%')) + lg(448, by + 138, C.bl, 'Mínima', fv(mn(loads), 0, '%'));
  if (hist && (hist.vin.some(Boolean) || hist.vout.some(Boolean))) {
    s += chart(630, by + 44, 300, 110, [{ data: col2(hist.vin, 'avg'), col: C.ok, fill: true, sw: 2 }, { data: col2(hist.vout, 'avg'), col: C.bl, fill: true, sw: 2 }], 140, 260, [140, 170, 200, 230, 260], v => v + ' V', 'nbk-b');
  } else s += T(780, by + 100, 'sem histórico', { size: 12, fill: C.dim, anchor: 'middle' });
  s += T(962, by + 86, 'Entrada', { size: 11, fill: C.dim }) + `<circle cx="968" cy="${by + 104}" r="4.5" fill="${C.ok}"/>` + T(980, by + 108, fv(vi, 0, ' V'), { size: 14, w: 600 }) +
    T(962, by + 134, 'Saída', { size: 11, fill: C.dim }) + `<circle cx="968" cy="${by + 152}" r="4.5" fill="${C.bl}"/>` + T(980, by + 156, fv(vo, 0, ' V'), { size: 14, w: 600 });
  const rmax = mx(rts) || 0, rcx = 1190, rcy = by + 104, rr = 46, rc = 2 * Math.PI * rr, frac = rt != null && rmax ? Math.min(1, rt / rmax) : 0;
  s += `<circle cx="${rcx}" cy="${rcy}" r="${rr}" fill="none" stroke="rgba(120,170,220,.2)" stroke-width="11"/>` +
    `<circle cx="${rcx}" cy="${rcy}" r="${rr}" fill="none" stroke="url(#nbk-ring)" stroke-width="11" stroke-linecap="round" stroke-dasharray="${f1(rc * frac)} ${f1(rc)}" transform="rotate(-90 ${rcx} ${rcy})" filter="url(#nbk-glow)"/>` +
    T(rcx, rcy + 4, rt == null ? '—' : String(Math.round(rt)), { size: 26, w: 700, anchor: 'middle' }) + T(rcx, rcy + 24, 'min', { size: 14, anchor: 'middle', fill: C.tx });
  const rg = (y, col, label, v) => `<circle cx="1272" cy="${y - 4}" r="4.5" fill="${col}"/>` + T(1284, y, label, { size: 12 }) + T(1500, y, v, { size: 12, w: 600, anchor: 'end' });
  s += rg(by + 78, C.ok, 'Máxima', fv(rmax || null, 0, ' min')) + rg(by + 108, C.cy, 'Média', fv(rt, 0, ' min')) + rg(by + 138, C.bl, 'Mínima', fv(mn(rts), 0, ' min'));
  s += T(1518, 858, 'atualizado', { size: 10, fill: C.dim, anchor: 'end', extra: ' data-stamp="1"' });
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" width="100%" height="100%" style="display:block;font-family:Inter,'Segoe UI',system-ui,sans-serif">${s}</svg>`;
}

/* ------------------------------ CICLO --------------------------------------- */
function tick() {
  const ns = Math.floor(Date.now() / 1000);
  el.querySelectorAll('[data-ago]').forEach(e => { const t = +e.getAttribute('data-ago'); if (t) e.textContent = durShort(ns - t); });
  el.querySelectorAll('[data-stamp]').forEach(e => { e.textContent = 'atualizado ' + new Date().toLocaleTimeString('pt-BR'); });
}
const cards = model();
const sig = JSON.stringify(cards.map(c => [c.host, c.cls, c.since, c.m, c.reasons]));
el.style.cssText = 'width:100%;height:100%;padding:0;margin:0;overflow:hidden;background:#040b17;';
if (el.parentElement) { el.parentElement.style.height = '100%'; el.parentElement.style.overflow = 'hidden'; }
if (el.__tick) clearInterval(el.__tick);
if (!cards.length) {
  el.__sig = null;
  el.innerHTML = '';
  const m = document.createElement('div');
  m.style.cssText = 'width:100%;height:100%;display:grid;place-items:center;color:#8ea6c4;font:13px Inter,sans-serif;letter-spacing:.14em';
  m.textContent = 'SEM DADOS DE NOBREAKS (verifique o grupo e o filtro de itens da consulta)';
  el.appendChild(m);
  return;
}
if (el.__sig !== sig || !el.querySelector('svg')) {
  el.__sig = sig;
  // O SVG é montado a partir de texto, mas todo valor dinâmico passa por esc(); o DOMParser só lê SVG (não executa script).
  const doc = new DOMParser().parseFromString(render(cards, null, buildHist(cards)), 'image/svg+xml');
  el.innerHTML = '';
  if (doc.getElementsByTagName('parsererror').length) { el.textContent = 'erro ao montar o desenho'; return; }
  el.appendChild(document.importNode(doc.documentElement, true));
}
tick();
el.__tick = setInterval(() => { if (!el.isConnected) { clearInterval(el.__tick); return; } tick(); }, 1000);
