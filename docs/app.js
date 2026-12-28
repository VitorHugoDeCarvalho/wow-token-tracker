"use strict";

// Endereço da página: https://<dono>.github.io/<repositorio>/
const naPagina = location.hostname.endsWith(".github.io");
const DONO = naPagina ? location.hostname.split(".")[0] : "VitorHugoDeCarvalho";
const REPO = naPagina ? location.pathname.split("/")[1] : "wow-token-tracker";
const API = `https://api.github.com/repos/${DONO}/${REPO}/contents/`;
const CHAVE_TOKEN = `${REPO}:github-token`;
const DIA = 864e5;
const PASSO = 1000; // ouro, ao arrastar

const $ = (id) => document.getElementById(id);
const formatar = (n) => n.toLocaleString("pt-BR");
const estado = { config: null, sha: null, historico: [], dias: 7, alterado: false };

// --- GitHub ------------------------------------------------------------

class ErroGitHub extends Error {
  constructor(resposta) {
    super(`GitHub ${resposta.status}`);
    this.status = resposta.status;
    this.limite = resposta.headers.get("x-ratelimit-remaining") === "0";
  }
}

async function github(caminho, opcoes = {}) {
  const token = localStorage.getItem(CHAVE_TOKEN);
  const headers = { Accept: "application/vnd.github+json", ...opcoes.headers };
  if (token) headers.Authorization = `Bearer ${token}`;
  const resposta = await fetch(API + caminho, { cache: "no-store", ...opcoes, headers });
  if (!resposta.ok) throw new ErroGitHub(resposta);
  return resposta;
}

function explicar(erro) {
  if (!(erro instanceof ErroGitHub)) return "Sem conexão com o GitHub. Verifique a internet e tente de novo.";
  if (erro.limite) return "O GitHub limitou as consultas. Tente de novo em uma hora ou configure o acesso.";
  if (erro.status === 401) return "O token expirou ou é inválido. Use “Configurar acesso” para trocar.";
  if (erro.status === 403 || erro.status === 404) return "O token não tem permissão neste repositório. Confira “Contents: Read and write”.";
  if (erro.status === 409 || erro.status === 422) return "Os avisos foram alterados em outro lugar. Recarregue a página e refaça a mudança.";
  return `O GitHub respondeu com erro ${erro.status}. Tente de novo em alguns minutos.`;
}

const deBase64 = (t) => new TextDecoder().decode(Uint8Array.from(atob(t.replace(/\s/g, "")), (c) => c.charCodeAt(0)));
const paraBase64 = (t) => btoa(String.fromCharCode(...new TextEncoder().encode(t)));

async function carregarConfig() {
  const arquivo = await (await github("config.json")).json();
  estado.sha = arquivo.sha;
  estado.config = { faixas: [], menor_preco_semana: true, intervalo_horas: 6, resumo_diario: {}, ...JSON.parse(deBase64(arquivo.content)) };
}

async function carregarHistorico() {
  const texto = await (await github("data/history.csv", { headers: { Accept: "application/vnd.github.raw+json" } })).text();
  estado.historico = texto.trim().split("\n").slice(1).map((linha) => {
    const [quando, ouro] = linha.split(",");
    return { t: Date.parse(quando), ouro: Number(ouro) };
  });
}

// --- cabeçalho e tabela ------------------------------------------------

