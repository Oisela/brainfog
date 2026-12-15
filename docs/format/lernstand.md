# Gehirn: Wissen und Lernstand

Additiv seit 31. 10., keine Versionserhöhung und keine neue Datei im Vault. Regel 7 gilt streng: Beide Schichten werden bei jedem Lesen neu gerechnet, nichts davon wird gespeichert. Es läuft kein Modell. Code: `lern_core::gehirn::wissen` und `lern_core::gehirn::lernstand`, im MCP das Werkzeug `lernstand`.

**Nicht nur für die Uni (31. 10.):** Die App trägt auch Gebiete außerhalb des Studiums. Beide Schichten setzen deshalb weder eine Prüfung noch einen Termin noch eine Altprüfung voraus. Ein Fach ohne `datum` und ohne `pruefungen/` funktioniert genauso, seine Belege kommen aus Lektionen, Karten, Stufen und Tutor. Probeprüfungen sind ein zusätzliches Signal, wenn es sie gibt, und ein Knoten ganz ohne Fach steht unter „Ohne Fach“.

## Schicht 1: Wissen
Was gilt, unabhängig vom Lernenden, nach `docs/LEHRMOTOR-SPEZ.md` Abschnitt 4. Gelesen wird es aus den vorhandenen Knoten.
- **Aussage:** ein Knoten. `name` ist der `titel`, `text` die `aussage` (fehlt sie, der Titel), dazu `aliase` und `herkunft` (die `quellen`, der erste Eintrag ist die Geburtsquelle). Knoten mit `art: aufgabe` sind Übungen und keine Aussagen über die Welt: Sie gehören nicht zum Wissen und nicht ins Sternbild, sie bleiben im Reiter „Liste“ und für die Stufen erhalten.
- **Kette:** eine Prämissen-Menge aus `folgt_aus`, also Prämissen, die nur gemeinsam gelten, und ein Schluss. Zwei Begründungen sind zwei Ketten. Die `id` ist `k-<hash>` (FNV-1a über Schluss und sortierte Prämissen), auf jedem Gerät gleich. Eine Kette, die aus anderen folgt, fällt wie in Abschnitt 4.2 weg, die Datei bleibt, wie sie ist. Eine Kette mit Selbstbezug oder durch einen Aufgaben-Knoten zählt nicht.
- **Kanten** werden nie gespeichert. Sie entstehen aus den Ketten (Prämisse → Schluss) und aus `verwechselbar_mit` (ungerichtet, jedes Paar einmal).

## Schicht 2: Lernstand
Wie sicher der Lernende eine Aussage oder Verbindung hält.

### Stärke einer Aussage
Jedes Ereignis, das etwas über einen Knoten sagt, wird ein **Beleg** mit einem Wert `w` (0 bis 1: wie gut es lief) und einem Gewicht `g` (wie direkt es diesen Knoten betrifft). Belege eines Kalendertags (im Versatz des Ereignisses) werden zusammengezogen: Der Wert ist ihr nach `g` gewichtetes Mittel, das Gewicht das größte `g` des Tags. Für die Tage `d`, die nicht nach `heute` liegen, gilt dann:

```
w̄ = Σ a·g·w / Σ a·g               a = fsrs::abrufbarkeit(Alter in Tagen, S_fsrs)
S = (M₀ / (1 + M₀)) · R · w̄        M₀ = Σ g,  R = fsrs::Stand::abrufbarkeit(heute)
V = (M₀ / (1 + M₀)) · R_geprueft   R_geprueft = Abrufbarkeit derselben Tage mit Note Good
```

- **Mittelwert `w̄`:** Die Reihenfolge der Logs spielt keine Rolle, ein Sync zweier Geräte ändert nichts außer durch neue Belege.
- **Die 1 im Nenner ist Vorsicht:** Ein sauberer Beleg ergibt 0,5, drei Tage ergeben 0,75. Zehn Antworten an einem Abend sind ein Tag.
- **`S_fsrs` und `R` sind das Vergessen nach FSRS-6 (ab 0.8.39, FL4b):** Für jeden Knoten wird aus seinen Tagen (bei vorhandenen echten Belegen mit `g` ab 0,5 nur aus diesen, sonst aus allen) ein `fsrs::Stand` nachgespielt (Tageswert `w` ab 0,7 = Good, ab 0,55 = Hard, darunter = Again) — dieselbe Potenzgesetz-Kurve wie Themen, Aufgaben und Karten. Verteiltes Üben baut höhere Stabilität auf und hält länger; ein einzelner alter Fehlversuch verblasst binnen weniger Wochen. Für das Vertrauen `V` werden dieselben Prüftage mit fester Note Good nachgespielt (`R_geprueft`), damit das Urteil „schlecht“ nicht schon am nächsten Tag zu „unsicher“ zerfällt, sondern über Wochen `belegt` bleibt.

