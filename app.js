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

const vazio = () => ({ versao: 1, perfil: {}, medidas: [], cargas: [], exames: [] });
const $ = (s) => document.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const hoje = () => new Date().toISOString().slice(0, 10);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const status = (t) => ($("#status").textContent = t);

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
$("#btn-login").onclick = () => tokenClient?.requestAccessToken();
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
}));

const formObj = (f) => Object.fromEntries([...new FormData(f)].map(([k, v]) => [k, f.elements[k].type === "number" && v !== "" ? Number(v) : v]));
const porData = (a) => [...a].sort((x, y) => x.data.localeCompare(y.data));

function grafico(id, rotulo, pontos, extras = []) {
  graficos[id]?.destroy();
  graficos[id] = new Chart(document.getElementById(id), {
    type: "line",
    data: { labels: pontos.map((p) => p.x), datasets: [{ label: rotulo, data: pontos.map((p) => p.y), borderColor: "#e4572e", backgroundColor: "#e4572e", tension: 0.25 }, ...extras] },
    options: { plugins: { legend: { labels: { color: "#e8ecf1" } } }, scales: { x: { ticks: { color: "#8a94a3" } }, y: { ticks: { color: "#8a94a3" } } } },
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
  tr.innerHTML = `<td><input name="nome" list="lista-itens" value="${esc(it.nome)}" required></td><td><input name="valor" value="${esc(it.valor)}" required></td>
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
  const itens = [...f.querySelectorAll("tbody tr")].map((tr) => {
    const o = {}; tr.querySelectorAll("input").forEach((i) => { if (i.value !== "") o[i.name] = i.type === "number" ? Number(i.value) : i.value; });
    const n = Number(String(o.valor).replace(",", ".")); if (!isNaN(n)) o.valor = n;
    return o;
  });
  const ex = { id: uid(), data: f.data.value, tipo: f.tipo.value.trim(), laboratorio: f.laboratorio.value, obs: f.obs.value, resultados: itens };
  acao(() => dados.exames.push(ex));
  f.reset(); f.data.value = hoje(); $("#tab-itens-exame tbody").innerHTML = ""; linhaItem();
};
const foraRef = (r) => typeof r.valor === "number" && ((r.refMin != null && r.valor < r.refMin) || (r.refMax != null && r.valor > r.refMax));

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
    [{ label: "1RM estimado", data: cs.map(rm1), borderColor: "#3fb27f", backgroundColor: "#3fb27f", borderDash: [5, 5], tension: 0.25 }]);
  $("#tab-cargas").innerHTML = "<tr><th>Data</th><th>Exercício</th><th>Carga</th><th>Reps</th><th>Séries</th><th>1RM est.</th><th></th></tr>" +
    porData(dados.cargas).reverse().map((c) => `<tr><td>${c.data}</td><td>${esc(c.exercicio)}</td><td>${c.carga}</td><td>${c.reps}</td><td>${c.series ?? ""}</td><td>${rm1(c)}</td><td>${btnDel("cargas", c.id)}</td></tr>`).join("");

  // exames
  const itens = [...new Set(dados.exames.flatMap((x) => x.resultados.filter((r) => typeof r.valor === "number").map((r) => r.nome)))].sort();
  $("#lista-itens").innerHTML = [...new Set(dados.exames.flatMap((x) => x.resultados.map((r) => r.nome)))].map((x) => `<option value="${esc(x)}">`).join("");
  opcoes($("#sel-item-exame"), itens);
  const ki = $("#sel-item-exame").value;
  const pts = porData(dados.exames).flatMap((x) => x.resultados.filter((r) => r.nome === ki && typeof r.valor === "number").map((r) => ({ x: x.data, y: r.valor, r })));
  const ref = pts.at(-1)?.r || {};
  const linhaRef = (v, n) => (v != null ? [{ label: n, data: pts.map(() => v), borderColor: "#8a94a3", borderDash: [4, 4], pointRadius: 0 }] : []);
  grafico("graf-exames", ki ? `${ki}${ref.unidade ? " (" + ref.unidade + ")" : ""}` : "—", pts, [...linhaRef(ref.refMin, "Ref. mín"), ...linhaRef(ref.refMax, "Ref. máx")]);
  $("#lista-exames").innerHTML = porData(dados.exames).reverse().map((x) => `<div class="exame"><b>${x.data} · ${esc(x.tipo)}</b> ${esc(x.laboratorio)} ${btnDel("exames", x.id)}
    <table><tr><th>Item</th><th>Valor</th><th>Referência</th></tr>${x.resultados.map((r) => `<tr><td>${esc(r.nome)}</td>
    <td class="${foraRef(r) ? "fora" : r.refMin != null || r.refMax != null ? "dentro" : ""}">${esc(r.valor)} ${esc(r.unidade)}</td>
    <td>${r.refMin != null && r.refMax != null ? r.refMin + " – " + r.refMax : r.refMin != null ? "≥ " + r.refMin : r.refMax != null ? "≤ " + r.refMax : ""}</td></tr>`).join("")}</table>
    ${x.obs ? `<p>${esc(x.obs)}</p>` : ""}</div>`).join("");
}
