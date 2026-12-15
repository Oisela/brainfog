# Steuerung: vom Ergebnis zum Üben

Additiv seit 31. 10., keine Versionserhöhung und keine neue Datei im Vault. Regel 7 gilt streng: Alles wird bei jedem Lesen aus den Logs neu gerechnet, nichts wird gespeichert. Nur die gelesenen Dateien hält der Kern im Speicher (`objekte::lesepuffer`): Eine Datei wird neu gelesen, sobald Länge oder Änderungszeit nicht mehr stimmen oder sie gerade erst geschrieben wurde. Das ist der Text der Datei, nichts Berechnetes, und es lebt nur im laufenden Prozess. Es läuft kein Modell. Code: `lern_core::steuerung`.

Eine Probeprüfung oder Übung ist nicht nur ein Test: Was gut oder schlecht lief, bestimmt, welche Aufgaben zuerst kommen, wie bald sie wiederkommen und welche Karten nach vorn rücken.

**Prüfungsfrei:** Nichts hier braucht eine Prüfung oder einen Termin. Ein Fach ohne `datum` und ohne `pruefungen/` arbeitet mit Lektionen, Aufgaben und Karten. Probeprüfungen sind ein zusätzliches Signal.

**Gebiete stehen zurück (31. 10.):** Steht neben einem [Gebiet](gebiete.md) ein Fach mit Prüfung, sagt die Gesamtsicht (auf Heute) nichts über das Gebiet: Schwächen, Muster, Aufgaben und Empfehlungen daraus fehlen dort. Auf der Seite des Gebiets gilt alles wie gewohnt.

**Ohne Daten keine Aussage:** Ein Thema ohne Belege ist nicht schwach, sondern unbekannt. Jeder Grund in der App ist etwas, das in den Logs steht. Gibt es nichts, zeigt die App nichts.

## Was als Schwäche gilt
Schwächen gehören zu einem **Thema**. Zwei Dinge machen ein Thema schwach.

### Aus den Belegen
Gelesen werden dieselben Ereignisse wie beim Lernstand (`lernstand.md`), aber anders gewichtet. Die Stärke dort fragt „ist es bewiesen?“, hier zählt „wie lief es?“:

```
Wert = Σ a·G·w / Σ a·G      a = fsrs::abrufbarkeit(Alter in Tagen, 45)
```

- Die Vorsicht aus dem Nenner der Stärke fehlt: Noch nicht bewiesen ist keine Schwäche.
- Nicht gezählt werden Belege mit Gewicht unter 0,5 (nur gelesen, Tutor-Sitzung als solche) und `stufe`-Ereignisse. Sie sagen nichts darüber, wie es lief.
- Aus Sicht des Themas ist eine Aufgabe des Themas direkt: `G` ist das Gewicht des Ereignisses, nur eine Familie zählt × 0,3. Erreicht eine Themen-Aufgabe einen Knoten, der auch zu einem anderen Thema gehört, sagt das über das andere Thema nichts.
- Ein Thema ohne Knoten taucht im Lernstand nicht auf. Dort sprechen seine Lektionen und Aufgaben direkt, mit ihrer Note.

| Schwach, wenn | Grenze |
|---|---|
| Thema | Wert unter 0,55 bei mindestens 0,5 Σ a·G: ein echter Versuch reicht, eine alte Zeile nicht |
| einzelner Knoten | Wert unter 0,55 an mindestens 2 Tagen. Eine einzelne falsche Karte ist Sache von FSRS |

Weil `a` im Zähler und im Nenner steht, ändert das Alter den Wert nicht, aber die Menge: Alte Belege verblassen nach derselben FSRS-6-Kurve (`lernstand::evidenz`) wie im Lernstand, bis ein einzelner Versuch unter die Grenze fällt.

### Aus einer Probeprüfung
Eine korrigierte Teilaufgabe ist schwach bei weniger als 60 % der Punkte, mit einem Verständnisfehler (`modell`, `gueltigkeit`, `konzept`) bei weniger als 80 %. Für jede Teilaufgabe zählt die letzte korrigierte Probe.

Die Themen einer Teilaufgabe: `themen` (ID oder Titel), das `thema` ihrer `lektionen` und die Themen des `hauptknoten`. Nennt sie nichts davon, sagt die App das, statt zu raten. Eine KI-Probeprüfung zählt hier wie jede Probeprüfung: Sie zeigt, was gerechnet wurde, nicht was kommt.

