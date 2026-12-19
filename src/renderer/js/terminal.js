import { api, el, icon, basename, bus } from './util.js';
import { toast } from './ui.js';

const THEMES = {
  'aether-neon': { background: '#070a12', foreground: '#d7e0f5', cursor: '#22d3ee', cursorAccent: '#070a12', selectionBackground: '#22d3ee44',
    black: '#1b2236', red: '#ff6b8b', green: '#7ee787', yellow: '#ffcb6b', blue: '#82aaff', magenta: '#c792ea', cyan: '#5ed8ff', white: '#d7e0f5',
    brightBlack: '#56627f', brightRed: '#ff8fa6', brightGreen: '#a5f3a1', brightYellow: '#ffe08a', brightBlue: '#a8c4ff', brightMagenta: '#ddb3ff', brightCyan: '#9be9ff', brightWhite: '#ffffff' },
  'aether-violet': { background: '#0c0918', foreground: '#e4dcff', cursor: '#c4b5fd', cursorAccent: '#0c0918', selectionBackground: '#a78bfa44',
    black: '#221a3d', red: '#ff5c8a', green: '#50fa7b', yellow: '#f1fa8c', blue: '#8be9fd', magenta: '#ff79c6', cyan: '#8be9fd', white: '#e4dcff',
    brightBlack: '#6f6494', brightRed: '#ff8fae', brightGreen: '#8bffab', brightYellow: '#fcffb8', brightBlue: '#b4f3ff', brightMagenta: '#ffa7da', brightCyan: '#b4f3ff', brightWhite: '#ffffff' },
  'aether-light': { background: '#f7f9fe', foreground: '#1c2333', cursor: '#4f46e5', cursorAccent: '#ffffff', selectionBackground: '#4f46e533',
    black: '#1c2333', red: '#d1243f', green: '#1a7f37', yellow: '#9a6700', blue: '#2453d6', magenta: '#8b2fc9', cyan: '#0e7490', white: '#6b7280',
    brightBlack: '#57606a', brightRed: '#e5484d', brightGreen: '#2da44e', brightYellow: '#bf8700', brightBlue: '#4f6bff', brightMagenta: '#a855f7', brightCyan: '#0891b2', brightWhite: '#1c2333' },
};

export class TerminalManager {
  constructor(app) {
    this.app = app;
    this.host = document.getElementById('terminal-host');
    this.tabsEl = document.getElementById('term-tabs');
    this.terms = []; // {key, id(pty), term, fit, el, title, kind, exited, onExit}
    this.active = null;
    this.counter = 0;
    api.on('pty:data', ({ id, data }) => {
      const t = this.terms.find((x) => x.id === id);
      if (t) { t.term.write(data); if (t.onData) t.onData(data); }
    });
    api.on('pty:exit', ({ id, code }) => {
      const t = this.terms.find((x) => x.id === id);
      if (!t) return;
      t.exited = true;
      t.exitCode = code;
      if (t.onExit) t.onExit(code);
      if (t.kind === 'shell') {
        this.dispose(t);
      } else this.renderTabs();
    });
    new ResizeObserver(() => this.fitActive()).observe(this.host);
  }

  theme() { return THEMES[this.app.settings['workbench.theme']] || THEMES['aether-neon']; }

  applySettings() {
    for (const t of this.terms) {
      t.term.options.theme = this.theme();
      t.term.options.fontSize = this.app.settings['terminal.fontSize'] || 13;
      t.term.options.fontFamily = this.app.settings['editor.fontFamily'];
    }
    this.fitActive();
  }

