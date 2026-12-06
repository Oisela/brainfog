//! The kinds of explaining (0.7): the tutor names the kind and delivers the content, the order
//! of what shows comes from here (fixed blocks instead of long instructions, Decided 16. 11.).
//! One table for the check of a block, for the schema of `brett_block` and for the app, which
//! plays by `art` and `teil`. See `docs/format/whiteboard.md`, „Erklär-Arten“.

use serde::{Deserialize, Serialize};

/// How a block explains. The names are the user's (`docs/versionen/v0.7.md`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "ErklaerArt.ts"))]
pub enum ErklaerArt {
    Rechnen,
    FormelLesen,
    WasIstDas,
    Bewegung,
    Zusammenhang,
    GraphLesen,
    Vergleich,
    SatzBeweis,
    Naeherung,
    RoterFaden,
    Zusammenfassen,
}

/// How exact a block is. `streng` also says when a formula holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Genauigkeit.ts"))]
pub enum Genauigkeit {
    Kurz,
    Normal,
    Streng,
}

/// One part of a kind: its key in `schritte[].teil` and what it is, for the tutor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Teil {
    pub key: &'static str,
    pub was: &'static str,
    /// Must be there with `genauigkeit: streng`.
    pub streng: bool,
    /// Must be there in every block of its kind.
    pub immer: bool,
}

/// One kind as the catalogue has it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Eintrag {
    pub art: ErklaerArt,
    pub key: &'static str,
    pub titel: &'static str,
    pub wann: &'static str,
    /// The fixed order.
    pub teile: &'static [Teil],
}

const fn t(key: &'static str, was: &'static str) -> Teil {
    Teil {
        key,
        was,
        streng: false,
        immer: false,
    }
}

const fn immer(key: &'static str, was: &'static str) -> Teil {
    Teil {
        key,
        was,
        streng: false,
        immer: true,
    }
}

