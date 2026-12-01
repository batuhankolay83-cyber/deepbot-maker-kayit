// Deep Bot E0-XF: KuCoin tarihsel fonlama SERİSİ indirici (2020-11-01 → 2024-12-31). Değerler yalnız saklanır; E0'da OKUNMAZ (ON-KAYIT-E0XF).
// GET ?k=<okuma>&is=kos  → deepbot.kc_fon_is kuyruğunu ~140 sn işler (geriye doğru sayfalama, sayfa başı ≤ 100 kayıt, 429'da bekler).
import postgres from 'npm:postgres@3.4.5';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const esit = (a: string, b: string) => a.length === b.length && [...a].every((c, i) => c === b[i]);
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };
const uyu = (ms: number) => new Promise((r) => setTimeout(r, ms));
const BAS = 1604188800000; // 2020-11-01 (EWMA ısınması için DEV'den 2 ay önce)
async function sayfa(x: { kc_sembol: string; to_ms: string }) {
  const r = await fetch(`https://api-futures.kucoin.com/api/v1/contract/funding-rates?symbol=${x.kc_sembol}&from=${BAS}&to=${x.to_ms}`);
  if (r.status === 429) return { bekle: Math.min(Math.max(Number(r.headers.get('gw-ratelimit-reset') ?? '1000'), 1000), 10_000) };
  const govde = await r.text();
  let L: any[] = [];
  try { const j = JSON.parse(govde); L = Array.isArray(j.data) ? j.data : []; if (r.status !== 200 || String(j.code) !== '200000') throw new Error('kod ' + j.code); }
  catch (e) { await sql`update deepbot.kc_fon_is set durum = ${'hata ' + r.status + ' ' + String(e).slice(0, 60)}, an = now() where kc_sembol = ${x.kc_sembol}`; return {}; }
  const satir = L.map((d) => ({ kc_sembol: x.kc_sembol, t_ms: Number(d.timepoint), oran: Number(d.fundingRate) })).filter((d) => Number.isFinite(d.t_ms) && Number.isFinite(d.oran));
  if (satir.length) await sql`insert into deepbot.kc_fon ${sql(satir, 'kc_sembol', 't_ms', 'oran')} on conflict do nothing`;
  const enk = satir.length ? Math.min(...satir.map((d) => d.t_ms)) : BAS;
  const bitti = satir.length < 100 || enk <= BAS;
  await sql`update deepbot.kc_fon_is set to_ms = ${enk - 1}, sayfa = sayfa + 1, n = n + ${satir.length}, durum = ${bitti ? 'bitti' : null}, an = now() where kc_sembol = ${x.kc_sembol}`;
  return {};
}
async function kos() {
  const bas = Date.now();
  while (Date.now() - bas < 135_000) {
    const L = await sql`select kc_sembol, to_ms from deepbot.kc_fon_is where durum is null order by kc_sembol limit 4`;
    if (!L.length) break;
    const R = await Promise.all(L.map((x: any) => sayfa(x).catch(async (e) => { await sql`update deepbot.kc_fon_is set durum = ${'hata ' + String(e).slice(0, 80)} where kc_sembol = ${x.kc_sembol}`; return {}; })));
    const b = Math.max(0, ...R.map((r: any) => r.bekle ?? 0));
    await uyu(b || 300);
  }
}
Deno.serve(async (req) => {
  const u = new URL(req.url);
  const [r] = await sql`select v from deepbot.ayar where k = 'okuma'`;
  if (!esit(u.searchParams.get('k') ?? '', r?.v ?? '')) return new Response('yetkisiz', { status: 401 });
  if (u.searchParams.get('is') === 'kos') EdgeRuntime.waitUntil(kos().catch((e) => console.error('kcfon', e)));
  return new Response('kabul', { status: 202 });
});
