---
name: rede-viva-dashboard
description: >-
  Cria dashboards Grafana no estilo "REDE VIVA" (painel Business Text com SVG animado) mostrando
  dispositivos de rede ligados a um concentrador central, com veias verdes animadas (online),
  vermelhas (offline), cinza (sem dados), KPIs e lista FORA DO AR com IP e contador hh:mm:ss. Também
  cria os hosts no Zabbix a partir de CSV. Use sempre que o usuário pedir um novo dashboard "rede
  viva", "órbita", "concentrador/rack com câmeras", pedir para clonar/adaptar o layout do REDE VIVA ·
  CÂMERAS para outro grupo (ex.: switches, nobreaks, rádios, firewalls), ou um dashboard de Active Directory / controladores de domínio (active-directory), importar hosts de câmeras de
  CSV para o Zabbix, ou publicar/atualizar esses dashboards no Grafana (inclusive em Docker), mesmo
  que ele não cite a skill.
---

# REDE VIVA — dashboards de topologia no Grafana (Zabbix + Business Text)

Reproduz o dashboard **REDE VIVA · CÂMERAS**: dispositivos ligados a um concentrador (rack) central, estado vindo do ping ICMP do Zabbix. Tudo é um único painel Business Text cujo JavaScript (`afterRender`) desenha SVG com animações SMIL. Sem bibliotecas externas.

## Fluxo

1. **Entender o pedido**: qual grupo do Zabbix, qual item (ping), qual variante de layout, pasta do Grafana. Se faltar o grupo/pasta/token, pergunte só isso.
2. **Hosts existem no Zabbix?** Se não, e há CSV: veja `references/zabbix-hosts.md` (template Intelbras + importador).
3. **Escolher o template visual** em `assets/templates/`:
   - `orbita.js` — padrão. Concentrador (rack) no centro, nós em órbita; ≤24 itens = um ícone por item, acima disso um nó por site com barra de % e um pontinho por item. Painel lateral com KPIs, FORA DO AR, legenda, relógio.
   - `active-directory.js` — **Active Directory / controladores de domínio** (não é ping ICMP). Núcleo "floresta" no centro com os DCs da sede, DCs dos sites em órbita, anel de 11 segmentos por DC (serviços do AD), partículas de replicação, painel de vidro com KPIs e lista ATENÇÃO. Paleta verde, sem azul. Lê o template Zabbix *Active Directory Health Monitor*; veja a seção abaixo.

4. **Copiar o .js para uma pasta de trabalho** e editar o objeto `CFG` no topo: `SITE_REGEX` (sigla do site a partir do nome), `NAMES`, `ORDER`, `MAX_INDIVIDUAL`, `MAX_OFFLINE_LIST`, `COLORS`. O ícone é a função `camIcon`; para outro tipo de dispositivo (switch, rádio) troque só o desenho dela.
5. **Gerar o mapa de IPs** (lista FORA DO AR mostra IP): `ZBX_URL=... ZBX_TOKEN=... python3 -I scripts/atualizar_ips.py meu.js` — reescreve o bloco entre `<IPS-INICIO>` e `<IPS-FIM>`. Adapte a constante `GRUPO` no script para outro grupo. Hosts novos/renomeados ficam com "—" até rodar de novo.
6. **Testar** sem Grafana: `python3 -I scripts/build_preview.py meu.js preview.html` (caminhos relativos ao diretório atual) gera uma página com cenários de 12/40/150/300 itens e botões de troca de estado. Se houver Node, rode também um teste com DOM simulado (sem erro, sem textos sobrepostos, número de `animateMotion` ≤ `MAX_CELLS`). Diga ao usuário honestamente se não foi possível ver num navegador.
7. **Publicar**: `scripts/publicar_dashboard.py` (ver `references/conexao-docker.md` para URLs, tokens e cuidados). Antes de publicar rode `python3 -I scripts/verificar_integridade.py` (deve dar OK). Se o uid já existe, passe `--base <último .js publicado>`: o script só atualiza se o `afterRender` ao vivo for idêntico (o usuário edita pela UI); `--force` sobrescreve mesmo assim.
8. Entregue: link, o que foi testado e o que não, e lembrete de **revogar os tokens** colados na conversa.

## Consulta do painel (obrigatória)
Datasource Zabbix (uid em `GET /api/datasources`), Metrics: Group = grupo, Host `/.*/`, Item regex `/^(Ping ICMP|ICMP: ICMP ping|ICMP ping)$/`, Use trends desligado. **Intervalo `now-6h`** (o contador offline procura o início da sequência de zeros no histórico; `≥` indica tempo mínimo), refresh 30s. O publicador já faz isso.

