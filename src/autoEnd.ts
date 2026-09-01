import * as vscode from "vscode";

let applying = false;

export async function insertStructuralEnd(event: vscode.TextDocumentChangeEvent): Promise<void> {
  if (applying || event.document.languageId !== "ject") { return; }
  if (!vscode.workspace.getConfiguration("ject", event.document.uri).get<boolean>("autoInsertEnd", true)) { return; }
  if (event.contentChanges.length !== 1 || !/^\n[ \t]*$/.test(event.contentChanges[0].text)) { return; }
  const change = event.contentChanges[0];
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document !== event.document || editor.selections.length !== 1) { return; }
  // The selection can still report its pre-newline position while this event is
  // dispatched. The edit range is the stable source of the opener/body lines.
  const openerLine = change.range.start.line;
  const bodyLine = openerLine + 1;
  if (bodyLine >= event.document.lineCount) { return; }
  const previous = event.document.lineAt(openerLine).text;
  const trimmed = previous.trim();
  if (!opensEndBlock(trimmed)) { return; }
  const nextLine = bodyLine + 1 < event.document.lineCount
    ? event.document.lineAt(bodyLine + 1).text.trim()
    : "";
  if (nextLine === "end") { return; }
  const baseIndent = previous.match(/^\s*/)?.[0] ?? "";
  const configuredSize = vscode.workspace.getConfiguration("ject", event.document.uri).get<number>("format.indentSize", 4);
  const tabSize = typeof editor.options.tabSize === "number" ? editor.options.tabSize : configuredSize;
  const indentUnit = editor.options.insertSpaces === false ? "\t" : " ".repeat(tabSize);
  const bodyIndent = `${baseIndent}${indentUnit}`;
  const bodyText = event.document.lineAt(bodyLine).text;
  applying = true;
  try {
    if (bodyText.trim().length !== 0) {
      // A second edit may have arrived before this asynchronous handler. Keep
      // the user's text intact and only add the missing closer.
      await editor.edit(builder => builder.insert(
        event.document.lineAt(bodyLine).range.end,
        `\n${baseIndent}end`,
      ), { undoStopBefore: false, undoStopAfter: true });
      return;
    }

    // Replace the whitespace-only body line atomically. VS Code may initially
    // insert either no indentation or its guessed indentation; normalizing the
    // whole blank line avoids leaving the cursor at column zero after `end` is
    // inserted and makes spaces/tabs follow the active editor settings.
    await editor.edit(builder => builder.replace(
      event.document.lineAt(bodyLine).range,
      `${bodyIndent}\n${baseIndent}end`,
    ), { undoStopBefore: false, undoStopAfter: true });
    const bodyPosition = new vscode.Position(bodyLine, bodyIndent.length);
    editor.selection = new vscode.Selection(bodyPosition, bodyPosition);
    editor.revealRange(new vscode.Range(bodyPosition, bodyPosition));
  } finally {
    applying = false;
  }
}

function opensEndBlock(line: string): boolean {
  if (/->\s*\S/.test(line) || /\bend\s*$/.test(line)) { return false; }
  return /^(?:export\s+)?fn\b.*\([^)]*\)\s*$/.test(line)
    || /^(?:if|while|for|match)\b/.test(line)
    || /^try\s*$/.test(line);
}
