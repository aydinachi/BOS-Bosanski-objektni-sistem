#!/usr/bin/env bash
set -euo pipefail

mkdir -p bin

SRCS=(
  compiler/diagnostics/diagnostic.cpp
  compiler/lexer/token.cpp
  compiler/lexer/lexer.cpp
  compiler/types/type.cpp
  compiler/ast/ast_printer.cpp
  compiler/parser/parser.cpp
  compiler/modules/module_loader.cpp
  compiler/semantic/symbol_table.cpp
  compiler/semantic/analyzer.cpp
  compiler/ir/ir.cpp
  compiler/ir/ir_generator.cpp
  compiler/runtime/bigint.cpp
  compiler/runtime/value.cpp
  compiler/runtime/stdlib.cpp
  compiler/backend/bytecode_format.cpp
  compiler/backend/vm.cpp
)

echo "Gradnja BOS kompajlera (bin/bos)..."
g++ -std=c++17 -O2 -Icompiler "${SRCS[@]}" compiler/cli/main.cpp -o bin/bos

if [[ "${1:-}" == "test" ]]; then
  echo "Gradnja i pokretanje testova (bin/bos_tests)..."
  g++ -std=c++17 -O2 -Icompiler "${SRCS[@]}" tests/test_runner.cpp -o bin/bos_tests
  ./bin/bos_tests
else
  echo "Uspješno izgrađeno: ./bin/bos"
  echo "Pokrenite primjer: ./bin/bos pokreni examples/dobrodosli.bos"
fi