/// The kinds, each with its parts in the fixed order of the designs (`erklaeren/index.html`).
pub const KATALOG: &[Eintrag] = &[
    Eintrag {
        art: ErklaerArt::Rechnen,
        key: "rechnen",
        titel: "Rechnen",
        wann: "exakt umformen, integrieren, ableiten",
        teile: &[
            t(
                "voraussetzungen",
                "Raum, reell oder komplex, Bereiche: zuerst",
            ),
            t("start", "womit die Rechnung beginnt"),
            t("nebenrechnung", "ausgelagert, eigene Kachel"),
            t("einsetzen", "die Nebenrechnung einsetzen"),
            t("kuerzen", "kürzen, Zeiger `streichen`"),
            t("bedingung", "eine Bedingung anwenden"),
            t("ergebnis", "das Ergebnis, gerahmt"),
        ],
    },
    Eintrag {
        art: ErklaerArt::FormelLesen,
        key: "formel_lesen",
        titel: "Formel lesen",
        wann: "was bedeutet diese Formel",
        teile: &[
            t("formel", "die Formel"),
            t("teile", "jeden Teil benennen"),
            t("skizze", "Skizze dazu"),
            t("vorzeichen", "Vorzeichen erklären"),
            t("spezialfall", "ein Spezialfall"),
            Teil {
                key: "gilt",
                was: "wann gilt das",
                streng: true,
                immer: false,
            },
        ],
    },
    Eintrag {
        art: ErklaerArt::WasIstDas,
        key: "was_ist_das",
        titel: "Was ist das",
        wann: "eine Sache verstehen, etwa den k-Vektor",
        teile: &[
            t("skizze", "Skizze zuerst"),
            t("teile", "Teile beschriften"),
            t("formel", "die Formel, in der es vorkommt"),
            t(
                "dreid",
                "bei Räumlichem (Feld, Welle, Körper, Vektor im Raum): dasselbe in 3D zum Drehen direkt neben der Skizze (Kachel `dreid`, mindestens 28×24)",
            ),
            t("veraendern", "dann verändern (Regler oder zweites Bild)"),
        ],
    },
    Eintrag {
        art: ErklaerArt::Bewegung,
        key: "bewegung",
        titel: "Bewegung",
        wann: "etwas ändert sich mit der Zeit (Welle, Schwingung, Bahn)",
        teile: &[
            t("standbild", "Standbild"),
            // Pflicht: the subscription showed a standing wave as a graph with a slider (Z1d, 23).
            immer(
                "animation",
                "Animation, die von selbst läuft: applet oder tafel",
            ),
            t("teile", "die Teile einzeln verfolgen"),
            t("formel", "die Formel"),
            t("zuordnung", "welcher Teil der Formel welche Bewegung macht"),
            t("regler", "Regler"),
        ],
    },
    Eintrag {
        art: ErklaerArt::Zusammenhang,
        key: "zusammenhang",
        titel: "Zusammenhang",
        wann: "wie mehrere Dinge zusammenhängen",
        teile: &[
            immer(
                "kachel",
                "erste Kachel, später je Verbindung die nächste, als Raster (`neben`/`unter`), gleiche Farbe für dasselbe",
            ),
            t("aenderung", "markieren, was sich ändert"),
            immer(
                "pfeil",
                "bleibender Pfeil in `verbinde` (mit `text`) zur nächsten Kachel, nie nur als `zeiger`",
            ),
            immer("muster", "am Schluss das Muster"),
        ],
    },
    Eintrag {
        art: ErklaerArt::GraphLesen,
        key: "graph_lesen",
        titel: "Graph lesen",
        wann: "was sagt diese Kurve",
        teile: &[
            t("achsen", "Achsen mit Größen"),
            t("kurve", "die Kurve"),
            t("stelle", "eine feste Stelle"),
            t("veraendern", "dann verändern"),
            t("rand", "Verhalten am Rand"),
            t("formel", "zuletzt die Formel"),
        ],
    },
    Eintrag {
        art: ErklaerArt::Vergleich,
        key: "vergleich",
        titel: "Vergleich",
        wann: "zwei Dinge nebeneinander",
        teile: &[
            t("kopf", "Kopfzeile"),
            t("zeile", "Zeile für Zeile"),
            t("kern", "die eine Zeile markieren, aus der alles folgt"),
        ],
    },
    Eintrag {
        art: ErklaerArt::SatzBeweis,
        key: "satz_beweis",
        titel: "Satz und Beweis",
        wann: "ein Satz mit Voraussetzungen",
        teile: &[
            t("satz", "Satz mit Voraussetzungen"),
            t("idee", "die Idee in einem Satz"),
            t("beweis", "Beweis Zeile für Zeile"),
            t(
                "voraussetzung",
                "markieren, wo welche Voraussetzung gebraucht wird",
            ),
            t("schluss", "Schluss"),
        ],
    },
    Eintrag {
        art: ErklaerArt::Naeherung,
        key: "naeherung",
        titel: "Näherung",
        wann: "ein Term fällt weg, weil er klein ist; wird exakt umgeformt, ist es `rechnen`",
        teile: &[
            t("klein", "zuerst: was ist klein"),
            t("exakt", "die exakte Formel"),
            t("reihe", "die Reihe als Nebenrechnung"),
            t("einsetzen", "einsetzen"),
            t("streichen", "wegstreichen, was winzig ist"),
            t("deuten", "das Ergebnis deuten"),
            t("guete", "zuletzt: wie gut ist das"),
        ],
    },
    Eintrag {
        art: ErklaerArt::RoterFaden,
        key: "roter_faden",
        titel: "Roter Faden",
        wann: "eine lange Herleitung über mehrere Seiten",
        teile: &[
            t("ueberblick", "zuerst alle Stationen im Überblick"),
            t(
                "station",
                "eine Station öffnen; erklärt wird sie in einem eigenen Block ihrer Art",
            ),
            t("abhaken", "abhaken, zur nächsten"),
        ],
    },
    // The close (`lehren/`, Zusammenfassen): every part has its colour and fixed place in the
    // app, so none may be left out.
    Eintrag {
        art: ErklaerArt::Zusammenfassen,
        key: "zusammenfassen",
        titel: "Zusammenfassen",
        wann: "am Schluss, nach der schönen Lösung",
        teile: &[
            immer(
                "weg",
                "der Weg als eine Zeile `A → B → C`, die Sackgasse mit ✗ davor",
            ),
            immer("formeln", "die Formeln zum Mitnehmen"),
            immer("erkenntnisse", "zwei bis drei Erkenntnisse"),
            immer("falsch", "was falsch lief oder falsch verstanden war"),
            immer("gedankenbild", "das Gedankenbild, das geholfen hat"),
        ],
    },
];

