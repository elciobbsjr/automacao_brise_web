# Brise — fase 1: comunicação local e fallback (isolados)

Esta fase adiciona três módulos **server-only**, sem alterar as rotas públicas, o dashboard, o banco, os comandos existentes nem a implantação na Vercel.

## Módulos

- `src/lib/brise-local-api.ts`: inventário permitido e cliente HTTP Basic (`http://IP:80/api/v2/device/...`).
- `src/lib/brise-discovery.ts`: descobre dispositivos via `_brise?` no UDP 65535, sem executar comandos.
- `src/services/brise-hybrid.service.ts`: leitura Cloud → Local e PUT de parâmetros com confirmação.

O fallback só é utilizado quando `BRISE_LOCAL_FALLBACK_ENABLED=true` **e** o dispositivo está no inventário. Por padrão, permanece desativado. Nesta etapa nenhuma rota existente chama o serviço híbrido.

## Ambiente local (somente no notebook/servidor, nunca no Git)

Colocar em `.env.local` e ajustar conforme o dispositivo autorizado:

```dotenv
BRISE_LOCAL_FALLBACK_ENABLED=false
BRISE_LOCAL_USERNAME=USUARIO_DO_DISPOSITIVO
BRISE_LOCAL_PASSWORD=SENHA_DO_DISPOSITIVO
BRISE_DISCOVERY_BROADCAST=10.0.1.255
BRISE_LOCAL_DEVICES_JSON='[{"deviceId":123456,"ip":"10.0.0.20","mac":"02:00:00:00:00:01"}]'
```

Exemplo fictício; **não** publicar credenciais reais ou inventário institucional em um repositório público. Se um equipamento tiver credenciais diferentes, usar `username` e `passwordEnv` no objeto do inventário, apontando `passwordEnv` para outra variável privada do servidor. O `deviceId` é o número de série que a API Cloud utiliza.

## Validação

1. Na rede BRISES, confirmar conectividade pela porta TCP 80 e a rota `GET /api/v2/device/parameters` via PowerShell, como já testado.
2. Confirmar que o notebook pode alcançar os IPs cadastrados e que os MACs/séries conferem com a descoberta UDP. Não confiar cegamente no broadcast: as respostas UDP não são autenticadas.
3. Testar os novos módulos em ambiente Next.js local quando criarmos rotas **protegidas** de teste; não expor endpoints de descoberta ou proxy aberto à internet.
4. Só depois integrar `getBriseDeviceData` nas leituras e `updateBriseDeviceParameters` na rota de controle existente, preservando validação de entrada, funções de permissão e auditoria.

## Limites desta entrega

- A Vercel não acessa IPs privados da rede BRISES. O módulo local só funcionará no notebook ou futuro servidor interno que tenha alcance à LAN.
- O dashboard atual ainda usa `GET /user/devices` do Cloud; **não** funcionará totalmente sem internet até termos inventário persistente e banco/autenticação locais.
- O `PUT` via fallback verifica o estado antes/depois de escrever, mas a confirmação do HTTP não garante que o ar-condicionado físico executou a alteração. Também é necessário observar `GET /variables` e, em testes autorizados, o equipamento.
- Basic Auth em HTTP não cifra credenciais no tráfego. Usar apenas rede interna institucional controlada, com regras restritas por origem/destino (TCP 80), e não publicar esses IPs/serviços na internet.
- A descoberta UDP somente lista dispositivos; não altera automaticamente o IP do inventário. Preferir reserva DHCP por MAC e atualização supervisionada.
- Futuramente, avaliar credenciais por dispositivo em armazenamento seguro, sincronização e retomada de operação Cloud após falhas.

## Próxima fase

Ligar as rotas Next.js autenticadas a este serviço, primeiro apenas no notebook; adicionar a origem da resposta (`cloud`/`local`) e uma política de timeout, e testar Cloud e rede local. Não fazer merge na `master` nem publicar em produção antes de concluir os testes.

## Fase 1.1 — leituras híbridas (integração de leitura)

As leituras de `configs`, `variables` e `parameters` no dashboard e no modal agora usam `getBriseDeviceData`. A listagem `/user/devices` cai para **o inventário autorizado** quando o Cloud sofre uma falha transitória. Enquanto o fallback estiver desligado, o comportamento é essencialmente o da nuvem, sujeito a novos timeouts.

A origem predominante da leitura ao vivo é retornada em `connectionSource` (`cloud` ou `local`) e o horário em `lastSuccessfulAt`. Ainda não há um novo indicador visual; o campo poderá ser utilizado no modal numa fase posterior. Dados oriundos apenas de cache não devem confirmar que um equipamento está online.

**Atenção:** autenticação, validação de perfis, auditoria e banco Neon ainda dependem de conexão externa. Para testar a interface sem internet total, precisamos implementar PostgreSQL e autenticação locais. A listagem de fallback inclui somente os números de série autorizados no inventário configurado, não todos os dispositivos da instituição. Com o Cloud disponível, a lista original é preservada.

Os endpoints de escrita e agendamentos existentes permanecem utilizando o Cloud; **não executar comandos PUT por fallback através da interface ainda**. Não colocar segredos reais em arquivos versionados.


## Fase 1.2 — teste de leitura local sem desligar a internet

Para demonstrar a API Offline, o projeto oferece um modo de testes **somente em desenvolvimento** (`npm run dev`). Ele permite que o login e o banco Neon permaneçam acessíveis, mas prioriza a API Offline para as leituras do dashboard e do modal.

No `.env.local` (arquivo **não versionado**), usar um equipamento de testes autorizado:

```dotenv
BRISE_LOCAL_FALLBACK_ENABLED=true
BRISE_LOCAL_READ_PREFERRED=true
BRISE_LOCAL_USERNAME=USUARIO
BRISE_LOCAL_PASSWORD=SENHA
BRISE_DISCOVERY_BROADCAST=10.11.167.255
BRISE_LOCAL_DEVICES_JSON='[{"deviceId":105715,"ip":"10.11.166.58","mac":"04:B2:47:89:DE:24"}]'
```

O exemplo mostra a identificação de um equipamento já consultado; use somente em ambiente interno com autorização da equipe responsável. O campo de senha deve ser substituído localmente e nunca compartilhado. Não crie entradas duplicadas no arquivo.

1. Conectar o notebook à rede BRISES e testar acesso à porta 80.
2. Executar `npm run dev`, entrar na aplicação normalmente e abrir o dashboard.
3. Abrir a aba Rede do navegador e inspecionar a resposta autenticada `GET /api/brise/dashboard`; o dispositivo cadastrado deverá exibir `connectionSource: "local"` e os dados atuais de `variables`/`parameters`.
4. Se o IP estiver inacessível, o modo de teste mostrará erro de leitura, sem alterar o ar-condicionado. Não desconectar a internet para este teste: login e Neon ainda necessitam de conectividade.
5. Após validar, configurar `BRISE_LOCAL_READ_PREFERRED=false` e reiniciar o servidor. Em uso normal, o Cloud permanece prioritário e o local só atua quando configurado e em falhas elegíveis.

**Não clicar nos botões de controle durante estes testes.** Esta etapa não altera as rotas de escrita: elas seguem usando exclusivamente Cloud. O modo preferencial só é considerado quando `NODE_ENV=development` e ambas as flags são verdadeiras; não afeta o build de produção.
