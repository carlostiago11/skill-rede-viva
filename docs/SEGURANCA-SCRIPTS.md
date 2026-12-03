# Documento de Segurança — Scripts da skill `rede-viva-dashboard`

| | |
|---|---|
| **Data da inspeção / correções** | 03/12/2026 |
| **Escopo** | `plugins/rede-viva/skills/rede-viva-dashboard/scripts/*.py` (5 arquivos, incluindo o novo verificador) e, como contexto, os templates `assets/templates/*.js` que os scripts publicam |
| **Versões analisadas** | Repositório `skill-rede-viva` v1.2.0 (HEAD `90577c0`). As correções foram aplicadas na **v1.3.0** (ver §1.1) |
| **Método** | Leitura integral do código + testes dinâmicos em ambiente isolado, com cópias dos scripts, servidores HTTP *mock* locais e CSVs sintéticos. **Nenhum Zabbix ou Grafana real foi acessado.** |
| **Fora de escopo** | Segurança do próprio Zabbix/Grafana/plugin Business Text, permissões do token, conteúdo do `template_camera_intelbras.yaml` (apenas verificado que a senha é macro `SECRET_TEXT`) |

---

## 1. Resumo executivo

Os scripts são pequenos (≈ 320 linhas), usam **só a biblioteca padrão**, **não executam comandos de shell**, não usam `eval`/`exec`/`pickle` e recebem tokens por **variável de ambiente** (não por argumento de linha de comando). Não encontrei execução remota de código nem vazamento de credenciais embutidas **no repositório**.

Os riscos reais estão em outro lugar: **integridade dos dados** (o importador e o publicador podem sobrescrever configuração existente) e **confiança no JS publicado** (ele roda no navegador de quem abre o dashboard).

| Severidade | Qtde | Itens |
|---|---|---|
| **Alta** | 1 | V-01 |
| **Média** | 5 | V-02, V-03, V-04, V-05, V-06 |
| **Baixa** | 5 | V-07 a V-11 |
| **Informativa** | 2 | V-12, V-13 |

**Prioridades de correção:** V-02 (`--force` inexistente, sobrescreve edições da UI) → V-03 (importador desvincula templates) → V-04 (IP errado com credencial em URL) → V-05 (token vazando em redirect). **Todas foram corrigidas na v1.3.0** (§1.1).

### 1.1 Status das correções (v1.3.0)

| ID | Correção aplicada | Verificação |
|---|---|---|
| V-01 | Não é um defeito de código (é do desenho do plugin). Mitigado: `publicar_dashboard.py` imprime o SHA-256 do `.js`; `verificar_integridade.py` + `SHA256SUMS` detectam alteração; `SKILL.md` manda rodá-lo antes de publicar | Teste de adulteração |
| V-02 | `--base <último .js>` e `--force` implementados; uid existente sem um dos dois **aborta**; aborta se o `afterRender` ao vivo diferir de `--base` ou se houver mais de 1 painel | 6 casos contra Grafana *mock* |
| V-03 | `--apply` aborta se faltar template; `host.update` **mescla** templates (união) e preserva tags manuais | *Mock*: update enviou `{777, 10}` e manteve a tag manual |
| V-04 | IP extraído com `urlsplit(...).hostname` (nunca da senha) e validado com `ipaddress`; `999.999.999.999` é descartado | `rtsp://admin:S3nha.1.2.3.4@10.1.1.5/…` → `10.1.1.5` |
| V-05 | Redirecionamentos recusados; token só para `https://` ou `http://localhost` (`PERMITIR_HTTP=1` libera HTTP em rede confiável); token vazio recusado | 302 para outro host: segundo servidor **não** recebeu o token |
| V-06 | `re.search(r"</script\|<!--", re.I)` + `sys.exit` (sem `assert`) | `</SCRIPT` recusado, inclusive com `python -O` |
| V-07 | Caminhos relativos ao diretório atual; saída padrão no diretório atual | Teste de execução |
| V-08 | Só `404` significa "não existe"; 401/403/5xx abortam com a mensagem real | 401 não vira "criando" |
| V-09 | Colisão de slug desambiguada com sufixo de IP; host em outro grupo = conflito; falhas por host não interrompem o lote (resumo + saída 1) | *Mock* |
| V-10 | Valores internos não existem no repositório (já anonimizado); `--ds-uid` obrigatório. A cópia **local** instalada deve ser regenerada a partir do repositório | Varredura do repositório e do histórico git |
| V-11 | `--tags` volta a ser respeitado | *Mock* |
| V-12 | Escrita atômica (`os.replace`) com backup `.bak`; `ensure_ascii=True` | Teste de execução |
| V-13 | `ZBX_TOKEN`/`GRAFANA_TOKEN` vazio aborta antes da rede | Teste de execução |

