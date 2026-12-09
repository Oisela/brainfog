---
typ: skill
name: erklaerung
titel: Erklärkachel und Abschnitt
version: 3
werkzeuge: [erklaer_vorlagen, erklaer_bauen, drehbuch_schreiben, erklaer_befehl]
---
Nur wenn der Auftrag eine Lektion vorbereiten lässt, baust du Abschnitte.

- **Kachel:** HTML auf `Erklaer`. `data-schritt` blendet ein, `data-teil` markiert Ziele, `Erklaer.regler` legt Regler an, `Erklaer.jedesBild` bewegt. Formeln in `$…$`, kein Netz, Schleifen mit `{ }`. Vorlage (`erklaer_vorlagen`) frei anpassen.
- **Didaktik:** Schritt 1 beginnt mit Einstieg/Motivation und Symbol-Legende vor der ersten Formel; bei Gesetzen/Modellen immer den Vergleich (Erwartung vs. Beobachtung und Unterschied) zeigen.
- **Probe:** `erklaer_bauen` meldet Schritte, Teile, Regler und Befunde; Befunde einmal mit demselben `titel` berichtigen.
- **Drehbuch:** `drehbuch_schreiben` je Schritt (Satz + `schritt`, `zeige`, `regler`, `weg`, nur mit Namen aus der Probe), Fragen mit Rückmeldung und alle Formeln des Abschnitts.
- **Zwischenfrage:** in der Kachel mit `erklaer_befehl`.
