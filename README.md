# JogosDaqui 🎮

Portal de jogos estilo loja: **vários jogos num link só**, com **conta
única** do jogador e **ranking separado por jogo**. Visitante joga sem
conta; quem faz login envia a pontuação pro ranking daquele jogo.

Stack grátis, sem cartão: **Cloudflare Pages** (hospedagem + API em Pages
Functions) + **Neon** (banco Postgres) + **Cloudflare Workers com Durable
Object** (servidores de sala multiplayer do Labirinto Online e do Tiro
no Prédio, um Worker separado pra cada jogo).

## Jogos

| Jogo | Rota | Slug no ranking |
| --- | --- | --- |
| 🎯 Mira Certeira (tiro, Velho Oeste) | `/jogos/mira-certeira/` | `mira-certeira` |
| 🏎️ Velocidade Máxima (corrida pseudo-3D) | `/jogos/velocidade-maxima/` | `velocidade-maxima` |
| 🌳 Floresta Aberta (mundo aberto 3D) | `/jogos/floresta-aberta/` | `floresta-aberta` |
| 🌀 Labirinto Online (corrida multiplayer) | `/jogos/labirinto-online/` | `labirinto-online` |
| 🏢🏘️⚓ Tiro no Prédio (FPS online, prédio + favela + porto) | `/jogos/tiro-no-predio/` | `tiro-no-predio` |
| 💨 Marcos e o Peido de Sovaco (oculto do catálogo, só link direto; rodada de 30s) | `/jogos/peido-de-sovaco/` | `peido-de-sovaco` |

O catálogo (home `/`) tem busca, categorias (Tiro/Corrida/Aventura/Online/
Diversão) e cards com capa desenhada em SVG. Nos seis jogos o fluxo é o
mesmo: entrada em pé com **Jogar sem conta / Criar conta / Entrar**, e o
pedido pra virar o celular de lado só aparece depois de tocar em Jogar
(exceto no Marcos, que é em pé mesmo e não pede pra virar). No Tiro no Prédio, se a
pessoa já estiver com o celular deitado, a entrada ocupa a tela toda em duas
colunas compactas (nome + cenários à esquerda, sala + ações à direita), com
rolagem interna — nada cortado (correção de 28/12/2026).

**Floresta Aberta** é um mundo aberto 3D (Three.js via CDN cdnjs, com
mensagem clara se a biblioteca não carregar; o service worker guarda a
biblioteca em cache na primeira visita com rede). Rio com ponte, aldeia
indígena, posto da polícia ambiental, acampamento madeireiro com caminhão,
área de replantio, animais, ciclo dia/noite e minimapa. Na entrada a
pessoa escolhe o personagem — madeireiro ilegal, polícia ambiental, índio
ou onça-pintada — cada um com missão de 3 objetivos e depois modo livre.
Controles: joystick virtual + arrastar pra olhar + botões correr/pular/ação
no celular; WASD + mouse no PC. Qualidade adaptativa (Automática/Alta/
Baixa na pausa): em aparelho fraco reduz resolução e desliga sombras, e se
o FPS cair o modo Automático reduz sozinho.

**Labirinto Online** é a corrida multiplayer em tempo real: labirinto 3D
25×25 células gerado por seed (o servidor de sala sorteia a seed de cada
corrida e todos geram o mesmo labirinto — o código de geração é idêntico
no cliente e no servidor, `labirinto.js`). Sala pública automática (até
20 jogadores; se lotar, cai na próxima) ou sala privada por código de 5
letras. Lobby com lista de jogadores e botão Pronto: com 2+ todos prontos,
contagem de 3s e largada junta; sozinho, corrida contra o relógio com 3
robôs locais 🤖 (marcados no HUD, não contam pra colocação oficial).
Personagens visíveis um ao outro com nome flutuante e interpolação,
posição estimada ao vivo (distância restante pelo caminho), minimapa
parcial (só arredores revelados), portal de saída brilhante com feixe de
luz, pódio no fim e botão correr de novo (nova seed). Depois que o 1º
chega, os outros têm 1 minuto; teto de 10 min por corrida. O servidor
valida movimento (velocidade máxima, sem atravessar parede, chegada só na
célula de saída). Entrada em pé com nome do jogador (pré-preenchido se
logado) e escolha de sala; virar de lado só na corrida — e o online não
pausa, a tela de virar avisa.

