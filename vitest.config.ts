import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { globalSetup: ['./packages/card-kit/vitest-setup.mjs'] },
});
