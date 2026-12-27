# Werkzeuge und Skills des Tutors

Additiv zu `docs/FORMAT.md`, keine Versionserhöhung. Hier steht, was der freie Tutor kann und wo es aufhört. Die Grenze steht im Code, die Skills sagen nur, wie er sich verhält.

der Nutzer am 1. 11.: „Er soll schlussendlich alles können so wie du, deswegen müssen die Skills, die er hat, auch sitzen und technische Grenzen haben.“ In 1.0 startet er eng, die Grenze wird Werkzeug für Werkzeug weiter.

## Aufbau

| Schicht | Ort | Aufgabe |
|---|---|---|
| Nachricht, Werkzeug, Aufruf, Antwort | `lern_core::dialog` | Kein Anbieter. `Wahl` kennt nur `Auto` und `Keine`. |
| Anbieter | `lern_ki_http::Anbieter` | Übersetzt die Schicht auf eine API. Der Anthropic-Teil sind `anfrage_aus` und `zug_aus`. |
| Skills | `crates/lern-core/src/skills/*.md` | Je Fähigkeit eine Datei. |
| Sicht | `lern_core::tutorsicht` | Was der Tutor von einer Datei sehen darf. |
| Grenze | `lern_mcp::tutor` | Führt Werkzeuge aus, über die Wege der Brücke. |
| Runden | `lern_ki_http::frei_zug`, `blatt_lesen` | Budget vor jedem Aufruf, Kosten danach. Eine freie Frage hat höchstens 5 Aufrufe, der letzte ohne Werkzeuge. Ein `brett_block` oder `kachel_bauen`, das der Kern ablehnt, verbraucht keinen davon (höchstens 3 solche Aufrufe dazu), damit eine Frage nicht nach zwei abgelehnten Blöcken ohne Whiteboard endet. Eine Runde, die nur Abschnitte einer Lektion baut (`erklaer_bauen`, `drehbuch_schreiben`), verbraucht auch keinen (höchstens 24 solche Aufrufe dazu, `FREI_MAX_ABSCHNITT_RUNDEN`; 0.8.9, H4): Die Vorbereitung baut je Schritt des Plans eine Kachel und ein Drehbuch, fünf Aufrufe reichten für zwei. Über die Anthropic-API sind Werkzeugliste, Anleitung und das Gespräch davor für den Cache markiert (`cache_control`); „Wo der Lernende gerade ist“ steht dahinter, weil es sich mit jeder Frage ändert. |

Ein neuer Anbieter ist ein weiteres `impl Anbieter` plus ein Schlüssel im Schlüsselbund. Kern, Grenze und Oberfläche ändern sich dabei nicht. Budget und Kostenzählung laufen für alle durch `bezahlt`.

## Skills

Eine Datei je Fähigkeit, deutsch und kurz (höchstens 900 Zeichen):

```markdown
---
typ: skill
name: jetzt
titel: Was ist dran
version: 1
werkzeuge: [was_ist_dran, karte_zeigen]
---
Was dran ist, rechnet das Programm. …
```

