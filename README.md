# ImportGuard

AI assistants love to invent packages. You ask Copilot, Claude, or Cursor for
some functionality, it confidently writes
`import { magic } from "super-cool-utils"`, and that package simply doesn't
exist. You don't find out until `npm install` fails — or worse, until you
install a typosquatted package with a similar name that someone planted on
purpose.

ImportGuard checks every import in your file against what's actually declared
in your project (and, for Python, what's installed in your environment) and
warns you about anything that doesn't line up. It runs the moment you open or
save a file, so made-up imports get caught before they cost you.

## Install

Install **ImportGuard** from the
[Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=khushwant-r.importguard),
or search for "ImportGuard" in the VS Code Extensions view
(`Ctrl+Shift+X` / `Cmd+Shift+X`). It also works in VS Code forks that use the
same marketplace or Open VSX.

Requires VS Code 1.85 or newer. There is nothing else to install: the
extension has no runtime dependencies.

## What it catches

**JavaScript / TypeScript / Angular / JSX / TSX** — `import ... from`,
side-effect `import "pkg"`, `export ... from` (re-exports), dynamic
`import("pkg")`, and `require("pkg")` / `require.resolve("pkg")` that point
to a package not declared in your project. It understands:

- scoped packages (`@scope/pkg`) and subpaths (`pkg/sub/path`),
- Node built-ins, with or without the `node:` prefix,
- `tsconfig.json` / `jsconfig.json` path aliases (`paths`, `baseUrl`,
  `extends` chains, including package extends like `@tsconfig/node20`),
- Node's package.json `imports` field (`#utils`, `#lib/*`),
- monorepos: dependencies declared in the workspace root, imports of
  sibling workspace packages (npm/yarn `workspaces` and
  `pnpm-workspace.yaml`), and self-references by your own package name,
- `import type` satisfied by a declared `@types/...` package,
- near-miss names: if an undeclared import is one or two edits away from a
  declared package, the warning suggests it ("did you mean `react`?").

Imports written inside comments, strings, template literals, or regex
literals are **not** flagged — source is tokenised, not regex-matched.

**Python** — `import` and `from ... import` statements, plus
`__import__("pkg")` and `importlib.import_module("pkg")`, for modules that
are not standard library, not local project modules, not declared in
`requirements*.txt` / `pyproject.toml` / `Pipfile` / `setup.cfg`, and not
present in your configured interpreter. It understands:

- the full Python 3.11/3.12 standard library,
- import-name vs distribution-name mismatches (`cv2` → `opencv-python`,
  `PIL` → `Pillow`, `yaml` → `PyYAML`, `sklearn` → `scikit-learn`, …),
- local modules, packages, PEP 420 namespace packages, and `src/` layouts,
- relative imports (`from . import x`), which are always local.

Imports inside comments, strings, and docstrings are not flagged.

Anything suspicious gets a warning underline and an entry in the Problems
panel (`Ctrl+Shift+M` / `Cmd+Shift+M`).

## How to use it

There's nothing to configure. Open a JavaScript, TypeScript, or Python file
and ImportGuard scans it automatically — on open and on every save.

To scan on demand, open the Command Palette (`Ctrl+Shift+P` /
`Cmd+Shift+P`) and run:

- **ImportGuard: Scan Current File**
- **ImportGuard: Scan Entire Workspace** (up to 500 JS/TS/Python files,
  excluding `node_modules`)

For Python, point ImportGuard at the interpreter your project actually uses
(your virtualenv) via the `importguard.pythonPath` setting, so the checks
match your real environment.

## Settings

- `importguard.enableOnSave` — scan automatically on save (on by default).
  Files are always scanned when opened.
- `importguard.pythonPath` — the Python interpreter used to verify imports
  (default `python3`; on Windows you'll usually want `python` or the full
  path to your venv, e.g. `${workspaceFolder}/.venv/Scripts/python.exe` —
  note the setting is a plain path, so write the full path out).

## Limitations

Honest list, so there are no surprises:

- **Non-literal specifiers are not checked.** `import(name)`,
  `import("pkg-" + x)`, ``import(`pkg-${x}`)``, and `require(name)` cannot
  be verified statically, so ImportGuard stays silent rather than guessing.
- **JS/TS checks are declaration-based, not registry-based.** ImportGuard
  verifies imports against your `package.json` files; it does not ask npm
  whether a package exists. An undeclared-but-real package is flagged until
  you declare it — that is deliberate, because "AI suggested it, just
  install it" is exactly the moment to stop and check.
- If there is **no `package.json`** anywhere up the tree, JS/TS files are
  not checked (nothing to verify against).
- Aliases defined only in bundler config (webpack/Vite `resolve.alias`)
  are not read; declare them in `tsconfig.json`/`jsconfig.json` `paths`
  too. The common conventions `@/`, `~/`, and `src/` are always treated as
  local aliases.
- A `paths` alias that matches is treated as local even if its target file
  is missing — a broken alias target is a different problem from a
  hallucinated package.
- **Python:** if the configured interpreter cannot be run at all,
  unverifiable imports are not flagged (rather than flagging everything).
  Check `importguard.pythonPath` if Python warnings never appear.
  `__import__` inside an f-string expression is not detected.
- `/// <reference types="..." />` comments are not checked.

## Development

```sh
npm install
npm run typecheck   # tsc --noEmit (src + tests)
npm run lint        # ESLint + Prettier check
npm test            # headless unit tests (node:test, no VS Code needed)
npm run build       # compile to out/
```

The checking logic lives in `src/core/` as pure, vscode-free modules; the
files in `src/checkers/` are thin adapters that turn findings into VS Code
diagnostics. That split is what makes the test suite runnable headlessly.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for how to propose changes and
[CHANGELOG.md](./CHANGELOG.md) for release history.

## Support

If ImportGuard caught a bad import before it bit you, consider giving it a
⭐ on [GitHub](https://github.com/khushwant666/importguard) and a review on
the VS Code Marketplace!

## License

Proprietary — all rights reserved. See [LICENSE](./LICENSE).
