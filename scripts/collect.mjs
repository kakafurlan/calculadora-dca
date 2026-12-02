// Coletor de cotações da Calculadora DCA da Area Bitcoin.
//
// Busca o histórico diário (desde 2014), só em fontes públicas que permitem coleta automática:
//   btc   — Bitcoin em US$        (Bitstamp; reserva: blockchain.com)
//   dolar — Dólar em R$           (Banco Central, PTAX venda — SGS 1)
//   ibov  — Ibovespa em pontos    (Ipeadata, série GM366_IBVSP366, dado da B3)
//   cdi   — CDI, índice acumulado (Banco Central — taxa DI diária, SGS 12)
//   ipca  — Inflação, índice      (Banco Central — IPCA mensal, SGS 433, distribuído pro rata die)
//
// Regra de ouro: NUNCA inventar dado. Se uma fonte falhar ou devolver algo suspeito,
// a série anterior (já validada) é mantida, e o status registra a data da última cotação real.
//
// Uso: node scripts/collect.mjs

import fs from "node:fs/promises";

const OUT = "data/precos.json";
const START = "2014-01-01";
const DAY = 86400000;
const TODAY = new Date().toISOString().slice(0, 10);
const HEADERS = {
  "User-Agent":
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

async function getJSON(url, { tries = 3, headers = {} } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { ...HEADERS, ...headers }, signal: AbortSignal.timeout(45000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      last = e;
      await sleep(1500 * (i + 1));
    }
  }
  throw new Error(`${url} → ${last?.message || last}`);
}

// ---------- Fontes ----------

async function blockchainCom() {
  const j = await getJSON("https://api.blockchain.info/charts/market-price?timespan=all&format=json&sampled=false", {
    headers: { "Accept-Language": "en" },
  });
  return (j?.values || []).map((v) => [isoOf(v.x * 1000), v.y]).filter((r) => r[1] > 0);
}

async function ipeadata(code) {
  const j = await getJSON(`https://www.ipeadata.gov.br/api/odata4/ValoresSerie(SERCODIGO='${code}')`);
  return (j?.value || [])
    .filter((x) => x.VALVALOR != null && x.VALDATA)
    .map((x) => [x.VALDATA.slice(0, 10), x.VALVALOR])
    .sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

async function bitstamp(fromISO, toISO) {
  const rows = [];
  let start = Math.floor(Date.parse(fromISO) / 1000);
  const end = Math.floor(Date.parse(toISO) / 1000);
  while (start <= end) {
    const j = await getJSON(`https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=86400&limit=1000&start=${start}`);
    const o = j?.data?.ohlc || [];
    if (!o.length) break;
    for (const c of o) {
      const t = +c.timestamp;
      if (t > end) break;
      const v = +c.close;
      if (v > 0) rows.push([isoOf(t * 1000), v]);
    }
    const lastT = +o[o.length - 1].timestamp;
    if (lastT <= start) break;
    start = lastT + 86400;
    await sleep(400);
  }
  return rows;
}

async function sgs(code) {
  // Séries diárias do SGS aceitam janelas de até 10 anos por consulta.
  const out = [];
  const fmt = (iso) => iso.split("-").reverse().join("/");
  let y = +START.slice(0, 4);
  const lastY = +TODAY.slice(0, 4);
  while (y <= lastY) {
    const a = `${y}-01-01`;
    const b = `${Math.min(y + 9, lastY)}-12-31`;
    const j = await getJSON(
      `https://api.bcb.gov.br/dados/serie/bcdata.sgs.${code}/dados?formato=json&dataInicial=${fmt(a)}&dataFinal=${fmt(b)}`,
    );
    if (!Array.isArray(j)) throw new Error("resposta inesperada do SGS");
    for (const r of j) {
      const [d, m, yy] = r.data.split("/");
      const v = parseFloat(r.valor);
      if (Number.isFinite(v)) out.push([`${yy}-${m}-${d}`, v]);
    }
    y += 10;
    await sleep(500);
  }
  return out;
}

// ---------- Validação ----------

// Remove pontos isolados absurdos (um dia que dispara e volta no dia seguinte).
function removeSpikes(rows, limit) {
  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const prev = out[out.length - 1]?.[1];
    const next = rows[i + 1]?.[1];
    const v = rows[i][1];
    if (prev && next) {
      const a = Math.abs(Math.log(v / prev));
      const b = Math.abs(Math.log(next / v));
      const c = Math.abs(Math.log(next / prev));
      if (a > limit && b > limit && c < limit / 2) continue;
    }
    out.push(rows[i]);
  }
  return out;
}

