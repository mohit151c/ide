'use strict';
// Works out the shell command behind the Run button for a given file.
// Everything here is plain Node so it can be unit tested without Electron.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const HDL_EXT = new Set(['.v', '.sv', '.vh', '.svh', '.vlog']);
const HDL_HEADER_EXT = new Set(['.vh', '.svh']);
const PROJECT_DIR_NAMES = new Set(['tb', 'test', 'tests', 'testbench', 'rtl', 'src', 'hdl', 'sim', 'verif', 'env', 'seq',
  'seqs', 'sequences', 'agent', 'agents', 'dut', 'design', 'uvm', 'top', 'include', 'inc', 'pkg', 'if', 'interfaces']);

const LANG_BY_EXT = {
  '.py': 'python', '.pyw': 'python',
  '.c': 'c',
  '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.c++': 'cpp', '.cp': 'cpp',
  '.v': 'verilog', '.vh': 'verilog', '.vlog': 'verilog',
  '.sv': 'systemverilog', '.svh': 'systemverilog',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript',
  '.java': 'java',
  '.go': 'go',
  '.rs': 'rust',
  '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell',
  '.rb': 'ruby',
  '.pl': 'perl',
  '.php': 'php',
  '.lua': 'lua',
  '.r': 'r', '.R': 'r',
  '.tcl': 'tcl',
  '.m': 'octave',
};

function q(s) {
  s = String(s);
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

function languageOf(file) {
  const base = path.basename(file);
  if (/^(GNU)?[Mm]akefile$/.test(base)) return 'make';
  if (base === 'CMakeLists.txt') return 'cmake';
  const ext = path.extname(file);
  return LANG_BY_EXT[ext] || LANG_BY_EXT[ext.toLowerCase()] || null;
}

function buildDirFor(key) {
  const h = crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 12);
  return path.join(os.homedir(), '.cache', 'aether-ide', 'build', h);
}

function which(cmd, envPath) {
  const dirs = (envPath || process.env.PATH || '').split(':');
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, cmd);
    try { fs.accessSync(p, fs.constants.X_OK); if (fs.statSync(p).isFile()) return p; } catch (_) { /* keep looking */ }
  }
  return null;
}

function readRunConfig(workspace) {
  if (!workspace) return {};
  const f = path.join(workspace, '.aether', 'run.json');
  try { return JSON.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (_) { return {}; }
}

// ---------------------------------------------------------------- HDL analysis
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/\/\/[^\n]*/g, '');
}

