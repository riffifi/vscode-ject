import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { requireWorkspaceTrust, resolveJectExecutable, workspaceRoot } from "./jectExec";
import { registerRunCommands } from "./runCommands";
import { registerProjectCommands } from "./projectCommands";
import { registerInterpreterCommands } from "./interpreterCommands";
import { registerJectTesting } from "./testing";
import { insertStructuralEnd } from "./autoEnd";
import { findProjectRoot, JectImportLinkProvider, readDependencies, registerPackageTools } from "./packages";
import { languageServerIsRunning, onLanguageServerStateChange, restartLanguageServer, stopLanguageServer } from "./languageServer";

const languageSelector: vscode.DocumentSelector = { language: "ject", scheme: "file" };

// ─── Language data ────────────────────────────────────────────────────────────

const keywords = [
  "let", "fn", "lambda", "if", "elseif", "else", "while", "for", "in", "return", "true", "false",
  "nil", "end", "do", "then", "print", "import", "export", "from", "as", "struct",
  "new", "try", "catch", "throw", "break", "continue", "to", "and", "or", "match", "when"
];

interface BuiltinSig {
  sig: string;
  doc: string;
  params: string[];
}

const builtinSignatures = new Map<string, BuiltinSig>([
  // Type & conversion
  ["type_of",    { sig: "type_of(value) -> string",         doc: "Returns the type of `value` as a string: `\"integer\"`, `\"float\"`, `\"string\"`, `\"boolean\"`, `\"nil\"`, `\"array\"`, `\"dictionary\"`.", params: ["value"] }],
  ["to_int",     { sig: "to_int(value) -> integer",         doc: "Converts `value` to an integer. Truncates floats; parses strings.", params: ["value"] }],
  ["to_float",   { sig: "to_float(value) -> float",         doc: "Converts `value` to a float.", params: ["value"] }],
  ["to_string",  { sig: "to_string(value) -> string",       doc: "Converts any value to its string representation.", params: ["value"] }],
  ["to_bool",    { sig: "to_bool(value) -> boolean",        doc: "Converts `value` to a boolean. `0`, `\"\"`, `nil`, `false` are falsy.", params: ["value"] }],
  // Array
  ["len",        { sig: "len(value) -> integer",            doc: "Returns the length of an array or string.", params: ["value"] }],
  ["range",      { sig: "range(stop) | range(start, stop) | range(start, stop, step) -> array", doc: "Returns an integer array. `range(5)` → `[0,1,2,3,4]`.", params: ["start_or_stop", "stop?", "step?"] }],
  ["push",       { sig: "push(arr, item) -> array",         doc: "Returns a new array with `item` appended. Original is unchanged.", params: ["arr", "item"] }],
  ["pop",        { sig: "pop(arr) -> array",                doc: "Returns a new array with the last element removed.", params: ["arr"] }],
  ["sum",        { sig: "sum(arr) -> number",               doc: "Returns the sum of all numeric elements in `arr`.", params: ["arr"] }],
  ["contains",   { sig: "contains(arr, item) -> boolean",   doc: "Returns `true` if `arr` contains `item`.", params: ["arr", "item"] }],
  ["index_of",   { sig: "index_of(arr, item) -> integer",   doc: "Returns the index of `item` in `arr`, or `-1` if not found.", params: ["arr", "item"] }],
  ["first",      { sig: "first(arr) -> any",                doc: "Returns the first element of `arr`.", params: ["arr"] }],
  ["last",       { sig: "last(arr) -> any",                 doc: "Returns the last element of `arr`.", params: ["arr"] }],
  ["slice",      { sig: "slice(arr, start, end) -> array",  doc: "Returns elements from index `start` up to (not including) `end`.", params: ["arr", "start", "end"] }],
  ["sort",       { sig: "sort(arr) -> array",               doc: "Returns a sorted copy of `arr`.", params: ["arr"] }],
  ["reverse",    { sig: "reverse(arr) -> array",            doc: "Returns a reversed copy of `arr`.", params: ["arr"] }],
  ["unique",     { sig: "unique(arr) -> array",             doc: "Returns a deduplicated copy of `arr`.", params: ["arr"] }],
  ["map",        { sig: "map(arr, fn) -> array",            doc: "Returns a new array by applying `fn` to each element.", params: ["arr", "fn"] }],
  ["filter",     { sig: "filter(arr, fn) -> array",         doc: "Returns elements of `arr` for which `fn` returns truthy.", params: ["arr", "fn"] }],
  ["reduce",     { sig: "reduce(arr, fn, initial) -> any",  doc: "Folds `arr` left using `fn(accumulator, item)`, starting from `initial`.", params: ["arr", "fn", "initial"] }],
  // Math
  ["abs",        { sig: "abs(x) -> number",                 doc: "Absolute value of `x`.", params: ["x"] }],
  ["sqrt",       { sig: "sqrt(x) -> float",                 doc: "Square root of `x`.", params: ["x"] }],
  ["pow",        { sig: "pow(base, exp) -> number",         doc: "`base` raised to the power `exp`.", params: ["base", "exp"] }],
  ["sin",        { sig: "sin(radians) -> float",            doc: "Sine of `radians`.", params: ["radians"] }],
  ["cos",        { sig: "cos(radians) -> float",            doc: "Cosine of `radians`.", params: ["radians"] }],
  ["tan",        { sig: "tan(radians) -> float",            doc: "Tangent of `radians`.", params: ["radians"] }],
  ["floor",      { sig: "floor(x) -> integer",              doc: "Round `x` down to the nearest integer.", params: ["x"] }],
  ["ceil",       { sig: "ceil(x) -> integer",               doc: "Round `x` up to the nearest integer.", params: ["x"] }],
  ["round",      { sig: "round(x) -> integer",              doc: "Round `x` to the nearest integer.", params: ["x"] }],
  ["min",        { sig: "min(a, b) -> number",              doc: "Returns the smaller of `a` and `b`.", params: ["a", "b"] }],
  ["max",        { sig: "max(a, b) -> number",              doc: "Returns the larger of `a` and `b`.", params: ["a", "b"] }],
  ["random",     { sig: "random() -> float",                doc: "Returns a random float in `[0.0, 1.0)`.", params: [] }],
  ["random_int", { sig: "random_int(min, max) -> integer",  doc: "Returns a random integer in `[min, max)`.", params: ["min", "max"] }],
  // String
  ["upper",      { sig: "upper(str) -> string",             doc: "Converts `str` to uppercase.", params: ["str"] }],
  ["lower",      { sig: "lower(str) -> string",             doc: "Converts `str` to lowercase.", params: ["str"] }],
  ["trim",       { sig: "trim(str) -> string",              doc: "Removes leading and trailing whitespace from `str`.", params: ["str"] }],
  ["split",      { sig: "split(str, sep) -> array",         doc: "Splits `str` on `sep`, returning an array of strings.", params: ["str", "sep"] }],
  ["join",       { sig: "join(arr, sep) -> string",         doc: "Joins elements of `arr` into a string, separated by `sep`.", params: ["arr", "sep"] }],
  ["replace",    { sig: "replace(str, old, new) -> string", doc: "Replaces all occurrences of `old` with `new` in `str`.", params: ["str", "old", "new"] }],
  ["char_at",    { sig: "char_at(str, index) -> string",   doc: "Returns the character at `index` (negative indexing supported).", params: ["str", "index"] }],
  ["substring",  { sig: "substring(str, start, end) -> string", doc: "Returns the substring from `start` to `end` (exclusive).", params: ["str", "start", "end"] }],
  ["repeat",     { sig: "repeat(str, n) -> string",         doc: "Returns `str` repeated `n` times.", params: ["str", "n"] }],
  // I/O
  ["print",      { sig: "print ...values [sep:string] [end:string]", doc: "Prints values to stdout. Optional `sep:` and `end:` keyword args.", params: ["...values"] }],
  ["input",      { sig: "input(prompt) -> string",          doc: "Displays `prompt` and reads a line from stdin.", params: ["prompt"] }],
  ["read_file",  { sig: "read_file(path) -> string",        doc: "Reads the file at `path` and returns its contents as a string.", params: ["path"] }],
  ["write_file", { sig: "write_file(path, content)",        doc: "Writes `content` to the file at `path`, creating or overwriting it.", params: ["path", "content"] }],
  ["append_file",{ sig: "append_file(path, content)",       doc: "Appends string `content` to `path`.", params: ["path", "content"] }],
  ["read_lines", { sig: "read_lines(path) -> array",        doc: "Reads file lines into an array of strings.", params: ["path"] }],
  ["file_exists",{ sig: "file_exists(path) -> boolean",     doc: "Returns `true` if a file or directory exists at `path`.", params: ["path"] }],
]);

