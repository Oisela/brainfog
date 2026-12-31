# Dateien in eigenen Ordnern (0.5, D1)

Ergänzt „Ordner“, „Typen“ und „Log-Ereignisse“ in `docs/FORMAT.md`. Rein additiv, die Schema-Version des Vaults bleibt 1: Ältere Versionen kennen den Ordner `dateien/` nicht und lassen ihn liegen. Gebaut in `lern_core::dateien`, Befehle unter `lern dateien`.

## Zwei Orte
- **Datei-Vault:** ein Ordner, in dem der Nutzer seine Dateien hat (z. B. `~/GoogleDrive/01-Uni`). Google Drive trägt ihn, nicht Git. Es kann mehrere geben.
- **Gedächtnis:** was die App über diese Dateien weiß. Es liegt im bestehenden Vault (dem Git-Repo mit `vault.json`) im neuen Log-Ordner `dateien/` und kommt über den Sync, den es schon gibt, auf jedes Gerät. Die alten Inhalte des Vaults bleiben, wie sie sind.

## Dateien im Datei-Vault
- Die Dateien sind normale Dateien: **kein Frontmatter, keine ID im Namen.** Die Grundregeln 1, 2 und 4 gelten für sie nicht. Die App schreibt nie einen Kopf in eine solche Datei und benennt sie nie von selbst um.
- Eingelesen wird jede Datei unter dem Ordner, auch in Unterordnern. Übersprungen werden Namen, die mit `.` beginnen (versteckte Dateien und Ordner, auch die Erkennungsdatei), Namen, die auf `.partial` enden (Zwischendateien eines laufenden Syncs, z. B. rclone bisync), und symbolische Links. Verschwindet eine Datei oder ein Unterordner während des Einlesens, wird sie übergangen; das nächste Einlesen sieht sie am neuen Platz.
- Beim Einlesen werden nur Pfad, Größe und Änderungszeit gelesen, nie der Inhalt (der echte Ordner hat 11 GB).
- Pfade stehen relativ zum Datei-Vault, mit `/` getrennt, auf jedem Gerät gleich.

## Erkennungsdatei `.lern-vault.json`
Die einzige Datei, die die App von selbst in den Datei-Vault schreibt (sonst nur auf des Nutzers Klick, siehe „Explorer“), hübsch formatiert, Schlüssel sortiert:

```json
{
  "id": "01JC8Z5Q6V3T9X0M2K4N7R8S1A",
  "schema": 1
}
```

- `id` ist die ULID des Datei-Vaults, sie ändert sich nie. Über sie findet ein zweites Gerät das Gedächtnis dieses Ordners: Liegt die Datei schon da, wenn Drive den Ordner gebracht hat, ist der Vault schon eingerichtet.
- `schema` ist die Version dieses Formats (`dateien::SCHEMA`). Ist sie neuer als die der App oder ist die Datei unlesbar (z. B. Konfliktmarken), wird der Ordner nicht eingerichtet; die Datei wird dann nie überschrieben, sonst bekäme derselbe Ordner zwei Gedächtnisse.

## Wo der Ordner auf diesem Gerät liegt
`.lern/dateien.json` im Vault, nur lokal (nicht in Git): `{"<id>": "<absoluter Pfad>"}`. Jedes Gerät hat eigene Pfade (Linux, später Windows).

## Ereignisse (`dateien/`)
Log je Gerät und Monat (Grundregel 6), nur angehängt. Jede Zeile trägt wie alle Logs `t`, `geraet` und `art`, dazu `vault` (ID des Datei-Vaults). Andere `art`-Werte und Zeilen, denen ein Feld fehlt, werden beim Lesen übergangen.

