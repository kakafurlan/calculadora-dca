/* Calculadora DCA — Area Bitcoin
 * Tudo roda no navegador, a partir de data/precos.json (cotações reais coletadas pelo robô do repositório).
 * Nenhum dado é estimado: se faltar cotação, a calculadora avisa em vez de inventar.
 */
(() => {
  "use strict";

  const DAY = 86400000;
  const ATIVOS = [
    { id: "btc", nome: "Bitcoin", sub: "comprado em reais", cor: "#FF8A00" },
    { id: "ibov", nome: "Ibovespa", sub: "bolsa brasileira", cor: "#34D399" },
    { id: "dolar", nome: "Dólar", sub: "comprado pela PTAX", cor: "#60A5FA" },
    { id: "cdi", nome: "CDI", sub: "100% do CDI, bruto", cor: "#C4B5FD" },
    { id: "ipca", nome: "Inflação", sub: "IPCA, só repõe o poder de compra", cor: "#FF6B6B" },
  ];
  const FREQ = { diario: 1, semanal: 7, quinzenal: 14, mensal: 0 };
  const FREQ_TXT = { diario: "todo dia", semanal: "toda semana", quinzenal: "a cada 15 dias", mensal: "todo mês" };
  const LEGADO_FREQ = { daily: "diario", weekly: "semanal", biweekly: "quinzenal", monthly: "mensal" };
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
  const num = (v, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (v, d) => (v >= 0 ? "+" : "−") + num(Math.abs(v), d ?? (Math.abs(v) >= 1000 ? 0 : 1)) + "%";
  const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const mesAno = (iso) => MESES[+iso.slice(5, 7) - 1] + "/" + iso.slice(0, 4);
  const dataBR = (iso) => iso.split("-").reverse().join("/");
  const sats = (n) => (n >= 1e6 ? num(n / 1e6, n >= 1e7 ? 0 : n >= 1e6 * 2 ? 1 : 2) + " mi" : num(Math.round(n)));
  const qtd = (n) => (n >= 1e8 ? num(n / 1e8, n >= 1e10 ? 0 : 2) + " BTC" : sats(n) + " sats");
  const reduzMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ease = (t) => 1 - Math.pow(1 - t, 3);

  const estado = { valor: 200, freq: "mensal", anos: 4, inicio: null, inicial: 0, escala: "linear", unidade: "brl", comparar: new Set() };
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
    if (v != null) estado.valor = lerNumero(v.replace(".", ","));
    const f = p.get("freq") || LEGADO_FREQ[p.get("frequency")];
    if (f in FREQ) estado.freq = f;
    if (p.has("anos")) estado.anos = p.get("anos") === "max" ? "max" : Math.max(1, Math.min(13, parseFloat(p.get("anos")) || 4));
    const per = (p.get("period") || "").match(/^(\d+)([my])$/);
    if (per) estado.anos = per[2] === "m" ? Math.max(1, Math.round(+per[1] / 12)) : +per[1];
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
    if (estado.escala === "log") p.set("escala", "log");
    if (estado.unidade === "sats") p.set("unidade", "sats");
    return location.origin + location.pathname + "?" + p.toString();
  }

  // ---------- dados e simulação ----------
  const idxDe = (iso) => Math.round((Date.parse(iso + "T00:00:00Z") - D.t0) / DAY);
  const isoIdx = (i) => isoOf(D.t0 + i * DAY);
  function preco(id, i) {
    const s = D.series;
    if (id === "btc") return (i === D.n - 1 && btcAoVivoUSD ? btcAoVivoUSD : s.btc[i]) * s.dolar[i];
    return s[id][i];
  }

  function inicioISO() {
    if (estado.inicio) return estado.inicio + "-01";
    if (estado.anos === "max") return D.inicio;
    const fim = new Date(D.t0 + (D.n - 1) * DAY);
    const d = new Date(Date.UTC(fim.getUTCFullYear() - estado.anos, fim.getUTCMonth(), 1));
    const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(fim.getUTCDate(), dim));
    return isoOf(d.getTime());
  }

  function agenda(i0, iFim) {
    const out = [];
    if (estado.freq !== "mensal") {
      for (let i = i0; i <= iFim; i += FREQ[estado.freq]) out.push(i);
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

  // Taxa anual equivalente (TIR) de uma série de aportes que vale `final` no último dia.
  function tir(compras, iFim, final) {
    if (iFim - compras[0][0] < 365) return null;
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

  function simular() {
    const iFim = D.n - 1;
    let ini = inicioISO();
    if (ini < D.inicio) ini = D.inicio;
    const i0 = Math.min(idxDe(ini), iFim);
    const datas = agenda(i0, iFim);
    const mapa = new Map(datas.map((i) => [i, estado.valor]));
    mapa.set(i0, (mapa.get(i0) || 0) + estado.inicial);
    const compras = [...mapa.entries()].filter(([, v]) => v > 0).sort((a, b) => a[0] - b[0]);

    const un = Object.fromEntries(ATIVOS.map((a) => [a.id, 0]));
    let investido = 0;
    let k = 0;
    const passo = Math.max(1, Math.ceil((iFim - i0 + 1) / 1000));
    const pontos = [];
    const aportes = [];
    let maior = { v: 0, i: i0 };
    let pior = { r: Infinity, i: i0 };
    let diasLucro = 0;
    for (let i = i0; i <= iFim; i++) {
      while (k < compras.length && compras[k][0] === i) {
        const v = compras[k][1];
        investido += v;
        for (const a of ATIVOS) un[a.id] += v / preco(a.id, i);
        const p = preco("btc", i);
        aportes.push({ i, v, p, sats: (v / p) * 1e8 });
        k++;
      }
      const vb = un.btc * preco("btc", i);
      if (vb > maior.v) maior = { v: vb, i };
      const r = vb / investido - 1;
      if (i - i0 >= 30 && r < pior.r) pior = { r, i };
      if (r >= 0) diasLucro++;
      if ((i - i0) % passo === 0 || i === iFim) {
        const pt = { t: D.t0 + i * DAY, investido, sats: un.btc * 1e8 };
        for (const a of ATIVOS) pt[a.id] = un[a.id] * preco(a.id, i);
        pontos.push(pt);
      }
    }
    const finais = Object.fromEntries(ATIVOS.map((a) => [a.id, un[a.id] * preco(a.id, iFim)]));
    const ipcaHoje = preco("ipca", iFim);
    const poder = compras.reduce((s, [i, v]) => s + (v * preco("ipca", i)) / ipcaHoje, 0);
    const taxas = Object.fromEntries(ATIVOS.map((a) => [a.id, tir(compras, iFim, finais[a.id])]));
    if (pior.r === Infinity) pior = null;
    return { i0, iFim, inicio: isoIdx(i0), compras, aportes, investido, finais, taxas, poder, pontos, maior, pior, diasLucro, dias: iFim - i0 + 1, btc: un.btc, precoHoje: preco("btc", iFim) };
  }

  // ---------- HERO ----------
  let totalAnim = 0;
  function animarNumero(el, de, para, fmt, ms = 800) {
    if (reduzMotion || !Number.isFinite(de)) {
      el.textContent = fmt(para);
      return;
    }
    const t0 = performance.now();
    const id = ++totalAnim;
    const passo = (t) => {
      if (id !== totalAnim) return;
      const p = Math.min(1, (t - t0) / ms);
      el.textContent = fmt(de + (para - de) * ease(p));
      if (p < 1) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }
  let totalAnterior = 0;

  function renderHero() {
    const ret = (R.finais.btc / R.investido - 1) * 100;
    encaixarTotal(brl.format(R.finais.btc));
    animarNumero($("#total"), totalAnterior, R.finais.btc, (v) => brl.format(v));
    totalAnterior = R.finais.btc;
    $("#r-investido").textContent = brl.format(R.investido);
    $("#r-aportes").textContent = num(R.compras.length);
    $("#r-ret").textContent = pct(ret);
    $("#r-ret").classList.toggle("neg", ret < 0);
    $("#r-sats").textContent = num(Math.round(R.btc * 1e8));
    $$(".atalhos button").forEach((b) => b.setAttribute("aria-pressed", String(!estado.inicio && String(estado.anos) === b.dataset.anos)));
    const ini = R.inicio;
    $("#mes").value = ini.slice(5, 7);
    $("#ano").value = ini.slice(0, 4);
    $("#freq").value = estado.freq;
    const vEl = $("#valor");
    if (document.activeElement !== vEl) vEl.value = mostrar(estado.valor);
    ajustarSelects();
  }

  // o número grande nunca passa da largura da coluna
  function encaixarTotal(txt) {
    const el = $("#total");
    el.style.fontSize = "";
    el.textContent = txt;
    const caixa = el.parentElement.clientWidth;
    if (el.scrollWidth > caixa) {
      const atual = parseFloat(getComputedStyle(el).fontSize);
      el.style.fontSize = Math.floor(atual * (caixa / el.scrollWidth) * 0.98) + "px";
    }
  }

  // cada seletor da frase fica do tamanho do texto escolhido
  function ajustarSelects() {
    let medidor = $("#medidor");
    if (!medidor) {
      medidor = document.createElement("span");
      medidor.id = "medidor";
      medidor.style.cssText = "position:absolute;visibility:hidden;white-space:pre;left:-9999px;top:0";
      document.body.appendChild(medidor);
    }
    $$(".frase select").forEach((sel) => {
      const cs = getComputedStyle(sel);
      medidor.style.font = cs.font;
      medidor.style.letterSpacing = cs.letterSpacing;
      medidor.textContent = sel.options[sel.selectedIndex]?.text || "";
      sel.style.width = Math.ceil(medidor.getBoundingClientRect().width + parseFloat(cs.paddingRight) + 2) + "px";
    });
  }

  // ---------- Escada isométrica ----------
  const C30 = Math.cos(Math.PI / 6);
  let escadaAtual = [];
  let escadaAnim = 0;

  function grupos() {
    const dias = R.dias;
    const g = dias > 365 * 4.6 ? "ano" : dias > 365 * 1.9 ? "sem" : dias > 365 * 0.8 ? "tri" : "mes";
    const chave = (iso) => {
      const y = iso.slice(0, 4);
      const m = +iso.slice(5, 7);
      if (g === "ano") return [y, y];
      if (g === "sem") return [y + "-" + (m <= 6 ? 1 : 2), (m <= 6 ? "1º sem " : "2º sem ") + y.slice(2)];
      if (g === "tri") return [y + "-" + Math.ceil(m / 3), Math.ceil(m / 3) + "º tri " + y.slice(2)];
      return [iso.slice(0, 7), MESES[m - 1] + "/" + y.slice(2)];
    };
    const out = [];
    let acc = 0;
    for (const a of R.aportes) {
      const [k, rot] = chave(isoIdx(a.i));
      acc += a.sats;
      let ult = out[out.length - 1];
      if (!ult || ult.k !== k) out.push((ult = { k, rot, novos: 0, reais: 0, total: 0 }));
      ult.novos += a.sats;
      ult.reais += a.v;
      ult.total = acc;
    }
    return out;
  }

  function renderEscada() {
    const svg = $("#escada-svg");
    const gs = grupos();
    const n = gs.length;
    if (!n) {
      svg.innerHTML = "";
      return;
    }
    const max = gs[n - 1].total;
    const alvo = gs.map((g) => Math.max(0.05, (g.total / max) * 3.4));
    const d = Math.min(1, 9 / Math.max(n, 6));
    const prof = 1.25;
    const U = [C30 * d, -0.5 * d];
    const V = [C30 * prof, 0.5 * prof];
    const base = (i) => [i * U[0], i * U[1]];
    // limites para o viewBox (com a altura final)
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const [bx, by] = base(i);
      for (const [px, py] of [[bx, by], [bx + U[0], by + U[1]], [bx + U[0] + V[0], by + U[1] + V[1]], [bx + V[0], by + V[1]]]) {
        x0 = Math.min(x0, px); x1 = Math.max(x1, px);
        y0 = Math.min(y0, py - alvo[i]); y1 = Math.max(y1, py);
      }
    }
    const pad = 0.55;
    const vb = [x0 - pad, y0 - pad * 1.6, x1 - x0 + pad * 2, y1 - y0 + pad * 2.4];
    svg.setAttribute("viewBox", vb.map((v) => v.toFixed(3)).join(" "));
    svg.setAttribute("preserveAspectRatio", "xMaxYMax meet");
    const de = gs.map((_, i) => escadaAtual[i] ?? 0);
    escadaAtual = alvo.slice();
    const t0 = performance.now();
    const id = ++escadaAnim;
    const fs = svg.clientWidth && svg.clientWidth < 520 ? 0.27 : 0.2;

    const desenhar = (hs) => {
      const p = (pt) => pt[0].toFixed(3) + "," + pt[1].toFixed(3);
      let degraus = "";
      for (let i = n - 1; i >= 0; i--) {
        const h = hs[i];
        const [bx, by] = base(i);
        const P0 = [bx, by], P1 = [bx + U[0], by + U[1]], P2 = [bx + U[0] + V[0], by + U[1] + V[1]], P3 = [bx + V[0], by + V[1]];
        const T = (q) => [q[0], q[1] - h];
        degraus += `<g class="degrau" data-i="${i}">
          <polygon class="esq" points="${p(P0)} ${p(P3)} ${p(T(P3))} ${p(T(P0))}" fill="url(#gEsq)"/>
          <polygon class="frente" points="${p(P3)} ${p(P2)} ${p(T(P2))} ${p(T(P3))}" fill="url(#gFrente)"/>
          <polygon class="topo" points="${p(T(P0))} ${p(T(P1))} ${p(T(P2))} ${p(T(P3))}" fill="url(#gTopo)"/>
          <polyline points="${p(T(P3))} ${p(T(P0))} ${p(T(P1))}" fill="none" stroke="rgba(255,255,255,.55)" stroke-width="0.018"/>
        </g>`;
      }
      // rótulos de período sob a face da frente (alternados se houver muitos)
      let rotulos = "";
      const pulo = n > 9 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        if ((n - 1 - i) % pulo) continue;
        const [bx, by] = base(i);
        const mx = bx + V[0] + U[0] / 2;
        const my = by + V[1] + U[1] / 2;
        rotulos += `<text x="${mx.toFixed(3)}" y="${(my + 0.34).toFixed(3)}" font-size="${fs}" text-anchor="middle" fill="#a39bb1" font-weight="700">${gs[i].rot}</text>`;
      }
      const [lx, ly] = base(n - 1);
      const topoX = lx + (U[0] + V[0]) / 2;
      const topoY = ly + (U[1] + V[1]) / 2 - hs[n - 1];
      const etiqueta = `<g class="camada" data-p="1.4">
          <line x1="${topoX.toFixed(3)}" y1="${(topoY - 0.08).toFixed(3)}" x2="${topoX.toFixed(3)}" y2="${(topoY - 0.5).toFixed(3)}" stroke="#fff" stroke-width="0.016"/>
          <rect x="${(topoX - 1.05).toFixed(3)}" y="${(topoY - 0.96).toFixed(3)}" width="2.1" height="0.46" rx="0.23" fill="#fff"/>
          <text x="${topoX.toFixed(3)}" y="${(topoY - 0.66).toFixed(3)}" font-size="0.22" text-anchor="middle" font-weight="800" fill="#0c0a10">${qtd(gs[n - 1].total)}</text>
        </g>`;
      const sombra = `<polygon points="${p([base(0)[0] + V[0] * 0.2, base(0)[1] + V[1] * 1.25])} ${p([base(n - 1)[0] + U[0] + V[0] * 0.2, base(n - 1)[1] + U[1] + V[1] * 1.25])} ${p([base(n - 1)[0] + U[0] + V[0] * 1.5, base(n - 1)[1] + U[1] + V[1] * 1.5])} ${p([base(0)[0] + V[0] * 1.5, base(0)[1] + V[1] * 1.5])}" fill="#000" opacity=".55" filter="url(#fBlur)"/>`;
      svg.innerHTML = `<defs>
          <linearGradient id="gTopo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFB14A"/><stop offset="1" stop-color="#FF8A00"/></linearGradient>
          <linearGradient id="gTopoHover" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#FFD9A8"/></linearGradient>
          <linearGradient id="gFrente" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#D46A00"/><stop offset="1" stop-color="#7A3A00"/></linearGradient>
          <linearGradient id="gEsq" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5B2BD6"/><stop offset="1" stop-color="#231247"/></linearGradient>
          <filter id="fBlur" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="0.12"/></filter>
        </defs>
        <g class="camada" data-p="0.4">${sombra}</g>
        <g class="camada" data-p="0.8">${degraus}${rotulos}</g>
        ${etiqueta}`;
      aplicarParallax();
    };

    svg.dataset.grupos = JSON.stringify(gs.map((g) => [g.rot, g.novos, g.reais, g.total]));
    if (reduzMotion) return desenhar(alvo);
    const passo = (t) => {
      if (id !== escadaAnim) return;
      const dt = t - t0;
      let fim = true;
      const hs = alvo.map((a, i) => {
        const q = Math.min(1, Math.max(0, (dt - i * 55) / 750));
        if (q < 1) fim = false;
        return de[i] + (a - de[i]) * ease(q);
      });
      desenhar(hs);
      if (!fim) requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  }

  // camadas que se movem com o ponteiro
  let px = 0, py = 0;
  function aplicarParallax() {
    $$("#escada-svg .camada").forEach((g) => {
      const f = +g.dataset.p;
      g.style.transform = `translate(${(px * f * 14).toFixed(1)}px, ${(py * f * 9).toFixed(1)}px)`;
    });
  }
  function ligarEscada() {
    const fig = $("#escada");
    const hero = $(".hero");
    if (!reduzMotion && matchMedia("(pointer: fine)").matches) {
      hero.addEventListener("pointermove", (e) => {
        const r = hero.getBoundingClientRect();
        px = (e.clientX - r.left) / r.width - 0.5;
        py = (e.clientY - r.top) / r.height - 0.5;
        aplicarParallax();
      });
      hero.addEventListener("pointerleave", () => {
        px = py = 0;
        aplicarParallax();
      });
    }
    const tip = $("#escada-tip");
    const mostrarTip = (e) => {
      const g = e.target.closest(".degrau");
      $$("#escada-svg .degrau.ativo").forEach((x) => x !== g && x.classList.remove("ativo"));
      if (!g) {
        tip.hidden = true;
        return;
      }
      g.classList.add("ativo");
      const gs = JSON.parse($("#escada-svg").dataset.grupos || "[]");
      const [rot, novos, reais, total] = gs[+g.dataset.i] || [];
      if (!rot) return;
      const fr = fig.getBoundingClientRect();
      const br = $(".topo", g).getBoundingClientRect();
      tip.style.left = br.left - fr.left + br.width / 2 + "px";
      tip.style.top = br.top - fr.top + "px";
      tip.innerHTML = `<b>${rot}</b>+${qtd(novos)} com ${brl.format(reais)}<br>Total: ${qtd(total)}`;
      tip.hidden = false;
    };
    fig.addEventListener("pointermove", mostrarTip);
    fig.addEventListener("click", mostrarTip);
    fig.addEventListener("pointerleave", () => {
      tip.hidden = true;
      $$("#escada-svg .degrau.ativo").forEach((x) => x.classList.remove("ativo"));
    });
  }

  // ---------- gráficos ----------
  const base = {
    textStyle: { fontFamily: "Manrope" },
    animationDuration: reduzMotion ? 0 : 900,
    animationEasing: "cubicOut",
  };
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
  const tooltipBase = {
    trigger: "axis",
    backgroundColor: "#ffffff",
    borderWidth: 0,
    padding: [10, 14],
    textStyle: { color: "#0c0a10", fontFamily: "Manrope", fontSize: 13 },
    extraCssText: "border-radius:12px;box-shadow:0 16px 40px -12px rgba(0,0,0,.6)",
    axisPointer: { type: "line", lineStyle: { color: "rgba(255,255,255,.35)" } },
  };
  function grafico(id) {
    if (!window.echarts) return null;
    if (!graficos[id]) {
      graficos[id] = echarts.init(document.getElementById(id));
    }
    return graficos[id];
  }
  addEventListener("resize", () => {
    Object.values(graficos).forEach((g) => g.resize());
    ajustarSelects();
    if (R) encaixarTotal(brl.format(R.finais.btc));
  });

  function eventosNoPeriodo() {
    const ini = R.inicio;
    const fim = D.fim;
    const lista = EVENTOS.filter((e) => e.d >= ini && e.d <= fim).map((e) => ({ ...e }));
    // picos e fundos calculados a partir dos próprios dados (US$)
    const ext = (a, b, max) => {
      let best = null;
      for (let i = Math.max(idxDe(a), 0); i <= Math.min(idxDe(b), D.n - 1); i++) {
        const v = D.series.btc[i];
        if (!best || (max ? v > best.v : v < best.v)) best = { v, i };
      }
      return best;
    };
    const add = (r, titulo, texto) => r && isoIdx(r.i) >= ini && lista.push({ d: isoIdx(r.i), t: titulo, s: texto(r) });
    add(ext("2017-01-01", "2017-12-31", true), "Pico de 2017", (r) => `O bitcoin chegou a US$ ${num(r.v, 0)} e depois caiu mais de 80% ao longo de 2018.`);
    add(ext("2018-06-01", "2019-03-31", false), "Fundo de 2018", (r) => `O preço bateu US$ ${num(r.v, 0)}: quem seguiu aportando comprou barato.`);
    add(ext("2021-01-01", "2021-12-31", true), "Pico de 2021", (r) => `Máxima do ciclo em US$ ${num(r.v, 0)}.`);
    add(ext("2022-06-01", "2023-01-31", false), "Fundo de 2022", (r) => `Depois das quebras de 2022, o preço desceu a US$ ${num(r.v, 0)}.`);
    const topo = ext("2023-01-01", D.fim, true);
    if (topo && D.n - 1 - topo.i > 20) add(topo, "Máxima histórica", (r) => `O maior preço da série: US$ ${num(r.v, 0)}.`);
    return lista.sort((a, b) => (a.d < b.d ? -1 : 1));
  }

  function renderJornada() {
    const g = grafico("g-jornada");
    if (!g) return;
    const mobile = innerWidth < 640;
    const sats_ = estado.unidade === "sats";
    const evs = eventosNoPeriodo();
    const series = [];
    if (sats_) {
      series.push({
        name: "Sats acumulados", type: "line", step: "end", showSymbol: false, z: 5,
        lineStyle: { width: 3, color: "#FF8A00" }, itemStyle: { color: "#FF8A00" },
        areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: "rgba(255,138,0,.35)" }, { offset: 1, color: "rgba(255,138,0,0)" }]) },
        data: R.pontos.map((p) => [p.t, p.sats]),
      });
    } else {
      series.push({
        name: "Seu bitcoin", type: "line", showSymbol: false, z: 5, sampling: "lttb",
        lineStyle: { width: 3, color: "#FF8A00" }, itemStyle: { color: "#FF8A00" },
        areaStyle: { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: "rgba(255,138,0,.32)" }, { offset: 1, color: "rgba(255,138,0,0)" }]) },
        data: R.pontos.map((p) => [p.t, p.btc]),
      });
      series.push({
        name: "Total investido", type: "line", step: "end", showSymbol: false, z: 4,
        lineStyle: { width: 2, color: "#ffffff", type: [5, 5] }, itemStyle: { color: "#fff" },
        data: R.pontos.map((p) => [p.t, p.investido]),
      });
      for (const a of ATIVOS.slice(1)) {
        if (!estado.comparar.has(a.id)) continue;
        series.push({
          name: a.nome, type: "line", showSymbol: false, z: 3, sampling: "lttb",
          lineStyle: { width: 2, color: a.cor, type: a.id === "ipca" ? [3, 4] : "solid" }, itemStyle: { color: a.cor },
          data: R.pontos.map((p) => [p.t, p[a.id]]),
        });
      }
    }
    series[0].markLine = {
      silent: true, symbol: ["none", "none"],
      lineStyle: { color: "rgba(255,255,255,.22)", type: [2, 4], width: 1 },
      label: { show: false },
      data: evs.map((e) => ({ xAxis: Date.parse(e.d + "T00:00:00Z") })),
    };
    series[0].markPoint = {
      symbol: "circle", symbolSize: 9, itemStyle: { color: "#0c0a10", borderColor: "#fff", borderWidth: 2 },
      label: { show: false },
      data: evs.map((e) => {
        const i = idxDe(e.d);
        const pt = R.pontos.reduce((m, p) => (Math.abs(p.t - (D.t0 + i * DAY)) < Math.abs(m.t - (D.t0 + i * DAY)) ? p : m), R.pontos[0]);
        return { coord: [pt.t, sats_ ? pt.sats : pt.btc], name: e.t };
      }),
    };

    g.setOption(
      {
        ...base,
        grid: { left: mobile ? 4 : 10, right: mobile ? 8 : 16, top: 24, bottom: 6, containLabel: true },
        tooltip: {
          ...tooltipBase,
          formatter: (ps) => {
            if (!ps.length) return "";
            const t = ps[0].value[0];
            const iso = isoOf(t);
            const ev = evs.find((e) => Math.abs(Date.parse(e.d + "T00:00:00Z") - t) <= 4 * DAY);
            const linhas = ps
              .filter((p) => p.componentType === "series")
              .map((p) => `<div style="display:flex;justify-content:space-between;gap:20px"><span>${p.marker}${p.seriesName}</span><b>${sats_ ? num(Math.round(p.value[1])) + " sats" : brl.format(p.value[1])}</b></div>`)
              .join("");
            return `<div style="font-weight:800;margin-bottom:6px">${dataBR(iso)}</div>${ev ? `<div style="color:#b35600;font-weight:800;margin-bottom:4px">● ${ev.t}</div>` : ""}${linhas}`;
          },
        },
        xAxis: eixoX,
        yAxis: {
          type: estado.escala === "log" ? "log" : "value",
          scale: estado.escala === "log",
          axisLabel: { color: "#a39bb1", fontWeight: 600, formatter: sats_ ? (v) => sats(v) : eixoReais },
          splitLine: { lineStyle: { color: "rgba(255,255,255,.07)" } },
        },
        series,
      },
      { replaceMerge: ["series"] },
    );

    $("#eventos").innerHTML = evs.length
      ? evs.map((e, k) => `<button type="button" data-k="${k}"><small>${dataBR(e.d)}</small><strong>${e.t}</strong><span>${e.s}</span></button>`).join("")
      : "";
    $("#eventos").hidden = !evs.length;
    $("#eventos").onclick = (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      const e = evs[+b.dataset.k];
      $$("#eventos button").forEach((x) => x.classList.toggle("ativo", x === b));
      const t = Date.parse(e.d + "T00:00:00Z");
      let di = 0;
      R.pontos.forEach((p, i) => { if (Math.abs(p.t - t) < Math.abs(R.pontos[di].t - t)) di = i; });
      g.dispatchAction({ type: "showTip", seriesIndex: 0, dataIndex: di });
    };
    $("#legenda").style.visibility = sats_ ? "hidden" : "visible";
  }

  function renderLegenda() {
    $("#legenda").innerHTML = ATIVOS.slice(1)
      .map((a) => `<button type="button" data-id="${a.id}" aria-pressed="${estado.comparar.has(a.id)}"><i style="background:${a.cor}"></i>${a.nome}</button>`)
      .join("");
  }

  function renderNumeros() {
    const anos = R.dias / 365.25;
    const lucro = (R.diasLucro / R.dias) * 100;
    const t = R.taxas.btc;
    const pior = R.pior;
    $("#numeros").innerHTML = `
      <div class="num"><span>Maior valor que seu bitcoin atingiu</span><strong>${brl.format(R.maior.v)}</strong><small>em ${dataBR(isoIdx(R.maior.i))}</small></div>
      <div class="num"><span>Pior momento</span><strong class="${pior && pior.r < 0 ? "neg-v" : "pos-v"}">${pior ? pct(pior.r * 100) : "—"}</strong><small>${pior ? (pior.r < 0 ? `em ${dataBR(isoIdx(pior.i))}, em relação ao que tinha investido até ali` : "seu saldo nunca ficou abaixo do investido") : ""}</small></div>
      <div class="num"><span>Tempo no lucro</span><strong>${num(lucro, 0)}% dos dias</strong><div class="barra"><b style="width:${lucro.toFixed(1)}%"></b></div></div>
      <div class="num destaque"><span>Rentabilidade anual equivalente</span><strong>${t == null ? "—" : pct(t) + " ao ano"}</strong><small>${t == null ? "precisa de pelo menos 1 ano de aportes" : `taxa que, aplicada a cada aporte, chega ao valor de hoje (${num(anos, 1)} anos)`}</small></div>`;
  }

  function renderAportes() {
    const g = grafico("g-aportes");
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
    $("#aportes-sub").textContent = `${agrupar ? "Cada barra mostra os sats comprados no mês" : "Cada barra é um aporte"}: quanto maior, mais barato estava o bitcoin naquele dia. Seu preço médio ficou em ${brl.format(medio)} por bitcoin.`;
    if (g) {
      const mobile = innerWidth < 640;
      g.setOption(
        {
          ...base,
          grid: { left: mobile ? 4 : 10, right: mobile ? 4 : 10, top: 30, bottom: 6, containLabel: true },
          legend: { top: 0, left: 0, itemWidth: 14, itemHeight: 8, textStyle: { color: "#d9d3e3", fontWeight: 700 }, data: [agrupar ? "Sats comprados no mês" : "Sats comprados no aporte", "Preço do bitcoin"] },
          tooltip: {
            ...tooltipBase,
            formatter: (ps) => {
              const b = barras[ps[0].dataIndex];
              if (!b) return "";
              return `<div style="font-weight:800;margin-bottom:4px">${agrupar ? mesAno(isoOf(b.t)) : dataBR(isoOf(b.t))}</div>${brl.format(b.v)} compraram <b>${num(Math.round(b.sats))} sats</b><br>Bitcoin a ${brl.format(b.p)}${agrupar ? " (média)" : ""}`;
            },
          },
          xAxis: { ...eixoX, type: "time" },
          yAxis: [
            { type: "value", axisLabel: { color: "#a39bb1", fontWeight: 600, formatter: (v) => sats(v) }, splitLine: { lineStyle: { color: "rgba(255,255,255,.07)" } } },
            { type: "value", position: "right", axisLabel: { color: "#a39bb1", fontWeight: 600, formatter: eixoReais }, splitLine: { show: false } },
          ],
          series: [
            {
              name: agrupar ? "Sats comprados no mês" : "Sats comprados no aporte", type: "bar", barMaxWidth: 18, barMinWidth: 1, color: "#FF8A00",
              itemStyle: { color: (p) => `rgba(255,138,0,${(0.35 + 0.65 * (barras[p.dataIndex].sats / maxS)).toFixed(2)})`, borderRadius: [3, 3, 0, 0] },
              data: barras.map((b) => [b.t, b.sats]),
            },
            {
              name: "Preço do bitcoin", type: "line", yAxisIndex: 1, showSymbol: false, z: 5,
              lineStyle: { width: 2, color: "#ffffff" }, itemStyle: { color: "#fff" },
              data: barras.map((b) => [b.t, b.p]),
              markLine: {
                silent: true, symbol: ["none", "none"],
                lineStyle: { color: "#FF8A00", type: [6, 4], width: 1.5 },
                label: { formatter: () => "seu preço médio: " + eixoReais(medio), color: "#120a00", backgroundColor: "#FF8A00", padding: [4, 8], borderRadius: 999, fontWeight: 800, position: "insideEndTop" },
                data: [{ yAxis: medio }],
              },
            },
          ],
        },
        { replaceMerge: ["series"] },
      );
    }

    const melhor = ap.reduce((m, a) => (a.sats / a.v > m.sats / m.v ? a : m), ap[0]);
    const caro = ap.reduce((m, a) => (a.p > m.p ? a : m), ap[0]);
    const hoje = R.precoHoje;
    $("#destaques").innerHTML = `
      <div class="num"><span>Aporte que mais rendeu</span><strong>${dataBR(isoIdx(melhor.i))}</strong><small>Bitcoin a ${brl.format(melhor.p)}. Hoje esse aporte vale <b class="pos-v">${pct((hoje / melhor.p - 1) * 100)}</b>.</small></div>
      <div class="num"><span>Aporte mais caro</span><strong>${dataBR(isoIdx(caro.i))}</strong><small>Bitcoin a ${brl.format(caro.p)}. Hoje esse aporte está em <b class="${hoje >= caro.p ? "pos-v" : "neg-v"}">${pct((hoje / caro.p - 1) * 100)}</b>.</small></div>
      <div class="num destaque"><span>Seu preço médio × preço de hoje</span><strong>${brl.format(medio)}</strong><small>contra ${brl.format(hoje)} hoje (${pct((hoje / medio - 1) * 100)})</small></div>`;
  }

  function renderComparar() {
    const linhas = ATIVOS.map((a) => ({ ...a, v: R.finais[a.id], ret: (R.finais[a.id] / R.investido - 1) * 100, tx: R.taxas[a.id] })).sort((a, b) => b.v - a.v);
    const max = linhas[0].v;
    const visivel = $("#ranking").classList.contains("visivel") || $(".comparar").classList.contains("visivel");
    $("#ranking").innerHTML = linhas
      .map(
        (l, k) => `<li class="${l.id === "btc" ? "btc" : ""}">
          <span class="fundo" style="background:${l.cor};width:${visivel ? ((l.v / max) * 100).toFixed(1) : 0}%" data-w="${((l.v / max) * 100).toFixed(1)}"></span>
          <span class="pos">${k + 1}º</span>
          <span class="nome"><i style="background:${l.cor}"></i><span>${l.nome}<small>${l.sub}${l.tx != null ? ` · ${pct(l.tx)} ao ano` : ""}</small></span></span>
          <span class="val">${brl.format(l.v)}<small class="${l.ret >= 0 ? "pos-v" : "neg-v"}">${pct(l.ret)}</small></span>
        </li>`,
      )
      .join("");
    const desde = mesAno(R.inicio);
    $("#cmp-sub").textContent = `Mesmo valor, mesmas datas: ${brl.format(estado.valor)} ${FREQ_TXT[estado.freq]} desde ${desde}${estado.inicial ? `, mais ${brl.format(estado.inicial)} no primeiro dia` : ""}. ${num(R.compras.length)} aportes, ${brl.format(R.investido)} no total.`;

    const perda = Math.max(0, (1 - R.poder / R.investido) * 100);
    const nivel = 82;
    const agua = (R.poder / R.investido) * nivel;
    $("#derrete").innerHTML = `
      <h3>Dinheiro parado derrete</h3>
      <p>Os ${brl.format(R.investido)} guardados sem render hoje compram o que <b>${brl.format(R.poder)}</b> compravam quando você guardou. A inflação levou <b class="neg-v">${num(perda, 1)}%</b>.</p>
      <div class="copo" aria-hidden="true">
        <div class="agua" style="height:${visivel ? agua.toFixed(1) : 0}%" data-h="${agua.toFixed(1)}"></div>
        <div class="linha-ini" style="bottom:${nivel}%"></div>
        <span class="rot" style="bottom:calc(${nivel}% + 6px)">${brl.format(R.investido)} guardados</span>
        <span class="rot" style="bottom:calc(${Math.min(agua, nivel - 12).toFixed(1)}% - 24px);color:#fff">${brl.format(R.poder)} de poder de compra</span>
      </div>
      <p class="nota">IPCA publicado até ${mesAno((D.status.ipca.ultimoMes || D.status.ipca.ultimaCotacao) + "-01")}.</p>`;
  }

  function encherBarras() {
    $$("#ranking .fundo").forEach((el) => (el.style.width = el.dataset.w + "%"));
    $$("#derrete .agua").forEach((el) => (el.style.height = el.dataset.h + "%"));
  }

  function compartilhar() {
    const ret = (R.finais.btc / R.investido - 1) * 100;
    const txt = `Se eu tivesse guardado ${brl.format(estado.valor)} ${FREQ_TXT[estado.freq]} em bitcoin desde ${mesAno(R.inicio)}, hoje teria ${brl.format(R.finais.btc)} (${pct(ret)}). Simule com dados reais:`;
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
    if (estado.valor <= 0 && estado.inicial <= 0) {
      $("#total").textContent = "R$ 0";
      return;
    }
    R = simular();
    renderHero();
    renderEscada();
    renderJornada();
    renderNumeros();
    renderAportes();
    renderComparar();
    compartilhar();
    try {
      history.replaceState(null, "", urlAtual());
    } catch {}
  }

  // ---------- controles ----------
  function ligar() {
    let t;
    const agendar = () => {
      clearTimeout(t);
      t = setTimeout(render, 160);
    };
    const valor = $("#valor");
    valor.addEventListener("input", () => {
      estado.valor = lerNumero(valor.value);
      agendar();
    });
    valor.addEventListener("blur", () => (valor.value = mostrar(estado.valor)));
    valor.addEventListener("focus", () => valor.select());
    const inicial = $("#inicial");
    inicial.addEventListener("input", () => {
      estado.inicial = lerNumero(inicial.value);
      agendar();
    });
    inicial.addEventListener("blur", () => (inicial.value = mostrar(estado.inicial)));
    inicial.addEventListener("focus", () => inicial.select());
    if (document.fonts) document.fonts.ready.then(ajustarSelects);
    $("#freq").addEventListener("change", (e) => {
      estado.freq = e.target.value;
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
    $(".atalhos").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.anos = b.dataset.anos === "max" ? "max" : +b.dataset.anos;
      estado.inicio = null;
      render();
    });
    const grupoSeg = (sel, chave) =>
      $(sel).addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        estado[chave] = b.dataset.v;
        $$(sel + " button").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
        renderJornada();
        try {
          history.replaceState(null, "", urlAtual());
        } catch {}
      });
    grupoSeg("#escala", "escala");
    grupoSeg("#unidade", "unidade");
    $("#legenda").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const id = b.dataset.id;
      estado.comparar.has(id) ? estado.comparar.delete(id) : estado.comparar.add(id);
      b.setAttribute("aria-pressed", String(estado.comparar.has(id)));
      renderJornada();
    });
    $("#copiar").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(urlAtual());
        toast("Link copiado!");
      } catch {
        toast("Não deu para copiar. Copie o endereço da barra do navegador.");
      }
    });
    $$("#escala button").forEach((x) => x.setAttribute("aria-checked", String(x.dataset.v === estado.escala)));
    $$("#unidade button").forEach((x) => x.setAttribute("aria-checked", String(x.dataset.v === estado.unidade)));
    if (estado.inicial) $("#extra").open = true;
    $("#inicial").value = mostrar(estado.inicial);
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
      (es) =>
        es.forEach((e) => {
          if (!e.isIntersecting) return;
          e.target.classList.add("visivel");
          if (e.target.classList.contains("comparar")) setTimeout(encherBarras, 150);
          io.unobserve(e.target);
        }),
      { threshold: 0.15 },
    );
    $$(".revela").forEach((el) => io.observe(el));
    const links = $$(".nav__links a");
    const io2 = new IntersectionObserver(
      (es) => es.forEach((e) => e.isIntersecting && links.forEach((a) => a.classList.toggle("ativo", a.hash === "#" + e.target.id))),
      { rootMargin: "-45% 0px -50% 0px" },
    );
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
    renderLegenda();
    ligar();
    observar();
    ligarEscada();
    try {
      const r = await fetch("data/precos.json", { cache: "no-cache" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      D = { ...j, inicio: j.datas.inicio, fim: j.datas.fim, n: j.datas.n, t0: Date.parse(j.datas.inicio + "T00:00:00Z") };
      const anoFim = +D.fim.slice(0, 4);
      let opts = "";
      for (let y = anoFim; y >= +D.inicio.slice(0, 4); y--) opts += `<option value="${y}">${y}</option>`;
      $("#ano").innerHTML = opts;
      const go = () => {
        render();
        renderFontes();
        aoVivo();
      };
      if (window.echarts) go();
      else addEventListener("load", go, { once: true });
    } catch (e) {
      console.error(e);
      $("#total").textContent = "—";
      $(".hoje").textContent = "Não foi possível carregar as cotações agora. Recarregue a página em instantes.";
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
})();
