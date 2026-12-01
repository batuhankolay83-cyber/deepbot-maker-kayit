import sys, os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import golge as G
d0 = {"bids": [(100.0, 2000.0), (99.9, 5000.0)], "asks": [(100.1, 1500.0), (100.2, 8000.0)]}
# 1) alış: kuyruk 2000, emir 500 → kötümser 2500 satış işlemi gerekir
x = G.Deneme("X", "buy", 500, 0, d0)
assert abs(x.mid0 - 100.05) < 1e-9 and x.P0 == 100.0 and x.Q0 == 2000
x.islem(1000, 100.0, 1500, "sell"); x.defter(1000, {"bids": [(100.0, 500.0)], "asks": d0["asks"]})
assert x.dolum["kotu"] is None
x.islem(2000, 100.0, 1000, "sell"); x.defter(2000, {"bids": [(100.0, 0.0)], "asks": d0["asks"]})
assert x.dolum["kotu"] == 2000, x.dolum
# maker maliyeti: (100/100.05 −1)·1e4 = −5 bps + 2 ücret = −3
assert abs(x.maliyet(1, "kotu") - (-(0.05 / 100.05) * 1e4 + 2)) < 1e-9
# 2) iptaller: iyimserde iptal önümüzden düşer
y = G.Deneme("X", "buy", 500, 0, d0)
y.defter(500, {"bids": [(100.0, 600.0)], "asks": d0["asks"]})          # 1400 iptal
assert y.Q["iyi"] == 600 and y.Q["kotu"] == 2000 and y.Q["orta"] == 600   # başta herkes önümüzde → orantılı = iyimser
y.defter(600, {"bids": [(100.0, 1600.0)], "asks": d0["asks"]})   # 1000 arkamıza katıldı
y.defter(700, {"bids": [(100.0, 1100.0)], "asks": d0["asks"]})   # 500 iptal: orta yalnız 600/1600 payını düşer
assert abs(y.Q["orta"] - (600 - 500 * 600 / 1600)) < 1e-9 and y.Q["iyi"] == 100
y.islem(900, 100.0, 700, "sell")
assert y.dolum["iyi"] == 900 and y.dolum["kotu"] is None
# 3) geçiş: daha iyi fiyattan işlem → hepsi dolu
z = G.Deneme("X", "sell", 500, 0, d0); z.islem(700, 100.2, 10, "buy")
assert all(v == 700 for v in z.dolum.values())
# 4) zaman aşımı → taker yürüyüşü
w = G.Deneme("X", "buy", 500, 0, d0); w.zaman_asimi(15, d0)
beklenen = (100.1 / 100.05 - 1) * 1e4 + 6
assert abs(w.maliyet(15, "kotu") - beklenen) < 1e-9 and abs(w.taker0_bps - beklenen) < 1e-9
# 5) yanlış taraf işlemleri sayılmaz
v = G.Deneme("X", "buy", 500, 0, d0); v.islem(10, 100.0, 9999, "buy"); assert v.Q["kotu"] == 2000
print("golge testleri GEÇTİ")
