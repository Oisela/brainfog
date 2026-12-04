//! Test-Vault additions for v0.7 (`docs/versionen/v0.7.md`, „Test-Vault“): the Elektrostatik
//! script with an outline and two figures, a short second script in another Cortex, exercise
//! sheet 5 as a PDF, a whiteboard without a Cortex, one with handwriting, and the task texts per
//! kind of explanation for the test list.

use std::path::Path;

use serde_json::{json, Value};

use crate::atomic::write_atomic;
use crate::objekte::{self, Typ};
use crate::{bretter, dateien, Error, Id, Result, Vault};

/// The second script, in its own Cortex (Quantenmechanik), for „anderes PDF per Suchleiste“.
pub const QM_SKRIPT: &str = "10-Quantenmechanik/Skriptum/Näherungsverfahren.pdf";
const QM_CORTEX: &str = "10-Quantenmechanik";
/// Exercise sheet 5; its parts point at pages of the Elektrostatik script.
pub const BLATT_5: &str = "09-Theoretische Physik III/Übungen/Übungsblatt 5.pdf";
/// Next to the vaults, for the list the user tests with (test points 13–22).
pub const AUFTRAEGE: &str = "Aufträge je Erklär-Art.md";

/// Chapters with their sections (title, first page).
type Gliederung<'a> = &'a [(&'a str, &'a [(&'a str, usize)])];

const ELEKTROSTATIK: Gliederung = &[
    (
        "Ladung und Coulomb-Gesetz",
        &[
            ("Elektrische Ladung", 1),
            ("Das Coulomb-Gesetz", 4),
            ("Superposition", 10),
        ],
    ),
    (
        "Das Gaußsche Gesetz",
        &[
            ("Elektrischer Fluss", 15),
            ("Gaußsches Gesetz", 19),
            ("Anwendungen: Kugel, Linie, Platte", 24),
        ],
    ),
    (
        "Potential und Kondensator",
        &[
            ("Elektrisches Potential", 31),
            ("Punktladung: Feld und Potential", 38),
            ("Kondensatoren und Feldenergie", 44),
        ],
    ),
];

const ELEKTROSTATIK_ZEILEN: &[(usize, &str)] = &[
    (
        1,
        "Elektrische Ladung ist gequantelt: Q = n e mit e = 1,602·10^-19 C.",
    ),
    (3, "Abb. 1.1 zeigt eine positive Punktladung."),
    (4, "Coulomb-Gesetz: F = Q1 Q2 / (4π ε0 r²)"),
    (
        10,
        "Superposition: Die Felder einzelner Ladungen addieren sich vektoriell.",
    ),
    (15, "Fluss durch eine Fläche: Φ = ∫ E · dA"),
    (
        19,
        "Gaußsches Gesetz: ∫ E · dA = Q / ε0 über jede geschlossene Fläche",
    ),
    (
        20,
        "Die Gaußsche Kugel (Abb. 2.1) schließt nur die Ladung Q ein.",
    ),
    (24, "Homogen geladene Vollkugel mit Radius R und Ladung Q:"),
    (24, "außen: E(r) = Q / (4π ε0 r²) für r > R"),
    (24, "innen: E(r) = Q r / (4π ε0 R³) für r < R"),
    (26, "Unendlich lange Linienladung: E(r) = λ / (2π ε0 r)"),
    (
        28,
        "Unendlich ausgedehnte Platte: E = σ / (2 ε0) auf beiden Seiten",
    ),
    (31, "Potential: φ(r) = - ∫ E · ds, Spannung U = φ(a) - φ(b)"),
    (38, "Punktladung: φ(r) = Q / (4π ε0 r)"),
    (42, "E(r) = Q / (4π ε0 r²)"),
    (42, "folgt aus E = - grad φ mit dem Potential von Seite 38."),
    (44, "Plattenkondensator: E = σ / ε0 zwischen den Platten"),
    (44, "Kapazität: C = Q / U = ε0 A / d"),
    (46, "Feldenergie: W = C U² / 2"),
];

const QM: Gliederung = &[
    (
        "Störungstheorie",
        &[("Ansatz", 1), ("Erste Ordnung", 2), ("Zweite Ordnung", 4)],
    ),
    (
        "Variationsverfahren",
        &[("Ritzsches Verfahren", 5), ("Wie gut ist die Näherung", 6)],
    ),
];

const QM_ZEILEN: &[(usize, &str)] = &[
    (1, "H = H0 + λ V mit kleinem λ; H0 ist exakt lösbar."),
    (2, "Energie in erster Ordnung: En(1) = <n|V|n>"),
    (3, "Beispiel: anharmonischer Oszillator mit V = α x^4"),
    (3, "E0(1) = 3 α hbar² / (4 m² ω²)"),
    (4, "En(2) = Σ |<m|V|n>|² / (En - Em), Summe über m ≠ n"),
    (5, "E0 ≤ <ψ|H|ψ> / <ψ|ψ> für jedes ψ"),
    (6, "Der Fehler der Energie ist quadratisch im Fehler von ψ."),
];

const BLATT_5_ZEILEN: &[(usize, &str)] = &[
    (
        1,
        "Theoretische Physik III, Elektrostatik. Abgabe in einer Woche.",
    ),
    (1, ""),
    (
        1,
        "Aufgabe 1: Homogen geladene Vollkugel (Skriptum 2.3, Seite 24)",
    ),
    (
        1,
        "Angaben: Radius R = 5 cm, Ladung Q = 2 nC, ε0 = 8,85·10^-12 F/m.",
    ),
    (
        1,
        "a) Bestimmen Sie mit dem Gaußschen Gesetz das Feld E(r) für r > R.",
    ),
    (1, "b) Bestimmen Sie das Feld E(r) für r < R."),
    (
        1,
        "c) Skizzieren Sie E(r) und berechnen Sie E an der Oberfläche.",
    ),
    (
        1,
        "Hinweis: Innen schließt die Gaußsche Kugel nur die Ladung Q r³ / R³ ein.",
    ),
    (1, ""),
    (
        1,
        "Aufgabe 2: Unendlich lange Linienladung (Skriptum 2.3, Seite 26)",
    ),
    (1, "Angaben: Linienladungsdichte λ = 1 nC/m."),
    (1, "a) Bestimmen Sie E(r) mit einem Gaußschen Zylinder."),
    (
        1,
        "b) Berechnen Sie die Spannung zwischen r1 = 1 cm und r2 = 10 cm.",
    ),
    (2, "Aufgabe 3: Plattenkondensator (Skriptum 3.3, Seite 44)"),
    (
        2,
        "Angaben: Fläche A = 100 cm², Abstand d = 1 mm, Spannung U = 100 V.",
    ),
    (
        2,
        "a) Bestimmen Sie das Feld zwischen den Platten (zwei Platten, Seite 28).",
    ),
    (2, "b) Berechnen Sie die Kapazität C."),
    (2, "c) Berechnen Sie die gespeicherte Energie W."),
];

/// The Elektrostatik script (48 pages): outline of chapters 1–3, a raster figure on page 3, a
/// drawn figure on page 20, and `E(r) = Q / (4π ε0 r²)` on page 42.
pub(super) fn elektrostatik() -> Vec<u8> {
    skript(
        "Elektrostatik",
        48,
        ELEKTROSTATIK,
        ELEKTROSTATIK_ZEILEN,
        |nr| match nr {
            3 => [
                b"q 64 0 0 64 72 560 cm /Im1 Do Q\n".to_vec(),
                zeile(540, 10, "Abb. 1.1: Punktladung"),
            ]
            .concat(),
            20 => [
                format!(
                    "q 1.5 w [6 4] 0 d {} S [] 0 d {} f {} S Q\n",
                    kreis(200.0, 560.0, 80.0),
                    kreis(200.0, 560.0, 6.0),
                    // Field lines from the charge through the sphere.
                    "200 570 m 200 670 l 200 550 m 200 450 l 210 560 m 310 560 l 190 560 m 90 560 l"
                )
                .into_bytes(),
                zeile(430, 10, "Abb. 2.1: Gaußsche Kugel um eine Punktladung Q"),
            ]
            .concat(),
            _ => Vec::new(),
        },
    )
}

/// What `datei_vaults` adds for v0.7, after v0.6: the second script with its Cortex on, sheet 5,
/// the two whiteboards and the task texts.
pub(super) fn datei_vaults(gedaechtnis: &Vault, ort: &Path) -> Result<()> {
    let a = ort.join("vault-a");
    write_atomic(
        &a.join(QM_SKRIPT),
        &skript("Näherungsverfahren", 6, QM, QM_ZEILEN, |_| Vec::new()),
    )?;
    write_atomic(
        &a.join(BLATT_5),
        &skript("Übungsblatt 5", 2, &[], BLATT_5_ZEILEN, |_| Vec::new()),
    )?;
    write_atomic(
        &ort.join(AUFTRAEGE),
        include_bytes!("auftraege-erklaer-arten.md"),
    )?;
    let vault = dateien::vaults(gedaechtnis)?
        .into_iter()
        .find(|d| d.pfad.is_some())
        .ok_or_else(|| Error::Rejected("Vault A ist nicht eingerichtet.".into()))?
        .id;
    dateien::einlesen(gedaechtnis, vault)?;
    dateien::schalter_setzen(
        gedaechtnis,
        vault,
        QM_CORTEX,
        dateien::Schalter::Cortex,
        true,
    )?;
    whiteboards(gedaechtnis)
}

/// One whiteboard without a Cortex (Optik has none, test 47) and one with handwriting and
/// scribbles over a tutor's block (for „Aufräumen“). Both carry their `thema`, as a tutor's
/// would (lesson from 0.6: the topic decides the Cortex).
fn whiteboards(vault: &Vault) -> Result<()> {
    let jetzt = chrono::Local::now().fixed_offset();
    let thema = |titel: &str| -> Result<String> {
        objekte::list(vault, Typ::Thema)?
            .0
            .into_iter()
            .find(|t| t.titel() == titel)
            .and_then(|t| t.id())
            .map(|id| id.to_string())
            .ok_or_else(|| Error::Rejected(format!("Thema „{titel}“ fehlt.")))
    };
    let ohne = bretter::whiteboards::anlegen_frei(
        vault,
        "Polarisation durch Reflexion",
        Some(&thema("Brewster-Winkel")?),
        jetzt,
    )?;
    bretter::anhaengen_alle(
        vault,
        &ohne.id,
        vec![tutor(
            1,
            "Unter dem Brewster-Winkel ist das reflektierte Licht ganz polarisiert.",
            json!({"art": "rechnung", "x": 4, "y": 4, "b": 44, "titel": "Brewster-Winkel",
                   "zeilen": [{"links": "$\\tan\\theta_B$", "zeichen": "=", "rechts": "$n_2 / n_1$",
                               "warum": "reflektierter und gebrochener Strahl senkrecht"}]}),
        )],
        jetzt,
    )?;

    let hand = bretter::whiteboards::anlegen_frei(
        vault,
        "Meine Rechnung zur Vollkugel",
        Some(&thema("Gaußsches Gesetz")?),
        jetzt,
    )?;
    let mut ereignisse = vec![tutor(
        1,
        "Für die Vollkugel innen zählt nur die eingeschlossene Ladung.",
        json!({"art": "rechnung", "x": 4, "y": 4, "b": 40, "titel": "Vollkugel innen",
               "zeilen": [
                   {"links": "$4\\pi r^2 E(r)$", "zeichen": "=", "rechts": "$\\frac{Q r^3}{\\varepsilon_0 R^3}$", "warum": "Gauß"},
                   {"links": "$E(r)$", "zeichen": "=", "rechts": "$\\frac{Q r}{4\\pi\\varepsilon_0 R^3}$"}]}),
    )];
    // Four lines of "handwriting" next to it, a scribble over the second, a circle round the
    // result and an arrow to it, as a learner leaves them; the tutor tidies them up later.
    let mut striche: Vec<Vec<[f64; 2]>> = (0..4)
        .map(|z| schrift(50.0, 6.0 + 6.0 * z as f64, 30.0 - 4.0 * z as f64))
        .collect();
    striche.push(gekritzel(50.0, 12.0, 26.0));
    striche.push(kreis_punkte(68.0, 24.0, 7.0));
    striche.push(vec![[44.0, 30.0], [52.0, 26.0], [61.0, 24.5]]);
    ereignisse.extend(striche.into_iter().map(|punkte| {
        ereignis(json!({"art": "brett_lege", "wer": "ich",
                        "element": {"art": "strich", "id": Id::new().to_string(), "punkte": punkte}}))
    }));
    ereignisse.push(ereignis(json!({"art": "brett_lege", "wer": "ich",
        "element": {"art": "text", "id": Id::new().to_string(), "x": 50, "y": 34,
                    "text": "warum r³/R³ ??"}})));
    bretter::anhaengen_alle(vault, &hand.id, ereignisse, jetzt)?;
    Ok(())
}

fn tutor(schritt: u32, satz: &str, mut element: Value) -> crate::log::Event {
    element["id"] = Id::new().to_string().into();
    ereignis(
        json!({"art": "brett_lege", "schritt": schritt, "wer": "tutor", "satz": satz,
                    "element": element}),
    )
}

fn ereignis(wert: Value) -> crate::log::Event {
    match wert {
        Value::Object(map) => map,
        _ => unreachable!("board event literals are JSON objects"),
    }
}

/// A wavy line like a written line of text, `laenge` long.
fn schrift(x: f64, y: f64, laenge: f64) -> Vec<[f64; 2]> {
    (0..=(laenge * 2.0) as usize)
        .map(|i| {
            let t = i as f64 / 2.0;
            runde([x + t, y + 0.8 * (t * 2.1).sin() + 0.3 * (t * 5.3).cos()])
        })
        .collect()
}

/// A zigzag crossing out a line.
fn gekritzel(x: f64, y: f64, laenge: f64) -> Vec<[f64; 2]> {
    (0..=(laenge as usize))
        .map(|i| runde([x + i as f64, y + if i % 2 == 0 { -1.2 } else { 1.2 }]))
        .collect()
}

fn kreis_punkte(x: f64, y: f64, r: f64) -> Vec<[f64; 2]> {
    (0..=24)
        .map(|i| {
            let w = std::f64::consts::TAU * i as f64 / 24.0;
            runde([x + 1.4 * r * w.cos(), y + r * w.sin()])
        })
        .collect()
}

/// Points on tenths of a unit, as the pen stores them (`docs/format/whiteboard.md`).
fn runde(p: [f64; 2]) -> [f64; 2] {
    p.map(|v| (v * 10.0).round() / 10.0)
}

/// A PDF script: `seiten` A4 pages, each with a heading (section and page), the `zeilen` of its
/// page below, `extra` drawing operators, and an outline from `gliederung` (none if empty).
fn skript(
    titel: &str,
    seiten: usize,
    gliederung: Gliederung,
    zeilen: &[(usize, &str)],
    extra: impl Fn(usize) -> Vec<u8>,
) -> Vec<u8> {
    // 1 catalog, 2 pages, 3 Helvetica, 4 Symbol, 5 image, then page and content per page.
    let seite_obj = |nr: usize| 6 + 2 * (nr - 1);
    let wurzel = seite_obj(seiten + 1);
    let mut bild: Vec<u8> = (0..256)
        .map(|i: i32| match (i % 16 - 8).pow(2) + (i / 16 - 8).pow(2) {
            0..=4 => 20,
            5..=25 => 120,
            _ => 235,
        })
        .collect();
    bild = [
        format!(
            "<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceGray \
             /BitsPerComponent 8 /Length {} >>\nstream\n",
            bild.len()
        )
        .into_bytes(),
        bild,
        b"\nendstream".to_vec(),
    ]
    .concat();
    let gliederung_ein = if gliederung.is_empty() {
        String::new()
    } else {
        format!(" /Outlines {wurzel} 0 R /PageMode /UseOutlines")
    };
    let mut objekte = vec![
        format!("<< /Type /Catalog /Pages 2 0 R{gliederung_ein} >>").into_bytes(),
        format!(
            "<< /Type /Pages /Kids [{}] /Count {seiten} >>",
            (1..=seiten)
                .map(|nr| format!("{} 0 R", seite_obj(nr)))
                .collect::<Vec<_>>()
                .join(" ")
        )
        .into_bytes(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
            .to_vec(),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Symbol >>".to_vec(),
        bild,
    ];
    // Section numbers and first pages, to head every page with the section it belongs to.
    let abschnitte: Vec<(String, &str, usize)> = gliederung
        .iter()
        .enumerate()
        .flat_map(|(k, (_, ab))| {
            ab.iter()
                .enumerate()
                .map(move |(j, (t, s))| (format!("{}.{}", k + 1, j + 1), *t, *s))
        })
        .collect();
    for nr in 1..=seiten {
        let kopf = match abschnitte.iter().rev().find(|(_, _, s)| *s <= nr) {
            Some((n, t, _)) => format!("{titel}, {n} {t} - Seite {nr}"),
            None => format!("{titel} - Seite {nr}"),
        };
        let mut inhalt = zeile(780, 14, &kopf);
        let kapitel = gliederung.iter().position(|(_, ab)| ab[0].1 == nr);
        let texte = kapitel
            .map(|k| format!("Kapitel {}: {}", k + 1, gliederung[k].0))
            .into_iter()
            .chain(
                zeilen
                    .iter()
                    .filter(|(s, _)| *s == nr)
                    .map(|(_, z)| z.to_string()),
            );
        for (i, z) in texte.enumerate() {
            inhalt.extend(zeile(740 - 20 * i, 12, &z));
        }
        inhalt.extend(extra(nr));
        objekte.push(
            format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font \
                 << /F1 3 0 R /F2 4 0 R >> /XObject << /Im1 5 0 R >> >> /Contents {} 0 R >>",
                seite_obj(nr) + 1
            )
            .into_bytes(),
        );
        objekte.push(
            [
                format!("<< /Length {} >>\nstream\n", inhalt.len()).into_bytes(),
                inhalt,
                b"\nendstream".to_vec(),
            ]
            .concat(),
        );
    }
    if !gliederung.is_empty() {
        objekte.extend(gliederung_objekte(gliederung, wurzel, seite_obj));
    }
    super::pdf_aus(&objekte)
}

/// The outline objects from `wurzel` on: the root, then each chapter followed by its sections,
/// all open, each pointing at its first page.
fn gliederung_objekte(
    gliederung: Gliederung,
    wurzel: usize,
    seite_obj: impl Fn(usize) -> usize,
) -> Vec<Vec<u8>> {
    let mut naechste = wurzel + 1;
    let kapitel: Vec<usize> = gliederung
        .iter()
        .map(|(_, ab)| {
            let n = naechste;
            naechste += 1 + ab.len();
            n
        })
        .collect();
    let alle = naechste - wurzel - 1;
    let nachbarn = |i: usize, n: usize, nummer: &dyn Fn(usize) -> usize| {
        let mut s = String::new();
        if i > 0 {
            s.push_str(&format!(" /Prev {} 0 R", nummer(i - 1)));
        }
        if i + 1 < n {
            s.push_str(&format!(" /Next {} 0 R", nummer(i + 1)));
        }
        s
    };
    let mut out = vec![format!(
        "<< /Type /Outlines /First {} 0 R /Last {} 0 R /Count {alle} >>",
        kapitel[0],
        kapitel[kapitel.len() - 1]
    )
    .into_bytes()];
    for (k, (titel, ab)) in gliederung.iter().enumerate() {
        let n = kapitel[k];
        out.push(
            format!(
                "<< /Title {} /Parent {wurzel} 0 R /Dest [{} 0 R /Fit] /First {} 0 R /Last {} 0 R \
                 /Count {}{} >>",
                text_hex(&format!("{} {titel}", k + 1)),
                seite_obj(ab[0].1),
                n + 1,
                n + ab.len(),
                ab.len(),
                nachbarn(k, kapitel.len(), &|i| kapitel[i])
            )
            .into_bytes(),
        );
        for (j, (t, s)) in ab.iter().enumerate() {
            out.push(
                format!(
                    "<< /Title {} /Parent {n} 0 R /Dest [{} 0 R /Fit]{} >>",
                    text_hex(&format!("{}.{} {t}", k + 1, j + 1)),
                    seite_obj(*s),
                    nachbarn(j, ab.len(), &|i| n + 1 + i)
                )
                .into_bytes(),
            );
        }
    }
    out
}

/// A PDF text string in UTF-16BE, so umlauts in outline titles survive every reader.
fn text_hex(s: &str) -> String {
    let hex: String = s.encode_utf16().map(|u| format!("{u:04X}")).collect();
    format!("<FEFF{hex}>")
}

/// Greek letters and signs the Helvetica of WinAnsi lacks, by their code in the Symbol font.
const SYMBOL: &[(char, u8)] = &[
    ('π', b'p'),
    ('ε', b'e'),
    ('λ', b'l'),
    ('σ', b's'),
    ('φ', b'f'),
    ('Φ', b'F'),
    ('α', b'a'),
    ('ω', b'w'),
    ('ψ', b'y'),
    ('Σ', b'S'),
    ('∫', 0xF2),
    ('≠', 0xB9),
    ('≤', 0xA3),
];

/// A line of text at height `y`: what [`SYMBOL`] names from the Symbol font (F2), the rest in
/// Latin-1, which is WinAnsi from 0xA0 on (F1). Other characters become `?`.
fn zeile(y: usize, groesse: usize, text: &str) -> Vec<u8> {
    let mut laeufe: Vec<(u8, Vec<u8>)> = Vec::new();
    for c in text.chars() {
        let (font, b) = match SYMBOL.iter().find(|(g, _)| *g == c) {
            Some(&(_, b)) => (2, b),
            None => (1, u8::try_from(u32::from(c)).unwrap_or(b'?')),
        };
        match laeufe.last_mut() {
            Some((f, lauf)) if *f == font => lauf.push(b),
            _ => laeufe.push((font, vec![b])),
        }
    }
    let mut out = format!("BT 72 {y} Td").into_bytes();
    for (font, lauf) in laeufe {
        out.extend(format!(" /F{font} {groesse} Tf (").bytes());
        for b in lauf {
            if matches!(b, b'(' | b')' | b'\\') {
                out.push(b'\\');
            }
            out.push(b);
        }
        out.extend(b") Tj");
    }
    out.extend(b" ET\n");
    out
}

/// A circle path of four Bézier curves around (`x`, `y`).
fn kreis(x: f64, y: f64, r: f64) -> String {
    let k = 0.5523 * r;
    format!(
        "{} {y} m {} {} {} {} {x} {} c {} {} {} {} {} {y} c {} {} {} {} {x} {} c {} {} {} {} {} {y} c",
        x + r,
        x + r,
        y + k,
        x + k,
        y + r,
        y + r,
        x - k,
        y + r,
        x - r,
        y + k,
        x - r,
        x - r,
        y - k,
        x - k,
        y - r,
        y - r,
        x + k,
        y - r,
        x + r,
        y - k,
        x + r
    )
}
