# Brise/Semeq — operação portátil sem internet (notebook)

Estas alterações estão apenas na branch `feature/brise-hybrid-local`.
A versão de produção na Vercel e o banco Neon não são alterados.

## Pré-requisitos iniciais

- Node.js e npm, dependências já instaladas no notebook.
- Docker Desktop com imagem PostgreSQL já baixada (não é necessário
  acesso à internet para inicializar uma imagem previamente instalada).
- Arquivos locais `.env.local` e `.env.postgres.local` já configurados
  com `BRISE_LOCAL_DATABASE_URL` e `BRISE_DB_PASSWORD`.
- Credenciais Brise locais `BRISE_LOCAL_USERNAME` e
  `BRISE_LOCAL_PASSWORD` no `.env.local` (nunca fazer commit).
- Notebook na mesma sub-rede (ou com acesso UDP/HTTP permitido) dos
  equipamentos que deseja descobrir.

## Inicialização com um comando

```powershell
npm run local:start
```

O comando inicia o Docker Desktop se necessário (Windows), sobe
PostgreSQL, aplica migrações, gera Prisma Client, solicita cadastro do
primeiro ADMIN local (uma única vez, senha mascarada), ativa
`inventory:watch` e inicia o Next.js.

Abra `http://localhost:3000/login` e use o ADMIN local criado.
As contas do Neon NÃO são copiadas, e seus usuários e senhas não são
alterados. Os administradores locais poderão cadastrar outros usuários.

O `local:start` força flags apenas para seus processos filhos:
`BRISE_LOCAL_RUNTIME_ENABLED=true`,
`BRISE_LOCAL_PROTOTYPE_ENABLED=true`,
`BRISE_LOCAL_FALLBACK_ENABLED=true`,
`BRISE_LOCAL_READ_PREFERRED=true` e
`BRISE_LOCAL_WRITE_MODE=local`.

Isso permite autenticação, auditoria e leitura/controle na LAN mesmo sem
internet. Os comandos continuam exigindo ações explícitas nas telas.
Na falta de destino LAN válido para um equipamento Cloud, a rota tenta
Cloud, e o usuário verá falha se não houver internet.

## Descoberta automática ao trocar de rede

O worker calcula broadcast a partir das interfaces IPv4 privadas ativas,
sem utilizar `BRISE_DISCOVERY_BROADCAST`, SSID, CIDR ou IP fixos. Faz
nova busca a cada 30 segundos. Ele registra a interface pela qual o
equipamento respondeu e consulta somente dispositivos descobertos
recentemente nessa rede.

No modo online: o dashboard lista Cloud + Brises da LAN atual (sem duplicar).
No modo offline: lista **somente** Brises detectados recentemente em interfaces
ativas da rede atual. Os equipamentos de outras redes continuam salvos no
banco, mas não aparecem como disponíveis quando estão inacessíveis.

Não é obrigatório preencher `BRISE_LOCAL_DEVICES_JSON` ou
`BRISE_LOCAL_ALLOWED_CIDRS` no modo portátil. As redes virtuais comuns
(Docker, WSL, VPN) são ignoradas pelo descobridor.

Dispositivos em uma sub-rede remota (como outra VLAN/Fórum) não
respondem normalmente a broadcasts da rede atual: precisam de um
agente local ou configuração da rede da TI na implantação futura.

## Diagnóstico e testes

```powershell
npm run local:check
npm run local:test
```

Em um navegador autenticado como ADMIN, consultar
`http://localhost:3000/api/brise/local-status`.

Roteiro:
1. Com internet, abrir o dashboard e conferir Cloud + LAN.
2. Desconectar **apenas a internet**, mantendo a conexão LAN com o Brise.
3. Abrir uma janela anônima e fazer login com a conta ADMIN local.
4. Verificar que só aparece o equipamento da LAN atual.
5. Testar leitura; executar um comando somente em equipamento de teste.
6. Conectar o notebook a outra LAN e verificar atualização automática
   em até algumas buscas, sem alterar `.env.local`.
7. Reconectar a internet e confirmar a volta dos equipamentos Cloud.

Se o dashboard não listar o Brise, conferir saída do worker, firewall
UDP 65535 e HTTP porta 80, interface ativa e se o equipamento responde.

## Limitações e escopo

A operação portátil requer Docker e Next.js rodando no notebook; não
equivale a abrir o sistema se o processo estiver desligado. Os backups
do PostgreSQL local ainda serão necessários antes da implantação.

O modo portátil pode enviar comandos a aparelhos físicos descobertos via
UDP, dentro da rede conectada. UDP/MAC não é autenticação criptográfica,
e HTTP Basic não protege a senha contra interceptação na LAN. Usar em
ambiente de desenvolvimento sob autorização, preferencialmente com Brise
de bancada; implantação institucional exigirá avaliação da TI.
