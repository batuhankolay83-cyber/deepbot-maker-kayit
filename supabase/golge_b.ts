// Deep Bot E0-M B planı — KuCoin vadeli herkese açık REST yoklamasıyla gölge maker kaydı. GERÇEK EMİR YOK, hesap yok, anahtar yok.
// Ön kayıt: sinyal-bot docs/beyin/ON-KAYIT-E0M.md + ek ON-KAYIT-E0M-B.md. golge.py'nin birebir TypeScript karşılığı (dolum modelleri aynı).
// Her çağrı ~50 sn çalışır (dakikada bir zamanlayıcı). Durum deepbot.mk_* tablolarında.
import postgres from 'npm:postgres@3.4.5';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2 });
const esit = (a: string, b: string) => a.length === b.length && [...a].every((c, i) => c === b[i]);
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
const API = 'https://api-futures.kucoin.com';
const TUM = ['XBTUSDTM', 'ETHUSDTM', 'SOLUSDTM', 'XRPUSDTM', 'DOGEUSDTM', 'AVAXUSDTM', 'LINKUSDTM', 'LTCUSDTM', 'DOTUSDTM', 'NEARUSDTM', 'APTUSDTM', 'ARBUSDTM'];
const MAKER = 2, TAKER = 6, BOYUT = [1000, 5000], TS = [1, 5, 15], MARKOUT = [1, 5, 15, 60], MODELLER = ['gecis', 'kotu', 'orta', 'iyi'];
const CALISMA_MS = 50_000, ARALIK_MS = 3_000;
type Sev = [number, number][]; type Defter = { bids: Sev; asks: Sev; ts: number };
type D = { id: string; sembol: string; katman: number; yon: 'buy' | 'sell'; V: number; t0: number; mid0: number; spread_bps: number; P0: number; Q0: number;
  L_onceki: number; Q: Record<string, number>; dolum: Record<string, number | null>; taker0_bps: number | null; taker_T: Record<string, number | null>;
  mid_sonra: Record<string, number>; bosluk: boolean; seviye_islem: number };

async function getJ(yol: string) {
  const r = await fetch(API + yol, { headers: { 'User-Agent': 'deepbot-maker-kayit-b' } });
  if (!r.ok) throw new Error(`http ${r.status} ${yol}`);
  const j = await r.json(); if (j.code !== '200000') throw new Error(`kod ${j.code} ${yol}`); return j.data;
}
function yuru(sev: Sev, V: number): number | null {
  let kalan = V, deger = 0, adet = 0;
  for (const [p, q] of sev) { const al = Math.min(kalan, q); deger += al; adet += al / p; kalan -= al; if (kalan <= 1e-9) return deger / adet; }
  return null;
}
const bps = (x: D, f: number) => (f / x.mid0 - 1) * 1e4 * (x.yon === 'buy' ? 1 : -1);
function yeniDeneme(s: string, katman: number, yon: 'buy' | 'sell', V: number, t0: number, d: Defter): D {
  const mid0 = (d.bids[0][0] + d.asks[0][0]) / 2;
  const P0 = yon === 'buy' ? d.bids[0][0] : d.asks[0][0], Q0 = yon === 'buy' ? d.bids[0][1] : d.asks[0][1];
  const x: D = { id: `${s}-${yon}-${V}-${t0}`, sembol: s, katman, yon, V, t0, mid0, spread_bps: (d.asks[0][0] - d.bids[0][0]) / mid0 * 1e4, P0, Q0, L_onceki: Q0,
    Q: { kotu: Q0, orta: Q0, iyi: Q0 }, dolum: { gecis: null, kotu: null, orta: null, iyi: null }, taker0_bps: null, taker_T: {}, mid_sonra: {}, bosluk: false, seviye_islem: 0 };
  const w = yuru(yon === 'buy' ? d.asks : d.bids, V); x.taker0_bps = w === null ? null : bps(x, w) + TAKER; return x;
}
function islem(x: D, ts: number, fiyat: number, usdt: number, takerYon: string) {
  if (ts < x.t0 || MODELLER.every((m) => x.dolum[m] !== null)) return;
  const karsi = x.yon === 'buy' ? takerYon === 'sell' : takerYon === 'buy'; if (!karsi) return;
  const iyi = x.yon === 'buy' ? fiyat < x.P0 : fiyat > x.P0;
  if (iyi) { for (const m of MODELLER) if (x.dolum[m] === null) x.dolum[m] = ts; return; }
  if (fiyat === x.P0) {
    x.seviye_islem += usdt;
    for (const m of ['kotu', 'orta', 'iyi']) { x.Q[m] -= usdt; if (x.dolum[m] === null && x.Q[m] <= -x.V) x.dolum[m] = ts; }
  }
}
function defterGuncelle(x: D, ts: number, d: Defter) {
  const taraf = x.yon === 'buy' ? d.bids : d.asks; const L = taraf.find(([p]) => p === x.P0)?.[1];
  if (L !== undefined) {
    const azalis = x.L_onceki - L - x.seviye_islem;
    if (azalis > 0) for (const [m, pay] of [['orta', null], ['iyi', 1]] as [string, number | null][]) {
      if (x.Q[m] > 0) { const oran = pay ?? Math.min(1, x.Q[m] / Math.max(x.L_onceki, 1e-9)); x.Q[m] = Math.max(0, x.Q[m] - azalis * oran);
        if (x.dolum[m] === null && x.Q[m] <= -x.V) x.dolum[m] = ts; }
    }
    x.L_onceki = L;
  }
  x.seviye_islem = 0;
}
function maliyet(x: D, T: number, m: string) {
  const d = x.dolum[m]; if (d !== null && d - x.t0 <= T * 60_000) return bps(x, x.P0) + MAKER; return x.taker_T[String(T)] ?? null;
}
function kayit(x: D) {
  const r = (v: number | null) => v === null ? null : Math.round(v * 1000) / 1000;
  const mal: Record<string, number | null> = {}; for (const m of MODELLER) for (const T of TS) mal[`${m}_T${T}`] = r(maliyet(x, T, m));
  return { sembol: x.sembol, katman: x.katman, yon: x.yon, V: x.V, t0: x.t0, mid0: x.mid0, spread_bps: r(x.spread_bps), P0: x.P0, Q0_usdt: Math.round(x.Q0 * 10) / 10,
    taker0_bps: r(x.taker0_bps), dolum_ms: Object.fromEntries(MODELLER.map((m) => [m, x.dolum[m] === null ? null : x.dolum[m]! - x.t0])), maliyet_bps: mal,
    mid_sonra: x.mid_sonra, bosluk: x.bosluk };
}

