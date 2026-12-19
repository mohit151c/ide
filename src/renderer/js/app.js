import { api, el, icon, hydrateIcons, basename, dirname, join, relative, tildify, debounce, bus } from './util.js';
import { toast, dialog, prompt, quickPick, contextMenu, makeSash, closeMenu } from './ui.js';
import { loadMonaco } from './monaco-setup.js';
import { EditorManager } from './editor.js';
import { Explorer } from './explorer.js';
import { TerminalManager } from './terminal.js';
import { Runner } from './run.js';
import { SearchView } from './search.js';
import { GitView } from './git.js';
import { ToolchainsView } from './toolchains.js';
import { ChatPanel } from './chat.js';
import { SettingsView } from './settings.js';

class App {
  constructor() {
    this.folder = null;
    this.settings = {};
    this.home = '/';
    this.layout = Object.assign({ sidebar: 270, panel: 250, chat: 400, showSidebar: true, showPanel: true, showChat: true, view: 'explorer', panelMax: false }, safeJson(localStorage.getItem('aether.layout')));
    this.saveSessionSoon = debounce(() => this.saveSession(), 500);
    this.toast = toast;
  }

  async init() {
    hydrateIcons();
    const init = await api.call('win:init');
    this.settings = init.settings;
    this.home = init.home;
    this.version = init.version;
    this.recent = init.recent;
    this.ptyOk = init.pty && init.pty.ok;
    this.applyTheme();
    this.setMaximized(init.maximized);
    this.wireChrome();
    this.applyLayout();

    let monaco;
    try { monaco = await loadMonaco(); } catch (e) {
      document.getElementById('welcome').innerHTML = `<div class="fatal">The editor failed to load: ${e && e.message ? e.message : e}</div>`;
      throw e;
    }
    this.monaco = monaco;
    this.editors = new EditorManager(this, monaco);
    this.settingsView = new SettingsView(this);
    this.explorer = new Explorer(this);
    this.terminals = new TerminalManager(this);
    this.runner = new Runner(this);
    this.search = new SearchView(this);
    this.git = new GitView(this);
    this.toolchains = new ToolchainsView(this);
    this.chat = new ChatPanel(this);
    this.registerCommands();
    this.wireKeys();
    this.wireEvents();
    this.renderWelcome();

    if (init.folder) await this.setFolder(init.folder, init.chats);
    else { this.chat.init([]); this.git.refresh(); }
    for (const f of init.files || []) await this.editors.open(f, { noFocus: true });
    this.showView(this.layout.view || 'explorer');
    if (!this.ptyOk) toast('Terminals are unavailable: ' + ((init.pty && init.pty.error) || 'node-pty failed to load'), 'error', 10000);
    if (this.ptyOk && this.layout.showPanel) setTimeout(() => { if (!this.terminals.terms.length) this.terminals.create({ focus: false }); }, 50);
    this.updatePythonStatus();
    document.body.classList.add('ready');
  }

  // ------------------------------------------------------------------ chrome
  wireChrome() {
    document.getElementById('win-min').onclick = () => api.call('win:minimize');
    document.getElementById('win-max').onclick = async () => this.setMaximized(await api.call('win:toggleMaximize'));
    document.getElementById('win-close').onclick = () => api.call('win:close');
    document.getElementById('titlebar').addEventListener('dblclick', async (e) => {
      if (e.target.closest('button, select, input, nav')) return;
      this.setMaximized(await api.call('win:toggleMaximize'));
    });
    document.getElementById('cmd-search').onclick = () => this.quickOpen();
    document.getElementById('tgl-sidebar').onclick = () => this.toggleSidebar();
    document.getElementById('tgl-panel').onclick = () => this.togglePanel();
    document.getElementById('tgl-chat').onclick = () => this.toggleChat();
    document.getElementById('ab-claude').onclick = () => this.toggleChat();
    document.getElementById('ab-settings').onclick = () => this.openSettings();
    document.getElementById('sb-claude').onclick = () => this.toggleChat(true);
    document.getElementById('sb-python').onclick = () => this.runner.choosePython();
    document.getElementById('sb-problems').onclick = () => this.showPanel('problems');
    document.getElementById('sb-branch').onclick = () => this.showView('git');
    document.querySelectorAll('#activitybar [data-view]').forEach((b) => b.addEventListener('click', () => {
      if (b.classList.contains('active') && this.layout.showSidebar) this.toggleSidebar(false);
      else this.showView(b.dataset.view);
    }));
    document.querySelectorAll('.panel-tabs [data-ptab]').forEach((b) => b.addEventListener('click', () => this.showPanel(b.dataset.ptab)));
    document.getElementById('term-new').onclick = () => this.terminals.create({ cwd: this.folder || this.home });
    document.getElementById('term-kill').onclick = () => this.terminals.kill();
    document.getElementById('panel-close').onclick = () => this.togglePanel(false);
    document.getElementById('panel-max').onclick = () => { this.layout.panelMax = !this.layout.panelMax; this.applyLayout(); };

    const sb = document.getElementById('sidebar'); const panel = document.getElementById('panel'); const chat = document.getElementById('chat');
    makeSash(document.getElementById('sash-left'), { axis: 'x', min: 170, max: 700, get: () => sb.offsetWidth, set: (v) => { this.layout.sidebar = v; this.applyLayout(); }, onDone: () => this.saveLayout() });
    const sr = document.getElementById('sash-right'); sr.dataset.invert = '1';
    makeSash(sr, { axis: 'x', min: 300, max: 900, get: () => chat.offsetWidth, set: (v) => { this.layout.chat = v; this.applyLayout(); }, onDone: () => this.saveLayout() });
    const sbm = document.getElementById('sash-bottom'); sbm.dataset.invert = '1';
    makeSash(sbm, { axis: 'y', min: 90, max: 1200, get: () => panel.offsetHeight, set: (v) => { this.layout.panel = v; this.layout.panelMax = false; this.applyLayout(); }, onDone: () => this.saveLayout() });
    this.buildMenus();
  }

