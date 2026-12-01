# deepbot-maker-kayit
Deep Bot E0-M ön elemesi: KuCoin vadeli **herkese açık** emir defteri ve işlem akışıyla **gölge (sanal) maker emri** ölçümü.
Gerçek emir gönderilmez, hesap/anahtar kullanılmaz, gizli bilgi yoktur. Her 6 saatte bir GitHub Actions işi ~5 saat 45 dk kayıt yapar.
Çıktı: `veri/*.jsonl` (deneme başına bir satır: kuyruk önü, dolum zamanları — geçiş/kötümser/orantılı/iyimser —, 1/5/15 dk zaman aşımı maliyeti, +1/5/15/60 dk orta fiyat).
