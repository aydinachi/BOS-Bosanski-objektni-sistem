import * as vscode from 'vscode';
import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

interface BosDiagnosticJson {
  level?: string;
  stage?: string;
  code?: string;
  line?: number;
  column?: number;
  message?: string;
}

interface BosCompilerJson {
  ok?: boolean;
  compileNote?: string;
  artifactPath?: string;
  diagnostics?: BosDiagnosticJson[];
}

let diagnosticCollection: vscode.DiagnosticCollection;
let bosTerminal: vscode.Terminal | undefined;

function resolveCompilerPath(doc?: vscode.TextDocument): string | null {
  const config = vscode.workspace.getConfiguration('bos');
  let raw = config.get<string>('compilerPath', '').trim();
  if (!raw) return null;

  // Strip accidental surrounding quotes pasted by user
  if (
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith("'") && raw.endsWith("'"))
  ) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return null;

  const wsFolder =
    (doc ? vscode.workspace.getWorkspaceFolder(doc.uri) : undefined) ??
    vscode.workspace.workspaceFolders?.[0];

  if (wsFolder) {
    raw = raw.replace(/\$\{workspaceFolder\}/g, wsFolder.uri.fsPath);
  }

  let resolved = raw;
  if (!path.isAbsolute(resolved)) {
    const baseDir = wsFolder?.uri.fsPath ?? (doc ? path.dirname(doc.uri.fsPath) : undefined);
    if (baseDir) {
      resolved = path.resolve(baseDir, resolved);
    }
  }

  if (!fs.existsSync(resolved)) {
    return null;
  }
  try {
    if (fs.statSync(resolved).isDirectory()) {
      return null;
    }
  } catch {
    return null;
  }
  return resolved;
}

async function promptConfigureCompiler(reason: string): Promise<void> {
  const choice = await vscode.window.showWarningMessage(reason, 'Otvori postavke');
  if (choice === 'Otvori postavke') {
    await vscode.commands.executeCommand('workbench.action.openSettings', 'bos.compilerPath');
  }
}

function runCompilerJson(
  compilerPath: string,
  args: string[],
  cwd: string
): Promise<BosCompilerJson> {
  return new Promise((resolve, reject) => {
    execFile(
      compilerPath,
      args,
      { cwd, timeout: 10000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = (stdout || '').trim();
        if (out) {
          try {
            resolve(JSON.parse(out) as BosCompilerJson);
            return;
          } catch {
            // fall through to error handling
          }
        }
        if (err) {
          reject(new Error((stderr || '').trim() || err.message));
          return;
        }
        reject(new Error('Kompajler nije vratio validan JSON izlaz.'));
      }
    );
  });
}

function mapDiagnostics(doc: vscode.TextDocument, items: BosDiagnosticJson[]): vscode.Diagnostic[] {
  const result: vscode.Diagnostic[] = [];
  for (const item of items) {
    const lineIdx = Math.min(Math.max(0, (item.line ?? 1) - 1), Math.max(0, doc.lineCount - 1));
    const lineObj = doc.lineAt(lineIdx);
    const lineText = lineObj.text;

    let startChar = Math.max(0, (item.column ?? 1) - 1);
    if (startChar > lineText.length) {
      startChar = Math.min(lineObj.firstNonWhitespaceCharacterIndex, lineText.length);
    }

    let endChar = startChar;
    const rest = lineText.slice(startChar);
    const tokenMatch = rest.match(/^[a-zA-Z0-9_čćžšđČĆŽŠĐ]+|^"[^"]*"?|^[^\s]+/);
    if (tokenMatch && tokenMatch[0].length > 0) {
      endChar = startChar + tokenMatch[0].length;
    } else {
      endChar = Math.min(lineText.length, startChar + 1);
    }
    if (endChar <= startChar && lineText.length > 0) {
      startChar = lineObj.firstNonWhitespaceCharacterIndex;
      endChar = lineText.length;
    }

    const range = new vscode.Range(lineIdx, startChar, lineIdx, endChar);
    const severity =
      item.level === 'upozorenje'
        ? vscode.DiagnosticSeverity.Warning
        : vscode.DiagnosticSeverity.Error;

    const stagePrefix = item.stage ? `${item.stage}: ` : '';
    const diag = new vscode.Diagnostic(range, `${stagePrefix}${item.message ?? 'Greška'}`, severity);
    diag.source = 'BOS';
    if (item.code) {
      diag.code = item.code;
    }
    result.push(diag);
  }
  return result;
}