  makeXterm() {
    const term = new window.Terminal({
      fontFamily: this.app.settings['editor.fontFamily'],
      fontSize: this.app.settings['terminal.fontSize'] || 13,
      lineHeight: 1.15,
      cursorBlink: true,
      cursorStyle: 'bar',
      allowProposedApi: true,
      scrollback: 10000,
      theme: this.theme(),
      macOptionIsMeta: true,
    });
    const fit = new window.FitAddon.FitAddon();
    term.loadAddon(fit);
    try { term.loadAddon(new window.WebLinksAddon.WebLinksAddon((_e, uri) => api.call('shell:openExternal', uri).catch(() => {}))); } catch (_) { /* optional */ }
    // Ctrl+Shift+C / Ctrl+Shift+V copy & paste, like GNOME Terminal.
    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyC') { const s = term.getSelection(); if (s) api.call('clipboard:write', s); return false; }
      if (e.ctrlKey && e.shiftKey && e.code === 'KeyV') { navigator.clipboard.readText().then((txt) => term.paste(txt)).catch(() => {}); return false; }
      if (e.ctrlKey && (e.code === 'KeyP' || e.code === 'KeyB' || e.code === 'KeyJ') && !e.shiftKey && !e.altKey) return false; // let app shortcuts through
      if (e.key === 'F5') return false;
      return true;
    });
    return { term, fit };
  }

  /** opts: {cwd, command, title, kind:'shell'|'run'|'task', reuseKey} */
  async create(opts = {}) {
    if (!this.app.ptyOk) { toast('The terminal backend failed to load, so terminals are unavailable.', 'error'); return null; }
    this.app.showPanel('terminal');
    const { term, fit } = this.makeXterm();
    const box = el('div', { class: 'term-box' });
    this.host.append(box);
    term.open(box);
    try { fit.fit(); } catch (_) { /* hidden */ }
    if (opts.banner) term.write(opts.banner);
    const key = ++this.counter;
    const entry = { key, id: null, term, fit, el: box, title: opts.title || 'bash', kind: opts.kind || 'shell', exited: false, onExit: opts.onExit, onData: opts.onData };
    this.terms.push(entry);
    let res;
    try {
      res = await api.call('pty:create', { cwd: opts.cwd || this.app.folder || this.app.home, cols: term.cols, rows: term.rows, command: opts.command });
    } catch (e) {
      term.write(`\r\n\x1b[31mCould not start terminal: ${e.message}\x1b[0m\r\n`);
      entry.exited = true;
      this.activate(key);
      return entry;
    }
    entry.id = res.id;
    if (!opts.title) entry.title = basename(res.shell);
    term.onData((d) => { if (!entry.exited) api.ptyWrite(entry.id, d); });
    term.onResize(({ cols, rows }) => { if (!entry.exited) api.ptyResize(entry.id, cols, rows); });
    term.onTitleChange((t) => { if (entry.kind === 'shell' && t) { entry.title = t.length > 28 ? '…' + t.slice(-27) : t; this.renderTabs(); } });
    this.activate(key);
    if (opts.focus !== false) term.focus();
    return entry;
  }

  activate(key) {
    this.active = key;
    for (const t of this.terms) t.el.hidden = t.key !== key;
    this.renderTabs();
    requestAnimationFrame(() => this.fitActive());
  }

  fitActive() {
    const t = this.terms.find((x) => x.key === this.active);
    if (!t || !this.host.offsetParent) return;
    try { t.fit.fit(); } catch (_) { /* not visible */ }
  }

  focusActive() { const t = this.terms.find((x) => x.key === this.active); if (t) t.term.focus(); }

  kill(key = this.active) {
    const t = this.terms.find((x) => x.key === key);
    if (!t) return;
    if (t.id && !t.exited) api.call('pty:kill', t.id).catch(() => {});
    this.dispose(t);
  }

  dispose(t) {
    const i = this.terms.indexOf(t);
    if (i < 0) return;
    this.terms.splice(i, 1);
    try { t.term.dispose(); } catch (_) { /* ignore */ }
    t.el.remove();
    if (this.active === t.key) {
      const next = this.terms[Math.min(i, this.terms.length - 1)];
      this.active = next ? next.key : null;
      if (next) this.activate(next.key);
    }
    this.renderTabs();
    bus.emit('terminal:closed', t);
  }

  renderTabs() {
    this.tabsEl.innerHTML = '';
    for (const t of this.terms) {
      const b = el('button', { class: `term-tab ${t.key === this.active ? 'active' : ''} ${t.kind} ${t.exited ? 'exited' : ''}`, title: t.title },
        el('span', { class: 'tt-ico', html: icon(t.kind === 'run' ? 'play' : t.kind === 'task' ? 'cube' : t.kind === 'claude' ? 'sparkle' : 'terminal') }),
        el('span', { class: 'tt-name', text: t.title }),
        t.exited && t.kind !== 'shell' ? el('span', { class: `tt-code ${t.exitCode === 0 ? 'ok' : 'bad'}`, text: t.exitCode === 0 ? '✓' : '✗' }) : null,
        el('span', { class: 'tt-close', html: icon('x'), title: 'Close' }));
      b.addEventListener('click', (e) => { if (e.target.closest('.tt-close')) this.kill(t.key); else { this.app.showPanel('terminal'); this.activate(t.key); t.term.focus(); } });
      b.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); this.kill(t.key); } });
      this.tabsEl.append(b);
    }
  }

  killAll() { for (const t of [...this.terms]) this.kill(t.key); }

  /** Run a command in a visible terminal (used by installers and the Run button). */
  async runCommand(command, { title, cwd, kind = 'task', reuse, onExit, onData, banner } = {}) {
    if (reuse) {
      const prev = this.terms.find((t) => t.reuse === reuse);
      if (prev) this.kill(prev.key);
    }
    const t = await this.create({ command, title, cwd, kind, onExit, onData, banner });
    if (t) t.reuse = reuse;
    return t;
  }
}
