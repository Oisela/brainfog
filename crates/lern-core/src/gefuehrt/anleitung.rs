//! What a tutor outside the app (Claude.ai over the MCP bridge) needs to act like the one in it:
//! the method for talking along, the prompts of the app's sessions, and the learner's profile.
//! The texts are the very ones the app uses, vault overrides included (`ki::lade_prompt_mit`);
//! nothing is copied.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::frontmatter;
use crate::ki::{self, KiFehler};
use crate::{lehrhinweise, skills, Vault};

use super::erfahrungen::{self, Erfahrung};
use super::{zug, Result};

/// The method of the outside tutor; a vault file `prompts/tutor/tutor-begleitung.md` overrides it.
pub const BEGLEITUNG: &str = include_str!("../ki/tutor-begleitung.md");
/// The learner's profile (`docs/format/profil.md`), optional.
pub const PROFIL: &str = "profil/lernprofil.md";
/// A profile is a page, not a book; it goes into every conversation.
pub const MAX_PROFIL: usize = 32 * 1024;
/// Built-in didactics modules of Layer 1 (Haupt-Tutor-Brain), centrally updated with every app release.
pub const HAUPT_BRAIN_MODULE: &[&str] = &[
    "grundsatz",
    "lernstunde",
    "uebungsblatt",
    "probepruefung",
    "vorlesung-ablauf",
    "whiteboard",
];
const MAX_PROFIL_VORSCHAU: usize = 300;

/// The kinds of session of the app and their prompts, in the order a session uses them.
pub const MODI: &[(&str, &[(&str, &str)])] = &[
    (
        "lehren",
        &[
            ("gefuehrt-probe", zug::PROBE),
            ("gefuehrt-plan", zug::PLAN),
            ("gefuehrt-vorhersagen", zug::VORHERSAGEN),
            ("gefuehrt-erklaeren", zug::ERKLAEREN),
            ("gefuehrt-pruefen", zug::PRUEFEN),
            ("gefuehrt-knoten", zug::KNOTEN),
        ],
    ),
    (
        "ueben",
        &[
            ("gefuehrt-ueben", zug::UEBEN),
            ("gefuehrt-aufgabe", zug::AUFGABE),
            ("gefuehrt-hinweis", zug::HINWEIS),
            ("gefuehrt-loesung", zug::LOESUNG),
        ],
    ),
    (
        "begleiten",
        &[
            ("gefuehrt-begleiten", zug::BEGLEITEN),
            ("gefuehrt-hinweis", zug::HINWEIS),
            ("gefuehrt-loesung", zug::LOESUNG),
        ],
    ),
    (
        "quelle",
        &[
            ("gefuehrt-quelle", zug::QUELLE),
            ("gefuehrt-seite", zug::SEITE),
        ],
    ),
    ("kleinigkeiten", &[(ki::STANDARD_NAME, ki::STANDARD_PROMPT)]),
];

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct AnleitungTeil {
    pub name: String,
    pub titel: String,
    pub version: u32,
    pub text: String,
}

/// Compact 2-layer split shipped alongside [`Anleitung`] so external tutors see Layer 1
/// (Haupt-Brain) and Layer 2 (global vs. Cortex user memory) separately (CX3).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TutorBrainSchichten {
    pub haupt_brain_version: u32,
    pub globale_erfahrungen: Vec<Erfahrung>,
    pub cortex_erfahrungen: Vec<Erfahrung>,
    pub cortex_lernregeln: Vec<lehrhinweise::Lernregel>,
}

/// Layer 1 (App-Kern): centrally updated with every app release, never overwritten by user memory.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct HauptBrainUebersicht {
    pub begleitung_version: u32,
    pub begleitung_ueberschrieben: bool,
    pub didaktik_module: Vec<&'static str>,
    pub skills_version: u32,
    pub modus_prompts: Vec<&'static str>,
}

