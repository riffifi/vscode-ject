export interface ProjectDiagnostic {
  level: "error" | "warning";
  code: string;
  message: string;
  file: string;
  line: number;
  column: number;
}

/** Ject can print help or notes between a summary and its source location. */
export function parseProjectDiagnostics(stream: string): ProjectDiagnostic[] {
  const values: ProjectDiagnostic[] = [];
  let head: Pick<ProjectDiagnostic, "level" | "code" | "message"> | undefined;
  for (const raw of stream.split(/\r?\n/)) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, "");
    const summary = /^(error|warning)\[([EW]\d{4})\]:\s*(.+)$/.exec(line);
    if (summary) {
      head = { level: summary[1] === "error" ? "error" : "warning", code: summary[2], message: summary[3] };
      continue;
    }
    if (!head) { continue; }
    const detail = /^\s+(?:help|note):\s*(.+)/.exec(line);
    if (detail) { head.message += "\n" + detail[1]; continue; }
    const location = /^\s*-->\s+(.+):(\d+):(\d+)\s*$/.exec(line);
    if (!location) { continue; }
    const row = Number(location[2]) - 1;
    const column = Number(location[3]) - 1;
    if (Number.isSafeInteger(row) && row >= 0 && Number.isSafeInteger(column) && column >= 0) {
      values.push({ ...head, file: location[1], line: row, column });
      if (values.length >= 1000) { break; }
    }
    head = undefined;
  }
  return values;
}