const builtins = Array.from(builtinSignatures.keys());

const modules = ["math", "string", "array", "io", "json", "system", "datetime", "util", "jnum", "jgui", "color", "table"];

const moduleMembers: Record<string, string[]> = {
  math:     ["sqrt", "log", "log10", "log2", "ln", "exp", "sin", "cos", "tan", "asin", "acos", "atan", "atan2",
             "sinh", "cosh", "tanh", "floor", "ceil", "round", "abs", "pow", "PI", "E", "PHI", "SQRT2", "SQRT3",
             "gcd", "lcm", "factorial", "fibonacci", "is_prime", "primes_up_to", "average", "median",
             "variance", "stddev", "product", "combinations", "permutations", "clamp", "sign",
             "round_to", "lerp", "remap", "deg_to_rad", "rad_to_deg", "distance_2d", "distance_3d",
             "dot_2d", "cross_2d", "magnitude", "normalize_2d", "quadratic_roots",
             "is_even", "is_odd", "is_power_of_2", "next_power_of_2", "nth_root"],
  string:   ["capitalize", "title_case", "trim_left", "trim_right", "pad_left", "pad_right", "pad_center",
             "starts_with", "ends_with", "contains_str", "find", "count", "replace_all", "replace_first",
             "remove", "reverse_str", "left", "right", "truncate", "is_empty", "is_numeric", "is_alpha",
             "word_count", "sentence_count", "lines", "format", "escape", "unescape", "wrap_text", "extract_numbers"],
  array:    ["average", "median", "take", "drop", "initial", "rest", "concat", "zip", "union", "intersection",
             "difference", "flatten", "chunk", "shuffle", "rotate_left", "rotate_right", "insert_at",
             "remove_at", "compact", "enumerate", "fill_arr", "range_arr", "sample", "sort_by"],
  io:       ["write_lines", "read_json", "write_json", "read_file", "write_file", "append_file", "read_lines", "file_exists", "is_file", "is_dir", "parse_json", "to_json"],
  json:     ["to_json_pretty", "is_valid_json", "json_get", "parse_json", "to_json"],
  system:   ["get_cwd", "change_dir", "input", "exec", "env", "exit", "args", "cwd", "now", "timestamp", "sleep", "file_exists", "is_file", "is_dir"],
  util:     ["identity", "constant", "compose", "apply", "is_nil", "is_truthy", "deep_equal", "copy"],
  jnum:     ["array", "zeros", "ones", "arange", "linspace", "eye", "identity", "shape", "ndim", "size",
             "reshape", "flatten", "transpose", "concatenate", "stack", "sqrt", "exp", "log", "abs",
             "sin", "cos", "add", "subtract", "multiply", "divide", "sum", "min", "max", "mean", "std",
             "var", "dot", "norm", "det", "inv", "solve"],
  jgui:     ["window", "heading", "label", "separator", "text_input", "multiline", "checkbox", "slider", "progress", "button", "spacer", "run", "message", "confirm"],
  color:    ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white", "gray",
             "bg_red", "bg_green", "bg_yellow", "bg_blue", "bold", "dim", "underline", "italic",
             "rgb", "bg_rgb", "success", "error", "warning", "info"],
  table:    ["render", "render_dicts", "print_table", "print_dicts"],
};

const keywordDocs = new Map<string, string>([
  ["let",      "Declare a variable: `let name = value`."],
  ["fn",       "Define a function. Named, block body:\n\n```ject\nfn greet(name, greeting = \"Hello\")\n    print \"$greeting, $name!\"\nend\n```\n\nNamed, expression body: `fn square(x) -> x * x`\n\nAnonymous (value), expression body: `let sq = fn(x) -> x * x`\n\nAnonymous, block body (last bare expression is implicitly returned): `let sq = fn(x)\\n    x * x\\nend`\n\n`lambda(x) -> x * x` still works as an alias for the anonymous expression form."],
  ["lambda",   "Anonymous expression function, same as `fn(x) -> expr`: `lambda(x) -> x * x`. Kept for compatibility -- `fn(...)` is the preferred spelling."],
  ["if",       "Conditional block. `then` is optional. Closes with `end`.\n\n```ject\nif x > 0\n    print \"positive\"\nelseif x < 0\n    print \"negative\"\nelse\n    print \"zero\"\nend\n```"],
  ["elseif",   "Additional condition branch inside an `if` block."],
  ["else",     "Fallback branch inside an `if` block."],
  ["for",      "Iterate over an array, string, or range.\n\n```ject\nfor item in list do\n    print item\nend\n\nfor i in 0..10:2 do  # 0, 2, 4, 6, 8\n    print i\nend\n```"],
  ["while",    "Loop while condition is truthy. `do` is optional.\n\n```ject\nwhile i < 10 do\n    i = i + 1\nend\n```"],
  ["return",   "Return a value from a function. A function with no `return` returns `nil` (an anonymous `fn(...) ... end`'s trailing bare expression is the exception -- it's returned implicitly)."],
  ["match",    "Pattern-match a subject against ordered arms; the first matching arm wins. Supports exact values, relational patterns (`> 90`), inclusive ranges (`0..12`), comma-separated alternatives, a `_` catch-all (must be last), and either expression or block arm bodies.\n\n```ject\nlet grade = match score\n    > 89 -> \"A\"\n    > 79 -> \"B\"\n    0..49 -> \"F\"\n    \"x\", \"y\" -> \"special\"\n    _ -> \"C\"\nend\n```\n\n`value.match ... end` is sugar for `match value ... end`."],
  ["when",     "Reserved for a future match guard clause (e.g. `pattern when condition -> ...`) -- not yet implemented."],
  ["import",   "Load a module.\n\n```ject\nimport \"math\" as m\nimport {sqrt, PI} from \"math\"\n```"],
  ["export",   "Export a value or function from a module.\n\n```ject\nexport PI = 3.14159\nexport fn square(x)\n    return x * x\nend\n```"],
  ["struct",   "Define a named data type with fields.\n\n```ject\nstruct Point { x, y }\nlet p = new Point { x: 10, y: 20 }\nprint p.x\n```"],
  ["new",      "Instantiate a struct: `new StructName { field: value, ... }`."],
  ["try",      "Catch thrown errors.\n\n```ject\ntry\n    risky()\ncatch err\n    print \"Error: \" + err\nend\n```"],
  ["throw",    "Throw an error value: `throw \"something went wrong\"`. Can throw any value (string, dict, struct), not just strings."],
  ["break",    "Exit the current loop immediately."],
  ["continue", "Skip the rest of the current loop iteration."],
  ["print",    "Print values to stdout.\n\n```ject\nprint \"Hello\"\nprint a, b, c sep:\", \" end:\"\"\n```"],
  ["and",      "Logical AND: `a and b`. Short-circuits -- `b` is not evaluated if `a` is falsy."],
  ["or",       "Logical OR: `a or b`. Short-circuits -- `b` is not evaluated if `a` is truthy."],
  ["nil",      "The null/absence value. Use `== nil` to check for it."],
  ["true",     "Boolean true."],
  ["false",    "Boolean false."],
  ["inf",      "Positive floating-point infinity. `-inf` for negative infinity."],
  ["nan",      "Floating-point not-a-number. Note `nan == nan` is `false`, per IEEE 754."],
]);

// ─── State ───────────────────────────────────────────────────────────────────

let diagnosticCollection: vscode.DiagnosticCollection;
let statusBarItem: vscode.StatusBarItem;
let checkTimeout: ReturnType<typeof setTimeout> | undefined;
let moduleMembersCache: Record<string, string[]> | undefined;
let moduleMembersCacheRoot: string | undefined;
const savePipelineGuard = new Set<string>();

