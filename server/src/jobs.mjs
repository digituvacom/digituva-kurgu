import { CancelledError, UserError, log, round } from './util.mjs';

/** Background jobs: MCP calls return immediately, Claude polls job_status. */
export class Jobs {
  #jobs = new Map(); #n = 0;
  constructor({ onProgress } = {}) { this.onProgress = onProgress; }
  start(type, fn, { exclusive = false } = {}) {
    if (exclusive) {
      const busy = this.active().find((j) => j.exclusive);
      if (busy) throw new UserError(`Zaten çalışan bir iş var (${busy.id}). Bitmesini bekleyin ya da job_cancel ile iptal edin.`, 'MESGUL');
    }
    const ac = new AbortController();
    const job = { id: `is-${++this.#n}`, type, exclusive, state: 'çalışıyor', pct: 0, text: 'Başlıyor', result: null, error: null, startedAt: Date.now(), finishedAt: null, ac };
    let lastSent = 0; let lastText = '';
    const progress = (pct, text) => {
      if (job.state !== 'çalışıyor') return;
      job.pct = Math.max(job.pct, Math.min(99, round(pct, 0))); if (text) job.text = text;
      const now = Date.now();
      if (now - lastSent > 250 || job.text !== lastText) { lastSent = now; lastText = job.text; this.#emit(job); }
    };
    job.done = (async () => {
      try {
        const r = await fn({ signal: ac.signal, progress, job });
        if (ac.signal.aborted) throw new CancelledError();
        Object.assign(job, { result: r, state: 'bitti', pct: 100, text: 'Tamamlandı' });
      } catch (e) {
        const cancelled = ac.signal.aborted || e instanceof CancelledError;
        Object.assign(job, { state: cancelled ? 'iptal' : 'hata', error: cancelled ? 'İşlem iptal edildi.' : e.message, code: e.code, text: cancelled ? 'İptal edildi' : `Hata: ${e.message}` });
        if (!cancelled && !(e instanceof UserError)) log(e.stack);
      }
      job.finishedAt = Date.now(); this.#emit(job);
      return job;
    })();
    this.#jobs.set(job.id, job);
    // keep only the latest finished jobs
    const old = [...this.#jobs.values()].filter((j) => j.finishedAt); while (old.length > 30) this.#jobs.delete(old.shift().id);
    return job;
  }
  #emit(job) { try { this.onProgress?.(job); } catch { /* panel gone */ } }
  get(id) {
    const j = id ? this.#jobs.get(id) : [...this.#jobs.values()].at(-1);
    if (!j) throw new UserError(id ? `Böyle bir iş yok: ${id}` : 'Henüz başlatılmış bir iş yok.', 'IS_YOK');
    return j;
  }
  active() { return [...this.#jobs.values()].filter((j) => j.state === 'çalışıyor'); }
  async wait(job, ms) {
    let t; await Promise.race([job.done, new Promise((r) => { t = setTimeout(r, ms); })]); clearTimeout(t); return job;
  }
  /** Aborting the signal kills every child process the job started. */
  cancel(id) { const j = this.get(id); if (j.state === 'çalışıyor') { j.text = 'İptal ediliyor'; j.ac.abort(); } return j; }
  cancelAll() { for (const j of this.active()) this.cancel(j.id); }
  view(j) {
    return { job_id: j.id, tur: j.type, durum: j.state, yuzde: j.pct, adim: j.text, sure_sn: Math.round(((j.finishedAt ?? Date.now()) - j.startedAt) / 1000), ...(j.error ? { hata: j.error } : {}), ...(j.state === 'bitti' ? { sonuc: j.result } : {}) };
  }
}
