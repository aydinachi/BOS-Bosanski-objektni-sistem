#pragma once

#include "diagnostics/diagnostic.hpp"
#include "ir/ir.hpp"
#include "runtime/stdlib.hpp"
#include "runtime/value.hpp"

#include <cstddef>
#include <cstdint>
#include <iostream>
#include <string>
#include <unordered_set>
#include <vector>

namespace bos {

struct DebugFrameInfo {
    std::string functionName;
    int32_t line = 0;
};

struct DebugVarInfo {
    std::string name;
    std::string type;
    std::string value;
};

struct DebugSnapshot {
    int32_t line = 0;
    std::vector<DebugFrameInfo> callStack;
    std::vector<DebugVarInfo> globals;
    std::vector<DebugVarInfo> locals;
};

enum class DebugAction {
    Continue,
    StepOver,
    Stop
};

class DebugController {
public:
    virtual ~DebugController() = default;
    virtual DebugAction onPause(const DebugSnapshot& snapshot,
                                std::unordered_set<int32_t>& breakpoints) = 0;
};

struct VMOptions {
    std::istream* input = &std::cin;
    std::ostream* output = &std::cout;
    std::ostream* inputWaitNotify = nullptr;
    std::string sandboxDir;
    uint64_t maxSteps = 5000000;
    size_t maxCallDepth = 512;
    std::unordered_set<int32_t> initialBreakpoints;
    bool stopOnEntry = false;
    DebugController* debugger = nullptr;
};

struct VMResult {
    bool ok = true;
    uint64_t stepsExecuted = 0;
    std::string runtimeError;
    int32_t errorLine = 0;
};

class VirtualMachine {
public:
    explicit VirtualMachine(const VMOptions& options = VMOptions{});

    VMResult execute(const BytecodeModule& module, DiagnosticEngine& diagnostics);

private:
    struct CallFrame {
        int32_t funcIndex = 0;
        size_t ip = 0;
        std::vector<Value> locals;
        Value self;
        bool returnSelfOnExit = false;
        int32_t lastInstrLine = -1;
        size_t lastInstrIp = static_cast<size_t>(-1);
    };

    struct TryHandler {
        size_t frameDepth = 0;
        size_t catchIp = 0;
        size_t stackDepth = 0;
    };

    Value constantToValue(const Constant& c) const;
    Value defaultValueForTag(uint8_t tag) const;
    Value pop();
    bool dispatchException(const Value& errVal,
                           std::vector<CallFrame>& frames,
                           std::vector<TryHandler>& handlers);
    DebugSnapshot buildDebugSnapshot(const BytecodeModule& module,
                                     const std::vector<CallFrame>& frames,
                                     int32_t currentLine) const;

    VMOptions options_;
    StandardLibrary stdlib_;
    std::vector<Value> stack_;
    std::vector<Value> globals_;
};

} // namespace bos
