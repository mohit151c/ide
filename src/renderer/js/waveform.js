// Built-in VCD waveform viewer: parses Value Change Dump files written by
// $dumpfile/$dumpvars (Icarus, Verilator --trace, commercial simulators).
import { api, el, icon, basename } from './util.js';

export function parseVcd(text) {
  const signals = new Map(); // id -> {id, name, scope, width, type, changes: [[t, v]]}
  const list = [];
  const scope = [];
  let timescale = '';
  let i = 0;
  const n = text.length;
  const tokens = () => {
    // header tokenizer
    while (i < n && /\s/.test(text[i])) i++;
    const s = i;
    while (i < n && !/\s/.test(text[i])) i++;
    return text.slice(s, i);
  };
  // ---- header
  for (;;) {
    const tok = tokens();
    if (!tok) break;
    if (tok === '$scope') { tokens(); scope.push(tokens()); skipEnd(); }
    else if (tok === '$upscope') { scope.pop(); skipEnd(); }
    else if (tok === '$timescale') { const parts = []; for (let t = tokens(); t && t !== '$end'; t = tokens()) parts.push(t); timescale = parts.join(''); }
    else if (tok === '$var') {
      const type = tokens(); const width = parseInt(tokens(), 10) || 1; const id = tokens(); let name = tokens();
      for (let t = tokens(); t && t !== '$end'; t = tokens()) name += t.startsWith('[') ? t : ' ' + t;
      const sig = { key: list.length, id, name, scope: scope.join('.'), width, type, changes: [] };
      list.push(sig);
      if (!signals.has(id)) signals.set(id, []);
      signals.get(id).push(sig);
    } else if (tok === '$enddefinitions') { skipEnd(); break; }
    else if (tok.startsWith('$')) skipEnd();
  }
  function skipEnd() { for (let t = tokens(); t && t !== '$end'; t = tokens()); }
  // ---- body
  let time = 0;
  let maxTime = 0;
  const lines = text.slice(i).split('\n');
  const push = (id, v) => {
    const sigs = signals.get(id);
    if (!sigs) return;
    for (const s of sigs) {
      const last = s.changes[s.changes.length - 1];
      if (last && last[0] === time) last[1] = v;
      else if (!last || last[1] !== v) s.changes.push([time, v]);
    }
  };
  for (let raw of lines) {
    raw = raw.trim();
    if (!raw) continue;
    const c = raw[0];
    if (c === '#') { time = Number(raw.slice(1)); if (time > maxTime) maxTime = time; }
    else if (c === '$') { /* $dumpvars, $end, $comment ... */ }
    else if (c === 'b' || c === 'B' || c === 'r' || c === 'R') {
      const sp = raw.indexOf(' ');
      if (sp > 0) push(raw.slice(sp + 1).trim(), (c === 'r' || c === 'R' ? 'r' : '') + raw.slice(1, sp).toLowerCase());
    } else if ('01xzXZuUwWlLhH-'.includes(c)) push(raw.slice(1).trim(), c.toLowerCase());
    else {
      // some writers put several tokens per line
      for (const t of raw.split(/\s+/)) if (t.startsWith('#')) { time = Number(t.slice(1)); if (time > maxTime) maxTime = time; }
    }
  }
  return { signals: list, timescale, maxTime };
}

