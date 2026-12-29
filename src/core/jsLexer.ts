/**
 * A small, dependency-free tokenizer for JavaScript / TypeScript / JSX / TSX.
 *
 * Why not the TypeScript compiler API? `typescript` is only a devDependency
 * of this extension. Promoting it to a runtime dependency would add several
 * megabytes to the VSIX for the one job we need: telling real code apart from
 * comments and string contents. This lexer does exactly that job — it emits
 * a flat token stream in which comments vanish, string/template contents are
 * single tokens, and code inside template `${ ... }` substitutions is lexed
 * as real code (so `` `${await import("pkg")}` `` is still seen).
 *
 * Known limits (documented in the README): the regex-vs-division decision
 * uses the standard previous-token heuristic, and JSX *text* is lexed as
 * ordinary tokens (the import extractor's position checks keep JSX text
 * from producing findings in practice).
 */

export type TokenType =
  | "identifier"
  | "string"
  /** Template literal with no substitutions; `value` is its cooked text. */
  | "template"
  /** Template literal containing `${...}`; `value` is undefined. */
  | "template-dynamic"
  | "number"
  | "regex"
  | "punct";

export interface Token {
  type: TokenType;
  /** Cooked value for strings/static templates; raw text otherwise. */
  value: string | undefined;
  start: number;
  end: number;
}

/** Keywords after which a `/` starts a regex rather than division. */
const REGEX_ALLOWED_AFTER_KEYWORD = new Set([
  "return",
  "typeof",
  "case",
  "in",
  "of",
  "new",
  "delete",
  "void",
  "instanceof",
  "yield",
  "await",
  "else",
  "do",
  "throw",
]);

const PUNCTUATORS = [
  ">>=",
  "<<=",
  "**=",
  "&&=",
  "||=",
  "??=",
  "...",
  "===",
  "!==",
  ">>>",
  "=>",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "?.",
  "++",
  "--",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "<<",
  ">>",
  "**",
];

