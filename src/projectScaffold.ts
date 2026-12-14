import * as fs from "fs/promises";
import * as path from "path";
import { executeTestProcess } from "./testProcess";

export type ProjectTemplate = "application" | "library";

export function invalidProjectName(name: string): string | undefined {
  if (!/^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/.test(name)) {
    return "Use 1–64 letters, digits, underscores, or hyphens; do not begin with a hyphen.";
  }
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) {
    return "Choose a name that is not reserved on Windows.";
  }
  return undefined;
}

export async function createScaffold(options: {
  executable: string;
  parent: string;
  name: string;
  template: ProjectTemplate;
  cancellation: AbortSignal;
  onOutput: (output: string) => void;
}): Promise<string | undefined> {
  const { executable, parent, name, template, cancellation, onOutput } = options;
  const invalid = invalidProjectName(name);
  if (invalid) { throw new Error(invalid); }
  if (!path.isAbsolute(parent) || !(await fs.stat(parent)).isDirectory()) {
    throw new Error("Choose an existing parent directory.");
  }
  const cwd = await fs.realpath(parent);
  const target = path.join(cwd, name);
  try {
    await fs.lstat(target);
    throw new Error(`The folder "${name}" already exists. Nothing was overwritten.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") { throw error; }
  }
  const args = ["new", name, ...(template === "library" ? ["--lib"] : [])];
  const result = await executeTestProcess({ executable, args, cwd, signal: cancellation, timeoutMs: 30_000, onOutput });
  if (result.interrupted === "cancelled") { return; }
  if (result.exitCode !== 0 || result.error || result.interrupted) {
    const details = result.output || result.error || "The Ject runtime did not finish creating the package.";
    // Keep partial files for review rather than deleting an existing folder.
    throw new Error(details.slice(0, 400));
  }
  const manifest = await fs.stat(path.join(target, "Ject.toml"));
  if (!manifest.isFile()) { throw new Error("Ject exited without writing a package manifest."); }
  return target;
}
