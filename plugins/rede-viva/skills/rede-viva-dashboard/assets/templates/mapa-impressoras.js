/* ============================================================================
 * REDE DE IMPRESSORAS · MAPA  —  Business Text (marcusolsson-dynamictext-panel v5+)
 * Contorno de mapa à esquerda, uma LINHA por regional ligada à CENTRAL (veias verdes;
 * bolinhas vermelhas viajam pela linha: uma por impressora offline) e, à direita, o
 * relatório "FORA DO AR" com nome, IP e tempo de inatividade (até 50 equipamentos).
 * Entrada: context.panelData.series (item de ping ICMP: 1 = online, 0 = offline).
 * Funciona para qualquer equipamento com ping (impressoras, switches, APs...).
 * ========================================================================== */
const CFG = {
  STALE_MS: 5 * 60 * 1000,           // leitura mais velha que isto = SEM DADOS
  TITLE: 'Rede de impressoras',      // título grande
  EYEBROW: 'CONECTIVIDADE',          // linha pequena acima do título
  HUB_LABEL: 'CENTRAL',              // nome do ponto central
  // A regional vem do 1º trecho do nome do host: "REG1-SEDE-01" -> REG1 (o grupo 1 da regex é a sigla).
  SITE_REGEX: /^\s*([^-\s_]+)[-\s_]*/,
  OUTRAS: 'OUTRAS',
  NAMES: {},                         // sigla -> nome da cidade/local, ex.: { REG1: 'Cidade A' }
  // Posição de cada regional no mapa, em coordenadas 0..1 do contorno (x para a direita, y para baixo).
  // Sem entrada aqui, as regionais são distribuídas em anel em volta da central.
  POSITIONS: {},                     // ex.: { REG1: [0.25, 0.30], REG2: [0.70, 0.55] }
  HUB_POS: [0.5, 0.5],               // posição da central no contorno
  // Contorno genérico (0..1). Troque pelo do seu território: lista de pontos [x, y] em ordem.
  MAP_POLY: [[0.12, 0.30], [0.30, 0.10], [0.55, 0.06], [0.80, 0.16], [0.94, 0.38], [0.90, 0.66], [0.74, 0.88], [0.48, 0.95], [0.24, 0.84], [0.08, 0.62]],
  // Nome do host (minúsculo) -> IP, mostrado no relatório. O Zabbix não entrega o IP na consulta do ping,
  // então este bloco é gerado por scripts/atualizar_ips.py. Hosts novos aparecem sem IP até rodar de novo.
  IPS: {
    // <IPS-INICIO> (vazio: gere com scripts/atualizar_ips.py)
    // <IPS-FIM>
  },
};
const el = context.element;
const arr = v => (v && v.toArray ? v.toArray() : Array.from(v || []));
const ok = x => x !== null && x !== undefined && !isNaN(x);
const cleanName = raw => {
  const p = String(raw).split(': ').filter(s => !/^\s*(icmp ping|ping icmp)\s*$/i.test(s));
  return (p[0] || String(raw)).replace(/\s*(icmp ping|ping icmp)\s*$/i, '').trim();
};
const clock = () => new Date().toLocaleTimeString('pt-BR');

