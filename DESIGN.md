# Brainfog — Verbindliches Design-System (`DESIGN.md`)

**Die eine Design-Quelle für das gesamte Repository** (vereint die bisherigen `app/src/design/REGELN.md` und `docs/DESIGN-REGELN.md`; Stand: 12. 12. 2026, im Live-Vergleich festgelegt).  
Tokens stehen in `app/src/design/tokens.css`, Basis-Bausteine in `app/src/design/base.css` und `app/src/design/notizbuch.css`, Komponenten in `app/src/design/*.tsx`.

---

## 1. Grundstil: Ruhiges Notizbuch (Hell & Dunkel)

- **Seitenfläche:** Schlichtes `var(--paper)` ohne Punkte und ohne Verläufe. **Gepunktetes Papier gibt es ausschließlich auf dem Whiteboard** (`brett.css`).
- **Farbrollen (`tokens.css`):**
  - Flächen & Linien: `--paper` (Seite), `--sheet` (Karten, Menüs, Eingaben), `--faint` (Hover, leere Balken, Mulden), `--rule` (Haarlinien), `--rule-stark` (Knopf- & Feldränder).
  - Text: `--ink` (Haupttext), `--muted` (Nebentext).
  - **Einziger Akzent:** `--accent` (gedämpftes Grün) + `--accent-soft` (dezente Fläche) + `--on-accent`. Nie als Deko-Fläche über ganze Seiten streuen.
  - Bedeutung: `--due` (Frist/nah), `--ok` (richtig/sitzt), `--bad` (Fehler/Gefahr), Stufen `--st0`–`--st3`, Fachfarben `--x1`–`--x5`, Status `--status-*`, Pause `--pause`.
  - Kontrast (D17): Jede Textfarbe hält ≥ 4,5 : 1 auf `--paper`, `--sheet` und `--faint` (`kontrast.test.ts`), hell und dunkel.
- **Schriften (`design/schriften/`, gebündelt OFL, nie aus dem Netz):**
  - `--sans` (Inter), `--serif` (STIX Two Text), `--hand` (Playpen Sans), `--atkinson` (Atkinson Hyperlegible Next), `--mono` (Atkinson Hyperlegible Mono).
  - Skala: `--t-xs` 13 px · `--t-s` 14 px · `--t-m` 15 px · `--t-l` 17 px · `--t-xl` 20 px · `--t-titel` 32 px · `--lesetext` (Einstellung 12–24 px). Keine anderen Größen, keine Großbuchstaben-Etiketten, Zahlen tabellarisch (`tabular-nums`).
- **4-px-Raster:** `--s-fein` 2 · `--s1` 4 · `--s2` 8 · `--s3` 12 · `--s4` 16 · `--s5` 20 · `--s6` 24 · `--s8` 32 · `--s12` 48 · `--s16` 64.
- **Ecken (strikt):** `--r-xs` **4 px** (Symbol-Knöpfe, Chips/Marken, Segment-Teile, Menü-Zeilen) · `--r-sm` **6 px** (Knöpfe, Eingaben, Suchfelder, Menüs, Seitenleisten-Zeilen) · `--r-md` **8 px** (Karten, Kacheln, Dialoge) · `--r-rund` **999 px ausschließlich für den Ein/Aus-Schalter** (`Schalter.tsx`). **Keine Pillen-Knöpfe, keine Pillen-Chips, keine 10/12/20-px-Karten.**

---

## 2. Verbindlicher Baustein-Katalog (alle 10 Design-Entscheidungen)

Jede neue oder überarbeitete Ansicht nutzt **ausschließlich** diese Bausteine — keine eigenen Kopien bauen (D21):

