import { api, el, esc, icon, basename, dirname, extname, relative, languageFor, LANG_NAMES, bus, fileBadge } from './util.js';
import { dialog, toast, contextMenu } from './ui.js';
import { WaveformView } from './waveform.js';

const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.webp', '.ico', '.svg']);
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.bmp': 'image/bmp', '.webp': 'image/webp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml' };

export class EditorManager {
  constructor(app, monaco) {
    this.app = app;
    this.monaco = monaco;
    this.tabs = [];
    this.active = null;
    this.tabsEl = document.getElementById('tabs');
    this.crumbs = document.getElementById('breadcrumbs');
    this.host = document.getElementById('editor-host');
    this.special = document.getElementById('special-host');
    this.welcome = document.getElementById('welcome');
    this.autoSaveTimer = null;
    this.editor = monaco.editor.create(this.host, this.editorOptions(), {});
    this.diffEditor = null;
    this.editor.onDidChangeCursorPosition(() => this.updateStatus());
    this.editor.onDidChangeCursorSelection(() => this.updateStatus());
    this.editor.onDidBlurEditorText(() => { if (this.app.settings['files.autoSave'] === 'onFocusChange') this.saveAll(true); });
    this.registerEditorActions();
    new ResizeObserver(() => { this.editor.layout(); if (this.diffEditor) this.diffEditor.layout(); }).observe(document.getElementById('editor-stack'));
    this.render();
  }

