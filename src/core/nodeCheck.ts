import { extractJsImports } from "./jsImports";
import { matchesImportsField, projectContext } from "./manifests";
import {
  aliasConfigForFile,
  matchesAliasPattern,
  resolvesUnderBaseUrl,
} from "./tsconfig";
import { Finding } from "./types";

/** Node.js built-in modules (without the optional "node:" prefix). */
const NODE_BUILTINS = new Set<string>([
  "assert",
  "async_hooks",
  "buffer",
  "child_process",
  "cluster",
  "console",
  "constants",
  "crypto",
  "dgram",
  "diagnostics_channel",
  "dns",
  "domain",
  "events",
  "fs",
  "http",
  "http2",
  "https",
  "inspector",
  "module",
  "net",
  "node",
  "os",
  "path",
  "perf_hooks",
  "process",
  "punycode",
  "querystring",
  "readline",
  "repl",
  "sea",
  "sqlite",
  "stream",
  "string_decoder",
  "sys",
  "test",
  "timers",
  "tls",
  "trace_events",
  "tty",
  "url",
  "util",
  "v8",
  "vm",
  "wasi",
  "worker_threads",
  "zlib",
]);

/**
 * Alias prefixes that are conventions across bundlers (Vite/webpack/Nuxt/
 * shadcn) even when no tsconfig declares them. Kept from v0.0.2: flagging
 * "@/components/..." in a project whose alias lives only in a bundler
 * config would be a false alarm. Documented in the README.
 */
const CONVENTION_ALIAS_PREFIXES = ["@/", "~/", "src/"];

/** "@scope/pkg/subpath" -> "@scope/pkg"; "pkg/subpath" -> "pkg". */
export function packageRootName(specifier: string): string {
  const parts = specifier.split("/");
  if (specifier.startsWith("@")) {
    return parts.slice(0, 2).join("/");
  }
  return parts[0];
}

function isRelativeOrAbsolute(specifier: string): boolean {
  return (
    specifier.startsWith(".") ||
    specifier.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(specifier) ||
    specifier.startsWith("file:") ||
    specifier.startsWith("data:")
  );
}

/** Small Levenshtein distance for "did you mean" typosquat hints. */
function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0];
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const tmp = dp[i];
      dp[i] = Math.min(
        dp[i] + 1,
        dp[i - 1] + 1,
        prev + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
      prev = tmp;
    }
  }
  return dp[a.length];
}

function suggestionFor(
  rootName: string,
  known: Set<string>
): string | undefined {
  let best: string | undefined;
  let bestDistance = 3; // only suggest very close names (distance 1-2)
  for (const candidate of known) {
    if (Math.abs(candidate.length - rootName.length) > 2) {
      continue;
    }
    const d = editDistance(rootName.toLowerCase(), candidate.toLowerCase());
    if (d > 0 && d < bestDistance) {
      best = candidate;
      bestDistance = d;
    }
  }
  return best;
}

export interface NodeCheckOptions {
  /** Workspace folder containing the file, if known (bounds ancestor walks). */
  workspaceRoot?: string;
}

/**
 * Check JS/TS source text for imports of packages that are not declared,
 * not Node built-ins, not tsconfig/jsconfig aliases, not workspace/self
 * packages, and not Node "#imports" entries. Pure and vscode-free.
 *
 * If there is no package.json anywhere up the tree, returns no findings:
 * without a manifest there is nothing to verify against, and guessing
 * would produce false alarms (behaviour kept from v0.0.2).
 */
export function checkNodeSource(
  source: string,
  filePath: string,
  options: NodeCheckOptions = {}
): Finding[] {
  const { nearest, knownPackages } = projectContext(
    filePath,
    options.workspaceRoot
  );
  if (!nearest) {
    return [];
  }
  const aliases = aliasConfigForFile(filePath, options.workspaceRoot);

  const findings: Finding[] = [];
  const flagged = new Set<string>();

  for (const ref of extractJsImports(source)) {
    const specifier = ref.specifier.trim();
    if (!specifier || isRelativeOrAbsolute(specifier)) {
      continue;
    }

    // tsconfig/jsconfig aliases first: a "#ui/*" paths alias is local even
    // though it looks like a Node internal import.
    if (matchesAliasPattern(specifier, aliases.patterns)) {
      continue;
    }

    // Node internal imports: "#utils", "#lib/*" from package.json "imports".
    if (specifier.startsWith("#")) {
      if (matchesImportsField(specifier, nearest) || flagged.has(specifier)) {
        continue;
      }
      flagged.add(specifier);
      findings.push({
        specifier,
        rootName: specifier,
        kind: ref.kind,
        start: ref.start,
        end: ref.end,
        message:
          `ImportGuard: "${specifier}" does not match any entry in the ` +
          `"imports" field of package.json. Possible AI-hallucinated import.`,
      });
      continue;
    }

    const withoutNodePrefix = specifier.startsWith("node:")
      ? specifier.slice("node:".length)
      : specifier;
    const rootName = packageRootName(withoutNodePrefix);

    if (NODE_BUILTINS.has(rootName)) {
      continue;
    }
    // Provided by the VS Code extension host; never in dependencies.
    if (rootName === "vscode") {
      continue;
    }
    if (knownPackages.has(rootName)) {
      continue; // declared, workspace sibling, or self-reference
    }
    // `import type` satisfied by a declared @types package.
    if (
      ref.typeOnly &&
      knownPackages.has(
        `@types/${rootName.replace(/^@/, "").replace("/", "__")}`
      )
    ) {
      continue;
    }
    if (CONVENTION_ALIAS_PREFIXES.some((p) => specifier.startsWith(p))) {
      continue;
    }
    if (resolvesUnderBaseUrl(specifier, aliases.baseUrls)) {
      continue; // baseUrl-relative local file
    }
    if (flagged.has(rootName)) {
      continue;
    }
    flagged.add(rootName);

    const suggestion = suggestionFor(rootName, knownPackages);
    findings.push({
      specifier,
      rootName,
      kind: ref.kind,
      start: ref.start,
      end: ref.end,
      message:
        `ImportGuard: "${rootName}" is not listed in package.json` +
        (suggestion ? ` (did you mean "${suggestion}"?)` : "") +
        `. Possible AI-hallucinated package — verify it actually exists ` +
        `before running npm install.`,
    });
  }

  return findings;
}