Cada achado marca **Confirmado** (reproduzido em teste) ou **Por leitura** (derivado do código/documentação da API, não executado contra um serviço real).

---

## 2. Inventário dos scripts

| Script | Linhas | Função | Rede | Escreve em disco | Credenciais |
|---|---|---|---|---|---|
| `atualizar_ips.py` | 42 | Lê hosts do Zabbix e reescreve o bloco `<IPS-INICIO>…<IPS-FIM>` de um `.js` | Zabbix JSON-RPC (`ZBX_URL`) | Sobrescreve o `.js` informado | `ZBX_TOKEN` (env) |
| `importar_cameras.py` | 123 | Lê `Cameras.csv` / `Cameras 2.csv` e cria/atualiza hosts no Zabbix | Zabbix JSON-RPC (`--url`/`ZBX_URL`) | Não (só lê CSVs) | `ZBX_TOKEN` (env) |
| `publicar_dashboard.py` | 76 | Monta o JSON do dashboard (painel Business Text) e publica no Grafana | Grafana HTTP API (`GRAFANA_URL`) | Não (só lê o `.js`) | `GRAFANA_TOKEN` (env) |
| `build_preview.py` | 76 | Gera `preview.html` embutindo o `.js` para teste offline | Nenhuma | Grava HTML (pasta do script por padrão) | Nenhuma |
| `verificar_integridade.py` *(novo)* | ~150 | Confere SHA-256 e faz análise estática dos scripts/templates | Nenhuma | `SHA256SUMS` (só com `--gerar`) | Nenhuma |

### 2.1 `atualizar_ips.py`
**Fluxo:** `hostgroup.get` → `host.get` (hosts habilitados do grupo) → monta `{nome_minúsculo: ip}` → substitui o bloco entre marcadores no `.js` por regex.
**Pontos bons:** nomes e IPs vão para o JS via `json.dumps` (escape correto — testado com nome `CAM "x"\n*/ alert(1); /*` e IP `10.0.0.2"};alert(1);//`: ambos saíram como strings inertes); `lambda` na substituição evita interpretação de `\1` no texto; aborta se os marcadores não existirem exatamente uma vez.
**Pontos fracos:** V-05, V-10, V-12.

### 2.2 `importar_cameras.py`
**Fluxo:** lê CSVs (cabeçalhos PT/EN) → extrai IP por regex → descarta `LowRes`, IP vazio e duplicado → resolve grupo/templates → para cada câmera faz `host.create` ou `host.update`. **O padrão é dry-run**; só grava com `--apply`.
**Pontos bons:** dry-run por padrão; dados vão em JSON (sem injeção de query); não imprime o conteúdo bruto do campo IP nos descartes; `.gitignore` do repo cobre `*.csv`.
**Pontos fracos:** V-03, V-04, V-05, V-09, V-12.

### 2.3 `publicar_dashboard.py`
**Fluxo:** lê o `.js` → monta painel `marcusolsson-dynamictext-panel` com o JS em `afterRender` → `GET /api/dashboards/uid/<uid>` → `POST /api/dashboards/db` com `overwrite: false` e a `version` lida.
**Pontos bons:** token por env; `overwrite: false` + `version` dá bloqueio otimista (Grafana recusa se a versão mudou entre o GET e o POST); `--dry-run` não faz chamadas de rede.
**Pontos fracos:** V-01, V-02, V-05, V-08, V-10.

### 2.4 `build_preview.py`
**Fluxo:** embute o `.js` num HTML (`<script type="text/plain">`) e o executa com `new Function` no navegador para simular cenários.
**Pontos fracos:** V-06, V-07. Uso local, sem credenciais — risco baixo.

### 2.5 `verificar_integridade.py` (novo)
Ver §7.

---

## 3. Achados

