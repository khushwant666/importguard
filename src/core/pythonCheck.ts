import * as fs from "fs";
import * as path from "path";
import { ancestorDirs } from "./manifests";
import { extractPythonImports } from "./pythonImports";
import { PYTHON_STDLIB } from "./pythonStdlib";
import { Finding } from "./types";

/**
 * Import name -> distribution (PyPI) names, for the well-known cases where
 * they differ. Used to recognise that e.g. `import cv2` is satisfied by a
 * declared `opencv-python` requirement even when the package is not
 * installed in the interpreter being checked.
 */
export const IMPORT_TO_DISTRIBUTIONS: Record<string, string[]> = {
  cv2: [
    "opencv-python",
    "opencv-python-headless",
    "opencv-contrib-python",
    "opencv-contrib-python-headless",
  ],
  PIL: ["pillow"],
  yaml: ["pyyaml"],
  sklearn: ["scikit-learn"],
  bs4: ["beautifulsoup4"],
  dotenv: ["python-dotenv"],
  Crypto: ["pycryptodome"],
  Cryptodome: ["pycryptodomex"],
  jwt: ["pyjwt"],
  dateutil: ["python-dateutil"],
  serial: ["pyserial"],
  usb: ["pyusb"],
  OpenGL: ["pyopengl"],
  wx: ["wxpython"],
  gi: ["pygobject"],
  MySQLdb: ["mysqlclient"],
  bson: ["pymongo"],
  gridfs: ["pymongo"],
  attr: ["attrs"],
  attrs: ["attrs"],
  pkg_resources: ["setuptools"],
  _pytest: ["pytest"],
  fitz: ["pymupdf"],
  docx: ["python-docx"],
  pptx: ["python-pptx"],
  slugify: ["python-slugify"],
  telegram: ["python-telegram-bot"],
  discord: ["discord.py"],
  nacl: ["pynacl"],
  OpenSSL: ["pyopenssl"],
  ldap: ["python-ldap"],
  magic: ["python-magic"],
  Levenshtein: ["python-levenshtein", "levenshtein"],
  ruamel: ["ruamel.yaml"],
  google: [
    "google-cloud",
    "google-api-python-client",
    "google-auth",
    "protobuf",
  ],
  azure: ["azure-core", "azure-identity"],
  psycopg2: ["psycopg2", "psycopg2-binary"],
  speech_recognition: ["speechrecognition"],
  SpeechRecognition: ["speechrecognition"],
  win32api: ["pywin32"],
  win32com: ["pywin32"],
  pythoncom: ["pywin32"],
  smb: ["pysmb"],
  git: ["gitpython"],
  mpl_toolkits: ["matplotlib"],
  github: ["pygithub"],
  gitlab: ["python-gitlab"],
};

/** PEP 503 name normalisation: lowercase, runs of -_. become -. */
export function normalizeDistName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

/**
 * Distribution names declared by the project: requirements*.txt,
 * pyproject.toml ([project] dependencies, optional-dependencies, and
 * Poetry-style [tool.poetry.dependencies]), Pipfile, and setup.cfg
 * install_requires. Searched from the file's directory up to the
 * workspace root.
 */
function boundedAncestorDirs(
  filePath: string,
  workspaceRoot?: string
): string[] {
  const dirs = ancestorDirs(filePath, workspaceRoot);
  if (workspaceRoot) {
    return dirs;
  }
  const out: string[] = [];
  for (const dir of dirs) {
    out.push(dir);
    if (fs.existsSync(path.join(dir, ".git"))) {
      break; // repository root: do not climb into parent projects
    }
  }
  return out;
}

