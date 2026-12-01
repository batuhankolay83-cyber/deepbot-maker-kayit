// Deep Bot OI verisi: Binance Vision USD-M günlük "metrics" (5 dk OI + taker oranı) → saatlik özet. FİYAT YOK. Herkese açık veri, anahtar yok.
// Satır erişilebilirliği: create_time + 5 dk (AGENTS.md §4). Saat kovası = create_time'ın saati; saatin SON OI'si ve ortalama taker oranı saklanır.
// GET ?k=<okuma>&is=kos  → deepbot.oi_is kuyruğundan iş alır (çakışmasız), ~45 sn çalışır.
import postgres from 'npm:postgres@3.4.5';
import { unzipSync, strFromU8 } from 'npm:fflate@0.8.2';
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 });
const esit = (a: string, b: string) => a.length === b.length && [...a].every((c, i) => c === b[i]);
declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

async function bir(sembol: string, gun: string) {
  const url = `https://data.binance.vision/data/futures/um/daily/metrics/${sembol}/${sembol}-metrics-${gun}.zip`;
  const r = await fetch(url);
  if (r.status === 404) { await r.body?.cancel(); return { durum: 'yok', n: 0 }; }
  if (!r.ok) { await r.body?.cancel(); throw new Error(`http ${r.status}`); }
  const dosyalar = unzipSync(new Uint8Array(await r.arrayBuffer()));
  const metin = strFromU8(Object.values(dosyalar)[0]);
  const kova = new Map<string, { t: string; oi: number; deger: number; tsum: number; tn: number; n: number }>();
  for (const satir of metin.split('\n')) {
    const p = satir.split(',');
    if (p.length < 8 || !/^\d{4}-\d{2}-\d{2}/.test(p[0])) continue;
    const saat = p[0].slice(0, 13) + ':00:00+00';
    const oi = Number(p[2]), deger = Number(p[3]), tor = Number(p[7]);
    const k = kova.get(saat);
    if (!k) kova.set(saat, { t: p[0], oi, deger, tsum: Number.isFinite(tor) ? tor : 0, tn: Number.isFinite(tor) ? 1 : 0, n: 1 });
    else { if (p[0] >= k.t) { k.t = p[0]; k.oi = oi; k.deger = deger; } if (Number.isFinite(tor)) { k.tsum += tor; k.tn++; } k.n++; }
  }
  const satirlar = [...kova.entries()].map(([saat, k]) => ({ sembol, saat, oi: Number.isFinite(k.oi) ? k.oi : null, oi_deger: Number.isFinite(k.deger) ? k.deger : null,
    taker_oran: k.tn ? k.tsum / k.tn : null, n: k.n }));
  if (satirlar.length) await sql`insert into deepbot.oi_saat ${sql(satirlar, 'sembol', 'saat', 'oi', 'oi_deger', 'taker_oran', 'n')} on conflict (sembol, saat) do nothing`;
  return { durum: 'tamam', n: satirlar.length };
}

async function kos() {
  const bas = Date.now();
  while (Date.now() - bas < 45_000) {
    const L = await sql`update deepbot.oi_is set durum = 'alindi', an = now() where id in (
      select id from deepbot.oi_is where durum is null or (durum = 'alindi' and an < now() - interval '10 minutes') order by id limit 12 for update skip locked)
      returning id, sembol, gun::text gun`;
    if (!L.length) break;
    await Promise.all(L.map(async (x: any) => {
      try { const o = await bir(x.sembol, x.gun); await sql`update deepbot.oi_is set durum = ${o.durum}, n = ${o.n}, an = now() where id = ${x.id}`; }
      catch (e) { await sql`update deepbot.oi_is set durum = ${'hata ' + String(e).slice(0, 60)}, an = now() where id = ${x.id}`; }
    }));
  }
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const [r] = await sql`select v from deepbot.ayar where k = 'okuma'`;
  if (!esit(u.searchParams.get('k') ?? '', r?.v ?? '')) return new Response('yetkisiz', { status: 401 });
  if (u.searchParams.get('is') === 'kos') EdgeRuntime.waitUntil(kos().catch((e) => console.error('oi', e)));
  return new Response('kabul', { status: 202 });
});
