# Tafeln (BUEHNE-6)

Eine Tafel ist eine kleine HTML-Seite, die der Tutor (Claude über `lern-mcp`) im Gespräch baut, wenn er eine Lücke merkt: eine Erklärung mit Formeln, eine Skizze, ein Regler. Sie ist in Sekunden geschrieben, die App zeigt sie sofort auf der Bühne, und der Vault behält sie, damit sie später wieder gezeigt oder zu einem Applet ausgebaut werden kann. Logik: `lern_core::tafeln`.

## Zwei Arten (Rat vom 9. 11., the user)
- **Freies HTML:** Das Modell schreibt die ganze Seite.
- **Vorlage mit Daten:** Das Modell nennt eine Vorlage (`vorlage`, ein Key) und schickt nur `daten` (JSON). Der Code prüft die Daten gegen das Schema der Vorlage, bevor etwas gespeichert wird (Code vor KI), und meldet bei einem Fehler die Stelle und ein Beispiel. Die Seite baut das Skript der Vorlage aus den Daten.

Beide Arten liegen gleich ab und werden gleich gezeigt; eine Tafel aus einer Vorlage trägt zusätzlich `vorlage` und `daten.json`.

**Erklärkachel (0.8.9):** Eine Tafel mit `geruest: 1` ist freies HTML auf dem Grundgerüst `Erklaer` (Schritte, Teile, Regler, Befehle von außen, Probe). Für sie gelten strengere Regeln für `tafel.js` (gesperrte Namen, ein Takt in jeder Schleife); alles dazu steht in [Erklärkachel](erklaerkachel.md).

## Ort und Dateien
`tafeln/<id>-<slug>/`, in Git und synchronisiert wie `applets/`. `<id>` ist eine ULID, der Slug kommt aus dem Titel (Grundregel 2). Programme finden eine Tafel über die ersten 26 Zeichen des Ordnernamens, nie über den Slug.

- **`tafel.md`:** Frontmatter mit den Metadaten, darunter das Markup der Seite (HTML mit `<style>` und `style=`, ohne `<script>`).
  - Pflicht: `id`, `typ: tafel`, `schema: 1`, `titel` (eine Zeile, 1–200 Zeichen), `erstellt` (ISO mit Zeitzone).
  - Optional: `thema` (ID eines Themas), `knoten` [IDs von Knoten, höchstens 20], `vorlage` (Key der Vorlage, aus der die Tafel entstand), `geruest` (nur `1`: eine [Erklärkachel](erklaerkachel.md) auf dem Grundgerüst `Erklaer`, 0.8.9), `fassung` (ganze Zahl ab 1, fehlt = 1: die Nummer der Fassung, die in diesem Ordner liegt) und `geaendert` (ISO mit Zeitzone, wann sie geschrieben wurde; nur bei `fassung` ab 2).
- **`tafel.js`** (fehlt bei einer Seite ohne Skript): die Skripte der Seite als ein klassisches Skript.
- **`daten.json`** (nur mit `vorlage`): die Daten, hübsch formatiert mit sortierten Schlüsseln (Grundregel 8).

**Warum so:** Ein Ordner wie bei den Applets, weil eine Seite mit Regler Code braucht und der Rahmen Code nur als eigene Datei laden kann (seine CSP erlaubt keine Inline-Skripte, siehe „Anzeige“). Die Metadaten stehen als Frontmatter in einer `.md`-Datei und nicht in einer `meta.json`, weil eine Tafel ein Objekt nach Grundregel 4 ist (`id`, `typ`, `schema` im Frontmatter): So findet `suche` sie ohne Sonderweg mit `typ: tafel`, und Obsidian zeigt das Markup als Vorschau. Eine Tafel aus einer Vorlage nimmt Markup und Skript der Vorlage beim Schreiben mit: Sie bleibt so, wie sie gezeigt wurde, auch wenn die Vorlage sich später ändert oder verschwindet.

## Fortschreiben (additiv, 0.8.21)
Baut der Tutor an derselben Erklärung weiter, schreibt er die Tafel fort, statt eine neue anzulegen (`zeige_tafel` mit `id`). Sie behält `id`, Ordner und `erstellt`; `fassung` zählt hoch, `geaendert` bekommt die Zeit. Im Ordner liegt immer die neueste Fassung (`tafel.md`, `tafel.js`, `daten.json`), die App zeigt sie. Geschrieben wird als Ganzes: Der Ordner wird neben dem alten neu aufgebaut (alte Dateien, Verlauf mit der Fassung davor als Kopie in `verlauf/<n>/`, neue Dateien) und tauscht dann den Platz, ein Abbruch lässt also die alte oder die neue Tafel, nie eine Mischung. Bleibt nach einem Abbruch zwischen den zwei Umbenennungen ein Ordner `.alt-<Ordnername>` stehen, stellt ihn der nächste Schreibvorgang wieder her. `thema` und `knoten` ersetzen beim Fortschreiben die der Tafel, wenn sie genannt werden, sonst bleiben sie. Ein Verlaufsordner wird nie überschrieben und nie angezeigt. Eine Tafel hat höchstens 50 Fassungen. Alles Geprüfte gilt wie bei einer neuen Tafel; wird etwas abgelehnt, bleibt die Tafel, wie sie war. Alte Tafeln ohne `fassung` bleiben gültig (Fassung 1).

