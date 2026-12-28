#pragma once

#include "runtime/bigint.hpp"

#include <cstdint>
#include <fstream>
#include <memory>
#include <string>
#include <unordered_map>
#include <vector>

namespace bos {

enum class ValueKind {
    Prazno,
    Cijeli,
    VelikiCijeli,
    Decimalni,
    DugiDecimalni,
    Logicki,
    Znak,
    Tekst,
    Niz,
    Lista,
    Rjecnik,
    Objekt,
    Greska,
    Datoteka,
    Modul
};

struct Value;
struct ListObject;
struct DictObject;
struct ObjectInstance;

struct ErrorObject {
    std::string message;
    int64_t code = 1;
};

struct FileObject {
    std::string path;
    std::string mode;
    std::shared_ptr<std::fstream> stream;
    bool isOpen = false;
};

struct Value {
    ValueKind kind = ValueKind::Prazno;
    int64_t intVal = 0;
    BigInt bigIntVal;
    double floatVal = 0.0;
    long double longFloatVal = 0.0L;
    bool boolVal = false;
    char32_t charVal = 0;
    std::string strVal;
    std::shared_ptr<ListObject> listVal;
    std::shared_ptr<DictObject> dictVal;
    std::shared_ptr<ObjectInstance> objVal;
    std::shared_ptr<ErrorObject> errVal;
    std::shared_ptr<FileObject> fileVal;

    static Value prazno();
    static Value cijeli(int64_t v);
    static Value velikiCijeli(BigInt v);
    static Value decimalni(double v);
    static Value dugiDecimalni(long double v);
    static Value logicki(bool v);
    static Value znak(char32_t cp);
    static Value tekst(std::string s);
    static Value niz(std::vector<Value> elems = {});
    static Value lista(std::vector<Value> elems = {});
    static Value rjecnik();
    static Value objekt(std::string typeName, bool isClass);
    static Value greska(std::string message, int64_t code = 1);
    static Value datoteka(std::shared_ptr<FileObject> f);
    static Value modul(std::string modName);

    bool isNumeric() const {
        return kind == ValueKind::Cijeli || kind == ValueKind::VelikiCijeli ||
               kind == ValueKind::Decimalni || kind == ValueKind::DugiDecimalni;
    }
    bool isIntegral() const {
        return kind == ValueKind::Cijeli || kind == ValueKind::VelikiCijeli;
    }
    double asNumber() const {
        switch (kind) {
            case ValueKind::Cijeli: return static_cast<double>(intVal);
            case ValueKind::VelikiCijeli: return bigIntVal.toDouble();
            case ValueKind::Decimalni: return floatVal;
            case ValueKind::DugiDecimalni: return static_cast<double>(longFloatVal);
            default: return 0.0;
        }
    }
    long double asLongDouble() const {
        switch (kind) {
            case ValueKind::Cijeli: return static_cast<long double>(intVal);
            case ValueKind::VelikiCijeli: return bigIntVal.toLongDouble();
            case ValueKind::Decimalni: return static_cast<long double>(floatVal);
            case ValueKind::DugiDecimalni: return longFloatVal;
            default: return 0.0L;
        }
    }
    BigInt asBigInt() const {
        switch (kind) {
            case ValueKind::Cijeli: return BigInt(intVal);
            case ValueKind::VelikiCijeli: return bigIntVal;
            case ValueKind::Decimalni: return BigInt(static_cast<int64_t>(floatVal));
            case ValueKind::DugiDecimalni: return BigInt(static_cast<int64_t>(longFloatVal));
            default: return BigInt();
        }
    }

    std::string toString() const;
    bool equals(const Value& other) const;
};

struct ListObject {
    std::vector<Value> elements;
};

struct DictObject {
    std::vector<std::pair<std::string, Value>> entries; // preserves insertion order
    Value* find(const std::string& key);
    const Value* find(const std::string& key) const;
    void set(const std::string& key, Value val);
    bool erase(const std::string& key);
};

struct ObjectInstance {
    std::string typeName;
    bool isClass = false;
    std::unordered_map<std::string, Value> fields;
};

} // namespace bos
