"use strict";
const VERSAO_SITE = "17"; // mesma versão de version.json e dos ?v= no index.html
// Dados ficam só no Google Drive do usuário. O token vive apenas na memória da aba.
const CFG = window.APP_CONFIG;
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

let token = null, tokenClient = null;
let ids = { pasta: null, backups: null, arquivo: null, indice: null };
// Várias pessoas: perfis.json lista as pessoas; cada uma tem o seu próprio arquivo de dados na mesma pasta.
let indice = null, pessoa = null;
const MODULOS = { agenda: "Agenda", medidas: "Medidas", cargas: "Força", casa: "Em casa", sono: "Sono", imune: "Vacinas e doenças", exames: "Exames", bucal: "Saúde bucal" };
const todosModulos = () => Object.fromEntries(Object.keys(MODULOS).map((k) => [k, true]));
let dados = null;
const graficos = {};

const vazio = () => ({ versao: 1, perfil: {}, medidas: [], cargas: [], exames: [], sono: [], treinosCasa: [], bucal: [], agenda: [], vacinas: [], doencas: [], medicos: [] });
const $ = (s) => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const hoje = () => new Date().toISOString().slice(0, 10);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const status = (t) => { $("#status").textContent = t; $("#status").classList.toggle("on", !!token); };

// ---------- Login ----------
window.addEventListener("load", () => {
  $("#nome-pasta").textContent = CFG.PASTA_DRIVE;
  document.querySelectorAll('input[type=date][name=data]').forEach((i) => (i.value = hoje()));
  const iniciar = () => {
    if (!window.google?.accounts?.oauth2) return setTimeout(iniciar, 200);
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: CFG.CLIENT_ID,
      scope: SCOPE,
      callback: async (r) => {
        if (r.error) return status("Login cancelado");
        token = r.access_token;
        // guarda só nesta aba (some ao fechar) para o Atualizar/recarregar não pedir login de novo
        sessionStorage.setItem("sessaoGoogle", JSON.stringify({ t: token, exp: Date.now() + ((r.expires_in || 3600) - 60) * 1000 }));
        entrar();
      },
    });
  };
  iniciar();
  try {
    const s = JSON.parse(sessionStorage.getItem("sessaoGoogle") || "null");
    if (s && s.exp > Date.now()) { token = s.t; entrar(); } else sessionStorage.removeItem("sessaoGoogle");
  } catch { sessionStorage.removeItem("sessaoGoogle"); }
});
async function entrar() {
  $("#btn-login").hidden = true; $("#btn-logout").hidden = false;
  try { await carregar(); }
  catch (e) {
    if (!token) { sessionStorage.removeItem("sessaoGoogle"); $("#btn-login").hidden = false; $("#btn-logout").hidden = true; status("Sessão expirada. Entre de novo."); return; }
    erro(e);
  }
}
$("#btn-login").onclick = $("#btn-login2").onclick = () => {
  if (CFG.CLIENT_ID.includes("COLE_AQUI")) return alert("Falta configurar o Client ID do Google em config.js (veja o README).");
  tokenClient?.requestAccessToken();
};
$("#btn-logout").onclick = () => {
  if (token) google.accounts.oauth2.revoke(token, () => {});
  sessionStorage.removeItem("sessaoGoogle");
  token = null; dados = null; indice = null; pessoa = null; ids = { pasta: null, backups: null, arquivo: null, indice: null };
  $("#pessoas").hidden = true;
  $("#app").hidden = true; $("#bloqueado").hidden = false;
  $("#btn-login").hidden = false; $("#btn-logout").hidden = true;
  status("Desconectado");
};
function erro(e) { console.error(e); status("Erro: " + e.message); toast("Erro: " + e.message, "erro"); }

// ---------- Drive ----------
async function req(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { Authorization: "Bearer " + token, ...(opt.headers || {}) } });
  if (r.status === 401) { token = null; throw new Error("Sessão expirada. Entre de novo."); }
  if (!r.ok) throw new Error(`Drive ${r.status}: ${await r.text()}`);
  return r.status === 204 ? null : r;
}
async function buscar(nome, pai, pasta) {
  let q = `name='${nome.replace(/'/g, "\\'")}' and trashed=false`;
  q += pasta ? " and mimeType='application/vnd.google-apps.folder'" : " and mimeType!='application/vnd.google-apps.folder'";
  if (pai) q += ` and '${pai}' in parents`;
  const r = await (await req(`${API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)&spaces=drive`)).json();
  return r.files[0]?.id || null;
}
async function criarPasta(nome, pai) {
  const meta = { name: nome, mimeType: "application/vnd.google-apps.folder", ...(pai ? { parents: [pai] } : {}) };
  const r = await req(`${API}/files?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(meta) });
  return (await r.json()).id;
}
async function criarArquivo(nome, pai, conteudo) {
  const b = "----saude" + uid();
  const corpo = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nome, parents: [pai], mimeType: "application/json" })}\r\n--${b}\r\nContent-Type: application/json\r\n\r\n${conteudo}\r\n--${b}--`;
  const r = await req(`${UPLOAD}/files?uploadType=multipart&fields=id`, { method: "POST", headers: { "Content-Type": "multipart/related; boundary=" + b }, body: corpo });
  return (await r.json()).id;
}
async function atualizarArquivo(id, conteudo) {
  await req(`${UPLOAD}/files/${id}?uploadType=media`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: conteudo });
}

async function lerJson(id) { return (await req(`${API}/files/${id}?alt=media`)).json(); }

async function carregar() {
  status("Abrindo pasta no Drive...");
  ids.pasta = await buscar(CFG.PASTA_DRIVE, null, true);
  if (!ids.pasta) { // pasta com nome antigo: reaproveita (nunca cria uma vazia por cima dos dados)
    for (const antigo of CFG.PASTAS_ANTIGAS || []) {
      const id = await buscar(antigo, null, true); if (!id) continue;
      ids.pasta = id;
      try {
        await req(`${API}/files/${id}?fields=id`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: CFG.PASTA_DRIVE }) });
        $("#nome-pasta").textContent = CFG.PASTA_DRIVE;
        toast(`Pasta do Drive renomeada para "${CFG.PASTA_DRIVE}". Seus dados continuam lá.`, "ok");
      } catch (x) { console.warn(x); $("#nome-pasta").textContent = antigo; }
      break;
    }
  }
  if (!ids.pasta) ids.pasta = await criarPasta(CFG.PASTA_DRIVE);
  ids.backups = (await buscar("backups", ids.pasta, true)) || (await criarPasta("backups", ids.pasta));
  ids.indice = await buscar("perfis.json", ids.pasta, false);
  if (ids.indice) indice = await lerJson(ids.indice);
  else { // primeira vez: o arquivo original vira a pessoa principal
    indice = { versao: 1, pessoas: [{ id: "eu", nome: "Eu", relacao: "Eu", arquivo: CFG.ARQUIVO_DADOS, modulos: todosModulos() }] };
    ids.indice = await criarArquivo("perfis.json", ids.pasta, JSON.stringify(indice, null, 2));
  }
  const ultima = localStorage.getItem("pessoaAtiva");
  await abrirPessoa(indice.pessoas.find((p) => p.id === ultima)?.id || indice.pessoas[0].id);
  $("#bloqueado").hidden = true; $("#app").hidden = false; $("#pessoas").hidden = false;
}
async function salvarIndice() { await atualizarArquivo(ids.indice, JSON.stringify(indice, null, 2)); }

async function abrirPessoa(id) {
  status("Abrindo perfil...");
  pessoa = indice.pessoas.find((p) => p.id === id);
  pessoa.modulos = { ...todosModulos(), ...(pessoa.modulos || {}) };
  ids.arquivo = await buscar(pessoa.arquivo, ids.pasta, false);
  if (ids.arquivo) dados = { ...vazio(), ...(await lerJson(ids.arquivo)) };
  else {
    dados = vazio(); dados.perfil.nome = pessoa.nome === "Eu" ? "" : pessoa.nome;
    ids.arquivo = await criarArquivo(pessoa.arquivo, ids.pasta, JSON.stringify(dados, null, 2));
  }
  localStorage.setItem("pessoaAtiva", id);
  grupoSel = null; denteSel = null; remSel = [];
  status("Conectado");
  renderPessoas(); aplicarModulos(); renderTudo(); listarBackups();
}

// ---------- Seletor de pessoas ----------
const CORES_PESSOA = ["#3b82f6", "#facc15", "#ef4444", "#38bdf8", "#a5b4fc", "#93c5fd"];
const iniciais = (n) => (n || "?").trim().split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();
const nomePessoa = (p) => (p.id === pessoa?.id && dados?.perfil?.nome) || p.nome;
function avatar(p) { return `<span class="avatar" style="--c:${p.cor || CORES_PESSOA[0]}">${esc(iniciais(nomePessoa(p)))}</span>`; }
function renderPessoas() {
  $("#pessoa-atual").innerHTML = `${avatar(pessoa)}<span class="pnome">${esc(nomePessoa(pessoa))}</span><span class="seta">▾</span>`;
  $("#menu-pessoas").innerHTML = indice.pessoas.map((p) => `<button class="item ${p.id === pessoa.id ? "ativo" : ""}" data-pessoa="${p.id}">${avatar(p)}
      <span><b>${esc(nomePessoa(p))}</b><small>${esc(p.relacao || "")}</small></span></button>`).join("") +
    `<form id="form-pessoa" class="nova"><input name="nome" placeholder="Nome" required><select name="relacao">
      <option>Mãe</option><option>Pai</option><option>Filha</option><option>Filho</option><option>Parceira</option><option>Parceiro</option><option>Outro</option></select>
      <button type="submit">+ Adicionar pessoa</button></form>`;
}
$("#pessoa-atual").onclick = (e) => { e.stopPropagation(); $("#menu-pessoas").hidden = !$("#menu-pessoas").hidden; };
document.addEventListener("click", (e) => { if (!e.target.closest("#pessoas")) $("#menu-pessoas").hidden = true; });
$("#menu-pessoas").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-pessoa]"); if (!b) return;
  $("#menu-pessoas").hidden = true;
  if (b.dataset.pessoa !== pessoa.id) try { await abrirPessoa(b.dataset.pessoa); } catch (x) { erro(x); }
});
$("#menu-pessoas").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = e.target, id = uid();
  const p = { id, nome: f.nome.value.trim(), relacao: f.relacao.value, arquivo: `dados-${id}.json`,
    cor: CORES_PESSOA[indice.pessoas.length % CORES_PESSOA.length], modulos: todosModulos() };
  try { indice.pessoas.push(p); await salvarIndice(); $("#menu-pessoas").hidden = true; await abrirPessoa(id); } catch (x) { erro(x); }
});

// Seções ativas por pessoa
function aplicarModulos() {
  const m = pessoa.modulos;
  const mapa = { agenda: "agenda", medidas: "medidas", cargas: "cargas", casa: "casa", sono: "sono", imune: "imune", exames: "exames", bucal: "bucal" };
  for (const k in mapa) document.querySelector(`nav button[data-aba="${mapa[k]}"]`).hidden = !m[k];
  const atual = document.querySelector("nav button.ativa");
  if (atual?.hidden) document.querySelector('nav button[data-aba="geral"]').click();
  $("#hub-corpo").hidden = !(m.cargas || m.casa);
  $("#modulos").innerHTML = Object.entries(MODULOS).map(([k, n]) => `<label class="check"><input type="checkbox" data-mod="${k}" ${m[k] ? "checked" : ""}> ${n}</label>`).join("");
  $("#btn-remover-pessoa").hidden = indice.pessoas.length < 2;
}
$("#modulos").addEventListener("change", async (e) => {
  const k = e.target.dataset.mod; if (!k) return;
  pessoa.modulos[k] = e.target.checked;
  aplicarModulos(); renderTudo();
  try { await salvarIndice(); status("Seções salvas"); } catch (x) { erro(x); }
});
$("#btn-remover-pessoa").onclick = async () => {
  if (!confirm(`Tirar ${nomePessoa(pessoa)} da lista? O arquivo de dados continua no seu Drive (${pessoa.arquivo}).`)) return;
  try {
    indice.pessoas = indice.pessoas.filter((p) => p.id !== pessoa.id); await salvarIndice();
    await abrirPessoa(indice.pessoas[0].id);
  } catch (x) { erro(x); }
};

async function salvar() {
  status("Salvando...");
  const btn = btnAtivo; btnAtivo = null;
  estadoBotao(btn, "salvando");
  try {
    dados.atualizadoEm = new Date().toISOString();
    const json = JSON.stringify(dados, null, 2);
    await atualizarArquivo(ids.arquivo, json);
    await backupDiario(json);
  } catch (x) { estadoBotao(btn, "falha"); throw x; }
  status("Salvo " + new Date().toLocaleTimeString("pt-BR"));
  estadoBotao(btn, "ok");
  toast("Salvo no seu Google Drive", "ok");
}

