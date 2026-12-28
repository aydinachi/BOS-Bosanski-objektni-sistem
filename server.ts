import express from 'express';
import { createServer as createViteServer } from 'vite';
import { spawn, execFileSync, type ChildProcess } from 'child_process';
import { StringDecoder } from 'string_decoder';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Writable } from 'stream';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const IS_WIN = process.platform === 'win32';
const ROOT_DIR = __dirname;
const BOS_BIN = path.join(ROOT_DIR, 'bin', IS_WIN ? 'bos.exe' : 'bos');
const BOS_TESTS_BIN = path.join(ROOT_DIR, 'bin', IS_WIN ? 'bos_tests.exe' : 'bos_tests');
const EXAMPLES_DIR = path.join(ROOT_DIR, 'examples');
const DOCS_DIR = path.join(ROOT_DIR, 'docs');
const WORKSPACE_DIR = path.join(ROOT_DIR, 'workspace');
const SANDBOX_DIR = path.join(os.tmpdir(), 'bos_sandbox');
const RUNS_DIR = path.join(os.tmpdir(), 'bos_runs');

function killChildProcess(child: ChildProcess) {
  try {
    if (IS_WIN) {
      child.kill();
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    // ignore
  }
}

function ensureExecutable(binPath: string): boolean {
  if (!fs.existsSync(binPath)) return false;
  if (IS_WIN) return true;
  try {
    fs.accessSync(binPath, fs.constants.X_OK);
    return true;
  } catch {
    try {
      fs.chmodSync(binPath, 0o755);
      return true;
    } catch {
      return false;
    }
  }
}

function ensureBinariesReady(): boolean {
  if (ensureExecutable(BOS_BIN) && ensureExecutable(BOS_TESTS_BIN)) {
    return true;
  }
  if (IS_WIN) {
    try {
      execFileSync('cmd.exe', ['/c', 'build.bat', 'test'], {
        cwd: ROOT_DIR,
        stdio: 'pipe',
        timeout: 60000,
      });
    } catch {
      try {
        execFileSync('cmd.exe', ['/c', 'build.bat'], {
          cwd: ROOT_DIR,
          stdio: 'pipe',
          timeout: 60000,
        });
      } catch {
        return false;
      }
    }
    return ensureExecutable(BOS_BIN);
  }

  const commands: Array<[string, string[]]> = [
    ['make', ['test']],
    ['make', []],
    ['bash', ['build.sh', 'test']],
    ['bash', ['build.sh']],
  ];
  for (const [cmd, args] of commands) {
    try {
      execFileSync(cmd, args, { cwd: ROOT_DIR, stdio: 'pipe', timeout: 60000 });
      if (ensureExecutable(BOS_BIN) && ensureExecutable(BOS_TESTS_BIN)) {
        return true;
      }
    } catch {
      // try next build command
    }
  }
  return ensureExecutable(BOS_BIN);
}

function ensureDirs() {
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  fs.mkdirSync(SANDBOX_DIR, { recursive: true });
  fs.mkdirSync(RUNS_DIR, { recursive: true });

  // Seed workspace with example .bos files if empty
  const existing = fs.readdirSync(WORKSPACE_DIR).filter((f) => f.endsWith('.bos'));
  if (existing.length === 0 && fs.existsSync(EXAMPLES_DIR)) {
    for (const file of fs.readdirSync(EXAMPLES_DIR)) {
      if (file.endsWith('.bos')) {
        fs.copyFileSync(path.join(EXAMPLES_DIR, file), path.join(WORKSPACE_DIR, file));
      }
    }
  }
}

const VALID_FILENAME_RE = /^[a-zA-Z0-9_\-čćžšđČĆŽŠĐ]+\.bos$/;

function resolveWorkspaceFile(rawName: string): string | null {
  if (!rawName || typeof rawName !== 'string') return null;
  const trimmed = rawName.trim();
  if (!VALID_FILENAME_RE.test(trimmed)) return null;
  const resolved = path.resolve(WORKSPACE_DIR, trimmed);
  const baseWithSep = path.resolve(WORKSPACE_DIR) + path.sep;
  if (!resolved.startsWith(baseWithSep)) return null;
  return resolved;
}

interface ExecResult {
  stdout: string;
  stderr: string;
  exitCode: number;
  timedOut: boolean;
}

function runBinary(
  binPath: string,
  args: string[],
  stdinData = '',
  timeoutMs = 5000
): Promise<ExecResult> {
  return new Promise((resolve) => {
    ensureExecutable(binPath);
    const child = spawn(binPath, args, {
      cwd: ROOT_DIR,
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      killChildProcess(child);
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdout.length < 2 * 1024 * 1024) stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 512 * 1024) stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ stdout, stderr: err.message, exitCode: 1, timedOut: false });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, exitCode: code ?? 1, timedOut });
    });

    if (stdinData) {
      child.stdin.write(stdinData, 'utf8');
    }
    child.stdin.end();
  });
}

