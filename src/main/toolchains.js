'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { which } = require('./runner');

const UVM_DIR = path.join(os.homedir(), '.local', 'share', 'aether-ide', 'uvm-core');

// Each entry: how to detect it, and the Fedora packages that install it.
const CATALOG = [
  { id: 'gcc', name: 'GCC (C compiler)', group: 'C / C++', bin: 'gcc', ver: ['--version'], dnf: ['gcc'] },
  { id: 'gxx', name: 'G++ (C++ compiler)', group: 'C / C++', bin: 'g++', ver: ['--version'], dnf: ['gcc-c++'] },
  { id: 'clang', name: 'Clang / Clang++', group: 'C / C++', bin: 'clang', ver: ['--version'], dnf: ['clang'] },
  { id: 'gdb', name: 'GDB debugger', group: 'C / C++', bin: 'gdb', ver: ['--version'], dnf: ['gdb'] },
  { id: 'make', name: 'Make', group: 'C / C++', bin: 'make', ver: ['--version'], dnf: ['make'] },
  { id: 'cmake', name: 'CMake', group: 'C / C++', bin: 'cmake', ver: ['--version'], dnf: ['cmake'] },
  { id: 'clang-format', name: 'clang-format (formatter)', group: 'C / C++', bin: 'clang-format', ver: ['--version'], dnf: ['clang-tools-extra'] },
  { id: 'iverilog', name: 'Icarus Verilog', group: 'Verilog / SystemVerilog / UVM', bin: 'iverilog', ver: ['-V'], dnf: ['iverilog'] },
  { id: 'verilator', name: 'Verilator (SV + UVM, 5.x)', group: 'Verilog / SystemVerilog / UVM', bin: 'verilator', ver: ['--version'], dnf: ['verilator'] },
  { id: 'verilator-src', name: 'Latest Verilator, built from source (best UVM support)', group: 'Verilog / SystemVerilog / UVM', custom: 'verilator-src' },
  { id: 'yosys', name: 'Yosys (synthesis)', group: 'Verilog / SystemVerilog / UVM', bin: 'yosys', ver: ['-V'], dnf: ['yosys'] },
  { id: 'gtkwave', name: 'GTKWave (waveforms)', group: 'Verilog / SystemVerilog / UVM', bin: 'gtkwave', ver: ['--version'], dnf: ['gtkwave'] },
  { id: 'uvm', name: 'UVM library (Accellera uvm-core)', group: 'Verilog / SystemVerilog / UVM', custom: 'uvm' },
  { id: 'vcs', name: 'Synopsys VCS (your licence)', group: 'Verilog / SystemVerilog / UVM', bin: 'vcs', ver: ['-ID'], external: true },
  { id: 'xrun', name: 'Cadence Xcelium (your licence)', group: 'Verilog / SystemVerilog / UVM', bin: 'xrun', ver: ['-version'], external: true },
  { id: 'qrun', name: 'Siemens Questa (your licence)', group: 'Verilog / SystemVerilog / UVM', bin: 'qrun', ver: ['-version'], external: true },
  { id: 'pyenv', name: 'pyenv (any Python version)', group: 'Python', bin: 'pyenv', ver: ['--version'], dnf: ['pyenv'] },
  { id: 'pip', name: 'pip', group: 'Python', bin: 'pip3', ver: ['--version'], dnf: ['python3-pip'] },
  { id: 'node', name: 'Node.js', group: 'Other languages', bin: 'node', ver: ['--version'], dnf: ['nodejs', 'npm'] },
  { id: 'java', name: 'Java (OpenJDK 21)', group: 'Other languages', bin: 'java', ver: ['-version'], dnf: ['java-21-openjdk-devel'] },
  { id: 'go', name: 'Go', group: 'Other languages', bin: 'go', ver: ['version'], dnf: ['golang'] },
  { id: 'rust', name: 'Rust + Cargo', group: 'Other languages', bin: 'cargo', ver: ['--version'], dnf: ['rust', 'cargo'] },
  { id: 'git', name: 'Git', group: 'Tools', bin: 'git', ver: ['--version'], dnf: ['git'] },
  { id: 'claude', name: 'Claude Code CLI', group: 'Tools', bin: 'claude', ver: ['--version'], custom: 'claude' },
];

const PY_VERSIONS = ['3.9', '3.10', '3.11', '3.12', '3.13', '3.14'];

function run(bin, args, timeout = 4000) {
  return new Promise((resolve) => {
    execFile(bin, args, { timeout, env: process.env, maxBuffer: 2 * 1024 * 1024 }, (err, stdout, stderr) => {
      const out = `${stdout || ''}${stderr || ''}`.trim();
      resolve({ ok: !err || !!out, out, code: err ? err.code : 0 });
    });
  });
}

function firstVersion(text) {
  const m = String(text).match(/\d+\.\d+(\.\d+)?/);
  return m ? m[0] : (String(text).split('\n')[0] || '').slice(0, 60);
}

