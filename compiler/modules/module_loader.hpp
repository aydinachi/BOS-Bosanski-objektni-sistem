#pragma once

#include "ast/ast.hpp"
#include "diagnostics/diagnostic.hpp"

#include <string>
#include <vector>

namespace bos {

class ModuleLoader {
public:
    static bool isBuiltinModule(const std::string& name);

    // Resolves user `.bos` module imports (`koristi <naziv>` / `koristi se <naziv>`)
    // directly into `program.statements` in dependency order while keeping built-in
    // standard library imports intact and deduplicated.
    static void resolve(Program& program,
                        const std::string& entryPath,
                        const std::vector<std::string>& searchDirs,
                        DiagnosticEngine& diagnostics);
};

} // namespace bos