pub fn eintrag(art: ErklaerArt) -> &'static Eintrag {
    KATALOG
        .iter()
        .find(|e| e.art == art)
        .expect("every kind stands in the catalogue (test)")
}

/// The catalogue as the tutor reads it in the schema of `brett_block`: one line per kind, `*` a
/// part every block of its kind needs, `!` one `streng` needs (the core refuses without them).
/// What a part is stands only where its name does not say it already (PA6: every word is read
/// before the first one he hears).
pub fn fuer_tutor() -> String {
    KATALOG
        .iter()
        .map(|e| {
            let teile: Vec<String> = e
                .teile
                .iter()
                .map(|t| {
                    let pflicht = match (t.streng, t.immer) {
                        (_, true) => "*",
                        (true, _) => "!",
                        _ => "",
                    };
                    if t.was.chars().count() < KURZ_GENUG {
                        format!("{}{pflicht}", t.key)
                    } else {
                        format!("{}{pflicht} ({})", t.key, t.was)
                    }
                })
                .collect();
            format!("{} – {}: {}", e.key, e.wann, teile.join(", "))
        })
        .collect::<Vec<_>>()
        .join("; ")
}

/// A description this short says no more than the name of its part.
const KURZ_GENUG: usize = 20;

/// Words of a request that name its kind, matched on whole words of [`woerter`]: a leading space
/// marks a word start, a trailing one a word end, `.` any punctuation. The kind is forced only when
/// exactly one kind is named (Main, 18. 11.: rather too seldom than wrong; code before AI).
const WORAN: &[(ErklaerArt, &[&str])] = &[
    (
        ErklaerArt::Vergleich,
        &[
            " unterschied ",
            " unterschiede ",
            " vergleich",
            " im gegensatz ",
        ],
    ),
    (
        ErklaerArt::RoterFaden,
        &[
            " führ mich durch ",
            " führe mich durch ",
            " roter faden ",
            " roten faden ",
            " ganze herleitung ",
            " ganzen herleitung ",
        ],
    ),
    (
        ErklaerArt::Naeherung,
        &[
            " näherung",
            " genähert ",
            "≈",
            " klein ist ",
            " klein sind ",
            " für kleine ",
        ],
    ),
    (
        ErklaerArt::SatzBeweis,
        &[
            " beweis",
            " zeig dass ",
            " zeig . dass ",
            " zeige dass ",
            " zeige . dass ",
        ],
    ),
    (ErklaerArt::Rechnen, &[" rechne", " berechne"]),
    (
        ErklaerArt::GraphLesen,
        &[" graph", " diagramm", " kurve ", " kurven "],
    ),
    // „wie ein Wellenpaket läuft.“ ends its clause with the verb; „wie läuft der Versuch ab“
    // asks for a procedure.
    (
        ErklaerArt::Bewegung,
        &[
            " bewegung ",
            " bewegt ",
            " schwingt ",
            " mit der zeit ",
            " animation",
            " läuft . ",
        ],
    ),
    (
        ErklaerArt::Zusammenhang,
        &[" zusammenh", " wie hängen ", " hängen zusammen "],
    ),
    (ErklaerArt::FormelLesen, &[" formel ", " formeln "]),
];

/// „Was ist der Unterschied“ is a comparison: „was ist“ names a kind only when nothing else does.
const WAS_IST: &[&str] = &[" was ist ", " was sind ", " was bedeutet "];

/// The request as lower-case words between single spaces, punctuation as ` . `.
fn woerter(t: &str) -> String {
    let t: String = t
        .to_lowercase()
        .chars()
        .map(|c| match c {
            c if c.is_alphanumeric() || c == '≈' => c.to_string(),
            '.' | ',' | ';' | ':' | '?' | '!' => " . ".into(),
            _ => " ".into(),
        })
        .collect();
    format!(" {} ", t.split_whitespace().collect::<Vec<_>>().join(" "))
}

