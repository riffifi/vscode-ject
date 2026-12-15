import { createHash } from "crypto";
import * as fs from "fs/promises";
import { accessSync, constants, lstatSync } from "fs";
import * as path from "path";

export const managedVersions = ["1.0.3", "1.0.2", "1.0.0"] as const;
export type ManagedVersion = typeof managedVersions[number];
export const managedVersion = managedVersions[0];
const legacyVersion = "1.0.0";
export interface ManagedExecutable { version: ManagedVersion; executable: string }
export interface RuntimeAsset { filename: string; sha256: string }

const legacyAssets: Record<string, RuntimeAsset> = {
  "linux-x64": { filename: "ject-x86_64-unknown-linux-gnu", sha256: "8449c85269535df1e2f153c328ca81b31ada45b68eddbccf8bf14f255344a8bb" },
  "linux-arm64": { filename: "ject-aarch64-unknown-linux-gnu", sha256: "37eb5a0635791a27ff0e8ee0fb2fe5aff3760ded754f25595f9cc5ed3b14102d" },
  "darwin-x64": { filename: "ject-x86_64-apple-darwin", sha256: "afa894ea84eba6c853fa3beacd33b721814871310194215b62cad6bf2c82827c" },
  "darwin-arm64": { filename: "ject-aarch64-apple-darwin", sha256: "39f3dce089f824c1cc5753709ab22ddb333bc0df77b7c7494c19b7a105598f0d" },
  "win32-x64": { filename: "ject-x86_64-pc-windows-msvc.exe", sha256: "9c5ff6609fa169464f7e3d2436047638ae97db5c38912824c8679cdf165aab9f" },
};

const releases: Record<ManagedVersion, Record<string, RuntimeAsset>> = {
  "1.0.0": legacyAssets,
  "1.0.3": {
    "linux-x64": { filename: "ject-x86_64-unknown-linux-gnu", sha256: "a87a0903b723275bcd09980708f47e26f520c1f51a2267f8ae735be6f96e58c3" },
    "linux-arm64": { filename: "ject-aarch64-unknown-linux-gnu", sha256: "90ffb1bb23afd9b365b781356894648bbe8b1e68fdc92e2ac068148766a33425" },
    "darwin-x64": { filename: "ject-x86_64-apple-darwin", sha256: "3b3c95b932dcb7e4dcb0066aa596a26256a0cea156487553e7b2ea2776d52ecd" },
    "darwin-arm64": { filename: "ject-aarch64-apple-darwin", sha256: "349d857a23de0f4562fd578b9fc1b0feb6bd2b8d34b0b2e1ea3909e131a1400c" },
    "win32-x64": { filename: "ject-x86_64-pc-windows-msvc.exe", sha256: "4043222175cf6fe6d49225870558f38197067092736a3f030f0c5f189a3f5b8b" },
    "win32-arm64": { filename: "ject-aarch64-pc-windows-msvc.exe", sha256: "f5129f790226644e5a375a0e96708937352c076a68f634ffbf384ec995594217" },
  },
  "1.0.2": {
    "linux-x64": { filename: "ject-x86_64-unknown-linux-gnu", sha256: "3836bd6c3cbd454081ffe8c5876efb569ba35780beb4b7a20ba37004f2d1f62c" },
    "linux-arm64": { filename: "ject-aarch64-unknown-linux-gnu", sha256: "65d2001210ccf335e40b05d72230bd4017c2be9c119e931ceea11655a61b2ce0" },
    "darwin-x64": { filename: "ject-x86_64-apple-darwin", sha256: "01ab0b2efdbca8f450e7c5fad387285feb0608323d31b8b63aac19f1c5d10ff0" },
    "darwin-arm64": { filename: "ject-aarch64-apple-darwin", sha256: "620e87995496fe4f8dbfc0a879a389fedd60842cb5c831de6685117944755bfa" },
    "win32-x64": { filename: "ject-x86_64-pc-windows-msvc.exe", sha256: "aa925b405b5236f79e1f95b1ecfb7e9a1b49d76906533ac88334a990e4760102" },
    "win32-arm64": { filename: "ject-aarch64-pc-windows-msvc.exe", sha256: "f77cce68ef0013d10d77c688d8672944068d023e3aaa1be668ac9e41d89b2bf4" },
  },
};

export function runtimeAsset(platform = process.platform, arch = process.arch, version: ManagedVersion = managedVersion): RuntimeAsset | undefined {
  return releases[version][`${platform}-${arch}`];
}

const maxSize = 32 * 1024 * 1024;

export function managedPath(storage: string, version: ManagedVersion = managedVersion): string {
  return path.join(storage, "runtime", version, process.platform === "win32" ? "ject.exe" : "ject");
}

export function findManagedExecutable(storage: string, choice?: string): ManagedExecutable | undefined {
  // The old "managed" setting meant 1.0.0. Don't silently change that
  // workspace's runtime when another workspace installs a newer version.
  const versions: readonly ManagedVersion[] = choice === undefined ? managedVersions
    : choice === "managed" ? [legacyVersion, ...managedVersions.filter(version => version !== legacyVersion)]
    : managedVersions.filter(version => version === choice);
  for (const version of versions) {
    if (!runtimeAsset(process.platform, process.arch, version)) { continue; }
    const executable = managedPath(storage, version);
    try {
      const file = lstatSync(executable);
      if (!file.isFile() || file.size === 0 || file.size > maxSize) { continue; }
      accessSync(executable, process.platform === "win32" ? constants.F_OK : constants.X_OK);
      return { version, executable };
    } catch { /* not installed */ }
  }
  return undefined;
}

function checkHash(bytes: Buffer, asset: RuntimeAsset): void {
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256) {
    throw new Error("The downloaded Ject executable did not match the published checksum. Nothing was activated.");
  }
}

export async function installManagedRuntime(storage: string, cancellation: AbortSignal): Promise<string> {
  cancellation.throwIfAborted();
  const asset = runtimeAsset();
  if (!asset) { throw new Error("No managed Ject build is available for this extension host. Use a manually installed executable."); }
  const destination = managedPath(storage);
  try {
    const current = await fs.lstat(destination);
    if (!current.isFile() || current.size > maxSize) {
      throw new Error("The managed runtime location already contains an unexpected file.");
    }
    checkHash(await fs.readFile(destination), asset);
    return destination;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") { throw error; }
  }

  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(90_000)]);
  const url = `https://github.com/riffifi/ject/releases/download/v${managedVersion}/${asset.filename}`;
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) {
    throw new Error(`The Ject download failed (HTTP ${response.status}). You can select an existing executable instead.`);
  }
  const expectedSize = Number(response.headers.get("content-length") ?? 0);
  if (expectedSize > maxSize) { await response.body.cancel(); throw new Error("The Ject download exceeds its size limit."); }
  const reader = response.body.getReader();
  const parts: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) { break; }
      size += result.value.byteLength;
      if (size > maxSize) { throw new Error("The Ject download exceeds its size limit."); }
      parts.push(Buffer.from(result.value));
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const data = Buffer.concat(parts, size);
  checkHash(data, asset);
  signal.throwIfAborted();

  const parent = path.dirname(destination);
  await fs.mkdir(parent, { recursive: true, mode: 0o700 });
  const dir = await fs.mkdtemp(path.join(parent, ".download-"));
  const file = path.join(dir, path.basename(destination));
  try {
    await fs.writeFile(file, data, { mode: 0o700, flag: "wx" });
    signal.throwIfAborted();
    await fs.rename(file, destination);
    return destination;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