Drei Wege: die Seite ganz neu (`html`, bei einer Vorlage neue `daten`), `anhaengen` (HTML hinter den Text; Skripte laufen nach den alten) oder `ersetze` (`alt` muss genau einmal wörtlich im Text stehen). Anhängen und Ersetzen gehen nicht bei einer Tafel aus einer Vorlage oder einer Erklärkachel.

## Vorlagen
`vorlagen/<key>/` im Vault, in Git wie Applets; `<key>` besteht aus `a-z`, `0-9` und `-`.
- **`vorlage.html`:** eine Seite nach denselben Regeln wie freies HTML (siehe „Prüfen“), mit Inline-Skripten. Das Skript liest die Daten aus `window.__TAFEL_DATEN__` und baut daraus die Seite; Formeln, die es schreibt, setzt es selbst (`renderMathInElement(element)`).
- **`schema.json`:** die erlaubten Daten als JSON Schema, davon nur diese Wörter: `type` (`object`, `array`, `string`, `number`, `integer`, `boolean`, `null`), `properties`, `required`, `additionalProperties` (nur `true` oder `false`), `items`, `minItems`, `maxItems`, `minLength`, `maxLength`, `minimum`, `maximum`, `enum`, dazu `title`, `description`, `examples`, `default` und `$schema`, die nur beschreiben. Ein anderes Wort ist ein Fehler, damit niemand eine Regel für geprüft hält, die der Code nicht kennt. `title` und `description` der obersten Ebene beschreiben die Vorlage für das Modell; das erste Element von `examples` ist das Beispiel in einer Fehlermeldung, sonst baut der Code eines aus dem Schema. Dasselbe Beispiel zeigt die App im Reiter „Tafel“ unter „Vorlagen“ mit „Beispiel zeigen“: Es wird einmal als Tafel „Beispiel: <title>“ geschrieben (`tafeln::beispiel`) und danach wieder gezeigt. Darum hat jede Vorlage oben ein vollständiges `examples`.

Beispiel (synthetisch): `schema.json` einer Liste von Schritten
```json
{
  "additionalProperties": false,
  "properties": {
    "schritte": { "items": { "examples": ["$E = mc^2$"], "minLength": 1, "type": "string" }, "minItems": 1, "type": "array" }
  },
  "required": ["schritte"],
  "title": "Schritte untereinander",
  "type": "object"
}
```
Daten `{"schritte": ["a", 3]}` ergeben: „`daten.schritte[1]`: erwartet Text, gefunden Zahl 3. Beispiel: "$E = mc^2$"“.

### Vorlage `funktion`: Funktionsgraphen mit Reglern
Interaktiver Funktionsplotter für 1 bis 4 Funktionen oder Kurven $f(x)$ mit Reglern für Parameter. Ausdrücke werden ohne `eval` geparst (unterstützt Zahlen, Exponentialschreibweise `1e-3`, Variable `x`, Parameternamen aus `regler`, Konstanten `pi`, `e`, Operatoren `+`, `-`, `*`, `/`, `^` und Funktionen `sin`, `cos`, `tan`, `exp`, `sqrt`, `abs`, `ln`/`log`, `atan`, `asin`, `acos`, `pow(a, b)`).

**Felder in `daten.json`:**
- `funktionen` (Pflicht, Array, 1–4 Kurven):
  - `ausdruck` (Pflicht, Text, 1–200 Zeichen): mathematischer Ausdruck in `x` und den Regler-Namen, z. B. `"a * sin(b * x)"`.
  - `bezeichnung` (optional, Text, max. 50 Zeichen): Beschriftung der Kurve, z. B. `"f(x)"`.
  - `farbe` (optional, Text, `"accent" | "gruen" | "orange" | "pink" | "rot" | "ink" | "muted"`).
  - `stil` (optional, Text, `"durchgezogen" | "gestrichelt" | "gepunktet"`).
- `regler` (optional, Array, max. 6 Schieberegler):
  - `name` (Pflicht, Text, 1–10 Zeichen): Variablenname im Ausdruck, z. B. `"a"`.
  - `titel` (optional, Text, max. 50 Zeichen): Beschriftung am Schieber, z. B. `"Amplitude a"`.
  - `min` (Pflicht, Zahl): Minimalwert.
  - `max` (Pflicht, Zahl): Maximalwert.
  - `wert` (Pflicht, Zahl): Startwert.
  - `schritt` (optional, Zahl > 0): Schrittweite, z. B. `0.1`.
  - `einheit` (optional, Text, max. 20 Zeichen): z. B. `"m"`, `"Hz"`.
