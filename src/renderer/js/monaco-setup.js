// Loads Monaco (the editor engine used by VS Code) and adds Aether's themes,
// plus snippets and completions for SystemVerilog/UVM, C, C++ and Python.
const VS = 'app://aether/node_modules/monaco-editor/min/vs';

export function loadMonaco() {
  return new Promise((resolve, reject) => {
    const amdRequire = window.require;
    if (!amdRequire || !amdRequire.config) { reject(new Error('Monaco loader missing')); return; }
    amdRequire.config({ paths: { vs: VS } });
    amdRequire(['vs/editor/editor.main'], () => {
      try { setup(window.monaco); resolve(window.monaco); } catch (e) { reject(e); }
    }, reject);
  });
}

const THEMES = {
  'aether-neon': {
    base: 'vs-dark', bg: '#0a0e18', fg: '#d7e0f5', line: '#0f1526', sel: '#22d3ee33', cursor: '#22d3ee', gutter: '#3a4766', gutterActive: '#9fb3e0',
    rules: { comment: '5b6b8f', keyword: 'c792ea', string: 'a5e88f', number: 'f78c6c', type: '5ed8ff', func: '82aaff', variable: 'd7e0f5', operator: '89ddff', delimiter: '8aa0c8', tag: 'ff7eb6', attr: 'ffcb6b', preproc: 'ff7eb6', constant: 'f78c6c' },
  },
  'aether-violet': {
    base: 'vs-dark', bg: '#0f0b1c', fg: '#e4dcff', line: '#171130', sel: '#a78bfa40', cursor: '#c4b5fd', gutter: '#4b3f73', gutterActive: '#c4b5fd',
    rules: { comment: '6f6494', keyword: 'ff79c6', string: 'f1fa8c', number: 'bd93f9', type: '8be9fd', func: '50fa7b', variable: 'e4dcff', operator: 'ff79c6', delimiter: 'a59bd1', tag: 'ff79c6', attr: '50fa7b', preproc: 'ffb86c', constant: 'bd93f9' },
  },
  'aether-light': {
    base: 'vs', bg: '#fbfcff', fg: '#1c2333', line: '#f0f4fc', sel: '#4f6bff2e', cursor: '#4f46e5', gutter: '#a3adc4', gutterActive: '#3b4257',
    rules: { comment: '8a94a8', keyword: '8b2fc9', string: '2c8a3a', number: 'c2410c', type: '0e7490', func: '2453d6', variable: '1c2333', operator: '0e7490', delimiter: '596377', tag: 'be185d', attr: 'b45309', preproc: 'be185d', constant: 'c2410c' },
  },
};

function defineThemes(monaco) {
  for (const [name, t] of Object.entries(THEMES)) {
    const r = t.rules;
    monaco.editor.defineTheme(name, {
      base: t.base,
      inherit: true,
      rules: [
        { token: 'comment', foreground: r.comment, fontStyle: 'italic' },
        { token: 'keyword', foreground: r.keyword },
        { token: 'keyword.control', foreground: r.keyword },
        { token: 'string', foreground: r.string },
        { token: 'string.escape', foreground: r.operator },
        { token: 'number', foreground: r.number },
        { token: 'type', foreground: r.type },
        { token: 'type.identifier', foreground: r.type },
        { token: 'identifier', foreground: r.variable },
        { token: 'variable', foreground: r.variable },
        { token: 'variable.predefined', foreground: r.constant },
        { token: 'constant', foreground: r.constant },
        { token: 'operator', foreground: r.operator },
        { token: 'delimiter', foreground: r.delimiter },
        { token: 'tag', foreground: r.tag },
        { token: 'attribute.name', foreground: r.attr },
        { token: 'attribute.value', foreground: r.string },
        { token: 'metatag', foreground: r.preproc },
        { token: 'keyword.directive', foreground: r.preproc },
        { token: 'annotation', foreground: r.attr },
        { token: 'predefined', foreground: r.func },
      ],
      colors: {
        'editor.background': t.bg,
        'editor.foreground': t.fg,
        'editor.lineHighlightBackground': t.line,
        'editor.lineHighlightBorder': '#00000000',
        'editor.selectionBackground': t.sel,
        'editorCursor.foreground': t.cursor,
        'editorLineNumber.foreground': t.gutter,
        'editorLineNumber.activeForeground': t.gutterActive,
        'editorIndentGuide.background1': t.base === 'vs' ? '#e3e8f3' : '#1a2238',
        'editorIndentGuide.activeBackground1': t.base === 'vs' ? '#b9c3da' : '#34426a',
        'editorWidget.background': t.base === 'vs' ? '#ffffff' : '#0d1322',
        'editorWidget.border': t.base === 'vs' ? '#d9deea' : '#22304f',
        'editorSuggestWidget.background': t.base === 'vs' ? '#ffffff' : '#0d1322',
        'editorSuggestWidget.selectedBackground': t.base === 'vs' ? '#e8ecff' : '#1b2846',
        'editorGutter.background': t.bg,
        'minimap.background': t.bg,
        'scrollbarSlider.background': t.base === 'vs' ? '#c7cfe055' : '#3a4a7040',
        'scrollbarSlider.hoverBackground': t.base === 'vs' ? '#aab4cc88' : '#4a5d8a70',
        'editorBracketMatch.border': t.cursor,
        'editorBracketMatch.background': '#00000000',
      },
    });
  }
}