async function startServer() {
  ensureDirs();
  ensureBinariesReady();

  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // Compiler version info
  app.get('/api/version', async (_req, res) => {
    if (!ensureBinariesReady()) {
      return res.status(503).json({
        ok: false,
        error: 'BOS kompajler binarni fajl (bin/bos) još nije izgrađen.',
      });
    }
    const r = await runBinary(BOS_BIN, ['verzija']);
    res.json({ ok: r.exitCode === 0, versionText: r.stdout.trim() || 'BOS 0.2.0' });
  });

  // List workspace .bos files
  app.get('/api/files', (_req, res) => {
    try {
      ensureDirs();
      const names = fs
        .readdirSync(WORKSPACE_DIR)
        .filter((f) => f.endsWith('.bos'))
        .sort();
      const files = names.map((name) => {
        const full = path.join(WORKSPACE_DIR, name);
        const stat = fs.statSync(full);
        return {
          name,
          size: stat.size,
          updatedAt: stat.mtime.toISOString(),
          content: fs.readFileSync(full, 'utf8'),
        };
      });
      res.json({ ok: true, files });
    } catch (err) {
      res.status(500).json({ ok: false, error: 'Greška pri čitanju radnog prostora.' });
    }
  });

  // Save or create a workspace .bos file
  app.put('/api/files/:name', (req, res) => {
    const filePath = resolveWorkspaceFile(req.params.name);
    if (!filePath) {
      return res.status(400).json({
        ok: false,
        error: 'Neispravan naziv datoteke. Koristite slova, brojeve, "_" ili "-" sa nastavkom .bos.',
      });
    }
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    try {
      fs.writeFileSync(filePath, content, 'utf8');
      res.json({ ok: true, name: path.basename(filePath) });
    } catch {
      res.status(500).json({ ok: false, error: 'Greška pri snimanju datoteke.' });
    }
  });

  // Delete a workspace .bos file
  app.delete('/api/files/:name', (req, res) => {
    const filePath = resolveWorkspaceFile(req.params.name);
    if (!filePath) {
      return res.status(400).json({ ok: false, error: 'Neispravan naziv datoteke.' });
    }
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ ok: false, error: 'Datoteka ne postoji.' });
    }
    try {
      fs.unlinkSync(filePath);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, error: 'Greška pri brisanju datoteke.' });
    }
  });

  // Download a single workspace .bos file
  app.get('/api/files/:name/download', (req, res) => {
    const filePath = resolveWorkspaceFile(req.params.name);
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).json({ ok: false, error: 'Datoteka nije pronađena.' });
    }
    const safeName = path.basename(filePath);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
    res.send(fs.readFileSync(filePath, 'utf8'));
  });

  // Download complete Local BOS Studio IDE + C++17 compiler ZIP archive
  app.get('/api/project/download', (req, res) => {
    const candidates = [
      'compiler',
      'tests',
      'examples',
      'docs',
      'workspace',
      'vscode-extension',
      'src',
      'public',
      'server.ts',
      'index.html',
      'package.json',
      'package-lock.json',
      'tsconfig.json',
      'vite.config.ts',
      'metadata.json',
      'pokreni-ide.bat',
      'pokreni-ide.sh',
      'Makefile',
      'build.bat',
      'build.sh',
      'README.md',
      'LICENSE',
      'CONTRIBUTING.md',
      '.gitignore',
    ];
    const existing = candidates.filter((entry) => fs.existsSync(path.join(ROOT_DIR, entry)));
    if (existing.length === 0) {
      return res.status(404).json({ ok: false, error: 'Izvorni kod projekta nije pronađen.' });
    }

    const zipName = `bos-lokalni-ide-${crypto.randomBytes(6).toString('hex')}.zip`;
    const zipPath = path.join(RUNS_DIR, zipName);
    fs.mkdirSync(RUNS_DIR, { recursive: true });

    const sendZipBuffer = (zipBuf: Buffer | null, errOut: string) => {
      if (!zipBuf || zipBuf.length < 4 || zipBuf[0] !== 0x50 || zipBuf[1] !== 0x4b) {
        if (!res.headersSent) {
          res.status(500).json({
            ok: false,
            error: errOut ? `Greška pri kreiranju ZIP arhive: ${errOut}` : 'Greška pri kreiranju ZIP arhive.',
          });
        }
        return;
      }

      if (req.query?.format === 'base64') {
        res.setHeader('Cache-Control', 'no-store');
        return res.json({
          ok: true,
          filename: 'bos-lokalni-ide.zip',
          size: zipBuf.length,
          zipBase64: zipBuf.toString('base64'),
        });
      }

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="bos-lokalni-ide.zip"');
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(zipBuf);
    };

    const pyScript = `
import os, sys, zipfile
root = sys.argv[1]
out_zip = sys.argv[2]
entries = sys.argv[3:]
skip_dirs = {'node_modules', 'dist', 'build', 'bin', '.git', '__pycache__'}
with zipfile.ZipFile(out_zip, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    for entry in entries:
        full = os.path.join(root, entry)
        if os.path.isfile(full):
            zf.write(full, entry)
        elif os.path.isdir(full):
            for dirpath, dirnames, filenames in os.walk(full):
                dirnames[:] = sorted([
                    d for d in dirnames
                    if d not in skip_dirs and os.path.relpath(os.path.join(dirpath, d), root).replace(os.sep, '/') != 'public/assets/aistudio'
                ])
                for fn in sorted(filenames):
                    if fn.endswith('.bosb') or fn == '.DS_Store':
                        continue
                    fp = os.path.join(dirpath, fn)
                    rel = os.path.relpath(fp, root).replace(os.sep, '/')
                    zf.write(fp, rel)
`;

    const zipProc = spawn('python3', ['-c', pyScript, ROOT_DIR, zipPath, ...existing], {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'ignore', 'pipe'],
      shell: false,
    });

    let errOut = '';
    zipProc.stderr?.on('data', (chunk: Buffer) => {
      errOut += chunk.toString('utf8');
    });

    zipProc.on('error', () => {
      if (IS_WIN) {
        const stageDir = path.join(RUNS_DIR, `stage-${crypto.randomBytes(4).toString('hex')}`);
        try {
          fs.mkdirSync(stageDir, { recursive: true });
          const skipDirs = new Set(['node_modules', 'dist', 'build', 'bin', '.git', '__pycache__']);
          const copyFiltered = (src: string, dst: string) => {
            const st = fs.statSync(src);
            if (st.isFile()) {
              if (!src.endsWith('.bosb')) {
                fs.mkdirSync(path.dirname(dst), { recursive: true });
                fs.copyFileSync(src, dst);
              }
            } else if (st.isDirectory()) {
              const base = path.basename(src);
              const relDir = path.relative(ROOT_DIR, src).split(path.sep).join('/');
              if (skipDirs.has(base) || relDir === 'public/assets/aistudio') return;
              fs.mkdirSync(dst, { recursive: true });
              for (const name of fs.readdirSync(src)) {
                copyFiltered(path.join(src, name), path.join(dst, name));
              }
            }
          };
          for (const entry of existing) {
            copyFiltered(path.join(ROOT_DIR, entry), path.join(stageDir, entry));
          }
          execFileSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-Command',
              `Compress-Archive -Path '${stageDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`,
            ],
            { stdio: 'pipe', timeout: 30000 }
          );
          const zipBuf = fs.existsSync(zipPath) ? fs.readFileSync(zipPath) : null;
          fs.rmSync(zipPath, { force: true });
          fs.rmSync(stageDir, { recursive: true, force: true });
          sendZipBuffer(zipBuf, '');
          return;
        } catch (psErr) {
          fs.rmSync(zipPath, { force: true });
          fs.rmSync(stageDir, { recursive: true, force: true });
          if (!res.headersSent) {
            res.status(500).json({
              ok: false,
              error: `Greška pri pakovanju ZIP arhive: ${psErr instanceof Error ? psErr.message : String(psErr)}`,
            });
          }
          return;
        }
      }
      fs.rmSync(zipPath, { force: true });
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'Greška pri pakovanju ZIP arhive projekta.' });
      }
    });

    zipProc.on('close', (code) => {
      let zipBuf: Buffer | null = null;
      try {
        if (code === 0 && fs.existsSync(zipPath)) {
          zipBuf = fs.readFileSync(zipPath);
        }
      } finally {
        fs.rmSync(zipPath, { force: true });
      }
      sendZipBuffer(zipBuf, errOut);
    });
  });

  // Download BOS Visual Studio Code extension (.vsix)
  app.get('/api/vscode/download', (req, res) => {
    const extDir = path.join(ROOT_DIR, 'vscode-extension');
    const srcTs = path.join(extDir, 'src', 'extension.ts');
    const outJs = path.join(extDir, 'out', 'extension.js');
    if (!fs.existsSync(extDir) || !fs.existsSync(srcTs)) {
      return res.status(404).json({ ok: false, error: 'VS Code ekstenzija nije pronađena.' });
    }

    // Ensure compiled bundle out/extension.js is present and up-to-date
    const esbuildBin = path.join(ROOT_DIR, 'node_modules', '.bin', IS_WIN ? 'esbuild.cmd' : 'esbuild');
    try {
      const needsBuild =
        !fs.existsSync(outJs) ||
        fs.statSync(srcTs).mtimeMs > fs.statSync(outJs).mtimeMs;
      if (needsBuild && fs.existsSync(esbuildBin)) {
        execFileSync(
          esbuildBin,
          [
            srcTs,
            '--bundle',
            '--platform=node',
            '--format=cjs',
            '--external:vscode',
            `--outfile=${outJs}`,
          ],
          { cwd: ROOT_DIR, stdio: 'pipe', shell: IS_WIN }
        );
      }
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: `Greška pri kompajliranju VS Code ekstenzije: ${err instanceof Error ? err.message : String(err)}`,
      });
    }

    if (!fs.existsSync(outJs)) {
      return res.status(500).json({ ok: false, error: 'Kompajlirani paket ekstenzije nije pronađen.' });
    }

    const vsixName = `bos-jezik-${crypto.randomBytes(6).toString('hex')}.vsix`;
    const vsixPath = path.join(RUNS_DIR, vsixName);
    fs.mkdirSync(RUNS_DIR, { recursive: true });

    const contentTypesXml = `<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json"/>
  <Default Extension=".js" ContentType="application/javascript"/>
  <Default Extension=".md" ContentType="text/markdown"/>
  <Default Extension=".txt" ContentType="text/plain"/>
  <Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>
`;

    const vsixManifestXml = `<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="bos-jezik" Version="0.2.0" Publisher="bos-lang" />
    <DisplayName>BOS — Bosanski objektni sistem</DisplayName>
    <Description xml:space="preserve">Podrška za BOS v0.2 programski jezik u Visual Studio Code-u: bojenje sintakse, zagrade, snippeta, provjera koda, crvene greške kompajlera i pokretanje .bos programa.</Description>
    <Categories>Programming Languages,Snippets,Linters</Categories>
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
  </Assets>
</PackageManifest>
`;

    const pyScript = `
import os, sys, zipfile
ext_dir = sys.argv[1]
out_vsix = sys.argv[2]
content_types = sys.argv[3]
manifest_xml = sys.argv[4]
files = [
    'package.json',
    'language-configuration.json',
    'README.md',
    'syntaxes/bos.tmLanguage.json',
    'snippets/bos.json',
    'out/extension.js',
]
with zipfile.ZipFile(out_vsix, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
    zf.writestr('[Content_Types].xml', content_types)
    zf.writestr('extension.vsixmanifest', manifest_xml)
    for rel in files:
        fp = os.path.join(ext_dir, rel)
        if os.path.isfile(fp):
            zf.write(fp, 'extension/' + rel)
`;

    const zipProc = spawn(
      'python3',
      ['-c', pyScript, extDir, vsixPath, contentTypesXml, vsixManifestXml],
      {
        cwd: ROOT_DIR,
        stdio: ['ignore', 'ignore', 'pipe'],
        shell: false,
      }
    );

    let errOut = '';
    zipProc.stderr?.on('data', (chunk: Buffer) => {
      errOut += chunk.toString('utf8');
    });

    zipProc.on('error', () => {
      fs.rmSync(vsixPath, { force: true });
      if (!res.headersSent) {
        res.status(500).json({ ok: false, error: 'Greška pri pakovanju .vsix paketa.' });
      }
    });

    zipProc.on('close', (code) => {
      let vsixBuf: Buffer | null = null;
      try {
        if (code === 0 && fs.existsSync(vsixPath)) {
          vsixBuf = fs.readFileSync(vsixPath);
        }
      } finally {
        fs.rmSync(vsixPath, { force: true });
      }

      if (!vsixBuf || vsixBuf.length < 4 || vsixBuf[0] !== 0x50 || vsixBuf[1] !== 0x4b) {
        if (!res.headersSent) {
          res.status(500).json({
            ok: false,
            error: errOut ? `Greška pri kreiranju .vsix paketa: ${errOut}` : 'Greška pri kreiranju .vsix paketa.',
          });
        }
        return;
      }

      if (req.query?.format === 'base64') {
        res.setHeader('Cache-Control', 'no-store');
        return res.json({
          ok: true,
          filename: 'bos-jezik-0.2.0.vsix',
          size: vsixBuf.length,
          vsixBase64: vsixBuf.toString('base64'),
        });
      }

      res.setHeader('Content-Type', 'application/vsix');
      res.setHeader('Content-Disposition', 'attachment; filename="bos-jezik-0.2.0.vsix"');
      res.setHeader('Content-Length', String(vsixBuf.length));
      res.setHeader('Cache-Control', 'no-store');
      res.status(200).send(vsixBuf);
    });
  });

  // Execute, Compile (.bosb), or Check a BOS program via the real C++17 compiler
  app.post('/api/bos/execute', async (req, res) => {
    const action = req.body?.action;
    if (action !== 'pokreni' && action !== 'prevedi' && action !== 'provjeri') {
      return res.status(400).json({
        ok: false,
        command: 'pokreni',
        backend: 'BOS Bytecode VM v0.2 (.bosb)',
        elapsedMs: 0,
        stepsExecuted: 0,
        output: '',
        compileNote: '',
        ast: '',
        ir: '',
        tokens: [],
        diagnostics: [],
        error: 'Nepoznata akcija kompajlera.',
      });
    }

    if (!ensureBinariesReady()) {
      return res.status(503).json({
        ok: false,
        command: action,
        backend: 'BOS Bytecode VM v0.2 (.bosb)',
        elapsedMs: 0,
        stepsExecuted: 0,
        output: '',
        compileNote: '',
        ast: '',
        ir: '',
        tokens: [],
        diagnostics: [],
        error: 'BOS kompajler (bin/bos) nije dostupan.',
      });
    }

    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const stdinData = typeof req.body?.stdin === 'string' ? req.body.stdin : '';
    const rawName = typeof req.body?.filename === 'string' ? req.body.filename : 'program.bos';
    const safeDisplayName = VALID_FILENAME_RE.test(rawName.trim()) ? rawName.trim() : 'program.bos';

    const runId = crypto.randomBytes(8).toString('hex');
    const runDir = path.join(RUNS_DIR, runId);
    fs.mkdirSync(runDir, { recursive: true });
    const srcPath = path.join(runDir, safeDisplayName);
    const outPath = path.join(runDir, safeDisplayName.replace(/\.bos$/, '.bosb'));

    try {
      fs.writeFileSync(srcPath, code, 'utf8');
      const args = [action, srcPath, '--json', '--module-dir', WORKSPACE_DIR, '--sandbox-dir', SANDBOX_DIR];
      if (action === 'prevedi') {
        args.push('-o', outPath);
      }

      const execRes = await runBinary(BOS_BIN, args, stdinData, 6000);
      if (execRes.timedOut) {
        return res.json({
          ok: false,
          command: action,
          backend: 'BOS Bytecode VM v0.2 (.bosb)',
          elapsedMs: 6000,
          stepsExecuted: 0,
          output: '',
          compileNote: '',
          ast: '',
          ir: '',
          tokens: [],
          diagnostics: [
            {
              level: 'greška',
              stage: 'Greška izvršavanja',
              code: 'R998',
              file: safeDisplayName,
              line: 1,
              column: 1,
              message: 'Izvršavanje programa je prekinuto zbog vremenskog ograničenja (6s).',
              formatted: `${safeDisplayName}:1:1: Greška izvršavanja [R998]: Izvršavanje programa je prekinuto zbog vremenskog ograničenja (6s).`,
            },
          ],
        });
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(execRes.stdout);
      } catch {
        return res.status(500).json({
          ok: false,
          command: action,
          backend: 'BOS Bytecode VM v0.2 (.bosb)',
          elapsedMs: 0,
          stepsExecuted: 0,
          output: '',
          compileNote: '',
          ast: '',
          ir: '',
          tokens: [],
          diagnostics: [],
          error: execRes.stderr
            ? `Neočekivan izlaz kompajlera: ${execRes.stderr}`
            : 'Neočekivan izlaz kompajlera.',
        });
      }

      // Normalize temp and workspace paths in diagnostics while keeping imported module names
      const workspacePrefix = path.resolve(WORKSPACE_DIR) + path.sep;
      if (Array.isArray(parsed.diagnostics)) {
        parsed.diagnostics = parsed.diagnostics.map((d: Record<string, unknown>) => {
          const rawFile = typeof d.file === 'string' ? d.file : safeDisplayName;
          const displayFile =
            rawFile === srcPath ? safeDisplayName : path.basename(rawFile) || safeDisplayName;
          return {
            ...d,
            file: displayFile,
            formatted:
              typeof d.formatted === 'string'
                ? d.formatted
                    .split(srcPath)
                    .join(safeDisplayName)
                    .split(workspacePrefix)
                    .join('')
                : d.formatted,
          };
        });
      }
      if (typeof parsed.compileNote === 'string') {
        parsed.compileNote = parsed.compileNote
          .split(outPath)
          .join(safeDisplayName.replace(/\.bos$/, '.bosb'));
      }

      // Attach compiled .bosb bytecode binary size, base64 download payload, & hex header preview
      let bytecodeSize = 0;
      let bytecodeHexPreview = '';
      let bytecodeBase64 = '';
      if (action === 'prevedi' && fs.existsSync(outPath)) {
        const buf = fs.readFileSync(outPath);
        bytecodeSize = buf.length;
        bytecodeBase64 = buf.toString('base64');
        bytecodeHexPreview = Array.from(buf.subarray(0, 64))
          .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
          .join(' ');
      }

      res.json({
        ...parsed,
        bytecodeSize,
        bytecodeHexPreview,
        bytecodeBase64,
        artifactName:
          action === 'prevedi' && parsed.ok ? safeDisplayName.replace(/\.bos$/, '.bosb') : '',
      });
    } finally {
      fs.rmSync(runDir, { recursive: true, force: true });
    }
  });

  // Interactive streaming session endpoints (real-time stdout + live stdin + debugger IPC)
  interface InteractiveSession {
    id: string;
    runDir: string;
    srcPath: string;
    safeDisplayName: string;
    child: ChildProcess;
    isDebug: boolean;
    debugPipe: Writable | null;
    debugCmdPath: string | null;
    events: Array<{ event: string; data: unknown }>;
    listeners: Set<express.Response>;
    finished: boolean;
    waitingInput: boolean;
    pausedDebug: boolean;
    timeoutHandle: NodeJS.Timeout | null;
    cleanupHandle: NodeJS.Timeout | null;
  }

  const interactiveSessions = new Map<string, InteractiveSession>();

  function emitSessionEvent(session: InteractiveSession, event: string, data: unknown) {
    if (session.events.length < 2000) {
      session.events.push({ event, data });
    }
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const listener of session.listeners) {
      try {
        listener.write(payload);
      } catch {
        session.listeners.delete(listener);
      }
    }
  }

  function resetSessionTimer(session: InteractiveSession, ms: number, reason: string) {
    if (session.timeoutHandle) clearTimeout(session.timeoutHandle);
    if (session.finished) return;
    session.timeoutHandle = setTimeout(() => {
      if (session.finished) return;
      killChildProcess(session.child);
      emitSessionEvent(session, 'done', {
        ok: false,
        command: 'pokreni',
        backend: 'BOS Bytecode VM v0.2 (.bosb)',
        elapsedMs: ms,
        stepsExecuted: 0,
        ast: '',
        ir: '',
        tokens: [],
        diagnostics: [
          {
            level: 'greška',
            stage: 'Greška izvršavanja',
            code: 'R998',
            file: session.safeDisplayName,
            line: 1,
            column: 1,
            message: reason,
            formatted: `${session.safeDisplayName}:1:1: Greška izvršavanja [R998]: ${reason}`,
          },
        ],
      });
      finalizeSession(session);
    }, ms);
  }

  function finalizeSession(session: InteractiveSession) {
    if (session.finished) return;
    session.finished = true;
    if (session.timeoutHandle) {
      clearTimeout(session.timeoutHandle);
      session.timeoutHandle = null;
    }
    for (const listener of session.listeners) {
      try {
        listener.end();
      } catch {
        // ignore
      }
    }
    session.listeners.clear();
    try {
      fs.rmSync(session.runDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    session.cleanupHandle = setTimeout(() => {
      interactiveSessions.delete(session.id);
    }, 30000);
  }

  function normalizeSessionPayload(
    session: InteractiveSession,
    obj: Record<string, unknown>
  ): Record<string, unknown> {
    const workspacePrefix = path.resolve(WORKSPACE_DIR) + path.sep;
    if (typeof obj.ast === 'string') {
      obj.ast = obj.ast.split(session.srcPath).join(session.safeDisplayName).split(workspacePrefix).join('');
    }
    if (typeof obj.ir === 'string') {
      obj.ir = obj.ir.split(session.srcPath).join(session.safeDisplayName).split(workspacePrefix).join('');
    }
    if (Array.isArray(obj.diagnostics)) {
      obj.diagnostics = obj.diagnostics.map((d: Record<string, unknown>) => {
        const rawFile = typeof d.file === 'string' ? d.file : session.safeDisplayName;
        const displayFile =
          rawFile === session.srcPath ? session.safeDisplayName : path.basename(rawFile) || session.safeDisplayName;
        return {
          ...d,
          file: displayFile,
          formatted:
            typeof d.formatted === 'string'
              ? d.formatted
                  .split(session.srcPath)
                  .join(session.safeDisplayName)
                  .split(workspacePrefix)
                  .join('')
              : d.formatted,
        };
      });
    }
    return obj;
  }

  app.post('/api/bos/session', (req, res) => {
    if (!ensureBinariesReady()) {
      return res.status(503).json({
        ok: false,
        error: 'BOS kompajler (bin/bos) nije dostupan.',
      });
    }

    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const initialStdin = typeof req.body?.stdin === 'string' ? req.body.stdin : '';
    const rawName = typeof req.body?.filename === 'string' ? req.body.filename : 'program.bos';
    const safeDisplayName = VALID_FILENAME_RE.test(rawName.trim()) ? rawName.trim() : 'program.bos';
    const isDebug = req.body?.mode === 'debug';
    const rawBps: number[] = Array.isArray(req.body?.breakpoints)
      ? req.body.breakpoints.filter((n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
      : [];
    const stopOnEntry = Boolean(req.body?.stopOnEntry) || (isDebug && rawBps.length === 0);

    const sessionId = crypto.randomBytes(8).toString('hex');
    const runDir = path.join(RUNS_DIR, sessionId);
    fs.mkdirSync(runDir, { recursive: true });
    const srcPath = path.join(runDir, safeDisplayName);
    fs.writeFileSync(srcPath, code, 'utf8');

    ensureExecutable(BOS_BIN);
    const args = ['pokreni', srcPath, isDebug ? '--debug-ide' : '--interactive-ide', '--module-dir', WORKSPACE_DIR, '--sandbox-dir', SANDBOX_DIR];
    let debugCmdPath: string | null = null;
    if (isDebug) {
      if (IS_WIN) {
        debugCmdPath = path.join(runDir, 'debug-cmd.txt');
        fs.writeFileSync(debugCmdPath, '', 'utf8');
        args.push('--debug-cmd-file', debugCmdPath);
      } else {
        args.push('--debug-fd', '3');
      }
      if (rawBps.length > 0) {
        args.push('--breakpoints', rawBps.join(','));
      }
      if (stopOnEntry) {
        args.push('--stop-on-entry');
      }
    }

    const child = spawn(BOS_BIN, args, {
      cwd: ROOT_DIR,
      stdio: isDebug && !IS_WIN ? ['pipe', 'pipe', 'pipe', 'pipe'] : ['pipe', 'pipe', 'pipe'],
      shell: false,
    });

    const debugPipe = isDebug && !IS_WIN && child.stdio[3] ? (child.stdio[3] as Writable) : null;

    const session: InteractiveSession = {
      id: sessionId,
      runDir,
      srcPath,
      safeDisplayName,
      child,
      isDebug,
      debugPipe,
      debugCmdPath,
      events: [],
      listeners: new Set(),
      finished: false,
      waitingInput: false,
      pausedDebug: false,
      timeoutHandle: null,
      cleanupHandle: null,
    };
    interactiveSessions.set(sessionId, session);

    resetSessionTimer(
      session,
      10000,
      'Izvršavanje programa je prekinuto zbog vremenskog ograničenja (10s).'
    );

    const stdoutDecoder = new StringDecoder('utf8');
    const stderrDecoder = new StringDecoder('utf8');
    let stderrBuffer = '';
    let sentDone = false;

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = stdoutDecoder.write(chunk);
      if (text) {
        emitSessionEvent(session, 'stdout', { text });
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuffer += stderrDecoder.write(chunk);
      let nlIdx: number;
      while ((nlIdx = stderrBuffer.indexOf('\n')) !== -1) {
        const line = stderrBuffer.slice(0, nlIdx);
        stderrBuffer = stderrBuffer.slice(nlIdx + 1);
        if (line.startsWith('@@BOS_META@@')) {
          try {
            const meta = JSON.parse(line.slice('@@BOS_META@@'.length));
            emitSessionEvent(session, 'meta', normalizeSessionPayload(session, meta));
          } catch {
            // ignore malformed meta
          }
        } else if (line.startsWith('@@BOS_DEBUG_PAUSED@@')) {
          try {
            const paused = JSON.parse(line.slice('@@BOS_DEBUG_PAUSED@@'.length));
            session.pausedDebug = true;
            resetSessionTimer(
              session,
              600000,
              'Debug sesija je zatvorena zbog neaktivnosti (10 min).'
            );
            emitSessionEvent(session, 'debug_paused', paused);
          } catch {
            // ignore malformed pause event
          }
        } else if (line.startsWith('@@BOS_WAIT_INPUT@@')) {
          const tagStr = line.slice('@@BOS_WAIT_INPUT@@'.length).trim();
          const typeTag = Number.parseInt(tagStr, 10) || 0;
          session.waitingInput = true;
          resetSessionTimer(
            session,
            120000,
            'Sesija je zatvorena zbog neaktivnosti pri čekanju na unos (120s).'
          );
          emitSessionEvent(session, 'wait_input', { typeTag });
        } else if (line.startsWith('@@BOS_DONE@@')) {
          try {
            const done = JSON.parse(line.slice('@@BOS_DONE@@'.length));
            sentDone = true;
            session.pausedDebug = false;
            emitSessionEvent(session, 'done', normalizeSessionPayload(session, done));
          } catch {
            // ignore malformed done
          }
        } else if (line.trim()) {
          emitSessionEvent(session, 'stderr', { text: line + '\n' });
        }
      }
    });

    child.on('error', (err) => {
      if (!sentDone) {
        sentDone = true;
        emitSessionEvent(session, 'done', {
          ok: false,
          command: 'pokreni',
          backend: 'BOS Bytecode VM v0.2 (.bosb)',
          elapsedMs: 0,
          stepsExecuted: 0,
          ast: '',
          ir: '',
          tokens: [],
          diagnostics: [],
          error: err.message,
        });
      }
      finalizeSession(session);
    });

    child.on('close', (exitCode) => {
      const remOut = stdoutDecoder.end();
      if (remOut) {
        emitSessionEvent(session, 'stdout', { text: remOut });
      }
      const remErr = stderrBuffer + stderrDecoder.end();
      if (remErr.startsWith('@@BOS_DONE@@')) {
        try {
          const done = JSON.parse(remErr.slice('@@BOS_DONE@@'.length).trim());
          sentDone = true;
          emitSessionEvent(session, 'done', normalizeSessionPayload(session, done));
        } catch {
          // ignore
        }
      }
      if (!sentDone) {
        sentDone = true;
        emitSessionEvent(session, 'done', {
          ok: exitCode === 0,
          command: 'pokreni',
          backend: 'BOS Bytecode VM v0.2 (.bosb)',
          elapsedMs: 0,
          stepsExecuted: 0,
          ast: '',
          ir: '',
          tokens: [],
          diagnostics: [],
        });
      }
      finalizeSession(session);
    });

    if (initialStdin.length > 0) {
      const normalized = initialStdin.endsWith('\n') ? initialStdin : initialStdin + '\n';
      child.stdin?.write(normalized, 'utf8');
    }

    res.json({ ok: true, sessionId });
  });

  app.get('/api/bos/session/:id/stream', (req, res) => {
    const session = interactiveSessions.get(req.params.id);
    if (!session) {
      return res.status(404).json({ ok: false, error: 'Sesija nije pronađena.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    for (const ev of session.events) {
      res.write(`event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`);
    }

    if (session.finished) {
      res.end();
      return;
    }

    session.listeners.add(res);
    req.on('close', () => {
      session.listeners.delete(res);
    });
  });

  app.post('/api/bos/session/:id/input', (req, res) => {
    const session = interactiveSessions.get(req.params.id);
    if (!session || session.finished) {
      return res.status(404).json({ ok: false, error: 'Program više nije aktivan.' });
    }
    const data = typeof req.body?.data === 'string' ? req.body.data : '';
    session.waitingInput = false;
    resetSessionTimer(
      session,
      10000,
      'Izvršavanje programa je prekinuto zbog vremenskog ograničenja (10s).'
    );
    try {
      session.child.stdin?.write(data, 'utf8');
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, error: 'Greška pri slanju ulaza programu.' });
    }
  });

  app.post('/api/bos/session/:id/debug', (req, res) => {
    const session = interactiveSessions.get(req.params.id);
    if (!session || session.finished || (!session.debugPipe && !session.debugCmdPath)) {
      return res.status(404).json({ ok: false, error: 'Debug sesija nije aktivna.' });
    }
    const writeDebugCmd = (line: string) => {
      if (session.debugPipe) {
        session.debugPipe.write(line, 'utf8');
      } else if (session.debugCmdPath) {
        fs.appendFileSync(session.debugCmdPath, line, 'utf8');
      }
    };
    const cmd = req.body?.command;
    if (cmd === 'breakpoints') {
      const bps: number[] = Array.isArray(req.body?.breakpoints)
        ? req.body.breakpoints.filter((n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0)
        : [];
      try {
        writeDebugCmd(`bp:${bps.join(',')}\n`);
        return res.json({ ok: true });
      } catch {
        return res.status(500).json({ ok: false, error: 'Greška pri slanju breakpointa.' });
      }
    }
    if (cmd !== 'continue' && cmd !== 'step' && cmd !== 'stop') {
      return res.status(400).json({ ok: false, error: 'Nepoznata debugger komanda.' });
    }
    session.pausedDebug = false;
    resetSessionTimer(
      session,
      10000,
      'Izvršavanje programa je prekinuto zbog vremenskog ograničenja (10s).'
    );
    try {
      writeDebugCmd(`${cmd}\n`);
      res.json({ ok: true });
    } catch {
      res.status(500).json({ ok: false, error: 'Greška pri slanju komande debuggeru.' });
    }
  });

  app.post('/api/bos/session/:id/stop', (req, res) => {
    const session = interactiveSessions.get(req.params.id);
    if (!session) {
      return res.json({ ok: true });
    }
    if (!session.finished) {
      killChildProcess(session.child);
      emitSessionEvent(session, 'done', {
        ok: false,
        command: 'pokreni',
        backend: 'BOS Bytecode VM v0.2 (.bosb)',
        elapsedMs: 0,
        stepsExecuted: 0,
        ast: '',
        ir: '',
        tokens: [],
        diagnostics: [],
        error: 'Izvršavanje programa je zaustavljeno od strane korisnika.',
      });
      finalizeSession(session);
    }
    res.json({ ok: true });
  });

  // Run real C++ automated test suite
  app.post('/api/bos/tests', async (_req, res) => {
    if (!ensureBinariesReady() || !ensureExecutable(BOS_TESTS_BIN)) {
      return res.status(503).json({
        ok: false,
        passed: 0,
        total: 0,
        tests: [],
        error: 'Testni binarni fajl nije pronađen.',
      });
    }
    const r = await runBinary(BOS_TESTS_BIN, ['--json'], '', 10000);
    try {
      const data = JSON.parse(r.stdout);
      res.json({ ok: r.exitCode === 0, ...data });
    } catch {
      res.status(500).json({
        ok: false,
        passed: 0,
        total: 0,
        tests: [],
        error: r.stderr ? `Greška pri pokretanju testova: ${r.stderr}` : 'Greška pri pokretanju testova.',
      });
    }
  });

  // Documentation endpoint
  app.get('/api/docs', (_req, res) => {
    try {
      const specPath = path.join(DOCS_DIR, 'SPECIFICATION.md');
      const archPath = path.join(DOCS_DIR, 'ARCHITECTURE.md');
      res.json({
        ok: true,
        specification: fs.existsSync(specPath) ? fs.readFileSync(specPath, 'utf8') : '',
        architecture: fs.existsSync(archPath) ? fs.readFileSync(archPath, 'utf8') : '',
      });
    } catch {
      res.status(500).json({ ok: false, error: 'Greška pri učitavanju dokumentacije.' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    // Vite 8 still calls transport.connect() inside /@vite/client even when hmr/ws are false,
    // which causes uncaught WebSocket errors behind proxies without HMR WS support.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patched = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled in middlewareMode */'
        );
        res.type('application/javascript').send(patched);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BOS Studio lokalni IDE pokrenut na http://localhost:${PORT}`);
  });
}

startServer();
