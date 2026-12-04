# skill-rede-viva

Skill do Claude Code que cria dashboards Grafana no estilo **REDE VIVA** (painel Business Text com SVG animado): dispositivos ligados a um concentrador central, veias verdes animadas (online), vermelhas (offline) e cinza (sem dados), KPIs e lista FORA DO AR com IP e contador `hh:mm:ss`. Os dados vêm do Zabbix.

**A skill gera 4 tipos de dashboard**: rede em órbita (ping ICMP), Active Directory, mapa de impressoras com relatório de inativas e monitoramento de nobreaks. Veja [Como pedir cada dashboard](#como-pedir-cada-dashboard).

![REDE VIVA - 4 tipos de dashboard gerados pela skill](docs/skill-linkedin.png)

## Como pedir cada dashboard

Basta descrever o que você quer no Claude Code; a skill é acionada sozinha (ou cite `rede-viva-dashboard`). Diga sempre **o grupo de hosts do Zabbix** e a **pasta do Grafana**, e cole os tokens de API quando ele pedir (revogue-os depois). Se faltar algo, a skill pergunta só o que não souber.

### 1. Rede em órbita (câmeras, switches, rádios, links...)
Dispositivos em volta de um concentrador central, com veias verdes (online), vermelhas (offline) e cinza (sem dados), KPIs e lista FORA DO AR com IP e contador. Template `orbita.js`.
> "Crie um dashboard REDE VIVA para o grupo de hosts `Cameras` no Zabbix, na pasta `Infra`. Mostre as câmeras em órbita em volta do concentrador, com a lista de fora do ar com IP."

Para criar os hosts a partir de uma planilha: *"importe os hosts deste CSV no Zabbix e crie o dashboard"*.

### 2. Active Directory
Floresta no centro com os controladores de domínio em órbita, anel de serviços do AD por DC, replicação, desvio de hora, latência LDAP e autenticações. Template `active-directory.js`, que lê o template Zabbix *Active Directory Health Monitor*.
> "Crie um dashboard de Active Directory com os DCs do grupo `ServidoresAD`. Quero ver replicação, desvio de hora, LDAP e quais DCs estão em atenção."

### 3. Mapa de impressoras (ou qualquer equipamento com ping)
Contorno de mapa à esquerda, uma linha por regional ligada à central (bolinha vermelha para cada equipamento offline) e, à direita, o relatório FORA DO AR com nome, IP e tempo de inatividade. Template `mapa-impressoras.js` (e `template_impressora.yaml` para criar os hosts).
> "Crie um dashboard de mapa de rede das impressoras do grupo `Impressoras`. A regional vem do início do nome do host. À direita, um relatório das impressoras fora do ar com IP e tempo de inatividade."

### 4. Monitoramento de nobreaks (UPS)
Painel único com KPIs ONLINE/ALERTA/OFFLINE, um nó por nobreak em volta do hexágono central, indicadores e gráficos de 6 h de carga, tensão e autonomia. Template `nobreaks.js` (itens SNMP APC do Zabbix).
> "Crie um dashboard de monitoramento de nobreaks com o grupo `Nobreaks`, mostrando cada nobreak individualmente, a lista de unidades em atenção e os gráficos de carga, tensão e autonomia."

**Dicas para o pedido:** diga se quer caber na tela sem rolagem (a skill ajusta a altura do painel), as cores desejadas, e, para ajustes depois, peça só a mudança ("troque o verde por azul", "mostre o IP na lista de fora do ar"): ela altera o dashboard existente e preserva o resto.

## Requisitos
- Zabbix 7/8 com API e um token de API
- Grafana 11/12 com o plugin `marcusolsson-dynamictext-panel` (v5+) e o datasource Zabbix (`alexanderzobnin-zabbix-datasource`)
- Python 3 (somente biblioteca padrão). Node é opcional, para testes
- Claude Code

## Instalação

### Como plugin (recomendado)
```bash
claude plugin marketplace add carlostiago11/skill-rede-viva
claude plugin install rede-viva@carlostiago11-plugins
```
Equivalente dentro do Claude Code:
```
/plugin marketplace add carlostiago11/skill-rede-viva
/plugin install rede-viva@carlostiago11-plugins
```

### Instalação manual (só a skill)
```bash
git clone https://github.com/carlostiago11/skill-rede-viva
cp -r skill-rede-viva/plugins/rede-viva/skills/rede-viva-dashboard ~/.claude/skills/
```
(ou `.claude/skills/` dentro de um projeto, para uso só nele). Reinicie o Claude Code.

## Uso
Peça em linguagem natural, por exemplo: *"crie um dashboard REDE VIVA para o grupo de host switches-regionais na pasta de destino"*. A skill pede o que faltar (grupo Zabbix, pasta, tokens) e conduz o processo.

Também dá para chamá-la direto: `/rede-viva:rede-viva-dashboard` (instalada como plugin) ou `/rede-viva-dashboard` (instalação manual).

## Atualizar
```bash
claude plugin marketplace update carlostiago11-plugins
claude plugin update rede-viva@carlostiago11-plugins
```
Se preferir, desinstale e instale de novo: `claude plugin uninstall rede-viva@carlostiago11-plugins` e depois `claude plugin install rede-viva@carlostiago11-plugins`.

## Conectar no servidor Docker (Zabbix e Grafana)
1. Descubra containers e portas: `docker ps --format '{{.Names}} {{.Ports}}' | grep -Ei 'zabbix|zbx|grafana'`. Exemplo: Zabbix `http://localhost:8090/api_jsonrpc.php`, Grafana `http://localhost:3000`.
2. Em outra máquina, use o IP do servidor com as portas publicadas, ou um túnel: `ssh -L 3000:localhost:3000 -L 8090:localhost:8090 usuario@servidor`.
3. Crie os tokens:
   - Zabbix: Users > API tokens
   - Grafana: Administration > Service accounts (papel Editor ou Admin)
4. Exporte só no terminal, nunca no git: `export ZBX_TOKEN=... GRAFANA_TOKEN=...`
5. Ajuste o uid do datasource (`--ds-uid`) e a pasta (`--folder-uid`) ao seu Grafana: `GET /api/datasources` e `GET /api/folders`.

Detalhes e solução de erros em `plugins/rede-viva/skills/rede-viva-dashboard/references/conexao-docker.md`.

## Conteúdo
- `docs/SEGURANCA-SCRIPTS.md` — auditoria de segurança dos scripts
- `plugins/rede-viva/skills/rede-viva-dashboard/` (dentro dela):
  - `SKILL.md` — instruções da skill
  - `assets/templates/` — `orbita.js` (REDE VIVA: dispositivos ↔ concentrador), `active-directory.js` (Active Directory: floresta + DCs, tons de verde), `mapa-impressoras.js` (mapa com uma linha por regional + relatório de equipamentos fora do ar com IP e tempo de inatividade) e `nobreaks.js` (monitoramento de nobreaks/UPS: KPIs, um nó por nobreak, indicadores e gráficos de 6 h)
  - `assets/template_camera_intelbras.yaml` — template Zabbix para câmeras Intelbras
  - `assets/template_impressora.yaml` — template Zabbix para impressoras de rede (ICMP + portas 9100/631/80/443)
  - `scripts/` — `publicar_dashboard.py`, `atualizar_ips.py`, `build_preview.py`, `importar_cameras.py`, `verificar_integridade.py`
  - `SHA256SUMS` — hashes de referência de scripts, templates e YAML
  - `references/` — conexão Docker e criação de hosts via CSV

## Adaptar ao seu ambiente
O nome do grupo Zabbix (`--grupo`, padrão `cameras-servidor`), o uid do datasource (`--ds-uid`) e o uid da pasta (`--folder-uid`) são parâmetros. Siglas e nomes dos sites ficam no `CFG` do `.js` (no mapa de impressoras também o contorno e as posições; no de nobreaks, os limites de bateria, carga e autonomia). O bloco de IPs do template está vazio; gere com `scripts/atualizar_ips.py`.

## Verificação de segurança
O JS dos templates roda no navegador de quem abre o dashboard, então confira a integridade da skill **antes de publicar**:
```bash
cd plugins/rede-viva/skills/rede-viva-dashboard   # ou ~/.claude/skills/rede-viva-dashboard
python3 -I scripts/verificar_integridade.py       # saída 0 = OK, 1 = falhou
```
O verificador (1) compara o SHA-256 de `scripts/*.py`, `assets/templates/*.js` e `assets/*.yaml` com o `SHA256SUMS` (acusa `ALTERADO`, `AUSENTE`, `NÃO LISTADO`) e (2) faz análise estática: imports e chamadas perigosas nos `.py` (`subprocess`, `eval`, `exec`, `pickle`...) e `eval`, `new Function`, `fetch`, `innerHTML` com conteúdo etc. nos `.js`. Se você alterou algo de propósito, revise o diff e só então rode `--gerar` para regravar o `SHA256SUMS`.

Limite: o hash só prova que o arquivo é o que foi revisado e a análise estática pega padrões conhecidos; não prova ausência de código malicioso.

Boas práticas embutidas nos scripts: tokens só por variável de ambiente; token enviado apenas a `https://` ou `http://localhost` (`PERMITIR_HTTP=1` libera outro HTTP); redirecionamentos recusados; importador em dry-run por padrão e `--apply` aborta se faltar template; republicar um dashboard existente exige `--base <último .js>` (ou `--force`). Relatório completo, com achados e correções: [`docs/SEGURANCA-SCRIPTS.md`](docs/SEGURANCA-SCRIPTS.md).

## Limitações
Testado só com DOM simulado em Node e HTML de preview, sem captura em navegador. Hosts novos podem levar até 1 h para aparecer (cache do datasource Zabbix).

**Segurança:** não commite tokens, IPs reais nem CSVs de câmeras.
