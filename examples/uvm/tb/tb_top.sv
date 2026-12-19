`timescale 1ns/1ps
module tb_top;
    import uvm_pkg::*;
    import adder_pkg::*;

    logic clk = 0;
    always #5 clk = ~clk;

    adder_if vif (clk);

    adder dut (
        .clk(clk), .rst_n(vif.rst_n), .valid_in(vif.valid_in), .a(vif.a), .b(vif.b),
        .valid_out(vif.valid_out), .sum(vif.sum)
    );

    initial begin
        vif.rst_n = 0;
        #22 vif.rst_n = 1;
    end

    initial begin
        uvm_config_db#(virtual adder_if)::set(null, "*", "vif", vif);
        run_test();
    end
endmodule
