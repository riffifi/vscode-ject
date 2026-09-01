# Ject for Visual Studio Code

First-class editing and project support for Ject 0.9.

## Language intelligence

- Rust-style errors and warnings with precise source ranges, error codes, notes, and help
- Completions for keywords, built-ins, standard modules, local symbols, and package exports
- Hover documentation, signature help, go to definition, references, rename, and symbols
- Import quick fixes, organize imports, and clickable local or package import paths
- Formatting, folding, snippets, syntax highlighting, and matching bracket support
- Automatic matching `end` insertion for functions, conditions, loops, matches, and `try`
- Safe checking while typing and on save; checking never executes the program
- Persistent compiler-backed language server with automatic CLI fallback
- Compiler-backed workspace symbols, definitions, references, rename, hover, and completion

## Projects and dependencies

The **Ject Dependencies** view appears in Explorer when a folder is open. It reads the nearest `Ject.toml`, shows source and native dependencies, and makes their exported names available to completion.

Use the view toolbar or Command Palette to:

- **Ject: Add Local Dependency** — select a package and run `ject add ... --path ...`
- **Ject: Install Dependencies** — run `ject install` in the current package
- **Ject: Refresh Dependencies** — reload `Ject.toml`, `Ject.lock`, and package exports

Click a dependency to open its manifest. The view refreshes automatically when manifests, lockfiles, or the active editor change.

## Running and testing

- Run the current file or selection from the editor
- Start the Ject REPL from the Command Palette
- Discover every `.ject`/`.jt` file under `tests/`, plus `test_*` and `*_test` files
- Run individual tests or the whole suite from VS Code's Testing view

## Setup

Install Ject and confirm that it is on your `PATH`:

```bash
ject --version
```

If necessary, set **Ject: Executable Path** to an absolute executable path. When working in the Ject repository, the extension can automatically prefer `target/debug/ject` or `target/release/ject`.

Automatic `end`, checking, formatting on save, import organization, and executable selection are configurable under **Settings → Ject**.

## Extension development

```bash
npm install
npm run compile
npm run package
```

The package command produces an installable `.vsix` file in the extension directory.
