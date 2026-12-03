# BOS Language Specification — Version 0.2

**Name:** BOS (*Bosanski objektni sistem*)  
**File Extension:** `.bos` (source), `.bosb` (compiled BOS bytecode binary)  
**Character Encoding:** UTF-8 (full support for Bosnian diacritics: `č, ć, ž, š, đ, Č, Ć, Ž, Š, Đ`)  
**Typing Discipline:** Statically typed with local type inference  
**Paradigms:** Procedural, Structured, and Object-Oriented  
**Implementation:** C++17 Compiler, Static Semantic Analyzer, IR Bytecode Generator, Stack-Based Bytecode Virtual Machine, and Source-Level Debugger

---

## 1. Lexical Structure

### 1.1 Encoding & Identifiers
Source files are decoded as UTF-8. Identifiers may begin with an ASCII letter (`a-z`, `A-Z`), underscore (`_`), or any Bosnian letter (`č, ć, ž, š, đ, Č, Ć, Ž, Š, Đ`), followed by letters, digits (`0-9`), underscores, or Bosnian letters.

### 1.2 Comments
- Single-line comment: `// komentar do kraja reda`
- Multi-line comment: `/* blok komentar */`

### 1.3 Keywords
Canonical BOS v0.2 keywords (optional ASCII/diacritic/short equivalents in parentheses):

| Category | Keywords |
|---|---|
| Declarations | `neka`, `kao`, `stalno`, `funkcija` (`fn`), `vraća` (`vraca`), `zapis`, `klasa`, `nasljeduje` (`nasljeđuje`), `konstruktor` |
| Visibility | `javno`, `privatno` |
| Types | `cijeli`, `veliki_cijeli`, `decimalni`, `dugi_decimalni`, `tekst`, `znak`, `logički` (`logicki`), `prazno`, `niz`, `lista`, `rjecnik` (`rječnik`) |
| Control Flow | `ako`, `onda`, `inače` (`inace`), `kraj`, `{ ... }`, `ponavljaj`, `od`, `do`, `za`, `svaki`, `u`, `dok`, `radi`, `prekini`, `nastavi`, `vrati` |
| Boolean & Logic | `tačno` (`tacno`), `netačno` (`netacno`), `i`, `ili`, `ne` |
| Error Handling | `pokusaj` (`pokušaj`), `uhvati`, `baci` |
| I/O & Modules | `ispisi` (`ispiši`), `ucitaj` (`učitaj`), `koristi` |
| Self Reference | `ovaj` |

### 1.4 Literals
- **Integer (`cijeli`)**: 64-bit signed decimal integers (`0`, `42`, `1000000`, up to `MAX_CIJELI`).
- **Big Integer (`veliki_cijeli`)**: Arbitrary-precision signed integers, initialized from numeric literals (including values beyond 64 bits), `veliki_cijeli(...)` conversion, or arithmetic.
- **Floating-point (`decimalni`)**: 64-bit IEEE-754 numbers (`3.14159`, `0.5`, `1.0e12`).
- **Extended Floating-point (`dugi_decimalni`)**: Platform `long double` extended-precision numbers (via `dugi_decimalni` variable/parameter typing or `dugi_decimalni(...)`).
- **String (`tekst`)**: Double-quoted UTF-8 strings (`"Zdravo svijete!"`, `"Čestitam!"`) with escape sequences (`\n`, `\t`, `\r`, `\"`, `\\`).
- **Character (`znak`)**: Single-quoted single UTF-8 codepoint (`'A'`, `'č'`, `'\n'`).
- **Boolean (`logički`)**: `tačno`, `netačno`.

---

## 2. Type System & Numeric Limits

### 2.1 Primitive Types
| BOS Type | Description | Default Value |
|---|---|---|
| `cijeli` | 64-bit signed integer (`int64_t`) | `0` |
| `veliki_cijeli` | Arbitrary-precision signed integer (`BigInt`) | `0` |
| `decimalni` | 64-bit IEEE-754 floating-point (`double`) | `0.0` |
| `dugi_decimalni` | Extended-precision floating-point (`long double`) | `0.0` |
| `tekst` | UTF-8 string | `""` |
| `znak` | Unicode scalar value (UTF-8 char) | `'\0'` |
| `logički` | Boolean truth value | `netačno` |
| `prazno` | Absence of value (return type only) | — |