function valueAt(sig, t) {
  const ch = sig.changes;
  let lo = 0; let hi = ch.length - 1; let ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (ch[mid][0] <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans >= 0 ? ch[ans][1] : 'x';
}

function fmt(v, width, radix) {
  if (v.startsWith('r')) return v.slice(1);
  if (width === 1) return v;
  if (/[xz]/.test(v)) return /^x+$/.test(v) ? 'x' : /^z+$/.test(v) ? 'z' : v;
  const bin = v.replace(/^0+(?=.)/, '');
  if (radix === 'bin') return bin;
  try {
    const big = BigInt('0b' + bin);
    if (radix === 'dec') return big.toString(10);
    return big.toString(16).toUpperCase();
  } catch (_) { return v; }
}

export class WaveformView {
  constructor(app, file) {
    this.app = app;
    this.file = file;
    this.data = null;
    this.shown = [];
    this.radix = 'hex';
    this.t0 = 0; this.t1 = 1;
    this.cursor = null;
    this.root = el('div', { class: 'wave' });
    this.reloadTimer = null;
    this.build();
    this.load();
  }

  build() {
    const bar = el('div', { class: 'wave-bar' },
      el('span', { class: 'wave-title', html: `${icon('wave')} <b>${basename(this.file)}</b>` }),
      this.info = el('span', { class: 'muted wave-info' }),
      el('span', { class: 'grow' }),
      this.radixSel = el('select', { class: 'select sm', title: 'Number format for buses' }, el('option', { value: 'hex' }, 'Hex'), el('option', { value: 'dec' }, 'Decimal'), el('option', { value: 'bin' }, 'Binary')),
      el('button', { class: 'icon-btn', title: 'Zoom in', html: icon('zoomin'), onclick: () => this.zoom(0.5) }),
      el('button', { class: 'icon-btn', title: 'Zoom out', html: icon('zoomout'), onclick: () => this.zoom(2) }),
      el('button', { class: 'icon-btn', title: 'Zoom to fit', html: icon('fit'), onclick: () => this.fit() }),
      el('button', { class: 'icon-btn', title: 'Reload', html: icon('refresh'), onclick: () => this.load() }),
      el('button', { class: 'btn sm', title: 'Open in GTKWave', onclick: () => api.call('tool:openGtkwave', this.file).catch((e) => this.app.toast(e.message, 'warn')) }, 'GTKWave'));
    this.radixSel.addEventListener('change', () => { this.radix = this.radixSel.value; this.draw(); });
    this.filter = el('input', { class: 'input sm', placeholder: 'Filter signals…', spellcheck: 'false' });
    this.filter.addEventListener('input', () => this.renderTree());
    this.tree = el('div', { class: 'wave-tree' });
    this.names = el('div', { class: 'wave-names' });
    this.canvas = el('canvas', { class: 'wave-canvas' });
    this.canvasWrap = el('div', { class: 'wave-canvas-wrap' }, this.canvas);
    const left = el('div', { class: 'wave-left' }, this.filter, this.tree);
    const right = el('div', { class: 'wave-right' }, this.names, this.canvasWrap);
    this.root.append(bar, el('div', { class: 'wave-body' }, left, right));
    this.canvasWrap.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.shiftKey) {
        const rect = this.canvas.getBoundingClientRect();
        const frac = (e.clientX - rect.left) / rect.width;
        this.zoom(e.deltaY > 0 ? 1.25 : 0.8, frac);
      } else this.pan((e.deltaX || e.deltaY) / this.canvas.clientWidth);
    }, { passive: false });
    let drag = null;
    this.canvasWrap.addEventListener('mousedown', (e) => { drag = { x: e.clientX, t0: this.t0, t1: this.t1, moved: false }; });
    window.addEventListener('mousemove', this.onMove = (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (Math.abs(dx) > 3) drag.moved = true;
      const span = drag.t1 - drag.t0;
      const dt = -dx / this.canvas.clientWidth * span;
      this.t0 = drag.t0 + dt; this.t1 = drag.t1 + dt; this.clamp(); this.draw();
    });
    window.addEventListener('mouseup', this.onUp = (e) => {
      if (drag && !drag.moved && e.target === this.canvas) {
        const rect = this.canvas.getBoundingClientRect();
        this.cursor = this.t0 + (e.clientX - rect.left) / rect.width * (this.t1 - this.t0);
        this.draw();
      }
      drag = null;
    });
    this.ro = new ResizeObserver(() => this.draw());
  }

  mount() { this.ro.observe(this.canvasWrap); requestAnimationFrame(() => this.draw()); }

  dispose() {
    this.ro.disconnect();
    window.removeEventListener('mousemove', this.onMove);
    window.removeEventListener('mouseup', this.onUp);
  }

  reloadSoon() { clearTimeout(this.reloadTimer); this.reloadTimer = setTimeout(() => this.load(true), 400); }

  async load(keepView) {
    try {
      const r = await api.call('fs:readFile', this.file);
      const prevShown = this.shown.map((s) => s.scope + '.' + s.name);
      this.data = parseVcd(r.content || '');
      const byName = new Map(this.data.signals.map((s) => [s.scope + '.' + s.name, s]));
      if (keepView && prevShown.length) this.shown = prevShown.map((k) => byName.get(k)).filter(Boolean);
      else {
        // Default view: signals of the top-most scope, up to 24.
        const scopes = [...new Set(this.data.signals.map((s) => s.scope))].sort((a, b) => a.split('.').length - b.split('.').length);
        const top = scopes[0];
        this.shown = this.data.signals.filter((s) => s.scope === top).slice(0, 24);
        if (this.shown.length < 4) this.shown = this.data.signals.slice(0, 24);
      }
      this.info.textContent = `${this.data.signals.length} signals · end ${this.data.maxTime}${this.data.timescale ? ' × ' + this.data.timescale : ''}`;
      if (!keepView) this.fit();
      this.renderTree();
      this.draw();
    } catch (e) {
      this.info.textContent = 'Could not read waveform: ' + e.message;
    }
  }

  renderTree() {
    if (!this.data) return;
    const q = this.filter.value.trim().toLowerCase();
    this.tree.innerHTML = '';
    const groups = new Map();
    for (const s of this.data.signals) {
      if (q && !(s.scope + '.' + s.name).toLowerCase().includes(q)) continue;
      if (!groups.has(s.scope)) groups.set(s.scope, []);
      groups.get(s.scope).push(s);
    }
    for (const [scope, sigs] of groups) {
      this.tree.append(el('div', { class: 'wave-scope', text: scope || '(root)' }));
      for (const s of sigs) {
        const on = this.shown.includes(s);
        const row = el('label', { class: `wave-sig ${on ? 'on' : ''}` },
          el('input', { type: 'checkbox', checked: on }),
          el('span', { text: s.name }), s.width > 1 ? el('span', { class: 'muted', text: ` [${s.width}]` }) : null);
        row.querySelector('input').addEventListener('change', (e) => {
          if (e.target.checked) { if (!this.shown.includes(s)) this.shown.push(s); } else this.shown = this.shown.filter((x) => x !== s);
          row.classList.toggle('on', e.target.checked);
          this.draw();
        });
        this.tree.append(row);
      }
    }
  }

  fit() { if (!this.data) return; this.t0 = 0; this.t1 = Math.max(1, this.data.maxTime) * 1.02; this.draw(); }
  clamp() {
    const max = Math.max(1, this.data ? this.data.maxTime : 1) * 1.05;
    const span = this.t1 - this.t0;
    if (this.t0 < 0) { this.t0 = 0; this.t1 = span; }
    if (this.t1 > max && span < max) { this.t1 = max; this.t0 = max - span; }
  }
  zoom(f, frac = 0.5) {
    const span = this.t1 - this.t0;
    const center = this.t0 + span * frac;
    const ns = Math.max(1, Math.min(span * f, (this.data ? this.data.maxTime : 1) * 1.05));
    this.t0 = center - ns * frac; this.t1 = this.t0 + ns; this.clamp(); this.draw();
  }
  pan(frac) { const span = this.t1 - this.t0; this.t0 += span * frac; this.t1 += span * frac; this.clamp(); this.draw(); }

  draw() {
    const c = this.canvas;
    const wrap = this.canvasWrap;
    if (!wrap.clientWidth) return;
    const ROW = 28; const AXIS = 26;
    const w = wrap.clientWidth; const h = Math.max(wrap.clientHeight, AXIS + this.shown.length * ROW + 10);
    const dpr = window.devicePixelRatio || 1;
    c.width = w * dpr; c.height = h * dpr; c.style.width = w + 'px'; c.style.height = h + 'px';
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const css = getComputedStyle(document.documentElement);
    const col = (v, d) => (css.getPropertyValue(v).trim() || d);
    const fg = col('--text', '#d7e0f5'); const muted = col('--text-dim', '#6b7a99'); const accent = col('--accent', '#22d3ee');
    const accent2 = col('--accent-2', '#a78bfa'); const grid = col('--wave-grid', 'rgba(120,150,220,.12)');
    g.clearRect(0, 0, w, h);
    g.font = '11px "JetBrains Mono", monospace';
    const span = this.t1 - this.t0 || 1;
    const X = (t) => (t - this.t0) / span * w;
    // axis
    const step = niceStep(span / Math.max(2, w / 110));
    g.fillStyle = muted; g.strokeStyle = grid; g.lineWidth = 1;
    for (let t = Math.ceil(this.t0 / step) * step; t <= this.t1; t += step) {
      const x = Math.round(X(t)) + 0.5;
      g.beginPath(); g.moveTo(x, AXIS - 6); g.lineTo(x, h); g.stroke();
      g.fillText(String(+t.toPrecision(6)), x + 3, 14);
    }
    this.names.innerHTML = '';
    this.names.style.paddingTop = AXIS + 'px';
    this.shown.forEach((s, idx) => {
      const y = AXIS + idx * ROW;
      const top = y + 6; const bot = y + ROW - 6; const mid = (top + bot) / 2;
      const cursorVal = this.cursor != null ? fmt(valueAt(s, this.cursor), s.width, this.radix) : '';
      this.names.append(el('div', { class: 'wave-name', title: s.scope + '.' + s.name },
        el('span', { class: 'wn', text: s.name }), el('span', { class: 'wv', text: cursorVal })));
      const ch = s.changes;
      // first visible change index
      let k = 0; let lo = 0; let hi = ch.length - 1;
      while (lo <= hi) { const m2 = (lo + hi) >> 1; if (ch[m2][0] <= this.t0) { k = m2; lo = m2 + 1; } else hi = m2 - 1; }
      g.lineWidth = 1.5;
      for (; k < ch.length; k++) {
        const [t, v] = ch[k];
        const tn = k + 1 < ch.length ? ch[k + 1][0] : Math.max(this.data.maxTime, this.t1);
        if (t > this.t1) break;
        const x0 = Math.max(0, X(t)); const x1 = Math.min(w, X(tn));
        if (x1 < 0) continue;
        const unknown = /[xz]/.test(v);
        if (s.width === 1 && !v.startsWith('r')) {
          g.strokeStyle = unknown ? '#ff6b8b' : accent;
          const yy = v === '1' || v === 'h' ? top : v === '0' || v === 'l' ? bot : mid;
          g.beginPath();
          if (k > 0 && X(t) >= 0) { g.moveTo(x0, top); g.lineTo(x0, bot); }
          g.moveTo(x0, yy); g.lineTo(x1, yy); g.stroke();
          if (v === '1') { g.fillStyle = accent + '22'; g.fillRect(x0, top, x1 - x0, bot - top); }
        } else {
          g.strokeStyle = unknown ? '#ff6b8b' : accent2;
          g.fillStyle = unknown ? 'rgba(255,107,139,.12)' : accent2 + '1f';
          const e = Math.min(4, (x1 - x0) / 2);
          g.beginPath();
          g.moveTo(x0, mid); g.lineTo(x0 + e, top); g.lineTo(x1 - e, top); g.lineTo(x1, mid); g.lineTo(x1 - e, bot); g.lineTo(x0 + e, bot); g.closePath();
          g.fill(); g.stroke();
          const label = fmt(v, s.width, this.radix);
          const room = x1 - x0 - 10;
          if (room > 14) {
            g.fillStyle = fg;
            let txt = label;
            while (txt.length > 1 && g.measureText(txt).width > room) txt = txt.slice(0, -2) + '…';
            g.fillText(txt, x0 + 6, mid + 4);
          }
        }
      }
    });
    if (this.cursor != null) {
      const x = Math.round(X(this.cursor)) + 0.5;
      g.strokeStyle = '#ffcb6b'; g.lineWidth = 1; g.setLineDash([4, 3]);
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#ffcb6b'; g.fillText(String(Math.round(this.cursor)), x + 4, AXIS - 2);
    }
    if (!this.shown.length) { g.fillStyle = muted; g.font = '13px sans-serif'; g.fillText('Tick signals on the left to show them here.', 20, AXIS + 30); }
  }
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
  for (const m of [1, 2, 5, 10]) if (m * p >= raw) return m * p;
  return 10 * p;
}