function isIdStart(ch: string): boolean {
  return /[A-Za-z_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function isIdPart(ch: string): boolean {
  return /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
}

function cookString(raw: string): string {
  // raw is the text between the quotes. Handle the escapes that can appear
  // in a module specifier; anything exotic is passed through approximately.
  return raw.replace(/\\(.)/g, (_m, c: string) => {
    switch (c) {
      case "n":
        return "\n";
      case "t":
        return "\t";
      case "r":
        return "\r";
      default:
        return c;
    }
  });
}

export function tokenizeJs(source: string): Token[] {
  const tokens: Token[] = [];
  const n = source.length;
  let i = 0;

  const prevSignificant = (): Token | undefined => tokens[tokens.length - 1];

  function regexAllowed(): boolean {
    const prev = prevSignificant();
    if (!prev) {
      return true;
    }
    if (prev.type === "identifier") {
      return REGEX_ALLOWED_AFTER_KEYWORD.has(prev.value ?? "");
    }
    if (prev.type === "punct") {
      return !(
        prev.value === ")" ||
        prev.value === "]" ||
        prev.value === "}" ||
        prev.value === "++" ||
        prev.value === "--"
      );
    }
    // After a string/number/template/regex, `/` is division.
    return false;
  }

  /** Lex a template literal starting at source[i] === '`'. */
  function lexTemplate(): void {
    const start = i;
    i++; // opening backtick
    let cooked = "";
    let dynamic = false;
    while (i < n) {
      const ch = source[i];
      if (ch === "\\") {
        if (i + 1 < n) {
          cooked += source[i + 1];
          i += 2;
        } else {
          i++;
        }
        continue;
      }
      if (ch === "`") {
        i++;
        tokens.push({
          type: dynamic ? "template-dynamic" : "template",
          value: dynamic ? undefined : cooked,
          start,
          end: i,
        });
        return;
      }
      if (ch === "$" && source[i + 1] === "{") {
        if (!dynamic) {
          dynamic = true;
          // Emit the dynamic-template marker first so a surrounding
          // `import(` sees a non-static specifier, then lex the
          // substitution as ordinary code tokens.
          tokens.push({
            type: "template-dynamic",
            value: undefined,
            start,
            end: i + 2,
          });
        }
        i += 2;
        lexCode(true);
        // lexCode stops with i at the matching `}` (or EOF).
        if (source[i] === "}") {
          i++;
        }
        continue;
      }
      cooked += ch;
      i++;
    }
    tokens.push({
      type: dynamic ? "template-dynamic" : "template",
      value: dynamic ? undefined : cooked,
      start,
      end: i,
    });
  }

  /**
   * Lex code until EOF, or (when inTemplateSubstitution) until the `}` that
   * closes the substitution, which is left unconsumed for the caller.
   */
  function lexCode(inTemplateSubstitution: boolean): void {
    let braceDepth = 0;
    while (i < n) {
      const ch = source[i];

      // Whitespace.
      if (
        ch === " " ||
        ch === "\t" ||
        ch === "\n" ||
        ch === "\r" ||
        ch === "\f" ||
        ch === "\v" ||
        ch === " "
      ) {
        i++;
        continue;
      }

      // Comments (and the hashbang line).
      if (ch === "/" && source[i + 1] === "/") {
        while (i < n && source[i] !== "\n") {
          i++;
        }
        continue;
      }
      if (ch === "/" && source[i + 1] === "*") {
        i += 2;
        while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
          i++;
        }
        i = Math.min(i + 2, n);
        continue;
      }
      if (ch === "#" && i === 0 && source[i + 1] === "!") {
        while (i < n && source[i] !== "\n") {
          i++;
        }
        continue;
      }

      // Strings. A raw newline ends a (broken) string: this also keeps an
      // apostrophe in JSX text ("Don't") from swallowing later lines.
      if (ch === '"' || ch === "'") {
        const quote = ch;
        const start = i;
        i++;
        let raw = "";
        let closed = false;
        while (i < n) {
          const c = source[i];
          if (c === "\\") {
            raw += source.slice(i, i + 2);
            i += 2;
            continue;
          }
          if (c === quote) {
            closed = true;
            i++;
            break;
          }
          if (c === "\n") {
            break;
          }
          raw += c;
          i++;
        }
        if (closed) {
          tokens.push({
            type: "string",
            value: cookString(raw),
            start,
            end: i,
          });
        } else {
          // Unterminated (JSX text apostrophe, or broken code): emit the
          // quote as punctuation and re-lex the contents as code so real
          // imports after it are not lost.
          tokens.push({ type: "punct", value: quote, start, end: start + 1 });
          i = start + 1;
        }
        continue;
      }

      if (ch === "`") {
        lexTemplate();
        continue;
      }

      // Regex literal vs division.
      if (ch === "/" && source[i + 1] !== "=" && regexAllowed()) {
        const start = i;
        i++;
        let inClass = false;
        let closed = false;
        while (i < n) {
          const c = source[i];
          if (c === "\\") {
            i += 2;
            continue;
          }
          if (c === "\n") {
            break;
          }
          if (c === "[") {
            inClass = true;
          } else if (c === "]") {
            inClass = false;
          } else if (c === "/" && !inClass) {
            closed = true;
            i++;
            break;
          }
          i++;
        }
        if (closed) {
          while (i < n && isIdPart(source[i])) {
            i++; // flags
          }
          tokens.push({ type: "regex", value: undefined, start, end: i });
          continue;
        }
        i = start; // not a regex after all; fall through to punctuator
      }

      if (isIdStart(ch)) {
        const start = i;
        i++;
        while (i < n && isIdPart(source[i])) {
          i++;
        }
        tokens.push({
          type: "identifier",
          value: source.slice(start, i),
          start,
          end: i,
        });
        continue;
      }

      if (
        /[0-9]/.test(ch) ||
        (ch === "." && /[0-9]/.test(source[i + 1] ?? ""))
      ) {
        const start = i;
        i++;
        while (i < n && /[0-9A-Za-z_.]/.test(source[i])) {
          i++;
        }
        tokens.push({ type: "number", value: undefined, start, end: i });
        continue;
      }

      if (inTemplateSubstitution && ch === "}" && braceDepth === 0) {
        return;
      }
      if (ch === "{") {
        braceDepth++;
      } else if (ch === "}") {
        braceDepth = Math.max(0, braceDepth - 1);
      }

      let matched = "";
      for (const p of PUNCTUATORS) {
        if (source.startsWith(p, i)) {
          matched = p;
          break;
        }
      }
      if (!matched) {
        matched = ch;
      }
      tokens.push({
        type: "punct",
        value: matched,
        start: i,
        end: i + matched.length,
      });
      i += matched.length;
    }
  }

  lexCode(false);
  return tokens;
}
