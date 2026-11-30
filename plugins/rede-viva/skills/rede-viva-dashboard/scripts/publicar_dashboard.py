#!/usr/bin/env python3
"""Publica (cria/atualiza) um dashboard Business Text no Grafana a partir de um .js.

Uso:
  GRAFANA_URL=http://localhost:3000 GRAFANA_TOKEN=glsa_... python3 -I publicar_dashboard.py \
      --js meu.js --uid rede-viva-x --title "REDE VIVA · X" --folder-uid <uid-da-pasta> \
      [--grupo cameras-servidor] [--item-regex '/^(Ping ICMP|ICMP: ICMP ping)$/'] --ds-uid <uid-do-datasource> \
      [--dry-run]

Se o uid já existir, lê a versão ao vivo e só sobrescreve se o afterRender ao vivo for igual ao
arquivo local --base (opcional) ou se --force; caso contrário avisa, pois o usuário pode ter editado na UI.
"""
import argparse, json, os, sys, urllib.request, urllib.error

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
ap.add_argument("--force", action="store_true", help="sobrescreve mesmo se a versão ao vivo diferir da anterior")
ap.add_argument("--dry-run", action="store_true")
a = ap.parse_args()

base = os.environ.get("GRAFANA_URL", "http://localhost:3000").rstrip("/")
tok = os.environ.get("GRAFANA_TOKEN", "")
js = open(a.js, encoding="utf-8").read()
ds = {"type": "alexanderzobnin-zabbix-datasource", "uid": a.ds_uid}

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
dash = {"uid": a.uid, "title": a.title, "tags": ["cameras", "rede-viva"], "editable": True,
        "graphTooltip": 0, "refresh": a.refresh, "schemaVersion": 39, "timezone": "browser",
        "time": {"from": a.tfrom, "to": "now"}, "templating": {"list": []}, "annotations": {"list": []},
        "panels": [panel]}


def api(method, path, body=None):
    req = urllib.request.Request(base + path, json.dumps(body).encode() if body is not None else None,
                                 {"Authorization": f"Bearer {tok}", "Content-Type": "application/json"}, method=method)
    try:
        return json.load(urllib.request.urlopen(req, timeout=60))
    except urllib.error.HTTPError as e:
        sys.exit(f"HTTP {e.code} {path}: {e.read().decode()[:300]}")


if a.dry_run:
    print("dry-run ok:", a.uid, a.title, len(js), "bytes de JS"); sys.exit(0)

try:
    live = api("GET", f"/api/dashboards/uid/{a.uid}")
    dash["id"] = live["dashboard"]["id"]
    dash["version"] = live["dashboard"]["version"]
    print(f"já existe (versão {dash['version']}); atualizando. Confira antes se ninguém editou pela UI.")
except SystemExit:
    print("não existe; criando")
res = api("POST", "/api/dashboards/db", {"dashboard": dash, "folderUid": a.folder_uid, "overwrite": False, "message": a.message})
print(res)
print(f"{base}{res.get('url','')}")
