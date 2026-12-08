# Feldregeln für Fach, Thema, Notiz und Prüfungskopf

Stand 6. 11. (FELDREGELN-KERN). Die Regeln stehen einmal im Kern, in `crates/lern-core/src/felder.rs` (`fach_pruefen`, `thema_pruefen`, `notiz_pruefen`, `pruefungskopf_pruefen`). Jede Funktion gibt Feldfehler zurück: Feld, Zeile und einen deutschen Satz. Die Brücke (`lern-mcp`) macht daraus ihre Befunde, die App lehnt damit eigene Änderungen ab.

**Maßstab:** Eine Regel ist so streng wie der Leser der App (`uebersicht`, `angaben`, `altpruefung`). Was die App heute anzeigt, bleibt gültig. Strenger als der Leser ist eine Regel nur, wo sie Daten schützt. Die Gründe stehen unten.

**Altlasten:** Ein Fehler in einem Feld, das eine Änderung so lässt, wie es war, ist über die Brücke nur eine Warnung (`feld_meldungen`). Die App lehnt eine Änderung nur ab, wenn das geänderte Feld die Regel bricht (`felder::aenderung_pruefen`). Ein Tippfehler von Hand sperrt also keine andere Änderung.

## Fach (`fach.md`)

| Feld | Regel | Leser der App |
|---|---|---|
| `kurz` | 1 bis 16 Zeichen auf einer Zeile, im Vault eindeutig (Groß- und Kleinschreibung zählt nicht, auch nicht bei Umlauten wie `Ö1`/`ö1`) | `uebersicht` nimmt jeden Text |
| `datum`, `start` | Text, der mit einem Tag `JJJJ-MM-TT` beginnt, eine Uhrzeit dahinter zählt nicht; keine Liste, keine Zahl | `uebersicht::datum` (die ersten zehn Zeichen); die Regel nutzt denselben Leser |
| `ects` | Zahl ≥ 0 | wird nicht gelesen |
| `formelsammlung` | Text oder `{modus, text}`; `modus`, falls gesetzt, einer von `angaben::MODI` | `angaben::hilfsmittel` |
| `notenschluessel` | genau vier Werte von 0 bis 100, streng absteigend | `altpruefung::notenschluessel` |
| `farbe` | Text `#rrggbb` (0.8.20, siehe [Plan](plan.md#fachfarbe)) | jede Ansicht nimmt den Wert, wie er ist |
| `taschenrechner` | `true` oder `false` (0.8.20, siehe [Format Fach](fach.md)) | `fachformat::taschenrechner` |
| `uebung_zweck` | `verstehen` oder `koennen` (0.8.21, siehe [Format Fach](fach.md#schalter-am-fach-und-je-blatt-notation-0821-g2b)) | `fachformat::uebung_zweck` |
| `notation` | `skriptum` oder `eigen` (0.8.21, ebenda) | `fachformat::schreibweise` |
| `form` | `{art, dauer, punkte, text}`, jedes Teil optional: `art` schriftlich oder muendlich, `dauer` ganze Minuten > 0, `punkte` > 0, `text` eine Zeile bis 200 Zeichen | `fachformat::form` |
| `hauptskriptum` | relativer PDF-Pfad nach `pdf::gueltige_quelle` (`.pdf`, nicht `.original.pdf`, kein `\`, `:`, versteckter Teil oder `..`) | `quellenrang::hauptskriptum` |

„Pausiert“ ist kein Feld am Fach, sondern ein Log-Eintrag (`fach_pausiert`, `fach_fortgesetzt`, siehe [Plan](plan.md#fach-pausieren)). Die Brücke darf ein Fach pausieren und fortsetzen; sie schreibt dafür die Zeile, nicht `fach.md`.

Warum strenger als der Leser:
- **`kurz` eindeutig:** Der Import aus der Lernzentrale findet das Fach über `kurz` (`lernzentrale::fach_finden`) und bricht bei zwei Treffern ab.
- **`kurz` kurz und einzeilig:** Die Spalten im Gehirn und die Fachordner unter `notizen/` tragen das Kürzel.
- **`ects` Zahl ≥ 0:** Kein Leser, aber ein anderer Wert ist sicher ein Fehler.
- **`taschenrechner` und `form` streng:** Der Leser nimmt einen kaputten Wert als nicht gesetzt; der Tutor nennte dann einen anderen Stand, als der Nutzer eingetragen hat.
- **`farbe` als `#rrggbb`:** Die App setzt die Farbe ohne Umweg in die Oberfläche; ein anderer Wert ergäbe dort keine oder eine falsche Farbe.
- **`formelsammlung.modus`:** Ein unbekannter Modus wird als keiner angezeigt, und die nächste Änderung der Hilfsmittel in der App (`bearbeiten::setze_hilfsmittel`) würde ihn verlieren.

## Thema

| Feld | Regel |
|---|---|
| `fach` | Pflicht, nennt ein Fach im Vault |
| `kapitel`, `knr` | Zahl (`2`, `2.1` oder `"2"`), wie `uebersicht::zahl` |
| `applet` | ein Ordner `applets/<key>/` mit `meta.json`; der Pfad besteht `bruecke::pfad_erlaubt` (kein `:`, keine reservierten Windows-Namen), weder `applets/` noch der Ordner noch `meta.json` ist ein symbolischer Link, und der Ordner liegt wirklich in `applets/` |
| `quellen` | Liste |

`fach` und `applet` schützen Daten: Ohne Fach zeigt die App das Thema nirgends, und ein fehlendes Applet öffnet nicht.

## Notiz

| Feld | Regel |
|---|---|
| `fach` | falls gesetzt, ein Fach im Vault |
| `themen`, `knoten` | Liste von IDs, jede ein Objekt dieser Art |
| `seite` | true oder false |
| ein Thema | nur eine Notiz ohne `seite: true` je Thema, sonst verdeckt die zweite die erste |

## Prüfungskopf

`typ: pruefung`, `schema: 1`, `id` (ULID), `titel`, `fach` (ULID eines Fachs), `datum` (genau `JJJJ-MM-TT`), `art`, `dauer` (ganze Minuten), `max` (Zahl ≥ 0), `unberuehrt` (true oder false; der Leser nimmt jeden anderen Wert außer `false` als zurückgehalten, im Zweifel verdeckt; die App zeigt sie als zurückgehalten, `false` setzen repariert). Sonst ist der Leser streng: `altpruefung::Pruefung::from_document` liest `datum` nur ohne Uhrzeit, sonst ist die Prüfung unlesbar. Die Teilaufgaben prüft weiter der Leser selbst. Deshalb bleibt eine Altlast im Prüfungskopf (z. B. `datum` mit Uhrzeit) über die Brücke abgelehnt, auch wenn die Kopfregel sie nur als Warnung meldet: Der Leser lehnt die Datei danach ab, und die App kann sie ohnehin nicht lesen.

## Wo die App prüft

`bearbeiten::setze_pruefungsdatum`, `setze_lernbeginn`, `setze_prio`, `setze_farbe`, `setze_taschenrechner`, `setze_form`, `setze_uebung_zweck`, `setze_notation`, `setze_pruefer`, `setze_hilfsmittel`, `setze_termine` und `benenne_fach_um` gehen über `bearbeiten::setze_fach`. `bearbeiten::thema_anlegen` prüft das neue Thema vor dem Schreiben. `anlegen::fach_anlegen` und `notizen::titel_setzen` setzen nur `titel` (und `uni`); dafür hat keine Feldregel etwas, den Titel prüft `bearbeiten::titel_yaml`.
