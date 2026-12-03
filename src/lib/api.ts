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
  ast: string;
  ir: string;
  tokens: BosToken[];
  diagnostics: BosDiagnostic[];
  error?: string;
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
  return data.versionText || 'BOS 0.1.0';
}
