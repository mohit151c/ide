package adder_pkg;
    import uvm_pkg::*;
    `include "uvm_macros.svh"

    class adder_item extends uvm_sequence_item;
        rand bit [7:0] a;
        rand bit [7:0] b;
        bit [8:0] sum;
        `uvm_object_utils(adder_item)
        function new(string name = "adder_item");
            super.new(name);
        endfunction
        function string convert2string();
            return $sformatf("a=%0d b=%0d sum=%0d", a, b, sum);
        endfunction
    endclass

    class adder_seq extends uvm_sequence #(adder_item);
        `uvm_object_utils(adder_seq)
        int unsigned n = 20;
        function new(string name = "adder_seq");
            super.new(name);
        endfunction
        task body();
            repeat (n) begin
                req = adder_item::type_id::create("req");
                start_item(req);
                if (!req.randomize()) `uvm_error("RAND", "randomize failed")
                finish_item(req);
            end
        endtask
    endclass

    class adder_driver extends uvm_driver #(adder_item);
        `uvm_component_utils(adder_driver)
        virtual adder_if vif;
        function new(string name, uvm_component parent);
            super.new(name, parent);
        endfunction
        function void build_phase(uvm_phase phase);
            super.build_phase(phase);
            if (!uvm_config_db#(virtual adder_if)::get(this, "", "vif", vif))
                `uvm_fatal("NOVIF", "virtual interface not set")
        endfunction
        task run_phase(uvm_phase phase);
            vif.valid_in <= 0;
            @(posedge vif.rst_n);
            forever begin
                seq_item_port.get_next_item(req);
                @(posedge vif.clk);
                vif.a <= req.a;
                vif.b <= req.b;
                vif.valid_in <= 1;
                @(posedge vif.clk);
                vif.valid_in <= 0;
                seq_item_port.item_done();
            end
        endtask
    endclass

    class adder_monitor extends uvm_monitor;
        `uvm_component_utils(adder_monitor)
        virtual adder_if vif;
        uvm_analysis_port #(adder_item) ap;
        function new(string name, uvm_component parent);
            super.new(name, parent);
            ap = new("ap", this);
        endfunction
        function void build_phase(uvm_phase phase);
            super.build_phase(phase);
            if (!uvm_config_db#(virtual adder_if)::get(this, "", "vif", vif))
                `uvm_fatal("NOVIF", "virtual interface not set")
        endfunction
        task run_phase(uvm_phase phase);
            bit [7:0] a_q, b_q;
            bit pending;
            forever begin
                @(posedge vif.clk);
                if (pending && vif.valid_out) begin
                    adder_item t = adder_item::type_id::create("t");
                    t.a = a_q;
                    t.b = b_q;
                    t.sum = vif.sum;
                    ap.write(t);
                end
                pending = vif.valid_in;
                a_q = vif.a;
                b_q = vif.b;
            end
        endtask
    endclass

    class adder_scoreboard extends uvm_scoreboard;
        `uvm_component_utils(adder_scoreboard)
        uvm_analysis_imp #(adder_item, adder_scoreboard) imp;
        int unsigned passed, failed;
        function new(string name, uvm_component parent);
            super.new(name, parent);
            imp = new("imp", this);
        endfunction
        function void write(adder_item t);
            if (t.sum == t.a + t.b) begin
                passed++;
                `uvm_info("SCB", {"OK   ", t.convert2string()}, UVM_HIGH)
            end else begin
                failed++;
                `uvm_error("SCB", {"BAD  ", t.convert2string()})
            end
        endfunction
        function void report_phase(uvm_phase phase);
            `uvm_info("SCB", $sformatf("%0d transactions passed, %0d failed", passed, failed), UVM_NONE)
        endfunction
    endclass

    class adder_env extends uvm_env;
        `uvm_component_utils(adder_env)
        adder_driver drv;
        adder_monitor mon;
        uvm_sequencer #(adder_item) sqr;
        adder_scoreboard scb;
        function new(string name, uvm_component parent);
            super.new(name, parent);
        endfunction
        function void build_phase(uvm_phase phase);
            super.build_phase(phase);
            drv = adder_driver::type_id::create("drv", this);
            mon = adder_monitor::type_id::create("mon", this);
            sqr = uvm_sequencer#(adder_item)::type_id::create("sqr", this);
            scb = adder_scoreboard::type_id::create("scb", this);
        endfunction
        function void connect_phase(uvm_phase phase);
            drv.seq_item_port.connect(sqr.seq_item_export);
            mon.ap.connect(scb.imp);
        endfunction
    endclass

    class adder_test extends uvm_test;
        `uvm_component_utils(adder_test)
        adder_env env;
        function new(string name = "adder_test", uvm_component parent = null);
            super.new(name, parent);
        endfunction
        function void build_phase(uvm_phase phase);
            super.build_phase(phase);
            env = adder_env::type_id::create("env", this);
        endfunction
        task run_phase(uvm_phase phase);
            adder_seq seq = adder_seq::type_id::create("seq");
            phase.raise_objection(this);
            seq.start(env.sqr);
            repeat (4) @(posedge env.drv.vif.clk);
            phase.drop_objection(this);
        endtask
    endclass
endpackage
