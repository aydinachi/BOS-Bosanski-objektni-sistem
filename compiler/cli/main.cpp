#include "ast/ast_printer.hpp"
#include "backend/bytecode_format.hpp"
#include "backend/vm.hpp"
#include "diagnostics/diagnostic.hpp"
#include "ir/ir_generator.hpp"
#include "lexer/lexer.hpp"
#include "modules/module_loader.hpp"
#include "parser/parser.hpp"
#include "semantic/analyzer.hpp"

#include <chrono>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <sstream>
#include <streambuf>
#include <string>
#include <thread>
#include <unordered_set>
#include <vector>

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <io.h>
#include <windows.h>
#else
#include <unistd.h>
#endif

namespace {

#ifdef _WIN32
class WinConsoleUtf8Buf final : public std::streambuf {
public:
    explicit WinConsoleUtf8Buf(HANDLE hConsole) : handle_(hConsole) {}

protected:
    int_type underflow() override {
        if (gptr() < egptr()) {
            return traits_type::to_int_type(*gptr());
        }
        if (handle_ == INVALID_HANDLE_VALUE) {
            return traits_type::eof();
        }

        wchar_t wbuf[2048];
        DWORD wread = 0;
        if (!ReadConsoleW(handle_, wbuf, static_cast<DWORD>(sizeof(wbuf) / sizeof(wbuf[0])), &wread, nullptr) ||
            wread == 0 || (wread == 1 && wbuf[0] == L'\x1a')) {
            return traits_type::eof();
        }

        int utf8Len = WideCharToMultiByte(CP_UTF8, 0, wbuf, static_cast<int>(wread), nullptr, 0, nullptr, nullptr);
        if (utf8Len <= 0) {
            return traits_type::eof();
        }

        std::string raw(static_cast<size_t>(utf8Len), '\0');
        WideCharToMultiByte(CP_UTF8, 0, wbuf, static_cast<int>(wread), &raw[0], utf8Len, nullptr, nullptr);

        buffer_.clear();
        buffer_.reserve(raw.size());
        for (size_t i = 0; i < raw.size(); ++i) {
            if (raw[i] == '\r' && (i + 1 >= raw.size() || raw[i + 1] == '\n')) {
                continue;
            }
            buffer_.push_back(raw[i]);
        }
        if (buffer_.empty()) {
            return traits_type::eof();
        }

        setg(buffer_.data(), buffer_.data(), buffer_.data() + buffer_.size());
        return traits_type::to_int_type(*gptr());
    }

private:
    HANDLE handle_ = INVALID_HANDLE_VALUE;
    std::string buffer_;
};

void enableWindowsUtf8Console() {
    SetConsoleOutputCP(CP_UTF8);
    SetConsoleCP(CP_UTF8);
}
#endif

std::string jsonEscape(const std::string& s) {
    std::string out;
    out.reserve(s.size() + 8);
    for (unsigned char c : s) {
        switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", c);
                    out += buf;
                } else {
                    out.push_back(static_cast<char>(c));
                }
                break;
        }
    }
    return out;
}

bool readFileUtf8(const std::string& path, std::string& outContent) {
    std::ifstream in(path, std::ios::binary);
    if (!in.is_open()) return false;
    std::ostringstream oss;
    oss << in.rdbuf();
    outContent = oss.str();
    return true;
}

void printVersion() {
    std::cout << "BOS 0.2.0 (Bosanski objektni sistem)\n"
              << "Kompajler: C++17 (UTF-8 Lexer, Parser, AST, Statički analizator, IR bajtkod generator)\n"
              << "Izvršno okruženje: BOS Bajtkod Virtuelna Mašina (VM) + .bosb binarni bajtkod\n"
              << "Tipovi: cijeli (64-bit), veliki_cijeli (BigInt), decimalni (double), dugi_decimalni (long double)\n";
}

