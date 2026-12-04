# Typen für die Oberfläche

Die `.ts`-Dateien in diesem Ordner sind **erzeugt**, und zwar aus den Rust-Typen in `crates/lern-core` mit [`ts-rs`](https://github.com/Aleph-Alpha/ts-rs) (MIT). Die App in `app/` bindet sie von hier ein, damit Rust und TypeScript dieselbe Form der Daten benutzen.

**Nicht von Hand ändern.** Änderungen gehen verloren und lassen die CI fehlschlagen. Stattdessen den Rust-Typ ändern und neu erzeugen.

## Neu erzeugen

```sh
scripts/typen.sh
```

Das Skript löscht die alten Dateien und führt `cargo test -p lern-core --features ts` aus (das läuft auch die Tests zu den Typen). Das Cargo-Feature `ts` ist absichtlich nicht aktiv, wenn man normal baut, damit `ts-rs` nicht in die App oder spätere Android-Builds gelangt. Das Zielverzeichnis kommt aus `.cargo/config.toml` (`TS_RS_EXPORT_DIR`) und ist unabhängig vom Arbeitsverzeichnis.

Die CI erzeugt die Dateien auf Linux neu und schlägt fehl, wenn sich `typen/` dadurch ändert. Dann das Ergebnis des Skripts mit committen.

## Neuen Typ aufnehmen

Am Rust-Typ ergänzen (Beispiel `VaultInfo`):

```rust
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VaultInfo.ts"))]
```

Der Typ braucht dafür `Serialize`. Die JSON-Form legen die `serde`-Attribute fest, `ts-rs` liest sie mit.

## Enthalten

`Id` (als `string`), `VaultInfo`, `Status`, `Conflict` und `PullOutcome` (JSON: `{"art": "up_to_date" | "merged"}` oder `{"art": "conflicts", "konflikte": [...]}`). Für die Fächer-Übersicht: `Uebersicht`, `FachZeile`, `ThemaZeile`, `Kaputt`, `Wirkung`, `Stufe` (`"C" | "H" | "A?" | "A"`) und `Verteilung`. Datumsangaben sind ISO-Strings, Tageszahlen `number`. Für die Applets eines Fachs: `AppletZeile` und `AppletThema`. Für das Feedback: `FeedbackArt`, `FeedbackMarkierung` und `FeedbackRahmen`, für „Meine Feedbacks“ in den Einstellungen `FeedbackEintrag` und `FeedbackStatus` (Tauri-Befehl `feedback_liste`), für Bau › Features `Features`, `Feature` und `FeatureUnterpunkt` (Rust `features::Unterpunkt`) (Tauri-Befehl `features_liste`). Für die Notizen: `NotizListe`, `NotizZeile`, `NotizSeite`, `NotizGespeichert` (JSON: `{"art": "ok", …}` oder `{"art": "geaendert", …}`) und `VerweisZiel`. Für „Heute“: `HeuteLage`, `NaechstesZiel`, `Planlage`, `Budgetstand`, `AussenStand`, `AussenEinstellung`, `KalenderArt`, `KalenderTag`, `Termin`, `Wetter`, `WetterArt`, `WetterStunde`, `PomodoroLaengen`, `NachrichtenStand`, `NachrichtenMeldung`, `NachrichtenThema` und `NachrichtenQuelle`. Ereignisse aus `log` sind freie JSON-Objekte und haben deshalb keinen eigenen Typ.

Für den geführten Tutor (`docs/TUTOR.md`): `TutorAnsicht` mit ihren Teilen `TutorModus`, `TutorPhase`, `TutorTeil`, `TutorRolle`, `TutorNachricht`, `TutorPlanSchritt`, `TutorPlanStand`, `TutorAufgabe`, `TutorQuelle` und `TutorVorschlag`, dazu `TutorAktion`, `TutorTreffer`, `TutorSitzungZeile` und `TutorFortschritt`.

Für Backup und Sync (F-BAK2): `BackupStatus`, `BackupEintrag` und `BackupNeu` (Tauri-Befehle `backup_status`, `backup_jetzt`) sowie `SyncStand` und `SyncErgebnis` (`sync_status`, `sync_jetzt`). Größen in Bytes sind `number`. Für den automatischen Sync: `AutoStand` (JSON: `{"art": "aus" | "synchron" | "laeuft" | "wartet" | "konflikt" | "fehler", …}`, Tauri-Befehl `auto_sync_stand` und Ereignis `auto-sync`), `AutoAus` (warum er aus ist) und `Hindernis` in `SyncHindernis.ts` (`"beschaeftigt" | "offline" | "anderes"`). Der Schalter (`auto_sync_an`, `auto_sync_setzen`) ist ein `boolean`.

Für die Karten-Liste (`karten_liste`): `KartenZeile`. Fürs Anlegen von Prüfungen und Gebieten: `DateiRolle`, `DateiAufgenommen` und `FachBestand` (`datei_aufnehmen`, `fach_bestand`).

Für die Ansicht „Gehirn“ (Tauri-Befehl `gehirn_ansicht`): `GehirnAnsicht`, `GehirnFach`, `GehirnThema`, `GehirnKnoten`, `GehirnVoraussetzung`, `GehirnVerweis` und `Beherrschung` (`"neu" | "gesehen" | "mit_hilfe" | "allein"`).

Für die Einstufung eines Themas (Tauri-Befehle `einstufung_fragen`, `einstufung_eingabe_pruefen`, `einstufung_auswerten`): `Einstufung`, `EinstufungsFrage`, `EinstufungsAntwort`, `EingabeGeprueft`, `EinstufungsErgebnis`, `KnotenEinstufung`, `EinstufungsEmpfehlung`, `Grundlage` und `EinstufungsUrteil` (`"gekonnt" | "unsicher" | "fehlt"`). Für den Bau-Stand (`lern_core::baustand::lies`, Format `docs/format/plattform-stand.md`): `Baustand`, `Bau`, `BauPr`, `BauGebaut`, `BauWartend`, `BauRelease`, `BauReleasePr`, `BauAgent`, `BauLaeufer`, `Guthaben`, `GuthabenClaude` und `GuthabenGruppe`; fehlende Felder sind `null`, fehlende Listen leer.

Für die Bretter (`docs/format/bretter.md`, `lern_core::bretter`): `BrettStand` mit `BrettLiegend` (ein `BrettElement` mit `wer` und `schritt`), `BrettFremd`, `BrettVerbindung`, `BrettSchritt` und `BrettGemeldet`, dazu `BrettKopf`, `Farbe` und `Wer`, seit 0.8.9 `NeueKarte` (Antwort von `bretter::kacheln::karte_anlegen`).