const SV_KEYWORDS = ('module endmodule input output inout wire reg logic bit byte int integer shortint longint real time parameter localparam ' +
  'always always_ff always_comb always_latch initial begin end if else case casez casex endcase default for foreach while repeat forever ' +
  'assign posedge negedge or and not function endfunction task endtask return void automatic static typedef enum struct union packed ' +
  'interface endinterface modport clocking endclocking package endpackage import export class endclass extends virtual pure extern local protected ' +
  'rand randc constraint solve before inside dist new this super null covergroup endgroup coverpoint cross bins illegal_bins ignore_bins ' +
  'property endproperty sequence endsequence assert assume cover expect disable iff throughout within intersect fork join join_any join_none ' +
  'wait wait_order event semaphore mailbox string generate endgenerate genvar program endprogram unique priority final timeunit timeprecision').split(' ');
const SV_SYSTEM = ['$display', '$write', '$monitor', '$strobe', '$finish', '$stop', '$time', '$realtime', '$random', '$urandom', '$urandom_range',
  '$dumpfile', '$dumpvars', '$readmemh', '$readmemb', '$fopen', '$fclose', '$fdisplay', '$fwrite', '$sformatf', '$cast', '$bits', '$clog2', '$signed', '$unsigned', '$error', '$fatal', '$warning', '$info', '$countones', '$onehot', '$isunknown', '$past', '$rose', '$fell', '$stable'];
const UVM_WORDS = ['uvm_component', 'uvm_object', 'uvm_test', 'uvm_env', 'uvm_agent', 'uvm_driver', 'uvm_monitor', 'uvm_sequencer', 'uvm_sequence',
  'uvm_sequence_item', 'uvm_scoreboard', 'uvm_subscriber', 'uvm_analysis_port', 'uvm_analysis_imp', 'uvm_analysis_export', 'uvm_tlm_analysis_fifo',
  'uvm_config_db', 'uvm_resource_db', 'uvm_phase', 'uvm_report_server', 'uvm_root', 'uvm_top', 'uvm_reg_block', 'uvm_reg', 'uvm_reg_field', 'uvm_reg_adapter',
  'build_phase', 'connect_phase', 'end_of_elaboration_phase', 'start_of_simulation_phase', 'run_phase', 'extract_phase', 'check_phase', 'report_phase',
  'raise_objection', 'drop_objection', 'get_next_item', 'item_done', 'start_item', 'finish_item', 'type_id::create', 'run_test', 'get_full_name', 'set_report_verbosity_level'];
const UVM_MACROS = ['`uvm_component_utils', '`uvm_object_utils', '`uvm_info', '`uvm_warning', '`uvm_error', '`uvm_fatal', '`uvm_do', '`uvm_do_with',
  '`uvm_field_int', '`uvm_object_utils_begin', '`uvm_object_utils_end', '`uvm_component_utils_begin', '`uvm_component_utils_end', '`uvm_analysis_imp_decl'];

