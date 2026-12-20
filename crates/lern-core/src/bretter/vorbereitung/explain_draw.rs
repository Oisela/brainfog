//! „Erklären & Skizzieren“ im Feynman-Modus (FL7b, Fiorella & Kuhlmann 2020): spoken transcript
//! and sketch/handwriting text are checked together against a topic's key points. A key point
//! found in both is anchored best. Stichwort-Anker (open-book cue words, Sibley et al. 2022) are
//! allowed for brand-new material and must not be penalised there.

use serde::{Deserialize, Serialize};

use super::messen::{begriff_getroffen, extrahiere_kernbegriffe, FeynmanPunkt};
use crate::dialog::datenblock;

/// A key point of a topic; the same checkpoint as in the Feynman measurement (`erwartet` carries
/// the key words).
pub type Kernpunkt = FeynmanPunkt;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExplainDrawEingabe {
    pub thema: String,
    pub kernpunkte: Vec<Kernpunkt>,
    pub transkript: String,
    /// E.g. the result of `handschrift_erkennen`.
    #[serde(default)]
    pub skizze_beschreibung: Option<String>,
    #[serde(default)]
    pub stichwort_anker: Vec<String>,
    #[serde(default)]
    pub lernstand_neu: bool,
}

/// Where a key point showed up.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Quelle {
    Sprache,
    Skizze,
    Beide,
    Fehlt,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct KernpunktAbdeckung {
    pub id: String,
    pub quelle: Quelle,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ExplainDrawBefund {
    pub abdeckung: Vec<KernpunktAbdeckung>,
    /// Share of key points found in speech, sketch or both, `0.0..=1.0`.
    pub gesamt_abdeckung: f64,
    pub verwendete_anker: Vec<String>,
    /// Questions of the key points that are still missing.
    pub luecken: Vec<String>,
    pub hat_skizze: bool,
    pub hat_sprache: bool,
}

/// Lowercase with `ä`/`ö`/`ü`/`ß` as `ae`/`oe`/`ue`/`ss`, so „Größe“ and „Groesse“ match.
fn falte(s: &str) -> String {
    s.to_lowercase()
        .replace('ä', "ae")
        .replace('ö', "oe")
        .replace('ü', "ue")
        .replace('ß', "ss")
}

/// Key words folded after the stop-word filter, so „für“ is dropped before it becomes „fuer“.
fn gefaltete_begriffe(s: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for b in extrahiere_kernbegriffe(s) {
        let b = falte(&b);
        if !out.contains(&b) {
            out.push(b);
        }
    }
    out
}

/// True if at least half of the key point's words (at least one) occur in the folded text.
fn kommt_vor(ziele: &[String], begriffe: &[String], text: &str) -> bool {
    if ziele.is_empty() || text.trim().is_empty() {
        return false;
    }
    let treffer = ziele
        .iter()
        .filter(|z| begriff_getroffen(z, begriffe, text))
        .count();
    treffer > 0 && treffer * 2 >= ziele.len()
}

/// Combines spoken/typed explanation and optional sketch/handwriting description into one
/// clearly tagged answer for Feynman evaluation. Returns the plain trimmed explanation when
/// no sketch text is present so existing text/voice-only checks stay unchanged.
pub fn kombiniere_erklaerung_und_skizze(erklaerung: &str, skizze: Option<&str>) -> String {
    let e = erklaerung.trim();
    let s = skizze.map(str::trim).filter(|s| !s.is_empty());
    match (e.is_empty(), s) {
        (true, None) => String::new(),
        (false, None) => e.to_string(),
        (true, Some(sk)) => format!("[Skizze]\n{sk}"),
        (false, Some(sk)) => format!("[Erklärung]\n{e}\n\n[Skizze]\n{sk}"),
    }
}

/// Deterministic pre-check: per key point speech, sketch, both or missing; used anchors.
pub fn werte_explain_draw_vor(eingabe: &ExplainDrawEingabe) -> ExplainDrawBefund {
    let roh_skizze = eingabe.skizze_beschreibung.as_deref().unwrap_or("");
    let sprache = falte(&eingabe.transkript);
    let skizze = falte(roh_skizze);
    let sprache_begriffe = gefaltete_begriffe(&eingabe.transkript);
    let skizze_begriffe = gefaltete_begriffe(roh_skizze);
    let mut abdeckung = Vec::with_capacity(eingabe.kernpunkte.len());
    let mut luecken = Vec::new();
    for p in &eingabe.kernpunkte {
        let ziele = gefaltete_begriffe(&p.erwartet);
        let quelle = match (
            kommt_vor(&ziele, &sprache_begriffe, &sprache),
            kommt_vor(&ziele, &skizze_begriffe, &skizze),
        ) {
            (true, true) => Quelle::Beide,
            (true, false) => Quelle::Sprache,
            (false, true) => Quelle::Skizze,
            (false, false) => Quelle::Fehlt,
        };
        if quelle == Quelle::Fehlt {
            luecken.push(p.frage.clone());
        }
        abdeckung.push(KernpunktAbdeckung {
            id: p.id.clone(),
            quelle,
        });
    }
    let gedeckt = abdeckung
        .iter()
        .filter(|a| a.quelle != Quelle::Fehlt)
        .count();
    let gesamt_abdeckung = if abdeckung.is_empty() {
        0.0
    } else {
        gedeckt as f64 / abdeckung.len() as f64
    };
    let verwendete_anker = eingabe
        .stichwort_anker
        .iter()
        .filter(|a| {
            let a = falte(a.trim());
            !a.is_empty() && (sprache.contains(&a) || skizze.contains(&a))
        })
        .cloned()
        .collect();
    ExplainDrawBefund {
        abdeckung,
        gesamt_abdeckung,
        verwendete_anker,
        luecken,
        hat_skizze: !skizze.trim().is_empty(),
        hat_sprache: !sprache.trim().is_empty(),
    }
}

/// Short, structured rating prompt for the model: fixed yes/no key points, transcript, sketch text
/// and whether cue-word anchors were allowed.
pub fn baue_explain_draw_prompt(eingabe: &ExplainDrawEingabe) -> String {
    let mut p = format!(
        "Erklären & Skizzieren – Thema: {}\n\nBeantworte je Kernpunkt mit Ja oder Nein, ob er in Sprache oder Skizze fachlich richtig erklärt ist; nenne die Quelle (Sprache, Skizze, beide).\n\nKernpunkte:\n",
        eingabe.thema
    );
    for (i, k) in eingabe.kernpunkte.iter().enumerate() {
        p.push_str(&format!(
            "{}. `{}` {} – Kern: {} – Ja/Nein\n",
            i + 1,
            k.id,
            k.frage,
            k.erwartet
        ));
    }
    let anker = if eingabe.stichwort_anker.is_empty() {
        "keine".to_string()
    } else {
        eingabe.stichwort_anker.join(", ")
    };
    if eingabe.lernstand_neu {
        p.push_str(&format!(
            "\nStichwort-Anker: erlaubt (neuer Stoff, Open-Book): {anker}. Nutzt er sie, nicht abwerten.\n"
        ));
    } else {
        p.push_str(&format!(
            "\nStichwort-Anker: nicht erlaubt (Stoff nicht neu): {anker}.\n"
        ));
    }
    let skizze = eingabe.skizze_beschreibung.as_deref().unwrap_or("").trim();
    p.push_str(&format!(
        "\nTranskript:\n{}\n\nSkizze:\n{}\n",
        datenblock("transkript", eingabe.transkript.trim()),
        datenblock("skizze", if skizze.is_empty() { "(keine)" } else { skizze })
    ));
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    fn punkt(id: &str, erwartet: &str) -> Kernpunkt {
        Kernpunkt {
            id: id.into(),
            frage: format!("Frage zu {id}"),
            erwartet: erwartet.into(),
        }
    }

    fn eingabe(transkript: &str, skizze: Option<&str>) -> ExplainDrawEingabe {
        ExplainDrawEingabe {
            thema: "Brechung".into(),
            kernpunkte: vec![
                punkt("snellius", "Snellius Brechungsindex"),
                punkt("lot", "Lot senkrecht"),
                punkt("totalreflexion", "Grenzwinkel Totalreflexion"),
            ],
            transkript: transkript.into(),
            skizze_beschreibung: skizze.map(Into::into),
            stichwort_anker: vec![],
            lernstand_neu: false,
        }
    }

    fn quelle(b: &ExplainDrawBefund, id: &str) -> Quelle {
        b.abdeckung.iter().find(|a| a.id == id).unwrap().quelle
    }

    #[test]
    fn sprache_skizze_beide_fehlt() {
        let b = werte_explain_draw_vor(&eingabe(
            "Nach Snellius hängt es vom Brechungsindex ab, das Lot steht senkrecht.",
            Some("Skizze: LOT senkrecht, Grenzwinkel der Totalreflexion eingezeichnet"),
        ));
        assert_eq!(quelle(&b, "snellius"), Quelle::Sprache);
        assert_eq!(quelle(&b, "lot"), Quelle::Beide);
        assert_eq!(quelle(&b, "totalreflexion"), Quelle::Skizze);
        assert_eq!(b.gesamt_abdeckung, 1.0);
        assert!(b.luecken.is_empty());

        let b = werte_explain_draw_vor(&eingabe("Das Lot steht senkrecht.", None));
        assert_eq!(quelle(&b, "snellius"), Quelle::Fehlt);
        assert_eq!(quelle(&b, "lot"), Quelle::Sprache);
        assert_eq!(b.luecken.len(), 2);
        assert!((b.gesamt_abdeckung - 1.0 / 3.0).abs() < 1e-9);
    }

    #[test]
    fn umlaute_gleich_ob_geschrieben_oder_umschrieben() {
        let mut e = eingabe("Die Groesse waechst", Some("GRÖßE wächst"));
        e.kernpunkte = vec![punkt("g", "Größe wächst")];
        let b = werte_explain_draw_vor(&e);
        assert_eq!(quelle(&b, "g"), Quelle::Beide);
    }

    #[test]
    fn umlaut_stoppwoerter_zaehlen_nicht_als_treffer() {
        let mut e = eingabe("Das gilt für alles, darüber weiß man", None);
        e.kernpunkte = vec![
            punkt("f", "Formel für den Brechungsindex"),
            punkt("u", "über Grenzwinkel"),
        ];
        let b = werte_explain_draw_vor(&e);
        assert_eq!(quelle(&b, "f"), Quelle::Fehlt);
        assert_eq!(quelle(&b, "u"), Quelle::Fehlt);
    }

    #[test]
    fn anker_bei_neuem_stoff_erkannt_und_erlaubt() {
        let mut e = eingabe("Mit dem Stichwort Snellius: Brechungsindex", None);
        e.stichwort_anker = vec!["Snellius".into(), "Prisma".into()];
        e.lernstand_neu = true;
        let b = werte_explain_draw_vor(&e);
        assert_eq!(b.verwendete_anker, vec!["Snellius".to_string()]);
        let p = baue_explain_draw_prompt(&e);
        assert!(p.contains("Stichwort-Anker: erlaubt"));
        assert!(p.contains("nicht abwerten"));
        assert!(p.contains("`lot`"));
        assert!(p.contains("Ja/Nein"));
        assert!(p.contains("<daten art=\"transkript\">"));

        e.lernstand_neu = false;
        assert!(baue_explain_draw_prompt(&e).contains("Stichwort-Anker: nicht erlaubt"));
    }

    #[test]
    fn leere_eingaben_ohne_panik() {
        let b = werte_explain_draw_vor(&eingabe("", Some("Lot senkrecht")));
        assert!(b.hat_skizze && !b.hat_sprache);
        assert_eq!(quelle(&b, "lot"), Quelle::Skizze);

        let b = werte_explain_draw_vor(&eingabe("Lot senkrecht", Some("  ")));
        assert!(!b.hat_skizze && b.hat_sprache);
        assert_eq!(quelle(&b, "lot"), Quelle::Sprache);

        let b = werte_explain_draw_vor(&eingabe("", None));
        assert!(!b.hat_skizze && !b.hat_sprache);
        assert_eq!(b.gesamt_abdeckung, 0.0);
        assert_eq!(b.luecken.len(), 3);

        let mut e = eingabe("", None);
        e.kernpunkte.clear();
        assert_eq!(werte_explain_draw_vor(&e).gesamt_abdeckung, 0.0);
        assert!(baue_explain_draw_prompt(&e).contains("(keine)"));
    }

    #[test]
    fn serde_roundtrip() {
        let mut e = eingabe("Lot senkrecht", Some("Snellius Brechungsindex"));
        e.stichwort_anker = vec!["Lot".into()];
        e.lernstand_neu = true;
        let json = serde_json::to_string(&e).unwrap();
        assert_eq!(
            serde_json::from_str::<ExplainDrawEingabe>(&json).unwrap(),
            e
        );

        let b = werte_explain_draw_vor(&e);
        let json = serde_json::to_string(&b).unwrap();
        assert!(json.contains("\"beide\"") || json.contains("\"sprache\""));
        assert_eq!(serde_json::from_str::<ExplainDrawBefund>(&json).unwrap(), b);
    }

    #[test]
    fn kombiniere_erklaerung_und_skizze_sauber() {
        assert_eq!(
            kombiniere_erklaerung_und_skizze(
                "  Lot steht senkrecht.  ",
                Some("  Strahl bricht.  ")
            ),
            "[Erklärung]\nLot steht senkrecht.\n\n[Skizze]\nStrahl bricht."
        );
        // Explanation only stays byte-for-byte compatible without section markers.
        assert_eq!(
            kombiniere_erklaerung_und_skizze("  Lot steht senkrecht.  ", None),
            "Lot steht senkrecht."
        );
        // Empty/whitespace sketch is ignored cleanly.
        assert_eq!(
            kombiniere_erklaerung_und_skizze("Lot steht senkrecht.", Some("   \n\t  ")),
            "Lot steht senkrecht."
        );
        // Sketch only still passes cleanly tagged.
        assert_eq!(
            kombiniere_erklaerung_und_skizze("   ", Some("  Grenzwinkel markiert. ")),
            "[Skizze]\nGrenzwinkel markiert."
        );
        assert_eq!(kombiniere_erklaerung_und_skizze("  ", Some("  ")), "");
    }
}
