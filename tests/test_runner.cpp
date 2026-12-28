#include "backend/bytecode_format.hpp"
#include "backend/vm.hpp"
#include "diagnostics/diagnostic.hpp"
#include "ir/ir_generator.hpp"
#include "lexer/lexer.hpp"
#include "modules/module_loader.hpp"
#include "parser/parser.hpp"
#include "semantic/analyzer.hpp"

#include <cstdio>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

namespace fs = std::filesystem;

namespace {

struct TestReport {
    std::string name;
    bool passed = false;
    std::string details;
};

struct RunOutcome {
    bool compiled = false;
    bool executed = false;
    std::string output;
    std::vector<bos::Diagnostic> diagnostics;
};

RunOutcome compileAndRun(const std::string& source,
                         const std::string& stdinData = "",
                         const std::string& sandboxDir = "") {
    RunOutcome res;
    bos::DiagnosticEngine diag;

    bos::Lexer lexer(source, "test.bos", diag);
    auto tokens = lexer.tokenize();

    bos::Parser parser(tokens, "test.bos", diag);
    auto program = parser.parseProgram();

    bos::SemanticAnalyzer analyzer(diag);
    if (!diag.hasErrors()) {
        analyzer.analyze(program);
    }

    if (diag.hasErrors()) {
        res.compiled = false;
        res.diagnostics = diag.diagnostics();
        return res;
    }

    bos::IRGenerator irGen(analyzer.symbols(), diag);
    auto mod = irGen.generate(program);
    if (diag.hasErrors()) {
        res.compiled = false;
        res.diagnostics = diag.diagnostics();
        return res;
    }
    res.compiled = true;

    std::istringstream in(stdinData);
    std::ostringstream out;
    bos::VMOptions opts;
    opts.input = &in;
    opts.output = &out;
    opts.sandboxDir = sandboxDir;

    bos::VirtualMachine vm(opts);
    auto vmRes = vm.execute(mod, diag);
    res.executed = vmRes.ok;
    res.output = out.str();
    res.diagnostics = diag.diagnostics();
    return res;
}

std::string jsonEscape(const std::string& s) {
    std::string out;
    for (unsigned char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else if (c == '\r') out += "\\r";
        else if (c == '\t') out += "\\t";
        else out.push_back(static_cast<char>(c));
    }
    return out;
}

} // namespace

