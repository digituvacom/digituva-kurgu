# Digituva Kurgu

Claude'a yazarak Adobe Premiere Pro'da düğün videosu kurgulayan eklenti paketi.

> Deneme sürümü. Kurgu araçları Windows'ta Premiere Pro 25.6.6 ile kullanıldı. 1.3.0 ile gelen şablon kütüphanesi şimdilik yalnızca Premiere'in taklidiyle test edildi; gerçek Premiere'de henüz denenmedi.

## Kurulum
**[Setup dosyasını indir (1.3.0, deneme sürümü)](https://github.com/digituvacom/digituva-kurgu/raw/indir/DigituvaKurgu-Setup.exe)**

Premiere Pro'yu ve Claude'u kapat, indirdiğin dosyayı aç ve ekrandaki adımları izle. Dosya dijital imzalı olmadığı için Windows uyarı verebilir: Ek bilgi > Yine de çalıştır. Önce kliplerinin kopyasıyla dene.

 Windows 10/11 (64 bit), Premiere Pro 25.6+ ve Claude masaüstü uygulaması gerekir.

## Parçalar
- `server/` – Claude bağlantısı (MCP sunucusu), klip analizi, otomatik kurgu, renk eşleştirme, müzik ritmi
- `panel/` – Premiere Pro UXP paneli (25.6 ve üzeri)
  - Şablon kütüphanesi: 39 yazı, 16 efekt, 16 hareket, 4 geçiş, 36 renk. Panelden zaman çizelgesine sürükleme Premiere 27.0 ister; eski sürümlerde tek tıkla ekleme ve proje panelinden sürükleme kullanılır.
- `media/` – 39 yazı efekti, 50 font, 36 renk tonu ve LUT, 16 kaplama efekti
- `build/` – Windows kurulum paketini üreten betik
- `CONTRACT.md` – sunucu ile panel arasındaki protokol

## Geliştirme
```
cd server && npm ci && npm test
cd media  && npm ci && npm test
node --test panel/test/*.test.js build/*.test.mjs
cd media && node --expose-gc scripts/library.mjs   # kart önizlemeleri (stil değişince)
python3 build/build.py     # dist/DigituvaKurgu-Setup.exe
```
Node 18+, Python 3, ffmpeg ve NSIS (`makensis`) gerekir. Bağlantı anahtarı pakette yer almaz; her bilgisayarda ilk açılışta üretilir (`DigituvaKurgu/baglanti-anahtari.txt`).

## Lisanslar
Fontlar OFL (`media/fonts/licenses`). Kurulum paketindeki ffmpeg/ffprobe GPLv3. Panelde kullanılan üçüncü taraf kodlar: `panel/THIRD_PARTY.md`.
