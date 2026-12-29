import * as vscode from "vscode";
import { checkNodeSource } from "../core/nodeCheck";
import { Finding } from "../core/types";

export function findingsToDiagnostics(
  document: vscode.TextDocument,
  findings: Finding[]
): vscode.Diagnostic[] {
  return findings.map((finding) => {
    const range = new vscode.Range(
      document.positionAt(finding.start),
      document.positionAt(finding.end)
    );
    const diagnostic = new vscode.Diagnostic(
      range,
      finding.message,
      vscode.DiagnosticSeverity.Warning
    );
    diagnostic.source = "ImportGuard";
    diagnostic.code = finding.kind;
    return diagnostic;
  });
}

export function workspaceRootFor(
  document: vscode.TextDocument
): string | undefined {
  return vscode.workspace.getWorkspaceFolder(document.uri)?.uri.fsPath;
}

/**
 * Scan a JS/TS/Angular document for imports that aren't declared in
 * package.json (nearest or workspace root), aren't Node built-ins, aren't
 * tsconfig/jsconfig path aliases, and aren't workspace/self packages.
 */
export function checkNodeFile(
  document: vscode.TextDocument
): vscode.Diagnostic[] {
  const findings = checkNodeSource(document.getText(), document.uri.fsPath, {
    workspaceRoot: workspaceRootFor(document),
  });
  return findingsToDiagnostics(document, findings);
}