async function hazirla() {
  await sql`create table if not exists deepbot.mk_ayar (k text primary key, v jsonb)`;
  await sql`create table if not exists deepbot.mk_aktif (id text primary key, sembol text, durum jsonb)`;
  await sql`create table if not exists deepbot.mk_sonuc (id text primary key, sembol text, t0 bigint, kayit jsonb, an timestamptz default now())`;
  await sql`create table if not exists deepbot.mk_iz (sembol text primary key, son_seq bigint, an timestamptz default now())`;
  await sql`create table if not exists deepbot.mk_olay (an timestamptz default now(), tur text, ayrinti text)`;
}
async function ayar() {
  const [a] = await sql`select v from deepbot.mk_ayar where k = 'evren'`;
  if (a) return a.v as { semboller: string[]; katman: Record<string, number>; carpan: Record<string, number>; bitis: number | null };
  const k = (await getJ('/api/v1/contracts/active')) as any[];
  const carpan: Record<string, number> = {}, ciro: Record<string, number> = {};
  for (const c of k) if (TUM.includes(c.symbol)) { carpan[c.symbol] = Number(c.multiplier); ciro[c.symbol] = Number(c.turnoverOf24h ?? 0); }
  const sira = Object.keys(carpan).sort((p, q) => ciro[q] - ciro[p]); const katman: Record<string, number> = {};
  sira.forEach((s, i) => { katman[s] = 1 + Math.floor(i * 3 / sira.length); });
  const v = { semboller: sira.filter((s) => katman[s] >= 2), katman, carpan, bitis: null, ciro };
  await sql`insert into deepbot.mk_ayar values ('evren', ${sql.json(v as never)}) on conflict do nothing`;
  return v;
}

