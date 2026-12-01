/* ============================================================================
 * REDE VIVA · ACTIVE DIRECTORY
 * Business Text (marcusolsson-dynamictext-panel v5+) > JavaScript > "After Content Ready"
 * Fonte: Zabbix (grupo com os DCs, template "Active Directory Health Monitor").
 * Sem bibliotecas externas: SVG + SMIL. Paleta sem azul (tons de verde; âmbar e coral só para alerta).
 * Nenhum dado simulado: sem leitura recente o DC aparece como SEM DADOS.
 * ========================================================================== */

const CFG = {
  // Roster fixo: o painel sempre desenha estes DCs, mesmo sem série no intervalo.
  // role: 'core' = DCs da sede (centro); 'dc' = DC do site; 'reg' = DC regional do site.
  HOSTS: [
    // EXEMPLO: troque pelos nomes EXATOS dos hosts do Zabbix (campo "Nome visível").
    { host: 'DC-HQ-01',  site: 'HQ',  role: 'core', label: 'PRIMÁRIO' },
    { host: 'DC-HQ-02',  site: 'HQ',  role: 'core', label: 'SECUNDÁRIO' },
    { host: 'DC-SP1-01', site: 'SP1', role: 'dc' },
    { host: 'DC-SP1-02', site: 'SP1', role: 'reg' },
    { host: 'DC-SP2-01', site: 'SP2', role: 'dc' },
    { host: 'DC-SP3-01', site: 'SP3', role: 'dc' },
  ],
  // Ordem dos sites no anel (sentido horário a partir do topo).
  SITE_ORDER: ['SP1', 'SP2', 'SP3'],
  NAMES: { HQ: 'Matriz', SP1: 'Site 1', SP2: 'Site 2', SP3: 'Site 3' },

  STALE_MS: 45 * 60 * 1000,   // itens coletam a cada 5 min (30 min de madrugada): >45 min = SEM DADOS
  WARN_PENDING: 20,           // operações de replicação pendentes (DRA) que viram alerta
  CRIT_PENDING: 100,
  WARN_OFFSET_US: 1e6,        // desvio de hora (contador do W32Time, em microssegundos): 1 s
  CRIT_OFFSET_US: 60e6,       // 60 s (Kerberos tolera 5 min; já é grave bem antes)
  WARN_BIND_MS: 100,          // tempo de bind LDAP
  MAX_OFFLINE_LIST: 7,

  COLORS: {
    ok: '#3DF5A8', warn: '#FFB547', crit: '#FF3D6E', nd: '#7E9188',
    violet: '#2FD08A', magenta: '#B6F25A', amber: '#FFB547', lime: '#C6FF5C',
    text: '#EDFBF3', dim: '#8FB5A2',
  },
  FONT: 'Inter, system-ui, sans-serif',
};

/* ------------------------------ utilidades -------------------------------- */
const C = CFG.COLORS, NS = 'http://www.w3.org/2000/svg';
const el = context.element;
function mk(tag, attrs, parent, text) {
  const n = document.createElementNS(NS, tag);
  if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (text !== undefined && text !== null) n.textContent = text;
  if (parent) parent.appendChild(n);
  return n;
}
const arr = v => (v && v.toArray ? v.toArray() : Array.from(v || []));
const clock = () => new Date().toLocaleTimeString('pt-BR');
const f1 = x => (Math.round(x * 10) / 10).toString().replace('.', ',');
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function fmtOffset(us) { const a = Math.abs(us); return a >= 1e6 ? f1(us / 1e6) + ' s' : a >= 1e3 ? f1(us / 1e3) + ' ms' : Math.round(us) + ' µs'; }

/* ---------------------- 1. LEITURA DOS DADOS (Zabbix) ---------------------- */
const now = Date.now();
const series = (context.panelData && context.panelData.series) || [];
const byHost = {};
CFG.HOSTS.forEach(h => { byHost[h.host.toLowerCase()] = Object.assign({ m: {}, svc: {}, h: {}, fresh: false, last: 0 }, h); });