| `art` | Felder | Wirkung |
|---|---|---|
| `vault_hinzugefuegt` | `vault`, `name` | der Datei-Vault gehört dazu. `name` ist der Ordnername beim Einrichten |
| `vault_entfernt` | `vault` | gehört nicht mehr dazu. Gelöscht wird nichts, weder Dateien noch Gedächtnis |
| `datei_neu` | `vault`, `datei`, `pfad`, `groesse`, `geaendert` | eine Datei wurde zum ersten Mal gefunden. `datei` ist ihre feste Kennung, `groesse` in Bytes, `geaendert` in Sekunden seit 1970 |
| `datei_geaendert` | `vault`, `datei`, `groesse`, `geaendert` | das Einlesen fand die Datei am bekannten Pfad mit anderer Größe oder Änderungszeit (z. B. im Editor bearbeitet) |
| `datei_verschoben` | `vault`, `datei`, `von`, `nach` | verschoben oder umbenannt, von der App oder beim Einlesen erkannt |
| `datei_eingeordnet` | `vault`, `datei`, `dateiart`, optional `cortex`, optional `vorschlag`, optional `von`, optional `herkunft` | was die Datei ist (`dateiart`, Arten unten; `art` ist wie in jedem Log die Art des Ereignisses) und zu welchem Cortex sie gehört (Ordnername der obersten Ebene). `vorschlag` ist `bestaetigt` oder `geaendert`, wenn der Nutzer einem Vorschlag zugestimmt oder ihn geändert hat (0.5, D2). `von` ist `claude`, wenn der Vorschlag von Claude kam („Ordner einordnen lassen“), sonst fehlt es (Regel); `herkunft` ist, von wem die Datei stammt (z. B. „Prof. Huber, Skriptum“), eine Zeile mit höchstens 120 Zeichen (0.5, D7) |
| `datei_geoeffnet` | `vault`, `datei` | der Nutzer hat die Datei in der App geöffnet |
| `datei_zugeordnet` | `von`, `vault`, `datei` | „Datei neu zuordnen“ (0.9, WBB3): Was die verlorene Datei `von` nennt (feste Kennung oder Pfad eines PDFs), meint ab jetzt `datei`. Formeln und Begleit-Boards mit der alten Kennung bleiben unverändert und finden so ihre Datei wieder (`dateien::zugeordnet`, auch über mehrere Schritte; die letzte Wahl gilt). Ältere Versionen übergehen die Zeile |
| `ordner_schalter` | `vault`, `ordner`, `schalter`, `an` | ein Schalter eines Ordners (unten), `an` ist `true` oder `false` |

Spätere Stücke dürfen Felder anhängen.

## Was daraus gerechnet wird (nie gespeichert)
Alles, was die App über eine Datei weiß, folgt aus den Ereignissen in Zeitreihenfolge (`log::read_all`), über alle Geräte:

- **Vaults:** je `vault` gilt das letzte von `vault_hinzugefuegt` und `vault_entfernt`.
- **Eintrag je Datei:** `datei_neu` legt ihn an; ein zweites `datei_neu` mit derselben Kennung ändert nichts. Der Pfad ist der aus `datei_neu`, danach das `nach` des letzten `datei_verschoben`. Größe und Änderungszeit sind die aus `datei_neu`, danach die des letzten `datei_geaendert`. Art, Cortex und Herkunft kommen aus dem letzten `datei_eingeordnet`; sie bleiben beim Verschieben, und eine ohne Herkunft neu eingeordnete Datei übernimmt ihre bisherige Herkunft.
- **„Kommt noch“:** Ein Eintrag, dessen Pfad auf diesem Gerät nicht als Datei da ist, steht im Gedächtnis, aber nicht auf der Platte (Drive hat ihn noch nicht gebracht). Die App zeigt ihn grau und öffnet ihn nicht.
- Zeigen zwei Einträge auf denselben Pfad (zwei Geräte haben gleichzeitig eingelesen), gilt der mit der kleinsten Kennung.

## Feste Kennung
Eine ULID, die bleibt, wenn die Datei verschoben oder umbenannt wird. Darauf verweisen später die Logs des Tutors und das Gehirn.

- Sie wird beim ersten Finden vergeben, aus dem Inhalt der Zeile abgeleitet wie beim Import (Zeitteil 0, untere 80 Bit von FNV-1a-128 über `<vault>/<pfad>/<groesse>`). Zwei Geräte, die dieselbe Datei vor dem Sync finden, vergeben so dieselbe Kennung. Ist sie schon vergeben (eine neue Datei an einem alten Platz mit gleicher Größe), kommt eine neue zufällige ULID.
- **Verschieben erkennen:** Findet das Einlesen eine Datei an einem unbekannten Pfad, und gibt es genau einen Eintrag, der auf der Platte fehlt und dieselbe Größe und Änderungszeit hat, ist es diese Datei: `datei_verschoben`. Ändert ein Cloud-Abgleich (z. B. Google Drive) beim Umbenennen oder Verschieben die Änderungszeit, erkennt ein zweiter Durchlauf eindeutige 1-zu-1-Paare bei nicht-leerer gleicher Größe und gleicher Endung (Groß-/Kleinschreibung egal, ohne Google-Docs-Platzhalter `.gdoc`/`.gsheet`/`.gslides`), wenn die Änderungszeit höchstens 2 Sekunden abweicht oder – bei mindestens 4096 Bytes – Ordner oder Dateiname gleich bleibt, und hängt zusätzlich `datei_geaendert` an. Gibt es keinen oder mehrere Treffer, gilt die Datei als neu; Inhalte werden dafür nie verglichen.

