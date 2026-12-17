import { selectConnectors } from '@sapp-mcp-hub/core';
import { describe, expect, it } from 'vitest';
import { connectors } from '../src/index';

describe('connector registry', () => {
  it('registers connectors with unique ids, so the hub can start with all of them', () => {
    expect(() => selectConnectors(connectors)).not.toThrow();
  });

  it('registers the example connector', () => {
    expect(connectors.map((c) => c.id)).toContain('example');
  });

  it('gives every tool a name prefixed with its connector id, so names stay unique across connectors in a client', () => {
    const offenders = connectors.flatMap((c) =>
      c.tools.filter((t) => !t.name.startsWith(`${c.id.replace(/-/g, '_')}_`)).map((t) => `${c.id}/${t.name}`),
    );
    expect(offenders).toEqual([]);
  });
});
