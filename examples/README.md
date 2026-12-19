# Aether IDE examples

Open this folder in Aether (File → Open Folder), open a file and press **Run** (F5).

| Folder | What it shows |
| --- | --- |
| `c/`, `cpp/` | Compile and run with gcc / g++. `hello.cpp` reads your name from the Run terminal. |
| `python/` | Runs with the interpreter picked in the status bar or Toolchains. |
| `verilog/` | `tb_counter.sv` simulates the counter with Icarus or Verilator and writes `tb_counter.vcd`, which opens in the built-in waveform viewer. |
| `uvm/` | A small UVM environment (sequence, driver, monitor, scoreboard) for a registered adder. Open `tb/tb_top.sv` and press Run. Needs Verilator 5.x + the UVM library, or Xcelium / VCS / Questa. |