- `titel` (optional, Text, max. 100 Zeichen): Überschrift über dem Graph.
- `formel` (optional, Text, max. 200 Zeichen): KaTeX-Formel zur Anzeige, z. B. `"$f(x) = a \\sin(bx)$"`.
- `x_min` (optional, Zahl, -1000..1000, Standard -10).
- `x_max` (optional, Zahl, -1000..1000, Standard 10, bei `x_min >= x_max` automatisch `x_min + 1`).
- `y_min` (optional, Zahl, -1000..1000): untere y-Grenze (automatisch skaliert, wenn weggelassen).
- `y_max` (optional, Zahl, -1000..1000, bei `y_min >= y_max` automatisch `y_min + 1`): obere y-Grenze (automatisch skaliert, wenn weggelassen).

Beispiel `daten.json`:
```json
{
  "formel": "$f(x) = a \\sin(b x)$",
  "funktionen": [
    {
      "ausdruck": "a * sin(b * x)",
      "bezeichnung": "f(x)",
      "farbe": "accent"
    }
  ],
  "regler": [
    {
      "max": 5,
      "min": 0,
      "name": "a",
      "schritt": 0.1,
      "titel": "Amplitude a",
      "wert": 1
    },
    {
      "max": 10,
      "min": 0.5,
      "name": "b",
      "schritt": 0.5,
      "titel": "Frequenz b",
      "wert": 2
    }
  ],
  "titel": "Sinuswelle mit Reglern",
  "x_max": 10,
  "x_min": -10
}
```

### Vorlage `zeiger`: Zeiger- und Phasordiagramme, komplexe Ebene
Zeigerdiagramm für Wechselgrößen (Phasoren), komplexe Zahlen ($z = x + iy = r e^{i\varphi}$) und Vektoraddition/Interferenz.

**Felder in `daten.json`:**
- `zeiger` (Pflicht, Array, 1–8 Zeiger):
  - `name` (Pflicht, Text, 1–50 Zeichen): Bezeichnung des Zeigers als Klartext (kein $...$), z. B. `"E_1"`.
  - `betrag` (Pflicht, Zahl, 0..1000): Betrag / Länge des Zeigers $r \ge 0$.
  - `winkel_grad` (Pflicht, Zahl, -360..360): Phasenwinkel in Grad gegen die positive reelle Achse.
  - `farbe` (optional, Text, `"accent" | "gruen" | "orange" | "pink" | "rot" | "ink" | "muted"`).
  - `stil` (optional, Text, `"durchgezogen" | "gestrichelt"`).
- `modus` (optional, Text, `"polar" | "kette" | "komplex"`, Standard `"polar"`):
  - `"polar"`: alle Zeiger starten im Ursprung.
  - `"kette"`: Zeiger werden Spitze-an-Fuß verkettet (Vektoraddition).
  - `"komplex"`: komplexe Ebene mit Re- und Im-Projektionen.
- `summe` (optional, Boolean): zeichnet den Summenzeiger vom Ursprung zur Spitze der Zeigerkette (bei "kette") bzw. zur Gesamtsumme in Akzentfarbe.
- `r_max` (optional, Zahl, 0.1..1000): Maximalradius für die Skalierung (automatisch, wenn weggelassen).
- `einheit` (optional, Text, max. 20 Zeichen): z. B. `"V"`, `"A"`.
- `titel` (optional, Text, max. 100 Zeichen): Überschrift.
- `formel` (optional, Text, max. 200 Zeichen): KaTeX-Formel zur Anzeige.

Beispiel `daten.json`:
```json
{
  "formel": "$E_\\text{ges} = E_1 + E_2$",
  "modus": "kette",
  "summe": true,
  "titel": "Interferenz zweier Teilwellen",
  "zeiger": [
    {
      "betrag": 1,
      "name": "E_1",
      "winkel_grad": 0
    },
    {
      "betrag": 1,
      "name": "E_2",
      "winkel_grad": 90
    }
  ]
}
```

### Vorlage `skizze`: Koordinatenkreuz mit benannten Achsen und Beschriftung (0.8, S4)
Eine Skizze wie im Skriptum: Das Achsenkreuz liegt in der Mitte, beide Achsen laufen symmetrisch von $-b$ bis $+b$, mit Pfeilspitzen, Teilstrichen und Zahlen. Punkte und Linien tragen ihre Beschriftung, die Beschriftungen überlappen weder einander noch Achsen, Teilstriche oder Linien (das Programm sucht je Text den ersten freien Platz).

**Felder in `daten.json`:**
- `achsen` (Pflicht): `x` und `y`, je mit `name` (Pflicht, Klartext, max. 30 Zeichen) und `einheit` (optional, max. 20 Zeichen). Beschriftet als „Name / Einheit“ am Ende der Achse.
- `bereich` (optional, Zahl, 0,1..1000, Standard 5): halbe Breite und Höhe.
- `punkte` (optional, höchstens 12): `{name, x, y, farbe?}`.
- `linien` (optional, höchstens 12): `{von: [x, y], bis: [x, y], name?, pfeil?, stil?, farbe?}`; `pfeil` Standard ja, `stil` `durchgezogen` oder `gestrichelt`.
- `titel`, `formel` (optional wie bei den anderen Vorlagen).