// ─── Activate ────────────────────────────────────────────────────────────────

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  registerInterpreterCommands(context, restartLanguageServer);
  registerProjectCommands(context);
  const run = registerRunCommands(context);
  diagnosticCollection = vscode.languages.createDiagnosticCollection("ject");

  statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.command = "ject.runFile";
  statusBarItem.tooltip = "Run current Ject file";
  context.subscriptions.push(statusBarItem);

  const createFallbackProviders = (): vscode.Disposable[] => [
    vscode.languages.registerCompletionItemProvider(languageSelector, new JectCompletionProvider(), ".", "\"", "("),
    vscode.languages.registerHoverProvider(languageSelector, new JectHoverProvider()),
    vscode.languages.registerDocumentSymbolProvider(languageSelector, new JectDocumentSymbolProvider()),
    vscode.languages.registerWorkspaceSymbolProvider(new JectWorkspaceSymbolProvider()),
    vscode.languages.registerDefinitionProvider(languageSelector, new JectDefinitionProvider()),
    vscode.languages.registerReferenceProvider(languageSelector, new JectReferenceProvider()),
    vscode.languages.registerRenameProvider(languageSelector, new JectRenameProvider()),
  ];

  let fallbackProviders = createFallbackProviders();
  const configureProviders = (running: boolean) => {
    if (running) {
      for (const disposable of fallbackProviders) { disposable.dispose(); }
      fallbackProviders = [];
      diagnosticCollection.clear();
    } else if (fallbackProviders.length === 0) {
      fallbackProviders = createFallbackProviders();
    }
  };
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const refreshServer = () => {
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      if (!disposed) { void restartLanguageServer().catch(console.error); }
    }, 250);
  };

  context.subscriptions.push(
    diagnosticCollection,
    onLanguageServerStateChange(configureProviders),
    vscode.workspace.onDidGrantWorkspaceTrust(refreshServer),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration("ject.languageServer.enabled") ||
          event.affectsConfiguration("ject.executablePath") ||
          event.affectsConfiguration("ject.workspaceExecutable")) { refreshServer(); }
    }),
    { dispose() {
      disposed = true;
      clearTimeout(restartTimer);
      for (const provider of fallbackProviders) { provider.dispose(); }
      fallbackProviders = [];
    } },

    // Commands
    vscode.commands.registerCommand("ject.restartLanguageServer", async () => {
      clearTimeout(restartTimer);
      const result = await restartLanguageServer();
      if (result === "running") { void vscode.window.showInformationMessage("Ject language server is running."); }
      else if (result === "disabled") { void vscode.window.showWarningMessage("Enable Ject: Language Server to start it."); }
      else if (result === "missing") { void vscode.window.showWarningMessage("Set Ject: Executable Path or install Ject on PATH."); }
      else if (result === "restricted") { void vscode.window.showWarningMessage("The Ject language server is disabled in Restricted Mode."); }
      else { void vscode.window.showWarningMessage("Could not start the Ject language server. See the Ject Language Server output."); }
      return result;
    }),
    vscode.commands.registerCommand("ject.buildInterpreter", buildInterpreter),
    vscode.commands.registerCommand("ject.checkFile", checkCurrentFile),
    vscode.commands.registerCommand("ject.openExamples", openExamples),
    vscode.commands.registerCommand("ject.newFile", newJectFile),
    vscode.commands.registerCommand("ject.organizeImports", organizeImportsCommand),
    vscode.commands.registerCommand("ject.formatFile", formatCurrentFile),

    // Language providers
    vscode.languages.registerDocumentFormattingEditProvider(languageSelector, new JectFormattingProvider()),
    vscode.languages.registerSignatureHelpProvider(languageSelector, new JectSignatureHelpProvider(), "(", ","),
    vscode.languages.registerFoldingRangeProvider(languageSelector, new JectFoldingProvider()),
    vscode.languages.registerCodeActionsProvider(languageSelector, new JectCodeActionProvider(), {
      providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorExtract]
    }),
    vscode.languages.registerDocumentLinkProvider(languageSelector, new JectImportLinkProvider()),

    // Events
    vscode.window.onDidChangeActiveTextEditor(updateStatusBar),
    vscode.workspace.onDidChangeTextDocument((event) => {
      onDocumentChange(event);
      void insertStructuralEnd(event);
    }),
    vscode.workspace.onDidSaveTextDocument(doc => {
      const suppressRun = run.skipSaveRun(doc);
      void onDocumentSave(doc).then(ready => {
        if (ready && !suppressRun) { run.onSave(doc); }
      }).catch(console.error);
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => diagnosticCollection.delete(doc.uri)),
  );

  updateStatusBar(vscode.window.activeTextEditor);

  registerJectTesting(context);
  const packages = registerPackageTools(context);
  context.subscriptions.push(packages.onDidChangeTreeData(() => { moduleMembersCache = undefined; }));
  await restartLanguageServer();
}

export async function deactivate(): Promise<void> {
  await stopLanguageServer();
  diagnosticCollection?.dispose();
  statusBarItem?.dispose();
}

// ─── Status bar ──────────────────────────────────────────────────────────────

function updateStatusBar(editor: vscode.TextEditor | undefined): void {
  if (editor?.document.languageId === "ject") {
    statusBarItem.text = "$(play) Run Ject";
    statusBarItem.show();
  } else {
    statusBarItem.hide();
  }
}

// ─── Auto-check on change / save ─────────────────────────────────────────────

function onDocumentChange(event: vscode.TextDocumentChangeEvent): void {
  if (!vscode.workspace.isTrusted || event.document.languageId !== "ject" || event.document.uri.scheme !== "file") { return; }
  if (languageServerIsRunning()) { return; }
  if (!vscode.workspace.getConfiguration("ject").get<boolean>("lintOnType", true)) { return; }
  if (checkTimeout) { clearTimeout(checkTimeout); }
  checkTimeout = setTimeout(() => { void lintDocument(event.document).catch(console.error); }, 600);
}

async function onDocumentSave(document: vscode.TextDocument): Promise<boolean> {
  if (document.languageId !== "ject" || document.uri.scheme !== "file") { return false; }
  const key = document.uri.toString();
  if (savePipelineGuard.has(key)) {
    return false;
  }
  const cfg = vscode.workspace.getConfiguration("ject", document.uri);
  const shouldFormat = cfg.get<boolean>("autoFormatOnSave", false);
  const shouldOrganize = cfg.get<boolean>("organizeImportsOnSave", false);

  if (shouldFormat || shouldOrganize) {
    savePipelineGuard.add(key);
    try {
      if (shouldOrganize) { await organizeImportsDocument(document); }
      if (shouldFormat && vscode.window.activeTextEditor?.document === document) {
        await vscode.commands.executeCommand("editor.action.formatDocument");
      }
      if (document.isDirty && !await document.save()) { return false; }
    } finally { savePipelineGuard.delete(key); }
  }

  if (vscode.workspace.isTrusted && cfg.get<boolean>("checkOnSave", true) && !languageServerIsRunning()) {
    void lintDocument(document).catch(console.error);
  }
  return true;
}

async function lintDocument(document: vscode.TextDocument): Promise<void> {
  if (!vscode.workspace.isTrusted) { return; }
  let executable: string;
  try { executable = await resolveJectExecutable(document.uri); } catch { return; }
  const childProcess = await import("child_process");
  const root = findProjectRoot(document.uri.fsPath) ?? path.dirname(document.uri.fsPath);
  const version = document.version;
  let checkPath = document.uri.fsPath;
  let temporaryPath: string | undefined;
  if (document.isDirty) {
    temporaryPath = path.join(path.dirname(checkPath), `.ject-vscode-${process.pid}-${Date.now()}.ject`);
    await fs.promises.writeFile(temporaryPath, document.getText(), { encoding: "utf8", mode: 0o600, flag: "wx" });
    checkPath = temporaryPath;
  }
  childProcess.execFile(executable, ["--check", checkPath], { cwd: root, timeout: 10000 }, (_error, stdout, stderr) => {
    if (temporaryPath) { void fs.promises.unlink(temporaryPath).catch(() => undefined); }
    if (document.isClosed || document.version !== version || languageServerIsRunning()) { return; }
    const diagnostics = parseDiagnostics(`${stdout}\n${stderr}`, document);
    diagnosticCollection.set(document.uri, diagnostics);
    const errCount  = diagnostics.filter(d => d.severity === vscode.DiagnosticSeverity.Error).length;
    const warnCount = diagnostics.filter(d => d.severity === vscode.DiagnosticSeverity.Warning).length;
    statusBarItem.text = (errCount > 0)
      ? `$(error) Ject ${errCount} error${errCount > 1 ? "s" : ""}`
      : (warnCount > 0)
        ? `$(warning) Ject ${warnCount} warning${warnCount > 1 ? "s" : ""}`
        : "$(play) Run Ject";
  });
}