| Können | Stärke | Bedeutet |
|---|---|---|
| `kaum` | unter 0,2 | noch kein Beleg oder nur gelesen |
| `wackelig` | 0,2 bis unter 0,7 | Belege da, aber nicht genug oder nicht sauber |
| `sitzt` | ab 0,7 | mehrere Tage ohne Hilfe. Mit Stufe C allein nie erreichbar, denn dort steht die Erklärung da |

### Vertrauen
Wie viel hinter einer Stärke steht. Die Stärke allein unterscheidet „unbekannt“ nicht von „schlecht“: Beides ist unter 0,2. Das Vertrauen misst, wie viele frische Prüftage hinter dem Urteil stehen — unabhängig davon, ob die Antworten richtig oder falsch waren:

```
V = (M₀ / (1 + M₀)) · R_geprueft      M₀ = Σ g,  R_geprueft = Abrufbarkeit der Prüftage (Good)
```

Für saubere Antworten gilt `R_geprueft = R` und damit `S = V · w̄`; für falsche Antworten bleibt `V` über Wochen `belegt`, während `S` und `M = Σ a·g` (`a = fsrs::abrufbarkeit(Alter in Tagen, S_fsrs)`) dem echten FSRS-6-Stand folgen. Weil `R_geprueft` mit dem Alter sinkt, fällt `V` mit der Zeit seit dem letzten Beleg nach derselben FSRS-6-Kurve wie Themen, Aufgaben und Karten, auch wenn sonst nichts passiert. `M` ist dieselbe Menge, die die [Steuerung](steuerung.md) als „Σ a·G“ zählt; beide lesen sie aus einer Funktion (`evidenz`).

| Gewissheit | Vertrauen | Bedeutet |
|---|---|---|
| `unbekannt` | unter 0,2 | kein Beleg, oder nur alte |
| `unsicher` | 0,2 bis unter 0,6 | ein frischer direkter Tag (0,5) oder ein gelesener Schritt (0,2) |
| `belegt` | ab 0,6 | rund zwei frische direkte Tage oder mehr |

**Rechenbeispiel:** Ein Knoten wurde am 10., 11. und 12. direkt geprüft (`g` = 1). Am 12. ist `M₀` = 3, `R` = 1 und `V` = 3 / 4 = 0,750, also `belegt`. Waren alle drei Antworten sauber (`w` = 1), ist `S` = 0,750 und der Knoten `sitzt`. Waren alle drei falsch (`w` = 0,1), ist `S` = 0,075 und der Knoten `kaum`, aber mit demselben Vertrauen: schlecht, nicht unbekannt. Ein Knoten ohne Beleg hat `S` = 0 und `V` = 0. Nach 60 Tagen ohne Wiederholung sinkt `R` bei den drei aufeinanderfolgenden Tagen (`S_fsrs` ≈ 12 Tage) auf 0,760 und `V` auf 0,570 (`unsicher`); drei über 15 Tage verteilte Tage erreichen `S_fsrs` ≈ 52 Tage und bleiben nach 60 Tagen bei `V` = 0,668 (`belegt`).

Ein Thema trägt den Mittelwert des Vertrauens seiner Aussagen. Wie die Stärke wird das Vertrauen nie gespeichert, sondern bei jedem Lesen aus den Logs gerechnet.

### Handlung und Nachprüfen
Der **Stand** `w̄ = Z / M` (`Z = Σ a·g·w`, 0 ohne Beleg) sagt, wie gut es lief, als es geprüft wurde. Die Zeit senkt ihn nicht, nur neue Belege ändern ihn. Es ist dieselbe Zahl wie der „Wert“ der [Steuerung](steuerung.md), beide aus einer Funktion (`lernstand::mittel` über `evidenz`). Grenzen: `tief` unter 0,55, `hoch` ab 0,7, dazwischen `mittel`.

Daraus rechnet `gehirn::handlung` je Aussage, was der Tutor als Nächstes tut. **Relevant** ist eine Aussage mit Prüfungsrelevanz `R` ab 0,7, eine Voraussetzung dessen, was heute dran ist (die Lektion, die der Hauptknopf von „Heute“ öffnet: ihre `voraussetzungen` und die Prämissen ihrer Aussagen), und eine Prämisse (`folgt_aus`) einer relevanten Aussage, die wackelt (Handlung nicht `in_ruhe`). Ein **echter Beleg** ist ein Tag mit `g` ab 0,5; nur Gelesenes wird gelernt, nicht nachgeprüft.

