"use strict";
// Turkish one-liners for the "Son işlemler" list. Reads are not listed unless they fail.

const LABELS = {
  import_files: (a, r) => `${count(r && r.items, a.paths)} dosya içe aktarıldı`,
  create_sequence: (a, r) => `"${(r && r.name) || a.name}" sekansı oluşturuldu`,
  place_clips: (a, r) => `${good(r && r.placed)} klip yerleştirildi`,
  set_color: (a, r) => `${good(r && r.results)} klibin rengi ayarlandı`,
  set_transform: (a, r) => `${good(r && r.results)} klibin konumu ve ölçeği ayarlandı`,
  set_blend: (a, r) => `${good(r && r.results)} klibin karışım modu ayarlandı`,
  add_transitions: (a, r) => `${good(r && r.results)} geçiş eklendi`,
  add_effect: (a, r) => `${good(r && r.results)} efekt eklendi`,
  set_volume: (a, r) => `${good(r && r.results)} klibin sesi ayarlandı`,
  mute_track: (a) => `${a.kind === "video" ? "V" : "A"}${Number(a.track) + 1} parçası ${a.muted ? "kapatıldı" : "açıldı"}`,
  trim: () => "Klip kırpıldı",
  move: () => "Klip taşındı",
  remove: (a, r) => `${(r && r.removed) || 0} klip zaman çizelgesinden kaldırıldı`,
  split: () => "Klip bölündü",
  add_markers: (a, r) => `${(r && r.added) || 0} işaret eklendi`,
  clear_markers: (a, r) => `${(r && r.removed) || 0} işaret temizlendi`,
  export_frame: () => "Önizleme karesi alındı",
  export_sequence: (a) => (a.mode === "now" ? "Video dışa aktarıldı" : "Video, Media Encoder kuyruğuna eklendi"),
  save_project: () => "Proje kaydedildi",
};
const count = (done, asked) => (Array.isArray(done) ? done.length : (asked || []).length);
const good = (results) => (results || []).filter((r) => r.ok).length;

/** @returns {{text:string, failed:boolean}|null} */
function describeCommand(cmd, args, reply) {
  if (!reply.ok) return { text: reply.error, failed: true };
  if (!LABELS[cmd]) return null;
  const items = (reply.result && (reply.result.results || reply.result.placed)) || [];
  const broken = items.filter((r) => !r.ok).length;
  return { text: LABELS[cmd](args, reply.result) + (broken ? `, ${broken} tanesi yapılamadı` : ""), failed: broken > 0 };
}

const pad = (n) => (n < 10 ? `0${n}` : String(n));
function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

/** UXP has no word-break, so long file names get invisible break points. */
const breakable = (text) => String(text).replace(/\S{19,}/g, (word) => word.replace(/([_\-./\\])/g, "$1\u200b").replace(/[^\u200b\s]{18}(?=[^\u200b\s])/g, "$&\u200b"));

module.exports = { breakable, describeCommand, clock, pad };
