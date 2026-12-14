/** Ject 1.0.0 emits scalar columns for diagnostics without negotiating encoding. */
export function scalarColumnToUtf16(line: string, column: number): number {
  let index = 0;
  let points = 0;
  for (const point of line) {
    if (points++ >= column) { break; }
    index += point.length;
  }
  return index;
}

export function needsScalarDiagnosticAdapter(versionOutput: string): boolean {
  return /^ject 1\.0\.0\s*$/i.test(versionOutput.trim());
}
