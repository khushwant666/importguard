import * as fs from "fs";
import * as os from "os";
import * as path from "path";

/** Create a throwaway project tree from a { relativePath: contents } map. */
export function makeProject(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "importguard-test-"));
  for (const [rel, contents] of Object.entries(files)) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  }
  return root;
}

export function pkgJson(obj: Record<string, unknown>): string {
  return JSON.stringify(obj, null, 2);
}