async function detectOne(entry) {
  if (entry.custom === 'verilator-src') {
    const p = path.join(os.homedir(), '.local', 'bin', 'verilator');
    if (!fs.existsSync(p)) return { installed: false };
    const r = await run(p, ['--version']);
    return { installed: true, path: p, version: firstVersion(r.out) };
  }
  if (entry.custom === 'uvm') {
    const ok = fs.existsSync(path.join(UVM_DIR, 'src', 'uvm_pkg.sv')) || !!(process.env.UVM_HOME && fs.existsSync(path.join(process.env.UVM_HOME, 'src', 'uvm_pkg.sv')));
    return { installed: ok, version: ok ? 'found' : '', path: ok ? (fs.existsSync(UVM_DIR) ? UVM_DIR : process.env.UVM_HOME) : '' };
  }
  const p = which(entry.bin) || (entry.bin === 'claude' ? findClaude() : null);
  if (!p) return { installed: false };
  const r = await run(p, entry.ver);
  return { installed: true, path: p, version: firstVersion(r.out) };
}

function findClaude() {
  const h = os.homedir();
  for (const p of [path.join(h, '.local', 'bin', 'claude'), path.join(h, '.claude', 'local', 'claude'), path.join(h, '.npm-global', 'bin', 'claude'), '/usr/local/bin/claude', '/usr/bin/claude']) {
    try { fs.accessSync(p, fs.constants.X_OK); return p; } catch (_) { /* next */ }
  }
  return null;
}

async function detectAll() {
  const res = await Promise.all(CATALOG.map(async (e) => ({ ...e, ...(await detectOne(e)) })));
  return res;
}

async function listPythons(workspace) {
  const found = new Map();
  const add = async (p, source) => {
    let real;
    try { real = fs.realpathSync(p); } catch (_) { return; }
    if (found.has(p)) return;
    const r = await run(p, ['--version'], 3000);
    if (!/Python\s+\d/.test(r.out)) return;
    found.set(p, { path: p, real, version: firstVersion(r.out), source });
  };
  const dirs = (process.env.PATH || '').split(':').filter(Boolean);
  const seen = new Set();
  for (const d of dirs) {
    let entries = [];
    try { entries = fs.readdirSync(d); } catch (_) { continue; }
    for (const name of entries) {
      if (!/^python3(\.\d+)?$/.test(name)) continue;
      const full = path.join(d, name);
      if (seen.has(full)) continue;
      seen.add(full);
      if (d.includes('.pyenv/shims')) continue;
      await add(full, 'system');
    }
  }
  const pyenvRoot = process.env.PYENV_ROOT || path.join(os.homedir(), '.pyenv');
  try {
    for (const v of fs.readdirSync(path.join(pyenvRoot, 'versions'))) {
      const p = path.join(pyenvRoot, 'versions', v, 'bin', 'python');
      if (fs.existsSync(p)) await add(p, 'pyenv');
    }
  } catch (_) { /* no pyenv */ }
  if (workspace) {
    for (const v of ['.venv', 'venv', 'env']) {
      const p = path.join(workspace, v, 'bin', 'python');
      if (fs.existsSync(p)) await add(p, 'venv');
    }
  }
  // De-duplicate entries that resolve to the same binary, keeping the most specific name.
  const byReal = new Map();
  for (const e of found.values()) {
    const prev = byReal.get(e.real + e.source);
    if (!prev || path.basename(e.path).length > path.basename(prev.path).length) byReal.set(e.real + e.source, e);
  }
  return [...byReal.values()].sort((a, b) => b.version.localeCompare(a.version, undefined, { numeric: true }));
}

function installCommand(id, opts = {}) {
  if (id === 'uvm') {
    const d = UVM_DIR;
    return `mkdir -p "${path.dirname(d)}" && rm -rf "${d}.tmp" && git clone --depth 1 https://github.com/accellera-official/uvm-core.git "${d}.tmp" && rm -rf "${d}" && mv "${d}.tmp" "${d}" && echo && echo "UVM library installed at ${d}"`;
  }
  if (id === 'verilator-src') {
    // Fedora's packaged Verilator can lag behind; UVM needs a recent 5.x. Builds into ~/.local (no sudo for the build itself).
    return 'sudo dnf install -y git make autoconf g++ flex bison help2man perl python3 ccache zlib-devel && ' +
      'rm -rf "$HOME/.cache/aether-ide/verilator-src" && git clone --depth 1 --branch stable https://github.com/verilator/verilator.git "$HOME/.cache/aether-ide/verilator-src" && ' +
      'cd "$HOME/.cache/aether-ide/verilator-src" && autoconf && ./configure --prefix="$HOME/.local" && make -j"$(nproc)" && make install && echo && "$HOME/.local/bin/verilator" --version';
  }
  if (id === 'claude') {
    return 'curl -fsSL https://claude.ai/install.sh | bash && echo && echo "Claude Code installed. Run: claude   (to sign in)"';
  }
  if (id === 'python-dnf') {
    return `sudo dnf install -y python${opts.version} && python${opts.version} --version`;
  }
  if (id === 'python-pyenv') {
    // pyenv builds Python from source, so it needs the build dependencies first.
    return `sudo dnf install -y pyenv make gcc patch zlib-devel bzip2 bzip2-devel readline-devel sqlite sqlite-devel openssl-devel tk-devel libffi-devel xz-devel libuuid-devel gdbm-libs libnsl2 && pyenv install -s ${opts.version} && echo && echo "Installed: $(pyenv root)/versions/$(pyenv latest ${opts.version})"`;
  }
  const e = CATALOG.find((x) => x.id === id);
  if (!e || !e.dnf) return null;
  return `sudo dnf install -y ${e.dnf.join(' ')}`;
}

module.exports = { CATALOG, PY_VERSIONS, detectAll, listPythons, installCommand, findClaude, UVM_DIR };