const S = (label, body, doc) => ({ label, body, doc });
const SNIPPETS = {
  systemverilog: [
    S('module', 'module ${1:name} (\n\tinput  logic clk,\n\tinput  logic rst_n,\n\t$2\n);\n\t$0\nendmodule', 'Module skeleton'),
    S('always_ff', 'always_ff @(posedge ${1:clk} or negedge ${2:rst_n}) begin\n\tif (!${2:rst_n}) begin\n\t\t$3\n\tend else begin\n\t\t$0\n\tend\nend', 'Sequential block with async reset'),
    S('always_comb', 'always_comb begin\n\t$0\nend', 'Combinational block'),
    S('tb', 'module ${1:tb};\n\tlogic clk = 0;\n\tlogic rst_n = 0;\n\talways #5 clk = ~clk;\n\n\t${2:dut} dut (.*);\n\n\tinitial begin\n\t\t\\$dumpfile("${1:tb}.vcd");\n\t\t\\$dumpvars(0, ${1:tb});\n\t\trepeat (2) @(posedge clk);\n\t\trst_n = 1;\n\t\t$0\n\t\trepeat (20) @(posedge clk);\n\t\t\\$finish;\n\tend\nendmodule', 'Testbench with clock, reset and VCD dump'),
    S('interface', 'interface ${1:bus_if} (input logic clk);\n\tlogic ${2:valid};\n\tlogic [${3:7}:0] ${4:data};\n\t$0\nendinterface', 'Interface'),
    S('fsm', 'typedef enum logic [1:0] {IDLE, ${1:RUN}, DONE} state_t;\nstate_t state, next;\n\nalways_ff @(posedge clk or negedge rst_n)\n\tif (!rst_n) state <= IDLE;\n\telse state <= next;\n\nalways_comb begin\n\tnext = state;\n\tcase (state)\n\t\tIDLE: $0\n\t\tdefault: next = IDLE;\n\tendcase\nend', 'State machine'),
    S('uvm_test', 'class ${1:base_test} extends uvm_test;\n\t`uvm_component_utils(${1:base_test})\n\n\t${2:my_env} env;\n\n\tfunction new(string name = "${1:base_test}", uvm_component parent = null);\n\t\tsuper.new(name, parent);\n\tendfunction\n\n\tfunction void build_phase(uvm_phase phase);\n\t\tsuper.build_phase(phase);\n\t\tenv = ${2:my_env}::type_id::create("env", this);\n\tendfunction\n\n\ttask run_phase(uvm_phase phase);\n\t\tphase.raise_objection(this);\n\t\t$0\n\t\tphase.drop_objection(this);\n\tendtask\nendclass', 'UVM test'),
    S('uvm_env', 'class ${1:my_env} extends uvm_env;\n\t`uvm_component_utils(${1:my_env})\n\n\t${2:my_agent} agent;\n\n\tfunction new(string name, uvm_component parent);\n\t\tsuper.new(name, parent);\n\tendfunction\n\n\tfunction void build_phase(uvm_phase phase);\n\t\tsuper.build_phase(phase);\n\t\tagent = ${2:my_agent}::type_id::create("agent", this);\n\tendfunction\nendclass', 'UVM environment'),
    S('uvm_agent', 'class ${1:my_agent} extends uvm_agent;\n\t`uvm_component_utils(${1:my_agent})\n\n\t${2:my_driver} drv;\n\t${3:my_monitor} mon;\n\tuvm_sequencer #(${4:my_item}) sqr;\n\n\tfunction new(string name, uvm_component parent);\n\t\tsuper.new(name, parent);\n\tendfunction\n\n\tfunction void build_phase(uvm_phase phase);\n\t\tsuper.build_phase(phase);\n\t\tmon = ${3:my_monitor}::type_id::create("mon", this);\n\t\tif (get_is_active() == UVM_ACTIVE) begin\n\t\t\tdrv = ${2:my_driver}::type_id::create("drv", this);\n\t\t\tsqr = uvm_sequencer#(${4:my_item})::type_id::create("sqr", this);\n\t\tend\n\tendfunction\n\n\tfunction void connect_phase(uvm_phase phase);\n\t\tif (get_is_active() == UVM_ACTIVE) drv.seq_item_port.connect(sqr.seq_item_export);\n\tendfunction\nendclass', 'UVM agent'),
    S('uvm_driver', 'class ${1:my_driver} extends uvm_driver #(${2:my_item});\n\t`uvm_component_utils(${1:my_driver})\n\n\tvirtual ${3:bus_if} vif;\n\n\tfunction new(string name, uvm_component parent);\n\t\tsuper.new(name, parent);\n\tendfunction\n\n\tfunction void build_phase(uvm_phase phase);\n\t\tsuper.build_phase(phase);\n\t\tif (!uvm_config_db#(virtual ${3:bus_if})::get(this, "", "vif", vif))\n\t\t\t`uvm_fatal("NOVIF", "virtual interface not set")\n\tendfunction\n\n\ttask run_phase(uvm_phase phase);\n\t\tforever begin\n\t\t\tseq_item_port.get_next_item(req);\n\t\t\t$0\n\t\t\tseq_item_port.item_done();\n\t\tend\n\tendtask\nendclass', 'UVM driver'),
    S('uvm_monitor', 'class ${1:my_monitor} extends uvm_monitor;\n\t`uvm_component_utils(${1:my_monitor})\n\n\tuvm_analysis_port #(${2:my_item}) ap;\n\n\tfunction new(string name, uvm_component parent);\n\t\tsuper.new(name, parent);\n\t\tap = new("ap", this);\n\tendfunction\n\n\ttask run_phase(uvm_phase phase);\n\t\tforever begin\n\t\t\t$0\n\t\tend\n\tendtask\nendclass', 'UVM monitor'),
    S('uvm_sequence_item', 'class ${1:my_item} extends uvm_sequence_item;\n\trand bit [${2:7}:0] ${3:data};\n\n\t`uvm_object_utils_begin(${1:my_item})\n\t\t`uvm_field_int(${3:data}, UVM_ALL_ON)\n\t`uvm_object_utils_end\n\n\tfunction new(string name = "${1:my_item}");\n\t\tsuper.new(name);\n\tendfunction\nendclass', 'UVM sequence item'),
    S('uvm_sequence', 'class ${1:my_seq} extends uvm_sequence #(${2:my_item});\n\t`uvm_object_utils(${1:my_seq})\n\n\tfunction new(string name = "${1:my_seq}");\n\t\tsuper.new(name);\n\tendfunction\n\n\ttask body();\n\t\trepeat (${3:10}) begin\n\t\t\treq = ${2:my_item}::type_id::create("req");\n\t\t\tstart_item(req);\n\t\t\tif (!req.randomize()) `uvm_error("RAND", "randomize failed")\n\t\t\tfinish_item(req);\n\t\tend\n\tendtask\nendclass', 'UVM sequence'),
    S('uvm_scoreboard', 'class ${1:my_scoreboard} extends uvm_scoreboard;\n\t`uvm_component_utils(${1:my_scoreboard})\n\n\tuvm_analysis_imp #(${2:my_item}, ${1:my_scoreboard}) imp;\n\n\tfunction new(string name, uvm_component parent);\n\t\tsuper.new(name, parent);\n\t\timp = new("imp", this);\n\tendfunction\n\n\tfunction void write(${2:my_item} t);\n\t\t$0\n\tendfunction\nendclass', 'UVM scoreboard'),
    S('uvm_info', '`uvm_info(get_type_name(), \\$sformatf("${1:msg}"), UVM_${2:MEDIUM})', 'uvm_info message'),
    S('covergroup', 'covergroup ${1:cg} @(posedge ${2:clk});\n\t${3:cp}: coverpoint ${4:signal} {\n\t\tbins ${5:low} = {[0:${6:127}]};\n\t\tbins ${7:high} = {[${8:128}:255]};\n\t}\nendgroup', 'Covergroup'),
    S('assert property', 'assert property (@(posedge ${1:clk}) disable iff (!${2:rst_n}) ${3:req} |-> ##[1:${4:3}] ${5:ack})\n\telse \\$error("${6:protocol violation}");', 'Concurrent assertion'),
  ],
  cpp: [
    S('main', '#include <bits/stdc++.h>\nusing namespace std;\n\nint main() {\n\tios::sync_with_stdio(false);\n\tcin.tie(nullptr);\n\t$0\n\treturn 0;\n}', 'Competitive programming main'),
    S('class', 'class ${1:Name} {\npublic:\n\t${1:Name}() = default;\n\t~${1:Name}() = default;\n\nprivate:\n\t$0\n};', 'Class'),
    S('for', 'for (${1:int} ${2:i} = 0; ${2:i} < ${3:n}; ++${2:i}) {\n\t$0\n}', 'For loop'),
    S('forr', 'for (auto& ${1:x} : ${2:v}) {\n\t$0\n}', 'Range for'),
  ],
  c: [
    S('main', '#include <stdio.h>\n#include <stdlib.h>\n\nint main(void) {\n\t$0\n\treturn 0;\n}', 'Main function'),
    S('for', 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}', 'For loop'),
    S('struct', 'typedef struct {\n\t$0\n} ${1:name_t};', 'Typedef struct'),
  ],
  python: [
    S('main', 'def main() -> None:\n\t$0\n\n\nif __name__ == "__main__":\n\tmain()', 'Main guard'),
    S('class', 'class ${1:Name}:\n\tdef __init__(self${2:, value}):\n\t\t$0', 'Class'),
    S('dataclass', 'from dataclasses import dataclass\n\n\n@dataclass\nclass ${1:Name}:\n\t${2:field}: ${3:int}\n\t$0', 'Dataclass'),
  ],
};

