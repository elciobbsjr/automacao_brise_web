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
