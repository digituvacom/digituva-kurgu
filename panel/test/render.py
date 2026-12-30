"""Renders the real panel in Chromium with a stub host. Usage: render.py OUTDIR"""
import http.server, functools, os, pathlib, sys, threading
from playwright.sync_api import sync_playwright
root = pathlib.Path(__file__).resolve().parent.parent
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
STUB = """
(() => {
  const cache = {};
  const played = window.played = [];
  window.require = (id) => {
    if (id === 'premierepro') return {};
    if (id === 'uxp') return { host: { version: '27.0.0' } };
    const name = id.replace('./', '');
    const answers = { template_target: { sequence: 's', width: 1920, height: 1080, fps: 25, playhead: 7 }, insert_template: { track: 1, start: 7, end: 12 }, apply_to_selection: { results: [{ ok: true }] },
      apply_motion: { results: [{ ok: true }] }, apply_fx: { results: [{ ok: true }] }, set_color: { results: [{ ok: true }] }, add_transitions: { results: [{ ok: true }] } };
    if (name === 'commands.js') return { VERSION: '1.0.0', hostInfo: () => ({ version: window.hostVersion || '27.0.0' }), run: async (cmd, args) => { played.push([cmd, args]); if (window.refuse) return { ok: false, error: window.refuse }; return { ok: true, result: answers[cmd] || (cmd === 'list_effects' && window.installed) || { panel: '1.0.0' } }; } };
    if (name === 'token.js') return { loadToken: () => 'k'.repeat(48) };
    if (cache[name]) return cache[name].exports;
    const module = cache[name] = { exports: {} };
    const x = new XMLHttpRequest(); x.open('GET', '/' + name, false); x.send();
    new Function('module', 'exports', 'require', x.responseText)(module, module.exports, window.require);
    return module.exports;
  };
  window.WebSocket = class { constructor() { this.sent = []; window.sock = this; if (!window.offline) setTimeout(() => { this.readyState = 1; this.onopen(); }, 5); }
    send(t) { this.sent.push(JSON.parse(t)); } close() {} };
  document.theme = { getCurrent: () => window.themeName || 'dark', onUpdated: { addListener() {} } };
  Object.defineProperty(navigator, 'clipboard', { value: { setContent: async (d) => { window.copied = d['text/plain']; } } });
})();
"""
FIXES = [
  {"time": 754, "severity": "elle", "text": "Nikâh sahnesinde görüntü çok karanlık; renk eşitlemesi yeterli olmadı."},
  {"time": 95.4, "severity": "elle", "text": "İki klip arasında ışık farkı kaldı."},
  {"time": 1312, "severity": "bilgi", "text": "Müzik burada bitiyor, son 20 saniye müziksiz."},
  {"time": 402, "severity": "elle", "text": "Kamera sallantılı: DSC_0412_DüğünSalonuGirişiUzunDosyaAdı.MP4"},
  {"time": None, "severity": "bilgi", "text": "Üç klip çok bulanık olduğu için kurguya alınmadı."}]
def go(page, name, theme="dark", offline=False, w=320, h=640):
    page.set_viewport_size({"width": w, "height": h})
    page.add_init_script(f"window.themeName='{theme}';window.offline={'true' if offline else 'false'};" + STUB)
    page.goto(f"http://127.0.0.1:{srv.server_address[1]}/index.html"); page.wait_for_timeout(400)
def msg(page, m): page.evaluate("m => sock.onmessage({data: JSON.stringify(m)})", m)
def check(page, w):
    over = page.evaluate("() => [...document.querySelectorAll('.panel *')].filter(e => e.offsetParent && e.className !== 'strip-img' && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className)")
    assert not over, over
    wide = page.evaluate("() => [...document.querySelectorAll('.fix-text,.recent-text,.job-text')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)")
    assert not wide, wide
DROP = """i => { const d = new DataTransfer(), e = new DragEvent('dragstart', { dataTransfer: d, cancelable: true, bubbles: true }); document.querySelectorAll('.card-hit')[i].dispatchEvent(e); return [e.defaultPrevented, d.getData('text/plain')]; }"""
FILE = "C:\\Users\\PC\\DigituvaKurgu\\sablonlar\\İpek İmza.mov"
def installed(b):
    """Only what this Premiere has is offered."""
    page = b.new_context(device_scale_factor=2).new_page()
    page.add_init_script("window.installed={video:['AE.ADBE Lumetri','AE.Impact_Light_Leaks_FX'],transitions:['AE.ADBE Cross Dissolve New','AE.AE_Impact_Glitch','AE.AE_Impact_Light_Leaks']}"); go(page, "x", w=420, h=1100)
    page.click(".tab:text-is('Geçiş')"); page.wait_for_timeout(60); names = page.locator(".card-name").all_inner_texts()
    assert "Dijital Bozulma" in names and "Işık Sızıntısı" in names and "Jaluzi" not in names, names
    page.click(".card-hit >> nth=-1"); page.wait_for_timeout(30); assert page.evaluate("played.at(-1)") == ["apply_to_selection", {"transition": "AE.AE_Impact_Glitch", "edge": "start"}]
    page.click(".tab:text-is('Efekt')"); page.wait_for_timeout(60); names = page.locator(".card-name").all_inner_texts(); assert "Işık Sızıntısı" in names and "Rüya" in names and "Film Greni" not in names, names
    page = b.new_context(device_scale_factor=2).new_page(); go(page, "x", w=420, h=1100); page.click(".tab:text-is('Geçiş')"); page.wait_for_timeout(60); assert page.locator(".card").count() == 12
    page.click(".choice:text-is('3B')"); page.wait_for_timeout(300); assert page.locator(".card").count() == 8; check(page, 420); page.screenshot(path=out / "lib-gecis.png")
