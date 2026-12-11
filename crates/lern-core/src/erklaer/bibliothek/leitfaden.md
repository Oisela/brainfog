# Bibliothek fertiger Kacheln und Zeichen-Baukasten `Bild`

Zu vielen Themen gibt es eine fertige Kachel (Liste unten). Passt eine, nimm sie: `erklaer_vorlagen` mit
`key` gibt die ganze Seite; schick sie unverändert oder angepasst mit `erklaer_bauen`, Größe 1280 × 800.
Schritte, Teile, Regler und Gegenfälle stehen im Kopf-Kommentar der Seite. Baust du eine neue Kachel
für ein großes Thema, bau sie wie diese:

1. Eine Größe, eine Farbe, in allen Ansichten und in der Formel.
2. Mindestens zwei gekoppelte Ansichten, die sich gemeinsam bewegen.
3. Etwas läuft (Regler `tempo`, 0 hält an), oder der Lernende zieht einen Punkt (Griff).
4. Die Formel steht mit den aktuellen Zahlen eingesetzt unter dem Bild.
5. Drei bis fünf fertige Einstellungen als Gegenfälle, immer mit einem Grenzfall. Der Knopf nennt den
   Fall, nie das Ergebnis.
6. Aufbau in Schritten: erst ein Teil, dann der nächste.

Im Drehbuch: erst fragen, was passieren wird, dann den Fall mit `regler` stellen. Bevor du auf etwas
zeigst, das sich bewegt, `tempo` auf 0.

Lass den Lernenden nicht nur schieben: Gib ihm ein Ziel, das er mit mehreren Reglern oder Griffen
selbst erreichen muss („Stell so ein, dass die Summe verschwindet“, „Finde die Richtung, in der A v
parallel zu v ist“), und frag nach dem Warum. Was er eingestellt hat, liest du mit `wo_bin_ich`
(`app.applet.werte`), bevor du sagst, ob es stimmt.

## `Bild` in Kürze

```js
const { TAU, blass, misch, zahl, zahlTex, klemme } = Bild;
const bild = Bild.start("#bild", { schritte: 6, tempo: 1, zeichne(g, t, dt) { … } });
bild.neu();        // sofort neu zeichnen (in jeder Regler-Funktion)
bild.tempo = v;    // Faktor der Zeit, 0 hält an
bild.zeit = 0;     // Zeit zurücksetzen
// g: g.B, g.H (Größe in px), g.schmal, g.schritt, g.ab(n), g.F (Farben), g.still (Animationen aus),
//    g.ctx (2D-Kontext, wenn nötig)
// Layout:   g.rand(r, p), g.spalten(r, [1, 2], luecke), g.zeilen(r, [...]), g.teilung(r, breit, luecke, schmal)
//           g.feld(r, "Titel") → inneres Rechteck;  Rechtecke sind {x, y, b, h}
// Zeichnen: g.linie, g.pfeil, g.kreis, g.zug(punkte, farbe, breite, {strich, fuellung, zu, deckkraft}),
//           g.rechteck, g.text(s, x, y, {groesse, farbe, fett, kursiv, bei, grund, hof}), g.legende,
//           g.marke("Q_{AB}, v_l, E^2", x, y, {…wie text})   // Text mit Index und Hochzahl
//           g.bogen(x, y, r, a0, a1, farbe, breite, spitze)   // Winkel, Drehsinn (Winkel wie am Schirm, y nach unten)
//           g.achsen(r, {x: [a, b], y: [c, d], xMarken, yMarken, xTitel, yTitel, xFmt, yFmt, still})
//             → {X, Y, xVon, yVon, p};  still: true gibt nur die Geometrie, ohne zu zeichnen
//           g.kurve(ax, f, von, bis, farbe, breite, {strich}), g.ausschnitt(r, fn), g.deckkraft(a, fn)
// Tutor:    g.teil("name", rechteck)
// Lernender: g.griff("name", x, y, {titel, farbe, zieh(px, py), schritt, klein})
// Unten:    Bild.formel("#formel", tex), Bild.text("#wert-a", "…"), Knöpfe mit data-fall='{"regler": wert}'
// Auswahl:  Bild.wahl("ansicht", {titel: "Ansicht", stufen: ["Summe", "Produkt"]}, (i) => {…})
//           (ein Regler mit Namen statt Zahlen; für jede Auswahl nehmen, nie einen 0/1-Regler)
// Zufall:   const z = Bild.zufall(7); z.gleich(); z.normal();   // fester Startwert, nie Math.random
```

`Bild.start` zeichnet sofort einmal: der Zustand der Seite steht davor. Soll der Tutor stellen können,
was der Lernende zieht, führt ein Regler mit (`Bild.stelle` im `zieh`).
