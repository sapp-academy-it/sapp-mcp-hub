/**
 * One line per tool call. It names who called what and how it ended, never the tool's
 * arguments or results: those may hold personal data.
 */
export interface AuditEntry {
  user: string;
  connector: string;
  tool: string;
  outcome: string;
  durationMs: number;
}

export interface AuditLog {
  record(entry: AuditEntry): void;
}

export function jsonAuditLog(write: (line: string) => void = (line) => process.stdout.write(line + '\n')): AuditLog {
  return {
    record(entry) {
      write(
        JSON.stringify({
          time: new Date().toISOString(),
          kind: 'tool_call',
          user: entry.user,
          connector: entry.connector,
          tool: entry.tool,
          outcome: entry.outcome,
          durationMs: entry.durationMs,
        }),
      );
    },
  };
}
