# Schreiben (Schreib-Coach, 0.8.30)

Ergänzt `docs/FORMAT.md`. Rein additiv, die Schema-Version bleibt 1: Ältere Versionen kennen den Log-Ordner `schreiben/` nicht und lassen ihn liegen; ein Auftrag ist für sie eine Notiz wie jede andere.

Der Coach ist eine Schicht über einer normalen Notiz. **In der Notiz steht nur des Nutzers Text**: keine Marke, kein Hinweis, kein Feld vom Coach. Marken, Stand der Punkte und die Liste zum Üben rechnet der Kern, sie werden nie gespeichert (Regel 7). Gespeichert werden nur der Auftrag als eigene Datei und die Ereignisse unten.

## Der Text
Eine Notiz nach [Notizen](notizen.md), `typ: notiz`, irgendwo unter `notizen/`. „Schreiben“ öffnet dieselben Dateien wie „Notizen“. Es gibt kein Feld, das einen Text als „Schreiben“ kennzeichnet; welche Texte zuletzt offen waren, steht in den Ereignissen `schreib_sitzung`.

## Auftrag
Was ein Text können muss: der Aufgabentext, die Punkte, auf die zu achten ist, und was sich zählen lässt. Eine eigene Datei, damit der Text sauber bleibt und Claude den Auftrag über `lern-mcp` lesen kann wie jede Notiz (`suche`, `lies`).

Ort: im selben Ordner wie der Text, `notizen/…/<id>-<slug>.md`, als Notiz mit dem Feld `auftrag_zu`. Der Slug kommt wie immer aus dem Titel; die App nennt den Auftrag „Auftrag: <Titel des Texts>“. Ist der Text eine Markdown-Datei in Dateien (NO10), liegt der Auftrag in `notizen/` und heißt nach dem Dateinamen ohne `.md`.

```markdown
---
id: 01JK…
typ: notiz
schema: 1
titel: "Auftrag: Hausübung 4"
auftrag_zu: 01JH…
woerter_min: 300
woerter_max: 800
faellig: 2027-01-25
---
## Aufgabe

Schreiben Sie einen wissenschaftlich argumentativen Text zu einem Thema Ihrer Wahl. …

## Punkte

- Forschungsfrage am Anfang, mit Grund, warum sie interessant ist
- Stärksten Einwand aufgreifen und entkräften
- Zusammenhängender Fließtext, keine Auflistung
```

Felder (Pflicht wie bei jeder Notiz: `id`, `typ`, `schema`, `titel`):
- **`auftrag_zu`** (ID, Pflicht für einen Auftrag): die Notiz mit dem Text, oder die feste `kennung` einer Markdown-Datei in Dateien. Die Kennung bleibt beim Umbenennen und Verschieben gleich, darum wandert der Auftrag mit, ohne dass sich das Format ändert. Daran erkennen Programme einen Auftrag. Pro Text gilt ein Auftrag; liegen mehrere mit derselben `auftrag_zu`, gilt der mit der größten `id` (der jüngste), die anderen werden übergangen.
- **`woerter_min`**, **`woerter_max`** (ganze Zahlen ≥ 0, optional): verlangte Länge. Fehlt eine Grenze, gilt sie nicht. Gezählt wird nur vom Kern, ohne KI und ohne einen Abschnitt „Literaturverzeichnis“ (welche Überschriften dazu zählen, legt der Kern fest).
- **`faellig`** (`JJJJ-MM-TT`, optional): Abgabetermin.

Text:
- **`## Aufgabe`**: der Aufgabentext, so wie er gekommen ist. Optional.
- **`## Punkte`**: die Punkte, je ein Listenpunkt (`- `) auf einer Zeile, in der Reihenfolge der Liste. Ein Punkt hat keine ID; er ist sein Text. Ändert der Nutzer einen Punkt, ist es ein neuer Punkt. Was zählbar ist (Wörter, Termin), steht in den Feldern, nicht als Punkt; die App zeigt es trotzdem in der Liste.
- Alles andere im Text wird nicht gelesen und bleibt beim Speichern erhalten.

„Aus einem anderen Text übernehmen“ legt einen neuen Auftrag mit neuer `id` an und kopiert Punkte und Zählbares; der alte bleibt, wie er ist.

Ob ein Punkt erfüllt ist, steht nie in der Datei. Die Wörter rechnet der Kern bei jedem Lesen, das Urteil der KI steht im Ereignis `auftrag_geprueft`.

## Log `schreiben/`
Logs nach Regel 6: `schreiben/<geraet>-<JJJJ-MM>.jsonl`, nur anhängen, Schlüssel sortiert, eine Zeile pro Ereignis, in Git. Der Ordner steht in `vault::LOG_FOLDERS`. Jedes Ereignis trägt `t`, `geraet` und `art`; `notiz` ist die ID des Texts.