```json
{
  "achsen": {"x": {"name": "x", "einheit": "m"}, "y": {"name": "y"}},
  "bereich": 4,
  "linien": [
    {"bis": [0, 0], "name": "einfallender Strahl", "von": [-3, 3]},
    {"bis": [3, 3], "name": "reflektierter Strahl", "von": [0, 0]}
  ],
  "titel": "Brewster-Winkel"
}
```

### Vorlage `herleitung`: Schrittweises Aufdecken
Mathematische Herleitung, deren Rechenschritte nacheinander aufgedeckt werden können. Mit Formeln (KaTeX), Erklärungen und optionalen Hinweisen / Tipps zum Mitdenken vor dem Aufdecken.

**Felder in `daten.json`:**
- `schritte` (Pflicht, Array, 1–20 Schritte):
  - `formel` (Pflicht, Text, 1–500 Zeichen): mathematische Formel (KaTeX). Optional mit Marken `\htmlClass{t-<name>}{…}` (Name aus `a-z`, `0-9`, `-`), siehe „Übergänge“.
  - `erklaerung` (optional, Text, max. 500 Zeichen): Erklärungstext zum Schritt.
  - `hinweis` (optional, Text, max. 300 Zeichen): Denkanstoß / Tipp, der vor dem Aufdecken des Schritts einsehbar ist.
  - `nummer` (optional, Text, max. 20 Zeichen): Formelnummerierung, z. B. `"(1)"`.
- `titel` (optional, Text, max. 100 Zeichen): Überschrift der Herleitung.
- `ziel` (optional, Text, max. 200 Zeichen): Zielformel oder Aussage.

Beispiel `daten.json`:
```json
{
  "schritte": [
    {
      "erklaerung": "Ansatz: ebene Welle in Ausbreitungsrichtung $z$.",
      "formel": "$E(z, t) = E_0 \\cos(k z - \\omega t)$"
    },
    {
      "erklaerung": "Zweimalige partielle Ableitung nach dem Ort $z$.",
      "formel": "$\\frac{\\partial^2 E}{\\partial z^2} = -k^2 E(z, t)$",
      "hinweis": "Kettenregel anwenden."
    },
    {
      "erklaerung": "Zweimalige partielle Ableitung nach der Zeit $t$.",
      "formel": "$\\frac{\\partial^2 E}{\\partial t^2} = -\\omega^2 E(z, t)$"
    },
    {
      "erklaerung": "Einsetzen mit der Dispersionsrelation $\\omega = c k$ ergibt die Wellengleichung.",
      "formel": "$\\frac{\\partial^2 E}{\\partial z^2} - \\frac{1}{c^2} \\frac{\\partial^2 E}{\\partial t^2} = 0$"
    }
  ],
  "titel": "Wellengleichung aus ebenem Wellenansatz",
  "ziel": "Beweis, dass der Kosinusansatz die Wellengleichung löst"
}
```

**Übergänge:** Beim Aufdecken geht die vorige Formel sichtbar in die neue über. Teile, die in beiden Formeln dieselbe Marke `\htmlClass{t-<name>}{…}` tragen, wandern an ihren neuen Platz (bei mehreren gleichen Marken paart die k-te mit der k-ten); alles Übrige der alten Formel blendet aus, alles Übrige der neuen blendet ein. Ohne Marken wird weich überblendet, alte Daten laufen unverändert. KaTeX erlaubt hier nur `\htmlClass` mit Klassen `t-…`. Bedienung: Zurück, Nächster Schritt, Noch einmal (spielt den letzten Übergang erneut), Leertaste und Pfeiltasten (rechts/unten weiter, links/oben bzw. Umschalt+Leertaste zurück). Mit `prefers-reduced-motion` wandert nichts, es wird nur überblendet.

Beispiel mit Marken (Strahlradius eines Gaußstrahls), `schritte` in `daten.json`:
```json
[
  {
    "erklaerung": "Quadrat des Strahlradius.",
    "formel": "$\\htmlClass{t-w}{w(z)}^2 = \\htmlClass{t-w0}{w_0}^2 \\left(\\htmlClass{t-b}{1 + \\frac{z^2}{z_0^2}}\\right)$"
  },
  {
    "erklaerung": "Wurzel ziehen: Quadrate und Klammer fallen weg, die Wurzel kommt dazu.",
    "formel": "$\\htmlClass{t-w}{w(z)} = \\htmlClass{t-w0}{w_0} \\htmlClass{t-r}{\\sqrt{\\htmlClass{t-b}{1 + \\frac{z^2}{z_0^2}}}}$"
  },
  {
    "erklaerung": "Durch $w_0$ teilen: $w_0$ wandert in den Nenner.",
    "formel": "$\\frac{\\htmlClass{t-w}{w(z)}}{\\htmlClass{t-w0}{w_0}} = \\htmlClass{t-r}{\\sqrt{\\htmlClass{t-b}{1 + \\frac{z^2}{z_0^2}}}}$"
  }
]
```

