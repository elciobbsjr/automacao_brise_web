# PostgreSQL local + inventário automático (notebook)

Esta etapa usa o mesmo Prisma e PostgreSQL do projeto, mas com uma instância
PostgreSQL **separada e local** para testar a descoberta. O Neon continua
atendendo login, usuários e auditoria nesta fase; não altere DATABASE_URL.

## Configurar

1. Abra o Docker Desktop (Windows) e confira `docker compose version`.
2. Crie `.env.postgres.local` (ignorado pelo Git) contendo:
   `BRISE_DB_PASSWORD=UMA_SENHA_FORTE_ALFANUMERICA`
3. Em `.env.local`, acrescente (a mesma senha, sem duplicar as chaves):
   `BRISE_LOCAL_DATABASE_URL="postgresql://brise_app:UMA_SENHA_FORTE_ALFANUMERICA@127.0.0.1:55432/brise_local?schema=public"`
   e ajuste `BRISE_DISCOVERY_BROADCAST` para o broadcast da LAN autorizada.

Os exemplos não contêm credenciais reais; não publique URLs com senha.

## Iniciar localmente

```powershell
npm run db:local:up
docker compose --env-file .env.postgres.local -f compose.local.yml ps
npm run db:local:migrate
npm run db:local:generate
npm run inventory:scan
```

O Prisma usa `prisma.local.config.ts`, que recusa hosts que não sejam
localhost:55432, evitando migrações acidentais no Neon. As migrações incluem
as tabelas preexistentes User/AuditLog (ainda vazias na base local) e
BriseInventoryDevice.

`npm run inventory:scan` faz um ciclo de descoberta e persiste identidades
pelo número de série/MAC. `npm run inventory:watch` repete a cada 2 minutos
enquanto o terminal estiver aberto (Ctrl+C encerra). `npm run db:local:studio`
permite visualizar os registros no Prisma Studio.

Dispositivos novos são registrados como PENDING. Conflitos de identidade
recebem status CONFLICT; eles não são automaticamente aprovados. O IP
observado pode mudar por DHCP e não deve ser tratado como autorização de
comando. Não há endpoints novos de controle nem acesso público ao banco.

## Próxima etapa

Adicionaremos validação autenticada da identidade, aprovação administrativa
e consultas do dashboard a esse inventário. Depois migraremos contas,
permissões, audit logs e a aplicação para o PostgreSQL do servidor TRE-MA,
com cópia de segurança e testes antes do corte. Nesta fase nenhuma alteração
no Neon ou na `master` é necessária.

## Inspeção do inventário pela aplicação Next.js

Com o `npm run inventory:watch` e o `npm run dev` ativos, abra
`http://localhost:3000/api/brise/local-inventory` autenticado como ADMIN.

Este endpoint **somente existe em desenvolvimento**, usa PostgreSQL local
sem consultar o Neon para dados dos equipamentos, e exige sessão com perfil
ADMIN (que ainda é validada pela base atual de usuários). Retorna `total`,
`pending`, `approved`, `conflicts`, `detectedRecently` e os registros.

`detectedRecently` significa que o broadcast foi recebido nos últimos cinco
minutos, não que o equipamento de climatização esteja ligado ou autorizado
para controle. Os anúncios UDP não são confiáveis para controle físico.

O dashboard atual e o envio de comandos **não foram alterados**. Este é o
primeiro passo seguro para exibir o inventário dinâmico, antes de criar
aprovação de identidades e ligar a leitura híbrida à lista dinâmica.

## Conciliação com os números de série da conta Cloud

A página `/admin/local-inventory` e a API
`/api/brise/local-inventory` passam a apresentar a comparação informativa
entre os números de série detectados pela LAN e os retornados por
`GET /user/devices` no Cloud.

- `matched`: mesmo número de série nas duas listas. **Não autentica MAC/IP**.
- `not_in_account`: não encontrado na lista do token Cloud consultado; pode
  estar vinculado a outra conta ou ainda não ter sido cadastrado na nuvem.
- `unavailable`: falha na consulta Cloud; não interpretamos como ausência.
- `cloudOnly`: equipamentos da conta Cloud que não responderam ao inventário
  local. Não implica defeito ou desconexão: podem estar em outro prédio/rede.

**Não ocorre aprovação automática**, alteração do inventário, liberação de
leitura com credenciais locais, nem qualquer PUT. A fase seguinte exigirá
verificação administrativa da identidade física (número de série e MAC)
antes de usar o IP observado por UDP para uma solicitação autenticada.

## Preparação para migração ao servidor TRE-MA (sem executar ainda)

1. Provisionar servidor/VM autorizada pela TI com endereço estável, energia
   protegida, backup e acesso à VLAN BRISES.
