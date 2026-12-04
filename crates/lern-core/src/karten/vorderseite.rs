//! The front of a quick card: a question built from a title when the card is read.
//!
//! Titles are names for lists and often state the result ("Spur der Drehmatrix 1 + 2 cos phi ist
//! ganzzahlig"). Nothing here is stored, so card IDs, files and the review history stay as they
//! are, and a better title simply shows on the next read. A title or `:::frage` that already is
//! a question is left alone: that is how content can say it better than this heuristic.

/// Lone operators between the parts of a formula.
const OPERATOREN: [&str; 7] = ["+", "-", "−", "·", "×", "±", "/"];
/// Signs that occur in a formula and not in a name.
const ZEICHEN: [char; 11] = ['=', '≈', '≠', '≤', '≥', '≪', '≫', '∝', '→', '+', '^'];
/// What remains at the end of a title when the formula behind it is cut off.
const FUELLWOERTER: [&str; 15] = [
    "ist", "sind", "erfüllt", "gilt", "gleich", "mit", "und", "oder", "von", "für", "bei", "als",
    "der", "die", "das",
];

/// "2" and "2|V_G|" are values, "2D", "3D-Fermigas", "1." and "5-zählig" are names.
fn ist_wert(wort: &str) -> bool {
    let rest = wort.trim_start_matches(|c: char| c.is_ascii_digit());
    if rest.len() == wort.len() {
        return false;
    }
    !(rest.starts_with('D') || rest.starts_with('-') || rest == ".")
}

fn ist_rechnung(wort: &str) -> bool {
    wort.contains(ZEICHEN) || OPERATOREN.contains(&wort) || ist_wert(wort)
}

/// The symbol a formula starts with, as in "R_H = …" or "n·p = …". Words have longer runs of
/// letters; "fcc" stays, a three letter name is worth more than a clean cut.
fn ist_symbol(wort: &str) -> bool {
    wort.split(|c: char| !c.is_alphabetic())
        .all(|lauf| lauf.chars().count() <= 2)
}

/// `titel` without the formula or value in it. Empty if the title is nothing else.
fn ohne_formel(titel: &str) -> String {
    let woerter: Vec<&str> = titel.split_whitespace().collect();
    let Some(mut ende) = woerter.iter().position(|w| ist_rechnung(w)) else {
        return woerter.join(" ");
    };
    while ende > 0 && ist_symbol(woerter[ende - 1]) {
        ende -= 1;
    }
    let mut rest = woerter[..ende].join(" ");
    loop {
        let kurz = rest.trim_end_matches([' ', ',', ';', ':', '(']);
        let kurz = match kurz.rsplit_once(' ') {
            Some((davor, letztes)) if FUELLWOERTER.contains(&letztes) => davor,
            _ if FUELLWOERTER.contains(&kurz) => "",
            _ => kurz,
        };
        if kurz.len() == rest.len() {
            return rest;
        }
        rest = kurz.to_string();
    }
}

fn ist_frage(text: &str) -> bool {
    text.trim_end().ends_with('?')
}

/// The title of a node. Empty only if the title holds nothing but a formula; then the topic has
/// to name it, and without one the title is all there is.
fn gegenstand(titel: &str, thema: Option<&str>) -> String {
    match ohne_formel(titel) {
        s if s.is_empty() => thema.unwrap_or(titel).to_string(),
        s => s,
    }
}

fn nach_formel(gegenstand: &str) -> String {
    format!("Wie lautet die Formel für „{gegenstand}“?")
}

/// Front of a formula node.
pub(super) fn formel(titel: &str, thema: Option<&str>) -> String {
    if ist_frage(titel) {
        return titel.to_string();
    }
    nach_formel(&gegenstand(titel, thema))
}

/// Front of a formula card file. Its name comes from the Lernzentrale and only makes sense next
/// to the topic ("Energie", "fcc"), so the topic goes into the question.
pub(super) fn formel_datei(name: &str, thema: Option<&str>) -> String {
    if ist_frage(name) {
        return name.to_string();
    }
    // The import's name for a formula without `k`.
    let name = name.strip_prefix("Formel zu ").unwrap_or(name);
    let name = gegenstand(name, thema);
    match thema {
        Some(t) if !name.starts_with(t) => nach_formel(&format!("{t}: {name}")),
        _ => nach_formel(&name),
    }
}

/// Front of a term. A title like "Loch: negative effektive Masse" would give the answer away,
/// so only the part before the colon is asked.
pub(super) fn begriff(titel: &str) -> String {
    if ist_frage(titel) {
        return titel.to_string();
    }
    let kurz = titel.split_once(": ").map_or(titel, |(kurz, _)| kurz);
    format!("Was bedeutet „{kurz}“?")
}

/// Front of an order of magnitude.
pub(super) fn groessenordnung(titel: &str) -> String {
    if ist_frage(titel) {
        return titel.to_string();
    }
    format!("Welche Größenordnung hat „{}“?", gegenstand(titel, None))
}

