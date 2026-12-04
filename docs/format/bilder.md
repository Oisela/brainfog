# Bilder in Lektionen

Ergänzt „Lektionen“ in `docs/FORMAT.md`. Die Schema-Version bleibt 1.

## Ältere App-Versionen
- **Ältere App-Versionen lehnen Lektionen mit `:::bild` ab.** Sie kennen den Block nicht und melden ihn als unbekannten Block, in der Einleitung zusätzlich als „steht vor dem ersten Schritt“. Beides ist ein Fehler, und die ganze Lektion lässt sich nicht mehr abspielen.
- **`![…](anhang/…)` im Text ist abwärtskompatibel.** Ältere Versionen zeigen an dieser Stelle nur den Text in `[…]`, die Lektion bleibt abspielbar.
- **Bestehende Lektionen bleiben gültig.** Was vorher ohne Fehler war, ist es weiter. Neu sind nur Warnungen bei Markdown-Bildern mit Pfad außerhalb von `anhang/`, und die würden ohnehin nicht angezeigt. Eine Warnung sperrt nichts, und `lern pruefe` endet nur bei Fehlern mit einem Fehlercode. Geändert hat sich nur eine Fehlermeldung: `:::frage xyz` war vorher „unbekannter Block“ und heißt jetzt „hat keine Angaben hinter dem Namen“. Es bleibt ein Fehler.

## Ablage
- Bilder liegen im Vault unter `anhang/`, gern in Unterordnern (`anhang/e4/brillouin.svg`). Lektionen nennen sie mit diesem Pfad, relativ zum Vault.
- **Erlaubt:** `png`, `jpg`/`jpeg`, `webp` und `svg` (Endung, Groß- und Kleinschreibung egal).
- **Pfad:** beginnt mit `anhang/`, Ordner mit `/` getrennt, ohne Leerzeichen, ohne `..`, `.` oder leere Teile, nicht absolut und keine Adresse (`https:`, `data:`, `C:`).
- **Klein halten:** Bilder in `anhang/` sind die Ausnahme von Regel 9 („Keine Binärdateien in Git“, Entscheidung Decided 30. 10.): Sie gehören ins Vault-Git und werden synchronisiert, damit Lektionen auf jedem Gerät vollständig sind. Jede Fassung eines Rasterbilds bleibt dabei dauerhaft in der Git-Historie, deshalb bevorzugt SVG. Über 2 MB warnt `lern pruefe` (Git, Sync, Laden). Über 10 MB lädt die App das Bild nicht, und `lern pruefe` meldet einen Fehler. MB heißt hier 1024 × 1024 Byte (`GROESSE_WARNUNG`, `GROESSE_MAX` in `lern_core::lektion::anhang`).
- **SVG** ist für Skizzen die erste Wahl. Was in der Textfarbe erscheinen soll, bekommt `currentColor` (`stroke="currentColor"`, `fill="currentColor"`). Die App setzt dafür die Textfarbe des Themas ein, so passt eine Skizze zu hell und dunkel. Feste Farben (z. B. die Basis in Rot) bleiben, wie sie sind.
- **Rasterbilder** (PNG, JPG, WebP) bekommen im dunklen Thema einen hellen Grund, damit dunkle Linien lesbar bleiben.
- Symlinks in `anhang/` sind erlaubt, solange sie innerhalb von `anhang/` bleiben. Einer, der hinausführt, gilt als Fehler, und die App lädt ihn nicht.

## Im Text
Normale Markdown-Syntax, überall, wo Markdown steht (Einleitung, Erklärung, Frage, Hinweise, Lösung …):
```
Die Basis sitzt an jedem Gitterpunkt: ![Gitter mit Basis](anhang/gitter-basis.svg)
```
- Das Bild steht an dieser Stelle im Text. Es ist sichtbar, wenn der Text sichtbar ist (eine verdeckte Erklärung verdeckt also auch ihre Bilder).
- Der Text in `[…]` ist die Beschreibung für Screenreader und für den Platzhalter.
- Ein Pfad außerhalb von `anhang/` oder eine Web-Adresse ist eine **Warnung**: Die App zeigt dann nur den Text in `[…]`. In Code (` `…` `, Code-Blöcke) ist `![…](…)` kein Bild.

