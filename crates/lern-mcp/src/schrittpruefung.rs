//! Mandatory deterministic step check for tutor/MCP write paths (#2120, FL1A).
//!
//! Wraps `lern_core::schrittpruefung::pruefe_kette_stufe2` (Level 1 algebra/numerics/sign/units +
//! Level 2 SymPy helper with graceful fallback) into a structured [`PruefSiegel`] that never
//! misclassifies plain prose as a math error.

pub use lern_core::loesungsblatt::PruefSiegel;
use lern_core::schrittpruefung::{pruefe_kette_stufe2, Fehlerklasse, MatheKontext, PruefUrteil};

/// Mandatory deterministic check for one calculation line or a chain of transformations (`von` → `nach`).
///
/// Runs Level 1 (pure Rust algebra/numerics/sign/dimensions) first and falls back to Level 2
/// (SymPy helper with graceful fallback) only on `Unentscheidbar`. Plain prose returns
/// [`PruefSiegel::Ungeprueft`] without error.
pub fn pruefe_rechenschritt_pflicht(
    schritte: &[&str],
    kontext: Option<&MatheKontext>,
) -> PruefSiegel {
    let extrahiert = extrahiere_schritte(schritte);
    if extrahiert.is_empty() {
        return PruefSiegel::Ungeprueft {
            grund: "Kein prüfbarer Rechenschritt erkannt.".into(),
        };
    }

    if extrahiert.len() == 1 {
        let einzel = &extrahiert[0];
        if !einzel.contains('=') && !einzel.contains('≈') {
            return PruefSiegel::Ungeprueft {
                grund: "Einzelner Ausdruck ohne Gleichung oder Vorgängerschritt.".into(),
            };
        }
    }

    let refs: Vec<&str> = extrahiert.iter().map(String::as_str).collect();
    match pruefe_kette_stufe2(&refs, kontext) {
        PruefUrteil::Korrekt => {
            if refs.len() >= 2 || ist_eigenstaendig_pruefbar(refs[0]) {
                PruefSiegel::GeprueftRichtig
            } else {
                PruefSiegel::Ungeprueft {
                    grund: "Einzelne symbolische Gleichung ohne Vorgängerschritt.".into(),
                }
            }
        }
        PruefUrteil::Fehler(befund) => {
            if befund.fehlerklasse == Fehlerklasse::Syntax
                && !(schritte.len() == 1 && refs[0].starts_with('='))
            {
                return PruefSiegel::Ungeprueft {
                    grund: "Text enthält keine vollständig prüfbare Formel.".into(),
                };
            }
            if refs.len() == 1
                && !matches!(
                    befund.fehlerklasse,
                    Fehlerklasse::Einheit | Fehlerklasse::Syntax
                )
                && lern_core::schrittpruefung::ist_gerundete_gleichung(refs[0], kontext)
            {
                return PruefSiegel::Ungeprueft {
                    grund: "Gerundetes Ergebnis; nicht als Fehler gewertet.".into(),
                };
            }
            PruefSiegel::GeprueftFalsch {
                grund: befund.hinweis,
            }
        }
        PruefUrteil::Unentscheidbar { grund, .. } => PruefSiegel::Ungeprueft { grund },
    }
}

/// Extracts candidate math steps from raw inputs, splitting on newlines and transformation arrows,
/// unwrapping standalone `$...$` / `$$...$$` segments, and skipping plain prose (including prose
/// sentences with embedded inline `$...$` formulas).
fn extrahiere_schritte(roh: &[&str]) -> Vec<String> {
    let mut out = Vec::new();
    for eintrag in roh {
        let basis = entpacke_einzel_dollar_formel(eintrag).unwrap_or(eintrag);
        for teil in teile_umformungen(basis) {
            let getrimmt = teil.trim();
            if getrimmt.is_empty() {
                continue;
            }
            let kandidat = if getrimmt.contains('$') {
                // Only unwrap segments that are a standalone `$...$` / `$$...$$` formula;
                // prose with embedded inline formulas stays `Ungeprueft`.
                let Some(formel) = entpacke_einzel_dollar_formel(getrimmt) else {
                    continue;
                };
                formel
            } else {
                getrimmt
            };
            if ist_prosa(kandidat) {
                continue;
            }
            if hat_mathe_zeichen(kandidat) {
                out.push(kandidat.to_string());
            }
        }
    }
    out
}

/// Splits a string on line breaks and common derivation arrows (`→`, `->`, `=>`, `⇔`, `<=>`,
/// `\Rightarrow`, `\implies`, `\Leftrightarrow`, `\iff`).
fn teile_umformungen(text: &str) -> Vec<String> {
    let mut norm = text.replace("\r\n", "\n");
    for pfeil in [
        "\\Leftrightarrow",
        "\\Rightarrow",
        "\\implies",
        "\\iff",
        "<=>",
        "=>",
        "->",
        "⇔",
        "→",
    ] {
        norm = norm.replace(pfeil, "\n");
    }
    norm.lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .collect()
}

/// Unwraps a segment if and only if it is a single standalone `$...$` or `$$...$$` block
/// (ignoring optional trailing sentence punctuation). Returns `None` for prose with inline math.
pub(crate) fn entpacke_einzel_dollar_formel(text: &str) -> Option<&str> {
    let getrimmt = text.trim().trim_end_matches(['.', ',', ';']).trim();
    let inhalt = if let Some(rest) = getrimmt.strip_prefix("$$") {
        rest.strip_suffix("$$")?
    } else {
        getrimmt.strip_prefix('$')?.strip_suffix('$')?
    };
    if inhalt.contains('$') {
        return None;
    }
    let sauber = inhalt.trim();
    (!sauber.is_empty()).then_some(sauber)
}

fn hat_mathe_zeichen(s: &str) -> bool {
    s.contains('=')
        || s.contains('≈')
        || s.contains('+')
        || s.contains('-')
        || s.contains('*')
        || s.contains('/')
        || s.contains('^')
        || s.contains('·')
        || s.contains('×')
        || s.contains('÷')
        || s.contains("\\frac")
        || s.contains("\\sqrt")
}

/// Heuristic prose filter so natural-language sentences become `Ungeprueft` instead of `Syntax`.
fn ist_prosa(s: &str) -> bool {
    if s.contains('?') || s.contains('!') {
        return true;
    }
    let mut prosa_woerter = 0usize;
    for tok in s.split_whitespace() {
        let sauber = tok.trim_matches(|c: char| matches!(c, ',' | '.' | ':' | ';' | '(' | ')'));
        if sauber.len() >= 3
            && sauber.chars().all(|c| c.is_alphabetic())
            && !ist_mathe_oder_einheit(sauber)
        {
            prosa_woerter += 1;
            if prosa_woerter >= 2 {
                return true;
            }
        }
    }
    false
}

fn ist_mathe_oder_einheit(wort: &str) -> bool {
    matches!(
        wort.to_ascii_lowercase().as_str(),
        "sin"
            | "cos"
            | "tan"
            | "exp"
            | "log"
            | "sqrt"
            | "abs"
            | "diff"
            | "integrate"
            | "limit"
            | "series"
            | "mol"
            | "rad"
            | "bar"
            | "atm"
            | "ohm"
            | "min"
            | "max"
            | "alpha"
            | "beta"
            | "gamma"
            | "delta"
            | "epsilon"
            | "varepsilon"
            | "zeta"
            | "eta"
            | "theta"
            | "iota"
            | "kappa"
            | "lambda"
            | "rho"
            | "sigma"
            | "tau"
            | "phi"
            | "varphi"
            | "chi"
            | "psi"
            | "omega"
            | "hbar"
    )
}

/// True if a single equation can be verified numerically on its own (pure numbers/constants/functions
/// or Level-2 calculus), without free algebraic variables or unit symbols.
fn ist_eigenstaendig_pruefbar(s: &str) -> bool {
    if s.contains('≈')
        || s.contains("diff(")
        || s.contains("integrate(")
        || s.contains("limit(")
        || s.contains("series(")
    {
        return true;
    }
    let hat_ziffer = s.chars().any(|c| c.is_ascii_digit());
    if !hat_ziffer {
        return false;
    }
    // Reject any free variable or unit symbol: Level 1 skips numerical evaluation when free
    // identifiers remain in a single equation.
    let mut i = 0;
    let chars: Vec<char> = s.chars().collect();
    while i < chars.len() {
        if chars[i] == '\\' {
            i += 1;
            let start = i;
            while i < chars.len() && chars[i].is_ascii_alphabetic() {
                i += 1;
            }
            let cmd: String = chars[start..i].iter().collect();
            if !cmd.is_empty() && !ist_erlaubter_latex_befehl(&cmd) {
                return false;
            }
            continue;
        }
        if chars[i].is_alphabetic() {
            let start = i;
            while i < chars.len() && chars[i].is_alphabetic() {
                i += 1;
            }
            let ident: String = chars[start..i].iter().collect();
            if !ist_bekannte_konstante_oder_funktion(&ident) {
                return false;
            }
        } else {
            i += 1;
        }
    }
    true
}

fn ist_bekannte_konstante_oder_funktion(ident: &str) -> bool {
    matches!(
        ident,
        "pi" | "π" | "e" | "sin" | "cos" | "tan" | "exp" | "ln" | "log" | "sqrt" | "abs"
    )
}