// ---------- Retorno visual: botões e avisos ----------
let btnAtivo = null;
function toast(txt, tipo = "info") {
  let box = $("#toasts");
  if (!box) { box = document.createElement("div"); box.id = "toasts"; box.setAttribute("aria-live", "polite"); document.body.append(box); }
  const t = document.createElement("div");
  t.className = `toast ${tipo}`;
  t.innerHTML = `<span class="ti">${tipo === "ok" ? "✓" : tipo === "erro" ? "!" : "i"}</span><span>${esc(txt)}</span>`;
  box.append(t);
  setTimeout(() => t.classList.add("sai"), tipo === "aviso" ? 4200 : 2600);
  setTimeout(() => t.remove(), tipo === "aviso" ? 4600 : 3000);
}
function estadoBotao(b, est) {
  if (!b || !b.isConnected) return;
  if (!b.dataset.txt) b.dataset.txt = b.innerHTML;
  clearTimeout(b._t);
  b.classList.remove("salvando", "ok", "falha");
  if (est === "salvando") { b.classList.add("salvando"); b.innerHTML = '<span class="spin"></span>Salvando…'; b.disabled = true; return; }
  b.disabled = false;
  if (est === "ok") { b.classList.add("ok"); b.innerHTML = "✓ Salvo"; }
  if (est === "falha") { b.classList.add("falha"); b.innerHTML = "Não salvou"; }
  b._t = setTimeout(() => { b.classList.remove("ok", "falha"); b.innerHTML = b.dataset.txt; delete b.dataset.txt; }, 1800);
}
// Unidades e faixas plausíveis dos campos numéricos
const FAIXA_CAMPO = {
  altura: [50, 250, "cm"], peso: [2, 300, "kg"], gordura: [2, 70, "%"], pescoco: [20, 70, "cm"], ombros: [60, 180, "cm"], peito: [40, 180, "cm"],
  bracoD: [10, 70, "cm"], bracoE: [10, 70, "cm"], antebracoD: [10, 50, "cm"], antebracoE: [10, 50, "cm"], cintura: [40, 200, "cm"], quadril: [50, 200, "cm"],
  coxaD: [25, 100, "cm"], coxaE: [25, 100, "cm"], panturrilhaD: [15, 70, "cm"], panturrilhaE: [15, 70, "cm"], carga: [0, 500, "kg"], reps: [1, 100, ""], series: [1, 20, ""],
  duracao: [1, 600, "min"], rpe: [1, 10, ""], despertares: [0, 30, ""],
};
function checaCampo(i) {
  const f = FAIXA_CAMPO[i.name]; if (!f) return true;
  const v = i.value === "" ? null : +i.value;
  const lab = i.closest("label"); let dica = lab.querySelector(".dica-campo");
  const ruim = v != null && (v < f[0] || v > f[1]);
  i.closest(".campo-un")?.classList.toggle("aviso", ruim);
  if (ruim) {
    if (!dica) { dica = document.createElement("small"); dica.className = "dica-campo"; lab.append(dica); }
    dica.textContent = i.name === "altura" && v > 0 && v < 3 ? `Parece estar em metros. Use centímetros: ${Math.round(v * 100)}`
      : `Valor incomum. O esperado fica entre ${f[0]} e ${f[1]}${f[2] ? " " + f[2] : ""}.`;
  } else dica?.remove();
  return !ruim;
}
document.querySelectorAll('input[type=number]').forEach((i) => {
  const f = FAIXA_CAMPO[i.name], lab = i.closest("label");
  if (!f || !lab) return;
  if (f[2]) {
    const w = document.createElement("span"); w.className = "campo-un"; w.dataset.un = f[2];
    i.replaceWith(w); w.append(i);
    lab.firstChild.textContent = lab.firstChild.textContent.replace(/\s*\((cm|kg|min)\)/, "").replace(/^%\s*gordura/, "Gordura");
  }
  i.min ||= 0; i.addEventListener("input", () => checaCampo(i));
});
// Antes de qualquer formulário salvar: guarda o botão e confere valores improváveis
document.addEventListener("submit", (e) => {
  const f = e.target;
  btnAtivo = e.submitter || f.querySelector('button[type=submit], button:not([type])');
  const ruins = [...f.querySelectorAll("input[type=number]")].filter((i) => !checaCampo(i));
  if (ruins.length && f.dataset.confirmado !== "1") {
    e.preventDefault(); e.stopImmediatePropagation(); btnAtivo = null;
    f.dataset.confirmado = "1"; ruins[0].focus();
    toast("Confira o valor destacado. Se estiver certo, clique em salvar de novo.", "aviso");
    return;
  }
  delete f.dataset.confirmado;
  setTimeout(() => (btnAtivo = null));
}, true);
document.addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b || b.type === "submit" || b.closest("nav")) return;
  btnAtivo = b; setTimeout(() => (btnAtivo = null));
}, true);
async function backupDiario(json, forcar = false) {
  const nome = forcar ? `backup-${pessoa.id}-${new Date().toISOString().replace(/[:.]/g, "-")}.json` : `backup-${pessoa.id}-${hoje()}.json`;
  const id = forcar ? null : await buscar(nome, ids.backups, false);
  if (id) await atualizarArquivo(id, json); else await criarArquivo(nome, ids.backups, json);
}
async function listarBackups() {
  const q = `'${ids.backups}' in parents and trashed=false`;
  const r = await (await req(`${API}/files?q=${encodeURIComponent(q)}&orderBy=name desc&pageSize=200&fields=files(id,name,modifiedTime)`)).json();
  const meus = r.files.filter((f) => f.name.startsWith(`backup-${pessoa.id}-`) || (pessoa.id === "eu" && /^backup-\d/.test(f.name)));
  $("#lista-backups").innerHTML = meus.map((f) => `<li>${esc(f.name)} <button class="sec" data-rest="${f.id}">Restaurar</button></li>`).join("") || "<li>Nenhum backup ainda.</li>";
}
$("#lista-backups").onclick = async (e) => {
  const id = e.target.dataset.rest;
  if (!id || !confirm("Substituir os dados atuais por este backup? (O estado atual vira um backup antes.)")) return;
  try {
    await backupDiario(JSON.stringify(dados, null, 2), true);
    dados = { ...vazio(), ...(await (await req(`${API}/files/${id}?alt=media`)).json()) };
    await salvar(); renderTudo(); listarBackups();
  } catch (x) { erro(x); }
};
$("#btn-backup").onclick = async () => { try { await backupDiario(JSON.stringify(dados, null, 2), true); listarBackups(); status("Backup criado"); } catch (e) { erro(e); } };
$("#btn-exportar").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(dados, null, 2)], { type: "application/json" }));
  a.download = `saude-${hoje()}.json`; a.click();
};
$("#inp-importar").onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const novo = JSON.parse(await f.text());
    if (!confirm("Importar e substituir os dados atuais? (O estado atual vira um backup antes.)")) return;
    await backupDiario(JSON.stringify(dados, null, 2), true);
    dados = { ...vazio(), ...novo }; await salvar(); renderTudo(); listarBackups();
  } catch (x) { erro(x); }
  e.target.value = "";
};

// ---------- Abas ----------
document.querySelectorAll("nav button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll("nav button").forEach((x) => x.classList.toggle("ativa", x === b));
  document.querySelectorAll(".aba").forEach((s) => (s.hidden = s.id !== "aba-" + b.dataset.aba));
  renderTudo(); // redesenha os gráficos com a aba visível
}));

const formObj = (f) => Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, f.elements[k].type === "number" && v !== "" ? Number(v) : v]));
const porData = (a) => [...a].sort((x, y) => x.data.localeCompare(y.data));

const COR = { azul: "#3b82f6", azul2: "#60a5fa", amarelo: "#facc15", vermelho: "#ef4444", txt: "#e7effb", mut: "#8aa4c8", grade: "rgba(138,164,200,.12)" };
function grafico(id, rotulo, pontos, extras = [], tipo = "line", escalasExtra = {}) {
  graficos[id]?.destroy();
  graficos[id] = new Chart(document.getElementById(id), {
    type: tipo,
    data: { labels: pontos.map((p) => p.x), datasets: [{ label: rotulo, data: pontos.map((p) => p.y), borderColor: COR.azul, borderWidth: 3, pointRadius: 4,
      backgroundColor: tipo === "bar" ? COR.azul : "rgba(59,130,246,.15)", fill: tipo !== "bar", borderRadius: 6, tension: 0.35 }, ...extras] },
    options: { plugins: { legend: { labels: { color: COR.txt, usePointStyle: true } } },
      scales: { x: { ticks: { color: COR.mut }, grid: { color: COR.grade } }, y: { ticks: { color: COR.mut }, grid: { color: COR.grade } }, ...escalasExtra } },
  });
}
function idade(n) {
  if (!n) return "";
  const d = new Date(n), h = new Date();
  let i = h.getFullYear() - d.getFullYear();
  if (h < new Date(h.getFullYear(), d.getMonth(), d.getDate())) i--;
  return i;
}
async function acao(fn) { try { fn(); renderTudo(); await salvar(); } catch (e) { erro(e); } }

// ---------- Perfil ----------
$("#form-perfil").onsubmit = async (e) => {
  e.preventDefault(); const p = formObj(e.target); delete p.idade;
  await acao(() => (dados.perfil = p));
  if (p.nome && p.nome !== pessoa.nome) { pessoa.nome = p.nome; try { await salvarIndice(); } catch (x) { erro(x); } }
  renderPessoas();
};
$("#form-perfil").nascimento.onchange = (e) => ($("#form-perfil").idade.value = idade(e.target.value));

// ---------- Medidas ----------
const CAMPOS_MEDIDA = { peso: "Peso (kg)", imc: "IMC", gordura: "% gordura", pescoco: "Pescoço", ombros: "Ombros", peito: "Peito", bracoD: "Braço D", bracoE: "Braço E", antebracoD: "Antebraço D", antebracoE: "Antebraço E", cintura: "Cintura", quadril: "Quadril", coxaD: "Coxa D", coxaE: "Coxa E", panturrilhaD: "Panturrilha D", panturrilhaE: "Panturrilha E" };
$("#form-medida").onsubmit = (e) => {
  e.preventDefault();
  const m = formObj(e.target); m.id = uid();
  for (const k in m) if (m[k] === "") delete m[k];
  if (m.gordura == null) { const est = gorduraNavy(m); if (est != null) { m.gordura = est; m.gorduraEstimada = "US Navy"; } }
  acao(() => dados.medidas.push(m));
  e.target.reset(); e.target.data.value = hoje(); previaGordura();
};
$("#form-medida").addEventListener("input", previaGordura);
const imc = (m) => (m.peso && dados.perfil.altura ? +(m.peso / (dados.perfil.altura / 100) ** 2).toFixed(1) : undefined);

// Antebraço e panturrilha passaram a ter lado D e E: o valor antigo (um campo só) vira o lado direito.
function migrarMedidas(d) {
  for (const m of d.medidas || []) for (const k of ["antebraco", "panturrilha"])
    if (m[k] != null) { if (m[k + "D"] == null) m[k + "D"] = m[k]; delete m[k]; }
}
// % de gordura estimada pelo método da Marinha dos EUA (US Navy), medidas em cm.
function gorduraNavy(m, perfil = dados.perfil) {
  const h = +perfil.altura, pe = +m.pescoco, ci = +m.cintura, qu = +m.quadril;
  if (!h || !pe || !ci) return null;
  let v;
  if (perfil.sexo === "Feminino") { if (!qu || ci + qu - pe <= 0) return null; v = 495 / (1.29579 - 0.35004 * Math.log10(ci + qu - pe) + 0.221 * Math.log10(h)) - 450; }
  else if (perfil.sexo === "Masculino") { if (ci - pe <= 0) return null; v = 495 / (1.0324 - 0.19077 * Math.log10(ci - pe) + 0.15456 * Math.log10(h)) - 450; }
  else return null;
  return v > 2 && v < 70 ? +v.toFixed(1) : null;
}
// Valor medido tem prioridade; sem ele, usa a estimativa.
const comEstimativa = (m) => { if (m.gordura != null) return m; const e = gorduraNavy(m); return e == null ? m : { ...m, gordura: e, gorduraEstimada: "US Navy" }; };
// Faixa saudável por sexo e idade (Gallagher et al., 2000)
function faixaGordura(sexo, anos) {
  if (!sexo || anos === "" || anos < 20) return null;
  const T = sexo === "Feminino" ? [[39, 21, 32], [59, 23, 33], [200, 24, 35]] : [[39, 8, 19], [59, 11, 21], [200, 13, 24]];
  const [ate, min, max] = T.find((t) => anos <= t[0]);
  return { min, max, txt: `${sexo === "Feminino" ? "mulheres" : "homens"} ${ate === 39 ? "20 a 39" : ate === 59 ? "40 a 59" : "60+"} anos` };
}
function previaGordura() {
  const f = $("#form-medida"), i = f.gordura, m = formObj(f);
  for (const k in m) if (m[k] === "") delete m[k];
  const e = gorduraNavy(m);
  i.placeholder = e != null ? `≈ ${e}` : "";
  let n = $("#nota-gordura");
  const falta = !dados?.perfil?.altura ? "a altura no Perfil" : !dados.perfil.sexo ? "o sexo no Perfil" : dados.perfil.sexo === "Feminino" ? "pescoço, cintura e quadril" : "pescoço e cintura";
  n.innerHTML = e != null
    ? `Deixando <b>Gordura</b> vazio, salvo a estimativa de <b>${e}%</b> pelo método da Marinha dos EUA. Se você medir (bioimpedância, adipômetro ou DEXA), digite o valor: ele tem prioridade.`
    : `Deixe <b>Gordura</b> vazio para o site estimar pelo método da Marinha dos EUA. Para isso, preencha ${falta}.`;
}

