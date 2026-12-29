import * as fs from "fs";
import * as path from "path";
import { ancestorDirs } from "./manifests";
import { isRecord, parseJsonc } from "./jsonc";

/**
 * tsconfig.json / jsconfig.json path-alias resolution.
 *
 * Follows `extends` chains (relative paths and package names such as
 * "@tsconfig/node20/tsconfig.json", resolved through node_modules),
 * collects `compilerOptions.paths` patterns and `baseUrl`, and answers
 * "is this specifier a local alias?" for the checker.
 *
 * A specifier that matches a `paths` pattern counts as local even if the
 * target file does not exist: a broken alias target is a different problem
 * from a hallucinated package, and flagging it as one was a measured
 * false-alarm source. `baseUrl` imports count as local only when a real
 * file resolves under the baseUrl directory.
 */

export interface AliasConfig {
  /** `paths` patterns, e.g. "@/*", "@lib", "~components/*". */
  patterns: string[];
  /** Absolute baseUrl directories to probe for file existence. */
  baseUrls: string[];
}

interface CacheEntry {
  mtimeMs: number;
  config: AliasConfig;
}

const configCache = new Map<string, CacheEntry>();

const CONFIG_NAMES = ["tsconfig.json", "jsconfig.json"] as const;
const RESOLVE_EXTENSIONS = [
  "",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
];

/**
 * Find the nearest tsconfig/jsconfig for a file and return its merged alias
 * configuration (including everything inherited via `extends`).
 */
export function aliasConfigForFile(
  filePath: string,
  workspaceRoot?: string
): AliasConfig {
  for (const dir of ancestorDirs(filePath, workspaceRoot)) {
    for (const name of CONFIG_NAMES) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) {
        return loadConfig(candidate, new Set());
      }
    }
  }
  return { patterns: [], baseUrls: [] };
}

function loadConfig(configPath: string, seen: Set<string>): AliasConfig {
  const empty: AliasConfig = { patterns: [], baseUrls: [] };
  if (seen.has(configPath)) {
    return empty; // extends cycle
  }
  seen.add(configPath);

  let stat: fs.Stats;
  try {
    stat = fs.statSync(configPath);
  } catch {
    return empty;
  }
  const cached = configCache.get(configPath);
  if (cached && cached.mtimeMs === stat.mtimeMs && seen.size === 1) {
    return cached.config;
  }

  let parsed: unknown;
  try {
    parsed = parseJsonc(fs.readFileSync(configPath, "utf8"));
  } catch {
    return empty;
  }
  if (!isRecord(parsed)) {
    return empty;
  }

  const patterns: string[] = [];
  const baseUrls: string[] = [];
  const configDir = path.dirname(configPath);

  // Inherited config first; this file's own entries are appended after.
  const extendsField = parsed["extends"];
  const extendsList = Array.isArray(extendsField)
    ? extendsField
    : typeof extendsField === "string"
      ? [extendsField]
      : [];
  for (const ext of extendsList) {
    if (typeof ext !== "string") {
      continue;
    }
    const resolved = resolveExtends(ext, configDir);
    if (resolved) {
      const inherited = loadConfig(resolved, seen);
      patterns.push(...inherited.patterns);
      baseUrls.push(...inherited.baseUrls);
    }
  }

  const options = parsed["compilerOptions"];
  if (isRecord(options)) {
    if (typeof options["baseUrl"] === "string") {
      baseUrls.push(path.resolve(configDir, options["baseUrl"]));
    }
    const paths = options["paths"];
    if (isRecord(paths)) {
      for (const pattern of Object.keys(paths)) {
        patterns.push(pattern);
      }
      // Without an explicit baseUrl, `paths` are relative to the config
      // file itself (TypeScript >= 4.1), so the config dir is also a
      // baseUrl candidate for non-pattern specifiers.
      if (typeof options["baseUrl"] !== "string") {
        baseUrls.push(configDir);
      }
    }
  }

  const config: AliasConfig = {
    patterns: [...new Set(patterns)],
    baseUrls: [...new Set(baseUrls)],
  };
  if (seen.size === 1) {
    configCache.set(configPath, { mtimeMs: stat.mtimeMs, config });
  }
  return config;
}

function resolveExtends(ext: string, configDir: string): string | undefined {
  if (ext.startsWith(".") || path.isAbsolute(ext)) {
    const base = path.resolve(configDir, ext);
    for (const candidate of [
      base,
      base + ".json",
      path.join(base, "tsconfig.json"),
    ]) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    return undefined;
  }
  // Package extends, e.g. "@tsconfig/node20/tsconfig.json" or "my-config".
  let dir = configDir;
  for (let i = 0; i < 20; i++) {
    const base = path.join(dir, "node_modules", ext);
    for (const candidate of [
      base,
      base + ".json",
      path.join(base, "tsconfig.json"),
    ]) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return undefined;
}

/**
 * Match a specifier against `paths` patterns. A pattern contains at most
 * one `*`; exact patterns must match the whole specifier.
 */
export function matchesAliasPattern(
  specifier: string,
  patterns: string[]
): boolean {
  for (const pattern of patterns) {
    const star = pattern.indexOf("*");
    if (star === -1) {
      if (pattern === specifier) {
        return true;
      }
      continue;
    }
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (
      specifier.length >= prefix.length + suffix.length &&
      specifier.startsWith(prefix) &&
      specifier.endsWith(suffix)
    ) {
      return true;
    }
  }
  return false;
}

/** True when `specifier` resolves to a real file under a baseUrl directory. */
export function resolvesUnderBaseUrl(
  specifier: string,
  baseUrls: string[]
): boolean {
  for (const baseUrl of baseUrls) {
    const target = path.join(baseUrl, specifier);
    // Never let a specifier escape the baseUrl directory.
    if (!target.startsWith(baseUrl + path.sep) && target !== baseUrl) {
      continue;
    }
    for (const ext of RESOLVE_EXTENSIONS) {
      if (isFile(target + ext)) {
        return true;
      }
      if (isFile(path.join(target, "index" + ext))) {
        return true;
      }
    }
  }
  return false;
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}