**Pontos do Labirinto Online** (recalculados no servidor do portal):
base pela colocação (1º=5000, 2º=4200, 3º=3600, 4º=3100, 5º=2700,
6º=2400, 7º=2150, 8º=1950, 9º=1800, 10º=1650, depois −100 por posição,
piso 600; corrida solo vale base fixa de 2500) + 10 pontos por segundo
abaixo de 150s (teto 1200). Mapeamento nas colunas de `scores`:
`wave` = colocação, `shots` = jogadores na corrida, `hits` = 1 (chegou),
`headshots` = 1 se venceu com adversários, `kills` = jogadores vencidos.

**Tiro no Prédio** é o FPS online em primeira pessoa, com **três
cenários** escolhidos na tela de entrada: o 🏢 **prédio** de dois
andares (lobby com recepção e vão aberto, escritórios, sala de reunião
de vidro, arquivo com estantes, copa, núcleo de elevadores, duas
escadas largas, mezanino com guarda-corpo de vidro e ponte sobre o
lobby, à noite) e a 🏘️ **favela** no morro ao fim de tarde (casas
coloridas empilhadas em terraços, becos e escadarias ligando os níveis,
lajes acessíveis com caixa d'água, rua principal com mercadinho e
barzinho, pracinha com campinho, grafite, varais, fios, antenas e pipas
no céu dourado) e o ⚓ **porto** de contêineres ao fim de tarde (pedido
de 27/12/2026, 22:48: doca com fileiras e pilhas coloridas formando
corredores e labirinto, contêineres abertos como passagem, guindastes de
pórtico com carga suspensa, navio cargueiro atracado com convés acessível
por duas passarelas, água com brilho, armazém com interior, empilhadeiras,
torres de iluminação e gaivotas; torres de escada levam aos topos das
pilhas subindo andando). **Upgrade do Porto** (27/12/2026, 23:01,
gráfico + estrutura): contêineres com ferrugem escorrendo, códigos
variados, cantoneiras e rugosidade; pátio com óleo, marcas de pneu,
rachaduras, números de vaga e poças refletindo o céu; navio com casco
enferrujado, linha d'água, cabos de amarração nos cabeços e espuma;
água ondulando (normal map animado); guindastes treliçados; armazém
com prateleiras, luminárias penduradas e portas de enrolar com lâminas.
Estrutura: **pontes entre topos** de pilhas (rota alta norte 4↔12↔20,
sul e convés), **passarelas altas** do topo do pátio direto pro topo
dos contêineres do navio, rampa do cais pra rota alta, rampas pros
topos do sul, rampa do convés pro contêiner oeste, **mezanino** no
armazém com rampa interna, **terceira porta** (oeste) e **escada
externa pro telhado** do armazém, barreiras de concreto de cobertura
nas áreas abertas e nascimentos mais protegidos; rede dos robôs
atualizada (203 nós, tudo conectado) e testes das rotas novas
subindo andando. Sala pública separa os cenários (a do prédio
mantém os nomes antigos `publica`/`publica-2` pra cliente em cache não
quebrar; a da favela é `publica-favela` e a do porto é `publica-porto`); sala com código nasce no cenário de quem
criou e quem entrar pelo código cai no mesmo cenário (o servidor decide
e informa o cliente, que troca a cena). **Criar sala** (👥, sem conta):
a pessoa coloca o nome, escolhe o cenário e gera o **link da sala**
(`?sala=ABCDE&cenario=favela`, lógica pura em `sala-link.js`) com botões
de copiar/compartilhar (`navigator.share` com texto pronto); quem abre
o link cai direto na entrada daquela sala, cenário travado no do
criador, só coloca o nome (lembrado no aparelho) e entra — sem digitar
código. No menu de pausa, “Compartilhar link da sala” manda de novo sem
sair da partida. Por baixo é a mesma sala com código do servidor; se
todo mundo sair, o link continua valendo e quem abrir recria a sala no
mesmo cenário. Link inválido ou sala lotada mostram mensagem clara com
caminho pra sala pública. **Sala criada/código é privada e sem robôs**
(pedido de 27/12/2026, 22:47): só entra quem recebeu o link/código; o
servidor garante pela nome da sala (`codigo-*` nunca spawna robô, nem
recriada pelo link). Sozinho, o criador espera andando pelo cenário com
aviso “⏳ Aguardando amigos…” e botão de compartilhar, sem cronômetro; a
partida só começa com o 2º humano e, se voltar a ficar 1 só, o
cronômetro pausa (placar intacto) e retoma quando outro amigo entrar. Ranking é o mesmo pros três cenários. Gráficos "ultra" dentro do que um jogo de navegador no celular
aguenta: materiais PBR com texturas procedurais em alta resolução
(cor + normal + rugosidade gerados em canvas), reflexo de ambiente da
cidade noturna (PMREM) em vidro/metal/piso polido, fachada de vidro de
verdade com caixilhos e a cidade viva lá fora (prédios com janelas
acesas, ruas, postes, lua e estrelas), iluminação cinematográfica
(luar com sombra suave entrando pela fachada, foco quente no lobby,
halos de luz, feixes volumétricos leves e poeira no ar), detalhes
instanciados (monitores com tela de verdade, teclados, cadeiras de
escritório, plantas com folhas, extintor, bebedouro, quadros,
interruptores, dutos), personagens e arma detalhados e efeitos por
material (faísca em metal, estilhaço em vidro, poeira em parede,
marcas de tiro temporárias, fumaça do cano e cápsulas ejetando).
Qualidade no menu: **Automática** (padrão; começa no melhor nível
provável do aparelho, sobe até o Ultra se o FPS sobrar e desce sozinha
se cair), **Ultra ✨** (máximo, com guarda de FPS contra travar),
**Alta** e **Baixa** — resolução interna, sombra, luzes e detalhes
escalam por nível. Sala pública (até 12) ou código de 5 letras, partida mata-mata:
primeiro a **15 abates** ou quem liderar em **5 minutos**; morte e
renascimento em 3s com escudo de nascimento, placar ao vivo, pódio e
jogar de novo. Na **sala pública**, sozinho ou com pouca gente, robôs 🤖
marcados completam até 6 combatentes e saem conforme humanos entram;
na sala criada/código, nada de robô — só quem entrou pelo link/código. Controles: joystick
esquerdo anda em todas as direções (frente, ré e strafe) sem virar a
câmera, arrastar à direita mira, botões grandes e rotulados de
**ATIRAR** (segurar), **⬆️ PULAR**, **RECARREGAR** e **🏃 CORRER**
(liga/desliga; empurrar o joystick até o fim também corre), todos com
captura de ponteiro pra multitoque firme (andar + mirar + atirar +
pular ao mesmo tempo). As zonas são separadas por dedo
(`criarGestorToques` em `controles.js`, correção de 27/12/2026): toque
que começa na metade esquerda é só joystick e nunca gira a câmera nem
arrasta a mira (que fica fixa no centro, só abre ao mover/atirar),
toque na metade direita fora dos botões é só mirar e cada botão captura
o próprio dedo — a área de mira/tiro fica sempre no lado direito, sem
inércia de câmera ao soltar o dedo de mirar. O cluster de botões é
ancorado no canto inferior direito (`margin-left: auto`, CORRER dentro
dele) pra não pular pra esquerda quando o joystick flutua ao andar —
bug do print de 27/12/2026; no PC, WASD + mouse (clique atira), R, Espaço,
Shift corre, Tab placar. **Upgrade visual estilo CS 1.6 remasterizado**
(27/12/2026, só visual/HUD — mecânica, controles, mapas e balanceamento
intactos): HUD clássico com radar verde circular em cima à esquerda,
vida e munição grandes em âmbar nos cantos de baixo, mira verde que abre
ao mover/atirar, killfeed/placar militares; arma grande no canto inferior
direito com **mãos de luva inteiras** (esquerda no guarda-mão, direita no
punho, manga oliva), recarga animada com o carregador saindo na mão;
personagens de uniforme militar oliva/cáqui (cor do jogador no colete);
favela com clima arenoso/dourado e céu azul natural, oclusão de ambiente
falsa (sujeira assada nas texturas + sombras de contato fundidas) e
anisotropia máxima do aparelho.
**Escada sobe andando, sem pular**: a física dos mapas tem step-up
(degrau/muretinha alcançável sobe no passo) e os degraus não bloqueiam
o corpo — correção de 27/12/2026 depois do teste no Redmi, quando
degraus, postes no meio dos becos, lojas na boca das escadarias e
escadas de laje com base flutuante travavam o jogador; o servidor aceita
o apoio da escada em vez de corrigir o jogador de volta (sem
rubber-band, teleporte continua recusado). Pulo com buffer + coyote
(~1,25m) pra subir em caixa/sofá/laje baixa e mira assistida leve.
O servidor de sala é a autoridade do combate: valida velocidade e
colisão do movimento, cadência e munição, e traça cada tiro contra o
mesmo mapa do cenário (`predio.js`/`favela.js`/`porto.js`, cópias idênticas nos
dois lados); os robôs navegam pelos nós de cada mapa (becos, escadarias
e lajes na favela).