/* 1. leitura */
const now = Date.now(), list = [];
((context.panelData && context.panelData.series) || []).forEach(s => {
  const fields = s.fields || [], tf = fields.find(f => f.type === 'time'), times = tf ? arr(tf.values) : [];
  fields.filter(f => f.type === 'number').forEach(f => {
    const vals = arr(f.values); let v = null, t = null, iLast = -1;
    for (let i = vals.length - 1; i >= 0; i--) if (ok(vals[i])) { v = +vals[i]; t = times[i]; iLast = i; break; }
    let raw = (f.state && f.state.displayName) || (f.config && f.config.displayNameFromDS) || '';
    if (!raw || /^value$/i.test(raw)) raw = s.name || s.refId || f.name || '';
    const name = cleanName(raw) || 'sem nome';
    let st = 'nd';
    if (v !== null && !(t != null && now - Number(t) > CFG.STALE_MS)) st = v >= 1 ? 'up' : 'down';
    let since = null, atLeast = false;
    if (st === 'down') {
      let first = iLast; atLeast = true;
      for (let j = iLast - 1; j >= 0; j--) { if (!ok(vals[j])) continue; if (+vals[j] === 0) first = j; else { atLeast = false; break; } }
      since = times[first] != null ? Number(times[first]) : null;
    }
    const m = CFG.SITE_REGEX.exec(name);
    const reg = (m && m[1] ? m[1].trim().toUpperCase() : '') || CFG.OUTRAS;
    const short = (m ? name.slice(m[0].length) : name).replace(/^[-\s_]+/, '') || name;
    list.push({ name, reg, short, ip: CFG.IPS[name.toLowerCase()] || '', st, since, atLeast });
  });
});
el.__since = el.__since || {};
list.forEach(c => {
  if (c.st !== 'down') { delete el.__since[c.name]; return; }
  const p = el.__since[c.name];
  if (c.atLeast && p != null && (c.since == null || p < c.since)) c.since = p;
  if (c.since != null) el.__since[c.name] = c.since;
});
list.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

/* 2. assinatura: sem mudança de estado não redesenha (as animações não reiniciam) */
const sig = JSON.stringify(list.map(c => [c.name, c.st]));
if (el.__sig === sig && el.__root && el.contains(el.__root)) {
  if (el.__clock) el.__clock.textContent = 'atualizado ' + clock();
  return;
}
el.__sig = sig;
if (el.__tick) { clearInterval(el.__tick); el.__tick = null; }

/* 3. SVG base (1920x940, escala para caber, sem rolagem) */
const NS = 'http://www.w3.org/2000/svg', W = 1920, H = 940;
const COL = { up: '#43ff9b', mint: '#a8d4ff', down: '#ff3b6b', downTx: '#ffd0da', nd: '#8a9fb5', warn: '#ffb020', ok: '#43ff9b' };
function mk(tag, attrs, parent, text) {
  const n = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text !== undefined && text !== null) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}
el.style.cssText = 'width:100%;height:100%;overflow:hidden;padding:0;margin:0;';
if (el.parentElement) { el.parentElement.style.height = '100%'; el.parentElement.style.overflow = 'hidden'; }
el.innerHTML = '';
const svg = mk('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet', width: '100%', height: '100%',
  style: 'display:block;font-family:Inter,system-ui,sans-serif' }, el);
el.__root = svg;
const defs = mk('defs', null, svg);
function grad(id, stops, x2, y2) {
  const g = mk('linearGradient', { id, x1: 0, y1: 0, x2: x2 || 1, y2: y2 || 1 }, defs);
  stops.forEach(s => mk('stop', { offset: s[0], 'stop-color': s[1], 'stop-opacity': s[2] }, g));
}
grad('ip-bg', [[0, '#06101c', 1], [0.7, '#02070d', 1], [1, '#040d17', 1]]);
grad('ip-land', [[0, '#34ff91', 0.10], [0.55, '#16c86a', 0.04], [1, '#8affbd', 0.08]]);
grad('ip-wire-up', [[0, '#76ffad', 0.2], [0.5, '#43ff9b', 1], [1, '#c0ffd7', 0.75]]);
grad('ip-wire-dn', [[0, '#ff8aa5', 0.2], [0.5, '#ff3b6b', 1], [1, '#ffc2cf', 0.75]]);
grad('ip-card-up', [[0, '#1c3f6e', 0.90], [1, '#091c3a', 0.88]], 0, 1);
grad('ip-card-dn', [[0, '#5a1428', 0.92], [1, '#240812', 0.90]], 0, 1);
grad('ip-hub', [[0, '#245a96', 0.97], [1, '#091a33', 0.97]]);
function filt(id, std, color, op) {
  const f = mk('filter', { id, x: '-40%', y: '-40%', width: '180%', height: '180%' }, defs);
  const b = mk('feGaussianBlur', { stdDeviation: std, result: 'b' }, f);
  const m = mk('feMerge', null, f); mk('feMergeNode', { in: 'b' }, m); mk('feMergeNode', { in: 'SourceGraphic' }, m);
}
filt('ip-glow', 7); filt('ip-soft', 2.6); filt('ip-neon', 4);
const sh = mk('filter', { id: 'ip-shadow', x: '-30%', y: '-30%', width: '160%', height: '160%' }, defs);
mk('feDropShadow', { dx: 0, dy: 5, stdDeviation: 7, 'flood-color': '#000', 'flood-opacity': 0.45 }, sh);
const pat = mk('pattern', { id: 'ip-dots', width: 26, height: 26, patternUnits: 'userSpaceOnUse' }, defs);
mk('circle', { cx: 1, cy: 1, r: 1, fill: '#73ffab', opacity: 0.16 }, pat);
const gp = mk('pattern', { id: 'ip-grid', width: 36, height: 36, patternUnits: 'userSpaceOnUse' }, defs);
mk('path', { d: 'M36 0H0V36', fill: 'none', stroke: 'rgba(91,157,255,.05)', 'stroke-width': 1 }, gp);
const rg = mk('radialGradient', { id: 'ip-halo', cx: '50%', cy: '48%', r: '55%' }, defs);
mk('stop', { offset: 0, 'stop-color': '#10408a', 'stop-opacity': 0.34 }, rg); mk('stop', { offset: 1, 'stop-color': '#10408a', 'stop-opacity': 0 }, rg);