/// The kind a request asks for, if its words name exactly one. Never for the app's `Weiter: …`.
pub fn aus_auftrag(auftrag: &str) -> Option<&'static Eintrag> {
    if auftrag.trim_start().starts_with("Weiter:") {
        return None;
    }
    let a = woerter(auftrag);
    // Summing up has its own block (`zusammenfassen`), whatever it sums up (#592, Soll 3).
    if a.contains(" zusammenfass") || (a.contains(" fass") && a.contains(" zusammen ")) {
        return None;
    }
    let mut arten = WORAN
        .iter()
        .filter(|(_, w)| w.iter().any(|w| a.contains(w)));
    let art = match (arten.next(), arten.next()) {
        (Some((art, _)), None) => *art,
        (None, _) if WAS_IST.iter().any(|w| a.contains(w)) => ErklaerArt::WasIstDas,
        _ => return None,
    };
    Some(eintrag(art))
}

/// Steps of a block with `genauigkeit: kurz` at most (Z1d, test point 25: „kurz“ had 7 of 8).
pub const MAX_KURZ: usize = 4;

/// [`MAX_KURZ`], unless the kind always needs more parts (`zusammenfassen`: five).
pub fn max_kurz(e: &Eintrag) -> usize {
    MAX_KURZ.max(e.teile.iter().filter(|t| t.immer).count())
}

/// `kurz` has at most `grenze` steps; one rule for blocks with and without a kind.
pub fn pruefe_kurz(
    genauigkeit: Option<Genauigkeit>,
    n: usize,
    grenze: usize,
) -> Result<(), String> {
    if genauigkeit == Some(Genauigkeit::Kurz) && n > grenze {
        return Err(format!(
            "`schritte`: Bei `genauigkeit: kurz` höchstens {grenze} Schritte, nicht {n}."
        ));
    }
    Ok(())
}

/// Short words that may stand between the request's verb and a wish: „Erklär mir das ganz kurz“.
const FUELL: &[&str] = &[
    "mir", "uns", "du", "es", "das", "bitte", "mal", "noch", "nochmal", "einmal", "ganz", "sehr",
];

/// How exact a request asks for, if its words name exactly one of the three. A wish is said to
/// the tutor: right after the verb that opens a clause („Erklär mir kurz …“, „Kannst du das kurz
/// …“) or as a clause of its own („Kurz bitte.“). Deeper in a clause the word is physics: „kurz
/// nachdem der Schalter …“, „streng monoton“, „normal zu der Ebene“ (Prüfer, fourth round: a
/// list of the words after it never ends).
pub fn genauigkeit_aus_auftrag(auftrag: &str) -> Option<Genauigkeit> {
    let a = woerter(auftrag);
    let saetze: Vec<Vec<&str>> = a
        .split(" . ")
        .map(|s| s.split_whitespace().collect())
        .collect();
    let fuell = |w: &[&str]| w.iter().all(|w| FUELL.contains(w));
    let gemeint = |wort: &str| {
        saetze.iter().any(|s| {
            s.iter().enumerate().any(|(i, w)| {
                *w == wort && ((i > 0 && fuell(&s[1..i])) || (fuell(&s[..i]) && fuell(&s[i + 1..])))
            })
        })
    };
    let mut g = [
        (Genauigkeit::Kurz, "kurz"),
        (Genauigkeit::Normal, "normal"),
        (Genauigkeit::Streng, "streng"),
    ]
    .into_iter()
    .filter(|(_, w)| gemeint(w));
    match (g.next(), g.next()) {
        (Some((g, _)), None) => Some(g),
        _ => None,
    }
}

/// What the free tutor is told about a request on the whiteboard, computed here: the kind of
/// its first block, and a new whiteboard for a new topic (Z1b, test points 13–22 and 26). Empty
/// when the request names neither.
pub fn auftrag_hinweis(auftrag: &str) -> String {
    let mut t = String::new();
    if let Some(e) = aus_auftrag(auftrag) {
        t.push_str(&format!(
            "Erklär-Art aus dem Auftrag: `{}` ({}). Dein erster Block nimmt sie, gleich in dieser Antwort, ohne Rückfrage vorher.",
            e.key, e.titel
        ));
        if e.art == ErklaerArt::RoterFaden {
            t.push_str(" Der Überblick aller Stationen ist dieser Block, kein Plan im Chat.");
        }
        t.push('\n');
    }
    if let Some(g) = genauigkeit_aus_auftrag(auftrag) {
        let wie = match g {
            Genauigkeit::Kurz => format!(
                "höchstens {} Schritte, ohne `gilt`",
                aus_auftrag(auftrag).map_or(MAX_KURZ, max_kurz)
            ),
            Genauigkeit::Normal => "ohne `gilt`".into(),
            Genauigkeit::Streng => "mit `gilt`: wann die Formel gilt".into(),
        };
        let key = serde_json::to_value(g).unwrap_or_default();
        t.push_str(&format!(
            "Genauigkeit aus dem Auftrag: `genauigkeit: {}`, {wie}.\n",
            key.as_str().unwrap_or_default()
        ));
    }
    if auftrag.to_lowercase().contains("neues thema") {
        t.push_str("Neues Thema: Dein erster Block geht mit `neues_whiteboard: true` auf ein neues Whiteboard.\n");
    }
    t
}

