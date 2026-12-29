import * as fs from "fs";
import * as path from "path";
import { isRecord } from "./jsonc";

/**
 * package.json discovery for JS/TS checking: nearest manifest, ancestor
 * (monorepo root) manifests, npm/yarn `workspaces`, pnpm-workspace.yaml,
 * self-references, and the Node `imports` field ("#..." specifiers).
 *
 * Results are cached by path + mtime so repeated saves stay cheap.
 */

export interface Manifest {
  /** Absolute path of the package.json file. */
  filePath: string;
  dir: string;
  name: string | undefined;
  /** dependencies + devDependencies + peerDependencies + optionalDependencies. */
  declaredDeps: Set<string>;
  /** Workspace glob patterns, if this manifest is a workspace root. */
  workspacePatterns: string[] | undefined;
  /** Keys of the Node "imports" field, e.g. "#utils", "#lib/*". */
  importsKeys: string[];
  hasExports: boolean;
}

interface CacheEntry {
  mtimeMs: number;
  manifest: Manifest | undefined;
}

const manifestCache = new Map<string, CacheEntry>();

const DEP_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

export function readManifest(filePath: string): Manifest | undefined {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return undefined;
  }
  const cached = manifestCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached.manifest;
  }

  let manifest: Manifest | undefined;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (isRecord(parsed)) {
      const declaredDeps = new Set<string>();
      for (const section of DEP_SECTIONS) {
        const obj = parsed[section];
        if (isRecord(obj)) {
          for (const name of Object.keys(obj)) {
            declaredDeps.add(name);
          }
        }
      }

      let workspacePatterns: string[] | undefined;
      const workspaces = parsed["workspaces"];
      if (Array.isArray(workspaces)) {
        workspacePatterns = workspaces.filter(
          (w): w is string => typeof w === "string"
        );
      } else if (
        isRecord(workspaces) &&
        Array.isArray(workspaces["packages"])
      ) {
        workspacePatterns = (workspaces["packages"] as unknown[]).filter(
          (w): w is string => typeof w === "string"
        );
      }

      const importsField = parsed["imports"];
      manifest = {
        filePath,
        dir: path.dirname(filePath),
        name: typeof parsed["name"] === "string" ? parsed["name"] : undefined,
        declaredDeps,
        workspacePatterns,
        importsKeys: isRecord(importsField) ? Object.keys(importsField) : [],
        hasExports: parsed["exports"] !== undefined,
      };
    }
  } catch {
    manifest = undefined; // malformed package.json: ignore, never crash
  }

  manifestCache.set(filePath, { mtimeMs: stat.mtimeMs, manifest });
  return manifest;
}

/**
 * Ancestor directories of `filePath`, nearest first, stopping after
 * `workspaceRoot` (when given and actually an ancestor) or after 20 levels.
 */
export function ancestorDirs(
  filePath: string,
  workspaceRoot?: string
): string[] {
  const dirs: string[] = [];
  let dir = path.dirname(path.resolve(filePath));
  const root = workspaceRoot ? path.resolve(workspaceRoot) : undefined;
  for (let i = 0; i < 20; i++) {
    dirs.push(dir);
    if (root && dir === root) {
      break;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      break;
    }
    dir = parent;
  }
  return dirs;
}

/** Minimal glob expansion for workspace patterns ("packages/*", "apps/**"). */
function expandWorkspacePattern(rootDir: string, pattern: string): string[] {
  const segments = pattern.split("/").filter((s) => s !== "" && s !== ".");
  let current = [rootDir];
  for (const segment of segments) {
    const next: string[] = [];
    for (const dir of current) {
      if (segment === "*") {
        for (const entry of safeReaddir(dir)) {
          if (entry !== "node_modules" && !entry.startsWith(".")) {
            next.push(path.join(dir, entry));
          }
        }
      } else if (segment === "**") {
        next.push(dir, ...collectDirs(dir, 3));
      } else if (segment.includes("*")) {
        const regex = new RegExp(
          "^" + segment.split("*").map(escapeRegExp).join(".*") + "$"
        );
        for (const entry of safeReaddir(dir)) {
          if (regex.test(entry)) {
            next.push(path.join(dir, entry));
          }
        }
      } else {
        next.push(path.join(dir, segment));
      }
    }
    current = next.slice(0, 500);
  }
  return current;
}

