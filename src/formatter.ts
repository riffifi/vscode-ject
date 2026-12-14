import { blockHeader } from "./blockEditing";

interface LexState {
  quoted: boolean;
  escaped: boolean;
  commentDepth: number;
  uncertainInterpolation: boolean;
}

function structuralText(line: string, state: LexState): string {
  let result = "";
  let interpolated = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const next = line[i + 1];
    if (state.quoted) {
      if (state.escaped) { state.escaped = false; }
      else if (ch === "\\") { state.escaped = true; }
      else if (ch === "$" && next === "{") { interpolated = true; }
      else if (ch === '"') { state.quoted = false; }
      continue;
    }
    if (state.commentDepth > 0) {
      if (ch === "#" && next === "*") { state.commentDepth++; i++; }
      else if (ch === "*" && next === "#") { state.commentDepth--; i++; }
      continue;
    }
    if (ch === "#" && next === "*") { state.commentDepth++; i++; continue; }
    if (ch === "#") { break; }
    if (ch === '"') {
      state.quoted = true;
      result += '""';
    } else { result += ch; }
  }
  if (state.quoted && interpolated) { state.uncertainInterpolation = true; }
  if (state.quoted) { state.escaped = false; }
  return result.trim();
}

/**
 * Re-indent statements, rather than rewriting expressions. In particular, whitespace
 * inside multiline strings/comments and continuation expressions is not our data.
 */
export function formatJect(source: string, indentUnit: string): string {
  if (!indentUnit || !/^[ \t]+$/.test(indentUnit) || indentUnit.length > 16) { return source; }
  const lines = source.split(/(\r\n|\n|\r)/);
  const stack: ("try" | "catch" | "block" | "struct")[] = [];
  const delimiters: string[] = [];
  const state: LexState = { quoted: false, escaped: false, commentDepth: 0, uncertainInterpolation: false };
  for (let i = 0; i < lines.length; i += 2) {
    const old = lines[i];
    const opaque = state.quoted || state.commentDepth > 0;
    const continuing = delimiters.length > 0;
    const code = structuralText(old, state);
    if (state.uncertainInterpolation) { return source; }
    if (!old.trim()) { continue; }
    if (!opaque && !continuing) {
      if (stack.length > 256) { return source; }
      if (/^end\b/.test(code) && stack.at(-1) !== "struct") { stack.pop(); }
      else if (/^}\s*;?$/.test(code) && stack.at(-1) === "struct") { stack.pop(); }
      const branch = /^(?:else|elseif)\b/.test(code) && stack.at(-1) === "block";
      const catchClause = /^catch\b/.test(code);
      if (catchClause && stack.at(-1) === "try") { stack.pop(); }
      const depth = stack.length - Number(branch);
      lines[i] = indentUnit.repeat(depth) + old.replace(/^[ \t]+/, "");
      if (catchClause) { stack.push("catch"); }
      else if (/^struct\s+[\p{L}_][\p{L}\p{N}_]*\s*\{$/u.test(code)) {
        stack.push("struct");
        continue; // Struct braces belong to the statement indentation stack.
      } else {
        const open = blockHeader(code);
        if (open) { stack.push(open === "catch" ? "try" : "block"); }
      }
    }
    if (opaque || /^}\s*;?$/.test(code) && !continuing) { continue; }
    // Quotes have already been masked. Leaving expression continuations alone
    // also avoids flattening custom alignment and nested list/dictionary layout.
    for (const char of code) {
      if ("([{".includes(char)) { delimiters.push(char); }
      else if (")]}".includes(char)) {
        if (delimiters.at(-1) === "([{"[")]}".indexOf(char)]) { delimiters.pop(); }
      }
    }
  }
  return lines.join("");
}
