'use strict';
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const runner = require('../src/main/runner');
const { DEFAULTS } = require('../src/main/settings');
const { parseStatus } = require('../src/main/git');

const EX = path.join(__dirname, '..', 'examples');
const ctx = (extra = {}) => ({ workspace: EX, settings: { ...DEFAULTS }, runConfig: {}, envPath: process.env.PATH, ...extra });

test('languageOf maps extensions', () => {
  assert.equal(runner.languageOf('a/b.cpp'), 'cpp');
  assert.equal(runner.languageOf('x.SV'), 'systemverilog');
  assert.equal(runner.languageOf('Makefile'), 'make');
  assert.equal(runner.languageOf('x.unknown'), null);
});

test('shell quoting', () => {
  assert.equal(runner.q('/a/b.c'), '/a/b.c');
  assert.equal(runner.q("it's here"), "'it'\\''s here'");
});

test('C, C++ and Python plans', () => {
  const cpp = runner.plan(path.join(EX, 'cpp/hello.cpp'), ctx());
  assert.match(cpp.command, /g\+\+ -std=c\+\+20/);
  const c = runner.plan(path.join(EX, 'c/hello.c'), ctx());
  assert.match(c.command, /gcc -std=c17/);
  const py = runner.plan(path.join(EX, 'python/hello.py'), ctx({ python: '/usr/bin/python3.11' }));
  assert.match(py.command, /^\/usr\/bin\/python3\.11 -u /);
});

test('HDL analysis finds tops, packages, includes and UVM tests', () => {
  const a = runner.analyzeHdl({
    '/p/pkg.sv': 'package p; import uvm_pkg::*; `include "uvm_macros.svh"\n class base_test extends uvm_test; endclass\n class t1 extends base_test; endclass\nendpackage',
    '/p/dut.sv': 'module dut(input clk); endmodule',
    '/p/tb.sv': 'module tb; dut u0(.clk(c)); initial run_test(); endmodule',
  });
  assert.deepEqual(a.tops, ['tb']);
  assert.equal(a.usesUvm, true);
  assert.deepEqual(a.leafTests, ['t1']);
  assert.ok(a.included.includes('uvm_macros.svh'));
});

test('UVM example is collected from the project root, not the parent folder', () => {
  const { root, files } = runner.collectHdlFiles(path.join(EX, 'uvm/tb/tb_top.sv'), EX, DEFAULTS['files.exclude']);
  assert.equal(root, path.join(EX, 'uvm'));
  assert.equal(files.length, 4);
});

test('Verilog example plans an Icarus run with the right top', () => {
  const p = runner.plan(path.join(EX, 'verilog/tb_counter.sv'), ctx({ simulator: 'icarus' }));
  if (p.error) { assert.match(p.error, /not installed|No Verilog simulator/); return; }
  assert.equal(p.top, 'tb_counter');
  assert.match(p.command, /iverilog -g2012/);
  assert.ok(p.files[0].endsWith('counter.sv'));
});

test('UVM plan with Verilator adds the UVM package and test name', () => {
  const uvmHome = fs.mkdtempSync(path.join(os.tmpdir(), 'uvm-'));
  fs.mkdirSync(path.join(uvmHome, 'src'));
  fs.writeFileSync(path.join(uvmHome, 'src', 'uvm_pkg.sv'), '');
  const p = runner.plan(path.join(EX, 'uvm/tb/tb_top.sv'), ctx({ simulator: 'verilator', settings: { ...DEFAULTS, 'hdl.uvmHome': uvmHome } }));
  if (p.error) { assert.match(p.error, /not installed/); return; }
  assert.equal(p.uvm, true);
  assert.equal(p.test, 'adder_test');
  assert.match(p.command, /\+UVM_TESTNAME=adder_test/);
  assert.match(p.command, /uvm_pkg\.sv/);
  assert.ok(p.files.indexOf(path.join(EX, 'uvm/tb/adder_pkg.sv')) < p.files.indexOf(path.join(EX, 'uvm/tb/tb_top.sv')));
});

test('Icarus refuses UVM', () => {
  const p = runner.plan(path.join(EX, 'uvm/tb/tb_top.sv'), ctx({ simulator: 'icarus' }));
  assert.ok(p.error);
});

test('custom commands from run.json', () => {
  const p = runner.plan('/x/y/main.py', { workspace: '/x', settings: DEFAULTS, runConfig: { commands: { 'main.py': 'python3 ${file} --fast' } } });
  assert.match(p.command, /python3 \/x\/y\/main\.py --fast/);
});

test('git status parsing', () => {
  const s = parseStatus('## main...origin/main [ahead 2, behind 1]\n M a.c\nA  b.c\n?? new.txt\nR  old.v -> new.v\n');
  assert.equal(s.branch, 'main');
  assert.equal(s.ahead, 2);
  assert.equal(s.behind, 1);
  assert.equal(s.files.length, 4);
  assert.equal(s.files[2].untracked, true);
  assert.equal(s.files[3].path, 'new.v');
});