// ─── Commands ────────────────────────────────────────────────────────────────

async function buildInterpreter(): Promise<void> {
  if (!requireWorkspaceTrust()) { return; }
  const root = workspaceRoot();
  if (!root || !fs.existsSync(path.join(root, "Cargo.toml"))) {
    vscode.window.showWarningMessage("Open the Ject repository to build the interpreter with Cargo.");
    return;
  }
  const terminal = vscode.window.createTerminal({ name: "Ject Build", cwd: root });
  terminal.show(true);
  terminal.sendText("cargo build --release");
}

async function checkCurrentFile(): Promise<void> {
  if (!requireWorkspaceTrust()) { return; }
  const document = await getTargetDocument();
  if (!document || document.isUntitled || document.uri.scheme !== "file") {
    void vscode.window.showWarningMessage("Save the Ject file before checking it.");
    return;
  }
  if (document.isDirty && !await document.save()) { return; }
  const version = document.version;
  let executable: string;
  try { executable = await resolveJectExecutable(document.uri); }
  catch (error) { void vscode.window.showErrorMessage(String(error)); return; }
  const childProcess = await import("child_process");
  const cwd = findProjectRoot(document.uri.fsPath) ?? path.dirname(document.uri.fsPath);
  childProcess.execFile(executable, ["--check", document.uri.fsPath], { cwd, timeout: 15000 }, (error, stdout, stderr) => {
    if (document.isClosed || document.version !== version) { return; }
    const diagnostics = parseDiagnostics(`${stdout}\n${stderr}`, document);
    diagnosticCollection.set(document.uri, diagnostics);
    if (diagnostics.length) {
      void vscode.window.showInformationMessage(`Ject: ${diagnostics.length} issue${diagnostics.length === 1 ? "" : "s"} found.`);
    } else if (error) {
      void vscode.window.showWarningMessage(`Ject check failed: ${(stderr || error.message).trim().slice(0, 400)}`);
    } else {
      void vscode.window.showInformationMessage("Ject: no issues found.");
    }
  });
}

async function openExamples(): Promise<void> {
  const root = workspaceRoot();
  const examples = root ? path.join(root, "examples") : undefined;
  if (!examples || !fs.existsSync(examples)) {
    vscode.window.showWarningMessage("No examples folder found in this workspace.");
    return;
  }
  await vscode.commands.executeCommand("vscode.openFolder", vscode.Uri.file(examples), { forceNewWindow: true });
}

async function newJectFile(): Promise<void> {
  const doc = await vscode.workspace.openTextDocument({ language: "ject", content: "# New Ject file\n\n" });
  await vscode.window.showTextDocument(doc);
}

async function formatCurrentFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "ject") {
    vscode.window.showWarningMessage("Open a Ject file first.");
    return;
  }
  await vscode.commands.executeCommand("editor.action.formatDocument", editor.document.uri);
}

async function organizeImportsCommand(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== "ject") {
    vscode.window.showWarningMessage("Open a Ject file first.");
    return;
  }
  await organizeImportsDocument(editor.document);
}

// ─── Completion ──────────────────────────────────────────────────────────────

class JectCompletionProvider implements vscode.CompletionItemProvider {
  provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): vscode.CompletionItem[] {
    const linePrefix = document.lineAt(position).text.slice(0, position.character);
    const allModuleMembers = getResolvedModuleMembers(document);

    // Module name completions inside import strings
    if (/import\s+"[^"]*$/.test(linePrefix) || /from\s+"[^"]*$/.test(linePrefix)) {
      return Object.keys(allModuleMembers).sort().map((m) => {
        const item = new vscode.CompletionItem(m, vscode.CompletionItemKind.Module);
        item.detail = modules.includes(m) ? "Ject standard module" : "Ject package dependency";
        item.insertText = m;
        return item;
      });
    }

    // Post-dot member completions
    if (/\.\s*$/.test(linePrefix)) {
      const aliasMatch = linePrefix.match(/(\w+)\.\s*$/);
      const alias = aliasMatch?.[1];
      if (alias) {
        // Try to resolve alias → module name from `import "X" as alias` in the doc
        const resolvedModule = resolveAlias(document, alias);
        const members = resolvedModule ? allModuleMembers[resolvedModule] : undefined;
        const candidates = members ?? (allModuleMembers[alias] ?? []);
        if (candidates.length > 0) {
          return candidates.map((m) => {
            const item = new vscode.CompletionItem(m, vscode.CompletionItemKind.Method);
            item.insertText = new vscode.SnippetString(`${m}($0)`);
            return item;
          });
        }
      }
      return [];
    }

    // Only offer general suggestions while actually typing an identifier -- not on a
    // blank line, not right after whitespace, and not right after a call has already
    // been closed with `)`. Without this, VSCode's own (case-insensitive) fuzzy
    // matching would keep matching things like the `E` constant against an `e(...)`
    // the user already finished typing.
    const wordMatch = linePrefix.match(/[A-Za-z_][A-Za-z0-9_]*$/);
    const prefix = wordMatch ? wordMatch[0] : "";
    if (!prefix) {
      return [];
    }
    const prefixLower = prefix.toLowerCase();
    const matchesPrefix = (label: string) => label.toLowerCase().startsWith(prefixLower);

    const items: vscode.CompletionItem[] = [];
    const userSymbols = collectDocumentSymbols(document);

    // User-defined functions
    for (const sym of userSymbols.functions) {
      if (!matchesPrefix(sym.name)) { continue; }
      const item = new vscode.CompletionItem(sym.name, vscode.CompletionItemKind.Function);
      item.detail = `fn ${sym.name}(${sym.params.join(", ")})`;
      item.documentation = new vscode.MarkdownString(`User-defined function at line ${sym.line + 1}.`);
      item.insertText = sym.params.length > 0
        ? new vscode.SnippetString(`${sym.name}($0)`)
        : new vscode.SnippetString(`${sym.name}()`);
      items.push(item);
    }

    // User-defined variables
    for (const sym of userSymbols.variables) {
      if (!matchesPrefix(sym.name)) { continue; }
      const item = new vscode.CompletionItem(sym.name, vscode.CompletionItemKind.Variable);
      item.detail = "variable";
      items.push(item);
    }

    // User-defined structs
    for (const sym of userSymbols.structs) {
      if (!matchesPrefix(sym.name)) { continue; }
      const item = new vscode.CompletionItem(sym.name, vscode.CompletionItemKind.Struct);
      item.detail = "struct";
      item.insertText = new vscode.SnippetString(`new ${sym.name} { $0 }`);
      items.push(item);
    }

    // Keywords
    for (const kw of keywords) {
      if (!matchesPrefix(kw)) { continue; }
      const item = new vscode.CompletionItem(kw, vscode.CompletionItemKind.Keyword);
      const doc = keywordDocs.get(kw);
      if (doc) { item.documentation = new vscode.MarkdownString(doc); }
      items.push(item);
    }

    // Builtins
    for (const [name, sig] of builtinSignatures) {
      if (!matchesPrefix(name)) { continue; }
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Function);
      item.detail = sig.sig;
      item.documentation = new vscode.MarkdownString(sig.doc);
      item.insertText = sig.params.length === 0
        ? new vscode.SnippetString(`${name}()`)
        : new vscode.SnippetString(`${name}($0)`);
      items.push(item);
    }

    // Module exports (auto-import if needed)
    for (const [moduleName, members] of Object.entries(allModuleMembers)) {
      for (const member of members) {
        if (builtinSignatures.has(member)) { continue; }
        if (!matchesPrefix(member)) { continue; }
        const item = new vscode.CompletionItem(member, vscode.CompletionItemKind.Function);
        item.detail = `${member}(...) from "${moduleName}"`;
        item.documentation = new vscode.MarkdownString(`Auto-imports from \`${moduleName}\` when inserted.`);
        item.insertText = new vscode.SnippetString(`${member}($0)`);
        const importEdit = buildAutoImportEdit(document, moduleName, member);
        if (importEdit) {
          item.additionalTextEdits = [importEdit];
        }
        items.push(item);
      }
    }

    // Constants
    for (const [name, val, doc] of [
      ["PI",  "3.141592653589793", "π — built-in numeric constant."],
      ["E",   "2.718281828459045", "Euler's number — built-in numeric constant."],
      ["inf", "Infinity",          "Positive floating-point infinity."],
      ["nan", "NaN",               "Floating-point not-a-number."],
    ] as const) {
      if (!matchesPrefix(name)) { continue; }
      const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Constant);
      item.detail = val;
      item.documentation = new vscode.MarkdownString(doc);
      items.push(item);
    }

    items.push(...snippetCompletions().filter((s) =>
      matchesPrefix(typeof s.label === "string" ? s.label : s.label.label)
    ));
    return items;
  }
}

