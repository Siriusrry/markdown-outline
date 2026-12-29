import * as vscode from 'vscode';
import { SourceOutlineView } from './sourceOutlineView';

export function activate(context: vscode.ExtensionContext): void {
  const sourceOutline = new SourceOutlineView(context.extensionUri);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      'markdownOutline.sourceView',
      sourceOutline,
      { webviewOptions: { retainContextWhenHidden: true } }
    ),
    vscode.commands.registerCommand('markdownOutline.refresh', () => {
      sourceOutline.scheduleRefresh();
    }),
    vscode.commands.registerCommand('markdownOutline.showSourceView', async () => {
      try {
        await vscode.commands.executeCommand('workbench.view.extension.markdownOutline');
      } catch {
        // The view can still be opened from the auxiliary bar if the command is unavailable.
      }
      sourceOutline.scheduleRefresh();
    }),
    vscode.window.onDidChangeActiveTextEditor(() => sourceOutline.scheduleRefresh()),
    vscode.window.tabGroups.onDidChangeTabs(() => sourceOutline.scheduleRefresh()),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === 'markdown') {
        sourceOutline.scheduleRefresh();
      }
    }),
    vscode.window.onDidChangeTextEditorSelection((event) => {
      if (event.textEditor.document.languageId === 'markdown') {
        sourceOutline.updateActiveHeading(event.selections[0]?.active.line);
      }
    }),
    sourceOutline
  );
}

export function deactivate(): void {}
