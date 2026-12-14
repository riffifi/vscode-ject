import { createHash } from "crypto";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { parse } from "smol-toml";

export interface Dependency {
  name: string;
  source: "path" | "git" | "registry";
  version?: string;
  native: boolean;
  status: "available" | "not installed" | "restricted" | "lock mismatch" | "invalid package";
  exports: string[];
  entry?: string;
  manifest?: string;
  // For a local path, the manifest's declared relative path is useful to show.
  path?: string;
}

const safeName = /^[A-Za-z0-9_-]+$/;
const semver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const gitRevision = /^[A-Fa-f0-9]{40}$/;
const MAX_TOML = 256 * 1024;
const MAX_ENTRY = 512 * 1024;

export function inside(parent: string, value: string): boolean {
  const relative = path.relative(parent, value);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export function realInside(parent: string, value: string): boolean {
  try { return inside(fs.realpathSync(parent), fs.realpathSync(value)); }
  catch { return false; }
}

export function readBoundedFile(file: string, limit: number): string | undefined {
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK ?? 0));
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) { return; }
    const buffer = Buffer.allocUnsafe(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = fs.readSync(fd, buffer, offset, buffer.length - offset, null);
      if (count === 0) { break; }
      offset += count;
    }
    return offset > limit || offset > stat.size ? undefined : buffer.toString("utf8", 0, offset);
  } catch { return; }
  finally { if (fd !== undefined) { fs.closeSync(fd); } }
}

function getTable(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return value as Record<string, unknown>;
  }
  return;
}
function readToml(filename: string): Record<string, unknown> | undefined {
  const data = readBoundedFile(filename, MAX_TOML);
  if (!data) { return; }
  try { return parse(data); } catch { return; }
}
function string(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && !value.includes("\0") ? value : undefined;
}

export function readExportNames(filename: string): string[] {
  const source = readBoundedFile(filename, MAX_ENTRY);
  if (!source) { return []; }
  const names = new Set<string>();
  for (const line of source.split(/\r?\n/)) {
    const symbol = /^\s*export\s+(?:fn\s+|const\s+|let\s+)?([\p{L}_][\p{L}\p{N}_]*)\s*(?:\(|=)/u.exec(line)?.[1];
    if (symbol) { names.add(symbol); }
  }
  return [...names].sort();
}

export function indexDependencies(root: string, options: { cache?: string; scope?: string } = {}): Dependency[] {
  const manifestPath = path.join(root, "Ject.toml");
  if (options.scope && !realInside(options.scope, manifestPath)) { return []; }
  const manifest = readToml(manifestPath);
  const dependencyTable = getTable(manifest?.dependencies);
  if (!dependencyTable) { return []; }
  const lockPath = path.join(root, "Ject.lock");
  const lock = !options.scope || realInside(options.scope, lockPath) ? readToml(lockPath) : undefined;
  const declarations = Array.isArray(lock?.package) ? lock.package : [];
  const locked = new Map<string, Record<string, unknown>>();
  for (const item of declarations.slice(0, 1000)) {
    const record = getTable(item);
    const name = string(record?.name);
    if (record && name && string(record.source) !== "root") { locked.set(name, record); }
  }
  const cache = path.resolve(root, options.cache ?? process.env.JECT_HOME ?? path.join(os.homedir(), ".ject"));
  const out: Dependency[] = [];
  for (const [name, raw] of Object.entries(dependencyTable).slice(0, 128)) {
    if (!safeName.test(name)) { continue; }
    const spec = getTable(raw);
    const local = string(spec?.path);
    const git = string(spec?.git);
    const version = string(spec?.version) ?? string(raw);
    if (Number(Boolean(local)) + Number(Boolean(git)) + Number(Boolean(version)) !== 1) { continue; }
    const source = local ? "path" : git ? "git" : "registry";
    const dep: Dependency = { name, source, version, path: local, status: "not installed", native: false, exports: [] };
    out.push(dep);
    let directory: string;
    if (local) {
      directory = path.resolve(root, local);
      if (options.scope && (!inside(options.scope, directory) || (fs.existsSync(directory) && !realInside(options.scope, directory)))) {
        dep.status = "restricted";
        continue;
      }
    } else {
      if (options.scope) { dep.status = "restricted"; continue; }
      const lockEntry = locked.get(name);
      const lockedSource = string(lockEntry?.source);
      if (git) {
        const revision = string(spec?.rev);
        if (!revision || !gitRevision.test(revision)) { dep.status = "invalid package"; continue; }
        if (lockEntry && lockedSource !== `git+${git}#${revision}`) { dep.status = "lock mismatch"; continue; }
        directory = path.join(cache, "git", "checkouts", createHash("sha256").update(git).digest("hex"), revision);
      } else {
        if (!version || !semver.test(version)) { dep.status = "invalid package"; continue; }
        if (lockEntry && (lockEntry.version !== version || !lockedSource?.startsWith("registry+"))) {
          dep.status = "lock mismatch";
          continue;
        }
        directory = path.join(cache, "registry", "src", name, version);
      }
      if (fs.existsSync(directory) && !realInside(cache, directory)) { dep.status = "restricted"; continue; }
    }
    const depManifest = path.join(directory, "Ject.toml");
    if (!fs.existsSync(depManifest)) { continue; }
    if (!realInside(directory, depManifest)) { dep.status = "restricted"; continue; }
    const data = readToml(depManifest);
    const pkg = getTable(data?.package);
    const entrySpec = string(pkg?.entry);
    const entry = entrySpec && path.resolve(directory, entrySpec);
    if (pkg?.name !== name || !entry || !/\.(?:ject|jt)$/.test(entry) || !realInside(directory, entry)) {
      dep.status = "invalid package";
      continue;
    }
    dep.status = "available";
    dep.version = string(pkg.version);
    dep.native = Boolean(getTable(data?.native));
    dep.entry = entry;
    dep.manifest = depManifest;
    dep.exports = readExportNames(entry);
  }
  return out.sort((left, right) => left.name.localeCompare(right.name));
}
