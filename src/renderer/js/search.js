import { api, el, esc, icon, basename, dirname, relative, debounce, fileBadge } from './util.js';
import { confirm, toast } from './ui.js';

export class SearchView {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('view-search');
    this.opts = { caseSensitive: false, wholeWord: false, regex: false };
    this.seq = 0;
    this.build();
  }

  build() {
    this.root.innerHTML = '';
    this.root.append(el('div', { class: 'view-head' }, el('span', { class: 'view-title', text: 'Search' })));
    const toggle = (key, label, title) => {
      const b = el('button', { class: `opt-btn ${this.opts[key] ? 'on' : ''}`, title, text: label });
      b.addEventListener('click', () => { this.opts[key] = !this.opts[key]; b.classList.toggle('on', this.opts[key]); this.run(); });
      return b;
    };
    this.q = el('input', { class: 'input', placeholder: 'Search in files', spellcheck: 'false' });
    this.r = el('input', { class: 'input', placeholder: 'Replace', spellcheck: 'false' });
    this.inc = el('input', { class: 'input sm', placeholder: 'Only these extensions, e.g. .sv, .v, .cpp', spellcheck: 'false' });
    this.summary = el('div', { class: 'muted small search-summary' });
    this.results = el('div', { class: 'search-results' });
    const box = el('div', { class: 'search-box' },
      el('div', { class: 'search-row' }, this.q, el('div', { class: 'opts' }, toggle('caseSensitive', 'Aa', 'Match case'), toggle('wholeWord', 'ab', 'Whole word'), toggle('regex', '.*', 'Regular expression'))),
      el('div', { class: 'search-row' }, this.r, el('button', { class: 'btn sm', title: 'Replace all', onclick: () => this.replaceAll() }, 'Replace all')),
      this.inc);
    this.root.append(box, this.summary, this.results);
    const go = debounce(() => this.run(), 280);
    this.q.addEventListener('input', go);
    this.inc.addEventListener('input', go);
    this.q.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.run(); });
  }

  focus(text) {
    if (text) this.q.value = text;
    this.q.focus();
    this.q.select();
    if (text) this.run();
  }

  async run() {
    const query = this.q.value;
    const seq = ++this.seq;
    if (!query || !this.app.folder) { this.results.innerHTML = ''; this.summary.textContent = this.app.folder ? '' : 'Open a folder to search it.'; return; }
    this.summary.textContent = 'Searching…';
    let res;
    try { res = await api.call('fs:search', this.app.folder, query, { ...this.opts, include: this.inc.value }); } catch (e) { if (seq === this.seq) this.summary.textContent = e.message; return; }
    if (seq !== this.seq) return;
    this.render(res);
  }

  render(res) {
    this.results.innerHTML = '';
    const files = res.results.length;
    this.summary.textContent = res.total ? `${res.total}${res.truncated ? '+' : ''} results in ${files} file${files === 1 ? '' : 's'}` : 'No results';
    for (const r of res.results) {
      const b = fileBadge(basename(r.file), false);
      const head = el('div', { class: 'sr-file' }, el('span', { class: 'twisty open', html: icon('chevright') }), el('span', { class: `fbadge ${b.cls}`, text: b.label }),
        el('span', { class: 'sr-name', text: basename(r.file) }), el('span', { class: 'muted small', text: relative(this.app.folder, dirname(r.file)) }), el('span', { class: 'count', text: r.matches.length }));
      const list = el('div', { class: 'sr-list' });
      head.addEventListener('click', () => { list.hidden = !list.hidden; head.querySelector('.twisty').classList.toggle('open', !list.hidden); });
      for (const m of r.matches.slice(0, 200)) {
        const start = Math.max(0, m.col - 1 - 30);
        const pre = m.text.slice(start, m.col - 1);
        const hit = m.text.slice(m.col - 1, m.col - 1 + m.len);
        const post = m.text.slice(m.col - 1 + m.len, m.col - 1 + m.len + 80);
        const row = el('div', { class: 'sr-match', html: `<span class="ln">${m.line}</span>${start > 0 ? '…' : ''}${esc(pre.trimStart())}<mark>${esc(hit)}</mark>${esc(post)}` });
        row.addEventListener('click', () => this.app.editors.open(r.file, { line: m.line, col: m.col, len: m.len }));
        list.append(row);
      }
      this.results.append(head, list);
    }
  }

  async replaceAll() {
    if (!this.q.value || !this.app.folder) return;
    const ok = await confirm('Replace in all files?', `Replace every match of "${this.q.value}" with "${this.r.value}" across the folder. Open files with unsaved changes are skipped by the editor until you reload them.`, 'Replace all', true);
    if (!ok) return;
    try {
      const r = await api.call('fs:replaceAll', this.app.folder, this.q.value, this.r.value, { ...this.opts, include: this.inc.value });
      toast(`Replaced in ${r.files} file(s).`, 'success');
      this.run();
    } catch (e) { toast(e.message, 'error'); }
  }
}
