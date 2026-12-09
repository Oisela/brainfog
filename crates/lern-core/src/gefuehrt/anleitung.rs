//! What a tutor outside the app (Claude.ai over the MCP bridge) needs to act like the one in it:
//! the method for talking along, the prompts of the app's sessions, and the learner's profile.
//! The texts are the very ones the app uses, vault overrides included (`ki::lade_prompt_mit`);
//! nothing is copied.

use serde::Serialize;

use crate::frontmatter;
use crate::ki::{self, KiFehler};
use crate::Vault;

use super::{zug, Result};

/// The method of the outside tutor; a vault file `prompts/tutor/tutor-begleitung.md` overrides it.
pub const BEGLEITUNG: &str = include_str!("../ki/tutor-begleitung.md");
/// The learner's profile (`docs/format/profil.md`), optional.
pub const PROFIL: &str = "profil/lernprofil.md";
/// A profile is a page, not a book; it goes into every conversation.
pub const MAX_PROFIL: usize = 32 * 1024;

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
    pub erfahrungen: Vec<super::erfahrungen::Erfahrung>,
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
    let modus = modus.map(str::trim).filter(|m| !m.is_empty());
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
    Ok(Anleitung {
        begleitung: teil(vault, "tutor-begleitung", BEGLEITUNG)?,
        teile,
        profil: profil(vault)?,
        gedaechtnis: crate::gedaechtnis::block(vault, chrono::Local::now().date_naive()),
        erfahrungen: super::erfahrungen::geltende(vault)?,
        // No die here: two reads of the guide must agree (the bridge compares them); the joke
        // while waiting belongs to the app's own turns.
        redemenge: crate::redemenge::lies(vault)
            .abschnitt(false)
            .trim()
            .to_string(),
        modi: MODI.iter().map(|(n, _)| *n).collect(),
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
}
