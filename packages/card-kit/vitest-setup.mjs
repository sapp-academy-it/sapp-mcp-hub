// Builds the cards before any test runs, so a direct `vitest` run on a clean checkout finds them and never uses a stale one.
import { buildCards } from './build.mjs';

export default async function setup() {
  await buildCards({ quiet: true });
}
