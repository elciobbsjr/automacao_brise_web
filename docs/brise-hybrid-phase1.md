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