void printHelp() {
    std::cout << "BOS — Bosanski objektni sistem (v0.2.0)\n\n"
              << "Korištenje:\n"
              << "  bos pokreni <datoteka.bos | datoteka.bosb>   Pokreće BOS program na bajtkod VM-u\n"
              << "  bos prevedi <datoteka.bos> [-o izlaz.bosb]   Prevodi izvor u BOS bajtkod (.bosb)\n"
              << "  bos provjeri <datoteka.bos>                  Vrši leksičku, sintaksnu i semantičku provjeru\n"
              << "  bos verzija                                  Prikazuje verziju BOS kompajlera\n"
              << "  bos pomoc                                    Prikazuje ovu pomoć\n\n"
              << "Dodatne opcije:\n"
              << "  --tokens              Prikazuje tokene leksera\n"
              << "  --ast                 Prikazuje apstraktno sintaksno stablo (AST)\n"
              << "  --ir                  Prikazuje generisani BOS bajtkod IR\n"
              << "  --json                Izlaz u strukturiranom JSON formatu (za IDE)\n"
              << "  --module-dir <dir>    Dodatni direktorij za pretragu korisničkih .bos modula\n"
              << "  --sandbox-dir <dir>   Ograničava modul 'datoteke' na zadani direktorij\n";
}

std::string defaultOutputPath(const std::string& inputPath) {
    if (inputPath.size() > 4 && inputPath.substr(inputPath.size() - 4) == ".bos") {
        return inputPath.substr(0, inputPath.size() - 4) + ".bosb";
    }
    return inputPath + ".bosb";
}

std::unordered_set<int32_t> parseBreakpointsCsv(const std::string& csv) {
    std::unordered_set<int32_t> bps;
    std::stringstream ss(csv);
    std::string item;
    while (std::getline(ss, item, ',')) {
        if (item.empty()) continue;
        try {
            int32_t ln = std::stoi(item);
            if (ln > 0) bps.insert(ln);
        } catch (...) {
        }
    }
    return bps;
}

std::string trimLine(const std::string& s) {
    size_t start = s.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) return "";
    size_t end = s.find_last_not_of(" \t\r\n");
    return s.substr(start, end - start + 1);
}

class IdeDebugController final : public bos::DebugController {
public:
    IdeDebugController(int debugFd, std::string debugCmdFile)
        : cmdFilePath_(std::move(debugCmdFile)) {
        if (cmdFilePath_.empty()) {
#ifndef _WIN32
            if (debugFd >= 0) {
                cmdFile_ = fdopen(debugFd, "r");
            }
#else
            (void)debugFd;
#endif
            if (!cmdFile_) {
                cmdFile_ = stdin;
                ownsFile_ = false;
            } else {
                ownsFile_ = true;
            }
        }
    }

    ~IdeDebugController() override {
        if (ownsFile_ && cmdFile_) {
            fclose(cmdFile_);
            cmdFile_ = nullptr;
        }
    }

    bos::DebugAction onPause(const bos::DebugSnapshot& snapshot,
                             std::unordered_set<int32_t>& breakpoints) override {
        std::cerr << "@@BOS_DEBUG_PAUSED@@{"
                  << "\"line\":" << snapshot.line << ","
                  << "\"callStack\":[";
        for (size_t i = 0; i < snapshot.callStack.size(); ++i) {
            if (i > 0) std::cerr << ",";
            std::cerr << "{\"functionName\":\"" << jsonEscape(snapshot.callStack[i].functionName)
                      << "\",\"line\":" << snapshot.callStack[i].line << "}";
        }
        std::cerr << "],\"globals\":[";
        for (size_t i = 0; i < snapshot.globals.size(); ++i) {
            if (i > 0) std::cerr << ",";
            std::cerr << "{\"name\":\"" << jsonEscape(snapshot.globals[i].name)
                      << "\",\"type\":\"" << jsonEscape(snapshot.globals[i].type)
                      << "\",\"value\":\"" << jsonEscape(snapshot.globals[i].value) << "\"}";
        }
        std::cerr << "],\"locals\":[";
        for (size_t i = 0; i < snapshot.locals.size(); ++i) {
            if (i > 0) std::cerr << ",";
            std::cerr << "{\"name\":\"" << jsonEscape(snapshot.locals[i].name)
                      << "\",\"type\":\"" << jsonEscape(snapshot.locals[i].type)
                      << "\",\"value\":\"" << jsonEscape(snapshot.locals[i].value) << "\"}";
        }
        std::cerr << "]}\n" << std::flush;

        if (!cmdFilePath_.empty()) {
            return readCommandFromFile(breakpoints);
        }

        char buf[4096];
        while (cmdFile_ && std::fgets(buf, sizeof(buf), cmdFile_) != nullptr) {
            std::string cmd = trimLine(buf);
            if (cmd.empty()) continue;
            if (cmd == "continue" || cmd == "nastavi") return bos::DebugAction::Continue;
            if (cmd == "step" || cmd == "korak") return bos::DebugAction::StepOver;
            if (cmd == "stop" || cmd == "zaustavi") return bos::DebugAction::Stop;
            if (cmd.rfind("bp:", 0) == 0) {
                breakpoints = parseBreakpointsCsv(cmd.substr(3));
            }
        }
        return bos::DebugAction::Stop;
    }

private:
    bos::DebugAction readCommandFromFile(std::unordered_set<int32_t>& breakpoints) {
        for (;;) {
            {
                std::ifstream in(cmdFilePath_, std::ios::binary | std::ios::ate);
                if (in.is_open()) {
                    std::streamoff fileSize = in.tellg();
                    if (fileSize > cmdOffset_) {
                        in.seekg(cmdOffset_);
                        std::string chunk(static_cast<size_t>(fileSize - cmdOffset_), '\0');
                        if (in.read(&chunk[0], static_cast<std::streamsize>(chunk.size()))) {
                            cmdOffset_ = fileSize;
                            pendingCmdBuf_ += chunk;
                        } else if (in.gcount() > 0) {
                            chunk.resize(static_cast<size_t>(in.gcount()));
                            cmdOffset_ += in.gcount();
                            pendingCmdBuf_ += chunk;
                        }
                    }
                }
            }

            size_t nlPos = std::string::npos;
            while ((nlPos = pendingCmdBuf_.find('\n')) != std::string::npos) {
                std::string rawLine = pendingCmdBuf_.substr(0, nlPos);
                pendingCmdBuf_.erase(0, nlPos + 1);
                std::string cmd = trimLine(rawLine);
                if (cmd.empty()) continue;
                if (cmd == "continue" || cmd == "nastavi") return bos::DebugAction::Continue;
                if (cmd == "step" || cmd == "korak") return bos::DebugAction::StepOver;
                if (cmd == "stop" || cmd == "zaustavi") return bos::DebugAction::Stop;
                if (cmd.rfind("bp:", 0) == 0) {
                    breakpoints = parseBreakpointsCsv(cmd.substr(3));
                }
            }

            std::this_thread::sleep_for(std::chrono::milliseconds(15));
        }
    }

