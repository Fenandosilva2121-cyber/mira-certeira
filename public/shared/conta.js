"use strict";
/* Conta única e ranking por jogo do portal JogosDaqui.
   Usado pelo catálogo e por cada jogo: mesma conta, mesmo cookie de sessão,
   ranking separado por slug. A página chama:
     JogosDaquiConta.iniciar({ jogo: "mira-certeira", aoMudarUsuario(u) {...} })
   e envia pontuação com JogosDaquiConta.enviarPontuacao(partida, elemento).
   Botões conhecidos, se existirem na página, são ligados automaticamente:
   btn-conta, btn-ranking, btn-inicio-criar, btn-inicio-conta,
   btn-inicio-ranking, btn-fim-ranking. */
window.JogosDaquiConta = (() => {
  const $ = (id) => document.getElementById(id);
  const escapar = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString("pt-BR");

  const JOGOS = {
    "mira-certeira": { nome: "Mira Certeira", icone: "🎯", extra: (w) => `onda ${w}` },
    "velocidade-maxima": { nome: "Velocidade Máxima", icone: "🏎️", extra: (w) => `P${w}` },
    "floresta-aberta": {
      nome: "Floresta Aberta", icone: "🌳",
      // wave guarda o personagem: 1 madeireiro, 2 polícia, 3 índio, 4 onça
      extra: (w) => ["", "🪓 Madeireiro", "👮 Polícia", "🏹 Índio", "🐆 Onça"][w] || "🌳 Floresta",
      rotuloExtra: "Personagem do recorde",
    },
    "labirinto-online": {
      nome: "Labirinto Online", icone: "🌀",
      extra: (w) => `${w}º lugar`,
      rotuloExtra: "Melhor chegada",
    },
    "tiro-no-predio": {
      nome: "Tiro no Prédio", icone: "🏢",
      extra: (w) => `${w}º lugar`,
      rotuloExtra: "Melhor partida",
    },
    "peido-de-sovaco": {
      nome: "Marcos e o Peido de Sovaco", icone: "💨",
      // Oculto do catálogo: só acessível pelo link direto. Fora da
      // página dele, não aparece em abas de ranking nem na conta.
      oculto: true,
      // wave guarda o melhor combo da rodada
      extra: (w) => `combo x${w}`,
      rotuloExtra: "Melhor combo",
    },
  };

  let usuario = null;
  let jogoAtual = "mira-certeira";   // jogo da página (aba padrão do ranking)
  let jogoRanking = jogoAtual;       // aba aberta no modal de ranking
  let aoMudarUsuario = () => {};
  // Jogos ocultos só aparecem na própria página (link direto).
  const jogosVisiveis = () => Object.entries(JOGOS)
    .filter(([slug, j]) => !j.oculto || slug === jogoAtual);
  let pendente = null;               // { partida, elemento } de visitante

  async function api(caminho, opcoes = {}) {
    const resp = await fetch(caminho, {
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      ...opcoes,
    });
    let dados = {};
    try { dados = await resp.json(); } catch { /* servidor local sem API */ }
    if (!resp.ok) throw new Error(dados.erro || "Não consegui falar com o servidor.");
    return dados;
  }

  // ---------- Modais (injetados uma vez) ----------
  function injetarModais() {
    if ($("modal-conta")) return;
    const div = document.createElement("div");
    div.innerHTML = `
    <div id="modal-conta" class="modal oculto" role="dialog" aria-modal="true" aria-label="Conta">
      <div class="modal-caixa">
        <button class="fechar" data-fechar="modal-conta" type="button" aria-label="Fechar">✕</button>
        <div id="conta-deslogado">
          <h2>🎮 Sua conta JogosDaqui</h2>
          <p class="aviso">Uma conta só pra todos os jogos do portal. Com ela,
            sua pontuação entra no ranking de cada jogo e fica salva.</p>
          <div class="abas">
            <button id="aba-login" class="aba ativa" type="button">Entrar</button>
            <button id="aba-cadastro" class="aba" type="button">Criar conta</button>
          </div>
          <form id="form-conta">
            <label id="campo-nome" class="oculto">Seu nome de jogador
              <input id="in-nome" type="text" autocomplete="name" maxlength="40" placeholder="Ex.: Fernando">
            </label>
            <label>E-mail
              <input id="in-email" type="email" autocomplete="email" required placeholder="voce@email.com">
            </label>
            <label>Senha
              <input id="in-senha" type="password" autocomplete="current-password" required minlength="6" placeholder="Mínimo 6 caracteres">
            </label>
            <p id="conta-erro" class="erro oculto"></p>
            <button id="btn-enviar-conta" class="btn btn-grande" type="submit">Entrar</button>
          </form>
        </div>
        <div id="conta-logado" class="oculto">
          <h2 id="conta-nome">🎮</h2>
          <p id="conta-email" class="aviso"></p>
          <div id="conta-resumo" class="conta-jogos"></div>
          <h3>Últimas partidas</h3>
          <div id="conta-historico" class="lista"></div>
          <button id="btn-sair" class="btn" type="button">Sair da conta</button>
        </div>
      </div>
    </div>
    <div id="modal-ranking" class="modal oculto" role="dialog" aria-modal="true" aria-label="Ranking">
      <div class="modal-caixa">
        <button class="fechar" data-fechar="modal-ranking" type="button" aria-label="Fechar">✕</button>
        <h2>🏆 Ranking</h2>
        <div class="rank-abas" id="rank-abas"></div>
        <p class="aviso" id="ranking-sub"></p>
        <div id="ranking-lista" class="lista">Carregando…</div>
        <p id="ranking-eu" class="aviso"></p>
      </div>
    </div>`;
    document.body.appendChild(div);
    $("rank-abas").innerHTML = jogosVisiveis().map(([slug, j]) =>
      `<button class="aba" type="button" data-rank-jogo="${slug}">${j.icone} ${j.nome}</button>`).join("");
    document.querySelectorAll("[data-rank-jogo]").forEach((b) =>
      b.addEventListener("click", () => carregarRanking(b.dataset.rankJogo)));
    document.querySelectorAll("[data-fechar]").forEach((b) =>
      b.addEventListener("click", () => fecharModal(b.dataset.fechar)));
    document.querySelectorAll(".modal").forEach((m) =>
      m.addEventListener("click", (e) => { if (e.target === m) m.classList.add("oculto"); }));
    $("aba-login").addEventListener("click", () => definirModoConta("login"));
    $("aba-cadastro").addEventListener("click", () => definirModoConta("cadastro"));
    $("form-conta").addEventListener("submit", enviarConta);
    $("btn-sair").addEventListener("click", sair);
  }

  function abrirModal(id) { $(id).classList.remove("oculto"); }
  function fecharModal(id) { $(id).classList.add("oculto"); }

  // ---------- Topo / estado ----------
  function atualizarTopo() {
    const btnConta = $("btn-conta");
    if (btnConta) btnConta.textContent = usuario ? `🎮 ${usuario.name}` : "Entrar";
    const btnCriar = $("btn-inicio-criar");
    if (btnCriar) btnCriar.classList.toggle("oculto", !!usuario);
    const btnInicioConta = $("btn-inicio-conta");
    if (btnInicioConta) btnInicioConta.textContent = usuario ? "Minha conta" : "Entrar";
    const aviso = $("aviso-conta");
    if (aviso) aviso.innerHTML = usuario
      ? `Logado como <strong>${escapar(usuario.name)}</strong> — sua pontuação vai pro ranking. 🏆`
      : `Sem conta você joga na hora. Com conta, sua pontuação entra no <strong>ranking</strong> e fica salva.`;
    aoMudarUsuario(usuario);
  }

  async function carregarSessao() {
    try { usuario = (await api("/api/me")).user; }
    catch { usuario = null; }
    atualizarTopo();
  }

  // ---------- Conta ----------
  let modoConta = "login";
  function definirModoConta(modo) {
    modoConta = modo;
    $("aba-login").classList.toggle("ativa", modo === "login");
    $("aba-cadastro").classList.toggle("ativa", modo === "cadastro");
    $("campo-nome").classList.toggle("oculto", modo !== "cadastro");
    $("in-nome").required = modo === "cadastro";
    $("in-senha").autocomplete = modo === "cadastro" ? "new-password" : "current-password";
    $("btn-enviar-conta").textContent = modo === "cadastro" ? "Criar conta" : "Entrar";
    $("conta-erro").classList.add("oculto");
  }

  function detalheHistorico(h) {
    if (h.game === "velocidade-maxima")
      return `P${h.wave} · ${h.kills} ultrapassagens · ${h.duration_sec}s`;
    if (h.game === "floresta-aberta")
      return `${JOGOS["floresta-aberta"].extra(h.wave)} · ${h.kills} ações · ${h.duration_sec}s`;
    if (h.game === "labirinto-online")
      return `${h.wave}º de ${h.shots} jogadores · ${h.duration_sec}s`;
    if (h.game === "tiro-no-predio")
      return `${h.wave}º lugar · ${h.kills} abates · ${h.duration_sec}s`;
    if (h.game === "peido-de-sovaco")
      return `${h.kills} peidos · combo x${h.wave} · ${h.duration_sec}s`;
    return `onda ${h.wave} · ${h.kills} abates`;
  }

  async function abrirConta(modoInicial) {
    injetarModais();
    abrirModal("modal-conta");
    if (!usuario) {
      if (modoInicial === "login" || modoInicial === "cadastro") definirModoConta(modoInicial);
      $("conta-deslogado").classList.remove("oculto");
      $("conta-logado").classList.add("oculto");
      return;
    }
    $("conta-deslogado").classList.add("oculto");
    $("conta-logado").classList.remove("oculto");
    $("conta-nome").textContent = `🎮 ${usuario.name}`;
    $("conta-email").textContent = usuario.email;
    $("conta-resumo").innerHTML = "<p class='aviso'>Carregando…</p>";
    $("conta-historico").innerHTML = "";
    try {
      const dados = await api("/api/me");
      if (!dados.user) { usuario = null; atualizarTopo(); return abrirConta(); }
      usuario = dados.user; atualizarTopo();
      const porJogo = dados.porJogo || {};
      $("conta-resumo").innerHTML = jogosVisiveis().map(([slug, j]) => {
        const r = porJogo[slug] || { best: null, pos: null };
        return `<div class="conta-jogo"><h4>${j.icone} ${j.nome}</h4>
          <div class="numeros">
            <div><small>Melhor pontuação</small><strong>${r.best ? fmt(r.best.score) : "—"}</strong></div>
            <div><small>Posição</small><strong>${r.pos ? `#${r.pos}` : "—"}</strong></div>
            <div><small>${j.rotuloExtra || (slug === "velocidade-maxima" ? "Melhor chegada" : "Melhor onda")}</small>
              <strong>${r.best ? j.extra(r.best.wave) : "—"}</strong></div>
          </div></div>`;
      }).join("");
      const historicoVisivel = dados.historico.filter(
        (h) => !(JOGOS[h.game] && JOGOS[h.game].oculto) || h.game === jogoAtual);
      $("conta-historico").innerHTML = historicoVisivel.length
        ? historicoVisivel.map((h) => {
            const j = JOGOS[h.game] || JOGOS["mira-certeira"];
            return `<div class="linha-hist"><strong>${j.icone} ${fmt(h.score)} pts</strong>
              <span>${detalheHistorico(h)}</span>
              <span class="quando">${new Date(h.created_at).toLocaleDateString("pt-BR")}</span></div>`;
          }).join("")
        : "<p class='aviso'>Nenhuma partida enviada ainda. Escolha um jogo e jogue! 🎮</p>";
    } catch (e) {
      $("conta-resumo").innerHTML = `<p class="erro">${escapar(e.message)}</p>`;
    }
  }

  async function enviarConta(e) {
    e.preventDefault();
    const botao = $("btn-enviar-conta");
    botao.disabled = true;
    $("conta-erro").classList.add("oculto");
    try {
      const corpo = { email: $("in-email").value, password: $("in-senha").value };
      if (modoConta === "cadastro") corpo.name = $("in-nome").value;
      const dados = await api(`/api/auth/${modoConta === "cadastro" ? "register" : "login"}`,
        { method: "POST", body: JSON.stringify(corpo) });
      usuario = dados.user;
      atualizarTopo();
      fecharModal("modal-conta");
      if (pendente) { // visitante que acabou de logar: envia a partida guardada
        const p = pendente; pendente = null;
        await enviarPontuacao(p.partida, p.elemento);
      }
    } catch (err) {
      $("conta-erro").textContent = err.message;
      $("conta-erro").classList.remove("oculto");
    } finally { botao.disabled = false; }
  }

  async function sair() {
    try { await api("/api/auth/logout", { method: "POST" }); } catch { /* sai local mesmo assim */ }
    usuario = null; pendente = null; atualizarTopo(); fecharModal("modal-conta");
  }

  // ---------- Ranking por jogo ----------
  async function carregarRanking(slug) {
    jogoRanking = JOGOS[slug] ? slug : jogoAtual;
    document.querySelectorAll("[data-rank-jogo]").forEach((b) =>
      b.classList.toggle("ativa", b.dataset.rankJogo === jogoRanking));
    const j = JOGOS[jogoRanking];
    $("ranking-sub").textContent = `Melhor pontuação de cada jogador no ${j.nome}.`;
    $("ranking-lista").textContent = "Carregando…";
    $("ranking-eu").textContent = "";
    try {
      const dados = await api(`/api/ranking?game=${encodeURIComponent(jogoRanking)}`);
      const medalha = (pos) => (pos === 1 ? "🥇" : pos === 2 ? "🥈" : pos === 3 ? "🥉" : `#${pos}`);
      $("ranking-lista").innerHTML = dados.top.length
        ? dados.top.map((r) => `
          <div class="linha-rank${r.eu ? " eu" : ""}">
            <span class="pos">${medalha(r.pos)}</span>
            <span class="nome">${escapar(r.name)}${r.eu ? " (você)" : ""}</span>
            <span class="extra">${j.extra(r.wave)}</span>
            <span class="pts">${fmt(r.score)}</span>
          </div>`).join("")
        : "<p class='aviso'>Ninguém pontuou ainda. Seja o primeiro! 🎮</p>";
      if (dados.me && !dados.top.some((r) => r.eu))
        $("ranking-eu").textContent =
          `Sua posição: #${dados.me.pos} com ${fmt(dados.me.score)} pontos (${j.extra(dados.me.wave)}).`;
      else if (!dados.logado)
        $("ranking-eu").textContent = "Faça login pra sua pontuação entrar no ranking.";
      else if (!dados.me)
        $("ranking-eu").textContent = "Você ainda não tem pontuação neste jogo. Jogue uma partida!";
    } catch (e) {
      $("ranking-lista").innerHTML = `<p class="erro">${escapar(e.message)}</p>`;
    }
  }

  function abrirRanking(slug) {
    injetarModais();
    abrirModal("modal-ranking");
    carregarRanking(slug || jogoAtual);
  }

  // ---------- Envio de pontuação ----------
  async function enviarPontuacao(partida, elemento) {
    if (!usuario) {
      pendente = { partida, elemento };
      if (elemento) {
        elemento.innerHTML =
          `Você jogou como visitante. <button type="button" class="btn btn-fantasma" ` +
          `data-login-pendente>Entrar / criar conta</button> pra essa pontuação entrar no ranking.`;
        elemento.querySelector("[data-login-pendente]")
          ?.addEventListener("click", () => abrirConta("cadastro"));
      }
      return;
    }
    if (elemento) elemento.textContent = "Enviando sua pontuação pro ranking…";
    try {
      const dados = await api("/api/scores", { method: "POST", body: JSON.stringify(partida) });
      if (elemento) elemento.innerHTML =
        `🏆 Pontuação enviada! Você está em <strong>#${dados.pos}</strong> no ranking` +
        (dados.best > partida.score ? ` (seu recorde é ${fmt(dados.best)}).` : " — novo recorde seu! 🎉");
    } catch (e) {
      if (elemento) elemento.textContent = `Não consegui enviar a pontuação: ${e.message}`;
    }
  }

  // ---------- Inicialização da página ----------
  function iniciar(opcoes = {}) {
    jogoAtual = JOGOS[opcoes.jogo] ? opcoes.jogo : "mira-certeira";
    jogoRanking = jogoAtual;
    aoMudarUsuario = opcoes.aoMudarUsuario || (() => {});
    injetarModais();
    const ligar = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", fn); };
    ligar("btn-conta", () => abrirConta());
    ligar("btn-ranking", () => abrirRanking());
    ligar("btn-inicio-criar", () => abrirConta("cadastro"));
    ligar("btn-inicio-conta", () => abrirConta(usuario ? undefined : "login"));
    ligar("btn-inicio-ranking", () => abrirRanking());
    ligar("btn-fim-ranking", () => abrirRanking());
    document.querySelectorAll("[data-ranking-jogo]").forEach((b) =>
      b.addEventListener("click", () => abrirRanking(b.dataset.rankingJogo)));
    carregarSessao();
  }

  return {
    iniciar, abrirConta, abrirRanking, enviarPontuacao, api, escapar, fmt,
    get usuario() { return usuario; },
  };
})();