function mostrarPreco() {
  const ultimo = estado.historico.at(-1);
  $("preco").classList.toggle("vazio", !ultimo);
  if (!ultimo) {
    $("preco").textContent = "Ainda sem preço";
    $("atualizado").textContent = "O primeiro aparece depois que os segredos forem configurados e a verificação rodar.";
    return;
  }
  $("preco").textContent = `${formatar(ultimo.ouro)} de ouro`;
  const quando = new Date(ultimo.t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  const semana = estado.historico.filter((p) => p.t >= Date.now() - 7 * DIA).map((p) => p.ouro);
  let texto = `Atualizado em ${quando}.`;
  if (semana.length) texto += ` Nos últimos 7 dias, de ${formatar(Math.min(...semana))} a ${formatar(Math.max(...semana))}.`;
  if (Date.now() - ultimo.t > DIA / 4) texto += " As verificações parecem paradas; confira a aba Actions no GitHub.";
  $("atualizado").textContent = texto;
}

function mostrarTabela() {
  const dias = new Map();
  for (const { t, ouro } of estado.historico) {
    const dia = new Date(t).toLocaleDateString("pt-BR");
    const [menor, maior] = dias.get(dia) ?? [Infinity, -Infinity];
    dias.set(dia, [Math.min(menor, ouro), Math.max(maior, ouro)]);
  }
  $("tabela").replaceChildren(...[...dias].reverse().map(([dia, limites]) => {
    const linha = document.createElement("tr");
    for (const valor of [dia, ...limites.map(formatar)]) linha.insertCell().textContent = valor;
    return linha;
  }));
}

// --- gráfico -----------------------------------------------------------

const MARGEM = { topo: 20, direita: 40, base: 34, esquerda: 66 };
let escalaPresa = null; // a escala não muda enquanto uma alça é arrastada

function svg(tag, atributos = {}, texto) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [nome, valor] of Object.entries(atributos)) el.setAttribute(nome, valor);
  if (texto !== undefined) el.textContent = texto;
  return el;
}

function passoRedondo(bruto) {
  const base = 10 ** Math.floor(Math.log10(bruto));
  return base * [1, 2, 5, 10].find((m) => m * base >= bruto);
}

function escalaY(pontos) {
  const valores = pontos.map((p) => p.ouro);
  for (const f of estado.config?.faixas ?? []) valores.push(...[f.min, f.max].filter(Number.isInteger));
  if (!valores.length) return null;
  const menor = Math.min(...valores), maior = Math.max(...valores);
  const folga = Math.max((maior - menor) * 0.15, maior * 0.03, PASSO);
  return [Math.max(0, menor - folga), maior + folga];
}

