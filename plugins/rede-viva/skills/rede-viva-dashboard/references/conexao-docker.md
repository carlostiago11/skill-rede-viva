# Conectar ao Zabbix e Grafana (Docker) e publicar

## Exemplo de ambiente
Nomes e portas abaixo são exemplos; descubra os seus.

| Serviço | Container (exemplo) | Acesso (exemplo) |
|---|---|---|
| Zabbix web/API | `zbx8-web-servidor` | `http://localhost:8090/api_jsonrpc.php` |
| Zabbix server | `zbx8-server-servidor` | porta 10051 |
| Zabbix DB | `zbx8-mysql-servidor` | interno |
| Grafana | `grafana` | `http://localhost:3000` |

Confirme: `docker ps --format '{{.Names}} {{.Ports}}' | grep -Ei 'zbx|grafana'`. Se a skill rodar em **outra máquina**, use o IP/host do servidor Docker e as portas publicadas (ex.: 8090 e 3000); se uma porta não estiver publicada, `docker inspect <container> | grep IPAddress` ou um túnel `ssh -L`.

## Segurança das conexões
Os scripts só enviam o token a `https://` ou `http://localhost`; para HTTP em outro host defina `PERMITIR_HTTP=1` (rede confiável) e prefira túnel `ssh -L`. Redirecionamentos HTTP são recusados.

## Credenciais (nunca gravar em arquivo/skill)
- **Zabbix**: API token (Users > API tokens). Header `Authorization: Bearer <token>`. Passe por `ZBX_TOKEN`.
- **Grafana**: token de Service Account com papel Admin/Editor (Administration > Service accounts). Passe por `GRAFANA_TOKEN`. O token do Zabbix NÃO serve no Grafana (401).
- O usuário cola os tokens no chat; use só nas chamadas locais, não os repita em arquivos nem envie a serviços externos, e lembre-o de revogar ao final.

## Dados do seu ambiente
- Datasource Zabbix: pegue o uid com `GET /api/datasources` (nome ex.: `SRV-ZABBIX-SERVIDOR`) e passe em `--ds-uid`.
- Pasta de destino: uid com `GET /api/folders`, passe em `--folder-uid`.
- Plugin: `marcusolsson-dynamictext-panel` (Business Text) v5+. Verifique `GET /api/plugins/marcusolsson-dynamictext-panel/settings`.

## Passo a passo
1. Testar acesso:
   `curl -s -H "Authorization: Bearer $GRAFANA_TOKEN" $GRAFANA_URL/api/health` e `/api/folders`;
   Zabbix: `curl -s -H 'Content-Type: application/json-rpc' -H "Authorization: Bearer $ZBX_TOKEN" -d '{"jsonrpc":"2.0","method":"hostgroup.get","params":{"filter":{"name":["cameras-servidor"]}},"id":1}' http://localhost:8090/api_jsonrpc.php`
2. Gerar IPs: `ZBX_URL=http://localhost:8090/api_jsonrpc.php ZBX_TOKEN=... python3 -I scripts/atualizar_ips.py meu.js`
3. Dry-run: `python3 -I scripts/publicar_dashboard.py --js meu.js --uid rede-viva-x --title "REDE VIVA · X" --folder-uid <uid-da-pasta> --ds-uid <uid-do-datasource> --dry-run`
4. Antes de atualizar um uid existente: `GET /api/dashboards/uid/<uid>` e `/api/dashboards/uid/<uid>/versions`; compare o `afterRender` ao vivo com o último que você publicou. Se diferir, o usuário editou: mescle, não sobrescreva. O script faz essa checagem com `--base <último .js publicado>` e aborta se diferir (`--force` ignora).
5. Publicar: `GRAFANA_URL=http://localhost:3000 GRAFANA_TOKEN=... python3 -I scripts/publicar_dashboard.py --js meu.js --uid ... --title ... --folder-uid ... --ds-uid ... [--base ultimo.js]` (sem `--dry-run`).
6. Conferir dados: `POST /api/ds/query` com a query do painel (ver `scripts/publicar_dashboard.py` para o target) e confirmar séries > 0. Abra `GRAFANA_URL/d/<uid>`.

## Problemas comuns
| Sintoma | Causa/Correção |
|---|---|
| 401 no Grafana | token errado (usar o glsa_ do Grafana) |
| Painel vazio / "No data" | item regex não casa; hosts do template nativo usam "ICMP: ICMP ping" |
| Host novo não aparece | cache do datasource (1h): reduzir cacheTTL no datasource ou aguardar |
| IP mostra "—" | host novo/renomeado; rodar atualizar_ips.py e republicar |
| Pontos/animação reiniciam a cada refresh | assinatura `el.__sig` quebrada por edição |
