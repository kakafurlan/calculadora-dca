/* Calculadora DCA — Area Bitcoin
 * Tudo roda no navegador, a partir de data/precos.json (cotações reais coletadas pelo robô do repositório).
 * Nenhum dado é estimado: se faltar cotação, a calculadora avisa em vez de inventar.
 *
 * Página em três blocos: 1) banner com um exemplo real; 2) simulador; 3) monitor de resultados.
 */
(() => {
  "use strict";

  const DAY = 86400000;
  const ATIVOS = [
    { id: "btc", nome: "Bitcoin", sub: "comprado em reais", cor: "#FF8A00" },
    { id: "ibov", nome: "Ibovespa", sub: "bolsa brasileira", cor: "#34D399" },
    { id: "dolar", nome: "Dólar", sub: "comprado pela PTAX", cor: "#60A5FA" },
    { id: "cdi", nome: "CDI", sub: "100% do CDI, bruto", cor: "#C4B5FD" },
    { id: "ipca", nome: "Inflação", sub: "IPCA: só repõe o poder de compra", cor: "#FF6B6B" },
  ];
  const FREQ = { diario: 1, semanal: 7, quinzenal: 14, mensal: 0 };
  const POR_MES = { diario: 365.25 / 12, semanal: 365.25 / 7 / 12, quinzenal: 365.25 / 14 / 12, mensal: 1 };
  const FREQ_TXT = { diario: "por dia", semanal: "por semana", quinzenal: "a cada 15 dias", mensal: "por mês" };
  const FREQ_CURTO = { diario: "/dia", semanal: "/semana", quinzenal: "/15 dias", mensal: "/mês" };
  const FREQ_NOME = { diario: "Diário", semanal: "Semanal", quinzenal: "Quinzenal", mensal: "Mensal" };
  const LEGADO_FREQ = { daily: "diario", weekly: "semanal", biweekly: "quinzenal", monthly: "mensal" };
  const VALORES = [10, 50, 100, 200, 500, 1000];
  const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  const EVENTOS = [
    { d: "2016-07-09", t: "2º halving", s: "A recompensa por bloco caiu pela metade: novos bitcoins ficaram mais escassos." },
    { d: "2020-03-12", t: "Crash da pandemia", s: "Os mercados do mundo despencaram, e o bitcoin teve uma das maiores quedas diárias da sua história." },
    { d: "2020-05-11", t: "3º halving", s: "Mais um corte pela metade na emissão de novos bitcoins." },
    { d: "2022-11-09", t: "Quebra da FTX", s: "A corretora FTX quebrou com o dinheiro dos clientes dentro. Corretora não é carteira." },
    { d: "2024-01-10", t: "ETFs nos EUA", s: "Os EUA aprovaram fundos de bitcoin à vista, abrindo a porta para grandes investidores." },
    { d: "2024-04-20", t: "4º halving", s: "A emissão caiu de novo pela metade: 3,125 BTC por bloco." },
  ];

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  const brl2 = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (v, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (v, d) => (v >= 0 ? "+" : "−") + num(Math.abs(v), d ?? (Math.abs(v) >= 1000 ? 0 : 1)) + "%";
  const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const mesAno = (iso) => MESES[+iso.slice(5, 7) - 1] + "/" + iso.slice(0, 4);
  const dataBR = (iso) => iso.split("-").reverse().join("/");
  const sats = (n) => (n >= 1e6 ? num(n / 1e6, n >= 1e7 ? 0 : n >= 2e6 ? 1 : 2) + " mi" : num(Math.round(n)));
  const qtd = (n) => (n >= 1e8 ? num(n / 1e8, n >= 1e10 ? 0 : 2) + " BTC" : sats(n) + " sats");
  const reais = (v) => (v > 0 && v < 100 && v % 1 ? brl2.format(v) : brl.format(v));
  const reduzMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  const estado = { valor: 100, freq: "mensal", anos: 4, inicio: null, inicial: 0, unidade: "brl", escala: "linear", aba: "comparar", ocultos: new Set() };
  let D = null;
  let R = null;
  let btcAoVivoUSD = null;
  const graficos = {};

  // ---------- entrada e URL ----------
  function lerNumero(txt) {
    const s = String(txt ?? "").replace(/[^\d,.]/g, "");
    if (!s) return 0;
    const norm = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/\.(?=\d{3}(\D|$))/g, "");
    const v = parseFloat(norm);
    return Number.isFinite(v) && v > 0 ? Math.min(v, 1e9) : 0;
  }
  const mostrar = (v) => (v ? num(v, v % 1 ? 2 : 0) : "0");

  function lerURL() {
    const p = new URLSearchParams(location.search);
    const v = p.get("valor") ?? p.get("amount");
    if (v != null) estado.valor = lerNumero(v.replace(".", ",")) || estado.valor;
    const f = p.get("freq") || LEGADO_FREQ[p.get("frequency")];
    if (f in FREQ) estado.freq = f;
    if (p.has("anos")) estado.anos = p.get("anos") === "max" ? "max" : Math.max(1, Math.min(13, parseFloat(p.get("anos")) || 4));
    const per = (p.get("period") || "").match(/^(\d+)([my])$/);
    if (per) estado.anos = per[2] === "m" ? 1 : +per[1];
    if (/^\d{4}-\d{2}$/.test(p.get("inicio") || "")) {
      estado.inicio = p.get("inicio");
      estado.anos = null;
    }
    const ini = p.get("inicial") ?? p.get("initial");
    if (ini != null) estado.inicial = lerNumero(ini.replace(".", ","));
    if ((p.get("escala") || p.get("scale")) === "log") estado.escala = "log";
    if (p.get("unidade") === "sats") estado.unidade = "sats";
  }
  function urlAtual() {
    const p = new URLSearchParams();
    p.set("valor", String(estado.valor));
    p.set("freq", estado.freq);
    if (estado.inicio) p.set("inicio", estado.inicio);
    else p.set("anos", String(estado.anos));
    if (estado.inicial) p.set("inicial", String(estado.inicial));
    if (estado.unidade === "sats") p.set("unidade", "sats");
    if (estado.escala === "log") p.set("escala", "log");
    return location.origin + location.pathname + "?" + p.toString() + "#simulador";
  }

  // ---------- dados e simulação ----------
  const idxDe = (iso) => Math.round((Date.parse(iso + "T00:00:00Z") - D.t0) / DAY);
  const isoIdx = (i) => isoOf(D.t0 + i * DAY);
  function preco(id, i) {
    const s = D.series;
    if (id === "btc") return (i === D.n - 1 && btcAoVivoUSD ? btcAoVivoUSD : s.btc[i]) * s.dolar[i];
    return s[id][i];
  }

  function inicioISO(p) {
    if (p.inicio) return p.inicio + "-01";
    if (p.anos === "max") return D.inicio;
    const fim = new Date(D.t0 + (D.n - 1) * DAY);
    const d = new Date(Date.UTC(fim.getUTCFullYear() - p.anos, fim.getUTCMonth(), 1));
    const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(fim.getUTCDate(), dim));
    return isoOf(d.getTime());
  }

  function agenda(freq, i0, iFim) {
    const out = [];
    if (freq !== "mensal") {
      for (let i = i0; i <= iFim; i += FREQ[freq]) out.push(i);
      return out;
    }
    const s = new Date(D.t0 + i0 * DAY);
    for (let k = 0; ; k++) {
      const y = s.getUTCFullYear();
      const m = s.getUTCMonth() + k;
      const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const i = idxDe(isoOf(Date.UTC(y, m, Math.min(s.getUTCDate(), dim))));
      if (i > iFim) break;
      out.push(i);
    }
    return out;
  }

  // Taxa anual equivalente (TIR) dos aportes que valem `final` no último dia.
  function tir(compras, iFim, final) {
    if (!compras.length || iFim - compras[0][0] < 365) return null;
    const f = (r) => compras.reduce((s, [i, v]) => s + v * Math.pow(1 + r, (iFim - i) / 365.25), 0) - final;
    let lo = -0.99, hi = 50;
    if (f(lo) > 0 || f(hi) < 0) return null;
    for (let k = 0; k < 80; k++) {
      const mid = (lo + hi) / 2;
      if (f(mid) > 0) hi = mid;
      else lo = mid;
    }
    return ((lo + hi) / 2) * 100;
  }

  // Simula um DCA. `completo` calcula também a série diária e as estatísticas.
  function simular(p, completo = true) {
    const iFim = D.n - 1;
    let ini = inicioISO(p);
    if (ini < D.inicio) ini = D.inicio;
    const i0 = Math.min(idxDe(ini), iFim);
    const mapa = new Map(agenda(p.freq, i0, iFim).map((i) => [i, p.valor]));
    mapa.set(i0, (mapa.get(i0) || 0) + (p.inicial || 0));
    const compras = [...mapa.entries()].filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]);

    const un = Object.fromEntries(ATIVOS.map((a) => [a.id, 0]));
    let investido = 0;
    const aportes = [];
    for (const [i, v] of compras) {
      investido += v;
      for (const a of ATIVOS) un[a.id] += v / preco(a.id, i);
      if (completo) {
        const pb = preco("btc", i);
        aportes.push({ i, v, p: pb, sats: (v / pb) * 1e8 });
      }
    }
    const finais = Object.fromEntries(ATIVOS.map((a) => [a.id, un[a.id] * preco(a.id, iFim)]));
    const r = { p, i0, iFim, inicio: isoIdx(i0), compras, investido, finais, btc: un.btc };
    if (!completo) return r;

    // série diária (amostrada) e estatísticas do caminho
    const u = Object.fromEntries(ATIVOS.map((a) => [a.id, 0]));
    let inv = 0;
    let k = 0;
    const passo = Math.max(1, Math.ceil((iFim - i0 + 1) / 1000));
    const pontos = [];
    let maior = { v: 0, i: i0 };
    let pior = null;
    let diasLucro = 0;
    for (let i = i0; i <= iFim; i++) {
      while (k < compras.length && compras[k][0] === i) {
        inv += compras[k][1];
        for (const a of ATIVOS) u[a.id] += compras[k][1] / preco(a.id, i);
        k++;
      }
      const vb = u.btc * preco("btc", i);
      if (vb > maior.v) maior = { v: vb, i };
      const ret = vb / inv - 1;
      if (i - i0 >= 30 && (!pior || ret < pior.r)) pior = { r: ret, i };
      if (ret >= 0) diasLucro++;
      if ((i - i0) % passo === 0 || i === iFim) {
        const pt = { t: D.t0 + i * DAY, investido: inv, sats: u.btc * 1e8 };
        for (const a of ATIVOS) pt[a.id] = u[a.id] * preco(a.id, i);
        pontos.push(pt);
      }
    }
    const ipcaHoje = preco("ipca", iFim);
    r.poder = compras.reduce((s, [i, v]) => s + (v * preco("ipca", i)) / ipcaHoje, 0);
    r.taxas = Object.fromEntries(ATIVOS.map((a) => [a.id, tir(compras, iFim, finais[a.id])]));
    Object.assign(r, { aportes, pontos, maior, pior, diasLucro, dias: iFim - i0 + 1, precoHoje: preco("btc", iFim) });
    return r;
  }

  // ---------- animação de números ----------
  const anims = new Map();
  function animarNumero(el, para, fmt, ms = 700) {
    const de = parseFloat(el.dataset.v ?? "NaN");
    el.dataset.v = String(para);
    if (reduzMotion || !Number.isFinite(de)) {
      el.textContent = fmt(para);
      return;
    }
    const id = (anims.get(el) || 0) + 1;
    anims.set(el, id);
    const t0 = performance.now();
    const passo = (t) => {
      if (anims.get(el) !== id) return;
      const q = Math.min(1, (t - t0) / ms);
      el.textContent = fmt(de + (para - de) * ease(q));
      if (q < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }
  function encaixar(el, txt) {
    el.style.fontSize = "";
    const antes = el.textContent;
    el.textContent = txt;
    const caixa = el.parentElement.clientWidth;
    if (el.scrollWidth > caixa) {
      const atual = parseFloat(getComputedStyle(el).fontSize);
      el.style.fontSize = Math.floor(atual * (caixa / el.scrollWidth) * 0.97) + "px";
    }
    el.textContent = antes;
  }

  // ---------- 1. Banner: escada isométrica de um exemplo real ----------
  const C30 = Math.cos(Math.PI / 6);
  let escadaAnim = 0;

  // Cada degrau é um ano de aportes mensais iguais: a altura é o total aportado até ali.
  function renderBanner() {
    const fim = +D.fim.slice(0, 4);
    desenharEscada(Array.from({ length: 8 }, (_, i) => ({ rot: String(fim - 7 + i), total: i + 1 })));
  }

  function desenharEscada(gs) {
    const svg = $("#escada-svg");
    const n = gs.length;
    if (!n) return;
    const max = gs[n - 1].total;
    const alvo = gs.map((g) => Math.max(0.06, (g.total / max) * 5.6));
    const d = Math.min(1, 9 / Math.max(n, 6));
    const prof = 1.25;
    const U = [C30 * d, -0.5 * d];
    const V = [C30 * prof, 0.5 * prof];
    const base = (i) => [i * U[0], i * U[1]];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const [bx, by] = base(i);
      for (const [px, py] of [[bx, by], [bx + U[0], by + U[1]], [bx + U[0] + V[0], by + U[1] + V[1]], [bx + V[0], by + V[1]]]) {
        x0 = Math.min(x0, px); x1 = Math.max(x1, px);
        y0 = Math.min(y0, py - alvo[i]); y1 = Math.max(y1, py);
      }
    }
    const pad = 0.5;
    svg.setAttribute("viewBox", [x0 - pad, y0 - pad * 1.8, x1 - x0 + pad * 2, y1 - y0 + pad * 2.6].map((v) => v.toFixed(3)).join(" "));
    svg.setAttribute("preserveAspectRatio", "xMaxYMax meet");
    const fs = svg.clientWidth && svg.clientWidth < 520 ? 0.27 : 0.2;
    const id = ++escadaAnim;
    const t0 = performance.now();

    const desenhar = (hs) => {
      const p = (pt) => pt[0].toFixed(3) + "," + pt[1].toFixed(3);
      let degraus = "";
      for (let i = n - 1; i >= 0; i--) {
        const h = hs[i];
        const [bx, by] = base(i);
        const P0 = [bx, by], P1 = [bx + U[0], by + U[1]], P2 = [bx + U[0] + V[0], by + U[1] + V[1]], P3 = [bx + V[0], by + V[1]];
        const T = (q) => [q[0], q[1] - h];
        degraus += `<g class="degrau" data-i="${i}">
          <polygon points="${p(P0)} ${p(P3)} ${p(T(P3))} ${p(T(P0))}" fill="url(#gEsq)"/>
          <polygon points="${p(P3)} ${p(P2)} ${p(T(P2))} ${p(T(P3))}" fill="url(#gFrente)"/>
          <polygon class="topo" points="${p(T(P0))} ${p(T(P1))} ${p(T(P2))} ${p(T(P3))}" fill="url(#gTopo)"/>
          <polyline points="${p(T(P3))} ${p(T(P0))} ${p(T(P1))}" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="0.018"/>
        </g>`;
      }
      let rotulos = "";
      const pulo = n > 9 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        if ((n - 1 - i) % pulo) continue;
        const [bx, by] = base(i);
        rotulos += `<text x="${(bx + V[0] + U[0] / 2).toFixed(3)}" y="${(by + V[1] + U[1] / 2 + 0.34).toFixed(3)}" font-size="${fs}" text-anchor="middle" fill="#a39bb1" font-weight="700">${gs[i].rot}</text>`;
      }
      const b0 = base(0), bn = base(n - 1);
      const sombra = `<polygon points="${p([b0[0] + V[0] * 0.2, b0[1] + V[1] * 1.25])} ${p([bn[0] + U[0] + V[0] * 0.2, bn[1] + U[1] + V[1] * 1.25])} ${p([bn[0] + U[0] + V[0] * 1.5, bn[1] + U[1] + V[1] * 1.5])} ${p([b0[0] + V[0] * 1.5, b0[1] + V[1] * 1.5])}" fill="#000" opacity=".55" filter="url(#fBlur)"/>`;
      svg.innerHTML = `<defs>
          <linearGradient id="gTopo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFB14A"/><stop offset="1" stop-color="#FF8A00"/></linearGradient>
          <linearGradient id="gFrente" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#D46A00"/><stop offset="1" stop-color="#7A3A00"/></linearGradient>
          <linearGradient id="gEsq" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5B2BD6"/><stop offset="1" stop-color="#231247"/></linearGradient>
          <filter id="fBlur" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="0.12"/></filter>
        </defs>
        <g>${sombra}</g>
        <g>${degraus}${rotulos}</g>`;
    };
    if (reduzMotion) return desenhar(alvo);
    const passo = (t) => {
      if (id !== escadaAnim) return;
      const dt = t - t0 - 250;
      let fim = true;
      const hs = alvo.map((a, i) => {
        const q = Math.min(1, Math.max(0, (dt - i * 90) / 800));
        if (q < 1) fim = false;
        return a * ease(q);
      });
      desenhar(hs);
      if (!fim) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }

  // ---------- gráficos (ECharts) ----------
  const baseG = { textStyle: { fontFamily: "Manrope" }, animationDuration: reduzMotion ? 0 : 700, animationDurationUpdate: reduzMotion ? 0 : 500, animationEasing: "cubicOut" };
  const eixoX = {
    type: "time",
    axisLine: { lineStyle: { color: "#3d3449" } },
    axisTick: { show: false },
    axisLabel: { color: "#a39bb1", fontWeight: 600, hideOverlap: true, formatter: { year: "{yyyy}", month: "{MMM}", day: "{d} {MMM}" } },
    splitLine: { show: false },
  };
  const eixoReais = (v) => {
    const a = Math.abs(v);
    if (a >= 1e6) return "R$ " + num(v / 1e6, a >= 1e7 ? 0 : 1) + " mi";
    if (a >= 1e3) return "R$ " + num(v / 1e3, 0) + " mil";
    return "R$ " + num(v, 0);
  };
  const eixoY = (fmt, log) => ({
    type: log ? "log" : "value",
    scale: !!log,
    axisLabel: { color: "#a39bb1", fontWeight: 600, formatter: fmt },
    splitLine: { lineStyle: { color: "rgba(255,255,255,.07)" } },
  });
  const tip = {
    trigger: "axis",
    backgroundColor: "#ffffff",
    borderWidth: 0,
    padding: [10, 14],
    textStyle: { color: "#0c0a10", fontFamily: "Manrope", fontSize: 13 },
    extraCssText: "border-radius:12px;box-shadow:0 16px 40px -12px rgba(0,0,0,.6)",
    axisPointer: { type: "line", lineStyle: { color: "rgba(255,255,255,.35)" } },
  };
  const area = (cor, a) => ({ color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: cor.replace("A", a) }, { offset: 1, color: cor.replace("A", 0) }]) });
  const grid = () => ({ left: innerWidth < 640 ? 2 : 8, right: innerWidth < 640 ? 6 : 12, top: 22, bottom: 4, containLabel: true });
  function grafico(id) {
    if (!window.echarts) return null;
    if (!graficos[id]) graficos[id] = echarts.init(document.getElementById(id));
    return graficos[id];
  }
  const linhaTip = (p, txt) => `<div style="display:flex;justify-content:space-between;gap:20px"><span>${p.marker}${p.seriesName}</span><b>${txt}</b></div>`;

  // ---------- 2. Simulador ----------
  function renderSimulador() {
    const ret = (R.finais.btc / R.investido - 1) * 100;
    const freq = FREQ_TXT[estado.freq];
    $("#res-pre").textContent = `Guardando ${reais(estado.valor)} ${freq} desde ${mesAno(R.inicio)}, hoje você teria`;
    const total = $("#total");
    encaixar(total, brl.format(Math.max(R.finais.btc, R.investido) * 1.0001));
    animarNumero(total, R.finais.btc, (v) => brl.format(v));
    $("#r-ret").textContent = pct(ret);
    $("#r-ret").classList.toggle("neg", ret < 0);
    $("#r-txt").innerHTML = `sobre <b>${brl.format(R.investido)}</b> investidos em <b>${num(R.compras.length)}</b> aportes · <b>${qtd(R.btc * 1e8)}</b>`;

    $("#sim-status").innerHTML = `<i></i>Cotações reais até ${dataBR(D.fim)} <span>· 1 bitcoin = <b>${brl.format(R.precoHoje)}</b></span>`;

    // controles refletem o estado
    $$("#valores button").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.v === estado.valor)));
    const vEl = $("#valor");
    if (document.activeElement !== vEl) vEl.value = mostrar(estado.valor);
    $$("#freq button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === estado.freq)));
    $$("#prazos button").forEach((b) => b.setAttribute("aria-pressed", String(!estado.inicio && String(estado.anos) === b.dataset.anos)));
    $("#mes").value = R.inicio.slice(5, 7);
    $("#ano").value = R.inicio.slice(0, 4);
    $("#desde").classList.toggle("ativo", !!estado.inicio);
    $$("#unidade button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === estado.unidade)));

    // outros valores, mesmo cenário
    $("#cenarios").innerHTML = VALORES.map((v) => {
      const r = simular({ ...estado, valor: v }, false);
      return `<button type="button" data-v="${v}" aria-pressed="${v === estado.valor}"><small>${reais(v)}${FREQ_CURTO[estado.freq]}</small><strong>${brl.format(r.finais.btc)}</strong></button>`;
    }).join("");

    // gráfico do cenário
    const g = grafico("g-sim");
    if (g) {
      const sats_ = estado.unidade === "sats";
      const series = sats_
        ? [{ name: "Sats guardados", type: "line", step: "end", showSymbol: false, lineStyle: { width: 3, color: "#FF8A00" }, itemStyle: { color: "#FF8A00" }, areaStyle: area("rgba(255,138,0,A)", 0.34), data: R.pontos.map((p) => [p.t, p.sats]) }]
        : [
            { name: "Seu bitcoin", type: "line", showSymbol: false, sampling: "lttb", z: 5, lineStyle: { width: 3, color: "#FF8A00" }, itemStyle: { color: "#FF8A00" }, areaStyle: area("rgba(255,138,0,A)", 0.32), data: R.pontos.map((p) => [p.t, p.btc]) },
            { name: "Total investido", type: "line", step: "end", showSymbol: false, z: 4, lineStyle: { width: 2, color: "#fff", type: [5, 5] }, itemStyle: { color: "#fff" }, data: R.pontos.map((p) => [p.t, p.investido]) },
          ];
      g.setOption(
        {
          ...baseG,
          grid: grid(),
          legend: { show: false },
          tooltip: { ...tip, formatter: (ps) => (ps.length ? `<div style="font-weight:800;margin-bottom:6px">${dataBR(isoOf(ps[0].value[0]))}</div>` + ps.map((p) => linhaTip(p, sats_ ? num(Math.round(p.value[1])) + " sats" : brl.format(p.value[1]))).join("") : "") },
          xAxis: eixoX,
          yAxis: eixoY(sats_ ? (v) => sats(v) : eixoReais),
          series,
        },
        { replaceMerge: ["series"] },
      );
    }

  }

  // ---------- 3. Monitor ----------
  // rótulo preso a uma posição (%), sem sair da régua
  const preso = (x) => `left:${x.toFixed(2)}%;transform:translateX(${x < 18 ? -x * 1.5 : x > 82 ? -100 + (100 - x) * 1.5 : -50}%)`;

  function renderLeitura() {
    const hoje = R.finais.btc;
    const ret = (hoje / R.investido - 1) * 100;
    const t = R.taxas.btc;
    const cor = (v) => (v >= 0 ? "pos-v" : "neg-v");
    $("#mon-t").innerHTML = `<span>${brl.format(R.investido)}</span> viraram <strong>${brl.format(hoje)}</strong>`;
    $("#mon-sub").innerHTML = `<b class="${cor(ret)}">${pct(ret)} no total</b>${t == null ? "" : `<b class="${cor(t)}">${pct(t)} ao ano</b>`}<span>${reais(estado.valor)} ${FREQ_TXT[estado.freq]} desde ${mesAno(R.inicio)}${estado.inicial ? `, mais ${brl.format(estado.inicial)} no primeiro dia` : ""}</span>`;

    // 1. investido, hoje e pico na mesma escala
    const topo = Math.max(R.maior.v, hoje, R.investido);
    $("#f1-t").innerHTML = `<h3>No pico, você teve ${brl.format(R.maior.v)}</h3><p>Foi em ${dataBR(isoIdx(R.maior.i))}. As três barras usam a mesma escala.</p>`;
    const barra = (rot, v, cls) => `<div class="barra-l ${cls}"><span>${rot}</span><i><b style="width:${Math.max(0.6, (v / topo) * 100).toFixed(2)}%"></b></i><strong>${brl.format(v)}</strong></div>`;
    $("#f1").innerHTML = barra("Investido", R.investido, "inv") + barra("Hoje", hoje, "hoje") + barra("No pico", R.maior.v, "pico");

    // 2. cada compra na régua de preço
    const ap = R.aportes;
    const ph = R.precoHoje;
    const medio = R.investido / R.btc;
    const min = ap.reduce((m, a) => (a.p < m.p ? a : m), ap[0]);
    const max = ap.reduce((m, a) => (a.p > m.p ? a : m), ap[0]);
    const lo = Math.min(min.p, ph) * 0.97;
    const hi = Math.max(max.p, ph) * 1.03;
    const log = hi / lo > 12;
    const f = log ? Math.log : (v) => v;
    const pos = (v) => ((f(v) - f(lo)) / (f(hi) - f(lo))) * 100;
    const ganhando = ap.filter((a) => a.p <= ph).length;
    const salto = Math.max(1, Math.ceil(ap.length / 420));
    const pts = ap
      .filter((_, k) => k % salto === 0)
      .map((a, k) => `<i class="${a.p <= ph ? "ok" : ""}" style="left:${pos(a.p).toFixed(2)}%;top:${(12 + ((k * 61.8) % 76)).toFixed(0)}%" title="${dataBR(isoIdx(a.i))}: bitcoin a ${brl.format(a.p)}, ${num(Math.round(a.sats))} sats"></i>`)
      .join("");
    $("#f2-t").innerHTML = `<h3>${num(ganhando)} de ${num(ap.length)} compras estão no lucro</h3><p>Cada ponto é uma compra${salto > 1 ? " (amostra)" : ""}, posicionada pelo preço do bitcoin no dia. As verdes custaram menos que o preço de hoje.${log ? " A régua usa escala logarítmica." : ""}</p>`;
    $("#f2").innerHTML = `<div class="regua__cima"><span class="lab medio" style="${preso(pos(medio))}">Seu preço médio <b>${brl.format(medio)}</b></span></div>
      <div class="regua__pista ${ap.length > 160 ? "densa" : ""}">${pts}<u class="m-medio" style="left:${pos(medio).toFixed(2)}%"></u><u class="m-hoje" style="left:${pos(ph).toFixed(2)}%"></u></div>
      <div class="regua__baixo"><span class="lab" style="${preso(pos(ph))}">Bitcoin hoje <b>${brl.format(ph)}</b></span></div>
      <div class="pontas"><span>Compra mais barata<b>${brl.format(min.p)}</b>${dataBR(isoIdx(min.i))}</span><span>Compra mais cara<b>${brl.format(max.p)}</b>${dataBR(isoIdx(max.i))}</span></div>`;

    // 3. a jornada em cores: lucro ou prejuízo em cada período
    const n = Math.min(innerWidth < 640 ? 48 : 120, R.pontos.length);
    const seg = Array.from({ length: n }, (_, k) => {
      const pt = R.pontos[Math.min(R.pontos.length - 1, Math.floor(((k + 0.5) / n) * R.pontos.length))];
      return { t: pt.t, r: (pt.btc / pt.investido - 1) * 100 };
    });
    const lucro = (R.diasLucro / R.dias) * 100;
    const forca = Math.max(...seg.map((x) => Math.log1p(Math.abs(x.r) / 10)), 0.1);
    const pior = R.pior;
    $("#f3-t").innerHTML = `<h3>${num(lucro, 0)}% dos dias no lucro</h3><p>Verde é lucro, vermelho é prejuízo, e quanto mais forte a cor, maior a diferença. Passe pela faixa para ver cada momento.</p>`;
    const padrao = pior ? (pior.r < 0 ? `Pior momento: <b class="neg-v">${pct(pior.r * 100)}</b> em ${dataBR(isoIdx(pior.i))}` : "Depois do primeiro mês, nunca ficou abaixo do investido") : "";
    const anos = [];
    for (let y = +R.inicio.slice(0, 4) + 1; y <= +D.fim.slice(0, 4); y++) anos.push([y, ((idxDe(y + "-01-01") - R.i0) / Math.max(1, R.iFim - R.i0)) * 100]);
    const cada = Math.ceil(anos.length / (innerWidth < 640 ? 4 : 13));
    $("#f3").innerHTML = `<p class="faixa__info" aria-live="off">${padrao}</p>
      <div class="faixa__cores">${seg.map((x) => `<i style="background:${x.r >= 0 ? "#34d399" : "#ff5a5a"};opacity:${(0.22 + 0.78 * (Math.log1p(Math.abs(x.r) / 10) / forca)).toFixed(2)}"></i>`).join("")}</div>
      <div class="faixa__anos">${anos.filter(([, x], k) => k % cada === 0 && x < 96).map(([y, x]) => `<span style="left:${x.toFixed(2)}%">${y}</span>`).join("")}</div>`;
    const cores = $(".faixa__cores");
    const info = $(".faixa__info");
    cores.onpointermove = cores.onpointerdown = (e) => {
      const r = cores.getBoundingClientRect();
      const k = Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - r.left) / r.width) * n)));
      [...cores.children].forEach((c, q) => c.classList.toggle("on", q === k));
      info.innerHTML = `${dataBR(isoOf(seg[k].t))}: <b class="${cor(seg[k].r)}">${pct(seg[k].r)}</b> sobre o investido até ali`;
    };
    cores.onpointerleave = () => {
      [...cores.children].forEach((c) => c.classList.remove("on"));
      info.innerHTML = padrao;
    };
  }

  function renderComparar() {
    const linhas = ATIVOS.map((a) => ({ ...a, v: R.finais[a.id], ret: (R.finais[a.id] / R.investido - 1) * 100, tx: R.taxas[a.id] })).sort((a, b) => b.v - a.v);
    const max = linhas[0].v;
    $("#ranking").innerHTML = linhas
      .map(
        (l, k) => `<li class="${l.id === "btc" ? "btc" : ""} ${estado.ocultos.has(l.id) ? "off" : ""}">
          <span class="fundo" style="background:${l.cor}" data-w="${((l.v / max) * 100).toFixed(1)}"></span>
          <button type="button" data-id="${l.id}" aria-pressed="${!estado.ocultos.has(l.id)}">
            <span class="pos">${k + 1}º</span>
            <span class="nome"><i style="background:${l.cor}"></i><span>${l.nome}<small>${l.sub}${l.tx != null ? ` · ${pct(l.tx)} ao ano` : ""}</small></span></span>
            <span class="val">${brl.format(l.v)}<small class="${l.ret >= 0 ? "pos-v" : "neg-v"}">${pct(l.ret)}</small></span>
          </button>
        </li>`,
      )
      .join("");
    requestAnimationFrame(() => requestAnimationFrame(() => $$("#ranking .fundo").forEach((el) => (el.style.width = el.dataset.w + "%"))));

    const perda = Math.max(0, (1 - R.poder / R.investido) * 100);
    $("#derrete").innerHTML = `<b>Dinheiro parado derrete:</b> os ${brl.format(R.investido)} guardados sem render hoje compram o que <b>${brl.format(R.poder)}</b> compravam quando foram guardados. A inflação levou <b class="neg-v">${num(perda, 1)}%</b> do poder de compra (IPCA publicado até ${mesAno((D.status.ipca.ultimoMes || D.status.ipca.ultimaCotacao.slice(0, 7)) + "-01")}).`;

    const g = grafico("g-comparar");
    if (!g) return;
    const series = ATIVOS.filter((a) => !estado.ocultos.has(a.id)).map((a) => ({
      name: a.nome, type: "line", showSymbol: false, sampling: "lttb", z: a.id === "btc" ? 5 : 3,
      lineStyle: { width: a.id === "btc" ? 3 : 2, color: a.cor, type: a.id === "ipca" ? [4, 4] : "solid" }, itemStyle: { color: a.cor },
      data: R.pontos.map((p) => [p.t, p[a.id]]),
    }));
    series.push({ name: "Total investido", type: "line", step: "end", showSymbol: false, lineStyle: { width: 1.5, color: "rgba(255,255,255,.7)", type: [5, 5] }, itemStyle: { color: "#fff" }, data: R.pontos.map((p) => [p.t, p.investido]) });
    g.setOption(
      {
        ...baseG,
        grid: grid(),
        tooltip: { ...tip, formatter: (ps) => (ps.length ? `<div style="font-weight:800;margin-bottom:6px">${dataBR(isoOf(ps[0].value[0]))}</div>` + ps.slice().sort((a, b) => b.value[1] - a.value[1]).map((p) => linhaTip(p, brl.format(p.value[1]))).join("") : "") },
        xAxis: eixoX,
        yAxis: eixoY(eixoReais),
        series,
      },
      { replaceMerge: ["series"] },
    );
  }

  function eventosNoPeriodo() {
    const ini = R.inicio;
    const lista = EVENTOS.filter((e) => e.d >= ini && e.d <= D.fim).map((e) => ({ ...e }));
    const ext = (a, b, max) => {
      let best = null;
      for (let i = Math.max(idxDe(a), 0); i <= Math.min(idxDe(b), D.n - 1); i++) {
        const v = D.series.btc[i];
        if (!best || (max ? v > best.v : v < best.v)) best = { v, i };
      }
      return best;
    };
    const add = (r, t, s) => r && isoIdx(r.i) >= ini && lista.push({ d: isoIdx(r.i), t, s: s(r) });
    add(ext("2017-01-01", "2017-12-31", true), "Pico de 2017", (r) => `O bitcoin chegou a US$ ${num(r.v, 0)} e depois caiu mais de 80% ao longo de 2018.`);
    add(ext("2018-06-01", "2019-03-31", false), "Fundo de 2018", (r) => `O preço bateu US$ ${num(r.v, 0)}: quem seguiu aportando comprou barato.`);
    add(ext("2021-01-01", "2021-12-31", true), "Pico de 2021", (r) => `Máxima do ciclo em US$ ${num(r.v, 0)}.`);
    add(ext("2022-06-01", "2023-01-31", false), "Fundo de 2022", (r) => `Depois das quebras de 2022, o preço desceu a US$ ${num(r.v, 0)}.`);
    const topo = ext("2023-01-01", D.fim, true);
    if (topo && D.n - 1 - topo.i > 20) add(topo, "Máxima histórica", (r) => `O maior preço da série: US$ ${num(r.v, 0)}.`);
    return lista.sort((a, b) => (a.d < b.d ? -1 : 1));
  }

  function renderTempo() {
    const g = grafico("g-tempo");
    const evs = eventosNoPeriodo();
    const perto = (t) => R.pontos.reduce((m, p, i) => (Math.abs(p.t - t) < Math.abs(R.pontos[m].t - t) ? i : m), 0);
    if (g) {
      g.setOption(
        {
          ...baseG,
          grid: grid(),
          tooltip: {
            ...tip,
            formatter: (ps) => {
              if (!ps.length) return "";
              const t = ps[0].value[0];
              const ev = evs.find((e) => Math.abs(Date.parse(e.d + "T00:00:00Z") - t) <= 5 * DAY);
              return `<div style="font-weight:800;margin-bottom:6px">${dataBR(isoOf(t))}</div>${ev ? `<div style="color:#b35600;font-weight:800;margin-bottom:4px">● ${ev.t}</div>` : ""}` + ps.map((p) => linhaTip(p, brl.format(p.value[1]))).join("");
            },
          },
          xAxis: eixoX,
          yAxis: eixoY(eixoReais, estado.escala === "log"),
          series: [
            {
              name: "Seu bitcoin", type: "line", showSymbol: false, sampling: "lttb", z: 5,
              lineStyle: { width: 3, color: "#FF8A00" }, itemStyle: { color: "#FF8A00" }, areaStyle: area("rgba(255,138,0,A)", 0.3),
              data: R.pontos.map((p) => [p.t, p.btc]),
              markLine: { silent: true, symbol: ["none", "none"], lineStyle: { color: "rgba(255,255,255,.22)", type: [2, 4], width: 1 }, label: { show: false }, data: evs.map((e) => ({ xAxis: Date.parse(e.d + "T00:00:00Z") })) },
              markPoint: {
                symbol: "circle", symbolSize: 9, itemStyle: { color: "#0c0a10", borderColor: "#fff", borderWidth: 2 }, label: { show: false },
                data: evs.map((e) => {
                  const pt = R.pontos[perto(Date.parse(e.d + "T00:00:00Z"))];
                  return { coord: [pt.t, pt.btc], name: e.t };
                }),
              },
            },
            { name: "Total investido", type: "line", step: "end", showSymbol: false, z: 4, lineStyle: { width: 2, color: "#fff", type: [5, 5] }, itemStyle: { color: "#fff" }, data: R.pontos.map((p) => [p.t, p.investido]) },
          ],
        },
        { replaceMerge: ["series"] },
      );
    }
    $("#eventos").innerHTML = evs.map((e, k) => `<button type="button" data-k="${k}"><small>${dataBR(e.d)}</small><strong>${e.t}</strong><span>${e.s}</span></button>`).join("");
    $("#eventos").hidden = !evs.length;
    $("#eventos").onclick = (ev) => {
      const b = ev.target.closest("button");
      if (!b || !g) return;
      $$("#eventos button").forEach((x) => x.classList.toggle("ativo", x === b));
      g.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: perto(Date.parse(evs[+b.dataset.k].d + "T00:00:00Z")) });
    };
    $$("#escala button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === estado.escala)));
  }

  function renderAportes() {
    const ap = R.aportes;
    const agrupar = ap.length > 160;
    let barras = ap.map((a) => ({ t: D.t0 + a.i * DAY, sats: a.sats, p: a.p, v: a.v }));
    if (agrupar) {
      const m = new Map();
      for (const b of barras) {
        const k = isoOf(b.t).slice(0, 7);
        const x = m.get(k) || { t: Date.parse(k + "-15T00:00:00Z"), sats: 0, v: 0, p: 0, n: 0 };
        x.sats += b.sats;
        x.v += b.v;
        x.p += b.p;
        x.n++;
        m.set(k, x);
      }
      barras = [...m.values()].map((x) => ({ ...x, p: x.p / x.n }));
    }
    const maxS = Math.max(...barras.map((b) => b.sats));
    const medio = R.investido / R.btc;
    $("#aportes-sub").textContent = `${agrupar ? "Cada barra soma os sats comprados no mês" : "Cada barra é um aporte"}: quanto mais alta, mais barato estava o bitcoin. A linha branca é o preço; a laranja, o seu preço médio (${brl.format(medio)}).`;
    const g = grafico("g-aportes");
    if (g) {
      const nomeBarra = agrupar ? "Sats comprados no mês" : "Sats comprados";
      g.setOption(
        {
          ...baseG,
          grid: { ...grid(), top: 34 },
          legend: { top: 0, left: 0, itemWidth: 14, itemHeight: 8, textStyle: { color: "#d9d3e3", fontWeight: 700 }, data: [nomeBarra, "Preço do bitcoin"] },
          tooltip: {
            ...tip,
            formatter: (ps) => {
              const b = barras[ps[0].dataIndex];
              return b ? `<div style="font-weight:800;margin-bottom:4px">${agrupar ? mesAno(isoOf(b.t)) : dataBR(isoOf(b.t))}</div>${brl.format(b.v)} compraram <b>${num(Math.round(b.sats))} sats</b><br>Bitcoin a ${brl.format(b.p)}${agrupar ? " (média)" : ""}` : "";
            },
          },
          xAxis: { ...eixoX, splitNumber: innerWidth < 640 ? 3 : 6 },
          yAxis: [eixoY((v) => (v >= 1e3 && v < 1e6 ? num(v / 1e3) + " mil" : sats(v))), { ...eixoY(eixoReais), position: "right", splitLine: { show: false } }],
          series: [
            { name: nomeBarra, type: "bar", color: "#FF8A00", barMaxWidth: 18, barMinWidth: 1, itemStyle: { color: (p) => `rgba(255,138,0,${(0.35 + 0.65 * (barras[p.dataIndex].sats / maxS)).toFixed(2)})`, borderRadius: [3, 3, 0, 0] }, data: barras.map((b) => [b.t, b.sats]) },
            {
              name: "Preço do bitcoin", type: "line", yAxisIndex: 1, showSymbol: false, z: 5, lineStyle: { width: 2, color: "#fff" }, itemStyle: { color: "#fff" }, data: barras.map((b) => [b.t, b.p]),
              markLine: { silent: true, symbol: ["none", "none"], lineStyle: { color: "#FF8A00", type: [6, 4], width: 1.5 }, label: { formatter: () => "seu preço médio", color: "#120a00", backgroundColor: "#FF8A00", padding: [4, 8], borderRadius: 999, fontWeight: 800, position: "insideEndTop" }, data: [{ yAxis: medio }] },
            },
          ],
        },
        { replaceMerge: ["series"] },
      );
    }
    const melhor = ap.reduce((m, a) => (a.p < m.p ? a : m), ap[0]);
    const caro = ap.reduce((m, a) => (a.p > m.p ? a : m), ap[0]);
    const hoje = R.precoHoje;
    $("#destaques").innerHTML = `
      <div class="kpi"><span>Aporte mais barato</span><strong>${dataBR(isoIdx(melhor.i))}</strong><small>Bitcoin a ${brl.format(melhor.p)}. Esse aporte hoje está em <b class="pos-v">${pct((hoje / melhor.p - 1) * 100)}</b>.</small></div>
      <div class="kpi"><span>Aporte mais caro</span><strong>${dataBR(isoIdx(caro.i))}</strong><small>Bitcoin a ${brl.format(caro.p)}. Esse aporte hoje está em <b class="${hoje >= caro.p ? "pos-v" : "neg-v"}">${pct((hoje / caro.p - 1) * 100)}</b>.</small></div>
      <div class="kpi destaque"><span>Seu preço médio</span><strong>${brl.format(medio)}</strong><small>contra ${brl.format(hoje)} hoje (${pct((hoje / medio - 1) * 100)})</small></div>`;
  }

  function renderFrequencias() {
    const mensal = estado.valor * POR_MES[estado.freq];
    const res = Object.keys(FREQ).map((f) => {
      const v = mensal / POR_MES[f];
      const r = simular({ ...estado, freq: f, valor: v }, false);
      return { f, v, r, ret: (r.finais.btc / r.investido - 1) * 100 };
    });
    const max = Math.max(...res.map((x) => x.r.finais.btc));
    const rets = res.map((x) => x.ret);
    const dif = ((100 + Math.max(...rets)) / (100 + Math.min(...rets)) - 1) * 100;
    $("#freq-sub").textContent = `O mesmo orçamento de cerca de ${brl.format(mensal)} por mês, dividido de quatro jeitos. Neste período, para cada real investido, a melhor frequência terminou com ${num(dif, 1)}% a mais que a pior.`;
    $("#freqs").innerHTML = res
      .map(
        (x) => `<div class="freq ${x.f === estado.freq ? "atual" : ""}">
          <span>${FREQ_NOME[x.f]}${x.f === estado.freq ? " · sua escolha" : ""}</span>
          <em>${reais(x.v)} ${FREQ_TXT[x.f]}, ${num(x.r.compras.length)} aportes</em>
          <strong>${brl.format(x.r.finais.btc)}</strong>
          <small class="${x.ret >= 0 ? "pos-v" : "neg-v"}">${pct(x.ret)} sobre ${brl.format(x.r.investido)}</small>
          <div class="barra"><b style="width:${((x.r.finais.btc / max) * 100).toFixed(1)}%"></b></div>
        </div>`,
      )
      .join("");
  }

  const ABAS = { comparar: renderComparar, tempo: renderTempo, aportes: renderAportes, freq: renderFrequencias };
  const GRAF_ABA = { comparar: "g-comparar", tempo: "g-tempo", aportes: "g-aportes" };
  function mostrarAba(id) {
    estado.aba = id;
    $$(".abas__lista [role=tab]").forEach((t) => {
      const on = t.id === "t-" + id;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    });
    $$(".aba").forEach((p) => (p.hidden = p.id !== "p-" + id));
    if (R) ABAS[id]();
    const g = graficos[GRAF_ABA[id]];
    if (g) g.resize();
  }

  function compartilhar() {
    const ret = (R.finais.btc / R.investido - 1) * 100;
    const txt = `Se eu tivesse guardado ${reais(estado.valor)} ${FREQ_TXT[estado.freq]} em bitcoin desde ${mesAno(R.inicio)}, hoje teria ${brl.format(R.finais.btc)} (${pct(ret)}). Simule com dados reais:`;
    const url = urlAtual();
    $("#whats").href = "https://wa.me/?text=" + encodeURIComponent(txt + " " + url);
    $("#xis").href = "https://x.com/intent/post?text=" + encodeURIComponent(txt) + "&url=" + encodeURIComponent(url);
  }

  function renderFontes() {
    const nomes = { btc: "Bitcoin", dolar: "Dólar (PTAX)", ibov: "Ibovespa", cdi: "CDI", ipca: "Inflação (IPCA)" };
    const agora = Date.now();
    $("#fontes").innerHTML =
      Object.entries(nomes)
        .map(([k, nome]) => {
          const s = D.status[k] || {};
          const ult = k === "ipca" && s.ultimoMes ? `publicado até ${mesAno(s.ultimoMes + "-01")}` : `última cotação: ${dataBR(s.ultimaCotacao || D.fim)}`;
          const velha = k !== "ipca" && s.ultimaCotacao && (agora - Date.parse(s.ultimaCotacao)) / DAY > 6;
          return `<li><strong>${nome}</strong>${s.fonte || ""}<br>${velha ? `<span class="alerta">Fonte fora do ar: usando a ${ult}</span>` : ult}</li>`;
        })
        .join("") +
      `<li><strong>Atualização</strong>Coleta automática a cada 3 horas, com checagem de consistência. Última verificação: ${new Date(D.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.</li>`;
  }

  function render() {
    if (!D) return;
    if (estado.valor <= 0 && estado.inicial <= 0) return;
    R = simular(estado);
    renderSimulador();
    renderLeitura();
    ABAS[estado.aba]();
    compartilhar();
    try {
      history.replaceState(null, "", urlAtual().replace("#simulador", location.hash));
    } catch {}
  }

  // ---------- controles ----------
  function ligar() {
    let t;
    const agendar = () => {
      clearTimeout(t);
      t = setTimeout(render, 160);
    };
    const campo = (id, chave) => {
      const el = $("#" + id);
      el.addEventListener("input", () => {
        estado[chave] = lerNumero(el.value);
        agendar();
      });
      el.addEventListener("blur", () => (el.value = mostrar(estado[chave])));
      el.addEventListener("focus", () => el.select());
    };
    campo("valor", "valor");
    campo("inicial", "inicial");
    $("#valores").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.valor = +b.dataset.v;
      render();
    });
    $("#cenarios").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.valor = +b.dataset.v;
      render();
    });
    $("#freq").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.freq = b.dataset.v;
      render();
    });
    $("#prazos").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.anos = b.dataset.anos === "max" ? "max" : +b.dataset.anos;
      estado.inicio = null;
      render();
    });
    const mudarInicio = () => {
      let v = `${$("#ano").value}-${$("#mes").value}`;
      if (v < D.inicio.slice(0, 7)) v = D.inicio.slice(0, 7);
      if (v > D.fim.slice(0, 7)) v = D.fim.slice(0, 7);
      estado.inicio = v;
      estado.anos = null;
      render();
    };
    $("#mes").addEventListener("change", mudarInicio);
    $("#ano").addEventListener("change", mudarInicio);
    $("#unidade").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.unidade = b.dataset.v;
      renderSimulador();
    });
    $("#escala").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.escala = b.dataset.v;
      renderTempo();
    });
    $("#ranking").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const id = b.dataset.id;
      estado.ocultos.has(id) ? estado.ocultos.delete(id) : estado.ocultos.add(id);
      renderComparar();
    });
    const tabs = $$(".abas__lista [role=tab]");
    $(".abas__lista").addEventListener("click", (e) => {
      const b = e.target.closest("[role=tab]");
      if (b) mostrarAba(b.id.slice(2));
    });
    $(".abas__lista").addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const i = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
      const n = tabs[(i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
      n.focus();
      mostrarAba(n.id.slice(2));
    });
    $("#copiar").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(urlAtual());
        toast("Link copiado!");
      } catch {
        toast("Não deu para copiar. Copie o endereço da barra do navegador.");
      }
    });
    if (estado.inicial) $("#extra").open = true;
    $("#inicial").value = mostrar(estado.inicial);
    addEventListener("resize", () => {
      Object.values(graficos).forEach((g) => g.resize());
      if (R) encaixar($("#total"), brl.format(Math.max(R.finais.btc, R.investido) * 1.0001));
    });
  }

  function toast(msg) {
    let el = $(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add("on");
    setTimeout(() => el.classList.remove("on"), 2000);
  }

  function observar() {
    const io = new IntersectionObserver(
      (es) => es.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add("visivel");
        io.unobserve(e.target);
      }),
      { threshold: 0.12 },
    );
    $$(".revela").forEach((el) => io.observe(el));
    const links = $$(".nav__links a");
    const io2 = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && links.forEach((a) => a.classList.toggle("ativo", a.hash === "#" + e.target.id))), { rootMargin: "-45% 0px -50% 0px" });
    $$("main section[id]").forEach((s) => io2.observe(s));
  }

  // Preço ao vivo (mempool.space, sem rastreamento). Se falhar, vale o último fechamento.
  async function aoVivo() {
    try {
      const r = await fetch("https://mempool.space/api/v1/prices", { cache: "no-store" });
      const j = await r.json();
      const fech = D.series.btc[D.n - 1];
      if (j && j.USD > 0 && Math.abs(Math.log(j.USD / fech)) < 0.25) btcAoVivoUSD = j.USD;
    } catch {}
    if (!btcAoVivoUSD) return;
    $("#ticker-v").textContent = brl.format(btcAoVivoUSD * D.series.dolar[D.n - 1]);
    $("#ticker").hidden = false;
    $("#ticker").title = "Preço ao vivo (mempool.space), convertido pelo dólar PTAX mais recente";
    render();
  }

  async function iniciar() {
    $("#ano-rodape").textContent = new Date().getFullYear();
    lerURL();
    ligar();
    observar();
    new ResizeObserver(() => graficos["g-sim"] && graficos["g-sim"].resize()).observe($("#g-sim"));
    try {
      const r = await fetch("data/precos.json", { cache: "no-cache" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      D = { ...j, inicio: j.datas.inicio, fim: j.datas.fim, n: j.datas.n, t0: Date.parse(j.datas.inicio + "T00:00:00Z") };
      let opts = "";
      for (let y = +D.fim.slice(0, 4); y >= +D.inicio.slice(0, 4); y--) opts += `<option value="${y}">${y}</option>`;
      $("#ano").innerHTML = opts;
      const go = () => {
        renderBanner();
        render();
        renderFontes();
        aoVivo();
      };
      if (window.echarts) go();
      else addEventListener("load", go, { once: true });
    } catch (e) {
      console.error(e);
      $("#res-pre").textContent = "Não foi possível carregar as cotações agora. Recarregue a página em instantes.";
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
})();
