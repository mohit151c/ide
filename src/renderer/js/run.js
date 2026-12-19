import { api, el, icon, basename, dirname, join, relative, stripAnsi, bus, extname } from './util.js';
import { toast, quickPick } from './ui.js';

const SIM_LABELS = { auto: 'Sim: auto', icarus: 'Icarus Verilog', verilator: 'Verilator', vcs: 'Synopsys VCS', xcelium: 'Cadence Xcelium', questa: 'Siemens Questa' };

/** Turns compiler / simulator output into clickable problems. Exported for tests. */
export function parseProblems(text, cwd) {
  const out = [];
  const abs = (p) => (p.startsWith('/') ? p : join(cwd, p));
  const lines = stripAnsi(text).split(/\r?\n/);
  let pyFile = null; let pyLine = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = line.match(/^(.+?):(\d+):(\d+): (fatal error|error|warning|note): (.*)$/))) {
      if (m[4] !== 'note') out.push({ file: abs(m[1]), line: +m[2], col: +m[3], severity: m[4].includes('error') ? 'error' : 'warning', message: m[5], source: 'compiler' });
    } else if ((m = line.match(/^%(Error|Warning)(?:-([A-Z0-9_]+))?: (.+?):(\d+):(\d+): (.*)$/))) {
      out.push({ file: abs(m[3]), line: +m[4], col: +m[5], severity: m[1] === 'Error' ? 'error' : 'warning', message: (m[2] ? `[${m[2]}] ` : '') + m[6], source: 'verilator' });
    } else if ((m = line.match(/^(.+?\.(?:s?v|s?vh|vlog)):(\d+): (?:(error|warning|sorry): )?(.*)$/i)) && (m[3] || /error|unknown|not declared|cannot|undefined|illegal|invalid|unable|malformed/i.test(m[4])) && !/\$(finish|stop) called/.test(m[4])) {
      out.push({ file: abs(m[1]), line: +m[2], col: 1, severity: m[3] === 'warning' ? 'warning' : 'error', message: m[4], source: 'iverilog' });
    } else if ((m = line.match(/^(UVM_ERROR|UVM_FATAL|UVM_WARNING) (.+?)\((\d+)\) @ [^:]*: (.*)$/))) {
      out.push({ file: abs(m[2]), line: +m[3], col: 1, severity: m[1] === 'UVM_WARNING' ? 'warning' : 'error', message: `${m[1]}: ${m[4]}`, source: 'uvm' });
    } else if ((m = line.match(/\*(E|W|F),(\w+) \((.+?),(\d+)\|(\d+)\): (.*)$/))) {
      out.push({ file: abs(m[3]), line: +m[4], col: +m[5] + 1, severity: m[1] === 'W' ? 'warning' : 'error', message: `${m[2]}: ${m[6]}`, source: 'xcelium' });
    } else if ((m = line.match(/^\*\* (Error|Warning)(?: \(suppressible\))?: (?:\(\w+-\d+\) )?(.+?)\((\d+)\):? (.*)$/))) {
      out.push({ file: abs(m[2]), line: +m[3], col: 1, severity: m[1] === 'Error' ? 'error' : 'warning', message: m[4], source: 'questa' });
    } else if ((m = line.match(/^\s*File "(.+?)", line (\d+)/))) {
      if (!m[1].startsWith('<')) { pyFile = abs(m[1]); pyLine = +m[2]; }
    } else if (pyFile && (m = line.match(/^([A-Za-z_][\w.]*(Error|Exception|Interrupt|Exit)): ?(.*)$/))) {
      out.push({ file: pyFile, line: pyLine, col: 1, severity: 'error', message: `${m[1]}: ${m[3]}`, source: 'python' });
      pyFile = null;
    }
  }
  const seen = new Set();
  return out.filter((p) => { const k = `${p.file}:${p.line}:${p.message}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export function uvmSummary(text) {
  const t = stripAnsi(text);
  const e = t.match(/UVM_ERROR\s*:\s*(\d+)/g);
  const f = t.match(/UVM_FATAL\s*:\s*(\d+)/g);
  if (!e && !f) return null;
  const last = (arr) => (arr ? +arr[arr.length - 1].match(/(\d+)$/)[1] : 0);
  return { errors: last(e), fatals: last(f) };
}

export class Runner {
  constructor(app) {
    this.app = app;
    this.current = null;
    this.problems = [];
    this.btnRun = document.getElementById('btn-run');
    this.btnStop = document.getElementById('btn-stop');
    this.sim = document.getElementById('sim-select');
    this.btnRun.addEventListener('click', () => this.run());
    this.btnStop.addEventListener('click', () => this.stop());
    this.sim.addEventListener('change', () => { this.app.setSetting('hdl.simulator', this.sim.value); });
    this.view = document.getElementById('view-run');
    this.sim.hidden = true;
    this.refreshSimulators();
    bus.on('editor:active', (t) => this.onActive(t));
    this.problemsHost = document.getElementById('problems-host');
    this.renderProblems();
  }

  async refreshSimulators() {
    let avail = {};
    try { avail = await api.call('run:simulators'); } catch (_) { /* ignore */ }
    this.avail = avail;
    const cur = this.app.settings['hdl.simulator'] || 'auto';
    this.sim.innerHTML = '';
    for (const k of ['auto', 'icarus', 'verilator', 'vcs', 'xcelium', 'questa']) {
      const ok = k === 'auto' || avail[k];
      if (!ok && k !== cur) continue;
      this.sim.append(el('option', { value: k }, SIM_LABELS[k] + (k !== 'auto' && !avail[k] ? ' (not found)' : '')));
    }
    this.sim.value = cur;
    this.renderView();
  }

  onActive(t) {
    const hdl = t && t.path && /\.(s?v|s?vh)$/i.test(t.path);
    this.sim.hidden = !hdl;
    this.renderView();
  }

  async run() {
    if (this.current && !this.current.exited) { await this.stop(); }
    const tab = this.app.editors.activeTab;
    if (!tab || tab.kind !== 'file') { toast('Open a file to run it.', 'warn'); return; }
    if (this.app.settings['run.saveBeforeRun'] !== false) await this.app.editors.saveAll(true);
    let plan;
    try { plan = await api.call('run:plan', tab.path, { simulator: this.sim.hidden ? undefined : this.sim.value }); } catch (e) { toast(e.message, 'error'); return; }
    if (plan.error) {
      const actions = /Toolchains|install/i.test(plan.error) ? [{ label: 'Open Toolchains', run: () => this.app.showView('toolchains') }] : [];
      if (/run\.json/.test(plan.error)) actions.push({ label: 'Edit run config', run: () => this.editConfig() });
      toast(plan.error, 'error', 9000, actions);
      return;
    }
    this.setProblems([]);
    const started = performance.now();
    const before = await this.vcdTimes(plan.cwd);
    let output = '';
    this.setRunning(true, plan);
    const header = `\x1b[38;5;45m▶ ${plan.title}\x1b[0m  \x1b[2m${plan.cwd}\x1b[0m\r\n\x1b[2m$ ${plan.command.replace(/\r?\n/g, ' ')}\x1b[0m\r\n` +
      (plan.notes || []).map((n) => `\x1b[33mℹ ${n}\x1b[0m\r\n`).join('') + '\r\n';
    const term = await this.app.terminals.runCommand(plan.command, {
      title: `Run: ${plan.title}`, cwd: plan.cwd, kind: 'run', reuse: 'run', banner: header,
      onData: (d) => { if (output.length < 4e6) output += d; },
      onExit: async (code) => {
        const secs = ((performance.now() - started) / 1000).toFixed(2);
        const ok = code === 0;
        term.term.write(`\r\n\x1b[${ok ? '32' : '31'}m■ ${ok ? 'Finished' : 'Exited with code ' + code} in ${secs}s\x1b[0m\r\n`);
        this.setRunning(false);
        // Library and system-header noise (uvm-core, /usr/include…) stays in the terminal only.
        const ws = this.app.folder;
        const probs = parseProblems(output, plan.cwd).filter((p) => !ws || p.file.startsWith(ws + '/'));
        this.setProblems(probs);
        const sum = plan.uvm ? uvmSummary(output) : null;
        if (sum) {
          if (sum.errors || sum.fatals) toast(`UVM test failed: ${sum.errors} UVM_ERROR, ${sum.fatals} UVM_FATAL.`, 'error', 7000, [{ label: 'Show problems', run: () => this.app.showPanel('problems') }]);
          else if (ok) toast(`UVM test passed${plan.test ? ' (' + plan.test + ')' : ''}: no UVM errors.`, 'success', 6000);
        } else if (!ok && probs.length) toast(`${probs.filter((p) => p.severity === 'error').length || probs.length} problem(s) found.`, 'error', 6000, [{ label: 'Show problems', run: () => this.app.showPanel('problems') }]);
        const after = await this.vcdTimes(plan.cwd);
        const fresh = Object.keys(after).filter((f) => !before[f] || after[f] > before[f]);
        if (fresh.length) {
          const f = fresh[0];
          const open = this.app.editors.tabs.find((t) => t.kind === 'waveform' && t.path === f);
          if (open && open.view) open.view.load(true);
          else toast(`Waveform written: ${basename(f)}`, 'success', 8000, [{ label: 'Open waveform', run: () => this.app.editors.open(f) }]);
        }
      },
    });
    if (!term) { this.setRunning(false); return; }
    this.current = term;
  }

  async vcdTimes(dir) {
    const out = {};
    try {
      const entries = await api.call('fs:readDir', dir);
      for (const e of entries) {
        if (e.isDir || !/\.(vcd|fst)$/i.test(e.name)) continue;
        try { out[e.path] = (await api.call('fs:stat', e.path)).mtime; } catch (_) { /* gone */ }
      }
    } catch (_) { /* ignore */ }
    return out;
  }

  async stop() {
    if (!this.current || this.current.exited) return;
    if (this.current.id) await api.call('pty:kill', this.current.id).catch(() => {});
  }

  setRunning(on, plan) {
    this.btnRun.classList.toggle('running', on);
    this.btnStop.disabled = !on;
    const sb = document.getElementById('sb-run');
    sb.hidden = !on;
    sb.innerHTML = on ? `<span class="spinner"></span> Running ${plan ? plan.title : ''}` : '';
    if (!on && this.current) this.current.exited = true;
  }

  setProblems(list) {
    this.problems = list;
    const byFile = new Map();
    for (const p of list) { if (!byFile.has(p.file)) byFile.set(p.file, []); byFile.get(p.file).push(p); }
    this.app.editors.setMarkers(byFile);
    const n = list.length;
    document.getElementById('problems-count').textContent = n;
    document.querySelector('#sb-problems span:last-child').textContent = n;
    document.getElementById('sb-problems').classList.toggle('has', n > 0);
    this.renderProblems();
  }

  renderProblems() {
    const h = this.problemsHost;
    h.innerHTML = '';
    if (!this.problems.length) { h.append(el('div', { class: 'empty-note', text: 'No problems. Errors from compilers, simulators and Python tracebacks show up here after you run a file.' })); return; }
    const groups = new Map();
    for (const p of this.problems) { if (!groups.has(p.file)) groups.set(p.file, []); groups.get(p.file).push(p); }
    for (const [file, list] of groups) {
      h.append(el('div', { class: 'prob-file' }, el('b', { text: basename(file) }), el('span', { class: 'muted', text: ' ' + relative(this.app.folder || '', dirname(file)) }), el('span', { class: 'count', text: list.length })));
      for (const p of list) {
        const row = el('div', { class: `prob ${p.severity}` },
          el('span', { class: 'prob-ico', html: icon(p.severity === 'error' ? 'x' : 'alert') }),
          el('span', { class: 'prob-msg', text: p.message }),
          el('span', { class: 'muted', text: ` ${p.source} [${p.line}:${p.col}]` }));
        row.addEventListener('click', () => this.app.editors.open(p.file, { line: p.line, col: p.col }));
        h.append(row);
      }
    }
  }

  async editConfig() {
    try { const f = await api.call('run:createConfig'); this.app.editors.open(f); } catch (e) { toast(e.message, 'warn'); }
  }

  async choosePython() {
    let current = '';
    try { current = await api.call('python:current'); } catch (_) { /* ignore */ }
    const pick = await quickPick({
      placeholder: 'Select the Python interpreter used by Run',
      items: async () => {
        const list = await api.call('toolchains:pythons');
        const items = [{ label: 'Automatic', description: 'workspace .venv, then python3', value: '', icon: 'sparkle' }];
        for (const p of list) items.push({ label: `Python ${p.version}`, description: p.path, detail: p.source + (p.path === current ? ' · current' : ''), value: p.path, icon: 'cube' });
        items.push({ label: 'Install another Python version…', value: '__install', icon: 'download' });
        return items;
      },
    });
    if (!pick) return;
    if (pick.value === '__install') { this.app.showView('toolchains'); return; }
    await api.call('python:select', pick.value, this.app.folder ? 'workspace' : 'global');
    toast(pick.value ? `Run will use ${pick.label} (${pick.value})${this.app.folder ? ' in this folder' : ''}.` : 'Run will pick Python automatically.', 'success');
    this.app.updatePythonStatus();
  }

  renderView() {
    const v = this.view;
    if (!v) return;
    const tab = this.app.editors ? this.app.editors.activeTab : null;
    const a = this.avail || {};
    v.innerHTML = '';
    v.append(el('div', { class: 'view-head' }, el('span', { class: 'view-title', text: 'Run & Simulate' })));
    const body = el('div', { class: 'view-body pad' });
    v.append(body);
    body.append(el('button', { class: 'btn primary block big', onclick: () => this.run(), html: `${icon('play')} Run ${tab && tab.path ? basename(tab.path) : 'current file'}` }),
      el('p', { class: 'muted small', text: 'F5 runs the file in the active tab. The Run terminal takes keyboard input, so cin / input() / scanf work.' }));
    const isHdl = tab && tab.path && /\.(s?v|s?vh)$/i.test(tab.path);
    const card = (title, ...kids) => el('div', { class: 'card' }, el('div', { class: 'card-title', text: title }), ...kids);
    if (isHdl) {
      const sel = el('select', { class: 'select' });
      for (const k of ['auto', 'icarus', 'verilator', 'vcs', 'xcelium', 'questa']) sel.append(el('option', { value: k }, SIM_LABELS[k] + (k !== 'auto' && !a[k] ? ' (not found)' : '')));
      sel.value = this.app.settings['hdl.simulator'] || 'auto';
      sel.addEventListener('change', () => { this.app.setSetting('hdl.simulator', sel.value); this.sim.value = sel.value; });
      body.append(card('Simulator', sel,
        el('p', { class: 'muted small', text: 'Auto uses Icarus for plain Verilog/SV and the best UVM-capable simulator for UVM (Xcelium, VCS, Questa if on your PATH, otherwise Verilator).' })));
    }
    body.append(card('Detected simulators', el('div', { class: 'chips' },
      ...['icarus', 'verilator', 'vcs', 'xcelium', 'questa'].map((k) => el('span', { class: `chip ${a[k] ? 'ok' : 'off'}`, text: SIM_LABELS[k] }))),
    el('button', { class: 'btn sm', onclick: () => this.refreshSimulators() }, 'Re-scan')));
    body.append(card('Project run settings',
      el('p', { class: 'muted small', text: 'Set the top module, UVM test, extra files, defines, program arguments or a custom command per file in .aether/run.json.' }),
      el('button', { class: 'btn sm', onclick: () => this.editConfig() }, 'Open .aether/run.json')));
    if (tab && tab.path && extname(tab.path) === '.py') {
      body.append(card('Python', el('button', { class: 'btn sm', onclick: () => this.choosePython() }, 'Choose interpreter…')));
    }
  }
}
