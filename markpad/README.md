<p align="center"><img src="assets/icon.png" alt="Ikona Markpad" width="128"></p>

# Markpad

Lokalny edytor Markdown dla macOS w stylu Typory, z drzewkiem folderów po lewej.
Plik na dysku jest dokumentem: otwarcie i zapis niczego nie przeformatowują.

## Budowanie i uruchomienie

Wymaga: macOS 15+ (Apple Silicon), Command Line Tools (`swiftc`), Node i npm.

    ./build_macos.sh
    open build/Markpad.app

`build_macos.sh` tworzy podpisany program i instalator `build/Markpad-<wersja>.pkg`, który wkłada go do Aplikacji. Podpis to certyfikat Developer ID z pęku kluczy. Do pracy na co dzień jest `./build_macos_dev.sh`: sam program, bez certyfikatu i instalatora. `NOTARY_PROFILE=<profil notarytool> ./build_macos.sh` dodatkowo wysyła instalator do sprawdzenia przez Apple; potrzebne tylko wtedy, gdy ma trafić na inny Mac.

Przy pierwszym uruchomieniu skrypt pobiera paczki (`npm ci`). Podpisywanie wymaga internetu (znacznik czasu Apple).

Testy (niczego nie pokazują na ekranie):

    ./test.sh              # wszystkie zestawy po kolei, na kopiach plików z testdata/
    ./test.sh --corpus     # dodatkowo sprawdza pliki .md z ~/Projects (tylko odczyt)

Skrypt nie przebudowuje istniejącej aplikacji (może być właśnie otwarta) — po zmianach w źródłach najpierw `./build_macos.sh`. Logi i zrzuty ekranu trafiają do katalogu, którego ścieżkę wypisuje na końcu.

Naraz działa tylko jeden test. Kończy się sam, gdy trwa za długo, gdy razem ze swoimi procesami zajmie ponad 2 GB, gdy Macowi brakuje pamięci (wtedy skrypt czeka i zaczyna zestaw od nowa) albo gdy system zacznie otwierać dla niego okno zapisu (`app/TestGuard.swift`).

## Okno

Dwuklik na górnej belce (także na pustym miejscu paska z ikonami) rozszerza okno na cały ekran bez nowego pulpitu, drugi przywraca poprzedni rozmiar. Program pamięta rozmiar i położenie ostatnio używanego okna.

## Pasek nad tekstem

Po prawej, nad stroną: licznik, przełącznik języka PL | EN (działa od razu; systemowe okna otwierania i zapisu od następnego uruchomienia), konspekt (⌃⌘1; drugie kliknięcie wraca do plików), panel boczny (⇧⌘L), „Wygląd” i „+” (nowy dokument).

Licznik pokazuje słowa, a przy zaznaczeniu „12 z 384 słów”. Kliknięcie otwiera menu: słowa, znaki, znaki bez spacji, wiersze (niepuste) i czas czytania (382 słowa na minutę); wybrany wiersz zostaje na pasku. Liczony jest widoczny tekst bez znaczników Markdown (w plikach ponad 1 000 000 znaków — cały tekst). Licznik chowa się w wąskim oknie i po wyłączeniu w menu Widok.

## Motywy

GitHub, Gothic, Newsprint, Pixyll, Whitey (jasne) i Night (ciemny). Wybór dotyczy trybu (jasny/ciemny), w którym jest teraz macOS. To własny CSS inspirowany wyglądem motywów Typory; czcionki Merriweather, Lato i Vollkorn są na licencji OFL (@fontsource). Eksport nie zależy od motywu.

## Pisanie (WYSIWYG)