## Arten
`skript`, `uebungsblatt`, `altpruefung`, `loesung`, `buch`, `handschrift`, `notiz`, `whiteboard`, `applet`, `lektion`, `sonstiges` (`dateien::ARTEN`, unverändert seit 13. 11.). Wählbar sind davon `skript`, `uebungsblatt`, `altpruefung`, `notiz`, `buch`, `sonstiges` (`dateien::WAEHLBAR`; in der App Skript, Übung, Prüfung, Notiz, Buch, Sonstiges). Dazu kommen `whiteboard`, `applet` und `lektion` (`dateien::APP_ARTEN`): Die setzt nur die App selbst, aus dem Ort im Cortex (eine Datei unter `<Cortex>/Whiteboards/`, `Applets/` oder `Lektionen/`, siehe „Vorschlag“); wählbar sind sie nicht. Andere Werte lehnt das Schreiben ab, eine App-Art auch, wenn die Datei nicht an ihrem Ort liegt; beim Lesen bleibt ein unbekannter Wert stehen.

**Nicht mehr wählbar (seit 14. 11., der Nutzer):** `loesung` und `handschrift`. Beim Lesen gilt `loesung` als `altpruefung` (Prüfung) und `handschrift` als `notiz` (`dateien::heutige_art`). Die Logs bleiben, wie sie sind (nur anhängen); das ist die ganze Migration.

## Schalter je Ordner
| `schalter` | Standard | Bedeutung |
|---|---|---|
| `cortex` | aus | der Ordner wird gelernt. Nur für Ordner der obersten Ebene, wird nicht vererbt |
| `lesen` | an | der Tutor darf hier lesen |
| `ablegen` | aus | der Tutor darf hier ablegen |
| `verschieben` | aus | der Tutor darf Dateien von hier weg verschieben oder umbenennen (ab 0.8; der Nutzer selbst verschiebt immer) |

- `ordner` ist der Pfad des Ordners relativ zum Datei-Vault; `""` ist die oberste Ebene selbst (nicht für `cortex`). `lesen`, `ablegen` und `verschieben` gelten auch in den Unterordnern; es gilt der nächste Ordner nach oben, der den Schalter gesetzt hat, sonst der Standard.
- **Cortex an** legt im Ordner `Whiteboards/`, `Applets/` und `Lektionen/` an, wo sie fehlen. **Cortex aus** löscht nichts, Ordner und Inhalt bleiben.
- Jeder Schalter lässt sich jederzeit zurückstellen, dabei geht nichts verloren.

## Vorschlag (0.5, D2)
Jede Datei auf der Platte ohne Art bekommt einen Vorschlag, nur per Regel aus Ordner- und Dateiname, ohne KI und ohne den Inhalt (`dateien::vorschlagen`). Gerechnet, nie gespeichert; erst das Zustimmen oder Ändern schreibt `datei_eingeordnet`. Die Datei bleibt liegen.