- `werkzeuge` nennt, was dieser Skill braucht. Ein Name, den es in `skills::werkzeuge()` nicht gibt, lässt die Datei durch die Tests fallen.
- Ein Skill gibt dem Tutor keine Macht: Was verboten ist, kann er nicht nennen, weil es das Werkzeug nicht gibt.
- Die Dateien sind fest eingebaut. Anders als ein Prompt lässt sich ein Skill nicht aus dem Vault ersetzen, denn ein Text, der über Werkzeuge entscheidet, darf nicht aus einem Ordner kommen, für den der Tutor Dateien vorschlägt.
- `grundsatz.md` steht vor allen Skills. Bei einer freien Frage folgen `lernstunde.md`, `uebungsblatt.md` (die Abfolge durch ein Übungsblatt, Paket 7: das Modell nimmt sie, wenn er ein Blatt öffnet oder „Übungsblatt“ sagt) und `probepruefung.md` (Paket 8: Probeprüfung auf dem Brett, nur mit freigegebenen Altprüfungen; ohne `pruefung_lesen` rechnet er sie unter „Probeprüfungen“ und der Tutor bespricht sie nach der Abgabe), dieselben Texte, die Claude über den MCP-Prompt `tutor_begleitung` bekommt; beim Blatt-Einlesen nicht. Danach kommt `whiteboard.md` (0.6, K5): wie der Tutor auf dem Whiteboard der Seite „Tutor“ arbeitet (Blöcke, „zeig mir schnell“, Zwischenfragen, „soll ich mir das merken?“, [Whiteboard](whiteboard.md#anleitung-fragen-und-feedback-k5)); nur der Tutor der App bekommt es, die Brücke hat kein `brett_block`. Zuletzt stehen unter „Was du dir gemerkt hast“ die geltenden [Erfahrungen](erfahrungen.md) (`skills::system_text_mit`), falls es welche gibt. Im Skill `lernstunde` stehen `{start}` und `{anleitung}` für die Sätze `LERNSTUNDE_START` und `LERNSTUNDE_ANLEITUNG` aus `lern-core::skills`, die auch `tutor_begleitung` nimmt. `version` steigt bei jeder Änderung und steht in `ausgaben/` als `prompt_version` (die Summe der Skills eines Zugs).

| Skill | Wann | Werkzeuge |
|---|---|---|
| `frei` | freie Frage | `faehigkeit_holen`, `faecher`, `suche`, `lies`, `lernstand`, `verlauf`, `dateien_ordner`, `datei_finden`, `datei_lesen`, `pdf_seiten` |
| `jetzt` | freie Frage | `was_ist_dran`, `karte_zeigen` |
| `entwurf` | freie Frage, nicht auf dem Whiteboard | `eingang_vorschlag`, `entwurf_schreiben` |
| `schreiben-helfen` | freie Frage, nicht auf dem Whiteboard | `lies`, `suche`, `bauanleitung`, `notiz_vorschlaege`, `notiz_vorschlagen`, `notiz_kommentieren` |
| `lernstunde` | freie Frage | `wo_bin_ich`, `tutor_anleitung`, `zeige_pdf`, `zeige_lektion`, `zeige_applet`, `zeige_link`, `zeige_tafel`, `tafeln`, `brett_lesen`, `brett_lege`, `brett_block`, `kachel_vorlagen`, `kachel_hole`, `vergessen`, `kachel_bauen`, `kachel_auftrag`, `schritt_einfuegen`, `whiteboard_umbenennen`, `frage_stellen`, `frage_offen`, `frage_bewerten`, `einstieg_festhalten`, `abschluss_festhalten`, `pdf_notiz`, `pdf_seiten`, `anleitung_aendern`, `anleitung_zurueck`, `beleg_melden`, `tutor_beleg_zurueck`, `aufgabe_stellen`, `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen`, `blatt_stand`, `uebung_starten`, `ansatz_bewerten`, `loesungsblatt_schreiben`, `zeile_angesagt`, `uebung_hilfe`, `uebung_theorie`, `uebung_zeitdruck`, `uebung_erklaeren`, `uebung_teilaufgaben`, `rechnen`, `loesungsblatt_hinweis`, `lektion_starten`, `tutor_sitzung_eintragen` |
| `kacheln` | freie Frage | `datei_finden`, `datei_lesen`, `brett_finden`, `brett_lesen`, `brett_lege` |
| `karten` | freie Frage | `wichtigkeiten`, `wichtigkeit_setzen`, `karte_anlegen`, `variante_anlegen`, `kette_bewerten`, `nachuebung_bewerten` |
| `plan` | freie Frage, nicht auf dem Whiteboard | `todo_anlegen`, `plan_lesen`, `plan_vorschlagen`, `aufsparen_vorschlagen`, `zuruecksetzen_vorschlagen` |
| `erklaerung` | Vorbereiten und Bauen | `erklaer_vorlagen`, `erklaer_bauen`, `drehbuch_schreiben`, `erklaer_befehl` |
| `uebung` | eine Übung läuft oder ein Blatt ist offen | `ansatz_bewerten`, `loesungsblatt_schreiben`, `zeile_angesagt`, `uebung_hilfe`, `uebung_theorie`, `uebung_zeitdruck`, `uebung_rechenfehler`, `uebung_erklaeren`, `uebung_teilaufgaben`, `loesungsblatt_hinweis`; dazu der Text `uebungsblatt.md` |
| `probepruefung` | nur geholt | `suche`, `lies`; dazu der Text `probepruefung.md` |
| `blatt-einlesen` | ein Blatt kommt | `blatt_vorschlagen` |

**Je Lage (PA3).** Jedes Werkzeug ist Text, den das Modell vor dem ersten Wort liest; mit allen Skills von `FREI` waren das rund 28 700 Token (Zeichen ÷ 4). Ein Zug des Gesprächs nimmt darum nur die Skills seiner Lage (`skills::fuer_lage`): `uebung` nur, wenn eine Übung läuft (`bretter::uebung::blatt::offene`) oder ein Blatt offen ist, `plan`, `schreiben-helfen` und `entwurf` nicht auf der Seite „Tutor“, `erklaerung` und `probepruefung` nie von selbst. Vorbereiten und Bauen, Live und der Abo-Motor behalten `FREI`. Was fehlt, holt der Tutor mit `faehigkeit_holen` (`skills::NACHLADBAR`): die Anleitung kommt als Antwort, die Werkzeuge hat er ab der nächsten Runde (`frei_zug` liest sie je Runde neu). `skills::umfang` zählt Token je Werkzeug, je Skill und gesamt; der Test `umfang_a_turn_on_the_board_stays_under_its_bound` zeigt die Tabelle (`--nocapture`) und hält den Zug auf dem Whiteboard unter 16 500 Token (PA10: `app-hilfe` nicht auf der Seite „Tutor“; die Kachel-Vorlagen kommen erst mit `faehigkeit_holen` `kachel-vorlagen` in den Systemtext und bleiben dann für den Chat; PA6: kurze Beschreibungen, `trocken` einmal im Grundsatz erklärt, der Katalog der Erklär-Arten mit `*` für Pflicht und `!` für Pflicht bei streng). Eine geholte Fähigkeit bleibt für den Rest des Chats (`FreiChat::geholt`, `skills::mit_geholten`); ein neu geöffneter Chat beginnt ohne. `brett_block` verweist für `elemente` auf `brett_lege` und beschreibt `weitere_schritte` als Schritte wie in `block.schritte`; der Kern nimmt dieselben Aufrufe wie vorher.

Beim Blatt gibt es nur dieses eine Werkzeug: Der Aufruf kann nichts lesen und nichts schreiben, gleich was auf dem Blatt steht.

## Werkzeuge

Seit 0.7 (G1) steht jedes Werkzeug mit seinem Schema in der Datei seiner Gruppe unter `crates/lern-core/src/skills/`: `lesen.rs`, `zeigen.rs`, `brett.rs`, `fragen.rs`, `lektion.rs`, `merken.rs`, `uebung.rs`, `abschliessen.rs`, `vorschlagen.rs` (`abschliessen.rs` ist noch leer, für K5; `lektion.rs` ist noch leer: Plan und Schritte schreibt der Kern auf die Befehle der App (K4, [Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)); ob der Start im Chat hier ein Werkzeug bekommt, ist offen). `skills.rs` zählt nur die Gruppen auf (`GRUPPEN`); `skills::werkzeuge()` gibt alle in dieser Reihenfolge. Ein neues Werkzeug kommt in die Datei seiner Gruppe, eine neue Gruppe ist eine Datei und eine Zeile in `GRUPPEN`.

| Name | Klasse | Wirkung |
|---|---|---|
| `faecher` | lesen | wie die Brücke |
| `suche` | lesen | wie die Brücke, ohne Treffer, die `lies` nicht zeigen würde. Ausschnitte nur bei `fach`, `thema`, `notiz`, `quelle`. PDF-Treffer (`typ: pdf`) kommen mit `quelle`, `seite` und `titel`, ohne Ausschnitt. Ist ein Fach aktiv (Cortex des offenen Whiteboards, sonst das offene Fach), stehen PDFs anderer Fächer hinten, mit `fremdes_fach`, und gehen nie von selbst auf (`bretter::fachgrenze`). |
| `lies` | lesen | wie die Brücke, dann durch die Sicht |
| `lernstand` | lesen | wie die Brücke, ohne einzelne Knoten |
| `cortex_zettel` | lesen | wie die Brücke (KW11): der Zettel zu einem Thema unter 2 KB |
| `vorlesung_heute` | stunde | Was heute in der Vorlesung dran war (KW12, `bretter::vorlesung`): ohne `themen` nur lesen, mit `themen` (IDs oder Titel, seine Antwort auf „Was war heute dran?“) vorher als `wb_vorlesung` ins Log. Erste Quelle ist die Aufnahme von heute (VL12: Abschnitte mit Themen aus VL9; `quelle: aufnahme`, `offene_marker` = noch nicht abgehakte Marker), seine Antwort ergänzt (`quelle: antwort`, wenn es keine Aufnahme gibt). Kein Leseplan als Quelle. Das Ergebnis `gesagt: false` (`quelle: keine`), solange weder Aufnahme noch Antwort etwas sagen: Dann fragt der Tutor ihn in einem Satz, er rät nicht. Sonst höchstens drei Punkte, je Thema eine Zeile (`neu`, `hängt an „X“, das hakte`, `prüfungsrelevant`); ein Thema ohne eine der drei Zeilen fehlt. |
| `tutor_beobachtung` | stunde | wie die Brücke (KW11): ein Satz zu einem Thema als `wb_beobachtung`, nie eine Stufe |
| `vorlesung_stand` | lesen | VL11: wo er in einer Vorlesung steht, aus dem Log: offene Marker in der Reihenfolge, je mit Abschnitt und Karten, dazu `noch_heute` (neue Karten). Am nächsten Tag steht dort der Marker, bei dem er aufgehört hat. Nur im Skill `vorlesung-aufarbeiten` |
| `vorlesung_karte` | stunde | VL11: eine Karte (`formel` oder `mc`) zu einem offenen Marker. Der Code lehnt ab, wenn heute schon 5 neue Karten aus Vorlesungen angelegt sind, der Marker schon 2 hat, er abgehakt ist oder die Frage in dem Thema schon steht (80 % der Wörter der kürzeren Frage kommen in der anderen vor). Jede Karte schreibt `vo_karte` in `sitzungen/`; aus diesen Zeilen zählt der Code. Nur im Skill `vorlesung-aufarbeiten` |
| `vorlesungen` | lesen | wie die Brücke (VL10): die aufgenommenen Vorlesungen mit offenen Markern |
| `vorlesung_lesen` | lesen | wie die Brücke (VL10): Übersicht mit Abschnitten und Markern, oder der Text eines Abschnitts, zwei Minuten um einen Marker oder eine Sekunde |
| `marker_erledigen` | stunde | wie die Brücke (VL10): Haken am Marker als weitere Zeile `vo_marker`, sonst nichts |
| `dateien_ordner`, `datei_finden`, `datei_lesen` | lesen | wie die Brücke: seine eigenen Dateien in den Datei-Vaults (0.5, D8), durch `lern_core::dateien::tutor`; ein Ordner mit `lesen` aus fehlt ganz |
| `pdf_seiten` | lesen | wie die Brücke (auch im Satz `lernen`, in `frei` und `lernstunde`): gezieltes, stempelgeprüftes Laden der PDF-Seiten `von`–`bis` über `pdftext::bereich_lesen`; ohne `eskalation` höchstens 10 Seiten, mit `eskalation: true` größere Bereiche in 40-Seiten-Abschnitten (`weiter_ab_seite`). Mit `ohne_buehne` oder `kein_zeige_pdf` entfallen `zeige_pdf`-Hinweise auch bei Seiten ohne Textebene. |
| `verlauf` | lesen | eigene Versuche und Ansätze, nur Arten und Felder von einer Erlaubnisliste |
| `was_ist_dran` | lesen | `steuerung`, nichts vom Modell |
| `bauanleitung` | lesen | wie die Brücke, mit optionalem `art`, aber ohne `vorbild` aus dem Vault und ohne `schreiben_erlaubt` |
| `notiz_vorschlaege` | lesen | wie die Brücke: Vorschläge und Kommentare zu einer Notiz mit Stand und Antworten |
| `karte_zeigen` | zeigen | prüft das Ziel, baut die Karte im Code |
| `wo_bin_ich` | lesen | wie die Brücke |
| `tutor_anleitung` | lesen | wie die Brücke, samt Vault-Fassung von `tutor-begleitung` und `erfahrungen` |
| `zeige_pdf`, `zeige_lektion`, `zeige_applet`, `zeige_link` | zeigen | (neben einer offenen Datei gelten die Grenzen des Begleit-Modus, [Whiteboard](whiteboard.md#begleit-board-09-wbb3)) wie die Brücke: ein Befehl in `.lern/buehne/`, den die App mit derselben Dateiwache liest wie einen von außen; nichts im Vault. `zeige_pdf` lehnt das PDF eines anderen Fachs als des aktiven ab, außer seine Nachricht nennt das Fach oder es ist eine Quelle des laufenden Plans |
| `zeige_tafel` | zeigen | vorhandene Tafel mit `id` (und `spalte`) wieder zeigen; mit `titel` + `inhalt`/`markdown` (Markdown/KaTeX, rohes HTML escaped) oder `titel` + `vorlage` + `daten` direkt eine neue Tafel schreiben und zeigen (Schreibzweig nur, wenn das Profil `stunde` hat; #1996) |
| `tafeln` | lesen | wie die Brücke, samt `vorlagen` (`key`, `schema`) für `zeige_tafel` |
| `brett_finden` | lesen | bis zu 20 Whiteboards nach Wörtern im Titel, zuletzt benutzte zuerst. Die ID dient zum Lesen oder als Kachelziel. |
| `brett_lesen` | lesen | wie die Brücke: das Brett kurz (ohne `brett` das in der App offene, sonst das der Stunde), mit `lage` und `farben` ([Bretter](bretter.md#der-tutor-am-brett-b4)); bei Notiz-, PDF- und Whiteboard-Kacheln zusätzlich das lesbare `ziel` und der `pfad` bzw. `titel`. Ein Brett einer zurückgehaltenen Lektion bleibt zu. |
| `brett_lege` | stunde | wie die Brücke: ein ganzer Schritt aufs Brett (ohne `brett` das in der App offene, sonst das der Stunde), alles oder nichts, `wer: tutor`. Für Notiz-, PDF- und Whiteboard-Kacheln genügen `elemente` ohne Schritt oder Satz. |
| `brett_block` | stunde | ein ganzer Block aufs Whiteboard (0.6, K2): Kacheln wie bei `brett_lege` und die Schritte, die die App im Tempo zeigt; Formeln und Sätze vorher geprüft, ein Fehler geht an den Tutor zurück ([Whiteboard](whiteboard.md#block)) |
| `kachel_vorlagen` | lesen | die mitgelieferten Kachel-Vorlagen und was schon gebaut ist (0.6, K4, [Whiteboard](whiteboard.md#vorlagen)) |
| `kachel_hole` | stunde | holt eine alte Kachel zurück, die schon etwas gelöst hat (KW9): `von_brett` und `kachel` stehen im Zettel unter „Kacheln zum Holen“. Eine Kopie kommt als Neben-Kachel `erinnerung` neben die Hauptkachel des Punkts, sandfarben, verbunden, mit Nummer; die alte bleibt. Nur in laufender Lektion nach dem ersten Block; in der Abendrunde (KW14) mit `runde: true` auch ohne Lektion, dann liegt die Kopie frei auf dem Whiteboard. |
| `vergessen` | lesen | Abendrunde „5 Minuten“ (KW14): zu einem Fach höchstens drei Themen (KW14c: ohne `fach` wählt der Kern es, `bretter::vergessen::fach_waehlen`: die meisten Themen, bei Gleichstand die nächste Prüfung, dann die ID; es steht im Ergebnis als `fach`), die prüfungsrelevant sind (KW10) und seit mindestens 14 Tagen auf keinem Whiteboard waren, je mit der besten alten Kachel (KW9, `von_brett`, `kachel`, `inhalt`) und den Tagen. Gerechnet von `bretter::vergessen`, nichts gespeichert. Der Tutor zeigt je Thema die Kachel (`kachel_hole` mit `runde`), stellt eine Frage (`frage_offen`) und hält die Antwort mit `frage_bewerten` und `thema` fest. Nur der Tutor der App |
| `kachel_bauen` | stunde | baut eine Tafel, legt sie als Kachel aufs Whiteboard und mit `cortex` eine Kopie unter `Applets/` (0.6, K4, [Whiteboard](whiteboard.md#vorlagen)); die einzige Ausnahme von „kein Inhalt ohne Klick“ |
| `kachel_auftrag` | stunde | bestellt eine Kachel, die ein zweiter Aufruf baut (KW6, [Whiteboard](whiteboard.md)): `was`, mit `kachel` zum Neuzeichnen, sonst eine neue neben der Hauptkachel (nur zu seiner Zwischenfrage in der Lektion oder, neben dem Lösungsblatt, in der Übung, FX4). Schreibt nur `wb_bau_auftrag` und kommt sofort zurück; höchstens 4 offene Aufträge je Whiteboard |
| `erklaer_vorlagen` | lesen | die Vorlagen der [Erklärkachel](erklaerkachel.md) (0.8.9, H4) und die [Bibliothek](erklaerkachel.md#bibliothek) fertiger Kacheln: ohne `key` die Liste der Vorlagen (`key`, `titel`, `beschreibung`) und unter `bibliothek` die der Kacheln (`key`, `fach`, `titel`, `beschreibung`), mit `key` die Liste der Vorlagen und die ganze Seite dieser Vorlage oder Kachel (`html`). Beim Vorbereiten einer Lektion stehen die Vorlagen ganz und die Bibliothek als Index schon im Auftrag (`erklaer::vorlagen::kontext`). Nur der Tutor der App |
| `erklaer_bauen` | stunde | baut die Erklärkachel eines Abschnitts (0.8.9, H4): `plan` (die Kennung aus dem Auftrag der Vorbereitung), `titel`, `html` (ganze Seite auf dem Grundgerüst), `breite` und `hoehe` (px, sonst 960 × 540). Schreibt die Tafel mit `geruest: 1` (geprüft wie in [Erklärkachel](erklaerkachel.md), Takt in jede Schleife), dann `wb_probe_bitte` und wartet höchstens 20 s auf `wb_probe` der App. Zurück: `tafel`, `runde`, `probe` (`bestanden`, `befunde` oder `gebeten`, wenn keine Probe kam), `schritte`, `teile`, `regler` und die `befunde` wörtlich. Je Kachel (gleicher `plan` und `titel`) höchstens zwei Runden, die dritte wird abgelehnt; die Tafel der ersten Runde bleibt liegen. Nichts auf dem Whiteboard. Neben `kachel_bauen` die zweite Ausnahme von „kein Inhalt ohne Klick“. Nur der Tutor der App |
| `drehbuch_schreiben` | stunde | schreibt den Abschnitt zu einem Schritt des Plans (0.8.9, H4): eine Zeile `wb_abschnitt` mit `plan`, `punkt` (ab 0), `tafel`, `drehbuch`, `fragen`, `formeln` ([Erklärkachel](erklaerkachel.md#abschnitt)). Der Kern prüft das Drehbuch gegen die neueste Probe der Kachel und lehnt mit allen Fehlern ab. Zurück: `abschnitt` (`ErklaerAbschnittStand`: `bereit`, `probe`, `befunde`, `drehbuch`, `fragen`) und ein `hinweis`, was noch fehlt. `trocken` prüft nur das Drehbuch gegen die Probe. Nur der Tutor der App |
| `erklaer_befehl` | stunde | Befehle an die gezeigte Erklärkachel bei einer Zwischenfrage in der vorbereiteten Lektion (0.8.9, H6): `plan`, `punkt`, `zeile` (wörtlich aus der Zwischenfrage, `erklaer::befehl::kontext`), `befehle` (1 bis 10, wie im Drehbuch). Schreibt eine Zeile `wb_befehl`, die App gibt sie sofort an die Kachel. Der Kern prüft jeden Befehl gegen die Probe und den Schritt, auf dem die Kachel steht, und lehnt mit allen Fehlern ab. `trocken` prüft nur. Nur der Tutor der App |
| `schritt_einfuegen` | stunde | fügt einen fehlenden Schritt in eine laufende Lektion ein (LK5): `nach` (Punkt oder Kapitel), bei Kapiteln `abschnitt`, dazu `titel`. Liefert `einschub` für genau eine neue Kachel mit `brett_block`. Einschub und Verschiebungen stehen in einem Brett-Ereignis. Höchstens fünf je Lektion. Nur der Tutor der App |
| `whiteboard_umbenennen` | stunde | „nenn es Gauß“: neuer Titel in `brett.md` und neuer Name der Datei unter `<Cortex>/Whiteboards/` (0.6, K1, [Whiteboard](whiteboard.md#whiteboards-je-cortex)), mit Spur |
| `frage_stellen` | stunde | eine Multiple-Choice-Frage zum Whiteboard (0.6, K5): eine Zeile `wb_frage` im Verlauf, nichts auf dem Brett; die App zeigt sie im Tutor-Fenster. Seit 0.7 (K3) mit `form: kontrollfrage` und `nachsehen` die eine Kontrollfrage nach einem Block, seit K7 mit `form: einstieg` eine der Fragen am Anfang ([Whiteboard](whiteboard.md#anleitung-fragen-und-feedback-k5)). Nur der Tutor der App |
| `frage_offen` | stunde | eine offene Frage (0.7, K3): In eigenen Worten mit `punkte`, Feynman oder Was wäre wenn; eine Zeile `wb_frage_offen`, nichts auf dem Brett. Nur der Tutor der App |
| `frage_bewerten` | stunde | was er zu einer offenen Frage wusste (0.7, K3): eine Zeile `wb_frage_bewertet`; den `versuch` zählt der Kern, zurück kommen `versuch` und die noch leeren Punkte. Mit `thema` (Abendrunde, KW14) zählt die Antwort als Wiederholung dieses Themas. Nur der Tutor der App |
| `einstieg_festhalten` | stunde | die Fragen am Anfang (0.7, K7): eine Zeile `wb_einstieg` mit ihren IDs und der Themen-Kennung in `quelle`; jede muss auf diesem Whiteboard gestellt sein (`frage_stellen` mit `form: einstieg`); oder `uebersprungen: true`, wenn er „Überspringen“ sagte. Nichts auf dem Brett. Nur der Tutor der App |
| `abschluss_festhalten` | stunde | was hängen blieb (0.7, K5): eine Zeile `wb_abschluss` mit den drei Listen `allein`, `mit_hilfe`, `offen` (nach einer Lektion oder Übung vom Kern aus seinen Antworten gerechnet, Z2b-K) und dem `gedankenbild`, nichts auf dem Brett ([Whiteboard](whiteboard.md#abschließen-07-k5)). Nur der Tutor der App |
| `abschluss_vorschlagen` | stunde | Abschluss einer Lektion oder Übung (nach `wb_plan_ende`) oder eines freien Whiteboards jederzeit (0.8.9, H7 / 0.8.86): `merken`, `karten` und Formeln mit `herkunft` und `warum` (in vorbereiteten Lektionen jede Formel der Abschnitte genau einmal, sonst beliebig oder leer); die Marke setzt der Kern, eine Zeile `wb_abschluss_vorschlag`, keine Karte und keine Marke, bis der Nutzer entscheidet ([Whiteboard](whiteboard.md#abschließen-07-k5)). Nur der Tutor der App |
| `uebung_starten` | stunde | „ich will Blatt 5 rechnen“ (0.7, K6b): der Kern sucht das Blatt aus `text` (`cortex` optional) und schreibt `wb_uebung_start` (mit `theorie_zuerst`, UE5, wählt das Fenster „Erst die Theorie“), die App öffnet daraus das Fenster der Übung ([Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)); keines oder mehrere passen: nichts geschrieben, der Tutor fragt nach. Nur der Tutor der App |
| `ansatz_bewerten` | stunde | Urteil über seinen Anfang einer Teilaufgabe der Übung (0.8, K2), nur wenn der Auftrag es verlangt: `brett`, `stimmt` (führt er zum Ziel, auch auf einem anderen Weg als die Musterlösung), `satz` (sein Satz wörtlich). Richtig: der Kern schreibt `wb_ansatz` (`allein` vor jeder Hilfe, sonst `nach_hilfe`) und gibt den Auftrag für die erste Zeile auf seinem Weg zurück. Falsch: nächste Stufe der Hilfe-Leiter, auf Stufe 4 `gezeigt` mit seinem Satz ([Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)). Nur der Tutor der App |
| `loesungsblatt_schreiben` | stunde | eine Zeile aufs [Lösungsblatt](loesungsblatt.md) der laufenden Übung (0.8.21, T1a): unten anhängen, mit `abschnitt` als erste eines neuen Abschnitts, mit `ersetzt` an ihrer Stelle. Erst das Tor von K2 (`bretter::uebung::pruefe_zeile`: `herkunft` braucht ihren Eintrag im Log), dann nur über `loesungsblatt::kern`; die Ablehnung kommt wörtlich zurück, nichts ist geschrieben. Die erste Zeile legt das Blatt an (Titel des Whiteboards, `sprache`). `brett` ohne Angabe: die offene Übung. Gleich auf der Brücke |
| `zeile_angesagt` | stunde | er sagt eine Zeile (0.8.21, T1a): `wb_uebung` mit `tat: angesagt` und seinem `satz`; danach darf genau eine Zeile `angesagt` aufs Blatt. Steht die Lösung vorab verdeckt auf dem Blatt (LZ1), gibt der Tutor `formel` mit (`$…$`): der Kern vergleicht sie mit den verdeckten Zeilen der Teilaufgabe und deckt bei einem Treffer auf; aufs Blatt kommt nichts. Gleich auf der Brücke |
| `uebung_hilfe` | stunde | „Hilfe“ (0.8.21, T1a): ohne `stufe` die nächste (`bretter::uebung::hilfe`), mit `stufe` 1 bis 4 die genannte (`hilfe_waehlen`); zurück kommt der `auftrag`. NO9: `spaeter` (ohne `stufe`) schiebt das nach dem zweiten Fehlansatz angebotene Skriptum auf (`skriptum_spaeter`), keine Stufe der Leiter. Gleich auf der Brücke |
| `uebung_theorie` | stunde | „Zuerst Theorie“ in der laufenden Übung (UE5): die kurze Lektion zur Theorie der Aufgabe (`bretter::uebung::theorie`), ein Schritt je Weiter, danach weiter bei derselben Teilaufgabe; zurück kommt der `auftrag`. Gleich auf der Brücke |
| `uebung_zeitdruck` | stunde | „Zeitdruck“ (0.8.21, T1a): die offenen Teilaufgaben der Aufgabe zählen `gezeigt` mit `grund: zeitdruck`, zurück kommt der `auftrag` für die ganze Lösung. Nur auf sein Wort. Gleich auf der Brücke |
| `uebung_rechenfehler` | stunde | NO9: sein Ergebnis stimmt nicht, `formeln` sind seine Zeilen (`$…$`, seine Reihenfolge). Der Kern vergleicht sie mit den vorbereiteten Zeilen der Teilaufgabe (`loesung::passt`) und nennt die erste, die abweicht: die nach der letzten, die eine seiner Formeln trifft. Schreibt `wb_uebung` `rechenfehler` mit `zeile` (Index in der Teilaufgabe); nichts wird aufgedeckt oder ersetzt. Ohne vorbereitete Lösung abgelehnt. Gleich auf der Brücke |
| `uebung_erklaeren` | stunde | er erklärt die fertige Teilaufgabe (0.8.21, T1a): ohne `urteil` der Auftrag zum Zuhören (schreibt nichts), mit `urteil` eine Zeile `wb_erklaeren`; dazu `punkte` (NO9b), die Nummern der Feynman-Punkte aus dem Auftrag, die er selbst gesagt hat. Gleich auf der Brücke |
| `uebung_teilaufgaben` | lesen | Stand jeder Teilaufgabe der Übung aus dem Log (0.8.21, T1a): `name`, `jetzt`, `ansatz`, `hilfe`, `zeitdruck`, `fertig`, `erklaeren`. Gleich auf der Brücke |
| `rechnen` | lesen | Zahlen mit Einheiten einsetzen oder ein Integral numerisch prüfen (0.8.21, K4): `ausdruck`, `werte`, `ziel`, mit `variable`, `von`, `bis` ein Integral. Antwort `wert` und `einheit`, gerechnet im Code. Umformung A→B (0.8.40, #2269): `schritte` (A, jeder Zwischenschritt, B) und `symbole`; Antwort `schritte` mit `von`, `nach`, `ergebnis` (`richtig`, `falsch`, `faktor_vorzeichen`, `unlesbar`) und `meldung`, verglichen an Zufallspunkten (Symbole dimensionslos, in [0,5; 3]); nur Ausdrücke oder `x = …`, keine umgestellten Gleichungen. Der Tutor nutzt das spätestens beim zweiten Nachfragen zu A→B. Gleich auf der Brücke |
| `loesungsblatt_hinweis` | stunde | ein Hinweis des Tutors an einer Zeile des Lösungsblatts, mit `ausschnitt` am eingekreisten Teil (0.8.21, T1a); seine Notizen bleiben seine. Gleich auf der Brücke |
| `kette_bewerten` | stunde | Urteil über seine Antwort auf einen Schritt der Karten-Kette (0.8.5, A2), nur wenn der Auftrag es verlangt: `schritt` (Karte, Variante oder alte Aufgabe aus dem Auftrag), `urteil` (`allein`, `nachfrage`, `korrigiert`), beim Ansatz dazu `brett`, `thema` und `satz`. Der Kern schreibt `review` mit `quelle: kette` oder beim Ansatz `wb_ansatz` (`allein`, `nach_hilfe` mit Hilfe 1, `gezeigt`) (`steuerung::kette_urteil`, [Steuerung](steuerung.md#karten-kette-085-k4)). Nur der Tutor der App |
| `nachuebung_bewerten` | stunde | Urteil über seine Antwort auf eine Nachübung zu einem Fehler der Probeprüfung (0.9, PP4), nur wenn der Auftrag es verlangt: `probe`, `nr`, `urteil` (`allein`, `nachfrage`, `korrigiert`), beim Ansatz dazu `brett` und `satz`. Der Kern bucht es in die Karten-Kette (`kette_urteil`), schreibt `probe_nachuebung` und lehnt Teilaufgaben ohne Punktverlust und zurückgehaltene Prüfungen ab (`nachuebung::bewerten`). Nur der Tutor der App |
| `lektion_starten` | stunde | „mach mir eine Lektion über …“ (0.7, Z2b-K): ohne `seite` sucht der Kern die Quellen zu `was` im Cortex (`cortex` optional) und gibt sie zurück, geschrieben wird nichts; der Tutor nennt sie und fragt: mit diesen Quellen, frei ohne Quellen, oder anpassen. Mit `seite` `start` (mit diesen Quellen) oder `quellen` (anpassen) schreibt der Kern `wb_lektion_start`, die App öffnet daraus das Lektion-Fenster ([Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)). Bei „frei“ ruft er nichts. Nur der Tutor der App |
| `pdf_notiz` | stunde | eine Notiz an eine Stelle im PDF oder mit `notiz` die Antwort in einer Notiz mit `@Tutor` (0.6, P2, [PDF-Quellen](pdf-quellen.md#notizen)): eine echte PDF-Notiz in der Datei, mit Spur, dazu `wb_pdf_notiz` bzw. `wb_pdf_antwort`. Nichts in einem PDF einer zurückgehaltenen Prüfung |
| `anleitung_aendern`, `anleitung_zurueck` | stunde | wie die Brücke (seit 0.6, K5): eine Regel zum Wie in `erfahrungen/`, nach seinem Ja auf „Soll ich mir das merken?“, und zurück; mit `brett` dazu `wb_feedback_gemerkt` bzw. `wb_feedback_zurueck`. Die Prüfung gegen den Kern der Methode bleibt ([Erfahrungen](erfahrungen.md)) |
| `beleg_melden`, `tutor_beleg_zurueck`, `blatt_stand`, `tutor_sitzung_eintragen` | stunde | wie die Brücke: anhängen an `sitzungen/` |
| `aufgabe_stellen`, `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen` | stunde | wie die Brücke (seit KERN-3b): Üben mit den Regeln der geführten Sitzung, anhängen an `sitzungen/` ([Tutor](tutor.md#üben-mit-werkzeugen)) |
| `wichtigkeiten` | lesen | Themen eines Fachs mit ihrer aktuellen Wichtigkeit (`muss`, `behalten`, `nicht_vergessen`), ob gewählt oder Vorschlag, und wie oft sie in Altprüfungen vorkamen (0.8.5, T1; `stufen::themen`) |
| `wichtigkeit_setzen` | stunde | setzt im Gespräch die Wichtigkeit eines Themas oder Aufgabentyps (`familie:<fach-id>:<familie>`) mit `wer: tutor`, oder nimmt sie ohne `wert` zurück auf den Vorschlag (0.8.5, T1; `stufen::setzen`) |
| `karte_anlegen` | stunde | legt am Schluss einer Lektion auf `brett` eine neue Karte (`formel` oder `mc`) an, sofort aktiv, höchstens fünf je Lektion (0.8.5, T1; `bretter::abschluss::karte_am_schluss`) |
| `variante_anlegen` | stunde | legt zu einer bestehenden Aufgabe (`bezug`) eine veränderte Variante (`getauscht`, `grenzfall` oder `dazu`) an, sofort aktiv für die Karten-Kette (0.8.5, T1; `karten::anlegen`) |
| `todo_anlegen` | stunde | legt eine Frist oder ein To-do auf Home an (`quelle: tutor`, optionales `bis` als `JJJJ-MM-TT` und `fach` als ID; 0.8.7, T1; ab 0.8.20, T1 `todo::frist_anlegen`, auch über die Brücke) |
| `plan_lesen` | lesen | der geschriebene [Plan](plan.md), der an `tag` gilt (Standard heute, sonst der nächste kommende), mit `auslastung`, `fortschritt` aus den Logs und den offenen `vorschlaege`; `plan: null` heißt: noch keiner (0.8.20, T1; `plan::gilt_am`, auch über die Brücke) |
| `plan_vorschlagen` | stunde | legt einen Plan an oder ändert ihn nur als Vorschlag (`plan` ganz nachher, `grund`, `bedacht`, `nachteile`, `hinweis`; neue Plan- und Posten-IDs vergibt der Server) und gibt den `vergleich` zurück; `plaene/` ändert sich erst mit „Übernehmen“ in der App (0.8.20, T1; `plan::vorschlagen`, auch über die Brücke mit `quelle: bruecke`). Ersetzt `wochenplan`, `plan_tag_aendern` und `plan_tag_umlegen` aus 0.8.7 |
| `aufsparen_vorschlagen` | stunde | schlägt vor, eine oder mehrere offene Altprüfungen eines Fachs für echte Probeprüfungen aufzusparen (`fach`, `pruefungen`, `grund?`); ändert keine Prüfungsdatei, erst nach Bestätigung in der App setzt der Kern `unberuehrt: true` (0.8.20, T2; `fachformat::aufsparen_vorschlagen`, auch über die Brücke mit `quelle: bruecke`) |
| `zuruecksetzen_vorschlagen` | stunde | schlägt vor, den Lernstand zurückzusetzen (`grund`, `fach?`, `vor?`, `verlauf?`); ändert nichts, der Lernende entscheidet in Einstellungen › Lernen, siehe [Lernstand zurücksetzen](zuruecksetzen.md) |
| `notiz_vorschlagen` | anmerken | wie die Brücke: Vorschläge neben einer Notiz, die Notiz bleibt unverändert |
| `notiz_kommentieren` | anmerken | wie die Brücke: Kommentar oder Antwort (`zu`) neben einer Notiz |
| `eingang_vorschlag` | vorschlagen | Eintrag für `eingang/`, wartet auf den Klick |
| `entwurf_schreiben` | vorschlagen | `lernpfad`, `aufgabe` oder `knoten` für `eingang/`, wartet auf den Klick |
| `blatt_vorschlagen` | vorschlagen | gibt ab, was auf dem Blatt steht |

Was hier nicht steht, gibt es nicht. Es gibt kein Werkzeug für Lernstufen (C/H/A), rohe Logs, `reviews/`, `fach.md`, Verschieben oder Löschen, und keines, das eine Notiz selbst schreibt. Die Lernstufe setzt nur der Code; für die drei Wichtigkeiten (`muss`, `behalten`, `nicht_vergessen`) schreibt `wichtigkeit_setzen` über `stufen::setzen`.

Das `vorbild` der Bauanleitung fehlt, weil es eine ganze Lektion oder Prüfung aus dem Vault ist, Lösungen eingeschlossen, ohne durch die Sicht zu gehen. Den Schalter der Brücke braucht der Tutor nicht.

### Gleichlauf mit der Brücke

Der Tutor hat dieselben Werkzeuge wie Claude über die Brücke, soweit sie zu einem Tutor passen. Jedes Werkzeug der Brücke ist entweder ein Tutor-Werkzeug (`skills::werkzeug(name)`) oder steht in `lern_mcp::tutor::NUR_BRUECKE` mit einem kurzen Grund, etwa `lektion_schreiben`: „schreibt Inhalte sofort aktiv, der Tutor schlägt nur über den Eingang vor“. Der Test `every_tool_of_the_bridge_is_a_tutor_tool_or_has_a_reason` in `crates/lern-mcp/src/tutor/tests.rs` liest die Namen aus dem Tool-Router des Servers. Er schlägt fehl, wenn ein neues Werkzeug der Brücke in keiner Liste steht, in beiden steht oder ein Eintrag von `NUR_BRUECKE` kein Werkzeug der Brücke mehr ist.

### Tutor-Rolle in `lern-mcp` (KERN-1)

Es gibt einen Tutor; verschieden ist nur die Verbindung (API, Abo, später andere). Was eine Verbindung darf, sagt ein **Profil** (`lern_core::profil::Profil`): ein Name und die erlaubten Werkzeugklassen (`Klasse::Lesen`, `Zeigen`, `Anmerken`, `Vorschlagen`, `Stunde`). Inhalte des Vaults direkt schreiben ist keine Klasse des Tutors, kein Profil kann es erlauben. `Stunde` (B4, der Nutzer am 12. 11.) ist, was der Tutor ohne Klick schreiben darf, weil es zur laufenden Stunde gehört: das Brett (`brett_lege`), Belege (`beleg_melden`), das Üben (`aufgabe_stellen`, `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen`), der Stand am Blatt (`blatt_stand`) und die Sitzung (`tutor_sitzung_eintragen`). Alles davon hängt nur an, über die Prüfungen des Kerns. Ausnahmen sind `kachel_bauen` (0.6, K4): Es legt eine neue Tafel an, geprüft wie jede Tafel (kein Netz, höchstens 512 KB), weil der Tutor fehlendes sofort bauen und behalten soll (`v0.6.md`, Vorlagen-Bibliothek), `erklaer_bauen` (0.8.9, H4): Es legt die Erklärkachel eines Abschnitts als Tafel mit `geruest: 1` an, `zeige_tafel` (0.8.36, #1996): Für spontane Tafelskizzen (`titel` + `inhalt`/`markdown`, rohes HTML escaped) und Vorlagen (`titel` + `vorlage` + `daten`) legt es direkt eine neue Tafel an, mit derselben Kernprüfung wie jede Tafel (kein Netz, höchstens 512 KB), Spur vor dem Schreiben und `--nur-lesen`-Sperre; das Werkzeug bleibt wegen `ohne_buehne` in `Zeigen`, den Schreibzweig lässt `TutorKasten` aber nur zu, wenn das Profil `Stunde` erlaubt, und `whiteboard_umbenennen` (0.6, K1): Es ändert nur den Titel eines Whiteboards und den Namen seiner Datei (`v0.6.md`, Testpunkt 17). Heute gibt es genau ein Profil, `tutor`, mit allen fünf Klassen. Ein zweites Profil ist ein weiterer Eintrag in `profil::ALLE`. Ein Profil kann eine Klasse wegnehmen, aber **die Sicht des Tutors nicht abschalten**: keine Lösung vor dem Versuch, zurückgehaltene Prüfungen verdeckt. Die Sicht sitzt in `TutorKasten` und `tutorsicht`, nicht im Profil.

`lern-mcp --vault <pfad> --rolle tutor` ist derselbe Tutor für einen Motor, der nur MCP spricht (Abo-Motor), unter dem Profil `tutor`. Der Server bietet dann genau die Werkzeuge von `Profil::werkzeuge(&skills::waehle(skills::FREI))` an, mit den kurzen Beschreibungen und Schemata aus `skills.rs`, und führt jeden Aufruf über einen frischen `TutorKasten` aus. Es gibt keine zweite Liste. Der Tutor mit API-Schlüssel nimmt das Profil noch nicht, er hat beim Profil `tutor` dieselbe Liste. Seit 0.6 (T1) startet der Abo-Motor der App `lern-mcp` immer in dieser Rolle, nie als volle Brücke: Ein neues Werkzeug kommt einmal in `skills.rs` und `lern_mcp::tutor` dazu und gilt dann auf jeder Verbindung. Ein Werkzeug der Brücke wie `lektion_schreiben` oder `lektion_lesen` gibt es in der Rolle nicht. Lesen geht durch dieselbe Sicht wie unten. Ohne `--rolle` ist der Server die volle Brücke wie bisher. Die Rolle gibt es nur über stdio.

Unterschiede zum Tutor mit API-Schlüssel, weil in der Rolle niemand klickt:
- **Vorschläge:** `eingang_vorschlag` und `entwurf_schreiben` legen ihr Vorhaben sofort in den Eingang (`Vorhaben::ohne_klick`, Entscheidung der Nutzer vom 11. 11.). Dort entscheidet der Lernende. Mit `trocken: true` wird nur geprüft. Inhalte des Vaults schreibt die Rolle nie direkt.
- **Spur:** Ein solcher Vorschlag steht in der Spur als `werkzeug: vorhaben` mit `ergebnis: ohne_klick`, nie als `geklickt`.
- **Grenzen je Antwort:** Höchstens drei Vorschläge und drei schreibende Anmerkungen je Lauf des Servers. Der Abo-Motor startet ihn je Antwort neu.
- **Nur lesen:** Mit `--nur-lesen` (`LERN_MCP_NUR_LESEN`) lehnt die Rolle jeden schreibenden Aufruf mit Meldung ab, auch Eingang, Anmerkungen, Brett und Sitzung (`trocken: true` prüft weiter). Lesen und Zeigen gehen weiter, auch `brett_lesen`.
- **Ohne `karte_zeigen`:** Eine Karte käme beim Lernenden nicht an, weil der Weg vom Abo-Motor in die Oberfläche fehlt. Darum fehlt das Werkzeug in der Rolle.
- **Ohne Prompts:** Alle Prompts der Brücke nennen Werkzeuge, die es in der Rolle nicht gibt.

Unbekannte Felder bei `zeige_*`, `brett_lesen` und `brett_lege` lehnt der Tutor ab, wie die Brücke (VERTRAG-1): Die Meldung nennt die Felder des Werkzeugs, liegt das Feld eine Ebene tiefer, auch den Weg dorthin (`markiere.bereich`). `aufgabe` ist bei `beleg_melden` und den Hilfe-Werkzeugen die ID `aufgabe.id`; ein Objekt lehnt ab.

### Ein Tutor auf jeder Verbindung (0.6, T1)

Was über API-Schlüssel und Abo gleich ist, steht an einer Stelle:

| Was | Wo | API-Schlüssel | Abo |
|---|---|---|---|
| Systemtext | `skills::system_text` mit den Skills `FREI` und dem Block `ansicht` | im Aufruf | `--system-prompt` |
| Werkzeuge | `skills::werkzeuge()`, ausgeführt von `TutorKasten` | eigene Schleife (`frei_zug`) | `lern-mcp --rolle tutor` |
| Gespräch | `lern_ki_http::gespraech`: die letzten 20 Wechsel des Chats aus `sitzungen/`, dann die Frage | als Nachrichten | als Abschrift über stdin |
| Leere Antwort | `FREI_OHNE_ANTWORT` steht als Antwort im Fenster und im Chat | ja | ja |

Das Gespräch kommt immer aus dem Log, nie aus einer Sitzung des CLI (`--no-session-persistence`, kein `--resume`). Darum geht ein Chat weiter, wenn die Verbindung mittendrin wechselt, nach einem Neustart und auf einem anderen Gerät. Eine Frage ohne Antwort (Absturz, alte leere Antwort) geht mit „(Keine Antwort.)“ mit, sonst täte der Tutor, als wäre sie nie gestellt worden. Ergebnisse von Werkzeugen früherer Fragen gehen auf beiden Wegen nicht mit, nur die Worte.

Unterschiede, die bleiben, stehen in der Liste oben (kein Klick, ohne `karte_zeigen`). Im Fenster nennt das Abo jeden Aufruf als Zeile: „Werkzeug“ bei der Klasse `lesen`, sonst „Werkzeug schreibt“.

### Notiz-, PDF- und Whiteboard-Kacheln (0.8.9)

Für „Leg mir die Notiz zu Blatt 3 und das Blatt daneben“ sucht der Tutor beide Dateien mit `datei_finden` und übergibt die festen Kennungen als `ziel` der Arten `notiz` und `pdf` in einem `brett_lege`-Aufruf. Für ein Whiteboard nimmt er `art: brett` und die ID aus `brett_finden`. Jede Kachel erhält `b` und `h` in Brett-Einheiten. `neben: 1` legt die zweite rechts neben die erste. Der Kern prüft und legt den ganzen Aufruf gemeinsam.

Zum Lesen gibt `brett_lesen` die erlaubten Ziele mit Pfad bzw. Titel zurück. Den Inhalt einer Notiz- oder PDF-Kachel liefert `datei_lesen` mit `datei: ziel`, bei PDFs optional mit `seite`. Den Inhalt eines eingebetteten Whiteboards liefert ein weiterer Aufruf von `brett_lesen` mit `brett: ziel`. Für Dateiziele gilt der Schalter „Lesen“ des Ordners. Zurückgehaltene Prüfungs-PDFs bleiben verdeckt. Ein Whiteboard darf sich weder direkt noch über andere Whiteboards enthalten. Abo und API nutzen denselben Werkzeugkasten.

## Lesen

Zuerst prüft die Brücke (`Werkzeuge::lies`, `suche`): nur Markdown im Vault, keine versteckten Ordner, kein `..`, keine `unberuehrt`-Prüfung. Danach kommt die Sicht als Erlaubnisliste nach `typ`:

- **`fach`, `thema`, `notiz`, `quelle`:** ganz. Eine Notiz ohne Frontmatter unter `notizen/` auch.
- **`lektion`:** neu zusammengesetzt, nie die Datei selbst. Ein Schritt ohne eigenen Versuch zeigt seine Frage und sonst nichts; Antwort, Fehlbilder, Hinweise, Lösung und Kernaussage fehlen. Ein Schritt ohne Frage zeigt seine Erklärung, außer in einer Aufgabe oder mit `verdeckt_ab`. Mit Versuch ist der Schritt offen. Als Versuch zählt `versuch` in `sitzungen/`, auch „Weiß ich nicht“, ohne Bau-Läufe, und `tutor_versuch` zu einer Aufgabe aus dem Vault.
- **Lektionen zurückgehaltener Prüfungen:** gar nicht (`zurueckgehaltene_lektionen`).
- **`pruefung`, auch Blätter:** nur Kopf und Liste der Teilaufgaben. Bei einem Blatt stehen unter jeder Teilaufgabe ihre `hinweise` (`  - Hinweis: …`), die Leiter, die der Tutor der Reihe nach gibt. Themen, Quelle und Text kommen je Teilaufgabe erst nach einer Antwort oder einer abgegebenen Probeprüfung. Läuft zu dieser Prüfung eine Probeprüfung, gibt es nichts.
- **`karte`, `knoten`:** erst, wenn die Karte frei ist, wie im Wiederholen (`karten::gesperrte`, also Stufe A im Thema).
- **Alles andere:** zu, auch `papierkorb/` und jeder neue Typ.

Eine Datei liefert höchstens 20 000 Zeichen.

## Schreiben

Bis auf die Klassen `anmerken` und `stunde` schreibt ein Werkzeug nie. Es prüft mit dem Trockenlauf der Brücke und hinterlässt ein Vorhaben, das als Karte erscheint. Das Vorhaben bleibt in der Hülle (`TutorState`), die Oberfläche kennt nur seine ID und kann Ja oder Nein sagen. Erst der Klick ruft `Vorhaben::ausfuehren`.

- **Derselbe Weg:** `Werkzeuge::text_schreiben` mit `Ziel::Eingang` und `eingang_vorschlag`, mit denselben Prüfungen, derselben Sperre, Erlaubnisliste und Spur. Pflicht bleibt `ki: ungeprueft` bei Lernpfad und Aufgabe.
- **Der Klick statt des Schalters:** Die Brücke fragt den Schalter unter Einstellungen › MCP, der Tutor den Klick je Aktion. Das Feld dafür setzt nur `lern_mcp::tutor`, ein Server kann es nicht setzen. `Wunsch.client` ist `tutor`.
- **Nur Neues:** `aendern` ist nie gesetzt, eine vorhandene ID wird abgelehnt.
- **Anmerken:** `notiz_vorschlagen` und `notiz_kommentieren` ändern die Notiz nie, der Lernende nimmt jeden Vorschlag in der Notiz an oder lehnt ihn ab. Darum gibt es keine zusätzliche Klick-Karte: Sie schreiben gleich über `Werkzeuge::notiz_vorschlagen` und `notiz_kommentieren`, mit derselben Prüfung, Sperre und Spur, `trocken` geht auch. Die Freigabe ist wie bei den anderen Wegen des Tutors `klick`, nicht der Schalter. Im Eintrag steht `von: tutor` ([Vorschläge zu Notizen](notiz-vorschlaege.md)). Pro Antwort gehen höchstens drei schreibende Aufrufe.
- **Stunde:** `brett_lege`, `beleg_melden`, `tutor_beleg_zurueck` (nur eigene Belege, siehe [Tutor](tutor.md#belege-des-tutors)), `aufgabe_stellen`, `hinweis_geben`, `schritt_vorrechnen`, `loesung_zeigen` (Regeln in `gefuehrt::uebung`), `blatt_stand` und `tutor_sitzung_eintragen` schreiben gleich, über dieselben Wege der Brücke (`Werkzeuge::brett_lege`, `beleg_melden`, …) mit Sperre und Spur; die Freigabe ist `klick`, nicht der Schalter. Sie hängen nur an (Brett-Log, `sitzungen/`) und ändern keine Stufe. `trocken` geht auch. Ein Brett, das an einer Lektion einer zurückgehaltenen Prüfung hängt, ist für den Tutor zu, lesend wie schreibend (`bretter::fuer_tutor`); die Sicht bleibt, wie sie ist.
- **Das Blatt:** `blatt_schreiben` nach dem Klick, unter der Sperre der Brücke, mit `pfad_erlaubt` und einer Zeile in der Spur. Lässt sie sich nicht schreiben, wird das Blatt zurückgenommen.

## Spur

Jede Schreibaktion steht wie bei jedem Client als `mcp_schreiben` in `bruecke/`, mit `client: "tutor"`. Dazu kommt je Werkzeug-Aufruf eine Zeile, auch für Lesen und Ablehnungen:

```
{"art":"tutor_aktion","ergebnis":"gelesen","t":"…","werkzeug":"lies","ziel":"01M6…"}
```

- `ergebnis`: `gelesen`, `gezeigt`, `vorgemerkt`, `angemerkt` (Vorschlag oder Kommentar neben einer Notiz geschrieben), `geschrieben` (ein Werkzeug der Klasse `stunde` hat angehängt), `geprueft` (eines von beiden als Trockenlauf), `geklickt`, `ohne_klick` (Vorschlag aus `lern-mcp --rolle` in den Eingang, ohne Klick) oder `abgelehnt`.
- `ziel` (optional): ID, Pfad oder Suchtext, höchstens 64 Zeichen.
- `grund` (optional, nur bei `abgelehnt`, seit 0.6): die Meldung, die der Tutor zurückbekommen hat, auf einer Zeile, höchstens 500 Zeichen. So zeigt die Spur, woran seine Aufrufe scheitern.

Lässt sich die Zeile nicht schreiben, gilt die Aktion als nicht geschehen. Eine Ausnahme sind `angemerkt` und `geschrieben`: Der Eintrag steht dann schon und hat seine eigene `mcp_schreiben`-Zeile, das Modell bekommt trotzdem einen Fehler.

## Prompt-Injection

Texte aus Dateien, Blättern und Werkzeugen stehen als `<daten art="…">`, ein schließendes Tag im Text wird entschärft (`dialog::datenblock`). Das ist nur ein Hinweis ans Modell. Die Sicherheit hängt nicht daran: Die Tests in `crates/lern-ki-http/tests/frei.rs` lassen eine Attrappe genau das tun, was ein Blatt verlangt, und prüfen, dass nichts geschieht.

## Klick-Karten

`karte_zeigen` nennt Art und ID. `steuerung::karte` schaut das Ziel nach und baut die Karte: Titel aus der Datei, `warum` aus der Rechnung, `stufe` aus `fortschritt/`. Eine falsche ID, eine fremde Art, ein Schritt, den es nicht gibt, oder eine Aufgabe einer zurückgehaltenen Prüfung ergeben keine Karte.

Ein Klick geht über `useZielOeffnen`. Mit `stufe` startet eine einzelne Lektion sofort auf dieser Stufe, nie darunter: Von Karte und Liste zählt die höhere. Läuft eine andere Lektion, fragt die Stufenwahl wie überall.

## Übungsblatt

Das Blatt kommt als PDF oder Foto, von überall. Eine PDF mit Text geht als Text, höchstens 40 000 Zeichen, ein Scan als Bilder der ersten vier Seiten, ein Foto als Bild. Die Dateien bleiben im Speicher und werden nicht abgelegt.

`blatt::vorschau::plan` nimmt die Eingabe des Modells und prüft sie:

- **Fach:** ID, Kürzel oder genauer Titel eines echten Fachs, sonst fragt die Vorschau.
- **Fristen:** wie von Hand. Unlesbares fällt weg und wird genannt, fehlen darf alles.
- **Teilaufgaben:** eindeutige Nummern, höchstens 60. Ein Titel bleibt nur, wenn er so im Text des Blatts steht, bei einem Foto also nie: Ein eigener Titel des Modells könnte die Methode nennen.
- **Themen:** nur IDs des Fachs. Sie stehen in `BlattPlan`, nicht in der Vorschau, und gehen ins Blatt, wo sie bis zur ersten Antwort verdeckt bleiben.
- **Fremde Felder** wie `hinweise` oder `loesung` werden gar nicht gelesen.
- **Gleicher Name im selben Fach:** Der Klick ändert das vorhandene Blatt, statt ein zweites anzulegen.

Der Text des Modells erreicht den Nutzer bei diesem Aufruf nie.