**Pontos do Tiro no Prédio** (recalculados no servidor do portal):
300 por abate + 50 por headshot (teto de 2 por abate) + 1000 por vencer
com adversários + 25 por vida guardada (10 − mortes, piso 0). Teto
8250. Mapeamento nas colunas de `scores`: `wave` = colocação,
`shots`/`hits`/`headshots`/`kills` = tiros/acertos/headshots/abates.

**Pontos da corrida** (recalculados e validados no servidor):
base pela posição final (P1=5000, P2=4200, P3=3600, P4=3000, P5=2500,
P6=2000, P7=1500, P8=1000) + 10 pontos por segundo abaixo de 180s
(teto 1500) + 25 por ultrapassagem (teto 500).

**Pontos da Floresta Aberta** (recalculados no servidor a partir da
contagem de cada ação): árvore derrubada 40, tora entregue 80, prisão 120,
animal libertado 100, muda plantada 50, açaí colhido 30, animal curado 90,
invasor espantado 70, caça 110, beber água 20 — mais 150 por objetivo da
missão concluído e 500 de bônus ao completar os 3 objetivos. Cada
personagem só pontua nas ações do próprio papel, os objetivos são
conferidos contra as contagens e há teto de ações por tempo de sessão.
A pontuação é enviada ao completar a missão e/ou ao encerrar a sessão
(botão 🏁); continuar explorando depois pode enviar de novo se crescer.
Mapeamento nas colunas de `scores`: `wave` = personagem (1 madeireiro,
2 polícia, 3 índio, 4 onça), `shots`/`kills` = ações totais,
`hits` = objetivos concluídos, `headshots` = 1 se completou a missão.

