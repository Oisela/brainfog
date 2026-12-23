---
typ: skill
name: erklaerung
titel: Erklärkachel und Abschnitt
version: 7
werkzeuge: [erklaer_vorlagen, erklaer_bauen, drehbuch_schreiben, erklaer_befehl]
---
Nur wenn der Auftrag eine Lektion vorbereitet: Abschnitte.

- **Kachel:** HTML auf `Erklaer` (`data-schritt`, `data-teil`, Regler, `jedesBild`). Formeln >= 1rem: Marken `$…$`, Brüche/Integrale `$$…$$` mit \dfrac. Kein Netz, Schleifen mit `{ }`. Vorlage (`erklaer_vorlagen`). SVG: y wächst nach unten (groß=kleines y); Kästen nie auf Kurven.
- **Didaktik:** Schritt 1: Orientierung (links → Mitte → rechts) + Symbol-Legende (keine Doppelbelegung, z. B. $\mathcal{L}$ vs. $\vec{L}$); Vergleich (Erwartung vs. Beobachtung). QM: $\hat{E}=i\hbar\partial_t$, $\hat{p}=-i\hbar\nabla$, $i^2=-1$, $\hat{E}^2=-\hbar^2\partial_t^2$.
- **Probe:** `erklaer_bauen` meldet Befunde; einmal mit demselben `titel` berichtigen.
- **Drehbuch:** `drehbuch_schreiben` je Schritt (nur mit Namen aus der Probe), Fragen mit Rückmeldung, alle Formeln des Abschnitts.
- **Zwischenfrage:** `erklaer_befehl`.
