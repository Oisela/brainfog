# Erklärkachel (0.8.9, H1)

Eine Erklärkachel ist eine [Tafel](tafeln.md) aus einem festen **Grundgerüst** `Erklaer`: eine HTML-Seite mit eingebauten Schritten, benannten Teilen, Reglern und einer Zeige-Schicht, die von außen kurze Befehle nimmt („Schritt 3“, „Kreis um `zylinder`“, „Regler `lambda` auf 2“). Die Vorbereitung einer Lektion baut zu jedem Punkt des Plans einen **Abschnitt** (Kachel, Drehbuch, Fragen, Formeln); die Lektion spielt ihn nur noch ab. Beschreibung und Testliste: [v0.8.9](../versionen/v0.8.9.md), Nachtrag „Die vorbereitete Lektion“. Muster: `docs/entwurf/v0.8.9/lektion-html/index.html`.

Logik: `lern_core::erklaer` (Drehbuch, Probe, Abschnitte, Stand der Vorbereitung, Leser für `tafel.js`), Schreiben und Prüfen der Tafel in `lern_core::tafeln`. Das Grundgerüst im Rahmen baut H2 (`app/public/applet/erklaer.js`), die Vorlagen H3 (`crates/lern-core/src/erklaer/vorlagen/`), beide nur nach dieser Datei.

## Die Tafel mit `geruest: 1`

Ordner, Dateien, Größe, Frontmatter und alle Prüfungen sind die einer Tafel ([Tafeln](tafeln.md)). Dazu:

- **Frontmatter:** `geruest: 1` (Zahl). Nur dann lädt der Rahmen das Grundgerüst, und nur dann gelten die Regeln unten. Ein anderer Wert ist ein Fehler („`geruest` ist 1.“). Eine Tafel ohne `geruest` ist eine gewöhnliche Tafel wie bisher.
- **Schreiben:** `tafeln::neu` mit `Quelle::Geruest(html)`: freies HTML wie bei `Quelle::Html` (auch eine ganze Seite, Inline-Skripte kommen nach `tafel.js`). Eine Vorlage mit Daten gibt es für Erklärkacheln nicht; eine Vorlage aus H3 ist fertiges HTML, das der Tutor nimmt, ändert und als `Quelle::Geruest` schickt.
- `Tafel` (Liste, `tafeln::lesen`) trägt `geruest` (`1` oder `null`), damit die App weiß, dass sie das Grundgerüst lädt.

### Was der Kern beim Schreiben prüft und ändert

