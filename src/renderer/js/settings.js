import { api, el } from './util.js';

const SCHEMA = [
  { group: 'Appearance', items: [
    { key: 'workbench.theme', label: 'Theme', type: 'select', options: [['aether-neon', 'Aether Neon (dark)'], ['aether-violet', 'Midnight Violet (dark)'], ['aether-light', 'Solar Light']] },
    { key: 'editor.fontSize', label: 'Editor font size', type: 'number', min: 8, max: 40 },
    { key: 'terminal.fontSize', label: 'Terminal font size', type: 'number', min: 8, max: 40 },
    { key: 'editor.fontFamily', label: 'Font family', type: 'text' },
    { key: 'editor.fontLigatures', label: 'Font ligatures', type: 'bool' },
    { key: 'editor.minimap', label: 'Show minimap', type: 'bool' },
  ] },
  { group: 'Editor', items: [
    { key: 'editor.tabSize', label: 'Tab size', type: 'number', min: 1, max: 16 },
    { key: 'editor.insertSpaces', label: 'Insert spaces instead of tabs', type: 'bool' },
    { key: 'editor.wordWrap', label: 'Word wrap', type: 'select', options: [['off', 'Off'], ['on', 'On'], ['bounded', 'Bounded']] },
    { key: 'editor.lineNumbers', label: 'Line numbers', type: 'select', options: [['on', 'On'], ['relative', 'Relative'], ['off', 'Off']] },
    { key: 'editor.renderWhitespace', label: 'Show whitespace', type: 'select', options: [['none', 'None'], ['selection', 'In selection'], ['boundary', 'Boundary'], ['all', 'All']] },
    { key: 'editor.bracketPairColorization', label: 'Colour matching brackets', type: 'bool' },
    { key: 'editor.smoothScrolling', label: 'Smooth scrolling', type: 'bool' },
    { key: 'editor.formatOnSave', label: 'Format on save', type: 'bool', hint: 'Uses clang-format, ruff/black or verible when installed.' },
  ] },
  { group: 'Files', items: [
    { key: 'files.autoSave', label: 'Auto save', type: 'select', options: [['off', 'Off'], ['afterDelay', 'After a delay'], ['onFocusChange', 'When the editor loses focus']] },
    { key: 'files.autoSaveDelay', label: 'Auto save delay (ms)', type: 'number', min: 200, max: 60000 },
    { key: 'files.exclude', label: 'Hidden folders and files', type: 'list', hint: 'Comma separated names hidden from the explorer and search.' },
  ] },
  { group: 'Run', items: [
    { key: 'run.saveBeforeRun', label: 'Save all files before running', type: 'bool' },
    { key: 'run.cpp.flags', label: 'Extra C++ flags', type: 'text' },
    { key: 'hdl.simulator', label: 'Default HDL simulator', type: 'select', options: [['auto', 'Automatic'], ['icarus', 'Icarus Verilog'], ['verilator', 'Verilator'], ['vcs', 'Synopsys VCS'], ['xcelium', 'Cadence Xcelium'], ['questa', 'Siemens Questa']] },
    { key: 'hdl.uvmHome', label: 'UVM home', type: 'text', hint: 'Leave empty to use $UVM_HOME or the library installed from Toolchains.' },
    { key: 'hdl.uvmVerbosity', label: 'UVM verbosity', type: 'select', options: [['UVM_NONE', 'UVM_NONE'], ['UVM_LOW', 'UVM_LOW'], ['UVM_MEDIUM', 'UVM_MEDIUM'], ['UVM_HIGH', 'UVM_HIGH'], ['UVM_FULL', 'UVM_FULL'], ['UVM_DEBUG', 'UVM_DEBUG']] },
    { key: 'terminal.shell', label: 'Terminal shell', type: 'text', hint: 'Empty uses your login shell.' },
  ] },
  { group: 'Claude', items: [
    { key: 'claude.model', label: 'Model', type: 'select', options: [['', 'Claude Code default'], ['opus', 'Opus (most capable)'], ['sonnet', 'Sonnet (balanced)'], ['haiku', 'Haiku (fastest)']] },
    { key: 'claude.permissionMode', label: 'Permissions', type: 'select', options: [['default', 'Ask: read-only, Claude asks before edits'], ['acceptEdits', 'Auto-accept file edits'], ['plan', 'Plan only (no changes)'], ['bypassPermissions', 'Full auto (runs commands without asking)']] },
    { key: 'claude.path', label: 'Path to claude', type: 'text', hint: 'Leave empty to find it automatically.' },
  ] },
];

export class SettingsView {
  constructor(app) { this.app = app; }

  render() {
    const s = this.app.settings;
    const root = el('div', { class: 'settings' });
    const head = el('div', { class: 'settings-head' }, el('h1', { text: 'Settings' }), el('span', { class: 'grow' }),
      el('button', { class: 'btn sm', onclick: async () => { const p = await api.call('settings:path'); await api.call('fs:writeFile', p, JSON.stringify(s, null, 2) + '\n').catch(() => {}); this.app.editors.open(p); } }, 'Open settings.json'));
    root.append(head);
    for (const g of SCHEMA) {
      const sec = el('section', { class: 'settings-group' }, el('h2', { text: g.group }));
      for (const it of g.items) {
        let input;
        const v = s[it.key];
        if (it.type === 'bool') {
          input = el('label', { class: 'switch' }, el('input', { type: 'checkbox', checked: !!v }), el('span', { class: 'slider' }));
          input.querySelector('input').addEventListener('change', (e) => this.app.setSetting(it.key, e.target.checked));
        } else if (it.type === 'select') {
          input = el('select', { class: 'select' });
          for (const [val, label] of it.options) input.append(el('option', { value: val }, label));
          input.value = v ?? '';
          input.addEventListener('change', () => this.app.setSetting(it.key, input.value));
        } else if (it.type === 'number') {
          input = el('input', { class: 'input num', type: 'number', min: it.min, max: it.max, value: v });
          input.addEventListener('change', () => { const n = Math.max(it.min, Math.min(it.max, parseInt(input.value, 10) || it.min)); input.value = n; this.app.setSetting(it.key, n); });
        } else if (it.type === 'list') {
          input = el('input', { class: 'input', value: (v || []).join(', ') });
          input.addEventListener('change', () => this.app.setSetting(it.key, input.value.split(',').map((x) => x.trim()).filter(Boolean)));
        } else {
          input = el('input', { class: 'input', value: v ?? '', spellcheck: 'false' });
          input.addEventListener('change', () => this.app.setSetting(it.key, input.value));
        }
        sec.append(el('div', { class: 'setting' }, el('div', { class: 'setting-text' }, el('div', { class: 'setting-label', text: it.label }), it.hint ? el('div', { class: 'muted small', text: it.hint }) : null, el('div', { class: 'setting-key', text: it.key })), input));
      }
      root.append(sec);
    }
    return root;
  }
}
