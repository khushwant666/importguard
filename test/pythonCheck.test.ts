import assert from "node:assert/strict";
import * as path from "path";
import { test } from "node:test";
import { extractPythonImports } from "../src/core/pythonImports";
import { checkPythonSource } from "../src/core/pythonCheck";
import { makeProject } from "./helpers";

const noInterpreter = async (): Promise<Set<string>> => new Set<string>();

test("extraction ignores comments, strings, docstrings", () => {
  const src = [
    `# import fake_one`,
    `"""Module docstring.`,
    ``,
    `import fake_two`,
    `from fake_three import thing`,
    `"""`,
    `s = "import fake_four"`,
    `t = 'from fake_five import x'`,
    `import os, sys`,
    `from collections import OrderedDict`,
    `from . import sibling`,
    `from ..pkg import other`,
  ].join("\n");
  assert.deepEqual(
    extractPythonImports(src).map((r) => r.specifier),
    ["os", "sys", "collections"]
  );
});

test("extraction handles aliases, parens, semicolons, dynamic import", () => {
  const src = [
    `import numpy as np, pandas.core.frame as pf; import json`,
    `from typing import (`,
    `    Any,`,
    `    Dict,`,
    `)`,
    `mod = __import__("importlib")`,
    `other = importlib.import_module("pkgutil")`,
    `dynamic = __import__(name)`,
  ].join("\n");
  assert.deepEqual(
    extractPythonImports(src).map((r) => r.specifier),
    ["numpy", "pandas", "json", "typing", "importlib", "pkgutil"]
  );
});

test("full stdlib passes, including modules missing from the old list", async () => {
  const root = makeProject({ "main.py": "" });
  const src = [
    `import tomllib`,
    `import zoneinfo`,
    `import graphlib`,
    `import dataclasses`,
    `from http.server import BaseHTTPRequestHandler`,
    `import distutils`, // removed in 3.12, still valid on <=3.11
    `import totally_fake_module_xyz`,
  ].join("\n");
  const findings = await checkPythonSource(src, path.join(root, "main.py"), {
    workspaceRoot: root,
    modulesExist: noInterpreter,
  });
  assert.deepEqual(
    findings.map((f) => f.rootName),
    ["totally_fake_module_xyz"]
  );
});

test("cv2 passes when opencv-python is declared (name mismatch)", async () => {
  const root = makeProject({
    "requirements.txt":
      "opencv-python-headless>=4.8\nPillow\nPyYAML\nscikit-learn\n",
    "main.py": "",
  });
  const src = [
    `import cv2`,
    `from PIL import Image`,
    `import yaml`,
    `import sklearn`,
  ].join("\n");
  const findings = await checkPythonSource(src, path.join(root, "main.py"), {
    workspaceRoot: root,
    modulesExist: noInterpreter,
  });
  assert.deepEqual(findings, []);
});

test("pyproject dependencies are recognised", async () => {
  const root = makeProject({
    "pyproject.toml": [
      `[project]`,
      `name = "demo"`,
      `dependencies = [`,
      `  "requests>=2.31",`,
      `  "python-dotenv",`,
      `]`,
    ].join("\n"),
    "main.py": "",
  });
  const src = `import requests\nfrom dotenv import load_dotenv\n`;
  const findings = await checkPythonSource(src, path.join(root, "main.py"), {
    workspaceRoot: root,
    modulesExist: noInterpreter,
  });
  assert.deepEqual(findings, []);
});

test("local modules, packages, namespace packages, src layout pass", async () => {
  const root = makeProject({
    "main.py": "",
    "helpers.py": "",
    "mypkg/__init__.py": "",
    "namespace_pkg/sub.py": "", // no __init__.py: PEP 420 namespace package
    "src/srclib/__init__.py": "",
  });
  const src = [
    `import helpers`,
    `import mypkg`,
    `from namespace_pkg import sub`,
    `import srclib`,
    `import hallucinated_pkg_xyz`,
  ].join("\n");
  const findings = await checkPythonSource(src, path.join(root, "main.py"), {
    workspaceRoot: root,
    modulesExist: noInterpreter,
  });
  assert.deepEqual(
    findings.map((f) => f.rootName),
    ["hallucinated_pkg_xyz"]
  );
});

test("installed-but-undeclared module passes via interpreter probe", async () => {
  const root = makeProject({ "main.py": "" });
  const findings = await checkPythonSource(
    `import some_installed_pkg\nimport fake_pkg_xyz\n`,
    path.join(root, "main.py"),
    {
      workspaceRoot: root,
      modulesExist: async () => new Set(["some_installed_pkg"]),
    }
  );
  assert.deepEqual(
    findings.map((f) => f.rootName),
    ["fake_pkg_xyz"]
  );
});

test("unusable interpreter: stays quiet instead of flagging everything", async () => {
  const root = makeProject({ "main.py": "" });
  const findings = await checkPythonSource(
    `import requests\nimport fake_pkg_xyz\n`,
    path.join(root, "main.py"),
    { workspaceRoot: root, modulesExist: async () => undefined }
  );
  assert.deepEqual(findings, []);
});

import { probePythonModules } from "../src/core/pythonProbe";

test("interpreter probe against a real python3 (skips if unavailable)", async (t) => {
  const found = await probePythonModules("python3", [
    "json",
    "definitely_not_a_real_module_xyz",
  ]);
  if (found === undefined) {
    t.skip("python3 not available");
    return;
  }
  assert.ok(found.has("json"));
  assert.ok(!found.has("definitely_not_a_real_module_xyz"));
  const missing = await probePythonModules("python3-does-not-exist-xyz", [
    "json",
  ]);
  assert.equal(missing, undefined);
});