// ─── Hover ───────────────────────────────────────────────────────────────────

class JectHoverProvider implements vscode.HoverProvider {
  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const range = document.getWordRangeAtPosition(position);
    const word = range ? document.getText(range) : undefined;
    if (!word) { return undefined; }

    const sig = builtinSignatures.get(word);
    if (sig) {
      const md = new vscode.MarkdownString();
      md.appendCodeblock(sig.sig, "ject");
      md.appendMarkdown(`\n\n${sig.doc}`);
      return new vscode.Hover(md, range);
    }

    if (keywordDocs.has(word)) {
      const md = new vscode.MarkdownString(keywordDocs.get(word)!);
      md.isTrusted = true;
      return new vscode.Hover(md, range);
    }

    if (word === "PI") { return new vscode.Hover(new vscode.MarkdownString("`PI` = 3.141592653589793"), range); }
    if (word === "E")  { return new vscode.Hover(new vscode.MarkdownString("`E` = 2.718281828459045"), range); }

    // Hover over user-defined function → show its signature
    const userSymbols = collectDocumentSymbols(document);
    const fn = userSymbols.functions.find(f => f.name === word);
    if (fn) {
      const md = new vscode.MarkdownString();
      md.appendCodeblock(`fn ${fn.name}(${fn.params.join(", ")})`, "ject");
      md.appendMarkdown(`\n\nDefined at line ${fn.line + 1}.`);
      return new vscode.Hover(md, range);
    }

    return undefined;
  }
}

// ─── Signature help ──────────────────────────────────────────────────────────

class JectSignatureHelpProvider implements vscode.SignatureHelpProvider {
  provideSignatureHelp(document: vscode.TextDocument, position: vscode.Position): vscode.SignatureHelp | undefined {
    const lineText = document.lineAt(position).text.slice(0, position.character);

    let depth = 0;
    let argIndex = 0;
    let i = lineText.length - 1;

    while (i >= 0) {
      const ch = lineText[i];
      if (ch === ")") { depth++; }
      else if (ch === "(") {
        if (depth === 0) { break; }
        depth--;
      } else if (ch === "," && depth === 0) {
        argIndex++;
      }
      i--;
    }

    if (i < 0) { return undefined; }

    const nameMatch = lineText.slice(0, i).match(/([A-Za-z_][A-Za-z0-9_]*)$/);
    if (!nameMatch) { return undefined; }
    const fnName = nameMatch[1];

    // Builtin
    const builtin = builtinSignatures.get(fnName);
    if (builtin) {
      const sig = new vscode.SignatureInformation(builtin.sig, new vscode.MarkdownString(builtin.doc));
      sig.parameters = builtin.params.map(p => new vscode.ParameterInformation(p));
      const help = new vscode.SignatureHelp();
      help.signatures = [sig];
      help.activeSignature = 0;
      help.activeParameter = Math.min(argIndex, sig.parameters.length - 1);
      return help;
    }

    // User-defined
    const fn = collectDocumentSymbols(document).functions.find(f => f.name === fnName);
    if (fn) {
      const sigText = `fn ${fn.name}(${fn.params.join(", ")})`;
      const sig = new vscode.SignatureInformation(sigText);
      sig.parameters = fn.params.map(p => new vscode.ParameterInformation(p));
      const help = new vscode.SignatureHelp();
      help.signatures = [sig];
      help.activeSignature = 0;
      help.activeParameter = Math.min(argIndex, sig.parameters.length - 1);
      return help;
    }

    return undefined;
  }
}

// ─── Go to definition ────────────────────────────────────────────────────────

class JectDefinitionProvider implements vscode.DefinitionProvider {
  provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.Location | undefined {
    const range = document.getWordRangeAtPosition(position);
    const word = range ? document.getText(range) : undefined;
    if (!word) { return undefined; }

    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text.trim();
      if (new RegExp(`^(?:export\\s+)?fn\\s+${word}\\s*\\(`).test(text)
        || new RegExp(`^let\\s+${word}\\s*=`).test(text)
        || new RegExp(`^struct\\s+${word}\\s*[{(]`).test(text)
        || new RegExp(`^export\\s+${word}\\s*=`).test(text)) {
        return new vscode.Location(document.uri, new vscode.Position(line, text.indexOf(word)));
      }
    }
    return undefined;
  }
}

// ─── Find all references ─────────────────────────────────────────────────────

class JectReferenceProvider implements vscode.ReferenceProvider {
  provideReferences(document: vscode.TextDocument, position: vscode.Position, context: vscode.ReferenceContext): vscode.Location[] {
    const range = document.getWordRangeAtPosition(position);
    const word = range ? document.getText(range) : undefined;
    if (!word) { return []; }

    const locations: vscode.Location[] = [];
    const wordRe = new RegExp(`\\b${escapeRegExp(word)}\\b`, "g");

    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      let match: RegExpExecArray | null;
      wordRe.lastIndex = 0;
      while ((match = wordRe.exec(text)) !== null) {
        const isDecl = new RegExp(`^(?:export\\s+)?fn\\s+${word}\\b|^let\\s+${word}\\s*=|^struct\\s+${word}\\b`).test(text.trim());
        if (context.includeDeclaration || !isDecl) {
          locations.push(new vscode.Location(document.uri, new vscode.Position(line, match.index)));
        }
      }
    }
    return locations;
  }
}

// ─── Rename ──────────────────────────────────────────────────────────────────

class JectRenameProvider implements vscode.RenameProvider {
  prepareRename(document: vscode.TextDocument, position: vscode.Position): vscode.Range | undefined {
    const range = document.getWordRangeAtPosition(position);
    const word = range ? document.getText(range) : undefined;
    if (!word || keywords.includes(word) || builtins.includes(word)) { return undefined; }
    return range;
  }

  provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string): vscode.WorkspaceEdit {
    const range = document.getWordRangeAtPosition(position);
    const word = range ? document.getText(range) : undefined;
    const edit = new vscode.WorkspaceEdit();
    if (!word) { return edit; }

    const wordRe = new RegExp(`\\b${escapeRegExp(word)}\\b`, "g");
    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      let match: RegExpExecArray | null;
      wordRe.lastIndex = 0;
      while ((match = wordRe.exec(text)) !== null) {
        edit.replace(document.uri, new vscode.Range(line, match.index, line, match.index + word.length), newName);
      }
    }
    return edit;
  }
}

// ─── Document symbols ────────────────────────────────────────────────────────

