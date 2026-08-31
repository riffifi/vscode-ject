import * as vscode from "vscode";

let applying = false;

export async function insertStructuralEnd(event: vscode.TextDocumentChangeEvent): Promise<void> {
  if (applying || event.document.languageId !== "ject") { return; }
  if (!vscode.workspace.getConfiguration("ject", event.document.uri).get<boolean>("autoInsertEnd", true)) { return; }
  if (event.contentChanges.length !== 1 || !/^\n[ \t]*$/.test(event.contentChanges[0].text)) { return; }
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== event.document || editor.selections.length !== 1) { return; }
  const cursor = editor.selection.active;
  if (cursor.line === 0) { return; }
  const previous = event.document.lineAt(cursor.line - 1).text;
  const trimmed = previous.trim();
  if (!opensEndBlock(trimmed)) { return; }
  const following = event.document.lineAt(cursor.line).text.trim();
  if (following === "end") { return; }
  const baseIndent = previous.match(/^\s*/)?.[0] ?? "";
  const indentSize = vscode.workspace.getConfiguration("ject", event.document.uri).get<number>("format.indentSize", 4);
  const bodyIndent = `${baseIndent}${" ".repeat(indentSize)}`;
  applying = true;
  try {
    await editor.edit(builder => builder.replace(event.document.lineAt(cursor.line).range, `${bodyIndent}\n${baseIndent}end`), { undoStopBefore: false, undoStopAfter: true });
    editor.selection = new vscode.Selection(new vscode.Position(cursor.line, bodyIndent.length), new vscode.Position(cursor.line, bodyIndent.length));
  } finally { applying = false; }
}

function opensEndBlock(line: string): boolean {
  if (/->\s*\S/.test(line)) { return false; }
  return /^(?:export\s+)?fn\b.*\([^)]*\)\s*$/.test(line)
    || /^(?:if|while|for|match)\b/.test(line)
    || /^try\s*$/.test(line);
}
