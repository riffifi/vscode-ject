# Changelog

## Unreleased

- Offer a checksum-pinned managed Ject 1.0.2 runtime, including native Windows ARM64. Existing managed workspaces keep their runtime until an explicit upgrade succeeds, and the interpreter picker shows the selected version.

## 0.14.1

- Preserve code, comments, and line endings when adding missing imports, even if the file has imports between executable statements.
- Organize Imports sorts names in supported header imports without deleting or reordering module statements, preserving module initialization.

## 0.14.0

- Format leading indentation without changing multiline string contents, CRLF, trailing whitespace, or expression continuation alignment.
- Respect editor tabs and indentation width, and do not invent a function block for expression-bodied functions.

## 0.13.0

- Navigate to installed Git, registry and path dependency sources from imports and the Explorer view. Recognize missing dependencies and lock mismatches rather than treating remote URLs as paths.
- Include functions and declared variables in dependency exports, and keep external dependency paths out of Restricted Mode.

## 0.12.0

- Send an editor selection or the current line to the persistent Ject REPL. Shift+Enter evaluates only when Ject text is selected.
- Keep REPL sessions separate by working directory and interpreter, and reject raw terminal control characters in submitted text.

## 0.11.0

- Create an application or library with the official Ject template directly from the Command Palette, without overwriting an existing folder.
- Optionally open the generated project in a new window. Dependencies are not installed and code is not executed during creation.

## 0.10.0

- Check an entire package without executing it, show diagnostics in Problems, and keep the live compiler log in the Ject Project Check output channel.
- Open the nearest package manifest from the Command Palette.

## 0.9.0

- Organize tests by project in VS Code's Testing view and run each test from its package.
- Stream stdout and stderr as tests run. Cancellation stops the current test and skips queued tests. A hung test has a timeout.
- Navigate to assertion failures with a source range reported by Ject in the test file.

## 0.8.0

- Run a named file or project profile with structured arguments and a workspace-relative working directory.
- Rerun the previously chosen profile without shifting the editor to another file.
- Clean up the Command Palette so Ject command titles show the category once.

## 0.7.0

- Select an interpreter without editing workspace files. Choose automatic discovery, PATH, or an executable you already installed.
- Install an official, checksum-verified Ject 1.0.0 runtime from the Command Palette. Downloads are explicit, cancellable, and stored outside the project.
- Run, REPL, package commands, and compiler services share the selected interpreter in the VS Code window.

## 0.6.2

- Restart the language server from the Command Palette without reloading VS Code. Trust and executable-setting changes reconnect it automatically.
- Correct Ject 1.0.0 diagnostic columns after emoji and other characters represented by UTF-16 surrogate pairs.
- Fall back to the extension's local language providers when the compiler is disconnected, without duplicate providers after reconnecting.

## 0.6.1

- Enter inserts a missing closer at the right nesting level, preserves CRLF and existing blocks, and supplies the required `catch` for `try`.
- Tests drive genuine Enter edits in VS Code, as well as running and stopping programs.

## 0.6.0

- Run a file, selection, or project in a VS Code task terminal with live output and stdin. The terminal keeps its output after the program exits.
- Stop the active Ject run from the editor or Command Palette.
- Open a real Ject REPL per working directory; reopen an existing session without restarting it.
- Run saved files from their own project directory in multi-root workspaces.
- Use explicitly trusted executable settings. Runtime execution, test runs, package commands, and compiler services are disabled in Restricted Mode.