class JectDocumentSymbolProvider implements vscode.DocumentSymbolProvider {
  provideDocumentSymbols(document: vscode.TextDocument): vscode.DocumentSymbol[] {
    const symbols: vscode.DocumentSymbol[] = [];
    const stack: vscode.DocumentSymbol[] = [];

    for (let line = 0; line < document.lineCount; line++) {
      const text = document.lineAt(line).text;
      const trimmed = text.trim();
      const range = new vscode.Range(line, 0, line, text.length);
      const fnMatch     = trimmed.match(/^(?:export\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/);
      const structMatch = trimmed.match(/^struct\s+([A-Za-z_][A-Za-z0-9_]*)/);
      const exportMatch = trimmed.match(/^export\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/);

      let symbol: vscode.DocumentSymbol | undefined;
      if (fnMatch) {
        symbol = new vscode.DocumentSymbol(fnMatch[1], "function", vscode.SymbolKind.Function, range, range);
      } else if (structMatch) {
        symbol = new vscode.DocumentSymbol(structMatch[1], "struct", vscode.SymbolKind.Struct, range, range);
      } else if (exportMatch) {
        symbol = new vscode.DocumentSymbol(exportMatch[1], "export", vscode.SymbolKind.Variable, range, range);
      }

      if (symbol) {
        if (stack.length > 0) {
          stack[stack.length - 1].children.push(symbol);
        } else {
          symbols.push(symbol);
        }
        if (/^(?:export\s+)?fn\b/.test(trimmed)) { stack.push(symbol); }
      }

      if (/^end\b/.test(trimmed) && stack.length > 0) {
        const finished = stack.pop()!;
        finished.range = new vscode.Range(finished.range.start, range.end);
      }
    }
    return symbols;
  }
}

// ─── Workspace symbols ───────────────────────────────────────────────────────

class JectWorkspaceSymbolProvider implements vscode.WorkspaceSymbolProvider {
  async provideWorkspaceSymbols(query: string): Promise<vscode.SymbolInformation[]> {
    const files = await vscode.workspace.findFiles("**/*.{ject,jt}", "**/node_modules/**");
    const results: vscode.SymbolInformation[] = [];
    const q = query.toLowerCase();

    for (const file of files) {
      try {
        const doc = await vscode.workspace.openTextDocument(file);
        for (let line = 0; line < doc.lineCount; line++) {
          const trimmed = doc.lineAt(line).text.trim();
          const fnMatch     = trimmed.match(/^(?:export\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)/);
          const structMatch = trimmed.match(/^struct\s+([A-Za-z_][A-Za-z0-9_]*)/);
          if (fnMatch && (!q || fnMatch[1].toLowerCase().includes(q))) {
            results.push(new vscode.SymbolInformation(fnMatch[1], vscode.SymbolKind.Function, "", new vscode.Location(file, new vscode.Position(line, 0))));
          }
          if (structMatch && (!q || structMatch[1].toLowerCase().includes(q))) {
            results.push(new vscode.SymbolInformation(structMatch[1], vscode.SymbolKind.Struct, "", new vscode.Location(file, new vscode.Position(line, 0))));
          }
        }
      } catch (_) { /* skip unreadable files */ }
    }
    return results;
  }
}

// ─── Folding ─────────────────────────────────────────────────────────────────

class JectFoldingProvider implements vscode.FoldingRangeProvider {
  provideFoldingRanges(document: vscode.TextDocument): vscode.FoldingRange[] {
    const ranges: vscode.FoldingRange[] = [];
    const stack: Array<{ line: number; isRegion: boolean }> = [];

    for (let line = 0; line < document.lineCount; line++) {
      const trimmed = document.lineAt(line).text.trim();

      if (/^#\s*region\b/i.test(trimmed)) {
        stack.push({ line, isRegion: true });
      } else if (/^#\s*endregion\b/i.test(trimmed)) {
        const top = stack.findIndex(s => s.isRegion);
        if (top >= 0) {
          ranges.push(new vscode.FoldingRange(stack[top].line, line, vscode.FoldingRangeKind.Region));
          stack.splice(top, 1);
        }
      } else if (opensBlock(trimmed)) {
        stack.push({ line, isRegion: false });
      } else if (/^end\b/.test(trimmed)) {
        let top = -1;
        for (let i = stack.length - 1; i >= 0; i--) {
          if (!stack[i].isRegion) {
            top = i;
            break;
          }
        }
        if (top >= 0 && line > stack[top].line + 1) {
          ranges.push(new vscode.FoldingRange(stack[top].line, line));
          stack.splice(top, 1);
        }
      }
    }
    return ranges;
  }
}

// ─── Code actions ────────────────────────────────────────────────────────────

class JectCodeActionProvider implements vscode.CodeActionProvider {
  provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    const lineText = document.lineAt(range.start.line).text;
    const selected = document.getText(range).trim();

    // Wrap selection in print
    if (selected && !selected.includes("\n")) {
      const action = new vscode.CodeAction("Wrap in print", vscode.CodeActionKind.RefactorExtract);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, range, `print ${selected}`);
      action.edit = edit;
      actions.push(action);
    }

    // Suggest `let` for bare assignment (e.g. `x = 5` at start of line)
    const bareAssign = lineText.match(/^(\s*)([A-Za-z_][A-Za-z0-9_]*)\s*=\s*[^=]/);
    if (bareAssign && !/^\s*let\s/.test(lineText) && !/^\s*#/.test(lineText)) {
      const action = new vscode.CodeAction("Add `let` declaration", vscode.CodeActionKind.QuickFix);
      const edit = new vscode.WorkspaceEdit();
      edit.insert(document.uri, new vscode.Position(range.start.line, bareAssign[1].length), "let ");
      action.edit = edit;
      actions.push(action);
    }

    const allModuleMembers = getResolvedModuleMembers(document);
    const missingForBatch = new Map<string, string>();
    for (const diagnostic of context.diagnostics) {
      const symbol = extractUndefinedSymbol(diagnostic.message);
      if (!symbol) { continue; }
      if (isAlreadyKnownSymbol(document, symbol)) { continue; }
      const moduleName = findModuleForSymbol(symbol, allModuleMembers);
      if (!moduleName) { continue; }
      missingForBatch.set(symbol, moduleName);
      const importEdit = buildAutoImportEdit(document, moduleName, symbol);
      if (!importEdit) { continue; }
      const action = new vscode.CodeAction(`Add import for ${symbol} from "${moduleName}"`, vscode.CodeActionKind.QuickFix);
      action.diagnostics = [diagnostic];
      const edit = new vscode.WorkspaceEdit();
      edit.set(document.uri, [importEdit]);
      action.edit = edit;
      actions.push(action);
    }

    if (missingForBatch.size > 1) {
      const batchEdit = buildBatchAutoImportEdit(document, missingForBatch);
      if (batchEdit) {
        const action = new vscode.CodeAction("Import all missing symbols in file", vscode.CodeActionKind.QuickFix);
        action.diagnostics = [...context.diagnostics];
        const edit = new vscode.WorkspaceEdit();
        edit.set(document.uri, [batchEdit]);
        action.edit = edit;
        actions.push(action);
      }
    }

    return actions;
  }
}

// ─── Formatter ───────────────────────────────────────────────────────────────

class JectFormattingProvider implements vscode.DocumentFormattingEditProvider {
  provideDocumentFormattingEdits(document: vscode.TextDocument): vscode.TextEdit[] {
    const indentSize = vscode.workspace.getConfiguration("ject").get<number>("format.indentSize", 4);
    const formatted = formatJect(document.getText(), indentSize);
    const fullRange = new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length));
    return [vscode.TextEdit.replace(fullRange, formatted)];
  }
}

function formatJect(source: string, indentSize: number): string {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let indent = 0;
  const result: string[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) { result.push(""); continue; }
    if (/^(end|elseif\b|else\b|catch\b)/.test(trimmed)) { indent = Math.max(0, indent - 1); }
    result.push(`${" ".repeat(indent * indentSize)}${trimmed}`);
    if (opensBlock(trimmed)) { indent++; }
  }

  return result.join("\n");
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function opensBlock(trimmed: string): boolean {
  if (/^(end|else\b|elseif\b|catch\b)/.test(trimmed)) {
    return /^(else\b|elseif\b|catch\b)/.test(trimmed);
  }
  return /^(export\s+)?fn\b/.test(trimmed)
    || /^if\b/.test(trimmed)
    || /^while\b/.test(trimmed)
    || /^for\b/.test(trimmed)
    || /^try\b/.test(trimmed)
    || (/^struct\b/.test(trimmed) && !trimmed.includes("}"));
}

interface DocSymbolCache {
  functions: Array<{ name: string; line: number; params: string[] }>;
  variables: Array<{ name: string; line: number }>;
  structs:   Array<{ name: string; line: number }>;
}