**Offen bleibt das**, bis es an **zwei späteren Tagen** gut lief (Tageswert ab 0,7); ein schlechter Tag (unter 0,55) beginnt von vorn. So kann eine Probe wochenlang sauberes Üben überstimmen, und eine einzelne gelungene Aufgabe schließt sie nicht.

## Was es bewirkt

### Aufgaben
Aufgaben sind Lektionen mit `rolle`. Sie bleiben bei den Stufen. `steuerung` legt ihre Reihenfolge fest, aus den Logs: Ein Versuch ist eine Sitzung mit mindestens einem benoteten Schritt, er zählt mit der schlechtesten Note.

**Wie oft (seit 0.8.5, K1):** Eine Aufgabe wartet nach FSRS bis zu ihrem Fälligkeitstag, ein Review je Kalendertag mit der schlechtesten Note (gut = Good, schwer = Hard, nochmal = Again; nach Again am nächsten Tag), siehe [Lernstand](lernstand.md#aufgabe). Ziel ist der höchste Wert aus der Zahl der Wichtigkeit seines Themas (ohne Thema `behalten`, ab 0.8.5 K2), 0,92 ab 21 Tagen vor dem `datum` des Fachs und 0,95 im schwachen Thema (`karten::ziel_behaltensrate`). Die feste Tabelle (1, 3, 7 bis 60 Tage) gilt nicht mehr.

**Reihenfolge:**
1. Aufgabe einer offenen Teilaufgabe (`lektionen`)
2. Aufgabe eines Themas, das aus einer Probe offen ist
3. Aufgabe, deren letzter Versuch nicht „gut“ war
4. Aufgabe eines schwachen Themas
5. neue Aufgabe
6. Aufgabe, die wieder dran ist
7. Aufgabe, die noch wartet

Innerhalb einer Gruppe gilt die Reihenfolge der Themen, dann der Titel. Die Gruppen 1 bis 4 heißen „vorn“: Sie stehen in „Lernen“ über der Liste und folgen am Ende einer Lektion als nächster Schritt.

**Zurückgehaltene Prüfung:** Aufgaben einer zurückgehaltenen Prüfung (`unberuehrt` nicht `false`, im Zweifel verdeckt) empfiehlt nichts, solange keine Probe davon abgegeben ist. Auch „Heute“ lässt ihre Lektionen dann weg, in App und MCP gleich (`heute::heute`). Sonst verriete die Empfehlung, was die Prüfung fragt.

### Karten
Die Karten eines schwachen Themas stehen in der Runde vorn, bei den fälligen und bei den neuen, weil das Budget hinten kürzt. Ihre Ziel-Behaltensrate steigt auf 0,95, sie kommen also früher wieder. Das wirkt beim nächsten Lesen und endet mit der Schwäche. Der FSRS-Stand bleibt, was die Logs ergeben. Eine Sperre bis Stufe A gibt es seit 0.8.5 nicht mehr ([Karten](karten.md#was-heute-dran-ist)).

### Was als Nächstes dran ist
Die Fehlertypen entscheiden, was hilft. Gezählt werden `fehlertyp` aus Lektionen und `fehler` aus `probe_korrektur` der letzten 45 Tage.

| Art | Bedingung | Der Knopf führt zu |
|---|---|---|
| Verständnis | Verständnisfehler mindestens so oft wie Flüchtigkeit | dem Schritt, der den schwächsten Knoten lehrt, sonst dem Lernpfad des Themas, dann erst zu einer Aufgabe |
| Flüchtigkeit | Flüchtigkeit überwiegt | der ersten Aufgabe, die dran ist, sonst dem Lernpfad |
| offen | keine Fehlertypen | wie Flüchtigkeit |

Hat ein Thema weder Lektion noch Aufgabe, führt der Knopf zum Thema.

Zu jeder Schwäche gehören höchstens drei Gründe, die eigenen Notizen aus der Selbstkorrektur und die Knoten, die am meisten haken. Ein Fehlertyp, der mindestens zweimal vorkam, steht als Muster mit dem passenden Rat dabei: dem Check (V, E, G, O), wo es einen gibt. Einmal ist kein Muster.

### Der Jetzt-Knopf
Ein Fach hat oben einen Knopf statt der Listen „Wo es noch hakt“ und „Danach“. Gerechnet in `steuerung::jetzt`, in dieser festen Reihenfolge, das Erste gewinnt:

1. eine offene Schwäche aus einer Probe
2. ein [Blatt](uebungsblatt.md) mit einer Abgabe in höchstens drei Tagen
3. eine Aufgabe, die wieder fällig ist, sonst eine Teilaufgabe, die mit Hilfe gelöst wurde
4. der nächste Lernpfad, also das erste Thema, das nicht auf A steht
5. eine Probeprüfung, ab vier Wochen vor dem Termin, solange von dieser Prüfung keine abgegeben ist

Dazu kommt ein Grund aus den Logs, in einem Satz. Gibt es nichts, steht dort nichts. Alle anderen Wege durch das Fach bleiben frei.

`gemischt` nennt die Aufgaben, die heute dran sein dürfen, die Themen wechseln sich ab, innerhalb eines Themas gilt die Reihenfolge oben. Mischen fragt zuerst, welche Methode passt.

### Karten-Kette (0.8.5, K4)
Für ein Thema auf „muss ich wirklich können“ ([Wichtigkeit](lernstand.md#wichtigkeit-die-drei-stufen)) rechnet `steuerung::kette(vault, jetzt, thema)` eine Runde: was kommt und in welcher Reihenfolge. Der Tutor fragt nur. Für ein anderes Thema lehnt der Kern ab. Gespeichert wird nichts.

- **Formel:** Formelkarten des Themas (Knoten mit `art: formel` über `themen`, Kartendateien mit `art: formel` über `thema`), die nach FSRS fällig oder neu sind, die am stärksten verblassten zuerst, höchstens drei. Ziel ist die Behaltensrate des Themas wie oben. Ist am Fach ein Formelblatt erlaubt (`formelsammlung.modus` `gestellt` oder `eigene`, [Karten](karten.md#varianten-085)), fallen sie weg.
- **Ansatz:** „Wie fängst du an?“ zu einer alten Aufgabe des Themas: eine Aufgabe (Lektion mit `rolle`) mit mindestens einem Versuch oder eine Teilaufgabe eines Blatts ohne Lektion mit einer Antwort (`blatt_stand`), nicht aus einer zurückgehaltenen Prüfung. Sie muss nach FSRS wieder dran sein wie unter „Aufgaben“ (bei Blatt-Teilen allein = Good, mit Hilfe = Hard); von diesen die am längsten nicht gesehene. Die Kennung ist die der Lektion oder `<blatt-id>#<nr>`, wie `bezug` einer Variante.
- **Variante:** eine fällige oder neue Variante des Themas ([Karten](karten.md#varianten-085)), ohne „Karte ist schlecht“.
- **Reihenfolge:** erste Formel, Ansatz, die übrigen Formeln, Variante. So kommen Formeln und Ansatz gemischt, nicht erst, wenn alle Formeln sitzen; die Variante kommt zuletzt, Formel und Ansatz bleiben daneben stehen.
- **Schwierigkeit in Wellen (#586):** Aus den `review`-Zeilen der Varianten des Themas, der Reihe nach, mit ihrem `niveau`: Start bei 2. War eine Variante mühsam (Note 1 oder 2), ist das Ziel ein Niveau darunter (nicht unter 1); ging die nächste gut (Note 3 oder 4), geht es über das mühsame Niveau hinaus (eins darüber, höchstens 3), sonst eins höher. Gewählt wird die Variante, deren `niveau` dem Ziel am nächsten liegt, bei Gleichstand die leichtere, dann die zur Aufgabe des Ansatzes. Das Niveau geht vor: Die Variante kann zu einer anderen Aufgabe des Themas gehören als der Ansatz davor, sonst bräche die Welle. `leichter` sagt, dass sie unter dem mühsamen Niveau liegt.
- **Stand** (die drei Zeichen): je Glied `offen` (etwas ist fällig), `geschafft` (es gibt welche, keine ist fällig) oder `entfaellt` (keine da oder Formelblatt).
- **Bewerten** (`steuerung::kette_bewerten(vault, jetzt, karte, urteil, sitzung)`): eine Formelkarte oder Variante mit `urteil` `allein`, `nachfrage` oder `korrigiert` schreibt eine `review`-Zeile mit `quelle: "kette"`, Note 3, 2 oder 1 und `hinweise` 0, 1 oder 2 (Zuordnung des Rats, [Lernstand](lernstand.md#was-als-wiederholung-zählt)); kam eine Formelkarte heute als Lückentext, dazu `form: "luecke"`. Den Ansatz einer alten Aufgabe hält ein `wb_ansatz` fest: auf dem Whiteboard der Kette, ohne `plan` und `schritt`, dafür mit `aufgabe` (die Kennung oben) und dem `thema` ([Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)). Er zählt als Versuch dieser Aufgabe (allein = Good, Hilfe 1 = Hard, mehr Hilfe, gezeigt oder übersprungen = Again, [Lernstand](lernstand.md)): Danach wartet sie wie unter „Ansatz“, und das Zeichen füllt sich. **Der Tutor fragt (0.8.5, A2):** Den Auftrag je Schritt schreibt `kette_auftrag` (was gefragt wird und, nur für sein Urteil, was richtig ist); er urteilt mit dem Werkzeug `kette_bewerten`, dahinter `kette_urteil` (beim Ansatz `allein` → `wb_ansatz` `allein`, `nachfrage` → `nach_hilfe` mit Hilfe 1, `korrigiert` → `gezeigt`; `uebersprungen` schreibt beim Ansatz `uebersprungen`, bei einer Karte nichts). „Weiß nicht“ zählt der Code als `korrigiert`, der Tutor sagt dann nur die Antwort. Was seit Beginn der Runde beurteilt ist, liest die App mit `kette_beurteilt`; ohne Whiteboard startet keine Runde.

**Übungen wiederholen** (`steuerung::aufgaben_wiederholen(vault, jetzt, fach?)`): Für jedes Thema, dessen FSRS-Stand fällig ist ([Lernstand](lernstand.md#thema)), die alte Aufgabe, die nach den Regeln von „Ansatz“ oben zuerst käme; eine je Thema, das am stärksten verblasste Thema zuerst, so wechseln sich die Themen ab. Ohne Kapitelnamen: genannt wird nur der Titel der Aufgabe. `ganz` ist wahr bei „muss ich wirklich können“: dann wird sie ganz gerechnet, sonst nur der Anfang gesagt. Ohne `fach` bleiben Gebiete neben Studienfächern draußen wie in der Gesamtsicht.

## In der App
- **Nach einer Probeprüfung:** in der Auswertung, sobald alles korrigiert ist, nur was diese Probe gefunden hat.
- **Fach:** der Jetzt-Knopf unter den Reitern. Die Aufgaben am Thema und unter „Aufgaben“ folgen der Reihenfolge von oben und nennen den Grund.
- **Lernen:** „Zuerst dran“ über der Liste, höchstens drei Aufgaben.
- **Heute:** eine ruhige Zeile „Üben · …“, solange etwas vorn steht.
- **Wiederholen:** ohne eigene Anzeige, die Karten stehen einfach vorn.

Die Oberfläche sagt „hakt“ statt „schwach“, zeigt keine Noten und keine Prozente.

## Bewusst nicht
- Knoten ohne Thema und Lektionen ohne Thema werden keine Schwäche: Es gäbe keinen Ort, wohin ein Knopf führen könnte. Im Gehirn stehen sie trotzdem.
- `steuerung` schreibt nichts. Stufen, FSRS und Lernstand ändern sich nur durch neue Ereignisse.

## Nachübung nach der Probeprüfung (0.9, PP4)

Nach der Auswertung wählt der Kern (`nachuebung::liste`) die korrigierten Teilaufgaben mit Punktverlust, den größten Verlust zuerst, höchstens fünf. Zu jeder gibt es einen Knopf „Nachüben“ in der Auswertung. Die Übung kommt aus der Karten-Kette, nicht vom Tutor: Der Kern nimmt das Thema der Teilaufgabe (`themen`, sonst das Thema ihrer Lektion) und aus dessen Runde (`steuerung::kette`) eine fällige Variante, am liebsten eine zur Aufgabe der Teilaufgabe, sonst den Ansatz einer alten Aufgabe (`KettenSchritt::Variante`, `KettenSchritt::Ansatz`). Ist nichts dran, lehnt er ab. Der Auftrag (`nachuebung::auftrag`) ist der Auftrag des Schritts aus `kette_auftrag` plus die fertigen Daten des Fehlers (Punkte, Familie, Fehlerart); beim Ansatz liegt er auf einem neuen Whiteboard „Nachübung“. Der gewählte Schritt steht als `probe_nachuebung_auftrag` im Log; bis zum Urteil gibt ein weiterer Klick denselben Auftrag auf demselben Whiteboard, und das Urteil wird auf diesen Schritt gebucht (KB4). Der Tutor stellt nur und urteilt mit `nachuebung_bewerten` (`allein`, `nachfrage`, `korrigiert`). Der Kern bucht das Urteil in die Kette (`kette_urteil`: `review` der Variante oder `wb_ansatz`) und schreibt `probe_nachuebung` ([Format](../FORMAT.md)); der Lernstand rechnet daraus (0,9, 0,6, 0 für dieselben Knoten und dieselbe Familie wie die Teilaufgabe). Gespeichert wird sonst nichts. Eine als `unberuehrt` markierte Prüfung bleibt tabu: Liste, Auftrag und Urteil lehnen sie ab.
