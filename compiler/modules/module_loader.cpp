#include "modules/module_loader.hpp"

#include "lexer/lexer.hpp"
#include "parser/parser.hpp"

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <unordered_set>

namespace fs = std::filesystem;

namespace bos {

namespace {

fs::path pathFromUtf8(const std::string& utf8) {
#ifdef _WIN32
    return fs::u8path(utf8);
#else
    return fs::path(utf8);
#endif
}

std::string pathToUtf8(const fs::path& p) {
#ifdef _WIN32
    return p.u8string();
#else
    return p.string();
#endif
}

bool readFileUtf8(const fs::path& p, std::string& outContent) {
    std::ifstream in(p, std::ios::binary);
    if (!in.is_open()) return false;
    std::ostringstream oss;
    oss << in.rdbuf();
    outContent = oss.str();
    return true;
}

bool isValidUserModuleName(const std::string& name) {
    if (name.empty() || name == "<greska>") return false;
    if (name == "." || name == "..") return false;
    for (char c : name) {
        if (c == '/' || c == '\\' || c == '\0') return false;
    }
    if (name.find("..") != std::string::npos) return false;
    return true;
}

std::string canonicalKey(const fs::path& p) {
    std::error_code ec;
    fs::path c = fs::weakly_canonical(p, ec);
    if (ec) {
        c = fs::absolute(p, ec);
        if (ec) {
            c = p.lexically_normal();
        }
    }
    return pathToUtf8(c);
}

class ModuleResolver {
public:
    ModuleResolver(const std::vector<std::string>& searchDirs,
                   const std::string& entryBasename,
                   DiagnosticEngine& diagnostics)
        : entryBasename_(entryBasename), diagnostics_(diagnostics) {
        for (const auto& d : searchDirs) {
            if (!d.empty()) {
                extraDirs_.push_back(pathFromUtf8(d));
            }
        }
    }

    void resolveProgram(Program& program, const fs::path& entryPath) {
        std::string entryKey = canonicalKey(entryPath);
        activeStack_.push_back(entryKey);
        activeSet_.insert(entryKey);
        loadedSet_.insert(entryKey);

        std::vector<StmtPtr> merged;
        expandStatements(program.statements, entryPath.parent_path(), merged);
        program.statements = std::move(merged);

        activeSet_.erase(entryKey);
        activeStack_.pop_back();
    }

private:
    bool findModuleFile(const std::string& moduleName,
                        const fs::path& currentDir,
                        fs::path& outPath) const {
        const std::string fileName = moduleName + ".bos";
        std::vector<fs::path> candidates;
        if (!currentDir.empty()) {
            candidates.push_back(currentDir / pathFromUtf8(fileName));
        }
        for (const auto& dir : extraDirs_) {
            candidates.push_back(dir / pathFromUtf8(fileName));
        }

        std::error_code ec;
        for (const auto& cand : candidates) {
            if (fs::exists(cand, ec) && fs::is_regular_file(cand, ec)) {
                outPath = cand;
                return true;
            }
            ec.clear();
        }
        return false;
    }

    void expandStatements(std::vector<StmtPtr>& stmts,
                          const fs::path& currentDir,
                          std::vector<StmtPtr>& out) {
        for (auto& stmt : stmts) {
            if (!stmt) continue;
            auto* imp = dynamic_cast<ImportStmt*>(stmt.get());
            if (!imp) {
                out.push_back(std::move(stmt));
                continue;
            }

            if (ModuleLoader::isBuiltinModule(imp->moduleName)) {
                if (seenBuiltins_.insert(imp->moduleName).second) {
                    out.push_back(std::move(stmt));
                }
                continue;
            }

            if (!isValidUserModuleName(imp->moduleName)) {
                diagnostics_.error(
                    DiagnosticStage::Semantic,
                    imp->location,
                    "Neispravan naziv modula '" + imp->moduleName + "'.",
                    "M001");
                continue;
            }

            const std::string expectedFile = imp->moduleName + ".bos";
            if (!entryBasename_.empty() && expectedFile == entryBasename_) {
                diagnostics_.error(
                    DiagnosticStage::Semantic,
                    imp->location,
                    "Otkriven je kružni uvoz modula '" + imp->moduleName + "' (" + expectedFile + ").",
                    "M002");
                continue;
            }

            fs::path modPath;
            if (!findModuleFile(imp->moduleName, currentDir, modPath)) {
                diagnostics_.error(
                    DiagnosticStage::Semantic,
                    imp->location,
                    "Nepoznat modul '" + imp->moduleName
                        + "'. Dostupni standardni moduli su: matematika, tekst, kolekcije, datoteke. "
                        + "Datoteka '" + expectedFile + "' nije pronađena.",
                    "S041");
                continue;
            }

            std::string key = canonicalKey(modPath);
            if (activeSet_.count(key) > 0) {
                diagnostics_.error(
                    DiagnosticStage::Semantic,
                    imp->location,
                    "Otkriven je kružni uvoz modula '" + imp->moduleName + "' (" + expectedFile + ").",
                    "M002");
                continue;
            }
            if (loadedSet_.count(key) > 0) {
                continue; // Already imported and merged
            }

            std::string source;
            if (!readFileUtf8(modPath, source)) {
                diagnostics_.error(
                    DiagnosticStage::Lexer,
                    imp->location,
                    "Nije moguće pročitati modul '" + pathToUtf8(modPath) + "'.",
                    "IO02");
                continue;
            }

            const std::string modDisplayPath = pathToUtf8(modPath);
            Lexer lexer(source, modDisplayPath, diagnostics_);
            auto tokens = lexer.tokenize();
            Parser parser(tokens, modDisplayPath, diagnostics_);
            Program modProg = parser.parseProgram();

            activeStack_.push_back(key);
            activeSet_.insert(key);
            loadedSet_.insert(key);

            expandStatements(modProg.statements, modPath.parent_path(), out);

            activeSet_.erase(key);
            activeStack_.pop_back();
        }
    }

    std::vector<fs::path> extraDirs_;
    std::string entryBasename_;
    DiagnosticEngine& diagnostics_;
    std::vector<std::string> activeStack_;
    std::unordered_set<std::string> activeSet_;
    std::unordered_set<std::string> loadedSet_;
    std::unordered_set<std::string> seenBuiltins_;
};

} // namespace

bool ModuleLoader::isBuiltinModule(const std::string& name) {
    return name == "matematika" || name == "tekst" || name == "kolekcije" || name == "datoteke";
}

void ModuleLoader::resolve(Program& program,
                           const std::string& entryPath,
                           const std::vector<std::string>& searchDirs,
                           DiagnosticEngine& diagnostics) {
    fs::path ep = pathFromUtf8(entryPath);
    std::string entryBasename = pathToUtf8(ep.filename());
    ModuleResolver resolver(searchDirs, entryBasename, diagnostics);
    resolver.resolveProgram(program, ep);
}

} // namespace bos
