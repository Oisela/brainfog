# Was ist neu: abgehakte Einträge (`neuigkeiten.json`)

Additiv, keine Versionserhöhung. Die Texte der Neuigkeiten kommen mit der App (`app/src/neu/neuigkeiten.ts`), im Vault steht nur, was der Lernende davon abgehakt hat. So überlebt der Stand jedes Update der App und gilt auf allen Geräten.

Die Datei liegt im Wurzelordner des Vaults, hübsch formatiert, Schlüssel und Liste sortiert:

```json
{
  "abgehakt": [
    "gehirn",
    "tutor"
  ]
}
```

- `abgehakt`: IDs der abgehakten Einträge, je ein Text von höchstens 80 Zeichen ohne Steuerzeichen. Die ID ist das Feld `id` des Eintrags in `neuigkeiten.ts`. Sie bleibt für immer gleich, auch wenn Titel oder Satz korrigiert werden, und wird nie für einen anderen Eintrag wiederverwendet.
- Abgehakt wird nur, nie zurückgenommen: Die App kennt dafür keinen Weg.
- Fehlt die Datei oder das Feld, ist nichts abgehakt. Ist die Datei unlesbar (z. B. Konfliktmarken nach einem Sync) oder der Wert keine Liste, gilt das ebenfalls; Einträge von falscher Art werden übergangen. Das nächste Abhaken ersetzt eine unlesbare Datei, unbekannte Schlüssel einer lesbaren bleiben erhalten.
- IDs, die die laufende App nicht kennt, bleiben stehen: Sie können von einer neueren Version auf einem anderen Gerät stammen.
- Ein Eintrag, der schon abgehakt ist, ändert die Datei nicht.

Hakt jemand auf zwei Geräten ab, ohne dazwischen zu synchronisieren, kann wie bei `lernzeit.json` ein Sync-Konflikt entstehen; ein Sync stoppt dann, bis die Datei von Hand zusammengeführt ist (`lern_core::sync`).

Ob die Liste auf- oder zugeklappt ist, steht nicht hier, sondern pro Gerät im `localStorage` der App (`lern.neuOffen`), wie die übrige Darstellung: Es ist kein Lernstand, und ein Klappen soll keinen Sync-Konflikt auslösen können.

Code: `lern_core::neuigkeiten`, Tauri-Befehle `neu_abgehakt` und `neu_abhaken`.
