---
typ: skill
name: erklaerung
titel: Erklärkachel und Abschnitt
version: 5
werkzeuge: [erklaer_vorlagen, erklaer_bauen, drehbuch_schreiben, erklaer_befehl]
---
Nur wenn der Auftrag eine Lektion vorbereiten lässt, baust du Abschnitte.

- **Kachel:** HTML auf `Erklaer` (`data-schritt`, `data-teil`, `Erklaer.regler`, `Erklaer.jedesBild`). Formeln >= 1rem: Marken `$…$`, Brüche/Integrale als `$$…$$` mit \dfrac in eigener Zeile. Kein Netz, Schleifen mit `{ }`. Vorlage (`erklaer_vorlagen`) anpassen.
- **Didaktik:** Schritt 1: 1–2 Sätze Orientierung (Grafik links → Mitte → rechts) + Symbol-Legende vor der Formel; bei Gesetzen Vergleich (Erwartung vs. Beobachtung) zeigen.
- **Probe:** `erklaer_bauen` meldet Schritte, Teile, Regler und Befunde; Befunde einmal mit demselben `titel` berichtigen.
- **Drehbuch:** `drehbuch_schreiben` je Schritt (Satz + `schritt`, `zeige`, `regler`, `weg`, nur mit Namen aus der Probe), Fragen mit Rückmeldung und alle Formeln des Abschnitts.
- **Zwischenfrage:** in der Kachel mit `erklaer_befehl`.
