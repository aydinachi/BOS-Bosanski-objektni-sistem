import React, { useEffect, useRef, useState, useCallback } from 'react';
import Editor, { type OnMount } from '@monaco-editor/react';
import {
  Play,
  Hammer,
  CheckCheck,
  Save,
  FileCode2,
  Plus,
  Trash2,
  X,
  Terminal as TerminalIcon,
  AlertTriangle,
  Binary,
  GitBranch,
  List,
  Loader2,
  Keyboard,
  Square,
  Bug,
  StepForward,
  Download,
  Package,
  Puzzle,
} from 'lucide-react';
import { registerBosLanguage, monaco } from './lib/bosLanguage';
import {
  fetchFiles,
  saveFile,
  deleteFile,
  executeBos,
  startBosSession,
  sendBosSessionInput,
  sendBosDebugCommand,
  stopBosSession,
  runTestSuite,
  fetchDocs,
  fetchVersion,
  downloadBase64File,
  downloadTextFile,
  downloadProjectZip,
  downloadVsCodeVsix,
  type BosFile,
  type BosExecuteResponse,
  type BosTestSuiteResponse,
  type BosDiagnostic,
  type DebugPausedEvent,
} from './lib/api';
import DocsViewer from './components/DocsViewer';
import TestSuitePanel from './components/TestSuitePanel';

registerBosLanguage();

type TopView = 'editor' | 'docs' | 'tests';
type BottomTab = 'terminal' | 'debugger' | 'diagnostics' | 'ir' | 'ast' | 'tokens';

interface TerminalChunk {
  kind: 'stdout' | 'stdin' | 'stderr';
  text: string;
}

const INPUT_TYPE_LABELS: Record<number, string> = {
  0: 'tekst',
  1: 'cijeli broj',
  2: 'decimalni broj',
  3: 'tačno / netačno',
  4: 'znak',
  5: 'veliki cijeli broj',
  6: 'dugi decimalni broj',
};

