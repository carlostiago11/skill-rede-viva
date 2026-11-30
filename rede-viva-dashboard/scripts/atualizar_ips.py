#!/usr/bin/env python3
"""Atualiza o mapa nome -> IP dentro de orbita.js, lendo o Zabbix.

Uso:  ZBX_URL=http://localhost:8090/api_jsonrpc.php ZBX_TOKEN=... python3 -I atualizar_ips.py [arquivo.js]
Depois de rodar, cole o .js atualizado no painel (ou peça para republicar o dashboard).
"""
import datetime, json, os, re, sys, urllib.request

GRUPO = "cameras-servidor"
arq = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "orbita.js")
url = os.environ.get("ZBX_URL", "http://localhost:8090/api_jsonrpc.php")
tok = os.environ.get("ZBX_TOKEN", "")


def call(method, params):
    req = urllib.request.Request(url, json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": 1}).encode(),
                                 {"Content-Type": "application/json-rpc", "Authorization": f"Bearer {tok}"})
    out = json.load(urllib.request.urlopen(req, timeout=60))
    if "error" in out:
        sys.exit(f"{method}: {out['error']}")
    return out["result"]


g = call("hostgroup.get", {"filter": {"name": [GRUPO]}})
if not g:
    sys.exit(f"grupo {GRUPO} não encontrado")
hosts = call("host.get", {"groupids": g[0]["groupid"], "output": ["name"], "selectInterfaces": ["ip", "main"], "filter": {"status": 0}})
ips = {}
for h in hosts:
    ifs = sorted(h["interfaces"], key=lambda i: i["main"], reverse=True)
    if ifs and ifs[0]["ip"]:
        ips[h["name"].strip().lower()] = ifs[0]["ip"]

src = open(arq, encoding="utf-8").read()
bloco = "    // <IPS-INICIO> gerado por atualizar_ips.py em %s (%d hosts)\n" % (datetime.datetime.now().strftime("%d/%m/%Y %H:%M"), len(ips))
bloco += "".join("    %s: %s,\n" % (json.dumps(k, ensure_ascii=False), json.dumps(v)) for k, v in sorted(ips.items()))
bloco += "    // <IPS-FIM>"
novo, n = re.subn(r"    // <IPS-INICIO>.*?// <IPS-FIM>", lambda m: bloco, src, flags=re.S)
if n != 1:
    sys.exit("marcadores <IPS-INICIO>/<IPS-FIM> não encontrados no .js")
open(arq, "w", encoding="utf-8").write(novo)
print(f"{len(ips)} IPs gravados em {arq}")