/// Layer 2 (Nutzer-Gedächtnis im privaten Vault): personal learning preferences, never overwritten
/// by app updates. Separated into profile, global rules, and per-Cortex rules.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct NutzerGedaechtnisUebersicht {
    pub profil_vorhanden: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub profil_vorschau: Option<String>,
    pub globale_erfahrungen: Vec<Erfahrung>,
    pub cortex_erfahrungen: BTreeMap<String, Vec<Erfahrung>>,
    pub cortex_lernregeln: BTreeMap<String, Vec<lehrhinweise::Lernregel>>,
    pub max_regeln_je_bereich: usize,
}

/// Complete 2-layer overview of the tutor brain (CX3): what comes from the centrally updated app
/// core vs. what lives in the user's private vault (global & per-Cortex).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct TutorBrainUebersicht {
    pub haupt_brain: HauptBrainUebersicht,
    pub nutzer_gedaechtnis: NutzerGedaechtnisUebersicht,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Anleitung {
    /// The method for a conversation outside the app; always first.
    pub begleitung: AnleitungTeil,
    /// `gefuehrt-basis` and, with a `modus`, the prompts of that kind of session.
    pub teile: Vec<AnleitungTeil>,
    /// Body of `profil/lernprofil.md`; `None` if the vault has none.
    pub profil: Option<String>,
    /// The same short memory every AI of the app gets (`crate::gedaechtnis`), so Claude.ai knows
    /// as much as the app.
    pub gedaechtnis: Option<String>,
    /// What worked, beside `begleitung` and never in it, so the core stays as it is.
    pub erfahrungen: Vec<Erfahrung>,
    /// Optional Cortex this guide was scoped to (CX3).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cortex: Option<String>,
    /// Explicit 2-layer separation: Haupt-Brain version vs. global & Cortex user memory (CX3).
    pub schichten: TutorBrainSchichten,
    /// How much to talk (RM1, `crate::redemenge`), the same section the app's tutor gets.
    pub redemenge: String,
    pub modi: Vec<&'static str>,
}

fn teil(vault: &Vault, name: &str, standard: &str) -> Result<AnleitungTeil> {
    let p = ki::lade_prompt_mit(vault, name, standard)?;
    Ok(AnleitungTeil {
        name: name.to_string(),
        titel: p.titel,
        version: p.version,
        text: p.text,
    })
}

fn profil_fehler(meldung: &str) -> KiFehler {
    KiFehler::Prompt {
        datei: PROFIL.into(),
        meldung: meldung.into(),
    }
}

/// The profile body, `None` without a file. A broken file is an error, as with the prompts: an
/// edit by hand must not vanish without a word.
pub fn profil(vault: &Vault) -> Result<Option<String>> {
    let pfad = vault.root().join(PROFIL);
    let text = match std::fs::read_to_string(&pfad) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => {
            return Err(KiFehler::Prompt {
                datei: PROFIL.into(),
                meldung: e.to_string(),
            }
            .into())
        }
    };
    if text.len() > MAX_PROFIL {
        return Err(profil_fehler("größer als 32 KiB.").into());
    }
    let doc = frontmatter::parse(&text).map_err(|m| profil_fehler(&m))?;
    if doc.get_str("typ") != Some("profil") {
        return Err(profil_fehler("typ muss `profil` sein.").into());
    }
    let body = doc.body.trim();
    Ok((!body.is_empty()).then(|| body.to_string()))
}

/// Everything for `modus` (one of [`MODI`]); without one only method, basis and profile.
pub fn anleitung(vault: &Vault, modus: Option<&str>) -> Result<Anleitung> {
    anleitung_fuer_cortex(vault, modus, None)
}

