interface adder_if (input logic clk);
    logic       rst_n;
    logic       valid_in;
    logic [7:0] a;
    logic [7:0] b;
    logic       valid_out;
    logic [8:0] sum;
endinterface