/// Checks the parts of the steps of a block of this kind, in the order of the steps: every step
/// names a part of the kind, and a part shows for the first time only after the ones before it in
/// the catalogue that show at all. Coming back to an earlier part is allowed (one connection after
/// the other, a second side calculation). The message names step and field.
pub fn pruefe_teile(
    art: ErklaerArt,
    genauigkeit: Option<Genauigkeit>,
    teile: &[Option<&str>],
) -> Result<(), String> {
    let e = eintrag(art);
    let folge = || {
        let keys: Vec<&str> = e.teile.iter().map(|t| t.key).collect();
        format!("Reihenfolge bei `{}`: {}.", e.key, keys.join(", "))
    };
    let mut weit = 0;
    for (i, teil) in teile.iter().enumerate() {
        let Some(teil) = teil else {
            return Err(format!(
                "`schritte[{i}].teil` fehlt: Ein Block mit `art` sagt je Schritt, welcher Teil es ist. {}",
                folge()
            ));
        };
        let Some(pos) = e.teile.iter().position(|t| t.key == *teil) else {
            return Err(format!(
                "`schritte[{i}].teil` „{teil}“ gibt es bei `{}` nicht. {}",
                e.key,
                folge()
            ));
        };
        let neu = !teile[..i].contains(&Some(*teil));
        // A later block of the red thread ticks one station off and opens the next (test point 22).
        let naechste = e.art == ErklaerArt::RoterFaden && *teil == "station";
        if neu && pos < weit && !naechste {
            return Err(format!(
                "`schritte[{i}].teil` `{teil}` kommt zu spät, `{}` war schon dran. {}",
                e.teile[weit].key,
                folge()
            ));
        }
        weit = weit.max(pos);
    }
    if let Some(t) = e
        .teile
        .iter()
        .find(|t| t.immer && !teile.contains(&Some(t.key)))
    {
        return Err(format!(
            "`schritte`: Zu `{}` gehört der Teil `{}` ({}). {}",
            e.key,
            t.key,
            t.was,
            folge()
        ));
    }
    pruefe_kurz(genauigkeit, teile.len(), max_kurz(e))?;
    // When a formula holds is what makes `streng` stricter (test point 25).
    if genauigkeit != Some(Genauigkeit::Streng) {
        if let Some(t) = e
            .teile
            .iter()
            .find(|t| t.streng && teile.contains(&Some(t.key)))
        {
            return Err(format!(
                "`schritte`: Den Teil `{}` ({}) gibt es nur bei `genauigkeit: streng`.",
                t.key, t.was
            ));
        }
    }
    if genauigkeit == Some(Genauigkeit::Streng) {
        if let Some(t) = e
            .teile
            .iter()
            .find(|t| t.streng && !teile.contains(&Some(t.key)))
        {
            return Err(format!(
                "`schritte`: Bei `genauigkeit: streng` gehört zu `{}` der Teil `{}` ({}).",
                e.key, t.key, t.was
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_catalogue_has_the_eleven_kinds_under_their_serde_names() {
        assert_eq!(KATALOG.len(), 11);
        for e in KATALOG {
            assert_eq!(serde_json::to_value(e.art).unwrap(), e.key);
            assert_eq!(eintrag(e.art).key, e.key);
            let mut keys: Vec<&str> = e.teile.iter().map(|t| t.key).collect();
            keys.sort_unstable();
            keys.dedup();
            assert_eq!(keys.len(), e.teile.len(), "{}", e.key);
        }
        let text = fuer_tutor();
        assert!(text.contains("rechnen – exakt umformen"), "{text}");
        assert!(text.contains("gilt!"), "{text}");
        assert!(text.contains("ergebnis (das Ergebnis, gerahmt)"), "{text}");
        assert!(
            text.contains("teile, skizze"),
            "short ones are only named: {text}"
        );
    }

    #[test]
    fn parts_first_show_in_the_fixed_order_and_may_come_back() {
        let ok = |teile: &[&str]| {
            let teile: Vec<Option<&str>> = teile.iter().map(|t| Some(*t)).collect();
            pruefe_teile(ErklaerArt::Zusammenhang, None, &teile)
        };
        // One connection after the other, the pattern at the end.
        assert_eq!(
            ok(&[
                "kachel",
                "aenderung",
                "pfeil",
                "kachel",
                "aenderung",
                "pfeil",
                "muster"
            ]),
            Ok(())
        );
        // Optional parts may be left out, mandatory ones (pfeil, muster) may not.
        assert_eq!(
            pruefe_teile(
                ErklaerArt::Rechnen,
                None,
                &[Some("start"), Some("ergebnis")]
            ),
            Ok(())
        );
        let f = ok(&["kachel", "muster"]).unwrap_err();
        assert!(f.contains("`pfeil`"), "{f}");
        let f = ok(&["kachel", "pfeil"]).unwrap_err();
        assert!(f.contains("`muster`"), "{f}");
        // Non-spatial `was_ist_das` (e.g. entropy, group) works without `dreid`; spatial uses it.
        let wid = |t: &[&str]| {
            let teile: Vec<Option<&str>> = t.iter().map(|t| Some(*t)).collect();
            pruefe_teile(ErklaerArt::WasIstDas, None, &teile)
        };
        assert_eq!(wid(&["skizze", "teile", "formel"]), Ok(()));
        assert_eq!(wid(&["skizze", "formel", "dreid", "veraendern"]), Ok(()));
        let f = ok(&["kachel", "pfeil", "aenderung"]).unwrap_err();
        assert!(
            f.contains("schritte[2].teil") && f.contains("zu spät"),
            "{f}"
        );
        assert!(f.contains("kachel, aenderung, pfeil, muster"), "{f}");
        let f = ok(&["kachel", "start"]).unwrap_err();
        assert!(
            f.contains("„start“ gibt es bei `zusammenhang` nicht"),
            "{f}"
        );
        let f = pruefe_teile(ErklaerArt::Rechnen, None, &[Some("start"), None]).unwrap_err();
        assert!(f.contains("schritte[1].teil` fehlt"), "{f}");
    }

    /// Z1b (test points 13–22): each request of the tester's list names its kind by itself; the
    /// list is the one the test vault writes for the tester.
    #[test]
    fn each_request_of_the_test_list_names_its_kind() {
        let liste = include_str!("../testvault/auftraege-erklaer-arten.md");
        let mut gesehen = Vec::new();
        let mut erwartet = None;
        for zeile in liste.lines() {
            if let Some(titel) = zeile.strip_prefix("## ") {
                let titel = titel.split_once(". ").map_or(titel, |(_, t)| t);
                erwartet = KATALOG.iter().find(|e| e.titel == titel);
            }
            for vor in ["- **Auftrag:** „", "- **Mit Quelle aus dem Test-Vault:** „"] {
                if let Some(rest) = zeile.strip_prefix(vor) {
                    let auftrag = rest.split('“').next().unwrap();
                    let e = erwartet.unwrap_or_else(|| panic!("Art zu {zeile}"));
                    assert_eq!(
                        aus_auftrag(auftrag).map(|a| a.key),
                        Some(e.key),
                        "{auftrag}"
                    );
                    gesehen.push(e.key);
                }
            }
        }
        gesehen.dedup();
        // The close (K5) is no kind a request asks for: the tester's list has the ten that explain.
        let erklaeren = KATALOG
            .iter()
            .filter(|e| e.art != ErklaerArt::Zusammenfassen);
        assert_eq!(gesehen.len(), erklaeren.count(), "{gesehen:?}");
        // More of the test list (11, 23, 25, 26) and what is no request for a kind.
        for (auftrag, art) in [
            ("was ist der k-Vektor?", Some("was_ist_das")),
            ("Was ist das elektrische Feld einer Punktladung? Zeig es mir als Skizze und daneben in 3D zum Drehen.", Some("was_ist_das")),
            ("Erklär mir streng die Formel E = Q/(4πε₀r²) für das Feld einer Punktladung.", Some("formel_lesen")),
            ("Neues Thema: Was ist der Brewster-Winkel?", Some("was_ist_das")),
            ("Weiter: Zeig den nächsten Block, wenn noch etwas fehlt; sonst sag in einem Satz, dass es das war.", None),
            ("Danke, passt.", None),
            ("Weiter: Leg den nächsten Schritt auf das Brett.", None),
            // Counterexamples of the review (#566): a kind only when the words name it clearly.
            ("Was ist ein Kurvenintegral?", Some("was_ist_das")),
            ("Was sagt die Bewegungsgleichung?", None),
            ("Wie läuft der Stern-Gerlach-Versuch ab?", None),
            ("Löse die Gleichung x² = 4.", None),
            ("Führe mich durch die Herleitung der Wellengleichung.", Some("roter_faden")),
            ("Quelle Formelsammlung-ED.pdf, Schritt „Gaußsches Gesetz“.", None),
            // Summing up is no kind of a request: its block is `zusammenfassen` (#592, Soll 3).
            ("Fass mir die wichtigsten Formeln zusammen.", None),
            ("Fasse mir die Formeln zusammen.", None),
            ("Eine Zusammenfassung der Formeln, bitte.", None),
            // Two kinds named at once: the tutor picks.
            ("Rechne mir die Näherung für kleine x vor.", None),
        ] {
            assert_eq!(aus_auftrag(auftrag).map(|a| a.key), art, "{auftrag}");
        }
    }

    /// Test point 22: a later block ticks off one station and opens the next.
    #[test]
    fn the_red_thread_ticks_off_and_opens_the_next_station() {
        let teile = [Some("abhaken"), Some("station")];
        assert_eq!(pruefe_teile(ErklaerArt::RoterFaden, None, &teile), Ok(()));
    }

    #[test]
    fn the_hint_names_the_kind_and_a_new_topic() {
        let h = auftrag_hinweis("Was ist der Unterschied zwischen Bosonen und Fermionen?");
        assert!(
            h.contains("Erklär-Art aus dem Auftrag: `vergleich` (Vergleich)"),
            "{h}"
        );
        assert!(
            h.contains("ohne Rückfrage") && !h.contains("neues_whiteboard"),
            "{h}"
        );
        let h = auftrag_hinweis("Führ mich durch die Lösung des harmonischen Oszillators.");
        assert!(
            h.contains("`roter_faden`") && h.contains("Überblick"),
            "{h}"
        );
        let h = auftrag_hinweis("Neues Thema: Was ist der Brewster-Winkel?");
        assert!(
            h.contains("`was_ist_das`") && h.contains("`neues_whiteboard: true`"),
            "{h}"
        );
        assert_eq!(auftrag_hinweis("Danke, passt."), "");
    }

    #[test]
    fn strict_asks_for_when_the_formula_holds() {
        let teile = [Some("formel"), Some("teile")];
        let lesen = ErklaerArt::FormelLesen;
        assert_eq!(
            pruefe_teile(lesen, Some(Genauigkeit::Normal), &teile),
            Ok(())
        );
        let f = pruefe_teile(lesen, Some(Genauigkeit::Streng), &teile).unwrap_err();
        assert!(f.contains("`gilt`"), "{f}");
        let mit = [Some("formel"), Some("gilt")];
        assert_eq!(pruefe_teile(lesen, Some(Genauigkeit::Streng), &mit), Ok(()));
    }

    /// Z1d, test point 25 (API): „kurz“, „normal“ and „streng“ looked the same, 7, 8 and 8 steps,
    /// „kurz“ logged as `normal` and with `gilt`. The request names it, the core holds it.
    #[test]
    fn short_normal_and_strict_differ_and_only_strict_says_when_it_holds() {
        let f = "die Formel E = Q/(4πε₀r²) für das Feld einer Punktladung.";
        for (wie, soll) in [
            ("Erklär mir kurz ", Some(Genauigkeit::Kurz)),
            ("Erklär mir normal genau ", Some(Genauigkeit::Normal)),
            ("Erklär mir streng ", Some(Genauigkeit::Streng)),
            ("Erklär mir ", None),
        ] {
            assert_eq!(genauigkeit_aus_auftrag(&format!("{wie}{f}")), soll, "{wie}");
        }
        // Prüfer, third round: a time or a property in the question is no wish.
        for frage in [
            "Was passiert mit dem Strom im RC-Kreis kurz nach dem Schließen des Schalters?",
            "Wie groß ist die Geschwindigkeit kurz vor dem Aufprall?",
            "Ist die Funktion streng monoton?",
            "Streng genommen: warum steht die Kraft normal zur Fläche?",
            // Prüfer, fourth round: a list of words after it never ends.
            "Was passiert mit dem Strom kurz nachdem der Schalter geschlossen wird?",
            "Die Kraft steht normal zu der Ebene.",
            "Wie hoch ist der Ball kurz hinter dem Scheitel?",
        ] {
            assert_eq!(genauigkeit_aus_auftrag(frage), None, "{frage}");
        }
        assert_eq!(
            genauigkeit_aus_auftrag("Erklär kurz, was kurz nach dem Schließen passiert."),
            Some(Genauigkeit::Kurz)
        );
        for (wunsch, soll) in [
            ("Kannst du mir das kurz erklären?", Genauigkeit::Kurz),
            ("Fass kurz zusammen.", Genauigkeit::Kurz),
            ("Was ist ein Phasor? Kurz bitte.", Genauigkeit::Kurz),
            (
                "Zeig mir bitte ganz streng, warum das gilt.",
                Genauigkeit::Streng,
            ),
        ] {
            assert_eq!(genauigkeit_aus_auftrag(wunsch), Some(soll), "{wunsch}");
        }
        assert!(auftrag_hinweis(&format!("Erklär mir kurz {f}")).contains("`genauigkeit: kurz`"));
        let lesen = ErklaerArt::FormelLesen;
        let alle = [
            "formel",
            "teile",
            "skizze",
            "vorzeichen",
            "spezialfall",
            "gilt",
        ];
        let teile =
            |n: usize| -> Vec<Option<&str>> { alle[..n].iter().map(|t| Some(*t)).collect() };
        let kurz = Some(Genauigkeit::Kurz);
        assert_eq!(pruefe_teile(lesen, kurz, &teile(MAX_KURZ)), Ok(()));
        let e = pruefe_teile(lesen, kurz, &teile(MAX_KURZ + 1)).unwrap_err();
        assert!(e.contains("höchstens"), "{e}");
        let e = pruefe_teile(lesen, Some(Genauigkeit::Normal), &teile(6)).unwrap_err();
        assert!(e.contains("`gilt`") && e.contains("streng"), "{e}");
        assert_eq!(
            pruefe_teile(lesen, Some(Genauigkeit::Streng), &teile(6)),
            Ok(())
        );
    }

    /// The close has five parts, each in its colour and place: none left out, in their order.
    #[test]
    fn summing_up_has_all_five_parts_in_order() {
        let alle = ["weg", "formeln", "erkenntnisse", "falsch", "gedankenbild"];
        let teile = |t: &[&'static str]| -> Vec<Option<&'static str>> {
            t.iter().map(|t| Some(*t)).collect()
        };
        let z = ErklaerArt::Zusammenfassen;
        assert_eq!(pruefe_teile(z, None, &teile(&alle)), Ok(()));
        // „kurz“ cannot drop one of the five (finding of the review of Z1d-K).
        assert_eq!(
            pruefe_teile(z, Some(Genauigkeit::Kurz), &teile(&alle)),
            Ok(())
        );
        let f = pruefe_teile(
            z,
            None,
            &teile(&["weg", "formeln", "erkenntnisse", "gedankenbild"]),
        )
        .unwrap_err();
        assert!(f.contains("`falsch`"), "{f}");
        let f = pruefe_teile(z, None, &teile(&["formeln", "weg"])).unwrap_err();
        assert!(f.contains("zu spät"), "{f}");
        assert!(fuer_tutor()
            .contains("weg* (der Weg als eine Zeile `A → B → C`, die Sackgasse mit ✗ davor)"));
        assert!(fuer_tutor().contains("falsch* (was falsch lief oder falsch verstanden war)"));
    }
}
