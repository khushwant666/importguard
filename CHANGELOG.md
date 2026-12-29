# Changelog

All notable changes to ImportGuard are documented here. This project
follows [Semantic Versioning](https://semver.org/).

## [0.1.0] - Unreleased

Prepared but not yet published.

### Added

- Dynamic `import("pkg")` detection (previously missed entirely), plus
  `require.resolve("pkg")` and TypeScript `import x = require("pkg")`.
- `tsconfig.json` / `jsconfig.json` path-alias support: `paths` patterns
  (wildcard and exact), `baseUrl` resolution, and `extends` chains
  (relative and package extends). Aliased imports are treated as local.
- Node package.json `imports` field support (`#utils`, `#lib/*`).
- Monorepo support: dependencies declared in the workspace root, sibling
  workspace packages (npm/yarn `workspaces`, `pnpm-workspace.yaml`), and
  self-references by package name are no longer flagged.
- Python: full 3.11/3.12 standard-library list; declared distributions in
  `requirements*.txt`, `pyproject.toml`, `Pipfile`, and `setup.cfg` count
  as verified, including import/distribution name mismatches
  (`cv2` → `opencv-python`, `PIL` → `Pillow`, `yaml` → `PyYAML`, …).
- Python: local modules, packages, namespace packages, and `src/` layouts
  are recognised; `__import__("pkg")` and `importlib.import_module("pkg")`
  are checked.
- "Did you mean …?" suggestions for near-miss (typosquat-like) names.
- **Scan Entire Workspace** now actually scans workspace files (up to
  500), not just open editors.
- Headless unit-test suite, ESLint/Prettier, and CI on Node 20 and 22.

### Fixed

- Imports mentioned inside comments, strings, template literals, regex
  literals (JS/TS) and comments, strings, docstrings (Python) are no
  longer flagged. Source is tokenised instead of regex-matched.
- Python: a wrong/unrunnable `importguard.pythonPath` no longer flags
  every third-party import; the checker stays quiet when the interpreter
  cannot be run. Interpreter probing is batched into one process and no
  longer goes through a shell.

## [0.0.2]

- README rewritten for users; extension icon added.

## [0.0.1]

- Initial release: JS/TS imports checked against the nearest
  `package.json`; Python imports checked against the configured
  interpreter with a small built-in stdlib list.