async function verifyDocument(doc: vscode.TextDocument, interactive: boolean): Promise<boolean> {
  if (doc.languageId !== 'bos') return false;
  if (doc.isUntitled) {
    if (interactive) {
      await vscode.window.showWarningMessage('Prvo snimite .bos fajl na disk prije provjere.');
    }
    return false;
  }

  const compilerPath = resolveCompilerPath(doc);
  if (!compilerPath) {
    diagnosticCollection.delete(doc.uri);
    if (interactive) {
      const configured = vscode.workspace
        .getConfiguration('bos')
        .get<string>('compilerPath', '')
        .trim();
      const msg = configured
        ? `BOS kompajler nije pronađen na putanji '${configured}'. Provjerite postavku bos.compilerPath.`
        : 'Putanja do BOS kompajlera (bos.compilerPath) još nije podešena u postavkama.';
      await promptConfigureCompiler(msg);
    }
    return false;
  }

  if (interactive && doc.isDirty) {
    await doc.save();
  }

  try {
    const res = await runCompilerJson(
      compilerPath,
      ['provjeri', doc.uri.fsPath, '--json'],
      path.dirname(doc.uri.fsPath)
    );
    const diags = mapDiagnostics(doc, res.diagnostics ?? []);
    diagnosticCollection.set(doc.uri, diags);
    if (interactive) {
      if (diags.length === 0 && res.ok) {
        await vscode.window.showInformationMessage('BOS provjera uspješna: nema grešaka u kodu.');
      } else {
        await vscode.window.showErrorMessage(`BOS provjera: pronađeno ${diags.length} grešaka.`);
      }
    }
    return Boolean(res.ok);
  } catch (err) {
    if (interactive) {
      await vscode.window.showErrorMessage(
        `Greška pri pokretanju BOS kompajlera: ${err instanceof Error ? err.message : String(err)}`
      );
    }
    return false;
  }
}

function formatTerminalCommand(compilerPath: string, args: string[]): string {
  const quote = (val: string) => `"${val.replace(/"/g, '\\"')}"`;
  const cmdPart = [quote(compilerPath), ...args.map(quote)].join(' ');
  const shellName = path.basename(vscode.env.shell || '').toLowerCase();
  if (process.platform === 'win32' && (shellName.includes('powershell') || shellName.includes('pwsh'))) {
    return `& ${cmdPart}`;
  }
  return cmdPart;
}

function getOrCreateBosTerminal(): vscode.Terminal {
  if (bosTerminal && bosTerminal.exitStatus === undefined) {
    const stillOpen = vscode.window.terminals.includes(bosTerminal);
    if (stillOpen) return bosTerminal;
  }
  bosTerminal = vscode.window.createTerminal('BOS');
  return bosTerminal;
}

async function runActiveBosFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'bos') {
    await vscode.window.showWarningMessage('Otvorite .bos datoteku da biste je pokrenuli.');
    return;
  }
  const doc = editor.document;
  if (doc.isUntitled) {
    await vscode.window.showWarningMessage('Snimite .bos fajl na disk prije pokretanja.');
    return;
  }
  if (doc.isDirty) {
    const saved = await doc.save();
    if (!saved) return;
  }

  const compilerPath = resolveCompilerPath(doc);
  if (!compilerPath) {
    const configured = vscode.workspace
      .getConfiguration('bos')
      .get<string>('compilerPath', '')
      .trim();
    const msg = configured
      ? `BOS kompajler nije pronađen na putanji '${configured}'. Provjerite postavku bos.compilerPath.`
      : 'Putanja do BOS kompajlera (bos.compilerPath) još nije podešena u postavkama.';
    await promptConfigureCompiler(msg);
    return;
  }

  // Refresh inline compiler diagnostics in background while running in terminal
  void verifyDocument(doc, false);

  const term = getOrCreateBosTerminal();
  term.show(false);
  term.sendText(formatTerminalCommand(compilerPath, ['pokreni', doc.uri.fsPath]), true);
}

