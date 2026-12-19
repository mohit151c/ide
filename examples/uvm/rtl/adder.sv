// Registered 8-bit adder: sum appears one clock after the inputs are valid.
module adder (
    input  logic       clk,
    input  logic       rst_n,
    input  logic       valid_in,
    input  logic [7:0] a,
    input  logic [7:0] b,
    output logic       valid_out,
    output logic [8:0] sum
);
    always_ff @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            valid_out <= 1'b0;
            sum       <= '0;
        end else begin
            valid_out <= valid_in;
            sum       <= a + b;
        end
    end
endmodule
