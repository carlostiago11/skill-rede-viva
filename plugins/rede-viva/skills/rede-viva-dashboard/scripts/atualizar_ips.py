#!/usr/bin/env python3
"""Atualiza o mapa nome -> IP dentro de orbita.js, lendo o Zabbix.

Uso:  ZBX_URL=http://localhost:8090/api_jsonrpc.php ZBX_TOKEN=... python3 -I atualizar_ips.py [arquivo.js]
Depois de rodar, cole o .js atualizado no painel (ou peça para republicar o dashboard).

Segurança: o token só é enviado a https:// ou http://localhost (outro http exige PERMITIR_HTTP=1);
redirecionamentos HTTP são recusados (não reenvia o token a outro host); a gravação é atômica
e deixa um backup <arquivo>.bak.
"""
import datetime, json, os, re, shutil, sys, tempfile, urllib.error, urllib.parse, urllib.request

GRUPO = "cameras-servidor"
arq = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "orbita.js")
url = os.environ.get("ZBX_URL", "http://localhost:8090/api_jsonrpc.php")
tok = os.environ.get("ZBX_TOKEN", "")


class _SemRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


_OPENER = urllib.request.build_opener(_SemRedirect)


def url_segura(u):
    p = urllib.parse.urlsplit(u)
    if p.scheme == "https" or (p.scheme == "http" and (p.hostname in ("localhost", "127.0.0.1", "::1")
                                                      or os.environ.get("PERMITIR_HTTP") == "1")):
        return u
    sys.exit(f"URL recusada ({p.scheme}://{p.hostname}): use https://, http://localhost ou defina PERMITIR_HTTP=1")


def call(method, params):
    req = urllib.request.Request(url, json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": 1}).encode(),
                                 {"Content-Type": "application/json-rpc", "Authorization": f"Bearer {tok}"})
    try:
        with _OPENER.open(req, timeout=60) as resp:
            out = json.load(resp)
    except urllib.error.HTTPError as e:
        sys.exit(f"{method}: HTTP {e.code}" + (" (redirecionamentos são recusados)" if 300 <= e.code < 400 else ""))
    except urllib.error.URLError as e:
        sys.exit(f"{method}: falha de rede: {e.reason}")
    if "error" in out:
        sys.exit(f"{method}: {out['error']}")
    return out["result"]


if not tok:
    sys.exit("defina ZBX_TOKEN")
url_segura(url)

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
bloco += "".join("    %s: %s,\n" % (json.dumps(k, ensure_ascii=True), json.dumps(v, ensure_ascii=True)) for k, v in sorted(ips.items()))
bloco += "    // <IPS-FIM>"
novo, n = re.subn(r"    // <IPS-INICIO>.*?// <IPS-FIM>", lambda m: bloco, src, flags=re.S)
if n != 1:
    sys.exit("marcadores <IPS-INICIO>/<IPS-FIM> não encontrados no .js")

shutil.copy2(arq, arq + ".bak")
fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(arq)), suffix=".tmp")
try:
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        f.write(novo)
    shutil.copymode(arq, tmp)
    os.replace(tmp, arq)           # atômico: nunca deixa o .js truncado
except BaseException:
    if os.path.exists(tmp):
        os.unlink(tmp)
    raise
print(f"{len(ips)} IPs gravados em {arq} (backup: {arq}.bak)")
