import * as vscode from "vscode";
import { blockHeader, hasFollowingStructure } from "./blockEditing";

const applying = new Set<vscode.TextDocument>();

export async function insertStructuralEnd(event: vscode.TextDocumentChangeEvent): Promise<void> {
  const document = event.document;
  if (applying.has(document) || document.languageId !== "ject" || event.reason !== undefined) { return; }
  if (!vscode.workspace.getConfiguration("ject", document.uri).get("autoInsertEnd", true)) { return; }
  if (event.contentChanges.length !== 1) { return; }
  const change = event.contentChanges[0];
  if (!change.range.isEmpty || !/^\r?\n[ \t]*$/.test(change.text)) { return; }
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== document || editor.selections.length !== 1) { return; }

  const openerLine = change.range.start.line;
  const bodyLine = openerLine + 1;
  if (bodyLine >= document.lineCount) { return; }
  const previous = document.lineAt(openerLine);
  if (!change.range.start.isEqual(previous.range.end)) { return; }
  const body = document.lineAt(bodyLine);
  if (body.text.trim() || document.offsetAt(previous.range.end) > 256_000) { return; }
  const selection = editor.selection;
  if (!selection.isEmpty || ![openerLine, bodyLine].includes(selection.active.line)) { return; }
  const kind = blockHeader(document.getText(new vscode.Range(new vscode.Position(0, 0), previous.range.end)));
  if (!kind) { return; }

  const baseIndent = previous.text.match(/^[ \t]*/)?.[0] ?? "";
  const size = vscode.workspace.getConfiguration("ject", document.uri).get("format.indentSize", 4);
  const tabSize = typeof editor.options.tabSize === "number" ? editor.options.tabSize : size;
  const lookahead: string[] = [];
  for (let i = bodyLine + 1; i < Math.min(document.lineCount, bodyLine + 41); i++) {
    lookahead.push(document.lineAt(i).text);
  }
  if (hasFollowingStructure(lookahead, baseIndent, tabSize)) { return; }
  const indentUnit = editor.options.insertSpaces === false ? "\t" : " ".repeat(tabSize);
  const bodyIndent = baseIndent + indentUnit;
  const eol = document.eol === vscode.EndOfLine.CRLF ? "\r\n" : "\n";
  const lines = kind === "catch"
    ? [bodyIndent, baseIndent + "catch err", bodyIndent, baseIndent + "end"]
    : [bodyIndent, baseIndent + "end"];

  const version = document.version;
  applying.add(document);
  try {
    const changed = await editor.edit(builder => builder.replace(body.range, lines.join(eol)),
      { undoStopBefore: false, undoStopAfter: true });
    if (changed && document.version === version + 1 && editor === vscode.window.activeTextEditor) {
      const cursor = new vscode.Position(bodyLine, bodyIndent.length);
      editor.selection = new vscode.Selection(cursor, cursor);
      editor.revealRange(new vscode.Range(cursor, cursor));
    }
  } finally { applying.delete(document); }
}
