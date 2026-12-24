<p align="center"><img src="docs/elo.png" width="128" alt="Ícone do Elo"></p>

<h1 align="center">Elo</h1>

<p align="center">O app Android que liga a Amazfit Band 7 ao celular, e os apps da pulseira que dependem dele.</p>

Este repositório tem apps próprios para a **Amazfit Band 7** (Zepp OS 1.0) e o **Elo**, um app Android que liga a pulseira ao celular.

A pulseira não tem internet, GPS nem acesso aos outros apps do celular. Por isso, cada app da pulseira só mostra a tela e manda pedidos, e quem faz o trabalho é o Elo no celular: controlar o player, ler as mensagens do WhatsApp, Telegram, Instagram e Discord, falar com o OsmAnd, acompanhar entregas e corridas, virar teclado do PC nas apresentações, receber os avisos do Claude Code.

```
 Band 7 (app da pulseira)
     │  Bluetooth, pelo app Zepp
     ▼
 "side service" do app, rodando dentro do Zepp no celular
     │  HTTP em 127.0.0.1:8765
     ▼
 Elo (Android) ──► players de música, WhatsApp, Telegram, Instagram, Discord, OsmAnd, apps de vídeo
     ▲
     │  HTTP na rede local / Tailscale, porta 8766, com token
 PC (hooks do Claude Code)
```

## Apps da pulseira

| | App | Pasta | Para que serve |
|---|---|---|---|
| <img src="band/avisos/assets/band7/icon.png" width="40"> | **Avisos** | `band/avisos/` | Central de notificações: cada aviso abre o app certo |
| <img src="band/pulso/assets/band7/icon.png" width="40"> | **Pulso** | `band/pulso/` | Controle de música |
| <img src="band/claude/assets/band7/icon.png" width="40"> | **Claude** | `band/claude/` | Avisos e uso do plano do Claude Code; responder pedidos pela pulseira |
| <img src="band/recado/assets/band7/icon.png" width="40"> | **Recado** | `band/recado/` | Ler e responder conversas do WhatsApp, Telegram, Instagram e Discord |
| <img src="band/role/assets/band7/icon.png" width="40"> | **Rolê** | `band/role/` | Controle remoto de vídeos curtos (Shorts, Reels, TikTok) |
| <img src="band/rumo/assets/band7/icon.png" width="40"> | **Rumo** | `band/rumo/` | Navegação a pé, de bike ou de carro, curva a curva, com o OsmAnd |
| <img src="band/pedido/assets/band7/icon.png" width="40"> | **Pedido** | `band/pedido/` | Entregas, corridas e encomendas em andamento |
| <img src="band/palco/assets/band7/icon.png" width="40"> | **Palco** | `band/palco/` | Passador de slides para qualquer PC, com cronômetro |
| <img src="band/trama/preview.png" width="40"> | **Trama** | `band/trama/` | Watchface pérola e prata, com um toque de cor |

### Avisos: central de notificações

- A lista de notificações da pulseira só deixa apagar. O Avisos junta as mensagens novas do Recado, as mudanças do Pedido e os avisos do Claude, e **tocar num aviso abre o app certo**, já na conversa, no pedido ou no aviso. Ao voltar, aparece a lista daquele app.
- **Avisar pelo Elo:** no Elo dá para escolher apps (WhatsApp, iFood, Uber...) para os quais o próprio Elo manda um aviso curto a cada mensagem ou pedido novo. Aí, no Zepp, esses apps podem ser desligados e só o Elo fica ligado: a pulseira continua vibrando, uma vez por aviso e sempre no mesmo formato.
- O Avisos não substitui a lista do sistema: no Zepp OS 1.0, um app da pulseira só roda quando está aberto, então quem faz a pulseira vibrar continua sendo a notificação do Zepp.

### Pulso: música

- Funciona com **qualquer player**: Symfonium, Gramophone, Spotify, YouTube Music, VLC... Por padrão, controla o que estiver tocando. No Elo dá para fixar um player.
- Na pulseira: capa do álbum, título, artista, barra de progresso, tocar/pausar, anterior/próxima, volume e **letra sincronizada**. A letra vem das tags do arquivo, de um `.lrc` ao lado ou do LRCLIB.
- **Biblioteca** (deslize para cima): navega na biblioteca do próprio player quando ele permite, como o Symfonium. Quando ele não permite, como o YouTube Music e o Gramophone, entra a **Biblioteca do celular**: artistas, álbuns e músicas salvos no aparelho, lidos pelo Elo.