    FILE* cmdFile_ = nullptr;
    bool ownsFile_ = false;
    std::string cmdFilePath_;
    std::streamoff cmdOffset_ = 0;
    std::string pendingCmdBuf_;
};

} // namespace

int main(int argc, char** argv) {
#ifdef _WIN32
    enableWindowsUtf8Console();
#endif
    if (argc < 2) {
        printHelp();
        return 0;
    }

    std::string cmd = argv[1];
    if (cmd == "verzija" || cmd == "--version" || cmd == "-v") {
        printVersion();
        return 0;
    }
    if (cmd == "pomoc" || cmd == "pomoć" || cmd == "--help" || cmd == "-h") {
        printHelp();
        return 0;
    }

    if (cmd != "pokreni" && cmd != "prevedi" && cmd != "provjeri") {
        std::cerr << "Nepoznata naredba '" << cmd << "'. Pokrenite 'bos pomoc' za listu naredbi.\n";
        return 1;
    }

    std::string inputPath;
    std::string outputPath;
    std::string sandboxDir;
    std::vector<std::string> moduleDirs;
    bool flagTokens = false;
    bool flagAst = false;
    bool flagIr = false;
    bool flagJson = false;
    bool flagInteractiveIde = false;
    bool flagDebugIde = false;
    bool flagStopOnEntry = false;
    int debugFd = -1;
    std::string debugCmdFile;
    std::unordered_set<int32_t> initialBreakpoints;

    for (int i = 2; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--tokens") flagTokens = true;
        else if (arg == "--ast") flagAst = true;
        else if (arg == "--ir") flagIr = true;
        else if (arg == "--json") flagJson = true;
        else if (arg == "--interactive-ide") flagInteractiveIde = true;
        else if (arg == "--debug-ide") { flagDebugIde = true; flagInteractiveIde = true; }
        else if (arg == "--stop-on-entry") flagStopOnEntry = true;
        else if (arg == "--breakpoints" && i + 1 < argc) initialBreakpoints = parseBreakpointsCsv(argv[++i]);
        else if (arg == "--debug-fd" && i + 1 < argc) {
            try { debugFd = std::stoi(argv[++i]); } catch (...) { debugFd = -1; }
        }
        else if (arg == "--debug-cmd-file" && i + 1 < argc) {
            debugCmdFile = argv[++i];
        }
        else if (arg == "-o" && i + 1 < argc) outputPath = argv[++i];
        else if (arg == "--module-dir" && i + 1 < argc) moduleDirs.push_back(argv[++i]);
        else if (arg == "--sandbox-dir" && i + 1 < argc) sandboxDir = argv[++i];
        else if (inputPath.empty()) inputPath = arg;
    }

    if (inputPath.empty()) {
        std::cerr << "Greška: nije navedena ulazna .bos datoteka.\n";
        return 1;
    }

    std::unique_ptr<IdeDebugController> ideDebugger;
    if (flagDebugIde) {
        ideDebugger = std::make_unique<IdeDebugController>(debugFd, debugCmdFile);
    }

    auto startTime = std::chrono::steady_clock::now();
    bos::DiagnosticEngine diagnostics;
    std::vector<bos::Token> tokens;
    std::string astText;
    std::string irText;
    std::string programOutput;
    std::string compileNote;
    std::string compiledArtifactPath;
    uint64_t stepsExecuted = 0;
    bool success = false;

    std::istream* cliInput = &std::cin;
#ifdef _WIN32
    HANDLE hStdIn = GetStdHandle(STD_INPUT_HANDLE);
    DWORD consoleMode = 0;
    WinConsoleUtf8Buf winConsoleBuf(hStdIn);
    std::istream winConsoleInput(&winConsoleBuf);
    if (!flagInteractiveIde && _isatty(_fileno(stdin)) &&
        hStdIn != INVALID_HANDLE_VALUE && GetConsoleMode(hStdIn, &consoleMode)) {
        cliInput = &winConsoleInput;
    }
#endif

    // Direct execution of precompiled .bosb bytecode binary
    if (cmd == "pokreni" && bos::BytecodeFormat::isBytecodeFile(inputPath)) {
        bos::BytecodeModule module;
        std::string err;
        if (!bos::BytecodeFormat::readFromFile(inputPath, module, err)) {
            diagnostics.error(bos::DiagnosticStage::Runtime, {inputPath, 1, 1}, err, "B001");
        } else {
            if (flagIr || flagJson) irText = module.disassemble();
            std::ostringstream outBuf;
            bos::VMOptions vmOpts;
            vmOpts.input = cliInput;
            vmOpts.output = flagJson ? static_cast<std::ostream*>(&outBuf) : static_cast<std::ostream*>(&std::cout);
            vmOpts.inputWaitNotify = flagInteractiveIde ? &std::cerr : nullptr;
            vmOpts.sandboxDir = sandboxDir;
            vmOpts.initialBreakpoints = initialBreakpoints;
            vmOpts.stopOnEntry = flagStopOnEntry;
            vmOpts.debugger = ideDebugger.get();
            bos::VirtualMachine vm(vmOpts);
            auto vmRes = vm.execute(module, diagnostics);
            stepsExecuted = vmRes.stepsExecuted;
            success = vmRes.ok;
            if (flagJson) programOutput = outBuf.str();
        }
    } else {
        std::string source;
        if (!readFileUtf8(inputPath, source)) {
            diagnostics.error(bos::DiagnosticStage::Lexer, {inputPath, 1, 1},
                              "Nije moguće otvoriti izvornu datoteku '" + inputPath + "'.", "IO01");
        } else {
            // Stage 1: Lexer
            bos::Lexer lexer(source, inputPath, diagnostics);
            tokens = lexer.tokenize();

            // Stage 2: Parser
            bos::Parser parser(tokens, inputPath, diagnostics);
            bos::Program program = parser.parseProgram();

            // Stage 2b: Resolve user `.bos` module imports (`koristi moj_fajl`)
            if (!diagnostics.hasErrors()) {
                bos::ModuleLoader::resolve(program, inputPath, moduleDirs, diagnostics);
            }

            if (flagAst || flagJson || flagInteractiveIde) {
                astText = bos::AstPrinter::print(program);
            }

            // Stage 3: Semantic Analysis & Static Type Checking
            bos::SemanticAnalyzer analyzer(diagnostics);
            if (!diagnostics.hasErrors()) {
                analyzer.analyze(program);
            }

            if (!diagnostics.hasErrors()) {
                if (cmd == "provjeri") {
                    success = true;
                    if (flagIr || flagJson) {
                        bos::IRGenerator irGen(analyzer.symbols(), diagnostics);
                        auto mod = irGen.generate(program);
                        irText = mod.disassemble();
                    }
                } else {
                    // Stage 4: IR / Bytecode Generation
                    bos::IRGenerator irGen(analyzer.symbols(), diagnostics);
                    bos::BytecodeModule module = irGen.generate(program);
                    if (flagIr || flagJson || flagInteractiveIde) {
                        irText = module.disassemble();
                    }

                    if (flagInteractiveIde && cmd == "pokreni") {
                        std::cerr << "@@BOS_META@@{"
                                  << "\"ast\":\"" << jsonEscape(astText) << "\","
                                  << "\"ir\":\"" << jsonEscape(irText) << "\","
                                  << "\"tokens\":[";
                        bool firstTok = true;
                        for (const auto& t : tokens) {
                            if (t.type == bos::TokenType::Newline || t.type == bos::TokenType::EndOfFile) continue;
                            if (!firstTok) std::cerr << ",";
                            firstTok = false;
                            std::cerr << "{\"type\":\"" << bos::tokenTypeName(t.type)
                                      << "\",\"lexeme\":\"" << jsonEscape(t.lexeme)
                                      << "\",\"line\":" << t.location.line
                                      << ",\"column\":" << t.location.column << "}";
                        }
                        std::cerr << "]}\n" << std::flush;
                    }

                    if (cmd == "prevedi") {
                        std::string target = outputPath.empty() ? defaultOutputPath(inputPath) : outputPath;
                        std::string writeErr;
                        if (bos::BytecodeFormat::writeToFile(module, target, writeErr)) {
                            success = true;
                            compiledArtifactPath = target;
                            compileNote = "Uspješno prevedeno u BOS binarni bajtkod (.bosb): " + target +
                                          "\nNapomena: Pokrenite pomoću 'bos pokreni " + target +
                                          "'. Nativni LLVM izvršni backend još nije dostupan u ovom okruženju.";
                        } else {
                            diagnostics.error(bos::DiagnosticStage::CodeGen, {inputPath, 1, 1}, writeErr, "C001");
                        }
                    } else if (cmd == "pokreni") {
                        std::ostringstream outBuf;
                        bos::VMOptions vmOpts;
                        vmOpts.input = cliInput;
                        vmOpts.output = flagJson ? static_cast<std::ostream*>(&outBuf) : static_cast<std::ostream*>(&std::cout);
                        vmOpts.inputWaitNotify = flagInteractiveIde ? &std::cerr : nullptr;
                        vmOpts.sandboxDir = sandboxDir;
                        vmOpts.initialBreakpoints = initialBreakpoints;
                        vmOpts.stopOnEntry = flagStopOnEntry;
                        vmOpts.debugger = ideDebugger.get();
                        bos::VirtualMachine vm(vmOpts);
                        auto vmRes = vm.execute(module, diagnostics);
                        stepsExecuted = vmRes.stepsExecuted;
                        success = vmRes.ok;
                        if (flagJson) programOutput = outBuf.str();
                    }
                }
            }
        }
    }

    auto endTime = std::chrono::steady_clock::now();
    double elapsedMs = std::chrono::duration<double, std::milli>(endTime - startTime).count();

    if (flagInteractiveIde) {
        if (diagnostics.hasErrors() && astText.empty() && !tokens.empty()) {
            // Still send tokens if compilation failed before VM
        }
        std::cerr << "@@BOS_DONE@@{"
                  << "\"ok\":" << (success ? "true" : "false") << ","
                  << "\"command\":\"" << jsonEscape(cmd) << "\","
                  << "\"backend\":\"BOS Bytecode VM v0.2 (.bosb)\","
                  << "\"elapsedMs\":" << elapsedMs << ","
                  << "\"stepsExecuted\":" << stepsExecuted << ","
                  << "\"ast\":\"" << jsonEscape(astText) << "\","
                  << "\"ir\":\"" << jsonEscape(irText) << "\","
                  << "\"tokens\":[";
        bool firstTok = true;
        for (const auto& t : tokens) {
            if (t.type == bos::TokenType::Newline || t.type == bos::TokenType::EndOfFile) continue;
            if (!firstTok) std::cerr << ",";
            firstTok = false;
            std::cerr << "{\"type\":\"" << bos::tokenTypeName(t.type)
                      << "\",\"lexeme\":\"" << jsonEscape(t.lexeme)
                      << "\",\"line\":" << t.location.line
                      << ",\"column\":" << t.location.column << "}";
        }
        std::cerr << "],"
                  << "\"diagnostics\":[";
        for (size_t i = 0; i < diagnostics.diagnostics().size(); ++i) {
            const auto& d = diagnostics.diagnostics()[i];
            if (i > 0) std::cerr << ",";
            std::cerr << "{\"level\":\"" << bos::DiagnosticEngine::levelName(d.level)
                      << "\",\"stage\":\"" << jsonEscape(bos::DiagnosticEngine::stageName(d.stage))
                      << "\",\"code\":\"" << jsonEscape(d.code)
                      << "\",\"file\":\"" << jsonEscape(d.location.filename)
                      << "\",\"line\":" << d.location.line
                      << ",\"column\":" << d.location.column
                      << ",\"message\":\"" << jsonEscape(d.message)
                      << "\",\"formatted\":\"" << jsonEscape(bos::DiagnosticEngine::formatDiagnostic(d)) << "\"}";
        }
        std::cerr << "]}\n" << std::flush;
        return success ? 0 : 1;
    }

    if (flagJson) {
        std::cout << "{\n";
        std::cout << "  \"ok\": " << (success ? "true" : "false") << ",\n";
        std::cout << "  \"command\": \"" << jsonEscape(cmd) << "\",\n";
        std::cout << "  \"backend\": \"BOS Bytecode VM v0.2 (.bosb)\",\n";
        std::cout << "  \"elapsedMs\": " << elapsedMs << ",\n";
        std::cout << "  \"stepsExecuted\": " << stepsExecuted << ",\n";
        std::cout << "  \"output\": \"" << jsonEscape(programOutput) << "\",\n";
        std::cout << "  \"compileNote\": \"" << jsonEscape(compileNote) << "\",\n";
        std::cout << "  \"artifactPath\": \"" << jsonEscape(compiledArtifactPath) << "\",\n";
        std::cout << "  \"ast\": \"" << jsonEscape(astText) << "\",\n";
        std::cout << "  \"ir\": \"" << jsonEscape(irText) << "\",\n";
        std::cout << "  \"tokens\": [\n";
        bool firstTok = true;
        for (const auto& t : tokens) {
            if (t.type == bos::TokenType::Newline || t.type == bos::TokenType::EndOfFile) continue;
            if (!firstTok) std::cout << ",\n";
            firstTok = false;
            std::cout << "    {\"type\": \"" << bos::tokenTypeName(t.type)
                      << "\", \"lexeme\": \"" << jsonEscape(t.lexeme)
                      << "\", \"line\": " << t.location.line
                      << ", \"column\": " << t.location.column << "}";
        }
        std::cout << "\n  ],\n";
        std::cout << "  \"diagnostics\": [\n";
        for (size_t i = 0; i < diagnostics.diagnostics().size(); ++i) {
            const auto& d = diagnostics.diagnostics()[i];
            if (i > 0) std::cout << ",\n";
            std::cout << "    {\"level\": \"" << bos::DiagnosticEngine::levelName(d.level)
                      << "\", \"stage\": \"" << jsonEscape(bos::DiagnosticEngine::stageName(d.stage))
                      << "\", \"code\": \"" << jsonEscape(d.code)
                      << "\", \"file\": \"" << jsonEscape(d.location.filename)
                      << "\", \"line\": " << d.location.line
                      << ", \"column\": " << d.location.column
                      << ", \"message\": \"" << jsonEscape(d.message)
                      << "\", \"formatted\": \"" << jsonEscape(bos::DiagnosticEngine::formatDiagnostic(d)) << "\"}";
        }
        std::cout << "\n  ]\n";
        std::cout << "}\n";
        return success ? 0 : 1;
    }

    if (flagTokens) {
        std::cout << "=== TOKENI ===\n";
        for (const auto& t : tokens) {
            if (t.type == bos::TokenType::Newline) continue;
            std::cout << t.location.line << ":" << t.location.column << "\t"
                      << bos::tokenTypeName(t.type) << "\t" << t.lexeme << "\n";
        }
    }
    if (flagAst && !astText.empty()) {
        std::cout << "=== AST ===\n" << astText;
    }
    if (flagIr && !irText.empty()) {
        std::cout << "=== BOS BAJTKOD IR ===\n" << irText;
    }

    if (diagnostics.hasErrors()) {
        std::cerr << diagnostics.formatAll() << "\n";
        return 1;
    }

    if (cmd == "provjeri") {
        std::cout << "Provjera uspješna: '" << inputPath << "' nema leksičkih, sintaksnih ni semantičkih grešaka.\n";
    } else if (cmd == "prevedi") {
        std::cout << compileNote << "\n";
    }

    return success ? 0 : 1;
}
