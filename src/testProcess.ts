import { spawn } from "child_process";
import { StringDecoder } from "string_decoder";

const MAX_LOG = 2 * 1024 * 1024;
const MAX_TAIL = 24 * 1024;

export interface TestProcessResult {
  exitCode: number | null;
  output: string;
  interrupted?: "cancelled" | "timeout";
  error?: string;
}

export function executeTestProcess(options: {
  executable: string;
  args: string[];
  cwd: string;
  signal: AbortSignal;
  timeoutMs: number;
  onOutput: (output: string) => void;
}): Promise<TestProcessResult> {
  const { executable, args, cwd, signal, timeoutMs, onOutput } = options;
  if (signal.aborted) { return Promise.resolve({ exitCode: null, output: "", interrupted: "cancelled" }); }
  return new Promise(resolve => {
    const process = spawn(executable, args, { cwd, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const output = new StringDecoder("utf8");
    const errorOutput = new StringDecoder("utf8");
    let rendered = 0;
    let tail = "";
    let interrupted: TestProcessResult["interrupted"];
    let force: ReturnType<typeof setTimeout> | undefined;
    let reap: ReturnType<typeof setTimeout> | undefined;
    let finished = false;
    let spawnError: string | undefined;
    const emit = (text: string) => {
      if (!text) { return; }
      // Terminal settings and clipboard escape sequences do not belong in test results.
      const clean = text.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
      tail = (tail + clean).slice(-MAX_TAIL);
      if (rendered < MAX_LOG) {
        const chunk = clean.slice(0, MAX_LOG - rendered);
        rendered += chunk.length;
        onOutput(chunk);
        if (rendered === MAX_LOG) { onOutput("\n[Ject test output truncated]\n"); }
      }
    };
    const stop = (why: NonNullable<TestProcessResult["interrupted"]>) => {
      if (interrupted || finished) { return; }
      interrupted = why;
      process.kill();
      force = setTimeout(() => {
        if (process.exitCode === null && process.signalCode === null) { process.kill("SIGKILL"); }
      }, 500);
      reap = setTimeout(() => {
        process.stdout.destroy();
        process.stderr.destroy();
        finish(null);
      }, 1800);
    };
    const cancel = () => stop("cancelled");
    const limit = setTimeout(() => stop("timeout"), timeoutMs);
    function finish(exitCode: number | null) {
      if (finished) { return; }
      finished = true;
      signal.removeEventListener("abort", cancel);
      clearTimeout(limit);
      clearTimeout(force);
      clearTimeout(reap);
      emit(output.end());
      emit(errorOutput.end());
      resolve({ exitCode, output: tail.trim(), interrupted, error: spawnError });
    }

    process.stdout.on("data", (chunk: Buffer) => emit(output.write(chunk)));
    process.stderr.on("data", (chunk: Buffer) => emit(errorOutput.write(chunk)));
    process.once("error", error => { spawnError = error.message; });
    process.once("close", exitCode => finish(exitCode));
    signal.addEventListener("abort", cancel, { once: true });
    if (signal.aborted) { cancel(); }
  });
}

export function failureLocation(output: string): { filename: string; line: number; column: number } | undefined {
  const match = output.match(/^\s*-->\s+(.+):(\d+):(\d+)\s*$/m);
  if (!match) { return; }
  return { filename: match[1], line: Number(match[2]) - 1, column: Number(match[3]) - 1 };
}
