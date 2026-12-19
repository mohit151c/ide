import test from 'node:test';
import assert from 'node:assert';
import { parseProblems, uvmSummary } from '../src/renderer/js/run.js';
import { parseVcd } from '../src/renderer/js/waveform.js';

test('compiler, simulator and Python errors become problems', () => {
  const out = [
    'main.cpp:3:16: error: \'x\' was not declared in this scope',
    'main.cpp:9:1: warning: unused variable',
    '%Error: rtl/top.sv:12:5: syntax error, unexpected IDENTIFIER',
    '%Warning-WIDTH: rtl/top.sv:20:9: Operator ASSIGN expects 8 bits',
    'tb.v:14: syntax error',
    'tb.v:23: $finish called at 245000 (1ps)',
    'UVM_ERROR /home/u/tb/scb.sv(42) @ 100: uvm_test_top.env.scb [SCB] mismatch',
    'Traceback (most recent call last):',
    '  File "/w/app.py", line 7, in <module>',
    'ZeroDivisionError: division by zero',
  ].join('\n');
  const p = parseProblems(out, '/w');
  const msgs = p.map((x) => `${x.file}:${x.line}:${x.severity}`);
  assert.deepEqual(msgs, [
    '/w/main.cpp:3:error', '/w/main.cpp:9:warning', '/w/rtl/top.sv:12:error', '/w/rtl/top.sv:20:warning',
    '/w/tb.v:14:error', '/home/u/tb/scb.sv:42:error', '/w/app.py:7:error',
  ]);
});

test('UVM report summary', () => {
  assert.deepEqual(uvmSummary('UVM_ERROR :    0\nUVM_FATAL :    0'), { errors: 0, fatals: 0 });
  assert.deepEqual(uvmSummary('UVM_ERROR :    3\nUVM_FATAL :    1'), { errors: 3, fatals: 1 });
  assert.equal(uvmSummary('hello'), null);
});

test('VCD parser reads scopes, buses and value changes', () => {
  const vcd = `$timescale 1ps $end
$scope module tb $end
$var wire 1 ! clk $end
$var reg 8 " count [7:0] $end
$upscope $end
$enddefinitions $end
#0
$dumpvars
0!
b0 "
$end
#5
1!
#10
0!
b101 "
`;
  const d = parseVcd(vcd);
  assert.equal(d.signals.length, 2);
  assert.equal(d.timescale, '1ps');
  assert.equal(d.maxTime, 10);
  assert.equal(d.signals[0].scope, 'tb');
  assert.deepEqual(d.signals[0].changes, [[0, '0'], [5, '1'], [10, '0']]);
  assert.deepEqual(d.signals[1].changes, [[0, '0'], [10, '101']]);
  assert.equal(d.signals[1].name, 'count[7:0]');
});