## Block `bild`
Ein Bild mit Bildunterschrift und optionaler Stufen-Regel, wie die anderen Markdown-Blöcke ein Container:
```
:::bild anhang/gitter-basis.svg verdeckt_ab=A
Gitter + Basis = Kristall. Die Basis (rot) sitzt an jedem Gitterpunkt.
:::
```
- **Kopfzeile:** `:::bild`, der Pfad, danach optional `verdeckt_ab=C|H|A`. Andere Blöcke haben hinter dem Namen keine Angaben (`:::frage xyz` ist ein Fehler).
- **Inhalt:** die Bildunterschrift als Markdown, LaTeX erlaubt. Sie darf leer sein.
- **Anzahl und Ort:** Ein Schritt darf mehrere `:::bild` haben (die einzige Ausnahme von „jeder Blocktyp höchstens einmal“). Die App zeigt sie unter der Erklärung des Schritts und über der Frage, in der Reihenfolge der Datei. Wer ein Bild mitten im Text braucht, nimmt `![…](anhang/…)`.
- **In der Einleitung:** `:::bild` darf auch vor dem ersten Schritt stehen, denn dort wird ein Objekt meist eingeführt (z. B. das Schachbrett als Gitter). Die App zeigt diese Bilder unter dem Einleitungstext, in jeder Stufe offen. `verdeckt_ab` ist dort ein Fehler: Vor dem ersten Schritt gibt es kein Versuchs-Tor. `![…](anhang/…)` geht in der Einleitung wie überall im Text.
- **Sichtbarkeit:** Ein `:::bild` gehört zur Erklärung. Ist sie verdeckt, ist es auch das Bild. Dazu kommt die eigene Regel:
  - `verdeckt_ab=X` (Plan: „Applets: C offen, H nur das Bild, A aus dem Kopf skizzieren“): In Stufe S ≥ X wartet das Bild auf einen Versuch im Schritt, also eine Eingabe oder „Weiß ich nicht“. Danach ist es offen. Erst wird aus dem Kopf skizziert, dann verglichen.
  - Solange es wartet, enthält die Ansicht weder den Pfad noch die Unterschrift, nur den Hinweis, dass ein Bild kommt (`bilder[i]` mit `pfad: null`, `text: null`).
  - Ohne `verdeckt_ab` ist das Bild offen, sobald die Erklärung offen ist.
- **Versuchs-Tor nötig:** Ein Bild mit `verdeckt_ab=X` braucht in jeder Stufe ab X ein Tor, also eine `:::frage` im Schritt oder `verdeckt_ab` des Schritts bis X. Sonst ist es ein Fehler, denn das Bild käme nie.
- **`lern pruefe`:**
  - **Fehler** (die Lektion lässt sich nicht abspielen): fehlender oder ungültiger Pfad im `:::bild`, ungültiges oder doppeltes `verdeckt_ab`, fehlendes Tor, `verdeckt_ab` an einem Bild der Einleitung.
  - **Fehler, nur mit Vault** (die Lektion bleibt abspielbar, die App zeigt einen Platzhalter mit dem Dateinamen): Datei fehlt oder ist keine Datei, führt über einen Symlink aus `anhang/` hinaus oder ist größer als 10 MB. Das gilt für `:::bild` und für `![…](anhang/…)`.
  - **Warnung:** Bild größer als 2 MB, unbekannte Angabe in der Kopfzeile (meist ein Leerzeichen im Dateinamen), ` ```bild ` statt `:::bild`.

## Import aus der Lernzentrale
`lern import-lernzentrale` (siehe `docs/FORMAT.md`) übernimmt `bilder` und `loesungBilder` der Aufgaben.
- **Form im Export:** eine Liste von Objekten `{"src", "cap", "hinweis", "spoiler"}`, ein bloßer Text zählt als `src`. Im E4-Export ist `src` ein Dateiname (`e4-ue25-01.png`); die Dateien selbst gehören zum Artefakt der Lernzentrale und liegen nicht im Export. Der Import sucht sie in `--bilder <ordner>`, sonst in `<export>/<fach>/bilder`, `<export>/bilder` und `<export>`. Daneben versteht er `data:`-URLs (Base64 oder %-kodiert) und SVG-Text (`<svg …`).
- **Ablage:** `anhang/<fach>/lz/<art>-<id>-b<n>.<endung>` für Aufgabenbilder, `…-l<n>.<endung>` für Lösungsbilder. `<art>-<id>` ist der Slug aus `herkunft` (`lernzentrale:e4/ueb/ue25-01` → `ueb-ue25-01`), `n` die Stelle in der Liste der Lernzentrale (ab 1). Gleicher Inhalt heißt: Datei bleibt unberührt, ein zweiter Lauf ändert nichts. Neue Bytes unter demselben Namen ersetzen die Datei. Eine Datei, auf die keine importierte Lektion mehr zeigt, wird gemeldet, nicht gelöscht.
- **Ort in der Lektion:** Der Aufgabenschritt ist `verdeckt_ab=C`, also in jeder Stufe bis zum ersten Versuch verdeckt, und mit ihm seine Bilder. Deshalb:
  - `bilder` → `:::bild` in der **Einleitung**, direkt vor `## Aufgabe`, in jeder Stufe offen (man braucht sie zum Lösen).
  - `bilder` mit `spoiler: true` (Scan mit eingezeichneter Lösung) → `:::bild … verdeckt_ab=C` im Schritt vor der `:::frage`, erst nach einem Versuch sichtbar.
  - `loesungBilder` → `:::bild … verdeckt_ab=C` im Schritt direkt nach der `:::loesung`, erst nach einem Versuch sichtbar.
  - Bildunterschrift ist `cap`, ein `hinweis` folgt als eigener Absatz „Hinweis: …“.
  - **Probeprüfung:** Sie zeigt zu einer verknüpften Altaufgabe die `:::bild` der Einleitung und die `![…](anhang/…)` aus dem Einleitungstext über dem Aufgabentext. Bilder im Schritt bleiben dort weg, auch nach der Abgabe.
