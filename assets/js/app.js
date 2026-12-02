/* Calculadora DCA — Area Bitcoin
 * Tudo roda no navegador, a partir de data/precos.json (cotações reais, coletadas pelo robô do repositório).
 * Nenhum dado é estimado: se faltar cotação, a calculadora avisa em vez de inventar.
 */
(() => {
  "use strict";

  const DAY = 86400000;
  const ATIVOS = [
    { id: "btc", nome: "Bitcoin", sub: "comprado na Bitstamp, em R$", cor: "#FF9100" },
    { id: "ibov", nome: "Ibovespa", sub: "índice da bolsa brasileira", cor: "#3DDC97" },
    { id: "dolar", nome: "Dólar", sub: "comprado pela PTAX do dia", cor: "#5AA9FF" },
    { id: "cdi", nome: "CDI", sub: "renda fixa, 100% do CDI, bruto", cor: "#B79CFF" },
    { id: "ipca", nome: "Inflação (IPCA)", sub: "só para manter o poder de compra", cor: "#FF6B6B", referencia: true },
  ];
  const FREQ = {
    diario: { rotulo: "por dia", passo: 1 },
    semanal: { rotulo: "por semana", passo: 7 },
    quinzenal: { rotulo: "a cada 15 dias", passo: 14 },
    mensal: { rotulo: "por mês", passo: 0 },
  };
  const LEGADO_FREQ = { daily: "diario", weekly: "semanal", biweekly: "quinzenal", monthly: "mensal" };

  const $ = (s) => document.querySelector(s);
  const brl = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
  const brl2 = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const num = (v, d = 0) => v.toLocaleString("pt-BR", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (v) => (v >= 0 ? "+" : "−") + num(Math.abs(v), Math.abs(v) >= 1000 ? 0 : 1) + "%";
  const mesAno = (iso) => {
    const [y, m] = iso.split("-");
    return ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"][+m - 1] + "/" + y;
  };
  const dataBR = (iso) => iso.split("-").reverse().join("/");
  const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);

  const estado = {
    valor: 200,
    freq: "mensal",
    anos: 4,
    inicio: null, // "AAAA-MM" quando o usuário escolhe o mês
    inicial: 0,
    escala: "linear",
    visiveis: new Set(ATIVOS.map((a) => a.id).concat("investido")),
  };

  let D = null; // dados
  let chart = null;
  let btcAoVivoUSD = null;
  let ultimo = null; // último resultado

  // ---------- entrada ----------
  function lerNumero(txt) {
    if (typeof txt === "number") return txt;
    const s = String(txt || "").replace(/[^\d,.-]/g, "");
    if (!s) return 0;
    const norm = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/\.(?=\d{3}(\D|$))/g, "");
    const v = parseFloat(norm);
    return Number.isFinite(v) && v > 0 ? Math.min(v, 1e9) : 0;
  }
  function formatarCampo(el, v) {
    el.value = v ? num(v, v % 1 ? 2 : 0) : "";
  }

  function lerURL() {
    const p = new URLSearchParams(location.search);
    if (p.has("valor")) estado.valor = lerNumero(p.get("valor").replace(".", ","));
    if (p.has("amount")) estado.valor = lerNumero(p.get("amount").replace(".", ","));
    const f = p.get("freq") || LEGADO_FREQ[p.get("frequency")];
    if (f && FREQ[f]) estado.freq = f;
    if (p.has("anos")) estado.anos = Math.max(0.5, Math.min(13, parseFloat(p.get("anos")) || 4));
    const per = p.get("period"); // formato antigo: 6m, 1y, 4y…
    if (per) {
      const m = per.match(/^(\d+)([my])$/);
      if (m) estado.anos = m[2] === "m" ? +m[1] / 12 : +m[1];
    }
    if (/^\d{4}-\d{2}$/.test(p.get("inicio") || "")) estado.inicio = p.get("inicio");
    if (p.has("inicial") || p.has("initial")) estado.inicial = lerNumero((p.get("inicial") || p.get("initial")).replace(".", ","));
    if ((p.get("escala") || p.get("scale")) === "log") estado.escala = "log";
  }
  function urlAtual() {
    const p = new URLSearchParams();
    p.set("valor", String(estado.valor));
    p.set("freq", estado.freq);
    if (estado.inicio) p.set("inicio", estado.inicio);
    else p.set("anos", String(estado.anos));
    if (estado.inicial) p.set("inicial", String(estado.inicial));
    if (estado.escala === "log") p.set("escala", "log");
    return location.origin + location.pathname + "?" + p.toString();
  }

  // ---------- dados ----------
  function preco(id, i) {
    const s = D.series;
    if (id === "btc") {
      const usd = i === D.n - 1 && btcAoVivoUSD ? btcAoVivoUSD : s.btc[i];
      return usd * s.dolar[i];
    }
    return s[id][i];
  }
  const idxDe = (iso) => Math.round((Date.parse(iso + "T00:00:00Z") - D.t0) / DAY);

  function inicioISO() {
    if (estado.inicio) return estado.inicio + "-01";
    const fim = new Date(D.t0 + (D.n - 1) * DAY);
    const meses = Math.round(estado.anos * 12);
    const d = new Date(Date.UTC(fim.getUTCFullYear(), fim.getUTCMonth() - meses, 1));
    const dim = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(fim.getUTCDate(), dim));
    return isoOf(d.getTime());
  }

  function agenda(i0, iFim) {
    const out = [];
    if (estado.freq !== "mensal") {
      for (let i = i0; i <= iFim; i += FREQ[estado.freq].passo) out.push(i);
      return out;
    }
    const s = new Date(D.t0 + i0 * DAY);
    const dia = s.getUTCDate();
    for (let k = 0; ; k++) {
      const y = s.getUTCFullYear();
      const m = s.getUTCMonth() + k;
      const dim = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const i = idxDe(isoOf(Date.UTC(y, m, Math.min(dia, dim))));
      if (i > iFim) break;
      out.push(i);
    }
    return out;
  }

  function simular() {
    const iFim = D.n - 1;
    let ini = inicioISO();
    if (ini < D.inicio) ini = D.inicio;
    const i0 = Math.min(idxDe(ini), iFim);
    const datas = agenda(i0, iFim);
    const compras = new Map(datas.map((i) => [i, estado.valor]));
    compras.set(i0, (compras.get(i0) || 0) + estado.inicial);

    const unidades = Object.fromEntries(ATIVOS.map((a) => [a.id, 0]));
    let investido = 0;
    let poderDeCompra = 0; // investido, em reais de hoje
    const passo = Math.max(1, Math.ceil((iFim - i0 + 1) / 900));
    const pontos = [];
    for (let i = i0; i <= iFim; i++) {
      const aporte = compras.get(i);
      if (aporte) {
        investido += aporte;
        for (const a of ATIVOS) unidades[a.id] += aporte / preco(a.id, i);
      }
      if ((i - i0) % passo === 0 || i === iFim) {
        const pt = { t: D.t0 + i * DAY, investido };
        for (const a of ATIVOS) pt[a.id] = unidades[a.id] * preco(a.id, i);
        pontos.push(pt);
      }
    }
    const ipcaHoje = preco("ipca", iFim);
    for (const [i, v] of compras) poderDeCompra += (v * preco("ipca", i)) / ipcaHoje;

    const finais = Object.fromEntries(ATIVOS.map((a) => [a.id, unidades[a.id] * preco(a.id, iFim)]));
    return {
      inicio: isoOf(D.t0 + i0 * DAY),
      aportes: datas.length,
      investido,
      poderDeCompra,
      btc: unidades.btc,
      finais,
      precoBTC: preco("btc", iFim),
      pontos,
    };
  }

  // ---------- render ----------
  function render() {
    if (!D) return;
    const r = simular();
    ultimo = r;
    const desde = mesAno(r.inicio);
    const freq = FREQ[estado.freq].rotulo;

    if (r.investido <= 0) {
      $("#d-pre").textContent = "Digite um valor para simular.";
      $("#d-valor").innerHTML = "&nbsp;";
      $("#d-pos").innerHTML = "&nbsp;";
      return;
    }

    const v = r.finais.btc;
    const ganho = (v / r.investido - 1) * 100;
    const fraseAporte = estado.valor ? `Guardando ${brl.format(estado.valor)} ${freq} em bitcoin desde ${desde}` : `Guardando ${brl.format(estado.inicial)} em bitcoin em ${desde}`;
    $("#d-pre").textContent = fraseAporte + ", hoje você teria";
    $("#d-valor").textContent = brl.format(v);
    $("#d-pos").innerHTML = `<span class="badge ${ganho >= 0 ? "badge--pos" : "badge--neg"}">${pct(ganho)}</span> sobre ${brl.format(r.investido)} investidos em ${num(r.aportes)} aporte${r.aportes > 1 ? "s" : ""}`;

    $("#k-investido").textContent = brl.format(r.investido);
    $("#k-btc").textContent = num(r.btc, r.btc >= 1 ? 4 : 8) + " BTC";
    $("#k-btc").title = num(r.btc, 8) + " BTC";
    $("#k-sats").textContent = num(Math.round(r.btc * 1e8)) + " sats";
    $("#k-medio").textContent = brl.format(r.investido / r.btc);
    $("#k-preco").textContent = brl.format(r.precoBTC);

    renderRanking(r, desde, freq);
    renderGrafico(r);
    atualizarCompartilhar(r, desde, freq);
    try {
      history.replaceState(null, "", urlAtual());
    } catch {}
  }

  function renderRanking(r, desde, freq) {
    const linhas = ATIVOS.map((a) => ({ ...a, valor: r.finais[a.id], ret: (r.finais[a.id] / r.investido - 1) * 100 })).sort((a, b) => b.valor - a.valor);
    const max = Math.max(...linhas.map((l) => l.valor));
    $("#ranking").innerHTML = linhas
      .map(
        (l, k) => `<li class="${l.id === "btc" ? "btc" : ""}">
          <span class="pos">${k + 1}º</span>
          <span class="nome"><i style="background:${l.cor}"></i><span>${l.nome}<small>${l.sub}</small></span></span>
          <span class="barra" aria-hidden="true"><span style="width:${((l.valor / max) * 100).toFixed(1)}%;background:${l.cor}"></span></span>
          <span class="valor">${brl.format(l.valor)}</span>
          <span class="ret ${l.ret >= 0 ? "pos-v" : "neg-v"}">${pct(l.ret)}</span>
        </li>`,
      )
      .join("");
    $("#cmp-sub").textContent = estado.valor
      ? `Mesmo valor e mesmas datas: ${brl.format(estado.valor)} ${freq} desde ${desde}${estado.inicial ? ` (mais ${brl.format(estado.inicial)} no primeiro dia)` : ""}, ${num(r.aportes)} aportes no total.`
      : `Mesmo valor e mesma data: ${brl.format(estado.inicial)} em ${desde}.`;
    const perda = (1 - r.poderDeCompra / r.investido) * 100;
    const parado =
      perda > 0.05
        ? `Dinheiro parado: os ${brl.format(r.investido)} guardados sem render hoje compram o que ${brl.format(r.poderDeCompra)} compravam, uma perda de ${num(perda, 1)}% do poder de compra.`
        : "";
    $("#cmp-nota").textContent = [parado, `Cotações de fechamento até ${dataBR(D.fim)}${btcAoVivoUSD ? " (bitcoin ao vivo)" : ""}. IPCA publicado até ${mesAno(D.status.ipca.ultimoMes || D.status.ipca.ultimaCotacao)}.`].filter(Boolean).join(" ");
  }

  function renderLegenda() {
    const itens = ATIVOS.map((a) => ({ id: a.id, nome: a.id === "ipca" ? "Inflação" : a.nome, cor: a.cor })).concat({ id: "investido", nome: "Total investido", cor: "#fff", tracejado: true });
    $("#legenda").innerHTML = itens
      .map((i) => `<button type="button" data-id="${i.id}" aria-pressed="${estado.visiveis.has(i.id)}"><i class="${i.tracejado ? "tracejado" : ""}" style="background:${i.cor}"></i>${i.nome}</button>`)
      .join("");
  }

  function renderGrafico(r) {
    if (!window.echarts) return;
    if (!chart) {
      chart = echarts.init($("#chart"), null, { renderer: "canvas" });
      addEventListener("resize", () => chart.resize());
    }
    const mobile = innerWidth < 720;
    const series = ATIVOS.map((a) => ({
      name: a.id === "ipca" ? "Inflação (IPCA)" : a.nome,
      id: a.id,
      type: "line",
      showSymbol: false,
      smooth: false,
      sampling: "lttb",
      lineStyle: { width: a.id === "btc" ? 3 : 1.8, color: a.cor, type: a.referencia ? [6, 4] : "solid" },
      itemStyle: { color: a.cor },
      emphasis: { focus: "series" },
      z: a.id === "btc" ? 5 : 2,
      areaStyle: a.id === "btc" ? { color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: "rgba(255,145,0,0.28)" }, { offset: 1, color: "rgba(255,145,0,0)" }]) } : undefined,
      data: estado.visiveis.has(a.id) ? r.pontos.map((p) => [p.t, p[a.id]]) : [],
    }));
    series.push({
      name: "Total investido",
      id: "investido",
      type: "line",
      step: "end",
      showSymbol: false,
      lineStyle: { width: 1.5, color: "rgba(255,255,255,0.75)", type: [4, 4] },
      itemStyle: { color: "#fff" },
      z: 3,
      data: estado.visiveis.has("investido") ? r.pontos.map((p) => [p.t, p.investido]) : [],
    });

    const eixoValor = (v) => {
      const a = Math.abs(v);
      if (a >= 1e6) return "R$ " + num(v / 1e6, a >= 1e7 ? 0 : 1) + " mi";
      if (a >= 1e3) return "R$ " + num(v / 1e3, 0) + " mil";
      return "R$ " + num(v, 0);
    };

    chart.setOption(
      {
        animationDuration: 500,
        grid: { left: mobile ? 8 : 12, right: mobile ? 8 : 16, top: 20, bottom: 8, containLabel: true },
        tooltip: {
          trigger: "axis",
          backgroundColor: "rgba(27,16,50,0.96)",
          borderColor: "rgba(255,255,255,0.14)",
          textStyle: { color: "#fff", fontFamily: "Manrope", fontSize: 13 },
          axisPointer: { type: "line", lineStyle: { color: "rgba(255,255,255,0.3)" } },
          formatter: (ps) => {
            if (!ps.length) return "";
            const d = new Date(ps[0].value[0]);
            const cab = `<div style="font-weight:700;margin-bottom:6px">${num(d.getUTCDate())} ${mesAno(isoOf(d.getTime())).replace("/", " ")}</div>`;
            return (
              cab +
              ps
                .slice()
                .sort((a, b) => b.value[1] - a.value[1])
                .map((p) => `<div style="display:flex;justify-content:space-between;gap:18px"><span>${p.marker}${p.seriesName}</span><strong>${brl.format(p.value[1])}</strong></div>`)
                .join("")
            );
          },
        },
        xAxis: {
          type: "time",
          axisLine: { lineStyle: { color: "rgba(255,255,255,0.15)" } },
          axisLabel: { color: "#8f86a6", fontFamily: "Manrope", hideOverlap: true, formatter: { year: "{yyyy}", month: "{MMM}", day: "{d} {MMM}" } },
          splitLine: { show: false },
        },
        yAxis: {
          type: estado.escala === "log" ? "log" : "value",
          logBase: 10,
          scale: estado.escala === "log",
          axisLabel: { color: "#8f86a6", fontFamily: "Manrope", formatter: eixoValor },
          splitLine: { lineStyle: { color: "rgba(255,255,255,0.06)" } },
        },
        series,
      },
      { replaceMerge: ["series"] },
    );
  }

  function atualizarCompartilhar(r, desde, freq) {
    const ganho = (r.finais.btc / r.investido - 1) * 100;
    const txt = estado.valor
      ? `Se eu tivesse guardado ${brl.format(estado.valor)} ${freq} em bitcoin desde ${desde}, hoje teria ${brl.format(r.finais.btc)} (${pct(ganho)}). Simule com dados reais:`
      : `Se eu tivesse guardado ${brl.format(estado.inicial)} em bitcoin em ${desde}, hoje teria ${brl.format(r.finais.btc)} (${pct(ganho)}). Simule com dados reais:`;
    const url = urlAtual();
    $("#whats").href = "https://wa.me/?text=" + encodeURIComponent(txt + " " + url);
    $("#xis").href = "https://x.com/intent/post?text=" + encodeURIComponent(txt) + "&url=" + encodeURIComponent(url);
  }

  function renderFontes() {
    const nomes = { btc: "Bitcoin", dolar: "Dólar (PTAX)", ibov: "Ibovespa", cdi: "CDI", ipca: "Inflação (IPCA)" };
    const hoje = Date.now();
    $("#fontes").innerHTML = Object.entries(nomes)
      .map(([k, nome]) => {
        const s = D.status[k] || {};
        const ult = k === "ipca" && s.ultimoMes ? `publicado até ${mesAno(s.ultimoMes)}` : `última cotação: ${dataBR(s.ultimaCotacao || D.fim)}`;
        const atrasada = k !== "ipca" && s.ultimaCotacao && (hoje - Date.parse(s.ultimaCotacao)) / DAY > 6;
        return `<li><strong>${nome}</strong>${s.fonte || ""}<br>${atrasada ? `<span class="alerta">Fonte fora do ar: usando a ${ult}</span>` : ult}</li>`;
      })
      .join("") +
      `<li><strong>Atualização</strong>Coleta automática a cada 3 horas, com checagem de consistência. Última verificação: ${new Date(D.atualizadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.</li>`;
  }

  // ---------- controles ----------
  function marcar(grupo, seletor) {
    grupo.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.matches(seletor))));
  }
  function sincronizarControles() {
    formatarCampo($("#valor"), estado.valor);
    formatarCampo($("#inicial"), estado.inicial);
    if (estado.inicial) $(".mais").open = true;
    marcar($("#freq"), `[data-v="${estado.freq}"]`);
    marcar($("#escala"), `[data-v="${estado.escala}"]`);
    marcar($("#periodo"), estado.inicio ? "_" : `[data-anos="${estado.anos}"]`);
    $("#ano").value = estado.inicio ? estado.inicio.slice(0, 4) : "";
    $("#mes").value = estado.inicio ? estado.inicio.slice(5, 7) : "";
    $(".desde").classList.toggle("ativo", !!estado.inicio);
  }

  function ligarControles() {
    let t;
    const agendar = () => {
      clearTimeout(t);
      t = setTimeout(render, 120);
    };
    for (const id of ["valor", "inicial"]) {
      const el = $("#" + id);
      el.addEventListener("input", () => {
        estado[id] = lerNumero(el.value);
        agendar();
      });
      el.addEventListener("blur", () => formatarCampo(el, estado[id]));
      el.addEventListener("focus", () => el.select());
    }
    $("#freq").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.freq = b.dataset.v;
      sincronizarControles();
      render();
    });
    $("#periodo").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.anos = +b.dataset.anos;
      estado.inicio = null;
      sincronizarControles();
      render();
    });
    const escolherInicio = () => {
      const ano = $("#ano").value;
      const mes = $("#mes").value;
      if (!ano || !mes || !D) return; // espera os dois
      let v = `${ano}-${mes}`;
      if (v < D.inicio.slice(0, 7)) v = D.inicio.slice(0, 7);
      if (v > D.fim.slice(0, 7)) v = D.fim.slice(0, 7);
      estado.inicio = v;
      sincronizarControles();
      render();
    };
    $("#ano").addEventListener("change", () => {
      if (!$("#mes").value) $("#mes").value = "01";
      escolherInicio();
    });
    $("#mes").addEventListener("change", () => {
      if (!$("#ano").value && D) $("#ano").value = String(new Date(D.t0 + (D.n - 1) * DAY).getUTCFullYear() - 1);
      escolherInicio();
    });
    $("#escala").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      estado.escala = b.dataset.v;
      sincronizarControles();
      render();
    });
    $("#legenda").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const id = b.dataset.id;
      if (estado.visiveis.has(id)) estado.visiveis.delete(id);
      else estado.visiveis.add(id);
      b.setAttribute("aria-pressed", String(estado.visiveis.has(id)));
      if (ultimo) renderGrafico(ultimo);
    });
    $("#copiar").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(urlAtual());
        toast("Link copiado!");
      } catch {
        prompt("Copie o link:", urlAtual());
      }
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
    setTimeout(() => el.classList.remove("on"), 1800);
  }

  // Preço ao vivo do bitcoin (mempool.space, sem rastreamento). Se falhar, vale o último fechamento.
  async function aoVivo() {
    try {
      const r = await fetch("https://mempool.space/api/v1/prices", { cache: "no-store" });
      const j = await r.json();
      if (j && j.USD > 0) {
        const fechamento = D.series.btc[D.n - 1];
        if (Math.abs(Math.log(j.USD / fechamento)) < 0.25) btcAoVivoUSD = j.USD; // ignora valor absurdo
      }
    } catch {}
    if (btcAoVivoUSD) {
      $("#aovivo-txt").innerHTML = `BTC <strong>${brl.format(btcAoVivoUSD * D.series.dolar[D.n - 1])}</strong>`;
      $("#aovivo").hidden = false;
      $("#aovivo").title = "Preço ao vivo (mempool.space), convertido pelo dólar PTAX mais recente";
      render();
    }
  }

  async function iniciar() {
    $("#ano").textContent = new Date().getFullYear();
    lerURL();
    renderLegenda();
    sincronizarControles();
    ligarControles();
    try {
      const r = await fetch("data/precos.json", { cache: "no-cache" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      D = { ...j, inicio: j.datas.inicio, fim: j.datas.fim, n: j.datas.n, t0: Date.parse(j.datas.inicio + "T00:00:00Z") };
      const anoFim = +D.fim.slice(0, 4);
      for (let y = anoFim; y >= +D.inicio.slice(0, 4); y--) $("#ano").insertAdjacentHTML("beforeend", `<option value="${y}">${y}</option>`);
      sincronizarControles();
      render();
      renderFontes();
      aoVivo();
    } catch (e) {
      console.error(e);
      $("#d-pre").textContent = "Não foi possível carregar as cotações agora. Tente recarregar a página em instantes.";
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
})();
