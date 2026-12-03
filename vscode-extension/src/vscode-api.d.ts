declare module 'vscode' {
  export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3,
  }

  export class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number);
  }

  export class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(start: Position, end: Position);
    constructor(startLine: number, startCharacter: number, endLine: number, endCharacter: number);
  }

  export class Diagnostic {
    range: Range;
    message: string;
    severity: DiagnosticSeverity;
    source?: string;
    code?: string | number;
    constructor(range: Range, message: string, severity?: DiagnosticSeverity);
  }

  export interface Uri {
    readonly fsPath: string;
    toString(): string;
  }

  export interface TextLine {
    readonly text: string;
    readonly firstNonWhitespaceCharacterIndex: number;
  }

  export interface TextDocument {
    readonly uri: Uri;
    readonly languageId: string;
    readonly isUntitled: boolean;
    readonly isDirty: boolean;
    readonly lineCount: number;
    save(): Thenable<boolean>;
    lineAt(line: number): TextLine;
  }

  export interface TextEditor {
    readonly document: TextDocument;
  }

  export interface WorkspaceFolder {
    readonly uri: Uri;
  }

  export interface WorkspaceConfiguration {
    get<T>(section: string, defaultValue: T): T;
  }

  export interface Terminal {
    readonly name: string;
    readonly exitStatus: { code?: number } | undefined;
    show(preserveFocus?: boolean): void;
    sendText(text: string, addNewLine?: boolean): void;
  }

  export interface DiagnosticCollection {
    set(uri: Uri, diagnostics: readonly Diagnostic[] | undefined): void;
    delete(uri: Uri): void;
    clear(): void;
    dispose(): void;
  }

  export interface Disposable {
    dispose(): void;
  }

  export interface ExtensionContext {
    readonly subscriptions: { push(...items: Disposable[]): number };
  }

  export namespace languages {
    export function createDiagnosticCollection(name?: string): DiagnosticCollection;
  }

  export namespace workspace {
    export const workspaceFolders: readonly WorkspaceFolder[] | undefined;
    export function getConfiguration(section?: string): WorkspaceConfiguration;
    export function getWorkspaceFolder(uri: Uri): WorkspaceFolder | undefined;
    export function onDidSaveTextDocument(listener: (e: TextDocument) => unknown): Disposable;
    export function onDidOpenTextDocument(listener: (e: TextDocument) => unknown): Disposable;
    export function onDidCloseTextDocument(listener: (e: TextDocument) => unknown): Disposable;
    export function onDidChangeConfiguration(listener: (e: { affectsConfiguration(section: string): boolean }) => unknown): Disposable;
    export const textDocuments: readonly TextDocument[];
  }

  export namespace window {
    export const activeTextEditor: TextEditor | undefined;
    export const terminals: readonly Terminal[];
    export function createTerminal(name: string): Terminal;
    export function showInformationMessage(message: string, ...items: string[]): Thenable<string | undefined>;
    export function showWarningMessage(message: string, ...items: string[]): Thenable<string | undefined>;
    export function showErrorMessage(message: string, ...items: string[]): Thenable<string | undefined>;
  }

  export namespace commands {
    export function registerCommand(command: string, callback: (...args: unknown[]) => unknown): Disposable;
    export function executeCommand<T = unknown>(command: string, ...rest: unknown[]): Thenable<T>;
  }

  export namespace env {
    export const shell: string;
  }
}
