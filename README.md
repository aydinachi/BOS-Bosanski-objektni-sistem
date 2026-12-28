# BOS — Bosanski objektni sistem

**BOS** je statički tipizirani programski jezik opšte namjene sa originalnom sintaksom na bosanskom jeziku, napisan u modernom **C++17** sa vlastitim kompajlerom, statičkim semantičkim analizatorom, bajtkod IR generatorom, virtuelnom mašinom (VM), standardnom bibliotekom, CLI alatom i web IDE okruženjem (**BOS Studio**).

---

## Primjer BOS koda

```bos
neka ime kao tekst = "Ajdin"
neka godine kao cijeli = 23

ispisi "Dobro dosao u BOS!"
ispisi "Ime: " + ime
ispisi "Godine: " + godine

ako godine >= 18 onda
    ispisi "Punoljetan"
inače
    ispisi "Maloljetan"
kraj

neka rezultat = 10 + 20 * 3
ispisi "Rezultat: " + rezultat
```

Izlaz:

```text
Dobro dosao u BOS!
Ime: Ajdin
Godine: 23
Punoljetan
Rezultat: 70
```

---

## Mogućnosti (v0.2)

- **Puna UTF-8 podrška** za bosanska slova (`č, ć, ž, š, đ, Č, Ć, Ž, Š, Đ`) u ključnim riječima, identifikatorima, tekstovima i standardnoj biblioteci.
- **Statički sistem tipova sa inferencijom**: `cijeli`, `veliki_cijeli` (proizvoljna preciznost), `decimalni`, `dugi_decimalni` (`long double`), `tekst`, `znak`, `logički`, `prazno`, te generičke kolekcije `niz<T>`, `lista<T>`, `rjecnik<K, V>`, uz ugrađene granice tipova (`MAX_CIJELI`, `MIN_CIJELI`, `MAX_DECIMALNI`, `MIN_DECIMALNI`, `EPSILON_DECIMALNI`, `MAX_DUGI_DECIMALNI`, `EPSILON_DUGI_DECIMALNI`) i eksplicitne konverzije.
- **Fleksibilna sintaksa**: podrška za blokove sa `kraj` ili `{ ... }`, skraćeni sinonim `fn` za `funkcija`, te prefiksni/postfiksni operatori `++` i `--`.
- **Kontrola toka**: `ako / inače ako / inače`, `ponavljaj ... od ... do`, `za svaki ... u`, `dok`, `prekini`, `nastavi`, logički operatori `i`, `ili`, `ne` (sa kratkim spojem).
- **Funkcije i rekurzija**: parametri, povratni tipovi (`vraća`), lokalni opseg, rekurzivni pozivi.
- **Strukture i objektno-orijentisano programiranje**: `zapis`, `klasa`, konstruktori (`konstruktor`), `ovaj`, kontrola pristupa (`javno:`, `privatno:`) provjerena u fazi kompajliranja i nasljeđivanje (`nasljeduje`).
- **Obrada grešaka**: `pokusaj / uhvati greska`, `baci`, hvatanje dijeljenja sa nulom, indeksa izvan opsega i I/O grešaka preko `greska.poruka` i `greska.kod`.
- **Standardna biblioteka i vlastiti moduli**:
  - `matematika`: `apsolutno` (`abs`), `korijen` (`sqrt`), `stepen` (`pow`), `minimum` (`min`), `maksimum` (`max`), `PI`, `E`, te konstante granica tipova
  - `tekst`: `duzina`, `veliko`, `malo`, `sadrzi` (UTF-8 svjestan za bosanska slova)
  - `kolekcije`: `lista`, `niz`, `dodaj`, `ukloni`, `velicina`
  - `datoteke`: `otvori`, `procitaj`, `zapisi`, `zatvori`
  - **Vlastiti `.bos` moduli**: `koristi moj_modul` (ili `koristi se moj_modul`) automatski učitava `moj_modul.bos`, uz detekciju kružnog uvoza i deduplikaciju
- **Binarni bajtkod (`.bosb`), VM i Debugger**: `bos prevedi` generiše samostalnu kompajliranu `.bosb` bajtkod datoteku (uključujući uvezene module), a VM podržava izvorne breakpointe, korak-po-korak izvršavanje i pregled steka i promjenljivih.
- **BOS Studio (Lokalni IDE) i VS Code ekstenzija**: Monaco editor sa breakpointima i prilagođenim BOS označavanjem sintakse, interaktivnim terminalom za `učitaj`, debuggerom, preuzimanjem `.bos`/`.bosb`/lokalnog IDE-a (`bos-lokalni-ide.zip`), VS Code ekstenzijom (`.vsix`) i ugrađenim pokretačem C++17 testova.

---

## Arhitektura kompajlera

