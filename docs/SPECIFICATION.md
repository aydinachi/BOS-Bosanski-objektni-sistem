# Specifikacija BOS programskog jezika — Verzija 0.2

**Naziv:** BOS (*Bosanski objektni sistem*)  
**Ekstenzije datoteka:** `.bos` (izvorni kod), `.bosb` (kompajlirani binarni bajtkod)  
**Kodiranje znakova:** UTF-8 (puna podrška za bosanska slova: `č, ć, ž, š, đ, Č, Ć, Ž, Š, Đ`)  
**Sistem tipova:** Statički tipiziran sa lokalnom inferencijom tipova  
**Paradigme:** Proceduralno, strukturno i objektno-orijentisano programiranje  
**Implementacija:** C++17 kompajler, statički semantički analizator, optimizator konstantnih izraza u parseru, IR generator bajtkoda, virtuelna mašina (VM) i izvorni debugger

---

## 1. Leksička struktura

### 1.1 Kodiranje i identifikatori
Izvorne datoteke se čitaju u UTF-8 kodiranju. Identifikatori mogu počinjati ASCII slovom (`a-z`, `A-Z`), donjom crtom (`_`) ili bilo kojim bosanskim slovom (`č, ć, ž, š, đ, Č, Ć, Ž, Š, Đ`), nakon čega mogu slijediti slova, cifre (`0-9`), donje crte ili bosanska slova.

### 1.2 Komentari
- Jednolinijski komentar: `// komentar do kraja reda`
- Višelinijski komentar: `/* blok komentar */`

### 1.3 Ključne riječi
Standardne ključne riječi BOS v0.2 jezika (u zagradama su dozvoljeni ASCII/dijakritički/kraći sinonimi):

| Kategorija | Ključne riječi |
|---|---|
| Deklaracije | `neka`, `kao`, `stalno`, `funkcija` (`fn`), `vraća` (`vraca`), `zapis`, `klasa`, `nasljeduje` (`nasljeđuje`), `konstruktor` |
| Vidljivost | `javno`, `privatno` |
| Tipovi | `cijeli`, `veliki_cijeli`, `decimalni`, `dugi_decimalni`, `tekst`, `znak`, `logički` (`logicki`), `prazno`, `niz`, `lista`, `rjecnik` (`rječnik`) |
| Kontrola toka | `ako`, `onda`, `inače` (`inace`), `kraj`, `{ ... }`, `ponavljaj`, `od`, `do`, `za`, `svaki`, `u`, `dok`, `radi`, `prekini`, `nastavi`, `vrati` |
| Logika i istinitost | `tačno` (`tacno`), `netačno` (`netacno`), `i`, `ili`, `ne` |
| Obrada grešaka | `pokusaj` (`pokušaj`), `uhvati`, `baci` |
| Ulaz/Izlaz i moduli | `ispisi` (`ispiši`), `ucitaj` (`učitaj`), `koristi` (opcionalno `koristi se`) |
| Referenca na sebe | `ovaj` |

### 1.4 Literali
- **Cijeli broj (`cijeli`)**: 64-bitni označeni decimalni cijeli brojevi (`0`, `42`, `1000000`, u opsegu od `MIN_CIJELI` do `MAX_CIJELI`).
- **Veliki cijeli broj (`veliki_cijeli`)**: Cijeli brojevi proizvoljne preciznosti (*BigInt*), inicijalizovani iz brojčanih literala (uključujući vrijednosti veće od 64 bita), konverzijom `veliki_cijeli(...)` ili aritmetikom.
- **Decimalni broj (`decimalni`)**: 64-bitni IEEE-754 brojevi sa pokretnim zarezom (`3.14159`, `0.5`, `1.0e12`).
- **Dugi decimalni broj (`dugi_decimalni`)**: Brojevi proširene preciznosti (`long double`), preko tipiziranja promjenljive/parametra kao `dugi_decimalni` ili konverzije `dugi_decimalni(...)`.
- **Tekst (`tekst`)**: UTF-8 nizovi znakova pod dvostrukim navodnicima (`"Zdravo svijete!"`, `"Čestitam!"`) sa escape sekvencama (`\n`, `\t`, `\r`, `\"`, `\\`).
- **Znak (`znak`)**: Jedan UTF-8 znak pod jednostrukim navodnicima (`'A'`, `'č'`, `'\n'`).
- **Logički (`logički`)**: `tačno`, `netačno`.