  setMaximized(m) {
    document.body.classList.toggle('maximized', !!m);
    const b = document.getElementById('win-max');
    b.querySelector('.i').innerHTML = icon(m ? 'restore' : 'max');
    b.title = m ? 'Restore' : 'Maximize';
  }

  applyLayout() {
    const L = this.layout;
    const sb = document.getElementById('sidebar');
    sb.style.width = L.sidebar + 'px';
    sb.hidden = !L.showSidebar;
    document.getElementById('sash-left').hidden = !L.showSidebar;
    const panel = document.getElementById('panel');
    panel.hidden = !L.showPanel;
    document.getElementById('sash-bottom').hidden = !L.showPanel;
    panel.style.height = L.panelMax ? 'calc(100% - 34px)' : L.panel + 'px';
    const chat = document.getElementById('chat');
    chat.hidden = !L.showChat;
    chat.style.width = L.chat + 'px';
    document.getElementById('sash-right').hidden = !L.showChat;
    document.getElementById('tgl-sidebar').classList.toggle('on', L.showSidebar);
    document.getElementById('tgl-panel').classList.toggle('on', L.showPanel);
    document.getElementById('tgl-chat').classList.toggle('on', L.showChat);
    document.getElementById('ab-claude').classList.toggle('active', L.showChat);
    document.getElementById('panel-max').querySelector('.i').innerHTML = icon(L.panelMax ? 'chevdown' : 'chevup');
    if (this.terminals) requestAnimationFrame(() => this.terminals.fitActive());
  }

  saveLayout() { localStorage.setItem('aether.layout', JSON.stringify(this.layout)); }

  toggleSidebar(on) { this.layout.showSidebar = on === undefined ? !this.layout.showSidebar : on; this.applyLayout(); this.saveLayout(); }
  togglePanel(on) {
    this.layout.showPanel = on === undefined ? !this.layout.showPanel : on;
    this.applyLayout(); this.saveLayout();
    if (this.layout.showPanel && !this.terminals.terms.length) this.terminals.create();
    else if (this.layout.showPanel) this.terminals.focusActive();
  }
  toggleChat(on) {
    this.layout.showChat = on === undefined ? !this.layout.showChat : on;
    this.applyLayout(); this.saveLayout();
    if (this.layout.showChat) setTimeout(() => this.chat.input.focus(), 30);
  }