### 2.2 Numeric Boundaries & Built-in Limit Constants
Every numeric limit constant is available globally and on the `matematika` module (e.g. `MAX_CIJELI` or `matematika.MAX_CIJELI`):

| Constant | BOS Type | Meaning & Value |
|---|---|---|
| `MAX_CIJELI` | `cijeli` | Maximum 64-bit signed integer: `9223372036854775807` (`2^63 - 1`) |
| `MIN_CIJELI` | `cijeli` | Minimum 64-bit signed integer: `-9223372036854775808` (`-2^63`) |
| `MAX_DECIMALNI` | `decimalni` | Largest finite 64-bit `double` (~`1.79769e+308`, 15–17 significant digits) |
| `MIN_DECIMALNI` | `decimalni` | Lowest finite 64-bit `double` (`-MAX_DECIMALNI`, ~`-1.79769e+308`) |
| `EPSILON_DECIMALNI` | `decimalni` | Machine epsilon for `decimalni` (`1.0 + eps != 1.0`, ~`2.22045e-16`) |
| `MAX_DUGI_DECIMALNI` | `dugi_decimalni` | Largest finite `long double` (`std::numeric_limits<long double>::max()`) |
| `EPSILON_DUGI_DECIMALNI` | `dugi_decimalni` | Machine epsilon for `dugi_decimalni` (`std::numeric_limits<long double>::epsilon()`) |

Integer literals exceeding `MAX_CIJELI` (or below `MIN_CIJELI`) are flagged at compile time when typed as `cijeli`; use `veliki_cijeli` for arbitrary-precision integer arithmetic without overflow.

### 2.3 Generic Collection Types
- `niz<T>` — Typed array of element type `T`.
- `lista<T>` — Resizable typed list of element type `T`.
- `rjecnik<K, V>` — Typed associative map from key `K` to value `V`.

### 2.4 User-Defined Types
- `zapis Naziv ... kraj` (or `{ ... }`) — Value-like structured record with public typed fields.
- `klasa Naziv [nasljeduje Bazna] ... kraj` (or `{ ... }`) — Object-oriented class with `javno:` and `privatno:` members, methods, constructors, and single inheritance.

### 2.5 Implicit Widening, Explicit Conversions & Operators
- Implicit numeric widening hierarchy: `cijeli` -> `veliki_cijeli` -> `decimalni` -> `dugi_decimalni` (also `cijeli` -> `decimalni` / `dugi_decimalni`).
- Explicit conversion functions: `cijeli(x)`, `veliki_cijeli(x)`, `decimalni(x)`, `dugi_decimalni(x)`, `tekst(x)`.
- Increment and decrement operators: prefix and postfix `++` and `--` on assignable numeric targets (`x++`, `++x`, `obj.polje--`, `niz[i]++`).
- String concatenation (`tekst + X` or `X + tekst`) converts primitive values (including `veliki_cijeli` and `dugi_decimalni`) into their `tekst` representation.
- Boolean operators (`i`, `ili`, `ne`) require `logički` operands and short-circuit.

---

## 3. Grammar & Constructs

### 3.1 Block Delimiters: `kraj` and `{ ... }`
BOS v0.2 supports both classic keyword blocks ending with `kraj` and brace blocks `{ ... }`. When opening a block with `{`, `onda` (after `ako` / `inače ako`) and `radi` (after `dok`) are optional:

```bos
ako godine >= 18 {
    ispisi "Punoljetan"
} inače {
    ispisi "Maloljetan"
}
```

### 3.2 Variables & Constants
```bos
neka ime kao tekst = "Ajdin"
neka godine kao cijeli = 23
neka velikiBroj kao veliki_cijeli = 999999999999999999999999999
neka precizno kao dugi_decimalni = 3.141592653589793238
stalno PI kao decimalni = 3.14159
```

### 3.3 Output & Input
```bos
ispisi "Zdravo svijete!"
neka ime kao tekst
ucitaj ime
```

### 3.4 Conditionals & Loops
```bos
ako godine >= 18 onda
    ispisi "Punoljetan"
inače ako godine >= 13 onda
    ispisi "Tinejdzer"
inače
    ispisi "Maloljetan"
kraj

ponavljaj i od 1 do 10 {
    ispisi i
}

za svaki broj u brojevi
    ispisi broj
kraj

dok broj < 100 {
    broj++
}
```
Loop control statements: `prekini` (exit innermost loop), `nastavi` (skip to next iteration).

