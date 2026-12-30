"use strict";
// The transitions the library offers. match: Premiere's own match name (from a getVideoTransitionMatchNames() dump of
// 27.0.1), or a friendly name resolved in names.js. Cards whose transition is not installed are not shown.
const impact = (name) => `AE.AE_Impact_${name}`;
const rows = [
  ["Yumuşak", [["cross_dissolve", "Yumuşak Geçiş"], ["film_dissolve", "Film Geçişi"], ["dip_black", "Karartarak"], ["dip_white", "Beyaza Dönerek"], [impact("Blur_dissolve"), "Bulanarak Eri"], [impact("Lens_Blur"), "Objektif Bulanıklığı"], ["AE.Impact_Additive_Dissolve", "Parlayarak Eri"], [impact("Shape_Dissolve"), "Noktalarla Eri"], [impact("Plateau_Wipe"), "Tona Göre Eri"], [impact("Blur_To_Color"), "Renge Karış"], [impact("Flicker"), "Titreyen Geçiş"], [impact("Wave"), "Hafif Dalga"]]],
  ["Işık", [[impact("Light_Leaks"), "Işık Sızıntısı"], [impact("Chroma_Leaks"), "Pembe Işık Sızıntısı"], [impact("Flare"), "Güneş Patlaması"], [impact("Flash"), "Flaş"], [impact("Glow"), "Parıltı"], [impact("Rays"), "Işık Huzmesi"], [impact("Light_Sweep"), "Işık Süpürmesi"], [impact("Burn_White"), "Beyaza Yan"], [impact("Copy_Machine"), "Tarayıcı Işığı"]]],
  ["Hızlı", [["AE.Impact_Whip", "Savurma"], [impact("Push"), "İtme"], [impact("C-Push"), "Hızlı Kayma"], [impact("Roll"), "Yuvarlanma"], [impact("3D_Roll"), "Çoklu Kayma"], [impact("Stretch"), "Esneyerek Kay"], ["AE.Impact_Cross_Zoom", "Zum"], [impact("Zoom_Blur"), "Bulanık Zum"], [impact("Warp"), "İçine Dal"], [impact("Pull"), "Geri Çekil"], [impact("Directional_Blur"), "Hız Bulanıklığı"], [impact("Radial_Blur"), "Dönerek Bulan"], [impact("Spin"), "Fırıl Dön"], [impact("Earthquake"), "Sarsıntı"], [impact("Pop"), "Pat Diye"], [impact("Spring"), "Yaylı"]]],
  ["3B", [[impact("3D_Flip"), "Sayfa Gibi Dön"], ["AE.AE_Custom_Impact_Spinback_3D", "Kapı Gibi Dön"], [impact("3D_Block"), "Küp"], [impact("3D_Rotate"), "Uzaklaşıp Dön"], [impact("3D_Blinds"), "Jaluzi"], [impact("Page_Peel"), "Sayfa Çevir"], [impact("Fold"), "Katlan"], ["AE.AE_Custom_Impact_Fall", "Düşerek Geç"]]],
  ["Şekil", [["AE.Impact_Radial_Wipe", "Daire Açılış"], [impact("Shape_Flow"), "Daire Kapan Aç"], [impact("Star_Wipe"), "Yıldız"], [impact("Frame"), "Yuvarlak Çerçeve"], [impact("Clock_Wipe"), "Saat"], [impact("Linear_Wipe"), "Çapraz Silme"], [impact("Wipe"), "Yumuşak Silme"], [impact("PanelWipe"), "Panel Silme"], [impact("Split"), "Ortadan Yarıl"], [impact("Slice"), "Dilimler"], [impact("Stripes"), "Çizgiler"], [impact("Mosaic"), "Mozaik"], [impact("Stretch_Wipe"), "Akarak Silme"]]],
  ["Efektli", [[impact("Glitch"), "Dijital Bozulma"], [impact("VHS_Damage"), "Bozuk Kaset"], [impact("TV_Power"), "Televizyon Kapanışı"], [impact("Film_Roll"), "Film Şeridi"], [impact("Grunge"), "Siyah Beyaz Eskitme"], [impact("Solarize"), "Kâğıt Yanığı"], [impact("Phosphore"), "Alev Kenarı"], [impact("Glass"), "Cam Kırılması"], [impact("Liquid_Distortion"), "Sıvı"], [impact("Kaleido"), "Kaleydoskop"], [impact("Mirror"), "Ayna"], [impact("Chaos"), "Karmaşa"]]],
];
/** Card id: file-safe, stable. */
const slug = (match) => match.replace(/^AE\.(AE_)?(Custom_)?(Impact_)?/, "").toLowerCase().replace(/[^a-z0-9]+/g, "_");
const TRANSITIONS = [];
for (const [group, items] of rows) for (const [match, name] of items) TRANSITIONS.push({ id: slug(match), name, group, match });
module.exports = { TRANSITIONS };
