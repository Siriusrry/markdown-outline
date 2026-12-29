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
      sourceOutline.scheduleRefresh(true);
    }),
    vscode.commands.registerCommand('markdownOutline.showSourceView', async () => {
      try {
        await vscode.commands.executeCommand('markdownOutline.sourceView.focus');
      } catch {
        // View can still be opened from Explorer if the focus command is unavailable.
      }
      sourceOutline.scheduleRefresh(true);
    }),
    vscode.window.onDidChangeActiveTextEditor(() => sourceOutline.scheduleRefresh()),
    vscode.window.onDidChangeVisibleTextEditors(() => sourceOutline.scheduleRefresh()),
    vscode.window.tabGroups.onDidChangeTabs(() => sourceOutline.scheduleRefresh()),
    vscode.window.tabGroups.onDidChangeTabGroups(() => sourceOutline.scheduleRefresh()),
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.languageId === 'markdown' || event.document.languageId === 'mdx') {
        sourceOutline.scheduleRefresh();
      }
    }),
    vscode.workspace.onDidOpenTextDocument((document) => {
      if (document.languageId === 'markdown' || document.languageId === 'mdx') {
        sourceOutline.scheduleRefresh();
      }
    }),
    vscode.workspace.onDidCloseTextDocument((document) => {
      sourceOutline.evictDocumentCache(document.uri);
    }),
    vscode.workspace.onDidDeleteFiles((event) => {
      event.files.forEach((uri) => sourceOutline.evictDocumentCache(uri));
      sourceOutline.scheduleRefresh();
    }),
    vscode.workspace.onDidRenameFiles((event) => {
      event.files.forEach((entry) => sourceOutline.evictDocumentCache(entry.oldUri));
      sourceOutline.scheduleRefresh();
    }),
    vscode.window.onDidChangeTextEditorSelection((event) => {
      sourceOutline.handleEditorSelection(event.textEditor);
    }),
    sourceOutline
  );
}

export function deactivate(): void {}
