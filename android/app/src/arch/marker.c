/* Unused ABI marker. Packaged as libsat_sorter_arch.so so the APK
   declares arm64-v8a (and the other ABIs). The app never loads it.
   Rebuild with the matching cross gcc -shared -fPIC -nostdlib. */
void sat_sorter_arch_marker(void) {}