### Vorlage `whiteboard`: eine Erklärung entsteht Schritt für Schritt
Eine Tafel 160 × 90 Einheiten (16 : 9, Ursprung links oben, x nach rechts, y nach unten), auf der jeder Schritt seine Elemente an ihrem festen Platz einblendet; was erschienen ist, bleibt stehen. **Die Lage steht in den Daten und wird nie berechnet oder neu angeordnet:** Der Lernende merkt sich Inhalte über ihren Ort, deshalb steht jedes Element bei jedem Öffnen, in jeder Fensterbreite und in jedem Stand an derselben Stelle. Nachbau und Abnahme: [whiteboard-lektion](../nachbau/whiteboard-lektion.md) (Teil 1).

**Felder in `daten.json`:**
- `titel` (Pflicht, Text, 1–100 Zeichen): oben mittig auf der Tafel.
- `schritte` (Pflicht, Array, 1–30):
  - `satz` (Pflicht, 1–300 Zeichen): der Untertitel, mit `$…$`.
  - `titel` (optional, höchstens 60): Name des Schritts in „Schritt 2 von 5: Linear“ und an seiner Marke.
  - `halt` (optional, `true`): Nach diesem Schritt hält das Abspielen an (Denkpause, Vorhersage).
  - `leeren` (optional, `true`): Vor diesem Schritt wird die Tafel bis auf den Titel leer.
  - `kaesten` (höchstens 8): `{x, y, b, h, titel?, farbe?}`, Rahmen mit Überschrift darüber.
  - `texte` (höchstens 8): `{x, y, text, groesse?: "klein"|"normal"|"gross", farbe?}`, links oben an (x, y), Text mit `$…$`.
  - `formeln` (höchstens 8): `{x, y, formel, farbe?}`, `formel` ganz in `$…$`; `x` ist die Mitte, `y` die Oberkante.
  - `pfeile` (höchstens 8): `{von: [x, y], nach: [x, y], spitze?: true, gestrichelt?: false, farbe?, text?}`; ohne Spitze eine Strecke, `text` (höchstens 80) über der Mitte.
  - `skizzen` (höchstens 8): `{form: "achsen"|"kreis"|"ellipse"|"sinus", x, y, b, h, winkel_grad?, gestrichelt?, farbe?}` im Rechteck: Achsenkreuz durch die Mitte, Kreis, Ellipse (gegen den Uhrzeigersinn um `winkel_grad` gedreht), eine Sinus-Periode über die Breite.
  - `svg` (höchstens 2): `{x, y, b, h, svg}`, ein ganzes `<svg viewBox="…">…</svg>` (höchstens 20 000 Zeichen), eingepasst ins Rechteck; `currentColor` ist die Tintenfarbe.
  - `quelle` (optional): `{datei, seite, text?, bereich?}`, die Stelle im PDF, auf die sich der Schritt stützt; `datei` und `seite` wie bei `zeige_pdf`, `text` und `bereich` wie in dessen `markiere` (`bereich` ein Rahmen `{x, y, b, h}` in Anteilen der Seite). Heute nur gespeichert und in der Form geprüft; gegen das PDF geprüft und links gezeigt wird sie mit Teil 4 der Abnahmeliste.
- `id` (optional) an jedem Element: ein Name aus `a-z`, `0-9`, `-` (höchstens 20 Zeichen), einmal je Tafel, damit spätere Schritte auf das Element verweisen können. Ohne `id` ändert sich nichts.
- `farbe` überall: `"accent"|"gruen"|"orange"|"pink"|"rot"|"ink"|"muted"`, Standard `ink` (dieselben Tokens wie `funktion` und `zeiger`).
- Lagen: `x` und `b` 0..160, `y` und `h` 0..90.

**Was der Kern zusätzlich zum Schema prüft** (`lern_core::tafeln::whiteboard`, beim Schreiben und in `lern pruefe` an einer gespeicherten `daten.json`): `y` in `von`/`nach` höchstens 90; `formel` steht ganz in `$…$`; jedes `id` hat die Form oben und kommt in der Tafel nur einmal vor; `quelle.bereich` liegt ganz auf der Seite (dieselbe Regel wie `markiere.bereich`); `svg` nach den Regeln für freies Markup (siehe „Prüfen“: nichts nachladen, keine Inline-Handler, keine Adresse nach außen), dazu kein `<script>`, kein `javascript:` und kein `<foreignObject>`. Die Meldung nennt die Stelle (`daten.schritte[2].svg[0].svg`). Die eigentliche Grenze bleibt die CSP des Rahmens, die weder Skripte noch Handler aus dem Markup ausführt.

**Bedienung:** Beim Zeigen ist die Tafel leer bis auf den Titel und hat den Fokus (Esc und Alt+T gehen weiter an die App, siehe „Anzeige“). Ein Schritt blendet in fester Reihenfolge ein (Kästen: Überschrift, dann der Rahmen als Strich; Skizzen und `svg`; Pfeile, die Spitze zuletzt; Texte und Formeln), zusammen in höchstens 0,6 s. „Abspielen“ geht von selbst weiter: Ein Schritt steht 2 s plus 60 ms je Zeichen seines Satzes, mindestens 4 s, höchstens 15 s; nach einem Schritt mit `halt` und nach dem letzten hält es an. Nichts startet von selbst. Leiste: „Zurück“ (←), „Abspielen“/„Pause“ (Leertaste), „Weiter“ (→), „Schritt 3 von 5: <titel>“, „Noch einmal“ (R), „Alles zeigen“ (Ende), Pos1 an den Anfang; darunter eine Marke je Schritt zum Springen. Springen zeigt sofort den Stand nach dem Zielschritt, nur dieser zeichnet sich. Pause hält auch das Zeichnen an; „Weiter“ beendet es. Mit `prefers-reduced-motion` oder `bewegung: "aus"`/`"dezent"` im `init` erscheint jeder Schritt sofort fertig. Die Leertaste auf einem Knopf drückt diesen Knopf. Unter 480 px Breite scrollt die Tafel waagrecht, statt die Schrift unter 12 px zu verkleinern.

