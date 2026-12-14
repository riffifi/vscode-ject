/** Prepare an explicit editor selection as terminal text, never raw keystrokes. */
export function replInput(text: string): string {
  const clean = text.replace(/\r\n?/g, "\n").trimEnd();
  if (!clean.trim()) { throw new Error("Select some Ject code first."); }
  if (Buffer.byteLength(clean, "utf8") > 64 * 1024) {
    throw new Error("This selection is too large for the REPL. Run it as a file instead.");
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(clean)) {
    throw new Error("The selection contains terminal control characters. Run the file instead.");
  }
  return clean;
}
