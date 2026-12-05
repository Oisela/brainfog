/**
 * Synthetic demo lesson (rendering sample, no real learning data). It follows
 * docs/beispiel on the L0 branch but without the step attributes and containers:
 * splitting those is the lesson player's job, this only shows the text.
 */
export const BEISPIEL_LEKTION = String.raw `Synthetische Beispiel-Lektion. Ein Körper hängt an einer Feder und schwingt. Neue Begriffe sind ==hervorgehoben==, verwandte Karten wie [[01M61H2D2M8Z9H78PY1GW8TQPM|Kreisfrequenz des Federpendels]] sind anklickbar.

## Erst raten

Die Masse $m = 1\,\mathrm{kg}$ schwingt an einer Feder mit $D = 4\,\mathrm{N/m}$. Die Masse wird vervierfacht. Was passiert mit der ==Periodendauer==?

## Bewegungsgleichung

Die Feder zieht mit $F = -Dx$ zurück, also gilt nach Newton $m\ddot x = -Dx$. Setze den Ansatz $x(t) = A\cos(\omega t)$ ein. Mit der Ableitung

$$\dv[2]{x}{t} = -\neu{\omega^2}\, x$$

folgt der Vergleich mit $\ddot x = -\frac{D}{m}\,x$ und damit

$$\omega = \sqrt{\frac{D}{m}}.$$

Zum Vergleich in der Quantenmechanik: $\braket{\psi}{\phi}$ ist ein Skalarprodukt, $\ket{n}$ ein Zustand mit $\abs{\braket{n}{n}} = 1$, und $\pdv{f}{x}$ eine partielle Ableitung. Der Ortsvektor ist $\vb{r}$, sein Betrag $\norm{\vb{r}}$.

## Periodendauer

Eine volle Schwingung ist vorbei, wenn $\omega T = 2\pi$ gilt:

$$T = 2\pi\sqrt{\frac{m}{D}} = \pi\,\mathrm{s} \approx 3{,}14\,\mathrm{s}$$

Kontrolle:

- Einheit: $\sqrt{(\mathrm{kg\,s^{-2}})/\mathrm{kg}} = \mathrm{s^{-1}}$
- Grenzfall: Ohne Feder ($D \to 0$) geht $\omega \to 0$.
- Im Code bleibt das Dollarzeichen Text: ` + "`" + String.raw `preis = "$5"` + "`" + String.raw `, und \$5 ist ein Preis.

## Abschluss

> Die Periodendauer eines Federpendels ist $T = 2\pi\sqrt{m/D}$ und hängt nicht von der Amplitude ab.
`;