function validate(name, rows, { minPerYear, maxStaleDays, maxDailyMove, prev }) {
  if (!rows?.length) throw new Error("série vazia");
  rows = rows.filter((r) => r[0] >= START && r[0] <= TODAY);
  const years = daysBetween(START, TODAY) / 365.25;
  if (rows.length < minPerYear * years * 0.85) throw new Error(`poucos pontos (${rows.length})`);
  const last = rows[rows.length - 1][0];
  if (daysBetween(last, TODAY) > maxStaleDays) throw new Error(`última cotação antiga (${last})`);
  rows = removeSpikes(rows, maxDailyMove);
  for (let i = 1; i < rows.length; i++) {
    const mv = Math.abs(Math.log(rows[i][1] / rows[i - 1][1]));
    if (mv > maxDailyMove) throw new Error(`variação diária suspeita em ${rows[i][0]} (${(mv * 100).toFixed(0)}%)`);
  }
  // Confere com a série anterior já publicada: as fontes não podem "mudar de unidade" de um dia pro outro.
  if (prev?.length) {
    const pm = new Map(prev);
    const diffs = [];
    for (const [d, v] of rows) if (pm.has(d)) diffs.push(Math.abs(v / pm.get(d) - 1));
    if (diffs.length > 50) {
      diffs.sort((a, b) => a - b);
      const med = diffs[diffs.length >> 1];
      if (med > 0.02) throw new Error(`diverge da série anterior (mediana ${(med * 100).toFixed(1)}%)`);
    }
  }
  return rows;
}

// ---------- Execução ----------

async function loadPrevious() {
  try {
    const j = JSON.parse(await fs.readFile(OUT, "utf8"));
    const rows = {};
    const n = j.datas?.n || 0;
    const start = Date.parse(j.datas.inicio + "T00:00:00Z");
    for (const [k, arr] of Object.entries(j.series || {})) {
      const lastReal = j.status?.[k]?.ultimaCotacao;
      rows[k] = [];
      for (let i = 0; i < n; i++) {
        const d = isoOf(start + i * DAY);
        if (lastReal && d > lastReal) break;
        if (arr[i] != null) rows[k].push([d, arr[i]]);
      }
    }
    return { json: j, rows };
  } catch {
    return { json: null, rows: {} };
  }
}

const SOURCES = {
  btc: {
    nome: "Bitcoin (US$)",
    fonte: "Bitstamp (BTC/USD, fechamento diário)",
    rules: { minPerYear: 360, maxStaleDays: 3, maxDailyMove: 0.6 },
    async get() {
      try {
        return { rows: await bitstamp(START, TODAY) };
      } catch (e) {
        console.warn("  Bitstamp falhou, usando blockchain.com:", e.message);
        return { rows: await blockchainCom(), fonte: "blockchain.com (preço de mercado em US$)" };
      }
    },
  },
  dolar: {
    nome: "Dólar (R$ por US$)",
    fonte: "Banco Central do Brasil — PTAX venda (SGS 1)",
    rules: { minPerYear: 240, maxStaleDays: 10, maxDailyMove: 0.12 },
    get: async () => ({ rows: await sgs(1) }),
  },
  ibov: {
    nome: "Ibovespa (pontos)",
    fonte: "Ipeadata — Ibovespa, fechamento (GM366_IBVSP366, dado da B3)",
    rules: { minPerYear: 240, maxStaleDays: 10, maxDailyMove: 0.25 },
    get: async () => ({ rows: await ipeadata("GM366_IBVSP366") }),
  },
  cdi: {
    nome: "CDI (índice acumulado, 100% do CDI)",
    fonte: "Banco Central do Brasil — taxa DI diária (SGS 12)",
    rules: { minPerYear: 240, maxStaleDays: 10, maxDailyMove: 0.01 },
    async get() {
      const rates = await sgs(12);
      if (rates.some(([, r]) => r < 0 || r > 0.2)) throw new Error("taxa DI fora do intervalo esperado");
      // índice no dia d = produto de (1 + taxa) de todos os dias úteis ANTERIORES a d
      let idx = 1;
      const rows = [];
      for (const [d, r] of rates) {
        rows.push([d, idx]);
        idx *= 1 + r / 100;
      }
      const lastD = rates[rates.length - 1][0];
      const next = isoOf(Date.parse(lastD) + DAY);
      if (next <= TODAY) rows.push([next, idx]);
      return { rows };
    },
  },
  ipca: {
    nome: "Inflação — IPCA (índice acumulado)",
    fonte: "Banco Central do Brasil — IPCA mensal (SGS 433), distribuído dia a dia dentro de cada mês",
    rules: { minPerYear: 360, maxStaleDays: 75, maxDailyMove: 0.01 },
    async get() {
      const monthly = await sgs(433); // [AAAA-MM-01, % no mês]
      if (monthly.some(([, r]) => r < -3 || r > 5)) throw new Error("IPCA mensal fora do intervalo esperado");
      let idx = 1;
      const rows = [];
      for (const [d, r] of monthly) {
        const y = +d.slice(0, 4);
        const m = +d.slice(5, 7);
        const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
        for (let day = 1; day <= dim; day++) {
          rows.push([`${d.slice(0, 7)}-${String(day).padStart(2, "0")}`, idx * Math.pow(1 + r / 100, (day - 1) / dim)]);
        }
        idx *= 1 + r / 100;
      }
      const lastM = monthly[monthly.length - 1][0];
      const nextM = new Date(Date.UTC(+lastM.slice(0, 4), +lastM.slice(5, 7), 1)).toISOString().slice(0, 10);
      if (nextM <= TODAY) rows.push([nextM, idx]);
      return { rows, extra: { ultimoMes: lastM.slice(0, 7) } };
    },
  },
};