fn ist_erlaubter_latex_befehl(cmd: &str) -> bool {
    ist_bekannte_konstante_oder_funktion(cmd)
        || matches!(
            cmd,
            "frac"
                | "dfrac"
                | "tfrac"
                | "cdot"
                | "times"
                | "div"
                | "left"
                | "right"
                | "approx"
                | "quad"
                | "qquad"
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn korrekte_umformung_ergibt_geprueft_richtig() {
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["F = m * a", "a = F / m"], None),
            PruefSiegel::GeprueftRichtig
        );
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["2*x + 4 = 10", "x = 3"], None),
            PruefSiegel::GeprueftRichtig
        );
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["$2x + 4 = 10$ -> $x = 3$"], None),
            PruefSiegel::GeprueftRichtig
        );
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["2 + 3 = 5"], None),
            PruefSiegel::GeprueftRichtig
        );
    }

    #[test]
    fn rechen_und_vorzeichenfehler_ergibt_geprueft_falsch() {
        let s1 = pruefe_rechenschritt_pflicht(&["2*x = 6", "x = 12"], None);
        assert!(matches!(s1, PruefSiegel::GeprueftFalsch { .. }), "{s1:?}");

        let s2 = pruefe_rechenschritt_pflicht(&["y = x + 3", "y = -x - 3"], None);
        assert!(
            matches!(s2, PruefSiegel::GeprueftFalsch { ref grund } if grund.contains("Vorzeichen")),
            "{s2:?}"
        );

        let s3 = pruefe_rechenschritt_pflicht(&["2 + 3 = 6"], None);
        assert!(matches!(s3, PruefSiegel::GeprueftFalsch { .. }), "{s3:?}");
    }

    #[test]
    fn prosa_ergibt_ungeprueft_ohne_fehler() {
        for text in [
            "Wir setzen die gegebenen Werte ein.",
            "Hier fehlt noch der letzte Schritt!",
            "",
            "x",
            "Gegeben ist die Masse m.",
        ] {
            let s = pruefe_rechenschritt_pflicht(&[text], None);
            assert!(matches!(s, PruefSiegel::Ungeprueft { .. }), "{text}: {s:?}");
        }
    }

    #[test]
    fn pruef_siegel_serde_default_ist_ungeprueft() {
        #[derive(serde::Deserialize)]
        struct Huelle {
            #[serde(default)]
            pruef_siegel: PruefSiegel,
        }
        let h: Huelle = serde_json::from_str("{}").unwrap();
        assert!(matches!(h.pruef_siegel, PruefSiegel::Ungeprueft { .. }));
    }

    fn offene_uebung() -> (tempfile::TempDir, crate::Werkzeuge, String) {
        use lern_core::bretter::{plan, uebung};
        use serde_json::json;

        let (dir, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::write(drive.path().join("Blatt 1.pdf"), "%PDF").unwrap();
        let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
            .unwrap()
            .id;
        lern_core::dateien::einlesen(w.vault(), vid).unwrap();
        let blatt = lern_core::dateien::dateien(w.vault(), vid).unwrap()[0]
            .kennung
            .to_string();
        let wunsch: uebung::UebungWunsch = serde_json::from_value(
            json!({"blatt": blatt, "theorie_zuerst": false, "selbst": true}),
        )
        .unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let p =
            plan::plan_aus("Titel: Blatt 1\n1. Aufgabe 1: Mechanik\n   - a) Berechne a").unwrap();
        let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
            .unwrap()
            .kopf
            .id;
        uebung::weiter(w.vault(), &brett, jetzt).unwrap();
        (dir, w, brett)
    }

    #[test]
    fn loesungsblatt_schreiben_prueft_richtig_falsch_und_prosa() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let (_d, w, brett) = offene_uebung();
        let wu = Wunsch::default();

        // 1. Korrekte Kette -> GeprueftRichtig ohne Warnung.
        w.zeile_angesagt(&j!({"brett": brett, "satz": "F = m * a, a = F / m"}), &wu)
            .unwrap();
        let out = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "sprache": "de",
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Umformen"},
                    "zeile": {
                        "art": "kette",
                        "formeln": ["$F = m \\cdot a$", "$a = F / m$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(out["pruef_siegel"]["status"], "geprueft_richtig", "{out}");
        assert!(out["warnung"].is_null(), "{out}");

        // 2. Falsche Kette (Rechenfehler 2*x = 6 -> x = 12) -> GeprueftFalsch mit Warnung.
        w.zeile_angesagt(&j!({"brett": brett, "satz": "2x = 6, x = 12"}), &wu)
            .unwrap();
        let out = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {
                        "art": "kette",
                        "formeln": ["$2x = 6$", "$x = 12$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(out["pruef_siegel"]["status"], "geprueft_falsch", "{out}");
        assert!(
            out["warnung"]
                .as_str()
                .is_some_and(|s| s.contains("Achtung")),
            "{out}"
        );

        // 3. Reine Prosa -> Ungeprueft ohne Fehler und ohne Warnung.
        w.zeile_angesagt(
            &j!({"brett": brett, "satz": "Wir setzen die Werte ein."}),
            &wu,
        )
        .unwrap();
        let out = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {
                        "art": "satz",
                        "text": "Wir setzen die Werte ein.",
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(out["pruef_siegel"]["status"], "ungeprueft", "{out}");
        assert!(out["warnung"].is_null(), "{out}");

        // Persisted seals on the solution sheet match the returned response seals.
        let lb = lern_core::bretter::uebung::blatt::zum_brett(&w.vault, &brett)
            .unwrap()
            .unwrap();
        let zeilen = &lb.abschnitte[0].zeilen;
        assert_eq!(zeilen.len(), 3);
        assert_eq!(zeilen[0].pruef_siegel, Some(PruefSiegel::GeprueftRichtig));
        assert!(matches!(
            zeilen[1].pruef_siegel,
            Some(PruefSiegel::GeprueftFalsch { .. })
        ));
        assert!(matches!(
            zeilen[2].pruef_siegel,
            Some(PruefSiegel::Ungeprueft { .. })
        ));
    }

    #[test]
    fn uebung_rechenfehler_gibt_gegenhinweis_bei_korrektem_schritt() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let (_d, w, brett) = offene_uebung();
        let wu = Wunsch::default();

        let out = json(
            &w.uebung_rechenfehler(
                &j!({
                    "brett": brett,
                    "formeln": ["$2x + 4 = 10$", "$x = 3$"]
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(out["gespeichert"], false, "{out}");
        assert_eq!(out["pruef_siegel"]["status"], "geprueft_richtig", "{out}");
        assert!(
            out["hinweis"]
                .as_str()
                .is_some_and(|s| s.contains("äquivalent/richtig")),
            "{out}"
        );
    }

    #[test]
    fn schritt_vorrechnen_liefert_siegel_und_warnung_bei_fehler() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use lern_core::gefuehrt::{Helfen, HilfeArt, Stellen};

        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let wu = Wunsch::default();

        let gestellt = json(
            &w.aufgabe_stellen(
                &Stellen {
                    text: Some("Löse 2*x + 4 = 10.".into()),
                    thema: Some("Lineare Gleichungen".into()),
                    ..Stellen::default()
                },
                &wu,
            )
            .unwrap(),
        );
        let aufgabe = gestellt["aufgabe"]["id"].as_str().unwrap().to_string();

        // Korrekter Schritt -> GeprueftRichtig, keine Warnung.
        let ok = json(
            &w.helfen(
                "schritt_vorrechnen",
                &Helfen {
                    aufgabe: aufgabe.clone(),
                    art: HilfeArt::Vorrechnen,
                    stufe: None,
                    versuch: Some("Ich teile durch 2".into()),
                    weiss_nicht: false,
                    text: Some("2*x + 4 = 10 -> x = 3".into()),
                },
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(ok["pruef_siegel"]["status"], "geprueft_richtig", "{ok}");
        assert!(ok["warnung"].is_null(), "{ok}");

        // Falscher Schritt -> GeprueftFalsch mit Warnung.
        let falsch = json(
            &w.helfen(
                "schritt_vorrechnen",
                &Helfen {
                    aufgabe: aufgabe.clone(),
                    art: HilfeArt::Vorrechnen,
                    stufe: None,
                    versuch: Some("x = 12?".into()),
                    weiss_nicht: false,
                    text: Some("2*x = 6 -> x = 12".into()),
                },
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            falsch["pruef_siegel"]["status"], "geprueft_falsch",
            "{falsch}"
        );
        assert!(falsch["warnung"].as_str().is_some(), "{falsch}");
        assert!(
            falsch["hinweis"]
                .as_str()
                .is_some_and(|s| s.contains("Achtung")),
            "{falsch}"
        );

        // Prosa -> Ungeprueft, keine Warnung.
        let prosa = json(
            &w.helfen(
                "schritt_vorrechnen",
                &Helfen {
                    aufgabe,
                    art: HilfeArt::Vorrechnen,
                    stufe: None,
                    versuch: None,
                    weiss_nicht: true,
                    text: Some("Wir isolieren zuerst die Unbekannte.".into()),
                },
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(prosa["pruef_siegel"]["status"], "ungeprueft", "{prosa}");
        assert!(prosa["warnung"].is_null(), "{prosa}");
    }

    #[test]
    fn beleg_melden_mit_und_ohne_rechenschritt() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::{json, KNOTEN};
        use lern_core::gefuehrt::Beleg;

        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let wu = Wunsch::default();

        let basis = |ergebnis: &str| Beleg {
            knoten: vec![KNOTEN.into()],
            ergebnis: ergebnis.into(),
            ..Beleg::default()
        };

        // 1. Rückwärtskompatibilität: ohne Rechenausdruck kein Siegel, keine Warnung.
        let ohne = json(&w.beleg_melden(&basis("richtig"), &wu).unwrap());
        assert_eq!(ohne["gespeichert"], true, "{ohne}");
        assert!(ohne["pruef_siegel"].is_null(), "{ohne}");
        assert!(ohne["warnung"].is_null(), "{ohne}");

        // 2. Korrekter Rechenschritt bei `richtig` -> GeprueftRichtig, keine Warnung.
        let richtig = json(
            &w.beleg_melden_mit_schritt(&basis("richtig"), Some("F = m * a -> a = F / m"), &wu)
                .unwrap(),
        );
        assert_eq!(
            richtig["pruef_siegel"]["status"], "geprueft_richtig",
            "{richtig}"
        );
        assert!(richtig["warnung"].is_null(), "{richtig}");

        // 3. Falscher Rechenschritt bei `richtig` -> GeprueftFalsch mit Warnung.
        let widerspruch = json(
            &w.beleg_melden_mit_schritt(&basis("richtig"), Some("2*x = 6 -> x = 12"), &wu)
                .unwrap(),
        );
        assert_eq!(
            widerspruch["pruef_siegel"]["status"], "geprueft_falsch",
            "{widerspruch}"
        );
        assert!(widerspruch["warnung"].as_str().is_some(), "{widerspruch}");

        // 4. Korrekter Rechenschritt als `fehlkonzept_zeile` bei `falsch` -> GeprueftRichtig + Warnung.
        let mut falsch_b = basis("falsch");
        falsch_b.fehlkonzept_zeile = Some("2*x + 4 = 10 -> x = 3".into());
        let falsch = json(&w.beleg_melden(&falsch_b, &wu).unwrap());
        assert_eq!(
            falsch["pruef_siegel"]["status"], "geprueft_richtig",
            "{falsch}"
        );
        assert!(falsch["warnung"].as_str().is_some(), "{falsch}");
    }

    #[test]
    fn einzelgleichung_mit_einheiten_oder_kontext_nicht_geprueft_richtig() {
        for expr in ["10 m = 5 m", "2 kg = 999 kg", "10 N = 5 N", "g = 0"] {
            let s = pruefe_rechenschritt_pflicht(&[expr], None);
            assert!(
                matches!(s, PruefSiegel::Ungeprueft { .. }),
                "{expr} muss Ungeprueft sein: {s:?}"
            );
        }
        assert!(!pruefe_rechenschritt_pflicht(&["T = 100 K"], None).ist_richtig());

        let ctx = MatheKontext::standard_si();
        let s_ctx = pruefe_rechenschritt_pflicht(&["F = 999 * m * a"], Some(&ctx));
        assert!(
            matches!(s_ctx, PruefSiegel::Ungeprueft { .. }),
            "Einzelgleichung mit Fach-Kontext darf nicht GeprueftRichtig sein: {s_ctx:?}"
        );
    }

    #[test]
    fn prosa_mit_mehreren_inline_formeln_ergibt_ungeprueft() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        for text in [
            "Gegeben sind $m = 2$ und $a = 3$.",
            "Für $t = 0$ gilt $x = 5$.",
            "$m = 2$ und $a = 3$",
        ] {
            let s = pruefe_rechenschritt_pflicht(&[text], None);
            assert!(
                matches!(s, PruefSiegel::Ungeprueft { .. }),
                "{text} muss Ungeprueft sein: {s:?}"
            );
        }

        // Auch im echten loesungsblatt_schreiben-Pfad als Satz-Zeile.
        let (_d, w, brett) = offene_uebung();
        let wu = Wunsch::default();
        w.zeile_angesagt(
            &j!({"brett": brett, "satz": "Gegeben sind $m = 2$ und $a = 3$."}),
            &wu,
        )
        .unwrap();
        let out = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "sprache": "de",
                    "abschnitt": {"art": "gegeben", "aufgabe": "1", "teil": "a"},
                    "zeile": {
                        "art": "satz",
                        "text": "Gegeben sind $m = 2$ und $a = 3$.",
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(out["pruef_siegel"]["status"], "ungeprueft", "{out}");
        assert!(out["warnung"].is_null(), "{out}");
    }

    #[test]
    fn griechische_variablen_werden_nicht_als_prosa_verworfen() {
        let falsch = pruefe_rechenschritt_pflicht(&["phi = omega * t", "omega = phi * t"], None);
        assert!(
            matches!(falsch, PruefSiegel::GeprueftFalsch { .. }),
            "Falsche Umformung mit griechischen Variablen muss GeprueftFalsch sein: {falsch:?}"
        );
        let richtig = pruefe_rechenschritt_pflicht(&["phi = omega * t", "omega = phi / t"], None);
        assert_eq!(richtig, PruefSiegel::GeprueftRichtig);
    }

    #[test]
    fn app_tutor_beleg_schema_enthaelt_rechenschritt() {
        let skills = lern_core::skills::waehle(lern_core::skills::FREI);
        let beleg = lern_core::skills::werkzeuge_von(&skills)
            .into_iter()
            .find(|w| w.name == "beleg_melden")
            .expect("beleg_melden im App-Tutor-Schema");
        let schema = beleg.def().schema;
        assert_eq!(
            schema["properties"]["rechenschritt"]["type"], "string",
            "{schema}"
        );
    }

    #[test]
    fn uebung_rechenfehler_blockiert_nicht_bei_falschem_ansatz_gegen_loesungsblatt() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use lern_core::bretter::uebung;
        use serde_json::json as j;

        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::write(drive.path().join("Blatt 1.pdf"), "%PDF").unwrap();
        let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
            .unwrap()
            .id;
        lern_core::dateien::einlesen(w.vault(), vid).unwrap();
        let blatt = lern_core::dateien::dateien(w.vault(), vid).unwrap()[0]
            .kennung
            .to_string();
        let wunsch: uebung::UebungWunsch =
            serde_json::from_value(j!({"blatt": blatt, "theorie_zuerst": false, "selbst": false}))
                .unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let antwort = "Titel: Blatt 1\n\
            1. Aufgabe 1: Mechanik\n   - a) Berechne a\n\n\
            Aufgabe 1: F, m gegeben.\n\
            ```loesung\n\
            {\"sprache\": \"de\", \"abschnitte\": [\
              {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Ansatz\", \"zeilen\": [\
                {\"art\": \"formel\", \"formel\": \"$F = m \\\\cdot a$\", \"schicht\": \"ansatz\"},\
                {\"art\": \"ergebnis\", \"formel\": \"$a = F / m$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}\
              ]}\
            ]}\n\
            ```\n";
        let p = uebung::plan_fuer(w.vault(), &wunsch, antwort).unwrap();
        let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
            .unwrap()
            .kopf
            .id;
        uebung::weiter(w.vault(), &brett, jetzt).unwrap();

        // Falscher Ansatz (F = m + a), aber algebraisch korrekt umgeformt (a = F - m):
        // darf den Abgleich gegen das vorbereitete Lösungsblatt nicht blockieren.
        let out = json(
            &w.uebung_rechenfehler(
                &j!({
                    "brett": brett,
                    "formeln": ["$F = m + a$", "$a = F - m$"]
                }),
                &Wunsch::default(),
            )
            .unwrap(),
        );
        assert!(
            out["auftrag"]
                .as_str()
                .is_some_and(|s| s.contains("Zeile 1 dieser Teilaufgabe")),
            "Ansatz-Abweichung in Zeile 1 muss gemeldet werden: {out}"
        );
    }

    #[test]
    fn nicht_pruefbare_notation_ergibt_ungeprueft_niemals_falsch() {
        for expr in [
            r"[x, p] = i * hbar",
            r"f(x, y) = x + y",
            r"⟨ψ|H|ψ⟩ = E",
            r"a = \mathcal{F}(b)",
        ] {
            let s = pruefe_rechenschritt_pflicht(&[expr], None);
            assert!(
                matches!(s, PruefSiegel::Ungeprueft { .. }),
                "{expr} darf niemals als falsch gelten: {s:?}"
            );
        }
    }

    #[test]
    fn loesungsblatt_schreiben_prueft_dimension_vorzeichen_konstante_und_nicht_pruefbar() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use lern_core::loesungsblatt::{self, Symbol};
        use serde_json::json as j;

        let (_d, w, brett) = offene_uebung();
        let wu = Wunsch::default();

        // Erstes Schreiben legt das Lösungsblatt an (korrekte Kette -> geprüft).
        w.zeile_angesagt(&j!({"brett": brett, "satz": "F = m * a, a = F / m"}), &wu)
            .unwrap();
        let start = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "sprache": "de",
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Mechanik"},
                    "zeile": {
                        "art": "kette",
                        "formeln": ["$F = m \\cdot a$", "$a = F / m$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            start["pruef_siegel"]["status"], "geprueft_richtig",
            "{start}"
        );

        // Deklariere Symbole mit SI-Einheiten auf dem Blatt.
        let blatt_id = start["loesungsblatt"].as_str().unwrap().parse().unwrap();
        for (zeichen, bedeutung, einheit) in [
            ("$F$", "Kraft", "N"),
            ("$m$", "Masse", "kg"),
            ("$a$", "Beschleunigung", "m/s^2"),
            ("$v$", "Geschwindigkeit", "m/s"),
            ("$E$", "Energie", "J"),
        ] {
            loesungsblatt::kern::symbol(
                w.vault(),
                blatt_id,
                Symbol {
                    zeichen: zeichen.into(),
                    bedeutung: bedeutung.into(),
                    einheit: Some(einheit.into()),
                },
            )
            .unwrap();
        }

        // Dimensionsfehler in einer Einzelgleichung wird über Blatt-Symbole erkannt.
        w.zeile_angesagt(&j!({"brett": brett, "satz": "F = m * v"}), &wu)
            .unwrap();
        let dim_einzel = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Probe"},
                    "zeile": {"art": "formel", "formel": "$F = m \\cdot v$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            dim_einzel["pruef_siegel"]["status"], "geprueft_falsch",
            "{dim_einzel}"
        );
        assert!(
            dim_einzel["pruef_siegel"]["grund"]
                .as_str()
                .is_some_and(|s| s.contains("Einheiten")),
            "{dim_einzel}"
        );

        // Dimensionsfehler in Kette wird als Einheitenfehler gemeldet.
        w.zeile_angesagt(&j!({"brett": brett, "satz": "F = m * a, F = m * v"}), &wu)
            .unwrap();
        let dim_kette = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {
                        "art": "kette",
                        "formeln": ["$F = m \\cdot a$", "$F = m \\cdot v$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            dim_kette["pruef_siegel"]["status"], "geprueft_falsch",
            "{dim_kette}"
        );
        assert!(
            dim_kette["pruef_siegel"]["grund"]
                .as_str()
                .is_some_and(|s| s.contains("Einheiten")),
            "{dim_kette}"
        );

        // Vorzeichenfehler und falsche Konstante (Faktor 1/2 verloren).
        w.zeile_angesagt(&j!({"brett": brett, "satz": "F = m * a, a = -F / m"}), &wu)
            .unwrap();
        let vz = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {
                        "art": "kette",
                        "formeln": ["$F = m \\cdot a$", "$a = -F / m$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(vz["pruef_siegel"]["status"], "geprueft_falsch", "{vz}");
        assert!(
            vz["pruef_siegel"]["grund"]
                .as_str()
                .is_some_and(|s| s.contains("Vorzeichen")),
            "{vz}"
        );

        w.zeile_angesagt(
            &j!({"brett": brett, "satz": "E = 1/2 m v^2, E = m v^2"}),
            &wu,
        )
        .unwrap();
        let konst = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {
                        "art": "kette",
                        "formeln": [r"$E = \frac{1}{2} m v^2$", "$E = m v^2$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            konst["pruef_siegel"]["status"], "geprueft_falsch",
            "{konst}"
        );
        assert!(
            konst["pruef_siegel"]["grund"]
                .as_str()
                .is_some_and(|s| s.contains("Faktor")),
            "{konst}"
        );

        // Nicht prüfbare Kommutator-Kette bleibt ungeprueft ohne Warnung.
        w.zeile_angesagt(&j!({"brett": brett, "satz": "[x, p] = i hbar"}), &wu)
            .unwrap();
        let komm = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {
                        "art": "kette",
                        "formeln": [r"$[x, p] = i \hbar$", r"$[p, x] = -i \hbar$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(komm["pruef_siegel"]["status"], "ungeprueft", "{komm}");
        assert!(komm["warnung"].is_null(), "{komm}");
    }

    #[test]
    fn loesungsblatt_schreiben_beachtet_cortex_einheitensystem() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use lern_core::bretter::{plan, uebung};
        use lern_core::cortex::{Angaben, MatheKontext};
        use serde_json::json as j;

        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(drive.path().join("QFT")).unwrap();
        std::fs::create_dir_all(drive.path().join("Mechanik")).unwrap();
        std::fs::write(drive.path().join("QFT/Blatt 1.pdf"), "%PDF").unwrap();
        std::fs::write(drive.path().join("Mechanik/Blatt 1.pdf"), "%PDF").unwrap();
        let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
            .unwrap()
            .id;
        lern_core::dateien::einlesen(w.vault(), vid).unwrap();
        lern_core::cortex::einrichten(
            w.vault(),
            vid,
            "QFT",
            Angaben {
                mathe_kontext: Some(MatheKontext::natuerlich_hbar_c()),
                ..Angaben::default()
            },
        )
        .unwrap();
        lern_core::cortex::einrichten(
            w.vault(),
            vid,
            "Mechanik",
            Angaben {
                mathe_kontext: Some(MatheKontext::standard_si()),
                ..Angaben::default()
            },
        )
        .unwrap();

        let starte = |ordner: &str| {
            let blatt = lern_core::dateien::dateien(w.vault(), vid)
                .unwrap()
                .into_iter()
                .find(|d| d.pfad.starts_with(ordner))
                .unwrap()
                .kennung
                .to_string();
            let wunsch: uebung::UebungWunsch = serde_json::from_value(
                j!({"blatt": blatt, "cortex": ordner, "theorie_zuerst": false, "selbst": true}),
            )
            .unwrap();
            let jetzt = chrono::Local::now().fixed_offset();
            let p = plan::plan_aus("Titel: Blatt 1\n1. Aufgabe 1: Test\n   - a) Prüfen").unwrap();
            let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
                .unwrap()
                .kopf
                .id;
            uebung::weiter(w.vault(), &brett, jetzt).unwrap();
            brett
        };
        let wu = Wunsch::default();

        // Im QFT-Cortex (ħ = c = 1) ist E = m selbst mit Blatt-Symbolen kein Dimensionsfehler.
        let qft = starte("QFT");
        w.zeile_angesagt(&j!({"brett": qft, "satz": "2 x + 4 = 10, x = 3"}), &wu)
            .unwrap();
        let qft_start = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": qft,
                    "sprache": "de",
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Start"},
                    "zeile": {
                        "art": "kette",
                        "formeln": ["$2 x + 4 = 10$", "$x = 3$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            qft_start["pruef_siegel"]["status"], "geprueft_richtig",
            "{qft_start}"
        );
        let qft_blatt = qft_start["loesungsblatt"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        for (zeichen, bedeutung, einheit) in [("$E$", "Energie", "J"), ("$m$", "Masse", "kg")] {
            lern_core::loesungsblatt::kern::symbol(
                w.vault(),
                qft_blatt,
                lern_core::loesungsblatt::Symbol {
                    zeichen: zeichen.into(),
                    bedeutung: bedeutung.into(),
                    einheit: Some(einheit.into()),
                },
            )
            .unwrap();
        }
        w.zeile_angesagt(&j!({"brett": qft, "satz": "E = m"}), &wu)
            .unwrap();
        let qft_out = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": qft,
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "QFT"},
                    "zeile": {"art": "formel", "formel": "$E = m$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(qft_out["pruef_siegel"]["status"], "ungeprueft", "{qft_out}");
        assert!(qft_out["warnung"].is_null(), "{qft_out}");

        // Im SI-Cortex (Mechanik) ohne Blatt-Symbole bleibt reine Algebra geprueft_richtig.
        let mech = starte("Mechanik");
        w.zeile_angesagt(&j!({"brett": mech, "satz": "2 x + 4 = 10, x = 3"}), &wu)
            .unwrap();
        let mech_alg = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": mech,
                    "sprache": "de",
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Algebra"},
                    "zeile": {
                        "art": "kette",
                        "formeln": ["$2 x + 4 = 10$", "$x = 3$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            mech_alg["pruef_siegel"]["status"], "geprueft_richtig",
            "{mech_alg}"
        );

        // Blatt-Symbole überschreiben den Cortex: Gitterkonstante `a` [m] statt Beschleunigung.
        let mech_blatt = mech_alg["loesungsblatt"].as_str().unwrap().parse().unwrap();
        for (zeichen, bedeutung, einheit) in [
            ("$a$", "Gitterkonstante", "m"),
            ("$k$", "Wellenzahl", "1/m"),
            ("$E$", "Energie", "J"),
            ("$m$", "Masse", "kg"),
        ] {
            lern_core::loesungsblatt::kern::symbol(
                w.vault(),
                mech_blatt,
                lern_core::loesungsblatt::Symbol {
                    zeichen: zeichen.into(),
                    bedeutung: bedeutung.into(),
                    einheit: Some(einheit.into()),
                },
            )
            .unwrap();
        }
        w.zeile_angesagt(&j!({"brett": mech, "satz": "k = 2 pi / a"}), &wu)
            .unwrap();
        let mech_gitter = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": mech,
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Gitter"},
                    "zeile": {"art": "formel", "formel": r"$k = 2 \pi / a$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_ne!(
            mech_gitter["pruef_siegel"]["status"], "geprueft_falsch",
            "{mech_gitter}"
        );
        assert!(mech_gitter["warnung"].is_null(), "{mech_gitter}");

        // Im SI-Cortex (Mechanik) mit E [J] und m [kg] auf dem Blatt ist E = m ein Dimensionsfehler.
        w.zeile_angesagt(&j!({"brett": mech, "satz": "E = m"}), &wu)
            .unwrap();
        let mech_out = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": mech,
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "SI"},
                    "zeile": {"art": "formel", "formel": "$E = m$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            mech_out["pruef_siegel"]["status"], "geprueft_falsch",
            "{mech_out}"
        );
        assert!(
            mech_out["pruef_siegel"]["grund"]
                .as_str()
                .is_some_and(|s| s.contains("Einheiten")),
            "{mech_out}"
        );
    }

    #[test]
    fn griechische_variablen_mit_index_ergeben_ungeprueft() {
        for formel in [
            r"$\omega_0^2 = D / m$",
            r"$\omega_0 = \sqrt{D/m}$",
            r"$\epsilon_0 E = \sigma$",
            r"$\theta_B = \arctan(n_2/n_1)$",
            "$ω_0 = 5$",
            "$2 ℏ = 1$",
        ] {
            let siegel = pruefe_rechenschritt_pflicht(&[formel], None);
            assert!(
                matches!(siegel, PruefSiegel::Ungeprueft { .. }),
                "{formel}: {siegel:?}"
            );
        }

        // Unicode π maps to the numeric constant `pi` in `lern-core` and keeps its seal.
        assert_eq!(
            pruefe_rechenschritt_pflicht(&[r"$\sin(π/2) = 1$"], None),
            PruefSiegel::GeprueftRichtig
        );
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["$2 π = 6.2831853$"], None),
            PruefSiegel::GeprueftRichtig
        );
    }

    #[test]
    fn fuehrendes_gleich_ohne_vorgaenger_ist_geprueft_falsch() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use lern_core::bretter::uebung;
        use serde_json::json as j;

        let unzulaessig = [r"$ = \psi_0^*$", "$ = 5$", "$ = x$"];
        for formel in unzulaessig {
            let siegel = pruefe_rechenschritt_pflicht(&[formel], None);
            assert!(
                matches!(siegel, PruefSiegel::GeprueftFalsch { .. }),
                "{formel} ohne Vorgängerschritt muss geprueft_falsch sein: {siegel:?}"
            );
        }

        // Mit echtem Vorgängerschritt bleiben Fortsetzungszeilen gültig.
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["2 + 3", "= 5"], None),
            PruefSiegel::GeprueftRichtig
        );
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["$2 + 3$", "$= 5$"], None),
            PruefSiegel::GeprueftRichtig
        );
        assert_eq!(
            pruefe_rechenschritt_pflicht(&["$E = 0.5 m v^2$ -> $= m v^2 / 2$"], None),
            PruefSiegel::GeprueftRichtig
        );

        // Auch über uebung_rechenfehler (mit vorbereitetem Lösungsblatt).
        let (_d, w) = crate::testhilfe::beispiel();
        w.vault().set_device("pc").unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::write(drive.path().join("Blatt 1.pdf"), "%PDF").unwrap();
        let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
            .unwrap()
            .id;
        lern_core::dateien::einlesen(w.vault(), vid).unwrap();
        let blatt = lern_core::dateien::dateien(w.vault(), vid).unwrap()[0]
            .kennung
            .to_string();
        let wunsch: uebung::UebungWunsch =
            serde_json::from_value(j!({"blatt": blatt, "theorie_zuerst": false, "selbst": false}))
                .unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let antwort = "Titel: Blatt 1\n\
            1. Aufgabe 1: Mechanik\n   - a) Berechne a\n\n\
            Aufgabe 1: F, m gegeben.\n\
            ```loesung\n\
            {\"sprache\": \"de\", \"abschnitte\": [\
              {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Ansatz\", \"zeilen\": [\
                {\"art\": \"formel\", \"formel\": \"$F = m \\\\cdot a$\", \"schicht\": \"ansatz\"},\
                {\"art\": \"ergebnis\", \"formel\": \"$a = F / m$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}\
              ]}\
            ]}\n\
            ```\n";
        let p = uebung::plan_fuer(w.vault(), &wunsch, antwort).unwrap();
        let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
            .unwrap()
            .kopf
            .id;
        uebung::weiter(w.vault(), &brett, jetzt).unwrap();

        for formel in unzulaessig {
            let out = json(
                &w.uebung_rechenfehler(
                    &j!({"brett": brett, "formeln": [formel]}),
                    &Wunsch::default(),
                )
                .unwrap(),
            );
            assert_eq!(
                out["pruef_siegel"]["status"], "geprueft_falsch",
                "{formel}: {out}"
            );
        }
    }

    #[test]
    fn unabhaengige_gleichungen_bekommen_kein_falsches_widerspruch_siegel() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let wu = Wunsch::default();
        for (erst, zweit) in [
            ("$m = 2$", "$a = 3$"),
            ("$F = m a$", "$p = m v$"),
            ("$E = m c^2$", "$E = h f$"),
            ("$x = 3$", "$y = 2 x$"),
            ("$x + y = 5$", "$2 x - y = 1$"),
        ] {
            let (_d, w, brett) = offene_uebung();
            w.zeile_angesagt(&j!({"brett": brett, "satz": erst}), &wu)
                .unwrap();
            w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "sprache": "de",
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Ansätze"},
                    "zeile": {"art": "formel", "formel": erst, "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap();
            w.zeile_angesagt(&j!({"brett": brett, "satz": zweit}), &wu)
                .unwrap();
            let out = json(
                &w.loesungsblatt_schreiben(
                    &j!({
                        "brett": brett,
                        "zeile": {"art": "formel", "formel": zweit, "herkunft": "angesagt"}
                    }),
                    &wu,
                )
                .unwrap(),
            );
            assert_eq!(
                out["pruef_siegel"]["status"], "ungeprueft",
                "{erst} -> {zweit}: {out}"
            );
            assert!(out["warnung"].is_null(), "{erst} -> {zweit}: {out}");
        }
    }

    #[test]
    fn ersetzen_prueft_gegen_vorzeile_und_entfernt_veraltetes_siegel_darunter() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let (_d, w, brett) = offene_uebung();
        let wu = Wunsch::default();

        // Zeile 1: 2x = 8, Zeile 2: x = 4 (geprueft_richtig).
        w.zeile_angesagt(&j!({"brett": brett, "satz": "2x = 8"}), &wu)
            .unwrap();
        let z1 = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "sprache": "de",
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Lösen"},
                    "zeile": {"art": "formel", "formel": "$2 x = 8$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        let z1_id = z1["zeile"].as_str().unwrap().to_string();

        w.zeile_angesagt(&j!({"brett": brett, "satz": "x = 4"}), &wu)
            .unwrap();
        let z2 = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": "$x = 4$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(z2["pruef_siegel"]["status"], "geprueft_richtig", "{z2}");
        let z2_id = z2["zeile"].as_str().unwrap().to_string();

        // Zeile 1 durch 2x = 6 ersetzen -> veraltetes Siegel an Zeile 2 wird entfernt.
        w.loesungsblatt_schreiben(
            &j!({
                "brett": brett,
                "ersetzt": z1_id,
                "zeile": {"art": "formel", "formel": "$2 x = 6$", "herkunft": "tutor_hinweis"}
            }),
            &wu,
        )
        .unwrap();
        let lb = lern_core::bretter::uebung::blatt::zum_brett(w.vault(), &brett)
            .unwrap()
            .unwrap();
        assert_eq!(lb.zeile(z2_id.parse().unwrap()).unwrap().pruef_siegel, None);

        // Zeile 2 durch falsches x = 5 ersetzen -> gegen Vorzeile 2x = 6 geprüft -> geprueft_falsch.
        let falsch = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "ersetzt": z2_id,
                    "zeile": {"art": "formel", "formel": "$x = 5$", "herkunft": "tutor_hinweis"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            falsch["pruef_siegel"]["status"], "geprueft_falsch",
            "{falsch}"
        );
        assert!(falsch["warnung"].as_str().is_some(), "{falsch}");

        // Zeile 2 durch richtiges x = 3 ersetzen -> gegen Vorzeile 2x = 6 geprüft -> geprueft_richtig.
        let richtig = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "ersetzt": z2_id,
                    "zeile": {"art": "formel", "formel": "$x = 3$", "herkunft": "tutor_hinweis"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            richtig["pruef_siegel"]["status"], "geprueft_richtig",
            "{richtig}"
        );
        assert!(richtig["warnung"].is_null(), "{richtig}");
    }

    #[test]
    fn werte_einsetzen_mit_gleich_ist_ungeprueft_und_falscher_faktor_bleibt_faktor() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let wu = Wunsch::default();
        for (vor, nach) in [
            ("$F = m a$", r"$= 2 \cdot 3$"),
            ("$F = m a$", "$= 6$"),
            ("$F = m a$", r"$= 6\, \mathrm{N}$"),
            (
                r"$E = \frac{1}{2} m v^2$",
                r"$= \frac{1}{2} \cdot 2 \cdot 3^2$",
            ),
        ] {
            let (_d, w, brett) = offene_uebung();
            w.zeile_angesagt(&j!({"brett": brett, "satz": vor}), &wu)
                .unwrap();
            w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "sprache": "de",
                    "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Einsetzen"},
                    "zeile": {"art": "formel", "formel": vor, "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap();
            w.zeile_angesagt(&j!({"brett": brett, "satz": nach}), &wu)
                .unwrap();
            let out = json(
                &w.loesungsblatt_schreiben(
                    &j!({
                        "brett": brett,
                        "zeile": {"art": "formel", "formel": nach, "herkunft": "angesagt"}
                    }),
                    &wu,
                )
                .unwrap(),
            );
            assert_eq!(
                out["pruef_siegel"]["status"], "ungeprueft",
                "{vor} -> {nach}: {out}"
            );
            assert!(out["warnung"].is_null(), "{vor} -> {nach}: {out}");
        }

        // Auch eine zweite Fortsetzungszeile nach dem Einsetzen bleibt ungeprueft.
        let (_d, w, brett) = offene_uebung();
        for (i, zeile) in ["$F = m a$", r"$= 2 \cdot 3$", "$= 6$"].iter().enumerate() {
            w.zeile_angesagt(&j!({"brett": brett, "satz": zeile}), &wu)
                .unwrap();
            let mut req = j!({
                "brett": brett,
                "zeile": {"art": "formel", "formel": zeile, "herkunft": "angesagt"}
            });
            if i == 0 {
                req["sprache"] = j!("de");
                req["abschnitt"] =
                    j!({"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Kette"});
            }
            let out = json(&w.loesungsblatt_schreiben(&req, &wu).unwrap());
            assert_eq!(
                out["pruef_siegel"]["status"], "ungeprueft",
                "{zeile}: {out}"
            );
        }

        // Echter Faktor-Fehler als Fortsetzung meldet den Faktor, nicht einen Syntaxfehler.
        let (_d, w, brett) = offene_uebung();
        w.zeile_angesagt(
            &j!({"brett": brett, "satz": r"$E = \frac{1}{2} m v^2$"}),
            &wu,
        )
        .unwrap();
        w.loesungsblatt_schreiben(
            &j!({
                "brett": brett,
                "sprache": "de",
                "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Faktor"},
                "zeile": {"art": "formel", "formel": r"$E = \frac{1}{2} m v^2$", "herkunft": "angesagt"}
            }),
            &wu,
        )
        .unwrap();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$= m v^2$"}), &wu)
            .unwrap();
        let faktor = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": "$= m v^2$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            faktor["pruef_siegel"]["status"], "geprueft_falsch",
            "{faktor}"
        );
        assert!(
            faktor["pruef_siegel"]["grund"]
                .as_str()
                .is_some_and(|s| s.contains("Faktor")),
            "{faktor}"
        );
    }

    #[test]
    fn zweite_loesung_einer_gleichung_wird_nicht_rot() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let wu = Wunsch::default();

        // x^2 = 9 -> x = 3 (geprueft_richtig) -> x = -3 (ungeprueft, kein Widerspruch).
        let (_d, w, brett) = offene_uebung();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$x^2 = 9$"}), &wu)
            .unwrap();
        w.loesungsblatt_schreiben(
            &j!({
                "brett": brett,
                "sprache": "de",
                "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Quadratisch"},
                "zeile": {"art": "formel", "formel": "$x^2 = 9$", "herkunft": "angesagt"}
            }),
            &wu,
        )
        .unwrap();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$x = 3$"}), &wu)
            .unwrap();
        let l1 = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": "$x = 3$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(l1["pruef_siegel"]["status"], "geprueft_richtig", "{l1}");
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$x = -3$"}), &wu)
            .unwrap();
        let l2 = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": "$x = -3$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(l2["pruef_siegel"]["status"], "ungeprueft", "{l2}");
        assert!(l2["warnung"].is_null(), "{l2}");

        // x = 2 -> x = 3 (zwei Lösungen) bleibt ungeprueft.
        let (_d, w, brett) = offene_uebung();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$x = 2$"}), &wu)
            .unwrap();
        w.loesungsblatt_schreiben(
            &j!({
                "brett": brett,
                "sprache": "de",
                "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Lösungen"},
                "zeile": {"art": "formel", "formel": "$x = 2$", "herkunft": "angesagt"}
            }),
            &wu,
        )
        .unwrap();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$x = 3$"}), &wu)
            .unwrap();
        let z2 = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": "$x = 3$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(z2["pruef_siegel"]["status"], "ungeprueft", "{z2}");
        assert!(z2["warnung"].is_null(), "{z2}");

        // 2x = 6 -> x = 5 bleibt weiterhin rot (echter Rechenfehler).
        let (_d, w, brett) = offene_uebung();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$2 x = 6$"}), &wu)
            .unwrap();
        w.loesungsblatt_schreiben(
            &j!({
                "brett": brett,
                "sprache": "de",
                "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Fehler"},
                "zeile": {"art": "formel", "formel": "$2 x = 6$", "herkunft": "angesagt"}
            }),
            &wu,
        )
        .unwrap();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$x = 5$"}), &wu)
            .unwrap();
        let falsch = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": "$x = 5$", "herkunft": "angesagt"}
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(
            falsch["pruef_siegel"]["status"], "geprueft_falsch",
            "{falsch}"
        );
    }

    #[test]
    fn gueltige_ein_variablen_umformungen_und_rundungen_sind_nicht_rot() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let wu = Wunsch::default();
        let pruefe_kette_auf_blatt = |zeilen: &[&str]| {
            let (_d, w, brett) = offene_uebung();
            let mut status = Vec::new();
            for (i, z) in zeilen.iter().enumerate() {
                w.zeile_angesagt(&j!({"brett": brett, "satz": z}), &wu)
                    .unwrap();
                let mut req = j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": z, "herkunft": "angesagt"}
                });
                if i == 0 {
                    req["sprache"] = j!("de");
                    req["abschnitt"] =
                        j!({"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Umformung"});
                }
                let out = json(&w.loesungsblatt_schreiben(&req, &wu).unwrap());
                status.push(out);
            }
            status
        };

        for kette in [
            &[r"$e^{2x} = 5$", r"$2x = \ln 5$"][..],
            &[r"$\sqrt{x+1} = 3$", r"$x + 1 = 9$"][..],
            &[r"$(x+1)^2 = 9$", r"$x + 1 = 3$", r"$x + 1 = -3$"][..],
            &[r"$(x-2)(x-3) = 0$", r"$x - 2 = 0$", r"$x - 3 = 0$"][..],
            &[r"$r = 2$", r"$r^2 = 4$"][..],
            &[r"$3x = 10$", r"$x = 3.33$"][..],
            &[r"$x = \sqrt{2}$", r"$= 1.41$"][..],
            &[r"$x = \frac{10}{3}$", r"$= 3.33$"][..],
        ] {
            let out = pruefe_kette_auf_blatt(kette);
            for (i, z) in out.iter().enumerate().skip(1) {
                assert_ne!(
                    z["pruef_siegel"]["status"], "geprueft_falsch",
                    "{kette:?} Schritt {i}: {z}"
                );
                assert!(z["warnung"].is_null(), "{kette:?} Schritt {i}: {z}");
            }
            if matches!(
                kette,
                [r"$3x = 10$", r"$x = 3.33$"]
                    | [r"$x = \sqrt{2}$", r"$= 1.41$"]
                    | [r"$x = \frac{10}{3}$", r"$= 3.33$"]
            ) {
                assert_eq!(out[1]["pruef_siegel"]["status"], "ungeprueft", "{out:?}");
            }
        }

        for falsch in [
            &[r"$2x = 6$", r"$x = 5$"][..],
            &[r"$x = 2 \cdot 3$", r"$= 7$"][..],
            &[r"$3x = 10$", r"$x = 3.5$"][..],
            &[
                r"$E = 6.63 \cdot 10^{-34} \cdot 5 \cdot 10^{14}$",
                r"$= 9.9 \cdot 10^{-19}$",
            ][..],
        ] {
            let out = pruefe_kette_auf_blatt(falsch);
            assert_eq!(
                out[1]["pruef_siegel"]["status"], "geprueft_falsch",
                "{falsch:?}: {out:?}"
            );
        }

        // Gerundete Ergebnisse mit Einheit, Zehnerpotenz, Faktor oder allein bleiben ungeprueft.
        for paar in [
            &[
                r"$v = \frac{10\,\mathrm{m}}{3\,\mathrm{s}}$",
                r"$= 3.33\,\mathrm{m/s}$",
            ][..],
            &[
                r"$v = \frac{10\,\mathrm{m}}{3\,\mathrm{s}}$",
                r"$v = 3.33\,\mathrm{m/s}$",
            ][..],
            &[
                r"$v = 3.12 \cdot 10^{8} \cdot 2.17$",
                r"$= 6.77 \cdot 10^{8}$",
            ][..],
            &[r"$x = \frac{10}{3} \cdot 2$", r"$= 3.33 \cdot 2$"][..],
            &[r"$y = \frac{2}{3} x$", r"$y = 0.67 x$"][..],
            &[r"$s = \frac{2000}{3}\,\mathrm{m}$", r"$= 667\,\mathrm{m}$"][..],
            &[r"$x = 9.81 \cdot 70 \cdot 10^{3}$", r"$= 687 \cdot 10^{3}$"][..],
            &[r"$y = \frac{200}{3} x$", r"$y = 67 x$"][..],
            &[
                r"$t = \sqrt{\frac{2 \cdot 20}{9.81}}\,\mathrm{s}$",
                r"$= 2\,\mathrm{s}$",
            ][..],
            &[r"$F = 9.81 \cdot 0.2\,\mathrm{N}$", r"$= 2\,\mathrm{N}$"][..],
            &[
                r"$E = 6.63 \cdot 10^{-34} \cdot 4.5 \cdot 10^{14}$",
                r"$= 3 \cdot 10^{-19}$",
            ][..],
            &[r"$y = \frac{20}{3} x$", r"$y = 7 x$"][..],
            &[r"$x = 3.33 \cdot 2$", r"$= 6.67$"][..],
            &[r"$v = 9.81 \cdot 2.02$", r"$= 19.81$"][..],
            &[
                r"$v = 9.81 \cdot 2.02\,\mathrm{m/s}$",
                r"$= 19.81\,\mathrm{m/s}$",
            ][..],
            &[r"$E = \frac{1}{2} \cdot 3.33^2$", r"$= 5.56$"][..],
            &[r"$x = 8.31 \cdot 293$", r"$= 2436$"][..],
            &[r"$x = (\frac{2}{3})^2$", r"$= 0.67^2$"][..],
            &[r"$x = \frac{10}{3} - 3$", r"$= 3.33 - 3$"][..],
            &[r"$F = 9.81 \cdot 70\,\mathrm{N}$", r"$= 690\,\mathrm{N}$"][..],
            &[r"$F = 9.81 \cdot 70\,\mathrm{N}$", r"$= 690$"][..],
            &[r"$t = \frac{20}{0.33}$", r"$= 60$"][..],
            &[r"$t = \frac{20}{0.33}\,\mathrm{s}$", r"$= 60\,\mathrm{s}$"][..],
            &[r"$t = \frac{1000}{3.33}$", r"$= 300.0$"][..],
            &[r"$x = \frac{2}{0.67}$", r"$= 3.00$"][..],
            &[r"$f = \frac{1}{0.033}$", r"$= 30.0$"][..],
            &[r"$y = \frac{20}{0.33} x$", r"$y = 60 x$"][..],
            &[r"$0.33 x = 20$", r"$x = 60$"][..],
            &[r"$0.67 x = 10$", r"$x = 15.0$"][..],
        ] {
            let out = pruefe_kette_auf_blatt(paar);
            assert_eq!(
                out[1]["pruef_siegel"]["status"], "ungeprueft",
                "{paar:?}: {out:?}"
            );
            assert!(out[1]["warnung"].is_null(), "{paar:?}: {out:?}");
        }
        for einzel in [r"$\frac{10}{3} = 3.33$", r"$\frac{2000}{3} = 667$"] {
            let allein = pruefe_kette_auf_blatt(&[einzel]);
            assert_eq!(
                allein[0]["pruef_siegel"]["status"], "ungeprueft",
                "{einzel}: {allein:?}"
            );
            assert!(allein[0]["warnung"].is_null(), "{einzel}: {allein:?}");
        }
        let allein_nach_vorzeile = pruefe_kette_auf_blatt(&[r"$x = 1$", r"$\frac{10}{3} = 3.33$"]);
        assert_eq!(
            allein_nach_vorzeile[1]["pruef_siegel"]["status"], "ungeprueft",
            "{allein_nach_vorzeile:?}"
        );

        // Dieselben Regressionspaare zusätzlich als `art: "kette"` prüfen.
        let pruefe_als_kette = |formeln: &[&str]| {
            let (_d, w, brett) = offene_uebung();
            w.zeile_angesagt(&j!({"brett": brett, "satz": formeln.join(", ")}), &wu)
                .unwrap();
            json(
                &w.loesungsblatt_schreiben(
                    &j!({
                        "brett": brett,
                        "sprache": "de",
                        "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Kette"},
                        "zeile": {"art": "kette", "formeln": formeln, "herkunft": "angesagt"}
                    }),
                    &wu,
                )
                .unwrap(),
            )
        };

        for formeln in [
            &[r"$e^{2x} = 5$", r"$2x = \ln 5$"][..],
            &[r"$\sqrt{x+1} = 3$", r"$x + 1 = 9$"][..],
            &[r"$(x+1)^2 = 9$", r"$x + 1 = 3$"][..],
            &[r"$3x = 10$", r"$x = 3.33$"][..],
            &[r"$x = \sqrt{2}$", r"$= 1.41$"][..],
            &[r"$F = m a$", r"$= 2 \cdot 3$", r"$= 6$"][..],
            &[r"$2 q = 3.2 \cdot 10^{-19}$", r"$q = 1.6 \cdot 10^{-19}$"][..],
            &[
                r"$2 q = 3.2 \cdot 10^{-19}\,\mathrm{C}$",
                r"$q = 1.6 \cdot 10^{-19}\,\mathrm{C}$",
            ][..],
        ] {
            let out = pruefe_als_kette(formeln);
            assert_ne!(
                out["pruef_siegel"]["status"], "geprueft_falsch",
                "kette {formeln:?}: {out}"
            );
            assert!(out["warnung"].is_null(), "kette {formeln:?}: {out}");
        }
        // Kleine Zahlen mit Variablen dürfen weder einzeln noch als Kette grün werden.
        for klein_falsch in [
            &[
                r"$E = 6.63 \cdot 10^{-34} f$",
                r"$E = 9.9 \cdot 10^{-34} f$",
            ][..],
            &[r"$E = 6.63 \cdot 10^{-34} f$", r"$= 9.9 \cdot 10^{-34} f$"][..],
            &[
                r"$C = 4 \cdot 10^{-9} \cdot U$",
                r"$C = 7 \cdot 10^{-9} \cdot U$",
            ][..],
            &[r"$2 q = 3.2 \cdot 10^{-19}$", r"$q = 5 \cdot 10^{-19}$"][..],
            &[
                r"$2 q = 3.2 \cdot 10^{-19}\,\mathrm{C}$",
                r"$q = 5 \cdot 10^{-19}\,\mathrm{C}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}$",
                r"$E = h f - 5 \cdot 10^{-19}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}$",
                r"$= h f - 5 \cdot 10^{-19}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}\,\mathrm{J}$",
                r"$E = h f - 5 \cdot 10^{-19}\,\mathrm{J}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}\,\mathrm{J}$",
                r"$= h f - 5 \cdot 10^{-19}\,\mathrm{J}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}$",
                r"$E = h f + 3.7 \cdot 10^{-19}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}$",
                r"$h f = E + 5 \cdot 10^{-19}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}$",
                r"$f = \frac{E + 5 \cdot 10^{-19}}{h}$",
            ][..],
            &[r"$d = a + 5 \cdot 10^{-9}$", r"$a = d - 7 \cdot 10^{-9}$"][..],
        ] {
            let einzeln = pruefe_kette_auf_blatt(klein_falsch);
            assert_ne!(
                einzeln[1]["pruef_siegel"]["status"], "geprueft_richtig",
                "einzeln {klein_falsch:?}: {einzeln:?}"
            );
            let kette = pruefe_als_kette(klein_falsch);
            assert_ne!(
                kette["pruef_siegel"]["status"], "geprueft_richtig",
                "kette {klein_falsch:?}: {kette}"
            );
        }
        for klein_richtig in [
            &[r"$2 q = 3.2 \cdot 10^{-19}$", r"$q = 1.6 \cdot 10^{-19}$"][..],
            &[
                r"$2 q = 3.2 \cdot 10^{-19}\,\mathrm{C}$",
                r"$q = 1.6 \cdot 10^{-19}\,\mathrm{C}$",
            ][..],
            &[
                r"$E = h f - 3.7 \cdot 10^{-19}$",
                r"$f = \frac{E + 3.7 \cdot 10^{-19}}{h}$",
            ][..],
        ] {
            let einzeln = pruefe_kette_auf_blatt(klein_richtig);
            assert_ne!(
                einzeln[1]["pruef_siegel"]["status"], "geprueft_falsch",
                "einzeln {klein_richtig:?}: {einzeln:?}"
            );
            let kette = pruefe_als_kette(klein_richtig);
            assert_ne!(
                kette["pruef_siegel"]["status"], "geprueft_falsch",
                "kette {klein_richtig:?}: {kette}"
            );
        }
        for formeln in [
            &[r"$3x = 10$", r"$x = 3.33$"][..],
            &[r"$x = \sqrt{2}$", r"$= 1.41$"][..],
            &[r"$F = m a$", r"$= 2 \cdot 3$", r"$= 6$"][..],
            &[r"$s = \frac{2000}{3}\,\mathrm{m}$", r"$= 667\,\mathrm{m}$"][..],
            &[r"$x = 9.81 \cdot 70 \cdot 10^{3}$", r"$= 687 \cdot 10^{3}$"][..],
            &[r"$y = \frac{200}{3} x$", r"$y = 67 x$"][..],
            &[
                r"$t = \sqrt{\frac{2 \cdot 20}{9.81}}\,\mathrm{s}$",
                r"$= 2\,\mathrm{s}$",
            ][..],
            &[r"$F = 9.81 \cdot 0.2\,\mathrm{N}$", r"$= 2\,\mathrm{N}$"][..],
            &[
                r"$E = 6.63 \cdot 10^{-34} \cdot 4.5 \cdot 10^{14}$",
                r"$= 3 \cdot 10^{-19}$",
            ][..],
            &[r"$y = \frac{20}{3} x$", r"$y = 7 x$"][..],
            &[r"$x = 3.33 \cdot 2$", r"$= 6.67$"][..],
            &[r"$v = 9.81 \cdot 2.02$", r"$= 19.81$"][..],
            &[
                r"$v = 9.81 \cdot 2.02\,\mathrm{m/s}$",
                r"$= 19.81\,\mathrm{m/s}$",
            ][..],
            &[r"$E = \frac{1}{2} \cdot 3.33^2$", r"$= 5.56$"][..],
            &[r"$x = 8.31 \cdot 293$", r"$= 2436$"][..],
            &[r"$x = (\frac{2}{3})^2$", r"$= 0.67^2$"][..],
            &[r"$x = \frac{10}{3} - 3$", r"$= 3.33 - 3$"][..],
            &[r"$F = 9.81 \cdot 70\,\mathrm{N}$", r"$= 690\,\mathrm{N}$"][..],
            &[r"$F = 9.81 \cdot 70\,\mathrm{N}$", r"$= 690$"][..],
            &[r"$t = \frac{20}{0.33}$", r"$= 60$"][..],
            &[r"$t = \frac{20}{0.33}\,\mathrm{s}$", r"$= 60\,\mathrm{s}$"][..],
            &[r"$t = \frac{1000}{3.33}$", r"$= 300.0$"][..],
            &[r"$x = \frac{2}{0.67}$", r"$= 3.00$"][..],
            &[r"$f = \frac{1}{0.033}$", r"$= 30.0$"][..],
            &[r"$y = \frac{20}{0.33} x$", r"$y = 60 x$"][..],
            &[r"$0.33 x = 20$", r"$x = 60$"][..],
            &[r"$0.67 x = 10$", r"$x = 15.0$"][..],
        ] {
            assert_eq!(
                pruefe_als_kette(formeln)["pruef_siegel"]["status"],
                "ungeprueft",
                "kette {formeln:?}"
            );
        }
        for rot in [
            &[r"$2x = 6$", r"$x = 5$"][..],
            &[r"$3x = 10$", r"$x = 3.34$"][..],
            &[r"$x = 2 \cdot 3$", r"$= 7$"][..],
            &[r"$x = 3.33 \cdot 2$", r"$= 7.5$"][..],
            &[r"$3x = 10$", r"$x = 3.5$"][..],
            &[r"$x = \frac{6.0}{2}$", r"$= 3.1$"][..],
            &[
                r"$E = 6.63 \cdot 10^{-34} \cdot 5 \cdot 10^{14}$",
                r"$= 9.9 \cdot 10^{-19}$",
            ][..],
        ] {
            assert_eq!(
                pruefe_kette_auf_blatt(rot)[1]["pruef_siegel"]["status"],
                "geprueft_falsch",
                "einzeln {rot:?}"
            );
            assert_eq!(
                pruefe_als_kette(rot)["pruef_siegel"]["status"],
                "geprueft_falsch",
                "kette {rot:?}"
            );
        }
    }

    #[test]
    fn variablen_ohne_kontext_und_umstellen_mit_rundungsfaktor() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use lern_core::bretter::{plan, uebung};
        use lern_core::cortex::{Angaben, MatheKontext};
        use serde_json::json as j;

        let wu = Wunsch::default();
        let pruefe_einzeln = |brett: &str, w: &crate::Werkzeuge, zeilen: &[&str]| {
            let mut status = Vec::new();
            for (i, z) in zeilen.iter().enumerate() {
                w.zeile_angesagt(&j!({"brett": brett, "satz": z}), &wu)
                    .unwrap();
                let mut req = j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": z, "herkunft": "angesagt"}
                });
                if i == 0 {
                    req["sprache"] = j!("de");
                    req["abschnitt"] =
                        j!({"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Umformung"});
                }
                status.push(json(&w.loesungsblatt_schreiben(&req, &wu).unwrap()));
            }
            status
        };
        let pruefe_kette = |brett: &str, w: &crate::Werkzeuge, formeln: &[&str]| {
            w.zeile_angesagt(&j!({"brett": brett, "satz": formeln.join(", ")}), &wu)
                .unwrap();
            json(
                &w.loesungsblatt_schreiben(
                    &j!({
                        "brett": brett,
                        "sprache": "de",
                        "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Kette"},
                        "zeile": {"art": "kette", "formeln": formeln, "herkunft": "angesagt"}
                    }),
                    &wu,
                )
                .unwrap(),
            )
        };

        // Muss 1 (ohne Kontext): nackte Variablen t, m, A werden nicht als Einheiten rot.
        for formeln in [
            &[r"$s = \frac{1}{2} g t^2$", r"$t^2 = \frac{2 s}{g}$"][..],
            &[r"$9.81 t^2 = 40$", r"$t^2 = 4.08$"][..],
            &[r"$A = 4$", r"$A^2 = 16$"][..],
            &[r"$2 t = 6$", r"$t = 3$"][..],
            &[r"$m^2 = 4$", r"$m = 2$"][..],
        ] {
            let (_d, w, brett) = offene_uebung();
            for z in pruefe_einzeln(&brett, &w, formeln) {
                assert_ne!(
                    z["pruef_siegel"]["status"], "geprueft_falsch",
                    "einzeln {formeln:?}: {z}"
                );
            }
            let (_d2, w2, brett2) = offene_uebung();
            let k = pruefe_kette(&brett2, &w2, formeln);
            assert_ne!(
                k["pruef_siegel"]["status"], "geprueft_falsch",
                "kette {formeln:?}: {k}"
            );
        }
        for einzel in [r"$2 t + 1 = 7$", r"$e^{-0.1 t} = 0.5$"] {
            let (_d, w, brett) = offene_uebung();
            let out = pruefe_einzeln(&brett, &w, &[einzel]);
            assert_ne!(
                out[0]["pruef_siegel"]["status"], "geprueft_falsch",
                "einzeln {einzel}: {out:?}"
            );
        }
        for formeln in [
            &[r"$2 t + 1 = 7$", r"$2 t = 6$"][..],
            &[r"$e^{-0.1 t} = 0.5$", r"$-0.1 t = \ln 0.5$"][..],
        ] {
            let (_d2, w2, brett2) = offene_uebung();
            let k = pruefe_kette(&brett2, &w2, formeln);
            assert_ne!(
                k["pruef_siegel"]["status"], "geprueft_falsch",
                "kette {formeln:?}: {k}"
            );
        }
        for einheiten_fehler in [r"$5 m + 3 s = 8 m$", r"$x = 5 m + 3 s$"] {
            let (_d, w, brett) = offene_uebung();
            assert_eq!(
                pruefe_einzeln(&brett, &w, &[einheiten_fehler])[0]["pruef_siegel"]["status"],
                "geprueft_falsch",
                "einzeln {einheiten_fehler}"
            );
            let (_d2, w2, brett2) = offene_uebung();
            assert_eq!(
                pruefe_kette(&brett2, &w2, &[einheiten_fehler, r"$= 8 m$"])["pruef_siegel"]
                    ["status"],
                "geprueft_falsch",
                "kette {einheiten_fehler}"
            );
        }

        // Muss 2 (ohne Kontext und mit standard_si): Umstellen mit gerundetem Faktor.
        let starte_mit_si = || {
            let (d, w) = crate::testhilfe::beispiel();
            w.vault().set_device("pc").unwrap();
            let drive = tempfile::tempdir().unwrap();
            std::fs::create_dir_all(drive.path().join("Physik")).unwrap();
            std::fs::write(drive.path().join("Physik/Blatt.pdf"), "%PDF").unwrap();
            let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
                .unwrap()
                .id;
            lern_core::dateien::einlesen(w.vault(), vid).unwrap();
            lern_core::cortex::einrichten(
                w.vault(),
                vid,
                "Physik",
                Angaben {
                    mathe_kontext: Some(MatheKontext::standard_si()),
                    ..Angaben::default()
                },
            )
            .unwrap();
            let blatt = lern_core::dateien::dateien(w.vault(), vid)
                .unwrap()
                .into_iter()
                .find(|d| d.pfad.starts_with("Physik"))
                .unwrap()
                .kennung
                .to_string();
            let wunsch: uebung::UebungWunsch = serde_json::from_value(
                j!({"blatt": blatt, "cortex": "Physik", "theorie_zuerst": false, "selbst": true}),
            )
            .unwrap();
            let jetzt = chrono::Local::now().fixed_offset();
            let p = plan::plan_aus("Titel: Blatt\n1. Aufgabe 1: Test\n   - a) Prüfen").unwrap();
            let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
                .unwrap()
                .kopf
                .id;
            uebung::weiter(w.vault(), &brett, jetzt).unwrap();
            (d, drive, w, brett)
        };

        for mit_si in [false, true] {
            for formeln in [
                &[r"$U = 0.33 I$", r"$I = 3.03 U$"][..],
                &[r"$y = 3 x$", r"$x = 0.333 y$"][..],
                &[r"$A = \pi r^2$", r"$r = 0.564 \sqrt{A}$"][..],
                &[r"$E = \frac{1}{2} m v^2$", r"$v = 1.41 \sqrt{\frac{E}{m}}$"][..],
            ] {
                if mit_si {
                    let (_d, _dr, w, brett) = starte_mit_si();
                    assert_eq!(
                        pruefe_einzeln(&brett, &w, formeln)[1]["pruef_siegel"]["status"],
                        "ungeprueft",
                        "si einzeln {formeln:?}"
                    );
                    let (_d2, _dr2, w2, brett2) = starte_mit_si();
                    assert_eq!(
                        pruefe_kette(&brett2, &w2, formeln)["pruef_siegel"]["status"],
                        "ungeprueft",
                        "si kette {formeln:?}"
                    );
                } else {
                    let (_d, w, brett) = offene_uebung();
                    assert_eq!(
                        pruefe_einzeln(&brett, &w, formeln)[1]["pruef_siegel"]["status"],
                        "ungeprueft",
                        "ohne ctx einzeln {formeln:?}"
                    );
                    let (_d2, w2, brett2) = offene_uebung();
                    assert_eq!(
                        pruefe_kette(&brett2, &w2, formeln)["pruef_siegel"]["status"],
                        "ungeprueft",
                        "ohne ctx kette {formeln:?}"
                    );
                }
            }
            let rot = &[r"$y = 3 x$", r"$x = 0.5 y$"][..];
            if mit_si {
                let (_d, _dr, w, brett) = starte_mit_si();
                assert_eq!(
                    pruefe_einzeln(&brett, &w, rot)[1]["pruef_siegel"]["status"],
                    "geprueft_falsch",
                    "si einzeln {rot:?}"
                );
                let (_d2, _dr2, w2, brett2) = starte_mit_si();
                assert_eq!(
                    pruefe_kette(&brett2, &w2, rot)["pruef_siegel"]["status"],
                    "geprueft_falsch",
                    "si kette {rot:?}"
                );
            } else {
                let (_d, w, brett) = offene_uebung();
                assert_eq!(
                    pruefe_einzeln(&brett, &w, rot)[1]["pruef_siegel"]["status"],
                    "geprueft_falsch",
                    "ohne ctx einzeln {rot:?}"
                );
                let (_d2, w2, brett2) = offene_uebung();
                assert_eq!(
                    pruefe_kette(&brett2, &w2, rot)["pruef_siegel"]["status"],
                    "geprueft_falsch",
                    "ohne ctx kette {rot:?}"
                );
            }
        }
    }

    #[test]
    fn funktionspotenzen_und_variable_mit_faktor_gegen_einheit() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use lern_core::bretter::{plan, uebung};
        use lern_core::cortex::{Angaben, MatheKontext};
        use serde_json::json as j;

        let wu = Wunsch::default();
        let pruefe_einzeln = |brett: &str, w: &crate::Werkzeuge, zeilen: &[&str]| {
            let mut status = Vec::new();
            for (i, z) in zeilen.iter().enumerate() {
                w.zeile_angesagt(&j!({"brett": brett, "satz": z}), &wu)
                    .unwrap();
                let mut req = j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": z, "herkunft": "angesagt"}
                });
                if i == 0 {
                    req["sprache"] = j!("de");
                    req["abschnitt"] =
                        j!({"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Umformung"});
                }
                status.push(json(&w.loesungsblatt_schreiben(&req, &wu).unwrap()));
            }
            status
        };
        let pruefe_kette = |brett: &str, w: &crate::Werkzeuge, formeln: &[&str]| {
            w.zeile_angesagt(&j!({"brett": brett, "satz": formeln.join(", ")}), &wu)
                .unwrap();
            json(
                &w.loesungsblatt_schreiben(
                    &j!({
                        "brett": brett,
                        "sprache": "de",
                        "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Kette"},
                        "zeile": {"art": "kette", "formeln": formeln, "herkunft": "angesagt"}
                    }),
                    &wu,
                )
                .unwrap(),
            )
        };
        let starte_mit_si = || {
            let (d, w) = crate::testhilfe::beispiel();
            w.vault().set_device("pc").unwrap();
            let drive = tempfile::tempdir().unwrap();
            std::fs::create_dir_all(drive.path().join("Physik")).unwrap();
            std::fs::write(drive.path().join("Physik/Blatt.pdf"), "%PDF").unwrap();
            let vid = lern_core::dateien::einrichten(w.vault(), drive.path())
                .unwrap()
                .id;
            lern_core::dateien::einlesen(w.vault(), vid).unwrap();
            lern_core::cortex::einrichten(
                w.vault(),
                vid,
                "Physik",
                Angaben {
                    mathe_kontext: Some(MatheKontext::standard_si()),
                    ..Angaben::default()
                },
            )
            .unwrap();
            let blatt = lern_core::dateien::dateien(w.vault(), vid)
                .unwrap()
                .into_iter()
                .find(|d| d.pfad.starts_with("Physik"))
                .unwrap()
                .kennung
                .to_string();
            let wunsch: uebung::UebungWunsch = serde_json::from_value(
                j!({"blatt": blatt, "cortex": "Physik", "theorie_zuerst": false, "selbst": true}),
            )
            .unwrap();
            let jetzt = chrono::Local::now().fixed_offset();
            let p = plan::plan_aus("Titel: Blatt\n1. Aufgabe 1: Test\n   - a) Prüfen").unwrap();
            let brett = uebung::beginne(w.vault(), &wunsch, &p, jetzt)
                .unwrap()
                .kopf
                .id;
            uebung::weiter(w.vault(), &brett, jetzt).unwrap();
            (d, drive, w, brett)
        };

        // Muss 1: Funktionspotenzen (ohne Kontext und mit standard_si), \sin^{-1} bleibt ungeprueft.
        for formel in [
            r"$\sin^2 x + \cos^2 x = 1$",
            r"$\sin^{2}(x) + \cos^{2}(x) = 1$",
        ] {
            let (_d, w, brett) = offene_uebung();
            let out = pruefe_einzeln(&brett, &w, &[formel]);
            assert_ne!(
                out[0]["pruef_siegel"]["status"], "geprueft_falsch",
                "{formel}"
            );
        }
        // Auf einem Blatt ohne Symboldefinition `x` bleibt `x` in `basis_kontext` frei (nicht rot),
        // während der rohe `standard_si()`-Kontext `x` als Ort (`m`) prüft.
        {
            let (_d, _dr, w, brett) = starte_mit_si();
            assert_eq!(
                pruefe_einzeln(&brett, &w, &[r"$\sin^2 x + \cos^2 x = 1$"])[0]["pruef_siegel"]
                    ["status"],
                "ungeprueft"
            );
            assert!(matches!(
                pruefe_rechenschritt_pflicht(
                    &[r"$\sin^2 x + \cos^2 x = 1$"],
                    Some(&MatheKontext::standard_si())
                ),
                PruefSiegel::GeprueftFalsch { .. }
            ));
        }
        for mit_si in [false, true] {
            for formel in [
                r"$\sin^2 \theta + \cos^2 \theta = 1$",
                r"$\sin^{2}(\theta) + \cos^{2}(\theta) = 1$",
                r"$\sin^2 \alpha = 1 - \cos^2 \alpha$",
                r"$I = I_0 \cos^2 \theta$",
            ] {
                if mit_si {
                    let (_d, _dr, w, brett) = starte_mit_si();
                    let out = pruefe_einzeln(&brett, &w, &[formel]);
                    assert_ne!(
                        out[0]["pruef_siegel"]["status"], "geprueft_falsch",
                        "si {formel}"
                    );
                } else {
                    let (_d, w, brett) = offene_uebung();
                    let out = pruefe_einzeln(&brett, &w, &[formel]);
                    assert_ne!(
                        out[0]["pruef_siegel"]["status"], "geprueft_falsch",
                        "{formel}"
                    );
                }
            }
            for kette in [
                &[
                    r"$\sin^2 \theta + \cos^2 \theta = 1$",
                    r"$\sin^2 \theta = 1 - \cos^2 \theta$",
                ][..],
                &[
                    r"$\sin^2 \alpha = 1 - \cos^2 \alpha$",
                    r"$\sin^2 \alpha + \cos^2 \alpha = 1$",
                ][..],
                &[
                    r"$I = I_0 \cos^2 \theta$",
                    r"$\cos^2 \theta = \frac{I}{I_0}$",
                ][..],
            ] {
                if mit_si {
                    let (_d, _dr, w, brett) = starte_mit_si();
                    let k = pruefe_kette(&brett, &w, kette);
                    assert_ne!(
                        k["pruef_siegel"]["status"], "geprueft_falsch",
                        "si kette {kette:?}: {k}"
                    );
                } else {
                    let (_d, w, brett) = offene_uebung();
                    let k = pruefe_kette(&brett, &w, kette);
                    assert_ne!(
                        k["pruef_siegel"]["status"], "geprueft_falsch",
                        "kette {kette:?}: {k}"
                    );
                }
            }
            let inv = r"$\sin^{-1}(0.5) = 30$";
            if mit_si {
                let (_d, _dr, w, brett) = starte_mit_si();
                assert_eq!(
                    pruefe_einzeln(&brett, &w, &[inv])[0]["pruef_siegel"]["status"],
                    "ungeprueft",
                    "si {inv}"
                );
                let (_d2, _dr2, w2, brett2) = starte_mit_si();
                assert_eq!(
                    pruefe_kette(&brett2, &w2, &[inv, r"$= 30$"])["pruef_siegel"]["status"],
                    "ungeprueft",
                    "si kette {inv}"
                );
            } else {
                let (_d, w, brett) = offene_uebung();
                assert_eq!(
                    pruefe_einzeln(&brett, &w, &[inv])[0]["pruef_siegel"]["status"],
                    "ungeprueft",
                    "{inv}"
                );
                let (_d2, w2, brett2) = offene_uebung();
                assert_eq!(
                    pruefe_kette(&brett2, &w2, &[inv, r"$= 30$"])["pruef_siegel"]["status"],
                    "ungeprueft",
                    "kette {inv}"
                );
            }
        }

        // Muss 2 (ohne Kontext): Variable mit Faktor gegen Einheit nicht rot; echte Einheitenfehler bleiben rot.
        for einzel in [
            r"$2 t = 6\,\mathrm{s}$",
            r"$5 m = 10\,\mathrm{kg}$",
            r"$\frac{m}{2} = 3\,\mathrm{kg}$",
            r"$m \cdot 9.81\,\mathrm{m/s^2} = 20\,\mathrm{N}$",
            r"$2 A = 8\,\mathrm{m^2}$",
            r"$s = 5 t$",
        ] {
            let (_d, w, brett) = offene_uebung();
            let out = pruefe_einzeln(&brett, &w, &[einzel]);
            assert_ne!(
                out[0]["pruef_siegel"]["status"], "geprueft_falsch",
                "einzeln {einzel}: {out:?}"
            );
        }
        let (_d, w, brett) = offene_uebung();
        let out = pruefe_einzeln(
            &brett,
            &w,
            &[r"$2 t = 6\,\mathrm{s}$", r"$t = 3\,\mathrm{s}$"],
        );
        assert_eq!(
            out[1]["pruef_siegel"]["status"], "geprueft_richtig",
            "{out:?}"
        );
        let (_d, w, brett) = offene_uebung();
        let k = pruefe_kette(
            &brett,
            &w,
            &[r"$2 t = 6\,\mathrm{s}$", r"$t = 3\,\mathrm{s}$"],
        );
        assert_eq!(k["pruef_siegel"]["status"], "geprueft_richtig", "{k}");
        let (_d, w, brett) = offene_uebung();
        let k = pruefe_kette(&brett, &w, &[r"$s = 5 t$", r"$2 s = 10 t$"]);
        assert_ne!(k["pruef_siegel"]["status"], "geprueft_falsch", "{k}");

        for rot in [
            r"$5\,\mathrm{m} + 3\,\mathrm{s} = 8\,\mathrm{m}$",
            r"$2\,\mathrm{kg} = 6\,\mathrm{s}$",
        ] {
            let (_d, w, brett) = offene_uebung();
            assert_eq!(
                pruefe_einzeln(&brett, &w, &[rot])[0]["pruef_siegel"]["status"],
                "geprueft_falsch",
                "einzeln {rot}"
            );
            let (_d2, w2, brett2) = offene_uebung();
            assert_eq!(
                pruefe_kette(&brett2, &w2, &[rot, r"$= 8\,\mathrm{m}$"])["pruef_siegel"]["status"],
                "geprueft_falsch",
                "kette {rot}"
            );
        }
    }

    #[test]
    fn syntax_befunde_werden_ungeprueft_ausser_einzelzeile_mit_fuehrendem_gleich() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let wu = Wunsch::default();
        let pruefe_einzeln = |brett: &str, w: &crate::Werkzeuge, zeilen: &[&str]| {
            let mut status = Vec::new();
            for (i, z) in zeilen.iter().enumerate() {
                w.zeile_angesagt(&j!({"brett": brett, "satz": z}), &wu)
                    .unwrap();
                let mut req = j!({
                    "brett": brett,
                    "zeile": {"art": "formel", "formel": z, "herkunft": "angesagt"}
                });
                if i == 0 {
                    req["sprache"] = j!("de");
                    req["abschnitt"] =
                        j!({"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Syntax"});
                }
                status.push(json(&w.loesungsblatt_schreiben(&req, &wu).unwrap()));
            }
            status
        };
        let pruefe_kette = |brett: &str, w: &crate::Werkzeuge, formeln: &[&str]| {
            w.zeile_angesagt(&j!({"brett": brett, "satz": formeln.join(", ")}), &wu)
                .unwrap();
            json(
                &w.loesungsblatt_schreiben(
                    &j!({
                        "brett": brett,
                        "sprache": "de",
                        "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Kette"},
                        "zeile": {"art": "kette", "formeln": formeln, "herkunft": "angesagt"}
                    }),
                    &wu,
                )
                .unwrap(),
            )
        };

        for formel in [
            r"$F = m a = 6$",
            r"$v = \frac{s}{t} = 5$",
            r"$p = m v = 2 \cdot 3 = 6$",
            r"$E = \frac12 m v^2$",
            r"$c = \sqrt2 a$",
            r"$E = \tfrac12 m v^2$",
            r"$c = \sqrt x$",
            r"$x := 3$",
        ] {
            let direkt = pruefe_rechenschritt_pflicht(&[formel], None);
            assert!(
                matches!(direkt, PruefSiegel::Ungeprueft { .. }),
                "direkt {formel}: {direkt:?}"
            );
            let (_d, w, brett) = offene_uebung();
            let einzeln = pruefe_einzeln(&brett, &w, &[formel]);
            assert_eq!(
                einzeln[0]["pruef_siegel"]["status"], "ungeprueft",
                "einzeln {formel}: {einzeln:?}"
            );
            let (_d2, w2, brett2) = offene_uebung();
            let kette = pruefe_kette(&brett2, &w2, &[formel, formel]);
            assert_eq!(
                kette["pruef_siegel"]["status"], "ungeprueft",
                "kette {formel}: {kette}"
            );
        }

        for (vor, nach) in [
            (r"$\sin 2\alpha$", r"$= 2 \sin\alpha \cos\alpha$"),
            (r"$m g h$", r"$= m h g$"),
        ] {
            let direkt = pruefe_rechenschritt_pflicht(&[vor, nach], None);
            assert!(
                matches!(direkt, PruefSiegel::Ungeprueft { .. }),
                "direkt {vor} -> {nach}: {direkt:?}"
            );
            let (_d, w, brett) = offene_uebung();
            let einzeln = pruefe_einzeln(&brett, &w, &[vor, nach]);
            assert_eq!(
                einzeln[0]["pruef_siegel"]["status"], "ungeprueft",
                "einzeln[0] {vor} -> {nach}: {einzeln:?}"
            );
            assert_eq!(
                einzeln[1]["pruef_siegel"]["status"], "ungeprueft",
                "einzeln[1] {vor} -> {nach}: {einzeln:?}"
            );
            let (_d2, w2, brett2) = offene_uebung();
            let kette = pruefe_kette(&brett2, &w2, &[vor, nach]);
            assert_eq!(
                kette["pruef_siegel"]["status"], "ungeprueft",
                "kette {vor} -> {nach}: {kette}"
            );
        }

        for (vor, nach) in [(r"$2x = 6$", r"$x = 5$"), (r"$y = 3x$", r"$y = -3x$")] {
            let direkt = pruefe_rechenschritt_pflicht(&[vor, nach], None);
            assert!(
                matches!(direkt, PruefSiegel::GeprueftFalsch { .. }),
                "direkt {vor} -> {nach}: {direkt:?}"
            );
            let (_d, w, brett) = offene_uebung();
            let einzeln = pruefe_einzeln(&brett, &w, &[vor, nach]);
            assert_eq!(
                einzeln[1]["pruef_siegel"]["status"], "geprueft_falsch",
                "einzeln {vor} -> {nach}: {einzeln:?}"
            );
            let (_d2, w2, brett2) = offene_uebung();
            let kette = pruefe_kette(&brett2, &w2, &[vor, nach]);
            assert_eq!(
                kette["pruef_siegel"]["status"], "geprueft_falsch",
                "kette {vor} -> {nach}: {kette}"
            );
        }

        let direkt = pruefe_rechenschritt_pflicht(&[r"$2 + 3 = 6$"], None);
        assert!(
            matches!(direkt, PruefSiegel::GeprueftFalsch { .. }),
            "direkt 2 + 3 = 6: {direkt:?}"
        );
        let (_d, w, brett) = offene_uebung();
        let einzeln = pruefe_einzeln(&brett, &w, &[r"$2 + 3 = 6$"]);
        assert_eq!(
            einzeln[0]["pruef_siegel"]["status"], "geprueft_falsch",
            "einzeln 2 + 3 = 6: {einzeln:?}"
        );
        let (_d2, w2, brett2) = offene_uebung();
        let kette = pruefe_kette(&brett2, &w2, &[r"$2 + 3 = 6$", r"$= 6$"]);
        assert_eq!(
            kette["pruef_siegel"]["status"], "geprueft_falsch",
            "kette 2 + 3 = 6: {kette}"
        );
    }

    #[test]
    fn fortsetzung_mit_fuehrendem_gleich_im_loesungsblatt_ist_ungeprueft() {
        use crate::schreiben::Wunsch;
        use crate::testhilfe::json;
        use serde_json::json as j;

        let wu = Wunsch::default();

        // Fall 1: E = m g h, dann Satz „Werte einsetzen:“, dann = 2 \cdot 9.81 \cdot 3.
        let (_d, w, brett) = offene_uebung();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "$E = m g h$"}), &wu)
            .unwrap();
        w.loesungsblatt_schreiben(
            &j!({
                "brett": brett,
                "sprache": "de",
                "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Energie"},
                "zeile": {"art": "formel", "formel": "$E = m g h$", "herkunft": "angesagt"}
            }),
            &wu,
        )
        .unwrap();
        w.zeile_angesagt(&j!({"brett": brett, "satz": "Werte einsetzen:"}), &wu)
            .unwrap();
        w.loesungsblatt_schreiben(
            &j!({
                "brett": brett,
                "zeile": {"art": "satz", "text": "Werte einsetzen:", "herkunft": "angesagt"}
            }),
            &wu,
        )
        .unwrap();
        w.zeile_angesagt(
            &j!({"brett": brett, "satz": r"$= 2 \cdot 9.81 \cdot 3$"}),
            &wu,
        )
        .unwrap();
        let out = json(
            &w.loesungsblatt_schreiben(
                &j!({
                    "brett": brett,
                    "zeile": {
                        "art": "formel",
                        "formel": r"$= 2 \cdot 9.81 \cdot 3$",
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(out["pruef_siegel"]["status"], "ungeprueft", "{out}");
        assert!(out["warnung"].is_null(), "{out}");
        let lb = lern_core::bretter::uebung::blatt::zum_brett(&w.vault, &brett)
            .unwrap()
            .unwrap();
        assert!(matches!(
            lb.abschnitte[0].zeilen[2].pruef_siegel,
            Some(PruefSiegel::Ungeprueft { .. })
        ));

        // Fall 2: E = m g h, dann kette ["$= 2 \\cdot 9.81 \\cdot 3$", "$= 58.86$"].
        let (_d2, w2, brett2) = offene_uebung();
        w2.zeile_angesagt(&j!({"brett": brett2, "satz": "$E = m g h$"}), &wu)
            .unwrap();
        w2.loesungsblatt_schreiben(
            &j!({
                "brett": brett2,
                "sprache": "de",
                "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Energie"},
                "zeile": {"art": "formel", "formel": "$E = m g h$", "herkunft": "angesagt"}
            }),
            &wu,
        )
        .unwrap();
        w2.zeile_angesagt(
            &j!({"brett": brett2, "satz": r"$= 2 \cdot 9.81 \cdot 3$, $= 58.86$"}),
            &wu,
        )
        .unwrap();
        let out2 = json(
            &w2.loesungsblatt_schreiben(
                &j!({
                    "brett": brett2,
                    "zeile": {
                        "art": "kette",
                        "formeln": [r"$= 2 \cdot 9.81 \cdot 3$", r"$= 58.86$"],
                        "herkunft": "angesagt"
                    }
                }),
                &wu,
            )
            .unwrap(),
        );
        assert_eq!(out2["pruef_siegel"]["status"], "ungeprueft", "{out2}");
        assert!(out2["warnung"].is_null(), "{out2}");
        let lb2 = lern_core::bretter::uebung::blatt::zum_brett(&w2.vault, &brett2)
            .unwrap()
            .unwrap();
        assert!(matches!(
            lb2.abschnitte[0].zeilen[1].pruef_siegel,
            Some(PruefSiegel::Ungeprueft { .. })
        ));
    }
}