function collectDocumentSymbols(document: vscode.TextDocument): DocSymbolCache {
  const result: DocSymbolCache = { functions: [], variables: [], structs: [] };
  for (let line = 0; line < document.lineCount; line++) {
    const trimmed = document.lineAt(line).text.trim();
    const fnMatch     = trimmed.match(/^(?:export\s+)?fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)/);
    const letMatch    = trimmed.match(/^let\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/);
    const structMatch = trimmed.match(/^struct\s+([A-Za-z_][A-Za-z0-9_]*)/);
    if (fnMatch) {
      const params = fnMatch[2].split(",").map(p => p.trim().split("=")[0].trim()).filter(Boolean);
      result.functions.push({ name: fnMatch[1], line, params });
    }
    if (letMatch)    { result.variables.push({ name: letMatch[1], line }); }
    if (structMatch) { result.structs.push({ name: structMatch[1], line }); }
  }
  return result;
}

/** Resolve `import "X" as alias` → returns the module name for the given alias. */
function resolveAlias(document: vscode.TextDocument, alias: string): string | undefined {
  for (let line = 0; line < document.lineCount; line++) {
    const trimmed = document.lineAt(line).text.trim();
    const m = trimmed.match(/^import\s+"([^"]+)"\s+as\s+(\w+)/);
    if (m && m[2] === alias) { return path.basename(m[1]); }
  }
  return undefined;
}

function getResolvedModuleMembers(document?: vscode.TextDocument): Record<string, string[]> {
  const root = (document && findProjectRoot(document.uri.fsPath)) ?? workspaceRoot();
  if (!root) { return moduleMembers; }
  if (moduleMembersCache && moduleMembersCacheRoot === root) {
    return moduleMembersCache;
  }
  moduleMembersCache = buildModuleMembersFromStdlib(root);
  for (const dependency of readDependencies(root)) {
    moduleMembersCache[dependency.name] = dependency.exports;
  }
  moduleMembersCacheRoot = root;
  return moduleMembersCache;
}

function buildModuleMembersFromStdlib(root: string): Record<string, string[]> {
  const merged: Record<string, Set<string>> = {};
  for (const [mod, members] of Object.entries(moduleMembers)) {
    merged[mod] = new Set(members);
  }

  const stdlibDir = path.join(root, "stdlib");
  if (!fs.existsSync(stdlibDir)) {
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(merged)) { out[k] = [...v].sort(); }
    return out;
  }

  for (const entry of fs.readdirSync(stdlibDir)) {
    if (!entry.endsWith(".ject")) { continue; }
    const moduleName = path.basename(entry, ".ject");
    const source = fs.readFileSync(path.join(stdlibDir, entry), "utf8");
    const bucket = merged[moduleName] ?? new Set<string>();
    const lines = source.replace(/\r\n/g, "\n").split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      const fnMatch = trimmed.match(/^export\s+fn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      const valueMatch = trimmed.match(/^export\s+([A-Za-z_][A-Za-z0-9_]*)\s*=/);
      if (fnMatch) { bucket.add(fnMatch[1]); }
      if (valueMatch) { bucket.add(valueMatch[1]); }
    }
    merged[moduleName] = bucket;
  }

  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(merged)) {
    out[k] = [...v].sort();
  }
  return out;
}

function buildAutoImportEdit(document: vscode.TextDocument, moduleName: string, symbol: string): vscode.TextEdit | undefined {
  const lines = document.getText().replace(/\r\n/g, "\n").split("\n");
  const selective = new RegExp(`^\\s*import\\s*\\{([^}]*)\\}\\s*from\\s*\"${escapeRegExp(moduleName)}\"\\s*$`);
  const aliasOrFull = new RegExp(`^\\s*import\\s+\"${escapeRegExp(moduleName)}\"(?:\\s+as\\s+\\w+)?\\s*$`);

  let firstImport = -1;
  let lastImport = -1;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("import ")) {
      if (firstImport === -1) { firstImport = i; }
      lastImport = i;
    }
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("import ")) { continue; }
    if (firstImport !== -1 && lastImport !== -1 && i > lastImport) { break; }
  }

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const m = trimmed.match(selective);
    if (m) {
      const names = m[1].split(",").map(s => s.trim()).filter(Boolean);
      if (names.includes(symbol)) { return undefined; }
      const updated = [...new Set([...names, symbol])].sort().join(", ");
      return vscode.TextEdit.replace(new vscode.Range(i, 0, i, lines[i].length), `import {${updated}} from "${moduleName}"`);
    }
    if (aliasOrFull.test(trimmed)) { return undefined; }
  }

  const insertLine = (lastImport >= 0) ? lastImport + 1 : 0;
  const newline = lines.length > 0 ? "\n" : "";
  return vscode.TextEdit.insert(new vscode.Position(insertLine, 0), `import {${symbol}} from "${moduleName}"${newline}`);
}

function buildBatchAutoImportEdit(document: vscode.TextDocument, symbolsToModules: Map<string, string>): vscode.TextEdit | undefined {
  const lines = document.getText().replace(/\r\n/g, "\n").split("\n");
  const selectiveRegex = /^\s*import\s*\{([^}]*)\}\s*from\s*"([^"]+)"\s*$/;
  const aliasRegex = /^\s*import\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/;
  const fullRegex = /^\s*import\s+"([^"]+)"\s*$/;

  const selective = new Map<string, Set<string>>();
  const fullOrAlias = new Set<string>();
  const importLines: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed.startsWith("import ")) { continue; }
    importLines.push(i);
    const s = trimmed.match(selectiveRegex);
    if (s) {
      const moduleName = s[2];
      const existing = selective.get(moduleName) ?? new Set<string>();
      for (const n of s[1].split(",").map(x => x.trim()).filter(Boolean)) {
        existing.add(n);
      }
      selective.set(moduleName, existing);
      continue;
    }
    const a = trimmed.match(aliasRegex);
    if (a) {
      fullOrAlias.add(a[1]);
      continue;
    }
    const f = trimmed.match(fullRegex);
    if (f) {
      fullOrAlias.add(f[1]);
    }
  }

  let changed = false;
  for (const [symbol, moduleName] of symbolsToModules) {
    if (fullOrAlias.has(moduleName)) { continue; }
    const set = selective.get(moduleName) ?? new Set<string>();
    const before = set.size;
    set.add(symbol);
    if (set.size !== before) { changed = true; }
    selective.set(moduleName, set);
  }
  if (!changed) { return undefined; }

  const selectiveLines = [...selective.entries()]
    .map(([moduleName, names]) => `import {${[...names].sort().join(", ")}} from "${moduleName}"`)
    .sort((a, b) => a.localeCompare(b));
  const fullAliasLines = [...importLines]
    .map(i => lines[i].trim())
    .filter(t => !selectiveRegex.test(t))
    .sort((a, b) => a.localeCompare(b));

  const mergedImports = [...fullAliasLines, ...selectiveLines].sort((a, b) => a.localeCompare(b));
  const replacement = mergedImports.join("\n");

  if (importLines.length === 0) {
    const newline = lines.length > 0 ? "\n" : "";
    return vscode.TextEdit.insert(new vscode.Position(0, 0), `${replacement}${newline}`);
  }

  const first = Math.min(...importLines);
  const last = Math.max(...importLines);
  return vscode.TextEdit.replace(new vscode.Range(first, 0, last, lines[last].length), replacement);
}

function extractUndefinedSymbol(message: string): string | undefined {
  const m = message.match(/(?:undefined variable|undeclared variable)\s+`([A-Za-z_][A-Za-z0-9_]*)`/i);
  return m?.[1];
}

function findModuleForSymbol(symbol: string, membersByModule: Record<string, string[]>): string | undefined {
  for (const [moduleName, members] of Object.entries(membersByModule)) {
    if (members.includes(symbol)) {
      return moduleName;
    }
  }
  return undefined;
}

function isAlreadyKnownSymbol(document: vscode.TextDocument, symbol: string): boolean {
  if (builtinSignatures.has(symbol)) { return true; }
  if (keywords.includes(symbol)) { return true; }
  const syms = collectDocumentSymbols(document);
  if (syms.functions.some(f => f.name === symbol)) { return true; }
  if (syms.variables.some(v => v.name === symbol)) { return true; }
  if (syms.structs.some(s => s.name === symbol)) { return true; }
  return false;
}