| Vertrauen | Stand | relevant | wenig relevant |
|---|---|---|---|
| kein echter Beleg | – | `erklaeren` | `in_ruhe` |
| `unbekannt` | egal | `nachpruefen` | `in_ruhe` |
| `unsicher` | tief | `erklaeren` | `in_ruhe` |
| `unsicher` | mittel | `ueben` | `in_ruhe` |
| `unsicher` | hoch | `nachpruefen` | `in_ruhe` |
| `belegt` | tief | `erklaeren`, wenn die Steuerung im Thema einen Verständnisfehler sieht, sonst `ueben` | `ueben` |
| `belegt` | mittel | `ueben` | `in_ruhe` |
| `belegt` | hoch | `in_ruhe` | `in_ruhe` |

- **Tagesform:** War die Aussage vor ihrem jüngsten Tag `belegt` und hoch und ist sie jetzt tief, kippt dieser eine Tag sie nicht auf `erklaeren`, sondern auf `ueben`. Erst ein zweiter schlechter Tag zählt.
- **Schonfrist:** In den letzten 3 Tagen vor dem `datum` des Fachs wird nichts Neues aufgemacht: `erklaeren` wird `in_ruhe`, `nachpruefen` bleibt nur für `unsicher` (nicht für `unbekannt`). Fehlt das Datum, gibt es keine Schonfrist, und `lernstand` sagt das in `hinweis` (Gebiete ohne Prüfung ausgenommen).
- **Prüfungsrelevanz `R`** je Thema aus dem Ausblick (`ausblick::lage`): `oft` 1,0, `manchmal` und `kam` 0,7, `nur_uebung` 0,5, `selten` 0,4, `nie` 0,3. Eine Aussage nimmt das Größte über ihre Themen, ohne Ausblick 0,5.

Die **Nachprüf-Liste** sind die Aussagen mit `nachpruefen`, sortiert nach

```
Vorrang = R · z · w̄ · (1 − V)      z = 1 ab 28 Tagen vor dem Datum, sonst (und ohne Datum) 0,5
```

Vor jeder Aussage stehen ihre Prämissen, die selbst auf der Liste sind (Fehler werden nach oben verfolgt). Höchstens 5 Einträge, ein Block am Tag. Jeder Eintrag trägt `grund`: `voraussetzung`, `relevant` oder `praemisse`. Gespeichert wird davon nichts.

**Rechenbeispiel** (Prüfung in 21 Tagen, `z` = 1): A im Thema „oft“ mit `w̄` = 1 und `V` = 0,54 hat `Vorrang` 1 · 1 · 1 · 0,46 = 0,46. B im Thema „selten“ mit `w̄` = 0,8 und `V` = 0,3 ist nur als Voraussetzung von heute relevant: 0,4 · 1 · 0,8 · 0,7 = 0,224. C im Thema „oft“ mit `w̄` = 0,9 und `V` = 0,65 ist `belegt` und hoch, also `in_ruhe`. Die Liste ist A, B. Folgte A aus B, stünde B vorn. Drei saubere Tage am 10., 11. und 12. 11. geben 60 Tage später nach FSRS-6 `M` = 2,277 und `V` = 0,570: Der Stand ist noch 1, das Vertrauen `unsicher`, also `nachpruefen`.

