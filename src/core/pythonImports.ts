import { ImportRef } from "./types";

/**
 * Extract imported top-level module names from Python source.
 *
 * The extension host is Node, so we cannot use CPython's `ast` module
 * without shelling out per file. Instead this is a careful tokenizer in
 * the spirit of Python's own `tokenize`: comments and string literals
 * (including triple-quoted docstrings and r/b/f/u-prefixed strings) become
 * single inert tokens, so `import fake` written inside a comment, string,
 * or docstring is never reported. Import statements are then recognised
 * on the token stream, which also handles parenthesised multi-line
 * `from x import (...)`, semicolons, and aliases.
 *
 * Also recognised: `__import__("pkg")` and `importlib.import_module("pkg")`
 * with a plain string argument. Non-literal arguments are not reported
 * (documented limitation).
 */

type TokenType = "name" | "string" | "op" | "newline";

interface Token {
  type: TokenType;
  value: string;
  start: number;
  end: number;
}

const STRING_PREFIX = /^[rbfuRBFU]{0,2}(?=['"])/;

function tokenizePython(source: string): Token[] {
  const tokens: Token[] = [];
  const n = source.length;
  let i = 0;

  while (i < n) {
    const ch = source[i];

    if (ch === "\n") {
      tokens.push({ type: "newline", value: "\n", start: i, end: i + 1 });
      i++;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\f") {
      i++;
      continue;
    }
    if (ch === "#") {
      while (i < n && source[i] !== "\n") {
        i++;
      }
      continue;
    }
    if (ch === "\\" && source[i + 1] === "\n") {
      i += 2; // explicit line joining
      continue;
    }

    // String literal, with optional prefix (r, b, f, u, rb, fr, ...).
    const prefixMatch = STRING_PREFIX.exec(source.slice(i, i + 3));
    if (ch === '"' || ch === "'" || prefixMatch) {
      const start = i;
      let prefix = "";
      if (prefixMatch && ch !== '"' && ch !== "'") {
        prefix = prefixMatch[0].toLowerCase();
        i += prefixMatch[0].length;
      }
      const quote = source[i];
      const triple = source.startsWith(quote.repeat(3), i);
      const raw = prefix.includes("r");
      i += triple ? 3 : 1;
      let value = "";
      while (i < n) {
        if (!raw && source[i] === "\\") {
          if (i + 1 < n && source[i + 1] !== "\n") {
            value += source[i + 1];
          }
          i += 2;
          continue;
        }
        if (triple) {
          if (source.startsWith(quote.repeat(3), i)) {
            i += 3;
            break;
          }
        } else {
          if (source[i] === quote) {
            i++;
            break;
          }
          if (source[i] === "\n") {
            break; // unterminated string; resume at the newline
          }
        }
        value += source[i];
        i++;
      }
      tokens.push({
        type: "string",
        // f-strings / bytes are not plain module names.
        value: prefix.includes("f") || prefix.includes("b") ? "" : value,
        start,
        end: i,
      });
      continue;
    }

    if (/[A-Za-z_]/.test(ch) || ch.charCodeAt(0) >= 0x80) {
      const start = i;
      i++;
      while (
        i < n &&
        (/[A-Za-z0-9_]/.test(source[i]) || source[i].charCodeAt(0) >= 0x80)
      ) {
        i++;
      }
      tokens.push({
        type: "name",
        value: source.slice(start, i),
        start,
        end: i,
      });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      const start = i;
      i++;
      while (i < n && /[0-9A-Za-z_.]/.test(source[i])) {
        i++;
      }
      tokens.push({ type: "op", value: source.slice(start, i), start, end: i });
      continue;
    }

    // Operators / punctuation (multi-char where it matters for parsing).
    const three = source.slice(i, i + 3);
    const two = source.slice(i, i + 2);
    if (["**=", "//=", "<<=", ">>=", "..."].includes(three)) {
      tokens.push({ type: "op", value: three, start: i, end: i + 3 });
      i += 3;
    } else if (
      [
        "**",
        "//",
        "<<",
        ">>",
        "<=",
        ">=",
        "==",
        "!=",
        "+=",
        "-=",
        "*=",
        "/=",
        "%=",
        ":=",
        "->",
      ].includes(two)
    ) {
      tokens.push({ type: "op", value: two, start: i, end: i + 2 });
      i += 2;
    } else {
      tokens.push({ type: "op", value: ch, start: i, end: i + 1 });
      i++;
    }
  }

  return tokens;
}

function isName(token: Token | undefined, value?: string): boolean {
  return (
    token !== undefined &&
    token.type === "name" &&
    (value === undefined || token.value === value)
  );
}

function isOp(token: Token | undefined, value: string): boolean {
  return token !== undefined && token.type === "op" && token.value === value;
}

/**
 * Read a dotted name starting at `idx` ("a.b.c"). Returns the top-level
 * segment token and the index just past the dotted name.
 */
function readDottedName(
  tokens: Token[],
  idx: number
): { top: Token; next: number } | undefined {
  if (!isName(tokens[idx])) {
    return undefined;
  }
  const top = tokens[idx];
  let j = idx + 1;
  while (isOp(tokens[j], ".") && isName(tokens[j + 1])) {
    j += 2;
  }
  return { top, next: j };
}

export function extractPythonImports(source: string): ImportRef[] {
  const tokens = tokenizePython(source);
  const refs: ImportRef[] = [];

  const push = (name: string, kind: ImportRef["kind"], token: Token): void => {
    refs.push({
      specifier: name,
      kind,
      typeOnly: false,
      start: token.start,
      end: token.end,
    });
  };

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx];
    if (token.type !== "name") {
      continue;
    }
    const prev = tokens[idx - 1];
    const afterDot = isOp(prev, ".");

    // __import__("pkg") / importlib.import_module("pkg")
    if (
      (token.value === "__import__" && !afterDot) ||
      (token.value === "import_module" && afterDot)
    ) {
      if (isOp(tokens[idx + 1], "(") && tokens[idx + 2]?.type === "string") {
        const arg = tokens[idx + 2];
        const top = arg.value.split(".")[0].trim();
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(top)) {
          push(top, "python-dynamic-import", arg);
        }
      }
      continue;
    }

    if (afterDot) {
      continue; // attribute access, not a statement keyword
    }

    if (token.value === "import") {
      // import a.b as c, d.e, f
      let j = idx + 1;
      while (j < tokens.length) {
        const dotted = readDottedName(tokens, j);
        if (!dotted) {
          break;
        }
        push(dotted.top.value, "python-import", dotted.top);
        j = dotted.next;
        if (isName(tokens[j], "as")) {
          j += 2; // skip alias name
        }
        if (isOp(tokens[j], ",")) {
          j++;
          continue;
        }
        break;
      }
      idx = j - 1;
      continue;
    }

    if (token.value === "from") {
      // from . import x / from ..pkg import y  -> relative, always local
      // from a.b import (c, d)                  -> module a
      let j = idx + 1;
      if (isOp(tokens[j], ".") || isOp(tokens[j], "...")) {
        // Relative import: skip to its `import` keyword so the imported
        // names are not mistaken for a plain `import` statement.
        while (j < tokens.length && !isName(tokens[j], "import")) {
          j++;
        }
        idx = j;
        continue;
      }
      const dotted = readDottedName(tokens, j);
      if (dotted && isName(tokens[dotted.next], "import")) {
        push(dotted.top.value, "python-from-import", dotted.top);
        idx = dotted.next;
      }
    }
  }

  return refs;
}