| # | Baustein | Klasse / Komponente | Verbindliches Aussehen |
|---|---|---|---|
| **1** | **Filter- & Impuls-Knöpfe** | `button` / `.chip` | **Eckig** (`--r-sm` 6 px / `--r-xs` 4 px). **Keine Pillen (`999 px`).** |
| **2** | **Symbol-Knöpfe (Icon-only)** | `<SymbolBild />`; noch keine Basisklasse (erst in `base.css` anlegen, wenn eine Ansicht sie braucht) | **Kompakt eckig:** `30 × 30 px`, `--r-xs` (4 px), rahmenlos, Hover `--faint`. Neben Eingabefeldern Höhe `--knopf-h` (32 px). Keine kreisrunden `50 %`-Icon-Knöpfe in Leisten. |
| **3** | **Aktions-Knöpfe** | `button`, `button.primaer`, `button.gefahr`, `button.verweis` | **Alle gleich hoch (`--knopf-h` = 32 px, kompakt 28 px)**, `--r-sm` (6 px). Haupt- (`primaer`), Neben- (`button`) und Gefahr-Knopf (`gefahr`) unterscheiden sich **nur durch die Farbe**, nie durch die Größe. Pro Ansicht genau **ein** `button.primaer` (D20). |
| **4** | **Menüs & Popovers** | `.menue` (+ `.menue > button`, `.gefahr`) | **Kompakt:** `--sheet`, `1 px solid var(--rule)`, `--r-sm` (6 px), zarter Schatten `var(--schatten-menue)`, `28 px`-Zeilen, ruhiger `--faint`-Hover (**kein** grüner Hover-Rahmen!). |
| **5** | **Listen** | noch keine Basisklasse (erst in `base.css` anlegen, wenn eine Ansicht sie braucht) | **Genau 2 Typen:** Hauptlisten (Themen, Lektionen, Karten, Einstellungen) sind **eckig mit Haarlinie** (`1 px solid var(--rule)`) + `--faint`-Hover. Seitenleiste, Baum & Verlauf sind **weich gerundet** (`--r-sm` 6 px) ohne Haarlinie + sanftem Hover (`color-mix(in srgb, var(--ink) 6%, transparent)`), aktiv `--accent-soft`. |
| **6** | **Karten & Kacheln** | `.karte` / `.rahmen` (Notizbuch) | **Streng `--r-md` (8 px)**, `--sheet`, `1 px solid var(--rule)`, **kein Schatten** (auch Whiteboard-Kacheln & Dialoge nutzen `--r-md`). Nur die 1–2 wichtigsten Blöcke einer Seite tragen den handgezeichneten `.rahmen` (`notizbuch.css`). Keine Karten in Karten. |
| **7** | **Tabellen** | noch keine Basisklasse (erst in `base.css` anlegen, wenn eine Ansicht sie braucht) | **Offen mit Haarlinie unten** (`1 px solid var(--rule)`), `th` in `--t-xs` halbfett `--muted`, keine senkrechten Linien, kein grauer Kopf, zarter Zeilen-Hover `--faint`. |
| **8** | **Horizontale Reiter (Tabs)** | `.reiter` | **Unterstrichen:** `2 px` grüne Linie (`--accent`) unten auf einer durchgehenden Haarlinie (`1 px solid var(--rule)`), kein graues Kästchen, keine gefüllten Mini-Reiter. |
| **9** | **Segmentwahl** | `.auswahl` | **Schmal (`26 px`)** in `--faint`-Mulde (`1 px solid var(--rule)`, `--r-sm`), enger Abstand `--s-fein`, aktiver Teil **voll grün** (`--accent` / `--on-accent`, `--r-xs`). |
| **10** | **Chips, Marken & Suche** | `.chip`, `.status`, `.mk`, `input[type="search"]` | **Chips eckig** (`--r-xs` 4 px, `22 px`, `1 px solid var(--rule)`). **Suchfelder eckig** (`--r-sm` 6 px, `--knopf-h` = 32 px). Keine runden Pillen-Chips oder Pillen-Suchfelder. |

Weitere gemeinsame Komponenten in `app/src/design/`:
- `<Dialog />` (Fokusfalle, Esc, `aria-modal`, `--r-md`), `<Schalter />` (`role="switch"`, einziger `--r-rund`), `<Hilfe />` (Erklärtext auf Abruf, nie `title=`), `<SymbolBild />` (20-px-Inline-SVG, `currentColor`), `<Tinte />` (`<Haken />`, `<Kreis />`, `<Skizze />`, `<Balken />`), `<Logo />`, `<Start />`.

---

## 3. Prüfbare Abhakliste für Reviews & PRs (D1–D22)

Ein Verstoß im PR nennt die Nummer (z. B. „D4 verletzt“). Automatisch geprüft durch `scripts/ui-pruefe.sh`, `kontrast.test.ts`, `ebenen.test.ts`, `bewegung.test.ts` und `stil-selektor.test.ts`.