**Aussehen:** Zeichnung als SVG (viewBox 1600 × 900), Texte und Formeln als HTML darüber, in % der Tafel gesetzt und in `cqw` groß, damit sie mit ihr skalieren. Nicht als `foreignObject` im SVG, weil WebKit dort die positionierten Teile von KaTeX ungeskaliert zeichnet. Farben stehen als Werte am Element (beim `init` neu gelesen), damit das Bild für den Tutor sie behält.

**Bild für den Tutor:** Die Seite antwortet selbst auf `bild` (Klasse `kit`): eine Kopie des SVG im aktuellen Stand, die sichtbaren Texte darin als `foreignObject`, gezeichnet mit `Kit.png`.

Beispiel `daten.json` (gekürzt; vollständig als `examples` in `schema.json`):
```json
{
  "schritte": [
    {
      "formeln": [{ "formel": "$\\vec E = \\begin{pmatrix} E_{0x} \\cos(\\omega t) \\\\ E_{0y} \\cos(\\omega t - \\delta) \\end{pmatrix}$", "x": 32, "y": 9 }],
      "satz": "Zwei senkrechte Komponenten mit dem Phasenunterschied $\\delta$ legen fest, welche Bahn die Spitze von $\\vec E$ läuft.",
      "titel": "Ansatz"
    },
    {
      "formeln": [{ "farbe": "gruen", "formel": "$\\delta = n\\pi$", "x": 28, "y": 59 }],
      "kaesten": [{ "b": 44, "farbe": "gruen", "h": 40, "titel": "Linear", "x": 6, "y": 30 }],
      "pfeile": [{ "farbe": "gruen", "nach": [38, 35], "von": [18, 55] }],
      "satz": "Bei $\\delta = n\\pi$ schwingen beide im Takt: Die Spitze pendelt auf einer Geraden.",
      "skizzen": [{ "b": 32, "farbe": "muted", "form": "achsen", "h": 24, "x": 12, "y": 33 }],
      "titel": "Linear"
    },
    {
      "halt": true,
      "kaesten": [{ "b": 44, "farbe": "accent", "h": 40, "titel": "Zirkular", "x": 58, "y": 30 }],
      "satz": "Bei gleichen Amplituden und $\\delta = \\pi/2$ läuft sie auf einem Kreis. Warum gerade ein Kreis?",
      "skizzen": [{ "b": 20, "farbe": "accent", "form": "kreis", "h": 20, "x": 70, "y": 35 }],
      "titel": "Zirkular"
    }
  ],
  "titel": "Drei Arten der Polarisation"
}
```

## Schreiben
- Nur über `lern_core::tafeln` (MCP: `zeige_tafel`). Der Kern nimmt das HTML so, wie das Modell es schreibt, auch als ganze Seite mit `<html>` und `<head>`; mit einer Vorlage nimmt er `vorlage.html`. Die Inline-Skripte (`<script>…</script>`) nimmt er heraus und schreibt sie in ihrer Reihenfolge, getrennt durch `;`, nach `tafel.js`; der Rest wird der Text von `tafel.md`. Zeilenenden werden LF.
- Eine neue Tafel entsteht als Ganzes: alle Dateien atomar (`write_atomic`) in `tafeln/.neu-<id>/`, das danach in den endgültigen Ordner umbenannt wird.
- Eine Tafel wird nie geändert. Eine bessere Fassung ist eine neue Tafel mit neuer ID; die alte bleibt, bis der Nutzer sie löscht.
- **Größe:** höchstens 512 KB (524 288 Bytes) für alle Dateien der Tafel zusammen (`tafel.md` mit Frontmatter, `tafel.js`, `daten.json`), beim Schreiben wie beim Prüfen gleich gezählt: Was gespeichert wird, lässt sich auch zeigen. Wer mehr braucht, baut ein Applet.

