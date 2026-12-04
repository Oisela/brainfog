//! Prüfer-Fehler P1 bis P5 aus dem E4-Antworttest (29. 10. 2026): richtige
//! Eingaben, die der Prüfer abgelehnt hat. Jeder Fall stammt aus einer echten
//! Lektion der Festkörperphysik.

use std::collections::BTreeMap;

use lern_core::pruefen::{pruefe, Ergebnis, Erwartet};

fn zahl(wert: f64, einheit: &str, toleranz: &str) -> Erwartet {
    Erwartet::Zahl {
        wert,
        einheit: einheit.into(),
        toleranz: Some(toleranz.into()),
    }
}

fn ausdruck(a: &str, symbole: &[(&str, &str)], einheit: &str) -> Erwartet {
    Erwartet::Ausdruck {
        ausdruck: a.into(),
        symbole: symbole
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect::<BTreeMap<_, _>>(),
        einheit: einheit.into(),
    }
}

fn ergebnis(e: &Erwartet, eingabe: &str) -> Ergebnis {
    pruefe(e, eingabe).ergebnis
}

/// P1: Ångström ist eine Längeneinheit (Gitterkonstanten, Wellenlängen).
#[test]
fn angstroem_ist_eine_laengeneinheit() {
    let a = zahl(0.389, "nm", "1%");
    // Å als U+00C5, als Ångström-Zeichen U+212B, als A mit Ring (U+030A), ausgeschrieben, LaTeX.
    for eingabe in [
        "3,89 Å",
        "3,89 \u{212b}",
        "3,89 A\u{30a}",
        "3.89 Angstrom",
        "3,89\\,\\mathrm{\\AA}",
        "3,89 \\AA",
        "389 pm",
    ] {
        assert_eq!(ergebnis(&a, eingabe), Ergebnis::Richtig, "{eingabe}");
    }
    let g = zahl(22.21, "nm^-1", "1%");
    assert_eq!(ergebnis(&g, "2,22 Å^-1"), Ergebnis::Richtig);
    assert_eq!(ergebnis(&g, "2.221 1/Å"), Ergebnis::Richtig);
    assert_eq!(ergebnis(&g, "2,221 Å⁻¹"), Ergebnis::Richtig);
    // Eine Lektion darf ihre Antwort auch in Å angeben.
    let l = zahl(1.81, "Å", "1%");
    assert_eq!(ergebnis(&l, "0,181 nm"), Ergebnis::Richtig);
    // Gegenprobe: falscher Wert bleibt falsch, `A` allein ist Ampere.
    assert_eq!(ergebnis(&a, "5,3 Å"), Ergebnis::Falsch);
    assert_eq!(ergebnis(&a, "3,89 A"), Ergebnis::Einheit);
}

/// P2: Klammern im Nenner einer Einheit, wie sie in den Lösungen stehen.
#[test]
fn klammer_im_nenner_der_einheit() {
    let c = zahl(24.94, "J/mol K", "1%");
    for eingabe in [
        "24,9 J/(mol K)",
        "24.94 J/(mol*K)",
        "24.94 J/(mol·K)",
        "24.94 J/(K mol)",
        "24,9\\,\\mathrm{J/(mol\\,K)}",
    ] {
        assert_eq!(ergebnis(&c, eingabe), Ergebnis::Richtig, "{eingabe}");
    }
    let mu = zahl(1.41e-3, "m^2/V s", "2%");
    for eingabe in [
        "14,1 cm^2/(V s)",
        "0.001410 m^2/(V s)",
        "0.001410 m²/(V·s)",
        "1,41\\cdot10^{-3}\\,\\mathrm{m^2/(V\\,s)}",
    ] {
        assert_eq!(ergebnis(&mu, eingabe), Ergebnis::Richtig, "{eingabe}");
    }
    let r = zahl(-8.84e-11, "m^3/A s", "1%");
    assert_eq!(ergebnis(&r, "-8.840e-11 m^3/(A s)"), Ergebnis::Richtig);
    // Auch als Einheit der Lektion.
    let c2 = zahl(24.94, "J/(mol K)", "1%");
    assert_eq!(ergebnis(&c2, "24,94 J mol^-1 K^-1"), Ergebnis::Richtig);
    // Die Klammer ändert die Dimension nicht gegenüber der Schreibweise ohne.
    assert_eq!(ergebnis(&c, "24,9 J/(mol)"), Ergebnis::Einheit);
}

