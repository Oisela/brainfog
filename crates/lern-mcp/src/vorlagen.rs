//! The examples of the build guide. They live in the repo (`docs/beispiel/vault`) and are built
//! into the server, so every AI gets them without access to the repo; the tests below send each
//! one through the real checks, so an example can never teach something the bridge refuses.

use serde_json::{json, Value};

use crate::bauen::Art;

const ORDNER: &str = "docs/beispiel/vault";

const FACH: &str = include_str!(
    "../../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/fach.md"
);
const THEMA: &str = include_str!("../../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/themen/01M61H2CKRFX9D24ABQ3HJ2CND-federpendel.md");
const LERNPFAD: &str = include_str!("../../../docs/beispiel/vault/faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik/lektionen/01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md");
const SVG: &str = include_str!("../../../docs/beispiel/vault/anhang/federpendel-skizze.svg");
const META: &str = include_str!("../../../docs/beispiel/vault/applets/test-feder/meta.json");
const GEBIET: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/gebiet.md");
const AUFGABE: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/aufgabe.md");
const PRUEFUNG: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/pruefung.md");
const KI_PROBE: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/ki-probe.md");
const KARTE: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/karte-mc.md");
const NOTIZ: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/notiz.md");
const KNOTEN: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/knoten.md");
const APPLET: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/applet.js");
const LESEPLAN: &str = include_str!("../../../docs/beispiel/vault/.vorlagen/leseplan.md");

fn datei(pfad: &str, inhalt: &str) -> Value {
    json!({ "quelle": format!("{ORDNER}/{pfad}"), "inhalt": inhalt })
}

/// The example of one kind, as text from the repo.
pub fn beispiel(art: Art) -> Value {
    let fach = "faecher/01M61H2CE45YKR6N0PCTWSMM3C-testfach-mechanik";
    match art {
        Art::Fach => json!({
            "gebiet_ohne_pruefung": datei(".vorlagen/gebiet.md", GEBIET),
            "fach": datei(&format!("{fach}/fach.md"), FACH),
        }),
        Art::Thema => datei(
            &format!("{fach}/themen/01M61H2CKRFX9D24ABQ3HJ2CND-federpendel.md"),
            THEMA,
        ),
        Art::Lernpfad => datei(
            &format!("{fach}/lektionen/01M61H2CRWABBTQCJQ6750P1X2-federpendel-beispiel.md"),
            LERNPFAD,
        ),
        Art::Aufgabe => datei(".vorlagen/aufgabe.md", AUFGABE),
        Art::Pruefung => datei(".vorlagen/pruefung.md", PRUEFUNG),
        Art::KiProbe => datei(".vorlagen/ki-probe.md", KI_PROBE),
        Art::Karte => datei(".vorlagen/karte-mc.md", KARTE),
        Art::Notiz => datei(".vorlagen/notiz.md", NOTIZ),
        Art::Knoten => datei(".vorlagen/knoten.md", KNOTEN),
        Art::Bild => datei("anhang/federpendel-skizze.svg", SVG),
        Art::Leseplan => datei(".vorlagen/leseplan.md", LESEPLAN),
        Art::Applet => json!({
            "meta_json": datei("applets/test-feder/meta.json", META),
            "applet_js": datei(".vorlagen/applet.js", APPLET),
        }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schreiben::{Wunsch, Ziel};
    use crate::testhilfe::{beispiel as vault, json};

    fn trocken() -> Wunsch {
        Wunsch {
            trocken: true,
            ..Wunsch::default()
        }
    }

    /// The text without its `id`, as a new object.
    fn ohne_id(text: &str) -> String {
        text.lines()
            .filter(|z| !z.starts_with("id: "))
            .map(|z| format!("{z}\n"))
            .collect()
    }

    #[test]
    fn every_example_passes_the_real_checks() {
        let (_d, w) = vault();
        let faelle = [
            (Art::Fach, GEBIET.to_string(), Ziel::Vault),
            (Art::Thema, ohne_id(THEMA), Ziel::Vault),
            (
                Art::Lernpfad,
                ohne_id(LERNPFAD).replace("ki: geprueft", "ki: ungeprueft"),
                Ziel::Vault,
            ),
            (Art::Aufgabe, AUFGABE.to_string(), Ziel::Vault),
            (Art::Pruefung, PRUEFUNG.to_string(), Ziel::Vault),
            (Art::KiProbe, KI_PROBE.to_string(), Ziel::Vault),
            (Art::Karte, KARTE.to_string(), Ziel::Vault),
            (Art::Notiz, NOTIZ.to_string(), Ziel::Vault),
            (Art::Knoten, KNOTEN.to_string(), Ziel::Eingang),
            (Art::Leseplan, LESEPLAN.to_string(), Ziel::Vault),
        ];
        for (art, text, ziel) in faelle {
            let v = w
                .text_schreiben(art, ziel, &text, &trocken())
                .unwrap_or_else(|e| panic!("{art:?}: {e}"));
            let v = json(&v);
            assert_eq!(v["bereit"], true, "{art:?}: {v}");
            // The topic of the example vault has no method, so `lern pruefe` warns about
            // its cards as well.
            let warnungen: Vec<_> = v["befunde"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|b| !b["text"].as_str().unwrap().contains("nie fällig"))
                .collect();
            assert!(warnungen.is_empty(), "{art:?}: {v}");
        }
        let mut meta: Value = serde_json::from_str(META).unwrap();
        meta["version"] = json!(2);
        let v = w
            .applet_schreiben(Ziel::Eingang, "test-feder", &meta, APPLET, &trocken())
            .unwrap();
        assert_eq!(json(&v)["bereit"], true, "{v}");
        let v = w
            .bild_schreiben("anhang/neu.svg", Some(SVG), None, &trocken())
            .unwrap();
        assert_eq!(json(&v)["bereit"], true, "{v}");
    }

    #[test]
    fn every_kind_has_an_example() {
        for art in Art::ALLE {
            assert!(!beispiel(art).is_null(), "{art:?}");
        }
    }
}