function lastValid(f, times) {
  const vals = arr(f.values);
  for (let i = vals.length - 1; i >= 0; i--) {
    const x = vals[i];
    if (x !== null && x !== undefined && x !== '' && !(typeof x === 'number' && isNaN(x))) return { v: x, t: times[i] != null ? Number(times[i]) : null };
  }
  return null;
}
function allValid(f, times) {
  const out = [], vals = arr(f.values);
  vals.forEach((x, i) => { if (x !== null && x !== undefined && x !== '' && !(typeof x === 'number' && isNaN(x)) && times[i] != null) out.push({ t: Number(times[i]), v: Number(x) }); });
  return out;
}
function svcOk(v) {                       // service.info[...,state]: 0 = Running
  if (typeof v === 'string') { const s = v.trim().toLowerCase(); if (/^(running|0)$/.test(s)) return true; return false; }
  return Number(v) === 0;
}
series.forEach(s => {
  const fields = s.fields || [], tf = fields.find(f => f.type === 'time'), times = tf ? arr(tf.values) : [];
  fields.filter(f => f.type !== 'time').forEach(f => {
    const raw = (f.state && f.state.displayName) || (f.config && f.config.displayNameFromDS) || f.name || '';
    const i = String(raw).indexOf(': ');
    if (i < 0) return;
    const host = String(raw).slice(0, i).trim().toLowerCase(), item = String(raw).slice(i + 2).trim();
    const d = byHost[host]; if (!d) return;
    const lv = lastValid(f, times); if (!lv) return;
    const fresh = lv.t != null && now - lv.t <= CFG.STALE_MS;
    if (fresh) { d.fresh = true; d.last = Math.max(d.last, lv.t); }
    const sm = /^ADDS: "([^"]+)"/.exec(item);
    if (sm && /Service State$/.test(item)) { d.svc[sm[1]] = { ok: svcOk(lv.v), fresh }; return; }
    const num = Number(lv.v);
    const put = (k) => { d.m[k] = { v: num, fresh }; d.h[k] = allValid(f, times); };
    if (/LDAP Port is running/.test(item)) put('ldap');
    else if (/LDAP Client Sessions/.test(item)) put('sessions');
    else if (/LDAP Searches/.test(item)) put('searches');
    else if (/LDAP Bind Time/.test(item)) put('bind');
    else if (/Kerberos Authentications/.test(item)) put('krb');
    else if (/NTLM Authentications/.test(item)) put('ntlm');
    else if (/Pending Replication Operations/.test(item)) put('pending');
    else if (/Computed Time Offset/.test(item)) put('offset');
    else if (/DNS Total Queries Received/.test(item)) put('dns');
  });
});

const dcs = CFG.HOSTS.map(h => byHost[h.host.toLowerCase()]);
dcs.forEach(d => {
  const g = k => (d.m[k] && d.m[k].fresh ? d.m[k].v : null);
  d.reasons = [];
  const svcs = Object.keys(d.svc).map(k => ({ k, ok: d.svc[k].ok, fresh: d.svc[k].fresh })).filter(s => s.fresh);
  d.svcList = svcs; d.svcBad = svcs.filter(s => !s.ok).map(s => s.k);
  let st = d.fresh ? 'ok' : 'nd';
  if (d.fresh) {
    if (g('ldap') === 0) { st = 'crit'; d.reasons.push('LDAP fora do ar'); }
    if (d.svcBad.length) { if (st === 'ok') st = 'warn'; if (d.svcBad.some(k => /^(Kdc|Netlogon|SamSs|DNS|NTDS)$/.test(k))) st = 'crit'; d.reasons.push(d.svcBad.length + ' serviço(s) parado(s): ' + d.svcBad.slice(0, 3).join(', ')); }
    const p = g('pending');
    if (p !== null && p >= CFG.WARN_PENDING) { if (st === 'ok') st = 'warn'; if (p >= CFG.CRIT_PENDING) st = 'crit'; d.reasons.push(p + ' replicações pendentes'); }
    const o = g('offset');
    if (o !== null && Math.abs(o) >= CFG.WARN_OFFSET_US) { if (st === 'ok') st = 'warn'; if (Math.abs(o) >= CFG.CRIT_OFFSET_US) st = 'crit'; d.reasons.push('hora desviada ' + fmtOffset(o)); }
    const b = g('bind');
    if (b !== null && b >= CFG.WARN_BIND_MS) { if (st === 'ok') st = 'warn'; d.reasons.push('bind LDAP ' + Math.round(b) + ' ms'); }
  } else d.reasons.push('sem leitura recente');
  d.st = st;
  d.activity = Math.min(1, ((g('krb') || 0) + (g('searches') || 0) / 4 + (g('sessions') || 0) / 40) / 60);
});