// ---------- Cargas ----------
$("#form-carga").onsubmit = (e) => {
  e.preventDefault();
  const c = formObj(e.target); c.id = uid(); c.exercicio = c.exercicio.trim(); if (!c.grupo) delete c.grupo;
  acao(() => dados.cargas.push(c));
  e.target.carga.value = ""; e.target.reps.value = "";
};
const rm1 = (c) => +(c.carga * (1 + c.reps / 30)).toFixed(1); // fórmula de Epley

// ---------- Exames ----------
function linhaItem(it = {}) {
  const tr = document.createElement("tr");
  tr.innerHTML = `<td><input name="nome" list="lista-itens" value="${esc(it.nome)}"></td><td><input name="valor" value="${esc(it.valor)}"></td>
    <td><input name="unidade" value="${esc(it.unidade)}"></td><td><input name="refMin" type="number" step="any" value="${esc(it.refMin)}"></td>
    <td><input name="refMax" type="number" step="any" value="${esc(it.refMax)}"></td><td><button type="button">✕</button></td>`;
  tr.querySelector("button").onclick = () => tr.remove();
  $("#tab-itens-exame tbody").append(tr);
}
$("#btn-add-item").onclick = () => linhaItem();
linhaItem();
$("#form-exame").onsubmit = (e) => {
  e.preventDefault();
  const f = e.target;
  const itens = [...f.querySelectorAll("tbody tr")].filter((tr) => tr.querySelector("[name=nome]").value.trim() && tr.querySelector("[name=valor]").value.trim()).map((tr) => {
    const o = {}; tr.querySelectorAll("input").forEach((i) => { if (i.value !== "") o[i.name] = i.type === "number" ? Number(i.value) : i.value; });
    const n = Number(String(o.valor).replace(",", ".")); if (!isNaN(n)) o.valor = n;
    return o;
  });
  if (!itens.length) return alert("Preencha ao menos um item com valor.");
  const ex = { id: uid(), data: f.data.value, tipo: f.tipo.value.trim(), laboratorio: f.laboratorio.value, obs: f.obs.value, resultados: itens };
  acao(() => dados.exames.push(ex));
  f.reset(); f.data.value = hoje(); $("#tab-itens-exame tbody").innerHTML = ""; linhaItem();
};
const foraRef = (r) => typeof r.valor === "number" && ((r.refMin != null && r.valor < r.refMin) || (r.refMax != null && r.valor > r.refMax));

// Painel de sangue: [nome, unidade, min, max, minFem, maxFem] (valores típicos de adultos)
const PAINEL_SANGUE = [
  ["Hemoglobina", "g/dL", 13.5, 17.5, 12, 15.5], ["Hematócrito", "%", 40, 50, 36, 46],
  ["Leucócitos", "/mm³", 4000, 11000], ["Plaquetas", "/mm³", 150000, 450000],
  ["Glicose (jejum)", "mg/dL", 70, 99], ["Hemoglobina glicada (HbA1c)", "%", null, 5.6],
  ["Colesterol total", "mg/dL", null, 190], ["LDL", "mg/dL", null, 130], ["HDL", "mg/dL", 40, null, 50, null],
  ["Triglicerídeos", "mg/dL", null, 150], ["Creatinina", "mg/dL", 0.7, 1.3, 0.6, 1.1], ["Ureia", "mg/dL", 15, 45],
  ["Ácido úrico", "mg/dL", 3.5, 7.2, 2.6, 6], ["TGO (AST)", "U/L", null, 40], ["TGP (ALT)", "U/L", null, 41],
  ["TSH", "µUI/mL", 0.4, 4.5], ["Vitamina D (25-OH)", "ng/mL", 20, 100], ["Vitamina B12", "pg/mL", 200, 900],
  ["Ferritina", "ng/mL", 30, 400, 15, 150], ["PCR ultrassensível", "mg/L", null, 3],
];
$("#btn-preset-sangue").onclick = () => {
  const fem = dados?.perfil?.sexo === "Feminino";
  const a = idade(dados?.perfil?.nascimento);
  if (a !== "" && a < 18) alert("Atenção: as referências pré-preenchidas são de adultos. Para menores de 18 anos, use as referências do laudo.");
  $("#form-exame").tipo.value ||= "Sangue";
  const ja = new Set([...document.querySelectorAll("#tab-itens-exame [name=nome]")].map((i) => i.value.trim()));
  document.querySelectorAll("#tab-itens-exame tbody tr").forEach((tr) => { if (!tr.querySelector("[name=nome]").value) tr.remove(); });
  for (const [nome, unidade, a, b, af, bf] of PAINEL_SANGUE) {
    if (ja.has(nome)) continue;
    const [refMin, refMax] = fem && af !== undefined ? [af, bf] : [a, b];
    linhaItem({ nome, unidade, refMin: refMin ?? "", refMax: refMax ?? "" });
  }
};

// ---------- Treinos em casa ----------
const ROTINAS = {
  "Força corpo inteiro": ["Agachamento livre 4x15", "Flexão de braço 4x máx", "Afundo alternado 3x12 cada perna", "Remada com mochila 4x12", "Ponte de glúteo 3x15", "Prancha 3x40s"],
  "Superiores": ["Flexão aberta 4x máx", "Flexão diamante 3x10", "Mergulho na cadeira 4x12", "Pike push-up 3x8", "Prancha com toque no ombro 3x20"],
  "Inferiores": ["Agachamento búlgaro na cadeira 4x10 cada", "Agachamento sumô 4x15", "Cadeirinha na parede 3x45s", "Ponte unilateral 3x12 cada", "Panturrilha unilateral 4x15"],
  "HIIT 20 min": ["5 rodadas de 40s esforço / 20s pausa:", "Polichinelo", "Burpee", "Mountain climber", "Agachamento com salto"],
  "Core e mobilidade": ["Prancha frontal 3x45s", "Prancha lateral 3x30s cada", "Dead bug 3x12", "Superman 3x15", "Alongamento de quadril e torácica 10 min"],
  "Livre": [],
};
$("#sel-rotina").innerHTML = Object.keys(ROTINAS).map((r) => `<option>${r}</option>`).join("");
$("#sel-rotina").onchange = (e) => ($("#form-casa").exercicios.value = ROTINAS[e.target.value].join("\n"));
$("#sel-rotina").onchange({ target: $("#sel-rotina") });
$("#form-casa").onsubmit = (e) => {
  e.preventDefault();
  const t = formObj(e.target); t.id = uid();
  acao(() => dados.treinosCasa.push(t));
  e.target.duracao.value = ""; e.target.rpe.value = ""; e.target.obs.value = "";
};
function semana(d) { // segunda-feira da semana
  const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toISOString().slice(0, 10);
}

// ---------- Sono ----------
function horasSono(dormir, acordar) {
  const [hd, md] = dormir.split(":").map(Number), [ha, ma] = acordar.split(":").map(Number);
  let min = ha * 60 + ma - (hd * 60 + md); if (min <= 0) min += 1440;
  return +(min / 60).toFixed(2);
}
$("#form-sono").onsubmit = (e) => {
  e.preventDefault();
  const n = formObj(e.target); n.id = uid(); n.qualidade = Number(n.qualidade); n.horas = horasSono(n.dormir, n.acordar);
  if (n.despertares === "") delete n.despertares;
  acao(() => dados.sono.push(n));
  e.target.obs.value = ""; e.target.despertares.value = "";
};
const fmtH = (h) => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;

// ---------- Saúde bucal ----------
$("#form-bucal").onsubmit = (e) => {
  e.preventDefault();
  const b = formObj(e.target); b.id = uid(); if (!b.dentes) delete b.dentes;
  acao(() => dados.bucal.push(b));
  e.target.obs.value = "";
};
const somaMeses = (d, m) => { const x = new Date(d + "T12:00:00"); x.setMonth(x.getMonth() + m); return x.toISOString().slice(0, 10); };
const diasAte = (d) => Math.round((new Date(d + "T12:00:00") - new Date(hoje() + "T12:00:00")) / 864e5);
const card = (titulo, texto) => `<div class="card"><b>${titulo}</b><span>${texto}</span></div>`;

// Posição do valor numa barra: faixa normal ocupa 20%–80%
function faixa(r) {
  const a = r.refMin, b = r.refMax;
  if (a == null && b == null) return "";
  let pos;
  if (a != null && b != null) pos = 20 + ((r.valor - a) / (b - a || 1)) * 60;
  else if (b != null) pos = (r.valor / (b || 1)) * 80;
  else pos = 20 + ((r.valor - a) / (a || 1)) * 60;
  pos = Math.max(2, Math.min(98, pos));
  return `<div class="faixa"><i class="${foraRef(r) ? "fora" : ""}" style="left:${pos}%"></i></div>`;
}

// ---------- Mapa muscular ----------
const GRUPOS = {
  peito: { nome: "Peito", medidas: ["peito"], kw: ["supino", "crucifixo", "peck", "fly", "crossover", "peitoral", "flexão", "flexao"] },
  ombros: { nome: "Ombros", medidas: ["ombros"], kw: ["desenvolvimento", "elevação lateral", "elevacao lateral", "elevação frontal", "elevacao frontal", "militar", "arnold", "pike", "crucifixo inverso"] },
  biceps: { nome: "Bíceps", medidas: ["bracoD", "bracoE"], kw: ["rosca", "bíceps", "biceps", "martelo", "barra fixa supinada"] },
  triceps: { nome: "Tríceps", medidas: ["bracoD", "bracoE"], kw: ["tríceps", "triceps", "testa", "mergulho", "paralela", "francês", "frances", "coice", "pulley", "diamante"] },
  antebraco: { nome: "Antebraço", medidas: ["antebracoD", "antebracoE"], kw: ["punho", "antebraço", "antebraco", "farmer"] },
  abdomen: { nome: "Abdômen", medidas: ["cintura"], kw: ["abdominal", "abdômen", "abdomen", "prancha", "crunch", "dead bug", "core", "elevação de pernas", "mountain climber"] },
  obliquos: { nome: "Oblíquos", medidas: ["cintura"], kw: ["oblíquo", "obliquo", "russian twist", "prancha lateral", "rotação de tronco", "rotacao de tronco", "lenhador", "bicicleta", "mountain climber"] },
  quadriceps: { nome: "Quadríceps", medidas: ["coxaD", "coxaE"], kw: ["agachamento", "leg press", "extensora", "afundo", "búlgaro", "bulgaro", "hack", "passada", "cadeirinha", "burpee"] },
  adutores: { nome: "Adutores", medidas: ["coxaD", "coxaE"], kw: ["adutor", "adução", "aducao", "sumô", "sumo", "copenhagen"] },
  panturrilha: { nome: "Panturrilhas", medidas: ["panturrilhaD", "panturrilhaE"], kw: ["panturrilha", "gêmeos", "gemeos", "calf"] },
  trapezio: { nome: "Trapézio", medidas: ["pescoco"], kw: ["encolhimento", "trapézio", "trapezio", "face pull", "remada alta"] },
  dorsais: { nome: "Dorsais", medidas: [], kw: ["puxada", "barra fixa", "pulldown", "pull-up", "pullover", "dorsal", "remada"] },
  romboides: { nome: "Romboides", medidas: [], kw: ["romboide", "remada", "serrote", "crucifixo inverso", "face pull", "retração escapular", "retracao escapular"] },
  lombar: { nome: "Lombar", medidas: [], kw: ["lombar", "hiperextensão", "hiperextensao", "superman", "good morning", "terra"] },
  gluteos: { nome: "Glúteos", medidas: ["quadril"], kw: ["glúteo", "gluteo", "hip thrust", "ponte", "elevação pélvica", "elevacao pelvica", "abdução", "abducao", "sumô", "sumo", "búlgaro", "bulgaro"] },
  posteriores: { nome: "Posterior de coxa", medidas: ["coxaD", "coxaE"], kw: ["stiff", "flexora", "terra", "nordic", "good morning"] },
};
const ALIAS_GRUPO = { costas: "dorsais" }; // registros antigos
const gruposDoTexto = (t) => { t = String(t || "").toLowerCase(); return Object.keys(GRUPOS).filter((g) => GRUPOS[g].kw.some((k) => t.includes(k))); };
const gruposDaCarga = (c) => (c.grupo ? [ALIAS_GRUPO[c.grupo] || c.grupo].filter((g) => GRUPOS[g]) : gruposDoTexto(c.exercicio));
$("#sel-grupo").innerHTML = '<option value="">Automático</option>' + Object.entries(GRUPOS).map(([k, g]) => `<option value="${k}">${g.nome}</option>`).join("");

