// Link de sala criada no Tiro no Prédio: quem cria escolhe o cenário e
// manda o link; quem abre cai direto na mesma sala, sem digitar código.
// Por baixo é a mesma sala com código de 5 letras do servidor — o código
// vai embutido no link (?sala=ABCDE&cenario=favela). Funções puras, sem
// DOM, pra os testes em Node exercitarem o fluxo inteiro.

export const CENARIOS_SALA = {
  predio: { rotulo: "🏢 Prédio" },
  favela: { rotulo: "🏘️ Favela" },
  porto: { rotulo: "⚓ Porto" },
};

export const cenarioSalaValido = (c) =>
  c === "favela" || c === "predio" || c === "porto" ? c : null;

// Código de sala: 5 letras maiúsculas (o servidor gera sem I/L/O pra não
// confundir, mas o campo manual aceita qualquer letra — o link também).
export function normalizarCodigoSala(valor) {
  const codigo = String(valor || "").trim().toUpperCase();
  return /^[A-Z]{5}$/.test(codigo) ? codigo : null;
}

export const nomeSalaDoCodigo = (codigo) => {
  const limpo = normalizarCodigoSala(codigo);
  return limpo ? `codigo-${limpo.toLowerCase()}` : null;
};

// Monta o link compartilhável a partir da URL atual da página (sem
// carregar parâmetros antigos). Retorna null se código/cenário inválidos.
export function gerarLinkSala(urlBase, codigo, cenario) {
  const limpo = normalizarCodigoSala(codigo);
  const cen = cenarioSalaValido(cenario);
  if (!limpo || !cen) return null;
  let url;
  try { url = new URL(urlBase); } catch { return null; }
  url.search = "";
  url.hash = "";
  url.searchParams.set("sala", limpo);
  url.searchParams.set("cenario", cen);
  return url.toString();
}

// Lê o convite da URL (?sala=...&cenario=...). Três respostas:
//  { estado: "sem-convite" }                 — abertura normal do jogo
//  { estado: "ok", codigo, cenario }         — link válido (cenario pode
//                                              vir null em link antigo sem
//                                              o parâmetro; o servidor decide)
//  { estado: "invalido" }                    — tinha ?sala= mas quebrado
export function interpretarLinkSala(busca) {
  let params;
  try {
    const texto = String(busca || "");
    params = new URLSearchParams(
      texto.includes("?") ? texto.slice(texto.indexOf("?")) : texto);
  } catch { return { estado: "invalido" }; }
  if (!params.has("sala")) return { estado: "sem-convite" };
  const codigo = normalizarCodigoSala(params.get("sala"));
  if (!codigo) return { estado: "invalido" };
  const cenarioBruto = params.get("cenario");
  if (cenarioBruto != null && !cenarioSalaValido(cenarioBruto))
    return { estado: "invalido" };
  return { estado: "ok", codigo, cenario: cenarioSalaValido(cenarioBruto) };
}

export function textoConviteSala(link, cenario) {
  const rotulo = CENARIOS_SALA[cenario]?.rotulo || "🏢 Prédio";
  return `Entra na minha sala no Tiro no Prédio ${rotulo}: ${link}`;
}
