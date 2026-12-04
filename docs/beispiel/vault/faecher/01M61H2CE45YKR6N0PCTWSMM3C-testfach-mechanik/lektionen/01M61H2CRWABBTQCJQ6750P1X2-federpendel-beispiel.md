---
id: 01M61H2CRWABBTQCJQ6750P1X2
typ: lektion
schema: 1
titel: Federpendel (Beispiel)
fach: 01M61H2CE45YKR6N0PCTWSMM3C
thema: 01M61H2CKRFX9D24ABQ3HJ2CND
applet: test-feder
knoten:
- 01M61H2CXWNDKDPCMWBTHB7E1W
- 01M61H2D2M8Z9H78PY1GW8TQPM
- 01M61H2D6QG3Q2ZTRYJQDJR2K0
dauer_min: 15
ki: geprueft
---
Synthetische Beispiel-Lektion für `docs/FORMAT.md` und die Tests. Ein Körper hängt an einer Feder und schwingt.

## Erst raten {#s-wette}

Die Masse $m = 1\,\mathrm{kg}$ schwingt an einer Feder mit $D = 4\,\mathrm{N/m}$.

```szene
preset: grundzustand
fest: [A]
```

```wette
frage: Die Masse wird vervierfacht. Was passiert mit der Periodendauer?
messgroesse: T
preset: masse-x4
regel: bereich
optionen:
  - text: Sie halbiert sich.
    bereich: [null, 2.2]
  - text: Sie bleibt gleich.
    bereich: [2.2, 4.4]
  - text: Sie verdoppelt sich.
    bereich: [4.4, 8.9]
  - text: Sie vervierfacht sich.
    bereich: [8.9, null]
```

## Bewegungsgleichung {#s-ansatz verdeckt_ab=H lehrt=01M61H2CXWNDKDPCMWBTHB7E1W,01M61H2D2M8Z9H78PY1GW8TQPM}

Die Feder zieht mit $F = -Dx$ zurück, also gilt nach Newton $m\ddot x = -Dx$. Setze den Ansatz $x(t) = A\cos(\omega t)$ ein.

:::bild anhang/federpendel-skizze.svg
Die Feder zieht die Masse $m$ zur Ruhelage zurück, $x$ zählt nach unten.
:::

:::frage
Für welches $\omega$ löst $x(t) = A\cos(\omega t)$ die Bewegungsgleichung?

```antwort
art: ausdruck
ausdruck: sqrt(D/m)
symbole:
  D: kg s^-2
  m: kg
einheit: s^-1
```
:::

:::fehlbilder
- `2*sqrt(D/m)` (faktor): Woher kommt die 2? Leite $x(t)$ noch einmal zweimal ab.
- `sqrt(m/D)` (konzept): Ist $\sqrt{m/D}$ wirklich eine Frequenz? Prüf die Einheit.
:::

:::hinweise
1. Leite $x(t)$ zweimal nach $t$ ab.
2. Es gilt $\ddot x = -\omega^2 x$. Vergleiche das mit $\ddot x = -\frac{D}{m}\,x$.
3. Es muss $\omega^2 = \frac{D}{m}$ gelten.
:::

:::loesung
Zweimal ableiten ergibt $\ddot x = -A\omega^2\cos(\omega t) = -\omega^2 x$. Der Vergleich mit $m\ddot x = -Dx$ liefert

$$\omega = \sqrt{\frac{D}{m}}.$$
:::

:::kontrolle
- E: $\sqrt{(\mathrm{kg\,s^{-2}})/\mathrm{kg}} = \mathrm{s^{-1}}$, das passt zu einer Kreisfrequenz.
- G: Ohne Feder ($D \to 0$) muss $\omega \to 0$ gehen.
- V: $\omega$ ist positiv, das Vorzeichen der Rückstellkraft steckt im Minus von $\ddot x = -\omega^2 x$.
:::

## Periodendauer {#s-periode verdeckt_ab=C lehrt=01M61H2D6QG3Q2ZTRYJQDJR2K0}

```szene
preset: grundzustand
fest: [m, D]
```

Eine volle Schwingung ist vorbei, wenn $\omega T = 2\pi$ gilt.

:::frage
Wie groß ist die Periodendauer $T$ für $m = 1\,\mathrm{kg}$ und $D = 4\,\mathrm{N/m}$?

```antwort
art: zahl
wert: 3.1416
einheit: s
toleranz: 1%
```
:::

:::hinweise
1. Nach einer Periode hat $\omega t$ genau einmal $2\pi$ durchlaufen.
2. Also $T = \frac{2\pi}{\omega}$ mit $\omega = \sqrt{D/m}$.
3. $\omega = \sqrt{4/1}\,\mathrm{s^{-1}} = 2\,\mathrm{s^{-1}}$.
:::

:::loesung
$$T = 2\pi\sqrt{\frac{m}{D}} = 2\pi \cdot 0{,}5\,\mathrm{s} = \pi\,\mathrm{s} \approx 3{,}14\,\mathrm{s}$$
:::

:::kontrolle
- E: Das Ergebnis muss in Sekunden herauskommen.
- O: Ein Kilogramm an einer weichen Feder schwingt im Bereich von Sekunden, nicht Millisekunden.
:::

## Was zählt {#s-auswahl verdeckt_ab=A}

Schau dir die Formel für $T$ aus dem letzten Schritt noch einmal an.

:::frage
Wovon hängt die Periodendauer ab?

- [ ] von der Amplitude $A$
- [x] von $m$ und $D$, und zwar über $\sqrt{m/D}$
- [ ] nur von $D$
:::

:::fehlbilder
- `0` (konzept): Wo steht $A$ in $T = 2\pi\sqrt{m/D}$?
- `2` (lesen): Und was ist mit dem $m$ unter der Wurzel?
:::

:::loesung
$T = 2\pi\sqrt{m/D}$ enthält $A$ nicht. Das gilt, solange die Feder linear ist.
:::

## Abschluss {#s-abschluss}

:::kernaussage
Die Periodendauer eines Federpendels ist $T = 2\pi\sqrt{m/D}$ und hängt nicht von der Amplitude ab.
:::