- **Art:** Liegt die Datei in einem Cortex unter `Whiteboards/`, `Applets/` oder `Lektionen/`, ist sie `whiteboard`, `applet` oder `lektion`; eine `.md`-Datei unter `Whiteboards/` ist keine `whiteboard`, sondern läuft weiter durch die Regel (0.8.9, neue Karte). Sonst das erste Stichwort im Dateinamen, sonst in den Ordnern darüber (Groß- und Kleinschreibung egal, ä, ö, ü, ß als ae, oe, ue, ss), in dieser Reihenfolge: `altpruefung` (loesung, solution, altpruefung, altklausur, klausur, pruefung), `uebungsblatt` (blatt, uebung, aufgabe, exercise, sheet), `skript` (skript, script, vorlesung, folien, lecture, slides), `buch`, `notiz` (handschrift, mitschrift, notiz). Sonst `.md` und `.txt` als `notiz`, alles andere `sonstiges`.
- **Cortex:** der Ordner der obersten Ebene, wenn er ein Cortex ist; sonst der eine Cortex, dessen Name als ganzes Wort im Pfad steht; sonst der eine Cortex der schon eingeordneten Dateien mit gleichem Dateinamen ohne Ziffern (`Blatt 4.pdf` in T3, also `Blatt 5.pdf` in T3); sonst keiner.
- **Neue Karte (0.8.9):** Eine `.md`-Datei direkt in `<Cortex>/Whiteboards/`, die noch nie verschoben oder umbenannt wurde (kein `datei_verschoben`), bekommt keinen Vorschlag: Das ist eine neue Karte eines Whiteboards ([Bretter](bretter.md#kacheln-für-eigene-übersichten-089)). Benennt der Nutzer sie um (in der App oder außerhalb, das Einlesen erkennt es), bekommt sie ihren Vorschlag wie jede neue Datei (24. 11.: „wenn ich sie umbenenne, dann wird sie einsortiert“).
- **Herkunft:** Zustimmen schreibt `vorschlag: bestaetigt`, Ändern `geaendert`. Für eine Datei ohne Vorschlag (schon eingeordnet oder nicht auf der Platte) fehlt das Feld.

## Ordner einordnen lassen (0.5, D7)
Auf des Nutzers Klick in Einstellungen › Dateien, immer für genau einen Ordner (nie die oberste Ebene), über die Verbindung des geführten Tutors (Abo oder API) mit ihrem schnellen Modell (`einordnen`, `lern_ki_http::einordnen_vorschlagen`).

- **Was Claude sieht:** nur die Pfade der Dateien dieses Ordners mit seinen Unterordnern, nie den Inhalt, und nur aus Ordnern, in denen `lesen` an ist. Höchstens 200 je Klick, Dateien ohne Art zuerst; der Rest kommt beim nächsten Klick dran.
- **Was zurückkommt,** prüft der Kern (`einordnen::annehmen`): Nur Pfade aus der Liste, nur Arten aus `ARTEN`, je Datei ein Vorschlag; eine zu lange oder mehrzeilige Herkunft fällt weg. Gespeichert wird nichts.
- **Erst des Nutzers Ja** je Datei schreibt `datei_eingeordnet` mit `von: claude`, `vorschlag` (`bestaetigt` oder, wenn er Art oder Herkunft geändert hat, `geaendert`) und `herkunft` (`dateien::claude_uebernehmen`). Der Cortex bleibt der der Datei, solange er einer ist, sonst gilt die Regel des Vorschlags.

## PDF-Ordner (0.5, D7)
Die Datei-Vaults dieses Geräts zählen als PDF-Ordner für die Suche des Tutors (`pdf::alle_ordner`), nach den früher in `.lern/pdf-ordner` gewählten, die weiter gelten, bis der Nutzer sie entfernt.

## Abgleich (0.5, D2)
`dateien::abgleichen` macht hintereinander: Google Drive abgleichen (ein einstellbarer Befehl), das Gedächtnis über Git abgleichen (`sync`), alle Datei-Vaults dieses Geräts neu einlesen. Schlägt ein Schritt fehl (kein Netz), steht der Fehler mit dem Schritt im Ergebnis, und die übrigen laufen weiter. Das Ergebnis nennt die Zeit und die neu gefundenen Dateien mit Vorschlag. Läuft der Abgleich unbeaufsichtigt (Start der App), prüft er vor dem Git-Schritt dieselbe Sperre wie der automatische Sync der App (`sync::auto_sperre`, mit dem Wissen der App, ob sie eine Testinstanz ist). Greift sie (Testinstanz, Live-Kopie, Schalter aus, kein Git, kein Remote), fällt der Schritt still weg; der Grund steht in `gedaechtnis_aus`, nicht unter den Fehlern.

`.lern/abgleich.json` im Vault, nur lokal: `{"drive_befehl": ["systemctl", "--user", "start", "rclone-gdrive-bisync.service"], "zuletzt": "<RFC 3339>"}`. `drive_befehl` ist Programm und Argumente ohne Shell; fehlt er, gilt unter Linux die gezeigte Voreinstellung und auf anderen Systemen (Windows, macOS, Android) eine leere Liste, die den Drive-Schritt abschaltet. `zuletzt` ist die Zeit des letzten Abgleichs, auch eines mit Fehlern.

## Verschieben
der Nutzer verschiebt Dateien immer selbst, wie in einem Dateimanager (0.5, der Nutzer 14. 11.); der Schalter `verschieben` gilt nur für den Tutor, der in 0.5 nichts verschiebt. Die App verschiebt eine Datei, wenn sie auf der Platte liegt und am Ziel noch nichts liegt. Das Ziel ist ein Pfad im selben Datei-Vault, dessen Ordner es schon gibt, ohne `..` und ohne versteckte Teile. Erst wird auf der Platte umbenannt, dann `datei_verschoben` angehängt; geht das Anhängen schief, erkennt das nächste Einlesen die Verschiebung.

**Von außen hineinlegen** (`dateien::hineinlegen`): Eine Datei irgendwo auf der Platte wird in einen Ordner des Datei-Vaults kopiert, unter ihrem Namen; das Original bleibt. Liegt dort schon etwas, wird nichts überschrieben. Nur diese Datei wird eingetragen, ohne den Ordner neu einzulesen: Die Kopie bekommt `datei_neu` und steht unter „Neu“ mit Vorschlag.

## Explorer (0.5, D5)
Die Seite „Dateien“ schreibt nur auf des Nutzers Klick in den Datei-Vault:

- **Reihenfolge (EX2):** In jedem Ordner stehen zuerst die App-Sachen (die Ordner `Whiteboards`, `Lektionen`, `Applets` eines Cortex und Dateien einer App-Art, in dieser Reihenfolge), dann die Ordner, dann die Dateien.
- **Whiteboard (EX2):** Ein Klick auf eine `.whiteboard`-Datei zeigt eine kleine Vorschau (Titel, Cortex, zuletzt) mit „Im Brett öffnen“; ein Doppelklick öffnet das Brett auf der Seite Tutor.

- **Notiz bearbeiten:** nur Dateien auf `.md`, die das Gedächtnis kennt und die auf der Platte liegen. Gespeichert wird der Text genau so, wie er im Editor steht, atomar (`dateien::text_schreiben`); ein Kopf kommt nie hinein. Steht auf der Platte nicht mehr der Text, den die App zuletzt gelesen oder gespeichert hat (geändert am anderen Gerät oder in einem anderen Programm), lehnt der Kern das Speichern ab, statt die fremde Änderung zu überschreiben. Ein Text, der kein UTF-8 ist, wird nicht geöffnet, damit Speichern ihn nicht beschädigt. Das nächste Einlesen schreibt `datei_geaendert`.
- **Neue Notiz:** eine leere Datei `<Name>.md` in einem Ordner, den es gibt; liegt dort schon etwas, wird nichts überschrieben. Nur diese Datei wird eingetragen, ohne den Ordner neu einzulesen: Sie bekommt `datei_neu` und ihre feste Kennung (`dateien::notiz_anlegen`).
- **Neuer Ordner:** ein leerer Ordner, ohne Ereignis, denn das Gedächtnis kennt nur Dateien (`dateien::ordner_anlegen`).
- **Verweis:** `[[Name]]` in einer MD-Datei führt zur Datei dieses Namens im selben Datei-Vault, wie in Obsidian: der Teil vor `|` und `#`, Groß- und Kleinschreibung egal. Ohne Endung zählt zuerst `<Name>.md`, sonst eine Datei mit diesem Namen ohne ihre Endung (`[[Blatt 5]]` zu `Blatt 5.pdf`); mit einer anderen Endung als `.md` genau diese Datei. Von mehreren gilt eine auf der Platte vor einer, die noch kommt, dann eine im selben Ordner. Ein Verweis mit Ordnern (`[[T3/Blatt 5]]`) nimmt nur einen Pfad, der darauf endet (`dateien::verweis_ziel`). Ein Verweis nur auf eine ID (`[[<id>]]`) findet auch eine Datei `<id>-….md` (übernommene Notizen).
- **Öffnen** schreibt `datei_geoeffnet`. PDFs werden nur gelesen, bis `pdf::MAX_BYTES`.

## Tutor (0.5, D8)
Der Tutor (in der App über Abo und API, und jeder Client der Brücke) sieht die Datei-Vaults dieses Geräts nur über `dateien::tutor`: `dateien_ordner` (ein Ordner nach Pfad oder Name), `datei_finden` (nach Wörtern im Pfad) und `datei_lesen` (über die feste Kennung). Ein Ordner, in dem `lesen` aus ist, ist dort nicht da: nicht gelistet, nicht gefunden, nicht lesbar. Das gilt auch für den Text eines PDF, den die App schon gelesen hat (`lies` mit `quelle`). Geschrieben wird nichts. Gelesen werden PDFs (über ihren Text) und jede Datei, die UTF-8-Text ist, gleich welche Endung (`.md`, `.tex`, `.txt`, `.py`, `.csv`, …), bis 2 MB.

**Wo der Nutzer ist:** Fragt er im Tutor-Fenster, bekommt der Tutor die Seite (`Ansicht: dateien` ist der Explorer) und, wenn eine Datei offen ist und er dort lesen darf, ihren Pfad und ihre Kennung. Auf der Seite „Dateien“ bekommt er die laufende Lernstunde nicht mit; er geht von den Dateien aus.

## Migration
Keine Umwandlung nötig: Bestehende Vaults bekommen `dateien/` beim ersten Einrichten eines Datei-Vaults. Die alten Inhalte (Lektionen, Tafeln, Applets) ziehen erst mit 0.6 um, mit eigenem Befehl. Die Arten von vor dem 14. 11. deutet das Lesen um, siehe „Arten“.
