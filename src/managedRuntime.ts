import { createHash } from "crypto";
import * as fs from "fs/promises";
import * as path from "path";

export const managedVersion = "1.0.0";
export interface RuntimeAsset { filename: string; sha256: string }

const assets: Record<string, RuntimeAsset> = {
  "linux-x64": { filename: "ject-x86_64-unknown-linux-gnu", sha256: "8449c85269535df1e2f153c328ca81b31ada45b68eddbccf8bf14f255344a8bb" },
  "linux-arm64": { filename: "ject-aarch64-unknown-linux-gnu", sha256: "37eb5a0635791a27ff0e8ee0fb2fe5aff3760ded754f25595f9cc5ed3b14102d" },
  "darwin-x64": { filename: "ject-x86_64-apple-darwin", sha256: "afa894ea84eba6c853fa3beacd33b721814871310194215b62cad6bf2c82827c" },
  "darwin-arm64": { filename: "ject-aarch64-apple-darwin", sha256: "39f3dce089f824c1cc5753709ab22ddb333bc0df77b7c7494c19b7a105598f0d" },
  "win32-x64": { filename: "ject-x86_64-pc-windows-msvc.exe", sha256: "9c5ff6609fa169464f7e3d2436047638ae97db5c38912824c8679cdf165aab9f" },
};

export function runtimeAsset(platform = process.platform, arch = process.arch): RuntimeAsset | undefined {
  return assets[`${platform}-${arch}`];
}

const maxSize = 32 * 1024 * 1024;

export function managedPath(storage: string): string {
  return path.join(storage, "runtime", managedVersion, process.platform === "win32" ? "ject.exe" : "ject");
}

function checkHash(bytes: Buffer, asset: RuntimeAsset): void {
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256) {
    throw new Error("The downloaded Ject executable did not match the published checksum. Nothing was activated.");
  }
}

export async function installManagedRuntime(storage: string, cancellation: AbortSignal): Promise<string> {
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