function desenhar() {
  const area = $("grafico");
  const L = area.clientWidth, A = area.clientHeight;
  const fim = Date.now(), inicio = fim - estado.dias * DIA;
  const pontos = estado.historico.filter((p) => p.t >= inicio);
  const faixas = estado.config?.faixas ?? [];
  const dominio = escalaPresa ?? escalaY(pontos);
  area.replaceChildren();

  if (!pontos.length) {
    const vazio = document.createElement("p");
    vazio.className = "g-vazio apoio";
    vazio.textContent = estado.historico.length ? "Sem leituras neste período." : "O histórico de preços aparece aqui após a primeira verificação.";
    area.append(vazio);
  }
  if (!dominio) return;

  const [y0, y1] = dominio;
  // No período longo, começa na primeira leitura em vez de deixar um vazio.
  const x0 = pontos.length > 1 ? Math.max(inicio, pontos[0].t) : inicio;
  const x = (t) => MARGEM.esquerda + ((t - x0) / (fim - x0)) * (L - MARGEM.esquerda - MARGEM.direita);
  const y = (v) => A - MARGEM.base - ((v - y0) / (y1 - y0)) * (A - MARGEM.topo - MARGEM.base);
  const direita = L - MARGEM.direita;
  const raiz = svg("svg", { viewBox: `0 0 ${L} ${A}`, role: "img", "aria-label": "Gráfico do preço do WoW Token com as faixas de aviso. Os mesmos valores estão na tabela e nos campos abaixo." });

  const passo = passoRedondo((y1 - y0) / 5);
  for (let v = Math.ceil(y0 / passo) * passo; v <= y1; v += passo) {
    raiz.append(svg("line", { class: "g-grade", x1: MARGEM.esquerda, x2: direita, y1: y(v), y2: y(v) }));
    raiz.append(svg("text", { x: MARGEM.esquerda - 8, y: y(v) + 5, "text-anchor": "end" }, formatar(v)));
  }
  const eixoX = (t, ancora, formato) => raiz.append(svg("text", { x: x(t), y: A - 10, "text-anchor": ancora }, new Date(t).toLocaleString("pt-BR", formato)));
  const dias = (fim - x0) / DIA;
  const marcas = L < 600 ? 3 : 8;
  if (dias <= 2) {
    for (let i = 0; i < marcas; i++) {
      eixoX(x0 + ((fim - x0) * i) / (marcas - 1), i === 0 ? "start" : i === marcas - 1 ? "end" : "middle", { hour: "2-digit", minute: "2-digit" });
    }
  } else {
    // Uma marca à meia-noite, a cada N dias.
    const cada = Math.ceil(dias / marcas);
    const meiaNoite = new Date(x0);
    meiaNoite.setHours(24, 0, 0, 0);
    for (; meiaNoite < fim; meiaNoite.setDate(meiaNoite.getDate() + cada)) {
      if (x(meiaNoite) < direita - 14) eixoX(+meiaNoite, "middle", { day: "2-digit", month: "2-digit" });
    }
  }

  const limitar = (v) => Math.min(A - MARGEM.base, Math.max(MARGEM.topo, y(v)));
  const alcas = [];
  for (const faixa of faixas) {
    if (faixa.min === null && faixa.max === null) continue;
    if (faixa.min !== null && faixa.max !== null && faixa.min > faixa.max) continue;
    const alto = faixa.max === null ? MARGEM.topo : limitar(faixa.max);
    const baixo = faixa.min === null ? A - MARGEM.base : limitar(faixa.min);
    const g = svg("g", { class: `g-faixa${faixa.ativo ? "" : " inativa"}` });
    g.append(svg("rect", { x: MARGEM.esquerda, y: alto, width: direita - MARGEM.esquerda, height: Math.max(1, baixo - alto) }));
    for (const lado of ["min", "max"]) {
      if (faixa[lado] === null) continue;
      const py = limitar(faixa[lado]);
      g.append(svg("line", { x1: MARGEM.esquerda, x2: direita, y1: py, y2: py }));
      alcas.push(criarAlca(faixa, lado, direita, py, (pixel) => y0 + ((A - MARGEM.base - pixel) / (A - MARGEM.topo - MARGEM.base)) * (y1 - y0)));
    }
    // O nome fica junto ao limite, do lado de dentro da faixa.
    const yNome = faixa.max === null ? baixo - 8 : Math.min(alto + 18, A - MARGEM.base - 4);
    g.append(svg("text", { x: MARGEM.esquerda + 8, y: yNome }, faixa.nome || "Sem nome"));
    raiz.append(g);
  }

  if (pontos.length > 1) raiz.append(svg("path", { class: "g-linha", d: pontos.map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)} ${y(p.ouro).toFixed(1)}`).join("") }));
  if (pontos.length) {
    const p = pontos.at(-1);
    raiz.append(svg("circle", { class: "g-ponto", cx: x(p.t), cy: y(p.ouro), r: 5 }));
  }
  raiz.append(...alcas);
  area.append(raiz);
  if (pontos.length) ligarMira(area, raiz, pontos, x, y, A);
}

function criarAlca(faixa, lado, px, py, valorEm) {
  const alca = svg("g", { class: "alca", transform: `translate(${px} ${py})`, "aria-hidden": "true" });
  alca.append(
    svg("rect", { x: 0, y: -11, width: 24, height: 22, rx: 5 }),
    svg("path", { d: "M7 -3H17M7 3H17" }),
    svg("rect", { class: "toque", x: -8, y: -22, width: 48, height: 44 }),
  );
  alca.addEventListener("pointerdown", (inicio) => {
    inicio.preventDefault();
    const area = $("grafico");
    escalaPresa = escalaY(estado.historico.filter((p) => p.t >= Date.now() - estado.dias * DIA));
    // Os eventos vão no window porque o gráfico é redesenhado a cada movimento.
    const mover = (e) => {
      if (e.pointerId !== inicio.pointerId) return;
      let valor = Math.round(valorEm(e.clientY - area.getBoundingClientRect().top) / PASSO) * PASSO;
      valor = Math.max(0, Math.round(Math.min(escalaPresa[1], Math.max(escalaPresa[0], valor))));
      if (lado === "min" && faixa.max !== null) valor = Math.min(valor, faixa.max);
      if (lado === "max" && faixa.min !== null) valor = Math.max(valor, faixa.min);
      faixa[lado] = valor;
      const campo = document.querySelector(`[data-id="${CSS.escape(faixa.id)}"] [data-c="${lado}"]`);
      campo.value = formatar(valor);
      conferir(campo.closest(".faixa"), faixa);
      marcarAlterado();
      desenhar();
    };
    const soltar = (e) => {
      if (e.pointerId !== inicio.pointerId) return;
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", soltar);
      escalaPresa = null;
      desenhar();
    };
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    window.addEventListener("pointercancel", soltar);
  });
  return alca;
}

function ligarMira(area, raiz, pontos, x, y, A) {
  const mira = svg("line", { class: "g-mira", y1: MARGEM.topo, y2: A - MARGEM.base, visibility: "hidden" });
  const ponto = svg("circle", { class: "g-ponto", r: 5, visibility: "hidden" });
  raiz.append(mira, ponto);
  const balao = document.createElement("div");
  balao.className = "balao";
  balao.hidden = true;
  const valor = document.createElement("strong"), quando = document.createElement("span");
  balao.append(valor, quando);
  area.append(balao);

  raiz.addEventListener("pointermove", (e) => {
    if (escalaPresa) return;
    const px = e.clientX - area.getBoundingClientRect().left;
    const p = pontos.reduce((a, b) => (Math.abs(x(b.t) - px) < Math.abs(x(a.t) - px) ? b : a));
    const cx = x(p.t);
    mira.setAttribute("x1", cx); mira.setAttribute("x2", cx); mira.setAttribute("visibility", "visible");
    ponto.setAttribute("cx", cx); ponto.setAttribute("cy", y(p.ouro)); ponto.setAttribute("visibility", "visible");
    valor.textContent = `${formatar(p.ouro)} de ouro`;
    quando.textContent = new Date(p.t).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
    balao.hidden = false;
    const naDireita = cx + 12 + balao.offsetWidth > area.clientWidth;
    balao.style.left = `${naDireita ? cx - 12 - balao.offsetWidth : cx + 12}px`;
  });
  raiz.addEventListener("pointerleave", () => {
    mira.setAttribute("visibility", "hidden"); ponto.setAttribute("visibility", "hidden"); balao.hidden = true;
  });
}

// --- formulário --------------------------------------------------------

// "250.000", "250 000", "250k" e "250 mil" valem 250000. Vazio é "sem limite".
function lerOuro(texto) {
  const t = texto.trim().toLowerCase();
  if (!t) return null;
  const partes = t.match(/^(\d{1,3}(?:[. ]\d{3})+|\d+)\s*(k|mil)?$/);
  const valor = partes ? Number(partes[1].replace(/[. ]/g, "")) * (partes[2] ? 1000 : 1) : NaN;
  return Number.isSafeInteger(valor) ? valor : NaN;
}

function marcarAlterado() {
  estado.alterado = true;
  avisar("Alterações ainda não salvas.");
}

function avisar(texto, falha = false) {
  $("situacao").textContent = texto;
  $("situacao").classList.toggle("falha", falha);
}

// Mostra o erro da faixa e devolve o primeiro campo inválido, se houver.
function conferir(el, faixa) {
  const min = el.querySelector('[data-c="min"]'), max = el.querySelector('[data-c="max"]');
  const vMin = lerOuro(min.value), vMax = lerOuro(max.value);
  let texto = "", campos = [];
  if (Number.isNaN(vMin) || Number.isNaN(vMax)) {
    texto = "Erro: digite só o valor em ouro, como 250.000.";
    campos = [[min, vMin], [max, vMax]].filter(([, v]) => Number.isNaN(v)).map(([c]) => c);
  } else if (vMin === null && vMax === null) {
    texto = "Erro: preencha pelo menos um dos limites.";
    campos = [min, max];
  } else if (vMin !== null && vMax !== null && vMin > vMax) {
    texto = "Erro: o valor “De” precisa ser menor que o “Até”.";
    campos = [min, max];
  }
  el.querySelector(".erro").textContent = texto;
  for (const campo of [min, max]) campo.setAttribute("aria-invalid", campos.includes(campo));
  return campos[0];
}

function criarFaixa(faixa) {
  const el = $("modelo-faixa").content.firstElementChild.cloneNode(true);
  el.dataset.id = faixa.id;
  const legenda = el.querySelector("legend"), erro = el.querySelector(".erro");
  const nomear = () => { legenda.textContent = `Faixa ${faixa.nome || "sem nome"}`; };
  nomear();
  erro.id = `erro-${faixa.id}`;

  for (const campo of el.querySelectorAll("[data-c]")) {
    const c = campo.dataset.c;
    campo.id = `${c}-${faixa.id}`;
    campo.parentElement.querySelector("label").htmlFor = campo.id;
    if (c === "ativo") {
      campo.checked = faixa.ativo;
      campo.addEventListener("change", () => { faixa.ativo = campo.checked; marcarAlterado(); desenhar(); });
    } else if (c === "nome") {
      campo.value = faixa.nome;
      campo.addEventListener("input", () => { faixa.nome = campo.value; nomear(); marcarAlterado(); desenhar(); });
    } else {
      campo.setAttribute("aria-describedby", erro.id);
      campo.value = faixa[c] === null ? "" : formatar(faixa[c]);
      campo.addEventListener("input", () => {
        const valor = lerOuro(campo.value);
        if (!Number.isNaN(valor)) faixa[c] = valor;
        if (erro.textContent) conferir(el, faixa); // enquanto digita, só limpa erros
        marcarAlterado();
        desenhar();
      });
      campo.addEventListener("change", () => {
        const valor = lerOuro(campo.value);
        if (Number.isInteger(valor)) campo.value = formatar(valor);
        conferir(el, faixa);
      });
    }
  }
  el.querySelector(".remover").addEventListener("click", () => {
    estado.config.faixas = estado.config.faixas.filter((f) => f !== faixa);
    el.remove();
    marcarAlterado();
    atualizarVazio();
    desenhar();
    $("adicionar").focus();
  });
  return el;
}

function atualizarVazio() {
  const vazio = !estado.config.faixas.length;
  $("sem-faixas").hidden = !vazio;
  $("dica-grafico").hidden = vazio;
}

function preencherFormulario() {
  const c = estado.config;
  c.faixas = c.faixas.map((f) => ({
    id: String(f.id ?? crypto.randomUUID()), nome: String(f.nome ?? ""),
    min: Number.isInteger(f.min) ? f.min : null, max: Number.isInteger(f.max) ? f.max : null, ativo: f.ativo !== false,
  }));
  $("faixas").replaceChildren(...c.faixas.map(criarFaixa));
  $("menor").checked = c.menor_preco_semana;
  $("resumo").checked = Boolean(c.resumo_diario.ativo);
  $("hora").value = c.resumo_diario.hora ?? 9;
  $("intervalo").value = c.intervalo_horas;
  atualizarVazio();
}

async function salvar() {
  if (!estado.config) return avisar("Os avisos não foram carregados. Recarregue a página.", true);
  const invalidos = estado.config.faixas
    .map((f) => conferir(document.querySelector(`[data-id="${CSS.escape(f.id)}"]`), f)).filter(Boolean);
  if (invalidos.length) {
    invalidos[0].focus();
    return avisar("Corrija os valores marcados para salvar.", true);
  }
  if (!localStorage.getItem(CHAVE_TOKEN)) return abrirAcesso();

  Object.assign(estado.config, {
    menor_preco_semana: $("menor").checked,
    intervalo_horas: Number($("intervalo").value) || estado.config.intervalo_horas,
    resumo_diario: { ativo: $("resumo").checked, hora: Number($("hora").value) },
  });
  $("salvar").disabled = true;
  estado.alterado = false; // volta a true se algo mudar durante o envio
  avisar("Salvando…");
  try {
    const resposta = await github("config.json", {
      method: "PUT",
      body: JSON.stringify({
        message: "Atualiza avisos pela interface",
        content: paraBase64(JSON.stringify(estado.config, null, 2) + "\n"),
        sha: estado.sha,
      }),
    });
    estado.sha = (await resposta.json()).content.sha;
    avisar(estado.alterado ? "Salvo, mas há alterações mais novas para salvar." : "Avisos salvos. Valem a partir da próxima verificação, em até 30 minutos.");
  } catch (erro) {
    estado.alterado = true;
    avisar(explicar(erro), true);
  } finally {
    $("salvar").disabled = false;
  }
}

// --- acesso ------------------------------------------------------------

function abrirAcesso() {
  $("token").value = "";
  $("erro-token").textContent = "";
  $("esquecer").hidden = !localStorage.getItem(CHAVE_TOKEN);
  $("dialogo").showModal();
  $("token").focus();
}

$("form-acesso").addEventListener("submit", (e) => {
  e.preventDefault();
  const token = $("token").value.trim();
  if (!/^(github_pat_|ghp_)\w+$/.test(token)) {
    $("erro-token").textContent = "Erro: cole o token completo, que começa com github_pat_.";
    return $("token").focus();
  }
  localStorage.setItem(CHAVE_TOKEN, token);
  $("dialogo").close();
  if (estado.alterado) salvar();
  else if (!estado.config) iniciar();
  else avisar("Token guardado neste navegador.");
});
$("fechar").addEventListener("click", () => $("dialogo").close());
$("esquecer").addEventListener("click", () => {
  localStorage.removeItem(CHAVE_TOKEN);
  $("dialogo").close();
  avisar("Token removido deste navegador.");
});

// --- início ------------------------------------------------------------

$("form").addEventListener("submit", (e) => { e.preventDefault(); salvar(); });
$("acesso").addEventListener("click", abrirAcesso);
$("adicionar").addEventListener("click", () => {
  if (!estado.config) return;
  const atual = estado.historico.at(-1)?.ouro;
  const faixa = {
    id: crypto.randomUUID(), nome: `Faixa ${estado.config.faixas.length + 1}`, min: null,
    max: atual ? Math.round((atual * 0.95) / PASSO) * PASSO : null, ativo: true,
  };
  estado.config.faixas.push(faixa);
  const el = criarFaixa(faixa);
  $("faixas").append(el);
  atualizarVazio();
  marcarAlterado();
  desenhar();
  el.querySelector('[data-c="nome"]').select();
});
for (const id of ["menor", "resumo", "hora", "intervalo"]) $(id).addEventListener("change", marcarAlterado);
for (const radio of document.getElementsByName("periodo")) {
  radio.addEventListener("change", () => { estado.dias = Number(radio.value); desenhar(); });
}
for (let h = 0; h < 24; h++) $("hora").add(new Option(`${h}h`, h));
$("nome-repo").textContent = REPO;
$("criar-token").href = "https://github.com/settings/personal-access-tokens/new?" + new URLSearchParams({
  name: "Interface do WoW Token", description: "Permite salvar as faixas de aviso", target_name: DONO, contents: "write", expires_in: "365",
});
window.addEventListener("beforeunload", (e) => { if (estado.alterado) e.preventDefault(); });
new ResizeObserver(() => { if (!escalaPresa) desenhar(); }).observe($("grafico"));

async function iniciar() {
  const [config, historico] = await Promise.allSettled([carregarConfig(), carregarHistorico()]);
  if (config.status === "fulfilled") preencherFormulario();
  else avisar(explicar(config.reason), true);
  if (historico.status === "fulfilled") { mostrarPreco(); mostrarTabela(); }
  else { $("preco").classList.add("vazio"); $("preco").textContent = "Preço indisponível"; $("atualizado").textContent = explicar(historico.reason); }
  desenhar();
}
iniciar();