  showView(view) {
    this.layout.view = view;
    this.layout.showSidebar = true;
    for (const v of ['explorer', 'search', 'git', 'run', 'toolchains']) document.getElementById('view-' + v).hidden = v !== view;
    document.querySelectorAll('#activitybar [data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
    this.applyLayout(); this.saveLayout();
    if (view === 'search') this.search.focus();
    if (view === 'git') this.git.refresh();
    if (view === 'toolchains' && !this.toolchains.data) this.toolchains.refresh();
    if (view === 'run') this.runner.renderView();
  }

  showPanel(tab) {
    this.layout.showPanel = true;
    document.querySelectorAll('.panel-tabs [data-ptab]').forEach((b) => b.classList.toggle('active', b.dataset.ptab === tab));
    document.getElementById('terminal-host').hidden = tab !== 'terminal';
    document.getElementById('problems-host').hidden = tab !== 'problems';
    document.getElementById('term-tabs').hidden = tab !== 'terminal';
    this.applyLayout();
    this.saveLayout();
  }

  applyTheme() {
    document.documentElement.dataset.theme = this.settings['workbench.theme'] || 'aether-neon';
  }

  async setSetting(key, value) {
    try { this.settings = await api.call('settings:set', { [key]: value }); } catch (e) { toast(e.message, 'error'); return; }
    this.onSettingsChanged();
  }

  onSettingsChanged() {
    this.applyTheme();
    if (this.editors) this.editors.applySettings();
    if (this.terminals) this.terminals.applySettings();
    if (this.chat) this.chat.syncSettings();
    if (this.explorer) this.explorer.renderTree();
  }

  setTitleFromEditor() {
    const t = this.editors && this.editors.activeTab;
    const parts = [];
    if (t && t.path) parts.push(basename(t.path) + (this.editors.isDirty(t) ? ' ●' : ''));
    if (this.folder) parts.push(basename(this.folder));
    parts.push('Aether IDE');
    const title = parts.join(' — ');
    document.title = title;
    document.getElementById('cmd-search-label').textContent = this.folder ? basename(this.folder) : 'Aether';
    api.call('win:setTitle', title).catch(() => {});
  }

  async updatePythonStatus(lang) {
    const item = document.getElementById('sb-python');
    const id = lang === undefined ? (this.editors && this.editors.activeTab && this.editors.activeTab.model ? this.editors.activeTab.model.getLanguageId() : null) : lang;
    if (id !== 'python') { item.hidden = true; return; }
    item.hidden = false;
    let cur = '';
    try { cur = await api.call('python:current'); } catch (_) { /* ignore */ }
    item.innerHTML = `${icon('cube')} <span>${cur ? basename(cur) : 'Python: auto'}</span>`;
    item.title = cur ? `Run uses ${cur}. Click to change.` : 'Run picks Python automatically (.venv, then python3). Click to choose.';
  }

  // ------------------------------------------------------------------ workspace
  async setFolder(folder, chats) {
    let res;
    try { res = await api.call('ws:open', folder); } catch (e) { toast(e.message, 'error'); return; }
    this.folder = res.folder;
    await this.explorer.setFolder(this.folder);
    if (this.chat.info) this.chat.onFolderChanged(res.chats); else this.chat.init(chats || res.chats);
    this.git.refresh();
    this.runner.renderView();
    this.renderWelcome();
    this.setTitleFromEditor();
    this.saveSessionSoon();
  }

  async openFolder(path) {
    const folder = path || await api.call('dialog:openFolder');
    if (!folder) return;
    if (this.folder && this.folder !== folder) {
      const r = await dialog({ title: `Open ${basename(folder)}`, message: 'Open it in this window or in a new one?',
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'new', label: 'New Window' }, { id: 'here', label: 'This Window', primary: true }] });
      if (r === 'new') { this.newWindow(folder); return; }
      if (r !== 'here') return;
      if (!(await this.editors.closeAll())) return;
      this.terminals.killAll();
    }
    await this.setFolder(folder);
    if (this.layout.showPanel && !this.terminals.terms.length) this.terminals.create({ focus: false });
  }

  newWindow(folder) { api.call('win:new', folder || null); }

  async closeFolder() {
    if (!(await this.editors.closeAll())) return;
    this.terminals.killAll();
    this.folder = null;
    await api.call('ws:open', null);
    await this.explorer.setFolder(null);
    this.chat.onFolderChanged([]);
    this.git.refresh();
    this.renderWelcome();
    this.setTitleFromEditor();
    api.call('win:saveSession', null).catch(() => {});
  }

  saveSession() {
    if (!this.folder) return;
    const s = this.editors.session();
    api.call('win:saveSession', { folder: this.folder, files: s.files, active: s.active }).catch(() => {});
  }

  async newFile() {
    if (this.folder) { this.explorer.newItem(this.explorer.targetDir(), false); return; }
    const p = await api.call('dialog:saveAs', join(this.home, 'untitled.txt'));
    if (!p) return;
    await api.call('fs:writeFile', p, '');
    this.editors.open(p);
  }

  async openFiles() {
    const files = await api.call('dialog:openFile');
    for (const f of files) await this.editors.open(f);
  }

  async cloneRepo() {
    const url = await prompt({ title: 'Clone a Git repository', placeholder: 'https://github.com/user/repo.git', okLabel: 'Choose folder…', validate: (v) => (/^(https?:\/\/|git@|ssh:\/\/)\S+$/.test(v.trim()) ? null : 'Enter a repository URL') });
    if (!url) return;
    const parent = await api.call('dialog:openFolder');
    if (!parent) return;
    const name = basename(url.trim().replace(/\.git$/, ''));
    const target = join(parent, name);
    this.terminals.runCommand(`git clone ${shq(url.trim())} ${shq(target)}`, { title: `Clone ${name}`, kind: 'task', cwd: parent,
      onExit: (code) => { if (code === 0) toast(`Cloned ${name}`, 'success', 9000, [{ label: 'Open', run: () => this.openFolder(target) }, { label: 'New window', run: () => this.newWindow(target) }]); } });
  }

  openSettings() { this.editors.openSpecial('settings', '', {}); }

  // ------------------------------------------------------------------ welcome
  renderWelcome() {
    const w = document.getElementById('welcome');
    w.innerHTML = '';
    const action = (ic, label, keys, run) => el('button', { class: 'w-action', onclick: run }, el('span', { class: 'w-ico', html: icon(ic) }), el('span', { text: label }), keys ? el('kbd', { text: keys }) : null);
    const recent = (this.recent || []).filter((r) => r !== this.folder).slice(0, 7);
    const hero = el('div', { class: 'w-hero' },
      el('div', { class: 'w-logo' }, el('img', { src: 'app://aether/build/icons/icon.svg', alt: '' })),
      el('h1', { class: 'w-title', text: 'Aether' }),
      el('p', { class: 'w-sub', text: 'Code, simulate and verify with Claude beside you.' }));
    const start = el('div', { class: 'w-col' }, el('h3', { text: 'Start' }),
      action('newfile', 'New File…', 'Ctrl+N', () => this.newFile()),
      action('folder', 'Open Folder…', 'Ctrl+O', () => this.openFolder()),
      action('file', 'Open File…', '', () => this.openFiles()),
      action('window', 'New Window', 'Ctrl+Shift+N', () => this.newWindow()),
      action('git', 'Clone Repository…', '', () => this.cloneRepo()),
      action('sparkle', 'Ask Claude', 'Ctrl+Alt+I', () => this.toggleChat(true)));
    const rec = el('div', { class: 'w-col' }, el('h3', { text: 'Recent' }));
    if (!recent.length) rec.append(el('p', { class: 'muted small', text: 'Folders you open show up here.' }));
    for (const r of recent) {
      const b = el('div', { class: 'w-recent' },
        el('button', { class: 'w-recent-main', onclick: () => this.openFolder(r) }, el('span', { class: 'w-ico', html: icon('folder') }), el('span', { text: basename(r) }), el('span', { class: 'muted small', text: tildify(dirname(r), this.home) })),
        el('button', { class: 'icon-btn', title: 'Open in new window', html: icon('window'), onclick: () => this.newWindow(r) }),
        el('button', { class: 'icon-btn', title: 'Remove from list', html: icon('x'), onclick: async () => { await api.call('ws:removeRecent', r); this.recent = this.recent.filter((x) => x !== r); this.renderWelcome(); } }));
      rec.append(b);
    }
    const tips = el('div', { class: 'w-tips' },
      tip('play', 'Run anything', 'F5 runs C, C++, Python, Verilog, SystemVerilog and UVM testbenches.'),
      tip('wave', 'See waveforms', 'Testbenches that call $dumpfile open in the built-in wave viewer.'),
      tip('cube', 'Pick versions', 'Install Python versions, compilers and simulators from Toolchains.'),
      tip('sparkle', 'Claude Code inside', 'Chat, edit with agents, or open the full Claude Code terminal.'));
    w.append(el('div', { class: 'w-inner' }, hero, el('div', { class: 'w-grid' }, start, rec), tips));
    this.editors && this.editors.showEditor(this.editors.activeTab && this.editors.activeTab.kind === 'file');
  }

  // ------------------------------------------------------------------ commands & keys
  registerCommands() {
    const E = () => this.editors.editor;
    const trig = (id) => () => { E().focus(); E().trigger('aether', id, null); };
    this.commands = [
      { id: 'file.new', label: 'File: New File', keys: 'Ctrl+N', run: () => this.newFile() },
      { id: 'file.open', label: 'File: Open File…', run: () => this.openFiles() },
      { id: 'folder.open', label: 'File: Open Folder…', keys: 'Ctrl+O', run: () => this.openFolder() },
      { id: 'folder.close', label: 'File: Close Folder', run: () => this.closeFolder() },
      { id: 'window.new', label: 'File: New Window', keys: 'Ctrl+Shift+N', run: () => this.newWindow() },
      { id: 'git.clone', label: 'Git: Clone Repository…', run: () => this.cloneRepo() },
      { id: 'file.save', label: 'File: Save', keys: 'Ctrl+S', run: () => this.editors.save() },
      { id: 'file.saveAs', label: 'File: Save As…', keys: 'Ctrl+Shift+S', run: () => this.editors.saveAs() },
      { id: 'file.saveAll', label: 'File: Save All', keys: 'Ctrl+Alt+S', run: () => this.editors.saveAll() },
      { id: 'file.revert', label: 'File: Revert File', run: () => this.editors.revert() },
      { id: 'editor.close', label: 'View: Close Editor', keys: 'Ctrl+W', run: () => this.editors.active && this.editors.close(this.editors.active) },
      { id: 'editor.closeAll', label: 'View: Close All Editors', run: () => this.editors.closeAll() },
      { id: 'editor.format', label: 'Format Document', keys: 'Shift+Alt+F', run: () => this.editors.format() },
      { id: 'editor.find', label: 'Find', keys: 'Ctrl+F', run: trig('actions.find') },
      { id: 'editor.replace', label: 'Replace', keys: 'Ctrl+H', run: trig('editor.action.startFindReplaceAction') },
      { id: 'editor.gotoLine', label: 'Go to Line…', keys: 'Ctrl+G', run: () => this.quickOpen(':') },
      { id: 'editor.comment', label: 'Toggle Line Comment', keys: 'Ctrl+/', run: trig('editor.action.commentLine') },
      { id: 'editor.wrap', label: 'View: Toggle Word Wrap', keys: 'Alt+Z', run: () => this.setSetting('editor.wordWrap', this.settings['editor.wordWrap'] === 'off' ? 'on' : 'off') },
      { id: 'editor.minimap', label: 'View: Toggle Minimap', run: () => this.setSetting('editor.minimap', !this.settings['editor.minimap']) },
      { id: 'editor.fontUp', label: 'View: Increase Font Size', keys: 'Ctrl+=', run: () => this.setSetting('editor.fontSize', Math.min(40, this.settings['editor.fontSize'] + 1)) },
      { id: 'editor.fontDown', label: 'View: Decrease Font Size', keys: 'Ctrl+-', run: () => this.setSetting('editor.fontSize', Math.max(8, this.settings['editor.fontSize'] - 1)) },
      { id: 'editor.fontReset', label: 'View: Reset Font Size', keys: 'Ctrl+0', run: () => this.setSetting('editor.fontSize', 14) },
      { id: 'view.palette', label: 'View: Command Palette', keys: 'Ctrl+Shift+P', run: () => this.quickOpen('>') },
      { id: 'view.quickOpen', label: 'Go to File…', keys: 'Ctrl+P', run: () => this.quickOpen() },
      { id: 'view.explorer', label: 'View: Explorer', keys: 'Ctrl+Shift+E', run: () => this.showView('explorer') },
      { id: 'view.search', label: 'View: Search in Files', keys: 'Ctrl+Shift+F', run: () => { const s = this.editors.selectionInfo(); this.showView('search'); this.search.focus(s && s.text && !s.text.includes('\n') ? s.text : ''); } },
      { id: 'view.git', label: 'View: Source Control', keys: 'Ctrl+Shift+G', run: () => this.showView('git') },
      { id: 'view.run', label: 'View: Run & Simulate', run: () => this.showView('run') },
      { id: 'view.toolchains', label: 'View: Languages & Toolchains', run: () => this.showView('toolchains') },
      { id: 'view.sidebar', label: 'View: Toggle Side Bar', keys: 'Ctrl+B', run: () => this.toggleSidebar() },
      { id: 'view.panel', label: 'View: Toggle Panel', keys: 'Ctrl+J', run: () => this.togglePanel() },
      { id: 'view.chat', label: 'View: Toggle Claude Chat', keys: 'Ctrl+Alt+I', run: () => this.toggleChat() },
      { id: 'view.problems', label: 'View: Problems', keys: 'Ctrl+Shift+M', run: () => this.showPanel('problems') },
      { id: 'view.settings', label: 'Preferences: Settings', keys: 'Ctrl+,', run: () => this.openSettings() },
      { id: 'theme.pick', label: 'Preferences: Color Theme', run: () => this.pickTheme() },
      { id: 'run.run', label: 'Run: Run Current File', keys: 'F5', run: () => this.runner.run() },
      { id: 'run.stop', label: 'Run: Stop', keys: 'Shift+F5', run: () => this.runner.stop() },
      { id: 'run.config', label: 'Run: Edit Run Settings (.aether/run.json)', run: () => this.runner.editConfig() },
      { id: 'run.python', label: 'Python: Select Interpreter', run: () => this.runner.choosePython() },
      { id: 'terminal.new', label: 'Terminal: New Terminal', keys: 'Ctrl+Shift+`', run: () => this.terminals.create({ cwd: this.folder || this.home }) },
      { id: 'terminal.toggle', label: 'Terminal: Toggle Terminal', keys: 'Ctrl+`', run: () => this.togglePanel() },
      { id: 'terminal.kill', label: 'Terminal: Kill Active Terminal', run: () => this.terminals.kill() },
      { id: 'claude.new', label: 'Claude: New Chat', run: () => this.chat.newChat(true) },
      { id: 'claude.ask', label: 'Claude: Ask About Selection', keys: 'Ctrl+Shift+L', run: () => this.chat.addSelectionContext(true) },
      { id: 'claude.explain', label: 'Claude: Explain Current File', run: () => this.chat.quickAsk('Explain what the current file does, step by step.') },
      { id: 'claude.fix', label: 'Claude: Fix Problems in Current File', run: () => this.chat.quickAsk('Find and fix the bugs in the current file. Edit the file directly, then run it to check.', true) },
      { id: 'claude.terminal', label: 'Claude: Open Claude Code in Terminal', run: () => this.chat.openInteractive() },
      { id: 'claude.agent', label: 'Claude: Choose Sub-agent', run: () => this.chat.pickAgent() },
      { id: 'claude.login', label: 'Claude: Sign In', run: () => this.chat.openLoginTerminal() },
      { id: 'dev.reload', label: 'Developer: Reload Window', run: () => this.reloadWindow() },
      { id: 'dev.tools', label: 'Developer: Toggle Developer Tools', run: () => api.call('win:toggleDevTools') },
      { id: 'help.about', label: 'Help: About Aether IDE', run: () => this.about() },
    ];
    this.cmdMap = new Map(this.commands.map((c) => [c.id, c]));
  }

  run(id) { const c = this.cmdMap.get(id); if (c) c.run(); }

  async reloadWindow() {
    if (this.editors.dirtyTabs().length && !(await this.editors.closeAll())) return;
    this.saveSession();
    api.call('win:reload');
  }

  async pickTheme() {
    const cur = this.settings['workbench.theme'];
    const pick = await quickPick({ placeholder: 'Select a color theme', items: [
      { label: 'Aether Neon', description: 'dark · cyan & violet', value: 'aether-neon' },
      { label: 'Midnight Violet', description: 'dark · purple', value: 'aether-violet' },
      { label: 'Solar Light', description: 'light', value: 'aether-light' }].map((x) => ({ ...x, detail: x.value === cur ? 'current' : '' })) });
    if (pick) this.setSetting('workbench.theme', pick.value);
  }

  about() {
    dialog({ title: `Aether IDE ${this.version}`, message: 'A multi-language IDE for C, C++, Python, Verilog, SystemVerilog and UVM, with Claude Code built in.',
      detail: 'Editor: Monaco · Terminal: xterm.js · Runtime: Electron\nSource: github.com/mohit151c/ide', buttons: [{ id: 'ok', label: 'Close', primary: true }] });
  }

  buildMenus() {
    const nav = document.getElementById('menubar');
    const menus = {
      File: ['file.new', 'file.open', 'folder.open', 'window.new', 'git.clone', '-', 'file.save', 'file.saveAs', 'file.saveAll', 'file.revert', '-', 'folder.close', 'editor.close', '-', 'view.settings'],
      Edit: [{ label: 'Undo', keys: 'Ctrl+Z', run: () => this.editTrigger('undo') }, { label: 'Redo', keys: 'Ctrl+Y', run: () => this.editTrigger('redo') }, '-',
        { label: 'Cut', keys: 'Ctrl+X', run: () => this.editTrigger('editor.action.clipboardCutAction') }, { label: 'Copy', keys: 'Ctrl+C', run: () => this.editTrigger('editor.action.clipboardCopyAction') },
        { label: 'Paste', keys: 'Ctrl+V', run: () => this.editTrigger('editor.action.clipboardPasteAction') }, '-', 'editor.find', 'editor.replace', 'view.search', '-', 'editor.comment', 'editor.format'],
      View: ['view.palette', 'view.quickOpen', 'editor.gotoLine', '-', 'view.explorer', 'view.search', 'view.git', 'view.run', 'view.toolchains', 'view.problems', '-', 'view.sidebar', 'view.panel', 'view.chat', '-', 'editor.wrap', 'editor.minimap', 'editor.fontUp', 'editor.fontDown', 'theme.pick'],
      Run: ['run.run', 'run.stop', '-', 'run.config', 'run.python', 'view.toolchains'],
      Terminal: ['terminal.new', 'terminal.toggle', 'terminal.kill'],
      Claude: ['view.chat', 'claude.new', 'claude.ask', 'claude.explain', 'claude.fix', 'claude.agent', '-', 'claude.terminal', 'claude.login'],
      Help: ['view.palette', 'help.about', '-', 'dev.reload', 'dev.tools'],
    };
    for (const [name, items] of Object.entries(menus)) {
      const b = el('button', { class: 'menu-btn', text: name });
      const open = () => {
        const r = b.getBoundingClientRect();
        contextMenu(r.left, r.bottom + 4, items.map((it) => {
          if (it === '-') return { separator: true };
          if (typeof it === 'object') return { label: it.label, keys: it.keys, action: it.run };
          const c = this.cmdMap.get(it);
          return c ? { label: c.label.replace(/^[\w ]+: /, ''), keys: c.keys, action: c.run } : null;
        }));
        nav.dataset.open = name;
      };
      b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); if (document.querySelector('.menu') && nav.dataset.open === name) { closeMenu(); nav.dataset.open = ''; } else open(); });
      b.addEventListener('mouseenter', () => { if (document.querySelector('.menu') && nav.dataset.open && nav.dataset.open !== name) open(); });
      nav.append(b);
    }
  }

  editTrigger(id) {
    const ed = this.editors.editor;
    if (document.activeElement && document.activeElement.closest && !document.activeElement.closest('#editor-host') && ['editor.action.clipboardCopyAction', 'editor.action.clipboardCutAction', 'editor.action.clipboardPasteAction'].includes(id)) {
      document.execCommand(id.includes('Copy') ? 'copy' : id.includes('Cut') ? 'cut' : 'paste');
      return;
    }
    ed.focus();
    ed.trigger('menu', id, null);
  }

  wireKeys() {
    const map = {
      'Ctrl+S': 'file.save', 'Ctrl+Shift+S': 'file.saveAs', 'Ctrl+Alt+S': 'file.saveAll', 'Ctrl+N': 'file.new', 'Ctrl+O': 'folder.open', 'Ctrl+Shift+N': 'window.new',
      'Ctrl+W': 'editor.close', 'Ctrl+P': 'view.quickOpen', 'Ctrl+Shift+P': 'view.palette', 'F1': 'view.palette', 'Ctrl+G': 'editor.gotoLine',
      'Ctrl+B': 'view.sidebar', 'Ctrl+J': 'view.panel', 'Ctrl+`': 'terminal.toggle', 'Ctrl+Shift+`': 'terminal.new', 'Ctrl+Shift+~': 'terminal.new', 'Ctrl+Alt+I': 'view.chat',
      'Ctrl+Shift+E': 'view.explorer', 'Ctrl+Shift+F': 'view.search', 'Ctrl+Shift+G': 'view.git', 'Ctrl+Shift+M': 'view.problems', 'Ctrl+,': 'view.settings',
      'F5': 'run.run', 'Ctrl+F5': 'run.run', 'Shift+F5': 'run.stop', 'Shift+Alt+F': 'editor.format', 'Alt+Z': 'editor.wrap', 'Ctrl+Shift+L': 'claude.ask',
      'Ctrl+=': 'editor.fontUp', 'Ctrl++': 'editor.fontUp', 'Ctrl+-': 'editor.fontDown', 'Ctrl+0': 'editor.fontReset', 'Ctrl+Shift+R': 'dev.reload',
    };
    window.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (document.querySelector('.backdrop')) return; // a dialog owns the keyboard
      const parts = [];
      if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
      if (e.shiftKey) parts.push('Shift');
      if (e.altKey) parts.push('Alt');
      let k = e.key;
      if (k === 'Dead' || ['Control', 'Shift', 'Alt', 'Meta'].includes(k)) return;
      if (e.code === 'Backquote') k = e.shiftKey ? '`' : '`';
      if (k.length === 1) k = k.toUpperCase();
      parts.push(k);
      const combo = parts.join('+');
      if (combo === 'Ctrl+Tab' || combo === 'Ctrl+Shift+Tab') {
        e.preventDefault();
        const tabs = this.editors.tabs; if (!tabs.length) return;
        const i = tabs.findIndex((t) => t.id === this.editors.active);
        this.editors.activate(tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length].id);
        return;
      }
      const id = map[combo] || map[combo.replace(/\+([A-Z])$/, (m, c) => '+' + c.toLowerCase())];
      if (!id) return;
      // Inside a terminal, keep Ctrl+W/Ctrl+N/... for the shell except the app-level toggles.
      const inTerm = document.activeElement && document.activeElement.closest && document.activeElement.closest('.xterm');
      if (inTerm && !['view.panel', 'terminal.toggle', 'terminal.new', 'view.chat', 'view.palette', 'view.quickOpen', 'run.run', 'run.stop', 'view.sidebar', 'file.save'].includes(id)) return;
      e.preventDefault();
      e.stopPropagation();
      this.run(id);
    }, true);
  }

  async quickOpen(prefix = '') {
    let files = null;
    const loadFiles = async () => {
      if (files) return files;
      if (!this.folder) return (files = []);
      try { files = await api.call('fs:listFiles', this.folder); } catch (_) { files = []; }
      return files;
    };
    if (!prefix) await loadFiles();
    const cmdItems = this.commands.map((c) => ({ label: c.label, description: c.keys || '', value: c.id, icon: 'chevright', kind: 'cmd' }));
    const pick = await quickPick({
      placeholder: 'Type a file name · ">" for commands · ":" to go to a line',
      initial: prefix,
      items: [],
      onType: (q) => {
        if (q.startsWith('>')) return score(q.slice(1).trim(), cmdItems);
        if (q.startsWith(':')) {
          const n = parseInt(q.slice(1), 10);
          return [{ label: n ? `Go to line ${n}` : 'Type a line number', value: n, kind: 'line', icon: 'chevright' }];
        }
        if (!files) { loadFiles().then(() => { const inp = document.querySelector('.qp-input'); if (inp) inp.dispatchEvent(new Event('input')); }); return [{ label: 'Loading files…', kind: 'none' }]; }
        const items = files.map((f) => ({ label: basename(f), description: relative(this.folder, dirname(f)), value: f, kind: 'file', icon: 'file' }));
        if (!q) {
          const open = this.editors.tabs.filter((t) => t.path).map((t) => ({ label: basename(t.path), description: relative(this.folder || '', dirname(t.path)) + ' · open', value: t.path, kind: 'file', icon: 'file' }));
          return [...open, ...items.slice(0, 80)];
        }
        return score(q, items, true);
      },
    });
    if (!pick || pick.kind === 'none') return;
    if (pick.kind === 'cmd') this.run(pick.value);
    else if (pick.kind === 'file') this.editors.open(pick.value);
    else if (pick.kind === 'line' && pick.value && this.editors.activeTab && this.editors.activeTab.kind === 'file') {
      const ed = this.editors.editor;
      const line = Math.min(pick.value, ed.getModel().getLineCount());
      ed.setPosition({ lineNumber: line, column: 1 }); ed.revealLineInCenter(line); ed.focus();
    }
  }

  // ------------------------------------------------------------------ events
  wireEvents() {
    api.on('fs:changed', async ({ dir }) => {
      await this.explorer.onDiskChange(dir);
      await this.editors.onDiskChange(dir);
      this.git.scheduleRefresh(800);
    });
    api.on('settings:changed', (s) => { this.settings = s; this.onSettingsChanged(); });
    api.on('win:maximized', (m) => this.setMaximized(m));
    api.on('win:focus', (f) => { document.body.classList.toggle('blurred', !f); if (f) this.git.scheduleRefresh(400); });
    api.on('win:request-close', () => this.requestClose());
    bus.on('file:saved', async (p) => {
      this.git.scheduleRefresh(500);
      try { if (p === await api.call('settings:path')) { this.settings = await api.call('settings:reload'); this.onSettingsChanged(); toast('Settings reloaded.', 'success', 1800); } } catch (e) { toast('settings.json: ' + e.message, 'error'); }
    });
    bus.on('editor:active', () => { this.explorer.renderTree(); });
    window.addEventListener('beforeunload', () => this.saveSession());
    document.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); });
    document.addEventListener('drop', async (e) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      toast('Use File → Open File or Open Folder to open files from your disk.', 'info');
    });
  }

  async requestClose() {
    await api.call('win:closeAsked');
    const dirty = this.editors ? this.editors.dirtyTabs() : [];
    if (dirty.length) {
      const r = await dialog({ title: `Save changes to ${dirty.length} file${dirty.length > 1 ? 's' : ''} before closing?`, message: dirty.map((t) => basename(t.path)).join(', '),
        buttons: [{ id: 'cancel', label: 'Cancel' }, { id: 'discard', label: 'Don\'t Save' }, { id: 'save', label: 'Save All', primary: true }] });
      if (r === 'cancel' || r === null) { await api.call('win:closeCancelled'); return; }
      if (r === 'save') {
        await this.editors.saveAll();
        if (this.editors.dirtyTabs().length) { await api.call('win:closeCancelled'); return; }
      }
    }
    if (this.chat && this.chat.running) this.chat.stop();
    this.saveSession();
    if (this.terminals) this.terminals.killAll();
    await api.call('win:closeConfirmed');
  }
}

