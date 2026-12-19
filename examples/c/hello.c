#include <stdio.h>

int main(void) {
    int n = 10;
    long long a = 0, b = 1;
    printf("First %d Fibonacci numbers:", n);
    for (int i = 0; i < n; i++) {
        printf(" %lld", a);
        long long t = a + b; a = b; b = t;
    }
    printf("\n");
    return 0;
}
