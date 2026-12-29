import assert from "node:assert/strict";
import { test } from "node:test";
import { extractJsImports } from "../src/core/jsImports";

const specs = (src: string): string[] =>
  extractJsImports(src).map((r) => r.specifier);

test("extracts static, side-effect, re-export, require, dynamic imports", () => {
  const src = [
    `import a from "alpha";`,
    `import { b } from 'beta/sub';`,
    `import "gamma";`,
    `export { c } from "delta";`,
    `export * as ns from "epsilon";`,
    `const f = require("zeta");`,
    `const g = await import("eta");`,
    "const h = await import(`theta`);",
    `import type { T } from "iota";`,
  ].join("\n");
  assert.deepEqual(specs(src), [
    "alpha",
    "beta/sub",
    "gamma",
    "delta",
    "epsilon",
    "zeta",
    "eta",
    "theta",
    "iota",
  ]);
});

test("does not flag imports in comments, strings, templates, regexes", () => {
  const src = [
    `// import x from "fake-one";`,
    `/* import y from "fake-two"; require("fake-three") */`,
    `const s = "import z from 'fake-four'";`,
    'const t = `import w from "fake-five"`;',
    `const re = /import\\("fake-six"\\)/;`,
    `/**`,
    ` * @example import v from "fake-seven";`,
    ` */`,
    `import real from "real-pkg";`,
  ].join("\n");
  assert.deepEqual(specs(src), ["real-pkg"]);
});

test("dynamic import inside template substitution is real code", () => {
  const src = 'const s = `${await import("inner-pkg")}`;';
  assert.deepEqual(specs(src), ["inner-pkg"]);
});

test("non-static specifiers are not reported (documented limitation)", () => {
  const src = [
    `const a = await import(name);`,
    `const b = await import("pkg-" + suffix);`,
    "const c = await import(`pkg-${suffix}`);",
    `const d = require(name);`,
  ].join("\n");
  assert.deepEqual(specs(src), []);
});

test("property access and JSX text do not produce imports", () => {
  const src = [
    `obj.import("not-a-package");`,
    `obj.require("also-not");`,
    `const el = <p>please import "jsx-text" now, don't panic</p>;`,
    `import real from "real-pkg";`,
  ].join("\n");
  assert.deepEqual(specs(src), ["real-pkg"]);
});

test("import.meta and export declarations are ignored", () => {
  const src = [
    `const url = import.meta.url;`,
    `export const x = "from";`,
    `export function f() { return "y"; }`,
  ].join("\n");
  assert.deepEqual(specs(src), []);
});

test("multi-line named imports and import-equals-require", () => {
  const src = [
    `import {`,
    `  a,`,
    `  b,`,
    `} from "multi-pkg";`,
    `import eq = require("eq-pkg");`,
  ].join("\n");
  assert.deepEqual(specs(src), ["multi-pkg", "eq-pkg"]);
});
