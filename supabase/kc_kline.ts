// Deep Bot XF-01: KuCoin vadeli GÜNLÜK mum indirici (2020-11-01 → 2024-12-31). Yalnız saklanır; DEV ön kaydı dışında OKUNMAZ.
// GET ?k=<okuma>&is=kos → deepbot.kc_kline_is kuyruğunu ~135 sn işler (199 günlük pencereler, 429'da bekler).
import postgres from 'npm:postgres@3.4.5';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const esit = (a: string, b: string) => a.length === b.length && [...a].every((c, i) => c === b[i]);
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
const uyu = (ms: number) => new Promise((r) => setTimeout(r, ms));
const SON = 1735689600000; // 2025-01-01
const PEN = 199 * 86_400_000; // KuCoin tek istekte en fazla 200 mum döndürür (01.12 doğrulandı)
async function adim(x: { kc_sembol: string; imlec: string }) {
  const bas = Number(x.imlec), bit = Math.min(bas + PEN, SON);
  const r = await fetch(`https://api-futures.kucoin.com/api/v1/kline/query?symbol=${x.kc_sembol}&granularity=1440&from=${bas}&to=${bit}`);
  if (r.status === 429) return { bekle: Math.min(Math.max(Number(r.headers.get('gw-ratelimit-reset') ?? '1000'), 1000), 10_000) };
  const govde = await r.text();
  let L: any[] = [];
  try { const j = JSON.parse(govde); L = Array.isArray(j.data) ? j.data : []; if (r.status !== 200 || String(j.code) !== '200000') throw new Error('kod ' + j.code); }
  catch (e) { await sql`update deepbot.kc_kline_is set durum = ${'hata ' + r.status + ' ' + String(e).slice(0, 60)} where kc_sembol = ${x.kc_sembol}`; return {}; }
  const satir = L.map((k) => ({ kc_sembol: x.kc_sembol, t_ms: Number(k[0]), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]) }))
    .filter((d) => Number.isFinite(d.t_ms) && d.t_ms >= bas && d.t_ms < SON && [d.o, d.h, d.l, d.c].every(Number.isFinite));
  if (satir.length) await sql`insert into deepbot.kc_kline ${sql(satir, 'kc_sembol', 't_ms', 'o', 'h', 'l', 'c')} on conflict do nothing`;
  await sql`update deepbot.kc_kline_is set imlec = ${bit}, n = n + ${satir.length}, durum = ${bit >= SON ? 'bitti' : null} where kc_sembol = ${x.kc_sembol}`;
  return {};
}
async function kos() {
  const t0 = Date.now();
  while (Date.now() - t0 < 135_000) {
    const L = await sql`select kc_sembol, imlec from deepbot.kc_kline_is where durum is null order by kc_sembol limit 4`;
    if (!L.length) break;
    const R = await Promise.all(L.map((x: any) => adim(x).catch(async (e) => { await sql`update deepbot.kc_kline_is set durum = ${'hata ' + String(e).slice(0, 80)} where kc_sembol = ${x.kc_sembol}`; return {}; })));
    const b = Math.max(0, ...R.map((r: any) => r.bekle ?? 0));
    await uyu(b || 300);
  }
}
Deno.serve(async (req) => {
  const u = new URL(req.url);
  const [r] = await sql`select v from deepbot.ayar where k = 'okuma'`;
  if (!esit(u.searchParams.get('k') ?? '', r?.v ?? '')) return new Response('yetkisiz', { status: 401 });
  if (u.searchParams.get('is') === 'kos') EdgeRuntime.waitUntil(kos().catch((e) => console.error('kckline', e)));
  return new Response('kabul', { status: 202 });
});
