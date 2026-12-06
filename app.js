"use strict";
// Dados ficam só no Google Drive do usuário. O token vive apenas na memória da aba.
const CFG = window.APP_CONFIG;
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

let token = null, tokenClient = null;
let ids = { pasta: null, backups: null, arquivo: null };
let dados = null;
const graficos = {};

const vazio = () => ({ versao: 1, perfil: {}, medidas: [], cargas: [], exames: [], sono: [], treinosCasa: [], bucal: [] });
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
        $("#btn-login").hidden = true; $("#btn-logout").hidden = false;
        try { await carregar(); } catch (e) { erro(e); }
      },
    });
  };
  iniciar();
});
$("#btn-login").onclick = $("#btn-login2").onclick = () => {
  if (CFG.CLIENT_ID.includes("COLE_AQUI")) return alert("Falta configurar o Client ID do Google em config.js (veja o README).");
  tokenClient?.requestAccessToken();
};
$("#btn-logout").onclick = () => {
  if (token) google.accounts.oauth2.revoke(token, () => {});
  token = null; dados = null; ids = { pasta: null, backups: null, arquivo: null };
  $("#app").hidden = true; $("#bloqueado").hidden = false;
  $("#btn-login").hidden = false; $("#btn-logout").hidden = true;
  status("Desconectado");
};
function erro(e) { console.error(e); status("Erro: " + e.message); alert("Erro: " + e.message); }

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

async function carregar() {
  status("Abrindo pasta no Drive...");
  ids.pasta = (await buscar(CFG.PASTA_DRIVE, null, true)) || (await criarPasta(CFG.PASTA_DRIVE));
  ids.backups = (await buscar("backups", ids.pasta, true)) || (await criarPasta("backups", ids.pasta));
  ids.arquivo = await buscar(CFG.ARQUIVO_DADOS, ids.pasta, false);
  if (ids.arquivo) {
    dados = { ...vazio(), ...(await (await req(`${API}/files/${ids.arquivo}?alt=media`)).json()) };
  } else {
    dados = vazio();
    ids.arquivo = await criarArquivo(CFG.ARQUIVO_DADOS, ids.pasta, JSON.stringify(dados, null, 2));
  }
  $("#bloqueado").hidden = true; $("#app").hidden = false;
  status("Conectado");
  renderTudo();
  listarBackups();
}