| `art` | Felder | Wann |
|---|---|---|
| `schreib_sitzung` | `notiz`, `dauer_s`, `woerter_vorher`, `woerter_nachher`, `stufe` | beim Schließen eines Texts. `stufe` ist `aus`, `woerter` oder `saetze`, die zuletzt eingestellte. |
| `schreibfehler` | `notiz`, `falsch`, `richtig`, `versuche`, `loesung_gezeigt`, `schnell`? | wenn eine Marke der Rechtschreibung gelöst ist. `versuche` ≥ 1 zählt die Bestätigungen bis zur richtigen Schreibung, `loesung_gezeigt` ist `true`, wenn die Lösung dastand. `schnell: true` (seit 0.8.31): Der Coach hat das Wort in der Stufe „Schnell“ selbst verbessert; fehlt es, war es seine Hand. |
| `schnell_an` | `notiz` | er hat die Stufe „Schnell“ für diesen Text eingeschaltet (seit 0.8.31): Ab hier setzt der Coach seine Lösungen selbst ein. |
| `ueberdacht` | `notiz`, `anmerkungen`, `vorschlaege`, `angenommen`, `abgelehnt`, `selbst_geloest` | nach einem Durchgang „Überdenken“, wenn der Text geschlossen oder neu überdacht wird. Alles ganze Zahlen ≥ 0. |
| `auftrag_geprueft` | `notiz`, `auftrag`, `erfuellt`, `offen`, `unklar`, `punkte`, `stand` | nach „Überdenken“ mit Auftrag. `auftrag` ist die ID der Auftrag-Datei, die drei Zahlen zählen die Punkte in `punkte` (nur die inhaltlichen; Wörter und Termin zählt die App, nie die KI). `punkte` ist eine Liste `{punkt, stand, frage?}`: `punkt` der Text des Punkts, `stand` `erfuellt`, `offen` oder `unklar`, `frage` die kurze Frage des Coachs. `stand` ist der Stand des Texts, den die KI gelesen hat (wie ihn `notizen` beim Lesen liefert): Ein Urteil gehört zu einer Fassung des Texts. |
| `wort_vorschlag` | `notiz`, `wort`, `angenommen` | Ja (`true`) oder Nein (`false`) zu einem Wort, das die Stufe „Sätze“ an einen anderen Platz im Satz schieben würde (seit 0.8.31), in jeder Stufe, nicht nur in „Überdenken“. |
| `wort_geuebt` | `richtig`, `gewusst` | ein Wort in „Üben“ abgefragt (seit UI5b): `richtig` wie es gezeigt wurde, `gewusst` ist `true`, wenn er es aus dem Kopf richtig geschrieben hat. Ohne `notiz`, es gehört zu keinem Text. |
| `eigenes_wort` | `wort` | der Nutzer sagt „Das Wort stimmt“. |
| `eigenes_wort_weg` | `wort` | er nimmt es in den Einstellungen wieder heraus. |

```
{"art":"schreibfehler","falsch":"Stopuhr","geraet":"tower","loesung_gezeigt":false,"notiz":"01JH…","richtig":"Stoppuhr","t":"2026-12-04T10:12:03.120+01:00","versuche":1}
{"art":"eigenes_wort","geraet":"tower","t":"2026-12-04T10:13:40.002+01:00","wort":"Schrödingergleichung"}
```

### Nur gerechnet (Regel 7)
Wörter und Punkttexte werden verglichen, nachdem sie getrimmt und in Unicode-NFC gebracht sind (wie die Wortliste). Haben zwei Ereignisse dasselbe `t`, gilt die spätere Zeile im Log.
- **Eigene Wörter:** je `wort` (verglichen wie oben) gilt das jüngste Ereignis nach `t`; ist es `eigenes_wort`, ist das Wort eigenes. Als Log statt als Datei, damit zwei Geräte beim Sync nie dieselbe Datei ändern.
- **Wörter zum Üben:** je Paar `falsch` → `richtig` die Zahl der `schreibfehler` und wie viele davon mit `loesung_gezeigt`. Zeilen mit `schnell: true` zählen getrennt (`schnell`), nicht in dieser Zahl. Dazu je `richtig` `geuebt`: wie oft `wort_geuebt` mit `gewusst: true` in Folge seit dem letzten `schreibfehler` dieses Worts; `gewusst: false` und ein neuer `schreibfehler` setzen sie auf 0. Geübte Wörter stehen hinten, ab 2 (`GEUEBT_RAUS`) fällt das Wort aus der Liste, bis es wieder falsch geschrieben wird.
- **Stand des Auftrags:** je Punkt das jüngste `auftrag_geprueft` desselben `auftrag`, in dem der Punkt mit genau diesem Text vorkommt. Ein Punkt ohne solches Ereignis ist ungeprüft. Ist der Text seit dem Urteil geändert (anderer `stand`), bleibt das Urteil stehen, gilt aber als veraltet, bis neu überdacht wird. Der Punkt mit den Wörtern kommt immer aus dem Zählen, nie aus dem Log.
- **Zuletzt geöffnet:** die Texte der jüngsten `schreib_sitzung`, neueste zuerst.