### V-01 · ALTA · O JS publicado roda no navegador de quem abre o dashboard — sem verificação de integridade
**Onde:** `publicar_dashboard.py:34,39` (`--js` é lido de qualquer caminho e vai direto em `afterRender`).
**Descrição:** o painel Business Text executa `afterRender` como JavaScript na sessão Grafana do espectador, inclusive de administradores. Isso é **por desenho**, mas significa que quem alterar o `.js` (ou o template antes dele) obtém execução de código nas sessões de quem visualizar, com potencial de escalada de privilégio no Grafana. O script não verifica de onde vem o arquivo nem se mudou desde a última revisão. A isso se soma o risco de cadeia de suprimentos: a skill é instalada de um marketplace de plugins e atualizada por `git`.
**Estado atual dos templates (Confirmado):** os templates analisados usam apenas `textContent`/`setAttribute` com dados do Zabbix; `innerHTML` só aparece como `= ''`; não há `eval`, `new Function`, `fetch`, `XMLHttpRequest`, `WebSocket` nem acesso a `localStorage`/cookies. Ou seja, **hoje o código é limpo** — o risco é o que pode mudar amanhã.

**Atualização (1.4.0):** o template `nobreaks.js` monta o SVG a partir de texto e o lê com `DOMParser` (`image/svg+xml`) antes de anexá-lo, em vez de usar `innerHTML` com conteúdo. Todo valor vindo do Zabbix passa por `esc()` antes de entrar nesse texto, e o `DOMParser` não executa script; o verificador continua sem achados. Os novos templates (`nobreaks.js`, `mapa-impressoras.js`) não usam `fetch`, `eval` nem `new Function`: só leem `context.panelData`.
**Mitigação:** rodar `verificar_integridade.py` antes de cada publicação (§7); revisar o `diff` do `.js` em cada atualização; usar token do Grafana com o menor papel possível (Editor na pasta de destino, não Admin); em produção, manter `disable_sanitize_html` e allow-lists do plugin conforme a política da empresa.

### V-02 · MÉDIA · `--force` e `--base` documentados mas inexistentes: sobrescreve edições feitas pela UI
**Onde:** `publicar_dashboard.py:10-11` (docstring) e `:28` (`--force` declarado, nunca lido).
**Descrição (Confirmado por leitura e `grep`):** a docstring promete que, se o uid já existe, o script "só sobrescreve se o `afterRender` ao vivo for igual ao `--base` ou se `--force`". Na prática não há `--base` e `--force` não é usado: o script apenas copia a `version` ao vivo (linha 70) e publica, **sobrescrevendo qualquer edição manual recente** (o `SKILL.md` diz explicitamente que o usuário edita pela UI). O bloqueio otimista só protege a janela entre o GET e o POST.
**Impacto:** perda silenciosa de trabalho; falsa sensação de segurança pela documentação.
**Correção sugerida:** comparar o `afterRender` ao vivo com `--base <arquivo>` e abortar se diferir, a menos que `--force`; ou remover a promessa da docstring.
*(Não testado contra um Grafana real.)*

### V-03 · MÉDIA · `host.update` substitui templates, tags e inventário; template ausente desvincula tudo
**Onde:** `importar_cameras.py:98,111-113`.
**Descrição (Por leitura; conforme a API do Zabbix, `templates` em `host.update` *substitui* os templates vinculados):** se o template `Camera Intelbras` (ou `ICMP Ping`) não for encontrado, o script só imprime `AVISO` e segue; `tpl` fica `None` e `params["templates"]` vira `[]`. Com `--apply`, cada host existente é atualizado com lista vazia, **desvinculando todos os templates**, inclusive os adicionados manualmente. O mesmo vale para `tags` (as tags manuais são perdidas) e `inventory`.
**Impacto:** perda de monitoramento em massa por uma operação aparentemente inofensiva.
**Correção sugerida:** abortar com `--apply` se algum template estiver ausente; no update, enviar `templates` apenas se existir `tpl` e usar `templates_clear`/`mass add` com cuidado; mesclar tags existentes.