- Znaki bloków (`#`, `>`, punktory, płotki kodu) nie są pokazywane. Znaki w linii (`**`, `*`, `` ` ``, linki)
  widać tylko, gdy kursor jest w środku.
- Enter zaczyna nowy akapit, ⇧Enter łamie wiersz. Backspace na początku nagłówka, punktu lub cytatu
  zdejmuje jego znacznik.
- ` ``` ` lub `$$` i Enter domykają blok; `| a | b |` i Enter tworzy tabelę.
- Przy nagłówku 3–6 z kursorem na marginesie widać jego poziom, np. `h3`.
- Enter na pustym punkcie lub wierszu cytatu od razu wychodzi o poziom wyżej.
- ⌘/ pokazuje surowy tekst.

## Skróty

| Skrót | Działanie |
|---|---|
| ⌘N / ⌘T (lub „+”) / ⌘O | nowe okno / karta / otwórz |
| ⌘, | ustawienia |
| ⌘S, ⇧⌘S | zachowaj, zachowaj jako (autozapis działa sam) |
| ⌘P | drukuj |
| ⌘1–⌘6, ⌘0 | nagłówek 1–6, zwykły akapit |
| ⌘B, ⌘I, ⌘K | pogrubienie, kursywa, odnośnik |
| ⌃\`, ⌃⇧\`, ⌃⌘I | kod, przekreślenie, obraz |
| ⌥⌘T / C / B / Q | tabela, blok kodu, matematyka, cytat |
| ⌥⌘O / U / X / - | lista numerowana, punktowana, zadań, linia |
| ⌘F, ⇧⌘F | znajdź i zamień, szukaj w folderze |
| F8, F9 | tryb skupienia, tryb maszyny do pisania |
| ⌘/ | tryb źródłowy |
| ⇧⌘L, ⌃⌘3, ⌃⌘1 | panel boczny, Pliki, Konspekt |
| ⇧⌘. | pokaż ukryte pliki |
| ⌘=, ⌘-, ⇧⌘0 | powiększenie |
| ⌘+klik | otwórz odnośnik; w drzewku: nowa karta |

## Panel boczny i przeciąganie

- „Tylko .md” i „Ukryte” filtrują drzewko. Dwuklik na innym pliku pokazuje go w Finderze.
- „Szukaj” przeszukuje nazwy i treść plików `.md` w folderze zaznaczonym w drzewku (po Enter,
  bez względu na wielkość liter i polskie znaki, do 500 trafień). Pomija `.git`, `node_modules`,
  dowiązane foldery, pakiety i pliki powyżej 5 MB.
- Upuszczony plik `.md` się otwiera, folder rozwija w drzewku, obrazek wstawia się jako `![nazwa](ścieżka)`.

## Ustawienia

Menu Markpad > „Ustawienia…” (⌘,). Zmiany działają od razu we wszystkich oknach.

| Opcja | Domyślnie |
|---|---|
| Po uruchomieniu: nowy dokument / ostatni plik | nowy dokument |
| Motyw w trybie jasnym i ciemnym macOS (sześć motywów); menu „Motyw” i przycisk „Wygląd” zmieniają motyw bieżącego trybu | GitHub, GitHub |
| Rozmiar tekstu w edytorze (12–28 px, niezależnie od powiększenia; eksport bez zmian) | 16 px |
| Domykaj nawiasy i cudzysłowy | tak |
| Ścieżka wstawianych obrazów: pełna / względna do dokumentu (nowy dokument zawsze dostaje pełną) | pełna |
| Po eksporcie pokaż plik w Finderze | nie |

## Eksport

Plik > Eksportuj: PDF, HTML (ze stylami lub bez), PNG; Word, OpenDocument, RTF i ePub przez
[pandoc](https://pandoc.org) (`brew install pandoc`).

## Konflikt zapisu

Gdy inny program zmieni plik z niezachowanymi zmianami, do wyboru są: „Zachowaj mimo to”, „Przywróć”,
„Zachowaj jako…” albo „Anuluj” (nic nie jest zapisywane; pytanie wróci przy ⌘S, zamykaniu lub kolejnej zmianie).

## Ograniczenia

- Edycja komórki tabeli przepisuje całą tę tabelę (spacje wokół `|`). Wyrównanie `:--:` zostaje,
  chyba że dodajesz lub usuwasz kolumny.
- Tabele w cytatach i listach oraz wzory `$…$` w linii są pokazywane jako tekst.
- Tabela, w której jakiś wiersz ma więcej komórek niż nagłówek (często przez `|` bez `\` w komórce),
  jest pokazywana jako tekst, żeby edycja niczego nie zgubiła.
- Dokument powyżej 1 000 000 znaków otwiera się w trybie źródłowym, bez podglądu.
- Surowy HTML nie jest renderowany w edytorze. Brak wklejania obrazków i sprawdzania pisowni.
- Obraz PNG bardzo długiego dokumentu nie powstanie (dostaniesz komunikat); użyj PDF.
- Bardzo duże pliki (wiele MB) mogą reagować wolniej.

## Wersja

Numer jest w jednym miejscu: pole `version` w `web/package.json` (odpowiednik `pyproject.toml`). `build_macos.sh` wpisuje go do programu, widać go w menu Markpad → „O programie Markpad”. Nowa wersja:

    ./build_macos.sh 0.2.0    # wpisuje numer do package.json i buduje program

- **0.1.0**: pierwsza wersja. Edycja bez podglądu obok, drzewko plików, konspekt, wyszukiwanie, eksport, sześć motywów, licznik słów, polski i angielski, znacznik poziomu przy nagłówkach 3–6, dwuklik na belce rozszerza okno, program pamięta jego rozmiar.