async function calis() {
  await hazirla(); const bas = Date.now();
  const kilit = await sql`insert into deepbot.mk_ayar values ('kilit', to_jsonb(${bas}::bigint)) on conflict (k) do update set v = excluded.v
    where (deepbot.mk_ayar.v)::text::bigint < ${bas - 65_000} returning k`;
  if (!kilit.length) return;
  try { await calis2(bas); } finally { await sql`update deepbot.mk_ayar set v = to_jsonb(0) where k = 'kilit' and (v)::text::bigint = ${bas}`; }
}
async function calis2(bas: number) {
  const A = await ayar();
  if (A.bitis !== null && bas > A.bitis) return;
  const aktif: D[] = (await sql`select durum from deepbot.mk_aktif`).map((r: any) => r.durum as D);
  const seq = new Map<string, number>((await sql`select sembol, son_seq from deepbot.mk_iz`).map((r: any) => [r.sembol, Number(r.son_seq)]));
  const defter: Record<string, Defter> = {}; const usdt = (s: string, p: number, q: number) => q * A.carpan[s] * p;
  let acildi = false;
  const g0 = new Date(bas); const yarim = g0.getUTCMinutes() % 30 === 0 && !([0, 8, 16].includes(g0.getUTCHours()) && g0.getUTCMinutes() === 0);
  while (Date.now() - bas < CALISMA_MS) {
    const tur = Date.now();
    await Promise.all(A.semboller.map(async (s) => {
      try {
        const [tr, dp] = await Promise.all([getJ(`/api/v1/trade/history?symbol=${s}`), getJ(`/api/v1/level2/depth20?symbol=${s}`)]);
        const L = (tr as any[]).map((t) => ({ seq: Number(t.sequence), ts: Math.floor(Number(t.ts) / 1e6), p: Number(t.price), q: Number(t.size), yon: String(t.side) }))
          .sort((a, b) => a.seq - b.seq);
        const onceki = seq.get(s);
        if (onceki !== undefined && L.length && L[0].seq > onceki) { for (const x of aktif) if (x.sembol === s) x.bosluk = true;
          await sql`insert into deepbot.mk_olay (tur, ayrinti) values ('bosluk', ${`${s} ${onceki}->${L[0].seq}`})`; }
        for (const t of L) if (onceki === undefined || t.seq > onceki) for (const x of aktif) if (x.sembol === s) islem(x, t.ts, t.p, usdt(s, t.p, t.q), t.yon);
        if (L.length) seq.set(s, Math.max(onceki ?? 0, L[L.length - 1].seq));
        const d: Defter = { bids: (dp.bids as any[]).map(([p, q]) => [Number(p), usdt(s, Number(p), Number(q))]),
          asks: (dp.asks as any[]).map(([p, q]) => [Number(p), usdt(s, Number(p), Number(q))]), ts: Date.now() };
        if (d.bids.length && d.asks.length) { defter[s] = d; for (const x of aktif) if (x.sembol === s) defterGuncelle(x, d.ts, d); }
      } catch (e) {
        for (const x of aktif) if (x.sembol === s) x.bosluk = true;
        await sql`insert into deepbot.mk_olay (tur, ayrinti) values ('hata', ${`${s} ${String(e).slice(0, 150)}`})`;
      }
    }));
    const ms = Date.now();
    if (yarim && !acildi && A.semboller.every((s) => defter[s])) {
      acildi = true;
      if (A.bitis === null) { A.bitis = ms + 14 * 86_400_000; await sql`update deepbot.mk_ayar set v = ${sql.json(A as never)} where k = 'evren'`; }
      if (ms < A.bitis - 3_700_000) for (const s of A.semboller) for (const yon of ['buy', 'sell'] as const) for (const V of BOYUT) aktif.push(yeniDeneme(s, A.katman[s], yon, V, ms, defter[s]));
    }
    for (const x of aktif) {
      const d = defter[x.sembol]; if (!d) continue; const g = (ms - x.t0) / 60_000;
      for (const T of TS) if (g >= T && !(String(T) in x.taker_T)) { const w = yuru(x.yon === 'buy' ? d.asks : d.bids, x.V); x.taker_T[String(T)] = w === null ? null : bps(x, w) + TAKER; }
      for (const M of MARKOUT) if (g >= M && !(String(M) in x.mid_sonra)) x.mid_sonra[String(M)] = (d.bids[0][0] + d.asks[0][0]) / 2;
    }
    const bekle = ARALIK_MS - (Date.now() - tur); if (bekle > 0) await new Promise((r) => setTimeout(r, bekle));
  }
  const ms = Date.now(); const biten = aktif.filter((x) => (ms - x.t0) / 60_000 >= 60); const kalan = aktif.filter((x) => (ms - x.t0) / 60_000 < 60);
  await sql.begin(async (t: any) => {
    await t`delete from deepbot.mk_aktif`;
    if (kalan.length) await t`insert into deepbot.mk_aktif ${t(kalan.map((x) => ({ id: x.id, sembol: x.sembol, durum: t.json(x) })), 'id', 'sembol', 'durum')}`;
    if (biten.length) await t`insert into deepbot.mk_sonuc ${t(biten.map((x) => ({ id: x.id, sembol: x.sembol, t0: x.t0, kayit: t.json(kayit(x)) })), 'id', 'sembol', 't0', 'kayit')} on conflict do nothing`;
    for (const [s, q] of seq) await t`insert into deepbot.mk_iz values (${s}, ${q}, now()) on conflict (sembol) do update set son_seq = excluded.son_seq, an = now()`;
  });
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const [r] = await sql`select v from deepbot.ayar where k = 'okuma'`;
  if (!esit(u.searchParams.get('k') ?? '', r?.v ?? '')) return new Response('yetkisiz', { status: 401 });
  if (u.searchParams.get('is') === 'yokla') {
    const [tr, dp] = await Promise.all([getJ('/api/v1/trade/history?symbol=DOTUSDTM'), getJ('/api/v1/level2/depth20?symbol=DOTUSDTM')]);
    return new Response(JSON.stringify({ islem_n: (tr as any[]).length, islem0: (tr as any[])[0], islem_son: (tr as any[]).at(-1), bid0: dp.bids?.[0], ask0: dp.asks?.[0], dts: dp.ts }));
  }
  if (u.searchParams.get('is') === 'kos') EdgeRuntime.waitUntil(calis().catch(async (e) => { console.error('mk', e); await sql`insert into deepbot.mk_olay (tur, ayrinti) values ('cokme', ${String(e).slice(0, 300)})`.catch(() => {}); }));
  return new Response('kabul', { status: 202 });
});