function tip(ic, title, text) { return el('div', { class: 'w-tip' }, el('span', { class: 'w-ico', html: icon(ic) }), el('div', {}, el('b', { text: title }), el('p', { text }))); }
function safeJson(s) { try { return JSON.parse(s) || {}; } catch (_) { return {}; } }
function shq(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }
function score(q, items, filesMode) {
  if (!q) return items.slice(0, 200);
  const lq = q.toLowerCase();
  const res = [];
  for (const it of items) {
    const hay = filesMode ? it.label : it.label;
    let s = fuzzy(lq, hay.toLowerCase());
    if (filesMode && !s) s = fuzzy(lq, (it.description + '/' + it.label).toLowerCase()) * 0.5;
    if (s > 0) res.push([s, it]);
  }
  return res.sort((a, b) => b[0] - a[0]).slice(0, 200).map((x) => x[1]);
}
function fuzzy(q, t) {
  let qi = 0; let sc = 0; let last = -2;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) { sc += i === last + 1 ? 6 : 1; if (i === 0 || '/_-. '.includes(t[i - 1])) sc += 4; last = i; qi++; }
  }
  if (qi < q.length) return 0;
  if (t.startsWith(q)) sc += 10;
  return sc - t.length * 0.02;
}

const app = new App();
window.__aether = app;
app.init().catch((e) => {
  console.error(e);
  const w = document.getElementById('welcome');
  if (w && !w.querySelector('.fatal')) w.innerHTML = `<div class="fatal">Aether failed to start: ${String(e && e.message ? e.message : e)}</div>`;
});
