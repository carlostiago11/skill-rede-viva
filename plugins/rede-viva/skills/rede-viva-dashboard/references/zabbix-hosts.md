# Criar hosts de câmeras no Zabbix a partir de CSV

Arquivos: `assets/template_camera_intelbras.yaml` (template Zabbix 8.0) e `scripts/importar_cameras.py` (importador via API).

1. **Importar o template** (UI: Data collection > Templates > Import, ou API `configuration.import` com `format: yaml`). Itens: Ping ICMP, perda, latência, TCP 554/80/37777, HTTP sysinfo desabilitado (Digest, macros `{$CAM.USER}`/`{$CAM.PASS}` secret). 5 triggers com dependência do ping. Macros `{$CAM.ICMP.LOSS.WARN}=20`, `{$CAM.ICMP.RESP.WARN}=0.3`.
2. **Dry-run**: `ZBX_URL=http://localhost:8090/api_jsonrpc.php ZBX_TOKEN=... python3 -I scripts/importar_cameras.py` --pasta <pasta com Cameras.csv e "Cameras 2.csv"; padrão: diretório atual, fora do repositório, chmod 600, apague após importar> --url http://localhost:8090/api_jsonrpc.php (os nomes de colunas por arquivo ficam no dicionário do topo do script). Mostra o que seria criado/atualizado/descartado.
3. **Aplicar**: `... python3 -I scripts/importar_cameras.py --apply` (opção `--so-intelbras`). Idempotente: existente é atualizado, **mesclando** templates e tags já vinculados. O `--apply` aborta se um template não existir; hosts com o mesmo nome em outro grupo são pulados e listados como FALHA (saída 1); nomes que colidem ganham o IP como sufixo. Faça backup/export do grupo antes.

Regras de limpeza já implementadas: cabeçalhos PT/EN normalizados; trim de nomes; descarta linhas "LowRes" (substream repete IP); dedupe por IP; extrai o IP quando o campo é URL (`rtsp://user:senha@10.x.x.x/...`), sem guardar credenciais. Não-Intelbras recebem o template nativo "ICMP Ping". Tags: `import=cameras-csv`, `site`, `fabricante`, `modelo`, `csv_status`.

Rollback: `host.delete` dos hosts com tag `import=cameras-csv`.
Grupo de hosts: `cameras-servidor` (criado se não existir).