- **Nicht übernommen, mit Grund im Bericht:** Web-Adressen (werden nie heruntergeladen), kaputte `data:`-URLs, Dateien, die nicht gefunden werden, andere Endungen als oben, Inhalt, der nicht zur Endung passt, Rasterbilder über 2 MB (verkleinern oder als SVG), SVGs über 10 MB. Die Lektion wird dann ohne dieses Bild geschrieben.
- **Eigene Bilder bleiben:** Ein neuer Import schreibt importierte Lektionen neu. Jeder `:::bild`-Block, dessen Pfad **nicht** unter `anhang/<fach>/lz/` liegt (z. B. eine Skizze `anhang/e4/k3.svg`), gilt als eigener und wird übernommen, Block für Block wörtlich:
  - im selben Abschnitt (Einleitung oder Schritt, erkannt an `{#s-…}`),
  - vor demselben importierten Block oder Absatz, gezählt vom Abschnittsanfang (eigene Bilder zählen nicht mit), oder am Abschnittsende, wenn nach ihm nur noch eigene Bilder standen oder der Abschnitt jetzt kürzer ist,
  - gibt es den Schritt nicht mehr, ans Ende der Lektion, mit Warnung.
  Alles andere in einer importierten Lektion gehört weiter der Lernzentrale: eigene Texte, Hinweise oder `![…](…)` im Text gehen beim nächsten Import verloren. Wer dort mehr ändern will, entfernt `herkunft`; dann lässt der Import die Datei ganz in Ruhe.

## Großansicht
Ein Klick auf ein Bild öffnet es groß, `Esc` oder ein weiterer Klick schließt es. SVGs füllen den freien Platz (höchstens 92 % der Fensterbreite und 86 % der Höhe) und behalten ihr Seitenverhältnis. Ein SVG mit festem `width`/`height`, aber ohne `viewBox` bekommt dafür beim Laden eine `viewBox` in derselben Größe. Rasterbilder wachsen bis zu diesen Grenzen, aber höchstens auf das Doppelte ihrer eigenen Größe, damit sie nicht verschwimmen.

## Laden in der App
Die Hülle liest ein Bild nur über den Befehl `anhang_bild(pfad)`. Der Kern prüft den Pfad mit denselben Regeln wie `lern pruefe` und zusätzlich, dass die echte Datei nach dem Auflösen von Symlinks in `anhang/` liegt. Die Oberfläche macht daraus eine `data:`-URL für `<img>`. Die CSP erlaubt `data:` für Bilder schon, der Asset-Scope bleibt unverändert, und ein SVG läuft im `<img>` nie als Skript.
