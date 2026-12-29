/**
 * Minimal JSONC parser for tsconfig/jsconfig files: standard JSON plus
 * `//` and block comments and trailing commas. Returns undefined on any
 * parse failure instead of throwing, so a broken config never crashes a scan.
 */
export function parseJsonc(text: string): unknown {
  try {
    return JSON.parse(stripJsonc(text)) as unknown;
  } catch {
    return undefined;
  }
}

function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  let inString = false;

  while (i < n) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\" && i + 1 < n) {
        out += text[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i++;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      i++;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      i += 2;
      while (i < n && !(text[i] === "*" && text[i + 1] === "/")) {
        i++;
      }
      i += 2;
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }

  // Remove trailing commas before } or ] (outside strings this is now safe
  // enough: a ",}" sequence inside a string literal would be rare in a
  // tsconfig and the worst case is a failed parse -> config ignored).
  return out.replace(/,(\s*[}\]])/g, "$1");
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