/// Front of a confused pair.
pub(super) fn paar(a: &str, b: &str) -> String {
    format!(
        "Worin unterscheiden sich „{}“ und „{}“?",
        gegenstand(a, None),
        gegenstand(b, None)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_formula_in_a_title_stays_off_the_front() {
        for (titel, erwartet) in [
            (
                "Rotationssymmetrie: Spur der Drehmatrix 1 + 2 cos phi ist ganzzahlig",
                "Rotationssymmetrie: Spur der Drehmatrix",
            ),
            (
                "Drude-Modell: Hall-Konstante R_H = -1/(ne)",
                "Drude-Modell: Hall-Konstante",
            ),
            (
                "Halbleiter: Massenwirkungsgesetz n·p = n_i²",
                "Halbleiter: Massenwirkungsgesetz",
            ),
            (
                "Tight Binding 1D-Kette: Dispersion E(k) = alpha - 2 beta cos ka",
                "Tight Binding 1D-Kette: Dispersion",
            ),
            (
                "Tight Binding fcc: Bandbreite 16 beta",
                "Tight Binding fcc: Bandbreite",
            ),
            (
                "NFE: stehende Wellen am Zonenrand und Lückenbreite 2|V_G|",
                "NFE: stehende Wellen am Zonenrand und Lückenbreite",
            ),
            (
                "Bandfüllung: halb volles 1D-Band, k_F = π/2a und E_F = E(π/a)/4",
                "Bandfüllung: halb volles 1D-Band",
            ),
            (
                "Miller: Ebenenschar (hkl) erfüllt hx + ky + lz = n",
                "Miller: Ebenenschar (hkl)",
            ),
            (
                "Gruppengeschwindigkeit eines Bandelektrons v = (1/ħ) dE/dk",
                "Gruppengeschwindigkeit eines Bandelektrons",
            ),
            ("Drude: σ = ne²τ/m", "Drude"),
            ("E = mc²", ""),
        ] {
            assert_eq!(ohne_formel(titel), erwartet);
        }
    }

    #[test]
    fn names_with_digits_and_symbols_stay() {
        for titel in [
            "Fermigas: Fermi-Wellenvektor k_F in 1D, 2D und 3D",
            "Zustandsdichte freier Elektronen D(E) in 1D, 2D und 3D",
            "Debye-T³-Gesetz der Gitterwärmekapazität",
            "Bragg-Gleichung (Beugung am Kristallgitter)",
            "Lennard-Jones-Kristall: Bindungsenergie pro Atom u_0",
            "Packung: Raumfüllung von sc, bcc und fcc",
            "Phononen in der 1. Brillouin-Zone",
            "Keine 5-zählige Achse",
            "Innere Energie des 3D-Fermigases",
        ] {
            assert_eq!(ohne_formel(titel), titel);
        }
    }

    #[test]
    fn a_formula_card_asks_for_the_formula() {
        assert_eq!(
            formel("Drude-Modell: Hall-Konstante R_H = -1/(ne)", None),
            "Wie lautet die Formel für „Drude-Modell: Hall-Konstante“?"
        );
        // Nothing but a formula: the topic names it.
        assert_eq!(
            formel("E = mc²", Some("Relativität")),
            "Wie lautet die Formel für „Relativität“?"
        );
        assert_eq!(
            formel("E = mc²", None),
            "Wie lautet die Formel für „E = mc²“?"
        );
    }

    #[test]
    fn an_imported_name_gets_its_topic() {
        let thema = Some("Drude, Hall, Plasmafrequenz");
        assert_eq!(
            formel_datei("Leitfähigkeit", thema),
            "Wie lautet die Formel für „Drude, Hall, Plasmafrequenz: Leitfähigkeit“?"
        );
        assert_eq!(
            formel_datei("Formel zu Drude, Hall, Plasmafrequenz", thema),
            "Wie lautet die Formel für „Drude, Hall, Plasmafrequenz“?"
        );
        assert_eq!(
            formel_datei("Leitfähigkeit", None),
            "Wie lautet die Formel für „Leitfähigkeit“?"
        );
    }

    #[test]
    fn a_real_question_is_left_alone() {
        let frage = "Was ergibt die Spur einer Drehmatrix?";
        assert_eq!(formel(frage, None), frage);
        assert_eq!(formel_datei(frage, Some("Thema")), frage);
        assert_eq!(begriff(frage), frage);
        assert_eq!(groessenordnung(frage), frage);
    }

    #[test]
    fn the_other_quick_cards_ask_too() {
        assert_eq!(
            begriff("Loch: negative effektive Masse"),
            "Was bedeutet „Loch“?"
        );
        assert_eq!(
            groessenordnung("Typische Phononenenergien"),
            "Welche Größenordnung hat „Typische Phononenenergien“?"
        );
        assert_eq!(
            paar("Drude", "Sommerfeld"),
            "Worin unterscheiden sich „Drude“ und „Sommerfeld“?"
        );
    }
}