### Wert `w`
| Ereignis | `w` |
|---|---|
| Schritt einer Lektion mit Note (`docs/FORMAT.md`, „Note pro Schritt“) | Note × Maske. Note: gut 1, schwer 0,6, nochmal 0,2. Maske: A 1, H 0,85, C oder unbekannt 0,7. Aufgaben (`rolle`) zählen immer wie A, sie zeigen vor dem Versuch nichts |
| Schritt ohne Note: nur aufgedeckt oder ungelöst verlassen | 0,3 mit `g` × 0,25. Verlassen kostet nichts über das Dasein hinaus |
| Karte (`reviews/`) | Note 1: 0, 2: 0,6, 3: 0,9, 4: 1 |
| Teilaufgabe einer Probeprüfung, korrigiert | erreichte durch mögliche Punkte |
| Bewertung im geführten Tutor | richtig 0,9, teilweise 0,5, falsch 0,1; nach Hinweis, vorgerechnetem Schritt (`tutor_vorgerechnet`) oder Lösung × 0,6 |
| Tutor-Sitzung selbst | 0,3 mit `g` × 0,25 |
| Sitzung außerhalb der App (`tutor_extern`, siehe [Tutor](tutor.md)) | Punkt in `sass` 0,9, in `nicht` 0,1, je für seinen Knoten; mit `hilfe: true` × 0,6 |
| Beleg des Tutors (`tutor_beleg`, siehe [Tutor](tutor.md)) | richtig 0,9, teilweise 0,5, falsch 0,1, dann der Fehlertyp wie unten, dann × Hinweis: Stufe 1 0,8, Stufe 2 0,6, Stufe 3 0,4. `vorgerechnet`: fest 0,2. Gilt an seinem eigenen Tag, auch ohne `tutor_start`. `form` ändert den Wert nicht. Mit `aufgabe` hat der Kern `hilfe` schon aus der Aufgabe angehoben ([Üben mit Werkzeugen](tutor.md#üben-mit-werkzeugen)). Ein zurückgenommener Beleg (`tutor_beleg_zurueck`) zählt nicht, auch nicht gegen doppeltes Zählen |
| Belastungsprobe | bestanden 1, nicht bestanden 0,2 |
| Einstufung (siehe [Einstufung](einstufung.md)) | gekonnt 0,9, unsicher 0,5, fehlt 0,1; je Knoten nur die jüngste |
| `stufe`-Ereignis | C 0,4, H 0,7, A? und A 0,9 |
| Whiteboard-Ansatz (`wb_ansatz`, 0.8) | `allein` (mit `hilfe: 0`) 1, `nach_hilfe` Stufe 1: 0,6, ab Stufe 2: 0,4, `gezeigt`/`uebersprungen`: 0,2 |
| Whiteboard-Teilaufgabe (`wb_teilaufgabe`, 0.7/0.8) | allein (`hilfe: 0`, ohne `theorie`, `selbst` nicht aus, und ohne `wb_ansatz` mit Hilfe/übersprungen) 1; bei `selbst: false` 0,2; ab `hilfe: 2` 0,4; sonst 0,6 |
| Whiteboard-Lösungszeilen (`wb_blatt_geaendert`, `tat: "angehaengt"`) | je Tag, Plan (sonst Lösungsblatt) und `abschnitt` ein Beleg (Gewicht 1) als Mittelwert der Zeilen-Herkünfte: `angesagt` 1, `hilfe:1`/`hilfe:2` 0,7, `hilfe:3` 0,4, `hilfe:4`/`zeitdruck` 0; `vorbereitet` und `tutor_hinweis` zählen nicht |
| Whiteboard-Frage (`wb_frage_beantwortet`, `wb_frage_uebergangen` mit `weiss_nicht`) | erster Versuch richtig 1, später richtig 0,6, falsch 0,2, `weiss_nicht` 0,1 |
| Whiteboard offene Frage (`wb_frage_bewertet`) | `allein` 0,9, `nachfrage` 0,5, `korrigiert` 0,2 (mit Tutor-Gewicht × 0,5) |

**Fehlertypen** (`fehlertyp` im Schritt, `fehler` in `probe_korrektur`) ändern den Wert danach:
- Verständnis (`modell`, `gueltigkeit`, `konzept`): `w` × 0,5.
- Flüchtigkeit (`faktor`, `faktor_vorzeichen`, `einheit`, `mathe`, `lesen`, `zeit`): `w` mindestens 0,4. Die Idee war da.
- Beides im Schritt: Verständnis entscheidet.

### Gewicht `g`
Das Gewicht folgt daraus, wie der Knoten mit dem Ereignis verbunden ist; hängt er mehrfach daran, gilt die engste Verbindung.

| Bezug | `g` | Woher |
|---|---|---|
| direkt | 1 | `lehrt` im Schritt oder `lektion:<id>#s-<schritt>` in `quellen`; die Karte des Knotens; Verwechslungskarte für beide Knoten; `hauptknoten` einer Teilaufgabe; Stufe, Belastungsprobe oder Einstufung auf dem Knoten; `sitzung:<id>` in `quellen` (Tutor); `knoten` in `tutor_start` und Punkte mit `knoten` in `tutor_extern`; ein `tutor_beleg` mit einem Knoten (mit zwei oder drei: je × 0,5, denn es ist unklar, an welchem es lag) |
| Lektion | 0,5 | Lektion mit `knoten`, aber ohne Bezug der Schritte; `lektionen` einer Teilaufgabe, wenn sie Knoten nennen; Stufe oder Probe auf der Lektion; `lektionen` in `tutor_start` |
| Thema | 0,3 | Knoten mit diesem Thema in `themen`: Aufgaben ohne Knoten (`thema` der Lektion), Kartendateien, `themen` einer Teilaufgabe und das `thema` ihrer `lektionen` |
| Familie | 0,15 | Teilaufgabe mit `familie`: die Knoten aller Teilaufgaben derselben Familie im Fach (Groß- und Kleinschreibung zählt nicht) |

Alles aus dem Tutor zählt zusätzlich × 0,5: Er ändert keine Stufe, und sein Urteil kommt von einem Modell, das niemand prüft.

**Kein doppeltes Zählen.** Ein Punkt in `sass` oder `nicht` von `tutor_extern` zählt für einen Knoten nicht, wenn es für denselben Knoten einen `tutor_beleg` mit einer Zeit `t` im Fenster [Zeit des Eintrags − 12 h, Zeit des Eintrags] gibt: Der Beleg sagt dasselbe genauer. Die Regel hängt an der Zeit, nicht an der `sitzung`, damit sie auch gilt, wenn der Tutor die beiden nicht verbindet, und ein Eintrag nach Mitternacht zählt nicht doppelt. Ein Beleg nach dem Eintrag nimmt dessen Punkt nicht weg (eine Sitzung vom Morgen behält ihn). Was die Sitzung selbst benennt (0,3 mit `g` × 0,25), bleibt. Beispiel: Schritt richtig nach Hinweis der Stufe 2 → `w` = 0,54, `g` = 0,5, ohne anderen Beleg `S` = 0,27 / 1,5 = 0,18.

Hat eine Lektion Schritte mit Bezug, lehrt ein Schritt ohne Bezug nichts. Sitzungen mit `start{modus:"bau"}` zählen nicht, ebenso wenig Schritte, die vor einem `sprung` nur durchlaufen wurden. Eine Tutor-Sitzung ohne benannten Knoten sagt nichts, ihr `thema` ist freier Text.

**Altprüfungen:** Der Import schreibt `themen` und `lektionen` (Altaufgaben mit nur einem `thema`), aber weder `familie` noch `hauptknoten`. Eine Probe wirkt also meist über das Thema. Wer `hauptknoten` oder `familie` nachträgt, schärft sie, ohne dass sich sonst etwas ändert. Eine Prüfung mit `unberuehrt: true` leiht keiner Familie ihre Knoten, sonst verriete das, was sie fragt. Ihre eigene Probe zählt wie jede andere, sobald korrigiert ist. Vor der Abgabe zählt keine Probe.

### Stärke einer Verbindung
```
K = min(Sa, Sb) · (½ + ½ · B)
```
Eine Verbindung hält höchstens so stark wie ihr schwächeres Ende. Die Hälfte davon hat sie, sobald beide Enden gekonnt sind, die andere Hälfte kommt aus Belegen, dass beide Enden **zusammen** benutzt wurden. `B` ist dieselbe Formel wie `S`, gerechnet über gemeinsame Belege: Beide Knoten kamen in einer Sitzung oder derselben Teilaufgabe vor oder gehören zu einer Verwechslungskarte. `w` ist das kleinere der beiden, `g` ebenso.

### Stärke einer Kette und eines Themas
- **Kette:** die schwächste Kante ihrer Prämissen zum Schluss, denn die Prämissen gelten nur gemeinsam.
- **Thema:** der Mittelwert seiner Aussagen (Stärke und Vertrauen), dazu wie viele `kaum`, `wackelig` und `sitzt` sind und die Aussagen, die schwächsten zuerst. Seit 0.8 (E1) trägt jedes Thema zusätzlich zwei Werte aus den Whiteboard-Logs (`ThemaWert`: `allein`, `mit_hilfe`, `gesamt`, verblassende `staerke` und `zuletzt`; `staerke` verblasst bis 0.8 mit 45 Tagen Halbwertszeit, ab 0.8.5 nach FSRS, siehe [FSRS für Themen und Aufgaben](#fsrs-für-themen-und-aufgaben-085)):
  - **`anfang` (Anfang allein):** aus `wb_ansatz`. Als `allein` zählt nur `urteil: "allein"` mit `hilfe: 0`; ab Hilfe 1 (insbesondere nach Hilfe 2), bei `gezeigt` oder `uebersprungen` zählt es als `mit_hilfe`.
  - **`durchgerechnet` (durchgerechnet allein):** aus `wb_teilaufgabe`. Als `allein` zählt nur `hilfe: 0`, ohne `theorie`, mit aktivem `selbst` („ich rechne selbst“) und ohne `wb_ansatz` mit Hilfe/übersprungen für dieselbe Teilaufgabe.
  - **`wirkt` („Was bei dir wirkt“, 0.8, E2):** `gehirn::wirkt` zählt je `erklaerart` an `wb_block`, wie oft die Folgefrage (`wb_frage` ohne `form: einstieg`, `wb_frage_offen`) allein gelang, dazu die Daumen aus `wb_feedback` (`gut: true/false`). Nur Arten mit positiver Bilanz (mindestens halb positiv) erscheinen, gewichtet mit `+1` Vorsicht im Nenner; `zeile` fasst höchstens drei Arten in einer Zeile als „Hinweis (kein Beweis)“ zusammen.
  - **Thema:** zugeordnet wird über die feste Themen-ID aus G1 (`thema` am Ereignis oder am zugehörigen `wb_plan`). Überschreibt ein späteres `wb_thema` denselben `plan`, gilt unabhängig von der Log-Reihenfolge die neueste `wb_thema`-Zeile (`thema: null` verschiebt nach „ohne Thema“) und schlägt das `thema` an Plan und Ereignissen (auch für `wirkt`). Alte 0.7-Logs ohne Thema, alte freie Themen-Texte und `thema: "neu"` landen unter `Lernstand::ohne_thema`.

### Tabelle für den Tutor (0.8, E2)
`gehirn::tabelle` liefert für ein gewünschtes Thema eine Tabelle aus höchstens 8 Zeilen (`kann_er` / `nachfragen` / `weiss_er_nicht`, aus `gehirn::handlung::handlung` mit `relevant = true`, `schonfrist = false`), bestehend aus den Aussagen des Themas und ihren Voraussetzungen (`folgt_aus`; bei unsicheren Voraussetzungen auch deren Prämissen). Bei mehr als 8 Kandidaten bleiben zuerst `nachfragen`, dann `weiss_er_nicht`, dann `kann_er`; angezeigt wird nach Begründungstiefe (Voraussetzungen zuerst). Dazu kommen `anfang_text` („Anfang allein x von y“) und `was_wirkt` (erst das Thema, sonst über alle Themen als Hinweis). Das Werkzeug `lernstand` nimmt dafür `thema` als ID oder Titel; der Tutor liest dafür keine Logs und keine Dateien.

### Bewusst nicht eingerechnet
Wetten (eine Vorhersage vor dem Lernen ist kein Beleg), `frage_*`-Ereignisse, `wb_block` (Erklärt-bekommen ist kein Beleg; nur Abruf zählt) und die Fehlerliste in `journal/`. Der FSRS-Stand der Karten wird nicht übernommen: Er plant Karten, der Lernstand fasst alle Quellen zusammen. Seit 0.8.39 (FL4b) nutzen auch Stärke `S` und Vertrauen `V` einer Aussage einen aus ihren Tagen nachgespielten FSRS-6-Stand (`fsrs::Stand`, dieselbe Abrufwahrscheinlichkeit wie Themen, Aufgaben und Karten).

## FSRS für Themen und Aufgaben (0.8.5)
Format aus 0.8.5, G1, gerechnet ab K1 (Themen, Aufgaben) und K2 (Wichtigkeit). Decided 23. 11.: Karten, Ansatz-Fragen und Themen verblassen nach demselben Verfahren. Regel 7 gilt streng: Der FSRS-Stand eines Themas oder einer Aufgabe steht in keiner Datei, er wird bei jedem Lesen aus den Logs neu gerechnet, mit FSRS-6 und den Standardparametern wie bei den Karten (`lern_core::fsrs`, `erste`, `weiter`, `abrufbarkeit`, `intervall_tage`). Keine eigenen Parameter aus seinen Daten, solange zu wenig Wiederholungen da sind.

### Was als Wiederholung zählt
Nur Abruf füttert FSRS. Zuordnung des Rats (24. 11.: so übernehmen, später prüfen): allein = Good (3), nach Nachfrage oder Hilfe 1 = Hard (2), korrigiert oder ab Hilfe 2 = Again (1). Erklärt bekommen zählt nicht. Easy (4) kommt nicht vor.

| Ereignis | Good | Hard | Again | zählt nicht |
|---|---|---|---|---|
| `wb_ansatz` | `allein` (`hilfe: 0`) | `nach_hilfe` mit `hilfe: 1` | `nach_hilfe` ab `hilfe: 2`, `gezeigt`, `uebersprungen` | `gezeigt`, wenn für den Plan zu dieser Zeit „nur zeigen“ gilt (jüngstes `selbst: false` an `wb_plan` oder `wb_selbst`): Er wollte nicht abrufen |
| `wb_teilaufgabe` | `hilfe: 0` ohne `theorie` | `hilfe: 1` oder `theorie` | `hilfe: 2` | „nur zeigen“ wie oben |
| `wb_frage_bewertet` | `allein` | `nachfrage` | `korrigiert` | – |
| Aufgabe (Lektion mit `rolle`, Versuch wie in der [Steuerung](steuerung.md): Sitzung mit mindestens einem benoteten Schritt, die schlechteste Note) | gut | schwer | nochmal | Sitzungen mit `start{modus:"bau"}` |

Bewusst nicht: `wb_block` (Erklärt-bekommen), Multiple Choice auf dem Whiteboard (`wb_frage_beantwortet`, Erkennen ist kein Abruf), `tutor_beleg` und `tutor_extern` (Urteil eines Modells ohne die Hilfe-Stufen der Zuordnung) und Karten aus `reviews/`: Sie haben ihren eigenen Stand ([Karten](karten.md)).

### Thema
- **Zuordnung:** wie bei `ThemaWert` (oben, „Stärke einer Kette und eines Themas“): `thema` am Ereignis oder am zugehörigen `wb_plan`, die neueste `wb_thema`-Zeile je `plan` schlägt beides. Ohne Thema, mit freiem Text oder `neu` gibt es keinen Stand. Eine Aufgabe zählt für ihr `thema`.
- **Ein Review je Thema und Kalendertag:** Der Tag gilt im Versatz des Ereignisses; aus allen Wiederholungen eines Tags zählt die schlechteste Note. So ist die Reihenfolge der Logs gleichgültig, ein Sync zweier Geräte ändert nichts außer durch neue Zeilen, und zehn Antworten an einem Abend sind ein Tag. Die Tage gehen in ihrer Folge durch `fsrs::erste` und `fsrs::weiter`, der Abstand in Kalendertagen.
- **Drei Stände je Thema**, alle nach derselben Regel, nur aus verschiedenen Zeilen: der Stand des Themas aus allen Zeilen der Tabelle, `anfang` nur aus `wb_ansatz` und `durchgerechnet` nur aus `wb_teilaufgabe`. Die beiden `staerke` in `ThemaWert` sind ab K1 die Abrufbarkeit `fsrs::abrufbarkeit(Tage seit dem letzten Review, Stabilität)` am Tag `heute`, ohne Review 0; `allein`, `mit_hilfe`, `gesamt` und `zuletzt` bleiben Zählungen wie bisher. Angezeigt wird weiter die Zahl der Belege, keine Prozentzahl.
- **Fällig** ist ein Thema am Tag seines letzten Reviews plus `fsrs::intervall_tage(Stabilität, Ziel)`, mindestens 1 Tag; nach Again am nächsten Tag. Ziel ist die Behaltensrate aus der Wichtigkeit (unten).

### Aufgabe
Eine Aufgabe ist eine Lektion mit `rolle` (ihre ID), nach denselben Regeln: ein Review je Aufgabe und Kalendertag, die schlechteste Note. Ab K1 wartet sie nicht mehr nach der festen Tabelle der [Steuerung](steuerung.md) („Wie oft“), sondern bis zu ihrem Fälligkeitstag, mit dem Ziel ihres `thema`; die Reihenfolge der Gruppen dort bleibt. Aufgaben eines Übungsblatts auf dem Whiteboard haben keine feste ID über zwei Pläne hinweg: Sie zählen nur für ihr Thema.

### Wichtigkeit (die drei Stufen)
Je Thema oder Aufgabentyp eine von drei Wichtigkeiten. Im Format heißt sie `wichtigkeit`, weil „Stufe“ schon die Lernstufe C/H/A und die Hinweisstufe meint; die Oberfläche sagt „Stufe“.

| `wert` | Oberfläche | Ziel-Behaltensrate (Standard) | Schlüssel in `lernzeit.json` |
|---|---|---|---|
| `muss` | muss ich wirklich können | 0,90 | `behaltensrate_muss` |
| `behalten` | einfach behalten | 0,90 | `behaltensrate_behalten` |
| `nicht_vergessen` | nicht ganz vergessen | 0,80 | `behaltensrate_nicht_vergessen` |

- **Ereignis in `fortschritt/`** (Logs nach Regel 6, nur anhängen): `{art:"wichtigkeit", objekt, wert:"muss"|"behalten"|"nicht_vergessen"|null, wer?:"nutzer"|"tutor"}`. `objekt` ist eine Themen-ID oder ein Aufgabentyp `familie:<fach-id>:<familie>` (die `familie` einer Teilaufgabe, klein geschrieben, wie in der Heatmap). `t` ist das Datum der Änderung. `wer` sagt, ob er sie mit einem Klick (`nutzer`) oder im Gespräch über den Tutor (`tutor`) gesetzt hat; fehlt es, gilt `nutzer`. Ältere Logs tragen dort noch den Vornamen und werden genauso gelesen: jeder Wert außer `tutor` gilt als `nutzer`. `wert: null` nimmt die Wahl zurück, dann gilt wieder der Vorschlag.
- **Es gilt die neueste Zeile je `objekt`** nach `t`, bei gleichem `t` die Reihenfolge aus `log::read_all`. Zeilen mit unbekanntem `wert`, ohne `objekt` oder ohne gültiges `t` zählen nicht. Die `stufe`-Leser übergehen die neue `art` (sie lesen nur `stufe` und `belastungsprobe`).
- **Vorschlag** (gerechnet, nie gespeichert) ohne gültige Zeile: Ein Thema nach seiner Prüfungsrelevanz `R` aus dem Ausblick (oben, „Handlung und Nachprüfen“): ab 0,7 (`oft`, `manchmal`, `kam`) `muss`, 0,5 (`nur_uebung`, auch ohne Ausblick) `behalten`, darunter (`selten`, `nie`) `nicht_vergessen`. Ein Aufgabentyp, der in einer nicht zurückgehaltenen Prüfung des Fachs vorkommt, `muss`, sonst `behalten`. Ein Fach ohne Prüfung (Gebiet) bekommt überall `behalten`.
- **Die drei Zahlen** stehen in `lernzeit.json` (Einstellungen, siehe [Heute](heute.md) und `docs/FORMAT.md`, „Tagesobergrenze“): Zahlen von 0,70 bis 0,99. Fehlt ein Wert oder ist er ungültig, gilt der Standard. Sind sie nicht absteigend (`muss` ≥ `behalten` ≥ `nicht_vergessen`), gelten alle drei Standards.
- **Ziel-Behaltensrate** einer Karte, eines Themas oder einer Aufgabe ist der höchste dieser Werte (24. 11.): die Zahl ihrer Wichtigkeit, 0,92 ab 21 Tagen vor dem `datum` des Fachs bis zum Prüfungstag, 0,95 bei offener Schwäche ([Steuerung](steuerung.md)). Hängt sie an mehreren Themen oder an Thema und Aufgabentyp, gilt die höchste Wichtigkeit. Ohne Thema gilt `behalten`. Weil nichts gespeichert ist, wirkt eine Änderung beim nächsten Lesen.
- **Was die Wichtigkeit bestimmt:** `muss`: die ganze Kette (Formel, Ansatz, Variante, siehe [Karten](karten.md)), und eine wiederholte Aufgabe wird ganz gerechnet; `behalten`: Karten und der Anfang einer Aufgabe; `nicht_vergessen`: dasselbe, nur seltener.
- **Ring „bereit“** (24. 11., gezeigt ab 0.8.7): je Fach eine Zählung, keine Schätzung. `muss` ist die Zahl der Themen auf `muss`, `bereit` die davon, bei denen `anfang.allein` und `durchgerechnet.allein` (oben, `ThemaWert`) je mindestens 1 sind, `gesehen` die davon mit irgendeinem Beleg in `anfang` oder `durchgerechnet`; dazu `tage_bis` des Fachs. Ab wann es „noch zu wenig gesehen“ heißt, entscheidet die Anzeige aus diesen Zahlen.
- **Im Kern** (`lern_core::stufen`, K2): `setzen` schreibt die Zeile (nur ein Thema eines Fachs oder `familie:` mit bekanntem Fach und nicht leerer Familie), `themen` gibt die Liste eines Fachs mit Wichtigkeit, wer gewählt hat (sonst Vorschlag) und in wie vielen Prüfungen das Thema vorkam, `bereit` den Ring, `behaltensraten` und `setze_behaltensraten` die drei Zahlen, `laden(…).rate(objekte)` die Zahl der höchsten Wichtigkeit; `karten::ziel_behaltensrate` nimmt davon das Maximum mit Prüfungsnähe und Schwäche. Karten (alle Themen der Karte) und Aufgaben (`steuerung`) rechnen damit.

### Prüfpunkt
Nach etwa 50 `wb_ansatz`-Reviews (gezählt nach der Regel oben) vergleicht ein Skript (`scripts/pruefpunkt-fsrs.sh <vault>`, dahinter `lern pruefpunkt-fsrs`, Rechnung in `gehirn::lernstand::pruefpunkt`) je Review ab dem zweiten eines Themas die Vorhersage mit dem Treffer (Good oder Hard = 1, Again = 0): FSRS (`abrufbarkeit` vor diesem Review) gegen die alten 45 Tage (`0,5^(Tage seit dem letzten Review / 45)`), je als mittlerer quadratischer Fehler (Brier) und als Anzahl. Es liest nur Logs und schreibt nichts in den Vault; das Ergebnis bekommt der Nutzer.

## Nutzung
- **Kern:** `gehirn::lernstand(vault, jetzt)` liefert `Lernstand` mit `knoten(id)`, `thema(id)`, `kanten_von(id)` und `schwaechste(ids, anzahl)`. Wiederholen, Tutor und Aufgaben-Erstellung lesen nur das; `Gehirn::lernstand_aus` ist die reine Rechnung ohne Dateizugriff.
- **MCP:** Werkzeug `lernstand` (siehe `docs/MCP.md`).
- **App:** „Gehirn“ und „Heute“ zeigen beides als Sternbild (Farbe nach Können, Größe nach Zahl der Verbindungen, Hintergrund nach Gebiet). Alter und Frische, das Sternbild und „Was ist passiert“ stehen in [Alter, Rückblick und Einblick](verlauf.md).
- **Üben:** Welche Aufgaben und Karten vorn stehen, folgt aus denselben Ereignissen, aber mit eigenem Maßstab: siehe [Steuerung](steuerung.md).