---

## 2. Sistem tipova i numeričke granice

### 2.1 Primitivni tipovi
| BOS tip | Opis | Podrazumijevana vrijednost |
|---|---|---|
| `cijeli` | 64-bitni označeni cijeli broj (`int64_t`) | `0` |
| `veliki_cijeli` | Cijeli broj proizvoljne preciznosti (`BigInt`) | `0` |
| `decimalni` | 64-bitni IEEE-754 broj (`double`) | `0.0` |
| `dugi_decimalni` | Decimalni broj proširene preciznosti (`long double`) | `0.0` |
| `tekst` | UTF-8 tekstualni niz | `""` |
| `znak` | Unicode znak (UTF-8 kodna tačka) | `'\0'` |
| `logički` | Logička vrijednost istinitosti | `netačno` |
| `prazno` | Odsustvo vrijednosti (samo kao povratni tip funkcije) | — |

### 2.2 Numeričke granice i ugrađene konstante
Sve konstante granica tipova dostupne su globalno, kao i kroz modul `matematika` (npr. `MAX_CIJELI` ili `matematika.MAX_CIJELI`):

| Konstanta | BOS tip | Značenje i vrijednost |
|---|---|---|
| `MAX_CIJELI` | `cijeli` | Najveći 64-bitni označeni cijeli broj: `9223372036854775807` (`2^63 - 1`) |
| `MIN_CIJELI` | `cijeli` | Najmanji 64-bitni označeni cijeli broj: `-9223372036854775808` (`-2^63`) |
| `MAX_DECIMALNI` | `decimalni` | Najveći konačni 64-bitni `double` (~`1.79769e+308`, 15–17 značajnih cifara) |
| `MIN_DECIMALNI` | `decimalni` | Najniži konačni 64-bitni `double` (`-MAX_DECIMALNI`, ~`-1.79769e+308`) |
| `EPSILON_DECIMALNI` | `decimalni` | Mašinski epsilon za `decimalni` (`1.0 + eps != 1.0`, ~`2.22045e-16`) |
| `MAX_DUGI_DECIMALNI` | `dugi_decimalni` | Najveći konačni `long double` (`std::numeric_limits<long double>::max()`) |
| `EPSILON_DUGI_DECIMALNI` | `dugi_decimalni` | Mašinski epsilon za `dugi_decimalni` (`std::numeric_limits<long double>::epsilon()`) |

Cjelobrojni literali koji prelaze opseg `MAX_CIJELI` ili `MIN_CIJELI` odbijaju se u fazi kompajliranja kada su tipizirani kao `cijeli`; za takve vrijednosti koristite `veliki_cijeli`.

### 2.3 Generičke kolekcije
- `niz<T>` — Tipizirani niz elemenata tipa `T`.
- `lista<T>` — Dinamička tipizirana lista elemenata tipa `T`.
- `rjecnik<K, V>` — Tipizirani asocijativni rječnik od ključa `K` ka vrijednosti `V`.

### 2.4 Korisnički definisani tipovi
- `zapis Naziv ... kraj` (ili `{ ... }`) — Strukturni tip sa javnim tipiziranim poljima.
- `klasa Naziv [nasljeduje Bazna] ... kraj` (ili `{ ... }`) — Objektno-orijentisana klasa sa `javno:` i `privatno:` članovima, metodama, konstruktorom (`konstruktor`) i jednostrukim nasljeđivanjem.