/// Like [`anleitung`], optionally scoped to `cortex` so `erfahrungen` and `schichten` include
/// global rules plus that Cortex's rules without leaking other Cortices (CX3).
pub fn anleitung_fuer_cortex(
    vault: &Vault,
    modus: Option<&str>,
    cortex: Option<&str>,
) -> Result<Anleitung> {
    let modus = modus.map(str::trim).filter(|m| !m.is_empty());
    let cortex = cortex
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .map(str::to_string);
    let mut teile = vec![teil(vault, "gefuehrt-basis", zug::BASIS)?];
    if let Some(m) = modus {
        let Some((_, prompts)) = MODI.iter().find(|(n, _)| *n == m) else {
            let erlaubt: Vec<&str> = MODI.iter().map(|(n, _)| *n).collect();
            return super::gesperrt(&format!(
                "modus `{m}` gibt es nicht, erlaubt: {}.",
                erlaubt.join(", ")
            ));
        };
        for (name, standard) in *prompts {
            teile.push(teil(vault, name, standard)?);
        }
    }
    let begleitung = teil(vault, "tutor-begleitung", BEGLEITUNG)?;
    let (erfahrungen_liste, globale_erfahrungen, cortex_erfahrungen) = match cortex.as_deref() {
        Some(c) => {
            let liste = erfahrungen::geltende_fuer_cortex(vault, Some(c))?;
            let mut glob = Vec::new();
            let mut bereich = Vec::new();
            for e in &liste {
                if e.cortex.is_none() {
                    glob.push(e.clone());
                } else {
                    bereich.push(e.clone());
                }
            }
            (liste, glob, bereich)
        }
        None => {
            let alle = erfahrungen::geltende(vault)?;
            let glob = alle
                .iter()
                .filter(|e| e.cortex.is_none())
                .cloned()
                .collect();
            (alle, glob, Vec::new())
        }
    };
    let cortex_lernregeln = match cortex.as_deref() {
        Some(c) => lehrhinweise::regeln_laden(vault, c).unwrap_or_default(),
        None => Vec::new(),
    };
    let schichten = TutorBrainSchichten {
        haupt_brain_version: begleitung.version,
        globale_erfahrungen,
        cortex_erfahrungen,
        cortex_lernregeln,
    };
    Ok(Anleitung {
        begleitung,
        teile,
        profil: profil(vault)?,
        gedaechtnis: crate::gedaechtnis::block(vault, chrono::Local::now().date_naive()),
        erfahrungen: erfahrungen_liste,
        cortex,
        schichten,
        // No die here: two reads of the guide must agree (the bridge compares them); the joke
        // while waiting belongs to the app's own turns.
        redemenge: crate::redemenge::lies(vault)
            .abschnitt(false)
            .trim()
            .to_string(),
        modi: MODI.iter().map(|(n, _)| *n).collect(),
    })
}