/// P3: Ein Bruch im Zahlfeld gilt als Zahl.
#[test]
fn bruch_im_zahlfeld() {
    let halb = zahl(0.5, "1", "0.01");
    for eingabe in ["1/2", "\\frac12", "\\frac{1}{2}", "f = 1/2", "0,5"] {
        assert_eq!(ergebnis(&halb, eingabe), Ergebnis::Richtig, "{eingabe}");
    }
    let e = zahl(0.6, "1", "1%");
    assert_eq!(ergebnis(&e, "3/5"), Ergebnis::Richtig);
    assert_eq!(ergebnis(&e, "\\frac35"), Ergebnis::Richtig);
    // Weitere exakte Werte aus den Lösungen.
    let osz = zahl(0.632, "1", "1%");
    assert_eq!(ergebnis(&osz, "1-1/e"), Ergebnis::Richtig);
    let abstand = zahl(0.5345, "1", "1%");
    assert_eq!(ergebnis(&abstand, "2/sqrt(14)"), Ergebnis::Richtig);
    assert_eq!(
        ergebnis(&abstand, "\\frac{2}{\\sqrt{14}}"),
        Ergebnis::Richtig
    );
    let packung = zahl(0.68, "1", "1%");
    assert_eq!(
        ergebnis(&packung, "\\frac{\\sqrt3\\pi}{8}"),
        Ergebnis::Richtig
    );
    let n = zahl(64.0, "1", "1%");
    assert_eq!(ergebnis(&n, "2^6"), Ergebnis::Richtig);
    // Gegenprobe: ein falscher Bruch ist falsch, nicht unlesbar.
    assert_eq!(ergebnis(&halb, "1/3"), Ergebnis::Falsch);
    assert_eq!(ergebnis(&halb, "1/4"), Ergebnis::FaktorVorzeichen);
}

/// P3, Meldung: Wo ein Bruch nicht ausgewertet wird (die Antwort hat eine Einheit),
/// ist die Meldung verständlich und nennt nicht den Zähler einer Einheit.
#[test]
fn bruch_mit_einheit_hat_eine_verstaendliche_meldung() {
    let s = zahl(0.5, "s", "1%");
    let b = pruefe(&s, "1/2 s");
    assert_eq!(b.ergebnis, Ergebnis::Unlesbar);
    let m = b.meldung.unwrap();
    assert!(!m.contains("Zähler"), "{m}");
    assert!(m.contains("Dezimalzahl"), "{m}");
    // Was eine Einheit ist, bleibt eine Einheit.
    assert_eq!(
        ergebnis(&zahl(2.0, "s^-1", "1%"), "2 1/s"),
        Ergebnis::Richtig
    );
}

/// P4: Vorsatz T (Tera), dazu f (femto).
#[test]
fn tera_vorsatz() {
    let e = zahl(1e13, "s^-1", "1%");
    assert_eq!(ergebnis(&e, "10 THz"), Ergebnis::Richtig);
    let w = zahl(3.75e13, "s^-1", "1%");
    assert_eq!(ergebnis(&w, "37.50 THz"), Ergebnis::Richtig);
    let t = zahl(1e-13, "s", "1%");
    assert_eq!(ergebnis(&t, "100 fs"), Ergebnis::Richtig);
    // `T` allein bleibt Tesla.
    let b = zahl(2.0, "T", "1%");
    assert_eq!(ergebnis(&b, "2000 mT"), Ergebnis::Richtig);
    assert_eq!(ergebnis(&b, "2 T"), Ergebnis::Richtig);
}

/// P5: `2tasin(ka)` heißt nicht stillschweigend `2·t·asin(k·a)`.
#[test]
fn implizites_produkt_vor_sin_wird_nicht_zu_arcsin() {
    let e = ausdruck(
        "2*t*a*sin(k*a)/hbar",
        &[("a", "m"), ("hbar", "J s"), ("k", "m^-1"), ("t", "J")],
        "m/s",
    );
    let b = pruefe(&e, "2tasin(ka)/hbar");
    assert_ne!(b.ergebnis, Ergebnis::Einheit, "{b:?}");
    assert_eq!(b.ergebnis, Ergebnis::Unlesbar, "{b:?}");
    let m = b.meldung.unwrap();
    assert!(m.contains("t*a*sin") && m.contains("t*asin"), "{m}");
    // Mit Leerzeichen oder `*` ist es eindeutig.
    assert_eq!(ergebnis(&e, "2ta sin(ka)/hbar"), Ergebnis::Richtig);
    assert_eq!(ergebnis(&e, "2*t*a*sin(k*a)/hbar"), Ergebnis::Richtig);
    // Ohne deklariertes `a` bleibt `tasin` eindeutig `t·asin`.
    let f = ausdruck("t*asin(x)", &[("t", "J"), ("x", "1")], "J");
    assert_eq!(ergebnis(&f, "tasin(x)"), Ergebnis::Richtig);
}