Unbekannte Felder und Arten werden übergangen. Eine kaputte Zeile kostet nur sich (Regel 6).

## KI-Aufrufe
Wie jeder bezahlte Aufruf in `ausgaben/` (`art: "ki"`, siehe `docs/FORMAT.md`), mit eigenem `zweck` je Aufrufart:
- `schreiben_woerter`: unbekannte Wörter freigeben oder richtig schreiben.
- `schreiben_satz`: ein fertiger Satz in der Stufe „Sätze“; in der Stufe „Schnell“ mit eigener Anweisung (`schreiben-schnell.md`), die zusätzlich `klar` kennt: eine klarere Fassung einer holprigen Stelle in seinen Worten. Der Kern nimmt sie nur, wenn sie nicht die Stelle selbst ist und höchstens etwa doppelt so lang (wie die Fassung bei „Überdenken“).
- `schreiben_ueberdenken`: „Überdenken“, der ganze Text mit Auftrag.
- `schreiben_punkte`: „Punkte vorschlagen“ aus dem Aufgabentext.

Gebaut in `lern_core::schreiben::aufrufe` (was das Modell sieht, Prüfung der Antwort) und `lern-ki-http` (`schreiben.rs`, Aufruf und Kosten). Die Anweisungen liegen als Dateien in `crates/lern-core/src/ki/` (`schreiben-woerter.md`, `-satz.md`, `-schnell.md`, `-ueberdenken.md`, `-punkte.md`); eine Datei `prompts/tutor/<name>.md` im Vault ersetzt sie. Je Aufruf ein Werkzeug mit fester Antwortform, `tool_choice: auto`.
- **Code vor KI:** Das Modell nennt nur Textstellen und Worte. Die Stelle (UTF-16 im Satz oder im Text), das Zählen, die Menge und die Form prüft der Kern. Was sich nicht im Text finden lässt (Stelle, Satz, Punkt des Auftrags), wird verworfen; eine Stelle muss im Satz oder Text genau einmal stehen, sonst weiß der Kern nicht, welche gemeint ist, nicht die Antwort. Ein Urteil über einen Punkt kommt nur für Punkte, die der Auftrag hat; ein erfüllter Punkt hat nie eine Frage. Die Wortzahl zählt der Kern, nie die KI.
- **Grenzen je Aufruf:** höchstens 60 Wörter, 6 Funde je Satz, 20 Anmerkungen, 5 Verschiebungen (zwei verschiedene ganze Sätze, die die Reihenfolge wirklich ändern), 10 Punkte, ein Text bis 60 000 Zeichen.
- Passt die Antwort nicht, ist der Aufruf trotzdem bezahlt und die Meldung nennt die Kosten. Es gibt keinen zweiten Versuch von allein; ob ein Satz noch einmal gefragt wird, entscheidet die App (ein unveränderter Satz nie).

## Stufe „Schnell“ (0.8.31, SW2)
Die vierte Taste der Coach-Zeile, nur per Klick für den offenen Text, nie Stufe beim Öffnen. Der Coach prüft wie in „Sätze“ (dazu `klar`) und setzt nach einer Pause von 2 s jede Marke mit Lösung selbst ein, jede als eigener Schritt für Strg+Z. Nicht eingesetzt werden: die Stelle am Cursor, Wortverschiebungen (sie bleiben Ja/Nein), was der Coach schon geändert hat, und eine Änderung, die er schon einmal gemacht hat (nach Strg+Z bleibt sie eine gewöhnliche Marke). Eingesetztes ist fein unterpunktet. Die Sätze, die eine Stufe schon gefragt hat, gelten für beide Stufen; ein Satz wird nicht neu gefragt, weil die Stufe wechselt.

## Einstellungen
Sprungtaste, Hinweis beim Sprung, Stufe beim Öffnen, „Unbekannte Wörter an die KI“ und ß oder ss gelten je Gerät und liegen im Speicher der App, nicht im Vault. Nur die eigenen Wörter liegen im Vault (oben), damit sie auf jedem Gerät gelten.