### Claude: Claude Code no pulso

- Mostra os avisos do Claude Code no PC: quando ele termina, quando pede permissão, quando está esperando.
- Mostra o uso do plano (janela de 5 h e semana) com a hora em que cada uma renova.
- Com **"Responder pela pulseira"** ligado, os pedidos de permissão (**Permitir / Negar / Responder no PC**) e as perguntas do Claude Code aparecem na pulseira e podem ser respondidos lá.
- Funciona fora de casa pelo Tailscale. O script do PC tenta cada endereço configurado em ordem.

### Recado: WhatsApp, Telegram, Instagram e Discord

- Lê as conversas pelas **notificações** desses apps. Não usa biblioteca não oficial, então não há risco de banimento.
- Cada conversa mostra de qual app veio (**W** verde, **T** azul, **I** rosa, **D** roxo). No Elo dá para desligar cada app.
- No Instagram e no Discord, só entram as notificações em formato de conversa. Curtidas, comentários e outros avisos ficam de fora.
- Responde com **respostas prontas** (editáveis no Elo) ou com um **teclado de celular antigo** (T9, com acentos).
- Só dá para responder enquanto a notificação da conversa estiver no celular, que é quando o app oferece a resposta rápida.

### Rolê: vídeos curtos

- O vídeo continua no celular e a pulseira vira um controle remoto: **próximo**, **anterior**, **pausar**, **curtir** e volume.
- Tem dois modos: **botões** ou **gestos**. No modo gestos, deslizar troca de vídeo, um toque pausa e dois toques curtem.
- O Elo faz os gestos na tela com um serviço de **acessibilidade**, que só age no YouTube, Instagram, TikTok e Kwai.

### Rumo: navegação a pé, de bike ou de carro

- Quem calcula a rota é o **OsmAnd**, com os **mapas offline**. O Elo conversa com ele pela interface oficial (AIDL).
- Na pulseira: lugares salvos (adicionados no Elo) ou busca pelo teclado T9, e depois a tela de navegação com **seta da próxima curva**, distância, nome da rua e quanto falta (distância e tempo).
- Três modos, escolhidos na pulseira ou no Elo: **a pé**, **bike** e **carro**. O OsmAnd usa o perfil correspondente, e o aviso de curva vem mais cedo quanto mais rápido for o modo (40 m, 90 m e 250 m).
- **Vibração simples:** uma vibração antes de cada curva e outra ao chegar.
- **Vibrar a direção:** o número de vibrações diz a manobra, sem precisar olhar: 1 esquerda, 2 direita, 3 retorno, 4 rotatória, e uma vibração longa ao chegar. Vem um aviso antes da curva e outro na hora de virar (12 m, 25 m e 60 m).

### Pedido: entregas e corridas

- Acompanha os pedidos pelas **notificações** do iFood, Rappi, Uber Eats, Uber, 99, inDrive, Mercado Livre, Shopee, Amazon e AliExpress. No Elo dá para desligar cada app.
- Na pulseira: a lista do que está em andamento ("Saiu para entrega", "Motorista a 3 min"), com barra de progresso quando o app informa. Tocar num pedido mostra o status completo e as etapas com horário.
- Os apps reescrevem a mesma notificação a cada etapa, e o Zepp não repassa isso. Então o Elo manda um **aviso curto a cada mudança** e a pulseira vibra (dá para desligar no Elo).
- Promoções e cupons desses apps ficam de fora. Pedidos encerrados somem depois de 6 horas.

### Palco: passador de slides

- O celular aparece para o PC como um **teclado Bluetooth LE** (HID over GATT). Funciona em qualquer PC ou Mac e em qualquer programa de apresentação, **sem instalar nada no PC**: é só parear uma vez, como um teclado.
- Na pulseira: **Próximo** e **Anterior** (setas, ou deslizar para cima e para baixo), **Tela preta** (B), **Iniciar** (F5) e **Sair** (Esc), mais a contagem de slides.
- **Cronômetro** na própria pulseira, com o tempo ajustável. Vibra quando faltam 5 min, 1 min e quando o tempo acaba. Ele continua contando se você sair do app.
- O celular só fica visível como teclado enquanto o Palco está aberto na pulseira ou no Elo (e por 5 min depois), e não fica visível com um PC conectado.
- É BLE e não o perfil de teclado Bluetooth clássico, porque muitos celulares (o Moto g84, por exemplo) vêm com esse perfil desligado.

