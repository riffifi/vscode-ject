/** The block forms that can be completed without guessing at user code. */
export type Block = "end" | "catch";

const bracket = new Map([[")", "("], ["]", "["], ["}", "{"]]);

function tokenizeHeader(source: string): { words: string[]; balanced: boolean } {
  const end = source.length;
  const stack: string[] = [];
  const words: string[] = [];
  let depth = 0;
  let balanced = true;
  let string = false;
  let escape = false;
  for (let i = 0; i < end; i++) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "\n") {
      words.length = 0;
      stack.length = 0;
      balanced = !string;
      if (string) { escape = false; }
      continue;
    }
    if (depth) {
      if (ch === "#" && next === "*") { depth++; i++; }
      else if (ch === "*" && next === "#") { depth--; i++; }
      continue;
    }
    if (string) {
      if (escape) { escape = false; }
      else if (ch === "\\") { escape = true; }
      else if (ch === '"') { string = false; }
      continue;
    }
    if (ch === "#") {
      if (next === "*") { depth++; i++; continue; }
      const newline = source.indexOf("\n", i);
      if (newline < 0) { break; }
      i = newline - 1;
      continue;
    }
    if (ch === '"') { string = true; if (!stack.length) words.push("<string>"); continue; }
    if (/\s/.test(ch)) { continue; }
    if ("([{".includes(ch)) {
      if (!stack.length) { words.push(ch); }
      stack.push(ch);
      continue;
    }
    if (bracket.has(ch)) {
      if (stack.pop() !== bracket.get(ch)) { balanced = false; }
      if (!stack.length) { words.push(ch); }
      continue;
    }
    if (stack.length) { continue; }
    if (ch === "-" && next === ">") { words.push("->"); i++; continue; }
    if (/[\p{L}_]/u.test(ch)) {
      const match = /[\p{L}\p{N}_]+/uy;
      match.lastIndex = i;
      const symbol = match.exec(source)?.[0] ?? ch;
      words.push(symbol);
      i += symbol.length - 1;
    } else { words.push(ch); }
  }
  return { words, balanced: balanced && !stack.length && !string &&
    depth === 0 };
}

/** Input ends at the newline's insertion point, with prior lines for comment context. */
export function blockHeader(prefix: string): Block | undefined {
  const { words, balanced } = tokenizeHeader(prefix);
  if (!balanced || words.includes("end") || words.includes(";") || words.includes("->")) { return; }
  const header = words[0];
  const last = words.at(-1);
  if (header === "try" && words.length === 1) { return "catch"; }
  if (header === "if" || header === "for" || header === "while") {
    const nextMarker = words.indexOf(header === "if" ? "then" : "do");
    if (words.length < 2 || (header === "for" && (words.indexOf("in") < 2 || last === "in"))) { return; }
    if (nextMarker >= 0 && nextMarker !== words.length - 1) { return; }
    if (["else", "elseif", "return", "print", "break", "continue"].some(x => words.includes(x))) { return; }
    if (["then", "do", "in"].includes(words[1])) { return; }
    return "end";
  }
  const fnAt = header === "fn" ? 0
    : header === "export" && words[1] === "fn" ? 1
    : header === "let" && words[2] === "=" && words[3] === "fn" ? 3 : -1;
  if (fnAt >= 0 && last === ")") {
    const signature = words.slice(fnAt + 1, -1);
    if (signature.length === 1 && signature[0] === "(" && fnAt === 3) { return "end"; }
    if (signature.length === 2 && signature[1] === "(" && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(signature[0])) { return "end"; }
  }
  if ((header === "match" && words.length > 1)
      || (last === "match" && words.at(-2) === ".")
      || (header === "let" && words[2] === "=" && words[3] === "match" && words.length > 4)) { return "end"; }
  return;
}

export function indentWidth(indentation: string, tabSize: number): number {
  return [...indentation].reduce((col, char) => char === "\t" ? col + tabSize - col % tabSize : col + 1, 0);
}

/** Leave an existing body/closer alone; a shallower end belongs to an outer block. */
export function hasFollowingStructure(lines: string[], indentation: string, tabSize: number): boolean {
  const base = indentWidth(indentation, tabSize);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) { continue; }
    const next = indentWidth(line.match(/^[ \t]*/)?.[0] ?? "", tabSize);
    if (next > base) { return true; }
    if (trimmed.startsWith("#")) { continue; }
    return next === base && /^(?:end|else|elseif|catch)\b/u.test(trimmed);
  }
  return false;
}
