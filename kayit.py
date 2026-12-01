"""Deep Bot E0-M — KuCoin vadeli herkese açık WebSocket ile gölge maker kaydı. GERÇEK EMİR YOK, hesap yok, anahtar yok.
Ön kayıt: sinyal-bot docs/beyin/ON-KAYIT-E0M.md. Her 30 dakikada (fonlama dakikaları 00/08/16:00 hariç) her kontratta alış+satış, V ∈ {1000, 5000} USDT
sanal post-only emir; 15 dk izlenir; orta fiyat +1/+5/+15/+60 dk kaydedilir. Çıktı: veri/<başlangıç>.jsonl (deneme başına bir satır) + bosluk kaydı."""
import argparse, asyncio, json, random, time, urllib.request
from pathlib import Path
import websockets
import golge as G

API = "https://api-futures.kucoin.com"
SEMBOLLER = ["XBTUSDTM", "ETHUSDTM", "SOLUSDTM", "XRPUSDTM", "DOGEUSDTM", "AVAXUSDTM", "LINKUSDTM", "LTCUSDTM", "DOTUSDTM", "NEARUSDTM", "APTUSDTM", "ARBUSDTM"]
BOYUT = (1000, 5000); TS = (1, 5, 15); MARKOUT = (1, 5, 15, 60)


def http(yol, veri=None):
    req = urllib.request.Request(API + yol, data=(b"" if veri is not None else None), method="POST" if veri is not None else "GET",
                                 headers={"User-Agent": "deepbot-maker-kayit"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())


class Kayit:
    def __init__(self, sure_s, cikti):
        self.bitis = time.time() + sure_s; self.son_deneme = self.bitis - 3700
        self.cikti = cikti; self.defter = {}; self.carpan = {}; self.aktif = []; self.bitti = []
        self.bosluk = []; self.bagli = False; self.son_mesaj = time.time()
        k = http("/api/v1/contracts/active")["data"]
        self.ciro = {}
        for c in k:
            if c["symbol"] in SEMBOLLER:
                self.carpan[c["symbol"]] = float(c["multiplier"]); self.ciro[c["symbol"]] = float(c.get("turnoverOf24h") or 0)
        sira = sorted(self.carpan, key=lambda s: -self.ciro[s])
        self.katman = {s: 1 + i * 3 // len(sira) for i, s in enumerate(sira)}

    def usdt(self, s, fiyat, lot):
        return float(lot) * self.carpan[s] * float(fiyat)

    def defter_isle(self, s, d, ts):
        bids = [(float(p), self.usdt(s, p, q)) for p, q in d["bids"]]; asks = [(float(p), self.usdt(s, p, q)) for p, q in d["asks"]]
        if not bids or not asks:
            return
        self.defter[s] = {"bids": bids, "asks": asks, "ts": ts}
        for x in self.aktif:
            if x.sembol == s:
                x.defter(ts, self.defter[s])

    def islem_isle(self, s, d):
        ts = int(d.get("ts", 0)) // 1_000_000 if int(d.get("ts", 0)) > 1e14 else int(d.get("ts", 0))
        for x in self.aktif:
            if x.sembol == s:
                x.islem(ts, float(d["price"]), self.usdt(s, d["price"], d["size"]), d["side"])

    async def zamanlayici(self):
        son_tik = None
        while time.time() < self.bitis:
            await asyncio.sleep(1); now = time.time(); ms = int(now * 1000)
            tik = int(now // 1800)
            gm = time.gmtime(now)
            if son_tik != tik and now < self.son_deneme and self.bagli and not (gm.tm_hour in (0, 8, 16) and gm.tm_min < 2):
                son_tik = tik
                for s in SEMBOLLER:
                    if s in self.defter and ms - self.defter[s]["ts"] < 5000:
                        for yon in ("buy", "sell"):
                            for V in BOYUT:
                                x = G.Deneme(s, yon, V, ms, self.defter[s], self.katman.get(s)); x.ac = ms; self.aktif.append(x)
            for x in list(self.aktif):
                g = (ms - x.ac) / 60_000
                for T in TS:
                    if g >= T and T not in x.taker_T and x.sembol in self.defter:
                        x.zaman_asimi(T, self.defter[x.sembol])
                for M in MARKOUT:
                    if g >= M and str(M) not in x.mid_sonra and x.sembol in self.defter:
                        b = self.defter[x.sembol]; x.mid_sonra[str(M)] = (b["bids"][0][0] + b["asks"][0][0]) / 2
                if not self.bagli:
                    x.bosluk = True
                if g >= 60:
                    self.aktif.remove(x); self.bitti.append(x.kayit())
            if len(self.bitti) >= 50:
                self.yaz()
        self.yaz()

    def yaz(self):
        with open(self.cikti, "a") as f:
            for r in self.bitti:
                f.write(json.dumps(r) + "\n")
        self.bitti = []

    async def akis(self):
        while time.time() < self.bitis:
            try:
                b = http("/api/v1/bullet-public", veri={})["data"]; srv = b["instanceServers"][0]
                url = f"{srv['endpoint']}?token={b['token']}&connectId={random.randint(1, 10**9)}"
                async with websockets.connect(url, max_size=2**22, ping_interval=None) as ws:
                    await ws.recv()
                    for s in SEMBOLLER:
                        for konu in (f"/contractMarket/level2Depth5:{s}", f"/contractMarket/execution:{s}"):
                            await ws.send(json.dumps({"id": random.randint(1, 10**9), "type": "subscribe", "topic": konu, "response": True}))
                    self.bagli = True
                    pi = srv.get("pingInterval", 18000) / 2000; son_ping = time.time()
                    while time.time() < self.bitis:
                        if time.time() - son_ping > pi:
                            await ws.send(json.dumps({"id": str(random.randint(1, 10**9)), "type": "ping"})); son_ping = time.time()
                        try:
                            m = json.loads(await asyncio.wait_for(ws.recv(), timeout=5))
                        except asyncio.TimeoutError:
                            continue
                        if m.get("type") != "message":
                            continue
                        konu = m.get("topic", ""); s = konu.split(":")[-1]; d = m.get("data", {})
                        if "level2Depth5" in konu:
                            self.defter_isle(s, d, int(d.get("ts") or time.time() * 1000))
                        elif "execution" in konu:
                            self.islem_isle(s, d)
            except Exception as e:
                self.bagli = False; self.bosluk.append({"an": int(time.time() * 1000), "hata": repr(e)[:200]})
                for x in self.aktif:
                    x.bosluk = True
                await asyncio.sleep(3)

    async def calis(self):
        await asyncio.gather(self.akis(), self.zamanlayici())


if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("--sure", type=int, default=20700); a.add_argument("--cikti", default=None)
    o = a.parse_args(); Path("veri").mkdir(exist_ok=True)
    ad = o.cikti or f"veri/{time.strftime('%Y%m%dT%H%M', time.gmtime())}.jsonl"
    k = Kayit(o.sure, ad)
    Path(ad.replace(".jsonl", "_meta.json")).write_text(json.dumps({"baslangic": int(time.time() * 1000), "katman": k.katman, "ciro24s": k.ciro,
                                                                     "carpan": k.carpan, "sure_s": o.sure}, indent=1))
    asyncio.run(k.calis())
    Path(ad.replace(".jsonl", "_bosluk.json")).write_text(json.dumps(k.bosluk, indent=1))
