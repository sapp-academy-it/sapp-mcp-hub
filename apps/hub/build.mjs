import { build } from 'esbuild';
import { buildCards } from '../../packages/card-kit/build.mjs';

// The connectors import their built cards, so the cards come first.
await buildCards();

// One self-contained file for the container: workspace code and npm dependencies bundled together.
await build({
  entryPoints: ['src/main.ts'],
  outfile: 'dist/main.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