function analyzeHdl(files /* {path: content} */) {
  const modules = []; // {name, file, body}
  const packages = []; // {name, file}
  const imports = {}; // file -> [pkg]
  const included = new Set(); // basenames that are `include'd
  const classes = []; // {name, base, file}
  let usesUvm = false;
  const runTestArg = [];

  for (const [file, raw] of Object.entries(files)) {
    if (/\buvm_pkg\b|uvm_macros\.svh/.test(raw)) usesUvm = true;
    const src = stripComments(raw);
    for (const m of src.matchAll(/`include\s+"([^"]+)"/g)) included.add(path.basename(m[1]));
    for (const m of src.matchAll(/\brun_test\s*\(\s*(?:"([^"]*)")?\s*\)/g)) runTestArg.push(m[1] || '');
    const code = src.replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
    for (const m of code.matchAll(/(?:^|[;\s])package\s+(\w+)\s*;/g)) packages.push({ name: m[1], file });
    const imp = [];
    for (const m of code.matchAll(/\bimport\s+(\w+)\s*::/g)) imp.push(m[1]);
    imports[file] = imp;
    const modRe = /\b(?:macro)?(?:module|program)\s+(?:automatic\s+|static\s+)?(\w+)([\s\S]*?)\b(?:endmodule|endprogram)\b/g;
    for (const m of code.matchAll(modRe)) modules.push({ name: m[1], file, body: m[2] });
    for (const m of code.matchAll(/\bclass\s+(\w+)\s*(?:#\s*\([^;]*?\))?\s+extends\s+(\w+)/g)) classes.push({ name: m[1], base: m[2], file });
  }

  // Top-level modules: declared but never instantiated by another module.
  const names = modules.map((m) => m.name);
  const instantiated = new Set();
  for (const name of names) {
    const re = new RegExp(`(^|[^\\w$.])${name}\\s*(#\\s*\\(|[A-Za-z_]\\w*\\s*[\\(\\[])`, 'm');
    for (const m of modules) {
      if (m.name !== name && re.test(m.body)) { instantiated.add(name); break; }
    }
  }
  let tops = names.filter((n) => !instantiated.has(n));
  const tbLike = (n) => /(^tb|tb$|_tb|tb_|test|top|bench)/i.test(n);
  tops.sort((a, b) => (tbLike(b) ? 1 : 0) - (tbLike(a) ? 1 : 0));

  // UVM tests: classes deriving (transitively) from uvm_test; prefer leaves.
  const byName = new Map(classes.map((c) => [c.name, c]));
  const isTest = (c, seen = new Set()) => {
    if (!c || seen.has(c.name)) return false;
    if (c.base === 'uvm_test') return true;
    seen.add(c.name);
    return isTest(byName.get(c.base), seen);
  };
  const tests = classes.filter((c) => isTest(c)).map((c) => c.name);
  const extended = new Set(classes.map((c) => c.base));
  const leafTests = tests.filter((t) => !extended.has(t));

  return { modules: names, tops, packages, imports, included: [...included], usesUvm, tests, leafTests, runTestArg };
}

function orderHdlFiles(fileList, analysis) {
  // Packages first (dependencies before users), then interfaces, then the rest; testbenches last.
  const pkgFile = new Map(analysis.packages.map((p) => [p.name, p.file]));
  const pkgFiles = [...new Set(analysis.packages.map((p) => p.file))];
  const visited = new Set();
  const ordered = [];
  const visit = (f, stack = new Set()) => {
    if (visited.has(f) || stack.has(f)) return;
    stack.add(f);
    for (const imp of analysis.imports[f] || []) {
      const dep = pkgFile.get(imp);
      if (dep && dep !== f) visit(dep, stack);
    }
    visited.add(f);
    ordered.push(f);
  };
  for (const f of pkgFiles) visit(f);
  const rest = fileList.filter((f) => !visited.has(f));
  const score = (f) => {
    const b = path.basename(f).toLowerCase();
    if (/(^|_)(if|intf|interface)(_|\.)/.test(b)) return 0;
    if (/(tb|test|top|bench)/.test(b)) return 2;
    return 1;
  };
  rest.sort((a, b) => score(a) - score(b) || a.localeCompare(b));
  return [...ordered, ...rest];
}

function collectHdlFiles(startFile, workspace, excludes) {
  let root = path.dirname(startFile);
  // Walk up out of folders named like tb/ rtl/ src/ so the whole project compiles together,
  // but only while the parent looks like the same project (it has sibling tb/rtl/... folders or HDL files).
  for (let i = 0; i < 3; i++) {
    const name = path.basename(root).toLowerCase();
    const parent = path.dirname(root);
    if (!PROJECT_DIR_NAMES.has(name) || parent === root) break;
    if (workspace && !(parent + path.sep).startsWith(workspace + path.sep) && parent !== workspace) break;
    let siblings = [];
    try { siblings = fs.readdirSync(parent, { withFileTypes: true }); } catch (_) { break; }
    const related = siblings.some((e) => (e.isDirectory() && e.name !== path.basename(root) && PROJECT_DIR_NAMES.has(e.name.toLowerCase())) ||
      (e.isFile() && HDL_EXT.has(path.extname(e.name).toLowerCase())));
    if (!related) break;
    root = parent;
  }
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 6 || out.length > 800) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if ((excludes || []).includes(e.name) || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, depth + 1);
      else if (HDL_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
    }
  };
  walk(root, 0);
  if (!out.includes(startFile) && fs.existsSync(startFile)) out.push(startFile);
  return { root, files: out };
}

function resolveUvmHome(settings) {
  const cands = [settings['hdl.uvmHome'], process.env.UVM_HOME, path.join(os.homedir(), '.local', 'share', 'aether-ide', 'uvm-core')];
  for (const c of cands) {
    if (!c) continue;
    if (fs.existsSync(path.join(c, 'src', 'uvm_pkg.sv'))) return c;
  }
  return null;
}

function pickSimulator(pref, usesUvm, avail) {
  if (pref && pref !== 'auto') return pref;
  if (usesUvm) {
    for (const s of ['xcelium', 'vcs', 'questa']) if (avail[s]) return s;
    if (avail.verilator) return 'verilator';
    return null;
  }
  if (avail.icarus) return 'icarus';
  if (avail.verilator) return 'verilator';
  for (const s of ['xcelium', 'vcs', 'questa']) if (avail[s]) return s;
  return null;
}

function simulatorAvailability(envPath) {
  return {
    icarus: !!(which('iverilog', envPath) && which('vvp', envPath)),
    verilator: !!which('verilator', envPath),
    vcs: !!which('vcs', envPath),
    xcelium: !!which('xrun', envPath),
    questa: !!(which('qrun', envPath) || which('vsim', envPath)),
  };
}

function planHdl(file, ctx) {
  const { workspace, settings, runConfig = {}, envPath } = ctx;
  const hcfg = runConfig.hdl || {};
  const excludes = settings['files.exclude'] || [];
  let root;
  let files;
  if (Array.isArray(hcfg.files) && hcfg.files.length) {
    root = workspace || path.dirname(file);
    files = hcfg.files.map((f) => path.resolve(root, f));
  } else {
    ({ root, files } = collectHdlFiles(file, workspace, excludes));
  }
  const contents = {};
  for (const f of files) { try { contents[f] = fs.readFileSync(f, 'utf8'); } catch (_) { /* skip */ } }
  const a = analyzeHdl(contents);
  const includedNames = new Set(a.included);
  let compileFiles = files.filter((f) => !HDL_HEADER_EXT.has(path.extname(f).toLowerCase()) && !includedNames.has(path.basename(f)));
  compileFiles = orderHdlFiles(compileFiles, a);
  const incdirs = [...new Set([root, ...files.map((f) => path.dirname(f)), ...(hcfg.incdirs || []).map((d) => path.resolve(root, d))])];
  const top = hcfg.top || a.tops[0] || null;
  const notes = [];
  if (!top) return { error: 'Could not find a top-level module. Add one, or set "hdl.top" in .aether/run.json.' };
  if (a.tops.length > 1 && !hcfg.top) notes.push(`Several top-level modules found (${a.tops.join(', ')}); using ${top}. Set "hdl.top" in .aether/run.json to choose.`);
  const avail = simulatorAvailability(envPath);
  const sim = pickSimulator(hcfg.simulator || ctx.simulator || settings['hdl.simulator'], a.usesUvm, avail);
  if (!sim) {
    return { error: a.usesUvm
      ? 'This is a UVM testbench, and no UVM-capable simulator is installed. Open Toolchains and install Verilator plus the UVM library (or add VCS / Xcelium / Questa to your PATH).'
      : 'No Verilog simulator found. Open Toolchains and install Icarus Verilog or Verilator.' };
  }
  const simTool = { icarus: avail.icarus, verilator: avail.verilator, vcs: avail.vcs, xcelium: avail.xcelium, questa: avail.questa }[sim];
  if (!simTool) return { error: `The ${sim} simulator is not installed or not on your PATH. Install it from Toolchains, or pick another simulator.` };

  let test = hcfg.uvmTest || '';
  if (a.usesUvm && !test) {
    const explicit = a.runTestArg.find((x) => x);
    if (!explicit) test = a.leafTests[0] || a.tests[0] || '';
    if (a.leafTests.length > 1 && !explicit) notes.push(`UVM tests found: ${a.leafTests.join(', ')}. Running ${test}; set "hdl.uvmTest" in .aether/run.json to pick another.`);
  }
  const verbosity = hcfg.uvmVerbosity || settings['hdl.uvmVerbosity'] || 'UVM_MEDIUM';
  const plus = [];
  if (a.usesUvm) {
    if (test) plus.push(`+UVM_TESTNAME=${test}`);
    plus.push(`+UVM_VERBOSITY=${verbosity}`);
  }
  if (hcfg.plusargs) plus.push(...String(hcfg.plusargs).split(/\s+/).filter(Boolean));
  const build = buildDirFor(root + ':' + sim);
  const defines = (hcfg.defines || []).map((d) => `+define+${d}`);
  const runCwd = path.dirname(file);
  const fileArgs = compileFiles.map(q).join(' ');
  let cmd;

  if (sim === 'icarus') {
    if (a.usesUvm) return { error: 'Icarus Verilog cannot run UVM. Choose Verilator (with the UVM library) or a commercial simulator.' };
    const inc = incdirs.map((d) => `-I ${q(d)}`).join(' ');
    const defs = (hcfg.defines || []).map((d) => `-D${q(d)}`).join(' ');
    cmd = `mkdir -p ${q(build)} && iverilog -g2012 ${defs} ${inc} -s ${q(top)} -o ${q(build + '/sim.vvp')} ${fileArgs} && cd ${q(runCwd)} && vvp -n ${q(build + '/sim.vvp')} ${plus.map(q).join(' ')}`;
  } else if (sim === 'verilator') {
    const uvm = [];
    if (a.usesUvm) {
      const uvmHome = resolveUvmHome(settings);
      if (!uvmHome) return { error: 'UVM library not found. Open Toolchains → "UVM library" to download it, or set UVM home in Settings.' };
      uvm.push('+define+UVM_NO_DPI', `+incdir+${q(uvmHome + '/src')}`, q(uvmHome + '/src/uvm_pkg.sv'));
      notes.push('Verilator UVM support is partial: some UVM features (e.g. parts of the register layer, DPI-based HDL access) may fail to compile.');
    }
    const inc = incdirs.map((d) => `+incdir+${q(d)}`).join(' ');
    const extra = hcfg.verilatorFlags || '';
    cmd = `mkdir -p ${q(build)} && verilator --binary --timing -j 0 --assert --trace -Wno-fatal -Wno-lint -Wno-style ${extra} ${defines.join(' ')} ${inc} --Mdir ${q(build + '/obj_dir')} --top-module ${q(top)} -o simv ${uvm.join(' ')} ${fileArgs} && cd ${q(runCwd)} && ${q(build + '/obj_dir/simv')} ${plus.map(q).join(' ')}`;
  } else if (sim === 'vcs') {
    const inc = incdirs.map((d) => `+incdir+${q(d)}`).join(' ');
    cmd = `mkdir -p ${q(build)} && cd ${q(build)} && vcs -full64 -sverilog -timescale=1ns/1ps ${a.usesUvm ? '-ntb_opts uvm-1.2' : ''} ${defines.join(' ')} ${inc} -top ${q(top)} ${fileArgs} -o simv && cd ${q(runCwd)} && ${q(build + '/simv')} ${plus.map(q).join(' ')}`;
  } else if (sim === 'xcelium') {
    const inc = incdirs.map((d) => `-incdir ${q(d)}`).join(' ');
    cmd = `mkdir -p ${q(build)} && cd ${q(runCwd)} && xrun -sv -access +rwc -timescale 1ns/1ps ${a.usesUvm ? '-uvm' : ''} -xmlibdirname ${q(build + '/xcelium.d')} ${defines.join(' ')} ${inc} -top ${q(top)} ${fileArgs} ${plus.map(q).join(' ')}`;
  } else if (sim === 'questa') {
    const inc = incdirs.map((d) => `+incdir+${q(d)}`).join(' ');
    cmd = `mkdir -p ${q(build)} && cd ${q(runCwd)} && qrun -batch -sv -outdir ${q(build + '/qrun.out')} ${a.usesUvm ? '-uvmhome uvm-1.2' : ''} ${defines.join(' ')} ${inc} -top ${q(top)} ${fileArgs} ${plus.map(q).join(' ')} -do 'run -all; quit -f'`;
  } else {
    return { error: `Unknown simulator "${sim}".` };
  }
  return {
    kind: 'hdl', simulator: sim, top, uvm: a.usesUvm, test, files: compileFiles, root,
    command: cmd.replace(/\s+/g, ' ').trim(), cwd: runCwd, notes,
    title: `${sim} · ${top}${test ? ' · ' + test : ''}`,
  };
}

// ---------------------------------------------------------------- software
function pickPython(file, ctx) {
  const { workspace, settings, envPath } = ctx;
  const chosen = ctx.python || (workspace && settings['run.pythonByWorkspace'] && settings['run.pythonByWorkspace'][workspace]) || settings['run.python'];
  if (chosen) return chosen;
  for (const base of [workspace, path.dirname(file)]) {
    if (!base) continue;
    for (const v of ['.venv', 'venv', 'env']) {
      const p = path.join(base, v, 'bin', 'python');
      if (fs.existsSync(p)) return p;
    }
  }
  return which('python3', envPath) ? 'python3' : 'python';
}

function plan(file, ctx) {
  const settings = ctx.settings || {};
  const runConfig = ctx.runConfig || {};
  const lang = ctx.language || languageOf(file);
  const dir = path.dirname(file);
  const base = path.basename(file);
  const build = buildDirFor(file);
  const args = (runConfig.args && (runConfig.args[base] || runConfig.args['*'])) || '';
  const argStr = args ? ' ' + args : '';
  const custom = runConfig.commands && (runConfig.commands[base] || runConfig.commands[lang]);
  if (custom) {
    const command = String(custom).replaceAll('${file}', q(file)).replaceAll('${dir}', q(dir)).replaceAll('${base}', q(base))
      .replaceAll('${workspace}', q(ctx.workspace || dir)).replaceAll('${build}', q(build));
    return { kind: 'custom', language: lang, command: `mkdir -p ${q(build)} && ${command}`, cwd: ctx.workspace || dir, title: base, notes: ['Using the custom command from .aether/run.json'] };
  }
  const exe = q(path.join(build, 'main'));
  switch (lang) {
    case 'python': {
      const py = pickPython(file, ctx);
      return { kind: 'run', language: lang, command: `${q(py)} -u ${q(file)}${argStr}`, cwd: dir, title: base, interpreter: py };
    }
    case 'c': {
      const cc = settings['run.c.compiler'] || 'gcc';
      const std = settings['run.c.std'] || 'c17';
      const srcs = runConfig.c && runConfig.c.sources === 'dir' ? fs.readdirSync(dir).filter((f) => f.endsWith('.c')).map((f) => q(path.join(dir, f))).join(' ') : q(file);
      return { kind: 'run', language: lang, command: `mkdir -p ${q(build)} && ${q(cc)} -std=${std} -g -Wall ${srcs} -o ${exe} -lm && cd ${q(dir)} && ${exe}${argStr}`, cwd: dir, title: base };
    }
    case 'cpp': {
      const cxx = settings['run.cpp.compiler'] || 'g++';
      const std = settings['run.cpp.std'] || 'c++20';
      const flags = settings['run.cpp.flags'] || '';
      const exts = ['.cpp', '.cc', '.cxx'];
      const srcs = runConfig.cpp && runConfig.cpp.sources === 'dir' ? fs.readdirSync(dir).filter((f) => exts.includes(path.extname(f))).map((f) => q(path.join(dir, f))).join(' ') : q(file);
      return { kind: 'run', language: lang, command: `mkdir -p ${q(build)} && ${q(cxx)} -std=${std} ${flags} -g ${srcs} -o ${exe} && cd ${q(dir)} && ${exe}${argStr}`, cwd: dir, title: base };
    }
    case 'verilog':
    case 'systemverilog':
      return planHdl(file, ctx);
    case 'javascript':
      return { kind: 'run', language: lang, command: `node ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'typescript':
      return { kind: 'run', language: lang, command: `npx --yes tsx ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'java':
      return { kind: 'run', language: lang, command: `java ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'go':
      return { kind: 'run', language: lang, command: `go run ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'rust': {
      let d = dir;
      for (let i = 0; i < 4; i++) {
        if (fs.existsSync(path.join(d, 'Cargo.toml'))) return { kind: 'run', language: lang, command: `cargo run${args ? ' -- ' + args : ''}`, cwd: d, title: 'cargo run' };
        const up = path.dirname(d); if (up === d) break; d = up;
      }
      return { kind: 'run', language: lang, command: `mkdir -p ${q(build)} && rustc -g ${q(file)} -o ${exe} && ${exe}${argStr}`, cwd: dir, title: base };
    }
    case 'shell': return { kind: 'run', language: lang, command: `bash ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'ruby': return { kind: 'run', language: lang, command: `ruby ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'perl': return { kind: 'run', language: lang, command: `perl ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'php': return { kind: 'run', language: lang, command: `php ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'lua': return { kind: 'run', language: lang, command: `lua ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'r': return { kind: 'run', language: lang, command: `Rscript ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'tcl': return { kind: 'run', language: lang, command: `tclsh ${q(file)}${argStr}`, cwd: dir, title: base };
    case 'octave': return { kind: 'run', language: lang, command: `octave --no-gui ${q(file)}`, cwd: dir, title: base };
    case 'make': return { kind: 'run', language: lang, command: 'make', cwd: dir, title: 'make' };
    case 'cmake': return { kind: 'run', language: lang, command: `cmake -S ${q(dir)} -B ${q(build)} && cmake --build ${q(build)} -j`, cwd: dir, title: 'cmake build' };
    default:
      return { error: `Aether doesn't know how to run ${base} yet. Add a command for it in .aether/run.json ("commands": {"${base}": "..."}).` };
  }
}

module.exports = { plan, planHdl, analyzeHdl, orderHdlFiles, collectHdlFiles, languageOf, q, which, readRunConfig, resolveUvmHome, simulatorAvailability, pickSimulator, buildDirFor };
