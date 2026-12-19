'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, protocol, Menu, nativeTheme, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const { spawn, execFile } = require('child_process');

const { applyShellEnv } = require('./shellEnv');
const { Settings } = require('./settings');
const fsService = require('./fsService');
const { PtyService } = require('./ptyService');
const runner = require('./runner');
const toolchains = require('./toolchains');
const gitService = require('./git');
const { ClaudeService } = require('./claude');

const APP_ROOT = path.join(__dirname, '..', '..');
const ICON = path.join(APP_ROOT, 'build', 'icons', '512x512.png');

if (process.env.AETHER_DISABLE_GPU === '1') app.disableHardwareAcceleration();
// Keep test runs from touching the real profile.
if (process.env.AETHER_USER_DATA) app.setPath('userData', process.env.AETHER_USER_DATA);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let settings;
const ptys = new PtyService();
let claude;
const windows = new Map(); // webContents.id -> { win, folder, watcher, allowClose, session }

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json', '.wasm': 'application/wasm',
};

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const full = path.normalize(path.join(APP_ROOT, rel));
      if (!full.startsWith(APP_ROOT + path.sep)) return new Response('Forbidden', { status: 403 });
      const data = await fsp.readFile(full);
      return new Response(data, { headers: { 'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' } });
    } catch (_) {
      return new Response('Not found', { status: 404 });
    }
  });
}

function parseArgs(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2).filter((a) => a && !a.startsWith('-') && a !== '.');
  const out = [];
  for (let a of args) {
    if (a.startsWith('file://')) { try { a = decodeURIComponent(new URL(a).pathname); } catch (_) { continue; } }
    const p = path.resolve(a);
    try {
      const st = fs.statSync(p);
      if (st.isDirectory()) out.push({ folder: p });
      else out.push({ folder: path.dirname(p), files: [p] });
    } catch (_) { /* ignore non-paths */ }
  }
  return out;
}

function createWindow(opts = {}) {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 760,
    minHeight: 480,
    frame: false,
    show: false,
    backgroundColor: '#070a12',
    icon: fs.existsSync(ICON) ? ICON : undefined,
    title: 'Aether IDE',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  const id = win.webContents.id;
  const watcher = new fsService.Watcher((ev) => { if (!win.isDestroyed()) win.webContents.send('fs:changed', ev); });
  const state = { win, folder: opts.folder || null, files: opts.files || [], watcher, allowClose: false, session: null };
  windows.set(id, state);

  win.once('ready-to-show', () => win.show());
  // If the page never signals readiness (e.g. a GPU problem), still show the window.
  setTimeout(() => { if (!win.isDestroyed() && !win.isVisible()) win.show(); }, 4000);
  win.on('maximize', () => win.webContents.send('win:maximized', true));
  win.on('unmaximize', () => win.webContents.send('win:maximized', false));
  win.on('focus', () => win.webContents.send('win:focus', true));
  win.on('blur', () => win.webContents.send('win:focus', false));
  win.on('close', (e) => {
    if (state.allowClose) return;
    e.preventDefault();
    win.webContents.send('win:request-close');
    // A renderer that hangs must not trap the user.
    clearTimeout(state.closeTimer);
    state.closeAsked = false;
    state.closeTimer = setTimeout(() => {
      if (!win.isDestroyed() && !state.allowClose && !state.closeAsked) { state.allowClose = true; win.close(); }
    }, 5000);
  });
  win.on('closed', () => {
    clearTimeout(state.closeTimer);
    watcher.dispose();
    windows.delete(id);
    if (windows.size > 0) rememberSession(true);
  });
  win.webContents.on('render-process-gone', () => { ptys.killAllFor(win.webContents); });
  win.webContents.on('destroyed', () => { ptys.killAllFor(win.webContents); });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); }
  });
  win.loadURL('app://aether/src/renderer/index.html');
  if (process.env.AETHER_SMOKE) smokeTest(win);
  if (process.env.AETHER_DEVTOOLS === '1') win.webContents.openDevTools({ mode: 'detach' });
  return win;
}

function stateFor(event) {
  const s = windows.get(event.sender.id);
  if (!s) throw new Error('Unknown window');
  return s;
}

function rememberSession(force) {
  const list = [];
  for (const s of windows.values()) if (s.session) list.push(s.session);
  if (list.length || force) {
    settings.state.lastSession = list;
    settings.saveState();
  }
}

// ------------------------------------------------------------------ IPC
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return { ok: true, value: await fn(event, ...args) };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  });
}

