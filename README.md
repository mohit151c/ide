<p align="center"><img src="build/icons/256x256.png" width="128" alt="Aether IDE logo"></p>

<h1 align="center">Aether IDE</h1>
<p align="center">Code, simulate and verify with Claude beside you.<br>
A multi-window desktop IDE for Fedora with one-click Run for C, C++, Python, Verilog, SystemVerilog and UVM, a waveform viewer, Git, terminals and a Claude Code chat panel.</p>

---

## Install on Fedora

1. Get **`Aether-IDE-<version>.x86_64.rpm`**: download it from the [Releases page](https://github.com/mohit151c/ide/releases) if one is published, or build it on GitHub: **Actions → Build Fedora RPM → Run workflow**, then download the `aether-ide-rpm` artifact and unzip it. (You can also build it locally, see below.)
2. Double-click the file. GNOME Software opens; click **Install**.
   *Or* in a terminal: `sudo dnf install ./Aether-IDE-*.x86_64.rpm`
3. Open the app grid (press the Super key) and click the **Aether IDE** icon.
   From a terminal you can also run `aether-ide` or `aether-ide path/to/folder`.

To remove it: `sudo dnf remove aether-ide`.

Built for Fedora 40 or newer, x86_64. The package pulls in `git` and the usual Electron libraries automatically.

## What's inside

| Area | Features |
| --- | --- |
| **Editor** | Monaco (the editor engine of VS Code): IntelliSense-style word completion, snippets, multi-cursor, minimap, sticky scroll, bracket colours, find/replace, go to line, format document (clang-format, ruff/black, verible when installed), diff view, Markdown preview, image viewer |
| **Windows & projects** | Every window holds its own folder. File → New Window (Ctrl+Shift+N), or "Open Folder in New Window" from the explorer. Open folders and files are restored on the next start. |
| **Explorer** | Create, rename, duplicate, move (drag & drop), copy/paste and trash files; Git status colours; reveal in Files |
| **Run button** | F5 runs the active file. The Run terminal accepts keyboard input, so `cin`, `scanf` and `input()` work. Compiler, simulator and Python errors appear in **Problems** and as squiggles in the editor. |
| **Languages** | C, C++, Python, Verilog, SystemVerilog, UVM, plus JavaScript/TypeScript, Java, Go, Rust, shell, Ruby, Perl, PHP, Lua, R, Tcl, Makefile and CMake |
| **Toolchains** | Pick the Python interpreter for Run (system versions, pyenv versions, project `.venv`). Install Python 3.9 to 3.14 with dnf or pyenv, GCC/Clang, CMake, GDB, Icarus Verilog, Verilator, Yosys, GTKWave, the UVM library and Claude Code from one screen. Commands run in a visible terminal and ask for your password there. |
| **VLSI** | Run testbenches with Icarus Verilog, Verilator, Synopsys VCS, Cadence Xcelium or Siemens Questa (the last three if they're on your PATH). Automatic top-module and UVM-test detection, package ordering, `` `include `` handling, UVM pass/fail summary, built-in **VCD waveform viewer** (zoom, pan, cursor values, hex/dec/bin) and "Open in GTKWave". SystemVerilog/UVM snippets (`uvm_test`, `uvm_agent`, `uvm_driver`, `uvm_sequence`, `covergroup`, assertions…). |
| **Claude** | A chat panel on the right, like Copilot Chat in VS Code, powered by your own **Claude Code** CLI. It streams answers, shows every tool call (file edits with diffs, commands, searches), plans (to-do lists) and **sub-agents**, lets you pick an agent, a model and a permission mode, shares the current file or selection, and asks before using tools your mode doesn't allow. Code blocks have Copy, Insert-at-cursor and Run buttons. Files Claude edits reload in the editor automatically. The terminal button opens the full interactive Claude Code (for `/agents`, `/login`, `/mcp`…). |
| **Git** | Status, stage/unstage, discard, commit (Ctrl+Enter), push, pull, branches, diff against HEAD, recent commits, "Write message with Claude" |
| **Terminal** | Multiple real terminals (xterm.js + your login shell), Ctrl+Shift+C / Ctrl+Shift+V copy & paste |
| **Look** | Three themes (Aether Neon, Midnight Violet, Solar Light), frameless glass UI, smooth animations, resizable panels, command palette |

## First steps

1. **Open a folder** (Ctrl+O). Try the bundled `examples/` folder from this repository.
2. **Install toolchains**: click the cube icon on the left → *Languages & Toolchains*. For VLSI work press **Install the full open-source VLSI kit**.
3. **Set up Claude**: click the ✦ icon on the right. If Claude Code isn't installed, press **Install Claude Code**, then sign in in the terminal that opens (`/login`).
4. Open a file and press **Run** (F5).

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+P / Ctrl+Shift+P | Go to file / command palette |
| F5 / Shift+F5 | Run / stop |
| Ctrl+S, Ctrl+Shift+S | Save, Save As |
| Ctrl+Shift+N | New window |
| Ctrl+B / Ctrl+J / Ctrl+Alt+I | Toggle side bar / panel / Claude chat |
| Ctrl+` / Ctrl+Shift+` | Toggle terminal / new terminal |
| Ctrl+Shift+F | Search in files |
| Ctrl+Shift+G | Source control |
| Ctrl+Shift+L | Ask Claude about the selection |
| Shift+Alt+F | Format document |
| Ctrl+= / Ctrl+- | Font size |

## Run settings per project

Create `.aether/run.json` from *Run & Simulate → Open .aether/run.json*:

```json
{
  "args": { "main.cpp": "input.txt", "*": "" },
  "commands": { "main.py": "python3 ${file} --verbose", "cpp": "make && ./app" },
  "hdl": {
    "simulator": "auto",
    "top": "tb_top",
    "uvmTest": "my_test",
    "uvmVerbosity": "UVM_MEDIUM",
    "files": ["rtl/dut.sv", "tb/pkg.sv", "tb/tb_top.sv"],
    "incdirs": ["tb/include"],
    "defines": ["SIM"],
    "plusargs": "+SEED=1"
  },
  "cpp": { "sources": "dir" }
}
```

Without this file Aether works it out: for Verilog it compiles every HDL file in the project (walking up out of `tb/`, `rtl/`, `src/`… folders), skips files that are `` `include ``d, puts packages first and picks the module nobody instantiates as the top.

## Decisions I made (defaults you can change)

- **Electron + Monaco + xterm.js** instead of a fork of VS Code: a much smaller, self-contained app that builds into one `.rpm`.
- **Claude uses your own Claude Code login.** The chat runs the `claude` CLI in print mode with streaming JSON, so it behaves exactly like Claude Code, including sub-agents and your `.claude/agents`. Default permission mode is **Edit** (Claude may edit files, asks before shell commands). Switch to **Agent** for full autonomy or **Plan** for read-only.
- **Open-source simulators first.** Icarus Verilog for plain Verilog/SystemVerilog, Verilator for UVM. VCS, Xcelium and Questa are used automatically for UVM when they're on your PATH.
- **UVM on Verilator needs a recent Verilator.** The bundled UVM example passed (20/20 transactions, 0 UVM errors) with Verilator 5.054 and the Accellera `uvm-core` library; it fails to compile on Verilator 5.020. If Fedora's packaged Verilator is too old for your testbench, use *Toolchains → Latest Verilator, built from source*. Verilator's UVM support is still partial (some register-layer and DPI features may not work), and the first UVM compile takes a couple of minutes.
- **Build output** goes to `~/.cache/aether-ide/build/`, so your project folders stay clean.
- **Installers** run in a visible terminal with `sudo dnf`, so you always see what is installed.

## Build from source

```bash
sudo dnf install -y nodejs npm gcc-c++ make python3 rpm-build
git clone https://github.com/mohit151c/ide.git && cd ide
npm install          # also builds the terminal backend (node-pty)
npm start            # run in development
npm test             # unit tests
npm run dist         # writes dist/Aether-IDE-<version>.x86_64.rpm
```

## Known limitations

- No step-through debugger yet (GDB/pdb work from the terminal).
- No language servers: completion is word-, keyword- and snippet-based, not semantic.
- Aether was built and tested in a headless Linux build machine (Ubuntu with Xvfb), not on a real Fedora desktop. Please open an issue if something looks wrong on your machine.
- The `.rpm` is not signed, so GNOME Software may show a warning before installing.

## Licence

MIT. Monaco Editor, xterm.js, Electron, marked and DOMPurify keep their own licences.
