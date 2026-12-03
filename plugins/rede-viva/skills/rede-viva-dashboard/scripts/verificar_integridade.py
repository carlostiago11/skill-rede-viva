#!/usr/bin/env python3
"""Verifica a integridade e faz uma análise estática básica dos scripts da skill.

Uso (sempre com -I, para não importar módulos plantados ao lado do script):
  python3 -I verificar_integridade.py                 # confere contra SHA256SUMS
  python3 -I verificar_integridade.py --gerar         # regrava SHA256SUMS (após revisar mudanças!)
  python3 -I verificar_integridade.py --dir /outra/skill

Verifica:
  1. SHA-256 de scripts/*.py, assets/templates/*.js e assets/*.yaml contra SHA256SUMS
     (arquivo alterado, ausente ou novo/não listado => falha).
  2. Análise estática (AST) dos .py: imports fora da lista permitida e chamadas perigosas
     (eval, exec, compile, os.system, subprocess, pickle, __import__ ...).
  3. Nos .js: padrões de execução dinâmica/rede (eval, new Function, fetch, XMLHttpRequest,
     WebSocket, document.write, innerHTML com conteúdo diferente de '').

Código de saída: 0 = tudo ok; 1 = alguma verificação falhou. Só usa a biblioteca padrão.
Limite: detecta alterações e padrões conhecidos; NÃO prova que o código é seguro.
"""
import argparse, ast, hashlib, pathlib, re, sys

PERMITIDOS = {"argparse", "csv", "datetime", "json", "os", "pathlib", "re", "sys",
              "unicodedata", "urllib", "hashlib", "ast", "ipaddress", "tempfile", "shutil"}
CHAMADAS_PERIGOSAS = {"eval", "exec", "compile", "__import__", "system", "popen", "Popen",
                      "run", "call", "check_output", "loads", "load"}   # loads/load: só pickle/marshal/yaml
MODULOS_PERIGOSOS = {"subprocess", "pickle", "marshal", "socket", "ctypes", "base64",
                     "importlib", "http", "requests", "ftplib", "telnetlib", "paramiko"}
PADROES_JS = [
    (r"\beval\s*\(", "eval()"), (r"new\s+Function\s*\(", "new Function()"),
    (r"\bfetch\s*\(", "fetch()"), (r"XMLHttpRequest", "XMLHttpRequest"),
    (r"\bWebSocket\b", "WebSocket"), (r"document\.write", "document.write"),
    (r"\bimportScripts\b|import\s*\(", "import dinâmico"),
    (r"localStorage|sessionStorage|document\.cookie", "acesso a storage/cookie"),
    (r"insertAdjacentHTML|outerHTML\s*=", "injeção de HTML"),
    (r"innerHTML\s*=(?!\s*(['\"])\1)", "innerHTML com conteúdo não vazio"),
]


def sha256(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def arquivos(raiz):
    pats = ["scripts/*.py", "assets/templates/*.js", "assets/*.yaml"]
    return sorted({p for pat in pats for p in raiz.glob(pat) if p.is_file()})


def estatico_py(p):
    ach = []
    try:
        tree = ast.parse(p.read_text(encoding="utf-8"), filename=str(p))
    except SyntaxError as e:
        return [f"erro de sintaxe: {e}"]
    for n in ast.walk(tree):
        mods = []
        if isinstance(n, ast.Import):
            mods = [a.name.split(".")[0] for a in n.names]
        elif isinstance(n, ast.ImportFrom) and n.module:
            mods = [n.module.split(".")[0]]
        for m in mods:
            if m in MODULOS_PERIGOSOS:
                ach.append(f"linha {n.lineno}: import perigoso '{m}'")
            elif m not in PERMITIDOS:
                ach.append(f"linha {n.lineno}: import fora da lista permitida '{m}'")
        if isinstance(n, ast.Call):
            f = n.func
            nome = f.id if isinstance(f, ast.Name) else f.attr if isinstance(f, ast.Attribute) else ""
            dono = f.value.id if isinstance(f, ast.Attribute) and isinstance(f.value, ast.Name) else ""
            if nome in {"eval", "exec", "compile", "__import__", "system", "popen", "Popen"}:
                ach.append(f"linha {n.lineno}: chamada perigosa '{nome}()'")
            elif nome in {"loads", "load"} and dono in {"pickle", "marshal", "yaml"}:
                ach.append(f"linha {n.lineno}: desserialização insegura '{dono}.{nome}()'")
    return ach


def estatico_js(p):
    ach = []
    for i, linha in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
        if linha.lstrip().startswith("//"):
            continue
        for rx, desc in PADROES_JS:
            if re.search(rx, linha):
                ach.append(f"linha {i}: {desc}")
    return ach


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--dir", default=str(pathlib.Path(__file__).resolve().parent.parent),
                    help="pasta raiz da skill (padrão: pasta acima de scripts/)")
    ap.add_argument("--gerar", action="store_true", help="regrava SHA256SUMS com o estado atual")
    a = ap.parse_args()
    raiz = pathlib.Path(a.dir).resolve()
    lista = arquivos(raiz)
    if not lista:
        sys.exit(f"nenhum arquivo encontrado em {raiz}")
    soma = raiz / "SHA256SUMS"
    falhas = 0

    if a.gerar:
        soma.write_text("".join(f"{sha256(p)}  {p.relative_to(raiz).as_posix()}\n" for p in lista), encoding="utf-8")
        print(f"SHA256SUMS gravado com {len(lista)} arquivos em {soma}")
    else:
        if not soma.exists():
            sys.exit(f"{soma} não existe; rode com --gerar após revisar o código")
        esperado = {}
        for ln in soma.read_text(encoding="utf-8").splitlines():
            if ln.strip():
                h, _, rel = ln.partition("  ")
                esperado[rel.strip()] = h.strip()
        atuais = {p.relative_to(raiz).as_posix(): p for p in lista}
        for rel, h in sorted(esperado.items()):
            if rel not in atuais:
                print(f"AUSENTE    {rel}"); falhas += 1
            elif sha256(atuais[rel]) != h:
                print(f"ALTERADO   {rel}"); falhas += 1
            else:
                print(f"ok         {rel}")
        for rel in sorted(set(atuais) - set(esperado)):
            print(f"NÃO LISTADO {rel}"); falhas += 1

    print("\n-- análise estática --")
    for p in lista:
        rel = p.relative_to(raiz).as_posix()
        ach = estatico_py(p) if p.suffix == ".py" else estatico_js(p) if p.suffix == ".js" else []
        if ach:
            for x in ach:
                print(f"ATENÇÃO    {rel}: {x}")
            falhas += len(ach)
        elif p.suffix in (".py", ".js"):
            print(f"limpo      {rel}")

    print("\nRESULTADO:", "FALHOU" if falhas else "OK", f"({falhas} problema(s))" if falhas else "")
    sys.exit(1 if falhas else 0)


if __name__ == "__main__":
    main()
