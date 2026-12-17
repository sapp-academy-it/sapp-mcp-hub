import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineConnector, defineTool, selectConnectors, type Connector } from '../src/connector';

const tool = (name: string) =>
  defineTool({ name, description: 'd', inputSchema: z.object({}), handler: async () => ({ text: 'ok' }) });

const connector = (id: string): Connector => ({ id, title: id, description: id, tools: [] });

describe('defineConnector', () => {
  it.each(['_template', 'Talent', 'a', 'has space', '../x', 'tên'])('refuses the id %j', (id) => {
    expect(() => defineConnector(connector(id))).toThrow(`Connector id "${id}" must match`);
  });

  it.each(['hr|x', '<unknown>', 'HR_x', 'hr x', 'hr-x', 'x'])('refuses the tool name %j, which could make audit lines ambiguous', (name) => {
    expect(() => defineConnector({ ...connector('hr'), tools: [tool(name)] })).toThrow(
      `Tool name "${name}" in connector "hr" must match`,
    );
  });

  it('accepts a tool name of lower case letters, digits and underscores', () => {
    expect(defineConnector({ ...connector('hr'), tools: [tool('hr_list_jobs2')] }).tools).toHaveLength(1);
  });

  it('refuses two tools with the same name', () => {
    expect(() => defineConnector({ ...connector('hr'), tools: [tool('hr_x'), tool('hr_x')] })).toThrow(
      'Connector "hr" defines tool "hr_x" twice.',
    );
  });
});

describe('selectConnectors', () => {
  const all = [connector('example'), connector('talenthub')];

  it('serves every connector when no list is given', () => {
    expect(selectConnectors(all, []).map((c) => c.id)).toEqual(['example', 'talenthub']);
  });

  it('serves only the listed connectors', () => {
    expect(selectConnectors(all, ['talenthub']).map((c) => c.id)).toEqual(['talenthub']);
  });

  it('stops on a listed id that is not registered', () => {
    expect(() => selectConnectors(all, ['talenthb'])).toThrow(
      'Connector "talenthb" is enabled but not registered. Registered: example, talenthub.',
    );
  });

  it('stops when two connectors share an id', () => {
    expect(() => selectConnectors([connector('hr'), connector('hr')])).toThrow('Two connectors share the id "hr".');
  });
});
