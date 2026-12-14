# Changelog

## 0.6.1

- Enter inserts a missing closer at the right nesting level, preserves CRLF and existing blocks, and supplies the required `catch` for `try`.
- Tests drive genuine Enter edits in VS Code, as well as running and stopping programs.

## 0.6.0

- Run a file, selection, or project in a VS Code task terminal with live output and stdin. The terminal keeps its output after the program exits.
- Stop the active Ject run from the editor or Command Palette.
- Open a real Ject REPL per working directory; reopen an existing session without restarting it.
- Run saved files from their own project directory in multi-root workspaces.
- Use explicitly trusted executable settings. Runtime execution, test runs, package commands, and compiler services are disabled in Restricted Mode.