// Poses do mapa: imagens e áreas clicáveis ficam em assets/mapa/poses.js (coordenadas em % da imagem).
const CFG_MAPA = window.POSES_MAPA || { segundos: 15, poses: [] };
const POSES = CFG_MAPA.poses;
let poseIdx = 0, timerPose = null, mouseNoMapa = false;
const mapaPausado = () => localStorage.getItem("mapaPausado") === "1" || matchMedia("(prefers-reduced-motion: reduce)").matches;
function svgForma(f, W, H, attrs) {
  const X = (v) => +(v * W / 100).toFixed(1), Y = (v) => +(v * H / 100).toFixed(1);
  if (f.elipse) { const [cx, cy, rx, ry, rot = 0] = f.elipse;
    return `<ellipse cx="${X(cx)}" cy="${Y(cy)}" rx="${X(rx)}" ry="${Y(ry)}" transform="rotate(${rot} ${X(cx)} ${Y(cy)})" ${attrs}/>`; }
  if (f.ret) { const [x, y, w, h, r = 0] = f.ret; return `<rect x="${X(x)}" y="${Y(y)}" width="${X(w)}" height="${Y(h)}" rx="${X(r)}" ${attrs}/>`; }
  return `<polygon points="${f.poli.map((v, i) => (i % 2 ? Y(v) : X(v))).join(" ")}" ${attrs}/>`;
}
function agendaPose() {
  clearTimeout(timerPose);
  const btn = $("#btn-pausa-mapa");
  if (btn) { btn.hidden = POSES.length < 2; btn.classList.toggle("ativo", mapaPausado()); btn.innerHTML = mapaPausado() ? "▶ Animar mapa" : "❚❚ Pausar mapa"; }
  if (POSES.length < 2 || mapaPausado()) return;
  timerPose = setTimeout(() => {
    if (mouseNoMapa || grupoSel) return agendaPose(); // não troca enquanto você usa o mapa
    trocaPose((poseIdx + 1) % POSES.length);
  }, (CFG_MAPA.segundos || 15) * 1000);
}
function trocaPose(i) {
  const svg = $("#corpo");
  svg.classList.add("saindo");
  setTimeout(() => { poseIdx = i; renderCorpo(); svg.classList.remove("saindo"); }, 450);
}
let grupoSel = null;
const FAIXAS = [
  { max: 3, cor: "#2563eb", txt: "até 3d" }, { max: 7, cor: "#38bdf8", txt: "4–7d" },
  { max: 14, cor: "#facc15", txt: "8–14d" }, { max: Infinity, cor: "#ef4444", txt: "15d+" },
];
const SEM_COR = "rgba(138,164,200,.35)";
const corDias = (d) => (d == null ? SEM_COR : FAIXAS.find((f) => d <= f.max).cor);

function estadoGrupos() {
  const est = {};
  for (const g in GRUPOS) est[g] = { sessoes: [] };
  dados.cargas.forEach((c) => gruposDaCarga(c).forEach((g) => est[g].sessoes.push({ data: c.data, txt: `${c.exercicio}: ${c.carga} kg × ${c.reps}`, carga: c })));
  dados.treinosCasa.forEach((t) => {
    const gs = new Set(gruposDoTexto(t.exercicios + " " + t.rotina));
    gs.forEach((g) => est[g].sessoes.push({ data: t.data, txt: `Em casa: ${t.rotina}` }));
  });
  for (const g in est) {
    est[g].sessoes.sort((a, b) => b.data.localeCompare(a.data));
    const u = est[g].sessoes[0];
    est[g].dias = u ? -diasAte(u.data) : null;
  }
  return est;
}

