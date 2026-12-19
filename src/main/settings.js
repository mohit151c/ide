'use strict';
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  'workbench.theme': 'aether-neon',
  'editor.fontSize': 14,
  'editor.fontFamily': "'JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Source Code Pro', 'DejaVu Sans Mono', monospace",
  'editor.fontLigatures': true,
  'editor.tabSize': 4,
  'editor.insertSpaces': true,
  'editor.wordWrap': 'off',
  'editor.minimap': true,
  'editor.lineNumbers': 'on',
  'editor.renderWhitespace': 'selection',
  'editor.cursorSmoothCaretAnimation': 'on',
  'editor.smoothScrolling': true,
  'editor.bracketPairColorization': true,
  'editor.formatOnSave': false,
  'files.autoSave': 'off', // off | afterDelay | onFocusChange
  'files.autoSaveDelay': 1000,
  'files.exclude': ['.git', 'node_modules', '__pycache__', 'obj_dir', '.cache', '.venv'],
  'terminal.shell': '',
  'terminal.fontSize': 13,
  'run.saveBeforeRun': true,
  'run.python': '', // empty = auto (workspace .venv, then python3)
  'run.c.compiler': 'gcc',
  'run.c.std': 'c17',
  'run.cpp.compiler': 'g++',
  'run.cpp.std': 'c++20',
  'run.cpp.flags': '-O2 -Wall -Wextra',
  'hdl.simulator': 'auto', // auto | icarus | verilator | vcs | xcelium | questa
  'hdl.uvmHome': '',
  'hdl.uvmVerbosity': 'UVM_MEDIUM',
  'claude.model': '',
  'claude.permissionMode': 'acceptEdits',
  'claude.path': '',
};

class Settings {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'settings.json');
    this.stateFile = path.join(dir, 'state.json');
    this.values = { ...DEFAULTS };
    this.state = { recent: [], windows: [], chats: {}, pythonByWorkspace: {} };
    this.load();
  }

  load() {
    try { fs.mkdirSync(this.dir, { recursive: true }); } catch (_) { /* ignore */ }
    try {
      const user = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (user && typeof user === 'object') this.values = { ...DEFAULTS, ...user };
    } catch (_) { /* first run or bad JSON: keep defaults */ }
    try {
      const st = JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      if (st && typeof st === 'object') this.state = { ...this.state, ...st };
    } catch (_) { /* ignore */ }
  }

  all() { return { ...this.values }; }

  get(key) { return this.values[key]; }

  set(patch) {
    for (const [k, v] of Object.entries(patch || {})) {
      if (v === null || v === undefined) delete this.values[k];
      else this.values[k] = v;
    }
    this.values = { ...DEFAULTS, ...this.values };
    this.saveSettings();
    return this.all();
  }

  saveSettings() {
    const diff = {};
    for (const [k, v] of Object.entries(this.values)) {
      if (JSON.stringify(v) !== JSON.stringify(DEFAULTS[k])) diff[k] = v;
    }
    writeAtomic(this.file, JSON.stringify(diff, null, 2) + '\n');
  }

  saveState() { writeAtomic(this.stateFile, JSON.stringify(this.state, null, 2)); }

  addRecent(folder) {
    if (!folder) return;
    this.state.recent = [folder, ...this.state.recent.filter((f) => f !== folder)].slice(0, 15);
    this.saveState();
  }
}

function writeAtomic(file, data) {
  const tmp = file + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch (_) { /* ignore */ }
    console.error('settings write failed', e.message);
  }
}

module.exports = { Settings, DEFAULTS };
