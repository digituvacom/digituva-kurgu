# Digituva Kurgu

Claude'a yazarak Adobe Premiere Pro'da düğün videosu kurgulayan eklenti paketi.

> İlk deneme sürümü. Testler Premiere'in taklidiyle yapıldı; Windows'ta ve gerçek Premiere Pro'da henüz denenmedi.

## Parçalar
- `server/` – Claude bağlantısı (MCP sunucusu), klip analizi, otomatik kurgu, renk eşleştirme, müzik ritmi
- `panel/` – Premiere Pro UXP paneli (25.6 ve üzeri)
- `media/` – 39 yazı efekti, 50 font, 36 renk tonu ve LUT, 16 kaplama efekti
- `build/` – Windows kurulum paketini üreten betik
- `CONTRACT.md` – sunucu ile panel arasındaki protokol

## Geliştirme
```
cd server && npm ci && npm test
cd media  && npm ci && npm test
node --test panel/test/*.test.js
python3 build/build.py     # dist/DigituvaKurgu.zip
```
Node 18+, Python 3, ffmpeg gerekir. Bağlantı anahtarı her derlemede yeniden üretilir, depoda yer almaz.

## Lisanslar
Fontlar OFL (`media/fonts/licenses`). Kurulum paketindeki ffmpeg/ffprobe GPLv3. Panelde kullanılan üçüncü taraf kodlar: `panel/THIRD_PARTY.md`.
