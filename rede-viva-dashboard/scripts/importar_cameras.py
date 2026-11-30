#!/usr/bin/env python3
"""Cria/atualiza hosts de câmeras no Zabbix a partir dos CSVs."""
import argparse, csv, json, os, re, sys, unicodedata, urllib.request

GRUPO = "cameras-servidor"
TPL_INTELBRAS = "Camera Intelbras"
TPL_GENERICO = "ICMP Ping"            # template nativo do Zabbix
ARQUIVOS = {
    "Cameras.csv": {"nome": "Nome da câmara", "ip": "Endereço IP", "mac": "Endereço MAC",
                    "fab": "Tipo", "modelo": "Modelo", "fw": "Firmware", "status": "Status da Conexão"},
    "Cameras 2.csv": {"nome": "Camera Name", "ip": "IP Address", "mac": "MAC Address",
                      "fab": "Type", "modelo": "Model", "fw": "Firmware", "status": "Connection Status"},
}


def slug(txt):
    t = unicodedata.normalize("NFKD", txt).encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9._-]+", "-", t).strip("-").lower()


def site(nome):
    return re.split(r"\s*-\s*", nome, maxsplit=1)[0].strip().upper()


def ler_csvs(pasta):
    vistos, descartes = {}, []
    for arq, col in ARQUIVOS.items():
        with open(os.path.join(pasta, arq), encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                c = {k: (r.get(v) or "").strip() for k, v in col.items()}
                m = re.search(r"\d{1,3}(?:\.\d{1,3}){3}", c["ip"])  # alguns IPs vêm como URL rtsp://...
                c["ip"] = m.group(0) if m else ""
                if "lowres" in c["nome"].lower():
                    descartes.append((arq, c["nome"], c["ip"], "LowRes")); continue
                if not c["ip"] or c["ip"] in vistos:
                    descartes.append((arq, c["nome"], c["ip"], "IP vazio/duplicado")); continue
                vistos[c["ip"]] = c
    return list(vistos.values()), descartes


class Zabbix:
    def __init__(self, url, token):
        self.url, self.token, self.n = url, token, 0

    def call(self, method, params):
        self.n += 1
        req = urllib.request.Request(
            self.url,
            json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": self.n}).encode(),
            {"Content-Type": "application/json-rpc", "Authorization": f"Bearer {self.token}"})
        with urllib.request.urlopen(req, timeout=60) as resp:
            out = json.load(resp)
        if "error" in out:
            sys.exit(f"{method}: {out['error']}")
        return out["result"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pasta", default=os.path.dirname(os.path.abspath(__file__)))
    ap.add_argument("--url", default=os.environ.get("ZBX_URL", "http://localhost/api_jsonrpc.php"))
    ap.add_argument("--apply", action="store_true", help="grava no Zabbix (padrão: dry-run)")
    ap.add_argument("--so-intelbras", action="store_true", help="ignora outros fabricantes")
    a = ap.parse_args()

    cams, descartes = ler_csvs(a.pasta)
    if a.so_intelbras:
        cams = [c for c in cams if c["fab"].lower() == "intelbras"]
    print(f"{len(cams)} câmeras, {len(descartes)} descartadas")
    for d in descartes:
        print("  descartada:", d)

    z = Zabbix(a.url, os.environ.get("ZBX_TOKEN", ""))
    g = z.call("hostgroup.get", {"filter": {"name": [GRUPO]}})
    if g:
        grupo_id = g[0]["groupid"]
    elif a.apply:
        grupo_id = z.call("hostgroup.create", {"name": GRUPO})["groupids"][0]
    else:
        grupo_id = "(será criado)"
    tpls = {t["host"]: t["templateid"] for t in
            z.call("template.get", {"filter": {"host": [TPL_INTELBRAS, TPL_GENERICO]}})}
    for nome in (TPL_INTELBRAS, TPL_GENERICO):
        if nome not in tpls:
            print(f"AVISO: template '{nome}' não encontrado")

    existentes = {h["host"]: h["hostid"] for h in z.call("host.get", {"groupids": grupo_id} if g else {"limit": 1})} if g else {}
    criar, atualizar = 0, 0
    for c in cams:
        intelbras = c["fab"].lower() == "intelbras"
        tpl = tpls.get(TPL_INTELBRAS if intelbras else TPL_GENERICO)
        host = slug(c["nome"]) or slug(c["ip"])
        params = {
            "host": host,
            "name": c["nome"],
            "interfaces": [{"type": 1, "main": 1, "useip": 1, "ip": c["ip"], "dns": "", "port": "10050"}],
            "groups": [{"groupid": grupo_id}],
            "templates": [{"templateid": tpl}] if tpl else [],
            "tags": [{"tag": "import", "value": "cameras-csv"},
                     {"tag": "site", "value": site(c["nome"])},
                     {"tag": "fabricante", "value": c["fab"]},
                     {"tag": "modelo", "value": c["modelo"]},
                     {"tag": "csv_status", "value": c["status"]}],
            "inventory_mode": 0,
            "inventory": {"macaddress_a": c["mac"], "model": c["modelo"],
                          "software_full": c["fw"], "type": c["fab"]},
        }
        if host in existentes:
            atualizar += 1
            if a.apply:
                up = {k: v for k, v in params.items() if k not in ("interfaces", "groups")}
                up["hostid"] = existentes[host]
                z.call("host.update", up)
        else:
            criar += 1
            if a.apply:
                z.call("host.create", params)
    modo = "APLICADO" if a.apply else "DRY-RUN (nada gravado)"
    print(f"{modo}: criar={criar} atualizar={atualizar}")


if __name__ == "__main__":
    main()
