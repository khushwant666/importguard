import { execFile } from "child_process";

/**
 * Ask a Python interpreter which modules exist in its environment.
 *
 * One process per batch, module names passed as argv (never interpolated
 * into a shell string) and validated before use. Results are cached per
 * (pythonPath, moduleName) because the same imports are re-checked on
 * every save. Resolves `undefined` when the interpreter cannot be run at
 * all, so callers can stay quiet instead of flagging every import.
 */

const moduleExistsCache = new Map<string, boolean>();

const VALID_MODULE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function probePythonModules(
  pythonPath: string,
  names: string[]
): Promise<Set<string> | undefined> {
  const valid = names.filter((name) => VALID_MODULE_NAME.test(name));
  const uncached = valid.filter(
    (name) => !moduleExistsCache.has(`${pythonPath}::${name}`)
  );

  const collect = (): Set<string> => {
    const existing = new Set<string>();
    for (const name of valid) {
      if (moduleExistsCache.get(`${pythonPath}::${name}`)) {
        existing.add(name);
      }
    }
    return existing;
  };

  if (uncached.length === 0) {
    return Promise.resolve(collect());
  }

  const script = [
    "import importlib.util, json, sys",
    "found = []",
    "for name in sys.argv[1:]:",
    "    try:",
    "        if importlib.util.find_spec(name) is not None:",
    "            found.append(name)",
    "    except Exception:",
    "        pass",
    "print(json.dumps(found))",
  ].join("\n");

  return new Promise<Set<string> | undefined>((resolve) => {
    execFile(
      pythonPath,
      ["-c", script, ...uncached],
      { timeout: 8000, windowsHide: true },
      (error, stdout) => {
        if (error) {
          resolve(undefined);
          return;
        }
        try {
          const found = JSON.parse(stdout.trim()) as string[];
          for (const name of uncached) {
            moduleExistsCache.set(
              `${pythonPath}::${name}`,
              found.includes(name)
            );
          }
          resolve(collect());
        } catch {
          resolve(undefined);
        }
      }
    );
  });
}
