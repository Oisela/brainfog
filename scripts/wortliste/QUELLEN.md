# Wortlisten des Schreib-Coachs (0.8.30)

Die Stufe „Wörter“ prüft Rechtschreibung gegen diese Listen, ohne KI. Die Listen liegen nicht im Repo (`CLAUDE.md`: keine großen Binärdateien). `scripts/wortliste/laden.sh` lädt sie von fester Adresse, prüft die SHA-256 aus `scripts/wortliste/sha256` und baut daraus `wortliste.fst`. Diese Datei liegt neben der fertigen Suchdatei.

Erlaubt nach `CLAUDE.md` (Wortlisten der Rechtschreibprüfung, Decided 2. 12.).

## Deutsch: Free German Dictionary

- Quelle: https://sourceforge.net/projects/germandict/ , Ordner `linux-separated-by-country`
- Dateien: `de.dic` (gemeinsam), `de_DE-only.dic` (ß-Schreibungen), `de_AT-only.dic` (Österreich). `de_CH-only.dic` bleibt weg: Die Schweizer Schreibung mit ss leitet die App aus den ß-Wörtern ab (Einstellung „ß oder ss“).
- Stand: geladen am 3. 12. 2026, Prüfsummen in `sha256`.
- Lizenz: „Public Domain“ laut Projektseite. Im Archiv liegt keine Lizenzdatei.

## Englisch: SCOWL

- Quelle: https://sourceforge.net/projects/wordlist/ , `SCOWL/2020.12.07/scowl-2020.12.07.tar.gz` (http://wordlist.aspell.net/)
- Verwendet: `final/` bis Größe 60 (für Rechtschreibprüfung empfohlen), Arten `english-words`, `english-upper`, `english-contractions`, `american-*` und `british-*` (Wörter und Großgeschriebenes). Ohne Namen und Abkürzungen.
- Lizenz: freizügig mit Namensnennung. Der Hinweis aus der Datei `Copyright` des Archivs:

> Copyright 2000-2018 by Kevin Atkinson
>
> Permission to use, copy, modify, distribute and sell these word lists, the associated scripts, the output created from the scripts, and its documentation for any purpose is hereby granted without fee, provided that the above copyright notice appears in all copies and that both that copyright notice and this permission notice appear in supporting documentation. Kevin Atkinson makes no representations about the suitability of this array for any purpose. It is provided "as is" without express or implied warranty.

Die weiteren Rechteinhaber der Teillisten (Alan Beale, Moby Words II, 12Dicts, ENABLE und andere) nennt die Datei `Copyright` im Archiv; alle Teile sind gemeinfrei oder unter ähnlich freizügigen Bedingungen.
