import * as vscode from "vscode";
import { checkPythonSource } from "../core/pythonCheck";
import { probePythonModules } from "../core/pythonProbe";
import { findingsToDiagnostics, workspaceRootFor } from "./node";

/**
 * Scan a Python document for imports that aren't stdlib, aren't local
 * project modules, aren't declared distributions, and can't be found by
 * the configured interpreter.
 */
export async function checkPythonFile(
  document: vscode.TextDocument
): Promise<vscode.Diagnostic[]> {
  const config = vscode.workspace.getConfiguration("importguard");
  const pythonPath = config.get<string>("pythonPath", "python3");

  const findings = await checkPythonSource(
    document.getText(),
    document.uri.fsPath,
    {
      workspaceRoot: workspaceRootFor(document),
      modulesExist: (names) => probePythonModules(pythonPath, names),
    }
  );
  return findingsToDiagnostics(document, findings);
}
