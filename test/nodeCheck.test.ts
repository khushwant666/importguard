import assert from "node:assert/strict";
import * as path from "path";
import { test } from "node:test";
import { checkNodeSource } from "../src/core/nodeCheck";
import { makeProject, pkgJson } from "./helpers";

const roots = (src: string, file: string, root?: string): string[] =>
  checkNodeSource(src, file, { workspaceRoot: root }).map((f) => f.rootName);

test("declared, builtin, relative imports pass; hallucinated flagged", () => {
  const root = makeProject({
    "package.json": pkgJson({
      name: "app",
      dependencies: { react: "^18.0.0", "@scope/lib": "^1.0.0" },
    }),
    "src/index.ts": "",
  });
  const file = path.join(root, "src/index.ts");
  const src = [
    `import React from "react";`,
    `import { x } from "@scope/lib/sub";`,
    `import fs from "node:fs";`,
    `import path from "path";`,
    `import * as vscode from "vscode";`,
    `import local from "./local";`,
    `import magic from "super-cool-utils";`,
    `import typo from "raect";`,
  ].join("\n");
  const findings = checkNodeSource(src, file, { workspaceRoot: root });
  assert.deepEqual(
    findings.map((f) => f.rootName),
    ["super-cool-utils", "raect"]
  );
  assert.match(findings[1].message, /did you mean "react"/);
});

test("tsconfig path aliases (wildcard, exact, extends, baseUrl) pass", () => {
  const root = makeProject({
    "package.json": pkgJson({ name: "app", dependencies: {} }),
    "tsconfig.base.json": `{
      // comment in JSONC must be tolerated
      "compilerOptions": {
        "baseUrl": "./src",
        "paths": {
          "@app/*": ["src/app/*"],
          "@lib": ["src/lib/index.ts"],
          "~components/*": ["src/components/*"],
        },
      },
    }`,
    "tsconfig.json": `{ "extends": "./tsconfig.base.json", "compilerOptions": {} }`,
    "src/index.ts": "",
    "src/utils/helper.ts": "export {};",
  });
  const file = path.join(root, "src/index.ts");
  const src = [
    `import a from "@app/feature";`,
    `import b from "@lib";`,
    `import c from "~components/Button";`,
    `import d from "utils/helper";`, // resolves under baseUrl
    `import e from "totally-fake-pkg";`,
  ].join("\n");
  assert.deepEqual(roots(src, file, root), ["totally-fake-pkg"]);
});

test("jsconfig aliases pass", () => {
  const root = makeProject({
    "package.json": pkgJson({ name: "app", dependencies: {} }),
    "jsconfig.json": pkgJson({
      compilerOptions: { baseUrl: ".", paths: { "#ui/*": ["src/ui/*"] } },
    }),
    "src/index.js": "",
  });
  const src = `import Button from "#ui/Button";`;
  assert.deepEqual(roots(src, path.join(root, "src/index.js"), root), []);
});

test("package.json imports field (#...) resolves, unknown # flagged", () => {
  const root = makeProject({
    "package.json": pkgJson({
      name: "app",
      imports: { "#utils": "./src/utils.js", "#lib/*": "./src/lib/*.js" },
      dependencies: {},
    }),
    "src/index.js": "",
  });
  const file = path.join(root, "src/index.js");
  const src = [
    `import { u } from "#utils";`,
    `import { v } from "#lib/thing";`,
    `import { w } from "#nope";`,
  ].join("\n");
  assert.deepEqual(roots(src, file, root), ["#nope"]);
});

test("dynamic import, require, re-export of undeclared packages flagged", () => {
  const root = makeProject({
    "package.json": pkgJson({ name: "app", dependencies: { react: "^18" } }),
    "src/index.ts": "",
  });
  const file = path.join(root, "src/index.ts");
  const src = [
    `const a = await import("fake-dynamic");`,
    `const b = require("fake-required");`,
    `export { c } from "fake-reexport";`,
    `const d = await import("react");`,
    `const e = await import(name);`, // non-static: not flagged
  ].join("\n");
  const findings = checkNodeSource(src, file, { workspaceRoot: root });
  assert.deepEqual(
    findings.map((f) => [f.rootName, f.kind]),
    [
      ["fake-dynamic", "dynamic-import"],
      ["fake-required", "require"],
      ["fake-reexport", "re-export"],
    ]
  );
});

test("workspace siblings, self-import, root deps pass (monorepo)", () => {
  const root = makeProject({
    "package.json": pkgJson({
      name: "monorepo-root",
      private: true,
      workspaces: ["packages/*"],
      dependencies: { lodash: "^4.0.0" },
    }),
    "packages/ui/package.json": pkgJson({ name: "@acme/ui", version: "1.0.0" }),
    "packages/app/package.json": pkgJson({
      name: "@acme/app",
      dependencies: { react: "^18" },
      exports: { ".": "./index.js" },
    }),
    "packages/app/src/index.ts": "",
  });
  const file = path.join(root, "packages/app/src/index.ts");
  const src = [
    `import { Button } from "@acme/ui";`, // workspace sibling, not declared
    `import { thing } from "@acme/app/internal";`, // self-reference
    `import _ from "lodash";`, // declared at workspace root
    `import React from "react";`, // declared in nearest manifest
    `import fake from "acme-fake";`,
  ].join("\n");
  assert.deepEqual(roots(src, file, root), ["acme-fake"]);
  // Also without a known workspace root (stop at the workspaces manifest).
  assert.deepEqual(roots(src, file), ["acme-fake"]);
});

test("pnpm workspace siblings pass", () => {
  const root = makeProject({
    "package.json": pkgJson({ name: "root", private: true }),
    "pnpm-workspace.yaml": "packages:\n  - 'packages/*'\n",
    "packages/core/package.json": pkgJson({ name: "@acme/core" }),
    "packages/web/package.json": pkgJson({
      name: "@acme/web",
      dependencies: {},
    }),
    "packages/web/src/index.ts": "",
  });
  const file = path.join(root, "packages/web/src/index.ts");
  assert.deepEqual(roots(`import { x } from "@acme/core";`, file, root), []);
});

test("comment/string imports pass, real hallucinated import flagged", () => {
  const root = makeProject({
    "package.json": pkgJson({ name: "app", dependencies: {} }),
    "src/index.ts": "",
  });
  const file = path.join(root, "src/index.ts");
  const src = [
    `// import x from "fake-in-comment";`,
    `const doc = "import y from 'fake-in-string'";`,
    `import z from "fake-for-real";`,
  ].join("\n");
  assert.deepEqual(roots(src, file, root), ["fake-for-real"]);
});

test("no package.json up the tree: stays quiet", () => {
  const root = makeProject({ "src/index.ts": "" });
  const file = path.join(root, "src/index.ts");
  assert.deepEqual(roots(`import x from "anything";`, file, root), []);
});

test("import type satisfied by @types package", () => {
  const root = makeProject({
    "package.json": pkgJson({
      name: "app",
      devDependencies: { "@types/lodash": "^4" },
    }),
    "src/index.ts": "",
  });
  const file = path.join(root, "src/index.ts");
  assert.deepEqual(
    roots(`import type { LoDashStatic } from "lodash";`, file, root),
    []
  );
  // A runtime import is not satisfied by types alone.
  assert.deepEqual(roots(`import _ from "lodash";`, file, root), ["lodash"]);
});
