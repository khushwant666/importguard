# Contributing to ImportGuard

Thanks for your interest in ImportGuard. Bug reports, false-alarm reports,
and pull requests are all welcome.

## Reporting a false alarm or a missed import

The most useful report includes:

- the exact import line that was (or was not) flagged,
- the relevant `package.json` / `tsconfig.json` / `requirements.txt` /
  `pyproject.toml` contents (trimmed to the relevant parts),
- your project layout if it's a monorepo (where the file lives relative to
  the manifests),
- the ImportGuard and VS Code versions.

A minimal reproduction beats a long description every time.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change. The checking logic lives in `src/core/` (pure,
   vscode-free); `src/checkers/` and `src/extension.ts` are the VS Code
   adapters. Keep new logic in `src/core/` so it stays unit-testable.
3. Add or update tests in `test/` — every bug fix should come with a
   regression test that fails without the fix.
4. Make sure everything passes locally:

   ```sh
   npm install
   npm run typecheck
   npm run lint
   npm test
   npm run build
   ```

5. Open the pull request with a clear description of the problem and the
   fix. CI runs typecheck, lint, tests, and build on Node 20 and 22.

**Only the maintainer ([@khushwant666](https://github.com/khushwant666))
merges pull requests.** Anyone may open a PR; merging, releasing, and
publishing to the Marketplace/Open VSX are maintainer-only. Please don't
bump the version in `package.json` in your PR — version bumps are done by
the maintainer at release time.

## Code style

- TypeScript, `strict` mode, no runtime dependencies (devDependencies for
  tooling are fine).
- Prettier formats the code (`npm run format`); ESLint must pass.
- Prefer staying quiet over guessing: a false alarm costs more trust than
  a missed edge case. When in doubt, document the limitation in the
  README instead of flagging.

## License note

ImportGuard is proprietary software (see [LICENSE](./LICENSE)). By
submitting a pull request you agree that your contribution may be included
in ImportGuard under the same terms.