function collectDirs(dir: string, depth: number): string[] {
  if (depth <= 0) {
    return [];
  }
  const out: string[] = [];
  for (const entry of safeReaddir(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) {
      continue;
    }
    const child = path.join(dir, entry);
    if (isDirectory(child)) {
      out.push(child, ...collectDirs(child, depth - 1));
    }
  }
  return out.slice(0, 500);
}

function safeReaddir(dir: string): string[] {
  try {
    return fs.readdirSync(dir).filter((e) => isDirectory(path.join(dir, e)));
  } catch {
    return [];
  }
}

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Package names of every workspace member declared by a root manifest. */
export function workspaceMemberNames(root: Manifest): Set<string> {
  const names = new Set<string>();
  const patterns = [...(root.workspacePatterns ?? [])];
  // pnpm keeps its workspace list in pnpm-workspace.yaml, not package.json.
  patterns.push(...readPnpmWorkspacePatterns(root.dir));

  const negated = patterns
    .filter((p) => p.startsWith("!"))
    .map((p) => p.slice(1));
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) {
      continue;
    }
    for (const dir of expandWorkspacePattern(root.dir, pattern)) {
      const rel = path.relative(root.dir, dir);
      if (
        negated.some((neg) => rel === neg || rel.startsWith(neg + path.sep))
      ) {
        continue;
      }
      const member = readManifest(path.join(dir, "package.json"));
      if (member?.name) {
        names.add(member.name);
      }
    }
  }
  return names;
}

function readPnpmWorkspacePatterns(dir: string): string[] {
  try {
    const text = fs.readFileSync(path.join(dir, "pnpm-workspace.yaml"), "utf8");
    const patterns: string[] = [];
    let inPackages = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^packages\s*:/.test(line)) {
        inPackages = true;
        continue;
      }
      if (inPackages) {
        const item = /^\s*-\s*['"]?([^'"#]+?)['"]?\s*$/.exec(line);
        if (item) {
          patterns.push(item[1].trim());
        } else if (/^\S/.test(line)) {
          break;
        }
      }
    }
    return patterns;
  } catch {
    return [];
  }
}

export interface ProjectContext {
  /** Nearest package.json to the file, if any. */
  nearest: Manifest | undefined;
  /**
   * Every package name that counts as "declared" for this file: deps of the
   * nearest manifest and of ancestor manifests up to the workspace root,
   * the names of those manifests themselves (self-imports), and the names
   * of all workspace member packages (sibling imports).
   */
  knownPackages: Set<string>;
}

/**
 * Build the project context for a source file. Ancestor manifests are
 * collected up to the workspace root; without a known workspace root we
 * stop after the first manifest that declares workspaces (the monorepo
 * root), so a stray package.json far above the project cannot mask a
 * genuinely hallucinated import.
 */
export function projectContext(
  filePath: string,
  workspaceRoot?: string
): ProjectContext {
  const knownPackages = new Set<string>();
  let nearest: Manifest | undefined;

  for (const dir of ancestorDirs(filePath, workspaceRoot)) {
    const manifest = readManifest(path.join(dir, "package.json"));
    if (!manifest) {
      continue;
    }
    if (!nearest) {
      nearest = manifest;
    }
    for (const dep of manifest.declaredDeps) {
      knownPackages.add(dep);
    }
    if (manifest.name) {
      knownPackages.add(manifest.name); // self-reference / sibling by name
    }
    const isWorkspaceRoot =
      manifest.workspacePatterns !== undefined ||
      fs.existsSync(path.join(dir, "pnpm-workspace.yaml"));
    if (isWorkspaceRoot) {
      for (const name of workspaceMemberNames(manifest)) {
        knownPackages.add(name);
      }
      if (!workspaceRoot) {
        break; // monorepo root reached; do not climb further
      }
    }
    if (!workspaceRoot && fs.existsSync(path.join(dir, ".git"))) {
      break; // repository root reached; do not climb into parent projects
    }
  }

  return { nearest, knownPackages };
}

/** True when a "#..." specifier matches the nearest manifest's imports map. */
export function matchesImportsField(
  specifier: string,
  nearest: Manifest | undefined
): boolean {
  if (!nearest) {
    return false;
  }
  for (const key of nearest.importsKeys) {
    if (key === specifier) {
      return true;
    }
    if (key.endsWith("/*") && specifier.startsWith(key.slice(0, -1))) {
      return true;
    }
    if (key.endsWith("/") && specifier.startsWith(key)) {
      return true;
    }
  }
  return false;
}