Alles aus [Tafeln, „Prüfen“](tafeln.md#prüfen), und für `tafel.js` statt der Liste der Applets (`applets::VERBOTEN`) diese:

- **Gesperrte Namen** (gesucht als Name im Code, nicht in Zeichenketten und Kommentaren): `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon` (Netz); `eval`, `Function` (eval); `import(`, `importScripts` (Nachladen); `Worker`, `SharedWorker` (Worker); `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie` (Speicher); `parent`, `top`, `opener`, `window.open` (andere Fenster). Als Eigenschaft eines anderen Objekts ist ein Name erlaubt (`rect.top`, `knoten.parent`), ebenso als Schlüssel (`{top: 4}`); über `window.`, `self.`, `globalThis.` oder `frames.` angesprochen ist er gesperrt. Die Meldung nennt Namen, Grund und Zeile: „`top` (andere Fenster) ist in einer Erklärkachel gesperrt (Skript, Zeile 3). Die Kachel spricht nur mit `Erklaer`; als Eigenschaft (`r.top`) ist das Wort erlaubt.“
- **`__erklaerTakt`** darf im geschickten Skript nicht vorkommen: Den Takt setzt der Kern.
- **Takt in jeder Schleife:** In den Rumpf jeder `for`-, `while`- und `do`-Schleife setzt der Kern gleich hinter die öffnende Klammer `__erklaerTakt();`, in derselben Zeile (die Zeilennummern im Skript bleiben, wie der Tutor sie geschrieben hat). Eine Schleife ohne `{ }` lehnt er ab: „Zeile 4: Die Schleife `for` hat keinen Rumpf in `{ }`. Schreib ihn in geschweifte Klammern, damit der Kern den Takt einsetzen kann.“ Das `while` hinter `do { … }` ist keine eigene Schleife.
- **Lesbarkeit:** Der Leser kennt Zeichenketten (`'…'`, `"…"`), Vorlagen-Literale (`` `…${…}…` ``, der Code in `${…}` wird mitgelesen, auch eine Schleife darin), Kommentare (`//`, `/* */`) und reguläre Ausdrücke (`/…/` nach einem Operator, `(`, `,`, `=` oder Schlüsselwörtern wie `return`). Ein Skript, das er nicht zu Ende lesen kann (Zeichenkette, Kommentar oder Vorlagen-Literal nicht geschlossen, Klammer ohne Gegenstück hinter `for (`), lehnt er mit Zeile ab. Er ist kein JS-Parser: Was er nicht als Schleife erkennt, fängt die zweite Schicht (Puls, unten).
- Beim Zeigen und in `lern pruefe` gilt dasselbe für die gespeicherte `tafel.js`, und jede Schleife muss ihren Takt schon haben („Zeile 4: Der Schleife `while` fehlt der Takt …“).

**Grenze:** Das ist eine Hilfe für das Modell, keine Sicherheit. Die Sicherheit ist der Rahmen (`sandbox="allow-scripts"` ohne `allow-same-origin`, CSP `default-src 'none'`, kein `unsafe-eval`). Schreibweisen wie `window["fetch"]` oder `fetch` findet die Prüfung nicht; die CSP blockt sie trotzdem.

## Vertrag des Grundgerüsts

Die Seite des Tutors (`tafel.md` und `tafel.js`) spricht nur mit `Erklaer`, nie mit der App. Das Grundgerüst lädt der Rahmen vor `tafel.js` (nach KaTeX und dem Kit), nur bei `geruest: 1`.

### Für die Seite

- **Schritte:** Ein Element mit `data-schritt="n"` (ganze Zahl ab 1) ist bis Schritt `n` verborgen und erscheint ab Schritt `n` (eingeblendet nach dem Tempo der App, `bewegung` im `init`). Die Zahl der Schritte ist das größte `n` der Seite; eine Seite ohne `data-schritt` hat 0 Schritte. `Erklaer.bei(n, fn)` ruft `fn(neu)` beim Eintritt in Schritt `n` (`neu` ist `true`, wenn `n` der Zielschritt ist, sonst `false`). Ein Sprung nach Schritt `n` stellt den Zustand her, als wären 1 bis `n` gelaufen: Das Grundgerüst ruft dazu die `bei` von 1 bis `n` in dieser Reihenfolge. Jede Funktion bei `bei` muss das aushalten (setzen, nicht dazuzählen). Zurück nach Schritt `m < n` heißt: alle `data-schritt > m` verbergen, die Zeige-Schicht leeren und die `bei` von 1 bis `m` noch einmal rufen.
- **Teile:** `data-teil="<name>"` an einem HTML- oder SVG-Element benennt eine Stelle, auf die gezeigt werden kann. In einer Formel: `\htmlClass{teil-<name>}{…}` (wie im Muster). In Canvas oder 3D: `Erklaer.teil(name, () => ({x, y, b, h}))` in Pixeln der Seite, gefragt in dem Moment, in dem gezeigt wird (darf `null` geben: gerade nicht zu sehen). Namen: `a-z`, `0-9`, `-`, 1 bis 40 Zeichen, je Seite einmal. Ein Teil ist zu sehen, wenn es ein Rechteck mit Fläche hat und nicht in einem verborgenen `data-schritt` liegt.
- **Regler:** `Erklaer.regler(name, {titel, von, bis, wert, schritt, einheit}, fn)` legt einen Regler an festem Platz an (Leiste unten in der Kachel), ruft `fn(wert)` sofort mit `wert` und dann bei jeder Änderung (Hand oder Befehl). `name` wie ein Teil; `titel` und `einheit` sind Text, `von < bis`, `von ≤ wert ≤ bis`, `schritt > 0` (sonst ein Hundertstel des Bereichs). Höchstens 10 Regler. Ein Regler ist zugleich ein Teil `regler-<name>`, auf den gezeigt werden kann.
- **Bewegung:** `Erklaer.jedesBild(fn)` statt eigenem `requestAnimationFrame`; `fn(t)` bekommt die Zeit in ms seit dem Start. Das Grundgerüst misst die Zeit je Bild (siehe „Rechenzeit“). Gibt `fn` `false` zurück, endet die Bewegung.

### Befehle von außen

Neue Nachricht im Applet-Protokoll v1 (App → Kachel): `{typ: "befehl", nr, befehl}`. `befehl` ist genau eines von:

| Befehl | Wirkung |
|---|---|
| `{schritt: n}` | Sprung nach Schritt `n` (0 bis Zahl der Schritte), wie oben |
| `{zeige: {art, teil, nach?}}` | Zeichen in der Zeige-Schicht auf `teil`. `art`: `zeiger`, `kreis`, `pfeil`, `farbe`, `streichen`. `nach` (ein zweiter Teil) nur und immer bei `pfeil`: Pfeil von `teil` nach `nach` |
| `{regler: {name, wert}}` | Regler auf `wert` (auf `von`…`bis` begrenzt), ruft seine Funktion |
| `{weg: true}` | alle Zeichen der Zeige-Schicht weg, auch Streichen |
| `{ende: true}` | nur von der App, nie im Drehbuch: Sprung auf den letzten Schritt, ohne Bewegung und ohne Maus. Die App schickt ihn jeder Kachel, zu der gerade kein Satz läuft (nach einem Neustart, ein Abschnitt noch nicht oder nicht mehr dran), damit sie nicht leer auf Schritt 0 steht (LK1, 0.8.14) |

Die Kachel meldet ihre Reglerwerte von selbst als `{typ: "stand", werte: {name: wert}}` (bei jeder Änderung, auch durch einen Befehl, und noch einmal mit den Startwerten, sobald die App `init` schickt: die Regler entstehen, bevor die App lauscht). Die App hält sie nur, solange der Rahmen lebt, und `wo_bin_ich` gibt sie als `app.applet.werte` weiter: Der Tutor liest, was der Lernende sieht, bevor er etwas über das Bild behauptet (AP1). Regler einer Kachel im Brett nehmen den Zeiger selbst an; die Karte wartet nicht auf einen Klick wie eine Tafel-Karte (`aktiv`).

Antwort (Kachel → App): `{typ: "getan", nr}` oder `{typ: "befehl_fehler", nr, grund}`. `grund` ist ein deutscher Satz, den der Tutor wörtlich bekommt, mit dem, was es gibt: „Teil „x“ gibt es nicht oder ist noch nicht zu sehen; es gibt: deckel, linie, mantel.“, „Regler „mu“ gibt es nicht; es gibt: lambda.“, „Schritt 9 gibt es nicht; die Kachel hat 6 Schritte.“ Ziel: sichtbar nach höchstens 100 ms.

### Zeige-Schicht

Ein SVG über der ganzen Seite, ohne Maus (`pointer-events: none`), gezeichnet vom Grundgerüst, nie von der Seite. Lage aus dem Rechteck des Teils beim Zeigen; ändert sich die Größe der Kachel, zeichnet das Grundgerüst die stehenden Zeichen an der neuen Lage neu (Testpunkt 4). Farben nach Zeichenregel 6 der App ([Whiteboard](whiteboard.md)): Kreis und Pfeil in `var(--accent)`, Streichen orange, Zeiger in `var(--accent)`, Farbe als Hinterlegung in `var(--accent)` mit geringer Deckkraft. Zeiger, Kreis, Pfeil und Farbe verblassen nach dem Tempo der App; Streichen bleibt bis `weg` oder ein Sprung zurück.

### Rechenzeit

Zwei Schichten, damit eine schwere oder kaputte Kachel nur sich selbst anhält, nie die App (Testpunkt 8):

1. **Takt:** `__erklaerTakt()` steht durch den Kern in jeder Schleife. Das Grundgerüst legt es als nicht überschreibbare Funktion an (`Object.defineProperty(window, "__erklaerTakt", {value, writable: false, configurable: false})`). Es merkt sich den Beginn der laufenden Aufgabe (zurückgesetzt bei jedem Bild, Befehl und Ereignis, das das Grundgerüst weiterreicht) und wirft, wenn sie länger als 200 ms am Stück rechnet. Dann hält das Grundgerüst die Bewegung an und zeigt in der Kachel „Diese Kachel rechnet zu lange und ist angehalten“ mit dem Knopf „Neu starten“ (lädt die Seite neu).
2. **Bild und Puls:** `jedesBild` drosselt (jedes zweite Bild), wenn ein Bild mehr als 50 ms braucht, und hält nach drei Bildern über 200 ms an (dieselbe Meldung). Die Kachel meldet alle 500 ms `{typ: "puls"}`; bleibt er 3 s aus (etwa eine Endlosschleife, die der Leser nicht als Schleife erkannt hat, oder Rekursion), nimmt der Rahmen die Kachel heraus und zeigt dieselbe Meldung. Der Rest der App läuft weiter.

### Probe

App → Kachel: `{typ: "probe", nr}`. Das Grundgerüst geht alle Schritte von 1 bis zum letzten durch (ohne Bewegung, jeder Schritt fertig gezeichnet) und meldet je Schritt

`{typ: "probe", nr, schritt, teile, befunde}`

- `teile`: die Namen der Teile, die in diesem Schritt zu sehen sind (auch `regler-<name>`).
- `befunde`: je Befund `{teil?, text}`. Gesucht werden: Skriptfehler (auch beim Laden, dann als Schritt 0), KaTeX-Fehler (`.katex-error`, `text` mit der Formel), Text oder Teil, der über den Rand der Kachel ragt, zwei Beschriftungen (Text, KaTeX, `data-teil` mit Text), die sich überdecken (beide genannt), ein Regler ohne Platz in der Leiste, ein Teilname doppelt oder nicht nach der Regel. Im letzten Schritt dazu: Die Kachel zeigt außer Titeln (`h1` bis `h3`) und Reglern nichts, also keinen Text, keine Form im SVG, kein Bild und keinen gemalten Pixel im Canvas (LK1, 0.8.14). Jeder `text` nennt, was falsch ist, so dass der Tutor es berichtigen kann: „„E(r)“ überdeckt „r“ (12 px).“

Zum Schluss `{typ: "probe_ende", nr, schritte, regler}` mit der Zahl der Schritte und je Regler `{name, von, bis}`. Danach steht die Kachel wieder auf Schritt 0.

Die App (H5) lädt die Kachel dazu unsichtbar in der geplanten Größe (`breite`, `hoehe` aus `wb_probe_bitte`, sonst 960 × 540), sammelt die Meldungen und schreibt daraus `wb_probe` (unten). `ab` eines Teils ist der erste Schritt, in dem es in `teile` stand (0: schon vor Schritt 1). Kommt `probe_ende` nicht binnen 10 s, schreibt sie `wb_probe` mit dem Befund `{schritt: 0, text: "Die Probe kam nicht zurück (10 s)."}`.

## Drehbuch

Je Schritt der Lektion der Satz, den der Tutor sagt, und die Befehle an die Kachel des Abschnitts, in ihrer Reihenfolge. JSON (Typ `ErklaerDrehbuchSchritt`, Liste):

```json
[
  {"befehle": [{"schritt": 1}, {"zeige": {"art": "zeiger", "teil": "linie"}}], "satz": "Wir haben eine lange, gerade Linie mit der Ladung $\\lambda$ pro Länge."},
  {"befehle": [{"schritt": 3}, {"zeige": {"art": "kreis", "teil": "zylinder"}}], "satz": "Als Hülle nehmen wir einen Zylinder um die Linie."},
  {"befehle": [{"zeige": {"art": "pfeil", "nach": "ladung", "teil": "q"}}], "satz": "Das setzen wir oben ein."},
  {"befehle": [{"regler": {"name": "lambda", "wert": 2}}], "satz": "Doppelt so viel Ladung, doppelt so lange Pfeile."}
]
```

- 1 bis 50 Schritte; `satz` eine Zeile, 1 bis 300 Zeichen, mit `$…$`; `befehle` höchstens 10, darf fehlen oder leer sein.
- Ein Befehl wie unter „Befehle von außen“, ohne `nr`. Namen wie bei Teilen; `wert` eine endliche Zahl; `weg` nur `true`.
- Abspielen (H5): Satz sagen (Stimme oder Lesezeit), Befehle in ihrer Reihenfolge an die Kachel, dann auf „Weiter“ warten.

### Prüfung gegen die Probe (`erklaer::pruefe_drehbuch`)

Der Kern spielt das Drehbuch im Kopf mit: Er beginnt bei Schritt 0, ein Befehl `schritt` setzt den Schritt. Gegen die neueste Probe der Kachel gilt:

- `schritt` liegt in 0 bis `schritte` der Probe.
- `teil` und `nach` gibt es in der Probe und sie sind im laufenden Schritt schon zu sehen (`ab` ≤ Schritt).
- `regler.name` gibt es in der Probe, `wert` liegt in `von`…`bis`.
- Hat die Probe Schritte, setzt der erste Satz einen Schritt ab 1. Sonst steht die Kachel beim ersten Satz auf Schritt 0 und zeigt nur, was ohne `data-schritt` steht, meist nur Titel und Regler (LK1, 0.8.14).

Jeder Fehler nennt die Stelle und was es gibt: „`drehbuch[1].befehle[1]`: Teil „zylinder“ ist erst ab Schritt 3 zu sehen, das Drehbuch steht hier auf Schritt 2.“, „`drehbuch[3].befehle[0]`: Regler „lambda“ geht von -2 bis 2, nicht 5.“

## Abschnitt

Was die Vorbereitung je Punkt des Plans baut (Typ `ErklaerAbschnitt`): `punkt` (Nummer des Plan-Schritts ab 0), `tafel` (ID einer Tafel mit `geruest: 1`), `drehbuch`, `fragen`, `formeln`.

- `fragen` (höchstens 10): je `{text, optionen, richtig}` in derselben Form und mit denselben Regeln wie `wb_frage` ([Whiteboard](whiteboard.md)): `optionen` 2 bis 5 je `{text, erklaerung?}`, `erklaerung` ist die Rückmeldung zu dieser Antwort; `richtig` ist `[n]`, die Nummer der richtigen Antwort ab 0. Dazu (NO8, die Denkfrage einer festen Kachel) optional `nachhaken` (ein Satz nach richtiger Antwort, „Bist du sicher? Was wäre, wenn …“, höchstens so lang wie ein Satz des Drehbuchs) und `kleiner` (die kleinere Frage für „Weiß ich nicht“, in derselben Form, selbst ohne `kleiner`).
- `formeln` (höchstens 50): die Formeln, die im Abschnitt vorkommen, je eine Zeile ganz in `$…$`; daraus schlägt der Abschluss (H7) „auswendig“, „Formelblatt“ oder „hergeleitet“ vor.

## Ereignisse

Im Verlauf des Whiteboards (`sitzungen/`, [Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)), geprüft von `bretter::protokoll::schreibe`. Alle drei nennen den `plan` (ULID), zu dem die Vorbereitung gehört: Die Vorbereitung vergibt die ID am Anfang und schreibt dieselbe später in `wb_plan`. `brett` ist optional, denn vor „Los“ gibt es noch kein Whiteboard. `tafel` muss eine Tafel mit `geruest: 1` sein, die die Prüfung besteht.

| `art` | Pflicht | Optional | Bedeutung |
|---|---|---|---|
| `wb_abschnitt` | `plan`, `punkt` (ab 0), `tafel`, `drehbuch` | `brett`, `fragen`, `formeln` | Ein Abschnitt ist gebaut. Gibt es schon eine Probe der Tafel, muss das Drehbuch gegen sie bestehen, sonst wird die Zeile abgelehnt (mit allen Fehlern). Ein neuer `wb_abschnitt` zum selben `punkt` ersetzt den alten |
| `wb_probe_bitte` | `plan`, `tafel` | `brett`, `breite`, `hoehe` (px, ab 1) | Der Tutor bittet um eine Probe; die App lädt die Kachel unsichtbar und probt |
| `wb_probe` | `plan`, `tafel`, `schritte` (ab 0), `teile`, `regler`, `befunde` | `brett` | Ergebnis der Probe, geschrieben von der App. `teile` je `{name, ab}` (höchstens 200), `regler` je `{name, von, bis}` mit `von < bis` (höchstens 10), `befunde` je `{schritt, teil?, text}` (höchstens 100, `text` eine Zeile bis 300 Zeichen). Bestanden heißt: `befunde` ist leer |
| `wb_befehl` | `plan`, `punkt`, `zeile` (ab 0), `tafel`, `befehle` | `brett` | Befehle des Tutors an die gezeigte Kachel bei einer Zwischenfrage (H6, `erklaer_befehl`); die App gibt sie sofort an die Kachel. `tafel` ist die Kachel des Abschnitts zu `punkt`, `zeile` ein Satz seines Drehbuchs. Jeder Befehl besteht gegen die Probe und den Schritt, auf dem die Kachel steht (der Schritt des Drehbuchs bis `zeile`, dann die früheren `wb_befehl` an dieser Stelle) |

Beispiel (synthetisch):
```json
{"art": "wb_probe", "befunde": [], "plan": "01JF00000000000000000PLAN0", "regler": [{"bis": 2, "name": "lambda", "von": -2}], "schritte": 6, "tafel": "01JF0000000000000000TAFEL0", "teile": [{"ab": 1, "name": "linie"}, {"ab": 3, "name": "zylinder"}]}
```

## Stand der Vorbereitung

`erklaer::stand(vault, plan, geplant)` rechnet aus dem Log (nie aus einer Datei), wie weit die Vorbereitung ist (Typ `ErklaerVorbereitung`): `geplant` (Zahl der Plan-Punkte, vom Aufrufer), `bereit` (Zahl der fertigen Abschnitte) und je gebautem Abschnitt (neuester `wb_abschnitt` je `punkt`, nur `punkt < geplant`) ein `ErklaerAbschnittStand`:

- `punkt`, `tafel`, `fragen` (Zahl),
- `probe`: `keine` (nie gebeten), `gebeten` (`wb_probe_bitte` ohne spätere `wb_probe` dieser Tafel), `bestanden` oder `befunde` (neueste `wb_probe` der Tafel), dazu `befunde` wörtlich,
- `drehbuch`: die Fehler des Drehbuchs gegen die neueste Probe (leer: geprüft und gut; ohne Probe leer),
- `bereit`: gebaut, Probe bestanden, Drehbuch ohne Fehler und mindestens eine Frage geschrieben. Ein Abschnitt ohne `fragen` zählt nicht zum Balken.

Der Balken ist `bereit` von `geplant`; „Los“ gibt es, wenn `bereit == geplant`, oder der Nutzer startet mit den bereiten Abschnitten („3 von 7 bereit, Rest wird weiter gebaut“). `erklaer::abschnitte(vault, plan)` gibt die neuesten Abschnitte selbst, zum Abspielen.

## Was die Nachbarn bauen

- **H2 (Rahmen):** `Erklaer` nach „Vertrag des Grundgerüsts“, die Nachrichten `befehl`, `getan`, `befehl_fehler`, `puls`, `probe`, `probe_ende` im Protokoll, Wache über den Puls.
- **H3 (Vorlagen):** jede Vorlage ist eine Seite, die `tafeln::neu` mit `Quelle::Geruest` annimmt (Test im Kern) und deren Probe besteht.
- **H4 (Vorbereiten):** vergibt `plan` am Anfang, schreibt die Tafel mit `Quelle::Geruest`, dann `wb_probe_bitte`, wartet auf `wb_probe` (`erklaer::probe_von`), dann `wb_abschnitt`; höchstens zwei Runden je Kachel.
- **H5 (Abspielen):** schreibt `wb_probe`, zeigt den Balken aus `erklaer::stand` und spielt `erklaer::abschnitte`.
- **H6 (Zwischenfrage):** `erklaer::befehl::kontext(vault, plan, punkt, zeile)` ist die Zeile für die Frage (Kachel, Schritt, Teile, die zu sehen sind und erst später kommen, Regler, das Werkzeug). Braucht die Antwort ein neues Bild, baut der Tutor es mit `erklaer_bauen` und legt es selbst mit `brett_lege` als `tafel` aufs Whiteboard (die freie Frage hat das Werkzeug über den Skill `kacheln`); die App braucht dafür nichts Eigenes. Die App gibt `wb_befehl` sofort an die Kachel; nach „Weiter“ stellt sie mit `erklaer::befehl::zurueck` (alle Zeichen weg, Schritt und Regler des Drehbuchs) die Kachel dorthin zurück, wo das Drehbuch stand, und spielt den nächsten Satz.
