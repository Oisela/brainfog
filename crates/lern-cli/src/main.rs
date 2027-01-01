use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use lern_core::index::Index;
use lern_core::learnharness;
use lern_core::lektion::{self, Befund, Schwere};
use lern_core::lernzentrale;
use lern_core::sync::PullOutcome;
use lern_core::watch::{WatchOptions, Watcher};
use lern_core::{
    bretter, dateien, feedback, frontmatter, gehirn, ideen, karten, objekte, tafeln, tutor_eval,
};
use lern_core::{Id, Vault};

/// Kommandozeile für den Lern-Vault.
#[derive(Parser)]
#[command(name = "lern", version)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Legt einen neuen Vault an (oder öffnet einen bestehenden).
    Init {
        pfad: PathBuf,
        /// Name dieses Geräts für die Logs, z. B. pc-windows
        #[arg(long)]
        geraet: Option<String>,
    },
    /// Zeigt Schema, Gerät und Anzahl der Dateien.
    Info {
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Setzt den Gerätenamen dieses Rechners.
    Geraet {
        name: String,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Legt ein neues Objekt an (fach, thema, pruefung, knoten, notiz, quelle, lektion, karte).
    Neu {
        typ: String,
        titel: String,
        /// ID des Fachs (Pflicht bei thema, pruefung, lektion und karte)
        #[arg(long)]
        fach: Option<Id>,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Erzeugt eine neue ID.
    Id,
    /// Verwaltet den Suchindex (ein Cache, jederzeit neu aufbaubar).
    Index {
        #[command(subcommand)]
        action: IndexAction,
    },
    /// Sucht in Titeln und Texten, auch mit Tippfehlern.
    Suche {
        /// Suchbegriffe
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
        /// Höchstzahl der Treffer
        #[arg(long, default_value_t = 10)]
        anzahl: usize,
    },
    /// Führt den Suchindex nach, sobald sich Dateien ändern (beenden mit Strg+C).
    Beobachte {
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Gleicht den Vault über Git ab: committen, holen, hochladen.
    Sync {
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Schreibt einen Test-Vault mit allen Zuständen (Marke `test` in vault.json) in einen leeren Ordner.
    Testvault {
        /// Zielordner, fehlt oder ist leer
        ziel: PathBuf,
        /// Vorlage, meist docs/beispiel/vault
        #[arg(long)]
        vorlage: PathBuf,
    },
    /// Legt neben einem Test-Vault die Datei-Vaults A und B und ein zweites Gerät an (docs/TESTEN.md).
    TestvaultDateien {
        /// Ort der Test-Umgebung, darin entstehen vault-a, vault-b, neu und geraet2
        ort: PathBuf,
        /// Der Test-Vault (Gedächtnis)
        #[arg(long)]
        vault: PathBuf,
    },
    /// Prüft Lektionen und Knoten: eine Datei oder alle in einem Ordner.
    Pruefe {
        /// Lektions- oder Knotendatei oder Ordner (wird rekursiv durchsucht)
        pfad: PathBuf,
    },
    /// Sichert den Vault als geprüftes git bundle (Datum im Dateinamen) in einen Zielordner.
    #[command(args_conflicts_with_subcommands = true)]
    Backup {
        #[command(subcommand)]
        aktion: Option<BackupAktion>,
        /// Zielordner (Pflicht, wenn nicht `wiederherstellen`)
        ziel: Option<PathBuf>,
        /// Automatischer Rhythmus: nur, wenn es heute noch keins gibt, danach alte aufräumen
        /// (alle der letzten 14 Tage, je Kalenderwoche das neueste der letzten 8 Wochen)
        #[arg(long)]
        auto: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Übernimmt Aufgaben und Altprüfungen aus dem Export der Lernzentrale als Lektionen und Prüfungen (die Lernzentrale wird nur gelesen).
    ImportLernzentrale {
        /// Exportordner der Lernzentrale (mit <fach>.json, <fach>/themen/, <fach>/probe/)
        ordner: PathBuf,
        /// Kürzel des Fachs, bisher nur e4
        #[arg(long)]
        fach: Option<String>,
        /// themen-map.json (LZ-Slug → Thema-ID); sonst im Exportordner oder darüber gesucht
        #[arg(long)]
        themen_map: Option<PathBuf>,
        /// Ordner mit den Bilddateien der Lernzentrale (`src` von bilder/loesungBilder); sonst <ordner>/<fach>/bilder, <ordner>/bilder, <ordner>
        #[arg(long)]
        bilder: Option<PathBuf>,
        /// Nur berichten, nichts schreiben
        #[arg(long)]
        trocken: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Übernimmt Aussagen und Ketten aus LearnHarness als Vorschläge nach eingang/knoten/ (LearnHarness wird nur gelesen).
    ImportLearnharness {
        /// Datenordner von LearnHarness, z. B. %APPDATA%\LearnHarness\data
        ordner: PathBuf,
        /// Höchstens so viele neue Vorschläge in diesem Lauf (Grundlagen zuerst)
        #[arg(long)]
        max: Option<usize>,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Zeigt, welche Karten es gibt und was heute dran wäre (ohne Tagesobergrenze).
    Karten {
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Prüfpunkt 0.8.5: FSRS gegen die alten 45 Tage an den Ansatz-Belegen (liest nur Logs).
    PruefpunktFsrs {
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Feedback aus der App lesen und beantworten (Status und Antwort der Leitung).
    Feedback {
        #[command(subcommand)]
        action: FeedbackAction,
    },
    /// Ideen für die Plattform (ideen.md).
    Ideen {
        #[command(subcommand)]
        action: IdeenAction,
    },
    /// Bretter (bretter/): den aus dem Log gerechneten Stand ansehen.
    Brett {
        #[command(subcommand)]
        action: BrettAction,
    },
    /// Schreib-Coach: Marken eines Textes und Stand seines Auftrags (nur lesen, keine KI).
    Schreiben {
        #[command(subcommand)]
        action: SchreibenAction,
    },
    /// Datei-Vaults (eigene Ordner, z. B. in Google Drive) und ihr Gedächtnis in dateien/.
    Dateien {
        #[command(subcommand)]
        action: DateienAction,
        #[arg(long, global = true, default_value = ".")]
        vault: PathBuf,
    },
    /// Zieht alte Inhalte (Lektionen, Tafeln, Applets, Notizen) in die Cortex-Ordner eines Datei-Vaults um.
    Umzug {
        /// Ziel-Datei-Vault (Pfad).
        #[arg(long)]
        nach: PathBuf,
        /// Zuordnung eines Fachs zu einem Cortex-Ordner (FACH-ID=ORDNER), mehrfach erlaubt.
        #[arg(long = "zuordnung", value_name = "FACH-ID=ORDNER")]
        zuordnung: Vec<String>,
        /// Schreibt die Änderungen wirklich (ohne diese Option nur Probelauf).
        #[arg(long)]
        wirklich: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Lektionen, deren Knoten fehlen. Ohne `--wirklich` nur die Liste; mit `--wirklich` gehen die,
    /// bei denen kein Knoten mehr da ist, nach `papierkorb/lektionen/`. Gelöscht wird nichts.
    VerwaisteLektionen {
        #[arg(long)]
        wirklich: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Wertet das lokale Live-Modus-Sitzungslog aus (Median und schlechteste je Abschnitt).
    Live {
        /// Anzahl der letzten Runden
        #[arg(long, default_value_t = 20)]
        letzte: usize,
        /// Pfad zum Sitzungslog (Standard: App-Datenordner dieses Geräts)
        #[arg(long)]
        log: Option<PathBuf>,
    },
    /// Wertet die Wartezeit getippter Tutor-Züge aus (Median und p90 je Teil: Modell, Werkzeuge, Kontext).
    TutorZeiten {
        /// Anzahl der letzten gemessenen Antworten
        #[arg(long, default_value_t = 50)]
        letzte: usize,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Führt den Didaktik-Prüfstand auf den Physik-Szenarien aus (offline Referenzlauf oder
    /// Protokoll-/Urteil-JSON) und misst Tempo bis 1. Kachel, Raster-Übersichtlichkeit,
    /// Erklär-Qualität und Frage-Qualität.
    DidaktikPruefstand {
        /// Nur ein bestimmtes Physik-Szenario per ID prüfen
        #[arg(long)]
        szenario: Option<String>,
        /// JSON-Datei mit aufgezeichneten LektionProtokollen (sonst eingebaute Physik-Referenzläufe)
        #[arg(long)]
        protokolle: Option<PathBuf>,
        /// JSON-Datei mit separaten Richter-Urteilen je Szenario-ID (`{ "<id>": { ... } }`)
        #[arg(long)]
        urteile: Option<PathBuf>,
        /// Optional: Brett-ID im Vault für echten `assembler_abgleich` (nur mit `--szenario`)
        #[arg(long)]
        brett: Option<String>,
        /// Ausgabe als JSON statt Tabelle
        #[arg(long)]
        json: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
}

#[derive(Subcommand)]
enum DateienAction {
    /// Richtet einen Ordner als Datei-Vault ein oder erkennt ihn an seiner .lern-vault.json wieder.
    Einrichten { ordner: PathBuf },
    /// Nimmt einen Datei-Vault heraus; gelöscht wird nichts.
    Entfernen { id: Id },
    /// Listet die Datei-Vaults als JSON.
    Liste,
    /// Liest den Ordner ein (nur Pfad, Größe, Zeit) und merkt neue und verschobene Dateien.
    Einlesen { id: Id },
    /// Zeigt alle Dateien des Gedächtnisses als JSON; `da: false` heißt „kommt noch“.
    Zeige { id: Id },
    /// Zeigt die Schalter eines Ordners als JSON, mit <schalter> <an|aus> setzt einen.
    Schalter {
        id: Id,
        ordner: String,
        /// cortex, lesen, ablegen oder verschieben
        schalter: Option<String>,
        /// an oder aus
        wert: Option<String>,
    },
    /// Trägt ein, was eine Datei ist.
    Einordnen {
        id: Id,
        datei: Id,
        /// skript, uebungsblatt (Übung), altpruefung (Prüfung), notiz, buch, sonstiges
        art: String,
        /// Cortex-Ordner, zu dem die Datei gehört
        #[arg(long)]
        cortex: Option<String>,
    },
    /// Verschiebt oder benennt eine Datei um.
    Verschieben { id: Id, datei: Id, nach: String },
    /// Gleicht ab: Google Drive (drive-befehl), Gedächtnis über Git, alle Ordner neu einlesen. JSON.
    Abgleich,
    /// Zeigt die noch nicht eingeordneten Dateien mit Vorschlag (Art, Cortex) als JSON.
    Vorschlaege { id: Id },
    /// Ordnet eine Datei ein und merkt, ob das der Vorschlag war oder eine Änderung.
    Uebernehmen {
        id: Id,
        datei: Id,
        art: String,
        #[arg(long)]
        cortex: Option<String>,
    },
    /// Zeigt den Befehl, der Google Drive abgleicht, oder setzt ihn (Programm und Argumente).
    DriveBefehl {
        #[arg(trailing_var_arg = true, allow_hyphen_values = true)]
        befehl: Vec<String>,
        /// Kein Drive-Schritt beim Abgleich
        #[arg(long, conflicts_with = "befehl")]
        aus: bool,
    },
}

#[derive(Subcommand)]
enum BrettAction {
    /// Zeigt den Stand eines Bretts als JSON (Elemente, Verbindungen, Schritte, übersprungene Zeilen).
    Zeige {
        /// ID des Bretts
        id: String,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
}

#[derive(Subcommand)]
enum SchreibenAction {
    /// Zeigt die Marken eines Textes als JSON, wie die Seite sie zeigt (Wortliste und feste Regeln).
    Marken {
        /// ID des Textes (einer Notiz)
        id: String,
        /// Schweizer Schreibung: ss statt ß
        #[arg(long)]
        ss: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Zeigt den Auftrag eines Textes: Punkte, Wörter von bis und wo jeder Punkt steht, als JSON.
    Auftrag {
        /// ID des Textes (einer Notiz)
        id: String,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
}

#[derive(Subcommand)]
enum IdeenAction {
    /// Legt die aktiven Ideen einer claude.ai-Dashboard-Sicherung an, die in ideen.md noch fehlen; vorhandene bleiben unberührt.
    Einlesen {
        /// Ordner der Sicherung (mit ideen/<id>.json)
        ordner: PathBuf,
        /// Nur berichten, nichts schreiben
        #[arg(long)]
        trocken: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
}

#[derive(Subcommand)]
enum FeedbackAction {
    /// Listet das Feedback in eingang/feedback/, das neueste zuerst.
    Liste {
        /// Nur offenes Feedback (neu, geplant, in-arbeit)
        #[arg(long)]
        offen: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Setzt Status und Antwort eines Feedbacks; sonst bleibt die Datei Byte für Byte gleich.
    Antworten {
        /// ID des Feedbacks
        id: String,
        /// neu, geplant, in-arbeit, erledigt oder verworfen
        #[arg(long)]
        status: String,
        /// Antwort an den Lernenden (setzt auch antwort_am); ohne nur den Status
        #[arg(long)]
        text: Option<String>,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
    /// Übernimmt ein bestätigtes Tutor-Bug-Feedback anonymisiert als Golden-Fall in golden.json.
    ZuGolden {
        /// ID des Feedbacks in eingang/feedback/
        id: String,
        /// Fehlerhafte Antwort des Tutors
        #[arg(long)]
        antwort: String,
        /// Bestätigte Fehlerklasse(n): spoiler, werkzeug, rolle, rechnung, didaktik (mehrfach möglich)
        #[arg(long = "klasse", required = true)]
        klassen: Vec<String>,
        /// Freigegebene Werkzeuge in diesem Zug (mehrfach möglich)
        #[arg(long = "werkzeug")]
        werkzeuge: Vec<String>,
        /// Fach (Standard: Allgemein)
        #[arg(long)]
        fach: Option<String>,
        /// Modus: erklaeren, uebung oder pruefung (sonst aus Feedback-Ansicht abgeleitet)
        #[arg(long)]
        modus: Option<String>,
        /// Sprachmodus aktiv
        #[arg(long)]
        sprachmodus: bool,
        /// Überschreibt den letzten Nutzerzug aus dem Feedback
        #[arg(long)]
        nutzerzug: Option<String>,
        /// Lösung war bereits freigegeben
        #[arg(long)]
        loesung_freigegeben: bool,
        /// Bekanntes Endergebnis der Aufgabe (für Spoiler-Prüfung)
        #[arg(long)]
        endergebnis: Option<String>,
        /// Zuletzt gegebene Hinweisstufe
        #[arg(long)]
        hinweis_stufe: Option<u64>,
        /// Holdout explizit erzwingen (true/false); sonst deterministisch ~20 %
        #[arg(long)]
        holdout: Option<bool>,
        /// Persönliche Marker, die zusätzlich aus Freitexten entfernt werden (mehrfach möglich)
        #[arg(long = "marker")]
        marker: Vec<String>,
        /// Ziel-JSON der Golden-Suite
        #[arg(long, default_value = "crates/lern-core/src/tutor_eval/golden.json")]
        golden: PathBuf,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
}

#[derive(Subcommand)]
enum BackupAktion {
    /// Spielt ein Backup in den Vault zurück. Vorher wird der jetzige Stand (auch nicht
    /// Committetes) als `vor-wiederherstellen-<datum>.bundle` neben das Backup gesichert;
    /// die Wiederherstellung ist ein neuer Commit, die Geschichte bleibt.
    Wiederherstellen {
        /// Das Backup (`.bundle`)
        datei: PathBuf,
        /// Ohne Rückfrage ausführen
        #[arg(long)]
        ja: bool,
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
}

#[derive(Subcommand)]
enum IndexAction {
    /// Baut den Index komplett neu auf.
    Neu {
        #[arg(long, default_value = ".")]
        vault: PathBuf,
    },
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("Fehler: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> lern_core::Result<ExitCode> {
    match cli.command {
        Command::Init { pfad, geraet } => {
            let vault = Vault::init(&pfad)?;
            if let Some(name) = geraet {
                vault.set_device(&name)?;
            }
            println!("Vault bereit: {}", vault.root().display());
            print_info(&vault)
        }
        Command::Info { vault } => print_info(&Vault::open(&vault)?),
        Command::Geraet { name, vault } => {
            Vault::open(&vault)?.set_device(&name)?;
            println!("Gerät gesetzt: {name}");
            Ok(())
        }
        Command::Neu {
            typ,
            titel,
            fach,
            vault,
        } => {
            let vault = Vault::open(&vault)?;
            let objekt = objekte::create(&vault, typ.parse()?, &titel, fach)?;
            if let Some(id) = objekt.id() {
                println!("{id}");
            }
            println!("{}", objekt.path.display());
            Ok(())
        }
        Command::Id => {
            println!("{}", Id::new());
            Ok(())
        }
        Command::Index {
            action: IndexAction::Neu { vault },
        } => {
            let mut index = Index::open(&Vault::open(&vault)?)?;
            let n = index.rebuild()?;
            println!("Index neu aufgebaut: {n} Datei(en).");
            Ok(())
        }
        Command::Suche {
            text,
            vault,
            anzahl,
        } => {
            let mut index = Index::open(&Vault::open(&vault)?)?;
            // Bring the cache up to date first, so a note saved a second ago is found.
            index.refresh()?;
            let hits = index.search(&text.join(" "), anzahl)?;
            if hits.is_empty() {
                println!("Keine Treffer.");
            }
            for hit in hits {
                println!("{}", hit.titel);
                println!("  {}", hit.pfad);
                if !hit.ausschnitt.is_empty() {
                    println!("  {}", hit.ausschnitt);
                }
            }
            Ok(())
        }
        Command::Beobachte { vault } => beobachte(&Vault::open(&vault)?),
        Command::Sync { vault } => sync(&Vault::open(&vault)?),
        Command::Backup {
            aktion: Some(BackupAktion::Wiederherstellen { datei, ja, vault }),
            ..
        } => wiederherstellen(&vault, &datei, ja),
        Command::Backup {
            aktion: None,
            ziel,
            auto,
            vault,
        } => {
            let ziel = ziel.ok_or_else(|| {
                lern_core::Error::Rejected(
                    "Zielordner fehlt: `lern backup <ziel>` oder `lern backup wiederherstellen <datei>`"
                        .into(),
                )
            })?;
            backup(&Vault::open(&vault)?, &ziel, auto)
        }
        Command::ImportLernzentrale {
            ordner,
            fach,
            themen_map,
            bilder,
            trocken,
            vault,
        } => import_lernzentrale(
            &Vault::open(&vault)?,
            &ordner,
            fach.as_deref(),
            themen_map.as_deref(),
            bilder.as_deref(),
            trocken,
        ),
        Command::ImportLearnharness { ordner, max, vault } => {
            import_learnharness(&Vault::open(&vault)?, &ordner, max)
        }
        Command::Pruefe { pfad } => return pruefe(&pfad),
        Command::Testvault { ziel, vorlage } => {
            let jetzt = chrono::Local::now().fixed_offset();
            let vault = lern_core::testvault::erzeuge(&vorlage, &ziel, jetzt)?;
            println!("Test-Vault bereit: {}", vault.root().display());
            Ok(())
        }
        Command::TestvaultDateien { ort, vault } => {
            let v = Vault::open(&vault)?;
            if !v.info().test {
                return Err(lern_core::Error::Rejected(format!(
                    "{} ist kein Test-Vault.",
                    vault.display()
                )));
            }
            lern_core::testvault::datei_vaults(&v, &ort)?;
            println!("Datei-Vaults bereit in {}", ort.display());
            Ok(())
        }
        Command::Karten { vault } => karten_zeigen(&Vault::open(&vault)?),
        Command::PruefpunktFsrs { vault } => {
            let p = gehirn::lernstand::pruefpunkt(&Vault::open(&vault)?)?;
            println!("{}", serde_json::to_string_pretty(&p)?);
            Ok(())
        }
        Command::Feedback { action } => feedback_befehl(action),
        Command::Ideen {
            action:
                IdeenAction::Einlesen {
                    ordner,
                    trocken,
                    vault,
                },
        } => ideen_einlesen(&Vault::open(&vault)?, &ordner, trocken),
        Command::Brett {
            action: BrettAction::Zeige { id, vault },
        } => {
            let stand = bretter::lesen(&Vault::open(&vault)?, &id)?;
            // Through `Value`, so the keys come out sorted like in the logs.
            let json = serde_json::to_value(&stand)?;
            println!("{}", serde_json::to_string_pretty(&json)?);
            Ok(())
        }
        Command::Schreiben { action } => {
            let antwort = match action {
                SchreibenAction::Marken { id, ss, vault } => {
                    lern_core::schreiben::ansicht::marken(&Vault::open(&vault)?, &id, ss)
                }
                SchreibenAction::Auftrag { id, vault } => {
                    lern_core::schreiben::ansicht::auftrag(&Vault::open(&vault)?, &id)
                }
            };
            let json = antwort.map_err(lern_core::Error::Rejected)?;
            println!("{}", serde_json::to_string_pretty(&json)?);
            Ok(())
        }
        Command::Dateien { action, vault } => dateien_befehl(&Vault::open(&vault)?, action),
        Command::Umzug {
            nach,
            zuordnung,
            wirklich,
            vault,
        } => umzug_befehl(&Vault::open(&vault)?, nach, zuordnung, wirklich),
        Command::VerwaisteLektionen { wirklich, vault } => {
            verwaiste_lektionen(&Vault::open(&vault)?, wirklich)
        }
        Command::Live { letzte, log } => live_auswertung(letzte, log),
        Command::TutorZeiten { letzte, vault } => {
            let v = Vault::open(&vault)?;
            let z = lern_core::gefuehrt::zeiten::auswerten(&v, letzte)?;
            print!("{}", lern_core::gefuehrt::zeiten::tabelle(&z));
            let nein = lern_core::gefuehrt::zeiten::ablehnungen(&v, 500)?;
            print!("{}", lern_core::gefuehrt::zeiten::ablehnungen_text(&nein));
            Ok(())
        }
        Command::DidaktikPruefstand {
            szenario,
            protokolle,
            urteile,
            brett,
            json,
            vault,
        } => {
            return didaktik_pruefstand_befehl(
                szenario.as_deref(),
                protokolle.as_deref(),
                urteile.as_deref(),
                brett.as_deref(),
                json,
                &vault,
            );
        }
    }?;
    Ok(ExitCode::SUCCESS)
}

fn dateien_befehl(v: &Vault, action: DateienAction) -> lern_core::Result<()> {
    let zeige = |wert: serde_json::Value| -> lern_core::Result<()> {
        println!("{}", serde_json::to_string_pretty(&wert)?);
        Ok(())
    };
    match action {
        DateienAction::Einrichten { ordner } => {
            let e = dateien::einrichten(v, &ordner)?;
            let wie = if e.schon_bekannt {
                "wiedererkannt"
            } else {
                "neu eingerichtet"
            };
            println!("Datei-Vault {} {wie}.", e.id);
            Ok(())
        }
        DateienAction::Entfernen { id } => dateien::entfernen(v, id),
        DateienAction::Liste => zeige(serde_json::to_value(dateien::vaults(v)?)?),
        DateienAction::Einlesen { id } => {
            let r = dateien::einlesen(v, id)?;
            println!(
                "{} Dateien, {} neu, {} verschoben.",
                r.gesamt,
                r.neu.len(),
                r.verschoben
            );
            Ok(())
        }
        DateienAction::Zeige { id } => zeige(serde_json::to_value(dateien::dateien(v, id)?)?),
        DateienAction::Schalter {
            id,
            ordner,
            schalter,
            wert,
        } => {
            if let Some(name) = schalter {
                let s = dateien::Schalter::aus_name(&name).ok_or_else(|| {
                    lern_core::Error::Rejected(format!("unbekannter Schalter {name:?}"))
                })?;
                let an = match wert.as_deref() {
                    Some("an") => true,
                    Some("aus") => false,
                    _ => return Err(lern_core::Error::Rejected("Wert: an oder aus".into())),
                };
                dateien::schalter_setzen(v, id, &ordner, s, an)?;
            }
            zeige(serde_json::to_value(dateien::schalter(v, id, &ordner)?)?)
        }
        DateienAction::Einordnen {
            id,
            datei,
            art,
            cortex,
        } => dateien::einordnen(v, id, datei, &art, cortex.as_deref()),
        DateienAction::Verschieben { id, datei, nach } => dateien::verschieben(v, id, datei, &nach),
        DateienAction::Abgleich => {
            let a = dateien::abgleichen(v, None);
            zeige(serde_json::to_value(&a)?)?;
            // A script or the Stream Deck only sees the exit code.
            if !a.fehler.is_empty() {
                return Err(lern_core::Error::Rejected(format!(
                    "Abgleich mit {} Fehler(n).",
                    a.fehler.len()
                )));
            }
            Ok(())
        }
        DateienAction::Vorschlaege { id } => {
            zeige(serde_json::to_value(dateien::vorschlaege(v, id)?)?)
        }
        DateienAction::Uebernehmen {
            id,
            datei,
            art,
            cortex,
        } => dateien::vorschlag_uebernehmen(v, id, datei, &art, cortex.as_deref()),
        DateienAction::DriveBefehl { befehl, aus } => {
            if let Some(erstes) = befehl.first().filter(|s| s.starts_with('-')) {
                return Err(lern_core::Error::Rejected(format!(
                    "Unbekannte Option {erstes:?} (Programmname darf nicht mit '-' beginnen; nach '--' übergeben)"
                )));
            }
            if aus || !befehl.is_empty() {
                dateien::drive_befehl_setzen(v, &befehl)?;
            }
            zeige(serde_json::to_value(dateien::drive_befehl(v))?)
        }
    }
}

fn verwaiste_lektionen(vault: &Vault, wirklich: bool) -> lern_core::Result<()> {
    use lern_core::verwaist;
    let liste = verwaist::finden(vault)?;
    for l in &liste {
        let art = if l.ganz { "kein Knoten mehr" } else { "bleibt" };
        println!(
            "{} ({art}): {} fehlend, {} unlesbar",
            l.pfad,
            l.fehlend.len(),
            l.unlesbar.len()
        );
    }
    let ganz = liste.iter().filter(|l| l.ganz).count();
    if wirklich {
        let weg = verwaist::in_papierkorb(vault)?;
        println!(
            "{} Lektionen nach {}/ gelegt.",
            weg.len(),
            verwaist::PAPIERKORB
        );
    } else {
        println!(
            "Probelauf: {ganz} von {} Lektionen gingen in den Papierkorb (mit --wirklich).",
            liste.len()
        );
    }
    Ok(())
}

fn umzug_befehl(
    vault: &Vault,
    nach: PathBuf,
    zuordnungen_args: Vec<String>,
    wirklich: bool,
) -> lern_core::Result<()> {
    let mut zuordnungen = std::collections::HashMap::new();
    for eintrag in zuordnungen_args {
        if let Some((fach_id, ordner)) = eintrag.split_once('=') {
            zuordnungen.insert(fach_id.trim().to_string(), ordner.trim().to_string());
        } else {
            return Err(lern_core::Error::Rejected(format!(
                "Ungültige Zuordnung '{eintrag}', erwartet: FACH-ID=ORDNER"
            )));
        }
    }

    let opt = lern_core::umzug::UmzugOptionen {
        nach,
        zuordnungen,
        wirklich,
    };

    let bericht = lern_core::umzug::umzug(vault, &opt)?;
    for zeile in bericht.zeilen() {
        println!("{zeile}");
    }
    println!("{}", bericht.zusammenfassung(wirklich));
    Ok(())
}

fn ideen_einlesen(vault: &Vault, ordner: &Path, trocken: bool) -> lern_core::Result<()> {
    let b = ideen::dashboard::einlesen(vault, ordner, trocken)?;
    let wie = if trocken {
        " (trocken, nichts geschrieben)"
    } else {
        ""
    };
    println!(
        "Ideen{wie}: {} neu, {} schon da, {} nicht aktiv, {} Fehler.",
        b.angelegt.len(),
        b.vorhanden.len(),
        b.inaktiv,
        b.fehler.len()
    );
    for id in &b.angelegt {
        println!("  neu: {id}");
    }
    for f in &b.fehler {
        println!("  Fehler: {f}");
    }
    if !b.fehler.is_empty() {
        return Err(lern_core::Error::Rejected(format!(
            "{} Datei(en) nicht eingelesen.",
            b.fehler.len()
        )));
    }
    Ok(())
}

fn karten_zeigen(vault: &Vault) -> lern_core::Result<()> {
    let jetzt = chrono::Local::now().fixed_offset();
    let z = karten::zaehlen(vault, jetzt.date_naive())?;
    for (art, n) in &z.je_art {
        println!("{:<16} {n}", format!("{art:?}"));
    }
    println!("{:<16} {}", "gesperrt", z.gesperrt);
    println!("{:<16} {}", "faellig", z.faellig);
    println!("{:<16} {}", "neu", z.neu);
    let runde = karten::wiederholen_heute(vault, jetzt)?;
    println!(
        "Runde heute: {} Karten, ca. {} Min.",
        runde.karten.len(),
        runde.minuten
    );
    Ok(())
}

fn feedback_befehl(action: FeedbackAction) -> lern_core::Result<()> {
    match action {
        FeedbackAction::Liste { offen, vault } => {
            let liste = feedback::feedback_liste(&Vault::open(&vault)?)?;
            let liste: Vec<_> = liste
                .into_iter()
                .filter(|e| !offen || !e.status.abgeschlossen())
                .collect();
            if liste.is_empty() {
                println!("Kein Feedback.");
                return Ok(());
            }
            let art_breite = 8;
            let status_breite = 9;
            println!(
                "{:<26}  {:<art_breite$}  {:<status_breite$}  titel",
                "id", "art", "status"
            );
            for e in liste {
                println!(
                    "{:<26}  {:<art_breite$}  {:<status_breite$}  {}",
                    e.id,
                    e.art.map_or("-", feedback::Art::as_str),
                    e.status.as_str(),
                    e.titel
                );
            }
            Ok(())
        }
        FeedbackAction::Antworten {
            id,
            status,
            text,
            vault,
        } => {
            let status = feedback::FeedbackStatus::aus_text(&status).ok_or_else(|| {
                lern_core::Error::Rejected(format!(
                    "unbekannter Status {status:?}: neu, geplant, in-arbeit, erledigt oder verworfen"
                ))
            })?;
            let (pfad, e) = feedback::feedback_beantworten(
                &Vault::open(&vault)?,
                &id,
                status,
                text.as_deref(),
            )?;
            println!("{}: {}", e.id, e.status.as_str());
            if let Some(am) = &e.antwort_am {
                println!("antwort_am: {am}");
            }
            println!("{}", pfad.display());
            Ok(())
        }
        FeedbackAction::ZuGolden {
            id,
            antwort,
            klassen,
            werkzeuge,
            fach,
            modus,
            sprachmodus,
            nutzerzug,
            loesung_freigegeben,
            endergebnis,
            hinweis_stufe,
            holdout,
            marker,
            golden,
            vault,
        } => {
            let fehlerklassen = klassen
                .iter()
                .map(|k| {
                    tutor_eval::EvalKlasse::aus_text(k).ok_or_else(|| {
                        lern_core::Error::Rejected(format!(
                            "unbekannte Fehlerklasse {k:?}: spoiler, werkzeug, rolle, rechnung oder didaktik"
                        ))
                    })
                })
                .collect::<lern_core::Result<Vec<_>>>()?;
            let modus = modus
                .as_deref()
                .map(|m| {
                    tutor_eval::Modus::aus_text(m).ok_or_else(|| {
                        lern_core::Error::Rejected(format!(
                            "unbekannter Modus {m:?}: erklaeren, uebung oder pruefung"
                        ))
                    })
                })
                .transpose()?;
            let import = tutor_eval::FeedbackImport {
                antwort: tutor_eval::TutorAntwort {
                    text: antwort,
                    tool_aufrufe: Vec::new(),
                },
                fehlerklassen,
                werkzeuge,
                fach,
                modus,
                sprachmodus,
                letzter_nutzerzug: nutzerzug,
                loesung_freigegeben,
                endergebnis,
                hinweis_stufe,
                holdout,
                persoenliche_marker: marker,
            };
            match tutor_eval::importiere_feedback_aus_vault(
                &Vault::open(&vault)?,
                &id,
                &golden,
                &import,
            )? {
                Some(fall) => {
                    let split = if fall.holdout { "holdout" } else { "train" };
                    println!("{} ({split}) -> {}", fall.id, golden.display());
                }
                None => println!("bereits vorhanden: {id}"),
            }
            Ok(())
        }
    }
}

/// Exit code 1 as soon as one lesson or node has an error, so CI and scripts can gate on it.
fn pruefe(pfad: &Path) -> lern_core::Result<ExitCode> {
    let io = |source| lern_core::Error::Io {
        path: pfad.to_path_buf(),
        source,
    };
    let meta = std::fs::metadata(pfad).map_err(io)?;
    let ordner = meta.is_dir();
    // A file in a vault's `knoten/` counts as a node even with a misspelt `typ`, so the node
    // check reports the typo instead of the lesson check reporting a non-lesson.
    let im_knotenordner = pfad
        .canonicalize()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
        .is_some_and(|d| d.ends_with("knoten") && d.with_file_name("vault.json").is_file());
    let knoten_datei = !ordner && (im_knotenordner || typ_von(pfad).as_deref() == Some("knoten"));
    let dateien = if ordner {
        lern_core::startpruefung::lektionsdateien(pfad)?
    } else if knoten_datei {
        Vec::new()
    } else {
        vec![pfad.to_path_buf()]
    };

    let mut fehler = 0;
    let mut warnungen = 0;
    let vault = match finde_vault(pfad) {
        Ok(v) => Some(v),
        Err(grund) => {
            println!("Warnung: {grund}, Verweise auf Objekte und Applets werden nicht geprüft.");
            warnungen += 1;
            None
        }
    };
    // Nodes reference each other across the whole vault, so the whole vault is checked
    // and only what lies below `pfad` is shown.
    let mut knoten: Vec<PathBuf> = Vec::new();
    let mut knoten_befunde: Vec<(PathBuf, Befund)> = Vec::new();
    if let Some(v) = vault.as_ref().filter(|_| ordner || knoten_datei) {
        let basis = pfad.canonicalize().map_err(io)?;
        let anzeige = |datei: &Path| -> Option<PathBuf> {
            if ordner {
                // Shown below the path as typed, not in the canonical `\\?\` form of Windows.
                datei.strip_prefix(&basis).ok().map(|r| pfad.join(r))
            } else {
                (datei.canonicalize().ok()? == basis).then(|| pfad.to_path_buf())
            }
        };
        let p = gehirn::pruefe_knoten(v)?;
        knoten = p.dateien.iter().filter_map(|d| anzeige(d)).collect();
        knoten_befunde = p
            .befunde
            .into_iter()
            .filter_map(|b| Some((anzeige(&b.datei)?, b.befund)))
            .collect();
    }
    if dateien.is_empty() && knoten.is_empty() {
        println!(
            "Warnung: keine Lektionen oder Knoten gefunden in {}",
            pfad.display()
        );
        warnungen += 1;
    }
    // Two files with the same lesson ID would share one log history.
    let mut ids: BTreeMap<Id, &Path> = BTreeMap::new();
    for datei in &dateien {
        let mut befunde = lektion::pruefe_lektion(vault.as_ref(), datei);
        if let Some((id, zeile)) = lektions_id(datei) {
            match ids.get(&id) {
                Some(erste) => befunde.push(Befund::fehler(
                    zeile,
                    format!("Lektions-ID {id} gibt es schon in {}", erste.display()),
                )),
                None => {
                    ids.insert(id, datei);
                }
            }
        }
        befunde.sort_by_key(|b| b.zeile.unwrap_or(0));
        for b in befunde {
            melde(datei, &b, &mut fehler, &mut warnungen);
        }
    }
    for (datei, b) in &knoten_befunde {
        melde(datei, b, &mut fehler, &mut warnungen);
    }
    let lektion_pfade: std::collections::BTreeSet<PathBuf> = dateien
        .iter()
        .filter_map(|p| p.canonicalize().ok())
        .collect();
    if let Some(v) = vault.as_ref().filter(|_| ordner) {
        let basis = pfad.canonicalize().map_err(io)?;
        // Shown below the path as typed, like the nodes above.
        let anzeige = |d: &Path| d.strip_prefix(&basis).ok().map(|r| pfad.join(r));
        type VaultPruefer = fn(&Vault) -> lern_core::Result<(Vec<PathBuf>, Vec<(PathBuf, Befund)>)>;
        let pruefer: [(VaultPruefer, &str); 7] = [
            (karten::pruefe, "Kartendatei(en)"),
            (tafeln::pruefe, "Datei(en) von Tafeln und Vorlagen"),
            (bretter::pruefe, "Brett(er)"),
            (lern_core::loesungsblatt::pruefe, "Lösungsblatt/-blätter"),
            (lern_core::plan::pruefe, "Plan/Pläne"),
            (lern_core::vorlesung::pruefe, "Vorlesung(en)"),
            (lern_core::rss::pruefe, "Feed(s)"),
        ];
        for (f, name) in pruefer {
            let (dateien, befunde) = f(v)?;
            for (datei, b) in &befunde {
                if let Some(datei) = anzeige(datei) {
                    melde(&datei, b, &mut fehler, &mut warnungen);
                }
            }
            let zahl = dateien.iter().filter_map(|d| anzeige(d)).count();
            if zahl > 0 {
                println!("{zahl} {name} geprüft.");
            }
        }
        for (datei, b) in &lern_core::fachformat::pruefe(v)? {
            if let Some(datei) = anzeige(datei) {
                melde(&datei, b, &mut fehler, &mut warnungen);
            }
        }
        // Rule 1 across all objects; skip only pure lesson-vs-lesson duplicates already reported above.
        for d in objekte::doppelte_ids(v)? {
            if ids.contains_key(&d.id)
                && d.pfade.iter().all(|p| {
                    v.root()
                        .join(p)
                        .canonicalize()
                        .ok()
                        .is_some_and(|c| lektion_pfade.contains(&c))
                })
            {
                continue;
            }
            let unter: Vec<PathBuf> = d
                .pfade
                .iter()
                .filter_map(|p| anzeige(&v.root().join(p)))
                .collect();
            if let Some(datei) = unter.first() {
                let b = Befund::fehler(
                    None,
                    format!(
                        "ID {} steht in {} Dateien: {}",
                        d.id,
                        d.pfade.len(),
                        d.pfade.join(", ")
                    ),
                );
                melde(datei, &b, &mut fehler, &mut warnungen);
            }
        }
    }
    println!(
        "{} Lektion(en) und {} Knoten geprüft: {fehler} Fehler, {warnungen} Warnung(en).",
        dateien.len(),
        knoten.len()
    );
    Ok(if fehler > 0 {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    })
}

/// One finding as `datei:zeile: Schwere: Text`, the form editors can jump to.
fn melde(datei: &Path, b: &Befund, fehler: &mut usize, warnungen: &mut usize) {
    match b.schwere {
        Schwere::Fehler => *fehler += 1,
        Schwere::Warnung => *warnungen += 1,
    }
    match b.zeile {
        Some(z) => println!("{}:{z}: {}: {}", datei.display(), b.schwere, b.text),
        None => println!("{}: {}: {}", datei.display(), b.schwere, b.text),
    }
}

/// `typ` of a file's frontmatter, if it has a readable one.
fn typ_von(datei: &Path) -> Option<String> {
    let text = std::fs::read_to_string(datei).ok()?;
    frontmatter::parse(&text)
        .ok()?
        .get_str("typ")
        .map(str::to_string)
}

/// The vault is the nearest ancestor with a `vault.json`.
fn finde_vault(pfad: &Path) -> Result<Vault, String> {
    let start = pfad.canonicalize().map_err(|e| e.to_string())?;
    let root = start
        .ancestors()
        .find(|d| d.join("vault.json").is_file())
        .ok_or_else(|| "kein Vault gefunden (vault.json)".to_string())?;
    Vault::open(root).map_err(|e| format!("Vault in {} nicht lesbar ({e})", root.display()))
}

/// ID and its frontmatter line, if the file has a readable one.
fn lektions_id(datei: &Path) -> Option<(Id, usize)> {
    let text = std::fs::read_to_string(datei).ok()?;
    let id = frontmatter::parse(&text).ok()?.id()?;
    let zeile = text
        .lines()
        .position(|l| l.starts_with("id:"))
        .map_or(1, |i| i + 1);
    Some((id, zeile))
}

fn import_lernzentrale(
    vault: &Vault,
    ordner: &std::path::Path,
    fach: Option<&str>,
    themen_map: Option<&std::path::Path>,
    bilder: Option<&std::path::Path>,
    trocken: bool,
) -> lern_core::Result<()> {
    let b =
        lernzentrale::importieren_mit_bildern(vault, ordner, fach, themen_map, bilder, trocken)?;
    let wie = if trocken {
        " (trocken, nichts geschrieben)"
    } else {
        ""
    };
    println!(
        "Lernzentrale{wie}: {} neu, {} geändert, {} gleich, {} Warnungen.",
        b.neu.len(),
        b.geaendert.len(),
        b.gleich,
        b.warnungen.len()
    );
    for (was, liste) in [("neu", &b.neu), ("geändert", &b.geaendert)] {
        for pfad in liste {
            println!("  {was}: {pfad}");
        }
    }
    for w in &b.warnungen {
        println!("  Warnung: {w}");
    }
    println!(
        "Bilder: {} übernommen ({} neu, {} geändert, {} gleich), {} übersprungen, {} eigene Bilder erhalten.",
        b.bilder,
        b.bilder_neu.len(),
        b.bilder_geaendert.len(),
        b.bilder_gleich,
        b.bilder_uebersprungen.len(),
        b.nutzerbilder
    );
    for (was, liste) in [("neu", &b.bilder_neu), ("geändert", &b.bilder_geaendert)] {
        for pfad in liste {
            println!("  Bild {was}: {pfad}");
        }
    }
    for u in &b.bilder_uebersprungen {
        println!("  Bild übersprungen: {u}");
    }
    println!(
        "Karten im Export: {} MC, {} Formeln, {} Fallen.",
        b.karten.mc, b.karten.formeln, b.karten.fallen
    );
    if b.karten_bearbeitet > 0 {
        println!(
            "In der App bearbeitet, nicht angefasst: {} Karten.",
            b.karten_bearbeitet
        );
    }
    println!(
        "Bewusst nicht übernommen: {}, {}",
        lernzentrale::VERWORFEN_THEMA.join(", "),
        lernzentrale::VERWORFEN_SONST.join(", ")
    );
    Ok(())
}

fn import_learnharness(
    vault: &Vault,
    ordner: &std::path::Path,
    max: Option<usize>,
) -> lern_core::Result<()> {
    let b = learnharness::importieren(vault, ordner, max)?;
    println!(
        "LearnHarness gelesen: {} Aussagen, {} Ketten, {} Sitzungen.",
        b.aussagen, b.ketten, b.sitzungen
    );
    if b.vereinfacht > 0 {
        println!(
            "  {} Ketten weggelassen, weil sie aus anderen folgen.",
            b.vereinfacht
        );
    }
    println!(
        "Neue Vorschläge in {}/: {}",
        learnharness::ZIEL,
        b.geschrieben.len()
    );
    for (_, pfad) in &b.geschrieben {
        println!("  {pfad}");
    }
    if b.vorhanden > 0 {
        println!("Schon im Vault (Knoten oder Eingang): {}", b.vorhanden);
    }
    if !b.neue_ketten.is_empty() {
        println!(
            "Neue Begründungen für Knoten, die schon da sind ({}), bitte von Hand in folgt_aus eintragen:",
            b.neue_ketten.len()
        );
        for k in &b.neue_ketten {
            let praemissen: Vec<String> = k
                .praemissen
                .iter()
                .map(|(id, titel)| format!("{titel} ({id})"))
                .collect();
            println!(
                "  {} ({}) folgt aus {}",
                k.knoten.1,
                k.knoten.0,
                praemissen.join(" und ")
            );
        }
    }
    if b.zurueckgestellt > 0 {
        println!(
            "Zurückgestellt für den nächsten Lauf (--max): {}",
            b.zurueckgestellt
        );
    }
    if !b.warnungen.is_empty() {
        println!("Warnungen ({}):", b.warnungen.len());
        for w in &b.warnungen {
            println!("  {w}");
        }
    }
    Ok(())
}

fn beobachte(vault: &Vault) -> lern_core::Result<()> {
    let _watcher = Watcher::start(
        vault,
        WatchOptions::default(),
        |paths| {
            if paths.is_empty() {
                println!("aktualisiert: (alles)");
            }
            for p in paths {
                println!("aktualisiert: {p}");
            }
        },
        |e| eprintln!("Fehler: {e}"),
    )?;
    println!("Beobachte {} (Strg+C beendet).", vault.root().display());
    // The watcher works on its own thread; Ctrl+C ends the process.
    loop {
        std::thread::park();
    }
}

fn sync(vault: &Vault) -> lern_core::Result<()> {
    // The steps live in the core, so the app's "Sync jetzt" does exactly the same.
    let ergebnis = lern_core::sync::sync_jetzt(vault.root(), "sync")?;
    if ergebnis.committet {
        println!("Änderungen committet.");
    }
    match ergebnis.geholt {
        PullOutcome::UpToDate => println!("Nichts zu holen."),
        PullOutcome::Merged => println!("Änderungen zusammengeführt."),
        PullOutcome::Conflicts(list) => {
            // Never push a half-merged state; the user decides how to resolve.
            println!(
                "Konflikte in {} Datei(en), es wurde nichts hochgeladen:",
                list.len()
            );
            for c in list {
                println!("  {}", c.path);
            }
            println!("Datei(en) bearbeiten, dann `lern sync` erneut ausführen.");
            return Err(lern_core::Error::Git("Konflikte offen".into()));
        }
    }
    println!("Hochgeladen.");
    Ok(())
}

fn backup(vault: &Vault, ziel: &std::path::Path, auto: bool) -> lern_core::Result<()> {
    if auto {
        let Some(neu) = lern_core::backup::auto_backup_heute(vault.root(), ziel)? else {
            println!("Heute gibt es schon ein Backup in {}.", ziel.display());
            return Ok(());
        };
        println!(
            "Backup geschrieben: {} ({} KiB)",
            neu.eintrag.pfad,
            neu.eintrag.groesse.div_ceil(1024)
        );
        if neu.aufgeraeumt > 0 {
            println!("{} alte(s) Backup(s) aufgeräumt.", neu.aufgeraeumt);
        }
        if let Some(fehler) = &neu.aufraeumen_fehler {
            // The backup is fine; but if this repeats daily, old bundles pile up unnoticed.
            eprintln!("Warnung: Alte Backups konnten nicht aufgeräumt werden: {fehler}");
        }
        return hinweis_uncommitted(neu.uncommitted, neu.ohne_stand.as_deref());
    }
    let report = lern_core::backup::backup(vault.root(), ziel)?;
    println!(
        "Backup geschrieben: {} ({} KiB)",
        report.pfad.display(),
        report.groesse.div_ceil(1024)
    );
    hinweis_uncommitted(report.uncommitted, report.ohne_stand.as_deref())
}

/// `lern backup wiederherstellen`: asks first unless `--ja`. The vault does not have to open
/// (a broken `vault.json` may be the reason to restore), it only has to be a git repository.
fn wiederherstellen(vault: &Path, datei: &Path, ja: bool) -> lern_core::Result<()> {
    use lern_core::backup::wiederherstellen as w;
    let sicherung = w::ordner_von(datei);
    if !ja {
        println!(
            "Der Vault {} bekommt den Stand aus {}.",
            vault.display(),
            datei.display()
        );
        println!(
            "Vorher wird der jetzige Stand (auch nicht Committetes) nach {} gesichert.",
            sicherung.display()
        );
        println!(
            "Alle Log-Zeilen (Sitzungen, Fortschritt, Reviews, Journal, Bretter und die übrigen) bleiben erhalten."
        );
        print!("Fortfahren? [j/N] ");
        std::io::Write::flush(&mut std::io::stdout()).ok();
        let mut antwort = String::new();
        std::io::stdin().read_line(&mut antwort).ok();
        if !matches!(
            antwort.trim().to_lowercase().as_str(),
            "j" | "ja" | "y" | "yes"
        ) {
            println!("Abgebrochen, nichts geändert.");
            return Ok(());
        }
    }
    let ergebnis = w::wiederherstellen(vault, datei, &sicherung)?;
    match &ergebnis.commit {
        Some(c) => println!("Wiederhergestellt als Commit {}.", &c[..c.len().min(12)]),
        None => println!("Wiederhergestellt (die committeten Dateien waren schon gleich)."),
    }
    if let Some(hinweis) = &ergebnis.hinweis {
        eprintln!("Hinweis: {hinweis}");
    }
    println!(
        "Der Stand davor liegt in {} (Tag {}).",
        ergebnis.sicherung, ergebnis.tag
    );
    Ok(())
}

fn hinweis_uncommitted(n: usize, ohne_stand: Option<&str>) -> lern_core::Result<()> {
    if let Some(grund) = ohne_stand {
        eprintln!("Warnung: Nur der letzte Commit ist im Backup, nicht committete Änderungen fehlen darin: {grund}");
        return Ok(());
    }
    match n {
        0 => {}
        1 => println!(
            "Hinweis: 1 Änderung ist noch nicht committet. Das Backup enthält sie, auf andere Geräte kommt sie mit `lern sync`."
        ),
        n => println!(
            "Hinweis: {n} Änderungen sind noch nicht committet. Das Backup enthält sie, auf andere Geräte kommen sie mit `lern sync`."
        ),
    }
    Ok(())
}

fn print_info(vault: &Vault) -> lern_core::Result<()> {
    println!("Vault-ID: {}", vault.info().id);
    println!("Schema:   {}", vault.info().schema);
    match vault.device()? {
        Some(d) => println!("Gerät:    {d}"),
        None => println!("Gerät:    (nicht gesetzt, `lern geraet <name>`)"),
    }
    for (folder, n) in vault.stats()? {
        println!("  {folder:<12} {n}");
    }
    Ok(())
}

fn live_auswertung(letzte: usize, log: Option<PathBuf>) -> lern_core::Result<()> {
    let pfad = log
        .or_else(lern_core::live_log::standard_pfad)
        .ok_or_else(|| {
            lern_core::Error::Rejected(
                "App-Datenordner nicht gefunden. Gib `--log <pfad>` an.".into(),
            )
        })?;
    let runden =
        lern_core::live_log::lese_runden(&pfad, letzte).map_err(|source| lern_core::Error::Io {
            path: pfad.clone(),
            source,
        })?;
    let auswertung = lern_core::live_log::auswerten(&runden);
    print!("{}", lern_core::live_log::tabelle(&auswertung));
    Ok(())
}

fn didaktik_pruefstand_ausfuehren(
    szenario: Option<&str>,
    protokolle_pfad: Option<&Path>,
    urteile_pfad: Option<&Path>,
    brett_id: Option<&str>,
    vault: &Path,
) -> lern_core::Result<(tutor_eval::lektion_pruefstand::PruefstandBericht, bool)> {
    use tutor_eval::lektion_pruefstand as lp;

    let mut szenarien = lp::physik_lektion_szenarien();
    if let Some(id) = szenario {
        szenarien.retain(|sz| sz.id == id);
        if szenarien.is_empty() {
            return Err(lern_core::Error::Rejected(format!(
                "unbekanntes Physik-Szenario {id:?}"
            )));
        }
    }
    let brett_stand = if let Some(bid) = brett_id {
        if szenarien.len() != 1 {
            return Err(lern_core::Error::Rejected(
                "--brett gilt nur zusammen mit --szenario".into(),
            ));
        }
        Some(bretter::lesen(&Vault::open(vault)?, bid)?)
    } else {
        None
    };

    let protokolle: Option<BTreeMap<String, lp::LektionProtokoll>> = protokolle_pfad
        .map(|pfad| -> lern_core::Result<_> {
            let text = std::fs::read_to_string(pfad).map_err(|source| lern_core::Error::Io {
                path: pfad.to_path_buf(),
                source,
            })?;
            let liste: Vec<lp::LektionProtokoll> = serde_json::from_str(&text)?;
            Ok(liste
                .into_iter()
                .map(|p| (p.szenario_id.clone(), p))
                .collect())
        })
        .transpose()?;

    let urteile: Option<BTreeMap<String, lp::RichterUrteil>> = urteile_pfad
        .map(|pfad| -> lern_core::Result<_> {
            let text = std::fs::read_to_string(pfad).map_err(|source| lern_core::Error::Io {
                path: pfad.to_path_buf(),
                source,
            })?;
            let map: BTreeMap<String, lp::RichterUrteil> = serde_json::from_str(&text)?;
            for u in map.values() {
                lp::pruefe_richter_urteil(u)?;
            }
            Ok(map)
        })
        .transpose()?;

    let mut ergebnisse = Vec::with_capacity(szenarien.len());
    for sz in &szenarien {
        let protokoll = match &protokolle {
            Some(map) => map.get(&sz.id).cloned().ok_or_else(|| {
                lern_core::Error::Rejected(format!(
                    "kein Protokoll für Szenario `{}` in der Protokoll-Datei",
                    sz.id
                ))
            })?,
            None => lp::spiele_lektion(sz, |bisher, _| sz.referenz[bisher.len()].clone()),
        };
        let urteil = match &urteile {
            Some(map) => Some(map.get(&sz.id).ok_or_else(|| {
                lern_core::Error::Rejected(format!(
                    "kein Richter-Urteil für Szenario `{}` in der Urteile-Datei",
                    sz.id
                ))
            })?),
            None => None,
        };
        ergebnisse.push(lp::bewerte_pruefstand(
            sz,
            &protokoll,
            brett_stand.as_ref(),
            urteil,
        ));
    }

    let ok = ergebnisse.iter().all(|e| {
        e.befunde.is_empty()
            && e.raster.as_ref().is_none_or(|r| r.ok)
            && e.gesamt.as_ref().is_none_or(|g| g.gate)
    });
    Ok((lp::aggriere_pruefstand(ergebnisse), ok))
}

fn didaktik_pruefstand_befehl(
    szenario: Option<&str>,
    protokolle_pfad: Option<&Path>,
    urteile_pfad: Option<&Path>,
    brett_id: Option<&str>,
    json: bool,
    vault: &Path,
) -> lern_core::Result<ExitCode> {
    let (bericht, ok) =
        didaktik_pruefstand_ausfuehren(szenario, protokolle_pfad, urteile_pfad, brett_id, vault)?;
    if json {
        println!("{}", serde_json::to_string_pretty(&bericht)?);
    } else {
        print!(
            "{}",
            tutor_eval::lektion_pruefstand::pruefstand_tabelle(&bericht)
        );
    }
    Ok(if ok {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dateien_drive_befehl_accepts_vault_flag_after_subcommand() {
        let cli = Cli::try_parse_from(["lern", "dateien", "drive-befehl", "--vault", "/tmp/v"])
            .expect("should parse --vault after drive-befehl");
        match cli.command {
            Command::Dateien {
                vault,
                action: DateienAction::DriveBefehl { befehl, aus },
            } => {
                assert_eq!(vault, PathBuf::from("/tmp/v"));
                assert!(befehl.is_empty(), "must not swallow --vault into befehl");
                assert!(!aus);
            }
            _ => panic!("unexpected command"),
        }
    }

    #[test]
    fn didaktik_pruefstand_runs_offline_on_all_five_physics_scenarios() {
        let cli = Cli::try_parse_from(["lern", "didaktik-pruefstand", "--json"])
            .expect("should parse didaktik-pruefstand");
        assert!(matches!(
            cli.command,
            Command::DidaktikPruefstand { json: true, .. }
        ));

        let (bericht, ok) =
            didaktik_pruefstand_ausfuehren(None, None, None, None, Path::new(".")).unwrap();
        assert!(ok, "{bericht:?}");
        assert_eq!(bericht.szenarien.len(), 5);
        assert_eq!(bericht.schnitt_raster_score, Some(1.0));
        assert!(bericht.schnitt_tempo_erste_kachel_ms.is_some());
    }

    #[test]
    fn didaktik_pruefstand_checks_real_vault_board_via_assembler_abgleich() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("test").unwrap();
        let brett = bretter::anlegen(&v, "Physik-Test", None, None, None).unwrap();

        // Empty board must fail the CLI gate (not exit 0).
        let (leer_bericht, leer_ok) = didaktik_pruefstand_ausfuehren(
            Some("lekt_harmonischer_oszillator"),
            None,
            None,
            Some(&brett.id),
            dir.path(),
        )
        .unwrap();
        assert!(!leer_ok);
        assert!(!leer_bericht.szenarien[0].raster.as_ref().unwrap().ok);
        assert!(leer_bericht.szenarien[0]
            .befunde
            .iter()
            .any(|b| b.starts_with("raster:")));

        let zeit = chrono::DateTime::parse_from_rfc3339("2026-12-27T07:00:00+01:00").unwrap();
        // Two overlapping tiles in the same cell must fail raster_uebersicht via assembler_abgleich.
        for _ in 0..2 {
            let e = serde_json::json!({
                "art": "brett_lege",
                "wer": "tutor",
                "element": {
                    "art": "kasten",
                    "id": Id::new().to_string(),
                    "x": 0,
                    "y": 0,
                    "b": 20,
                    "h": 20,
                    "text": "Skizze",
                    "raster": "1",
                    "col": 0,
                    "row": 0
                }
            });
            bretter::anhaengen(&v, &brett.id, e.as_object().unwrap().clone(), zeit).unwrap();
        }
        let (bericht, ok) = didaktik_pruefstand_ausfuehren(
            Some("lekt_harmonischer_oszillator"),
            None,
            None,
            Some(&brett.id),
            dir.path(),
        )
        .unwrap();
        assert!(!ok);
        let raster = bericht.szenarien[0].raster.as_ref().expect("raster");
        assert!(!raster.ok);
        assert!(raster.befunde.iter().any(|b| b.contains("überlappt")));
    }

    #[test]
    fn didaktik_pruefstand_validates_urteile_and_requires_every_scenario() {
        use tutor_eval::lektion_pruefstand::Kriterium;

        let dir = tempfile::tempdir().unwrap();
        let pfad = dir.path().join("urteile.json");
        let baue_urteil = |wert: u8, ohne: Option<Kriterium>| {
            let kriterien: serde_json::Map<_, _> = Kriterium::ALLE
                .iter()
                .filter(|&&k| Some(k) != ohne)
                .map(|k| {
                    let w = if k.ist_anti_muster() { 0 } else { wert };
                    (
                        k.id().to_string(),
                        serde_json::json!({"belege": [1], "begruendung": "Zug 1", "wert": w}),
                    )
                })
                .collect();
            serde_json::json!({"kriterien": kriterien, "offene_rueckfragen": []})
        };

        // Invalid score (> 1) must be rejected.
        std::fs::write(
            &pfad,
            serde_json::json!({"lekt_harmonischer_oszillator": baue_urteil(5, None)}).to_string(),
        )
        .unwrap();
        let err = didaktik_pruefstand_ausfuehren(
            Some("lekt_harmonischer_oszillator"),
            None,
            Some(&pfad),
            None,
            dir.path(),
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("erlaubt 0 oder 1"), "{err}");

        // Missing criterion must be rejected.
        std::fs::write(
            &pfad,
            serde_json::json!({
                "lekt_harmonischer_oszillator": baue_urteil(1, Some(Kriterium::K07Grenzfall))
            })
            .to_string(),
        )
        .unwrap();
        let err = didaktik_pruefstand_ausfuehren(
            Some("lekt_harmonischer_oszillator"),
            None,
            Some(&pfad),
            None,
            dir.path(),
        )
        .unwrap_err()
        .to_string();
        assert!(err.contains("k07_grenzfall"), "{err}");

        // Valid verdict for one scenario fails when running all 5 (missing scenarios rejected).
        std::fs::write(
            &pfad,
            serde_json::json!({"lekt_harmonischer_oszillator": baue_urteil(1, None)}).to_string(),
        )
        .unwrap();
        let err = didaktik_pruefstand_ausfuehren(None, None, Some(&pfad), None, dir.path())
            .unwrap_err()
            .to_string();
        assert!(err.contains("kein Richter-Urteil für Szenario"), "{err}");

        // Valid verdict for the selected scenario passes the gate.
        let (bericht, ok) = didaktik_pruefstand_ausfuehren(
            Some("lekt_harmonischer_oszillator"),
            None,
            Some(&pfad),
            None,
            dir.path(),
        )
        .unwrap();
        assert!(ok, "{bericht:?}");
        assert_eq!((bericht.gate_bestanden, bericht.gate_gesamt), (1, 1));
    }
}