async function organizeImportsDocument(document: vscode.TextDocument): Promise<void> {
  const src = document.getText().replace(/\r\n/g, "\n");
  const lines = src.split("\n");
  const importRegex = /^\s*import\s+.+$/;
  const selectiveRegex = /^\s*import\s*\{([^}]*)\}\s*from\s*"([^"]+)"\s*$/;
  const aliasRegex = /^\s*import\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/;
  const fullRegex = /^\s*import\s+"([^"]+)"\s*$/;

  const importLines: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (importRegex.test(lines[i].trim())) { importLines.push(i); }
  }
  if (importLines.length === 0) { return; }

  const usedText = lines
    .map((line, idx) => (importLines.includes(idx) ? "" : line))
    .join("\n");
  const usedWord = (name: string): boolean => new RegExp(`\\b${escapeRegExp(name)}\\b`).test(usedText);

  const normalized: string[] = [];
  for (const idx of importLines) {
    const trimmed = lines[idx].trim();
    const selective = trimmed.match(selectiveRegex);
    if (selective) {
      const module = selective[2];
      const kept = selective[1].split(",").map(s => s.trim()).filter(Boolean).filter(usedWord);
      if (kept.length > 0) {
        normalized.push(`import {${[...new Set(kept)].sort().join(", ")}} from "${module}"`);
      }
      continue;
    }
    const alias = trimmed.match(aliasRegex);
    if (alias) {
      const aliasName = alias[2];
      if (usedWord(aliasName)) {
        normalized.push(`import "${alias[1]}" as ${aliasName}`);
      }
      continue;
    }
    const full = trimmed.match(fullRegex);
    if (full) {
      normalized.push(`import "${full[1]}"`);
      continue;
    }
  }

  const deduped = [...new Set(normalized)].sort((a, b) => a.localeCompare(b));
  const first = Math.min(...importLines);
  const last = Math.max(...importLines);
  const hasCodeAfter = lines.slice(last + 1).some(l => l.trim().length > 0);
  const replacement = deduped.length > 0
    ? `${deduped.join("\n")}${hasCodeAfter ? "\n" : ""}`
    : "";
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(first, 0, last, lines[last].length), replacement);
  await vscode.workspace.applyEdit(edit);
}

function parseDiagnostics(output: string, document: vscode.TextDocument): vscode.Diagnostic[] {
  const diagnostics: vscode.Diagnostic[] = [];
  const plain = output.replace(/\x1b\[[0-9;]*m/g, "");
  const starts = [...plain.matchAll(/^(error|warning)(?:\[([EW]\d{4})\])?:\s*(.+)$/gmi)];
  for (let index = 0; index < starts.length; index++) {
    const match = starts[index];
    // Summary lines have no stable code and no source location; do not duplicate
    // the actual diagnostics at line one.
    const chunkEnd = starts[index + 1]?.index ?? plain.length;
    const chunk = plain.slice(match.index!, chunkEnd);
    const lineMatch = chunk.match(/^\s*-->\s+(.+):(\d+):(\d+)\s*$/m)
      ?? chunk.match(/line\s+(\d+)(?:,\s*column\s+(\d+))?/i);
    if (!match[2] && !lineMatch) { continue; }
    const rustStyleLocation = Boolean(lineMatch?.[3]);
    const lineNumber = rustStyleLocation ? lineMatch?.[2] : lineMatch?.[1];
    const columnNumber = rustStyleLocation ? lineMatch?.[3] : lineMatch?.[2];
    const line = Math.min(document.lineCount - 1, Math.max(0, Number(lineNumber ?? 1) - 1));
    const column = Math.max(0, Number(columnNumber ?? 1) - 1);
    const sourceLine = document.lineAt(line);
    const caret = chunk.match(/^\s*\|\s+(\s*)(\^+)\s*/m);
    const startColumn = Math.min(column || caret?.[1].length || 0, sourceLine.range.end.character);
    const length = Math.max(1, caret?.[2].length ?? 1);
    const diagRange = new vscode.Range(line, startColumn, line, Math.min(sourceLine.range.end.character, startColumn + length));
    const notes = [...chunk.matchAll(/^\s*=\s*(?:help|note):\s*(.+)$/gm)].map(note => note[1]);
    const message = notes.length > 0 ? `${match[3]}\n${notes.join("\n")}` : match[3];
    const severity = match[1].toLowerCase() === "warning" ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error;
    const diag = new vscode.Diagnostic(diagRange, message, severity);
    diag.source = "ject";
    diag.code = match[2];
    diagnostics.push(diag);
  }
  return diagnostics;
}

async function getTargetDocument(uri?: vscode.Uri): Promise<vscode.TextDocument | undefined> {
  if (uri) {
    const doc = await vscode.workspace.openTextDocument(uri);
    if (doc.languageId === "ject" || [".ject", ".jt"].includes(path.extname(doc.uri.fsPath))) { return doc; }
  }
  const editor = vscode.window.activeTextEditor;
  if (editor?.document.languageId === "ject") { return editor.document; }
  vscode.window.showWarningMessage("Open a Ject file first.");
  return undefined;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function snippetCompletions(): vscode.CompletionItem[] {
  const defs: Array<[string, string, string]> = [
    ["fn block",        "fn ${1:name}(${2:params})\n    $0\nend",                              "Function definition"],
    ["fn with return",  "fn ${1:name}(${2:params})\n    return $0\nend",                       "Function with return"],
    ["if block",        "if ${1:condition}\n    $0\nend",                                      "If block"],
    ["if/else",         "if ${1:condition}\n    ${2}\nelse\n    $0\nend",                       "If/else block"],
    ["if/elseif/else",  "if ${1:cond1}\n    ${2}\nelseif ${3:cond2}\n    ${4}\nelse\n    $0\nend", "Full if chain"],
    ["for loop",        "for ${1:item} in ${2:items} do\n    $0\nend",                         "For loop"],
    ["for range",       "for ${1:i} in ${2:0}..${3:10} do\n    $0\nend",                      "For range loop"],
    ["while loop",      "while ${1:condition} do\n    $0\nend",                                "While loop"],
    ["try/catch",       "try\n    ${1}\ncatch ${2:err}\n    $0\nend",                          "Try/catch"],
    ["struct def",      "struct ${1:Name} {\n    ${2:field}\n}",                               "Struct definition"],
    ["struct new",      "let ${1:name} = new ${2:Type} { ${3:field}: $0 }",                   "Struct instantiation"],
    ["import as",       "import \"${1:module}\" as ${2:alias}",                                "Import with alias"],
    ["import from",     "import {${1:items}} from \"${2:module}\"",                            "Selective import"],
    ["export fn",       "export fn ${1:name}(${2:params})\n    $0\nend",                       "Export function"],
    ["unique array",    "{|${1:items}|}",                                                       "Unique array literal"],
    ["named slice",     "${1:arr}[from:${2:0} to:${3:end}]",                                  "Named slice"],
    ["map lambda",      "map(${1:arr}, lambda(${2:x}) -> $0)",                                    "Map with lambda"],
    ["filter lambda",   "filter(${1:arr}, lambda(${2:x}) -> $0)",                                 "Filter with lambda"],
    ["reduce lambda",   "reduce(${1:arr}, lambda(${2:acc}, ${3:x}) -> $0, ${4:0})",               "Reduce with lambda"],
    ["string interp",   "\"${1:text} \\${${2:expr}}\"",                                        "String interpolation"],
    ["file read",       "let ${1:content} = read_file(\"${2:path}\")",                        "Read file"],
    ["file write",      "write_file(\"${1:path}\", ${2:content})",                             "Write file"],
    ["json parse",      "let ${1:data} = parse_json(${2:str})",                               "Parse JSON"],
    ["json write",      "write_file(\"${1:path}\", to_json(${2:value}))",                     "Write JSON"],
  ];

  return defs.map(([label, body, detail]) => {
    const item = new vscode.CompletionItem(label, vscode.CompletionItemKind.Snippet);
    item.insertText = new vscode.SnippetString(body);
    item.detail = detail;
    item.sortText = `z_${label}`;
    return item;
  });
}