## Elo (app Android)

Fica em `android/`. É escrito em Kotlin, **sem dependências**, com minSdk 31.

- Roda como serviço em primeiro plano, com um servidor HTTP em `127.0.0.1:8765` para os apps da pulseira e outro em `0.0.0.0:8766` (com token) para o PC.
- A tela inicial lista os apps da pulseira com o estado de cada um. Tocar num app abre as configurações dele: player fixo, respostas prontas, lugares salvos, permissões...
- Permissões usadas (cada tela do app explica para que serve cada uma):
  - **Acesso às notificações:** controlar os players, ler as mensagens do Recado e acompanhar os pedidos do Pedido.
  - **Música e arquivos:** Biblioteca do celular e letras.
  - **Sobrepor a outros apps:** abrir uma música no player a partir da pulseira.
  - **Acessibilidade:** os gestos do Rolê.
  - **Bluetooth (dispositivos por perto):** o teclado do Palco.
  - **Bateria sem restrição:** para o Android não fechar o Elo.
- `android/osmand-api/` é uma cópia da interface AIDL do OsmAnd. A origem está em `android/osmand-api/README.md`.

## Ferramentas

- `tools/pulso-claude.py`: hooks e statusLine do Claude Code que enviam avisos e uso do plano ao Elo e esperam a resposta da pulseira. A configuração fica em `~/.config/pulso/config.json` (token e endereços do celular), fora do repositório.
- `tools/make_icon.py`: gera os ícones dos apps.
- `tools/make_turns.py`: gera as setas de curva do Rumo.
- `tools/qr-page.js`: compila todos os apps da pulseira e gera `band/qr.html`, uma página com o QR code de instalação de cada um.

## Como compilar e instalar

As ferramentas ficam no `mise.toml` (Node 22, Gradle). A JDK 21 e o Android SDK precisam estar instalados.

**Elo (celular, via USB):**

```sh
cd android
mise exec -- gradle assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

**Apps da pulseira:** o `zeus` (zeus-cli) precisa estar logado, e o modo de desenvolvedor precisa estar ativo no app Zepp (Perfil → Band 7 → Modo de desenvolvedor).

```sh
cd band/rumo            # ou qualquer outra pasta em band/
npm install             # na primeira vez
mise exec -- zeus preview
```

Depois, leia o QR code no app Zepp. Para gerar os QR codes de todos os apps de uma vez, numa página só (valem por 7 dias):

```sh
mise exec -- node tools/qr-page.js          # ou só alguns: node tools/qr-page.js rumo palco
```

Cada app tem um App ID registrado no console.zepp.com, guardado no `app.json`.

## Detalhes da Band 7 aprendidos no caminho

- Apagar um widget dentro do próprio clique trava a pulseira. A remoção precisa ser adiada uns 30 ms com `timer.createTimer`.
- `hmUI.getTextLayout` deixa o app todo preto. O ajuste de texto usa uma estimativa.
- Parâmetros de página chegam como texto JSON e precisam passar por `JSON.parse`.
- Várias navegações seguidas empilham páginas e podem travar a pulseira. Por isso existe o `utils/nav.js`, que ignora toques repetidos.
- Capas de álbum funcionam como TGA de 256 cores escrito pelo app em tempo de execução.
- Apps de desenvolvedor aparecem como "NULL" na lista de apps do Zepp. É normal.

## Licença

[GPLv3](LICENSE). Quem distribuir uma versão modificada precisa publicar o código dela sob a mesma licença.

`android/osmand-api/` é código do [OsmAnd](https://github.com/osmandapp/OsmAnd) e segue a licença do OsmAnd. "Claude" e o mascote usado no ícone do app Claude são marcas da Anthropic. Este é um projeto pessoal, sem ligação com a Anthropic, a Zepp/Amazfit, o WhatsApp ou o OsmAnd.
