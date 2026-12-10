export type LogLevel = "info" | "warn" | "error";
export interface LogEntry {
  at: string;
  level: LogLevel;
  msg: string;
  source?: string;
}

/**
 * Structured logger: writes JSON lines to the console (visible in Workers Logs /
 * `wrangler tail`) and keeps a bounded copy to persist in scan_runs.log.
 * Never pass secrets to it.
 */
export class ScanLogger {
  readonly entries: LogEntry[] = [];
  constructor(private readonly maxEntries = 200) {}

  log(level: LogLevel, msg: string, source?: string): void {
    const entry: LogEntry = { at: new Date().toISOString(), level, msg, ...(source ? { source } : {}) };
    if (this.entries.length < this.maxEntries) this.entries.push(entry);
    const line = JSON.stringify({ app: "radar-ticos", ...entry });
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  }
  info(msg: string, source?: string) {
    this.log("info", msg, source);
  }
  warn(msg: string, source?: string) {
    this.log("warn", msg, source);
  }
  error(msg: string, source?: string) {
    this.log("error", msg, source);
  }
}