## Prüfen
Beim Schreiben (abgelehnt mit dem Grund, nichts wird geschrieben), beim Zeigen (eine Tafel, die nicht besteht, zeigt die App nicht) und in `lern pruefe <vault>` (Fehler):
- **Frontmatter:** Pflichtfelder, `typ: tafel`, `schema: 1`, `id` gleich dem Anfang des Ordnernamens, `erstellt` lesbar. `thema` und `knoten` müssen beim Schreiben als Thema bzw. Knoten im Vault stehen.
- **Daten:** Mit `vorlage` muss `daten.json` lesbares JSON sein. Gegen das Schema geprüft wird beim Schreiben; eine spätere Änderung der Vorlage macht alte Tafeln nicht kaputt.
- **Größe** wie oben.
- **Nichts nachladen:** kein `<script src>`, kein `<iframe>`, `<frame>`, `<object>`, `<embed>`, kein `http-equiv`, kein `@import`. `src`, `href`, `srcset`, `action`, `formaction`, `poster`, `data`, `background` und `url(…)` nur mit `#…` oder `data:`. Keine Adresse mit `://`, außer den Namensräumen unter `http://www.w3.org/` (SVG, MathML).
- **Keine Inline-Handler** wie `onclick=` oder `oninput=`: Die CSP führt sie nicht aus, im Skript geht `addEventListener`.
- **Die Sandbox-Prüfung der Applets** (`applet.sandbox`, Liste `lern_core::applets::VERBOTEN`) gilt für `tafel.js` genauso: kein Netz (`fetch(`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`), kein Nachladen (`importScripts`, `import(`), kein `eval(` und kein `new Function`, kein `Worker(`, kein Speicher (`localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`), kein `window.open(`. Die Meldung nennt die Zeile im Skript.
- **`tafel.md`** enthält kein `<script>`, Skripte stehen in `tafel.js`.
- **Warnungen im Skript:** `location` und `top.` in `tafel.js` führen zu Warnungen in `lern pruefe` (die Sandbox blockiert Navigation und Elternzugriff zur Laufzeit).
- **Vorlagen** prüft `lern pruefe` ebenso: `vorlage.html` nach den Regeln oben (Inline-Skripte erlaubt), `schema.json` lesbar und nur mit den Wörtern aus „Vorlagen“.

Die eigentliche Grenze ist die CSP der Rahmenseite mit der Sandbox, nicht diese Prüfung: Sie liest nur den Text und findet nicht jede Schreibweise (etwa `location = …`). Sie sagt dem Modell nur früher, was die CSP sonst still blockt. Das Release-Gate (`scripts/sandbox-selbsttest.sh`) prüft den Tafel-Rahmen (`tafel.html`) in der echten Webview: unter Linux in jedem CI-Lauf, unter Windows/WebView2 vor dem Release. Dazu lädt es drei echte Tafeln (frei mit Skript, frei ohne Skript, aus der Vorlage `funktion`; `app/src/applet/tafel-proben/`, so wie der Kern sie schreibt) je einmal über die Bühne (`TafelFlaeche`) und als Kachel (`RahmenKarte`) und verlangt von allen sechs `bereit` (0.7, Z6-T).

## Anzeige
Die Bühne zeigt eine Tafel im Rahmen der Applets (`AppletRahmen`): iframe mit `sandbox="allow-scripts"` ohne `allow-same-origin` (kein Zugriff auf die App, den Vault und Tauri), dieselbe Härtung (`haertung.js`) und derselbe Lader (`frame.js`). Nur die Rahmenseite ist eine eigene, `app/public/applet/tafel.html`, mit der CSP der Applets (`default-src 'none'`, kein `connect-src`, Bilder nur `data:`, keine Frames und Worker) und zwei Zusätzen, beide nur aus der App selbst: `style-src 'unsafe-inline'` für `<style>` und `style=` und `font-src` für die Schriften von KaTeX. Die Seite darf deshalb selbst kein Inline-`<style>` haben, sonst setzt Tauri einen Hash in die CSP, und `'unsafe-inline'` gilt nicht mehr.
- **Reihenfolge:** das Markup aus `tafel.md` und die Daten als `window.__TAFEL_DATEN__` (ohne Vorlage `null`); dann KaTeX (`katex.min.js` und `auto-render`, gebündelt aus `app/package.json`) und das Applet-Kit; dann setzt der Rahmen die Formeln im Markup und antwortet auf `init`; zuletzt `tafel.js` (über das Asset-Protokoll, Bereich `**/tafeln/*/tafel.js`).
- **Bild für den Tutor** (BUEHNE-8): Auf `bild` antwortet der Rahmen mit der ganzen sichtbaren Seite als PNG, so groß wie der Rahmen und an der Stelle, an die gerollt ist: eine Kopie der Seite in einem `foreignObject`, jedes Element mit seinem berechneten Stil (die Stylesheets des Rahmens lädt das Bild nicht), Canvas als Bild, Regler mit ihrem Wert, gezeichnet wie ein Applet (`Kit.png`, höchstens 1568 px an der langen Kante). So sieht der Tutor auch, was übereinanderliegt oder abgeschnitten ist (Lernstunde 1. 12.). Eine Seite auf dem Kit (`Kit.start`) antwortet selbst. **Formeln in `foreignObject`** zeichnet `Kit.png` mit (geprüft in WebKitGTK: kein verschmutzter Canvas). Weil das Bild ohne die Stylesheets der Seite entsteht, zeigt es von KaTeX nur das MathML, das die Webview selbst setzt; das HTML von KaTeX blendet `Kit.png` dort aus, sonst stünde es als Rohtext daneben. Unter WebView2 (Windows) nicht geprüft. Was CSS mit `::before`/`::after` setzt und Schriften, die die Seite nachlädt, fehlen im Bild ([Bühne](buehne.md#was-der-tutor-sieht-buehne-8)).
- **Formeln:** `$…$`, `$$…$$`, `\(…\)` und `\[…\]` im Markup setzt der Rahmen. Für Text, den das Skript später schreibt: `katex.render(tex, element)`, `renderMathInElement(element)` oder `Kit.formel(element, tex, block)`.
- **Aussehen:** die Design-Tokens der App (`var(--paper)`, `var(--sheet)`, `var(--ink)`, `var(--muted)`, `var(--accent)`, `var(--rule)` …). `<html data-theme>` ist `hell` oder `dunkel` wie in der App. Die Seite scrollt selbst; nur als Kachel auf dem Brett (kann nicht scrollen) zeichnet der Rahmen eine zu große Seite kleiner, bis sie ganz zu sehen ist, in Breite und Höhe, nicht unter halber Größe (AR1). Dasselbe gilt für ein Applet mit eigenem `applet.js`, dessen Inhalt über die Kachel hinausragt; passt es, bleibt es unverändert. Ein eigenes `<canvas>` liegt im Dunkeln auf hellem Grund (ohne Filter, damit Farben und Helligkeit bleiben), darum dort mit dunkler Tinte malen, nicht mit `var(--ink)`. Das Canvas von `Kit.start` behält den Grund des Kits und malt mit `info.farben`.
- **Kit (optional):** `Kit.formel` und `Kit.text` stehen bereit. `Kit.start` bleibt für Applets mit ihrer `meta.json`.
- **Bildrate und Pause** (Idee „Tafel-Animationen dürfen die App nicht ausbremsen“): Der Rahmen ersetzt `requestAnimationFrame` und `cancelAnimationFrame` der Seite. Die Rückrufe laufen höchstens alle 33 ms (rund 30 Bilder je Sekunde), auch auf schnellen Bildschirmen. Braucht ein Bild länger als 800 ms, oder drei Bilder nacheinander je länger als 120 ms, hält die Tafel an und zeigt unten rechts „Tafel pausiert: Ein Bild braucht zu lange.“ mit dem Knopf „Weiter“; nur diese Tafel steht still, die App läuft weiter. Nicht überwacht: `setInterval`, `setTimeout` und Rechnen außerhalb eines Bildes, und eine Endlosschleife in einem einzigen Rückruf, die kein Skript im selben Fenster unterbrechen kann.
- **Protokoll:** Der Rahmen antwortet auf `init` mit `bereit` (Key ist die ID, ohne Parameter, Presets und Messgrößen). Beim ersten `bereit` gibt die App dem Rahmen den Fokus, damit die Tasten der Tafel gleich wirken. Esc (ohne Umschalt- und Steuertasten, und nur, wenn die Seite es nicht selbst mit `preventDefault` nimmt) und Alt+T gibt der Rahmen als `taste {taste: "Escape"|"Alt+T"}` an die App zurück; die App löst sie aus, als wären sie in ihr gedrückt (Fenster schließen, Tutor-Leiste). Sonst spricht die Tafel nicht mit der App.

## Bühne und `wo_bin_ich`
`zeige_tafel` schreibt nach dem Speichern den Bühnenbefehl `{"art":"tafel","tafel":"<id>","titel":"…"}` (siehe [Bühne](buehne.md)); mit `id` zeigt es eine vorhandene Tafel wieder. Gibt es unter `tafeln/` keinen Ordner mit dieser ID (oder ist es keine ULID), lehnt es ab („Keine Tafel mit der ID …“) und sendet nichts; besteht die Tafel die Prüfung nicht, ebenso mit dem Grund. Fehlt eine Tafel, wenn die App sie zeigen will (etwa aus dem Verlauf), zeigt das Fenster diese Meldung statt der Seite. Die App meldet die gezeigte Tafel im Bühnenzustand wie die anderen Befehle. Zurückgehaltene Prüfungen betrifft das nicht: Eine Tafel ist ein eigener Inhalt des Tutors und verweist höchstens auf ein Thema und Knoten.

## Anschauen (ANSCHAUEN-LISTE)
Die Fächer-Ansicht zeigt je Thema eine Liste „Anschauen“ mit den Tafeln und Applets des Themas (abgeleitet, nie gespeichert; Logik: `lern_core::anschauen`). Eine Tafel gehört zum Thema in `thema`. Eine Tafel ohne `thema` oder mit einem Thema, das es nicht mehr gibt, gehört zu keinem Fach und steht darum in jedem Fach unter „Ohne Thema“, damit sie nicht verloren geht. Applets folgen den Regeln unter „Applets eines Fachs“ in [FORMAT](../FORMAT.md#applets): eines steht unter jedem seiner Themen, eines ohne Thema unter „Ohne Thema“. In einer Gruppe stehen die Tafeln zuerst, neueste zuerst (nach `erstellt`), dann die Applets nach Titel. Ein Klick schickt denselben Bühnenbefehl wie `zeige_tafel` bzw. `zeige_applet`, der Eintrag erscheint also im Tutor-Fenster und in dessen Verlauf.
