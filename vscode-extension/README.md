# BOS — Bosanski objektni sistem (VS Code ekstenzija)

Zvanična podrška za **BOS v0.2** programski jezik (`.bos` datoteke) u Visual Studio Code editoru.

## Mogućnosti

- **Bojenje sintakse**: Ključne riječi na bosanskom jeziku (`č, ć, ž, š, đ`), tipovi (`cijeli`, `veliki_cijeli`, `decimalni`, `dugi_decimalni`, `tekst`, `znak`, `logički`), konstante granica (`MAX_CIJELI`, `MIN_CIJELI`, ...), operatori (`++`, `--`), komentari i tekstovi.
- **Zagrade, komentari i snippeta**: Automatsko zatvaranje `{ }`, `[ ]`, `( )`, navodnika i uvučeni blokovi za `kraj` i `{ ... }`, uz brze šablone (`ako`, `fn`, `ponavljaj`, `za`, `dok`, `klasa`, `zapis`, `pokusaj`, `ispisi`, `ucitaj`).
- **Dijagnostika grešaka u kodu**: Crvene talasaste linije ispod grešaka kompajlera pri snimanju ili pozivu provjere.
- **Pokretanje i prevođenje**: Dugmad u vrhu editora i paleti komandi (`Ctrl+Shift+P`) za pokretanje programa u integrisanom terminalu (sa interaktivnim `učitaj` unosom), provjeru koda i prevođenje u `.bosb` bajtkod.

## Podešavanje lokalnog kompajlera

1. Preuzmite i izgradite projekat (`.\build.bat` na Windows-u ili `make` / `bash build.sh` na Linux/macOS-u).
2. Otvorite postavke u VS Code-u (`Ctrl+,`), potražite **`bos.compilerPath`** i unesite putanju do kompajlera:
   - Windows primjer: `C:\Users\Korisnik\bos-lokalni-ide\bin\bos.exe`
   - Linux/macOS primjer: `./bin/bos` (ili apsolutna putanja `/home/.../bos-lokalni-ide/bin/bos`)
3. Otvorite bilo koji `.bos` fajl (uključujući projekte sa `koristi moj_modul`) i kliknite dugme za pokretanje (`▶`) ili provjeru (`✓`) u gornjem desnom uglu editora.
