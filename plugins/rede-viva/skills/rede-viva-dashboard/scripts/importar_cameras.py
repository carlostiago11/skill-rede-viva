#!/usr/bin/env python3
"""Cria/atualiza hosts de câmeras no Zabbix a partir dos CSVs.

Padrão: dry-run (só lê). Com --apply grava. Segurança:
  * aborta o --apply se algum template necessário não existir (evita desvincular templates);
  * em hosts existentes MESCLA templates e tags (mantém os adicionados manualmente);
  * o IP é extraído com urlsplit (não lê a senha de rtsp://usuario:senha@ip) e validado;
  * nomes que geram o mesmo host técnico recebem o IP como sufixo; hosts de mesmo nome em
    OUTRO grupo são tratados como conflito e pulados;
  * um erro em um host não interrompe os demais: o resumo lista as falhas (saída 1);
  * token só vai a https:// ou http://localhost (outro http exige PERMITIR_HTTP=1) e
    redirecionamentos são recusados.
"""
import argparse, csv, ipaddress, json, os, re, sys, unicodedata
import urllib.error, urllib.parse, urllib.request

GRUPO = "cameras-servidor"
TPL_INTELBRAS = "Camera Intelbras"
TPL_GENERICO = "ICMP Ping"            # template nativo do Zabbix
TAGS_GERENCIADAS = {"import", "site", "fabricante", "modelo", "csv_status"}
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


def extrair_ip(campo):
    """IP do campo; se for URL (rtsp://user:senha@ip:porta/...) usa só o host, nunca a senha."""
    campo = campo.strip()
    cand = None
    if "://" in campo:
        try:
            cand = urllib.parse.urlsplit(campo).hostname
        except ValueError:
            cand = None
    else:
        m = re.fullmatch(r"(\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?", campo)
        cand = m.group(1) if m else None
    try:
        return str(ipaddress.IPv4Address(cand)) if cand else ""
    except ValueError:
        return ""


def ler_csvs(pasta):
    vistos, descartes = {}, []
    for arq, col in ARQUIVOS.items():
        with open(os.path.join(pasta, arq), encoding="utf-8-sig", newline="") as f:
            for r in csv.DictReader(f):
                c = {k: (r.get(v) or "").strip() for k, v in col.items()}
                c["ip"] = extrair_ip(c["ip"])           # alguns IPs vêm como URL rtsp://...
                if "lowres" in c["nome"].lower():
                    descartes.append((arq, c["nome"], c["ip"], "LowRes")); continue
                if not c["ip"] or c["ip"] in vistos:
                    descartes.append((arq, c["nome"], c["ip"], "IP inválido/vazio/duplicado")); continue
                vistos[c["ip"]] = c
    return list(vistos.values()), descartes


def nomes_tecnicos(cams):
    """host técnico por câmera; colisões de slug ganham o IP como sufixo."""
    base = [slug(c["nome"]) or slug(c["ip"]) for c in cams]
    cont = {}
    for b in base:
        cont[b] = cont.get(b, 0) + 1
    out = []
    for b, c in zip(base, cams):
        out.append(f"{b}-{slug(c['ip'])}" if cont[b] > 1 else b)
    return out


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


class ErroZabbix(Exception):
    pass


