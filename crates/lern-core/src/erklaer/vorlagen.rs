//! The library of Erklärkachel templates (0.8.9, H3): finished pages on the frame `Erklaer`, each
//! with steps, parts and sliders, that the tutor takes, changes freely or rewrites. The context of
//! the preparation carries only a compact index; full HTML is fetched on demand via
//! `erklaer_vorlagen`. `docs/format/erklaerkachel.md`.

use super::bibliothek;

/// One template: a whole page for `tafeln::Quelle::Geruest`, markup and inline script.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Vorlage {
    pub key: &'static str,
    pub titel: &'static str,
    /// One line: what it shows and what to change.
    pub beschreibung: &'static str,
    pub html: &'static str,
}

/// The frame first: every Erklärkachel starts from it.
pub const VORLAGEN: &[Vorlage] = &[
    Vorlage {
        key: "geruest",
        titel: "Grundgerüst",
        beschreibung: "Pflicht, jede Erklärkachel beginnt damit: Titel, Bild mit Beschriftungen in Schritten, ein Teil, ein Regler, eine Formel. Alles andere ist frei.",
        html: include_str!("vorlagen/geruest.html"),
    },
    Vorlage {
        key: "funktion",
        titel: "Achsen mit Funktion",
        beschreibung: "Graph einer Funktion auf Achsen mit Pfeilspitzen und Gitter, Regler für die Größen, ein markierter Punkt. Anpassen: `f`, Bereiche `X` und `Y`, Regler, Beschriftungen.",
        html: include_str!("vorlagen/funktion.html"),
    },
    Vorlage {
        key: "strahlengang",
        titel: "Strahlengang",
        beschreibung: "Sammellinse auf der optischen Achse, Gegenstand, drei Hauptstrahlen und das Bild, Regler für die Gegenstandsweite (in Einheiten von f). Anpassen: Linse, Strahlen, Beschriftungen.",
        html: include_str!("vorlagen/strahlengang.html"),
    },
    Vorlage {
        key: "feldlinien",
        titel: "Feldlinien",
        beschreibung: "Feldlinien zweier Punktladungen in der Ebene, aus dem Feld gerechnet, Regler für die zweite Ladung. Anpassen: `LADUNGEN` (Ort, Ladung), Zahl der Linien, Beschriftungen.",
        html: include_str!("vorlagen/feldlinien.html"),
    },
    Vorlage {
        key: "vektoren",
        titel: "Vektoren",
        beschreibung: "Zwei Vektoren in der Ebene, ihre Summe als Parallelogramm und die Zerlegung in Komponenten, Regler für den Winkel. Anpassen: Vektoren, Schritte, Beschriftungen.",
        html: include_str!("vorlagen/vektoren.html"),
    },
    Vorlage {
        key: "3d",
        titel: "3D",
        beschreibung: "Raum mit Achsen x, y, z zum Drehen (ziehen), darin das Feld einer Linienladung als Pfeile mit Farbskala, Regler für die Ladung. Anpassen: `feld`, Punkte, Körper.",
        html: include_str!("vorlagen/3d.html"),
    },
];

/// #2206: the y of an SVG runs down, so a minimum drawn by habit came out as a maximum.
pub const SVG_Y_ACHSE: &str = "**SVG-y-Achse:** y = 0 ist oben, y wächst nach unten. Ein größerer Funktionswert hat ein KLEINERES y (`y = y0 - s * f`). Eine konvexe Parabel mit Minimum (etwa <H>(β) über E_0) öffnet nach oben: ihr Scheitel hat ein GRÖSSERES y als die Enden. Eine Kurve über der unteren Schranke E_0 hat überall ein KLEINERES y als die E_0-Linie. Prüf das vor dem Schicken.";

