#include "backend/vm.hpp"
#include "lexer/lexer.hpp"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <sstream>
#include <stdexcept>

namespace bos {

namespace {

const char* valueTypeLabel(const Value& v) {
    switch (v.kind) {
        case ValueKind::Prazno: return "prazno";
        case ValueKind::Cijeli: return "cijeli";
        case ValueKind::VelikiCijeli: return "veliki_cijeli";
        case ValueKind::Decimalni: return "decimalni";
        case ValueKind::DugiDecimalni: return "dugi_decimalni";
        case ValueKind::Logicki: return "logički";
        case ValueKind::Znak: return "znak";
        case ValueKind::Tekst: return "tekst";
        case ValueKind::Niz: return "niz";
        case ValueKind::Lista: return "lista";
        case ValueKind::Rjecnik: return "rječnik";
        case ValueKind::Objekt: return v.objVal ? v.objVal->typeName.c_str() : "objekt";
        case ValueKind::Greska: return "Greska";
        case ValueKind::Datoteka: return "Datoteka";
        case ValueKind::Modul: return "modul";
    }
    return "prazno";
}

std::string trimAsciiSpaces(const std::string& s) {
    size_t start = s.find_first_not_of(" \t\r\n");
    if (start == std::string::npos) return "";
    size_t end = s.find_last_not_of(" \t\r\n");
    return s.substr(start, end - start + 1);
}

int compareNumericOrCharValues(const Value& a, const Value& b) {
    if (a.kind == ValueKind::Tekst && b.kind == ValueKind::Tekst) {
        if (a.strVal < b.strVal) return -1;
        if (a.strVal > b.strVal) return 1;
        return 0;
    }
    if (a.kind == ValueKind::Znak && b.kind == ValueKind::Znak) {
        if (a.charVal < b.charVal) return -1;
        if (a.charVal > b.charVal) return 1;
        return 0;
    }
    if (a.kind == ValueKind::DugiDecimalni || b.kind == ValueKind::DugiDecimalni) {
        long double la = a.asLongDouble();
        long double lb = b.asLongDouble();
        if (la < lb) return -1;
        if (la > lb) return 1;
        return 0;
    }
    if (a.kind == ValueKind::Decimalni || b.kind == ValueKind::Decimalni) {
        double da = a.asNumber();
        double db = b.asNumber();
        if (da < db) return -1;
        if (da > db) return 1;
        return 0;
    }
    if (a.kind == ValueKind::VelikiCijeli || b.kind == ValueKind::VelikiCijeli) {
        return a.asBigInt().compare(b.asBigInt());
    }
    if (a.intVal < b.intVal) return -1;
    if (a.intVal > b.intVal) return 1;
    return 0;
}

} // namespace

VirtualMachine::VirtualMachine(const VMOptions& options)
    : options_(options), stdlib_(options.sandboxDir) {}

Value VirtualMachine::constantToValue(const Constant& c) const {
    switch (c.kind) {
        case ConstKind::Prazno: return Value::prazno();
        case ConstKind::Cijeli: return Value::cijeli(c.intVal);
        case ConstKind::VelikiCijeli: return Value::velikiCijeli(BigInt::fromStringOrZero(c.strVal));
        case ConstKind::Decimalni: return Value::decimalni(c.floatVal);
        case ConstKind::DugiDecimalni: return Value::dugiDecimalni(c.longFloatVal);
        case ConstKind::Logicki: return Value::logicki(c.boolVal);
        case ConstKind::Znak: return Value::znak(c.charVal);
        case ConstKind::Tekst: return Value::tekst(c.strVal);
    }
    return Value::prazno();
}

Value VirtualMachine::defaultValueForTag(uint8_t tag) const {
    switch (tag) {
        case 1: return Value::cijeli(0);
        case 2: return Value::decimalni(0.0);
        case 3: return Value::tekst("");
        case 4: return Value::znak(0);
        case 5: return Value::logicki(false);
        case 6: return Value::niz();
        case 7: return Value::lista();
        case 8: return Value::rjecnik();
        case 9: return Value::velikiCijeli(BigInt(0));
        case 10: return Value::dugiDecimalni(0.0L);
        default: return Value::prazno();
    }
}

Value VirtualMachine::pop() {
    if (stack_.empty()) {
        throw BosRuntimeException("Interna greška VM steka (prazan stek).", 500);
    }
    Value v = std::move(stack_.back());
    stack_.pop_back();
    return v;
}

bool VirtualMachine::dispatchException(const Value& errVal,
                                       std::vector<CallFrame>& frames,
                                       std::vector<TryHandler>& handlers) {
    if (handlers.empty()) return false;
    TryHandler h = handlers.back();
    handlers.pop_back();

    while (frames.size() > h.frameDepth) {
        frames.pop_back();
    }
    while (stack_.size() > h.stackDepth) {
        stack_.pop_back();
    }
    frames.back().ip = h.catchIp;
    stack_.push_back(errVal);
    return true;
}

DebugSnapshot VirtualMachine::buildDebugSnapshot(const BytecodeModule& module,
                                                 const std::vector<CallFrame>& frames,
                                                 int32_t currentLine) const {
    DebugSnapshot snap;
    snap.line = currentLine;

    for (size_t i = frames.size(); i > 0; --i) {
        const CallFrame& fr = frames[i - 1];
        const FunctionIR& f = module.functions[fr.funcIndex];
        DebugFrameInfo info;
        info.functionName = f.ownerClass.empty() ? f.name : (f.ownerClass + "::" + f.name);
        if (i == frames.size()) {
            info.line = currentLine;
        } else if (fr.ip > 0 && fr.ip - 1 < f.code.size()) {
            info.line = f.code[fr.ip - 1].line;
        }
        snap.callStack.push_back(std::move(info));
    }

    for (size_t i = 0; i < module.globalNames.size() && i < globals_.size(); ++i) {
        if (globals_[i].kind == ValueKind::Modul) continue;
        DebugVarInfo dv;
        dv.name = module.globalNames[i];
        dv.type = valueTypeLabel(globals_[i]);
        dv.value = globals_[i].toString();
        snap.globals.push_back(std::move(dv));
    }

    if (!frames.empty()) {
        const CallFrame& top = frames.back();
        const FunctionIR& topFn = module.functions[top.funcIndex];
        if (top.self.kind == ValueKind::Objekt && top.self.objVal) {
            std::vector<std::string> fieldNames;
            fieldNames.reserve(top.self.objVal->fields.size());
            for (const auto& kv : top.self.objVal->fields) fieldNames.push_back(kv.first);
            std::sort(fieldNames.begin(), fieldNames.end());
            for (const auto& fname : fieldNames) {
                const Value& fv = top.self.objVal->fields.at(fname);
                snap.locals.push_back(DebugVarInfo{
                    "ovaj." + fname,
                    valueTypeLabel(fv),
                    fv.toString()
                });
            }
        }
        for (size_t i = 0; i < top.locals.size(); ++i) {
            std::string lname = i < topFn.localNames.size() ? topFn.localNames[i] : ("_l" + std::to_string(i));
            if (lname.empty() || lname[0] == '$') continue;
            snap.locals.push_back(DebugVarInfo{
                lname,
                valueTypeLabel(top.locals[i]),
                top.locals[i].toString()
            });
        }
    }

    return snap;
}

VMResult VirtualMachine::execute(const BytecodeModule& module, DiagnosticEngine& diagnostics) {
    VMResult result;
    if (module.functions.empty()) {
        return result;
    }

    stack_.clear();
    globals_.assign(module.globalNames.size(), Value::prazno());

    std::vector<CallFrame> frames;
    std::vector<TryHandler> tryHandlers;

    CallFrame mainFrame;
    mainFrame.funcIndex = 0;
    mainFrame.ip = 0;
    mainFrame.locals.assign(static_cast<size_t>(module.functions[0].localCount), Value::prazno());
    frames.push_back(std::move(mainFrame));

    uint64_t steps = 0;
    std::unordered_set<int32_t> breakpoints = options_.initialBreakpoints;
    bool stepPending = (options_.debugger != nullptr) && options_.stopOnEntry;
    size_t stepMaxDepth = 1;

    while (!frames.empty()) {
        CallFrame& frame = frames.back();
        const FunctionIR& fn = module.functions[frame.funcIndex];

        if (frame.ip >= fn.code.size()) {
            frames.pop_back();
            continue;
        }

        if (++steps > options_.maxSteps) {
            result.ok = false;
            result.stepsExecuted = steps;
            result.errorLine = fn.code[frame.ip].line;
            result.runtimeError = "Prekoračen maksimalan broj instrukcija (" + std::to_string(options_.maxSteps)
                + "). Moguća beskonačna petlja.";
            diagnostics.error(DiagnosticStage::Runtime,
                               SourceLocation{module.filename, result.errorLine, 1},
                               result.runtimeError, "R999");
            return result;
        }

        int32_t nextLine = fn.code[frame.ip].line;
        if (options_.debugger != nullptr && nextLine > 0) {
            bool isLineEntry = (nextLine != frame.lastInstrLine || frame.ip <= frame.lastInstrIp);
            frame.lastInstrLine = nextLine;
            frame.lastInstrIp = frame.ip;
            if (isLineEntry) {
                bool hitBp = breakpoints.find(nextLine) != breakpoints.end();
                bool hitStep = stepPending && (frames.size() <= stepMaxDepth);
                if (hitBp || hitStep) {
                    stepPending = false;
                    DebugSnapshot snap = buildDebugSnapshot(module, frames, nextLine);
                    DebugAction action = options_.debugger->onPause(snap, breakpoints);
                    if (action == DebugAction::Stop) {
                        result.ok = true;
                        result.stepsExecuted = steps - 1;
                        return result;
                    }
                    if (action == DebugAction::StepOver) {
                        stepPending = true;
                        stepMaxDepth = frames.size();
                    }
                }
            }
        }

        const Instruction& ins = fn.code[frame.ip++];
        int32_t curLine = ins.line;

        try {
            switch (ins.op) {
                case OpCode::PUSH_CONST:
                    stack_.push_back(constantToValue(fn.constants[ins.a]));
                    break;

                case OpCode::PUSH_PRAZNO:
                    stack_.push_back(Value::prazno());
                    break;

                case OpCode::POP:
                    if (!stack_.empty()) stack_.pop_back();
                    break;

                case OpCode::DUP:
                    if (stack_.empty()) throw BosRuntimeException("Stek prazan za DUP.", 500);
                    stack_.push_back(stack_.back());
                    break;

                case OpCode::LOAD_LOCAL:
                    stack_.push_back(frame.locals[ins.a]);
                    break;

                case OpCode::STORE_LOCAL:
                    frame.locals[ins.a] = pop();
                    break;

                case OpCode::LOAD_GLOBAL:
                    stack_.push_back(globals_[ins.a]);
                    break;

                case OpCode::STORE_GLOBAL:
                    globals_[ins.a] = pop();
                    break;

                case OpCode::LOAD_SELF:
                    stack_.push_back(frame.self);
                    break;

                case OpCode::ADD: {
                    Value b = pop();
                    Value a = pop();
                    if (a.kind == ValueKind::Tekst || b.kind == ValueKind::Tekst) {
                        stack_.push_back(Value::tekst(a.toString() + b.toString()));
                    } else if (a.kind == ValueKind::DugiDecimalni || b.kind == ValueKind::DugiDecimalni) {
                        stack_.push_back(Value::dugiDecimalni(a.asLongDouble() + b.asLongDouble()));
                    } else if (a.kind == ValueKind::Decimalni || b.kind == ValueKind::Decimalni) {
                        stack_.push_back(Value::decimalni(a.asNumber() + b.asNumber()));
                    } else if (a.kind == ValueKind::VelikiCijeli || b.kind == ValueKind::VelikiCijeli) {
                        stack_.push_back(Value::velikiCijeli(a.asBigInt() + b.asBigInt()));
                    } else {
                        stack_.push_back(Value::cijeli(a.intVal + b.intVal));
                    }
                    break;
                }

                case OpCode::SUB: {
                    Value b = pop();
                    Value a = pop();
                    if (a.kind == ValueKind::DugiDecimalni || b.kind == ValueKind::DugiDecimalni) {
                        stack_.push_back(Value::dugiDecimalni(a.asLongDouble() - b.asLongDouble()));
                    } else if (a.kind == ValueKind::Decimalni || b.kind == ValueKind::Decimalni) {
                        stack_.push_back(Value::decimalni(a.asNumber() - b.asNumber()));
                    } else if (a.kind == ValueKind::VelikiCijeli || b.kind == ValueKind::VelikiCijeli) {
                        stack_.push_back(Value::velikiCijeli(a.asBigInt() - b.asBigInt()));
                    } else {
                        stack_.push_back(Value::cijeli(a.intVal - b.intVal));
                    }
                    break;
                }

                case OpCode::MUL: {
                    Value b = pop();
                    Value a = pop();
                    if (a.kind == ValueKind::DugiDecimalni || b.kind == ValueKind::DugiDecimalni) {
                        stack_.push_back(Value::dugiDecimalni(a.asLongDouble() * b.asLongDouble()));
                    } else if (a.kind == ValueKind::Decimalni || b.kind == ValueKind::Decimalni) {
                        stack_.push_back(Value::decimalni(a.asNumber() * b.asNumber()));
                    } else if (a.kind == ValueKind::VelikiCijeli || b.kind == ValueKind::VelikiCijeli) {
                        stack_.push_back(Value::velikiCijeli(a.asBigInt() * b.asBigInt()));
                    } else {
                        stack_.push_back(Value::cijeli(a.intVal * b.intVal));
                    }
                    break;
                }

                case OpCode::DIV: {
                    Value b = pop();
                    Value a = pop();
                    if (a.kind == ValueKind::DugiDecimalni || b.kind == ValueKind::DugiDecimalni) {
                        long double denom = b.asLongDouble();
                        if (denom == 0.0L) {
                            throw BosRuntimeException("Dijeljenje sa nulom nije dozvoljeno.", 101);
                        }
                        stack_.push_back(Value::dugiDecimalni(a.asLongDouble() / denom));
                    } else if (a.kind == ValueKind::Decimalni || b.kind == ValueKind::Decimalni) {
                        double denom = b.asNumber();
                        if (denom == 0.0) {
                            throw BosRuntimeException("Dijeljenje sa nulom nije dozvoljeno.", 101);
                        }
                        stack_.push_back(Value::decimalni(a.asNumber() / denom));
                    } else if (a.kind == ValueKind::VelikiCijeli || b.kind == ValueKind::VelikiCijeli) {
                        BigInt denom = b.asBigInt();
                        if (denom.isZero()) {
                            throw BosRuntimeException("Dijeljenje sa nulom nije dozvoljeno.", 101);
                        }
                        stack_.push_back(Value::velikiCijeli(a.asBigInt() / denom));
                    } else {
                        if (b.intVal == 0) {
                            throw BosRuntimeException("Dijeljenje sa nulom nije dozvoljeno.", 101);
                        }
                        stack_.push_back(Value::cijeli(a.intVal / b.intVal));
                    }
                    break;
                }

                case OpCode::MOD: {
                    Value b = pop();
                    Value a = pop();
                    if (a.kind == ValueKind::VelikiCijeli || b.kind == ValueKind::VelikiCijeli) {
                        BigInt denom = b.asBigInt();
                        if (denom.isZero()) {
                            throw BosRuntimeException("Dijeljenje sa nulom (ostatak '%') nije dozvoljeno.", 102);
                        }
                        stack_.push_back(Value::velikiCijeli(a.asBigInt() % denom));
                    } else {
                        if (b.intVal == 0) {
                            throw BosRuntimeException("Dijeljenje sa nulom (ostatak '%') nije dozvoljeno.", 102);
                        }
                        stack_.push_back(Value::cijeli(a.intVal % b.intVal));
                    }
                    break;
                }

                case OpCode::NEG: {
                    Value a = pop();
                    if (a.kind == ValueKind::Cijeli) stack_.push_back(Value::cijeli(-a.intVal));
                    else if (a.kind == ValueKind::VelikiCijeli) stack_.push_back(Value::velikiCijeli(-a.bigIntVal));
                    else if (a.kind == ValueKind::DugiDecimalni) stack_.push_back(Value::dugiDecimalni(-a.longFloatVal));
                    else stack_.push_back(Value::decimalni(-a.asNumber()));
                    break;
                }

                case OpCode::NOT: {
                    Value a = pop();
                    stack_.push_back(Value::logicki(!a.boolVal));
                    break;
                }

                case OpCode::CAST: {
                    Value v = pop();
                    switch (ins.a) {
                        case 1: { // cijeli
                            if (v.kind == ValueKind::Cijeli) {
                                stack_.push_back(v);
                            } else if (v.kind == ValueKind::VelikiCijeli) {
                                int64_t out = 0;
                                if (!v.bigIntVal.fitsInInt64(out)) {
                                    throw BosRuntimeException("Vrijednost '" + v.bigIntVal.toString() + "' je izvan opsega tipa 'cijeli'.", 112);
                                }
                                stack_.push_back(Value::cijeli(out));
                            } else if (v.kind == ValueKind::Decimalni) {
                                stack_.push_back(Value::cijeli(static_cast<int64_t>(v.floatVal)));
                            } else if (v.kind == ValueKind::DugiDecimalni) {
                                stack_.push_back(Value::cijeli(static_cast<int64_t>(v.longFloatVal)));
                            } else if (v.kind == ValueKind::Logicki) {
                                stack_.push_back(Value::cijeli(v.boolVal ? 1 : 0));
                            } else if (v.kind == ValueKind::Znak) {
                                stack_.push_back(Value::cijeli(static_cast<int64_t>(v.charVal)));
                            } else if (v.kind == ValueKind::Tekst) {
                                std::string t = trimAsciiSpaces(v.strVal);
                                if (t.empty()) throw BosRuntimeException("Neispravan tekst za konverziju u 'cijeli': ''.", 112);
                                try {
                                    size_t consumed = 0;
                                    int64_t iv = std::stoll(t, &consumed);
                                    if (consumed != t.size()) throw std::invalid_argument("trailing");
                                    stack_.push_back(Value::cijeli(iv));
                                } catch (...) {
                                    throw BosRuntimeException("Neispravan tekst za konverziju u 'cijeli': '" + v.strVal + "'.", 112);
                                }
                            } else {
                                throw BosRuntimeException("Konverzija u 'cijeli' nije podržana za ovaj tip.", 112);
                            }
                            break;
                        }
                        case 2: { // decimalni
                            if (v.isNumeric()) {
                                stack_.push_back(Value::decimalni(v.asNumber()));
                            } else if (v.kind == ValueKind::Logicki) {
                                stack_.push_back(Value::decimalni(v.boolVal ? 1.0 : 0.0));
                            } else if (v.kind == ValueKind::Znak) {
                                stack_.push_back(Value::decimalni(static_cast<double>(v.charVal)));
                            } else if (v.kind == ValueKind::Tekst) {
                                std::string t = trimAsciiSpaces(v.strVal);
                                if (t.empty()) throw BosRuntimeException("Neispravan tekst za konverziju u 'decimalni': ''.", 112);
                                try {
                                    size_t consumed = 0;
                                    double dv = std::stod(t, &consumed);
                                    if (consumed != t.size()) throw std::invalid_argument("trailing");
                                    stack_.push_back(Value::decimalni(dv));
                                } catch (...) {
                                    throw BosRuntimeException("Neispravan tekst za konverziju u 'decimalni': '" + v.strVal + "'.", 112);
                                }
                            } else {
                                throw BosRuntimeException("Konverzija u 'decimalni' nije podržana za ovaj tip.", 112);
                            }
                            break;
                        }
                        case 3: { // veliki_cijeli
                            if (v.kind == ValueKind::VelikiCijeli) {
                                stack_.push_back(v);
                            } else if (v.isNumeric()) {
                                stack_.push_back(Value::velikiCijeli(v.asBigInt()));
                            } else if (v.kind == ValueKind::Logicki) {
                                stack_.push_back(Value::velikiCijeli(BigInt(v.boolVal ? 1 : 0)));
                            } else if (v.kind == ValueKind::Znak) {
                                stack_.push_back(Value::velikiCijeli(BigInt(static_cast<int64_t>(v.charVal))));
                            } else if (v.kind == ValueKind::Tekst) {
                                std::string t = trimAsciiSpaces(v.strVal);
                                bool ok = false;
                                BigInt bi = BigInt::fromString(t, ok);
                                if (!ok) {
                                    throw BosRuntimeException("Neispravan tekst za konverziju u 'veliki_cijeli': '" + v.strVal + "'.", 112);
                                }
                                stack_.push_back(Value::velikiCijeli(std::move(bi)));
                            } else {
                                throw BosRuntimeException("Konverzija u 'veliki_cijeli' nije podržana za ovaj tip.", 112);
                            }
                            break;
                        }
                        case 4: { // dugi_decimalni
                            if (v.isNumeric()) {
                                stack_.push_back(Value::dugiDecimalni(v.asLongDouble()));
                            } else if (v.kind == ValueKind::Logicki) {
                                stack_.push_back(Value::dugiDecimalni(v.boolVal ? 1.0L : 0.0L));
                            } else if (v.kind == ValueKind::Znak) {
                                stack_.push_back(Value::dugiDecimalni(static_cast<long double>(v.charVal)));
                            } else if (v.kind == ValueKind::Tekst) {
                                std::string t = trimAsciiSpaces(v.strVal);
                                if (t.empty()) throw BosRuntimeException("Neispravan tekst za konverziju u 'dugi_decimalni': ''.", 112);
                                try {
                                    size_t consumed = 0;
                                    long double ldv = std::stold(t, &consumed);
                                    if (consumed != t.size()) throw std::invalid_argument("trailing");
                                    stack_.push_back(Value::dugiDecimalni(ldv));
                                } catch (...) {
                                    throw BosRuntimeException("Neispravan tekst za konverziju u 'dugi_decimalni': '" + v.strVal + "'.", 112);
                                }
                            } else {
                                throw BosRuntimeException("Konverzija u 'dugi_decimalni' nije podržana za ovaj tip.", 112);
                            }
                            break;
                        }
                        case 5: // tekst
                            stack_.push_back(Value::tekst(v.toString()));
                            break;
                        default:
                            stack_.push_back(std::move(v));
                            break;
                    }
                    break;
                }

                case OpCode::MATH_SQRT: {
                    Value v = pop();
                    if (v.kind == ValueKind::DugiDecimalni) {
                        if (v.longFloatVal < 0.0L) {
                            throw BosRuntimeException("Kvadratni korijen negativnog broja nije definisan.", 106);
                        }
                        stack_.push_back(Value::dugiDecimalni(std::sqrt(v.longFloatVal)));
                    } else {
                        double x = v.asNumber();
                        if (x < 0.0) {
                            throw BosRuntimeException("Kvadratni korijen negativnog broja nije definisan.", 106);
                        }
                        stack_.push_back(Value::decimalni(std::sqrt(x)));
                    }
                    break;
                }

                case OpCode::MATH_POW: {
                    Value b = pop();
                    Value a = pop();
                    if (a.kind == ValueKind::DugiDecimalni || b.kind == ValueKind::DugiDecimalni) {
                        stack_.push_back(Value::dugiDecimalni(std::pow(a.asLongDouble(), b.asLongDouble())));
                    } else {
                        stack_.push_back(Value::decimalni(std::pow(a.asNumber(), b.asNumber())));
                    }
                    break;
                }

                case OpCode::MATH_ABS: {
                    Value v = pop();
                    if (v.kind == ValueKind::Cijeli) stack_.push_back(Value::cijeli(std::llabs(v.intVal)));
                    else if (v.kind == ValueKind::VelikiCijeli) stack_.push_back(Value::velikiCijeli(v.bigIntVal.abs()));
                    else if (v.kind == ValueKind::DugiDecimalni) stack_.push_back(Value::dugiDecimalni(std::fabs(v.longFloatVal)));
                    else stack_.push_back(Value::decimalni(std::fabs(v.asNumber())));
                    break;
                }

                case OpCode::EQ: {
                    Value b = pop();
                    Value a = pop();
                    stack_.push_back(Value::logicki(a.equals(b)));
                    break;
                }

                case OpCode::NEQ: {
                    Value b = pop();
                    Value a = pop();
                    stack_.push_back(Value::logicki(!a.equals(b)));
                    break;
                }

                case OpCode::LT: {
                    Value b = pop();
                    Value a = pop();
                    stack_.push_back(Value::logicki(compareNumericOrCharValues(a, b) < 0));
                    break;
                }

                case OpCode::LTE: {
                    Value b = pop();
                    Value a = pop();
                    stack_.push_back(Value::logicki(compareNumericOrCharValues(a, b) <= 0));
                    break;
                }

                case OpCode::GT: {
                    Value b = pop();
                    Value a = pop();
                    stack_.push_back(Value::logicki(compareNumericOrCharValues(a, b) > 0));
                    break;
                }

                case OpCode::GTE: {
                    Value b = pop();
                    Value a = pop();
                    stack_.push_back(Value::logicki(compareNumericOrCharValues(a, b) >= 0));
                    break;
                }

                case OpCode::JUMP:
                    frame.ip = static_cast<size_t>(ins.a);
                    break;

                case OpCode::JUMP_IF_FALSE: {
                    Value cond = pop();
                    if (!cond.boolVal) frame.ip = static_cast<size_t>(ins.a);
                    break;
                }

                case OpCode::JUMP_IF_TRUE: {
                    Value cond = pop();
                    if (cond.boolVal) frame.ip = static_cast<size_t>(ins.a);
                    break;
                }

                case OpCode::CALL_FUNC: {
                    int32_t fnIdx = ins.a;
                    int32_t argc = ins.b;
                    if (frames.size() >= options_.maxCallDepth) {
                        throw BosRuntimeException("Prekoračenje dubine poziva funkcija (prevelika rekurzija).", 201);
                    }
                    const FunctionIR& targetFn = module.functions[fnIdx];
                    CallFrame newFrame;
                    newFrame.funcIndex = fnIdx;
                    newFrame.ip = 0;
                    newFrame.locals.assign(static_cast<size_t>(targetFn.localCount), Value::prazno());
                    for (int32_t i = argc - 1; i >= 0; --i) {
                        newFrame.locals[i] = pop();
                    }
                    frames.push_back(std::move(newFrame));
                    break;
                }

                case OpCode::CALL_METHOD: {
                    std::string methodName = fn.constants[ins.a].strVal;
                    int32_t argc = ins.b;
                    std::vector<Value> args(argc);
                    for (int32_t i = argc - 1; i >= 0; --i) {
                        args[i] = pop();
                    }
                    Value receiver = pop();
                    if (receiver.kind != ValueKind::Objekt || !receiver.objVal) {
                        throw BosRuntimeException("Pokušaj poziva metode '" + methodName + "' nad neispravnim objektom.", 202);
                    }
                    int32_t mIdx = module.resolveClassMethod(receiver.objVal->typeName, methodName);
                    if (mIdx < 0) {
                        throw BosRuntimeException("Klasa '" + receiver.objVal->typeName + "' nema metodu '" + methodName + "'.", 203);
                    }
                    if (frames.size() >= options_.maxCallDepth) {
                        throw BosRuntimeException("Prekoračenje dubine poziva metoda (prevelika rekurzija).", 201);
                    }
                    const FunctionIR& targetFn = module.functions[mIdx];
                    CallFrame newFrame;
                    newFrame.funcIndex = mIdx;
                    newFrame.ip = 0;
                    newFrame.self = receiver;
                    newFrame.locals.assign(static_cast<size_t>(targetFn.localCount), Value::prazno());
                    for (int32_t i = 0; i < argc; ++i) {
                        newFrame.locals[i] = std::move(args[i]);
                    }
                    frames.push_back(std::move(newFrame));
                    break;
                }

                case OpCode::CALL_MODULE: {
                    std::string fullName = fn.constants[ins.a].strVal;
                    int32_t argc = ins.b;
                    std::vector<Value> args(argc);
                    for (int32_t i = argc - 1; i >= 0; --i) {
                        args[i] = pop();
                    }
                    size_t dot = fullName.find('.');
                    std::string modName = fullName.substr(0, dot);
                    std::string funcName = fullName.substr(dot + 1);
                    stack_.push_back(stdlib_.callModuleFunction(modName, funcName, args));
                    break;
                }

                case OpCode::CALL_BUILTIN: {
                    std::string methodName = fn.constants[ins.a].strVal;
                    int32_t argc = ins.b;
                    std::vector<Value> args(argc);
                    for (int32_t i = argc - 1; i >= 0; --i) {
                        args[i] = pop();
                    }
                    Value receiver = pop();
                    stack_.push_back(stdlib_.callBuiltinMethod(receiver, methodName, args));
                    break;
                }

                case OpCode::RETURN: {
                    Value retVal = pop();
                    bool returnSelf = frame.returnSelfOnExit;
                    Value selfObj = frame.self;
                    frames.pop_back();
                    if (returnSelf) {
                        stack_.push_back(selfObj);
                    } else {
                        stack_.push_back(std::move(retVal));
                    }
                    break;
                }

                case OpCode::NEW_STRUCT: {
                    const StructIR& st = module.structs[ins.a];
                    int32_t argc = ins.b;
                    std::vector<Value> args(argc);
                    for (int32_t i = argc - 1; i >= 0; --i) {
                        args[i] = pop();
                    }
                    Value obj = Value::objekt(st.name, false);
                    for (size_t i = 0; i < st.fields.size(); ++i) {
                        if (static_cast<int32_t>(i) < argc) {
                            obj.objVal->fields[st.fields[i].name] = std::move(args[i]);
                        } else {
                            obj.objVal->fields[st.fields[i].name] = defaultValueForTag(st.fields[i].typeTag);
                        }
                    }
                    stack_.push_back(std::move(obj));
                    break;
                }

                case OpCode::NEW_CLASS: {
                    const ClassIR& cl = module.classes[ins.a];
                    int32_t argc = ins.b;
                    std::vector<Value> args(argc);
                    for (int32_t i = argc - 1; i >= 0; --i) {
                        args[i] = pop();
                    }
                    Value obj = Value::objekt(cl.name, true);
                    for (const auto& f : cl.fields) {
                        obj.objVal->fields[f.name] = defaultValueForTag(f.typeTag);
                    }
                    if (cl.constructorFuncIndex >= 0) {
                        const FunctionIR& ctorFn = module.functions[cl.constructorFuncIndex];
                        CallFrame ctorFrame;
                        ctorFrame.funcIndex = cl.constructorFuncIndex;
                        ctorFrame.ip = 0;
                        ctorFrame.self = obj;
                        ctorFrame.returnSelfOnExit = true;
                        ctorFrame.locals.assign(static_cast<size_t>(ctorFn.localCount), Value::prazno());
                        for (int32_t i = 0; i < argc; ++i) {
                            ctorFrame.locals[i] = std::move(args[i]);
                        }
                        frames.push_back(std::move(ctorFrame));
                    } else {
                        stack_.push_back(std::move(obj));
                    }
                    break;
                }

                case OpCode::GET_FIELD: {
                    std::string fieldName = fn.constants[ins.a].strVal;
                    Value obj = pop();
                    if (obj.kind == ValueKind::Greska && obj.errVal) {
                        if (fieldName == "poruka") stack_.push_back(Value::tekst(obj.errVal->message));
                        else if (fieldName == "kod") stack_.push_back(Value::cijeli(obj.errVal->code));
                        else throw BosRuntimeException("Greska nema polje '" + fieldName + "'.", 204);
                    } else if (obj.kind == ValueKind::Objekt && obj.objVal) {
                        auto it = obj.objVal->fields.find(fieldName);
                        if (it == obj.objVal->fields.end()) {
                            throw BosRuntimeException("Objekt tipa '" + obj.objVal->typeName + "' nema polje '" + fieldName + "'.", 204);
                        }
                        stack_.push_back(it->second);
                    } else {
                        throw BosRuntimeException("Pristup polju '" + fieldName + "' nije moguć na ovoj vrijednosti.", 204);
                    }
                    break;
                }

                case OpCode::SET_FIELD: {
                    std::string fieldName = fn.constants[ins.a].strVal;
                    Value val = pop();
                    Value obj = pop();
                    if (obj.kind != ValueKind::Objekt || !obj.objVal) {
                        throw BosRuntimeException("Postavljanje polja '" + fieldName + "' nije moguće na ovoj vrijednosti.", 204);
                    }
                    obj.objVal->fields[fieldName] = std::move(val);
                    break;
                }

                case OpCode::BUILD_NIZ: {
                    int32_t count = ins.a;
                    std::vector<Value> elems(count);
                    for (int32_t i = count - 1; i >= 0; --i) elems[i] = pop();
                    stack_.push_back(Value::niz(std::move(elems)));
                    break;
                }

                case OpCode::BUILD_LISTA: {
                    int32_t count = ins.a;
                    std::vector<Value> elems(count);
                    for (int32_t i = count - 1; i >= 0; --i) elems[i] = pop();
                    stack_.push_back(Value::lista(std::move(elems)));
                    break;
                }

                case OpCode::BUILD_RJECNIK: {
                    int32_t pairCount = ins.a;
                    std::vector<std::pair<Value, Value>> pairs(pairCount);
                    for (int32_t i = pairCount - 1; i >= 0; --i) {
                        Value v = pop();
                        Value k = pop();
                        pairs[i] = {std::move(k), std::move(v)};
                    }
                    Value dict = Value::rjecnik();
                    for (auto& kv : pairs) {
                        dict.dictVal->set(kv.first.toString(), std::move(kv.second));
                    }
                    stack_.push_back(std::move(dict));
                    break;
                }

                case OpCode::GET_INDEX: {
                    Value idx = pop();
                    Value obj = pop();
                    if ((obj.kind == ValueKind::Niz || obj.kind == ValueKind::Lista) && obj.listVal) {
                        int64_t i = idx.intVal;
                        if (i < 0 || static_cast<size_t>(i) >= obj.listVal->elements.size()) {
                            throw BosRuntimeException("Indeks " + std::to_string(i) + " je izvan opsega kolekcije (veličina "
                                + std::to_string(obj.listVal->elements.size()) + ").", 103);
                        }
                        stack_.push_back(obj.listVal->elements[i]);
                    } else if (obj.kind == ValueKind::Tekst) {
                        stack_.push_back(Value::znak(StandardLibrary::utf8CharAt(obj.strVal, idx.intVal)));
                    } else if (obj.kind == ValueKind::Rjecnik && obj.dictVal) {
                        std::string key = idx.toString();
                        Value* found = obj.dictVal->find(key);
                        if (!found) {
                            throw BosRuntimeException("Ključ '" + key + "' nije pronađen u rječniku.", 103);
                        }
                        stack_.push_back(*found);
                    } else {
                        throw BosRuntimeException("Indeksiranje nije podržano za ovaj tip vrijednosti.", 103);
                    }
                    break;
                }

                case OpCode::SET_INDEX: {
                    Value val = pop();
                    Value idx = pop();
                    Value obj = pop();
                    if ((obj.kind == ValueKind::Niz || obj.kind == ValueKind::Lista) && obj.listVal) {
                        int64_t i = idx.intVal;
                        if (i < 0 || static_cast<size_t>(i) >= obj.listVal->elements.size()) {
                            throw BosRuntimeException("Indeks " + std::to_string(i) + " je izvan opsega kolekcije.", 103);
                        }
                        obj.listVal->elements[i] = std::move(val);
                    } else if (obj.kind == ValueKind::Rjecnik && obj.dictVal) {
                        obj.dictVal->set(idx.toString(), std::move(val));
                    } else {
                        throw BosRuntimeException("Dodjela preko indeksa nije podržana za ovaj tip.", 103);
                    }
                    break;
                }

                case OpCode::ITER_LEN: {
                    Value it = pop();
                    if ((it.kind == ValueKind::Niz || it.kind == ValueKind::Lista) && it.listVal) {
                        stack_.push_back(Value::cijeli(static_cast<int64_t>(it.listVal->elements.size())));
                    } else if (it.kind == ValueKind::Tekst) {
                        stack_.push_back(Value::cijeli(StandardLibrary::utf8Length(it.strVal)));
                    } else {
                        throw BosRuntimeException("Vrijednost se ne može iterirati.", 103);
                    }
                    break;
                }

                case OpCode::ITER_GET: {
                    Value idx = pop();
                    Value it = pop();
                    if ((it.kind == ValueKind::Niz || it.kind == ValueKind::Lista) && it.listVal) {
                        stack_.push_back(it.listVal->elements[idx.intVal]);
                    } else if (it.kind == ValueKind::Tekst) {
                        stack_.push_back(Value::znak(StandardLibrary::utf8CharAt(it.strVal, idx.intVal)));
                    } else {
                        throw BosRuntimeException("Vrijednost se ne može iterirati.", 103);
                    }
                    break;
                }

                case OpCode::PRINT: {
                    Value val = pop();
                    if (options_.output) {
                        (*options_.output) << val.toString() << "\n";
                        options_.output->flush();
                    }
                    break;
                }

                case OpCode::INPUT: {
                    if (options_.inputWaitNotify) {
                        (*options_.inputWaitNotify) << "@@BOS_WAIT_INPUT@@" << ins.a << "\n";
                        options_.inputWaitNotify->flush();
                    }
                    std::string line;
                    bool hasLine = false;
                    if (options_.input && std::getline(*options_.input, line)) {
                        hasLine = true;
                        if (!line.empty() && line.back() == '\r') line.pop_back();
                    }
                    auto trimSpaces = [](const std::string& s) -> std::string {
                        size_t start = s.find_first_not_of(" \t\r");
                        if (start == std::string::npos) return "";
                        size_t end = s.find_last_not_of(" \t\r");
                        return s.substr(start, end - start + 1);
                    };
                    switch (ins.a) {
                        case 1: { // cijeli
                            std::string trimmed = trimSpaces(line);
                            if (!hasLine || trimmed.empty()) {
                                throw BosRuntimeException(
                                    !hasLine
                                        ? "Nedostaje ulaz (stdin je prazan ili nema dovoljno linija) za tip 'cijeli'."
                                        : "Neispravan unos za tip 'cijeli': ''.",
                                    111);
                            }
                            try {
                                size_t consumed = 0;
                                int64_t v = std::stoll(trimmed, &consumed);
                                if (consumed != trimmed.size()) {
                                    throw std::invalid_argument("trailing");
                                }
                                stack_.push_back(Value::cijeli(v));
                            } catch (...) {
                                throw BosRuntimeException("Neispravan unos za tip 'cijeli': '" + line + "'.", 111);
                            }
                            break;
                        }
                        case 2: { // decimalni
                            std::string trimmed = trimSpaces(line);
                            if (!hasLine || trimmed.empty()) {
                                throw BosRuntimeException(
                                    !hasLine
                                        ? "Nedostaje ulaz (stdin je prazan ili nema dovoljno linija) za tip 'decimalni'."
                                        : "Neispravan unos za tip 'decimalni': ''.",
                                    111);
                            }
                            try {
                                size_t consumed = 0;
                                double v = std::stod(trimmed, &consumed);
                                if (consumed != trimmed.size()) {
                                    throw std::invalid_argument("trailing");
                                }
                                stack_.push_back(Value::decimalni(v));
                            } catch (...) {
                                throw BosRuntimeException("Neispravan unos za tip 'decimalni': '" + line + "'.", 111);
                            }
                            break;
                        }
                        case 3: { // logički
                            std::string trimmed = trimSpaces(line);
                            if (!hasLine) {
                                throw BosRuntimeException(
                                    "Nedostaje ulaz (stdin je prazan ili nema dovoljno linija) za tip 'logički'.",
                                    111);
                            }
                            if (trimmed == "tačno" || trimmed == "tacno" || trimmed == "true" || trimmed == "1") {
                                stack_.push_back(Value::logicki(true));
                            } else if (trimmed == "netačno" || trimmed == "netacno" || trimmed == "false" || trimmed == "0") {
                                stack_.push_back(Value::logicki(false));
                            } else {
                                throw BosRuntimeException("Neispravan unos za tip 'logički': '" + line + "'.", 111);
                            }
                            break;
                        }
                        case 4: { // znak
                            char32_t cp = 0;
                            size_t len = 1;
                            if (!line.empty()) Lexer::decodeUtf8(line, 0, cp, len);
                            stack_.push_back(Value::znak(cp));
                            break;
                        }
                        case 5: { // veliki_cijeli
                            std::string trimmed = trimSpaces(line);
                            if (!hasLine || trimmed.empty()) {
                                throw BosRuntimeException(
                                    !hasLine
                                        ? "Nedostaje ulaz (stdin je prazan ili nema dovoljno linija) za tip 'veliki_cijeli'."
                                        : "Neispravan unos za tip 'veliki_cijeli': ''.",
                                    111);
                            }
                            bool ok = false;
                            BigInt bi = BigInt::fromString(trimmed, ok);
                            if (!ok) {
                                throw BosRuntimeException("Neispravan unos za tip 'veliki_cijeli': '" + line + "'.", 111);
                            }
                            stack_.push_back(Value::velikiCijeli(std::move(bi)));
                            break;
                        }
                        case 6: { // dugi_decimalni
                            std::string trimmed = trimSpaces(line);
                            if (!hasLine || trimmed.empty()) {
                                throw BosRuntimeException(
                                    !hasLine
                                        ? "Nedostaje ulaz (stdin je prazan ili nema dovoljno linija) za tip 'dugi_decimalni'."
                                        : "Neispravan unos za tip 'dugi_decimalni': ''.",
                                    111);
                            }
                            try {
                                size_t consumed = 0;
                                long double v = std::stold(trimmed, &consumed);
                                if (consumed != trimmed.size()) {
                                    throw std::invalid_argument("trailing");
                                }
                                stack_.push_back(Value::dugiDecimalni(v));
                            } catch (...) {
                                throw BosRuntimeException("Neispravan unos za tip 'dugi_decimalni': '" + line + "'.", 111);
                            }
                            break;
                        }
                        default:
                            stack_.push_back(Value::tekst(line));
                            break;
                    }
                    break;
                }

                case OpCode::IMPORT_MODULE: {
                    std::string modName = fn.constants[ins.a].strVal;
                    globals_[ins.b] = Value::modul(modName);
                    break;
                }

                case OpCode::GET_MODULE_CONST: {
                    std::string fullName = fn.constants[ins.a].strVal;
                    size_t dot = fullName.find('.');
                    std::string modName = fullName.substr(0, dot);
                    std::string constName = fullName.substr(dot + 1);
                    stack_.push_back(stdlib_.getModuleConstant(modName, constName));
                    break;
                }

                case OpCode::PUSH_TRY:
                    tryHandlers.push_back(TryHandler{frames.size(), static_cast<size_t>(ins.a), stack_.size()});
                    break;

                case OpCode::POP_TRY:
                    if (!tryHandlers.empty()) tryHandlers.pop_back();
                    break;

                case OpCode::THROW: {
                    Value thrown = pop();
                    if (thrown.kind == ValueKind::Greska && thrown.errVal) {
                        throw BosRuntimeException(thrown.errVal->message, thrown.errVal->code);
                    }
                    throw BosRuntimeException(thrown.toString(), 1);
                }

                case OpCode::HALT:
                    frames.clear();
                    break;
            }
        } catch (const BosRuntimeException& ex) {
            Value errVal = Value::greska(ex.what(), ex.code);
            if (!dispatchException(errVal, frames, tryHandlers)) {
                result.ok = false;
                result.stepsExecuted = steps;
                result.errorLine = curLine;
                result.runtimeError = ex.what();
                diagnostics.error(DiagnosticStage::Runtime,
                                   SourceLocation{module.filename, curLine, 1},
                                   ex.what(), "R" + std::to_string(ex.code));
                return result;
            }
        }
    }

    result.ok = true;
    result.stepsExecuted = steps;
    return result;
}

} // namespace bos
