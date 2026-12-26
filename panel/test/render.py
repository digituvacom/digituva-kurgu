"""Renders the real panel in Chromium with a stub host. Usage: render.py OUTDIR"""
import http.server, functools, pathlib, sys, threading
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
    if (name === 'commands.js') return { VERSION: '1.0.0', hostInfo: () => ({ version: '27.0.0' }), run: async (cmd, args) => { played.push([cmd, args]); return { ok: true, result: { panel: '1.0.0' } }; } };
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
    over = page.evaluate("() => [...document.querySelectorAll('.panel *')].filter(e => e.offsetParent && e.getBoundingClientRect().right > innerWidth + 1).map(e => e.className)")
    assert not over, over
    wide = page.evaluate("() => [...document.querySelectorAll('.fix-text,.recent-text,.job-text')].filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent)")
    assert not wide, wide
with sync_playwright() as p:
    b = p.chromium.launch()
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