### Werte
- **D1** Farben nur als `var(--…)` aus `tokens.css`. Kein Hex, `rgb()`, `hsl()` in Komponenten-CSS. Transparenz über `color-mix(in srgb, var(--x) N%, transparent)`.
- **D2** Abstände (`padding`, `margin`, `gap`, `inset`) nur `--s-fein`, `--s1`…`--s16`. Erlaubt roh: `0`, `1px`, `2px`.
- **D3** Schriftgrößen nur `--t-xs`…`--t-titel` oder `--lesetext`. `em` nur innerhalb von Formeln und Applets. Gewichte nur `400`, `500`, `600`, `700` (`650` für `h1`/Logo; `800` nur ab `28 px`).
- **D4** Ecken nur `--r-xs` (4 px), `--r-sm` (6 px), `--r-md` (8 px); `--r-rund` nur für `Schalter.tsx`; `50 %` nur für echte Ringe/Punkte. Höhe von Knöpfen und Feldern nur `--knopf-h` (32 px) bzw. `--knopf-h-klein` (28 px).
- **D5** Ebenen nur aus `--z-*` (`--z-grund` 0, `--z-inhalt` 1, `--z-leiste` 2, `--z-vollbild` 10, `--z-schwebend` 30, `--z-dialog` 40, `--z-pause` 50, `--z-entwicklung` 100, `--z-feedback` 200). Keine rohen Zahlen.
- **D6** Kein Schatten, kein Verlauf — außer Fokusring, `var(--schatten-menue)` für Menüs/Popovers und die Ausnahmen unten.

### Breite und Überlauf
- **D7** Keine feste `width`/`height` über `100 px` für Layout-Teile (`minmax()`, `min(100%, …)`, `max-width`, `auto-fill` nutzen). Fließtext bleibt bei `--zeile-max` (`68ch`).
- **D8** Jede Scrollfläche hat `scrollbar-gutter: stable`; bewusste Ausnahmen mit `scrollbar-gutter: auto` (z. B. Rechtsklick-Menüs/Popovers oder äußere Seitenhüllen mit eigener innerer Scrollfläche) sind zulässig und kurz zu begründen. Nichts Bedienbares liegt in den rechten `--ecke-rechts` einer Scrollfläche.
- **D9** Jedes Flex- oder Grid-Kind mit Text hat `min-width: 0`; lange Titel brechen um oder nutzen `text-overflow: ellipsis` mit vollem Titel im `aria-label` bzw. in `Hilfe`.
- **D10** Jede Ansicht funktioniert bei `800 × 560 px`, `1280 × 800` und `1920 × 1080` ohne waagrechte Scrollleiste.
- **D11** `position: fixed` nur für Feedback, Tutor, Diktat, Pause, Dialoge und dokumentierte Ausnahmen in `ui-pruefe.grenzen`.

### Zustände
- **D12** Jede Ansicht mit Daten hat 4 Zustände: **Laden** (erst nach 200 ms sichtbar, ruhiger Satz), **Leer** (was fehlt + nächster Schritt), **Fehler** (deutscher Satz + Ausweg), **Gefüllt**.
- **D13** Jede Bedienung hat Hover, Fokus (`2 px solid var(--accent)`, nur `:focus-visible`), gedrückt und deaktiviert. `outline: none` nur mit sichtbarem Ersatz in derselben Regel.
- **D14** Ein Dialog öffnet in ≤ 100 ms; langsame Arbeit läuft danach mit Ladezustand darin.

### Tastatur und Zugänglichkeit
- **D15** Vollständig ohne Maus bedienbar (`Tab`, `Esc` schließt Oberstes, `Enter` löst Hauptknopf aus). Kürzel in `layout/tastatur.ts`.
- **D16** Alle Modale über `design/Dialog.tsx` (Fokusfalle, Esc, Fokus zurück, `aria-modal`, `aria-labelledby`).
- **D17** Kontrast ≥ 4,5 : 1 (Text), ≥ 3 : 1 (große Schrift ≥ 18 px & Ränder), hell und dunkel.
- **D18** Klickziele ≥ 24 × 24 px. Farbe nie allein — immer Wort, Form oder Zeichen dazu.
- **D19** Jedes Symbol ohne Text hat `aria-label`; Erklärtext über `design/Hilfe.tsx`, nie `title=`.

### Aufbau & Inhalte
- **D20** Pro Ansicht genau **ein** `button.primaer`. Titel links, Text linksbündig.
- **D21** Vorhandene Bausteine (`base.css`, `design/*.tsx`) zuerst. Eine neue Klasse, die einen vorhandenen Baustein nachbaut, ist ein Befund.
- **D22** Echte Inhalte aus Prüf-Vaults, kein Lorem, keine erfundenen Zahlen.

---

## 4. Nie & Ausnahmen