### 2.5 Implicitno proširivanje, eksplicitne konverzije i operatori
- Hijerarhija automatskog numeričkog proširivanja: `cijeli` -> `veliki_cijeli` -> `decimalni` -> `dugi_decimalni` (kao i `cijeli` -> `decimalni` / `dugi_decimalni`).
- Eksplicitne funkcije za konverziju: `cijeli(x)`, `veliki_cijeli(x)`, `decimalni(x)`, `dugi_decimalni(x)`, `tekst(x)`.
- Operatori uvećavanja i umanjivanja: prefiksni i postfiksni `++` i `--` nad promjenljivima, poljima i elementima kolekcija (`x++`, `++x`, `obj.polje--`, `niz[i]++`).
- Spajanje teksta (`tekst + X` ili `X + tekst`) automatski pretvara primitivne vrijednosti (uključujući `veliki_cijeli` i `dugi_decimalni`) u `tekst`.
- Logički operatori (`i`, `ili`, `ne`) zahtijevaju `logički` tip i koriste kratki spoj (*short-circuit evaluation*).

---

## 3. Gramatika i konstrukcije jezika

### 3.1 Graničnici blokova: `kraj` i `{ ... }`
BOS v0.2 podržava i klasične blokove koji se završavaju sa `kraj` i vitičaste zagrade `{ ... }`. Kada se blok otvara sa `{`, ključne riječi `onda` (nakon `ako` / `inače ako`) i `radi` (nakon `dok`) nisu obavezne:

```bos
ako godine >= 18 {
    ispisi "Punoljetan"
} inače {
    ispisi "Maloljetan"
}
```

### 3.2 Promjenljive i konstante
```bos
neka ime kao tekst = "Ajdin"
neka godine kao cijeli = 23
neka velikiBroj kao veliki_cijeli = 999999999999999999999999999
neka precizno kao dugi_decimalni = 3.141592653589793238
stalno PI kao decimalni = 3.14159
```

### 3.3 Ispis i unos
```bos
ispisi "Zdravo svijete!"
neka ime kao tekst
ucitaj ime
```