## Regras de comportamento do JS (não quebre ao editar)
- Estado: último valor ≥1 online, 0 offline, ausente ou >5 min (`STALE_MS`) sem dados. Cor do concentrador: verde todos online; vermelho nenhum online ou <70%; âmbar demais casos.
- **Assinatura** do estado (`el.__sig`): se nada mudou no refresh, não toca no DOM — senão as animações reiniciam. Contador do offline é só texto atualizado por `setInterval` (`el.__tick`).
- Posições determinísticas por hash do nome (não pulam a cada refresh). Respeitar `MAX_CELLS`.
- Nome visível vem da série ("SITE - NOME: Ping ICMP"); `cleanName` remove o sufixo.
- Quando o usuário pede só ajuste visual, preserve o resto: faça backup do .js anterior e mude pontualmente.

## Pegadinhas conhecidas
- Cache do datasource Zabbix (1h por padrão): host novo/renomeado pode demorar a aparecer.
- `host.get` devolve `hostgroups` (não `groups`). Zabbix 8 import YAML: triggers vão no topo (`zabbix_export.triggers`).
- Sem navegador headless local, não prometa validação visual.

## Variante Active Directory (`active-directory.js`)
Diferenças em relação às outras variantes:
- **Roster fixo** em `CFG.HOSTS` (nome exato do host, `site`, `role`: `core` = DCs da sede no centro, `dc`/`reg` = DC do site). O painel sempre desenha todos; sem leitura recente aparece **SEM DADOS**. Não há dados simulados.
- **Consulta**: grupo dos DCs (ex.: `AD-DCs`) e item regex
  `/^ADDS: ("[^"]+" .*Service State|LDAP Port is running|LDAP Client Sessions|LDAP Searches \/sec|LDAP Bind Time|Kerberos Authentications \/sec|NTLM Authentications \/sec|Replication \(DRA\)\s+Pending Replication Operations|Windows Time Computed Time Offset|DNS Total Queries Received \/sec)$/`
  Publique com `--item-regex '<regex>' --grupo <grupo> --tags rede-viva,active-directory --height 26` (16:9; altura 26 evita faixa vazia).
- **Estado do DC**: crítico se LDAP=0, serviço crítico parado (Kdc, Netlogon, SamSs, DNS, NTDS) ou replicação pendente ≥ `CRIT_PENDING`; atenção para outros serviços parados, pendência ≥ `WARN_PENDING`, desvio de hora ≥ `WARN_OFFSET_US` ou bind LDAP lento; SEM DADOS se a última leitura tem mais de `STALE_MS` (45 min; itens coletam a cada 5 min, 30 min de madrugada).
- **Painel lateral "operacional"** (sem repetir o que o mapa já mostra): **Coleta** (`N/total` DCs com dados + uma marca por DC), **Replicação** (pendências do pior DC, total e série de 6 h), **Desvio de hora** (maior desvio, DC e limite, série de 6 h), **Latência LDAP (bind)** (pior e média em ms), **Autenticações** (Kerberos + NTLM por segundo, % de NTLM, série de 6 h), **Carga** (sessões LDAP, buscas/s, DNS/s) e **Atenção** (até 3 DCs por gravidade, cada um com o motivo; "+N outros"). Cada card de métrica traz uma linha em itálico explicando o que ela é. Sem leitura, o card mostra "—" / "sem leitura" (nunca valor inventado). As séries de 6 h vêm do histórico que a própria consulta já devolve (buckets de 15 min com o último valor mantido entre coletas). Para outra métrica, adicione o item ao regex, leia-o em `put(...)`, agregue em `P` e chame `metric(...)`.
- **Validado com dados reais**: `Computed Time Offset` vem em **microssegundos** e `service.info[...,state]` vale **0 = em execução**. O template original traz os itens de serviço como tipo **log**, que o datasource Zabbix não entrega no modo métricas: mude o `value_type` desses itens para **numérico (unsigned)** no template, senão os anéis de serviço ficam sem leitura.
- Itens não suportados comuns: `ADDS: ATQ Queue Threads Max` usa `{$WINDOWS.LDAP.MAXPOOLTHREADS}`, macro que o template não define (a existente é `{$ADDS.LDAP.MAXPOOLTHREADS}`); corrija o nome na fórmula do item. O painel não depende desse item.
- Verifique antes se os hosts têm coleta: `item.get` com `lastclock` recente. Se o agente estiver indisponível, o dashboard mostra SEM DADOS (não é erro do painel).