def library(b, theme, w, host="27.0.0"):
    """Cards: search, favourites, drawing, dragging and one-click adding."""
    import json
    errors = []; page = b.new_context(device_scale_factor=2).new_page(); page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(f"window.hostVersion='{host}'"); go(page, "x", theme, w=w, h=900); tag = f"{theme}-{w}-{host[:2]}"
    sent = lambda: page.evaluate("sock.sent.filter(m => m.action === 'template')")
    tab = lambda name: page.click(f".tab:text-is('{name}')")
    page.click(".card-hit >> nth=0"); page.wait_for_timeout(30); assert "yazınızı girin" in page.inner_text(".note.failed"); assert not sent()
    page.fill(".field >> nth=1", "Livanur"); page.fill(".field >> nth=2", "Kına Gecesi"); page.wait_for_timeout(500); assert page.locator(".card").count() == 12
    check(page, w); page.screenshot(path=out / f"lib-yazi-{tag}.png")
    page.click(".card-state >> nth=0"); page.wait_for_timeout(30); [ask] = sent(); assert (ask["text"], ask["kind"], ask["width"], ask["fps"]) == ("Livanur", "title", 1920, 25)
    page.click(".card-state >> nth=0"); page.wait_for_timeout(30); assert len(sent()) == 1  # not asked twice
    assert page.evaluate(DROP, 0) == [True, ""]
    msg(page, {"type": "template", "key": ask["key"], "state": "drawing", "pct": 45}); assert page.inner_text(".card-state >> nth=0") == "%45"
    msg(page, {"type": "template", "key": ask["key"], "state": "ready", "path": FILE, "name": "İpek İmza - Livanur", "duration": 5}); page.wait_for_timeout(50)
    if host.startswith("27"):
        assert page.inner_text(".card-state >> nth=0") == "Sürükleyin"; stopped, data = page.evaluate(DROP, 0); assert not stopped
        assert json.loads(data)["items"][0]["uri"] == "file:///C:/Users/PC/DigituvaKurgu/sablonlar/%C4%B0pek%20%C4%B0mza.mov"
        assert not any(c[0] == "stash_template" for c in page.evaluate("played"))
    else:
        assert page.inner_text(".card-state >> nth=0") == "Klasörde hazır"; assert ["stash_template", {"path": FILE, "bin": "Digituva Kurgu/Şablonlar"}] in page.evaluate("played")
        assert page.evaluate(DROP, 0) == [True, ""]
    page.click(".card-hit >> nth=0"); page.wait_for_timeout(50); assert page.evaluate("played.at(-1)")[0] == "insert_template"; assert page.evaluate("played.at(-1)")[1]["start"] == 7; assert "V2 parçasına eklendi" in page.inner_text("#libraryBody")
    page.click(".choice.swatch >> nth=1"); assert page.inner_text(".card-state >> nth=0") == "Hazırla"  # other colour, other file
    page.click(".card-state >> nth=1"); page.wait_for_timeout(30); msg(page, {"type": "template", "key": sent()[-1]["key"], "state": "failed", "error": "Disk dolu"}); page.wait_for_timeout(30); assert "Disk dolu" in page.inner_text(".note.failed")
    page.click(".star >> nth=2"); tab("Efekt"); page.click(".card-hit >> nth=0"); page.wait_for_timeout(200); assert page.evaluate("played.at(-1)") == ["apply_fx", {"id": "flas-patlamasi"}]; check(page, w); page.screenshot(path=out / f"lib-efekt-{tag}.png")
    tab("Kaplama"); page.wait_for_timeout(150); assert "Altın Bokeh" in page.inner_text("#libraryBody"); check(page, w)
    tab("Hareket"); page.hover(".card-hit >> nth=0"); page.wait_for_timeout(500); assert page.evaluate("document.querySelectorAll('.strip-img')[1].style.left") != "0px"; page.wait_for_timeout(3900); assert page.locator('.strip-img').count() == 12  # stops by itself
    page.click(".card-hit >> nth=0"); page.wait_for_timeout(30); assert page.evaluate("played.at(-1)") == ["apply_motion", {"id": "yavas-yakinlas"}]; page.screenshot(path=out / f"lib-hareket-{tag}.png")
    page.evaluate("window.refuse = 'Önce bir klip seçin.'"); page.click(".card-hit >> nth=1"); page.wait_for_timeout(30); assert "klip seçin" in page.inner_text(".note.failed"); page.evaluate("window.refuse = ''")
    tab("Geçiş"); page.click(".choice:text-is('Klibin sonuna')"); page.click(".card-hit >> nth=2"); page.wait_for_timeout(30); assert page.evaluate("played.at(-1)") == ["apply_to_selection", {"transition": "dip_black", "edge": "end"}]
    tab("Renk"); page.wait_for_timeout(200); page.fill(".field >> nth=0", "KINA"); page.wait_for_timeout(450); assert page.locator(".card").count() >= 1 and "Kına Gecesi" in page.inner_text(".card-name >> nth=0")
    page.click(".card-hit >> nth=0"); page.wait_for_timeout(30); assert page.evaluate("played.at(-1)")[1]["params"]; page.fill(".field >> nth=0", ""); page.wait_for_timeout(450); page.click(".more"); assert page.locator(".card").count() == 24; check(page, w); page.screenshot(path=out / f"lib-renk-{tag}.png")
    page.fill(".field >> nth=0", "zzz"); page.wait_for_timeout(450); assert "bulunamadı" in page.inner_text("#libraryBody"); tab("Yazı"); page.fill(".field >> nth=0", ""); page.wait_for_timeout(450); assert "Favoriler" in page.inner_text(".card-group >> nth=0")
    page.click(".card-state >> nth=3"); page.wait_for_timeout(30); page.evaluate("sock.onclose({code: 1006})"); page.wait_for_timeout(30); assert "bağlantısı koptu" in page.inner_text(".note.failed")
    assert not errors, errors
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME") or None)
    installed(b)
    for theme, w, host in (("dark", 320, "27.0.0"), ("light", 420, "25.6.6"), ("dark", 760, "25.6.6")): library(b, theme, w, host)
    for w in (320, 420):
        for theme in ("dark", "light"):
            errors = []
            page = b.new_context(device_scale_factor=2).new_page()
            page.on("pageerror", lambda e: errors.append(str(e))); page.on("console", lambda m: errors.append(m.text) if m.type == "error" and "favicon" not in m.text and "404" not in m.text else None)
            go(page, "x", theme, w=w)
            assert page.inner_text("#stateText") == "Claude bağlı"
            check(page, w); page.screenshot(path=out / f"empty-{theme}-{w}.png")
            msg(page, {"type": "progress", "job": "Düğün kurgusu", "pct": 37.6, "text": "Renkler eşitleniyor (23/61 klip)"})
            msg(page, {"id": 1, "cmd": "place_clips", "args": {}}); msg(page, {"id": 2, "cmd": "save_project", "args": {}})
            page.wait_for_timeout(50); page.screenshot(path=out / f"job-{theme}-{w}.png")
            page.click("#cancel"); assert page.inner_text("#cancel") == "İptal ediliyor"
            assert page.evaluate("sock.sent.at(-1)") == {"type": "request", "action": "cancel"}
            msg(page, {"type": "progress", "job": "Düğün kurgusu", "pct": 100, "text": "Kurgu hazır"})
            assert not page.is_visible("#cancel")
            msg(page, {"type": "warnings", "items": FIXES})
            assert page.inner_text("#fixCount") == "3 yer kaldı"
            page.click(".fix-go >> nth=0"); page.wait_for_timeout(30)
            assert page.evaluate("played.at(-1)") == ["set_playhead", {"time": 95.4, "sequence": None}]
            page.click(".box-hit >> nth=0"); assert page.inner_text("#fixCount") == "2 yer kaldı"
            check(page, w); page.set_viewport_size({"width": w, "height": 860}); page.screenshot(path=out / f"fixes-{theme}-{w}.png")
            page.click("#helpToggle") if not page.is_visible("#examples") else None
            page.click(".example >> nth=3"); assert "Müziği" in page.evaluate("copied")
            page.click("#diagnose"); page.wait_for_timeout(50); assert "connected" in page.evaluate("copied")
            page.reload(); page.wait_for_timeout(100); assert page.inner_text("#fixCount") == "2 yer kaldı"
            assert not errors, errors
    page = b.new_page(); go(page, "x", offline=True); page.evaluate("sock.onclose({code: 4003})"); page.screenshot(path=out / "rejected.png")
    b.close()
print("render ok")