**Marcos e o Peido de Sovaco** é o jogo de diversão em pé (retrato): o
Marcos (menino moreno, uns 7 anos, cabelo crespo, desenhado em SVG)
fica no centro da tela com a mão encaixada embaixo do braço e o botão
grande **PEIDAR COM O BRAÇO** embaixo bombeia o outro braço por cima
da mão — sai som de peido sintetizado (WebAudio em camadas: tipos
variados sem repetir — grave longo, curto e agudo, molhado
borbulhando, trombeta/trovão — com flutter irregular, ruído filtrado,
"pfft" final, compressor e reverb curto de sala), nuvem verde do
sovaco, ele treme e aperta os olhos. Rodada de **30 segundos** com
contagem regressiva: tocar rápido sobe o combo (até x10), segurar
bombeia sem parar, a cada 10 peidos sai o **super peidão**. No fim,
pontos/peidos/melhor combo/super peidões e botões **Salvar no
ranking** e **Jogar de novo**; visitante joga sem conta e, se entrar
ou criar conta logo depois da rodada, a pontuação pendente é enviada
sozinha (padrão do `conta.js`). Entrada em pé grande; com o celular
deitado, a entrada ocupa a tela toda em duas colunas compactas, sem
cortar nada (mesmo padrão do Tiro no Prédio).

**Pontos do Peido de Sovaco** (recalculados no servidor do portal):
cada peido vale **10 × combo** e o super peidão **100 × combo**. O
cliente manda peidos, melhor combo e as somas de combo (total e só
dos supers) e o servidor confere `score = 10·somaCombos +
90·somaCombosSuper`, com os limites da mecânica (rodada de 30s, no
máximo 240 peidos = 8/s, combo sobe no máximo +1 por peido até x10,
somas dentro do alcançável). Mapeamento nas colunas de `scores`:
`wave` = melhor combo, `shots`/`kills` = peidos,
`hits`/`headshots` = super peidões.