mk('rect', { width: W, height: H, fill: 'url(#ip-bg)' }, svg);
mk('rect', { width: W, height: H, fill: 'url(#ip-halo)' }, svg);
mk('rect', { width: W, height: H, fill: 'url(#ip-grid)' }, svg);

/* 4. dados por regional */
const byReg = {};
list.forEach(c => (byReg[c.reg] = byReg[c.reg] || []).push(c));
const ORD = { down: 0, nd: 1, up: 2 };
Object.keys(byReg).forEach(r => byReg[r].sort((a, b) => ORD[a.st] - ORD[b.st] || a.name.localeCompare(b.name, 'pt-BR')));
const REGS = {}, regKeys = Object.keys(byReg).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
regKeys.forEach((r, i) => {            // sem posição configurada: anel em volta da central
  const a = -Math.PI / 2 + 2 * Math.PI * i / regKeys.length;
  REGS[r] = { city: CFG.NAMES[r] || r, xy: CFG.POSITIONS[r] || [CFG.HUB_POS[0] + 0.3 * Math.cos(a), CFG.HUB_POS[1] + 0.3 * Math.sin(a)] };
});
const up = list.filter(c => c.st === 'up').length, down = list.filter(c => c.st === 'down').length, nd = list.length - up - down;
const pct = list.length ? Math.round(up * 100 / list.length) : 0;
const hubCol = !list.length || up === 0 ? COL.down : pct < 70 ? COL.warn : (down || nd ? COL.ok : COL.up);

/* 5. contorno do mapa (esquerda da tela), projeção plana ajustada à área */
const A = { x0: 40, y0: 105, x1: 1000, y1: 905 };
const MP = CFG.MAP_POLY, minX = Math.min(...MP.map(p => p[0])), minY = Math.min(...MP.map(p => p[1]));
const mw = Math.max(...MP.map(p => p[0])) - minX, mh = Math.max(...MP.map(p => p[1])) - minY;
const sc = Math.min((A.x1 - A.x0) / mw, (A.y1 - A.y0) / mh);
const ox = A.x0 + ((A.x1 - A.x0) - mw * sc) / 2 - 30, oy = A.y0 + ((A.y1 - A.y0) - mh * sc) / 2;
const proj = p => [ox + (p[0] - minX) * sc, oy + (p[1] - minY) * sc];
const pts = MP.map(proj);
const f1 = v => v.toFixed(1);
function smooth(P) {
  const n = P.length, mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let m = mid(P[n - 1], P[0]), d = `M${f1(m[0])},${f1(m[1])}`;
  for (let i = 0; i < n; i++) { const c = P[i], e = mid(P[i], P[(i + 1) % n]); d += ` Q${f1(c[0])},${f1(c[1])} ${f1(e[0])},${f1(e[1])}`; }
  return d + 'Z';
}
const mapD = smooth(pts), hub = proj(CFG.HUB_POS);
const mg = mk('g', null, svg);
[330, 230, 130].forEach(r => mk('circle', { cx: hub[0], cy: hub[1], r, fill: 'none', stroke: 'rgba(68,255,147,.10)', 'stroke-dasharray': '2 6' }, mg));
mk('path', { d: mapD, fill: 'none', stroke: '#43ff9b', 'stroke-width': 9, 'stroke-opacity': 0.22, 'stroke-linejoin': 'round', filter: 'url(#ip-glow)' }, mg);
mk('path', { d: mapD, fill: 'url(#ip-land)', stroke: '#7dffb8', 'stroke-width': 2.4, 'stroke-linejoin': 'round', filter: 'url(#ip-neon)' }, mg);
mk('path', { d: mapD, fill: 'url(#ip-dots)' }, mg);

