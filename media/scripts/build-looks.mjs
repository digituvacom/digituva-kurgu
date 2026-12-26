// Generates looks.json and luts/*.cube. Units: exposure stops, saturation 0-200 (100 = neutral), everything else -100..100 (0 = neutral), fadedFilm 0-100.
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { MEDIA_DIR } from '../lib/fonts.mjs';
import { buildCube } from '../lib/lut.mjs';
const K = ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'temperature', 'tint', 'saturation', 'vibrance', 'fadedFilm', 'sharpen'];
const L = (id, name, category, description, v, x) => ({ id, name, category, description, params: Object.fromEntries(K.map(k => [k, v[k] ?? (k === 'saturation' ? 100 : 0)])), ...(x ? { lutExtras: x } : {}) });
const TEAL = [-.03, .01, .03], AMBER = [.028, .008, -.03];
export const LOOKS = [
  L('temiz-dogal', 'Temiz Doğal', 'doğal', 'Neredeyse dokunulmamış, dengeli ve berrak temel görünüm.', { contrast: 8, highlights: -10, shadows: 8, vibrance: 10, sharpen: 8 }),
  L('ferah-isik', 'Ferah Işık', 'doğal', 'Açık, havadar gündüz görünümü; gelinlik detayını korur.', { exposure: .18, contrast: 4, highlights: -22, shadows: 20, whites: 6, vibrance: 12, sharpen: 6 }),
  L('canli-gun', 'Canlı Gün', 'doğal', 'Bahçe ve kır düğünleri için dolgun ama ölçülü renkler.', { contrast: 14, highlights: -12, shadows: 6, blacks: -6, temperature: 4, vibrance: 26, sharpen: 10 }),
  L('ipek-ten', 'İpek Ten', 'doğal', 'Ten tonunu öne çıkaran yumuşak sıcaklık, düşük kontrast.', { exposure: .1, contrast: -6, highlights: -16, shadows: 14, temperature: 7, tint: 3, vibrance: 6 }),
  L('romantik-pastel', 'Romantik Pastel', 'romantik', 'Hafif pembe, soluk gölgeli, tül gibi yumuşak.', { exposure: .16, contrast: -12, highlights: -14, shadows: 22, temperature: 4, tint: 7, saturation: 90, vibrance: 8, fadedFilm: 26 }, { shadow: [.012, 0, .016], highlight: [.014, .002, .002] }),
  L('gul-kurusu', 'Gül Kurusu', 'romantik', 'Kuru gül tonları ve sakin yeşiller.', { contrast: 4, highlights: -12, shadows: 10, temperature: 6, tint: 8, saturation: 86, fadedFilm: 20 }, { shadow: [.018, -.006, .006], highlight: [.012, .002, -.004] }),
  L('seftali', 'Şeftali Esintisi', 'romantik', 'Şeftali parlaklığı, sıcak ve tatlı.', { exposure: .12, contrast: -4, highlights: -10, shadows: 14, temperature: 12, tint: 4, vibrance: 10, fadedFilm: 14 }, { highlight: [.016, .006, -.012] }),
  L('lavanta', 'Lavanta Düşü', 'romantik', 'Gölgelerde hafif mor, masalsı.', { exposure: .08, contrast: -6, highlights: -10, shadows: 16, temperature: -4, tint: 8, saturation: 94, fadedFilm: 20 }, { shadow: [.012, -.008, .03] }),
  L('inci', 'İnci', 'romantik', 'Krem beyazlar ve düşük doygunluk; salon ve kilise çekimleri.', { exposure: .14, contrast: -8, highlights: -20, shadows: 16, temperature: 5, saturation: 80, fadedFilm: 16 }, { highlight: [.008, .004, -.008] }),
  L('altin-saat', 'Altın Saat', 'sıcak', 'Gün batımı altını; sıcak parlak alanlar.', { contrast: 10, highlights: -14, shadows: 12, temperature: 20, tint: 3, vibrance: 14 }, { highlight: [.022, .008, -.026] }),
  L('bal-kopugu', 'Bal Köpüğü', 'sıcak', 'Bal rengi yumuşak sıcaklık, soluk siyahlar.', { exposure: .08, contrast: 2, highlights: -12, shadows: 14, temperature: 16, saturation: 94, fadedFilm: 18 }, { highlight: [.014, .006, -.016] }),
  L('gun-batimi', 'Gün Batımı', 'sıcak', 'Turuncu ufuk, hafif mor gölge.', { contrast: 14, highlights: -18, shadows: 10, blacks: -4, temperature: 18, tint: 6, vibrance: 16 }, { shadow: [.012, -.008, .02], highlight: [.024, .004, -.022] }),
  L('mum-isigi', 'Mum Işığı', 'sıcak', 'Salon ışığında sıcak ve samimi; sarı baskınlığı artırmaz.', { exposure: .1, contrast: 6, highlights: -20, shadows: 18, temperature: 8, tint: 2, saturation: 94, fadedFilm: 8 }, { shadow: [.014, .004, -.01] }),
  L('bohem', 'Bohem', 'sıcak', 'Toprak tonları, sönük yeşiller, mat bitiş.', { contrast: 8, highlights: -16, shadows: 12, temperature: 12, tint: 4, saturation: 82, fadedFilm: 26 }, { shadow: [.016, .004, -.008], highlight: [.012, .004, -.014] }),
  L('sinema-teal', 'Sinema Turkuaz-Turuncu', 'sinematik', 'Turkuaz gölge, amber parlak alan; ten doğal kalır.', { contrast: 16, highlights: -14, shadows: 4, blacks: -8, temperature: 4, saturation: 96, vibrance: 8 }, { shadow: TEAL, highlight: AMBER }),
  L('derin-sinema', 'Derin Sinema', 'sinematik', 'Yoğun kontrast, kısık renk, büyük perde hissi.', { exposure: -.06, contrast: 24, highlights: -20, shadows: 8, blacks: -12, saturation: 86, sharpen: 6 }, { shadow: [-.014, .004, .016], highlight: [.012, .004, -.01] }),
  L('mavi-saat', 'Mavi Saat', 'sinematik', 'Alacakaranlık mavisi, sıcak ışıklar korunur.', { contrast: 12, highlights: -10, shadows: 8, temperature: -22, tint: 4, saturation: 92, vibrance: 8 }, { shadow: [-.018, -.002, .03], highlight: [.02, .006, -.014] }),
  L('zumrut', 'Zümrüt Gölge', 'sinematik', 'Yeşile dönen koyular, orman ve tarihi mekânlar için.', { contrast: 14, highlights: -12, shadows: 4, blacks: -4, saturation: 88, vibrance: 6 }, { shadow: [-.018, .016, .002], highlight: [.014, .008, -.012] }),
  L('dramatik', 'Dramatik', 'sinematik', 'Güçlü ışık-gölge; damat hazırlığı ve dış çekim portreleri.', { exposure: -.04, contrast: 30, highlights: -18, shadows: -6, blacks: -10, saturation: 90, sharpen: 12 }),
  L('bakir', 'Bakır', 'sinematik', 'Bakır parlak alanlar ve nötr siyahlar.', { contrast: 18, highlights: -16, shadows: 6, blacks: -6, temperature: 8, saturation: 90 }, { shadow: [-.006, .002, .012], highlight: [.03, .006, -.026] }),
  L('sicak-film', 'Sıcak Film', 'film', 'Analog negatif sıcaklığı, yumuşak omuz ve kalkık siyah.', { contrast: 8, highlights: -20, shadows: 10, temperature: 9, saturation: 92, fadedFilm: 24 }, { shadow: [-.004, .008, .002], highlight: [.016, .006, -.014] }),
  L('soluk-film', 'Soluk Film', 'film', 'Mat siyahlar, sakin renkler, nostaljik.', { contrast: -4, highlights: -14, shadows: 10, saturation: 82, fadedFilm: 42 }, { shadow: [-.004, .006, .012] }),
  L('eski-albüm'.replace('ü', 'u'), 'Eski Albüm', 'film', 'Aile albümü hissi; sarımsı parlaklar, soluk mavi gölgeler.', { contrast: -2, highlights: -18, shadows: 8, temperature: 12, tint: -2, saturation: 76, fadedFilm: 38 }, { shadow: [-.004, .004, .02], highlight: [.018, .01, -.03] }),
  L('super-sekiz', 'Sekiz Milim', 'film', 'Ev filmi sıcaklığı ve kontrastı.', { contrast: 18, highlights: -8, shadows: -4, temperature: 15, tint: 5, saturation: 104, fadedFilm: 28 }, { shadow: [.014, 0, .004], highlight: [.02, .008, -.02] }),
  L('gumus-negatif', 'Gümüş Negatif', 'film', 'Gümüşü bırakılmış baskı hissi: düşük renk, sert kontrast.', { contrast: 26, highlights: -14, shadows: 4, blacks: -6, saturation: 58, sharpen: 10 }),
  L('sb-klasik', 'Klasik Siyah Beyaz', 'siyah-beyaz', 'Dengeli gri skala, temiz ten.', { contrast: 12, highlights: -12, shadows: 8, saturation: 0, sharpen: 8 }, { bw: [.38, .5, .12] }),
  L('sb-yumusak', 'Yumuşak Siyah Beyaz', 'siyah-beyaz', 'Açık griler, kalkık siyahlar, romantik.', { exposure: .12, contrast: -8, highlights: -14, shadows: 18, saturation: 0, fadedFilm: 28 }, { bw: [.42, .47, .11] }),
  L('sb-dramatik', 'Dramatik Siyah Beyaz', 'siyah-beyaz', 'Derin siyah, güçlü parlaklık.', { contrast: 34, highlights: -10, shadows: -6, whites: 6, blacks: -14, saturation: 0, sharpen: 12 }, { bw: [.34, .54, .12] }),
  L('sb-sicak', 'Sıcak Tonlu Siyah Beyaz', 'siyah-beyaz', 'Hafif sepya; albüm kapağı tadında. Sıcak ton yalnızca LUT ile gelir.', { contrast: 10, highlights: -14, shadows: 10, saturation: 0, fadedFilm: 14 }, { bw: [.4, .48, .12], tint: [1.06, .985, .89] }),
  L('kis-masali', 'Kış Masalı', 'mevsim', 'Serin beyazlar ve sakin renkler; ten soğumaz.', { exposure: .1, contrast: 6, highlights: -14, shadows: 14, temperature: -14, tint: 2, saturation: 86, vibrance: 6 }, { shadow: [-.012, 0, .018], highlight: [.004, .002, .004] }),
  L('sonbahar', 'Sonbahar', 'mevsim', 'Yaprak tonları, sıcak gölge.', { contrast: 12, highlights: -14, shadows: 8, temperature: 11, tint: 5, saturation: 94, vibrance: 10, fadedFilm: 10 }, { shadow: [.014, .002, -.01], highlight: [.014, .004, -.016] }),
  L('ilkbahar', 'İlkbahar', 'mevsim', 'Taze yeşil, hafif pembe parlaklık.', { exposure: .14, contrast: 2, highlights: -16, shadows: 16, tint: 2, vibrance: 20, fadedFilm: 8 }, { highlight: [.01, .002, .004] }),
  L('sahil', 'Sahil', 'mevsim', 'Deniz mavisi gölge, kum rengi ışık.', { exposure: .08, contrast: 8, highlights: -20, shadows: 12, temperature: 3, vibrance: 18 }, { shadow: [-.018, .006, .02], highlight: [.012, .006, -.012] }),
  L('gece-eglence', 'Gece Eğlence', 'gece', 'Pist ışıkları canlı, siyahlar temiz.', { exposure: .12, contrast: 16, highlights: -26, shadows: 14, blacks: -8, vibrance: 20, sharpen: 4 }, { shadow: [.004, -.006, .014] }),
  L('kina-gecesi', 'Kına Gecesi', 'gece', 'Bordo ve altın sıcaklığı, derin kırmızılar taşmaz.', { exposure: .06, contrast: 12, highlights: -22, shadows: 12, temperature: 8, tint: 5, saturation: 98, vibrance: 8 }, { shadow: [.018, -.006, .002], highlight: [.014, .006, -.018] }),
  L('sehir-gecesi', 'Şehir Gecesi', 'gece', 'Serin gölge, sıcak lamba; gece dış çekimleri.', { exposure: .14, contrast: 14, highlights: -24, shadows: 16, blacks: -6, temperature: -6, vibrance: 10 }, { shadow: [-.018, .002, .024], highlight: [.02, .006, -.016] }),
];
const dir = path.join(MEDIA_DIR, 'luts'); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
writeFileSync(path.join(MEDIA_DIR, 'looks.json'), JSON.stringify(LOOKS, null, 1));
for (const l of LOOKS) writeFileSync(path.join(dir, l.id + '.cube'), buildCube(l.id, l.params, l.lutExtras));
console.log(LOOKS.length, 'görünüm');