async function compileActiveBosFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || editor.document.languageId !== 'bos') {
    await vscode.window.showWarningMessage('Otvorite .bos datoteku za prevođenje.');
    return;
  }
  const doc = editor.document;
  if (doc.isUntitled) {
    await vscode.window.showWarningMessage('Snimite .bos fajl na disk prije prevođenja.');
    return;
  }
  if (doc.isDirty) {
    await doc.save();
  }

  const compilerPath = resolveCompilerPath(doc);
  if (!compilerPath) {
    await promptConfigureCompiler(
      'Putanja do BOS kompajlera (bos.compilerPath) nije podešena ili fajl nije pronađen.'
    );
    return;
  }

  try {
    const res = await runCompilerJson(
      compilerPath,
      ['prevedi', doc.uri.fsPath, '--json'],
      path.dirname(doc.uri.fsPath)
    );
    const diags = mapDiagnostics(doc, res.diagnostics ?? []);
    diagnosticCollection.set(doc.uri, diags);
    if (res.ok) {
      await vscode.window.showInformationMessage(
        res.compileNote || 'Uspješno prevedeno u binarni .bosb bajtkod.'
      );
    } else {
      await vscode.window.showErrorMessage(
        `Prevođenje nije uspjelo (${diags.length} grešaka). Pogledajte Problems panel.`
      );
    }
  } catch (err) {
    await vscode.window.showErrorMessage(
      `Greška pri prevođenju: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export function activate(context: vscode.ExtensionContext): void {
  diagnosticCollection = vscode.languages.createDiagnosticCollection('bos');
  context.subscriptions.push(diagnosticCollection);

  context.subscriptions.push(
    vscode.commands.registerCommand('bos.pokreni', () => void runActiveBosFile()),
    vscode.commands.registerCommand('bos.provjeri', () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) {
        void verifyDocument(editor.document, true);
      }
    }),
    vscode.commands.registerCommand('bos.prevedi', () => void compileActiveBosFile()),
    vscode.commands.registerCommand('bos.otvoriPostavke', () =>
      vscode.commands.executeCommand('workbench.action.openSettings', 'bos.compilerPath')
    )
  );

  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((doc) => {
      if (doc.languageId !== 'bos') return;
      const checkOnSave = vscode.workspace
        .getConfiguration('bos')
        .get<boolean>('checkOnSave', true);
      if (checkOnSave) {
        void verifyDocument(doc, false);
      }
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => {
      if (doc.languageId !== 'bos') return;
      const checkOnOpen = vscode.workspace
        .getConfiguration('bos')
        .get<boolean>('checkOnOpen', true);
      if (checkOnOpen) {
        void verifyDocument(doc, false);
      }
    }),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      if (doc.languageId === 'bos') {
        diagnosticCollection.delete(doc.uri);
      }
    }),
    vscode.workspace.onDidChangeConfiguration((ev) => {
      if (ev.affectsConfiguration('bos.compilerPath')) {
        for (const doc of vscode.workspace.textDocuments) {
          if (doc.languageId === 'bos') {
            void verifyDocument(doc, false);
          }
        }
      }
    })
  );

  for (const doc of vscode.workspace.textDocuments) {
    if (doc.languageId === 'bos') {
      const checkOnOpen = vscode.workspace
        .getConfiguration('bos')
        .get<boolean>('checkOnOpen', true);
      if (checkOnOpen) {
        void verifyDocument(doc, false);
      }
    }
  }
}

export function deactivate(): void {
  diagnosticCollection?.dispose();
}