/// Compact index for the context of the preparation: `SVG_Y_ACHSE`, each template's key, title and
/// one-line description (full HTML stays on demand via `erklaer_vorlagen`), followed by the guide
/// to the library of finished tiles and its index.
pub fn kontext() -> String {
    let mut aus = String::from(
        "# Vorlagen der Erklärkachel\n\n\
         Hol das volle HTML bei Bedarf mit `erklaer_vorlagen` (`key`). \
         Nimm eine, ändere frei (auch Teile herausnehmen) oder schreib neu auf dem Grundgerüst. \
         Schicken als `Quelle::Geruest`.\n",
    );
    aus.push_str(&format!("\n{SVG_Y_ACHSE}\n\n"));
    for v in VORLAGEN {
        aus.push_str(&format!(
            "- `{}`: {} — {}\n",
            v.key, v.titel, v.beschreibung
        ));
    }
    aus.push('\n');
    aus.push_str(bibliothek::LEITFADEN);
    aus.push('\n');
    aus.push_str(&bibliothek::index());
    aus
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tafeln::{self, Quelle};
    use crate::Vault;
    use chrono::DateTime;

    fn vault() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        (dir, v)
    }

    /// The values of `attr="…"` in `html`.
    fn werte<'a>(html: &'a str, attr: &str) -> Vec<&'a str> {
        let nadel = format!("{attr}=\"");
        html.match_indices(&nadel)
            .map(|(i, _)| {
                let rest = &html[i + nadel.len()..];
                &rest[..rest.find('"').unwrap()]
            })
            .collect()
    }

    #[test]
    fn every_template_passes_the_check_of_an_erklaerkachel_and_is_saved_clean() {
        let (_d, v) = vault();
        let jetzt = DateTime::parse_from_rfc3339("2026-11-29T22:00:00+01:00").unwrap();
        for t in VORLAGEN {
            let n = tafeln::neu(&v, t.titel, Quelle::Geruest(t.html), None, &[], jetzt)
                .unwrap_or_else(|e| panic!("{}: {e}", t.key));
            assert_eq!(n.tafel.geruest, Some(crate::erklaer::GERUEST));
            tafeln::schreiben(&v, &n).unwrap();
        }
        let (dateien, befunde) = tafeln::pruefe(&v).unwrap();
        assert_eq!(dateien.len(), VORLAGEN.len());
        assert!(befunde.is_empty(), "{befunde:?}");
    }

    #[test]
    fn every_template_has_steps_named_parts_and_talks_to_the_frame() {
        assert_eq!(VORLAGEN[0].key, "geruest");
        let mut keys: Vec<&str> = VORLAGEN.iter().map(|t| t.key).collect();
        keys.sort_unstable();
        keys.dedup();
        assert_eq!(keys.len(), VORLAGEN.len());
        for t in VORLAGEN {
            assert!(!t.beschreibung.contains('\n'), "{}", t.key);
            let schritte = werte(t.html, "data-schritt");
            assert!(!schritte.is_empty(), "{}: keine Schritte", t.key);
            assert!(schritte
                .iter()
                .all(|s| s.parse::<u32>().is_ok_and(|n| n >= 1)));
            let mut teile = werte(t.html, "data-teil");
            assert!(!teile.is_empty(), "{}: keine Teile", t.key);
            assert!(teile.iter().all(|n| n.len() <= crate::erklaer::MAX_NAME
                && n.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')));
            let alle = teile.len();
            teile.sort_unstable();
            teile.dedup();
            assert_eq!(teile.len(), alle, "{}: Teil doppelt", t.key);
            assert!(t.html.contains("Erklaer.regler("), "{}: kein Regler", t.key);
            // Formulas as text for the frame's KaTeX; `\htmlClass` needs a trust it does not have.
            assert!(
                t.html.contains('$') && !t.html.contains("htmlClass"),
                "{}",
                t.key
            );
        }
    }

    /// #2206: a parabola with a minimum was drawn opening downwards; the order says which way y runs.
    #[test]
    fn the_context_says_which_way_the_y_of_an_svg_runs() {
        for teil in [
            "y = 0 ist oben",
            "KLEINERES y",
            "öffnet nach oben",
            "GRÖSSERES y als die Enden",
            "E_0-Linie",
        ] {
            assert!(SVG_Y_ACHSE.contains(teil), "{teil}");
        }
        let k = kontext();
        assert!(k.find(SVG_Y_ACHSE).unwrap() < k.find("`geruest`").unwrap());
    }

    #[test]
    fn the_context_is_a_compact_index_without_raw_html() {
        let k = kontext();
        assert!(k.len() < 8_000, "kontext too large: {} bytes", k.len());
        assert!(k.contains(SVG_Y_ACHSE));
        assert!(k.contains("erklaer_vorlagen"));
        for key in [
            "geruest",
            "funktion",
            "strahlengang",
            "feldlinien",
            "vektoren",
            "3d",
        ] {
            assert!(k.contains(&format!("`{key}`")), "missing key {key}");
        }
        for t in VORLAGEN {
            assert!(k.contains(&format!("`{}`: {}", t.key, t.titel)));
            assert!(k.contains(t.beschreibung), "{}", t.key);
            assert!(!k.contains(t.html), "raw html leaked for {}", t.key);
        }
        for verboten in ["```html", "<svg", "<script>"] {
            assert!(!k.contains(verboten), "kontext must not contain {verboten}");
        }
        assert!(k.find("`geruest`").unwrap() < k.find("`funktion`").unwrap());
    }

    /// The finished tiles come by key and title only: a page is some 18 kB, and the order goes out
    /// with every preparation.
    #[test]
    fn the_context_ends_with_the_guide_to_the_library_and_its_index_without_the_pages() {
        let k = kontext();
        let ende = format!("\n{}\n{}", bibliothek::LEITFADEN, bibliothek::index());
        assert!(k.ends_with(&ende), "{k}");
        let letzte = format!("`{}`", VORLAGEN.last().unwrap().key);
        assert!(k.find(&letzte).unwrap() < k.find(bibliothek::LEITFADEN).unwrap());
        for b in bibliothek::BIBLIOTHEK {
            assert!(k.contains(&format!("- `{}`: {}\n", b.key, b.titel)));
            assert!(
                !k.contains(b.html) && !k.contains(b.beschreibung),
                "{}",
                b.key
            );
        }
    }

    #[test]
    fn templates_avoid_100vh_dead_space_and_document_readable_display_formulas() {
        for t in VORLAGEN {
            assert!(
                !t.html.contains("100vh"),
                "{}: .bild must not depend on 100vh (breaks auto-height)",
                t.key
            );
            assert!(
                !t.html.contains("overflow: visible"),
                "{}: .bild > svg must clip with overflow: hidden (#2021)",
                t.key
            );
            assert!(
                t.html.contains("overflow: hidden"),
                "{}: .bild > svg must set overflow: hidden (#2021)",
                t.key
            );
        }
        let g = VORLAGEN[0].html;
        assert!(g.contains(">= 1rem") && g.contains("\\dfrac") && g.contains(".formel-zeile"));
    }
}