### V-04 · MÉDIA · IP errado extraído de URLs `rtsp://usuário:senha@IP` (e credenciais em CSV em texto claro)
**Onde:** `importar_cameras.py:31`.
**Descrição (Confirmado):** o regex `\d{1,3}(\.\d{1,3}){3}` pega a **primeira** sequência parecida com IP, em qualquer posição. Para `rtsp://admin:S3nha.1.2.3.4@10.1.1.5:554/x` o resultado foi **`1.2.3.4`** (parte da senha), não `10.1.1.5`. Resultado: host criado com IP errado, que passa a monitorar outro equipamento (ou nenhum), e um fragmento de credencial acaba no campo IP do Zabbix. Além disso, o regex aceita `999.999.999.999` (Confirmado), que só será recusado pela API no meio da execução.
**Observação:** os CSVs de origem contêm URLs com senha em texto claro. Eles ficam no disco (padrão: dentro da pasta dos scripts) e não devem ser versionados — o `.gitignore` do repo cobre `*.csv`, mas a **cópia instalada em `~/.claude/skills` não tem `.gitignore`**.
**Correção sugerida:** usar `urllib.parse.urlsplit(...).hostname` quando o campo tiver `://`, validar com `ipaddress.ip_address`; manter CSVs fora da pasta da skill, com permissão `600`, e apagá-los após a importação.

### V-05 · MÉDIA · O token `Authorization` é reenviado em redirecionamentos e trafega em HTTP puro
**Onde:** `atualizar_ips.py:16-18`, `importar_cameras.py:47-52`, `publicar_dashboard.py:56-59`.
**Descrição (Confirmado):** `urllib.request` segue redirecionamentos **mantendo o cabeçalho `Authorization`**, inclusive para outro host/porta. No teste, um `302` de `127.0.0.1:9001` para `127.0.0.1:9002` entregou `Authorization: Bearer SEGREDO` ao segundo servidor. Os padrões são `http://localhost…` (sem TLS); se alguém apontar `ZBX_URL`/`GRAFANA_URL` para um servidor remoto em HTTP, o token trafega em claro. Além disso `urlopen` aceita esquemas `file://` e `ftp://`. Um *proxy* reverso mal configurado ou comprometido pode capturar o token.
**Correção sugerida:** `OpenerDirector` sem `HTTPRedirectHandler` (ou que recuse redirecionamento); aceitar apenas `https://` (ou `http://localhost`/`127.0.0.1`); recusar token vazio antes da primeira chamada. Usar tokens de curta duração e revogá-los ao final (já recomendado em `conexao-docker.md`).

### V-06 · MÉDIA · `build_preview.py`: a proteção contra `</script` é contornável
**Onde:** `build_preview.py:10`.
**Descrição (Confirmado):** `assert "</script" not in js` (a) é sensível a maiúsculas — o HTML fecha `<script>` com `</SCRIPT>` também; um `.js` contendo `</SCRIPT><img src=x onerror=alert(1)>` **passou** e o payload foi gravado no HTML; (b) desaparece com `python3 -O`; (c) a mensagem de falha é só `AssertionError`.
**Impacto:** baixo na prática (arquivo local, gerado a partir do próprio template, aberto via `file://`), mas é a única defesa do script e o preview executa o código com `new Function`. Classifico **média** por ser trivial de contornar e executar JS ao abrir o arquivo; seria **baixa** se o `.js` for sempre de confiança.
**Correção sugerida:** `re.search(r"</script", js, re.I)` com `sys.exit(...)`, ou escapar `<` como `<` ao embutir.

### V-07 · BAIXA · `build_preview.py`: caminhos relativos ao diretório do script; saída livre
**Onde:** `build_preview.py:5,9,75`.
**Descrição (Confirmado):** `d / src` resolve o `.js` relativo à **pasta do script**, não ao diretório atual. O uso documentado no `SKILL.md` (`python3 scripts/build_preview.py meu.js preview.html`) falha com `FileNotFoundError` se `meu.js` estiver na pasta de trabalho. Por padrão, o HTML também é gravado dentro da pasta da skill (o `.gitignore` cobre `preview*.html` no repo). Caminho de saída absoluto ou com `..` é aceito (comportamento esperado de CLI, sem fronteira de confiança aqui).
**Correção sugerida:** usar `pathlib.Path(src)` relativo ao cwd.

### V-08 · BAIXA · `publicar_dashboard.py`: `except SystemExit` esconde 401/403/5xx
**Onde:** `publicar_dashboard.py:67-73`.
**Descrição (Por leitura):** `api()` chama `sys.exit` para qualquer `HTTPError`. O `try` trata todas como "dashboard não existe; criando". Com token inválido, o usuário lê "não existe; criando" e só então vê o 401 do POST. Não há risco de sobrescrita indevida (o POST usa `overwrite: false`), mas o diagnóstico é enganoso. Erros de rede (`URLError`) não são tratados e geram traceback.
**Correção sugerida:** tratar só `404` como "não existe".