/// 2-layer overview of the tutor brain (CX3): what comes from the centrally updated app core
/// (`haupt_brain`) vs. what lives in the user's private vault (`nutzer_gedaechtnis`, global and
/// per-Cortex). With `cortex` set, Cortex-scoped maps are filtered to that Cortex.
pub fn tutor_brain_uebersicht(vault: &Vault, cortex: Option<&str>) -> Result<TutorBrainUebersicht> {
    let ziel = cortex.map(str::trim).filter(|c| !c.is_empty());
    let begleitung = teil(vault, "tutor-begleitung", BEGLEITUNG)?;
    let begleitung_ueberschrieben = vault
        .path("prompts")
        .join("tutor")
        .join("tutor-begleitung.md")
        .is_file();
    let haupt_brain = HauptBrainUebersicht {
        begleitung_version: begleitung.version,
        begleitung_ueberschrieben,
        didaktik_module: HAUPT_BRAIN_MODULE.to_vec(),
        skills_version: skills::version_von(&skills::waehle(skills::FREI)),
        modus_prompts: MODI.iter().map(|(n, _)| *n).collect(),
    };

    let profil_text = profil(vault)?;
    let profil_vorschau = profil_text.as_deref().map(|p| {
        let mut s: String = p.chars().take(MAX_PROFIL_VORSCHAU).collect();
        if p.chars().count() > MAX_PROFIL_VORSCHAU {
            s.push('…');
        }
        s
    });

    let mut globale_erfahrungen = Vec::new();
    let mut cortex_erfahrungen: BTreeMap<String, Vec<Erfahrung>> = BTreeMap::new();
    for e in erfahrungen::geltende(vault)? {
        match e.cortex.clone() {
            None => globale_erfahrungen.push(e),
            Some(c) => {
                if ziel.is_none_or(|z| z == c) {
                    cortex_erfahrungen.entry(c).or_default().push(e);
                }
            }
        }
    }

    let mut cortex_lernregeln: BTreeMap<String, Vec<lehrhinweise::Lernregel>> = BTreeMap::new();
    let alle_cx1 = match ziel {
        Some(c) => lehrhinweise::regeln_laden(vault, c).unwrap_or_default(),
        None => lehrhinweise::regeln_alle(vault).unwrap_or_default(),
    };
    for r in alle_cx1 {
        cortex_lernregeln
            .entry(r.cortex.clone())
            .or_default()
            .push(r);
    }

    Ok(TutorBrainUebersicht {
        haupt_brain,
        nutzer_gedaechtnis: NutzerGedaechtnisUebersicht {
            profil_vorhanden: profil_text.is_some(),
            profil_vorschau,
            globale_erfahrungen,
            cortex_erfahrungen,
            cortex_lernregeln,
            max_regeln_je_bereich: erfahrungen::MAX_REGELN,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> (tempfile::TempDir, Vault) {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        (d, v)
    }

    #[test]
    fn every_mode_loads_the_texts_of_the_app() {
        let (_d, v) = vault();
        for (m, prompts) in MODI {
            let a = anleitung(&v, Some(m)).unwrap();
            assert_eq!(a.teile.len(), prompts.len() + 1, "{m}");
            assert_eq!(a.teile[0].name, "gefuehrt-basis");
            assert!(a.begleitung.text.contains("LaTeX"));
        }
        let a = anleitung(&v, None).unwrap();
        assert_eq!((a.teile.len(), a.profil), (1, None));
        assert!(anleitung(&v, Some("raten")).is_err());
    }

    #[test]
    fn the_built_in_method_knows_the_frame_of_ui_g_1() {
        let (_d, v) = vault();
        let b = anleitung(&v, None).unwrap().begleitung;
        // A changed prompt carries a new version (docs/FORMAT.md, prompt).
        assert_eq!(b.version, 7);
        for ort in [
            "öffnet auf Home",
            "Cortex",
            "Dateien",
            "Bau",
            "Strg+1 Home",
            "Strg+2 Tutor",
            "Strg+3 Gehirn",
            "Strg+4 Cortex",
            "Strg+5 Dateien",
        ] {
            assert!(b.text.contains(ort), "{ort}");
        }
        assert!(!b.text.contains("Ansichten: Heute"));
        assert!(!b.text.contains("Strg+7"));
    }

    #[test]
    fn the_profile_comes_along_and_a_vault_prompt_wins() {
        let (_d, v) = vault();
        std::fs::create_dir_all(v.root().join("profil")).unwrap();
        std::fs::write(
            v.root().join(PROFIL),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: profil\nschema: 1\ntitel: Lernprofil\n---\nKurz bestätigen.\n",
        )
        .unwrap();
        let tutor = v.path("prompts").join("tutor");
        std::fs::create_dir_all(&tutor).unwrap();
        std::fs::write(
            tutor.join("tutor-begleitung.md"),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1B\ntyp: prompt\nschema: 1\ntitel: Eigen\nversion: 7\n---\nEigener Text.\n",
        )
        .unwrap();
        let a = anleitung(&v, None).unwrap();
        assert_eq!(a.profil.as_deref(), Some("Kurz bestätigen."));
        assert_eq!(
            (a.begleitung.version, a.begleitung.text.as_str()),
            (7, "Eigener Text.")
        );

        std::fs::write(v.root().join(PROFIL), "kein Frontmatter").unwrap();
        assert!(anleitung(&v, None).is_err());
    }

    #[test]
    fn the_short_memory_of_the_app_comes_along() {
        let (_d, v) = vault();
        assert_eq!(anleitung(&v, None).unwrap().gedaechtnis, None);
        let f =
            crate::objekte::create(&v, crate::objekte::Typ::Fach, "Theoretische Physik 3", None)
                .unwrap();
        let text = std::fs::read_to_string(&f.path).unwrap();
        std::fs::write(&f.path, text.replacen("---\n", "---\nkurz: T3\n", 1)).unwrap();
        let g = anleitung(&v, None).unwrap().gedaechtnis.unwrap();
        assert!(g.contains("T3 = Theoretische Physik 3"), "{g}");
    }

    #[test]
    fn tutor_brain_overview_separates_core_from_global_and_cortex_memory() {
        let (_d, v) = vault();
        v.set_device("pc").unwrap();
        let jetzt = chrono::DateTime::parse_from_rfc3339("2026-12-09T12:00:00+01:00").unwrap();
        std::fs::create_dir_all(v.root().join("profil")).unwrap();
        std::fs::write(
            v.root().join(PROFIL),
            "---\nid: 01JC8Z5Q6V3T9X0M2K4N7R8S1A\ntyp: profil\nschema: 1\ntitel: Lernprofil\n---\nErst Intuition, dann Formel.\n",
        )
        .unwrap();

        let g = erfahrungen::anlegen(
            &v,
            crate::Id::new(),
            "Kurz und ruhig bleiben.",
            "Nutzer: besser",
            None,
            jetzt,
        )
        .unwrap();
        let opt = erfahrungen::anlegen_fuer_cortex(
            &v,
            crate::Id::new(),
            "Erst ein Strahlendiagramm zeigen.",
            "Nutzer: besser",
            None,
            Some("Optik"),
            jetzt,
        )
        .unwrap();
        erfahrungen::anlegen_fuer_cortex(
            &v,
            crate::Id::new(),
            "Kleine 2x2-Beispiele wählen.",
            "Nutzer: besser",
            None,
            Some("Lineare Algebra"),
            jetzt,
        )
        .unwrap();
        let cx1 = lehrhinweise::regel_speichern(
            &v,
            "Optik",
            "Symbole immer vor der Gleichung klären.",
            Some("chat"),
            jetzt,
        )
        .unwrap();

        // Full overview lists Layer 1 (app core) separately from Layer 2 (vault).
        let alle = tutor_brain_uebersicht(&v, None).unwrap();
        assert!(!alle.haupt_brain.begleitung_ueberschrieben);
        assert!(alle.haupt_brain.didaktik_module.contains(&"grundsatz"));
        assert!(alle.nutzer_gedaechtnis.profil_vorhanden);
        assert_eq!(
            alle.nutzer_gedaechtnis.profil_vorschau.as_deref(),
            Some("Erst Intuition, dann Formel.")
        );
        assert_eq!(alle.nutzer_gedaechtnis.globale_erfahrungen, vec![g.clone()]);
        assert_eq!(alle.nutzer_gedaechtnis.cortex_erfahrungen.len(), 2);
        assert_eq!(
            alle.nutzer_gedaechtnis.cortex_lernregeln.get("Optik"),
            Some(&vec![cx1.clone()])
        );

        // Filtered overview only includes the requested Cortex.
        let nur_optik = tutor_brain_uebersicht(&v, Some("Optik")).unwrap();
        assert_eq!(nur_optik.nutzer_gedaechtnis.cortex_erfahrungen.len(), 1);
        assert_eq!(
            nur_optik.nutzer_gedaechtnis.cortex_erfahrungen.get("Optik"),
            Some(&vec![opt.clone()])
        );
        assert!(!nur_optik
            .nutzer_gedaechtnis
            .cortex_erfahrungen
            .contains_key("Lineare Algebra"));

        // `anleitung_fuer_cortex` keeps global + Cortex rules separated in `schichten`.
        let a = anleitung_fuer_cortex(&v, None, Some("Optik")).unwrap();
        assert_eq!(a.cortex.as_deref(), Some("Optik"));
        assert_eq!(a.erfahrungen, vec![g.clone(), opt.clone()]);
        assert_eq!(a.schichten.globale_erfahrungen, vec![g]);
        assert_eq!(a.schichten.cortex_erfahrungen, vec![opt]);
        assert_eq!(a.schichten.cortex_lernregeln, vec![cx1]);
    }
}
