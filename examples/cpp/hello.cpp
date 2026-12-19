#include <iostream>
#include <string>
#include <vector>

int main() {
    std::string name;
    std::cout << "What's your name? ";
    if (!std::getline(std::cin, name) || name.empty()) name = "engineer";
    std::vector<int> squares;
    for (int i = 1; i <= 5; ++i) squares.push_back(i * i);
    std::cout << "Hello, " << name << "! Squares:";
    for (int s : squares) std::cout << ' ' << s;
    std::cout << '\n';
    return 0;
}