/* 6. ligações hub -> regionais e nós com rótulo (cidade + online/total) */
function regState(r) { const cs = byReg[r], d = cs.filter(c => c.st === 'down').length, u = cs.filter(c => c.st === 'up').length; return { d, u, n: cs.length, nd: cs.length - d - u }; }
el.__balls = 0;
const lines = mk('g', null, svg), nodes = mk('g', null, svg);
Object.keys(byReg).forEach(r => {
  const g = REGS[r], s = regState(r), bad = s.d > 0, col = bad ? COL.down : COL.up, p = proj(g.xy);
  const dx = p[0] - hub[0], dy = p[1] - hub[1], len = Math.hypot(dx, dy) || 1;
  const qx = (hub[0] + p[0]) / 2 - dy * 0.16, qy = (hub[1] + p[1]) / 2 + dx * 0.16;
  const d = `M${f1(hub[0])},${f1(hub[1])} Q${f1(qx)},${f1(qy)} ${f1(p[0])},${f1(p[1])}`;
  mk('path', { d, fill: 'none', stroke: COL.up, 'stroke-width': 5, 'stroke-opacity': 0.14, filter: 'url(#ip-soft)' }, lines);
  const w = mk('path', { d, fill: 'none', stroke: 'url(#ip-wire-up)', 'stroke-width': 1.9, 'stroke-dasharray': '5 7', filter: 'url(#ip-neon)' }, lines);
  mk('animate', { attributeName: 'stroke-dashoffset', from: 0, to: -120, dur: '12s', repeatCount: 'indefinite' }, w);
  // bolinhas vermelhas: uma por impressora offline da regional, viajando do nó até a central
  const nb = Math.min(s.d, 8), rev = `M${f1(p[0])},${f1(p[1])} Q${f1(qx)},${f1(qy)} ${f1(hub[0])},${f1(hub[1])}`;
  for (let k = 0; k < nb && (el.__balls = (el.__balls || 0) + 1) <= 90; k++) {
    const dur = 5 + (len / 250), g2 = mk('g', null, lines);
    mk('circle', { r: 9, fill: COL.down, opacity: 0.28, filter: 'url(#ip-soft)' }, g2);
    mk('circle', { r: 4.2, fill: '#ff6b8e', stroke: '#fff', 'stroke-width': 0.8, filter: 'url(#ip-neon)' }, g2);
    mk('animateMotion', { path: rev, dur: dur.toFixed(2) + 's', begin: (-(dur * k / nb)).toFixed(2) + 's', repeatCount: 'indefinite' }, g2);
  }
  const halo = mk('circle', { cx: p[0], cy: p[1], r: 10, fill: bad ? 'rgba(255,59,107,.18)' : 'rgba(69,255,151,.16)', stroke: col, 'stroke-width': 2, filter: 'url(#ip-neon)' }, nodes);
  mk('animate', { attributeName: 'r', values: '10;16;10', dur: bad ? '1.3s' : '3.2s', repeatCount: 'indefinite' }, halo);
  mk('circle', { cx: p[0], cy: p[1], r: 3.6, fill: bad ? '#ffd0da' : '#dbeeff' }, nodes);
  const left = p[0] < hub[0] - 20, lx = left ? p[0] - 18 : p[0] + 18, ly = p[1] - 4, anc = left ? 'end' : 'start', shadow = { 'paint-order': 'stroke', stroke: '#040d17', 'stroke-width': 3.5 };
  mk('text', Object.assign({ x: lx, y: ly, 'text-anchor': anc, fill: '#e9f3ff', 'font-size': 14, 'font-weight': 700 }, shadow), nodes, g.city);
  mk('text', Object.assign({ x: lx, y: ly + 16, 'text-anchor': anc, fill: bad ? COL.downTx : '#8dffc4', 'font-size': 12, 'font-weight': 800 }, shadow), nodes,
    s.u + '/' + s.n + ' online' + (bad ? ' · ' + s.d + ' off' : ''));
});