```text
.bos izvor (UTF-8)
  → Lekser (compiler/lexer)
  → Parser + Constant Folding optimizator (compiler/parser) → AST (compiler/ast)
  → Razrješivač vlastitih .bos modula (compiler/modules)
  → Semantički analizator i provjera tipova (compiler/semantic, compiler/types)
  → IR bajtkod generator (compiler/ir)
  → [prevedi] Samostalni binarni .bosb format (compiler/backend/bytecode_format)
  → [pokreni] BOS Bajtkod VM (compiler/backend/vm) + Debugger + Standardna biblioteka (compiler/runtime)
```

---

## Gradnja i pokretanje

### Preduslovi
- **Za BOS kompajler i CLI**: `g++` (GCC 10+ ili Clang 11+ sa C++17 podrškom) i `make`
- **Za BOS Studio (Web IDE)**: Node.js 20+ i npm

### 1. Gradnja C++17 kompajlera i pokretanje testova

```bash
make          # Gradi ./bin/bos (Windows: .\build.bat)
make test     # Gradi i pokreće svih 27 automatskih testova (./bin/bos_tests)
```

### 2. Korištenje BOS CLI-a

```bash
./bin/bos pokreni examples/dobrodosli.bos       # Kompajlira i izvršava na BOS VM-u
./bin/bos prevedi examples/dobrodosli.bos       # Prevodi u binarni bajtkod (.bosb)
./bin/bos pokreni examples/dobrodosli.bosb      # Pokreće prevedeni .bosb fajl
./bin/bos provjeri examples/dobrodosli.bos      # Samo leksička, sintaksna i semantička provjera
./bin/bos verzija                               # Verzija kompajlera i informacije o backendu
./bin/bos pomoc                                 # Pomoć na bosanskom jeziku
```

Dodatne opcije za inspekciju kompajlera:
```bash
./bin/bos provjeri examples/dobrodosli.bos --tokens --ast --ir
```

### 3. Pokretanje BOS Studio lokalnog IDE-a

Najbrži način (jednim klikom nakon raspakivanja `bos-lokalni-ide.zip`):

```bash
# Windows (dvoklik na pokreni-ide.bat ili u terminalu):
pokreni-ide.bat

# Linux / macOS:
chmod +x pokreni-ide.sh && ./pokreni-ide.sh
```

Ili ručno:

```bash
npm install
make          # Windows: .\build.bat test
npm run dev
```

Zatim otvorite `http://localhost:3000`.

---

## Struktura projekta

```text
├── compiler/
│   ├── ast/            # AST čvorovi i AST printer
│   ├── backend/        # BOS Bajtkod VM i .bosb binarni format
│   ├── cli/            # CLI ulazna tačka (bos pokreni|prevedi|provjeri|verzija|pomoc)
│   ├── diagnostics/    # Dijagnostika grešaka na bosanskom jeziku (fajl:linija:kolona)
│   ├── ir/             # BOS bajtkod opkodovi, disasembler i AST→IR generator
│   ├── lexer/          # UTF-8 lekser i tabela bosanskih ključnih riječi
│   ├── modules/        # Razrješivač korisničkih .bos modula (dedup i ciklus detekcija)
│   ├── parser/         # Rekurzivni parser sa optimizatorom konstantnih izraza
│   ├── runtime/        # Runtime vrijednosti i standardna biblioteka
│   ├── semantic/       # Tabela simbola, provjera tipova, opsega i pristupa
│   └── types/          # Statički sistem tipova
├── docs/
│   ├── SPECIFICATION.md  # Zvanična specifikacija BOS v0.2 jezika
│   └── ARCHITECTURE.md   # Dokumentacija arhitekture kompajlera
├── examples/           # Primjeri .bos programa (uključujući module i veliki sistem test)
├── tests/              # C++17 jedinični i integracijski testovi (27 testova)
├── vscode-extension/   # Visual Studio Code ekstenzija (.vsix)
├── src/                # BOS Studio frontend (React, TypeScript, Monaco Editor)
├── server.ts           # Express + Vite server za BOS Studio
├── pokreni-ide.bat     # Pokretač lokalnog IDE-a jednim klikom (Windows)
├── pokreni-ide.sh      # Pokretač lokalnog IDE-a (Linux/macOS)
├── build.bat / build.sh # Skripte za gradnju bez make alata
└── Makefile            # C++17 sistem gradnje
```

---

## Ograničenja v0.2 i plan razvoja

- Trenutni backend kompajlira u **BOS binarni bajtkod (`.bosb`)** koji izvršava BOS VM. Nativni **LLVM** mašinski kod je planiran za buduće izdanje.
- Planirane funkcionalnosti nakon v0.2: preopterećenje funkcija (*function overloading*) i korisnički generički tipovi (`klasa Kutija<T>`).

---

## Doprinos i licenca

Pogledajte [CONTRIBUTING.md](CONTRIBUTING.md) za upute o doprinosu. Projekat je licenciran pod [MIT licencom](LICENSE).
