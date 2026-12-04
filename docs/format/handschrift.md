# Handschrift vom Boox (HANDSCHRIFT-1)

der Nutzer schreibt auf dem Boox in der normalen Notiz-App und macht ein Bildschirmfoto. Syncthing legt es in einen Ordner auf dem PC. Auf „schau“ ruft Claude `handschrift` auf (`lern-mcp`) und sieht in Sekunden den **neuen** Teil der Seite. Logik: `lern_core::handschrift`. Einrichten: [Anleitung](../HANDSCHRIFT.md).

Ergänzt `docs/FORMAT.md`, die Schema-Version bleibt 1 (neue Dateien und Ereignisse, die ältere Leser ignorieren).

## Eingangsordner (nur lokal, nicht in Git)
- **`.lern/handschrift-ordner`**: eine Zeile, der Ordner dieses Geräts mit den Bildschirmfotos, typisch der Syncthing-Ordner. Fehlt die Datei oder ist sie leer, gilt **`.lern/handschrift-eingang/`** im Vault. Der Pfad gilt nur auf diesem Rechner, darum `.lern/` wie bei `.lern/pdf-ordner`.
- Gelesen werden nur Dateien direkt im Ordner (keine Unterordner) mit der Endung `png`, `jpg` oder `jpeg` (Groß- und Kleinschreibung egal). Versteckte Dateien zählen nicht, so auch nicht die Zwischenstände von Syncthing (`.syncthing.<name>.tmp`). Es gilt das Bild mit der jüngsten Änderungszeit (Syncthing übernimmt die Zeit vom Boox).
- Ein Bild ist höchstens 20 MB groß und höchstens 8000 Pixel je Kante, sonst meldet `handschrift` einen Fehler.
- `handschrift` liest den Ordner nur, es löscht und ändert dort nichts.
- Die [Upload-Seite](#upload-seite) legt dort `hochgeladen-<id>.<endung>` ab (`<id>` eine ULID).

## Zuschnitt (Code, keine KI)
1. **Basis:** Ohne `neu_seit` das Bildschirmfoto, das Claude zuletzt bekommen hat (`quelle` der jüngsten Logzeile, siehe unten). Mit `neu_seit` (`HH:MM` von heute oder eine Zeit nach RFC 3339) das jüngste Bildschirmfoto im Ordner, das spätestens zu dieser Zeit entstand.
2. **Nichts Neues:** Ist das neueste Bild die Basis selbst, antwortet `handschrift` nur mit einer Zeile („kein neues Bildschirmfoto seit 14:02“), ohne Bild, und legt nichts ab.
3. **Vergleich:** Beide Bilder in Graustufen. Ein Pixel gilt als geändert, wenn es sich um mehr als 48 von 255 Stufen unterscheidet; so zählt das Rauschen eines JPEG nicht. Ohne Basis, wenn ihre Datei fehlt oder wenn sie eine andere Größe hat (Seite gedreht), wird mit einer leeren weißen Seite verglichen: Geändert ist dann alles Geschriebene, und das Ergebnis ist die **ganze Seite** ohne leere Ränder.
4. **Zuschnitt:** das kleinste Rechteck um alle geänderten Pixel, dazu 40 Pixel Rand, innerhalb der Seite. Ist nichts geändert, kommt nur die Zeile („Bildschirmfoto von 14:05, aber nichts geändert seit 14:02“).
5. **Leisten:** Die Werkzeugleiste der Boox-App ändert sich zwischen zwei Bildschirmfotos nicht und fällt beim Vergleich von selbst weg. Auf der ganzen Seite bleibt sie stehen; weggeschnitten werden dort nur leere weiße Ränder.
6. **Größe:** Danach höchstens 1568 Pixel an der langen Kante (verkleinert, nie vergrößert). So groß nimmt Claude ein Bild an, ohne es selbst zu verkleinern.
7. **Zeile:** „neu seit 14:02, unterer Bereich“. Die Zeit ist die der Basis, an einem anderen Tag mit Datum („neu seit 8. 11. 14:02“). Der Bereich ist das Drittel der Seite, in dem die Mitte des Rechtecks liegt (oberer, mittlerer, unterer Bereich); ist das Rechteck höher als 60 % der Seite, heißt es „große Teile der Seite“. Ohne Basis: „ganze Seite, Bildschirmfoto von 14:05“.

## Ablage: Ausschnitt nur lokal, Logzeile im Vault
- **Ausschnitt (nicht in Git):** `.lern/handschrift/<JJJJ-MM>/<id>.png`, `<id>` eine ULID (zeitlich sortiert). Es ist genau der Ausschnitt, den Claude gesehen hat: ein Graustufen-PNG (8 Bit), lange Kante höchstens 1568 Pixel, höchstens 2 MB (sonst „nicht abgelegt: zu groß“, das Bild kommt trotzdem). Atomar geschrieben (`write_atomic`). `.lern/` steht in der `.gitignore` jedes Vaults; der Ausschnitt bleibt auf diesem Rechner und wird nicht synchronisiert.
- **Log (in Git):** `handschrift/<geraet>-<JJJJ-MM>.jsonl`, nur anhängen (`lern_core::log`), ein Ereignis je abgelegtem Ausschnitt:
  `{"art":"handschrift","t":"…","geraet":"…","bild":".lern/handschrift/2026-11/<id>.png","quelle":"Screenshot_….png","quelle_t":"…","basis":"Screenshot_….png"|null,"bereich":"unterer Bereich"}`
  - `bild` ist der Pfad des Ausschnitts im Vault; es gibt ihn nur auf dem Gerät aus `geraet`. `quelle` ist der Dateiname im Eingangsordner, `quelle_t` seine Änderungszeit, `basis` der Dateiname der Basis (`null` ohne), `bereich` das Ende der Zeile.
  - Die jüngste Zeile (nach `t`, über alle Geräte) bestimmt, was „zuletzt gesehen“ ist. Gesucht wird `quelle` nur unter den Bildern des Eingangsordners; liegt sie dort nicht (mehr), gibt es keine Basis, also die ganze Seite.
- **Nur mit Freigabe:** Abgelegt und geloggt wird nur, wenn Schreiben über die Brücke freigegeben ist (Einstellungen › MCP), mit einer Zeile in der Spur (`bruecke/`, Werkzeug `handschrift`, Pfad `handschrift`). Ohne Freigabe kommt das Bild trotzdem, die Zeile endet mit „nicht abgelegt: …“, und „zuletzt gesehen“ bleibt, wo es war.
- **Warum nicht in Git (9. 11.):** Jede Fassung eines Rasterbilds bliebe für immer in der Git-Historie, mit 20 Ausschnitten an einem Lerntag etwa 1–3 MB pro Tag. Das geht über die Ausnahme für kleine Lektionsbilder vom 30. 10. hinaus. Was später zählt, ist, wann Claude was gesehen hat, und das steht in der Logzeile. Die ganzen Seiten liegen ohnehin als PDF-Export des Boox in Drive.
- **Aufräumen:** Alte Ausschnitte löscht der Server nicht. `.lern/handschrift/` kann jederzeit gelöscht werden; dann fehlen nur die Bilder hinter alten Logzeilen.

## Upload-Seite
Ersatz, wenn Syncthing nicht geht: `lern-mcp --http` liefert unter **`/handschrift`** eine Seite mit einem Knopf „Bild senden“ (Bild wählen, senden, fertig). Schwarz-weiß, große Schrift, ohne JavaScript, für E-Ink.
- **Nur Tailnet und Loopback, nie Funnel.** Tailscale setzt bei jeder Anfrage, die über Funnel aus dem Internet kommt, den Kopf `Tailscale-Funnel-Request: ?1` (und entfernt ihn bei allen anderen). Dann antwortet `/handschrift` mit 404, als gäbe es die Seite nicht. Ebenso, wenn die Gegenstelle der Verbindung weder Loopback noch eine Tailscale-Adresse (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) ist, und wenn der letzte Eintrag in `X-Forwarded-For` (den der nächste Proxy setzt) keine solche Adresse ist oder sich nicht lesen lässt. Der `Host` hilft hier nicht: Über Funnel und im Tailnet heißt der Rechner gleich (`<rechner>.<tailnet>.ts.net`). Das gilt für Funnel als HTTPS-Proxy, wie `scripts/server-linux.sh` ihn einrichtet; mit `tailscale funnel --tcp` reicht Tailscale nur die Verbindung durch, ohne Kopf, und die Gegenstelle ist Loopback. Dann greift die Sperre nicht, darum `lern-mcp` nie mit `--tcp` hinter Funnel legen.
- **Eigener Token:** `--handschrift-token` oder `LERN_MCP_HANDSCHRIFT_TOKEN` (beim Dienst in `~/.config/lern-mcp/token.env` neben `LERN_MCP_TOKEN`, `scripts/server-linux.sh` legt ihn an). Er landet in der Adresse und im Verlauf des Browsers, der Token von `/mcp` hängt am offenen Funnel und darf das nie. Darum:
  - Fehlt er, ist die Seite aus: immer 404, und beim Start steht in stderr „/handschrift ist aus (kein LERN_MCP_HANDSCHRIFT_TOKEN)“.
  - Er kann nur hochladen: `/mcp` nimmt ihn nicht an (401), und `/handschrift` nimmt den Token von `/mcp` nicht an (401).
  - Er braucht einen Token für `/mcp` und muss ein anderer sein, sonst startet der Server nicht. Ohne Token für `/mcp` nähme `/mcp` jede Anfrage an, auch eine mit diesem Token.
  - Er kommt als `?token=<token>` in der Adresse, weil ein Browser ohne JavaScript keinen Kopf setzen kann (Lesezeichen auf dem Boox), oder als `Authorization: Bearer <token>`. Ohne oder mit falschem Token 401. `Host` und `Origin` prüft der Server wie bei `/mcp` (403).
- **Hochladen:** `POST /handschrift` als `multipart/form-data`, Feld `bild`, höchstens 20 MB; nur PNG oder JPEG (die Bytes entscheiden). Das Bild kommt unverändert in den Eingangsordner. Die Antwort ist wieder die Seite mit „Angekommen“.
