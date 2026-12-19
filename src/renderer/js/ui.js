import { el, esc, icon, fuzzyScore } from './util.js';

const root = () => document.getElementById('overlay-root');

export function toast(message, kind = 'info', ms = 4200, actions = []) {
  const t = el('div', { class: `toast ${kind}` }, el('span', { class: 'toast-dot' }), el('span', { class: 'toast-msg', text: message }));
  const close = () => { t.classList.remove('show'); setTimeout(() => t.remove(), 250); };
  if (actions && actions.length) {
    const row = el('span', { class: 'toast-actions' });
    for (const a of actions) row.append(el('button', { class: 'toast-btn', onclick: (e) => { e.stopPropagation(); close(); a.run(); } }, a.label));
    t.append(row);
  }
  document.getElementById('toasts').append(t);
  requestAnimationFrame(() => t.classList.add('show'));
  t.addEventListener('click', close);
  setTimeout(close, actions && actions.length ? Math.max(ms, 9000) : ms);
}

function backdrop(onClose) {
  const b = el('div', { class: 'backdrop' });
  b.addEventListener('mousedown', (e) => { if (e.target === b) onClose(); });
  root().append(b);
  requestAnimationFrame(() => b.classList.add('show'));
  return b;
}

/** Shows a dialog; resolves with the id of the button pressed (or null on Escape). */
export function dialog({ title, message, detail, buttons = [{ id: 'ok', label: 'OK', primary: true }], danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; document.removeEventListener('keydown', onKey, true); b.classList.remove('show'); setTimeout(() => b.remove(), 160); resolve(v); };
    const b = backdrop(() => finish(null));
    const btns = buttons.map((bt) => el('button', { class: `btn ${bt.primary ? (danger ? 'danger' : 'primary') : ''}`, onclick: () => finish(bt.id) }, bt.label));
    const box = el('div', { class: 'modal' },
      el('div', { class: 'modal-title', text: title || '' }),
      message ? el('div', { class: 'modal-msg', text: message }) : null,
      detail ? el('div', { class: 'modal-detail', text: detail }) : null,
      el('div', { class: 'modal-actions' }, btns));
    b.append(box);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); finish(null); }
      if (e.key === 'Enter') { e.preventDefault(); const p = buttons.find((x) => x.primary); finish(p ? p.id : null); }
    };
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => (btns.find((x) => x.classList.contains('primary') || x.classList.contains('danger')) || btns[0])?.focus(), 30);
  });
}

export function confirm(title, message, okLabel = 'OK', danger = false) {
  return dialog({ title, message, danger, buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: okLabel, primary: true }] }).then((r) => r === 'ok');
}

export function prompt({ title, value = '', placeholder = '', select, okLabel = 'OK', validate }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; b.classList.remove('show'); setTimeout(() => b.remove(), 160); resolve(v); };
    const b = backdrop(() => finish(null));
    const input = el('input', { class: 'input', value, placeholder, spellcheck: 'false' });
    const err = el('div', { class: 'modal-error' });
    const ok = () => {
      const v = input.value;
      const msg = validate ? validate(v) : null;
      if (msg) { err.textContent = msg; return; }
      finish(v);
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ok(); }
      if (e.key === 'Escape') { e.preventDefault(); finish(null); }
    });
    input.addEventListener('input', () => { err.textContent = validate ? (validate(input.value) || '') : ''; });
    b.append(el('div', { class: 'modal' }, el('div', { class: 'modal-title', text: title }), input, err,
      el('div', { class: 'modal-actions' }, el('button', { class: 'btn', onclick: () => finish(null) }, 'Cancel'), el('button', { class: 'btn primary', onclick: ok }, okLabel))));
    setTimeout(() => {
      input.focus();
      if (select) input.setSelectionRange(select[0], select[1]); else input.select();
    }, 30);
  });
}