### 3.5 Functions (`funkcija` and `fn`)
`fn` is a short alias for `funkcija`. When `vraća` is omitted (e.g. `fn pozdrav(ime kao tekst) { ... }`), the return type defaults to `prazno`:
```bos
funkcija saberi(a kao cijeli, b kao cijeli) vraća cijeli
    vrati a + b
kraj

fn kvadrat(x kao cijeli) vraća cijeli {
    vrati x * x
}

fn pozdrav(ime kao tekst) {
    ispisi "Zdravo " + ime
}
```

### 3.6 Structures (`zapis`) & Classes (`klasa`)
```bos
zapis Student
    ime kao tekst
    godine kao cijeli
    prosjek kao decimalni
kraj

klasa Vozilo {
    javno:
        marka kao tekst
}

klasa Automobil nasljeduje Vozilo {
    javno:
        vrata kao cijeli
        fn predstavi() {
            ispisi marka
        }
    privatno:
        brzina kao cijeli
}
```
Members declared under `privatno:` are accessible only inside methods of the declaring class; external access is rejected at compile time by the semantic analyzer.

### 3.7 Collections & Error Handling
```bos
neka brojevi kao niz<cijeli> = [10, 20, 30]
neka imena kao lista<tekst> = ["Ajdin", "Amar"]
imena.dodaj("Haris")
imena.ukloni(0)
ispisi imena.velicina()

pokusaj {
    neka rezultat = 10 / 0
} uhvati greska {
    ispisi greska.poruka
}
```
Caught error objects expose `greska.poruka` (`tekst`) and `greska.kod` (`cijeli`).

### 3.8 Modules & Standard Library
```bos
koristi matematika
neka r = matematika.korijen(144)
```

Standard library modules in v0.2:
- **`matematika`**: `apsolutno(x)`, `korijen(x)`, `stepen(a, b)`, `minimum(a, b)`, `maksimum(a, b)`, `PI`, `E`, `MAX_CIJELI`, `MIN_CIJELI`, `MAX_DECIMALNI`, `MIN_DECIMALNI`, `EPSILON_DECIMALNI`, `MAX_DUGI_DECIMALNI`, `EPSILON_DUGI_DECIMALNI`
- **`tekst`**: `duzina(s)`, `veliko(s)`, `malo(s)`, `sadrzi(s, pod)`
- **`kolekcije`**: `lista()`, `niz()`, `dodaj(k, v)`, `ukloni(k, i)`, `velicina(k)`
- **`datoteke`**: `otvori(putanja, nacin)`, `procitaj(d)`, `zapisi(d, sadrzaj)`, `zatvori(d)`

---

## 4. Compilation, Execution & Debugger (v0.2)

1. **Source Loader** reads UTF-8 `.bos` files.
2. **UTF-8 Lexer** tokenizes source into `Token` streams with line and column tracking.
3. **Recursive-Descent Parser** constructs a typed **AST** with operator precedence.
4. **Semantic Analyzer & Static Type Checker** validates scopes, symbols, types, numeric literal bounds, arity, return contracts, loop controls, constants, and `privatno`/`javno` access rules.
5. **IR / Bytecode Generator** lowers the checked AST into BOS stack-based bytecode (`BytecodeModule`) with variable debug metadata.
6. **Backend & Debugger**:
   - `bos pokreni file.bos` compiles to BOS bytecode and executes on the **BOS Bytecode Virtual Machine**.
   - `bos prevedi file.bos` compiles and serializes a standalone **BOS Bytecode Binary (`.bosb`)** executable by `bos pokreni file.bosb`.
   - `bos provjeri file.bos` performs full lexical, syntax, and static semantic verification without execution.
   - **BOS Studio Debugger** supports line breakpoints in the editor gutter, `Korak` (step over), `Nastavi` (continue), `Zaustavi` (stop), call stack inspection, and live locals/globals inspection alongside interactive `učitaj` input.

---

## 5. Planned Future Features (Post-v0.2)
- Function overloading based on parameter types.
- User-defined multi-file `.bos` module imports.
- Native machine code backend via LLVM IR when LLVM toolchains are installed.
- Generic user-defined functions and classes (`klasa Kutija<T>`).

