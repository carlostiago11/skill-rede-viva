/* ============================================================================
 * REDE VIVA · CÂMERAS  —  Business Text (marcusolsson-dynamictext-panel v5+)
 * Colar em: Opções do painel > JavaScript > "After Content Ready"
 * Entrada : context.element e context.panelData.series (item icmpping: 1 / 0)
 * Sem bibliotecas externas: SVG + animações SMIL.
 * ========================================================================== */

/* ---------------------------- CONFIGURAÇÃO --------------------------------- */
const CFG = {
  // Regex que extrai a sigla do site a partir do nome da câmera.
  // O grupo 1 é a sigla. Padrão: texto antes do primeiro hífen ("CMA - ETA" -> CMA).
  // Se usar prefixo fixo, algo como /^CAM-([A-Z0-9]+)-/i.
  SITE_REGEX: /^\s*([^-]+?)\s*-/,
  OUTRAS: 'OUTRAS',          // grupo das câmeras que não casam com a regex

  // sigla -> nome legível (aparece nos tooltips). Edite à vontade.
  NAMES: {
    // SIGLA: 'Nome legível do site',  (ex.: SP1: 'Site Principal')
  },
  // Ordem de exibição na órbita. Siglas fora da lista vêm depois, em ordem alfabética.
  ORDER: [],

  MAX_INDIVIDUAL: 24,        // até este total de câmeras: um nó por câmera; acima: um nó por site
  STALE_MS: 5 * 60 * 1000,   // leitura mais velha que isto = SEM DADOS
  MAX_CELLS: 400,            // teto de <animateMotion> no desenho inteiro
  MAX_DOTS: 48,              // máximo de pontinhos (capilares) por site
  MAX_OFFLINE_LIST: 30,      // câmeras listadas em "FORA DO AR" (mais antigas primeiro)
  // O contador de tempo offline precisa de histórico: use intervalo de tempo do dashboard
  // de pelo menos 6h. Se a câmera já estava offline no início da janela, o contador
  // aparece com "≥" (tempo mínimo conhecido).

  COLORS: {
    up: '#00F5A0', down: '#FF2D55', nd: '#6B7A90', warn: '#FFB020', cyan: '#00E5FF',
    text: '#E6EEF8', dim: '#8EA0B8',
  },
  FONT: 'Inter, system-ui, sans-serif',

  // Nome da câmera (minúsculo) -> IP, mostrado na lista FORA DO AR. O Zabbix não entrega o IP
  // na consulta do ping, então este bloco é gerado por atualizar_ips.py. Hosts novos aparecem
  // sem IP até rodar o script de novo.
  IPS: {
    // <IPS-INICIO> (vazio: gere com scripts/atualizar_ips.py)
    // <IPS-FIM>
  },
};

/* ------------------------------ UTILIDADES -------------------------------- */
const el = context.element;
const NS = 'http://www.w3.org/2000/svg';
const C = CFG.COLORS;
const W = 1920, H = 940;

function mk(tag, attrs, parent, text) {
  const n = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text !== undefined && text !== null) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}
