import { api, el, icon } from './util.js';
import { toast, confirm } from './ui.js';

export class ToolchainsView {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('view-toolchains');
    this.data = null;
    this.pythons = [];
    this.loading = false;
  }

  async refresh() {
    if (this.loading) return;
    this.loading = true;
    this.render();
    try {
      const [data, pythons, current, versions] = await Promise.all([
        api.call('toolchains:detect'), api.call('toolchains:pythons'), api.call('python:current'), api.call('toolchains:pyVersions')]);
      this.data = data; this.pythons = pythons; this.currentPy = current; this.pyVersions = versions;
    } catch (e) { toast('Could not scan toolchains: ' + e.message, 'error'); }
    this.loading = false;
    this.render();
    this.app.runner.refreshSimulators();
  }

  async install(id, opts, label) {
    const cmd = await api.call('toolchains:installCommand', id, opts);
    if (!cmd) { toast('No installer for this item.', 'warn'); return; }
    const ok = await confirm(`Install ${label}?`, `Aether will run this in a terminal. Commands that start with sudo ask for your password there.\n\n${cmd}`, 'Install');
    if (!ok) return;
    await this.app.terminals.runCommand(cmd, {
      title: `Install ${label}`, kind: 'task',
      banner: `\x1b[38;5;45m⬇ Installing ${label}\x1b[0m\r\n\x1b[2m$ ${cmd}\x1b[0m\r\n\r\n`,
      onExit: (code) => {
        if (code === 0) toast(`${label} installed.`, 'success');
        else toast(`Installing ${label} did not finish (exit code ${code}). See the terminal for details.`, 'error', 8000);
        this.refresh();
      },
    });
  }

  async usePython(p, label) {
    await api.call('python:select', p, this.app.folder ? 'workspace' : 'global');
    this.currentPy = p;
    toast(p ? `Run will use ${label}${this.app.folder ? ' in this folder' : ''}.` : 'Run will pick Python automatically.', 'success');
    this.app.updatePythonStatus();
    this.render();
  }

  render() {
    const r = this.root;
    r.innerHTML = '';
    r.append(el('div', { class: 'view-head' }, el('span', { class: 'view-title', text: 'Languages & Toolchains' }),
      el('div', { class: 'view-actions' }, el('button', { class: 'icon-btn', title: 'Re-scan', html: icon('refresh'), onclick: () => this.refresh() }))));
    const body = el('div', { class: 'view-body pad' });
    r.append(body);
    if (this.loading && !this.data) { body.append(el('div', { class: 'muted', html: '<span class="spinner"></span> Scanning your system…' })); return; }
    if (!this.data) { body.append(el('button', { class: 'btn primary block', onclick: () => this.refresh() }, 'Scan installed toolchains')); return; }

    // ---- Python
    const py = el('div', { class: 'card' }, el('div', { class: 'card-title', html: `${icon('cube')} Python` }));
    py.append(el('p', { class: 'muted small', text: 'Pick the interpreter the Run button uses. A project .venv is picked automatically when "Automatic" is selected.' }));
    const list = el('div', { class: 'py-list' });
    const row = (label, desc, p) => {
      const cur = (this.currentPy || '') === p;
      const b = el('div', { class: `py-row ${cur ? 'current' : ''}` }, el('div', {}, el('div', { text: label }), el('div', { class: 'muted small', text: desc })),
        cur ? el('span', { class: 'chip ok', text: 'In use' }) : el('button', { class: 'btn sm', onclick: () => this.usePython(p, label) }, 'Use'));
      list.append(b);
    };
    row('Automatic', 'project .venv, otherwise python3', '');
    for (const p of this.pythons) row(`Python ${p.version}`, `${p.path} · ${p.source}`, p.path);
    py.append(list);
    const verSel = el('select', { class: 'select' });
    for (const v of this.pyVersions || []) verSel.append(el('option', { value: v }, `Python ${v}`));
    verSel.value = (this.pyVersions || [])[Math.max(0, (this.pyVersions || []).length - 3)] || '3.12';
    const pyenv = this.data.find((d) => d.id === 'pyenv');
    py.append(el('div', { class: 'card-sub', text: 'Install another version' }),
      el('div', { class: 'row gap' }, verSel,
        el('button', { class: 'btn sm primary', title: 'Fast: prebuilt package from Fedora', onclick: () => this.install('python-dnf', { version: verSel.value }, `Python ${verSel.value} (dnf)`) }, 'Install with dnf'),
        el('button', { class: 'btn sm', title: 'Builds from source; any patch version', onclick: () => this.install('python-pyenv', { version: verSel.value }, `Python ${verSel.value} (pyenv)`) }, 'with pyenv')),
      el('p', { class: 'muted small', text: `dnf installs Fedora's ready-made python3.X package in seconds. pyenv${pyenv && pyenv.installed ? ' (installed)' : ''} compiles any version from source and takes a few minutes.` }));
    body.append(py);

    // ---- C / C++ settings
    const s = this.app.settings;
    const mk = (key, opts) => {
      const sel = el('select', { class: 'select sm' });
      for (const o of opts) sel.append(el('option', { value: o }, o));
      sel.value = s[key];
      sel.addEventListener('change', () => this.app.setSetting(key, sel.value));
      return sel;
    };
    body.append(el('div', { class: 'card' }, el('div', { class: 'card-title', html: `${icon('cube')} C / C++ build` }),
      el('div', { class: 'grid2' },
        el('label', { text: 'C compiler' }), mk('run.c.compiler', ['gcc', 'clang']),
        el('label', { text: 'C standard' }), mk('run.c.std', ['c89', 'c99', 'c11', 'c17', 'c2x']),
        el('label', { text: 'C++ compiler' }), mk('run.cpp.compiler', ['g++', 'clang++']),
        el('label', { text: 'C++ standard' }), mk('run.cpp.std', ['c++11', 'c++14', 'c++17', 'c++20', 'c++23', 'c++2c']))));

    // ---- Catalogue
    const groups = new Map();
    for (const d of this.data) { if (!groups.has(d.group)) groups.set(d.group, []); groups.get(d.group).push(d); }
    for (const [g, items] of groups) {
      const card = el('div', { class: 'card' }, el('div', { class: 'card-title', text: g }));
      for (const d of items) {
        const status = d.installed ? el('span', { class: 'chip ok', text: d.version ? `v${d.version}`.replace(/^vfound$/, 'ready') : 'installed' }) : el('span', { class: 'chip off', text: 'missing' });
        let action = null;
        if (!d.installed) {
          if (d.external) action = el('span', { class: 'muted small', text: 'add to PATH' });
          else action = el('button', { class: 'btn sm', onclick: () => this.install(d.id, {}, d.name) }, 'Install');
        } else if (d.id === 'claude') action = el('button', { class: 'btn sm', onclick: () => this.app.chat.openLoginTerminal() }, 'Sign in');
        else if (d.id === 'uvm') action = el('button', { class: 'btn sm ghost', onclick: () => this.install('uvm', {}, 'UVM library') }, 'Update');
        card.append(el('div', { class: 'tc-row', title: d.path || '' }, el('span', { class: 'tc-name', text: d.name }), status, action || el('span')));
      }
      if (g.startsWith('Verilog')) {
        card.append(el('p', { class: 'muted small', text: 'For UVM without a commercial licence you need a recent Verilator plus the UVM library (the bundled UVM example passes on Verilator 5.054 and fails on 5.020). If Fedora\'s Verilator is too old, use "Latest Verilator, built from source" (takes 10 to 20 minutes). Verilator\'s UVM support is partial: agents, sequences and scoreboards run, but some features (parts of the register layer, DPI backdoor access) may not.' }));
        card.append(el('button', { class: 'btn sm primary', onclick: () => this.installVlsiBundle() }, 'Install the full open-source VLSI kit'));
      }
      body.append(card);
    }
  }

  async installVlsiBundle() {
    const cmd = 'sudo dnf install -y iverilog verilator yosys gtkwave make gcc-c++ git && mkdir -p "$HOME/.local/share/aether-ide" && ' +
      '( [ -f "$HOME/.local/share/aether-ide/uvm-core/src/uvm_pkg.sv" ] || git clone --depth 1 https://github.com/accellera-official/uvm-core.git "$HOME/.local/share/aether-ide/uvm-core" ) && echo && echo "VLSI kit ready."';
    const ok = await confirm('Install the open-source VLSI kit?', `Installs Icarus Verilog, Verilator, Yosys, GTKWave and the Accellera UVM library. It runs this in a terminal and asks for your password:\n\n${cmd}`, 'Install');
    if (!ok) return;
    await this.app.terminals.runCommand(cmd, { title: 'Install VLSI kit', kind: 'task', banner: '\x1b[38;5;45m⬇ Installing the VLSI kit\x1b[0m\r\n\r\n',
      onExit: (code) => { toast(code === 0 ? 'VLSI kit installed.' : `The VLSI kit install stopped (exit code ${code}).`, code === 0 ? 'success' : 'error', 7000); this.refresh(); } });
  }
}