class Zabbix:
    def __init__(self, url, token):
        self.url, self.token, self.n = url, token, 0

    def call(self, method, params):
        self.n += 1
        req = urllib.request.Request(
            self.url,
            json.dumps({"jsonrpc": "2.0", "method": method, "params": params, "id": self.n}).encode(),
            {"Content-Type": "application/json-rpc", "Authorization": f"Bearer {self.token}"})
        try:
            with _OPENER.open(req, timeout=60) as resp:
                out = json.load(resp)
        except urllib.error.HTTPError as e:
            raise ErroZabbix(f"{method}: HTTP {e.code}" + (" (redirecionamentos são recusados)" if 300 <= e.code < 400 else ""))
        except urllib.error.URLError as e:
            raise ErroZabbix(f"{method}: falha de rede: {e.reason}")
        if "error" in out:
            raise ErroZabbix(f"{method}: {out['error']}")
        return out["result"]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pasta", default=os.getcwd(), help="pasta com os CSVs (padrão: diretório atual; mantenha fora do repositório)")
    ap.add_argument("--url", default=os.environ.get("ZBX_URL", "http://localhost/api_jsonrpc.php"))
    ap.add_argument("--apply", action="store_true", help="grava no Zabbix (padrão: dry-run)")
    ap.add_argument("--so-intelbras", action="store_true", help="ignora outros fabricantes")
    a = ap.parse_args()

    token = os.environ.get("ZBX_TOKEN", "")
    if not token:
        sys.exit("defina ZBX_TOKEN")
    url_segura(a.url)

    cams, descartes = ler_csvs(a.pasta)
    if a.so_intelbras:
        cams = [c for c in cams if c["fab"].lower() == "intelbras"]
    print(f"{len(cams)} câmeras, {len(descartes)} descartadas")
    for d in descartes:
        print("  descartada:", d)
    hosts_tec = nomes_tecnicos(cams)
    if len(set(hosts_tec)) != len(hosts_tec):
        sys.exit("nomes técnicos ainda duplicados após o sufixo de IP; revise os CSVs")

    z = Zabbix(a.url, token)
    try:
        g = z.call("hostgroup.get", {"filter": {"name": [GRUPO]}})
        tpls = {t["host"]: t["templateid"] for t in
                z.call("template.get", {"filter": {"host": [TPL_INTELBRAS, TPL_GENERICO]}})}
        faltando = [n for n in (TPL_INTELBRAS, TPL_GENERICO) if n not in tpls]
        for nome in faltando:
            print(f"AVISO: template '{nome}' não encontrado")
        if faltando and a.apply:
            sys.exit("--apply abortado: importe os templates antes (evita desvincular templates dos hosts existentes)")

        if g:
            grupo_id = g[0]["groupid"]
        elif a.apply:
            grupo_id = z.call("hostgroup.create", {"name": GRUPO})["groupids"][0]
        else:
            grupo_id = "(será criado)"

        # procura os nomes técnicos em QUALQUER grupo, para detectar conflitos
        existentes = {}
        for i in range(0, len(hosts_tec), 200):
            for h in z.call("host.get", {"filter": {"host": hosts_tec[i:i + 200]},
                                         "output": ["hostid", "host"], "selectTags": "extend",
                                         "selectParentTemplates": ["templateid"], "selectHostGroups": ["groupid"]}):
                existentes[h["host"]] = h
    except ErroZabbix as e:
        sys.exit(str(e))

    criar = atualizar = 0
    erros = []
    for c, host in zip(cams, hosts_tec):
        intelbras = c["fab"].lower() == "intelbras"
        tpl = tpls.get(TPL_INTELBRAS if intelbras else TPL_GENERICO)
        tags = [{"tag": "import", "value": "cameras-csv"}, {"tag": "site", "value": site(c["nome"])},
                {"tag": "fabricante", "value": c["fab"]}, {"tag": "modelo", "value": c["modelo"]},
                {"tag": "csv_status", "value": c["status"]}]
        inventory = {"macaddress_a": c["mac"], "model": c["modelo"], "software_full": c["fw"], "type": c["fab"]}
        ex = existentes.get(host)
        try:
            if ex is None:
                criar += 1
                if a.apply:
                    z.call("host.create", {
                        "host": host, "name": c["nome"],
                        "interfaces": [{"type": 1, "main": 1, "useip": 1, "ip": c["ip"], "dns": "", "port": "10050"}],
                        "groups": [{"groupid": grupo_id}],
                        "templates": [{"templateid": tpl}] if tpl else [],
                        "tags": tags, "inventory_mode": 0, "inventory": inventory})
            elif grupo_id not in [x["groupid"] for x in ex.get("hostgroups", [])]:
                erros.append((host, f"conflito: já existe em outro grupo (hostid {ex['hostid']}); pulado"))
            else:
                atualizar += 1
                if a.apply:
                    # host.update SUBSTITUI templates e tags: manda a união com o que já existe
                    tids = {t["templateid"] for t in ex.get("parentTemplates", [])} | ({tpl} if tpl else set())
                    manuais = [t for t in ex.get("tags", []) if t["tag"] not in TAGS_GERENCIADAS]
                    z.call("host.update", {"hostid": ex["hostid"], "name": c["nome"],
                                           "templates": [{"templateid": t} for t in sorted(tids)],
                                           "tags": manuais + tags, "inventory_mode": 0, "inventory": inventory})
        except ErroZabbix as e:
            erros.append((host, str(e)))
    modo = "APLICADO" if a.apply else "DRY-RUN (nada gravado)"
    print(f"{modo}: criar={criar} atualizar={atualizar} falhas={len(erros)}")
    for h, msg in erros:
        print(f"  FALHA {h}: {msg}")
    sys.exit(1 if erros else 0)


if __name__ == "__main__":
    main()