export default function App() {
  const [view, setView] = useState<TopView>('editor');
  const [files, setFiles] = useState<BosFile[]>([]);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [activeFile, setActiveFile] = useState<string>('');
  const [dirtyFiles, setDirtyFiles] = useState<Record<string, boolean>>({});
  const [fileContents, setFileContents] = useState<Record<string, string>>({});

  const [creatingFile, setCreatingFile] = useState(false);
  const [newFileName, setNewFileName] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [downloadingProject, setDownloadingProject] = useState(false);
  const [downloadingVsix, setDownloadingVsix] = useState(false);

  const [stdinValue, setStdinValue] = useState('');
  const [showStdin, setShowStdin] = useState(false);

  const [runningAction, setRunningAction] = useState<'pokreni' | 'debug' | 'prevedi' | 'provjeri' | null>(null);
  const [execResult, setExecResult] = useState<BosExecuteResponse | null>(null);
  const [bottomTab, setBottomTab] = useState<BottomTab>('terminal');

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [isDebugSession, setIsDebugSession] = useState(false);
  const [debugPaused, setDebugPaused] = useState<DebugPausedEvent | null>(null);
  const [breakpointsByFile, setBreakpointsByFile] = useState<Record<string, number[]>>({});
  const [waitingInputType, setWaitingInputType] = useState<number | null>(null);
  const [terminalChunks, setTerminalChunks] = useState<TerminalChunk[]>([]);
  const [terminalInput, setTerminalInput] = useState('');

  const [testResult, setTestResult] = useState<BosTestSuiteResponse | null>(null);
  const [runningTests, setRunningTests] = useState(false);

  const [docs, setDocs] = useState({ specification: '', architecture: '' });
  const [versionText, setVersionText] = useState('BOS 0.2.0');

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorationsRef = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const activeFileRef = useRef(activeFile);
  const activeSessionRef = useRef(activeSessionId);
  const isDebugSessionRef = useRef(isDebugSession);
  const eventSourceRef = useRef<EventSource | null>(null);
  const terminalInputRef = useRef<HTMLInputElement | null>(null);
  const terminalBottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    activeFileRef.current = activeFile;
  }, [activeFile]);

  useEffect(() => {
    activeSessionRef.current = activeSessionId;
  }, [activeSessionId]);

  useEffect(() => {
    isDebugSessionRef.current = isDebugSession;
  }, [isDebugSession]);

  // Initial data load
  useEffect(() => {
    (async () => {
      try {
        const [loadedFiles, loadedDocs, ver] = await Promise.all([
          fetchFiles(),
          fetchDocs(),
          fetchVersion(),
        ]);
        setFiles(loadedFiles);
        const contentsMap: Record<string, string> = {};
        for (const f of loadedFiles) contentsMap[f.name] = f.content;
        setFileContents(contentsMap);

        const preferred =
          loadedFiles.find((f) => f.name === 'dobrodosli.bos')?.name ||
          loadedFiles[0]?.name ||
          '';
        if (preferred) {
          setOpenTabs([preferred]);
          setActiveFile(preferred);
        }
        if (loadedDocs.ok) {
          setDocs({
            specification: loadedDocs.specification,
            architecture: loadedDocs.architecture,
          });
        }
        setVersionText(ver);
      } catch (err) {
        setFileError(err instanceof Error ? err.message : 'Greška pri inicijalizaciji.');
      }
    })();
  }, []);

  // Sync Monaco inline diagnostic markers whenever execResult changes
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    if (!model) return;

    const diagnostics = execResult?.diagnostics ?? [];
    if (diagnostics.length === 0) {
      monaco.editor.setModelMarkers(model, 'bos', []);
      return;
    }

    const markers: monaco.editor.IMarkerData[] = diagnostics.map((d) => ({
      severity:
        d.level === 'upozorenje'
          ? monaco.MarkerSeverity.Warning
          : monaco.MarkerSeverity.Error,
      message: `${d.stage}${d.code ? ` [${d.code}]` : ''}: ${d.message}`,
      startLineNumber: Math.max(1, d.line),
      startColumn: Math.max(1, d.column),
      endLineNumber: Math.max(1, d.line),
      endColumn: Math.max(2, d.column + 8),
    }));
    monaco.editor.setModelMarkers(model, 'bos', markers);
  }, [execResult, activeFile]);

  // Sync Monaco breakpoint and paused-line decorations
  useEffect(() => {
    const col = decorationsRef.current;
    if (!col) return;
    const bps = activeFile ? breakpointsByFile[activeFile] ?? [] : [];
    const nextDecorations: monaco.editor.IModelDeltaDecoration[] = bps.map((ln) => ({
      range: new monaco.Range(ln, 1, ln, 1),
      options: {
        isWholeLine: false,
        glyphMarginClassName: 'bos-bp-glyph',
        glyphMarginHoverMessage: { value: `Breakpoint (linija ${ln}) — klikni za uklanjanje` },
      },
    }));

    if (debugPaused && debugPaused.line > 0) {
      nextDecorations.push({
        range: new monaco.Range(debugPaused.line, 1, debugPaused.line, 1),
        options: {
          isWholeLine: true,
          className: 'bos-paused-line',
          glyphMarginClassName: 'bos-paused-glyph',
          glyphMarginHoverMessage: { value: `Pauzirano na liniji ${debugPaused.line}` },
        },
      });
      editorRef.current?.revealLineInCenterIfOutsideViewport(debugPaused.line);
    }

    col.set(nextDecorations);
  }, [activeFile, breakpointsByFile, debugPaused]);

  const openFile = useCallback((name: string) => {
    setOpenTabs((prev) => (prev.includes(name) ? prev : [...prev, name]));
    setActiveFile(name);
    setView('editor');
  }, []);

  const closeTab = (name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t !== name);
      if (activeFile === name) {
        setActiveFile(next[next.length - 1] || '');
      }
      return next;
    });
  };

  const handleSaveCurrent = useCallback(async () => {
    if (!activeFile) return;
    const content = fileContents[activeFile] ?? '';
    try {
      await saveFile(activeFile, content);
      setDirtyFiles((prev) => ({ ...prev, [activeFile]: false }));
      setFileError(null);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Greška pri snimanju.');
    }
  }, [activeFile, fileContents]);

  // Auto-scroll terminal and focus input when waiting for učitaj
  useEffect(() => {
    if (bottomTab === 'terminal') {
      terminalBottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [terminalChunks, waitingInputType, bottomTab]);

  useEffect(() => {
    if (waitingInputType !== null && bottomTab === 'terminal') {
      terminalInputRef.current?.focus();
    }
  }, [waitingInputType, bottomTab]);

  useEffect(() => {
    return () => {
      eventSourceRef.current?.close();
    };
  }, []);

  const handleStopSession = useCallback(async () => {
    const sid = activeSessionId;
    if (!sid) return;
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    setActiveSessionId(null);
    setIsDebugSession(false);
    setDebugPaused(null);
    setWaitingInputType(null);
    setRunningAction(null);
    try {
      await stopBosSession(sid);
    } catch {
      // ignore
    }
    setTerminalChunks((prev) => [
      ...prev,
      { kind: 'stderr', text: '\n[Izvršavanje zaustavljeno]\n' },
    ]);
  }, [activeSessionId]);

  const handleDebugCommand = useCallback(
    async (command: 'continue' | 'step' | 'stop') => {
      if (!activeSessionId) return;
      if (command === 'stop') {
        await handleStopSession();
        return;
      }
      setDebugPaused(null);
      try {
        await sendBosDebugCommand(activeSessionId, { command });
      } catch (err) {
        setFileError(err instanceof Error ? err.message : 'Greška u komunikaciji sa debuggerom.');
      }
    },
    [activeSessionId, handleStopSession]
  );

  const handleSendTerminalLine = useCallback(async () => {
    if (!activeSessionId) return;
    const line = terminalInput;
    setTerminalInput('');
    setWaitingInputType(null);
    setTerminalChunks((prev) => [...prev, { kind: 'stdin', text: `${line}\n` }]);
    try {
      await sendBosSessionInput(activeSessionId, `${line}\n`);
    } catch (err) {
      setTerminalChunks((prev) => [
        ...prev,
        {
          kind: 'stderr',
          text: err instanceof Error ? `${err.message}\n` : 'Greška pri slanju ulaza.\n',
        },
      ]);
    }
  }, [activeSessionId, terminalInput]);

  const handleAction = useCallback(
    async (action: 'pokreni' | 'debug' | 'prevedi' | 'provjeri') => {
      if (!activeFile) return;
      setView('editor');
      setFileError(null);
      const code = fileContents[activeFile] ?? '';

      // Auto-save dirty file before running
      if (dirtyFiles[activeFile]) {
        try {
          await saveFile(activeFile, code);
          setDirtyFiles((prev) => ({ ...prev, [activeFile]: false }));
        } catch {
          // Proceed even if save failed
        }
      }

      if (action === 'prevedi' || action === 'provjeri') {
        setRunningAction(action);
        try {
          const res = await executeBos(action, activeFile, code, stdinValue);
          setExecResult(res);
          if (!res.ok && (res.diagnostics?.length ?? 0) > 0) {
            setBottomTab('diagnostics');
          } else {
            setBottomTab('terminal');
          }
        } catch (err) {
          setFileError(err instanceof Error ? err.message : 'Greška pri komunikaciji sa kompajlerom.');
        } finally {
          setRunningAction(null);
        }
        return;
      }

      // Live interactive execution for `pokreni` or `debug`
      const debugMode = action === 'debug';
      eventSourceRef.current?.close();
      eventSourceRef.current = null;
      if (activeSessionId) {
        stopBosSession(activeSessionId).catch(() => {});
      }

      setRunningAction(action);
      setIsDebugSession(debugMode);
      setDebugPaused(null);
      setBottomTab(debugMode ? 'debugger' : 'terminal');
      setWaitingInputType(null);
      setTerminalInput('');
      setTerminalChunks(
        stdinValue.length > 0
          ? [{ kind: 'stdin', text: stdinValue.endsWith('\n') ? stdinValue : `${stdinValue}\n` }]
          : []
      );
      setExecResult({
        ok: true,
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
      });

      try {
        const bps = breakpointsByFile[activeFile] ?? [];
        const sessionId = await startBosSession(
          activeFile,
          code,
          stdinValue,
          debugMode ? { mode: 'debug', breakpoints: bps, stopOnEntry: bps.length === 0 } : { mode: 'run' }
        );
        setActiveSessionId(sessionId);

        const es = new EventSource(`/api/bos/session/${encodeURIComponent(sessionId)}/stream`);
        eventSourceRef.current = es;

        es.addEventListener('meta', (ev) => {
          try {
            const meta = JSON.parse((ev as MessageEvent).data);
            setExecResult((prev) => ({
              ...(prev ?? {
                ok: true,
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
              }),
              ast: typeof meta.ast === 'string' ? meta.ast : prev?.ast ?? '',
              ir: typeof meta.ir === 'string' ? meta.ir : prev?.ir ?? '',
              tokens: Array.isArray(meta.tokens) ? meta.tokens : prev?.tokens ?? [],
            }));
          } catch {
            // ignore
          }
        });

        es.addEventListener('debug_paused', (ev) => {
          try {
            const paused: DebugPausedEvent = JSON.parse((ev as MessageEvent).data);
            setDebugPaused(paused);
            setBottomTab('debugger');
          } catch {
            // ignore
          }
        });

        es.addEventListener('stdout', (ev) => {
          try {
            const { text } = JSON.parse((ev as MessageEvent).data);
            if (typeof text === 'string' && text.length > 0) {
              setTerminalChunks((prev) => [...prev, { kind: 'stdout', text }]);
            }
          } catch {
            // ignore
          }
        });

        es.addEventListener('stderr', (ev) => {
          try {
            const { text } = JSON.parse((ev as MessageEvent).data);
            if (typeof text === 'string' && text.length > 0) {
              setTerminalChunks((prev) => [...prev, { kind: 'stderr', text }]);
            }
          } catch {
            // ignore
          }
        });

        es.addEventListener('wait_input', (ev) => {
          try {
            const { typeTag } = JSON.parse((ev as MessageEvent).data);
            setWaitingInputType(typeof typeTag === 'number' ? typeTag : 0);
            setBottomTab('terminal');
          } catch {
            setWaitingInputType(0);
            setBottomTab('terminal');
          }
        });

        es.addEventListener('done', (ev) => {
          es.close();
          if (eventSourceRef.current === es) {
            eventSourceRef.current = null;
          }
          setActiveSessionId(null);
          setIsDebugSession(false);
          setDebugPaused(null);
          setWaitingInputType(null);
          setRunningAction(null);
          try {
            const done = JSON.parse((ev as MessageEvent).data);
            const diags: BosDiagnostic[] = Array.isArray(done.diagnostics) ? done.diagnostics : [];
            setExecResult({
              ok: Boolean(done.ok),
              command: 'pokreni',
              backend: done.backend ?? 'BOS Bytecode VM v0.2 (.bosb)',
              elapsedMs: typeof done.elapsedMs === 'number' ? done.elapsedMs : 0,
              stepsExecuted: typeof done.stepsExecuted === 'number' ? done.stepsExecuted : 0,
              output: '',
              compileNote: '',
              ast: typeof done.ast === 'string' ? done.ast : '',
              ir: typeof done.ir === 'string' ? done.ir : '',
              tokens: Array.isArray(done.tokens) ? done.tokens : [],
              diagnostics: diags,
              error: typeof done.error === 'string' ? done.error : undefined,
            });
            if (!done.ok && diags.length > 0) {
              const hasCompileError = diags.some((d) => d.stage !== 'Greška izvršavanja');
              if (hasCompileError) {
                setBottomTab('diagnostics');
              } else {
                setBottomTab('terminal');
              }
            }
          } catch {
            // ignore
          }
        });

        es.onerror = () => {
          if (es.readyState === EventSource.CLOSED) {
            setActiveSessionId(null);
            setIsDebugSession(false);
            setDebugPaused(null);
            setWaitingInputType(null);
            setRunningAction(null);
          }
        };
      } catch (err) {
        setActiveSessionId(null);
        setIsDebugSession(false);
        setDebugPaused(null);
        setWaitingInputType(null);
        setRunningAction(null);
        setFileError(err instanceof Error ? err.message : 'Greška pri pokretanju programa.');
      }
    },
    [activeFile, fileContents, dirtyFiles, stdinValue, activeSessionId, breakpointsByFile]
  );

  // Global keyboard shortcuts (Ctrl/Cmd+S, Ctrl/Cmd+Enter)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveCurrent();
      } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleAction('pokreni');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveCurrent, handleAction]);

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    let trimmed = newFileName.trim();
    if (!trimmed) return;
    if (!trimmed.endsWith('.bos')) trimmed += '.bos';

    const template = `// ${trimmed}\nispisi "Pozdrav iz ${trimmed}!"\n`;
    try {
      await saveFile(trimmed, template);
      const refreshed = await fetchFiles();
      setFiles(refreshed);
      setFileContents((prev) => ({ ...prev, [trimmed]: template }));
      setDirtyFiles((prev) => ({ ...prev, [trimmed]: false }));
      openFile(trimmed);
      setCreatingFile(false);
      setNewFileName('');
      setFileError(null);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Neispravan naziv datoteke.');
    }
  };

  const handleDeleteFile = async (name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await deleteFile(name);
      const refreshed = await fetchFiles();
      setFiles(refreshed);
      setOpenTabs((prev) => {
        const next = prev.filter((t) => t !== name);
        if (activeFile === name) {
          setActiveFile(next[next.length - 1] || refreshed[0]?.name || '');
        }
        return next;
      });
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Greška pri brisanju.');
    }
  };

  const handleRunTests = async () => {
    setRunningTests(true);
    try {
      const res = await runTestSuite();
      setTestResult(res);
    } finally {
      setRunningTests(false);
    }
  };

  const handleInsertSnippet = async (filename: string, code: string) => {
    try {
      await saveFile(filename, code);
      const refreshed = await fetchFiles();
      setFiles(refreshed);
      setFileContents((prev) => ({ ...prev, [filename]: code }));
      openFile(filename);
    } catch (err) {
      setFileError(err instanceof Error ? err.message : 'Greška pri kreiranju primjera.');
    }
  };

  const jumpToDiagnostic = (diag: BosDiagnostic) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.revealLineInCenter(diag.line);
    editor.setPosition({ lineNumber: diag.line, column: diag.column });
    editor.focus();
  };

  const handleEditorMount: OnMount = (editor) => {
    editorRef.current = editor;
    decorationsRef.current = editor.createDecorationsCollection([]);
    editor.onMouseDown((e) => {
      const targetType = e.target.type;
      if (
        targetType !== monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
        targetType !== monaco.editor.MouseTargetType.GUTTER_LINE_NUMBERS
      ) {
        return;
      }
      const lineNumber = e.target.position?.lineNumber;
      const fname = activeFileRef.current;
      if (!lineNumber || !fname) return;

      setBreakpointsByFile((prev) => {
        const cur = prev[fname] ?? [];
        const exists = cur.includes(lineNumber);
        const next = exists
          ? cur.filter((n) => n !== lineNumber)
          : [...cur, lineNumber].sort((a, b) => a - b);

        if (activeSessionRef.current && isDebugSessionRef.current) {
          sendBosDebugCommand(activeSessionRef.current, {
            command: 'breakpoints',
            breakpoints: next,
          }).catch(() => {});
        }
        return { ...prev, [fname]: next };
      });
    });
  };

  const activeCode = activeFile ? fileContents[activeFile] ?? '' : '';
  const diagnostics = execResult?.diagnostics ?? [];
  const tokens = execResult?.tokens ?? [];
  const diagCount = diagnostics.length;

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#0B0F17] text-slate-100">
      {/* Top Bar — 3-Zone Contract */}
      <header className="h-12 shrink-0 flex items-center justify-between gap-8 px-5 border-b border-slate-800/80 bg-[#0E131F]">
        <button
          onClick={() => setView('editor')}
          className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          BOS Studio
        </button>

        <nav className="flex items-center gap-6 text-sm font-medium">
          <button
            onClick={() => setView('editor')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              view === 'editor'
                ? 'text-amber-400 border-b border-amber-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Editor
          </button>
          <button
            onClick={() => setView('docs')}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              view === 'docs'
                ? 'text-amber-400 border-b border-amber-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Specifikacija
          </button>
          <button
            onClick={() => {
              setView('tests');
              if (!testResult && !runningTests) handleRunTests();
            }}
            className={`py-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              view === 'tests'
                ? 'text-amber-400 border-b border-amber-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Testovi
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            onClick={() => handleAction('pokreni')}
            disabled={!activeFile || runningAction !== null}
            className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {runningAction === 'pokreni' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>Pokreni</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      {view === 'docs' ? (
        <DocsViewer
          specification={docs.specification}
          architecture={docs.architecture}
          versionText={versionText}
          onInsertSnippet={handleInsertSnippet}
        />
      ) : view === 'tests' ? (
        <TestSuitePanel
          result={testResult}
          running={runningTests}
          onRunTests={handleRunTests}
        />
      ) : (
        <div className="flex-1 flex overflow-hidden">
          {/* Left File Explorer Sidebar */}
          <aside className="w-60 shrink-0 flex flex-col border-r border-slate-800/80 bg-[#0E131F]">
            <div className="h-10 px-4 flex items-center justify-between border-b border-slate-800/70">
              <span className="text-xs font-semibold text-slate-400">Radni prostor</span>
              <button
                onClick={() => {
                  setCreatingFile((v) => !v);
                  setFileError(null);
                }}
                title="Nova .bos datoteka"
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            {creatingFile && (
              <form
                onSubmit={handleCreateFile}
                className="p-2.5 border-b border-slate-800/70 bg-[#121827] space-y-2"
              >
                <input
                  type="text"
                  value={newFileName}
                  onChange={(e) => setNewFileName(e.target.value)}
                  placeholder="novi_program.bos"
                  autoFocus
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700 rounded text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCreatingFile(false)}
                    className="px-2.5 py-1 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    Odustani
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 text-xs font-medium bg-amber-500 text-slate-950 rounded hover:bg-amber-400 cursor-pointer"
                  >
                    Kreiraj
                  </button>
                </div>
              </form>
            )}

            {fileError && (
              <div className="px-3 py-2 text-xs text-red-300 bg-red-950/40 border-b border-red-900/50">
                {fileError}
              </div>
            )}

            <div className="flex-1 overflow-y-auto py-2">
              {files.map((f) => {
                const isActive = f.name === activeFile;
                const isDirty = !!dirtyFiles[f.name];
                return (
                  <div
                    key={f.name}
                    onClick={() => openFile(f.name)}
                    className={`group flex items-center justify-between px-4 py-2 text-xs cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-slate-800/80 text-white font-medium'
                        : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileCode2
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isActive ? 'text-amber-400' : 'text-slate-500'
                        }`}
                      />
                      <span className="font-mono truncate">
                        {f.name}
                        {isDirty ? ' *' : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          downloadTextFile(fileContents[f.name] ?? f.content, f.name);
                        }}
                        title={`Preuzmi ${f.name}`}
                        className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-500 hover:text-amber-400 transition-opacity cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      {files.length > 1 && (
                        <button
                          onClick={(e) => handleDeleteFile(f.name, e)}
                          title="Obriši datoteku"
                          className="opacity-0 group-hover:opacity-100 p-0.5 text-slate-500 hover:text-red-400 transition-opacity cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="px-4 py-3 border-t border-slate-800/70 text-[11px] text-slate-500 space-y-2">
              <button
                type="button"
                disabled={downloadingProject}
                title="Preuzmi kompletan lokalni BOS Studio IDE + C++17 kompajler za Windows, Linux i macOS (.zip)"
                onClick={async () => {
                  setDownloadingProject(true);
                  setFileError(null);
                  try {
                    await downloadProjectZip();
                  } catch (err) {
                    setFileError(
                      err instanceof Error ? err.message : 'Greška pri preuzimanju ZIP arhive.'
                    );
                  } finally {
                    setDownloadingProject(false);
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                {downloadingProject ? (
                  <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                ) : (
                  <Package className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
                <span>{downloadingProject ? 'Pakovanje...' : 'Preuzmi lokalni IDE (.zip)'}</span>
              </button>
              <button
                type="button"
                disabled={downloadingVsix}
                onClick={async () => {
                  setDownloadingVsix(true);
                  setFileError(null);
                  try {
                    await downloadVsCodeVsix();
                  } catch (err) {
                    setFileError(
                      err instanceof Error
                        ? err.message
                        : 'Greška pri preuzimanju VS Code ekstenzije.'
                    );
                  } finally {
                    setDownloadingVsix(false);
                  }
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded border border-slate-700/80 bg-[#0B0F17] text-slate-200 hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-60 transition-colors cursor-pointer whitespace-nowrap"
              >
                {downloadingVsix ? (
                  <Loader2 className="w-3.5 h-3.5 text-amber-400 animate-spin shrink-0" />
                ) : (
                  <Puzzle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                )}
                <span>{downloadingVsix ? 'Pakovanje...' : 'VS Code ekstenzija (.vsix)'}</span>
              </button>
              <div>BOS v0.2 · C++17 kompajler</div>
              <div className="font-mono text-slate-500">Ctrl+Enter pokreni · Ctrl+S snimi</div>
            </div>
          </aside>

          {/* Center Editor + Bottom Workbench */}
          <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {/* Editor Tabs & Workspace Actions Toolbar */}
            <div className="h-10 shrink-0 flex items-center justify-between border-b border-slate-800/80 bg-[#0E131F] px-2">
              <div className="flex items-center overflow-x-auto min-w-0 h-full">
                {openTabs.map((tab) => {
                  const isActive = tab === activeFile;
                  return (
                    <div
                      key={tab}
                      onClick={() => setActiveFile(tab)}
                      className={`h-full flex items-center gap-2 px-3.5 text-xs font-mono border-r border-slate-800/70 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'bg-[#0E131F] text-amber-300 border-b-2 border-b-amber-400'
                          : 'bg-[#0B0F17]/60 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <span>
                        {tab}
                        {dirtyFiles[tab] ? ' *' : ''}
                      </span>
                      <button
                        onClick={(e) => closeTab(tab, e)}
                        className="text-slate-500 hover:text-slate-200 cursor-pointer"
                        aria-label={`Zatvori ${tab}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 pl-3 shrink-0">
                <button
                  onClick={() => handleAction('debug')}
                  disabled={!activeFile || runningAction !== null}
                  title="Pokreni sa debuggerom i breakpointima"
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {runningAction === 'debug' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Bug className="w-3.5 h-3.5 text-rose-400" />
                  )}
                  <span>Debug</span>
                </button>
                <button
                  onClick={() => handleAction('provjeri')}
                  disabled={!activeFile || runningAction !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {runningAction === 'provjeri' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="w-3.5 h-3.5 text-sky-400" />
                  )}
                  <span>Provjeri</span>
                </button>
                <button
                  onClick={() => handleAction('prevedi')}
                  disabled={!activeFile || runningAction !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {runningAction === 'prevedi' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Hammer className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>Prevedi (.bosb)</span>
                </button>
                <button
                  onClick={handleSaveCurrent}
                  disabled={!activeFile || !dirtyFiles[activeFile]}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Snimi</span>
                </button>
                <button
                  onClick={() => setShowStdin((s) => !s)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                    showStdin
                      ? 'bg-slate-800 text-amber-300'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800'
                  }`}
                >
                  <Keyboard className="w-3.5 h-3.5" />
                  <span>Ulaz (stdin)</span>
                </button>
              </div>
            </div>

            {/* Optional Stdin Input Strip for `ucitaj` */}
            {showStdin && (
              <div className="shrink-0 px-4 py-2.5 bg-[#121827] border-b border-slate-800/80 flex items-start gap-3">
                <span className="text-xs text-slate-400 pt-1 whitespace-nowrap">
                  Standardni ulaz za <code className="font-mono text-amber-300">ucitaj</code>:
                </span>
                <textarea
                  value={stdinValue}
                  onChange={(e) => setStdinValue(e.target.value)}
                  rows={2}
                  placeholder="Unesite linije ulaza (svaki ucitaj čita jednu liniju)..."
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-[#0B0F17] border border-slate-700 rounded text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-500 resize-none"
                />
              </div>
            )}

            {/* Monaco Editor Canvas */}
            <div className="flex-1 min-h-0 bg-[#0E131F]">
              {activeFile ? (
                <Editor
                  height="100%"
                  language="bos"
                  theme="bos-dark"
                  path={activeFile}
                  value={activeCode}
                  onMount={handleEditorMount}
                  onChange={(val) => {
                    const nextVal = val ?? '';
                    setFileContents((prev) => ({ ...prev, [activeFile]: nextVal }));
                    setDirtyFiles((prev) => ({ ...prev, [activeFile]: true }));
                  }}
                  options={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: 13.5,
                    lineHeight: 22,
                    minimap: { enabled: false },
                    scrollBeyondLastLine: false,
                    automaticLayout: true,
                    tabSize: 4,
                    insertSpaces: true,
                    padding: { top: 14, bottom: 14 },
                    renderLineHighlight: 'line',
                    smoothScrolling: true,
                    cursorBlinking: 'smooth',
                    glyphMargin: true,
                  }}
                />
              ) : (
                <div className="h-full flex items-center justify-center text-sm text-slate-500">
                  Odaberite ili kreirajte .bos datoteku u lijevom panelu.
                </div>
              )}
            </div>

            {/* Bottom Compiler Workbench Panel */}
            <section className="h-72 shrink-0 flex flex-col border-t border-slate-800/90 bg-[#0B0F17]">
              <div className="h-9 shrink-0 flex items-center justify-between px-4 border-b border-slate-800/80 bg-[#0E131F]">
                <div className="flex items-center gap-1">
                  <button
                    onClick={() => setBottomTab('terminal')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      bottomTab === 'terminal'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <TerminalIcon className="w-3.5 h-3.5" />
                    <span>Terminal</span>
                  </button>
                  <button
                    onClick={() => setBottomTab('debugger')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      bottomTab === 'debugger'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Bug className={`w-3.5 h-3.5 ${debugPaused ? 'text-amber-400' : ''}`} />
                    <span>
                      Debugger{debugPaused ? ` (L${debugPaused.line})` : ''}
                    </span>
                  </button>
                  <button
                    onClick={() => setBottomTab('diagnostics')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      bottomTab === 'diagnostics'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <AlertTriangle
                      className={`w-3.5 h-3.5 ${diagCount > 0 ? 'text-red-400' : ''}`}
                    />
                    <span>
                      Dijagnostika{diagCount > 0 ? ` (${diagCount})` : ''}
                    </span>
                  </button>
                  <button
                    onClick={() => setBottomTab('ir')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      bottomTab === 'ir'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Binary className="w-3.5 h-3.5" />
                    <span>IR Bajtkod</span>
                  </button>
                  <button
                    onClick={() => setBottomTab('ast')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      bottomTab === 'ast'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    <span>AST</span>
                  </button>
                  <button
                    onClick={() => setBottomTab('tokens')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                      bottomTab === 'tokens'
                        ? 'bg-slate-800 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>
                      Tokeni{execResult ? ` (${tokens.length})` : ''}
                    </span>
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  {activeSessionId && (
                    <button
                      onClick={handleStopSession}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded bg-red-500/15 text-red-300 border border-red-500/30 hover:bg-red-500/25 transition-colors cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Zaustavi</span>
                    </button>
                  )}

                  {execResult && (
                    <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                      {activeSessionId ? (
                        <span className="text-amber-400">
                          {debugPaused
                            ? `PAUZIRANO (L${debugPaused.line})`
                            : waitingInputType !== null
                            ? 'ČEKA UNOS'
                            : 'IZVRŠAVA SE'}
                        </span>
                      ) : (
                        <span className={execResult.ok ? 'text-emerald-400' : 'text-red-400'}>
                          {execResult.ok ? 'OK' : 'GREŠKA'}
                        </span>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>bos {execResult.command}</span>
                      {!activeSessionId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{(execResult.elapsedMs ?? 0).toFixed(2)} ms</span>
                        </>
                      )}
                      {execResult.command === 'pokreni' && !activeSessionId && (execResult.stepsExecuted ?? 0) > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{execResult.stepsExecuted} VM instr.</span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div
                onClick={() => {
                  if (bottomTab === 'terminal' && activeSessionId) {
                    terminalInputRef.current?.focus();
                  }
                }}
                className={`flex-1 overflow-y-auto p-4 font-mono text-xs ${
                  bottomTab === 'terminal' && activeSessionId ? 'cursor-text' : ''
                }`}
              >
                {bottomTab === 'debugger' ? (
                  <div className="space-y-4 font-sans">
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800/80">
                      <div className="text-xs text-slate-300">
                        {debugPaused ? (
                          <span>
                            Pauzirano na liniji{' '}
                            <span className="font-mono font-semibold text-amber-400 tabular-nums">
                              {debugPaused.line}
                            </span>
                            {debugPaused.callStack[0] && (
                              <span className="text-slate-400">
                                {' '}
                                u <code className="font-mono text-slate-200">{debugPaused.callStack[0].functionName}</code>
                              </span>
                            )}
                          </span>
                        ) : isDebugSession ? (
                          <span className="text-sky-400">Debug sesija je aktivna...</span>
                        ) : (
                          <span className="text-slate-400">
                            Kliknite pored broja linije u editoru da postavite breakpoint, zatim pokrenite{' '}
                            <span className="text-slate-200 font-medium">Debug</span>.
                          </span>
                        )}
                      </div>

                      {isDebugSession && (
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleDebugCommand('continue')}
                            disabled={!debugPaused}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Play className="w-3 h-3 fill-current" />
                            <span>Nastavi</span>
                          </button>
                          <button
                            onClick={() => handleDebugCommand('step')}
                            disabled={!debugPaused}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <StepForward className="w-3.5 h-3.5" />
                            <span>Korak</span>
                          </button>
                          <button
                            onClick={() => handleDebugCommand('stop')}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded bg-red-500/15 text-red-300 border border-red-500/30 hover:bg-red-500/25 transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Square className="w-3 h-3 fill-current" />
                            <span>Zaustavi</span>
                          </button>
                        </div>
                      )}
                    </div>

                    {debugPaused && (
                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                        <div className="rounded border border-slate-800/80 bg-[#0E131F] p-3 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Pozivni stek (Call Stack)
                          </div>
                          <div className="space-y-1 font-mono text-xs tabular-nums">
                            {debugPaused.callStack.map((frame, i) => (
                              <div
                                key={i}
                                className={`flex items-center justify-between px-2 py-1 rounded ${
                                  i === 0 ? 'bg-amber-500/10 text-amber-300' : 'text-slate-300'
                                }`}
                              >
                                <span className="truncate">{frame.functionName}</span>
                                <span className="text-slate-400 shrink-0 ml-2">L{frame.line}</span>
                              </div>
                            ))}
                          </div>
                        </div>

                        <div className="rounded border border-slate-800/80 bg-[#0E131F] p-3 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Lokalne promjenljive ({debugPaused.locals.length})
                          </div>
                          {debugPaused.locals.length === 0 ? (
                            <div className="text-xs text-slate-500">Nema lokalnih promjenljivih u ovom opsegu.</div>
                          ) : (
                            <table className="w-full text-left border-collapse font-mono text-xs tabular-nums">
                              <thead>
                                <tr className="border-b border-slate-800 text-slate-400">
                                  <th className="py-1 pr-2 font-medium">Ime</th>
                                  <th className="py-1 pr-2 font-medium">Tip</th>
                                  <th className="py-1 font-medium">Vrijednost</th>
                                </tr>
                              </thead>
                              <tbody>
                                {debugPaused.locals.map((v, i) => (
                                  <tr key={i} className="border-b border-slate-800/40">
                                    <td className="py-1 pr-2 text-slate-200">{v.name}</td>
                                    <td className="py-1 pr-2 text-sky-400">{v.type}</td>
                                    <td className="py-1 text-amber-300 break-all">{v.value}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>

                        <div className="rounded border border-slate-800/80 bg-[#0E131F] p-3 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                            Globalne promjenljive ({debugPaused.globals.length})
                          </div>
                          {debugPaused.globals.length === 0 ? (
                            <div className="text-xs text-slate-500">Nema globalnih promjenljivih.</div>
                          ) : (
                            <table className="w-full text-left border-collapse font-mono text-xs tabular-nums">
                              <thead>
                                <tr className="border-b border-slate-800 text-slate-400">
                                  <th className="py-1 pr-2 font-medium">Ime</th>
                                  <th className="py-1 pr-2 font-medium">Tip</th>
                                  <th className="py-1 font-medium">Vrijednost</th>
                                </tr>
                              </thead>
                              <tbody>
                                {debugPaused.globals.map((v, i) => (
                                  <tr key={i} className="border-b border-slate-800/40">
                                    <td className="py-1 pr-2 text-slate-200">{v.name}</td>
                                    <td className="py-1 pr-2 text-sky-400">{v.type}</td>
                                    <td className="py-1 text-amber-300 break-all">{v.value}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ) : !execResult ? (
                  <div className="text-slate-500">
                    Pokrenite <span className="text-slate-300">Pokreni</span>,{' '}
                    <span className="text-slate-300">Debug</span>,{' '}
                    <span className="text-slate-300">Prevedi (.bosb)</span> ili{' '}
                    <span className="text-slate-300">Provjeri</span> da vidite stvarni izlaz C++17 BOS kompajlera.
                  </div>
                ) : bottomTab === 'terminal' ? (
                  <div className="space-y-3">
                    {execResult.command === 'provjeri' && execResult.ok && (
                      <div className="text-emerald-400">
                        Provjera uspješna: datoteka &apos;{activeFile}&apos; nema leksičkih, sintaksnih ni semantičkih grešaka.
                      </div>
                    )}

                    {execResult.command === 'prevedi' && execResult.ok && (
                      <div className="space-y-2.5">
                        <pre className="text-emerald-300 whitespace-pre-wrap leading-relaxed">
                          {execResult.compileNote}
                        </pre>
                        {execResult.bytecodeSize && execResult.bytecodeSize > 0 && (
                          <div className="p-3 rounded bg-[#0E131F] border border-slate-800/80 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-slate-400">
                                Artifakt: <span className="text-slate-200">{execResult.artifactName}</span>{' '}
                                · Veličina: <span className="text-amber-300">{execResult.bytecodeSize} bajtova</span>{' '}
                                · Zaglavlje: <span className="text-slate-200">BOSB v2</span>
                              </div>
                              {execResult.bytecodeBase64 && execResult.artifactName && (
                                <button
                                  onClick={() =>
                                    downloadBase64File(execResult.bytecodeBase64!, execResult.artifactName!)
                                  }
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-sans font-medium rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-colors cursor-pointer"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Preuzmi {execResult.artifactName}</span>
                                </button>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-400 break-all">
                              {execResult.bytecodeHexPreview}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {execResult.command === 'pokreni' && (
                      <div className="space-y-1">
                        {terminalChunks.length > 0 && (
                          <pre className="whitespace-pre-wrap leading-relaxed">
                            {terminalChunks.map((chunk, idx) => (
                              <span
                                key={idx}
                                className={
                                  chunk.kind === 'stdin'
                                    ? 'text-amber-300'
                                    : chunk.kind === 'stderr'
                                    ? 'text-red-400'
                                    : 'text-slate-100'
                                }
                              >
                                {chunk.text}
                              </span>
                            ))}
                          </pre>
                        )}

                        {activeSessionId ? (
                          <div className="flex items-center gap-2 pt-0.5">
                            <span
                              className={`select-none ${
                                waitingInputType !== null
                                  ? 'text-amber-400 animate-pulse'
                                  : 'text-slate-500'
                              }`}
                            >
                              &gt;
                            </span>
                            <input
                              ref={terminalInputRef}
                              type="text"
                              autoFocus
                              value={terminalInput}
                              onChange={(e) => setTerminalInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSendTerminalLine();
                                } else if (e.ctrlKey && e.key.toLowerCase() === 'c') {
                                  e.preventDefault();
                                  handleStopSession();
                                }
                              }}
                              placeholder={
                                waitingInputType !== null
                                  ? `Unesite ${INPUT_TYPE_LABELS[waitingInputType] ?? 'vrijednost'} i pritisnite Enter...`
                                  : 'Upišite ulaz i pritisnite Enter...'
                              }
                              className="flex-1 bg-transparent text-amber-300 placeholder:text-slate-600 focus:outline-none caret-amber-400"
                            />
                          </div>
                        ) : (
                          terminalChunks.length === 0 &&
                          execResult.ok && (
                            <div className="text-slate-500">
                              (Program je završen bez ispisa na standardni izlaz.)
                            </div>
                          )
                        )}
                      </div>
                    )}

                    {!execResult.ok && execResult.error && (
                      <div className="text-red-400 whitespace-pre-wrap">{execResult.error}</div>
                    )}

                    {!execResult.ok && diagnostics.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {diagnostics.map((d, i) => (
                          <div key={i} className="text-red-400 whitespace-pre-wrap">
                            {d.formatted}
                          </div>
                        ))}
                      </div>
                    )}
                    <div ref={terminalBottomRef} />
                  </div>
                ) : bottomTab === 'diagnostics' ? (
                  diagnostics.length === 0 && !execResult.error ? (
                    <div className="text-emerald-400">
                      Nema pronađenih grešaka ni upozorenja.
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {execResult.error && (
                        <div className="px-3 py-2 rounded bg-[#0E131F] border border-red-500/40 text-red-400">
                          {execResult.error}
                        </div>
                      )}
                      {diagnostics.map((d, idx) => (
                        <button
                          key={idx}
                          onClick={() => jumpToDiagnostic(d)}
                          className="w-full text-left px-3 py-2 rounded bg-[#0E131F] border border-slate-800/80 hover:border-red-500/50 transition-colors flex items-start justify-between gap-4 cursor-pointer"
                        >
                          <div className="space-y-0.5">
                            <div className="text-red-400 font-medium">
                              {d.stage} {d.code ? `[${d.code}]` : ''}
                            </div>
                            <div className="text-slate-200 font-sans text-xs">{d.message}</div>
                          </div>
                          <span className="text-slate-400 whitespace-nowrap shrink-0">
                            {d.file}:{d.line}:{d.column}
                          </span>
                        </button>
                      ))}
                    </div>
                  )
                ) : bottomTab === 'ir' ? (
                  execResult.ir ? (
                    <pre className="text-slate-200 whitespace-pre leading-relaxed">
                      {execResult.ir}
                    </pre>
                  ) : (
                    <div className="text-slate-500">
                      Bajtkod IR nije generisan (ispravite greške u kodu).
                    </div>
                  )
                ) : bottomTab === 'ast' ? (
                  execResult.ast ? (
                    <pre className="text-slate-200 whitespace-pre leading-relaxed">
                      {execResult.ast}
                    </pre>
                  ) : (
                    <div className="text-slate-500">AST nije dostupan.</div>
                  )
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-800 text-slate-400">
                          <th className="py-1.5 pr-4 font-medium w-24">Pozicija</th>
                          <th className="py-1.5 pr-4 font-medium w-40">Tip tokena</th>
                          <th className="py-1.5 font-medium">Leksema</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tokens.map((t, i) => (
                          <tr
                            key={i}
                            className="border-b border-slate-800/40 text-slate-200 hover:bg-slate-800/30"
                          >
                            <td className="py-1 pr-4 text-slate-400">
                              {t.line}:{t.column}
                            </td>
                            <td className="py-1 pr-4 text-sky-400">{t.type}</td>
                            <td className="py-1 text-amber-300">{t.lexeme}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          </main>
        </div>
      )}
    </div>
  );
}