## Estrutura

- `public/index.html`, `portal.css`, `portal.js` — catálogo do portal
- `public/jogos/<slug>/` — cada jogo (HTML/CSS/JS; Mira Certeira e
  Velocidade Máxima em canvas sem assets externos, Floresta Aberta e
  Labirinto Online em Three.js via CDN)
- `worker-labirinto/` — servidor de sala do Labirinto Online (Worker +
  Durable Object SQLite-backed, WebSocket Hibernation): `src/index.js`
  (transporte/rotas), `src/sala.js` (lógica da sala, testável em Node),
  `src/labirinto.js` (geração determinística, cópia idêntica à do cliente)
- `worker-tiro/` — servidor de sala do Tiro no Prédio (mesmo padrão,
  Worker separado): `src/sala.js` (combate autoritativo + robôs +
  cenário da sala), `src/predio.js`, `src/favela.js` e `src/porto.js`
  (mapas dos três cenários, cópias idênticas às do cliente)
- `public/shared/conta.js` + `conta.css` — conta única, modais de
  login/cadastro e ranking por jogo, compartilhados por todas as páginas
- `public/manifest.webmanifest`, `sw.js`, `icons/` — PWA do portal
  (manifest com atalhos pros jogos e ícones 192/512 + maskable; service worker
  network-first com pré-cache dos jogos; a API `/api/` nunca é cacheada
  e WebSocket não passa pelo service worker)
- `public/shared/instalar.js` — botão/banner "📲 Instalar o app" no
  catálogo e na entrada do Tiro no Prédio (prompt do navegador quando
  disponível, instrução pelo menu do Chrome quando não; some se já
  instalado e não insiste por 30 dias se dispensar)
- `functions/api/[[path]].js` — API: cadastro, login, conta, pontuação, ranking
- `functions/_lib.js` — senha (PBKDF2), sessão (JWT), whitelist de jogos e
  validações anti-abuso por jogo (incl. a fórmula de pontos da corrida)
- `schema.sql` — tabelas `users` e `scores` (com `scores.game`) pra banco novo
- `migration-jogosdaqui.sql` — migração idempotente pro banco que já existe
- `migration-floresta-aberta.sql` — idem, libera o slug `floresta-aberta`
- `migration-labirinto-online.sql` — idem, libera o slug `labirinto-online`
- `migration-tiro-no-predio.sql` — idem, libera o slug `tiro-no-predio`
- `migration-peido-de-sovaco.sql` — idem, libera o slug `peido-de-sovaco`
- `tests/` — testes do que roda sem banco (`npm test`)

## API

- `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout`
- `GET /api/me` — conta + melhor pontuação/posição **por jogo** (`porJogo`)
  + histórico (campos legados `best`/`pos` = Mira Certeira)
- `POST /api/scores` — `{ game, ... }`; sem `game`, vale `mira-certeira`
  (compatível com o que já estava no ar)
- `GET /api/ranking?game=<slug>` — top 50 daquele jogo + minha posição
  (sem `game`, default `mira-certeira`)

## Rodar local

```bash
npm install
npm test                      # validações por jogo, fórmula, hash e JWT
npm run dev                   # wrangler pages dev public (portal + API)
```

Pra API funcionar local, crie um arquivo `.dev.vars` (não vai pro Git) com:

```
DATABASE_URL=<redacted>
JWT_SECRET=<redacted>
```

Sem `.dev.vars`, o portal e os jogos abrem e dá pra jogar como visitante;
login e ranking mostram erro de servidor não configurado.

## Publicar (grátis, sem cartão)

O **mesmo repositório** alimenta dois projetos Cloudflare Pages, os dois
com build `npm install` e output `public`:

1. **Banco (Neon)**:
   - Banco **novo**: rode o `schema.sql` no SQL Editor.
   - Banco **que já existe** (o do Mira Certeira no ar): rode o
     `migration-jogosdaqui.sql` — ele adiciona `scores.game` com default
     `mira-certeira`, a whitelist de slugs, os índices por jogo e solta a
     trava antiga `kills <= hits` (na corrida, `kills` guarda
     ultrapassagens). É idempotente e não apaga nada.
   - Banco **do portal já no ar**: antes de publicar um jogo novo, rode a
     migração dele (`migration-floresta-aberta.sql`,
     `migration-labirinto-online.sql`, `migration-tiro-no-predio.sql`) —
     ela recria a constraint
     `scores_game_check` incluindo o slug novo. Idempotente, não apaga
     nada. **Ordem importa:** migração primeiro, deploy do código depois.
     (Se o código subir antes, o jogo fica jogável e o ranking dele mostra
     “ainda sendo ativado”, sem erro técnico.)
2. **Projeto `jogosdaqui`** (link novo do portal): Pages ligado a este
   repositório, variáveis `DATABASE_URL` e `JWT_SECRET` em Production e
   Preview.
3. **Projeto `mira-certeira`** (link antigo): continua ligado ao mesmo
   repositório e passa a abrir o portal, com o Mira Certeira dentro dele.
   Use o **mesmo** `DATABASE_URL` e o **mesmo** `JWT_SECRET` nos dois
   projetos — é isso que faz a conta e a sessão serem as mesmas nos dois
   links.

Nenhum valor secreto fica no código nem neste README — só nas variáveis da
Cloudflare (e no `.dev.vars` local, fora do Git).

### Publicar o servidor de sala do Tiro no Prédio

Mesmo padrão do Labirinto, em Worker **separado** (um jogo não derruba o
outro): na Cloudflare, crie um **Worker ligado a este repositório** com
**root directory `worker-tiro`** e comando de deploy
**`npx wrangler deploy`**. O `worker-tiro/wrangler.toml` já traz nome
(`jogosdaqui-tiro`), binding `SALAS` e a migração `new_sqlite_classes`.
A URL publicada segue o subdomínio da conta
(`https://jogosdaqui-tiro.<subdomínio>.workers.dev`), já preenchida na
constante **`SERVIDOR`** de `public/jogos/tiro-no-predio/game.js`.
Teste `GET /saude` (responde `{"ok":true}`) e entre numa sala pública.

### Publicar o servidor de sala (Labirinto Online)

O multiplayer precisa de um servidor de sala sempre disponível — é o
Worker em `worker-labirinto/` (Durable Object SQLite-backed + WebSocket
Hibernation, plano grátis da Cloudflare, sem cartão e sem segredos):

1. Na Cloudflare, crie um **Worker ligado a este repositório** (integração
   Git) com **root directory `worker-labirinto`** e comando de deploy
   **`npx wrangler deploy`**. O `worker-labirinto/wrangler.toml` já traz
   nome (`jogosdaqui-labirinto`), binding `SALAS` e a migração
   `new_sqlite_classes`.
2. Anote a URL publicada (algo como
   `https://jogosdaqui-labirinto.<seu-subdomínio>.workers.dev`) e troque a
   constante **`SERVIDOR`** no topo de
   `public/jogos/labirinto-online/game.js` (hoje ela está com o
   placeholder `SEU-SUBDOMINIO`; enquanto isso o jogo mostra erro amigável
   de conexão). Depois publique o portal de novo.
3. Teste `GET /saude` na URL do Worker (responde `{"ok":true}`) e entre
   numa sala pública com dois aparelhos.

Limites do plano grátis que importam aqui: Durable Objects têm cota
diária de requisições/duração (mensagens WebSocket recebidas contam
20:1) — a Hibernation API faz sala ociosa não gastar duração, e o cliente
manda posição ~12×/s só enquanto anda, então dezenas de jogadores
simultâneos cabem com folga no começo. Se um dia estourar, o passo
seguinte é o Workers Paid (US$ 5/mês) — decisão do dono, nunca automática.

## Adicionar um jogo novo

1. Crie `public/jogos/<slug>/` (index/styles/game) usando
   `/shared/conta.js` pra conta e ranking.
2. Adicione o slug na whitelist `JOGOS` de `functions/_lib.js`, a validação
   de pontuação dele e o slug no CHECK de `scores.game` (schema + migração).
3. Adicione o card no catálogo (`public/index.html`), a aba em
   `public/shared/conta.js` (`JOGOS`) e os arquivos no cache do
   `public/sw.js` (suba a versão do cache).
4. Gere a migração do slug novo (recriar `scores_game_check`) e rode no
   Neon **antes** do deploy.
