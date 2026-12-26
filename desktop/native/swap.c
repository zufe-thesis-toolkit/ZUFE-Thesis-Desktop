// macOS exchanges the two directories in one filesystem operation. If the
// filesystem does not support this, both applications stay where they were.
#include <stdio.h>

int main(int argc, char **argv) {
  return argc == 3 && renamex_np(argv[1], argv[2], RENAME_SWAP) == 0 ? 0 : 1;
}