async function salvar() {
  status("Salvando...");
  dados.atualizadoEm = new Date().toISOString();
  const json = JSON.stringify(dados, null, 2);
  await atualizarArquivo(ids.arquivo, json);
  await backupDiario(json);
  status("Salvo " + new Date().toLocaleTimeString("pt-BR"));
}
async function backupDiario(json, forcar = false) {
  const nome = forcar ? `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json` : `backup-${hoje()}.json`;
  const id = forcar ? null : await buscar(nome, ids.backups, false);
  if (id) await atualizarArquivo(id, json); else await criarArquivo(nome, ids.backups, json);
}
async function listarBackups() {
  const q = `'${ids.backups}' in parents and trashed=false`;
  const r = await (await req(`${API}/files?q=${encodeURIComponent(q)}&orderBy=name desc&pageSize=30&fields=files(id,name,modifiedTime)`)).json();
  $("#lista-backups").innerHTML = r.files.map((f) => `<li>${esc(f.name)} <button class="sec" data-rest="${f.id}">Restaurar</button></li>`).join("") || "<li>Nenhum backup ainda.</li>";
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
$("#form-perfil").onsubmit = (e) => { e.preventDefault(); const p = formObj(e.target); delete p.idade; acao(() => (dados.perfil = p)); };
$("#form-perfil").nascimento.onchange = (e) => ($("#form-perfil").idade.value = idade(e.target.value));

// ---------- Medidas ----------
const CAMPOS_MEDIDA = { peso: "Peso (kg)", imc: "IMC", gordura: "% gordura", pescoco: "Pescoço", ombros: "Ombros", peito: "Peito", bracoD: "Braço D", bracoE: "Braço E", antebraco: "Antebraço", cintura: "Cintura", quadril: "Quadril", coxaD: "Coxa D", coxaE: "Coxa E", panturrilha: "Panturrilha" };
$("#form-medida").onsubmit = (e) => {
  e.preventDefault();
  const m = formObj(e.target); m.id = uid();
  for (const k in m) if (m[k] === "") delete m[k];
  acao(() => dados.medidas.push(m));
  e.target.reset(); e.target.data.value = hoje();
};
const imc = (m) => (m.peso && dados.perfil.altura ? +(m.peso / (dados.perfil.altura / 100) ** 2).toFixed(1) : undefined);

// ---------- Cargas ----------
$("#form-carga").onsubmit = (e) => {
  e.preventDefault();
  const c = formObj(e.target); c.id = uid(); c.exercicio = c.exercicio.trim();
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
  const b = formObj(e.target); b.id = uid();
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
  // perfil
  const fp = $("#form-perfil");
  for (const el of fp.elements) if (el.name && el.name !== "idade") el.value = dados.perfil[el.name] ?? "";
  fp.idade.value = idade(dados.perfil.nascimento);

  // medidas
  const meds = porData(dados.medidas).map((m) => ({ ...m, imc: imc(m) }));
  const usados = Object.keys(CAMPOS_MEDIDA).filter((k) => meds.some((m) => m[k] != null));
  opcoes($("#sel-medida"), usados.length ? usados : ["peso"], CAMPOS_MEDIDA);
  const km = $("#sel-medida").value;
  grafico("graf-medidas", CAMPOS_MEDIDA[km], meds.filter((m) => m[km] != null).map((m) => ({ x: m.data, y: m[km] })));
  $("#tab-medidas").innerHTML = `<tr><th>Data</th>${usados.map((k) => `<th>${CAMPOS_MEDIDA[k]}</th>`).join("")}<th></th></tr>` +
    meds.slice().reverse().map((m) => `<tr><td>${m.data}</td>${usados.map((k) => `<td>${m[k] ?? ""}</td>`).join("")}<td>${btnDel("medidas", m.id)}</td></tr>`).join("");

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
  const ms = porData(dados.medidas);
  const ultimoDe = (k) => { const a = ms.filter((m) => m[k] != null); return [a.at(-1), a.at(-2)]; };
  const kpi = (rot, val, unid, k, menorMelhor) => {
    const [u, p] = ultimoDe(k); if (!u) return card2(rot, "—", "sem registro");
    const d = p ? +(u[k] - p[k]).toFixed(1) : null;
    const badge = d == null || d === 0 ? "" : `<span class="delta ${(d > 0) === menorMelhor ? "sobe" : ""}">${d > 0 ? "▲" : "▼"} ${Math.abs(d)}</span>`;
    return card2(rot, `${u[k]}${unid}`, `em ${u.data}`, badge);
  };
  const card2 = (rot, val, sub, extra = "", cls = "") => `<div class="card ${cls}"><span class="rot">${rot}</span><b>${val}</b>${extra}<span>${sub}</span></div>`;
  const uImc = ultimoDe("peso")[0];
  const foraLista = nomesPainel.filter((n) => foraRef(ultimo[n]));
  const proxCons = ultCons ? somaMeses(ultCons.data, 6) : null;
  $("#kpis").innerHTML = [
    kpi("Peso", 0, " kg", "peso", true),
    card2("IMC", uImc && dados.perfil.altura ? imc(uImc) : "—", dados.perfil.altura ? "pela altura do perfil" : "informe a altura no perfil"),
    kpi("% gordura", 0, "%", "gordura", true),
    kpi("Braço D", 0, " cm", "bracoD", false),
    card2("Sono (7 dias)", s7.length ? fmtH(med(s7, "horas")) : "—", s7.length ? `qualidade ${med(s7, "qualidade").toFixed(1)}/5` : "sem registro", "", s7.length && med(s7, "horas") < 7 ? "aviso" : ""),
    card2("Treino em casa", (porSemana[semana(hoje())] || 0) + " min", "nesta semana"),
    card2("Exames", foraLista.length ? foraLista.length + " fora" : nomesPainel.length ? "Tudo ok" : "—", foraLista.length ? "da referência" : nomesPainel.length ? "nos últimos resultados" : "sem exames", "", foraLista.length ? "alerta" : ""),
    card2("Dentista", proxCons ? (diasAte(proxCons) < 0 ? "Atrasado" : diasAte(proxCons) + " dias") : "—", proxCons ? "próxima consulta " + proxCons : "registre a última consulta", "", proxCons && diasAte(proxCons) < 30 ? (diasAte(proxCons) < 0 ? "alerta" : "aviso") : ""),
  ].join("");
  const al = [];
  foraLista.forEach((n) => al.push(["alerta", `${n}: ${ultimo[n].valor} ${ultimo[n].unidade || ""} (${ultimo[n].refMin != null && ultimo[n].valor < ultimo[n].refMin ? "abaixo" : "acima"} da referência)`]));
  if (proxCons && diasAte(proxCons) < 0) al.push(["alerta", `Consulta no dentista atrasada desde ${proxCons}`]);
  else if (proxCons && diasAte(proxCons) < 30) al.push(["aviso", `Consulta no dentista em ${diasAte(proxCons)} dias`]);
  if (s7.length && med(s7, "horas") < 7) al.push(["aviso", `Média de sono abaixo de 7h nos últimos 7 dias (${fmtH(med(s7, "horas"))})`]);
  if (!dados.perfil.nascimento || !dados.perfil.altura) al.push(["aviso", "Complete seu perfil (nascimento e altura) para calcular idade e IMC"]);
  $("#alertas").innerHTML = al.length ? al.map(([c, t]) => `<p class="${c === "alerta" ? "fora" : "nota aviso"}">${c === "alerta" ? "⚠" : "ℹ"} ${esc(t)}</p>`).join("") : '<p class="nota">Nada pendente. 💪</p>';
  grafico("graf-geral", "Peso (kg)", ms.filter((m) => m.peso != null).map((m) => ({ x: m.data, y: m.peso })));
}
