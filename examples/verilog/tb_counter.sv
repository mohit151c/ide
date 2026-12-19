`timescale 1ns/1ps
module tb_counter;
    logic clk = 0;
    logic rst_n = 0;
    logic en = 0;
    logic [7:0] count;

    counter #(.WIDTH(8)) dut (.clk(clk), .rst_n(rst_n), .en(en), .count(count));

    always #5 clk = ~clk;

    initial begin
        $dumpfile("tb_counter.vcd");
        $dumpvars(0, tb_counter);
        repeat (2) @(posedge clk);
        rst_n = 1;
        en = 1;
        repeat (20) @(posedge clk);
        en = 0;
        repeat (3) @(posedge clk);
        if (count == 8'd20) $display("PASS: count = %0d", count);
        else $display("FAIL: count = %0d (expected 20)", count);
        $finish;
    end
endmodule
