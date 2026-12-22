import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      // The runtime's bridge only exists inside the app.
      '@thelacanians/vue-native-runtime': fileURLToPath(
        new URL(
          './packages/meta-glasses/src/__fixtures__/runtime-stub.ts',
          import.meta.url
        )
      ),
    },
  },
  test: {
    include: ['packages/*/src/**/*.test.ts', 'packages/*/bin/**/*.test.mjs'],
  },
});