const cnt = { ok: 0, warn: 0, crit: 0, nd: 0 };
dcs.forEach(d => cnt[d.st]++);
const known = dcs.length - cnt.nd;
const totals = {
  ldapUp: dcs.filter(d => d.m.ldap && d.m.ldap.fresh && d.m.ldap.v === 1).length,
  ldapKnown: dcs.filter(d => d.m.ldap && d.m.ldap.fresh).length,
  svcOk: dcs.reduce((a, d) => a + d.svcList.filter(s => s.ok).length, 0),
  svcAll: dcs.reduce((a, d) => a + d.svcList.length, 0),
  pending: dcs.reduce((a, d) => a + (d.m.pending && d.m.pending.fresh ? d.m.pending.v : 0), 0),
  krb: dcs.reduce((a, d) => a + (d.m.krb && d.m.krb.fresh ? d.m.krb.v : 0), 0),
  maxOff: dcs.reduce((a, d) => (d.m.offset && d.m.offset.fresh && Math.abs(d.m.offset.v) > Math.abs(a) ? d.m.offset.v : a), 0),
  haveOff: dcs.some(d => d.m.offset && d.m.offset.fresh),
};
const fmtN = x => (x >= 1000 ? f1(x / 1000) + 'k' : String(Math.round(x)));
function bucketSeries(keys, mode, absv) {           // 24 pontos de 15 min nas últimas 6 h (valor mantido entre coletas)
  const NB = 24, span = 6 * 3600e3, t0 = now - span, step = span / NB, out = new Array(NB).fill(null);
  dcs.forEach(d => {
    if (!d.fresh) return;
    const pts = keys.map(k => d.h[k] || []);
    if (!pts.some(p => p.length)) return;
    for (let b = 0; b < NB; b++) {
      const tb = t0 + (b + 1) * step; let hv = 0, any = false;
      pts.forEach(p => { for (let j = p.length - 1; j >= 0; j--) if (p[j].t <= tb) { hv += absv ? Math.abs(p[j].v) : p[j].v; any = true; break; } });
      if (any) out[b] = mode === 'max' ? Math.max(out[b] === null ? -Infinity : out[b], hv) : (out[b] || 0) + hv;
    }
  });
  return out;
}
const sh = d => String(d && d.host || d);
const fr = (d, k) => (d.m[k] && d.m[k].fresh ? d.m[k].v : null);
function worst(k, abs) {
  let host = null, val = 0, sum = 0, n = 0;
  dcs.forEach(d => { const v = fr(d, k); if (v === null) return; sum += v; n++; if (host === null || (abs ? Math.abs(v) : v) > (abs ? Math.abs(val) : val)) { host = d; val = v; } });
  return { host, val, sum, n };
}
const wp = worst('pending'), wo = worst('offset', true), wb = worst('bind');
const sumK = k => dcs.reduce((a, d) => a + (fr(d, k) || 0), 0);
const P = {
  pendHost: wp.host && wp.host.host, pendMax: wp.val, pendSum: wp.sum, spPend: bucketSeries(['pending'], 'sum', false),
  offHost: wo.host && wo.host.host, offMax: wo.val, spOff: bucketSeries(['offset'], 'max', true),
  bindHost: wb.host && wb.host.host, bindMax: wb.val, bindAvg: wb.n ? wb.sum / wb.n : 0,
  krb: sumK('krb'), ntlm: sumK('ntlm'), spAuth: bucketSeries(['krb', 'ntlm'], 'sum', false),
  sess: sumK('sessions'), srch: sumK('searches'), dns: sumK('dns'),
};
P.auth = P.krb + P.ntlm; P.ntlmPct = P.auth > 0 ? P.ntlm / P.auth * 100 : 0;
P.authHave = dcs.some(d => fr(d, 'krb') !== null || fr(d, 'ntlm') !== null);
P.loadHave = dcs.some(d => fr(d, 'sessions') !== null || fr(d, 'searches') !== null || fr(d, 'dns') !== null);
const health = known ? Math.round((cnt.ok + cnt.warn * 0.5) / known * 100) : null;
const overall = known === 0 ? 'nd' : cnt.crit > 0 ? 'crit' : cnt.warn > 0 ? 'warn' : 'ok';
const STC = { ok: C.ok, warn: C.warn, crit: C.crit, nd: C.nd };
const STT = { ok: 'SAUDÁVEL', warn: 'ATENÇÃO', crit: 'CRÍTICO', nd: 'SEM DADOS' };

/* ------------- 2. assinatura: se nada mudou, não mexe no DOM -------------- */
const sig = dcs.map(d => [d.host, d.st, d.svcBad.join('+'), d.m.pending ? d.m.pending.v : '', d.reasons.join('|'), Math.round(d.activity * 10)].join(':')).join(';')
  + '#' + [P.pendHost, P.pendMax, P.pendSum, P.offHost, Math.round(P.offMax), P.bindHost, Math.round(P.bindMax), Math.round(P.auth), Math.round(P.ntlmPct), P.sess, Math.round(P.srch), Math.round(P.dns), known].join(',');
if (el.__sig === sig && el.__svg && el.contains(el.__svg)) {
  if (el.__clock) el.__clock.textContent = 'atualizado ' + clock();
  return;
}
el.__sig = sig;

