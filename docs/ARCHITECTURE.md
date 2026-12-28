# Arhitektura BOS kompajlera i vodič za programere

## Struktura direktorija

```
compiler/
  diagnostics/   # SourceLocation, Diagnostic, DiagnosticEngine (poruke grešaka na bosanskom)
  lexer/         # UTF-8 dekoder, definicije tokena, tabela bosanskih ključnih riječi, Lekser
  types/         # Statička hijerarhija tipova (primitivni, generički, zapis, klasa, funkcije)
  ast/           # Čvorovi apstraktnog sintaksnog stabla (AST) i ispisivač AST-a
  parser/        # Rekurzivni parser sa prioritetom operatora i optimizatorom konstantnih izraza
  modules/       # Razrješivač korisničkih .bos modula (deduplikacija i detekcija kružnog uvoza)
  semantic/      # Leksička tabela simbola, statička provjera tipova, vidljivosti i nasljeđivanja
  ir/            # BOS IR opkodovi (uključujući MATH_SQRT/MATH_POW/MATH_ABS), disasembler i AST→IR generator
  runtime/       # Runtime sistem vrijednosti i standardna biblioteka (matematika, tekst, kolekcije, datoteke)
  backend/       # BOS bajtkod virtuelna mašina (VM) i .bosb binarni format za zapis/učitavanje
  cli/           # Komandna linija (`bos pokreni|prevedi|provjeri|verzija|pomoc`) sa UTF-8 podrškom za Windows/Linux
tests/           # C++17 automatski jedinični i integracijski testovi (27 testova)
examples/        # Primjeri .bos programa koji demonstriraju sve mogućnosti jezika (uključujući module)
docs/            # Specifikacija jezika i dokumentacija arhitekture na bosanskom jeziku
```

## Tok kompilacije

```
.bos izvorni kod (UTF-8)
  -> Lekser (compiler/lexer)
  -> Parser + Constant Folding optimizator (compiler/parser) -> AST (compiler/ast)
  -> Razrješivač vlastitih .bos modula (compiler/modules)
  -> Semantički analizator i provjera tipova (compiler/semantic, compiler/types)
  -> Generator IR bajtkoda (compiler/ir) -> BytecodeModule
  -> [prevedi] Samostalni binarni .bosb zapisivač (compiler/backend/bytecode_format)
  -> [pokreni] Bajtkod VM (compiler/backend/vm) + Standardna biblioteka (compiler/runtime)
```

## Gradnja iz izvornog koda

Preduslovi: `g++` (GCC 10+ ili Clang 11+ sa C++17 podrškom) i `make` (ili `build.bat` na Windowsu / `build.sh` na Linuxu/macOS-u).

```bash
# Gradnja BOS kompajlera i CLI alata (bin/bos)
make

# Gradnja i pokretanje svih automatskih testova (bin/bos_tests)
make test

# Čišćenje privremenih datoteka gradnje
make clean
```

Na Windowsu (bez `make` komande):

```bat
.\build.bat
.\build.bat test
```

## Korištenje CLI alata

```bash
./bin/bos pokreni examples/dobrodosli.bos       # Kompajlira u bajtkod i izvršava na BOS VM-u
./bin/bos prevedi examples/dobrodosli.bos       # Prevodi u binarni bajtkod (.bosb)
./bin/bos pokreni examples/dobrodosli.bosb      # Pokreće prethodno prevedenu .bosb datoteku
./bin/bos provjeri examples/dobrodosli.bos      # Vrši samo leksičku, sintaksnu i semantičku provjeru
./bin/bos verzija                               # Prikazuje verziju kompajlera i informacije o backendu
./bin/bos pomoc                                 # Prikazuje uputstvo za komande na bosanskom jeziku
```

### Opcije za inspekciju kompajlera
- `--tokens`: Prikazuje tok tokena leksera
- `--ast`: Prikazuje apstraktno sintaksno stablo (AST) nakon optimizacije u parseru
- `--ir`: Prikazuje generisani BOS bajtkod IR
- `--json`: Vraća strukturirani JSON izlaz (dijagnostike, stdout, tokeni, AST, IR, vrijeme izvršavanja) za IDE integraciju
- `--module-dir <dir>`: Dodatni direktorij za pretragu korisničkih `.bos` modula kod naredbe `koristi`
- `--sandbox-dir <dir>`: Ograničava I/O operacije modula `datoteke` na zadani radni direktorij
