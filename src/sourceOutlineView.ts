import * as vscode from 'vscode';
import * as crypto from 'node:crypto';
import { MarkdownHeading, parseMarkdownHeadings } from './headingParser';

interface NavigateMessage {
  type: 'navigate';
  line: number;
}

interface ReadyMessage {
  type: 'ready';
}

type SourceViewMessage = NavigateMessage | ReadyMessage;

export class SourceOutlineView implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private ready = false;
  private currentUri: vscode.Uri | undefined;
  private currentHeadings: MarkdownHeading[] = [];
  private refreshTimer: NodeJS.Timeout | undefined;

  public constructor(private readonly extensionUri: vscode.Uri) {}

  public resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    this.ready = false;
    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')]
    };
    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(async (message: SourceViewMessage) => {
      if (message.type === 'ready') {
        this.ready = true;
        await this.refresh();
        return;
      }
      if (message.type === 'navigate') {
        await this.navigateToLine(message.line);
      }
    });

    webviewView.onDidDispose(() => {
      this.view = undefined;
      this.ready = false;
    });

    void this.refresh();
  }

  public dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
  }

  public scheduleRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, 60);
  }

  public async refresh(): Promise<void> {
    const activeEditor = vscode.window.activeTextEditor;
    this.captureCurrentUri(activeEditor);

    const document = await this.getCurrentDocument();
    if (!document) {
      this.currentHeadings = [];
      this.post({ type: 'empty', message: '打开 Markdown 文件后显示目录' });
      return;
    }

    this.currentHeadings = parseMarkdownHeadings(document.getText());
    this.post({
      type: 'document',
      uri: document.uri.toString(),
      fileName: document.fileName.split(/[\\/]/).pop() ?? 'Markdown',
      headings: this.currentHeadings
    });
    this.updateActiveHeading(activeEditor?.document.uri.toString() === document.uri.toString()
      ? activeEditor.selection.active.line
      : undefined);
  }

  public updateActiveHeading(line?: number): void {
    if (line === undefined || !this.currentHeadings.length) {
      this.post({ type: 'active', id: undefined });
      return;
    }

    let active: MarkdownHeading | undefined;
    for (const heading of this.currentHeadings) {
      if (heading.line <= line) {
        active = heading;
      } else {
        break;
      }
    }
    this.post({ type: 'active', id: active?.id });
  }

  private async getCurrentDocument(): Promise<vscode.TextDocument | undefined> {
    if (!this.currentUri) {
      return undefined;
    }
    const openDocument = vscode.workspace.textDocuments.find(
      (candidate) => candidate.uri.toString() === this.currentUri?.toString()
    );
    if (openDocument?.languageId === 'markdown') {
      return openDocument;
    }
    try {
      const document = await vscode.workspace.openTextDocument(this.currentUri);
      return document.languageId === 'markdown' ? document : undefined;
    } catch {
      return undefined;
    }
  }

  private captureCurrentUri(activeEditor: vscode.TextEditor | undefined): void {
    // Markdown preview tabs may expose their source URI through the tab input.
    // Keep this structural so it also works when VS Code uses a webview input.
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input as { uri?: vscode.Uri } | undefined;
    if (input?.uri) {
      this.currentUri = input.uri;
      return;
    }

    const activeTabLabel = vscode.window.tabGroups.activeTabGroup.activeTab?.label?.trim();
    if (activeTabLabel) {
      const matches = vscode.workspace.textDocuments.filter((document) => {
        if (document.languageId !== 'markdown') return false;
        const fileName = document.fileName.split(/[\\/]/).pop() ?? '';
        const stem = fileName.replace(/\.md$/i, '');
        return activeTabLabel.includes(fileName) || activeTabLabel.includes(stem);
      });
      if (matches.length === 1) {
        this.currentUri = matches[0].uri;
        return;
      }
    }

    if (activeEditor?.document.languageId === 'markdown') {
      this.currentUri = activeEditor.document.uri;
      return;
    }

    this.currentUri = undefined;
  }

  private async navigateToLine(line: number): Promise<void> {
    const document = await this.getCurrentDocument();
    if (!document) {
      return;
    }
    const safeLine = Math.max(0, Math.min(line, document.lineCount - 1));
    const position = new vscode.Position(safeLine, 0);
    const editor = await vscode.window.showTextDocument(document, {
      preview: false,
      preserveFocus: false
    });
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(
      new vscode.Range(position, position),
      vscode.TextEditorRevealType.InCenterIfOutsideViewport
    );
  }

  private post(message: Record<string, unknown>): void {
    if (this.view && this.ready) {
      void this.view.webview.postMessage(message);
    }
  }

  private getHtml(webview: vscode.Webview): string {
    const nonce = crypto.randomBytes(16).toString('hex');
    const css = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'outline.css'));
    const ui = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'outline-ui.js'));
    const source = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, 'media', 'source-view.js'));
    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'`,
      `font-src ${webview.cspSource}`
    ].join('; ');

    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${css}">
</head>
<body>
  <div id="markdown-outline-root" class="markdown-outline-host markdown-outline-source"></div>
  <script nonce="${nonce}" src="${ui}"></script>
  <script nonce="${nonce}" src="${source}"></script>
</body>
</html>`;
  }
}