**Nie:** Lila/blaue Verläufe · Schatten unter Karten · Pillen-Knöpfe oder Pillen-Chips · Emojis als Marker · Großbuchstaben-Etiketten · alles zentriert · Karten in Karten · zweite Akzentfarbe · `transition: all` · `!important` (außer „Weniger Bewegung“) · `prefers-reduced-motion` (Bewegung schaltet ausschließlich `data-anim="aus"` in der App ab) · Webfonts · Text unter der Scrollleiste.

**Ausnahmen (nur diese):**
1. **Hans** (`design/Hans.tsx`): feste Illustrationsfarben, max. 96 px hoch, max. 2 Zeilen Sprechblase.
2. **Gehirn / Sternbild** (Canvas & 3D-Bühne): dunkle Nachthimmel-Fläche, Tokens soweit möglich.
3. **Notizbuch** (`design/notizbuch.css`, D6): gepunktetes Papier am Whiteboard, Hauch Schatten unter `.rahmen`, Licht am Logo, Start-Animation in Nachtfarben.
4. **Menüs / Popovers** (D6): genau `var(--schatten-menue)`.
5. **Entwicklungsmarke** `.live-marke`.

---

## 5. Abläufe, Schrift, Raster, Formen, Notizbuch, Erklärtext, Zustände, Hierarchie (aus `REGELN.md` übernommen)

### Die drei Abläufe (daran richten sich die Ansichten aus)
Höchstens 2–3 Klicks, klare Beschriftungen, keine Sackgassen. Jede Ansicht zeigt, wo man ist (Titel oder Brotkrumen „Fächer / E4“, „Lektionen / Titel“) und wie man zurückkommt.

- **A „Hinsetzen: Was ist heute dran?“** Heute → Hauptknopf „Weiterlernen“ (läuft eine Lektion) → Spieler, **1 Klick**; oder „Lernpfad öffnen“ (nächstes Thema des Fachs mit der nächsten Prüfung) → Wahl der Stufe → Spieler, **2 Klicks**.
- **B „Ein Thema durchlernen“** Cortex → Zeile des Fachs → Reiter „Themen“ → Kästchen oder Block des Themas → „Lernpfad“ oder eine Aufgabe → Wahl der Stufe (C „mit Erklärung“, H „mit Hilfe“, A „aus dem Kopf“, je ein Satz, die gewohnte Stufe als Hauptknopf) → Spieler → Kernaussage → Bilanz mit „Weiter mit &lt;nächstes Thema&gt;“ oder „Andere Lektion“. Die Wahl zeigt die Stufe als Buchstaben ohne Stufenfarbe.
- **C „Vor der Prüfung wiederholen“** Cortex: je Fach ein Kästchen pro Thema (gefüllt in der Fachfarbe = sitzt, halb = mit Hilfe, Ring = diese Woche dran) → das Fach öffnet bei „Themen“ → Klick aufs Kästchen springt zum Block des Themas. Die Stufen-Tabelle steht unter „Mehr“. Home zeigt je Prüfung einen Balken „allein gekonnt“.

### Stufen und Status
- Stufen: offen gestrichelt (`st0`), C Ocker-Ring (`st1`), H Moos mit Füllung (`st2`), A volle Tinte (`st3`). Immer Farbe **und** Form **und** Buchstabe.
- `due` Rost = Prüfung nah, `ok`/`bad` richtig/falsch, immer mit Wort oder Zeichen.
- Status (`.status` in `base.css`): `status-offen` grau, `status-laeuft` Blau, `status-geloest` Grün, `status-hilfe` Ocker, `status-fehler` gedämpftes Rot. Nur als kleine Marke, Randlinie oder Wort, nie als Fläche; das Wort sagt es immer mit. Gilt in Lektionsliste, Spieler (Ergebnis, Hinweise, Lösung) und Bilanz.
- Fortschritt auf Heute in der Fachfarbe (`x1`–`x5`), nie in Stufenfarben und nie mit „noch offen“-Zahlen; `x1`–`x5` nie als Stufenfarbe. Die Ringe (UI-NEU-2) zeigen je Fach den Anteil bearbeiteter Lernpfade, keine Stufen. Das Infofeld ist grau: „hinter dem Plan“ ist ein Wort in `muted`, nie eine Farbe und nie eine Zahl, und Netzfehler zeigen nichts.
- `pause` ist die eine farbige Vollfläche der App (Pausen), je Schema eigens gesetzt.