2. Fazer backup consistente do PostgreSQL Neon (users/audit) e do inventário
   PostgreSQL local, com teste de restauração em ambiente isolado.
3. Revisar usuários, privilégios, segredo de autenticação, TLS, rede e regras
   de firewall; não expor PostgreSQL nem a API local à internet pública.
4. Testar a autenticação e o histórico de auditoria no PostgreSQL de homologação;
   somente então mudar o DATABASE_URL no ambiente de implantação.
5. Testar leitura de dispositivos autorizados e falhas de rede, e planejar rollback.
6. Manter produção Vercel/Neon sem alterações até a validação pela equipe.

A página de inventário e a rota atual são intencionalmente exclusivas do
`NODE_ENV=development`; a implantação definitiva exigirá adaptação explícita
ao servidor interno com as proteções devidas.

## Diagnóstico das diferenças e ausência de detecções recentes

A conciliação agora retorna `cloud.cloudOnlySerials` e
`cloud.localOnlySerials` (somente números de série), além de
`summary.lastDiscoveryAt`, que representa a última resposta UDP
persistida. A página apresenta os identificadores para facilitar a
verificação operacional, sem concluir que os 16 dispositivos da nuvem
estejam desligados.

Quando `detectedRecently = 0`, o inventário permanece intacto.
Verifique o terminal `npm run inventory:watch` e a conexão à rede
BRISES. Se o processo tiver sido encerrado, execute-o novamente.
Nenhuma operação dessa fase aprova equipamentos ou envia comandos.

## Conciliação automática (sem aprovação manual)

A interface e a rota `/api/brise/local-inventory` agora reconhecem automaticamente
os dispositivos presentes nas listas Cloud e UDP. Para cada número de série
correspondente, fazem consulta limitada e cacheada (15 minutos) a
`GET /device/{serial}/configs` no Cloud e comparam o nome e o modelo
normalizados. Se o Cloud disponibilizar `macAddress`, `mac` ou `MAC`,
também comparam o MAC; caso contrário, a interface informa que não foi
possível verificar o MAC no Cloud.

Resultados possíveis: `metadata_matched` (nome e MAC coincidem),
`name_matched` (nome coincide; MAC não confirmado),
`serial_only` (apenas série ou configuração Cloud indisponível),
`metadata_conflict` (dados divergem), `not_in_cloud`,
`cloud_unavailable` e `blocked`.

**Não se exige aprovação administrativa para a conciliação do inventário.**
As páginas, formulário e endpoint da revisão manual foram removidos.
O registro continua persistente no PostgreSQL local, independentemente
de correspondência no Cloud. O campo interno `PENDING` do banco diz respeito
à autorização para enviar credenciais locais, não à conciliação visual.

### Limite de segurança para comunicação HTTP local

Mesmo quando número de série, nome e MAC coincidem, anúncios UDP
não são autenticados e esses campos podem ser falsificados. Portanto,
a conciliação automática **não autoriza enviar a senha HTTP Basic a um IP
descoberto por UDP, executar PUTs ou permitir controle físico**.
A leitura dinâmica autenticada será tratada separadamente com a TI
(escopo de rede autorizado, identidade/destino confiável e permissões).

Não adicionar os IPs observados ao `BRISE_LOCAL_DEVICES_JSON`
automaticamente. O inventário independe dessa lista, e o fallback
de leitura atual só usa os dispositivos previamente configurados.

## Dados de descoberta no dashboard principal (desenvolvimento)

O painel principal e a API `/api/brise/dashboard` recebem o objeto
`localDiscovery` **somente para usuários ADMIN em `next dev`**. A origem
desses metadados é o banco PostgreSQL do notebook, consultado por número de
série para os equipamentos já presentes na lista principal. Nenhum registro
puramente UDP é inserido na lista de controle. Os usuários comuns e a
produção não recebem esse campo.

O cartão mostra `Detectado nesta rede`, `Sem detecção recente`,
`Não detectado nesta rede`, `Dados locais divergentes` ou
`Descoberta sem nome validado`. A detecção recente dura cinco minutos,
e nomes do inventário e da configuração Cloud são comparados com
normalização. Isso **não muda** as leituras, a classificação ligado/
desligado, o número de aparelhos do Cloud nem o fluxo de comandos.

A Sede pode usar a rede BRISES, enquanto equipamentos do Fórum podem
estar em outras redes. `Não detectado nesta rede` nunca significa
`offline`. Se o banco local não estiver acessível, a sobreposição
é simplesmente omitida, mantendo o dashboard Cloud.

Não há novas variáveis de ambiente, migrações nem comandos HTTP para IP
descoberto nesta etapa. O monitoramento por credenciais locais dinâmicas
depende de validação segura do destino com a equipe de TI.