function trunc(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
// ícone de câmera (corpo + visor + luz de status) centrado em (0,0); k = escala (k=1 ~ 27x12 px)
function camIcon(parent, col, k, dim) {
  const ic = mk('g', { 'stroke-linejoin': 'round' }, parent);
  const P = (x, y) => (x * k).toFixed(1) + ',' + (y * k).toFixed(1), sw = Math.max(1.2, 1.8 * Math.min(k, 1.3));
  mk('path', { d: `M${P(-12, -6)}L${P(2, -6)}Q${P(4, -6)} ${P(4, -4)}L${P(4, 4)}Q${P(4, 6)} ${P(2, 6)}L${P(-12, 6)}Q${P(-14, 6)} ${P(-14, 4)}L${P(-14, -4)}Q${P(-14, -6)} ${P(-12, -6)}Z`,
    fill: '#08121f', stroke: col, 'stroke-width': sw }, ic);
  mk('path', { d: `M${P(4, -2.5)}L${P(13, -6.5)}L${P(13, 6.5)}L${P(4, 2.5)}Z`, fill: '#08121f', stroke: col, 'stroke-width': sw }, ic);
  mk('circle', { cx: (-5 * k).toFixed(1), cy: 0, r: (2.4 * k).toFixed(1), fill: col, opacity: dim ? 0.5 : 0.95 }, ic);
  return ic;
}
function clock() { return new Date().toLocaleTimeString('pt-BR'); }
const STATE_TXT = { up: 'ONLINE', down: 'OFFLINE', nd: 'SEM DADOS' };
const STATE_COL = { up: C.up, down: C.down, nd: C.nd };

/* ---------------------- 1. LEITURA DOS DADOS (Zabbix) ---------------------- */
function arr(v) { return v && v.toArray ? v.toArray() : Array.from(v || []); }

function cleanName(raw) {
  // "host: ICMP ping" / "ICMP ping: host" / "host ICMP ping"  ->  "host"
  const parts = String(raw).split(': ').filter(p => !/^\s*(icmp ping|ping icmp)\s*$/i.test(p));
  let n = (parts[0] || String(raw)).replace(/\s*(icmp ping|ping icmp)\s*$/i, '');
  return n.trim();
}

const now = Date.now();
const series = (context.panelData && context.panelData.series) || [];
const cams = [];
series.forEach(s => {
  const fields = s.fields || [];
  const tf = fields.find(f => f.type === 'time');
  const times = tf ? arr(tf.values) : [];
  fields.filter(f => f.type === 'number').forEach(f => {
    const vals = arr(f.values);
    let v = null, t = null, iLast = -1;
    const ok = x => x !== null && x !== undefined && !isNaN(x);
    for (let i = vals.length - 1; i >= 0; i--) {
      if (ok(vals[i])) { v = +vals[i]; t = times[i]; iLast = i; break; }
    }
    let raw = (f.state && f.state.displayName) || (f.config && f.config.displayNameFromDS) || '';
    if (!raw || /^value$/i.test(raw)) raw = s.name || s.refId || f.name || '';
    const name = cleanName(raw) || 'sem nome';
    let st = 'nd';
    if (v !== null && !(t != null && now - Number(t) > CFG.STALE_MS)) st = v >= 1 ? 'up' : 'down';
    const m = CFG.SITE_REGEX.exec(name);
    const site = (m && m[1] ? m[1].trim().toUpperCase() : '') || CFG.OUTRAS;
    // desde quando está offline: início da sequência final de zeros
    let since = null, atLeast = false;
    if (st === 'down') {
      let first = iLast; atLeast = true;
      for (let j = iLast - 1; j >= 0; j--) {
        if (!ok(vals[j])) continue;
        if (+vals[j] === 0) first = j; else { atLeast = false; break; }
      }
      since = times[first] != null ? Number(times[first]) : null;
    }
    cams.push({ name, site, st, since, atLeast, ip: CFG.IPS[name.toLowerCase()] || '' });
  });
});
el.__since = el.__since || {};
cams.forEach(c => {
  if (c.st !== 'down') { delete el.__since[c.name]; return; }
  const prev = el.__since[c.name];
  if (c.atLeast && prev != null && (c.since == null || prev < c.since)) { c.since = prev; c.atLeast = el.__atLeast && el.__atLeast[c.name] ? true : c.atLeast; }
  if (c.since != null) el.__since[c.name] = c.since;
});
el.__atLeast = {};
cams.forEach(c => { if (c.atLeast) el.__atLeast[c.name] = true; });
cams.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

/* --------------------- 2. ASSINATURA: evita redesenho ---------------------- */
const sig = JSON.stringify([CFG.MAX_INDIVIDUAL, cams.map(c => [c.name, c.st])]);
el.__runs = (el.__runs || 0) + 1;
if (el.__sig === sig && el.__svg && el.contains(el.__svg)) {
  if (el.__clock) el.__clock.textContent = 'atualizado ' + clock();
  return;
}
el.__sig = sig;
el.__draws = (el.__draws || 0) + 1;

/* --------------------------- 3. AGREGAÇÃO POR SITE ------------------------- */
const siteMap = {};
cams.forEach(c => {
  const s = siteMap[c.site] || (siteMap[c.site] = { id: c.site, cams: [], up: 0, down: 0, nd: 0 });
  s.cams.push(c); s[c.st]++;
});
const sites = Object.values(siteMap).sort((a, b) => {
  const ia = a.id === CFG.OUTRAS ? 9e6 : CFG.ORDER.indexOf(a.id), ib = b.id === CFG.OUTRAS ? 9e6 : CFG.ORDER.indexOf(b.id);
  const ra = ia < 0 ? 1e6 : ia, rb = ib < 0 ? 1e6 : ib;
  return ra - rb || a.id.localeCompare(b.id, 'pt-BR');
});
const total = cams.length;
const nUp = cams.filter(c => c.st === 'up').length;
const nDown = cams.filter(c => c.st === 'down').length;
const nNd = total - nUp - nDown;
const pct = total ? Math.round(nUp / total * 100) : 0;
const grouped = total > CFG.MAX_INDIVIDUAL;

function hubColor() {
  if (!total) return C.nd;
  if (nUp === total) return C.up;
  if (nUp === 0) return nDown ? C.down : C.nd;
  return pct >= 70 ? C.warn : C.down;
}
const HUB = hubColor();
const allOff = total > 0 && nUp === 0 && nDown > 0;

/* ------------------------------ 4. SVG BASE -------------------------------- */
el.innerHTML = '';
el.style.cssText = 'width:100%;height:100%;overflow:hidden;padding:0;margin:0;';
if (el.parentElement) { el.parentElement.style.height = '100%'; el.parentElement.style.overflow = 'hidden'; }
const svg = mk('svg', {
  viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet',
  width: '100%', height: '100%', 'font-family': CFG.FONT,
}, el);
svg.style.display = 'block';
svg.style.background = '#04070d';
el.__svg = svg;

const defs = mk('defs', null, svg);
const bg = mk('radialGradient', { id: 'rvc-bg', cx: '36%', cy: '50%', r: '85%' }, defs);
mk('stop', { offset: '0', 'stop-color': '#10223a' }, bg);
mk('stop', { offset: '0.55', 'stop-color': '#080f1d' }, bg);
mk('stop', { offset: '1', 'stop-color': '#04070d' }, bg);
const pat = mk('pattern', { id: 'rvc-grid', width: 48, height: 48, patternUnits: 'userSpaceOnUse' }, defs);
mk('path', { d: 'M48 0H0V48', fill: 'none', stroke: '#2A4466', 'stroke-width': 1, opacity: 0.28 }, pat);
function glow(id, sd) {
  const f = mk('filter', { id, x: '-60%', y: '-60%', width: '220%', height: '220%' }, defs);
  mk('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: sd, result: 'b' }, f);
  const m = mk('feMerge', null, f);
  mk('feMergeNode', { in: 'b' }, m); mk('feMergeNode', { in: 'SourceGraphic' }, m);
}
glow('rvc-glow-strong', 7);
glow('rvc-glow-soft', 3);

mk('rect', { width: W, height: H, fill: 'url(#rvc-bg)' }, svg);
mk('rect', { width: W, height: H, fill: 'url(#rvc-grid)' }, svg);

/* ------------------------------ 5. LAYOUT ---------------------------------- */
const HX = 700, HY = 485, HW = 85, HH = 110;     // concentrador (rack): meia largura / meia altura
const gVeins = mk('g', null, svg);               // veias abaixo dos nós
const gNodes = mk('g', null, svg);
const gHub = mk('g', null, svg);

// nós: individuais (1 por câmera) ou agrupados (1 por site)
const nodes = grouped
  ? sites.map(s => ({
      kind: 'site', id: s.id, site: s,
      vein: s.up > 0 ? 'up' : (s.down > 0 ? 'down' : 'nd'),
      r: 24,
    }))
  : cams.map(c => ({ kind: 'cam', id: c.name, cam: c, vein: c.st, r: 26 }));

// posição em elipse (duas órbitas se houver muitos nós)
const RING = { rx: 545, ry: 345 }, RING2 = { rx: 355, ry: 215 };
(function place() {
  const two = nodes.length > 26;                       // 3 de cada 5 nós na órbita externa
  const outer = nodes.filter((_, i) => !(two && i % 5 >= 3));
  const inner = nodes.filter((_, i) => two && i % 5 >= 3);
  [[outer, RING, 0.25], [inner, RING2, 0.5]].forEach(([list, o, off]) => {
    list.forEach((nd, k) => {
      const a = (-90 + 360 * (k + off) / list.length) * Math.PI / 180;
      nd.x = HX + o.rx * Math.cos(a);
      nd.y = HY + o.ry * Math.sin(a);
    });
  });
})();

/* ------------------------------- 6. VEIAS ---------------------------------- */
function veinPath(nd, idx) {
  const dx = HX - nd.x, dy = HY - nd.y, d = Math.hypot(dx, dy) || 1;
  const ux = dx / d, uy = dy / d, nx = -uy, ny = ux;
  const sx = nd.x + ux * (nd.r + (nd.kind === 'site' ? 12 : 4)), sy = nd.y + uy * (nd.r + (nd.kind === 'site' ? 12 : 4));
  // a veia termina na borda do rack (distância até o retângulo na direção da veia)
  const tHub = Math.min(HW / (Math.abs(ux) || 1e-9), HH / (Math.abs(uy) || 1e-9)) + 3;
  const ex = HX - ux * tHub, ey = HY - uy * tHub;
  const L = Math.hypot(ex - sx, ey - sy), k = (idx % 2 ? 1 : -1) * Math.min(70, L * 0.22);
  const c1x = sx + (ex - sx) * 0.3 + nx * k, c1y = sy + (ey - sy) * 0.3 + ny * k;
  const c2x = sx + (ex - sx) * 0.7 - nx * k, c2y = sy + (ey - sy) * 0.7 - ny * k;
  const f = v => v.toFixed(1);
  return { d: `M${f(sx)},${f(sy)} C${f(c1x)},${f(c1y)} ${f(c2x)},${f(c2y)} ${f(ex)},${f(ey)}`, len: L * 1.08 };
}
nodes.forEach((nd, i) => { Object.assign(nd, veinPath(nd, i)); });

// orçamento de células (<animateMotion>)
const want = nodes.map(nd => nd.vein === 'up' ? Math.max(2, Math.min(7, Math.round(nd.len / 85))) : 0);
const wantSum = want.reduce((a, b) => a + b, 0);
const scale = wantSum > CFG.MAX_CELLS ? CFG.MAX_CELLS / wantSum : 1;
let cellCount = 0;

nodes.forEach((nd, i) => {
  const col = STATE_COL[nd.vein];
  const g = mk('g', null, gVeins);
  if (nd.vein === 'up') {
    mk('path', { d: nd.d, fill: 'none', stroke: col, 'stroke-width': 8, opacity: 0.12, 'stroke-linecap': 'round' }, g);
    mk('path', { d: nd.d, fill: 'none', stroke: col, 'stroke-width': 2, opacity: 0.75, 'stroke-linecap': 'round' }, g);
    const dash = mk('path', { d: nd.d, fill: 'none', stroke: '#CFFFEF', 'stroke-width': 2, 'stroke-dasharray': '6 22', 'stroke-linecap': 'round', opacity: 0.85 }, g);
    mk('animate', { attributeName: 'stroke-dashoffset', from: 28, to: 0, dur: '1.1s', repeatCount: 'indefinite' }, dash);
    const n = Math.max(1, Math.round(want[i] * scale));
    const redN = nd.kind === 'site' && nd.site.down > 0 ? Math.min(n - 1, Math.max(1, Math.round(n * nd.site.down / nd.site.cams.length))) : 0;
    const dur = Math.max(1.6, nd.len / 70);
    for (let k = 0; k < n; k++) {
      const red = k < redN;
      const cell = mk('circle', { r: red ? 3.2 : 3, fill: red ? C.down : col, opacity: 0.95 }, g);
      mk('animateMotion', { path: nd.d, dur: dur.toFixed(2) + 's', begin: (-(dur * k / n)).toFixed(2) + 's', repeatCount: 'indefinite' }, cell);
      cellCount++;
    }
  } else if (nd.vein === 'down') {
    mk('path', { d: nd.d, fill: 'none', stroke: col, 'stroke-width': 7, opacity: 0.08, 'stroke-linecap': 'round' }, g);
    const core = mk('path', { d: nd.d, fill: 'none', stroke: col, 'stroke-width': 2, 'stroke-dasharray': '7 7', 'stroke-linecap': 'round' }, g);
    mk('animate', { attributeName: 'opacity', values: '1;0.25;1', dur: '1.2s', repeatCount: 'indefinite' }, core);
  } else {
    mk('path', { d: nd.d, fill: 'none', stroke: col, 'stroke-width': 1.5, 'stroke-dasharray': '3 6', opacity: 0.5, 'stroke-linecap': 'round' }, g);
  }
});

/* -------------------------------- 7. NÓS ----------------------------------- */
function nodeColor(s) {
  if (s.up === s.cams.length) return C.up;
  if (s.up === 0) return s.down ? C.down : C.nd;
  return C.warn;
}
nodes.forEach(nd => {
  const g = mk('g', { transform: `translate(${nd.x.toFixed(1)},${nd.y.toFixed(1)})` }, gNodes);
  if (nd.kind === 'cam') {
    const col = STATE_COL[nd.cam.st];
    mk('title', null, g, `${nd.cam.name}\nSite: ${nd.cam.site}${CFG.NAMES[nd.cam.site] ? ' (' + CFG.NAMES[nd.cam.site] + ')' : ''}\nStatus: ${STATE_TXT[nd.cam.st]}`);
    const ic = camIcon(g, col, 1.7, nd.cam.st === 'nd');
    ic.setAttribute('filter', 'url(#rvc-glow-soft)');
    if (nd.cam.st === 'down') {
      mk('animateTransform', { attributeName: 'transform', type: 'scale', values: '1;1.18;1', dur: '1.2s', repeatCount: 'indefinite' }, ic);
      mk('animate', { attributeName: 'opacity', values: '1;0.45;1', dur: '1.2s', repeatCount: 'indefinite' }, ic);
    }
    mk('text', { y: 42, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: C.text }, g, trunc(nd.cam.name, 20));
  } else {
    const s = nd.site, col = nodeColor(s), frac = s.cams.length ? s.up / s.cams.length : 0;
    const nm = CFG.NAMES[s.id] ? ` (${CFG.NAMES[s.id]})` : '';
    mk('title', null, g, `${s.id}${nm}\n${s.up}/${s.cams.length} online · ${s.down} offline · ${s.nd} sem dados`);
    // ícone de câmera no centro, com o % e uma barra de disponibilidade embaixo
    camIcon(g, col, 1.45, s.up === 0 && !s.down).setAttribute('transform', 'translate(0,-9)');
    mk('text', { y: 14, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, fill: C.text }, g, Math.round(frac * 100) + '%');
    mk('rect', { x: -20, y: 19, width: 40, height: 4, rx: 2, fill: s.down ? C.down : C.nd, opacity: s.down ? 0.4 : 0.3 }, g);
    if (frac > 0) mk('rect', { x: -20, y: 19, width: (40 * frac).toFixed(1), height: 4, rx: 2, fill: col }, g);
    // capilares: um pontinho por câmera
    const nDots = Math.min(s.cams.length, CFG.MAX_DOTS);
    const offDots = s.down ? Math.min(nDots, Math.max(1, Math.round(nDots * s.down / s.cams.length))) : 0;
    const ordered = s.cams.length <= CFG.MAX_DOTS
      ? s.cams.slice().sort((a, b) => (a.st === 'down' ? 0 : 1) - (b.st === 'down' ? 0 : 1))
      : null;
    for (let k = 0; k < nDots; k++) {
      const a = -Math.PI / 2 + 2 * Math.PI * k / nDots;
      const cx = (40 * Math.cos(a)).toFixed(1), cy = (40 * Math.sin(a)).toFixed(1);
      let st, label;
      if (ordered) { st = ordered[k].st; label = ordered[k].name; }
      else { st = k < offDots ? 'down' : 'up'; label = `${s.cams.length} câmeras agrupadas`; }
      const dg = mk('g', { transform: `translate(${cx},${cy})` }, g);
      const dot = mk('circle', { r: 3, fill: STATE_COL[st] }, dg);
      mk('title', null, dg, `${label}\nSite: ${s.id}\nStatus: ${STATE_TXT[st]}`);
      if (st === 'down') {
        mk('animateTransform', { attributeName: 'transform', type: 'scale', values: '1;1.7;1', dur: '1.2s', repeatCount: 'indefinite' }, dot);
        mk('animate', { attributeName: 'opacity', values: '1;0.4;1', dur: '1.2s', repeatCount: 'indefinite' }, dot);
      }
    }
    mk('text', { y: 62, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 700, fill: C.text, 'letter-spacing': 0.5 }, g, trunc(s.id, 14));
  }
});

/* ---------------------------- 8. CONCENTRADOR ------------------------------ */
// Desenhado como um rack de servidores: moldura, 2 servidores em cima, painel central
// com o resumo e 2 servidores embaixo. LEDs piscam mais rápido se tudo estiver offline.
(function hub() {
  const g = mk('g', { transform: `translate(${HX},${HY})` }, gHub);
  const wd = allOff ? '2s' : '4s';
  for (let k = 0; k < 2; k++) {                       // ondas: contornos do rack que se expandem
    const w = mk('rect', { x: -HW, y: -HH, width: 2 * HW, height: 2 * HH, rx: 12, fill: 'none', stroke: HUB, 'stroke-width': 2, opacity: 0 }, g);
    const b = (k * (allOff ? 1 : 2)) + 's';
    mk('animateTransform', { attributeName: 'transform', type: 'scale', from: 1, to: 1.35, dur: wd, begin: b, repeatCount: 'indefinite' }, w);
    mk('animate', { attributeName: 'opacity', from: 0.55, to: 0, dur: wd, begin: b, repeatCount: 'indefinite' }, w);
  }
  mk('rect', { x: -HW - 8, y: -HH - 8, width: 2 * HW + 16, height: 2 * HH + 16, rx: 16, fill: HUB, opacity: 0.06 }, g);
  const frame = mk('rect', { x: -HW, y: -HH, width: 2 * HW, height: 2 * HH, rx: 12, fill: '#07101c', stroke: HUB, 'stroke-width': 3, filter: 'url(#rvc-glow-strong)' }, g);
  mk('animate', { attributeName: 'stroke-opacity', values: '1;0.6;1', dur: allOff ? '1.1s' : '2.6s', repeatCount: 'indefinite' }, frame);
  const ledDur = allOff ? '0.6s' : '1.4s';
  function unit(y, seed) {                            // 1 servidor: corpo, LEDs à esquerda, baias à direita
    mk('rect', { x: -72, y, width: 144, height: 22, rx: 3, fill: '#0B1A2C', stroke: HUB, 'stroke-width': 1.2, 'stroke-opacity': 0.7 }, g);
    for (let l = 0; l < 2; l++) {
      const led = mk('rect', { x: -64 + l * 9, y: y + 8, width: 5, height: 5, rx: 1, fill: HUB }, g);
      mk('animate', { attributeName: 'opacity', values: l ? '0.25;1;0.25' : '1;0.25;1', dur: ledDur, begin: (-(seed * 0.37 + l * 0.2)).toFixed(2) + 's', repeatCount: 'indefinite' }, led);
    }
    for (let b = 0; b < 5; b++) mk('rect', { x: -14 + b * 17, y: y + 5, width: 12, height: 12, rx: 2, fill: 'none', stroke: HUB, 'stroke-width': 1, 'stroke-opacity': 0.55 }, g);
  }
  unit(-102, 0); unit(-76, 1); unit(46, 2); unit(74, 3);
  mk('line', { x1: -72, x2: 72, y1: -46, y2: -46, stroke: HUB, 'stroke-opacity': 0.3, 'stroke-dasharray': '2 5' }, g);
  mk('line', { x1: -72, x2: 72, y1: 40, y2: 40, stroke: HUB, 'stroke-opacity': 0.3, 'stroke-dasharray': '2 5' }, g);
  mk('text', { x: 0, y: -26, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, 'letter-spacing': 1.5, fill: C.cyan }, g, 'CONCENTRADOR');
  mk('text', { x: 0, y: 17, 'text-anchor': 'middle', 'font-size': 40, 'font-weight': 800, fill: HUB }, g, pct + '%');
  mk('text', { x: 0, y: 34, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 600, fill: C.text }, g, `${nUp} / ${total} ONLINE`);
})();

/* ------------------------- 9. TÍTULO E PAINEL LATERAL ---------------------- */
mk('text', { x: 40, y: 46, 'font-size': 16, 'font-weight': 700, 'letter-spacing': 4, fill: C.cyan }, svg, 'REDE VIVA');
mk('text', { x: 40, y: 82, 'font-size': 32, 'font-weight': 800, fill: '#FFFFFF' }, svg, 'MONITORAMENTO DE CÂMERAS');
mk('text', { x: 40, y: 106, 'font-size': 13, 'font-weight': 600, 'letter-spacing': 3, fill: C.dim }, svg, 'CÂMERAS → CONCENTRADOR');

const PX = 1396, PW = 484;
mk('rect', { x: PX - 24, y: 24, width: PW + 24 + 12, height: H - 48, rx: 14, fill: '#0A1626', opacity: 0.55, stroke: '#1E3350' }, svg);

// KPIs
const kw = 148, kg = 12;
[['ONLINE', nUp, C.up], ['OFFLINE', nDown, C.down], ['TOTAL', total, C.cyan]].forEach((k, i) => {
  const x = PX + i * (kw + kg);
  mk('rect', { x, y: 48, width: kw, height: 100, rx: 10, fill: '#0D1B2E', stroke: k[2], 'stroke-opacity': 0.6 }, svg);
  mk('text', { x: x + kw / 2, y: 76, 'text-anchor': 'middle', 'font-size': 12, 'font-weight': 700, 'letter-spacing': 2, fill: k[2] }, svg, k[0]);
  mk('text', { x: x + kw / 2, y: 120, 'text-anchor': 'middle', 'font-size': 40, 'font-weight': 800, fill: '#FFFFFF' }, svg, String(k[1]));
});
if (nNd) mk('text', { x: PX + 2 * (kw + kg) + kw / 2, y: 138, 'text-anchor': 'middle', 'font-size': 10, fill: C.nd }, svg, `${nNd} sem dados`);

// fora do ar: até 30 câmeras, a mais antiga primeiro, com contador hh:mm:ss ao vivo
const offList = cams.filter(c => c.st === 'down')
  .sort((a, b) => (a.since == null) - (b.since == null) || a.since - b.since || a.name.localeCompare(b.name, 'pt-BR'));
const LY = 188, ROW = 21;
mk('text', { x: PX, y: LY, 'font-size': 12, 'font-weight': 700, 'letter-spacing': 2, fill: nDown ? C.down : C.up }, svg, `FORA DO AR (${nDown})`);
mk('text', { x: PX + 200, y: LY, 'font-size': 10, fill: C.dim }, svg, 'IP');
mk('text', { x: PX + PW - 12, y: LY, 'text-anchor': 'end', 'font-size': 10, fill: C.dim }, svg, 'TEMPO OFFLINE');
const timers = [];
if (!nDown) {
  mk('text', { x: PX, y: LY + 30, 'font-size': 14, 'font-weight': 700, fill: C.up }, svg, 'NENHUMA CÂMERA FORA DO AR');
} else {
  offList.slice(0, CFG.MAX_OFFLINE_LIST).forEach((c, i) => {
    const y = LY + 26 + i * ROW;
    const dg = mk('g', { transform: `translate(${PX + 6},${y - 4})` }, svg);
    const d = camIcon(dg, C.down, 0.5);
    mk('animate', { attributeName: 'opacity', values: '1;0.2;1', dur: '1.2s', repeatCount: 'indefinite' }, d);
    const t = mk('text', { x: PX + 22, y, 'font-size': 13, fill: C.text }, svg, trunc(c.name, 21));
    mk('title', null, t, `${c.name}\nIP: ${c.ip || 'não cadastrado'}\nSite: ${c.site}\nStatus: OFFLINE`);
    const ipT = mk('text', { x: PX + 200, y, 'font-size': 12, fill: c.ip ? C.cyan : C.dim }, svg, c.ip || '—');
    ipT.style.fontVariantNumeric = 'tabular-nums';
    const tm = mk('text', { x: PX + PW - 12, y, 'text-anchor': 'end', 'font-size': 13, 'font-weight': 700, fill: C.down }, svg, '--:--:--');
    tm.style.fontVariantNumeric = 'tabular-nums';
    mk('title', null, tm, c.since == null ? 'Início desconhecido' : (c.atLeast ? 'Offline há pelo menos este tempo (já estava offline no início do período consultado)' : 'Tempo desde a primeira falha de ping'));
    timers.push({ node: tm, since: c.since, atLeast: c.atLeast });
  });
  if (offList.length > CFG.MAX_OFFLINE_LIST) {
    mk('text', { x: PX + 22, y: LY + 26 + CFG.MAX_OFFLINE_LIST * ROW, 'font-size': 12, 'font-weight': 600, fill: C.dim }, svg, `+ ${offList.length - CFG.MAX_OFFLINE_LIST} outras`);
  }
}
// contador ao vivo: atualiza só o texto (não redesenha, não reinicia animações)
function hms(ms) {
  const s = Math.max(0, Math.floor(ms / 1000)), p = n => String(n).padStart(2, '0');
  return p(Math.floor(s / 3600)) + ':' + p(Math.floor(s % 3600 / 60)) + ':' + p(s % 60);
}
function tick() {
  if (el.isConnected === false || !el.__svg || !el.contains(el.__svg)) { clearInterval(el.__tick); el.__tick = null; return; }
  const n = Date.now();
  timers.forEach(t => { t.node.textContent = t.since == null ? '--:--:--' : (t.atLeast ? '≥ ' : '') + hms(n - t.since); });
}
if (el.__tick) clearInterval(el.__tick);
tick();
if (timers.length) el.__tick = setInterval(tick, 1000);

// legenda e relógio
const LG = H - 44;
[[C.up, 'fluxo ativo'], [C.down, 'sem fluxo'], [C.nd, 'sem dados']].forEach((l, i) => {
  const x = PX + i * 112;
  const lg = mk('g', { transform: `translate(${x + 7},${LG - 4})` }, svg);
  camIcon(lg, l[0], 0.55);
  mk('text', { x: x + 16, y: LG, 'font-size': 12, fill: C.dim }, svg, l[1]);
});
el.__clock = mk('text', { x: PX + PW - 12, y: LG, 'text-anchor': 'end', 'font-size': 12, fill: C.dim }, svg, 'atualizado ' + clock());
el.__cells = cellCount;
