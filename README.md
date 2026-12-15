# Ject for Visual Studio Code

Editing and project tools for Ject 1.0 in desktop VS Code.

## Language intelligence

- Rust-style errors and warnings with precise source ranges, error codes, notes, and help
- Completions for keywords, built-ins, standard modules, local symbols, and package exports
- Hover documentation, signature help, go to definition, references, rename, and symbols
- Import quick fixes, organize imports, and clickable local or package import paths
  Organize Imports sorts names inside simple imports at the top of a file. It does not move or remove import statements, which can run module initialization code.
- Formatting respects tabs, spaces and original line endings, and does not rewrite multiline literal content. Also includes folding, snippets, syntax highlighting, and matching bracket support.
- Automatic matching `end` insertion for block headers, including a complete `try` / `catch` scaffold. Enter follows the editor’s tab, space, and line-ending settings and leaves existing bodies alone.
- Safe checking while typing and on save; checking never executes the program
- Persistent compiler-backed language server with automatic CLI fallback
- **Ject: Restart Language Server** reconnects without closing editors. Changes to Ject's executable or language-server settings also reconnect the compiler.
- Compiler-backed workspace symbols, definitions, references, rename, hover, and completion

## Projects and dependencies

Use **Ject: New Project** to create an application or library from the official Ject template. Pick a parent folder and a new name. The extension does not replace existing folders, install dependencies, or run the new project. Opening it in a new window is optional.

Use **Ject: Open Package Manifest** to jump to the applicable Ject.toml. **Ject: Check Project** checks the package on disk without running it, streams the compiler log, and puts source diagnostics in Problems. Live diagnostics still cover unsaved buffers.

The **Ject Dependencies** view appears in Explorer when a folder is open. It reads the nearest `Ject.toml` and `Ject.lock`, distinguishes local, Git and registry dependencies, and shows whether the configured version is available. Click an installed dependency or import link to open its actual source. The view does not fetch missing packages or execute code.

Use the view toolbar or Command Palette to:

- **Ject: Add Local Dependency** — select a package and run `ject add ... --path ...`
- **Ject: Install Dependencies** — run `ject install` in the current package
- **Ject: Refresh Dependencies** — reload `Ject.toml`, `Ject.lock`, and package exports

The view refreshes automatically when manifests, lockfiles, or the active editor change. Restricted Mode leaves dependencies outside the workspace unopened.

## Running and testing

- **Run Current File** saves the active Ject file and runs it from the closest package root, or its containing folder for a loose script. **Run Project** invokes `ject run` from the closest package.
- Output streams to VS Code's Terminal as it happens, stays visible after exit, and accepts input. Use **Ject: Stop Running Program** to stop the active run.
- **Start REPL** opens a real interactive Ject process. Running the command again in the same project focuses that existing session rather than sending another launch command. **Evaluate Selection in REPL** (Shift+Enter with a selection) and **Evaluate Current Line in REPL** reuse that session, including its variables and functions. Use them while the REPL is at its prompt; close the terminal to reset its state.
- **Run Selection** runs a temporary standalone script and cleans it up afterward. For code that depends on file-relative imports, run the file instead.
- The Testing view groups Ject tests by project, streams their output while they run, supports cancellation, and links failures to source when Ject reports a location in the test file. Run a single file or a whole suite.
- Run, REPL and compiler features are disabled in VS Code Restricted Mode. Static editing and highlighting remain available. No program runs on open; run-on-save is opt-in.

### Run profiles

Use **Ject: Run Profile** in a workspace folder to launch a file or project with reusable arguments. **Ject: Rerun Last Profile** runs the same profile again without switching your active editor. Profiles only run when you select them; they are not used by run-on-save.

For example, in the folder’s `.vscode/settings.json`:

```json
{
  "ject.run.profiles": [
    {"name": "Preview", "mode": "file", "file": "src/main.ject", "args": ["two words", ""]},
    {"name": "Project fixture", "mode": "project", "cwd": "test-fixtures", "args": ["--verbose"]}
  ]
}
```

Omit `file` to use the current Ject file. `file` and `cwd` are relative to the selected workspace folder. Arguments are separate strings, not shell text. Avoid putting secrets in shared settings or terminal arguments.

## Setup

Download the `.vsix` from [GitHub Releases](https://github.com/riffifi/vscode-ject/releases) and choose **Extensions → … → Install from VSIX…** in VS Code (or run `code --install-extension ject-vscode-0.14.0.vsix`).

Open **Ject: Select Interpreter** in the Command Palette to use PATH, select an existing executable, or explicitly install the official Ject 1.0.3 runtime. The managed installer verifies SHA-256 before selecting the executable and stores it in VS Code's extension storage. It never writes to the project. No download happens on startup. A workspace already using the managed Ject 1.0.0 keeps that version until you explicitly upgrade it. The interpreter picker shows installed Ject versions and marks the selected managed version.

For a system install, confirm that Ject is on your `PATH`:

```bash
ject --version
```

If necessary, set **Ject: Executable Path** to an absolute executable path. To use a binary built in a trusted workspace instead, opt in to **Ject: Workspace Executable**.

Automatic `end`, checking, formatting on save, import organization, and executable selection are configurable under **Settings → Ject**.

## Extension development

```bash
npm ci
npm run compile
npm run package
```

The package command produces an installable `.vsix` file in the extension directory.
