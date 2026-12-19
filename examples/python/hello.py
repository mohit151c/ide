import sys
import platform


def main() -> None:
    print(f"Hello from Python {platform.python_version()} at {sys.executable}")
    total = sum(i * i for i in range(1, 11))
    print(f"Sum of squares 1..10 = {total}")


if __name__ == "__main__":
    main()
