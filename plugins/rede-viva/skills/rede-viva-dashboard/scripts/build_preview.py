#!/usr/bin/env python3
"""Gera o preview embutindo o .js (funciona via file://).
Uso: python3 -I build_preview.py [arquivo.js] [saida.html]
Caminhos relativos valem a partir do diretório ATUAL."""
import pathlib, re, sys

src = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "orbita.js")
out = pathlib.Path(sys.argv[2] if len(sys.argv) > 2 else "preview.html")
js = src.read_text(encoding="utf-8")
# O HTML fecha <script> sem diferenciar maiúsculas; "<!--" também altera o parsing de <script>.
if re.search(r"</script|<!--", js, re.I):
    sys.exit(f"{src}: contém '</script' ou '<!--', que quebraria o HTML do preview; recusado")
html = r'''<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><title>Preview · REDE VIVA · CÂMERAS</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  body{margin:0;background:#04070d;color:#cfe;font:14px system-ui,sans-serif}
  .bar{display:flex;gap:10px;align-items:center;padding:8px 12px;background:#0a1626;border-bottom:1px solid #1e3350;flex-wrap:wrap}
  select,button{background:#10223a;color:#e6eef8;border:1px solid #2a4466;border-radius:6px;padding:6px 10px;font:inherit;cursor:pointer}
  #info{margin-left:auto;color:#8ea0b8;font-size:12px}
  #panel{width:100%;height:calc(100vh - 52px)}
</style></head><body>
<div class="bar">
  <label>Cenário <select id="sc"><option value="12">12 câmeras</option><option value="40">40 câmeras</option><option value="150" selected>150 câmeras</option><option value="300">300 câmeras</option></select></label>
  <button id="flip">Trocar estado de 1 câmera</button>
  <button id="same">Refresh sem mudança</button>
  <button id="auto">Auto-refresh 5s: off</button>
  <span id="info"></span>
</div>
<div id="panel"></div>
<script type="text/plain" id="code">__CODE__</script>
<script>
(function(){
  const code = document.getElementById('code').textContent;
  const run = new Function('context', code);
  const panel = document.getElementById('panel');
  const el = document.createElement('div'); panel.appendChild(el);
  let cams = [];
  function rnd(seed){ let s=seed; return ()=> (s = (s*16807)%2147483647)/2147483647; }
  function build(n){
    const r = rnd(42 + n);
    const nSites = n<=12?4 : n<=40?9 : 29;
    const sig = ['SP1','SP2','RJ1','RJ2','MG1','MG2','BA1','PR1','RS1','SC1','MATRIZ','FILIAL A','FILIAL B','FILIAL C'];
    const sites = Array.from({length:nSites},(_,i)=> sig[i] || ('SIT'+String(i).padStart(2,'0')));
    const out = [];
    for(let i=0;i<n;i++){
      const site = sites[Math.floor(r()*nSites)];
      const p = r();
      out.push({name:`${site} - CAMERA ${String(i+1).padStart(3,'0')}`, st: p<0.10?'down': p<0.14?'nd':'up', off: 1+Math.floor(r()*400)});
    }
    if(n>=40) out.push({name:'Arquivo Geap', st:'up'});   // sem hífen -> OUTRAS
    return out;
  }
  function frame(c){
    const t = Date.now(), old = t - 20*60*1000;
    const vals = c.st==='down'?[1,0,0]:[1,1,1];
    const times = c.st==='down'?[t-c.off*60000-30000,t-c.off*60000,t]:[t-120000,t-60000,t];
    if(c.st==='nd') return {name:c.name+': ICMP ping', fields:[{type:'time',values:times.map(x=>x-20*60*1000)},{type:'number',name:'Value',values:[1,1,1],state:{displayName:c.name+': ICMP ping'},config:{}}]};
    return {name:c.name+': ICMP ping', fields:[{type:'time',values:times},{type:'number',name:'Value',values:vals,state:{displayName:c.name+': ICMP ping'},config:{}}]};
  }
  function render(){
    const errs=[];
    try{ run({element: el, panelData:{series: cams.map(frame)}}); }catch(e){ errs.push(e.message); console.error(e); }
    const n = el.querySelectorAll('animateMotion').length;
    document.getElementById('info').textContent =
      `${cams.length} câmeras · execuções ${el.__runs||0} · redesenhos ${el.__draws||0} · animateMotion ${n}` + (errs.length?` · ERRO: ${errs[0]}`:'');
  }
  function load(){ el.__sig=null; el.__runs=0; el.__draws=0; cams = build(+document.getElementById('sc').value); render(); }
  document.getElementById('sc').onchange = load;
  document.getElementById('flip').onclick = ()=>{ const c=cams[Math.floor(Math.random()*cams.length)]; c.st = c.st==='up'?'down':'up'; c.off = 1; render(); };
  document.getElementById('same').onclick = render;
  let timer=null; const ab=document.getElementById('auto');
  ab.onclick=()=>{ if(timer){clearInterval(timer);timer=null;ab.textContent='Auto-refresh 5s: off';} else {timer=setInterval(render,5000);ab.textContent='Auto-refresh 5s: on';} };
  load();
})();
</script></body></html>'''
out.write_text(html.replace("__CODE__", js), encoding="utf-8")
print(out, "gerado")
