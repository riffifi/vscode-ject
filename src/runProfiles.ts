import * as fs from "fs/promises";
import * as path from "path";

export interface RunProfile {
  name: string;
  mode: "file" | "project";
  file?: string;
  cwd?: string;
  args: string[];
}

function stringField(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && !/\0/.test(value);
}

export function parseRunProfiles(setting: unknown): RunProfile[] {
  if (!Array.isArray(setting) || setting.length > 40) {
    throw new Error("ject.run.profiles must be an array of up to 40 profiles.");
  }
  const names = new Set<string>();
  return setting.map((value, i) => {
    const entry = value as Partial<RunProfile> | null;
    const label = `Ject profile ${i + 1}`;
    if (!entry || !stringField(entry.name) || entry.name !== entry.name.trim() || entry.name.length > 80) {
      throw new Error(`${label} needs a non-empty name of no more than 80 characters.`);
    }
    if (names.has(entry.name)) { throw new Error(`Duplicate Ject profile name: ${entry.name}.`); }
    names.add(entry.name);
    const mode = entry.mode ?? "file";
    if (mode !== "file" && mode !== "project") { throw new Error(`${label}: use file or project mode.`); }
    if (entry.file !== undefined && (mode !== "file" || !stringField(entry.file))) {
      throw new Error(`${label}: file is only valid in file mode and needs a folder-relative filename.`);
    }
    if (entry.cwd !== undefined && !stringField(entry.cwd)) { throw new Error(`${label}: cwd needs a folder-relative path.`); }
    const args = entry.args ?? [];
    if (!Array.isArray(args) || args.length > 64 || args.some(arg => typeof arg !== "string" || arg.includes("\0") || arg.length > 4096)) {
      throw new Error(`${label}: args needs up to 64 strings (no more than 4,096 characters each).`);
    }
    return { name: entry.name, mode, file: entry.file, cwd: entry.cwd, args: [...args] };
  });
}

function isInside(root: string, value: string): boolean {
  const relative = path.relative(root, value);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export async function folderPath(root: string, relative: string, kind: "file" | "directory"): Promise<string> {
  if (path.isAbsolute(relative) || path.win32.isAbsolute(relative)) {
    throw new Error(`The profile's ${kind} must use a folder-relative path.`);
  }
  const candidate = path.resolve(root, relative);
  if (!isInside(root, candidate)) { throw new Error(`The profile's ${kind} resolves outside the workspace folder.`); }
  try {
    const [base, resolved] = await Promise.all([fs.realpath(root), fs.realpath(candidate)]);
    if (!isInside(base, resolved)) { throw new Error("outside"); }
    const stat = await fs.stat(resolved);
    if (kind === "file" ? !stat.isFile() : !stat.isDirectory()) { throw new Error("wrong kind"); }
    return candidate;
  } catch {
    throw new Error(`The profile's ${kind} does not exist inside the workspace folder: ${relative}.`);
  }
}
