//! Core of the Lernplattform. Everything that touches the vault goes through here,
//! so the rules in `docs/FORMAT.md` exist exactly once.

pub mod abdeckung;
pub mod ablage;
pub mod ablauf;
pub mod absturz;
pub mod altpruefung;
pub mod altpruefung_import;
pub mod angaben;
pub mod anlegen;
pub mod anschauen;
pub mod app_hilfe;
pub mod applets;
pub mod applog;
pub mod archiv;
pub mod assembler_abgleich;
pub mod atomic;
pub mod aufgaben_cache;
pub mod ausblick;
pub mod aussen;
pub mod backup;
pub mod baustand;
pub mod bearbeiten;
pub mod blatt;
pub mod blick;
pub mod bretter;
pub mod bruecke;
pub mod buehne;
pub mod checkin;
pub mod cortex;
pub mod datei_cache;
pub mod datei_edit;
pub mod dateien;
pub mod decision_router;
pub mod dialog;
pub mod didaktik_feedback;
pub mod didaktik_policy;
pub mod einblick;
pub mod eingang;
pub mod einordnen;
pub mod einstufung;
pub mod erklaer;
pub mod error;
pub mod fachformat;
pub mod fachwoerter;
pub mod feedback;
pub mod feedback_thread;
pub mod fehlertypen;
pub mod felder;
pub mod formel;
pub mod fortschritt;
pub mod frage;
pub mod frontmatter;
pub mod fsrs;
pub mod gedaechtnis;
pub mod gefuehrt;
pub mod gehirn;
pub mod haenger;
pub mod handschrift;
pub mod heute;
pub mod id;
pub mod ideen;
pub mod index;
pub mod json_auszug;
pub mod kalender;
pub mod kapitel_graph;
pub mod karten;
pub mod ki;
pub mod kiprobe;
pub mod korrektur;
pub mod latex;
pub mod learnharness;
pub mod lehrhinweise;
pub mod lektion;
pub mod lernen;
pub mod lernzeit;
pub mod lernzentrale;
pub mod lesen;
pub mod leseplan;
pub mod lesespur;
pub mod limit;
pub mod live_log;
pub mod loesungsblatt;
pub mod log;
pub mod mini_test_vault;
pub mod minitest;
pub mod modellmeldung;
pub mod muendlich_auswertung;
pub mod nachrichten;
pub mod nachuebung;
pub mod neuigkeiten;
pub mod notiz;
pub mod notiz_vorschlaege;
pub mod notizen;
pub mod objekte;
pub mod ordner;
pub mod pause;
pub mod pausenerfolg;
pub mod pdf;
pub mod pdf_anmerkungen;
pub mod pdf_notizen;
pub mod pdftext;
pub mod plan;
pub mod podcast;
pub mod pre_retrieval;
pub mod probepruefung;
pub mod profil;
pub mod pruefen;
pub mod pruefung_muendlich;
pub mod quellenrang;
pub mod quelltext;
pub mod recherche;
pub mod redemenge;
pub mod rss;
pub mod rubrik;
pub mod schreiben;
pub mod schrittpruefung;
pub mod sitzung_steckbrief;
pub mod skills;
pub mod skript_cache;
pub mod slug;
pub mod sortieren;
mod stand;
#[cfg(test)]
mod startmessung;
pub mod startpaket;
pub mod startpruefung;
pub mod startsymbol;
pub mod steuerung;
pub mod stufen;
pub mod stunde;
pub mod sync;
pub mod sync_v2;
pub mod tafeln;
pub mod testvault;
pub mod themenbloecke;
pub mod tiefe;
pub mod todo;
pub mod tutor_eval;
pub mod tutorsicht;
pub mod uebersicht;
pub mod uebungsstand;
pub mod umzug;
pub mod vault;
pub mod vault_stand;
pub mod verbindungen;
pub mod verwaist;
pub mod vorlesung;
pub mod vorwissen_check;
pub mod watch;
pub mod web_clip;
pub mod web_kachel;
pub mod web_suche;
pub mod wobinich;
pub mod zeitplan;
pub mod zuruecksetzen;

pub use error::{Error, Result};
pub use id::Id;
pub use vault::{Vault, SCHEMA_VERSION};

/// Checks of the generated TypeScript. The files themselves are written by the `export_bindings_*`
/// tests that ts-rs derives for every `#[ts(export)]` type (see `scripts/typen.sh`).
#[cfg(all(test, feature = "ts"))]
mod ts_tests {
    use ts_rs::{Config, TS};

    use crate::fortschritt::Stufe;
    use crate::sync::{PullOutcome, Status};
    use crate::uebersicht::{FachZeile, Wirkung};
    use crate::Id;

    #[test]
    fn lesson_list_has_optional_rolle_and_herkunft() {
        let cfg = Config::from_env();
        let decl = crate::lernen::LektionKurz::decl(&cfg);
        assert!(decl.contains("rolle: string | null"), "{decl}");
        assert!(decl.contains("herkunft: string | null"), "{decl}");
        assert!(decl.contains("dauer_min: number | null"), "{decl}");
    }

    #[test]
    fn applet_list_has_optional_version_and_reason() {
        let decl = crate::applets::AppletZeile::decl(&Config::from_env());
        assert!(decl.contains("version: number | null"), "{decl}");
        assert!(decl.contains("kaputt: string | null"), "{decl}");
        assert!(decl.contains("themen: Array<AppletThema>"), "{decl}");
    }

    #[test]
    fn id_is_exported_as_string() {
        let cfg = Config::from_env();
        assert_eq!(Id::decl(&cfg), "type Id = string;");
    }

    #[test]
    fn pull_outcome_uses_the_serde_tags() {
        let cfg = Config::from_env();
        let decl = PullOutcome::decl(&cfg);
        assert!(decl.contains(r#""art": "up_to_date""#), "{decl}");
        assert!(
            decl.contains(r#""art": "conflicts", "konflikte""#),
            "{decl}"
        );
    }

    #[test]
    fn overview_dates_are_strings_and_days_numbers() {
        let cfg = Config::from_env();
        let fach = FachZeile::decl(&cfg);
        assert!(fach.contains("datum: string | null"), "{fach}");
        assert!(fach.contains("tage_bis: number | null"), "{fach}");
        assert!(!fach.contains("bigint"), "{fach}");
        let wirkung = Wirkung::decl(&cfg);
        assert!(wirkung.contains("t: string"), "{wirkung}");
        assert!(Stufe::decl(&cfg).contains(r#""A?""#));
    }

    #[test]
    fn counts_are_numbers_not_bigint() {
        let decl = Status::decl(&Config::from_env());
        assert!(decl.contains("ahead: number | null"), "{decl}");
        assert!(!decl.contains("bigint"), "{decl}");
    }
}