### Farbschema
- Ein Aussehen, hell und dunkel; das dunkle Schema ist aus dem hellen abgeleitet (dieselben Rollen, das Grün angehoben). Farbschema Hell, Dunkel oder System, Standard ist Hell. Grau, Rost und die Fachfarben sind etwas dunkler als im Entwurf, damit jede Textfarbe 4,5 : 1 hält.
- `accent` gilt für Hauptknopf, aktuellen Ort, gewählte Option, heute, Fokus, Verweise, das eine Wort im Titel und Handschrift; `accent-soft` ist seine Fläche für den aktuellen Ort. „Nicht überall grün.“

### Schrift
- Die Handschrift des Entwurfs (Excalifont) ist nicht eingebaut: Ihre Lizenz ließ sich nicht belegen. Nie eine nur auf dem Rechner installierte Schrift.
- Lesetext in `--lesefont` (Standard Inter, umschaltbar auf Atkinson oder Serif, Lesemodus = serifenlos + 2 px).
- Bedienung (Knöpfe, Reiter, Seitenleiste, Zahlen, Etiketten) und Überschriften in `--sans`. Titel in 650, Abschnitte in 600, leicht eng gesetzt.
- Etiketten in Satzschreibung, nie in Großbuchstaben. Zahlen tabellarisch (`tabular-nums`). Monospace nur für Pfade und Code.

### Abstände und Raster
- Dichte „kompakt“ verkleinert die Abstände, nicht die Schrift.
- Seiten wachsen mit dem Fenster und halten nur den kleinen Rand `--seite-rand`; die Einstellung „Breite der Seiten“ begrenzt `--seite-max` auf Wunsch (1440 oder 1120 px). Fließtext bleibt bei 68 Zeichen (`--zeile-max`).
- Was auf breiten Fenstern zu lang würde, teilt sich in Spalten (`repeat(auto-fill, minmax(…))`), nicht in leere Ränder: Themen, Lektionen, Abschnitte der Einstellungen, Teilaufgaben.
- Kanten fluchten: Karteninhalt, Raster und Knöpfe auf derselben linken Linie.

### Formen
- Kleines (Tastenkürzel, Balken) bekommt die halbe Ecke. Listenzeilen mit Haarlinie bleiben eckig. Ringe sind Kreise. Keine festen Pixel-Radien in Komponenten.
- **Symbole** kommen aus `design/SymbolBild.tsx`: eigene Inline-SVG auf 20-px-Raster, eine Strichstärke, `currentColor`. Immer Beiwerk: Das Wort oder `aria-label` trägt die Bedeutung. Keine Symbolbibliothek.
- Knöpfe in einer Zeile sind gleich hoch; nur Chips (Fehlertypen) nutzen `--knopf-h-klein`.
- **Tastenkürzel** stehen als kleines `<kbd>` rechts neben dem Wort, nie darunter; ein Knopf mit Kürzel bricht nicht um.
- **Ein/Aus** ist ein echter Schalter (`design/Schalter.tsx`, `role="switch"`), kein Knopf mit „ja/nein“ im Text.
- Karte = `sheet` + 1 px `rule`. Nicht alles in Karten packen: Listen und Reiter stehen frei auf dem Papier.

### Notizbuch
Woraus die Seiten gebaut werden (`design/notizbuch.css`). Alles ist selbst gezeichnet oder gerechnet; die Striche sind Masken aus `tokens.css` (`--tinte-*`), nehmen also jede Farbe und beide Schemata. Ein Strich ist immer Beiwerk: Das Wort daneben trägt die Bedeutung.

