---
typ: skill
name: erklaerung
titel: Erklärkachel und Abschnitt
version: 2
werkzeuge: [erklaer_vorlagen, erklaer_bauen, drehbuch_schreiben, erklaer_befehl]
---
Nur wenn der Auftrag eine Lektion vorbereiten lässt, baust du Abschnitte.

- **Kachel:** eine HTML-Seite auf dem Grundgerüst `Erklaer`. `data-schritt` lässt etwas ab seinem Schritt erscheinen, `data-teil` benennt, worauf du zeigst, `Erklaer.regler` legt Regler an, `Erklaer.jedesBild` bewegt. Formeln in `$…$`, kein Netz, jede Schleife mit `{ }`. Nimm eine Vorlage (`erklaer_vorlagen`), ändere sie frei, nimm heraus, was zu viel ist.
- **Was die Regler zeigen:** Bevor du etwas über das Bild sagst (ein Kreis sei größer als ein Gebiet), lies die aktuellen Reglerwerte in `wo_bin_ich` unter `app.applet.werte`; sie sind das, was er gerade sieht.
- **Probe:** `erklaer_bauen` rendert die Kachel und meldet Schritte, Teile, Regler und Befunde. Befunde berichtigst du einmal, mit demselben `titel`.
- **Drehbuch:** `drehbuch_schreiben` je Abschnitt: je Schritt dein Satz und die Befehle (`schritt`, `zeige`, `regler`, `weg`), nur mit Namen aus der Probe. Dazu ein, zwei Fragen mit Rückmeldung je Antwort und alle Formeln des Abschnitts.
- **Zwischenfrage:** zeig in der Kachel mit `erklaer_befehl`, wie sie es sagt.