const DECIMALS = { btc: 2, dolar: 4, ibov: 0, cdi: 8, ipca: 8 };

async function main() {
  const { json: prevJson, rows: prevRows } = await loadPrevious();
  const result = {};
  const status = {};
  let failures = 0;

  for (const [key, src] of Object.entries(SOURCES)) {
    const t0 = Date.now();
    try {
      const got = await src.get();
      const rows = validate(key, got.rows, { ...src.rules, prev: prevRows[key] });
      result[key] = rows;
      status[key] = {
        ok: true,
        nome: src.nome,
        fonte: got.fonte || src.fonte,
        ultimaCotacao: rows[rows.length - 1][0],
        pontos: rows.length,
        verificadoEm: new Date().toISOString(),
        ...(got.extra || {}),
      };
      console.log(`✓ ${key}: ${rows.length} cotações, última ${status[key].ultimaCotacao} (${Date.now() - t0} ms)`);
    } catch (e) {
      failures++;
      console.warn(`✗ ${key}: ${e.message}`);
      if (prevRows[key]?.length) {
        result[key] = prevRows[key];
        status[key] = { ...(prevJson.status?.[key] || {}), ok: false, erro: e.message, falhouEm: new Date().toISOString() };
        console.warn(`  → mantida a série anterior (última cotação real: ${status[key].ultimaCotacao})`);
      } else {
        status[key] = { ok: false, nome: src.nome, fonte: src.fonte, erro: e.message };
      }
    }
  }

  const missing = Object.keys(SOURCES).filter((k) => !result[k]?.length);
  if (missing.length) {
    console.error(`Sem dados para: ${missing.join(", ")}. Nada foi gravado.`);
    process.exit(1);
  }

  // Calendário diário comum; fins de semana e feriados repetem o último fechamento real.
  const end = Object.values(result).reduce((m, r) => (r[r.length - 1][0] > m ? r[r.length - 1][0] : m), START);
  const n = daysBetween(START, end) + 1;
  const series = {};
  for (const [key, rows] of Object.entries(result)) {
    const map = new Map(rows);
    const f = 10 ** DECIMALS[key];
    const arr = new Array(n);
    let cur = null;
    for (let i = 0; i < n; i++) {
      const d = isoOf(Date.parse(START) + i * DAY);
      if (map.has(d)) cur = map.get(d);
      arr[i] = cur == null ? null : Math.round(cur * f) / f;
    }
    const first = arr.findIndex((v) => v != null);
    for (let i = 0; i < first; i++) arr[i] = arr[first]; // 1º de janeiro de 2014 é feriado: usa o 1º pregão
    series[key] = arr;
  }

  const out = {
    sobre:
      "Cotações diárias de fechamento usadas pela Calculadora DCA da Area Bitcoin. Fins de semana e feriados repetem o último fechamento. Nenhum valor é estimado ou inventado.",
    atualizadoEm: new Date().toISOString(),
    datas: { inicio: START, fim: end, n },
    status,
    series,
  };

  // Só regrava se algo mudou além do carimbo de horário.
  const strip = (j) => JSON.stringify({ ...j, atualizadoEm: null, status: Object.fromEntries(Object.entries(j.status || {}).map(([k, s]) => [k, { ...s, verificadoEm: null, falhouEm: null }])) });
  if (prevJson && strip(prevJson) === strip(out)) {
    console.log("Sem cotações novas.");
  } else {
    await fs.mkdir("data", { recursive: true });
    await fs.writeFile(OUT, JSON.stringify(out));
    console.log(`Gravado ${OUT}: ${n} dias (${START} → ${end}), ${failures} fonte(s) com falha.`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
