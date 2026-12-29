/** Shared, vscode-free types for the pure checking core. */

export type ImportKind =
  | "import"
  | "side-effect-import"
  | "dynamic-import"
  | "re-export"
  | "require"
  | "python-import"
  | "python-from-import"
  | "python-dynamic-import";

/** One statically-known import specifier found in source text. */
export interface ImportRef {
  /** Raw specifier as written, e.g. "@scope/pkg/sub", "./local", "cv2". */
  specifier: string;
  kind: ImportKind;
  /** True for `import type ... from "pkg"` (JS/TS only). */
  typeOnly: boolean;
  /** Character offset of the specifier (or module name) in the source. */
  start: number;
  /** Character offset just past the specifier. */
  end: number;
}

/** A suspicious import the user should be warned about. */
export interface Finding {
  specifier: string;
  /** Package root / top-level module that could not be verified. */
  rootName: string;
  kind: ImportKind;
  start: number;
  end: number;
  message: string;
}
