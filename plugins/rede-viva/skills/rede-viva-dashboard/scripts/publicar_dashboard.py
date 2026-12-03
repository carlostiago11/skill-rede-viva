#!/usr/bin/env python3
"""Publica (cria/atualiza) um dashboard Business Text no Grafana a partir de um .js.

Uso:
  GRAFANA_URL=http://localhost:3000 GRAFANA_TOKEN=glsa_... python3 -I publicar_dashboard.py \
      --js meu.js --uid rede-viva-x --title "REDE VIVA · X" --folder-uid <uid-da-pasta> \
      [--grupo cameras-servidor] [--item-regex '/^(Ping ICMP|ICMP: ICMP ping)$/'] --ds-uid <uid-do-datasource> \
      [--base ultimo-publicado.js | --force] [--dry-run]

Se o uid JÁ EXISTE, o script lê a versão ao vivo e:
  * com --base <arquivo>: só segue se o afterRender ao vivo for IGUAL ao arquivo (nada foi editado pela UI);
  * com --force: sobrescreve mesmo assim;
  * sem nenhum dos dois: aborta (para não apagar edições feitas pela UI).
Também aborta (sem --force) se o dashboard ao vivo tiver mais de um painel.

Segurança: o token só vai a https:// ou http://localhost (outro http exige PERMITIR_HTTP=1);
redirecionamentos são recusados. O JS publicado roda no navegador de quem abrir o dashboard:
imprime o SHA-256 do .js e recomenda rodar verificar_integridade.py antes.
"""
import argparse, hashlib, json, os, sys, urllib.error, urllib.parse, urllib.request

ap = argparse.ArgumentParser()
ap.add_argument("--js", required=True)
ap.add_argument("--uid", required=True)
ap.add_argument("--title", required=True)
ap.add_argument("--folder-uid", required=True)
ap.add_argument("--grupo", default="cameras-servidor")
ap.add_argument("--item-regex", default="/^(Ping ICMP|ICMP: ICMP ping|ICMP ping)$/")
ap.add_argument("--ds-uid", required=True, help="uid do datasource Zabbix (GET /api/datasources)")
ap.add_argument("--refresh", default="30s")
ap.add_argument("--tags", default="rede-viva", help="tags separadas por vírgula")
ap.add_argument("--height", type=int, default=20, help="altura do painel em linhas da grade (active-directory.js: 26)")
ap.add_argument("--from", dest="tfrom", default="now-6h")
ap.add_argument("--message", default="publicado pela skill rede-viva-dashboard")
ap.add_argument("--base", help="último .js publicado; só sobrescreve se o afterRender ao vivo for igual a ele")
ap.add_argument("--force", action="store_true", help="sobrescreve mesmo se a versão ao vivo diferir (ou não houver --base)")
ap.add_argument("--dry-run", action="store_true")
a = ap.parse_args()

base = os.environ.get("GRAFANA_URL", "http://localhost:3000").rstrip("/")
tok = os.environ.get("GRAFANA_TOKEN", "")
js = open(a.js, encoding="utf-8").read()
ds = {"type": "alexanderzobnin-zabbix-datasource", "uid": a.ds_uid}


class _SemRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kw):
        return None


_OPENER = urllib.request.build_opener(_SemRedirect)


def url_segura(u):
    p = urllib.parse.urlsplit(u)
    if p.scheme == "https" or (p.scheme == "http" and (p.hostname in ("localhost", "127.0.0.1", "::1")
                                                      or os.environ.get("PERMITIR_HTTP") == "1")):
        return u
    sys.exit(f"URL recusada ({p.scheme}://{p.hostname}): use https://, http://localhost ou defina PERMITIR_HTTP=1")


panel = {
    "datasource": ds, "gridPos": {"h": a.height, "w": 24, "x": 0, "y": 0}, "id": 1,
    "options": {"afterRender": js, "content": "", "contentPartials": [], "defaultContent": "",
                "externalStyles": [], "helpers": "", "renderMode": "allRows", "styles": ""},
    "targets": [{
        "application": {"filter": ""}, "countTriggersBy": "", "datasource": ds, "evaltype": "0", "functions": [],
        "group": {"filter": a.grupo}, "host": {"filter": "/.*/"}, "item": {"filter": a.item_regex},
        "itemTag": {"filter": ""}, "macro": {"filter": ""},
        "options": {"count": False, "disableDataAlignment": False, "showDisabledItems": False,
                    "skipEmptyValues": False, "useTrends": "false", "useZabbixValueMapping": False},
        "proxy": {"filter": ""}, "queryType": "0", "refId": "A", "resultFormat": "time_series", "schema": 12}],
    "title": "", "transparent": True, "type": "marcusolsson-dynamictext-panel"}
dash = {"uid": a.uid, "title": a.title, "tags": [t.strip() for t in a.tags.split(",") if t.strip()], "editable": True,
        "graphTooltip": 0, "refresh": a.refresh, "schemaVersion": 39, "timezone": "browser",
        "time": {"from": a.tfrom, "to": "now"}, "templating": {"list": []}, "annotations": {"list": []},
        "panels": [panel]}


def api(method, path, body=None, ok404=False):
    req = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None,
                                 {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}, method=method)
    try:
        with _OPENER.open(req, timeout=60) as resp:
            return json.load(resp)
    except urllib.error.HTTPError as e:
        if e.code == 404 and ok404:
            return None
        extra = " (redirecionamentos são recusados)" if 300 <= e.code < 400 else ""
        sys.exit(f"HTTP {e.code} {path}{extra}: {e.read().decode(errors='replace')[:300]}")
    except urllib.error.URLError as e:
        sys.exit(f"falha de rede em {path}: {e.reason}")


print(f"SHA-256 do JS: {hashlib.sha256(js.encode('utf-8')).hexdigest()}  ({len(js)} caracteres)")
if a.dry_run:
    print("dry-run ok:", a.uid, a.title); sys.exit(0)

if not tok:
    sys.exit("defina GRAFANA_TOKEN")
url_segura(base)

live = api("GET", f"/api/dashboards/uid/{a.uid}", ok404=True)
if live is None:
    print("não existe; criando")
else:
    d = live["dashboard"]
    paineis = d.get("panels", [])
    ao_vivo = paineis[0].get("options", {}).get("afterRender", "") if paineis else ""
    if not a.force:
        if len(paineis) != 1:
            sys.exit(f"o dashboard ao vivo tem {len(paineis)} painéis; esta publicação os substituiria por 1. Use --force se for intencional.")
        if not a.base:
            sys.exit("o uid já existe: informe --base <último .js publicado> (só segue se nada foi editado pela UI) ou --force")
        if ao_vivo != open(a.base, encoding="utf-8").read():
            sys.exit("o afterRender ao vivo DIFERE de --base: alguém editou pela UI. Mescle as mudanças ou use --force.")
    dash["id"], dash["version"] = d["id"], d["version"]
    print(f"já existe (versão {dash['version']}); atualizando" + (" (--force)" if a.force else " (conferido contra --base)"))
res = api("POST", "/api/dashboards/db", {"dashboard": dash, "folderUid": a.folder_uid, "overwrite": False, "message": a.message})
print(res)
print(f"{base}{res.get('url','')}")
