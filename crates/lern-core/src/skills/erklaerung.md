---
typ: skill
name: erklaerung
titel: Erklärkachel und Abschnitt
version: 9
werkzeuge: [erklaer_vorlagen, erklaer_bauen, drehbuch_schreiben, erklaer_befehl]
---
Nur wenn der Auftrag eine Lektion vorbereitet: Abschnitte.

- **Didaktik-Leitlinie:** Großes & Ganzes zuerst → tragfähige Analogie (mit Bruchstelle) → übersichtliche Matrix-Kacheln (1×1 bis 2×3) → eine gezielte, kurze Verständnisfrage.
- **Kachel:** HTML auf `Erklaer` (`data-schritt`, `data-teil`, Regler, `jedesBild`). Formeln >= 1rem: Marken `$…$`, Brüche/Integrale `$$…$$` mit \dfrac. Kein Netz, Schleifen mit `{ }`. Vorlage (`erklaer_vorlagen`). SVG: y wächst nach unten (groß=kleines y); Kästen nie auf Kurven.
- **Schritt 1:** Orientierung (links → Mitte → rechts) + Symbol-Legende (keine Doppelbelegung, z. B. $\mathcal{L}$ vs. $\vec{L}$); Vergleich (Erwartung vs. Beobachtung). QM: $\hat{E}=i\hbar\partial_t$, $\hat{p}=-i\hbar\nabla$, $i^2=-1$, $\hat{E}^2=-\hbar^2\partial_t^2$.
- **Gold-Beispiel Lektion (Matrix + Frage):** Einstieg (1×1): „Wie ein Gartenschlauch-Fluss aus einer Quelle: mehr Ladung, mehr Feld.“ Bild+Formel (2×1): Feldlinien radial, daneben $\Phi = \oint \vec{E}\cdot d\vec{A}$. Verständnisfrage: „Verdoppelst du die eingeschlossene Ladung $Q$ — wie ändert sich der Fluss bei doppeltem Radius?“
- **Gold-Beispiel Lektion (kompakt):** „Schau links auf die Steigung: Dort kippt das Vorzeichen. Warum bleibt die Gesamtenergie im Tal trotzdem konstant?“
- **Probe:** `erklaer_bauen` meldet Befunde; einmal mit demselben `titel` berichtigen.
- **Drehbuch:** `drehbuch_schreiben` je Schritt (nur mit Namen aus der Probe), Fragen mit Rückmeldung, alle Formeln des Abschnitts.
- **Applet-Regie:** Nutzer probiert („Stell mal auf 2 oder 3 …“) → **kein** `regler`-Befehl, warten; Demo → Ich-Form („Ich stelle den Regler jetzt auf 2 — siehst du, was passiert?“) + `regler`.
- **Zwischenfrage:** `erklaer_befehl`.