export function declaredDistributions(
  filePath: string,
  workspaceRoot?: string
): Set<string> {
  const declared = new Set<string>();
  const add = (raw: string): void => {
    const name = raw.trim().split(/[\s\[<>=!~;,(]/)[0];
    if (name && /^[A-Za-z0-9_.-]+$/.test(name)) {
      declared.add(normalizeDistName(name));
    }
  };

  for (const dir of boundedAncestorDirs(filePath, workspaceRoot)) {
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry);
      try {
        if (/^requirements.*\.txt$/i.test(entry) || entry === "Pipfile") {
          for (const line of fs.readFileSync(full, "utf8").split(/\r?\n/)) {
            const trimmed = line.trim();
            if (
              !trimmed ||
              trimmed.startsWith("#") ||
              trimmed.startsWith("-")
            ) {
              continue;
            }
            add(trimmed);
          }
        } else if (entry === "pyproject.toml") {
          const text = fs.readFileSync(full, "utf8");
          // Dependency strings in [project] / optional-dependencies arrays.
          for (const m of text.matchAll(
            /["']([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?\s*(?:[<>=!~;]|["'])/g
          )) {
            add(m[1]);
          }
          // Poetry table keys:  requests = "^2.31"
          let inPoetryDeps = false;
          for (const line of text.split(/\r?\n/)) {
            if (
              /^\[tool\.poetry(\.group\.[^\]]+)?\.dependencies\]/.test(
                line.trim()
              )
            ) {
              inPoetryDeps = true;
              continue;
            }
            if (inPoetryDeps && /^\[/.test(line.trim())) {
              inPoetryDeps = false;
            }
            if (inPoetryDeps) {
              const kv = /^\s*([A-Za-z0-9_.-]+)\s*=/.exec(line);
              if (kv && kv[1] !== "python") {
                add(kv[1]);
              }
            }
          }
        } else if (entry === "setup.cfg") {
          const text = fs.readFileSync(full, "utf8");
          const section = /install_requires\s*=([\s\S]*?)(?:\n\[|$)/.exec(text);
          if (section) {
            for (const line of section[1].split(/\r?\n/)) {
              if (line.trim()) {
                add(line);
              }
            }
          }
        }
      } catch {
        // unreadable file: ignore
      }
    }
  }
  return declared;
}

/**
 * True when `moduleName` is a local module/package of the project: a
 * `<name>.py` file or a `<name>/` directory (with or without
 * `__init__.py`, i.e. including PEP 420 namespace packages) beside the
 * file, in an ancestor directory, or under an ancestor's `src/` layout.
 * This covers workspace/self-imports in Python monorepos.
 */
export function isLocalPythonModule(
  moduleName: string,
  filePath: string,
  workspaceRoot?: string
): boolean {
  for (const dir of boundedAncestorDirs(filePath, workspaceRoot)) {
    for (const base of [dir, path.join(dir, "src")]) {
      if (isFile(path.join(base, moduleName + ".py"))) {
        return true;
      }
      if (isDirectory(path.join(base, moduleName))) {
        // A directory with the module's name: regular package if it has
        // __init__.py, namespace package otherwise. Either way it is a
        // local import, not a hallucinated PyPI package.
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

function isDirectory(p: string): boolean {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Is this import satisfied by a declared distribution? */
export function isDeclaredImport(
  moduleName: string,
  declared: Set<string>
): boolean {
  if (declared.has(normalizeDistName(moduleName))) {
    return true;
  }
  const distributions = IMPORT_TO_DISTRIBUTIONS[moduleName] ?? [];
  if (distributions.some((d) => declared.has(normalizeDistName(d)))) {
    return true;
  }
  // Namespace-style distributions: `import google.cloud` is satisfied by
  // any declared google-* distribution; same for azure-*, etc.
  for (const dist of declared) {
    if (dist.startsWith(normalizeDistName(moduleName) + "-")) {
      return true;
    }
  }
  return false;
}

export interface PythonCheckOptions {
  workspaceRoot?: string;
  /**
   * Ask the configured interpreter which of these modules exist.
   * Resolve `undefined` when the interpreter cannot be run at all; the
   * checker then stays quiet about unverifiable modules instead of
   * flagging everything (a wrong pythonPath previously flagged every
   * third-party import in the file).
   */
  modulesExist?: (names: string[]) => Promise<Set<string> | undefined>;
}

/**
 * Check Python source for imports that are not stdlib, not local project
 * modules, not declared distributions, and not present in the configured
 * interpreter. Pure apart from the injected interpreter probe.
 */
export async function checkPythonSource(
  source: string,
  filePath: string,
  options: PythonCheckOptions = {}
): Promise<Finding[]> {
  const refs = extractPythonImports(source);
  const declared = declaredDistributions(filePath, options.workspaceRoot);

  const unverified = refs.filter(
    (ref) =>
      !PYTHON_STDLIB.has(ref.specifier) &&
      !isDeclaredImport(ref.specifier, declared) &&
      !isLocalPythonModule(ref.specifier, filePath, options.workspaceRoot)
  );
  if (unverified.length === 0) {
    return [];
  }

  let existing: Set<string> | undefined;
  if (options.modulesExist) {
    existing = await options.modulesExist([
      ...new Set(unverified.map((r) => r.specifier)),
    ]);
    if (existing === undefined) {
      return []; // interpreter unusable: do not guess
    }
  } else {
    existing = new Set<string>();
  }

  const findings: Finding[] = [];
  const flagged = new Set<string>();
  for (const ref of unverified) {
    if (existing.has(ref.specifier) || flagged.has(ref.specifier)) {
      continue;
    }
    flagged.add(ref.specifier);
    findings.push({
      specifier: ref.specifier,
      rootName: ref.specifier,
      kind: ref.kind,
      start: ref.start,
      end: ref.end,
      message:
        `ImportGuard: module "${ref.specifier}" was not found in the ` +
        `active Python environment and is not declared in ` +
        `requirements/pyproject. Possible AI-hallucinated package — ` +
        `verify it's a real PyPI package before pip installing.`,
    });
  }
  return findings;
}
