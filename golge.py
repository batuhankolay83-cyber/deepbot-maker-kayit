"""Gölge maker emri muhasebesi (bağımsız, test edilebilir). Gerçek emir YOK.
Bir deneme: t0'da en iyi alış (buy) / satış (sell) fiyatına V USDT'lik sanal post-only emir. Kuyruk önü Q0 = o seviyedeki görünür miktar (USDT).
Dolum modelleri:
  gecis  (trade-through): bizim fiyattan DAHA iyi bir işlem gerçekleşirse dolu.
  kotu   (kötümser, BAĞLAYICI): kuyruk yalnız bizim fiyatta gerçekleşen karşı işlemlerle ilerler; Q0 + V tükenince dolu (ya da geçiş).
  orta   (orantılı): seviye azalışının işlem dışı kısmı (iptal) Q/L oranında kuyruğu kısaltır.
  iyi    (iyimser): işlem dışı azalışın tamamı önümüzden düşer.
Zaman aşımı T dk içinde dolmazsa o anda taker'a dönülür (defter yürüyüşü). Maliyet bps, t0 orta fiyatına göre, + ücret (maker 2, taker 6 bps)."""
from __future__ import annotations

MAKER_BPS, TAKER_BPS = 2.0, 6.0
MODELLER = ("gecis", "kotu", "orta", "iyi")


def yuru(seviyeler, V):
    """seviyeler: [(fiyat, usdt_miktar)] en iyiden kötüye. V USDT'lik taker emrin ortalama fiyatı; derinlik yetmezse None."""
    kalan, deger, adet = V, 0.0, 0.0
    for p, q in seviyeler:
        al = min(kalan, q)
        deger += al; adet += al / p; kalan -= al
        if kalan <= 1e-9:
            return deger / adet
    return None


class Deneme:
    def __init__(self, sembol, yon, V, t0, defter, katman=None):
        self.sembol, self.yon, self.V, self.t0, self.katman = sembol, yon, V, t0, katman
        bids, asks = defter["bids"], defter["asks"]
        self.mid0 = (bids[0][0] + asks[0][0]) / 2
        self.spread_bps = (asks[0][0] - bids[0][0]) / self.mid0 * 1e4
        self.P0 = bids[0][0] if yon == "buy" else asks[0][0]
        self.Q0 = bids[0][1] if yon == "buy" else asks[0][1]
        self.L_onceki = self.Q0
        self.Q = {m: self.Q0 for m in ("kotu", "orta", "iyi")}
        self.dolum = {m: None for m in MODELLER}           # dolum zamanı (ms)
        w = yuru(asks if yon == "buy" else bids, V)
        self.taker0_bps = None if w is None else self._bps(w) + TAKER_BPS
        self.taker_T = {}                                   # T → taker yürüyüş maliyeti (o an)
        self.mid_sonra = {}
        self.bosluk = False
        self._islem_seviyede = 0.0

    def _bps(self, fiyat):
        return (fiyat / self.mid0 - 1) * 1e4 * (1 if self.yon == "buy" else -1)

    def islem(self, ts, fiyat, usdt, taker_yon):
        """taker_yon: işlemi başlatan taraf. Alış emrimiz satış taker'larıyla (taker_yon == 'sell') dolar."""
        if self._dolu_hepsi():
            return
        karsi = (taker_yon == "sell") if self.yon == "buy" else (taker_yon == "buy")
        if not karsi:
            return
        daha_iyi = fiyat < self.P0 if self.yon == "buy" else fiyat > self.P0
        if daha_iyi:
            for m in MODELLER:
                if self.dolum[m] is None:
                    self.dolum[m] = ts
            return
        if fiyat == self.P0:
            self._islem_seviyede += usdt
            for m in ("kotu", "orta", "iyi"):
                self.Q[m] -= usdt
                if self.dolum[m] is None and self.Q[m] <= -self.V:
                    self.dolum[m] = ts

    def defter(self, ts, defter):
        """Seviyemizdeki görünür miktar değişimi: işlemle açıklanmayan azalış = iptal."""
        taraf = defter["bids"] if self.yon == "buy" else defter["asks"]
        L = next((q for p, q in taraf if p == self.P0), None)
        if L is not None:
            azalis = self.L_onceki - L - self._islem_seviyede
            if azalis > 0:
                for m, pay in (("orta", None), ("iyi", 1.0)):
                    if self.Q[m] > 0:
                        oran = pay if pay is not None else min(1.0, self.Q[m] / max(self.L_onceki, 1e-9))
                        self.Q[m] = max(0.0, self.Q[m] - azalis * oran)
                        if self.dolum[m] is None and self.Q[m] <= -self.V:
                            self.dolum[m] = ts
            self.L_onceki = L
        self._islem_seviyede = 0.0

    def zaman_asimi(self, T, defter):
        w = yuru(defter["asks"] if self.yon == "buy" else defter["bids"], self.V)
        self.taker_T[T] = None if w is None else self._bps(w) + TAKER_BPS

    def maliyet(self, T, model):
        d = self.dolum[model]
        if d is not None and d - self.t0 <= T * 60_000:
            return self._bps(self.P0) + MAKER_BPS
        return self.taker_T.get(T)

    def _dolu_hepsi(self):
        return all(v is not None for v in self.dolum.values())

    def kayit(self):
        return dict(sembol=self.sembol, katman=self.katman, yon=self.yon, V=self.V, t0=self.t0, mid0=self.mid0, spread_bps=round(self.spread_bps, 3),
                    P0=self.P0, Q0_usdt=round(self.Q0, 1), taker0_bps=None if self.taker0_bps is None else round(self.taker0_bps, 3),
                    dolum_ms={m: (None if v is None else v - self.t0) for m, v in self.dolum.items()},
                    maliyet_bps={f"{m}_T{T}": (None if self.maliyet(T, m) is None else round(self.maliyet(T, m), 3)) for m in MODELLER for T in (1, 5, 15)},
                    mid_sonra=self.mid_sonra, bosluk=self.bosluk)