| Baustein | Wo | So |
|---|---|---|
| Papier | `body` (`--papier-bild`) | gepunktet nur am Whiteboard (Abschnitt 1); eine Ansicht mit eigener Fläche deckt es zu |
| Wort im Titel | `.titelwort`, `.titelpunkt` | `<h1>Dein <em class="titelwort">Tag</em><span class="titelpunkt">.</span></h1>`, ein Wort je Titel |
| Randnotiz | `.randnotiz` | Handschrift, klein und grün, nie für etwas, das man zum Handeln lesen muss |
| Linie | `.tinte-linie`, `.tinte-unter` | `<hr class="tinte-linie">` zwischen Abschnitten; `.tinte-unter` zeichnet sie unter ein Element (Überschrift, Kopfzeile), das dafür unten Platz lässt |
| Strich am Rand | `.tinte-rand` | links an einer Fach-Zeile oder einem Block; Farbe über `--strich-farbe` (Fachfarbe) |
| Rahmen | `.rahmen`, `.rahmen-akzent`, `.rahmen-frist` | um das Wichtige einer Seite (Dein Tag, diese Woche, Fristen, Vorschläge), innen eine Spur weißer; nicht um alles, und kein Rahmen im Rahmen |
| Haken, Kreis | `design/Tinte.tsx`: `<Haken zieht />`, `<Kreis art="leer\|laeuft\|voll" />` | so groß wie die Schrift (`1em`), Farbe der Schrift; `zieht` zeichnet den Haken beim Erscheinen |
| Skizzen | `<Skizze name="heft\|fahne\|gipfel\|woche\|sonne\|mond" />` | 128 × 96 px neben einem Abschnitt, zeichnet sich selbst; auf schmalen Fenstern weglassen |
| Balken | `<Balken anteil={0.6} farbe="var(--x1)" name="T3 diese Woche" />` | Fortschritt wie von Hand ausgemalt, in der Fachfarbe; `name` ist Pflicht (Screenreader) |
| Übergang | `.wird-scharf` | Unscharfes wird scharf; nur für Kleines (ein Schritt, ein Titel), nie für eine ganze Seite |
| Logo | `design/Logo.tsx` | „Brainfog“ mit dem Licht als i-Punkt, immer so; steht in der Kopfzeile und als Titel der Vault-Wahl |
| Start | `design/Start.tsx` | läuft in `App.tsx` über der ladenden App, Klick oder Taste überspringt; entfällt mit „Weniger Bewegung“ |

### Erklärtext
- Erklärender Kleintext steht nicht auf der Seite, sondern in `design/Hilfe.tsx`: ein stilles Zeichen neben dem, was es erklärt, der Text beim Drüberfahren, bei Tastatur-Fokus und beim Antippen. Nicht `title=`, das erreicht weder Tastatur noch Touch.
- Auf der Seite bleibt, was man zum Handeln braucht: Fehler, Warnungen, Status, Zahlen, der Hinweis auf den nächsten Schritt. Pflicht-Erklärungen zeigen sich einmal, wie im Plan.
- In Lernansichten (Lektion, Runde, Probeprüfung) wird nichts versteckt, was beim Lernen gebraucht wird.

### Zustände und Bewegung
- Jede Bedienung reagiert: Hover (`faint`, dunklerer Rand), Fokus (2 px `accent`-Ring, nur Tastatur), gedrückt (1 px nach unten), deaktiviert (45 %).
- Bewegung antwortet auf eine Handlung und läuft nur über `opacity` und `transform`, damit sie nie ein Layout auslöst; die Breite der Seitenleiste springt deshalb, nur ihre Wörter blenden ein.
- Übergänge 150 ms (Farben), 200 ms (Balken). Bestätigung höchstens 0,8 s, **nie in Schleife** (Ausnahme: das Licht am i von „Brainfog“, am Start und im Logo, das ganz sanft atmet). Bewegung schaltet allein der Schalter „Weniger Bewegung“ ab (Einstellungen › Darstellung, Standard aus, `data-anim="aus"`). `prefers-reduced-motion` wird **nicht** gefragt: Ein Desktop, dessen eigene Animationen aus sind, meldet es jeder Seite, und die App stünde still. Was sich selbst zeichnet oder einblendet, ist darum ohne Animation vollständig: Verstecken nur innerhalb der eigenen Keyframes (`from`), nie im Grundzustand.
- Laden: ein ruhiger Satz an der Stelle des Inhalts. Leer: sagen, was fehlt und was man tun kann.

### Hierarchie
- Pro Ansicht **ein** Hauptziel und **ein** Hauptknopf (`button.primaer`). Alles andere ist Rahmenknopf oder Verweis.
- Titelzeile: Titel links, höchstens eine stille Aktion rechts.

### Nicht
- Lila oder blaue Verläufe, Schatten unter jeder Karte, Emojis als Marker, alles zentriert.
- Großbuchstaben-Etiketten über jedem Block, Pfeile an Knopftexten, Ausrufezeichen.

### Bewusst geändert gegenüber `REGELN.md`
- Knopfhöhe `--knopf-h` 32 px (kompakt 28 px) statt 44/30 px (Abschnitt 2, D4).
- `pause` ist je Schema eigens gesetzt statt hell und dunkel gleich.
- Die Seitenfläche ist schlichtes `--paper`; gepunktetes Papier nur am Whiteboard (Abschnitt 1).