### V-09 · BAIXA · Importador: colisão de `slug` e falha no meio da execução, sem rollback
**Onde:** `importar_cameras.py:92,115-117`.
**Descrição (Confirmado para a colisão):** `CMA - Cam 3 !` e `CMA - Cam 3 ?` geram o mesmo host técnico `cma---cam-3`; o dry-run contabiliza **duas criações**, mas a segunda falhará com `--apply` (`sys.exit` na primeira resposta de erro), deixando a importação **parcial**. Não há transação nem lista do que foi criado. O mesmo ocorre se um host de mesmo nome existir em outro grupo.
**Correção sugerida:** detectar colisões na fase de dry-run; acumular erros por host em vez de abortar; registrar um log do que foi criado.

### V-10 · BAIXA · Identificadores internos na cópia instalada; divergência entre cópias
**Onde:** `~/.claude/skills/rede-viva-dashboard/scripts/*` e `SKILL.md`.
**Descrição (Confirmado):** a cópia **instalada localmente** (fora do repositório) continha valores específicos do ambiente do autor: nome de grupo do Zabbix, tag, UID de pasta e UID de datasource padrão do Grafana. O **repositório está anonimizado** (`cameras-servidor`, `--ds-uid` obrigatório) — varredura por tokens `glsa_`, hashes longos, UIDs e nomes internos nos arquivos versionados **e em todo o histórico git** não achou nada. Risco: copiar a pasta instalada para fora (ou publicá-la) expõe nomenclatura/infra interna; e um `--ds-uid` com padrão real pode vincular o painel a um datasource inexistente em outro Grafana. **Regra de publicação:** só o conteúdo de `plugins/rede-viva/` do repositório vai para o git; nunca copiar da pasta instalada.
**Correção sugerida:** manter a cópia instalada gerada a partir do repositório; configurar valores internos por variável de ambiente ou arquivo `.env` (já ignorado).

### V-11 · BAIXA · Regressão no repositório: `--tags` é ignorado
**Onde:** `publicar_dashboard.py:49` (repo) — `"tags": ["cameras", "rede-viva"]` fixo, enquanto o argumento `--tags` é declarado. Na cópia instalada o argumento é respeitado.
**Impacto:** funcional; sem implicação de segurança direta.

### V-12 · INFORMATIVA · `atualizar_ips.py`: escrita não atômica e sem backup
**Onde:** `atualizar_ips.py:41`. O arquivo é aberto com `"w"` (trunca) após a leitura; uma falha entre o truncamento e a escrita perde o `.js`. Também deixa passar U+2028/U+2029 crus (`ensure_ascii=False`), válidos em strings JS modernas. **Correção:** gravar em arquivo temporário + `os.replace`.

### V-13 · INFORMATIVA · Token vazio não é rejeitado; `ZBX_TOKEN` fica no ambiente do processo
`os.environ.get("…TOKEN", "")` envia `Bearer ` vazio e só falha na resposta da API. O ambiente do processo é legível apenas pelo mesmo usuário/root (`/proc/<pid>/environ`); aceitável, mas evite `export` permanente no `~/.bashrc` e prefira `VAR=… python3 -I …` por comando.

---

## 4. Controles positivos observados

- Nenhum `subprocess`, `os.system`, `eval`, `exec`, `pickle`, `yaml.load` ou `__import__` nos `.py` (verificado manualmente e pelo verificador automático).
- Apenas biblioteca padrão — sem dependências a envenenar.
- Tokens **somente por variável de ambiente** (não aparecem em `ps`/histórico de argv) e documentação orienta revogar ao final.
- Importador com **dry-run por padrão**; publicador com `--dry-run` e `overwrite: false`.
- Dados externos (Zabbix, CSV) são serializados com `json.dumps`/JSON-RPC; sem concatenação em SQL, shell ou HTML.
- Templates JS constroem o SVG com `createElementNS` + `textContent` (não `innerHTML` com dados).
- `timeout=60` nas chamadas HTTP; `-I` recomendado na documentação para não carregar módulos plantados.
- Senha da câmera no template Zabbix como macro `{$CAM.PASS}` do tipo `SECRET_TEXT`.
- `.gitignore` do repo cobre `*.csv`, `.env`, `*token*`, `preview*.html`.

