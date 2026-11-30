# skill-rede-viva

Skill do Claude Code que cria dashboards Grafana no estilo **REDE VIVA** (painel Business Text com SVG animado): dispositivos ligados a um concentrador central, veias verdes animadas (online), vermelhas (offline) e cinza (sem dados), KPIs e lista FORA DO AR com IP e contador `hh:mm:ss`. Os dados vêm do ping ICMP do Zabbix.

![Dashboard REDE VIVA - Monitoramento de câmeras](docs/camera-dashboard-anon.png)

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
- `plugins/rede-viva/skills/rede-viva-dashboard/` (dentro dela):
  - `SKILL.md` — instruções da skill
  - `assets/templates/` — `orbita.js` (REDE VIVA: dispositivos ↔ concentrador) e `active-directory.js` (Active Directory: floresta + DCs, tons de verde)
  - `assets/template_camera_intelbras.yaml` — template Zabbix para câmeras Intelbras
  - `scripts/` — `publicar_dashboard.py`, `atualizar_ips.py`, `build_preview.py`, `importar_cameras.py`
  - `references/` — conexão Docker e criação de hosts via CSV

## Adaptar ao seu ambiente
O nome do grupo Zabbix (`--grupo`, padrão `cameras-servidor`), o uid do datasource (`--ds-uid`) e o uid da pasta (`--folder-uid`) são parâmetros. Siglas e nomes dos sites ficam no `CFG` do `.js`. O bloco de IPs do template está vazio; gere com `scripts/atualizar_ips.py`.

## Limitações
Testado só com DOM simulado em Node e HTML de preview, sem captura em navegador. Hosts novos podem levar até 1 h para aparecer (cache do datasource Zabbix).

**Segurança:** não commite tokens, IPs reais nem CSVs de câmeras.