/* 7. central (hub): destaque com ondas de radar, anéis girando e selo de vidro */
const hg = mk('g', null, svg), hx = hub[0], hy = hub[1];
mk('circle', { cx: hx, cy: hy, r: 70, fill: hubCol, opacity: 0.16, filter: 'url(#ip-glow)' }, hg);
[0, 1.4, 2.8].forEach(b => {                       // ondas expandindo a partir da sede
  const rp = mk('circle', { cx: hx, cy: hy, r: 34, fill: 'none', stroke: hubCol, 'stroke-width': 2, opacity: 0 }, hg);
  mk('animate', { attributeName: 'r', from: 34, to: 135, dur: '4.2s', begin: b + 's', repeatCount: 'indefinite' }, rp);
  mk('animate', { attributeName: 'opacity', values: '0.7;0', dur: '4.2s', begin: b + 's', repeatCount: 'indefinite' }, rp);
});
const r1 = mk('circle', { cx: hx, cy: hy, r: 58, fill: 'none', stroke: hubCol, 'stroke-opacity': 0.9, 'stroke-width': 1.8, 'stroke-dasharray': '3 6', filter: 'url(#ip-neon)' }, hg);
mk('animateTransform', { attributeName: 'transform', type: 'rotate', from: `0 ${hx} ${hy}`, to: `360 ${hx} ${hy}`, dur: '16s', repeatCount: 'indefinite' }, r1);
const r2 = mk('circle', { cx: hx, cy: hy, r: 47, fill: 'none', stroke: '#e6f2ff', 'stroke-opacity': 0.9, 'stroke-width': 2.6, 'stroke-dasharray': '34 62', 'stroke-linecap': 'round', filter: 'url(#ip-neon)' }, hg);
mk('animateTransform', { attributeName: 'transform', type: 'rotate', from: `360 ${hx} ${hy}`, to: `0 ${hx} ${hy}`, dur: '7s', repeatCount: 'indefinite' }, r2);
const core = mk('circle', { cx: hx, cy: hy, r: 35, fill: 'rgba(20,55,110,.78)', stroke: hubCol, 'stroke-width': 2.6, filter: 'url(#ip-neon)' }, hg);
mk('animate', { attributeName: 'stroke-opacity', values: '1;0.55;1', dur: '2.4s', repeatCount: 'indefinite' }, core);
const hi = mk('g', { transform: `translate(${f1(hx - 14)} ${f1(hy - 14)}) scale(1.16)`, fill: 'none', stroke: '#ffffff', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, hg);
mk('path', { d: 'M4 9V2h17v7M6 21h13v-7H6zM4 9h17a3 3 0 0 1 3 3v5h-5M6 17H2v-5a3 3 0 0 1 2-3' }, hi);
mk('rect', { x: hx - 74, y: hy + 66, width: 148, height: 34, rx: 17, fill: 'rgba(8,24,52,.82)', stroke: hubCol, 'stroke-width': 2, filter: 'url(#ip-neon)' }, hg);
mk('rect', { x: hx - 74, y: hy + 66, width: 148, height: 34, rx: 17, fill: 'none', stroke: 'rgba(255,255,255,.28)' }, hg);
mk('text', { x: hx, y: hy + 89, 'text-anchor': 'middle', fill: '#ffffff', 'font-size': 19, 'font-weight': 900, 'letter-spacing': '.22em' }, hg, CFG.HUB_LABEL);

/* 8. cabeçalho */
const hd = mk('g', null, svg);
mk('text', { x: 40, y: 34, fill: '#3da5ff', 'font-size': 12, 'font-weight': 800, 'letter-spacing': '.22em' }, hd, CFG.EYEBROW);
mk('text', { x: 40, y: 74, fill: '#eaf4ff', 'font-size': 34, 'font-weight': 800, 'letter-spacing': '-.02em' }, hd, CFG.TITLE);
const sw = down ? 150 : 190;
mk('rect', { x: W - 40 - sw, y: 28, width: sw, height: 36, rx: 18, fill: 'rgba(12,29,52,.62)', stroke: hubCol, 'stroke-width': 1.4, filter: 'url(#ip-neon)' }, hd);
mk('text', { x: W - 40 - sw / 2, y: 51, 'text-anchor': 'middle', fill: hubCol, 'font-size': 14, 'font-weight': 800 }, hd, down ? 'ATENÇÃO' : 'REDE CONECTADA');

/* 9. relatório de inatividade (mesmo layout do painel lateral do REDE VIVA · CÂMERAS) */
const CC = { text: '#E6EEF8', dim: '#8EA0B8', cyan: '#00E5FF', nd: '#6B7A90' };
const RX = 1070, RY = 105, RW = W - 40 - RX, RH = 800, PXI = RX + 24, PWI = RW - 48, R = mk('g', null, svg);
mk('rect', { x: RX, y: RY, width: RW, height: RH, rx: 14, fill: '#0A1626', opacity: 0.55, stroke: '#1E3350' }, R);
// KPIs
const kg = 12, kw = (PWI - 2 * kg) / 3;
[['ONLINE', up, COL.up], ['OFFLINE', down, COL.down], ['TOTAL', list.length, CC.cyan]].forEach((k, i) => {
  const x = PXI + i * (kw + kg);
  mk('rect', { x, y: RY + 24, width: kw, height: 100, rx: 10, fill: '#0D1B2E', stroke: k[2], 'stroke-opacity': 0.6 }, R);
  mk('text', { x: x + kw / 2, y: RY + 52, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 700, 'letter-spacing': 2, fill: k[2] }, R, k[0]);
  mk('text', { x: x + kw / 2, y: RY + 96, 'text-anchor': 'middle', 'font-size': 40, 'font-weight': 800, fill: '#FFFFFF' }, R, String(k[1]));
});
if (nd) mk('text', { x: PXI + 2 * (kw + kg) + kw / 2, y: RY + 114, 'text-anchor': 'middle', 'font-size': 10, fill: CC.nd }, R, nd + ' sem dados');
// fora do ar: até 50 impressoras em 2 colunas, a mais antiga primeiro, com contador hh:mm:ss ao vivo
const fmt = ms => { const s = Math.max(0, Math.floor(ms / 1000)), p = n => String(n).padStart(2, '0'); return p(Math.floor(s / 3600)) + ':' + p(Math.floor(s % 3600 / 60)) + ':' + p(s % 60); };
const offs = list.filter(c => c.st === 'down').sort((a, b) => (a.since == null) - (b.since == null) || a.since - b.since || a.name.localeCompare(b.name, 'pt-BR'));
const COLS = 2, ROWS = 25, MAXREC = COLS * ROWS, CW2 = (PWI - 20) / COLS, LY = RY + 160, ROW = 23.6;
mk('text', { x: PXI, y: LY, 'font-size': 12, 'font-weight': 700, 'letter-spacing': 2, fill: down ? COL.down : COL.up }, R, `FORA DO AR (${down})`);
for (let k = 0; k < COLS; k++) {
  const bx = PXI + k * (CW2 + 20);
  mk('text', { x: bx + 264, y: LY, 'text-anchor': 'end', 'font-size': 10, fill: CC.dim }, R, 'IP');
  mk('text', { x: bx + CW2 - 6, y: LY, 'text-anchor': 'end', 'font-size': 10, fill: CC.dim }, R, 'TEMPO OFFLINE');
}
const timers = [];
if (!down) {
  mk('text', { x: PXI, y: LY + 30, 'font-size': 14, 'font-weight': 700, fill: COL.up }, R, 'NENHUMA IMPRESSORA FORA DO AR');
} else {
  const shown = offs.length > MAXREC ? offs.slice(0, MAXREC - 1) : offs;
  shown.forEach((c, i) => {
    const k = Math.floor(i / ROWS), r = i % ROWS, bx = PXI + k * (CW2 + 20), y = LY + 26 + r * ROW;
    const dg = mk('g', { transform: `translate(${bx + 6},${y - 4})`, fill: 'none', stroke: COL.down, 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, R);
    const ic = mk('g', { transform: 'translate(-6 -6) scale(.5)' }, dg);
    mk('path', { d: 'M4 9V2h17v7M6 21h13v-7H6zM4 9h17a3 3 0 0 1 3 3v5h-5M6 17H2v-5a3 3 0 0 1 2-3' }, ic);
    mk('animate', { attributeName: 'opacity', values: '1;0.2;1', dur: '1.2s', repeatCount: 'indefinite' }, dg);
    const nm = mk('text', { x: bx + 22, y, 'font-size': 11, fill: CC.text }, R, c.name.length > 24 ? c.name.slice(0, 23) + '…' : c.name);
    mk('title', null, nm, `${c.name}\nIP: ${c.ip || 'não cadastrado'}\nStatus: OFFLINE`);
    const ipT = mk('text', { x: bx + 264, y, 'text-anchor': 'end', 'font-size': 12, fill: c.ip ? CC.cyan : CC.dim }, R, c.ip || '—');
    ipT.style.fontVariantNumeric = 'tabular-nums';
    const tm = mk('text', { x: bx + CW2 - 6, y, 'text-anchor': 'end', 'font-size': 13, 'font-weight': 700, fill: COL.down }, R, '--:--:--');
    tm.style.fontVariantNumeric = 'tabular-nums';
    mk('title', null, tm, c.since == null ? 'Início desconhecido' : (c.atLeast ? 'Offline há pelo menos este tempo (já estava offline no início do período consultado)' : 'Tempo desde a primeira falha de ping'));
    timers.push({ node: tm, since: c.since, atLeast: c.atLeast });
  });
  if (offs.length > shown.length) {
    const i = shown.length, k = Math.floor(i / ROWS), r = i % ROWS, bx = PXI + k * (CW2 + 20);
    mk('text', { x: bx + 22, y: LY + 26 + r * ROW, 'font-size': 12, 'font-weight': 600, fill: CC.dim }, R, `+ ${offs.length - shown.length} outras`);
  }
}
// contador ao vivo: atualiza só o texto (não redesenha, não reinicia animações)
function tick() {
  if (!el.__root || !el.contains(el.__root)) { clearInterval(el.__tick); el.__tick = null; return; }
  const n = Date.now();
  timers.forEach(x => { x.node.textContent = x.since == null ? '--:--:--' : (x.atLeast ? '≥ ' : '') + fmt(n - x.since); });
}
if (el.__tick) clearInterval(el.__tick);
tick();
if (timers.length) el.__tick = setInterval(tick, 1000);
// legenda e relógio
const LGY = RY + RH - 22;
[[COL.up, 'online'], [COL.down, 'offline'], [CC.nd, 'sem dados']].forEach((l, i) => {
  const x = PXI + i * 112;
  mk('circle', { cx: x + 7, cy: LGY - 4, r: 5, fill: l[0] }, R);
  mk('text', { x: x + 18, y: LGY, 'font-size': 12, fill: CC.dim }, R, l[1]);
});
el.__clock = mk('text', { x: RX + RW - 24, y: LGY, 'text-anchor': 'end', 'font-size': 12, fill: CC.dim }, R, 'atualizado ' + clock());