function renderCorpo() {
  const est = estadoGrupos();
  const pose = POSES[poseIdx] || POSES[0];
  if (!pose) return;
  const { largura: W, altura: H } = pose;
  const mask = pose.silhueta ? 'mask="url(#sil-corpo)"' : "";
  const formas = pose.areas.filter((f) => GRUPOS[f.g]).map((f) => {
    const d = est[f.g].dias;
    return svgForma(f, W, H, `${mask} class="musc ${d == null ? "vazio" : ""} ${f.g === grupoSel ? "sel" : ""}" data-grupo="${f.g}" style="--c:${corDias(d)}"`);
  }).join("");
  const sel = grupoSel ? pose.areas.filter((f) => f.g === grupoSel).map((f) => svgForma(f, W, H, 'class="contorno"')).join("") : "";
  $("#corpo").setAttribute("viewBox", `0 0 ${W} ${H}`);
  $("#corpo").innerHTML = `
    ${pose.silhueta ? `<defs><mask id="sil-corpo" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}">
      <image href="${pose.silhueta}" width="${W}" height="${H}" preserveAspectRatio="none"/></mask></defs>` : ""}
    <image href="${pose.img}" width="${W}" height="${H}" preserveAspectRatio="none"/>
    <g class="tinta">${formas}</g><g class="realce">${sel}</g>
    ${(pose.rotulos || []).map(([t, x, y]) => `<text class="lado" x="${x * W / 100}" y="${y * H / 100}">${esc(t)}</text>`).join("")}`;
  $("#poses-mapa").innerHTML = POSES.length > 1 ? POSES.map((p, i) => `<button class="${i === poseIdx ? "ativa" : ""}" data-pose="${i}" title="${esc(p.nome)}" aria-label="${esc(p.nome)}"></button>`).join("") : "";
  agendaPose();
  // tooltip nativo por grupo
  $("#corpo").querySelectorAll(".musc").forEach((n) => n.insertAdjacentHTML("afterbegin", `<title>${GRUPOS[n.dataset.grupo].nome}</title>`));
  // legenda com contagem
  const cont = FAIXAS.map((f, i) => Object.values(est).filter((e) => e.dias != null && e.dias <= f.max && (i === 0 || e.dias > FAIXAS[i - 1].max)).length);
  const sem = Object.values(est).filter((e) => e.dias == null).length;
  $("#legenda-musc").innerHTML = FAIXAS.map((f, i) => `<span><i style="background:${f.cor}"></i>${f.txt}<b>${cont[i]}</b></span>`).join("") +
    `<span><i style="background:${SEM_COR}"></i>sem registro<b>${sem}</b></span>`;
  const emDia = cont[0] + cont[1], total = Object.keys(GRUPOS).length;
  $("#resumo-musc").innerHTML = `<b>${emDia}</b>/${total} em dia`;
  // painel lateral
  const box = $("#info-musculo");
  if (!grupoSel) {
    const ordem = Object.keys(GRUPOS).sort((a, b) => (est[b].dias ?? 999) - (est[a].dias ?? 999));
    const atrasados = ordem.filter((g) => est[g].dias == null || est[g].dias > 7).slice(0, 6);
    const tile = (n, rot, cor) => `<div class="tile-m"><b style="color:${cor}">${n}</b><span>${rot}</span></div>`;
    box.innerHTML = `<span class="rot">Prioridades de treino</span><h3>Músculos esperando por você</h3>
      <div class="tiles-m">${tile(emDia, "em dia", "var(--azul2)")}${tile(cont[2], "atenção", "var(--amarelo)")}${tile(cont[3] + sem, "parados", "var(--vermelho)")}</div>
      <ul class="lista-musc">${atrasados.map((g) => { const d = est[g].dias, pct = d == null ? 100 : Math.min(100, Math.round((d / 21) * 100));
        return `<li><a href="#" data-ir="${g}"><i style="background:${corDias(d)}"></i>${GRUPOS[g].nome}<span>${d == null ? "sem registro" : d + " dias"}</span></a>
          <div class="barra-m"><s style="width:${pct}%;background:${d == null ? "#475569" : corDias(d)}"></s></div></li>`; }).join("") || "<li>Tudo em dia! 💪</li>"}</ul>
      <p class="nota">Clique num músculo do mapa para ver medidas e cargas. Os exercícios são ligados aos músculos pelo nome (ex.: "supino" → peito); em Força dá para escolher o grupo manualmente.</p>`;
    return;
  }
  const g = GRUPOS[grupoSel], e = est[grupoSel];
  const ms = porData(dados.medidas);
  const meds = g.medidas.map((k) => { const a = ms.filter((m) => m[k] != null); const u = a.at(-1), p = a.at(-2);
    return u ? `<li>${CAMPOS_MEDIDA[k]}: <b>${u[k]} cm</b> ${p ? `<span>(${u[k] - p[k] >= 0 ? "+" : ""}${+(u[k] - p[k]).toFixed(1)} desde ${p.data})</span>` : ""}</li>` : ""; }).join("");
  const cargas = e.sessoes.filter((s) => s.carga);
  const melhor = cargas.reduce((m, s) => (!m || rm1(s.carga) > rm1(m.carga) ? s : m), null);
  box.innerHTML = `<span class="rot">Grupo muscular</span><h3>${g.nome}</h3>
    <div><span class="grande" style="color:${e.dias == null ? "var(--mut)" : corDias(e.dias)}">${e.dias == null ? "—" : e.dias === 0 ? "Hoje" : e.dias + "d"}</span>
      <span class="nota"> ${e.dias == null ? "nenhum treino registrado" : e.dias === 0 ? "treinado hoje" : "desde o último treino"}</span></div>
    ${melhor ? `<div class="nota">Melhor 1RM estimado: <b style="color:var(--azul2)">${rm1(melhor.carga)} kg</b> (${esc(melhor.carga.exercicio)})</div>` : ""}
    ${meds ? `<div><span class="rot">Medidas</span><ul>${meds}</ul></div>` : ""}
    <div><span class="rot">Últimos treinos</span><ul>${e.sessoes.slice(0, 5).map((s) => `<li>${esc(s.txt)} <span>${s.data}</span></li>`).join("") || "<li><span>Nenhum ainda</span></li>"}</ul></div>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><button data-registrar="${grupoSel}">Registrar treino</button><button class="sec" data-ir="">Fechar</button></div>`;
}
$("#corpo").addEventListener("mouseenter", () => (mouseNoMapa = true));
$("#corpo").addEventListener("mouseleave", () => (mouseNoMapa = false));
$("#btn-pausa-mapa").onclick = () => { localStorage.setItem("mapaPausado", mapaPausado() ? "0" : "1"); agendaPose(); };
$("#poses-mapa").onclick = (e) => { const b = e.target.closest("[data-pose]"); if (b && +b.dataset.pose !== poseIdx) trocaPose(+b.dataset.pose); };
$("#corpo").addEventListener("click", (e) => { const g = e.target.closest("[data-grupo]")?.dataset.grupo; if (!g) return; grupoSel = grupoSel === g ? null : g; renderCorpo(); });
$("#info-musculo").addEventListener("click", (e) => {
  const ir = e.target.closest("[data-ir]"); if (ir) { e.preventDefault(); grupoSel = ir.dataset.ir || null; renderCorpo(); return; }
  const reg = e.target.closest("[data-registrar]"); if (!reg) return;
  document.querySelector('nav button[data-aba="cargas"]').click();
  $("#form-carga").grupo.value = reg.dataset.registrar; $("#form-carga").exercicio.focus();
});

// ---------- Arcada dentária (numeração FDI), desenhada em SVG ----------
let denteSel = null;
// Vista de espelho: o seu lado direito (D, dentes 1x e 4x) aparece à direita da tela.
const SUP = [28, 27, 26, 25, 24, 23, 22, 21, 11, 12, 13, 14, 15, 16, 17, 18];
const INF = [38, 37, 36, 35, 34, 33, 32, 31, 41, 42, 43, 44, 45, 46, 47, 48];
const dentesDe = (b) => String(b.dentes || "").split(/[^0-9]+/).filter(Boolean).map(Number);
const ESTADO_DENTE = { ok: "#3b82f6", tratado: "#facc15", grave: "#ef4444" };
function estadoDente(regs) {
  if (!regs.length) return null;
  const p = regs[0].procedimento;
  return p === "Canal" || p === "Extração" ? "grave" : p === "Consulta/limpeza" ? "ok" : "tratado";
}
// Cada dente é um recorte da ilustração aprovada (assets/dentes), sem deformar:
// só é reposicionado numa curva mais larga e girado para acompanhar a arcada.
const SPR = window.DENTES_SPRITES || {};
function arcadaLayout(lista, sup, y0) {
  const B = 100, SOBRE = 2; // SOBRE: quanto os contornos se encostam
  const ws = lista.map((n) => (SPR[n]?.tan || 50) - SOBRE), total = ws.reduce((s, w) => s + w, 0);
  const curva = (A) => (s) => { const yy = B * (0.45 * s * s + 0.55 * s ** 4); return { x: A * s, y: sup ? y0 + yy : y0 - yy }; };
  const medir = (A) => { let L = 0, p = curva(A)(-1); const pts = [{ s: -1, L: 0 }];
    for (let i = 1; i <= 800; i++) { const s = -1 + i / 400, q = curva(A)(s); L += Math.hypot(q.x - p.x, q.y - p.y); pts.push({ s, L }); p = q; } return pts; };
  let lo = 100, hi = 2000; // acha a largura que comporta os dentes no tamanho original
  for (let k = 0; k < 40; k++) { const m = (lo + hi) / 2; medir(m).at(-1).L > total ? (hi = m) : (lo = m); }
  const A = (lo + hi) / 2, pts = medir(A), P = curva(A);
  let acc = 0;
  return lista.map((n, i) => {
    const alvo = acc + ws[i] / 2; acc += ws[i];
    let j = pts.findIndex((p) => p.L >= alvo); if (j < 1) j = 1;
    const s = pts[j - 1].s + ((alvo - pts[j - 1].L) / (pts[j].L - pts[j - 1].L || 1)) * (pts[j].s - pts[j - 1].s);
    const p = P(s), dy = B * (0.9 * s + 2.2 * s ** 3), tx = A, ty = sup ? dy : -dy;
    const fi = Math.atan2(sup ? -tx : tx, sup ? ty : -ty) * 180 / Math.PI; // ângulo da face externa
    const nn = [Math.cos(fi * Math.PI / 180), Math.sin(fi * Math.PI / 180)];
    return { n, x: p.x, y: p.y, fi, nn, A };
  });
}
function renderArcada() {
  const regsDe = (n) => porData(dados.bucal).reverse().filter((b) => dentesDe(b).includes(n));
  const sup = arcadaLayout(SUP, true, 0), inf = arcadaLayout(INF, false, 330);
  const desenha = (lay) => lay.map(({ n, x, y, fi, nn }) => {
    const sp = SPR[n]; if (!sp) return "";
    const regs = regsDe(n), est = estadoDente(regs), extr = regs[0]?.procedimento === "Extração";
    const rot = fi - (180 - sp.a0), d = sp.prof / 2 + 16; // recortes espelhados para a vista de espelho
    return `<g class="dente ${n === denteSel ? "sel" : ""} ${extr ? "extraido" : ""} ${est ? "e-" + est : ""}" data-dente="${n}" tabindex="0" role="button" aria-label="Dente ${n}">
      <title>Dente ${n} · ${nomeDente(n)}${regs[0] ? " · " + esc(regs[0].procedimento) : ""}</title>
      <g class="d-spr" transform="translate(${x.toFixed(1)},${y.toFixed(1)}) rotate(${rot.toFixed(1)}) scale(-1,1)">
        <image href="assets/dentes/${n}.png?v=2" x="${-sp.w / 2}" y="${-sp.h / 2}" width="${sp.w}" height="${sp.h}" ${est ? `filter="url(#f-${est})"` : ""}/></g>
      <text class="d-num" x="${(x + nn[0] * d).toFixed(1)}" y="${(y + nn[1] * d + 4).toFixed(1)}">${n}</text></g>`;
  }).join("");
  const filtro = (id, [r, g, b], cor) => `<filter id="f-${id}" x="-60%" y="-60%" width="220%" height="220%" color-interpolation-filters="sRGB">
      <feColorMatrix in="SourceGraphic" type="matrix" values="${r * .3} ${r * .59} ${r * .11} 0 0  ${g * .3} ${g * .59} ${g * .11} 0 0  ${b * .3} ${b * .59} ${b * .11} 0 0  0 0 0 1 0" result="t"/>
      <feGaussianBlur in="SourceAlpha" stdDeviation="9" result="bl"/><feFlood flood-color="${cor}" flood-opacity=".85"/><feComposite in2="bl" operator="in" result="g"/>
      <feMerge><feMergeNode in="g"/><feMergeNode in="t"/></feMerge></filter>`;
  const xs = [...sup, ...inf].map((p) => p.x), minX = Math.min(...xs) - 60, maxX = Math.max(...xs) + 60;
  const minY = -85, maxY = 415, cyM = (sup.at(-1).y + inf.at(-1).y) / 2;
  $("#arcada").setAttribute("viewBox", `${minX.toFixed(0)} ${minY} ${(maxX - minX).toFixed(0)} ${maxY - minY}`);
  $("#arcada").innerHTML = `<defs>
      ${filtro("ok", [0.75, 1.2, 2.0], "#38bdf8")}${filtro("tratado", [1.85, 1.55, 0.55], "#fbbf24")}${filtro("grave", [1.95, 0.75, 0.65], "#f87171")}
      <pattern id="grade-arc" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="rgba(96,165,250,.08)"/></pattern>
      <radialGradient id="vinheta" cx="50%" cy="50%" r="60%"><stop offset="0" stop-color="#14396a" stop-opacity=".6"/><stop offset="1" stop-color="#03142a" stop-opacity="0"/></radialGradient>
    </defs>
    <rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" fill="url(#vinheta)"/><rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" fill="url(#grade-arc)"/>
    <g class="arc">${desenha(sup)}</g><g class="arc">${desenha(inf)}</g>
    <text class="lado" x="0" y="${cyM - 12}">SUPERIOR</text><text class="lado" x="0" y="${cyM + 22}">INFERIOR</text>
    <text class="lado lado-grande" x="${minX + 20}" y="${cyM + 6}" style="text-anchor:start">E</text><text class="lado lado-grande" x="${maxX - 20}" y="${cyM + 6}" style="text-anchor:end">D</text>`;
  const box = $("#info-dente");
  const todos = [...SUP, ...INF], estados = todos.map((n) => estadoDente(regsDe(n)));
  const conta = (e) => estados.filter((x) => x === e).length;
  if (!denteSel) {
    const tratados = [...new Set(dados.bucal.flatMap(dentesDe))].sort((a, b) => a - b);
    const tile = (n, rot, cor) => `<div class="tile-m"><b style="color:${cor}">${n}</b><span>${rot}</span></div>`;
    box.innerHTML = `<span class="rot">Arcada</span><h3>Seus dentes</h3>
      <div class="tiles-m">${tile(conta("ok"), "ok", "var(--azul2)")}${tile(conta("tratado"), "tratados", "var(--amarelo)")}${tile(conta("grave"), "canal/extr.", "var(--vermelho)")}</div>
      <p>${tratados.length ? `Dentes com registro: <b>${tratados.join(", ")}</b>` : "Nenhum dente com registro ainda. Clique num dente para registrar."}</p>
      <p class="nota">Numeração internacional (FDI): 1 e 2 = superior direito/esquerdo, 3 e 4 = inferior esquerdo/direito. A arcada aparece como no espelho: o seu lado direito (D) fica à direita da tela.</p>`;
    return;
  }
  const regs = regsDe(denteSel);
  box.innerHTML = `<span class="rot">Dente</span><h3>Dente ${denteSel} <span class="nota">${nomeDente(denteSel)}</span></h3>
    <ul>${regs.map((b) => `<li>${esc(b.procedimento)} <span>${b.data}${b.profissional ? " · " + esc(b.profissional) : ""}</span>${b.obs ? `<br><span>${esc(b.obs)}</span>` : ""}</li>`).join("") || "<li><span>Nenhum registro</span></li>"}</ul>
    <div style="display:flex;gap:8px"><button data-reg-dente="${denteSel}">Registrar neste dente</button><button class="sec" data-fecha-dente>Fechar</button></div>`;
}
function nomeDente(n) {
  const q = Math.floor(n / 10), p = n % 10;
  const tipo = ["", "incisivo central", "incisivo lateral", "canino", "1º pré-molar", "2º pré-molar", "1º molar", "2º molar", "3º molar (siso)"][p];
  return `${tipo} ${q <= 2 ? "superior" : "inferior"} ${q === 1 || q === 4 ? "direito" : "esquerdo"}`;
}
$("#arcada").addEventListener("click", (e) => { const g = e.target.closest("[data-dente]"); if (!g) return; const n = +g.dataset.dente; denteSel = denteSel === n ? null : n; renderArcada(); });
$("#arcada").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.target.closest("[data-dente]")?.dispatchEvent(new MouseEvent("click", { bubbles: true })); } });
$("#info-dente").addEventListener("click", (e) => {
  if (e.target.dataset.fechaDente !== undefined) { denteSel = null; renderArcada(); return; }
  const n = e.target.dataset.regDente; if (!n) return;
  $("#form-bucal").dentes.value = n; $("#form-bucal").procedimento.focus();
  $("#form-bucal").scrollIntoView({ behavior: "smooth", block: "center" });
});

// ---------- Vacinas e doenças ----------
// Intervalos usuais de reforço (meses) apenas como sugestão; confirme com o profissional de saúde.
const VACINAS = { "Gripe (Influenza)": 12, "COVID-19": 12, "Tétano e difteria (dT)": 120, "Hepatite B": null, "Febre amarela": null, "Tríplice viral (sarampo, caxumba, rubéola)": null,
  "HPV": null, "Pneumocócica": null, "Herpes zóster": null, "Dengue": null, "Meningocócica": null, "Hepatite A": null, "Varicela": null };
$("#lista-vacinas").innerHTML = Object.keys(VACINAS).map((v) => `<option value="${v}">`).join("");
const sugerirProxima = () => {
  const f = $("#form-vacina"), m = VACINAS[f.vacina.value];
  if (m && f.data.value && !f.proxima.value) { f.proxima.value = somaMeses(f.data.value, m); $("#dica-vacina").hidden = false;
    $("#dica-vacina").textContent = `Próxima dose sugerida para daqui a ${m >= 24 ? m / 12 + " anos" : m + " meses"}. Ajuste conforme a orientação recebida.`; }
};
$("#form-vacina").vacina.onchange = sugerirProxima; $("#form-vacina").data.onchange = sugerirProxima;
$("#form-vacina").onsubmit = (e) => {
  e.preventDefault();
  const v = formObj(e.target); v.id = uid(); for (const k in v) if (v[k] === "") delete v[k];
  acao(() => dados.vacinas.push(v));
  e.target.reset(); e.target.data.value = hoje(); $("#dica-vacina").hidden = true;
};
const SINTOMAS = ["Tosse", "Coriza", "Nariz entupido", "Dor de garganta", "Dor no corpo", "Dor de cabeça", "Cansaço", "Calafrio", "Falta de ar", "Perda de olfato", "Náusea", "Diarreia", "Dor de ouvido"];
$("#sintomas").innerHTML = SINTOMAS.map((x) => `<button type="button">${x}</button>`).join("");
// Remédios comuns com doses e frequências prontas para tocar
const REMEDIOS = {
  Dipirona: ["500 mg", "1 g", "20 gotas", "40 gotas"], Paracetamol: ["500 mg", "750 mg", "1 g", "gotas"], Ibuprofeno: ["200 mg", "400 mg", "600 mg"],
  Amoxicilina: ["500 mg", "875 mg"], Azitromicina: ["500 mg"], Loratadina: ["10 mg"], Xarope: ["5 ml", "10 ml", "15 ml"], "Soro nasal": ["2 jatos", "lavagem"],
  "Vitamina C": ["500 mg", "1 g"], Nimesulida: ["100 mg"], "Pastilha p/ garganta": ["1 un"],
};
const FREQS = ["4/4h", "6/6h", "8/8h", "12/12h", "1x/dia", "Se precisar"];
let remSel = []; // [{nome, dose, freq, dias}]
const pillsHtml = (lista, atual, extra = "") => lista.map((v) => `<button type="button" ${extra} data-v="${esc(v)}" class="${v === atual ? "on" : ""}">${esc(v)}</button>`).join("");
function remediosConhecidos() {
  const usados = dados ? dados.doencas.flatMap((d) => (d.remedios || []).map((r) => r.nome)) : [];
  return [...new Set([...usados.reverse(), ...Object.keys(REMEDIOS)])];
}
function dosesDe(nome) {
  const usadas = dados ? dados.doencas.flatMap((d) => (d.remedios || []).filter((r) => r.nome === nome).map((r) => r.dose)).filter(Boolean) : [];
  return [...new Set([...(REMEDIOS[nome] || []), ...usadas])];
}
function renderRemedios() {
  $("#remedios-op").innerHTML = remediosConhecidos().map((n) => `<button type="button" data-rem="${esc(n)}" class="${remSel.some((r) => r.nome === n) ? "on" : ""}">${esc(n)}</button>`).join("");
  $("#remedios-sel").innerHTML = remSel.map((r, i) => `<div class="rem" data-i="${i}"><b>💊 ${esc(r.nome)}</b>
    <div class="pills" data-k="dose">${pillsHtml(dosesDe(r.nome), r.dose)}</div>
    <div class="pills" data-k="freq">${pillsHtml(FREQS, r.freq)}</div>
    <span class="passo"><button type="button" class="sec" data-dias="-1">−</button><span>${r.dias} dia${r.dias > 1 ? "s" : ""}</span><button type="button" class="sec" data-dias="1">+</button></span></div>`).join("");
}
$("#remedios-op").addEventListener("click", (e) => {
  const n = e.target.dataset.rem; if (!n) return;
  const i = remSel.findIndex((r) => r.nome === n);
  if (i >= 0) remSel.splice(i, 1); else remSel.push({ nome: n, dose: dosesDe(n)[0] || "", freq: "6/6h", dias: 3 });
  renderRemedios();
});
$("#remedios-sel").addEventListener("click", (e) => {
  const box = e.target.closest(".rem"); if (!box) return; const r = remSel[box.dataset.i];
  if (e.target.dataset.dias) { r.dias = Math.max(1, r.dias + Number(e.target.dataset.dias)); return renderRemedios(); }
  const k = e.target.closest(".pills")?.dataset.k; if (k && e.target.dataset.v !== undefined) { r[k] = e.target.dataset.v; renderRemedios(); }
});
$("#btn-novo-remedio").onclick = () => {
  const n = $("#novo-remedio").value.trim(); if (!n) return;
  if (!remSel.some((r) => r.nome === n)) remSel.push({ nome: n, dose: "", freq: "6/6h", dias: 3 });
  $("#novo-remedio").value = ""; renderRemedios();
};
// Médicos guardados para reaproveitar
function renderMedicos(sel) {
  $("#medicos-op").innerHTML = (dados?.medicos || []).map((m) => `<button type="button" data-v="${m.id}" class="${m.id === sel ? "on" : ""}">${esc(m.nome)}<small style="opacity:.7"> · CRM ${esc(m.crm)}${m.uf ? "/" + esc(m.uf) : ""}</small></button>`).join("") ||
    '<span class="nota">Nenhum médico cadastrado ainda.</span>';
}
$("#btn-novo-medico").onclick = async () => {
  const m = { id: uid(), nome: $("#med-nome").value.trim(), crm: $("#med-crm").value.trim(), uf: $("#med-uf").value.trim().toUpperCase(), esp: $("#med-esp").value.trim() };
  if (!m.nome) return alert("Informe o nome.");
  dados.medicos.push(m); ["#med-nome", "#med-crm", "#med-uf", "#med-esp"].forEach((x) => ($(x).value = ""));
  $(".mini-form").open = false; renderMedicos(m.id);
  try { await salvar(); } catch (x) { erro(x); }
};
// Botões de escolha única / múltipla
document.addEventListener("click", (e) => {
  const b = e.target.closest(".pills[data-campo] > button"); if (!b) return;
  const g = b.parentElement;
  if (g.classList.contains("multi")) b.classList.toggle("on");
  else { const ja = b.classList.contains("on"); g.querySelectorAll("button").forEach((x) => x.classList.remove("on")); if (!(ja && g.dataset.campo === "medico")) b.classList.add("on"); }
  const f = $("#form-doenca");
  if (g.dataset.campo === "inicio") f.data.value = somaDias(hoje(), Number(b.dataset.v));
  if (g.dataset.campo === "fimRapido") f.fim.value = b.dataset.v === "" ? "" : somaDias(hoje(), Number(b.dataset.v));
  if (g.dataset.campo === "atendimento") $("#bloco-atend").hidden = ["Não procurei", "Farmácia"].includes(b.textContent);
});
const somaDias = (d, n) => { const x = new Date(d + "T12:00:00"); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
const pillVal = (campo) => { const b = document.querySelector(`#form-doenca .pills[data-campo="${campo}"] button.on`); return b ? (b.dataset.v ?? b.textContent) : ""; };
const pillVals = (campo) => [...document.querySelectorAll(`#form-doenca .pills[data-campo="${campo}"] button.on`)].map((b) => b.textContent);
function resetDoenca() {
  const f = $("#form-doenca"); f.reset(); f.data.value = hoje(); remSel = [];
  f.querySelectorAll(".pills[data-campo]").forEach((g) => { g.querySelectorAll("button").forEach((b) => b.classList.remove("on")); if (!g.classList.contains("multi") && g.dataset.campo !== "medico") g.querySelector("button")?.classList.add("on"); });
  $("#bloco-atend").hidden = true; renderRemedios(); renderMedicos();
}
$("#form-doenca").onsubmit = (e) => {
  e.preventDefault();
  const f = e.target;
  const d = { id: uid(), data: f.data.value, tipo: pillVal("tipo"), sintomas: pillVals("sintomas"), remedios: remSel.map((r) => ({ ...r })), atendimento: pillVal("atendimento") };
  if (f.fim.value) d.fim = f.fim.value;
  const fe = pillVal("febre"); if (fe) { d.febre = Number(fe); d.sintomas.unshift("Febre"); }
  if (!$("#bloco-atend").hidden) { const m = pillVal("medico"); if (m) d.medicoId = m; d.receitas = pillVals("receitas"); }
  if (f.obs.value.trim()) d.obs = f.obs.value.trim();
  if (d.fim && d.fim < d.data) return alert("A data de fim é antes do início.");
  acao(() => dados.doencas.push(d));
  resetDoenca();
};
const duracao = (d) => (d.fim ? -diasAte(d.data) + diasAte(d.fim) + 1 : null);
function statusVacina(v) { if (!v.proxima) return ["", "—"]; const n = diasAte(v.proxima);
  return n < 0 ? ["fora", `vencida há ${-n} dias`] : n <= 30 ? ["aviso-txt", `em ${n} dias`] : ["dentro", v.proxima.split("-").reverse().join("/")]; }
function renderImune() {
  const vs = porData(dados.vacinas), ds = porData(dados.doencas);
  // só a dose mais recente de cada vacina define o próximo prazo
  const ultimaDe = {}; vs.forEach((v) => (ultimaDe[v.vacina] = v));
  const prazos = Object.values(ultimaDe).filter((v) => v.proxima);
  const vencidas = prazos.filter((v) => diasAte(v.proxima) < 0), chegando = prazos.filter((v) => diasAte(v.proxima) >= 0 && diasAte(v.proxima) <= 30);
  $("#resumo-vacinas").innerHTML = card(vs.length, "doses registradas") +
    `<div class="card ${vencidas.length ? "alerta" : ""}"><b>${vencidas.length}</b><span>reforço(s) vencido(s)</span></div>` +
    `<div class="card ${chegando.length ? "aviso" : ""}"><b>${chegando.length}</b><span>reforço(s) nos próximos 30 dias</span></div>`;
  $("#tab-vacinas").innerHTML = "<tr><th>Data</th><th>Vacina</th><th>Dose</th><th>Próxima</th><th>Local/lote</th><th></th></tr>" +
    vs.slice().reverse().map((v) => { const atual = ultimaDe[v.vacina] === v; const [c, t] = atual ? statusVacina(v) : ["", v.proxima ? "substituída" : "—"];
      return `<tr><td>${v.data}</td><td>${esc(v.vacina)}</td><td>${esc(v.dose)}</td><td class="${c}">${t}</td><td>${esc(v.local)}</td><td>${btnDel("vacinas", v.id)}</td></tr>`; }).join("");
  const ano = ds.filter((d) => diasAte(d.data) >= -365);
  const dur = ano.map(duracao).filter((x) => x != null);
  $("#resumo-doencas").innerHTML = card(ano.length, "episódios nos últimos 12 meses") + card(dur.length ? (dur.reduce((a, b) => a + b, 0) / dur.length).toFixed(1) + " dias" : "—", "duração média") +
    card(ds.at(-1) ? `${-diasAte(ds.at(-1).data)} dias` : "—", ds.at(-1) ? `desde o último (${esc(ds.at(-1).tipo)})` : "sem registros");
  const meses = []; for (let i = 11; i >= 0; i--) { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); meses.push(d.toISOString().slice(0, 7)); }
  grafico("graf-doencas", "Episódios por mês", meses.map((m) => ({ x: NOMES_MES[+m.slice(5) - 1].slice(0, 3) + "/" + m.slice(2, 4), y: ds.filter((d) => d.data.startsWith(m)).length })), [], "bar",
    { y: { ticks: { color: COR.mut, stepSize: 1, precision: 0 }, grid: { color: COR.grade }, beginAtZero: true } });
  const medico = (id) => dados.medicos.find((m) => m.id === id);
  $("#tab-doencas").innerHTML = "<tr><th>Início</th><th>Fim</th><th>Dias</th><th>Tipo</th><th>Febre</th><th>Sintomas</th><th>Remédios</th><th>Atendimento</th><th></th></tr>" +
    ds.slice().reverse().map((d) => { const m = medico(d.medicoId);
      return `<tr><td>${d.data}</td><td>${d.fim ? d.fim + "" : '<button class="sec" data-curou="' + d.id + '">Melhorei hoje</button>'}</td><td>${duracao(d) ?? ""}</td><td>${esc(d.tipo)}</td>
      <td class="${d.febre >= 37.8 ? "fora" : ""}">${d.febre ? d.febre + " °C" : "—"}</td><td style="white-space:normal">${esc((d.sintomas || []).join(", "))}</td>
      <td style="white-space:normal">${(d.remedios || []).map((r) => `${esc(r.nome)} <span class="nota">${esc(r.dose)} ${esc(r.freq)} · ${r.dias}d</span>`).join("<br>")}</td>
      <td style="white-space:normal">${esc(d.atendimento || "")}${m ? `<br><span class="nota">${esc(m.nome)} · CRM ${esc(m.crm)}${m.uf ? "/" + esc(m.uf) : ""}</span>` : ""}${d.receitas?.length ? `<br><span class="nota">${esc(d.receitas.join(", "))}</span>` : ""}${d.obs ? `<br><span class="nota">${esc(d.obs)}</span>` : ""}</td>
      <td>${btnDel("doencas", d.id)}</td></tr>`; }).join("");
  renderRemedios(); renderMedicos(pillVal("medico"));
  return { ultimaDe, vencidas, chegando, ano };
}

// ---------- Agenda ----------
let calMes = hoje().slice(0, 7), calDia = null;
const NOMES_MES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
function eventos() {
  const ev = [];
  const st = (d, feito) => (feito ? "feito" : diasAte(d) < 0 ? "alerta" : diasAte(d) <= 7 ? "aviso" : "");
  const M = pessoa?.modulos || todosModulos();
  if (M.agenda) dados.agenda.forEach((a) => ev.push({ data: a.data, txt: `${a.hora ? a.hora + " " : ""}${a.tipo}: ${a.titulo}`, cls: st(a.data, a.feito), ag: a }));
  if (M.exames) dados.exames.forEach((x) => ev.push({ data: x.data, txt: `Exame: ${x.tipo}`, cls: "feito-ok" }));
  if (M.bucal) {
    dados.bucal.forEach((b) => ev.push({ data: b.data, txt: `Dentista: ${b.procedimento}`, cls: "feito-ok" }));
    const bc = porData(dados.bucal), uc = bc.filter((b) => b.procedimento === "Consulta/limpeza").at(-1), ue = bc.filter((b) => b.procedimento === "Troca de escova").at(-1);
    const marcada = (d) => dados.agenda.some((a) => a.tipo === "Dentista" && !a.feito && a.data >= hoje());
    if (uc && !marcada()) { const d = somaMeses(uc.data, 6); ev.push({ data: d, txt: "Prazo: consulta no dentista", cls: st(d) || "aviso", auto: true }); }
    if (ue) { const d = somaMeses(ue.data, 3); ev.push({ data: d, txt: "Prazo: trocar escova", cls: st(d), auto: true }); }
  }
  if (M.imune) {
    const ultimaDe = {}; porData(dados.vacinas).forEach((v) => (ultimaDe[v.vacina] = v));
    dados.vacinas.forEach((v) => ev.push({ data: v.data, txt: `Vacina: ${v.vacina}${v.dose ? " (" + v.dose + ")" : ""}`, cls: "feito-ok" }));
    Object.values(ultimaDe).filter((v) => v.proxima).forEach((v) => ev.push({ data: v.proxima, txt: `Reforço: ${v.vacina}`, cls: st(v.proxima) || "", auto: true }));
    dados.doencas.forEach((d) => {
      const fim = d.fim || hoje(); const x = new Date(d.data + "T12:00:00");
      for (let i = 0; i < 31 && x.toISOString().slice(0, 10) <= fim; i++, x.setDate(x.getDate() + 1))
        ev.push({ data: x.toISOString().slice(0, 10), txt: `${d.tipo}${i === 0 ? " (início)" : ""}`, cls: "doenca" });
    });
  }
  if (M.cargas) { const dias = {}; dados.cargas.forEach((c) => (dias[c.data] = (dias[c.data] || 0) + 1)); for (const d in dias) ev.push({ data: d, txt: `Treino (${dias[d]} exerc.)`, cls: "treino" }); }
  if (M.casa) dados.treinosCasa.forEach((t) => ev.push({ data: t.data, txt: `Em casa: ${t.rotina}`, cls: "treino" }));
  return ev;
}
function renderAgenda() {
  const ev = eventos(), porDia = {};
  ev.forEach((e) => (porDia[e.data] ||= []).push(e));
  const ordem = { alerta: 0, aviso: 1, "": 2, "feito-ok": 3, doenca: 4, feito: 5, treino: 6 };
  Object.values(porDia).forEach((l) => l.sort((a, b) => ordem[a.cls] - ordem[b.cls]));
  const [ano, mes] = calMes.split("-").map(Number);
  $("#cal-titulo").textContent = `${NOMES_MES[mes - 1]} ${ano}`;
  const ini = new Date(ano, mes - 1, 1), desloc = (ini.getDay() + 6) % 7;
  let html = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"].map((d) => `<div class="cal-sem">${d}</div>`).join("");
  for (let i = 0; i < 42; i++) {
    const d = new Date(ano, mes - 1, 1 - desloc + i, 12), iso = d.toISOString().slice(0, 10);
    if (i >= 35 && d.getMonth() !== mes - 1) break;
    const l = porDia[iso] || [];
    html += `<div class="cal-dia ${d.getMonth() !== mes - 1 ? "fora-mes" : ""} ${iso === hoje() ? "hoje" : ""} ${iso === calDia ? "sel" : ""}" data-dia="${iso}">
      <span class="n">${d.getDate()}</span>${l.slice(0, 3).map((e) => `<span class="ev ${e.cls === "feito-ok" ? "" : e.cls}" title="${esc(e.txt)}">${esc(e.txt)}</span>`).join("")}${l.length > 3 ? `<span class="nota">+${l.length - 3}</span>` : ""}</div>`;
  }
  $("#cal-grade").innerHTML = html;
  // dia selecionado
  if (calDia) {
    const l = porDia[calDia] || [];
    $("#cal-dia-titulo").textContent = `Dia ${calDia.split("-").reverse().join("/")}`;
    $("#cal-dia").innerHTML = `<ul class="lista-ev">${l.map(itemEv).join("") || '<li class="nota">Nada neste dia.</li>'}</ul>`;
  } else { $("#cal-dia-titulo").textContent = "Marcar compromisso"; $("#cal-dia").innerHTML = ""; }
  // próximos e atrasados
  const pend = ev.filter((e) => (e.ag && !e.ag.feito) || e.auto).filter((e) => diasAte(e.data) <= 60).sort((a, b) => a.data.localeCompare(b.data));
  $("#cal-lista").innerHTML = `<ul class="lista-ev">${pend.map(itemEv).join("") || '<li class="nota">Nada marcado para os próximos 60 dias.</li>'}</ul>`;
}
function itemEv(e) {
  const quando = diasAte(e.data) === 0 ? "hoje" : diasAte(e.data) < 0 ? `há ${-diasAte(e.data)} dias` : `em ${diasAte(e.data)} dias`;
  const acoes = e.ag ? `${e.ag.feito ? "" : `<button class="sec" data-feito="${e.ag.id}">Feito</button>`}<button data-del="agenda" data-id="${e.ag.id}">✕</button>` : "";
  return `<li><span class="ev ${e.cls === "feito-ok" ? "" : e.cls}">${esc(e.txt)}<br><small>${e.data.split("-").reverse().join("/")} · ${quando}</small></span>${acoes}</li>`;
}
const mudaMes = (n) => { const [a, m] = calMes.split("-").map(Number); const d = new Date(a, m - 1 + n, 1, 12); calMes = d.toISOString().slice(0, 7); renderAgenda(); };
$("#cal-ant").onclick = () => mudaMes(-1);
$("#cal-prox").onclick = () => mudaMes(1);
$("#cal-hoje").onclick = () => { calMes = hoje().slice(0, 7); calDia = hoje(); $("#form-agenda").data.value = calDia; renderAgenda(); };
$("#cal-grade").addEventListener("click", (e) => {
  const d = e.target.closest("[data-dia]")?.dataset.dia; if (!d) return;
  calDia = calDia === d ? null : d; if (calDia) $("#form-agenda").data.value = d; renderAgenda();
});
$("#form-agenda").onsubmit = (e) => {
  e.preventDefault();
  const a = formObj(e.target); a.id = uid(); if (!a.hora) delete a.hora;
  acao(() => dados.agenda.push(a));
  e.target.titulo.value = ""; e.target.hora.value = "";
};
document.addEventListener("click", (e) => {
  const c = e.target.dataset?.curou; if (c) return acao(() => { const d = dados.doencas.find((x) => x.id === c); if (d) d.fim = hoje(); });
  const id = e.target.dataset?.feito; if (!id) return;
  acao(() => { const a = dados.agenda.find((x) => x.id === id); if (a) a.feito = true; });
});

// ---------- Excluir ----------
document.addEventListener("click", (e) => {
  const d = e.target.dataset;
  if (!d.del) return;
  if (!confirm("Excluir este registro?")) return;
  acao(() => (dados[d.del] = dados[d.del].filter((x) => x.id !== d.id)));
});
const btnDel = (lista, id) => `<button data-del="${lista}" data-id="${id}">✕</button>`;

// ---------- Render ----------
["#sel-medida", "#sel-exercicio", "#sel-item-exame"].forEach((s) => ($(s).onchange = renderTudo));

function opcoes(sel, valores, rotulos = {}) {
  const atual = sel.value;
  sel.innerHTML = valores.map((v) => `<option value="${esc(v)}">${esc(rotulos[v] || v)}</option>`).join("");
  if (valores.includes(atual)) sel.value = atual;
}

function renderTudo() {
  if (!dados) return;
  migrarMedidas(dados);
  // perfil
  const fp = $("#form-perfil");
  for (const el of fp.elements) if (el.name && el.name !== "idade") el.value = dados.perfil[el.name] ?? "";
  fp.idade.value = idade(dados.perfil.nascimento);

  // medidas
  const meds = porData(dados.medidas).map((m) => ({ ...comEstimativa(m), imc: imc(m) }));
  const usados = Object.keys(CAMPOS_MEDIDA).filter((k) => meds.some((m) => m[k] != null));
  opcoes($("#sel-medida"), usados.length ? usados : ["peso"], CAMPOS_MEDIDA);
  const km = $("#sel-medida").value;
  grafico("graf-medidas", CAMPOS_MEDIDA[km], meds.filter((m) => m[km] != null).map((m) => ({ x: m.data, y: m[km] })));
  $("#tab-medidas").innerHTML = `<tr><th>Data</th>${usados.map((k) => `<th>${CAMPOS_MEDIDA[k]}</th>`).join("")}<th></th></tr>` +
    meds.slice().reverse().map((m) => `<tr><td>${m.data}</td>${usados.map((k) => `<td>${m[k] ?? ""}${k === "gordura" && m.gorduraEstimada ? ' <span class="est" title="Estimado pelo método da Marinha dos EUA">est.</span>' : ""}</td>`).join("")}<td>${btnDel("medidas", m.id)}</td></tr>`).join("");

  // cargas
  const exs = [...new Set(dados.cargas.map((c) => c.exercicio))].sort();
  $("#lista-exercicios").innerHTML = exs.map((x) => `<option value="${esc(x)}">`).join("");
  opcoes($("#sel-exercicio"), exs);
  const ke = $("#sel-exercicio").value;
  const cs = porData(dados.cargas.filter((c) => c.exercicio === ke));
  grafico("graf-cargas", "Carga (kg)", cs.map((c) => ({ x: c.data, y: c.carga })),
    [{ label: "1RM estimado", data: cs.map(rm1), borderColor: COR.amarelo, backgroundColor: COR.amarelo, borderDash: [5, 5], tension: 0.25 }]);
  $("#tab-cargas").innerHTML = "<tr><th>Data</th><th>Exercício</th><th>Carga</th><th>Reps</th><th>Séries</th><th>1RM est.</th><th></th></tr>" +
    porData(dados.cargas).reverse().map((c) => `<tr><td>${c.data}</td><td>${esc(c.exercicio)}</td><td>${c.carga}</td><td>${c.reps}</td><td>${c.series ?? ""}</td><td>${rm1(c)}</td><td>${btnDel("cargas", c.id)}</td></tr>`).join("");

  // exames
  const itens = [...new Set(dados.exames.flatMap((x) => x.resultados.filter((r) => typeof r.valor === "number").map((r) => r.nome)))].sort();
  $("#lista-itens").innerHTML = [...new Set(dados.exames.flatMap((x) => x.resultados.map((r) => r.nome)))].map((x) => `<option value="${esc(x)}">`).join("");
  opcoes($("#sel-item-exame"), itens);
  const ki = $("#sel-item-exame").value;
  const pts = porData(dados.exames).flatMap((x) => x.resultados.filter((r) => r.nome === ki && typeof r.valor === "number").map((r) => ({ x: x.data, y: r.valor, r })));
  const ref = pts.at(-1)?.r || {};
  const linhaRef = (v, n) => (v != null ? [{ label: n, data: pts.map(() => v), borderColor: COR.vermelho, borderWidth: 1.5, borderDash: [4, 4], pointRadius: 0, fill: false }] : []);
  grafico("graf-exames", ki ? `${ki}${ref.unidade ? " (" + ref.unidade + ")" : ""}` : "—", pts, [...linhaRef(ref.refMin, "Ref. mín"), ...linhaRef(ref.refMax, "Ref. máx")]);
  $("#lista-exames").innerHTML = porData(dados.exames).reverse().map((x) => `<div class="exame"><b>${x.data} · ${esc(x.tipo)}</b> ${esc(x.laboratorio)} ${btnDel("exames", x.id)}
    <table><tr><th>Item</th><th>Valor</th><th>Referência</th></tr>${x.resultados.map((r) => `<tr><td>${esc(r.nome)}</td>
    <td class="${foraRef(r) ? "fora" : r.refMin != null || r.refMax != null ? "dentro" : ""}">${esc(r.valor)} ${esc(r.unidade)}</td>
    <td>${r.refMin != null && r.refMax != null ? r.refMin + " – " + r.refMax : r.refMin != null ? "≥ " + r.refMin : r.refMax != null ? "≤ " + r.refMax : ""}</td></tr>`).join("")}</table>
    ${x.obs ? `<p>${esc(x.obs)}</p>` : ""}</div>`).join("");
  // painel de sangue
  const ultimo = {};
  for (const x of porData(dados.exames)) for (const r of x.resultados) {
    if (typeof r.valor !== "number") continue;
    ultimo[r.nome] = { ...r, data: x.data, anterior: ultimo[r.nome]?.valor };
  }
  const nomesPainel = Object.keys(ultimo).sort((a, b) => {
    const ia = PAINEL_SANGUE.findIndex((p) => p[0] === a), ib = PAINEL_SANGUE.findIndex((p) => p[0] === b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
  });
  $("#painel-sangue").innerHTML = nomesPainel.length
    ? "<tr><th>Item</th><th>Último</th><th>Faixa</th><th>Referência</th><th>Situação</th><th>Tendência</th><th>Data</th></tr>" + nomesPainel.map((n) => {
        const r = ultimo[n], temRef = r.refMin != null || r.refMax != null;
        const sit = !temRef ? '<span class="selo sem">Sem ref.</span>' : foraRef(r) ? (r.refMin != null && r.valor < r.refMin ? '<span class="selo baixo">Abaixo</span>' : '<span class="selo alto">Acima</span>') : '<span class="selo ok">Normal</span>';
        const tend = r.anterior == null ? "" : r.valor > r.anterior ? `▲ de ${r.anterior}` : r.valor < r.anterior ? `▼ de ${r.anterior}` : "= igual";
        return `<tr><td>${esc(n)}</td><td class="${foraRef(r) ? "fora" : temRef ? "dentro" : ""}">${r.valor} ${esc(r.unidade)}</td><td>${faixa(r)}</td>
          <td>${r.refMin != null && r.refMax != null ? r.refMin + " – " + r.refMax : r.refMin != null ? "≥ " + r.refMin : r.refMax != null ? "≤ " + r.refMax : ""}</td>
          <td>${sit}</td><td>${tend}</td><td>${r.data}</td></tr>`;
      }).join("")
    : "<tr><td class='nota'>Nenhum exame com valores numéricos ainda.</td></tr>";

  // treinos em casa
  const tc = porData(dados.treinosCasa);
  const porSemana = {};
  tc.forEach((t) => (porSemana[semana(t.data)] = (porSemana[semana(t.data)] || 0) + (t.duracao || 0)));
  const semanas = Object.keys(porSemana).sort().slice(-12);
  grafico("graf-casa", "Minutos por semana", semanas.map((s) => ({ x: s, y: porSemana[s] })), [], "bar");
  const ult30 = tc.filter((t) => diasAte(t.data) >= -30);
  $("#resumo-casa").innerHTML = card(ult30.length, "treinos nos últimos 30 dias") + card(ult30.reduce((a, t) => a + (t.duracao || 0), 0) + " min", "no total em 30 dias") +
    card(porSemana[semana(hoje())] || 0, "minutos nesta semana");
  $("#tab-casa").innerHTML = "<tr><th>Data</th><th>Rotina</th><th>Min</th><th>RPE</th><th>Exercícios</th><th></th></tr>" +
    tc.slice().reverse().map((t) => `<tr><td>${t.data}</td><td>${esc(t.rotina)}</td><td>${t.duracao ?? ""}</td><td>${t.rpe ?? ""}</td><td>${esc(t.exercicios).replace(/\n/g, "<br>")}</td><td>${btnDel("treinosCasa", t.id)}</td></tr>`).join("");

  // sono
  const sn = porData(dados.sono);
  grafico("graf-sono", "Horas dormidas", sn.map((n) => ({ x: n.data, y: n.horas })),
    [{ label: "Qualidade (1-5)", data: sn.map((n) => n.qualidade), borderColor: COR.amarelo, backgroundColor: COR.amarelo, yAxisID: "y2", fill: false, tension: 0.25 }],
    "line", { y2: { position: "right", min: 0, max: 5, ticks: { color: COR.amarelo }, grid: { drawOnChartArea: false } } });
  const s7 = sn.filter((n) => diasAte(n.data) >= -7);
  const med = (a, k) => (a.length ? a.reduce((x, n) => x + n[k], 0) / a.length : 0);
  $("#resumo-sono").innerHTML = s7.length
    ? card(fmtH(med(s7, "horas")), "média de sono (7 dias)") + card(med(s7, "qualidade").toFixed(1) + " / 5", "qualidade média (7 dias)") +
      card(s7.filter((n) => n.horas >= 7).length + " de " + s7.length, "noites com 7h ou mais")
    : card("—", "registre suas noites para ver médias");
  $("#tab-sono").innerHTML = "<tr><th>Data</th><th>Dormiu</th><th>Acordou</th><th>Horas</th><th>Qualidade</th><th>Despertares</th><th>Obs.</th><th></th></tr>" +
    sn.slice().reverse().map((n) => `<tr><td>${n.data}</td><td>${n.dormir}</td><td>${n.acordar}</td><td>${fmtH(n.horas)}</td><td>${n.qualidade}</td><td>${n.despertares ?? ""}</td><td>${esc(n.obs)}</td><td>${btnDel("sono", n.id)}</td></tr>`).join("");

  // saúde bucal
  const bc = porData(dados.bucal);
  const ultCons = bc.filter((b) => b.procedimento === "Consulta/limpeza").at(-1);
  const ultEsc = bc.filter((b) => b.procedimento === "Troca de escova").at(-1);
  const prazo = (d, m, nome) => { if (!d) return card("—", `registre a última ${nome}`); const p = somaMeses(d.data, m), n = diasAte(p);
    return card(n < 0 ? `${-n} dias atrasada` : `em ${n} dias`, `próxima ${nome} (${p})`); };
  $("#resumo-bucal").innerHTML = prazo(ultCons, 6, "consulta/limpeza") + prazo(ultEsc, 3, "troca de escova");
  $("#tab-bucal").innerHTML = "<tr><th>Data</th><th>Procedimento</th><th>Profissional</th><th>Obs.</th><th></th></tr>" +
    bc.slice().reverse().map((b) => `<tr><td>${b.data}</td><td>${esc(b.procedimento)}</td><td>${esc(b.profissional)}</td><td>${esc(b.obs)}</td><td>${btnDel("bucal", b.id)}</td></tr>`).join("");
  // visão geral
  const ms = porData(dados.medidas).map(comEstimativa);
  const ultimoDe = (k) => { const a = ms.filter((m) => m[k] != null); return [a.at(-1), a.at(-2)]; };
  const kpi = (rot, val, unid, k, menorMelhor) => {
    const [u, p] = ultimoDe(k); if (!u) return card2(rot, "—", "sem registro");
    const d = p ? +(u[k] - p[k]).toFixed(1) : null;
    const badge = d == null || d === 0 ? "" : `<span class="delta ${(d > 0) === menorMelhor ? "sobe" : ""}">${d > 0 ? "▲" : "▼"} ${Math.abs(d)}</span>`;
    return card2(rot, `${u[k]}${unid}`, `em ${u.data}`, badge);
  };
  const cardGordura = () => {
    const [u] = ultimoDe("gordura"); if (!u) return card2("% gordura", "—", "preencha pescoço e cintura em Medidas");
    const fx = faixaGordura(dados.perfil.sexo, idade(dados.perfil.nascimento));
    const cls = !fx ? "" : u.gordura > fx.max + 5 ? "alerta" : u.gordura > fx.max || u.gordura < fx.min ? "aviso" : "";
    return card2("% gordura", `${u.gordura}%`, `${u.gorduraEstimada ? "estimado (Marinha EUA)" : "medido"} em ${u.data}${fx ? `<br>saudável: ${fx.min} a ${fx.max}% (${fx.txt})` : ""}`, "", cls);
  };
  const card2 = (rot, val, sub, extra = "", cls = "") => `<div class="card ${cls}"><span class="rot">${rot}</span><b>${val}</b>${extra}<span>${sub}</span></div>`;
  const uImc = ultimoDe("peso")[0];
  const foraLista = nomesPainel.filter((n) => foraRef(ultimo[n]));
  const proxCons = ultCons ? somaMeses(ultCons.data, 6) : null;
  const M = pessoa?.modulos || todosModulos();
  const imu = renderImune();
  const anos = idade(dados.perfil.nascimento);
  const menor = anos !== "" && anos < 18;
  $("#kpis").innerHTML = [
    M.medidas && kpi("Peso", 0, " kg", "peso", true),
    M.medidas && card2("IMC", menor ? "—" : uImc && dados.perfil.altura ? imc(uImc) : "—", menor ? "IMC de adulto não vale para menores de 18" : dados.perfil.altura ? "pela altura do perfil" : "informe a altura no perfil"),
    M.medidas && cardGordura(),
    M.medidas && kpi("Braço D", 0, " cm", "bracoD", false),
    M.sono && card2("Sono (7 dias)", s7.length ? fmtH(med(s7, "horas")) : "—", s7.length ? `qualidade ${med(s7, "qualidade").toFixed(1)}/5` : "sem registro", "", s7.length && med(s7, "horas") < 7 ? "aviso" : ""),
    M.casa && card2("Treino em casa", (porSemana[semana(hoje())] || 0) + " min", "nesta semana"),
    M.exames && card2("Exames", foraLista.length ? foraLista.length + " fora" : nomesPainel.length ? "Tudo ok" : "—", foraLista.length ? "da referência" : nomesPainel.length ? "nos últimos resultados" : "sem exames", "", foraLista.length ? "alerta" : ""),
    M.bucal && card2("Dentista", proxCons ? (diasAte(proxCons) < 0 ? "Atrasado" : diasAte(proxCons) + " dias") : "—", proxCons ? "próxima consulta " + proxCons : "registre a última consulta", "", proxCons && diasAte(proxCons) < 30 ? (diasAte(proxCons) < 0 ? "alerta" : "aviso") : ""),
    M.imune && (() => { const u = porData(dados.vacinas).at(-1); return card2("Última vacina", u ? esc(u.vacina.split(" (")[0]) : "—", u ? `em ${u.data}${imu.vencidas.length ? " · " + imu.vencidas.length + " reforço vencido" : ""}` : "sem registro", "", imu.vencidas.length ? "alerta" : imu.chegando.length ? "aviso" : ""); })(),
    M.imune && card2("Doenças (12 meses)", imu.ano.length, imu.ano.length ? "episódios registrados" : "nenhum episódio", "", imu.ano.length >= 4 ? "aviso" : ""),
  ].filter(Boolean).join("");
  const al = [];
  if (M.exames) foraLista.forEach((n) => al.push(["alerta", `${n}: ${ultimo[n].valor} ${ultimo[n].unidade || ""} (${ultimo[n].refMin != null && ultimo[n].valor < ultimo[n].refMin ? "abaixo" : "acima"} da referência)`]));
  if (!M.bucal) {} else if (proxCons && diasAte(proxCons) < 0) al.push(["alerta", `Consulta no dentista atrasada desde ${proxCons}`]);
  else if (proxCons && diasAte(proxCons) < 30) al.push(["aviso", `Consulta no dentista em ${diasAte(proxCons)} dias`]);
  if (M.imune) { imu.vencidas.forEach((v) => al.push(["alerta", `Reforço vencido: ${v.vacina} (desde ${v.proxima})`])); imu.chegando.forEach((v) => al.push(["aviso", `Reforço de ${v.vacina} em ${diasAte(v.proxima)} dias`])); }
  if (M.sono && s7.length && med(s7, "horas") < 7) al.push(["aviso", `Média de sono abaixo de 7h nos últimos 7 dias (${fmtH(med(s7, "horas"))})`]);
  if (!dados.perfil.nascimento || !dados.perfil.altura) al.push(["aviso", "Complete o perfil (nascimento e altura) para calcular idade e IMC"]);
  $("#alertas").innerHTML = al.length ? al.map(([c, t]) => `<p class="${c === "alerta" ? "fora" : "nota aviso"}">${c === "alerta" ? "⚠" : "ℹ"} ${esc(t)}</p>`).join("") : '<p class="nota">Nada pendente. 💪</p>';
  $("#bloco-peso").hidden = !M.medidas || !ms.some((m) => m.peso != null);
  grafico("graf-geral", "Peso (kg)", ms.filter((m) => m.peso != null).map((m) => ({ x: m.data, y: m.peso })));
  renderCorpo(); previaGordura();
  renderArcada();
  renderAgenda();
  // agenda na visão geral
  if (M.agenda) {
    const pend = eventos().filter((e) => e.ag && !e.ag.feito && diasAte(e.data) <= 7);
    const extra = pend.map((e) => `<p class="${e.cls === "alerta" ? "fora" : "nota aviso"}">${e.cls === "alerta" ? "⚠" : "📅"} ${esc(e.txt)} (${e.data.split("-").reverse().join("/")})</p>`).join("");
    if (extra) $("#alertas").innerHTML = extra + ($("#alertas").innerHTML.includes("Nada pendente") ? "" : $("#alertas").innerHTML);
  }
}

// ---------- Atualizar o site ----------
async function atualizarSite() {
  const b = $("#btn-atualizar"); b.disabled = true; b.innerHTML = '<span class="spin"></span>Atualizando…';
  try {
    if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
    if (navigator.serviceWorker) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
    await Promise.all(["index.html", "app.js", "style.css", "config.js", "version.json"].map((f) => fetch(f, { cache: "reload" }).catch(() => {})));
  } catch (x) { console.warn(x); }
  const u = new URL(location.href); u.searchParams.set("atualizado", Date.now()); location.replace(u);
}
$("#btn-atualizar").onclick = atualizarSite;
$("#btn-faixa-atualizar").onclick = atualizarSite;
$("#btn-faixa-fechar").onclick = () => ($("#faixa-versao").hidden = true);
(function () {
  const u = new URL(location.href);
  if (u.searchParams.has("atualizado")) {
    u.searchParams.delete("atualizado"); history.replaceState(null, "", u);
    setTimeout(() => toast(`Site atualizado (versão ${VERSAO_SITE})`, "ok"), 300);
  }
})();
async function checaVersao() {
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return;
    const { versao } = await r.json();
    if (versao && versao !== VERSAO_SITE) $("#faixa-versao").hidden = false;
  } catch {}
}
setTimeout(checaVersao, 5000);
setInterval(checaVersao, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) checaVersao(); });