/* ---------------------------- 3. DESENHO ---------------------------------- */
const W = 1600, H = 900, CX = 600, CY = 492;
el.innerHTML = '';
el.style.cssText = 'width:100%;height:100%;overflow:hidden;padding:0;margin:0;';
if (el.parentElement) { el.parentElement.style.height = '100%'; el.parentElement.style.overflow = 'hidden'; }
const svg = mk('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'xMidYMid meet', width: '100%', height: '100%', 'font-family': CFG.FONT }, el);
svg.style.display = 'block';
el.__svg = svg;

const defs = mk('defs', null, svg);
function glow(id, sd) {
  const f = mk('filter', { id, x: '-80%', y: '-80%', width: '260%', height: '260%' }, defs);
  mk('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: sd, result: 'b' }, f);
  const m = mk('feMerge', null, f); mk('feMergeNode', { in: 'b' }, m); mk('feMergeNode', { in: 'SourceGraphic' }, m);
}
glow('gl-s', 3); glow('gl-m', 7); glow('gl-l', 16);
function radial(id, stops, cx, cy, r) {
  const g = mk('radialGradient', { id, cx: cx || '50%', cy: cy || '50%', r: r || '50%' }, defs);
  stops.forEach(s => mk('stop', { offset: s[0], 'stop-color': s[1], 'stop-opacity': s[2] }, g));
}
function linear(id, stops, x1, y1, x2, y2) {
  const g = mk('linearGradient', { id, x1, y1, x2, y2 }, defs);
  stops.forEach(s => mk('stop', { offset: s[0], 'stop-color': s[1], 'stop-opacity': s[2] }, g));
}
radial('bg-a', [[0, '#0E7C4E', 0.40], [1, '#0E7C4E', 0]], '50%', '50%', '50%');
radial('bg-b', [[0, '#16A05A', 0.22], [1, '#16A05A', 0]]);
radial('bg-c', [[0, '#C8F04A', 0.13], [1, '#C8F04A', 0]]);
radial('core-fill', [[0, '#0C3A2A', 0.92], [0.7, '#082519', 0.82], [1, '#041510', 0.7]]);
linear('glass', [[0, '#FFFFFF', 0.10], [1, '#FFFFFF', 0.02]], '0', '0', '1', '1');
linear('rim', [[0, C.violet, 0.9], [0.5, C.magenta, 0.9], [1, '#E8FF7A', 0.9]], '0', '0', '1', '1');
const dots = mk('pattern', { id: 'dots', width: 34, height: 34, patternUnits: 'userSpaceOnUse' }, defs);
mk('circle', { cx: 2, cy: 2, r: 1.1, fill: '#C9FFE3', opacity: 0.15 }, dots);

// fundo: translúcido (deixa o fundo do Grafana aparecer) + brumas coloridas + pontilhado
mk('rect', { width: W, height: H, fill: '#04100B', opacity: 0.58 }, svg);
mk('circle', { cx: CX, cy: CY, r: 560, fill: 'url(#bg-a)' }, svg);
mk('circle', { cx: 130, cy: 780, r: 420, fill: 'url(#bg-b)' }, svg);
mk('circle', { cx: 1040, cy: 90, r: 340, fill: 'url(#bg-c)' }, svg);
mk('rect', { width: W, height: H, fill: 'url(#dots)' }, svg);

/* ----- cabeçalho ----- */
mk('text', { x: 44, y: 66, 'font-size': 13, 'font-weight': 700, 'letter-spacing': 6, fill: C.magenta }, svg, 'ACTIVE DIRECTORY · NOC');
mk('text', { x: 44, y: 112, 'font-size': 44, 'font-weight': 800, fill: C.text, 'letter-spacing': -1 }, svg, 'ACTIVE DIRECTORY');
mk('text', { x: 44, y: 138, 'font-size': 13, fill: C.dim }, svg, `floresta · ${dcs.length} controladores de domínio · ${CFG.SITE_ORDER.length + 1} sites`);

/* ----- geometria dos sites ----- */
const RX = 440, RY = 292;
const siteAng = {}; CFG.SITE_ORDER.forEach((s, i) => { siteAng[s] = -Math.PI / 2 + (i + 0.5) * 2 * Math.PI / CFG.SITE_ORDER.length; });
function nodePos(d, idx, n) {
  if (d.role === 'core') return { x: CX + (idx === 0 ? -62 : 62), y: CY - 22, r: 32 };
  const a = siteAng[d.site], bx = CX + RX * Math.cos(a), by = CY + RY * Math.sin(a);
  const tx = -Math.sin(a), ty = Math.cos(a), off = n === 1 ? 0 : (idx === 0 ? -52 : 52);
  return { x: bx + tx * off, y: by + ty * off, r: 27 };
}
const bySite = {}; dcs.forEach(d => { (bySite[d.site] = bySite[d.site] || []).push(d); });
Object.keys(bySite).forEach(s => bySite[s].forEach((d, i) => { d.pos = nodePos(d, i, bySite[s].length); }));

/* ----- anéis orbitais decorativos (giram devagar) ----- */
const orb = mk('g', { 'pointer-events': 'none' }, svg);
[[RX + 66, RY + 66, 0.18, '2 10', 120], [RX - 70, RY - 70, 0.12, '1 7', -90]].forEach(o => {
  const e = mk('ellipse', { cx: CX, cy: CY, rx: o[0], ry: o[1], fill: 'none', stroke: C.violet, 'stroke-width': 1.2, opacity: o[2], 'stroke-dasharray': o[3] }, orb);
  mk('animate', { attributeName: 'stroke-dashoffset', from: 0, to: o[4] > 0 ? -240 : 240, dur: Math.abs(o[4]) / 3 + 's', repeatCount: 'indefinite' }, e);
});
const sitesG = mk('g', null, svg), linksG = mk('g', null, svg), nodesG = mk('g', null, svg);
let cells = 0;

/* ----- enlaces de replicação: núcleo -> DC (curvas com partículas) ----- */
dcs.filter(d => d.role !== 'core').forEach(d => {
  const p = d.pos, col = STC[d.st];
  const dx = p.x - CX, dy = p.y - CY, len = Math.hypot(dx, dy), nx = -dy / len, ny = dx / len;
  const bend = (hash(d.host) % 2 ? 1 : -1) * len * 0.12;
  const sx = CX + dx / len * 150, sy = CY + dy / len * 138;
  const ex = p.x - dx / len * (p.r + 8), ey = p.y - dy / len * (p.r + 8);
  const mx = (sx + ex) / 2 + nx * bend, my = (sy + ey) / 2 + ny * bend;
  const path = `M${sx.toFixed(1)},${sy.toFixed(1)} Q${mx.toFixed(1)},${my.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`;
  const pid = 'lk-' + (hash(d.host) % 1e6);
  const base = mk('path', { id: pid, d: path, fill: 'none', stroke: col, 'stroke-width': d.st === 'nd' ? 1 : 1.6, opacity: d.st === 'nd' ? 0.28 : 0.42, 'stroke-linecap': 'round' }, linksG);
  if (d.st === 'nd') base.setAttribute('stroke-dasharray', '3 7');
  if (d.st === 'crit') { base.setAttribute('stroke-dasharray', '6 8'); mk('animate', { attributeName: 'opacity', values: '0.15;0.7;0.15', dur: '1.1s', repeatCount: 'indefinite' }, base); }
  if (d.st === 'ok' || d.st === 'warn') {
    const dur = 5.5 - d.activity * 3, n = d.st === 'warn' ? 2 : 3;     // mais atividade = fluxo mais rápido
    for (let k = 0; k < n; k++) {
      [0, 1].forEach(back => {
        if (back && k > 0) return;
        const c = mk('circle', { r: back ? 2.2 : 3, fill: back ? C.violet : col, filter: 'url(#gl-s)' }, linksG);
        const am = mk('animateMotion', { dur: dur.toFixed(2) + 's', begin: (-(k * dur / n) - (hash(d.host) % 30) / 10).toFixed(2) + 's', repeatCount: 'indefinite', keyPoints: back ? '1;0' : '0;1', keyTimes: '0;1', calcMode: 'linear' }, c);
        mk('mpath', { href: '#' + pid }, am); cells++;
      });
    }
  }
});

/* ----- rótulos de site (arco fosco atrás dos DCs) ----- */
CFG.SITE_ORDER.forEach(s => {
  const a = siteAng[s], gx = CX + (RX + 74) * Math.cos(a), gy = CY + (RY + (Math.sin(a) > 0.5 ? 92 : 62)) * Math.sin(a);
  const worst = bySite[s].reduce((w, d) => ['ok', 'nd', 'warn', 'crit'].indexOf(d.st) > ['ok', 'nd', 'warn', 'crit'].indexOf(w) ? d.st : w, 'ok');
  const g = mk('g', { transform: `translate(${gx.toFixed(1)},${gy.toFixed(1)})` }, sitesG);
  mk('text', { 'text-anchor': 'middle', y: -2, 'font-size': 11, 'font-weight': 700, 'letter-spacing': 3, fill: STC[worst] === C.nd ? C.dim : C.text, opacity: 0.9 }, g, s);
  mk('text', { 'text-anchor': 'middle', y: 12, 'font-size': 10, fill: C.dim }, g, CFG.NAMES[s] || '');
});

/* ----- ícone-escudo/chave do DC (glifo central) ----- */
function glyph(parent, col, k) {
  const g = mk('g', { transform: `scale(${k})`, fill: 'none', stroke: col, 'stroke-width': 1.7, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, parent);
  mk('path', { d: 'M0,-9 L8,-5.5 L8,1 Q8,7 0,10 Q-8,7 -8,1 L-8,-5.5 Z' }, g);
  mk('circle', { cx: 0, cy: -1.5, r: 2.2 }, g);
  mk('path', { d: 'M0,0.7 L0,5' }, g);
  return g;
}
function arcPath(r, a0, a1) {
  const p = a => [Math.cos(a) * r, Math.sin(a) * r];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${r},${r} 0 ${a1 - a0 > Math.PI ? 1 : 0} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
}

/* ----- nós de DC ----- */
const SVC_N = 11;
dcs.forEach(d => {
  const p = d.pos, col = STC[d.st], g = mk('g', { transform: `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})` }, nodesG);
  const tip = [`${d.host}${d.label ? ' (' + d.label + ')' : ''}`, `Site: ${CFG.NAMES[d.site] || d.site} · ${d.role === 'core' ? 'DC da sede' : d.role === 'reg' ? 'DC regional' : 'DC'}`, `Estado: ${STT[d.st]}`]
    .concat(d.m.ldap && d.m.ldap.fresh ? ['LDAP: ' + (d.m.ldap.v === 1 ? 'ativo' : 'FORA')] : [])
    .concat(d.svcList.length ? [`Serviços: ${d.svcList.filter(s => s.ok).length}/${d.svcList.length} em execução`] : [])
    .concat(d.m.pending && d.m.pending.fresh ? ['Replicação pendente: ' + d.m.pending.v] : [])
    .concat(d.m.krb && d.m.krb.fresh ? ['Kerberos: ' + f1(d.m.krb.v) + '/s'] : [])
    .concat(d.m.sessions && d.m.sessions.fresh ? ['Sessões LDAP: ' + d.m.sessions.v] : [])
    .concat(d.m.offset && d.m.offset.fresh ? ['Desvio de hora: ' + fmtOffset(d.m.offset.v)] : [])
    .concat(d.reasons.length && d.st !== 'ok' ? ['⚠ ' + d.reasons.join(' · ')] : []).join('\n');
  mk('title', null, g, tip);
  // halo
  if (d.st !== 'nd') {
    const halo = mk('circle', { r: p.r + 16, fill: col, opacity: 0.10, filter: 'url(#gl-m)' }, g);
    mk('animate', { attributeName: 'opacity', values: d.st === 'crit' ? '0.08;0.42;0.08' : '0.07;0.17;0.07', dur: d.st === 'crit' ? '1.1s' : '4s', repeatCount: 'indefinite' }, halo);
  }
  // vidro
  mk('circle', { r: p.r, fill: 'url(#core-fill)', stroke: col, 'stroke-width': 1.6, opacity: d.st === 'nd' ? 0.7 : 1 }, g);
  mk('circle', { r: p.r - 1, fill: 'url(#glass)' }, g);
  // anel de serviços: 11 segmentos (esmeralda = em execução, coral = parado, cinza = sem leitura)
  const R = p.r + 6, gap = 0.14, seg = 2 * Math.PI / SVC_N;
  for (let i = 0; i < SVC_N; i++) {
    const s = d.svcList.length ? d.svcList.slice().sort((a, b) => (a.k < b.k ? -1 : 1))[i] : null;
    const c = !s ? C.nd : s.ok ? C.ok : C.crit;
    const a0 = -Math.PI / 2 + i * seg + gap / 2, a1 = -Math.PI / 2 + (i + 1) * seg - gap / 2;
    mk('path', { d: arcPath(R, a0, a1), fill: 'none', stroke: c, 'stroke-width': 3.2, 'stroke-linecap': 'round', opacity: s ? 0.95 : 0.3 }, g);
  }
  // glifo + atividade (anel interno pulsa conforme a carga)
  glyph(g, col, d.role === 'core' ? 1.25 : 1);
  if (d.st !== 'nd' && d.st !== 'crit') {
    const pulse = mk('circle', { r: p.r - 7, fill: 'none', stroke: col, 'stroke-width': 1, opacity: 0.0 }, g);
    mk('animate', { attributeName: 'r', values: `${p.r - 9};${p.r + 2}`, dur: (4 - d.activity * 2.6).toFixed(2) + 's', repeatCount: 'indefinite', begin: ((hash(d.host) % 40) / 10).toFixed(1) + 's' }, pulse);
    mk('animate', { attributeName: 'opacity', values: '0.55;0', dur: (4 - d.activity * 2.6).toFixed(2) + 's', repeatCount: 'indefinite', begin: ((hash(d.host) % 40) / 10).toFixed(1) + 's' }, pulse);
  }
  // pendências de replicação: contas ao lado do nó
  const pend = d.m.pending && d.m.pending.fresh ? d.m.pending.v : 0;
  if (pend > 0) {
    const bw = 8 + String(pend).length * 7;
    mk('rect', { x: p.r - 6, y: -p.r - 10, width: bw + 8, height: 16, rx: 8, fill: C.amber, opacity: 0.95 }, g);
    mk('text', { x: p.r - 6 + (bw + 8) / 2, y: -p.r + 1.5, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 800, fill: '#1A0A00' }, g, '⇄ ' + pend);
  }
  // rótulos
  const tag = d.role === 'core' ? (d.label || '') : (d.role === 'reg' ? 'REG' : 'DC');
  const lbl = d.role === 'core' ? 'SEDE' : d.site;
  if (d.role === 'core') {
    mk('text', { y: p.r + 22, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 700, 'letter-spacing': 2, fill: C.text }, g, tag);
  } else {
    mk('text', { y: p.r + 22, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 800, 'letter-spacing': 2.5, fill: d.role === 'reg' ? C.magenta : C.text }, g, tag);
  }
});

/* ----- núcleo da floresta (cápsula de vidro com anéis girando) ----- */
const core = mk('g', { transform: `translate(${CX},${CY})`, 'pointer-events': 'none' }, svg);
const cc = STC[overall];
mk('circle', { r: 170, fill: '#1FBF7A', opacity: 0.08, filter: 'url(#gl-l)' }, core);
const r1 = mk('circle', { r: 150, fill: 'none', stroke: 'url(#rim)', 'stroke-width': 1.6, 'stroke-dasharray': '2 14', 'stroke-linecap': 'round', opacity: 0.8 }, core);
mk('animateTransform', { attributeName: 'transform', type: 'rotate', from: '0', to: '360', dur: '70s', repeatCount: 'indefinite' }, r1);
const r2 = mk('circle', { r: 134, fill: 'none', stroke: C.magenta, 'stroke-width': 1, 'stroke-dasharray': '60 30 8 30', opacity: 0.42 }, core);
mk('animateTransform', { attributeName: 'transform', type: 'rotate', from: '360', to: '0', dur: '46s', repeatCount: 'indefinite' }, r2);
mk('circle', { r: 118, fill: 'rgba(255,255,255,0.035)', stroke: 'rgba(255,255,255,0.20)', 'stroke-width': 1 }, core);
mk('path', { d: arcPath(118, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * 0.9999), fill: 'none', stroke: 'rgba(255,255,255,0.08)', 'stroke-width': 5 }, core);
if (health !== null) {
  const frac = Math.max(0.004, Math.min(0.9999, health / 100));
  mk('path', { d: arcPath(118, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * frac), fill: 'none', stroke: cc, 'stroke-width': 5, 'stroke-linecap': 'round', filter: 'url(#gl-s)' }, core);
}
mk('text', { y: -80, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 700, 'letter-spacing': 5, fill: C.dim }, core, 'FLORESTA');
mk('text', { y: 82, 'text-anchor': 'middle', 'font-size': 11, 'font-weight': 800, 'letter-spacing': 3, fill: cc }, core, STT[overall]);
mk('text', { y: 104, 'text-anchor': 'middle', 'font-size': 20, 'font-weight': 800, fill: C.text }, core, health === null ? '—' : health + '%');

/* ----- pulso (batimento) na base do palco ----- */
{
  const y0 = 884, x0 = 44, x1 = 1110, seg = 52;
  let d = `M${x0},${y0}`;
  for (let x = x0; x < x1; x += seg) {
    const a = Math.min(12, 3 + (hash('hb' + x) % 7) * (overall === 'crit' ? 1.5 : 0.9)) * (health === null ? 0.1 : 1);
    d += ` L${x + 12},${y0} L${x + 18},${y0 - a * 2.4} L${x + 25},${y0 + a * 1.2} L${x + 31},${y0 - a * 0.6} L${x + 38},${y0}`;
  }
  const hb = mk('path', { d, fill: 'none', stroke: cc, 'stroke-width': 1.5, 'stroke-linejoin': 'round', opacity: health === null ? 0.18 : 0.5, 'stroke-dasharray': '420 700' }, svg);
  mk('animate', { attributeName: 'stroke-dashoffset', from: 1120, to: 0, dur: (overall === 'crit' ? 2.6 : 6) + 's', repeatCount: 'indefinite' }, hb);
}

/* ----- painel lateral de vidro ----- */
const PX = 1176, PY = 40, PW = 384, PH = 820, IW = PW - 56, IX = PX + 28;
mk('rect', { x: PX, y: PY, width: PW, height: PH, rx: 26, fill: 'url(#glass)', stroke: 'rgba(255,255,255,0.16)', 'stroke-width': 1 }, svg);
mk('rect', { x: PX + 0.5, y: PY + 0.5, width: PW - 1, height: 4, rx: 2, fill: 'url(#rim)', opacity: 0.9 }, svg);
mk('text', { x: IX, y: PY + 40, 'font-size': 11, 'font-weight': 700, 'letter-spacing': 4, fill: C.dim }, svg, 'PAINEL OPERACIONAL');

function card(y, h, label) {
  mk('rect', { x: IX, y, width: IW, height: h, rx: 16, fill: 'rgba(255,255,255,0.045)', stroke: 'rgba(255,255,255,0.10)' }, svg);
  mk('text', { x: IX + 16, y: y + 21, 'font-size': 10, 'font-weight': 700, 'letter-spacing': 2.5, fill: C.dim }, svg, label);
}
function spark(vals, x, y, w, h, col) {
  const pts = vals.map((v, i) => (v === null ? null : [i, v])).filter(Boolean);
  if (pts.length < 2) return;
  const mn = Math.min.apply(null, pts.map(p => p[1])), mx = Math.max.apply(null, pts.map(p => p[1])), rg = mx - mn;
  const X = i => x + i / (vals.length - 1) * w, Y = v => rg === 0 ? y + h / 2 : y + h - (v - mn) / rg * h;
  const line = pts.map((p, k) => (k ? 'L' : 'M') + X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ');
  mk('path', { d: line + ` L${X(pts[pts.length - 1][0]).toFixed(1)},${y + h} L${X(pts[0][0]).toFixed(1)},${y + h} Z`, fill: col, opacity: 0.14 }, svg);
  mk('path', { d: line, fill: 'none', stroke: col, 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
  const l = pts[pts.length - 1];
  mk('circle', { cx: X(l[0]), cy: Y(l[1]), r: 2.6, fill: col, filter: 'url(#gl-s)' }, svg);
  mk('text', { x: x + w, y: y + h + 12, 'text-anchor': 'end', 'font-size': 8.5, fill: C.dim }, svg, '6 h');
}
function metric(y, label, value, unit, sub, col, sp, desc) {
  card(y, 86, label);
  mk('text', { x: IX + 16, y: y + 47, 'font-size': 24, 'font-weight': 800, fill: col }, svg, value);
  if (unit) mk('text', { x: IX + 24 + String(value).length * 15.5, y: y + 47, 'font-size': 11, fill: C.dim }, svg, unit);
  mk('text', { x: IX + 16, y: y + 63, 'font-size': 10.5, fill: C.dim }, svg, sub.length > 34 ? sub.slice(0, 33) + '…' : sub);
  mk('text', { x: IX + 16, y: y + 78, 'font-size': 9.5, 'font-style': 'italic', fill: C.dim, opacity: 0.85 }, svg, desc);
  if (sp) spark(sp, IX + IW - 124, y + 16, 108, 28, col);
}

// 1. cobertura da coleta
{
  const y = PY + 56;
  card(y, 66, 'COLETA');
  const cc2 = known === dcs.length ? C.ok : known === 0 ? C.nd : C.warn;
  mk('text', { x: IX + 16, y: y + 50, 'font-size': 24, 'font-weight': 800, fill: cc2 }, svg, `${known}/${dcs.length}`);
  mk('text', { x: IX + 24 + String(known + '/' + dcs.length).length * 15.5, y: y + 50, 'font-size': 11, fill: C.dim }, svg, 'DCs com dados');
  const n = dcs.length, tw = Math.min(10, (IW - 32 - (n - 1) * 3) / n), x0 = IX + IW - 16 - (n * (tw + 3) - 3);
  dcs.forEach((d, i) => mk('rect', { x: x0 + i * (tw + 3), y: y + 12, width: tw, height: 8, rx: 3, fill: STC[d.st], opacity: d.st === 'nd' ? 0.35 : 0.95 }, svg));
}

// 2-6. métricas operacionais
const MY = PY + 56 + 66 + 8, MS = 92;
const colRepl = P.pendMax >= CFG.CRIT_PENDING ? C.crit : P.pendMax >= CFG.WARN_PENDING ? C.warn : known ? C.ok : C.nd;
metric(MY, 'REPLICAÇÃO', P.pendHost ? String(P.pendMax) : '—', P.pendHost ? 'pend. no pior DC' : '',
  P.pendHost ? `${sh(P.pendHost)} · total ${P.pendSum}` : 'sem leitura', P.pendHost ? colRepl : C.nd, P.spPend, 'Alterações do AD ainda não copiadas entre os DCs');
const colOff = P.offHost ? (Math.abs(P.offMax) >= CFG.CRIT_OFFSET_US ? C.crit : Math.abs(P.offMax) >= CFG.WARN_OFFSET_US ? C.warn : C.ok) : C.nd;
metric(MY + MS, 'DESVIO DE HORA', P.offHost ? fmtOffset(Math.abs(P.offMax)) : '—', '',
  P.offHost ? `pior: ${sh(P.offHost)} · limite ${fmtOffset(CFG.WARN_OFFSET_US)}` : 'sem leitura', colOff, P.spOff, 'Relógio do DC fora da hora: acima de 5 min o Kerberos falha');
const colBind = P.bindHost ? (P.bindMax >= CFG.WARN_BIND_MS ? C.warn : C.ok) : C.nd;
metric(MY + MS * 2, 'LATÊNCIA DO LDAP (BIND)', P.bindHost ? Math.round(P.bindMax) + ' ms' : '—', '',
  P.bindHost ? `pior: ${sh(P.bindHost)} · média ${Math.round(P.bindAvg)} ms` : 'sem leitura', colBind, null, 'Tempo de uma conexão LDAP autenticar; alto = DC lento');
const colAuth = P.authHave ? (P.ntlmPct >= 30 ? C.warn : C.lime) : C.nd;
metric(MY + MS * 3, 'AUTENTICAÇÕES', P.authHave ? f1(P.auth) + '/s' : '—', '',
  P.authHave ? `NTLM ${Math.round(P.ntlmPct)}% · Kerberos ${f1(P.krb)}/s` : 'sem leitura', colAuth, P.spAuth, 'Logins validados por segundo; NTLM é o protocolo legado');
metric(MY + MS * 4, 'CARGA DO DIRETÓRIO', P.loadHave ? fmtN(P.sess) : '—', P.loadHave ? 'sessões LDAP' : '',
  P.loadHave ? `buscas ${fmtN(P.srch)}/s · DNS ${fmtN(P.dns)}/s` : 'sem leitura', P.loadHave ? C.lime : C.nd, null, 'Sessões LDAP abertas, buscas e consultas DNS atendidas');

// lista de atenção (com motivo, ordenada por gravidade)
const LY = MY + MS * 5 + 20;
mk('text', { x: IX, y: LY, 'font-size': 11, 'font-weight': 700, 'letter-spacing': 4, fill: C.dim }, svg, 'ATENÇÃO');
const bad = dcs.filter(d => d.st === 'crit' || d.st === 'warn').sort((a, b) => (a.st === b.st ? 0 : a.st === 'crit' ? -1 : 1));
const nds = dcs.filter(d => d.st === 'nd');
const LMAX = Math.min(3, CFG.MAX_OFFLINE_LIST);
if (!bad.length) {
  mk('text', { x: IX, y: LY + 30, 'font-size': 14, 'font-weight': 700, fill: known === 0 ? C.nd : C.ok }, svg, known === 0 ? 'Nenhum DC com leitura recente' : 'Nenhum DC com alerta');
  if (nds.length && known > 0) mk('text', { x: IX, y: LY + 50, 'font-size': 11, fill: C.nd }, svg, `${nds.length} DC(s) sem leitura recente`);
} else {
  bad.slice(0, LMAX).forEach((d, i) => {
    const y = LY + 14 + i * 46, col = STC[d.st];
    mk('rect', { x: IX, y, width: IW, height: 38, rx: 12, fill: 'rgba(255,255,255,0.04)', stroke: col, 'stroke-opacity': 0.45 }, svg);
    mk('circle', { cx: IX + 18, cy: y + 19, r: 5, fill: col, filter: 'url(#gl-s)' }, svg);
    mk('text', { x: IX + 32, y: y + 16, 'font-size': 12, 'font-weight': 800, fill: C.text }, svg, sh(d));
    const rs = d.reasons.join(' · ');
    mk('text', { x: IX + 32, y: y + 31, 'font-size': 10.5, fill: C.dim }, svg, rs.length > 46 ? rs.slice(0, 45) + '…' : rs);
  });
  if (bad.length > LMAX) mk('text', { x: IX, y: LY + 14 + LMAX * 46 + 8, 'font-size': 11, fill: C.dim }, svg, `+ ${bad.length - LMAX} outros`);
}
el.__clock = mk('text', { x: IX, y: PY + PH - 16, 'font-size': 10.5, fill: C.dim }, svg, 'atualizado ' + clock());
el.__cells = cells;