let activeMenu = null;
export function closeMenu() { if (activeMenu) { activeMenu.remove(); activeMenu = null; document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', menuKey, true); } }
function outside(e) { if (activeMenu && !activeMenu.contains(e.target)) closeMenu(); }
function menuKey(e) {
  if (!activeMenu) return;
  const items = [...activeMenu.querySelectorAll('.menu-item:not(.disabled)')];
  const cur = items.indexOf(document.activeElement);
  if (e.key === 'Escape') { e.preventDefault(); closeMenu(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); items[(cur + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(cur - 1 + items.length) % items.length]?.focus(); }
}

/** items: [{label, keys, action, disabled, separator, icon}] */
export function contextMenu(x, y, items) {
  closeMenu();
  const m = el('div', { class: 'menu' });
  for (const it of items) {
    if (!it) continue;
    if (it.separator) { m.append(el('div', { class: 'menu-sep' })); continue; }
    const row = el('button', { class: `menu-item ${it.disabled ? 'disabled' : ''}`, tabindex: '-1' },
      el('span', { class: 'menu-icon', html: it.icon ? icon(it.icon) : '' }),
      el('span', { class: 'menu-label', text: it.label }),
      el('span', { class: 'menu-keys', text: it.keys || '' }));
    if (!it.disabled) row.addEventListener('click', () => { closeMenu(); setTimeout(() => it.action && it.action(), 0); });
    m.append(row);
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - r.width - 6) + 'px';
  m.style.top = Math.min(y, window.innerHeight - r.height - 6) + 'px';
  activeMenu = m;
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', menuKey, true); }, 0);
  return m;
}

/**
 * Quick pick list with fuzzy filter. items: [{label, description, detail, icon, value}]
 * Resolves with the chosen item, or null.
 */
export function quickPick({ placeholder = '', items, onType, initial = '', matchOnDescription = true }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; b.classList.remove('show'); setTimeout(() => b.remove(), 140); resolve(v); };
    const b = backdrop(() => finish(null));
    b.classList.add('top');
    const input = el('input', { class: 'qp-input', placeholder, spellcheck: 'false', value: initial });
    const list = el('div', { class: 'qp-list' });
    const box = el('div', { class: 'quickpick' }, input, list);
    b.append(box);
    let all = typeof items === 'function' ? [] : items;
    let shown = [];
    let sel = 0;
    const render = () => {
      const qv = input.value.trim();
      if (onType) {
        shown = onType(qv, all) || [];
      } else {
        shown = all.map((it) => ({ it, s: Math.max(fuzzyScore(qv, it.label), matchOnDescription ? fuzzyScore(qv, it.description || '') * 0.6 : 0) }))
          .filter((x) => x.s > 0).sort((a, c) => c.s - a.s).slice(0, 200).map((x) => x.it);
      }
      sel = Math.min(sel, Math.max(0, shown.length - 1));
      list.innerHTML = '';
      if (!shown.length) list.append(el('div', { class: 'qp-empty', text: 'No matching results' }));
      shown.forEach((it, i) => {
        const row = el('div', { class: `qp-item ${i === sel ? 'sel' : ''}` },
          it.icon ? el('span', { class: 'qp-icon', html: icon(it.icon) }) : null,
          el('span', { class: 'qp-label', html: highlight(it.label, qv) }),
          it.description ? el('span', { class: 'qp-desc', text: it.description }) : null,
          it.detail ? el('span', { class: 'qp-detail', text: it.detail }) : null);
        row.addEventListener('mousedown', (e) => { e.preventDefault(); finish(it); });
        row.addEventListener('mousemove', () => { if (sel !== i) { sel = i; mark(); } });
        list.append(row);
      });
    };
    const mark = () => {
      [...list.children].forEach((c, i) => c.classList.toggle('sel', i === sel));
      list.children[sel]?.scrollIntoView({ block: 'nearest' });
    };
    input.addEventListener('input', () => { sel = 0; render(); });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); mark(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); mark(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (shown[sel]) finish(shown[sel]); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(null); }
    });
    if (typeof items === 'function') {
      list.append(el('div', { class: 'qp-empty', text: 'Loading…' }));
      Promise.resolve(items()).then((v) => { all = v || []; if (!done) render(); }).catch(() => { all = []; render(); });
    } else render();
    setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 20);
  });
}

function highlight(label, q) {
  if (!q) return esc(label);
  const lq = q.toLowerCase();
  let qi = 0; let out = '';
  for (const ch of label) {
    if (qi < lq.length && ch.toLowerCase() === lq[qi]) { out += `<b>${esc(ch)}</b>`; qi++; } else out += esc(ch);
  }
  return out;
}

export function makeSash(sash, { axis, get, set, min = 120, max = 2000, onDone }) {
  sash.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const start = axis === 'x' ? e.clientX : e.clientY;
    const startSize = get();
    sash.classList.add('active');
    document.body.classList.add(axis === 'x' ? 'resizing-x' : 'resizing-y');
    const move = (ev) => {
      const d = (axis === 'x' ? ev.clientX : ev.clientY) - start;
      set(Math.max(min, Math.min(max, startSize + (sash.dataset.invert ? -d : d))));
    };
    const up = () => {
      sash.classList.remove('active');
      document.body.classList.remove('resizing-x', 'resizing-y');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
      onDone && onDone();
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
}
