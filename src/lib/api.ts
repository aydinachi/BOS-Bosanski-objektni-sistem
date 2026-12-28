export interface BosFile {
  name: string;
  size: number;
  updatedAt: string;
  content: string;
}

export interface BosToken {
  type: string;
  lexeme: string;
  line: number;
  column: number;
}

export interface BosDiagnostic {
  level: string;
  stage: string;
  code: string;
  file: string;
  line: number;
  column: number;
  message: string;
  formatted: string;
}

export interface BosExecuteResponse {
  ok: boolean;
  command: 'pokreni' | 'prevedi' | 'provjeri';
  backend: string;
  elapsedMs: number;
  stepsExecuted: number;
  output: string;
  compileNote: string;
  artifactName?: string;
  bytecodeSize?: number;
  bytecodeHexPreview?: string;
  bytecodeBase64?: string;
  ast: string;
  ir: string;
  tokens: BosToken[];
  diagnostics: BosDiagnostic[];
  error?: string;
}

export interface DebugFrame {
  functionName: string;
  line: number;
}

export interface DebugVariable {
  name: string;
  type: string;
  value: string;
}

export interface DebugPausedEvent {
  line: number;
  callStack: DebugFrame[];
  globals: DebugVariable[];
  locals: DebugVariable[];
}

export interface BosTestCase {
  name: string;
  passed: boolean;
  details: string;
}

export interface BosTestSuiteResponse {
  ok: boolean;
  passed: number;
  total: number;
  tests: BosTestCase[];
  error?: string;
}

export interface BosDocsResponse {
  ok: boolean;
  specification: string;
  architecture: string;
}

export async function fetchFiles(): Promise<BosFile[]> {
  const res = await fetch('/api/files');
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Greška pri učitavanju datoteka.');
  return data.files;
}

export async function saveFile(name: string, content: string): Promise<void> {
  const res = await fetch(`/api/files/${encodeURIComponent(name)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Greška pri snimanju datoteke.');
}

export async function deleteFile(name: string): Promise<void> {
  const res = await fetch(`/api/files/${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.error || 'Greška pri brisanju datoteke.');
}

export async function executeBos(
  action: 'pokreni' | 'prevedi' | 'provjeri',
  filename: string,
  code: string,
  stdin: string
): Promise<BosExecuteResponse> {
  const res = await fetch('/api/bos/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, filename, code, stdin }),
  });
  const data = await res.json();
  return {
    ok: Boolean(data?.ok),
    command: data?.command ?? action,
    backend: data?.backend ?? 'BOS Bytecode VM v0.1 (.bosb)',
    elapsedMs: typeof data?.elapsedMs === 'number' ? data.elapsedMs : 0,
    stepsExecuted: typeof data?.stepsExecuted === 'number' ? data.stepsExecuted : 0,
    output: typeof data?.output === 'string' ? data.output : '',
    compileNote: typeof data?.compileNote === 'string' ? data.compileNote : '',
    artifactName: data?.artifactName ?? '',
    bytecodeSize: typeof data?.bytecodeSize === 'number' ? data.bytecodeSize : 0,
    bytecodeHexPreview: data?.bytecodeHexPreview ?? '',
    bytecodeBase64: typeof data?.bytecodeBase64 === 'string' ? data.bytecodeBase64 : '',
    ast: typeof data?.ast === 'string' ? data.ast : '',
    ir: typeof data?.ir === 'string' ? data.ir : '',
    tokens: Array.isArray(data?.tokens) ? data.tokens : [],
    diagnostics: Array.isArray(data?.diagnostics) ? data.diagnostics : [],
    error: typeof data?.error === 'string' ? data.error : undefined,
  };
}

export async function runTestSuite(): Promise<BosTestSuiteResponse> {
  const res = await fetch('/api/bos/tests', { method: 'POST' });
  const data = await res.json();
  return {
    ok: Boolean(data?.ok),
    passed: typeof data?.passed === 'number' ? data.passed : 0,
    total: typeof data?.total === 'number' ? data.total : 0,
    tests: Array.isArray(data?.tests) ? data.tests : [],
    error: typeof data?.error === 'string' ? data.error : undefined,
  };
}

export async function fetchDocs(): Promise<BosDocsResponse> {
  const res = await fetch('/api/docs');
  return res.json();
}

export async function fetchVersion(): Promise<string> {
  const res = await fetch('/api/version');
  const data = await res.json();
  return data.versionText || 'BOS 0.2.0';
}

export async function startBosSession(
  filename: string,
  code: string,
  stdin = '',
  options?: {
    mode?: 'run' | 'debug';
    breakpoints?: number[];
    stopOnEntry?: boolean;
  }
): Promise<string> {
  const res = await fetch('/api/bos/session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename,
      code,
      stdin,
      mode: options?.mode ?? 'run',
      breakpoints: options?.breakpoints ?? [],
      stopOnEntry: options?.stopOnEntry ?? false,
    }),
  });
  const data = await res.json();
  if (!data.ok || !data.sessionId) {
    throw new Error(data.error || 'Greška pri pokretanju sesije.');
  }
  return data.sessionId as string;
}

export async function sendBosSessionInput(sessionId: string, data: string): Promise<void> {
  const res = await fetch(`/api/bos/session/${encodeURIComponent(sessionId)}/input`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  const body = await res.json();
  if (!body.ok) {
    throw new Error(body.error || 'Greška pri slanju ulaza.');
  }
}

export async function sendBosDebugCommand(
  sessionId: string,
  payload: {
    command: 'continue' | 'step' | 'stop' | 'breakpoints';
    breakpoints?: number[];
  }
): Promise<void> {
  const res = await fetch(`/api/bos/session/${encodeURIComponent(sessionId)}/debug`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  if (!body.ok) {
    throw new Error(body.error || 'Greška pri slanju komande debuggeru.');
  }
}

export async function stopBosSession(sessionId: string): Promise<void> {
  await fetch(`/api/bos/session/${encodeURIComponent(sessionId)}/stop`, {
    method: 'POST',
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadBase64File(
  base64: string,
  filename: string,
  mimeType = 'application/octet-stream'
): void {
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  triggerBlobDownload(new Blob([bytes], { type: mimeType }), filename);
}

export function downloadTextFile(text: string, filename: string): void {
  triggerBlobDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), filename);
}

export async function downloadProjectZip(): Promise<void> {
  const res = await fetch('/api/project/download?format=base64');
  const data = await res.json();
  if (!res.ok || !data?.ok || typeof data.zipBase64 !== 'string') {
    throw new Error(data?.error || 'Greška pri preuzimanju ZIP arhive lokalnog IDE-a.');
  }
  downloadBase64File(data.zipBase64, data.filename || 'bos-lokalni-ide.zip', 'application/zip');
}

export async function downloadVsCodeVsix(): Promise<void> {
  const res = await fetch('/api/vscode/download?format=base64');
  const data = await res.json();
  if (!res.ok || !data?.ok || typeof data.vsixBase64 !== 'string') {
    throw new Error(data?.error || 'Greška pri preuzimanju VS Code ekstenzije (.vsix).');
  }
  downloadBase64File(
    data.vsixBase64,
    data.filename || 'bos-jezik-0.2.0.vsix',
    'application/octet-stream'
  );
}

export function getFileDownloadUrl(name: string): string {
  return `/api/files/${encodeURIComponent(name)}/download`;
}

export function getProjectDownloadUrl(): string {
  return '/api/project/download';
}
