/** Edits are expressed in the document's UTF-16 offsets, as in VS Code. */
export interface ImportEdit { start: number; end: number; text: string }

const identifier = /^[A-Za-z_][A-Za-z_0-9]*$/;
const selective = /^(import\s*\{)([^}]*)(\}\s*from\s*"([^"\\]+)"\s*)$/;
const moduleImport = /^import\s+"([^"\\]+)"(?:\s+as\s+([A-Za-z_][A-Za-z0-9_]*))?\s*$/;

interface Selection { module: string; names: string[]; start: number; end: number }

function readHeader(source: string) {
  const selections: Selection[] = [];
  const full = new Set<string>();
  const eol = source.match(/\r?\n/)?.[0] ?? "\n";
  let insertion = 0;
  let lastImportEnd: number | undefined;
  let offset = 0;
  for (const raw of source.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    const after = Math.min(source.length, offset + raw.length + 1);
    const trimmed = line.trimStart();
    if (trimmed === "" || (trimmed.startsWith("#") && !trimmed.startsWith("#*"))) {
      insertion = after;
    } else {
      // Only act on a provably top-level, single-line header. Stop before
      // multiline constructs, executable code, or syntax we don't recognize.
      const match = line.match(selective);
      const module = line.match(moduleImport);
      if (match) {
        const names = match[2].split(",").map(name => name.trim());
        if (!names.every(name => identifier.test(name))) { break; }
        selections.push({
          module: match[4],
          names,
          start: offset + match[1].length,
          end: offset + match[1].length + match[2].length,
        });
      } else if (module) {
        if (!module[2]) { full.add(module[1]); }
      } else {
        break;
      }
      lastImportEnd = after;
    }
    offset = after;
  }
  return { selections, full, eol, insertion: lastImportEnd ?? insertion };
}

export function planAutoImports(source: string, requested: ReadonlyMap<string, string>, eol?: string): ImportEdit[] {
  const header = readHeader(source);
  const added = new Map<string, Set<string>>();
  const edits: ImportEdit[] = [];
  for (const [symbol, module] of requested) {
    if (!identifier.test(symbol) || !module || /[\x00-\x1f]/.test(module) || header.full.has(module)) { continue; }
    if (header.selections.some(entry => entry.module === module && entry.names.includes(symbol))) { continue; }
    const names = added.get(module) ?? new Set<string>();
    names.add(symbol);
    added.set(module, names);
  }

  for (const entry of header.selections) {
    const names = added.get(entry.module);
    if (!names) { continue; }
    edits.push({ start: entry.start, end: entry.end, text: [...entry.names, ...names].sort().join(", ") });
    added.delete(entry.module);
  }
  if (added.size) {
    const newline = eol ?? header.eol;
    const before = header.insertion > 0 && source[header.insertion - 1] !== "\n" ? newline : "";
    const imports = [...added].map(([module, names]) =>
      `import {${[...names].sort().join(", ")}} from ${JSON.stringify(module)}`);
    edits.push({ start: header.insertion, end: header.insertion, text: before + imports.join(newline) + newline });
  }
  return edits;
}

/**
 * Normalize names inside supported header imports. Never move or remove an
 * import statement: Ject modules can do work when imported, even if none of
 * their bindings are referenced outside the import.
 */
export function planOrganizeImports(source: string): ImportEdit[] {
  return readHeader(source).selections.flatMap(entry => {
    const text = [...entry.names].sort().join(", ");
    return text === source.slice(entry.start, entry.end) ? [] : [{ start: entry.start, end: entry.end, text }];
  });
}