  editorOptions() {
    const s = this.app.settings;
    return {
      theme: s['workbench.theme'] || 'aether-neon',
      fontSize: s['editor.fontSize'],
      fontFamily: s['editor.fontFamily'],
      fontLigatures: !!s['editor.fontLigatures'],
      tabSize: s['editor.tabSize'],
      insertSpaces: s['editor.insertSpaces'],
      wordWrap: s['editor.wordWrap'],
      minimap: { enabled: !!s['editor.minimap'], renderCharacters: false, scale: 1 },
      lineNumbers: s['editor.lineNumbers'],
      renderWhitespace: s['editor.renderWhitespace'],
      cursorSmoothCaretAnimation: s['editor.cursorSmoothCaretAnimation'],
      cursorBlinking: 'smooth',
      smoothScrolling: !!s['editor.smoothScrolling'],
      bracketPairColorization: { enabled: !!s['editor.bracketPairColorization'] },
      guides: { bracketPairs: 'active', indentation: true },
      automaticLayout: false,
      padding: { top: 10, bottom: 10 },
      scrollBeyondLastLine: true,
      stickyScroll: { enabled: true },
      fixedOverflowWidgets: true,
      mouseWheelZoom: true,
      linkedEditing: true,
      renderLineHighlight: 'all',
      roundedSelection: true,
      'semanticHighlighting.enabled': true,
      suggest: { preview: true, showStatusBar: true },
      inlineSuggest: { enabled: true },
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10, useShadows: false },
      overviewRulerBorder: false,
    };
  }

  applySettings() {
    this.monaco.editor.setTheme(this.app.settings['workbench.theme'] || 'aether-neon');
    this.editor.updateOptions(this.editorOptions());
    for (const t of this.tabs) if (t.model) t.model.updateOptions({ tabSize: this.app.settings['editor.tabSize'], insertSpaces: this.app.settings['editor.insertSpaces'] });
    if (this.diffEditor) this.diffEditor.updateOptions({ fontSize: this.app.settings['editor.fontSize'] });
  }

  registerEditorActions() {
    const m = this.monaco;
    this.editor.addAction({ id: 'aether.askClaude', label: 'Ask Claude about selection', contextMenuGroupId: '0_aether', contextMenuOrder: 1,
      keybindings: [m.KeyMod.CtrlCmd | m.KeyMod.Shift | m.KeyCode.KeyL], run: () => this.app.chat.addSelectionContext(true) });
    this.editor.addAction({ id: 'aether.explainClaude', label: 'Claude: explain this code', contextMenuGroupId: '0_aether', contextMenuOrder: 2,
      run: () => this.app.chat.quickAsk('Explain this code clearly and point out any bugs.') });
    this.editor.addAction({ id: 'aether.fixClaude', label: 'Claude: fix problems in this file', contextMenuGroupId: '0_aether', contextMenuOrder: 3,
      run: () => this.app.chat.quickAsk('Find and fix the bugs in this file. Edit the file directly.', true) });
    this.editor.addAction({ id: 'aether.run', label: 'Run this file', contextMenuGroupId: '0_aether', contextMenuOrder: 4, run: () => this.app.runner.run() });
  }

  get activeTab() { return this.tabs.find((t) => t.id === this.active) || null; }
  get activePath() { const t = this.activeTab; return t && t.path; }
  findByPath(p, kind = 'file') { return this.tabs.find((t) => t.path === p && t.kind === kind); }

  async open(path, opts = {}) {
    const ext = extname(path).toLowerCase();
    if (!opts.forceText) {
      if (IMAGE_EXT.has(ext)) return this.openSpecial('image', path);
      if (ext === '.vcd') return this.openSpecial('waveform', path);
    }
    let tab = this.findByPath(path);
    if (!tab) {
      let res;
      try { res = await api.call('fs:readFile', path); } catch (e) { toast(`Can't open ${basename(path)}: ${e.message}`, 'error'); return null; }
      if (res.binary && !opts.forceText) { toast(`${basename(path)} is a binary file and can't be edited here.`, 'warn'); return null; }
      if (res.tooLarge) { toast(`${basename(path)} is too large to open (${Math.round(res.size / 1048576)} MB).`, 'warn'); return null; }
      const again = this.findByPath(path); // opened meanwhile
      if (again) tab = again;
      else {
        const uri = this.monaco.Uri.file(path);
        let model = this.monaco.editor.getModel(uri);
        if (model) model.setValue(res.content);
        else model = this.monaco.editor.createModel(res.content, languageFor(path), uri);
        model.updateOptions({ tabSize: this.app.settings['editor.tabSize'], insertSpaces: this.app.settings['editor.insertSpaces'] });
        tab = { id: 't' + Math.random().toString(36).slice(2), kind: 'file', path, model, savedVersion: model.getAlternativeVersionId(), viewState: null, mtime: res.mtime, preview: !!opts.preview };
        model.onDidChangeContent(() => this.onContentChange(tab));
        this.insertTab(tab);
        api.call('fs:watch', dirname(path)).catch(() => {});
      }
    }
    if (!opts.preview) tab.preview = false;
    this.activate(tab.id);
    if (opts.line) {
      const pos = { lineNumber: opts.line, column: opts.col || 1 };
      this.editor.setPosition(pos);
      this.editor.revealPositionInCenter(pos, 0);
      if (opts.len) this.editor.setSelection(new this.monaco.Selection(opts.line, opts.col || 1, opts.line, (opts.col || 1) + opts.len));
    }
    if (!opts.noFocus) this.editor.focus();
    return tab;
  }

  insertTab(tab) {
    // A single-click "preview" tab is replaced by the next preview, like VS Code.
    const prev = this.tabs.find((t) => t.preview && t.kind === 'file' && !this.isDirty(t));
    const idx = this.active ? this.tabs.findIndex((t) => t.id === this.active) + 1 : this.tabs.length;
    if (prev && tab.preview) {
      const i = this.tabs.indexOf(prev);
      this.tabs.splice(i, 1, tab);
      this.disposeTab(prev);
    } else this.tabs.splice(Math.max(0, idx), 0, tab);
  }

  openSpecial(kind, path, extra = {}) {
    let tab = this.tabs.find((t) => t.kind === kind && t.path === path);
    if (!tab) {
      tab = { id: 's' + Math.random().toString(36).slice(2), kind, path, ...extra };
      const idx = this.active ? this.tabs.findIndex((t) => t.id === this.active) + 1 : this.tabs.length;
      this.tabs.splice(Math.max(0, idx), 0, tab);
    }
    this.activate(tab.id);
    return tab;
  }

  activate(id) {
    const cur = this.activeTab;
    if (cur && cur.kind === 'file' && cur.id !== id) cur.viewState = this.editor.saveViewState();
    this.active = id;
    const t = this.activeTab;
    if (t && t.kind === 'file') {
      this.showEditor(true);
      this.editor.setModel(t.model);
      if (t.viewState) this.editor.restoreViewState(t.viewState);
    } else if (t) {
      this.showEditor(false);
      this.renderSpecial(t);
    } else {
      this.showEditor(false);
    }
    this.render();
    this.updateStatus();
    bus.emit('editor:active', t);
    this.app.saveSessionSoon();
  }

  showEditor(textVisible) {
    const has = this.tabs.length > 0;
    this.host.hidden = !textVisible;
    this.special.hidden = textVisible || !has;
    this.welcome.hidden = has;
    if (textVisible) requestAnimationFrame(() => this.editor.layout());
  }

  renderSpecial(t) {
    this.special.innerHTML = '';
    if (t.view && t.view.dispose && t.viewEl !== undefined) { /* rebuilt below */ }
    const wrap = el('div', { class: 'special' });
    this.special.append(wrap);
    if (t.kind === 'image') {
      wrap.classList.add('image-view');
      const img = el('img', { alt: basename(t.path) });
      api.call('fs:readFileBase64', t.path).then((b64) => { img.src = `data:${MIME[extname(t.path).toLowerCase()] || 'image/png'};base64,${b64}`; }).catch((e) => wrap.append(el('div', { class: 'muted', text: e.message })));
      wrap.append(el('div', { class: 'image-frame' }, img), el('div', { class: 'image-caption', text: t.path }));
    } else if (t.kind === 'markdown') {
      wrap.classList.add('markdown-view');
      const src = this.findByPath(t.path);
      const text = src ? src.model.getValue() : '';
      const body = el('div', { class: 'md-body' });
      body.innerHTML = window.DOMPurify.sanitize(window.marked.parse(text));
      wrap.append(body);
      if (!src) api.call('fs:readFile', t.path).then((r) => { body.innerHTML = window.DOMPurify.sanitize(window.marked.parse(r.content || '')); }).catch(() => {});
    } else if (t.kind === 'waveform') {
      wrap.classList.add('wave-wrap');
      if (!t.view) t.view = new WaveformView(this.app, t.path);
      wrap.append(t.view.root);
      t.view.mount();
    } else if (t.kind === 'settings') {
      wrap.classList.add('settings-wrap');
      wrap.append(this.app.settingsView.render());
    } else if (t.kind === 'diff') {
      wrap.classList.add('diff-wrap');
      if (!this.diffEditor) {
        this.diffHost = el('div', { class: 'diff-host' });
        this.diffEditor = this.monaco.editor.createDiffEditor(this.diffHost, { theme: this.app.settings['workbench.theme'], fontSize: this.app.settings['editor.fontSize'], renderSideBySide: true, automaticLayout: false, readOnly: false, originalEditable: false });
      }
      wrap.append(el('div', { class: 'diff-title', html: `${icon('diff')} <b>${esc(basename(t.path))}</b> <span class="muted">HEAD ↔ working tree</span>` }), this.diffHost);
      const original = this.monaco.editor.createModel(t.original || '', languageFor(t.path));
      const open = this.findByPath(t.path);
      const modified = open ? open.model : this.monaco.editor.createModel(t.modified || '', languageFor(t.path));
      const old = this.diffEditor.getModel();
      this.diffEditor.setModel({ original, modified });
      if (old) { old.original.dispose(); if (!this.tabs.some((x) => x.model === old.modified)) old.modified.dispose(); }
      requestAnimationFrame(() => this.diffEditor.layout());
    }
  }

  onContentChange(tab) {
    if (tab.preview) { tab.preview = false; }
    this.render();
    const mode = this.app.settings['files.autoSave'];
    if (mode === 'afterDelay') {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = setTimeout(() => this.saveAll(true), this.app.settings['files.autoSaveDelay'] || 1000);
    }
    const md = this.tabs.find((t) => t.kind === 'markdown' && t.path === tab.path);
    if (md && this.active === md.id) this.renderSpecial(md);
  }

  isDirty(t) { return t.kind === 'file' && t.model && t.model.getAlternativeVersionId() !== t.savedVersion; }
  dirtyTabs() { return this.tabs.filter((t) => this.isDirty(t)); }

  async save(tab = this.activeTab, quiet = false) {
    if (!tab || tab.kind !== 'file') return true;
    if (this.app.settings['editor.formatOnSave']) await this.format(tab, true);
    const content = tab.model.getValue();
    const version = tab.model.getAlternativeVersionId();
    try {
      const r = await api.call('fs:writeFile', tab.path, content);
      tab.savedVersion = version;
      tab.mtime = r.mtime;
      tab.diskChanged = false;
      this.render();
      bus.emit('file:saved', tab.path);
      return true;
    } catch (e) {
      if (!quiet) toast(`Couldn't save ${basename(tab.path)}: ${e.message}`, 'error', 7000);
      return false;
    }
  }

  async saveAs(tab = this.activeTab) {
    if (!tab || tab.kind !== 'file') return;
    const target = await api.call('dialog:saveAs', tab.path);
    if (!target) return;
    await api.call('fs:writeFile', target, tab.model.getValue());
    await this.open(target);
    this.app.explorer.refresh();
  }

  async saveAll(quiet = false) {
    for (const t of this.dirtyTabs()) await this.save(t, quiet);
  }

  async format(tab = this.activeTab, silent = false) {
    if (!tab || tab.kind !== 'file') return;
    const lang = tab.model.getLanguageId();
    try {
      const out = await api.call('format:document', tab.path, tab.model.getValue(), lang);
      if (typeof out === 'string') {
        if (out !== tab.model.getValue()) {
          tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text: out }], () => null);
        }
        return;
      }
    } catch (e) {
      if (!silent) toast('Formatter error: ' + e.message.split('\n')[0], 'error', 6000);
      return;
    }
    // No external formatter: try Monaco's own (JSON, CSS, HTML, JS/TS).
    if (this.activeTab === tab) {
      const action = this.editor.getAction('editor.action.formatDocument');
      if (action && action.isSupported()) { await action.run(); return; }
    }
    if (!silent) {
      const hint = { c: 'clang-format', cpp: 'clang-format', python: 'ruff or black (pip install ruff)', verilog: 'verible-verilog-format', systemverilog: 'verible-verilog-format' }[lang];
      toast(hint ? `Install ${hint} to format ${LANG_NAMES[lang] || lang} files.` : 'No formatter available for this file type.', 'warn');
    }
  }

  async close(id, { force = false } = {}) {
    const t = this.tabs.find((x) => x.id === id);
    if (!t) return true;
    if (!force && this.isDirty(t)) {
      const r = await dialog({ title: `Save changes to ${basename(t.path)}?`, message: 'Your changes will be lost if you don\'t save them.',
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'discard', label: 'Don\'t Save' }, { id: 'save', label: 'Save', primary: true }] });
      if (r === 'cancel' || r === null) return false;
      if (r === 'save' && !(await this.save(t))) return false;
    }
    const i = this.tabs.indexOf(t);
    this.tabs.splice(i, 1);
    this.disposeTab(t);
    if (this.active === id) {
      const next = this.tabs[Math.min(i, this.tabs.length - 1)];
      this.active = null;
      if (next) this.activate(next.id); else { this.editor.setModel(null); this.showEditor(false); this.render(); this.updateStatus(); bus.emit('editor:active', null); }
    } else this.render();
    this.app.saveSessionSoon();
    return true;
  }

  disposeTab(t) {
    if (t.kind === 'file' && t.model && !this.tabs.some((x) => x.model === t.model)) {
      if (this.diffEditor && this.diffEditor.getModel() && this.diffEditor.getModel().modified === t.model) this.diffEditor.setModel(null);
      t.model.dispose();
    }
    if (t.view && t.view.dispose) t.view.dispose();
  }

  async closeAll(except) {
    for (const t of [...this.tabs]) if (t.id !== except) { if (!(await this.close(t.id))) return false; }
    return true;
  }

  async closeAllForce() { for (const t of [...this.tabs]) await this.close(t.id, { force: true }); }

  /** Called when a directory we watch changes on disk (e.g. Claude edited a file). */
  async onDiskChange(dir) {
    for (const t of this.tabs.filter((x) => x.kind === 'file' && dirname(x.path) === dir)) {
      let res;
      try { res = await api.call('fs:readFile', t.path); } catch (_) {
        if (!t.deleted) { t.deleted = true; this.render(); }
        continue;
      }
      t.deleted = false;
      if (res.binary || res.tooLarge) continue;
      if (res.content === t.model.getValue()) { t.savedVersion = t.model.getAlternativeVersionId(); t.mtime = res.mtime; this.render(); continue; }
      if (this.isDirty(t)) {
        if (!t.diskChanged) { t.diskChanged = true; toast(`${basename(t.path)} changed on disk. Your unsaved edits are kept; use "Revert File" to load the disk version.`, 'warn', 7000); }
        this.render();
        continue;
      }
      const isActive = this.activeTab === t;
      const view = isActive ? this.editor.saveViewState() : null;
      t.model.pushEditOperations([], [{ range: t.model.getFullModelRange(), text: res.content }], () => null);
      t.savedVersion = t.model.getAlternativeVersionId();
      t.mtime = res.mtime;
      if (isActive && view) this.editor.restoreViewState(view);
      t.flash = Date.now();
      this.render();
    }
    for (const t of this.tabs.filter((x) => x.kind === 'waveform' && dirname(x.path) === dir)) if (t.view) t.view.reloadSoon();
  }

  async revert(tab = this.activeTab) {
    if (!tab || tab.kind !== 'file') return;
    const res = await api.call('fs:readFile', tab.path);
    tab.model.pushEditOperations([], [{ range: tab.model.getFullModelRange(), text: res.content }], () => null);
    tab.savedVersion = tab.model.getAlternativeVersionId();
    tab.diskChanged = false;
    this.render();
  }

  onRename(from, to) {
    for (const t of this.tabs) {
      if (t.path === from || t.path.startsWith(from + '/')) {
        const np = to + t.path.slice(from.length);
        if (t.kind === 'file') {
          const content = t.model.getValue();
          const dirty = this.isDirty(t);
          const uri = this.monaco.Uri.file(np);
          const existing = this.monaco.editor.getModel(uri);
          if (existing) existing.dispose();
          const model = this.monaco.editor.createModel(content, languageFor(np), uri);
          const old = t.model;
          t.model = model;
          t.path = np;
          t.savedVersion = dirty ? -1 : model.getAlternativeVersionId();
          model.onDidChangeContent(() => this.onContentChange(t));
          if (this.activeTab === t) this.editor.setModel(model);
          old.dispose();
        } else t.path = np;
      }
    }
    this.render();
    this.updateStatus();
    bus.emit('editor:active', this.activeTab);
  }

  onDelete(p) {
    for (const t of this.tabs) if (t.path === p || t.path.startsWith(p + '/')) { t.deleted = true; }
    this.render();
  }

  render() {
    const ws = this.app.folder;
    this.tabsEl.innerHTML = '';
    this.tabsEl.hidden = !this.tabs.length;
    for (const t of this.tabs) {
      const dirty = this.isDirty(t);
      const name = t.kind === 'settings' ? 'Settings' : t.kind === 'markdown' ? `Preview ${basename(t.path)}` : t.kind === 'diff' ? `${basename(t.path)} (diff)` : basename(t.path);
      const badge = t.kind === 'settings' ? { cls: 'gear', label: '⚙' } : t.kind === 'diff' ? { cls: 'diff', label: '±' } : fileBadge(basename(t.path), false);
      const same = this.tabs.filter((x) => basename(x.path || '') === basename(t.path || '') && x !== t).length > 0;
      const tab = el('div', { class: `tab ${t.id === this.active ? 'active' : ''} ${dirty ? 'dirty' : ''} ${t.preview ? 'preview' : ''} ${t.deleted ? 'deleted' : ''}`, draggable: 'true', title: t.path || name },
        el('span', { class: `fbadge ${badge.cls}`, text: badge.label }),
        el('span', { class: 'tab-name', text: name }),
        same && t.path ? el('span', { class: 'tab-dir', text: basename(dirname(t.path)) }) : null,
        el('button', { class: 'tab-close', title: 'Close (Ctrl+W)', html: icon('x') }));
      tab.addEventListener('mousedown', (e) => {
        if (e.button === 1) { e.preventDefault(); this.close(t.id); return; }
        if (e.button === 0 && !e.target.closest('.tab-close')) this.activate(t.id);
      });
      tab.addEventListener('dblclick', () => { t.preview = false; this.render(); });
      tab.querySelector('.tab-close').addEventListener('click', (e) => { e.stopPropagation(); this.close(t.id); });
      tab.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        contextMenu(e.clientX, e.clientY, [
          { label: 'Close', keys: 'Ctrl+W', action: () => this.close(t.id) },
          { label: 'Close Others', action: () => this.closeAll(t.id) },
          { label: 'Close All', action: () => this.closeAll() },
          { separator: true },
          t.path ? { label: 'Copy Path', action: () => api.call('clipboard:write', t.path) } : null,
          t.path && ws ? { label: 'Copy Relative Path', action: () => api.call('clipboard:write', relative(ws, t.path)) } : null,
          t.path ? { label: 'Reveal in Explorer', action: () => this.app.explorer.reveal(t.path) } : null,
          t.path ? { label: 'Show in Files', action: () => api.call('shell:showItem', t.path) } : null,
        ]);
      });
      tab.addEventListener('dragstart', (e) => { e.dataTransfer.setData('text/aether-tab', t.id); tab.classList.add('dragging'); });
      tab.addEventListener('dragend', () => tab.classList.remove('dragging'));
      tab.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/aether-tab')) { e.preventDefault(); tab.classList.add('drop'); } });
      tab.addEventListener('dragleave', () => tab.classList.remove('drop'));
      tab.addEventListener('drop', (e) => {
        e.preventDefault(); tab.classList.remove('drop');
        const id = e.dataTransfer.getData('text/aether-tab');
        const from = this.tabs.findIndex((x) => x.id === id);
        const to = this.tabs.indexOf(t);
        if (from < 0 || from === to) return;
        const [moved] = this.tabs.splice(from, 1);
        this.tabs.splice(to, 0, moved);
        this.render();
      });
      this.tabsEl.append(tab);
    }
    const t = this.activeTab;
    if (t) {
      const actions = el('div', { class: 'tab-actions' });
      if (t.kind === 'file' && languageFor(t.path) === 'markdown') actions.append(el('button', { class: 'icon-btn', title: 'Open preview', html: icon('external'), onclick: () => this.openSpecial('markdown', t.path) }));
      if (t.kind === 'waveform') actions.append(el('button', { class: 'icon-btn', title: 'Open in GTKWave', html: icon('wave'), onclick: () => api.call('tool:openGtkwave', t.path).catch((e) => toast(e.message, 'warn')) }));
      if (t.kind === 'file') actions.append(el('button', { class: 'icon-btn', title: 'Ask Claude about this file', html: icon('sparkle'), onclick: () => this.app.chat.addFileContext(t.path, true) }));
      this.tabsEl.append(el('div', { class: 'tab-spacer' }), actions);
    }
    this.tabsEl.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this.renderCrumbs();
    this.app.setTitleFromEditor();
  }

  renderCrumbs() {
    const t = this.activeTab;
    this.crumbs.innerHTML = '';
    if (!t || !t.path) { this.crumbs.hidden = true; return; }
    this.crumbs.hidden = false;
    const ws = this.app.folder;
    const rel = ws && t.path.startsWith(ws + '/') ? relative(ws, t.path) : t.path;
    const parts = rel.split('/').filter(Boolean);
    if (ws && t.path.startsWith(ws + '/')) parts.unshift(basename(ws));
    parts.forEach((p, i) => {
      if (i) this.crumbs.append(el('span', { class: 'crumb-sep', html: icon('chevright') }));
      this.crumbs.append(el('span', { class: `crumb ${i === parts.length - 1 ? 'last' : ''}`, text: p }));
    });
    if (t.diskChanged) this.crumbs.append(el('span', { class: 'crumb-warn', text: 'changed on disk' }), el('button', { class: 'link-btn', text: 'Revert', onclick: () => this.revert(t) }));
    if (t.deleted) this.crumbs.append(el('span', { class: 'crumb-warn', text: 'deleted on disk' }));
  }

  updateStatus() {
    const t = this.activeTab;
    const cursor = document.getElementById('sb-cursor');
    const indent = document.getElementById('sb-indent');
    const lang = document.getElementById('sb-lang');
    if (!t || t.kind !== 'file') { cursor.textContent = ''; indent.textContent = ''; lang.textContent = t ? ({ image: 'Image', waveform: 'Waveform', markdown: 'Preview', settings: 'Settings', diff: 'Diff' }[t.kind] || '') : ''; this.app.updatePythonStatus(null); return; }
    const pos = this.editor.getPosition();
    const sel = this.editor.getSelection();
    let selText = '';
    if (sel && !sel.isEmpty()) {
      const n = t.model.getValueInRange(sel).length;
      selText = ` (${n} selected)`;
    }
    cursor.textContent = pos ? `Ln ${pos.lineNumber}, Col ${pos.column}${selText}` : '';
    const o = t.model.getOptions();
    indent.textContent = o.insertSpaces ? `Spaces: ${o.tabSize}` : `Tab Size: ${o.tabSize}`;
    const id = t.model.getLanguageId();
    lang.textContent = LANG_NAMES[id] || id;
    this.app.updatePythonStatus(id);
  }

  selectionInfo() {
    const t = this.activeTab;
    if (!t || t.kind !== 'file') return null;
    const sel = this.editor.getSelection();
    if (!sel || sel.isEmpty()) return { path: t.path, text: '', language: t.model.getLanguageId() };
    return { path: t.path, text: t.model.getValueInRange(sel), startLine: sel.startLineNumber, endLine: sel.endLineNumber, language: t.model.getLanguageId() };
  }

  insertAtCursor(text) {
    const t = this.activeTab;
    if (!t || t.kind !== 'file') { toast('Open a file to insert code into.', 'warn'); return; }
    const sel = this.editor.getSelection();
    this.editor.executeEdits('aether-claude', [{ range: sel, text, forceMoveMarkers: true }]);
    this.editor.pushUndoStop();
    this.editor.focus();
  }

  setMarkers(byFile) {
    // byFile: Map(path -> [{line, col, severity, message, source}])
    const m = this.monaco;
    for (const model of m.editor.getModels()) m.editor.setModelMarkers(model, 'aether-run', []);
    for (const [file, list] of byFile) {
      const model = m.editor.getModel(m.Uri.file(file));
      if (!model) continue;
      m.editor.setModelMarkers(model, 'aether-run', list.map((d) => ({
        startLineNumber: d.line, startColumn: d.col || 1, endLineNumber: d.line, endColumn: d.col ? d.col + 1 : model.getLineMaxColumn(Math.min(d.line, model.getLineCount())),
        message: d.message, severity: d.severity === 'error' ? m.MarkerSeverity.Error : d.severity === 'warning' ? m.MarkerSeverity.Warning : m.MarkerSeverity.Info, source: d.source,
      })));
    }
  }

  session() {
    return { files: this.tabs.filter((t) => t.kind === 'file').map((t) => t.path), active: this.activePath || null };
  }
}