function registerIpc() {
  handle('win:init', (e) => {
    const s = stateFor(e);
    return {
      folder: s.folder,
      files: s.files,
      settings: settings.all(),
      recent: settings.state.recent.filter((f) => fs.existsSync(f)),
      home: os.homedir(),
      platform: process.platform,
      version: app.getVersion(),
      pty: ptys.available(),
      maximized: s.win.isMaximized(),
      chats: s.folder ? (settings.state.chats[s.folder] || []) : [],
    };
  });
  handle('win:minimize', (e) => stateFor(e).win.minimize());
  handle('win:toggleMaximize', (e) => { const w = stateFor(e).win; if (w.isMaximized()) w.unmaximize(); else w.maximize(); return w.isMaximized(); });
  handle('win:close', (e) => stateFor(e).win.close());
  handle('win:closeConfirmed', (e) => {
    const s = stateFor(e);
    s.allowClose = true;
    if (windows.size === 1) rememberSession();
    setImmediate(() => { if (!s.win.isDestroyed()) s.win.close(); });
  });
  handle('win:closeAsked', (e) => { const s = stateFor(e); s.closeAsked = true; clearTimeout(s.closeTimer); });
  handle('win:closeCancelled', (e) => { const s = stateFor(e); clearTimeout(s.closeTimer); });
  handle('win:new', (_e, folder) => { createWindow({ folder: folder || null }); });
  handle('win:setTitle', (e, title) => { stateFor(e).win.setTitle(String(title || 'Aether IDE')); });
  handle('win:saveSession', (e, session) => {
    const s = stateFor(e);
    s.session = session && session.folder ? session : null;
    rememberSession();
  });
  handle('win:toggleDevTools', (e) => e.sender.toggleDevTools());
  handle('win:reload', (e) => { ptys.killAllFor(e.sender); e.sender.reload(); });
  handle('win:zoom', (e, delta) => {
    const wc = e.sender;
    const z = delta === 0 ? 0 : Math.max(-3, Math.min(4, wc.getZoomLevel() + delta));
    wc.setZoomLevel(z);
    return z;
  });

  handle('dialog:openFolder', async (e) => {
    const r = await dialog.showOpenDialog(stateFor(e).win, { properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('dialog:openFile', async (e) => {
    const r = await dialog.showOpenDialog(stateFor(e).win, { properties: ['openFile', 'multiSelections'] });
    return r.canceled ? [] : r.filePaths;
  });
  handle('dialog:saveAs', async (e, defaultPath) => {
    const r = await dialog.showSaveDialog(stateFor(e).win, { defaultPath });
    return r.canceled ? null : r.filePath;
  });

  handle('ws:open', (e, folder) => {
    const s = stateFor(e);
    if (folder && !fs.existsSync(folder)) throw new Error('Folder not found: ' + folder);
    s.watcher.dispose();
    s.folder = folder || null;
    if (folder) settings.addRecent(folder);
    return { folder: s.folder, chats: folder ? (settings.state.chats[folder] || []) : [] };
  });
  handle('ws:removeRecent', (_e, folder) => { settings.state.recent = settings.state.recent.filter((f) => f !== folder); settings.saveState(); });

  handle('fs:readDir', (_e, dir) => fsService.readDir(dir));
  handle('fs:readFile', (_e, file) => fsService.readFile(file));
  handle('fs:readFileBase64', (_e, file) => fsService.readFileBase64(file));
  handle('fs:writeFile', (_e, file, content) => fsService.writeFile(file, content));
  handle('fs:create', (_e, target, isDir) => fsService.create(target, isDir));
  handle('fs:rename', (_e, from, to) => fsService.rename(from, to));
  handle('fs:copy', (_e, from, to) => fsService.copy(from, to));
  handle('fs:delete', (_e, target) => fsService.remove(target, (p) => shell.trashItem(p)));
  handle('fs:exists', (_e, p) => fs.existsSync(p));
  handle('fs:stat', async (_e, p) => { const st = await fsp.stat(p); return { isDir: st.isDirectory(), size: st.size, mtime: st.mtimeMs }; });
  handle('fs:watch', (e, dir) => stateFor(e).watcher.watch(dir));
  handle('fs:unwatch', (e, dir) => stateFor(e).watcher.unwatch(dir));
  handle('fs:listFiles', (_e, root) => fsService.listFiles(root, settings.get('files.exclude') || []));
  handle('fs:search', (_e, root, query, opts) => fsService.search(root, query, opts, settings.get('files.exclude') || []));
  handle('fs:replaceAll', (_e, root, query, replacement, opts) => fsService.replaceAll(root, query, replacement, opts, settings.get('files.exclude') || []));

  handle('shell:openExternal', (_e, url) => { if (/^https?:\/\//i.test(url)) return shell.openExternal(url); throw new Error('Only web links can be opened'); });
  handle('shell:showItem', (_e, p) => shell.showItemInFolder(p));
  handle('shell:openPath', (_e, p) => shell.openPath(p));
  handle('clipboard:write', (_e, text) => clipboard.writeText(String(text)));
  handle('tool:openGtkwave', (_e, file) => {
    const bin = runner.which('gtkwave');
    if (!bin) throw new Error('GTKWave is not installed. Install it from Toolchains.');
    const c = spawn(bin, [file], { detached: true, stdio: 'ignore', cwd: path.dirname(file) });
    c.on('error', () => { /* reported nowhere: process failed to start */ });
    c.unref();
  });

  handle('pty:create', (e, opts) => {
    const shellPref = settings.get('terminal.shell');
    return ptys.create(e.sender, { ...opts, shell: opts.shell || shellPref });
  });
  ipcMain.on('pty:write', (_e, id, data) => ptys.write(id, data));
  ipcMain.on('pty:resize', (_e, id, cols, rows) => ptys.resize(id, cols, rows));
  handle('pty:kill', (_e, id) => ptys.kill(id));

  handle('run:plan', (e, file, overrides = {}) => {
    const s = stateFor(e);
    const ctx = {
      workspace: s.folder,
      settings: { ...settings.all(), 'run.pythonByWorkspace': settings.state.pythonByWorkspace || {} },
      runConfig: runner.readRunConfig(s.folder),
      envPath: process.env.PATH,
      simulator: overrides.simulator,
      python: overrides.python,
    };
    return runner.plan(file, ctx);
  });
  handle('run:simulators', () => runner.simulatorAvailability(process.env.PATH));
  handle('run:createConfig', async (e) => {
    const s = stateFor(e);
    if (!s.folder) throw new Error('Open a folder first');
    const f = path.join(s.folder, '.aether', 'run.json');
    if (!fs.existsSync(f)) {
      await fsp.mkdir(path.dirname(f), { recursive: true });
      await fsp.writeFile(f, JSON.stringify({
        $comment: 'Aether IDE run settings. Delete a key to go back to automatic detection.',
        args: { '*': '' },
        commands: {},
        hdl: { simulator: 'auto', top: '', uvmTest: '', uvmVerbosity: 'UVM_MEDIUM', files: [], incdirs: [], defines: [], plusargs: '' },
        cpp: { sources: 'file' },
        c: { sources: 'file' },
      }, null, 2) + '\n');
    }
    return f;
  });

  handle('toolchains:detect', () => toolchains.detectAll());
  handle('toolchains:pythons', (e) => toolchains.listPythons(stateFor(e).folder));
  handle('toolchains:installCommand', (_e, id, opts) => toolchains.installCommand(id, opts));
  handle('toolchains:pyVersions', () => toolchains.PY_VERSIONS);
  handle('python:select', (e, p, scope) => {
    const s = stateFor(e);
    if (scope === 'workspace' && s.folder) {
      settings.state.pythonByWorkspace = settings.state.pythonByWorkspace || {};
      if (p) settings.state.pythonByWorkspace[s.folder] = p; else delete settings.state.pythonByWorkspace[s.folder];
      settings.saveState();
    } else settings.set({ 'run.python': p || '' });
    return true;
  });
  handle('python:current', (e) => {
    const s = stateFor(e);
    return (s.folder && settings.state.pythonByWorkspace && settings.state.pythonByWorkspace[s.folder]) || settings.get('run.python') || '';
  });

  handle('format:document', (_e, file, content, lang) => formatDocument(file, content, lang));

  handle('git:status', (e) => { const s = stateFor(e); return s.folder ? gitService.status(s.folder) : { repo: false }; });
  handle('git:head', (_e, root, file) => gitService.headContent(root, file));
  handle('git:stage', (_e, root, files) => gitService.stage(root, files));
  handle('git:unstage', (_e, root, files) => gitService.unstage(root, files));
  handle('git:discard', (_e, root, files, untracked) => gitService.discard(root, files, untracked));
  handle('git:commit', (_e, root, msg, all) => gitService.commit(root, msg, all));
  handle('git:branches', (_e, root) => gitService.branches(root));
  handle('git:checkout', (_e, root, b, create) => gitService.checkout(root, b, create));
  handle('git:pull', (_e, root) => gitService.pull(root));
  handle('git:push', (_e, root) => gitService.push(root));
  handle('git:fetch', (_e, root) => gitService.fetch(root));
  handle('git:init', (e) => { const s = stateFor(e); if (!s.folder) throw new Error('Open a folder first'); return gitService.init(s.folder); });
  handle('git:log', (_e, root) => gitService.log(root));

  handle('settings:get', () => settings.all());
  handle('settings:set', (_e, patch) => {
    const all = settings.set(patch);
    for (const s of windows.values()) if (!s.win.isDestroyed()) s.win.webContents.send('settings:changed', all);
    return all;
  });
  handle('settings:path', () => settings.file);
  handle('settings:reload', () => {
    settings.load();
    const all = settings.all();
    for (const s of windows.values()) if (!s.win.isDestroyed()) s.win.webContents.send('settings:changed', all);
    return all;
  });

  handle('claude:info', () => claude.info());
  handle('claude:agents', (e) => claude.agents(stateFor(e).folder));
  handle('claude:send', (e, req) => claude.send(e.sender, { ...req, cwd: stateFor(e).folder || os.homedir() }));
  handle('claude:stop', (_e, chatId) => claude.stop(chatId));
  handle('claude:saveChats', (e, list) => {
    const s = stateFor(e);
    if (!s.folder) return;
    settings.state.chats[s.folder] = (list || []).slice(0, 40);
    settings.saveState();
  });
}

function formatDocument(file, content, lang) {
  let cmd = null; let args = [];
  if (lang === 'c' || lang === 'cpp') {
    const bin = runner.which('clang-format');
    if (bin) { cmd = bin; args = [`--assume-filename=${file || 'file.cpp'}`]; }
  } else if (lang === 'python') {
    const ruff = runner.which('ruff'); const black = runner.which('black');
    if (ruff) { cmd = ruff; args = ['format', '-']; } else if (black) { cmd = black; args = ['-q', '-']; }
  } else if (lang === 'verilog' || lang === 'systemverilog') {
    const v = runner.which('verible-verilog-format');
    if (v) { cmd = v; args = ['-']; }
  }
  if (!cmd) return null;
  return new Promise((resolve, reject) => {
    const c = execFile(cmd, args, { timeout: 15000, maxBuffer: 64 * 1024 * 1024, cwd: file ? path.dirname(file) : undefined }, (err, stdout, stderr) => {
      if (err) return reject(new Error((stderr || err.message).toString().trim()));
      resolve(stdout.toString());
    });
    c.stdin.on('error', () => { /* ignore */ });
    c.stdin.end(content);
  });
}

// Headless self-test used by CI: loads the UI, runs a script, saves a screenshot, quits.
function smokeTest(win) {
  const out = process.env.AETHER_SMOKE;
  const logs = [];
  win.webContents.on('console-message', (e) => {
    const d = e && e.message !== undefined ? e : { level: arguments[1], message: arguments[2] };
    logs.push(`[${d.level}] ${d.message}`);
  });
  win.webContents.on('did-finish-load', () => {
    setTimeout(async () => {
      let result = null;
      try {
        const script = process.env.AETHER_SMOKE_SCRIPT ? fs.readFileSync(process.env.AETHER_SMOKE_SCRIPT, 'utf8') : 'Promise.resolve({ ready: document.body.classList.contains("ready") })';
        result = await win.webContents.executeJavaScript(script, true);
      } catch (e) { result = { error: String(e && e.message || e) }; }
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(path.join(out, 'screenshot.png'), img.toPNG());
      } catch (e) { logs.push('capture failed ' + e.message); }
      fs.writeFileSync(path.join(out, 'result.json'), JSON.stringify({ result, logs }, null, 2));
      // Leave through the normal close path, so the test also covers quitting.
      setTimeout(() => process.exit(3), 8000).unref();
      win.close();
    }, Number(process.env.AETHER_SMOKE_DELAY || 5000));
  });
}

// ------------------------------------------------------------------ lifecycle
app.on('second-instance', (_e, argv) => {
  const targets = parseArgs(argv);
  if (targets.length) for (const t of targets) createWindow(t);
  else createWindow({});
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  nativeTheme.themeSource = 'dark';
  registerAppProtocol();
  await applyShellEnv().catch(() => {});
  settings = new Settings(app.getPath('userData'));
  claude = new ClaudeService((k) => settings.get(k));
  registerIpc();

  const targets = parseArgs(process.argv);
  if (targets.length) {
    for (const t of targets) createWindow(t);
  } else {
    const last = (settings.state.lastSession || []).filter((s) => s && s.folder && fs.existsSync(s.folder));
    const seen = new Set();
    for (const s of last) {
      if (seen.has(s.folder)) continue;
      seen.add(s.folder);
      createWindow({ folder: s.folder, files: (s.files || []).filter((f) => fs.existsSync(f)) });
    }
    if (!seen.size) createWindow({});
  }
});

app.on('window-all-closed', () => {
  ptys.killAll();
  if (claude) claude.stopAll();
  app.quit();
});

app.on('before-quit', () => { ptys.killAll(); });