---

## 5. Recomendações operacionais

1. **Antes de publicar:** `python3 -I scripts/verificar_integridade.py` deve retornar `OK`; qualquer `ALTERADO`/`NÃO LISTADO` exige revisar o `diff` e só então rodar `--gerar`.
2. **Tokens:** Zabbix com permissão só de leitura para `atualizar_ips.py`; escrita apenas quando for rodar `importar_cameras.py --apply`. Grafana: Service Account com papel Editor restrito à pasta de destino. Revogar ao terminar.
3. **Sempre dry-run primeiro** e, no Zabbix, conferir no *dry-run* que os dois templates foram encontrados (V-03).
4. **Importação:** fazer *backup/export* do grupo de hosts antes do `--apply`; CSVs fora da pasta da skill, `chmod 600`, apagar depois.
5. **Rede:** usar HTTPS ou *localhost*; não apontar para URLs que redirecionem (V-05).
6. **Publicação sobre dashboard existente:** conferir a versão ao vivo manualmente até V-02 ser corrigido.
7. **Cópia instalada:** regenerá-la a partir do repositório para eliminar a divergência e os identificadores internos (V-10).

---

## 6. Divergência entre a cópia instalada e o repositório

| Item | Cópia instalada localmente | Repositório (publicado) |
|---|---|---|
| Templates JS | `orbita`, `ad-nexus`, `mapa-ms`, `tela-cheia` | `orbita`, `active-directory` |
| Grupo padrão Zabbix / `--ds-uid` | valores do ambiente do autor | genérico / obrigatório |
| `verificar_integridade.py` | ausente | presente |

Os templates `ad-nexus.js`, `mapa-ms.js` e `tela-cheia.js` existem **só na cópia instalada** (não são publicados); foram inspecionados apenas por varredura de padrões (sem `eval`/`fetch`/`new Function`; `innerHTML` somente `= ''`), não por revisão linha a linha.

---

## 7. Verificação automatizada — `scripts/verificar_integridade.py`

```bash
cd plugins/rede-viva/skills/rede-viva-dashboard
python3 -I scripts/verificar_integridade.py            # confere SHA256SUMS + análise estática
python3 -I scripts/verificar_integridade.py --gerar    # regrava SHA256SUMS (só após revisar!)
python3 -I scripts/verificar_integridade.py --dir ~/.claude/skills/rede-viva-dashboard
```

**O que faz:** (1) compara o SHA-256 de `scripts/*.py`, `assets/templates/*.js` e `assets/*.yaml` com `SHA256SUMS` — acusa `ALTERADO`, `AUSENTE` e `NÃO LISTADO`; (2) analisa os `.py` via AST: imports fora da lista permitida, módulos perigosos (`subprocess`, `pickle`, `socket`, `requests`…), `eval/exec/compile/__import__/system/popen`; (3) varre os `.js` por `eval`, `new Function`, `fetch`, `XMLHttpRequest`, `WebSocket`, `document.write`, storage/cookies e `innerHTML` com conteúdo.
**Código de saída:** `0` ok, `1` falha — pronto para CI ou *hook* de pré-publicação.

**Validação feita:** no repositório → `OK`. Ao acrescentar `import subprocess` em `atualizar_ips.py` → acusou `ALTERADO` e `import perigoso 'subprocess'` (revertido). Em uma cópia divergente → acusa `ALTERADO`/`AUSENTE`/`NÃO LISTADO`.

**Limites:** o hash só prova que o arquivo é o que foi revisado; **o `SHA256SUMS` precisa viver num local que um atacante não possa alterar junto** (idealmente um commit assinado ou verificação em CI). A análise estática pega padrões conhecidos e não prova ausência de lógica maliciosa.

---

## 8. Escopo e limitações desta inspeção

- Testes dinâmicos usaram servidores *mock*, não um Grafana/Zabbix real: o comportamento de `host.update` (V-03) e do bloqueio de versão do Grafana (V-02) segue a documentação das APIs e deve ser confirmado num ambiente de teste antes do primeiro uso em produção.
- Não foram revisados linha a linha os 4 templates JS de ~430–590 linhas nem o YAML do template Zabbix.
- Não avaliei a configuração do Grafana (plugins, sanitização), as permissões dos tokens em uso nem o ambiente Docker.
