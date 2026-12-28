import React, { useState } from 'react';
import { BookOpen, Cpu, Terminal, Copy, Check } from 'lucide-react';

interface DocsViewerProps {
  specification: string;
  architecture: string;
  versionText: string;
  onInsertSnippet: (filename: string, code: string) => void;
}

interface MarkdownBlock {
  type: 'h1' | 'h2' | 'h3' | 'code' | 'table' | 'list' | 'paragraph' | 'hr';
  content: string;
  lang?: string;
  rows?: string[][];
  items?: string[];
}

function parseMarkdown(md: string): MarkdownBlock[] {
  const lines = md.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (line.trim() === '---') {
      blocks.push({ type: 'hr', content: '' });
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const lang = line.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      blocks.push({ type: 'code', content: codeLines.join('\n'), lang });
      continue;
    }
    if (line.startsWith('# ')) {
      blocks.push({ type: 'h1', content: line.slice(2).trim() });
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push({ type: 'h2', content: line.slice(3).trim() });
      i++;
      continue;
    }
    if (line.startsWith('### ')) {
      blocks.push({ type: 'h3', content: line.slice(4).trim() });
      i++;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|')) {
        const raw = lines[i].trim();
        if (!/^\|[\s\-:|]+\|$/.test(raw)) {
          const cells = raw
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((c) => c.trim());
          rows.push(cells);
        }
        i++;
      }
      blocks.push({ type: 'table', content: '', rows });
      continue;
    }
    if (line.trimStart().startsWith('- ') || /^\d+\.\s/.test(line.trimStart())) {
      const items: string[] = [];
      while (
        i < lines.length &&
        (lines[i].trimStart().startsWith('- ') || /^\d+\.\s/.test(lines[i].trimStart()))
      ) {
        items.push(lines[i].trimStart().replace(/^(-\s|\d+\.\s)/, ''));
        i++;
      }
      blocks.push({ type: 'list', content: '', items });
      continue;
    }

    const paraLines: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].startsWith('#') &&
      !lines[i].startsWith('```') &&
      !lines[i].trimStart().startsWith('- ') &&
      lines[i].trim() !== '---'
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: 'paragraph', content: paraLines.join(' ') });
  }
  return blocks;
}

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="font-mono text-[13px] px-1.5 py-0.5 rounded bg-slate-800/90 text-amber-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export default function DocsViewer({
  specification,
  architecture,
  versionText,
  onInsertSnippet,
}: DocsViewerProps) {
  const [docTab, setDocTab] = useState<'spec' | 'arch' | 'cli'>('spec');
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  const activeText = docTab === 'spec' ? specification : architecture;
  const blocks = parseMarkdown(activeText);

  const copyCode = (text: string, idx: number) => {
    navigator.clipboard?.writeText(text);
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  return (
    <div className="flex-1 flex overflow-hidden bg-[#0B0F17]">
      {/* Left Docs Navigation */}
      <aside className="w-60 shrink-0 border-r border-slate-800/80 bg-[#0E131F] p-4 flex flex-col gap-6">
        <div>
          <p className="text-xs font-medium text-slate-400 mb-3">Dokumentacija</p>
          <div className="flex flex-col gap-1">
            <button
              onClick={() => setDocTab('spec')}
              className={`flex items-center gap-2.5 px-3 py-2 text-sm rounded-md text-left transition-colors whitespace-nowrap ${
                docTab === 'spec'
                  ? 'bg-amber-500/15 text-amber-300 font-medium'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <BookOpen className="w-4 h-4 shrink-0" />
              <span>Specifikacija v0.2</span>
            </button>
            <button
              onClick={() => setDocTab('arch')}
              className={`flex items-center gap-2.5 px-3 py-2 text-sm rounded-md text-left transition-colors whitespace-nowrap ${
                docTab === 'arch'
                  ? 'bg-amber-500/15 text-amber-300 font-medium'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <Cpu className="w-4 h-4 shrink-0" />
              <span>Arhitektura kompajlera</span>
            </button>
            <button
              onClick={() => setDocTab('cli')}
              className={`flex items-center gap-2.5 px-3 py-2 text-sm rounded-md text-left transition-colors whitespace-nowrap ${
                docTab === 'cli'
                  ? 'bg-amber-500/15 text-amber-300 font-medium'
                  : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
              }`}
            >
              <Terminal className="w-4 h-4 shrink-0" />
              <span>Lokalni CLI i granice</span>
            </button>
          </div>
        </div>

        <div className="border-t border-slate-800/80 pt-4">
          <p className="text-xs font-medium text-slate-400 mb-2">Verzija kompajlera</p>
          <pre className="text-[11px] font-mono text-slate-400 whitespace-pre-wrap leading-relaxed">
            {versionText}
          </pre>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto px-10 py-8">
        <div className="max-w-3xl">
          {docTab === 'cli' ? (
            <div className="space-y-6">
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Lokalni BOS Studio IDE, CLI u terminalu i granice tipova
              </h1>
              <p className="text-sm text-slate-300 leading-relaxed">
                Kliknite <strong className="text-slate-100">Preuzmi lokalni IDE (.zip)</strong> u lijevom panelu da preuzmete kompletan{' '}
                <strong className="text-slate-100">BOS Studio</strong> (editor sa bojanjem sintakse, interaktivni terminal, debugger, dokumentaciju, 27 testova i C++17 kompajler) za offline rad na Windows, Linux ili macOS računaru.
              </p>

              <div className="space-y-3">
                <h2 className="text-base font-semibold text-white">1. Lokalni BOS Studio IDE (jedan klik na Windows / Linux / macOS)</h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Preduslovi na računaru: <code className="font-mono text-slate-200">Node.js 20+</code> i C++17{' '}
                  <code className="font-mono text-slate-200">g++</code> (na Windowsu:{' '}
                  <code className="font-mono text-amber-300 bg-slate-800/80 px-1.5 py-0.5 rounded">winget install OpenJS.NodeJS.LTS</code> i{' '}
                  <code className="font-mono text-amber-300 bg-slate-800/80 px-1.5 py-0.5 rounded">winget install BrechtSanders.WinLibs.POSIX.UCRT</code>).
                  Raspakujte <code className="font-mono text-slate-200">bos-lokalni-ide.zip</code> i pokrenite skriptu — automatski gradi kompajler, instalira zavisnosti i otvara IDE na <code className="font-mono text-amber-300">http://localhost:3000</code>:
                </p>
                <pre className="p-4 rounded-lg bg-[#0E131F] border border-slate-800/90 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
{`# Windows (dvoklik na pokreni-ide.bat ili u terminalu):
pokreni-ide.bat

# Linux / macOS:
chmod +x pokreni-ide.sh && ./pokreni-ide.sh`}
                </pre>
              </div>

              <div className="space-y-3">
                <h2 className="text-base font-semibold text-white">2. Windows CLI (CMD ili PowerShell, bez make komande)</h2>
                <pre className="p-4 rounded-lg bg-[#0E131F] border border-slate-800/90 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
{`cd bos-lokalni-ide
.\\build.bat                                   # Gradi bin\\bos.exe bez make komande
.\\build.bat test                              # Gradi i pokreće svih 27 automatskih testova
.\\bin\\bos.exe pokreni examples\\dobrodosli.bos`}
                </pre>
              </div>

              <div className="space-y-3">
                <h2 className="text-base font-semibold text-white">3. Linux / macOS / WSL CLI</h2>
                <pre className="p-4 rounded-lg bg-[#0E131F] border border-slate-800/90 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
{`unzip bos-lokalni-ide.zip -d bos-lokalni-ide && cd bos-lokalni-ide
make              # Ili: bash build.sh (ako nemate make)
make test         # Ili: bash build.sh test
./bin/bos pokreni examples/dobrodosli.bos       # Podržava direktni unos za 'učitaj'
./bin/bos prevedi examples/dobrodosli.bos       # Prevodi u binarni BOS bajtkod (.bosb)
./bin/bos pokreni examples/dobrodosli.bosb      # Izvršava već prevedeni .bosb fajl
./bin/bos provjeri examples/dobrodosli.bos --tokens --ast --ir`}
                </pre>
              </div>

              <div className="space-y-3">
                <h2 className="text-base font-semibold text-white">4. Visual Studio Code ekstenzija (.vsix)</h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Kliknite <strong className="text-slate-100">VS Code ekstenzija (.vsix)</strong> u lijevom panelu da preuzmete{' '}
                  <code className="font-mono text-slate-200">bos-jezik-0.2.0.vsix</code>, zatim je instalirajte i povežite sa vašim lokalnim kompajlerom:
                </p>
                <pre className="p-4 rounded-lg bg-[#0E131F] border border-slate-800/90 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
{`# Instalacija putem terminala (ili u VS Code: Extensions -> ... -> Install from VSIX...)
code --install-extension bos-jezik-0.2.0.vsix

# U VS Code postavkama (Ctrl+,) podesite "bos.compilerPath":
#   Windows:     C:\\putanja\\do\\bos-lokalni-ide\\bin\\bos.exe
#   Linux/macOS: ./bin/bos`}
                </pre>
              </div>

              <div className="space-y-3">
                <h2 className="text-base font-semibold text-white">5. Granice numeričkih tipova i preciznost</h2>
                <div className="overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0E131F]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400">
                        <th className="px-4 py-2.5 font-medium">Tip</th>
                        <th className="px-4 py-2.5 font-medium">Reprezentacija</th>
                        <th className="px-4 py-2.5 font-medium">Ugrađene konstante / granice</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      <tr className="border-b border-slate-800/50 text-slate-200">
                        <td className="px-4 py-2.5 font-mono text-amber-300">cijeli</td>
                        <td className="px-4 py-2.5">64-bitni označeni cijeli broj</td>
                        <td className="px-4 py-2.5 font-mono">MIN_CIJELI = -9223372036854775808<br/>MAX_CIJELI = 9223372036854775807</td>
                      </tr>
                      <tr className="border-b border-slate-800/50 text-slate-200">
                        <td className="px-4 py-2.5 font-mono text-amber-300">veliki_cijeli</td>
                        <td className="px-4 py-2.5">Proizvoljna preciznost (BigInt)</td>
                        <td className="px-4 py-2.5">Bez fiksnog limita opsega; za faktorijele, kriptografiju i velike brojeve</td>
                      </tr>
                      <tr className="border-b border-slate-800/50 text-slate-200">
                        <td className="px-4 py-2.5 font-mono text-amber-300">decimalni</td>
                        <td className="px-4 py-2.5">64-bit IEEE-754 (15–17 cifara)</td>
                        <td className="px-4 py-2.5 font-mono">MAX_DECIMALNI (~1.79769e+308)<br/>MIN_DECIMALNI (~-1.79769e+308), EPSILON_DECIMALNI (~2.22e-16)</td>
                      </tr>
                      <tr className="text-slate-200">
                        <td className="px-4 py-2.5 font-mono text-amber-300">dugi_decimalni</td>
                        <td className="px-4 py-2.5">Proširena preciznost (long double)</td>
                        <td className="px-4 py-2.5 font-mono">MAX_DUGI_DECIMALNI, EPSILON_DUGI_DECIMALNI</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-lg border border-slate-800/90 bg-[#0E131F] overflow-hidden">
                <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800/80 text-xs text-slate-400">
                  <span className="font-mono">bos v0.2 — brzi primjer</span>
                  <button
                    onClick={() =>
                      onInsertSnippet(
                        'novosti_v02.bos',
                        `fn faktorijel(n kao cijeli) vraća veliki_cijeli {\n    neka rez kao veliki_cijeli = 1\n    ponavljaj i od 2 do n {\n        rez = rez * veliki_cijeli(i)\n    }\n    vrati rez\n}\n\nneka brojac = 0\nbrojac++\nispisi "MAX_CIJELI = " + MAX_CIJELI\nispisi "30! = " + faktorijel(30)\nispisi "Brojač = " + brojac\n`
                      )
                    }
                    className="text-amber-400 hover:text-amber-300 font-medium transition-colors"
                  >
                    Otvori u editoru
                  </button>
                </div>
                <pre className="p-4 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
{`fn faktorijel(n kao cijeli) vraća veliki_cijeli {
    neka rez kao veliki_cijeli = 1
    ponavljaj i od 2 do n {
        rez = rez * veliki_cijeli(i)
    }
    vrati rez
}

neka brojac = 0
brojac++
ispisi "MAX_CIJELI = " + MAX_CIJELI
ispisi "30! = " + faktorijel(30)
ispisi "Brojač = " + brojac`}
                </pre>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {blocks.map((block, idx) => {
                if (block.type === 'h1') {
                  return (
                    <h1 key={idx} className="text-2xl font-bold text-white tracking-tight">
                      {block.content}
                    </h1>
                  );
                }
                if (block.type === 'h2') {
                  return (
                    <h2
                      key={idx}
                      className="text-lg font-semibold text-slate-100 pt-4 border-t border-slate-800/70"
                    >
                      {block.content}
                    </h2>
                  );
                }
                if (block.type === 'h3') {
                  return (
                    <h3 key={idx} className="text-sm font-semibold text-amber-300 pt-2">
                      {block.content}
                    </h3>
                  );
                }
                if (block.type === 'hr') {
                  return <hr key={idx} className="border-slate-800/70 my-4" />;
                }
                if (block.type === 'paragraph') {
                  return (
                    <p key={idx} className="text-sm text-slate-300 leading-relaxed">
                      {renderInline(block.content)}
                    </p>
                  );
                }
                if (block.type === 'list' && block.items) {
                  return (
                    <ul key={idx} className="list-disc pl-5 space-y-1.5 text-sm text-slate-300">
                      {block.items.map((item, ii) => (
                        <li key={ii} className="leading-relaxed">
                          {renderInline(item)}
                        </li>
                      ))}
                    </ul>
                  );
                }
                if (block.type === 'table' && block.rows && block.rows.length > 0) {
                  const [header, ...body] = block.rows;
                  return (
                    <div
                      key={idx}
                      className="overflow-x-auto rounded-lg border border-slate-800/90 bg-[#0E131F]"
                    >
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-800 text-slate-400">
                            {header.map((cell, ci) => (
                              <th key={ci} className="px-4 py-2.5 font-medium">
                                {renderInline(cell)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {body.map((row, ri) => (
                            <tr
                              key={ri}
                              className="border-b border-slate-800/50 last:border-b-0 text-slate-200"
                            >
                              {row.map((cell, ci) => (
                                <td key={ci} className="px-4 py-2.5 align-top leading-relaxed">
                                  {renderInline(cell)}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  );
                }
                if (block.type === 'code') {
                  const isBos = block.lang === 'bos';
                  return (
                    <div
                      key={idx}
                      className="rounded-lg border border-slate-800/90 bg-[#0E131F] overflow-hidden"
                    >
                      <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800/80 text-xs text-slate-400">
                        <span className="font-mono">{block.lang || 'kod'}</span>
                        <div className="flex items-center gap-3">
                          {isBos && (
                            <button
                              onClick={() =>
                                onInsertSnippet(`primjer_${idx}.bos`, block.content + '\n')
                              }
                              className="text-amber-400 hover:text-amber-300 font-medium transition-colors"
                            >
                              Otvori u editoru
                            </button>
                          )}
                          <button
                            onClick={() => copyCode(block.content, idx)}
                            className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 transition-colors"
                          >
                            {copiedIdx === idx ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Kopirano</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>Kopiraj</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                      <pre className="p-4 font-mono text-xs text-slate-200 overflow-x-auto leading-relaxed">
                        {block.content}
                      </pre>
                    </div>
                  );
                }
                return null;
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
