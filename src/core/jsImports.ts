import { tokenizeJs, Token } from "./jsLexer";
import { ImportRef } from "./types";

/**
 * Extract statically-known module specifiers from JS/TS/JSX/TSX source:
 *
 *   import x from "pkg"          import "pkg"            (side-effect)
 *   import type { T } from "pkg" export { x } from "pkg" (re-export)
 *   export * as ns from "pkg"    import("pkg")           (dynamic)
 *   import(`pkg`)                require("pkg")          require.resolve("pkg")
 *   import x = require("pkg")    (TypeScript, via the require rule)
 *
 * Specifiers that are not plain string literals — variables, concatenation
 * (`import("a" + b)`), templates with substitutions (`` import(`a-${b}`) ``)
 * — are deliberately NOT reported: their value cannot be known statically,
 * and guessing would create false alarms. This is a documented limitation.
 *
 * Because extraction runs on lexer tokens, imports mentioned inside
 * comments, strings, template text, or regex literals never appear here.
 */

function isPunct(token: Token | undefined, value: string): boolean {
  return token !== undefined && token.type === "punct" && token.value === value;
}

function isIdent(token: Token | undefined, value?: string): boolean {
  return (
    token !== undefined &&
    token.type === "identifier" &&
    (value === undefined || token.value === value)
  );
}

function staticSpecifier(token: Token | undefined): string | undefined {
  if (token && (token.type === "string" || token.type === "template")) {
    return token.value;
  }
  return undefined;
}

/**
 * Can a keyword at this position start an import/export/require expression?
 * Rejects property access (`obj.import(...)`, `obj.require(...)`) and JSX
 * text / stray words (`<p>please import "x" now</p>`), where the previous
 * token is an identifier, string, number, or `>`.
 */
function keywordPositionOk(prev: Token | undefined): boolean {
  if (!prev) {
    return true;
  }
  if (prev.type === "punct") {
    return prev.value !== "." && prev.value !== "?." && prev.value !== ">";
  }
  if (prev.type === "identifier") {
    // `return import("x")`, `await import("x")`, `case require("x"):` …
    return [
      "return",
      "await",
      "yield",
      "case",
      "typeof",
      "void",
      "delete",
      "in",
      "of",
      "instanceof",
      "else",
      "do",
      "throw",
      "new",
    ].includes(prev.value ?? "");
  }
  return false;
}

export function extractJsImports(source: string): ImportRef[] {
  const tokens = tokenizeJs(source);
  const refs: ImportRef[] = [];

  const push = (
    specifier: string,
    kind: ImportRef["kind"],
    token: Token,
    typeOnly = false
  ): void => {
    refs.push({
      specifier,
      kind,
      typeOnly,
      start: token.start,
      end: token.end,
    });
  };

  for (let idx = 0; idx < tokens.length; idx++) {
    const token = tokens[idx];
    if (token.type !== "identifier") {
      continue;
    }
    const prev = tokens[idx - 1];
    const next = tokens[idx + 1];

    if (token.value === "require" && keywordPositionOk(prev)) {
      // require("pkg") / require(`pkg`)
      if (isPunct(next, "(")) {
        const spec = staticSpecifier(tokens[idx + 2]);
        if (spec !== undefined && isPunct(tokens[idx + 3], ")")) {
          push(spec, "require", tokens[idx + 2]);
        }
        continue;
      }
      // require.resolve("pkg")
      if (
        isPunct(next, ".") &&
        isIdent(tokens[idx + 2], "resolve") &&
        isPunct(tokens[idx + 3], "(")
      ) {
        const spec = staticSpecifier(tokens[idx + 4]);
        if (spec !== undefined && isPunct(tokens[idx + 5], ")")) {
          push(spec, "require", tokens[idx + 4]);
        }
      }
      continue;
    }

    if (token.value === "import" && keywordPositionOk(prev)) {
      // import.meta — not an import of a package.
      if (isPunct(next, ".")) {
        continue;
      }
      // Dynamic import("pkg") / import(`pkg`). Non-static specifiers and
      // import("pkg", options) with a static first argument: the latter is
      // still statically known, so accept "," as well as ")".
      if (isPunct(next, "(")) {
        const spec = staticSpecifier(tokens[idx + 2]);
        if (
          spec !== undefined &&
          (isPunct(tokens[idx + 3], ")") || isPunct(tokens[idx + 3], ","))
        ) {
          push(spec, "dynamic-import", tokens[idx + 2]);
        }
        continue;
      }
      // Side-effect import "pkg".
      const sideEffect = staticSpecifier(next);
      if (sideEffect !== undefined && next) {
        push(sideEffect, "side-effect-import", next);
        continue;
      }
      // import ... from "pkg" — scan the import clause for `from`.
      const typeOnly =
        isIdent(next, "type") &&
        !isPunct(tokens[idx + 2], ",") &&
        !isIdent(tokens[idx + 2], "from");
      let braceDepth = 0;
      for (let j = idx + 1; j < tokens.length && j < idx + 400; j++) {
        const t = tokens[j];
        if (isPunct(t, "{")) {
          braceDepth++;
        } else if (isPunct(t, "}")) {
          braceDepth = Math.max(0, braceDepth - 1);
        } else if (braceDepth === 0) {
          if (isPunct(t, ";") || isPunct(t, "=")) {
            break; // `import x = ...` (require rule handles the specifier)
          }
          if (isIdent(t, "import") || isIdent(t, "export")) {
            break; // a new statement started; no `from` in this one
          }
          if (isIdent(t, "from")) {
            const specToken = tokens[j + 1];
            const spec = staticSpecifier(specToken);
            if (spec !== undefined && specToken) {
              push(spec, "import", specToken, typeOnly);
            }
            break;
          }
        }
      }
      continue;
    }

    if (token.value === "export" && keywordPositionOk(prev)) {
      // Only re-export forms carry a specifier:
      //   export { x } from "pkg"   export * from "pkg"
      //   export * as ns from "pkg" export type { T } from "pkg"
      let j = idx + 1;
      let typeOnly = false;
      if (
        isIdent(tokens[j], "type") &&
        (isPunct(tokens[j + 1], "{") || isPunct(tokens[j + 1], "*"))
      ) {
        typeOnly = true;
        j++;
      }
      if (!isPunct(tokens[j], "{") && !isPunct(tokens[j], "*")) {
        continue;
      }
      let braceDepth = 0;
      for (; j < tokens.length && j < idx + 400; j++) {
        const t = tokens[j];
        if (isPunct(t, "{")) {
          braceDepth++;
        } else if (isPunct(t, "}")) {
          braceDepth = Math.max(0, braceDepth - 1);
        } else if (braceDepth === 0) {
          if (isPunct(t, ";") || isPunct(t, "=")) {
            break;
          }
          if (isIdent(t, "from")) {
            const specToken = tokens[j + 1];
            const spec = staticSpecifier(specToken);
            if (spec !== undefined && specToken) {
              push(spec, "re-export", specToken, typeOnly);
            }
            break;
          }
        }
      }
    }
  }

  return refs;
}