### 3.4 Uslovi i petlje
```bos
ako godine >= 18 onda
    ispisi "Punoljetan"
inače ako godine >= 13 onda
    ispisi "Tinejdžer"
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
Naredbe za kontrolu petlji: `prekini` (izlaz iz petlje) i `nastavi` (prelazak na sljedeću iteraciju).

### 3.5 Funkcije (`funkcija` i `fn`)
`fn` je kraći sinonim za `funkcija`. Kada se `vraća` izostavi (npr. `fn pozdrav(ime kao tekst) { ... }`), povratni tip je automatski `prazno`:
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

### 3.6 Strukture (`zapis`) i klase (`klasa`)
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
Članovi deklarisani pod `privatno:` dostupni su isključivo unutar metoda klase koja ih definiše; svaki vanjski pristup odbija se u fazi semantičke analize.

### 3.7 Kolekcije i obrada grešaka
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
Uhvaćeni objekat greške posjeduje polja `greska.poruka` (`tekst`) i `greska.kod` (`cijeli`).

### 3.8 Moduli, standardna biblioteka i optimizacija matematičkih funkcija
Moduli se uvoze naredbom `koristi` (ili opcionalno `koristi se`):
```bos
koristi matematika
koristi se tekst
koristi pomocne_funkcije
```

Pored četiri standardna modula, BOS v0.2 podržava i **vlastite `.bos` module**: kada naziv nakon `koristi` nije jedan od standardnih modula, kompajler traži datoteku `<naziv>.bos` u direktoriju izvornog fajla (i opcionalno u direktoriju zadanom preko `--module-dir`), parsira je istim lekserom, parserom i optimizatorom, uklanja duplikate, detektuje kružni uvoz (greška `M002`) i uključuje njene deklaracije (`funkcija`/`fn`, `zapis`, `klasa`, `stalno`, promjenljive) u jedinstveni prevedeni `.bosb` modul.

Česte matematičke funkcije dostupne su i kroz modul `matematika` i direktno kao ugrađene funkcije (ukoliko ih ne zaklanja korisnička funkcija istog imena), a parser vrši **kompajlersko sažimanje konstanti (*constant folding*)** kada su argumenti poznati u vrijeme prevođenja:
- **`matematika`**: `apsolutno(x)` / `abs(x)`, `korijen(x)` / `sqrt(x)`, `stepen(a, b)` / `pow(a, b)`, `minimum(a, b)` / `min(a, b)`, `maksimum(a, b)` / `max(a, b)`, `PI`, `E`, `MAX_CIJELI`, `MIN_CIJELI`, `MAX_DECIMALNI`, `MIN_DECIMALNI`, `EPSILON_DECIMALNI`, `MAX_DUGI_DECIMALNI`, `EPSILON_DUGI_DECIMALNI`
- **`tekst`**: `duzina(s)`, `veliko(s)`, `malo(s)`, `sadrzi(s, pod)`
- **`kolekcije`**: `lista()`, `niz()`, `dodaj(k, v)`, `ukloni(k, i)`, `velicina(k)`
- **`datoteke`**: `otvori(putanja, nacin)`, `procitaj(d)`, `zapisi(d, sadrzaj)`, `zatvori(d)`

---

## 4. Faze kompilacije, optimizacija, VM i Debugger (v0.2)

1. **Učitavanje izvora** čita UTF-8 `.bos` datoteke.
2. **UTF-8 lekser** pretvara izvorni kod u tok tokena sa praćenjem linije i kolone.
3. **Rekurzivni parser i AST optimizator** gradi tipizirano apstraktno sintaksno stablo (**AST**) i vrši *constant folding* konstantnih izraza te poziva poput `pow`, `sqrt`, `stepen`, `korijen`, `abs`, `min`, `max` u samoj fazi parsiranja.
4. **Razrješivač vlastitih `.bos` modula** učitava uvezene `.bos` datoteke, sprečava duplikate i kružne uvoze te čuva originalne nazive datoteka i brojeve linija za preciznu dijagnostiku.
5. **Semantički analizator i provjera tipova** provjerava opsege važenja, simbole, tipove, granice numeričkih literala, broj argumenata, `vrati` ugovore, `stalno` konstante i `privatno`/`javno` pravila pristupa.
6. **Generator IR bajtkoda** spušta provjereni AST u BOS stek-bajtkod (`BytecodeModule`), koristeći brze direktne opkodove (`MATH_SQRT`, `MATH_POW`, `MATH_ABS`) za dinamičke matematičke pozive bez dodatnih alokacija.
7. **Izvršno okruženje i Debugger**:
   - `bos pokreni datoteka.bos` prevodi kod u bajtkod i izvršava ga na **BOS bajtkod virtuelnoj mašini**.
   - `bos prevedi datoteka.bos` kompajlira i zapisuje samostalni **BOS binarni bajtkod (`.bosb`)** (sa već uključenim modulima) koji se može direktno pokrenuti sa `bos pokreni datoteka.bosb`.
   - `bos provjeri datoteka.bos` vrši potpunu leksičku, sintaksnu i semantičku provjeru bez izvršavanja.
   - **BOS Studio Debugger** podržava breakpointe na linijama koda, `Korak` (*step over*), `Nastavi`, `Zaustavi`, pregled steka poziva te aktivnih lokalnih i globalnih promjenljivih uz interaktivni `učitaj` unos.

---

## 5. Planirani razvoj nakon v0.2
- Preopterećenje funkcija (*function overloading*) prema tipovima parametara.
- Nativni backend za generisanje mašinskog koda putem LLVM IR-a.
- Korisnički generički tipovi i funkcije (`klasa Kutija<T>`).