int main(int argc, char** argv) {
    bool jsonMode = (argc > 1 && std::string(argv[1]) == "--json");
    std::vector<TestReport> reports;

    auto runTest = [&](const std::string& name, auto fn) {
        TestReport r;
        r.name = name;
        try {
            std::string err = fn();
            r.passed = err.empty();
            r.details = err;
        } catch (const std::exception& ex) {
            r.passed = false;
            r.details = std::string("Neočekivana iznimka: ") + ex.what();
        }
        reports.push_back(std::move(r));
    };

    // 0. Mandatory specification program
    runTest("00. Obavezni testni program (Dobro dosao u BOS)", []() -> std::string {
        const std::string src = R"BOS(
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
)BOS";
        auto res = compileAndRun(src);
        std::string expected =
            "Dobro dosao u BOS!\n"
            "Ime: Ajdin\n"
            "Godine: 23\n"
            "Punoljetan\n"
            "Rezultat: 70\n";
        if (!res.compiled || !res.executed) return "Program nije uspio: " + (res.diagnostics.empty() ? "" : res.diagnostics[0].message);
        if (res.output != expected) return "Pogrešan izlaz:\nDobijeno:\n" + res.output + "\nOčekivano:\n" + expected;
        return "";
    });

    // 1. Lexer unit test (UTF-8 Bosnian characters & comments)
    runTest("01. Lekser: UTF-8 ključne riječi, čćžšđ identifikatori i komentari", []() -> std::string {
        bos::DiagnosticEngine diag;
        const std::string src = R"BOS(
// Jednolinijski komentar sa čćžšđ
/* Višelinijski
   komentar */
neka čovjek_štit kao tekst = "Čestitamo, đak živi!"
neka logika kao logički = tačno
)BOS";
        bos::Lexer lex(src, "lex.bos", diag);
        auto toks = lex.tokenize();
        if (diag.hasErrors()) return diag.formatAll();
        bool foundIdent = false, foundBool = false, foundStr = false;
        for (const auto& t : toks) {
            if (t.type == bos::TokenType::Identifier && t.lexeme == "čovjek_štit") foundIdent = true;
            if (t.type == bos::TokenType::KwTacno) foundBool = true;
            if (t.type == bos::TokenType::StringLiteral && t.lexeme == "Čestitamo, đak živi!") foundStr = true;
        }
        if (!foundIdent || !foundBool || !foundStr) return "Nedostaju očekivani UTF-8 tokeni.";
        return "";
    });

    // 2. Variables and constants
    runTest("02. Promjenljive, inferencija tipova i konstante", []() -> std::string {
        const std::string src = R"BOS(
stalno PI kao decimalni = 3.14159
neka rezultat = 100
neka naziv = "BOS"
rezultat += 25
ispisi naziv + " " + rezultat + " " + PI
)BOS";
        auto res = compileAndRun(src);
        if (!res.executed) return res.diagnostics.empty() ? "Greška" : res.diagnostics[0].message;
        if (res.output != "BOS 125 3.14159\n") return "Neočekivan izlaz: " + res.output;

        // Mutating constant must fail semantic analysis
        const std::string bad = "stalno X kao cijeli = 5\nX = 10\n";
        auto badRes = compileAndRun(bad);
        if (badRes.compiled) return "Izmjena konstante je morala biti odbijena!";
        return "";
    });

    // 3. All primitive types
    runTest("03. Svi primitivni tipovi (cijeli, decimalni, tekst, znak, logički)", []() -> std::string {
        const std::string src = R"BOS(
neka a kao cijeli = -42
neka b kao decimalni = 1.75
neka c kao tekst = "Sarajevo"
neka d kao znak = 'Č'
neka e kao logički = netačno
ispisi a
ispisi b
ispisi c
ispisi d
ispisi e
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "-42\n1.75\nSarajevo\nČ\nnetačno\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 4. Arithmetic operators & precedence
    runTest("04. Aritmetički operatori i prioritet operacija", []() -> std::string {
        const std::string src = R"BOS(
ispisi 2 + 3 * 4
ispisi (2 + 3) * 4
ispisi 17 % 5
ispisi -10 + 25 / 5
ispisi 5.0 / 2
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "14\n20\n2\n-5\n2.5\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 5. Boolean expressions & short-circuit
    runTest("05. Logički izrazi (i, ili, ne) i kratki spoj", []() -> std::string {
        const std::string src = R"BOS(
neka a = tačno
neka b = netačno
ispisi a i b
ispisi a ili b
ispisi ne b
ispisi (10 > 5) i (3 <= 3) i (4 != 5)
// Kratki spoj ne smije izazvati dijeljenje sa nulom:
neka x = 0
ako (x != 0) i (10 / x > 1) onda
    ispisi "LOSE"
inače
    ispisi "KRATKI_SPOJ_OK"
kraj
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "netačno\ntačno\ntačno\ntačno\nKRATKI_SPOJ_OK\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 6. Nested conditions
    runTest("06. Ugniježđeni uslovi (ako / inače ako / inače)", []() -> std::string {
        const std::string src = R"BOS(
funkcija ocijeni(bodovi kao cijeli) vraća tekst
    ako bodovi >= 90 onda
        vrati "Odličan"
    inače ako bodovi >= 75 onda
        ako bodovi >= 85 onda
            vrati "Vrlo dobar+"
        inače
            vrati "Vrlo dobar"
        kraj
    inače
        vrati "Dovoljan"
    kraj
kraj
ispisi ocijeni(95)
ispisi ocijeni(87)
ispisi ocijeni(78)
ispisi ocijeni(50)
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "Odličan\nVrlo dobar+\nVrlo dobar\nDovoljan\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 7. All loop types + prekini / nastavi
    runTest("07. Sve vrste petlji (ponavljaj, za svaki, dok) + prekini/nastavi", []() -> std::string {
        const std::string src = R"BOS(
neka zbir = 0
ponavljaj i od 1 do 10
    ako i == 5 onda
        nastavi
    kraj
    ako i == 9 onda
        prekini
    kraj
    zbir += i
kraj
ispisi zbir

neka brojevi kao niz<cijeli> = [2, 4, 6]
neka proizvod = 1
za svaki broj u brojevi
    proizvod *= broj
kraj
ispisi proizvod

neka k = 0
dok k < 5 radi
    k = k + 1
kraj
ispisi k
)BOS";
        auto res = compileAndRun(src);
        // 1+2+3+4+6+7+8 = 31; 2*4*6 = 48; k = 5
        std::string exp = "31\n48\n5\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 8. Functions & local scope
    runTest("08. Funkcije, parametri, povratne vrijednosti i opseg", []() -> std::string {
        const std::string src = R"BOS(
funkcija saberi(a kao cijeli, b kao cijeli) vraća cijeli
    vrati a + b
kraj

funkcija pozdrav(ime kao tekst) vraća prazno
    ispisi "Zdravo " + ime
kraj

ispisi saberi(15, 27)
pozdrav("Bosna")
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "42\nZdravo Bosna\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 9. Recursion
    runTest("09. Rekurzija (faktorijel i Fibonacci)", []() -> std::string {
        const std::string src = R"BOS(
funkcija faktorijel(n kao cijeli) vraća cijeli
    ako n <= 1 onda
        vrati 1
    kraj
    vrati n * faktorijel(n - 1)
kraj

funkcija fib(n kao cijeli) vraća cijeli
    ako n <= 1 onda
        vrati n
    kraj
    vrati fib(n - 1) + fib(n - 2)
kraj

ispisi faktorijel(6)
ispisi fib(10)
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "720\n55\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 10. Collections: niz, lista, rjecnik
    runTest("10. Kolekcije (niz, lista, rjecnik, dodaj, ukloni, velicina)", []() -> std::string {
        const std::string src = R"BOS(
neka brojevi kao niz<cijeli> = [10, 20, 30]
neka imena kao lista<tekst> = ["Ajdin", "Amar"]
imena.dodaj("Haris")
imena.ukloni(0)
ispisi brojevi[1]
ispisi imena.velicina()
ispisi imena[0] + "," + imena[1]

neka ocjene kao rjecnik<tekst, cijeli> = {"Ajdin": 10, "Amar": 9}
ocjene["Haris"] = 8
ispisi ocjene["Ajdin"] + ocjene["Haris"]
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "20\n2\nAmar,Haris\n18\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 11. Structures (zapis)
    runTest("11. Strukture (zapis Student)", []() -> std::string {
        const std::string src = R"BOS(
zapis Student
    ime kao tekst
    godine kao cijeli
    prosjek kao decimalni
kraj

neka s kao Student = Student("Ajdin", 23, 9.4)
ispisi s.ime + " (" + s.godine + ") - " + s.prosjek
s.prosjek = 9.8
ispisi s.prosjek
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "Ajdin (23) - 9.4\n9.8\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 12. Classes + privatno encapsulation check
    runTest("12. Klase, metode, konstruktor i kontrola pristupa (javno/privatno)", []() -> std::string {
        const std::string src = R"BOS(
klasa Automobil
    javno:
        marka kao tekst
        godina kao cijeli

        konstruktor(m kao tekst, g kao cijeli)
            marka = m
            godina = g
            brzina = 0
        kraj

        funkcija ubrzaj(iznos kao cijeli) vraća prazno
            brzina += iznos
        kraj

        funkcija predstavi() vraća prazno
            ispisi marka + " (" + godina + ") brzina=" + brzina
        kraj

    privatno:
        brzina kao cijeli
kraj

neka a = Automobil("Golf", 2022)
a.ubrzaj(60)
a.predstavi()
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "Golf (2022) brzina=60\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;

        // Accessing private field from outside must fail semantic check!
        const std::string badPriv = src + "\nispisi a.brzina\n";
        auto badRes = compileAndRun(badPriv);
        if (badRes.compiled) return "Pristup privatnom polju 'brzina' je morao biti odbijen!";
        return "";
    });

    // 13. Inheritance
    runTest("13. Nasljeđivanje klasa (nasljeduje) i preglasavanje metoda", []() -> std::string {
        const std::string src = R"BOS(
klasa Vozilo
    javno:
        marka kao tekst
        funkcija opis() vraća tekst
            vrati "Vozilo: " + marka
        kraj
kraj

klasa Automobil nasljeduje Vozilo
    javno:
        vrata kao cijeli
        funkcija opis() vraća tekst
            vrati "Automobil: " + marka + ", vrata=" + vrata
        kraj
kraj

neka auto kao Automobil = Automobil()
auto.marka = "Škoda"
auto.vrata = 5
ispisi auto.opis()
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "Automobil: Škoda, vrata=5\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 14. Input & Output (ucitaj + ispisi)
    runTest("14. Ulaz i izlaz (ucitaj + ispisi)", []() -> std::string {
        const std::string src = R"BOS(
neka ime kao tekst
neka godine kao cijeli
ucitaj ime
ucitaj godine
ispisi "Korisnik: " + ime + ", dob: " + (godine + 1)
)BOS";
        auto res = compileAndRun(src, "Amina\n24\n");
        std::string exp = "Korisnik: Amina, dob: 25\n";
        if (!res.executed || res.output != exp) return "Pogrešan izlaz: " + res.output;
        return "";
    });

    // 15. Invalid syntax detection
    runTest("15. Detekcija neispravne sintakse", []() -> std::string {
        const std::string src = R"BOS(
ako 5 > 3
    ispisi "Nedostaje onda"
kraj
)BOS";
        auto res = compileAndRun(src);
        if (res.compiled || res.diagnostics.empty()) return "Sintaksna greška nije otkrivena!";
        return "";
    });

    // 16. Static type errors
    runTest("16. Detekcija grešaka tipova", []() -> std::string {
        const std::string src = R"BOS(
neka broj kao cijeli = "nije broj"
)BOS";
        auto res = compileAndRun(src);
        if (res.compiled || res.diagnostics.empty()) return "Greška tipa nije otkrivena!";
        return "";
    });

    // 17. Undefined variables
    runTest("17. Detekcija nedefinisanih promjenljivih", []() -> std::string {
        const std::string src = R"BOS(
ispisi nepostojecaPromjenljiva + 5
)BOS";
        auto res = compileAndRun(src);
        if (res.compiled || res.diagnostics.empty()) return "Nedefinisana promjenljiva nije otkrivena!";
        return "";
    });

    // 18. Division by zero + pokusaj/uhvati
    runTest("18. Dijeljenje sa nulom i hvatanje greške (pokusaj/uhvati)", []() -> std::string {
        const std::string src = R"BOS(
pokusaj
    neka rezultat = 10 / 0
    ispisi rezultat
uhvati greska
    ispisi "Uhvaćeno: " + greska.poruka
kraj
)BOS";
        auto res = compileAndRun(src);
        if (!res.executed) return "Greška nije uhvaćena!";
        if (res.output.find("Dijeljenje sa nulom") == std::string::npos) {
            return "Neočekivana poruka greške: " + res.output;
        }
        // Uncaught division by zero must report runtime error cleanly
        auto uncaught = compileAndRun("neka x = 10 / 0\n");
        if (uncaught.executed) return "Neuhvaćeno dijeljenje sa nulom moralo je zaustaviti VM!";
        return "";
    });

    // 19. UTF-8 identifiers & Standard library (matematika, tekst, kolekcije, datoteke)
    runTest("19. Standardna biblioteka (matematika, tekst, kolekcije, datoteke) i UTF-8", []() -> std::string {
        fs::path tmpDir = fs::temp_directory_path() / "bos_test_sandbox";
        fs::create_directories(tmpDir);

        const std::string src = R"BOS(
koristi matematika
koristi tekst
koristi kolekcije
koristi datoteke

neka ključnaRiječ = "čćžšđ"
ispisi matematika.korijen(144)
ispisi matematika.apsolutno(-19)
ispisi matematika.stepen(2, 8)
ispisi matematika.minimum(7, 3)
ispisi matematika.maksimum(7, 3)

ispisi tekst.duzina(ključnaRiječ)
ispisi tekst.veliko(ključnaRiječ)
ispisi tekst.malo("ČĆŽŠĐ")
ispisi tekst.sadrzi("Bosanski jezik", "jezik")

neka k = kolekcije.lista()
kolekcije.dodaj(k, "prvi")
kolekcije.dodaj(k, "drugi")
ispisi kolekcije.velicina(k)

neka f = datoteke.otvori("poruka.txt", "w")
datoteke.zapisi(f, "Pozdrav iz BOS-a! čćžšđ")
datoteke.zatvori(f)

neka fr = datoteke.otvori("poruka.txt", "r")
ispisi datoteke.procitaj(fr)
datoteke.zatvori(fr)
)BOS";
        auto res = compileAndRun(src, "", tmpDir.string());
        fs::remove_all(tmpDir);

        std::string exp =
            "12\n19\n256\n3\n7\n"
            "5\nČĆŽŠĐ\nčćžšđ\ntačno\n"
            "2\n"
            "Pozdrav iz BOS-a! čćžšđ\n";
        if (!res.executed || res.output != exp) {
            return "Pogrešan izlaz:\nDobijeno:\n" + res.output + "\nOčekivano:\n" + exp;
        }
        return "";
    });

    // 20. Binary .bosb compilation & reload execution roundtrip
    runTest("20. Binarni bajtkod (.bosb) zapis i ponovno izvršavanje na VM-u", []() -> std::string {
        const std::string src = R"BOS(
funkcija kvadrat(x kao cijeli) vraća cijeli
    vrati x * x
kraj
ispisi kvadrat(12)
)BOS";
        bos::DiagnosticEngine diag;
        bos::Lexer lex(src, "roundtrip.bos", diag);
        auto toks = lex.tokenize();
        bos::Parser parser(toks, "roundtrip.bos", diag);
        auto prog = parser.parseProgram();
        bos::SemanticAnalyzer sem(diag);
        sem.analyze(prog);
        if (diag.hasErrors()) return diag.formatAll();

        bos::IRGenerator gen(sem.symbols(), diag);
        auto mod = gen.generate(prog);

        std::string tmpPath = (fs::temp_directory_path() / "bos_roundtrip_test.bosb").string();
        std::string ioErr;
        if (!bos::BytecodeFormat::writeToFile(mod, tmpPath, ioErr)) return ioErr;

        bos::BytecodeModule loaded;
        if (!bos::BytecodeFormat::readFromFile(tmpPath, loaded, ioErr)) {
            std::remove(tmpPath.c_str());
            return ioErr;
        }
        std::remove(tmpPath.c_str());

        std::ostringstream out;
        bos::VMOptions opts;
        opts.output = &out;
        bos::VirtualMachine vm(opts);
        auto vmRes = vm.execute(loaded, diag);
        if (!vmRes.ok || out.str() != "144\n") {
            return "Pogrešan izlaz nakon učitavanja .bosb: " + out.str();
        }
        return "";
    });

    // 21. v0.2 syntax: braces {}, fn alias, prefix/postfix ++ and --
    runTest("21. Sintaksa v0.2: vitičaste zagrade {}, fn sinonim, ++ i -- operatori", []() -> std::string {
        const std::string src = R"BOS(
zapis Brojac
    vrijednost kao cijeli
kraj

fn saberiDva(a kao cijeli, b kao cijeli) vraća cijeli {
    vrati a + b
}

fn pozdravi(ime kao tekst) {
    ispisi "Zdravo " + ime
}

neka x = 5
neka p1 = ++x
neka p2 = x++
ispisi p1
ispisi p2
ispisi x

neka b = Brojac(10)
b.vrijednost++
--b.vrijednost
ispisi b.vrijednost

neka nizB kao niz<cijeli> = [1, 2, 3]
nizB[1] += 3
nizB[1]++
ispisi nizB[1]

neka suma = 0
ako saberiDva(2, 3) == 5 {
    ponavljaj i od 1 do 4 {
        suma += i
    }
} inače {
    suma = -1
}

dok x > 6 {
    x--
}

pozdravi("BOS")
ispisi suma
ispisi x
)BOS";
        auto res = compileAndRun(src);
        std::string exp = "6\n6\n7\n10\n6\nZdravo BOS\n10\n6\n";
        if (!res.compiled || !res.executed) {
            return "Program nije uspio: " + (res.diagnostics.empty() ? "" : res.diagnostics[0].message);
        }
        if (res.output != exp) {
            return "Pogrešan izlaz:\nDobijeno:\n" + res.output + "\nOčekivano:\n" + exp;
        }
        return "";
    });

    // 22. Numeric type boundaries & overflow detection
    runTest("22. Granice numeričkih tipova (MAX_CIJELI, MIN_CIJELI, decimalni, dugi_decimalni)", []() -> std::string {
        const std::string src = R"BOS(
koristi matematika
ispisi MAX_CIJELI
ispisi MIN_CIJELI
ispisi matematika.MAX_CIJELI == MAX_CIJELI
ispisi MAX_DECIMALNI > 1.0e300
ispisi MIN_DECIMALNI == -MAX_DECIMALNI
ispisi EPSILON_DECIMALNI > 0.0
ispisi MAX_DUGI_DECIMALNI >= dugi_decimalni(MAX_DECIMALNI)
ispisi EPSILON_DUGI_DECIMALNI <= dugi_decimalni(EPSILON_DECIMALNI)
)BOS";
        auto res = compileAndRun(src);
        std::string exp =
            "9223372036854775807\n"
            "-9223372036854775808\n"
            "tačno\n"
            "tačno\n"
            "tačno\n"
            "tačno\n"
            "tačno\n"
            "tačno\n";
        if (!res.compiled || !res.executed) {
            return "Program nije uspio: " + (res.diagnostics.empty() ? "" : res.diagnostics[0].message);
        }
        if (res.output != exp) {
            return "Pogrešan izlaz:\nDobijeno:\n" + res.output + "\nOčekivano:\n" + exp;
        }

        // Literal exceeding signed 64-bit integer assigned to cijeli must fail compilation
        auto badOverflow = compileAndRun("neka prevelik kao cijeli = 99999999999999999999\n");
        if (badOverflow.compiled) {
            return "Prekoračenje opsega cijeli tipa moralo je biti odbijeno u fazi kompajliranja!";
        }
        return "";
    });

    // 23. Arbitrary-precision BigInt (veliki_cijeli), long double (dugi_decimalni), and casts
    runTest("23. Tipovi velike preciznosti (veliki_cijeli, dugi_decimalni) i konverzije", []() -> std::string {
        const std::string src = R"BOS(
fn velikiFaktorijel(n kao cijeli) vraća veliki_cijeli {
    neka rez kao veliki_cijeli = 1
    ponavljaj i od 2 do n {
        rez = rez * veliki_cijeli(i)
    }
    vrati rez
}

neka f30 = velikiFaktorijel(30)
ispisi f30

neka a kao veliki_cijeli = 999999999999999999999999999999
neka b kao veliki_cijeli = 1
ispisi a + b
ispisi (a + b) % veliki_cijeli(10)

neka dd kao dugi_decimalni = 1.0
neka epsTest = dd + EPSILON_DUGI_DECIMALNI
ispisi epsTest > dd
ispisi tekst(cijeli(42.9))
ispisi decimalni("3.25") + 0.75
)BOS";
        auto res = compileAndRun(src);
        std::string exp =
            "265252859812191058636308480000000\n"
            "1000000000000000000000000000000\n"
            "0\n"
            "tačno\n"
            "42\n"
            "4\n";
        if (!res.compiled || !res.executed) {
            return "Program nije uspio: " + (res.diagnostics.empty() ? "" : res.diagnostics[0].message);
        }
        if (res.output != exp) {
            return "Pogrešan izlaz:\nDobijeno:\n" + res.output + "\nOčekivano:\n" + exp;
        }
        return "";
    });

    // 24. Source-level VM Debugger: breakpoints, StepOver, snapshot inspection, and Stop
    runTest("24. VM Debugger: breakpointi, StepOver, pregled promjenljivih i Stop", []() -> std::string {
        const std::string src =
            "fn pomocna(k kao cijeli) vraća cijeli {\n" // 1
            "    neka uvecano = k + 10\n"             // 2
            "    vrati uvecano\n"                      // 3
            "}\n"                                      // 4
            "neka x = 5\n"                             // 5
            "neka y = pomocna(x)\n"                    // 6
            "neka z = y + 1\n"                         // 7
            "ispisi z\n";                              // 8

        bos::DiagnosticEngine diag;
        bos::Lexer lex(src, "dbg.bos", diag);
        auto toks = lex.tokenize();
        bos::Parser parser(toks, "dbg.bos", diag);
        auto prog = parser.parseProgram();
        bos::SemanticAnalyzer sem(diag);
        sem.analyze(prog);
        if (diag.hasErrors()) return diag.formatAll();
        bos::IRGenerator gen(sem.symbols(), diag);
        auto mod = gen.generate(prog);
        if (diag.hasErrors()) return diag.formatAll();

        struct ScriptedDebugger : public bos::DebugController {
            std::vector<bos::DebugSnapshot> snapshots;
            std::vector<bos::DebugAction> actions;
            size_t idx = 0;
            bos::DebugAction onPause(const bos::DebugSnapshot& snapshot,
                                     std::unordered_set<int32_t>&) override {
                snapshots.push_back(snapshot);
                if (idx < actions.size()) {
                    return actions[idx++];
                }
                return bos::DebugAction::Continue;
            }
        };

        // Pass 1: Breakpoint at line 6, StepOver to line 7 (skips pomocna body), then Continue
        {
            ScriptedDebugger dbg;
            dbg.actions = {bos::DebugAction::StepOver, bos::DebugAction::Continue};
            std::ostringstream out;
            bos::VMOptions opts;
            opts.output = &out;
            opts.initialBreakpoints = {6};
            opts.debugger = &dbg;
            bos::VirtualMachine vm(opts);
            auto vmRes = vm.execute(mod, diag);
            if (!vmRes.ok) return "Debugger Pass 1 nije uspio: " + vmRes.runtimeError;
            if (dbg.snapshots.size() != 2) {
                return "Očekivane 2 pauze u Pass 1, dobijeno: " + std::to_string(dbg.snapshots.size());
            }
            if (dbg.snapshots[0].line != 6 || dbg.snapshots[1].line != 7) {
                return "StepOver nije preskočio na liniju 7 (linije: " +
                       std::to_string(dbg.snapshots[0].line) + ", " +
                       std::to_string(dbg.snapshots[1].line) + ")";
            }
            bool foundY = false;
            for (const auto& g : dbg.snapshots[1].globals) {
                if (g.name == "y" && g.value == "15") foundY = true;
            }
            if (!foundY) return "Debugger globals snapshot na liniji 7 ne sadrži y = 15.";
            if (out.str() != "16\n") return "Neočekivan izlaz nakon Continue: " + out.str();
        }

        // Pass 2: Breakpoint inside helper function at line 2 -> inspect callStack & locals, then Stop
        {
            ScriptedDebugger dbg;
            dbg.actions = {bos::DebugAction::Stop};
            std::ostringstream out;
            bos::VMOptions opts;
            opts.output = &out;
            opts.initialBreakpoints = {2};
            opts.debugger = &dbg;
            bos::VirtualMachine vm(opts);
            auto vmRes = vm.execute(mod, diag);
            if (!vmRes.ok) return "Debugger Pass 2 nije uspio: " + vmRes.runtimeError;
            if (dbg.snapshots.size() != 1 || dbg.snapshots[0].line != 2) {
                return "Očekivana pauza na liniji 2 unutar pomocna().";
            }
            if (dbg.snapshots[0].callStack.size() != 2 ||
                dbg.snapshots[0].callStack[0].functionName != "pomocna") {
                return "CallStack u pomocna() nije ispravan.";
            }
            bool foundParamK = false;
            for (const auto& l : dbg.snapshots[0].locals) {
                if (!l.name.empty() && l.name[0] == '$') {
                    return "Privremena interna promjenljiva procurila u locals: " + l.name;
                }
                if (l.name == "k" && l.value == "5") foundParamK = true;
            }
            if (!foundParamK) return "Lokalni parametar k = 5 nije pronađen u snapshotu.";
            if (!out.str().empty()) return "DebugAction::Stop je trebao zaustaviti program prije ispisa.";
        }

        return "";
    });

    // 25. Parser constant folding & optimized math functions (koristi se, pow, sqrt, abs, min, max)
    runTest("25. Optimizacija u parseru (constant folding) i brze funkcije pow/sqrt", []() -> std::string {
        const std::string constSrc = R"BOS(
koristi se matematika
neka hipotenuza = sqrt(pow(3, 2) + pow(4, 2))
neka stepenMat = matematika.stepen(2, 10)
neka apsolut = abs(-42)
neka najmanji = min(7, 3)
neka najveci = max(7, 3)
ispisi hipotenuza
ispisi stepenMat
ispisi apsolut
ispisi najmanji
ispisi najveci
)BOS";
        bos::DiagnosticEngine diag;
        bos::Lexer lex(constSrc, "opt_const.bos", diag);
        auto toks = lex.tokenize();
        bos::Parser parser(toks, "opt_const.bos", diag);
        auto prog = parser.parseProgram();
        bos::SemanticAnalyzer sem(diag);
        sem.analyze(prog);
        if (diag.hasErrors()) return diag.formatAll();

        bos::IRGenerator gen(sem.symbols(), diag);
        auto mod = gen.generate(prog);
        std::string irText = mod.disassemble();
        if (irText.find("CALL_MODULE") != std::string::npos ||
            irText.find("MATH_SQRT") != std::string::npos ||
            irText.find("MATH_POW") != std::string::npos) {
            return "Konstantni pozivi pow/sqrt trebali su biti optimizovani u parseru (foldirani):\n" + irText;
        }

        std::ostringstream out;
        bos::VMOptions opts;
        opts.output = &out;
        bos::VirtualMachine vm(opts);
        auto vmRes = vm.execute(mod, diag);
        if (!vmRes.ok || out.str() != "5\n1024\n42\n3\n7\n") {
            return "Pogrešan izlaz konstantne optimizacije: " + out.str();
        }

        // Dynamic runtime math calls must emit fast MATH_SQRT / MATH_POW / MATH_ABS opcodes
        const std::string dynSrc = R"BOS(
neka x = 81
neka y = 3
neka z = -19
neka k = sqrt(x)
neka p = pow(y, 4)
neka a = abs(z)
ispisi k
ispisi p
ispisi a
)BOS";
        bos::DiagnosticEngine dynDiag;
        bos::Lexer dynLex(dynSrc, "opt_dyn.bos", dynDiag);
        auto dynToks = dynLex.tokenize();
        bos::Parser dynParser(dynToks, "opt_dyn.bos", dynDiag);
        auto dynProg = dynParser.parseProgram();
        bos::SemanticAnalyzer dynSem(dynDiag);
        dynSem.analyze(dynProg);
        if (dynDiag.hasErrors()) return dynDiag.formatAll();
        bos::IRGenerator dynGen(dynSem.symbols(), dynDiag);
        auto dynMod = dynGen.generate(dynProg);
        std::string dynIr = dynMod.disassemble();
        if (dynIr.find("MATH_SQRT") == std::string::npos ||
            dynIr.find("MATH_POW") == std::string::npos ||
            dynIr.find("MATH_ABS") == std::string::npos) {
            return "Dinamički pozivi sqrt/pow/abs trebali su generisati brze opkodove:\n" + dynIr;
        }
        std::ostringstream dynOut;
        bos::VMOptions dynOpts;
        dynOpts.output = &dynOut;
        bos::VirtualMachine dynVm(dynOpts);
        auto dynVmRes = dynVm.execute(dynMod, dynDiag);
        if (!dynVmRes.ok || dynOut.str() != "9\n81\n19\n") {
            return "Pogrešan izlaz dinamičkih math opkodova: " + dynOut.str();
        }

        // User-defined function with same name must never be folded away by parser
        const std::string shadowSrc = R"BOS(
fn pow(a kao cijeli, b kao cijeli) vraća cijeli {
    vrati a * 100 + b
}
ispisi pow(2, 5)
)BOS";
        auto shadowRes = compileAndRun(shadowSrc);
        if (!shadowRes.executed || shadowRes.output != "205\n") {
            return "Korisnička funkcija pow() ne smije biti nadjačana optimizatorom.";
        }
        return "";
    });

    // 26. User .bos modules (`koristi moj_fajl`), dedup, cycle detection, missing module, standalone .bosb
    runTest("26. Korisnički .bos moduli (uvoz, dedup, ciklus i samostalni .bosb)", []() -> std::string {
        auto tmpDir = fs::temp_directory_path() / "bos_module_test_v02";
        fs::remove_all(tmpDir);
        fs::create_directories(tmpDir);

        auto writeFile = [&](const std::string& name, const std::string& content) {
            std::ofstream out(tmpDir / name, std::ios::binary);
            out << content;
        };

        auto runFromFile = [&](const std::string& mainName,
                               const std::string& bosbOut = "") -> std::tuple<bool, std::string, std::string> {
            std::string entry = (tmpDir / mainName).string();
            std::ifstream in(entry, std::ios::binary);
            std::ostringstream ss;
            ss << in.rdbuf();
            bos::DiagnosticEngine diag;
            bos::Lexer lex(ss.str(), entry, diag);
            auto toks = lex.tokenize();
            bos::Parser parser(toks, entry, diag);
            auto prog = parser.parseProgram();
            bos::ModuleLoader::resolve(prog, entry, {}, diag);
            if (!diag.hasErrors()) {
                bos::SemanticAnalyzer sem(diag);
                sem.analyze(prog);
                if (!diag.hasErrors()) {
                    bos::IRGenerator gen(sem.symbols(), diag);
                    auto mod = gen.generate(prog);
                    if (!bosbOut.empty()) {
                        std::string werr;
                        if (!bos::BytecodeFormat::writeToFile(mod, bosbOut, werr)) {
                            return {false, "", werr};
                        }
                    }
                    std::ostringstream out;
                    bos::VMOptions opts;
                    opts.output = &out;
                    bos::VirtualMachine vm(opts);
                    auto vmRes = vm.execute(mod, diag);
                    if (!vmRes.ok) return {false, out.str(), diag.formatAll()};
                    return {true, out.str(), ""};
                }
            }
            return {false, "", diag.formatAll()};
        };

        // 26a. Valid import + `koristi se` + duplicate import + shared built-in module
        writeFile("pomocni.bos", R"BOS(
koristi matematika
stalno FAKTOR kao cijeli = 3
zapis Par {
    a kao cijeli
    b kao cijeli
}
fn pomnozi(x kao cijeli) vraća cijeli {
    vrati x * FAKTOR + cijeli(sqrt(16))
}
)BOS");

        writeFile("glavni.bos", R"BOS(
koristi matematika
koristi pomocni
koristi se pomocni
neka p = Par(2, 5)
ispisi pomnozi(p.a + p.b)
)BOS");

        std::string bosbPath = (tmpDir / "glavni.bosb").string();
        auto [ok1, out1, err1] = runFromFile("glavni.bos", bosbPath);
        if (!ok1 || out1 != "25\n") {
            fs::remove_all(tmpDir);
            return "Ispravan uvoz modula nije uspio: out='" + out1 + "' err='" + err1 + "'";
        }

        // 26b. Delete source files and verify standalone .bosb still executes
        fs::remove(tmpDir / "pomocni.bos");
        fs::remove(tmpDir / "glavni.bos");
        bos::BytecodeModule loadedMod;
        std::string rerr;
        if (!bos::BytecodeFormat::readFromFile(bosbPath, loadedMod, rerr)) {
            fs::remove_all(tmpDir);
            return "Učitavanje samostalnog .bosb fajla nije uspjelo: " + rerr;
        }
        bos::DiagnosticEngine bdiag;
        std::ostringstream bout;
        bos::VMOptions bopts;
        bopts.output = &bout;
        bos::VirtualMachine bvm(bopts);
        auto bres = bvm.execute(loadedMod, bdiag);
        if (!bres.ok || bout.str() != "25\n") {
            fs::remove_all(tmpDir);
            return "Samostalni .bosb nakon brisanja modula dao pogrešan izlaz: " + bout.str();
        }

        // 26c. Circular import detection (a.bos <-> b.bos)
        writeFile("a.bos", "koristi b\nispisi 1\n");
        writeFile("b.bos", "koristi a\nispisi 2\n");
        auto [okCycle, outCycle, errCycle] = runFromFile("a.bos");
        if (okCycle || errCycle.find("M002") == std::string::npos) {
            fs::remove_all(tmpDir);
            return "Kružni uvoz nije detektovan kodom M002: " + errCycle;
        }

        // 26d. Missing module diagnostic
        writeFile("fali.bos", "koristi nepostojeci_modul\n");
        auto [okMiss, outMiss, errMiss] = runFromFile("fali.bos");
        if (okMiss || errMiss.find("S041") == std::string::npos) {
            fs::remove_all(tmpDir);
            return "Nedostajući modul nije prijavljen kodom S041: " + errMiss;
        }

        fs::remove_all(tmpDir);
        return "";
    });

    int passedCount = 0;
    for (const auto& r : reports) {
        if (r.passed) passedCount++;
    }

    if (jsonMode) {
        std::cout << "{\n  \"passed\": " << passedCount
                  << ",\n  \"total\": " << reports.size()
                  << ",\n  \"tests\": [\n";
        for (size_t i = 0; i < reports.size(); ++i) {
            if (i > 0) std::cout << ",\n";
            std::cout << "    {\"name\": \"" << jsonEscape(reports[i].name)
                      << "\", \"passed\": " << (reports[i].passed ? "true" : "false")
                      << ", \"details\": \"" << jsonEscape(reports[i].details) << "\"}";
        }
        std::cout << "\n  ]\n}\n";
    } else {
        std::cout << "=== BOS v0.2 Automatski Testovi ===\n\n";
        for (const auto& r : reports) {
            std::cout << (r.passed ? "[PROŠAO] " : "[PAO]    ") << r.name << "\n";
            if (!r.passed && !r.details.empty()) {
                std::cout << "         -> " << r.details << "\n";
            }
        }
        std::cout << "\nUkupno: " << passedCount << " / " << reports.size() << " testova prošlo.\n";
    }

    return (passedCount == static_cast<int>(reports.size())) ? 0 : 1;
}