function registerCompletions(monaco) {
  const kinds = monaco.languages.CompletionItemKind;
  const rule = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
  const provide = (lang, extra) => ({
    triggerCharacters: lang === 'systemverilog' || lang === 'verilog' ? ['$', '`'] : undefined,
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const lineText = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
      const prefixChar = lineText.slice(-word.word.length - 1, -word.word.length || undefined);
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
      const items = [];
      for (const s of SNIPPETS[lang === 'verilog' ? 'systemverilog' : lang] || []) {
        items.push({ label: s.label, kind: kinds.Snippet, insertText: s.body, insertTextRules: rule, documentation: s.doc, detail: 'Aether snippet', range, sortText: '0' + s.label });
      }
      if (extra) {
        const withPrefix = (txt) => {
          // When the user already typed $ or `, don't insert it twice.
          if ((txt[0] === '$' || txt[0] === '`') && prefixChar === txt[0]) return txt.slice(1);
          return txt;
        };
        for (const k of SV_KEYWORDS) items.push({ label: k, kind: kinds.Keyword, insertText: k, range });
        for (const k of SV_SYSTEM) items.push({ label: k, kind: kinds.Function, insertText: withPrefix(k), range, detail: 'system task' });
        for (const k of UVM_WORDS) items.push({ label: k, kind: kinds.Class, insertText: k, range, detail: 'UVM' });
        for (const k of UVM_MACROS) items.push({ label: k, kind: kinds.Constant, insertText: withPrefix(k), range, detail: 'UVM macro' });
      }
      return { suggestions: items };
    },
  });
  monaco.languages.registerCompletionItemProvider('systemverilog', provide('systemverilog', true));
  monaco.languages.registerCompletionItemProvider('verilog', provide('verilog', true));
  monaco.languages.registerCompletionItemProvider('cpp', provide('cpp'));
  monaco.languages.registerCompletionItemProvider('c', provide('c'));
  monaco.languages.registerCompletionItemProvider('python', provide('python'));
}

function setup(monaco) {
  defineThemes(monaco);
  // Monaco ships no "makefile"/"cmake" grammar; map them to plain text with a known id.
  for (const id of ['makefile', 'cmake']) {
    if (!monaco.languages.getLanguages().some((l) => l.id === id)) monaco.languages.register({ id });
  }
  registerCompletions(monaco);
}
