//! The tools of the exercise in 0.8.21 (T1a): carry the solution sheet on, a line he said,
//! help, „Zeitdruck“, his explanation of a part, the state of the parts and a hint on the sheet.
//! One method each, called by the tutor of the app (`tutor::TutorKasten`) and by the bridge
//! (`server`) alike, so both follow the same rules: the core decides, the answer of a refusal is
//! its reason word for word. Without `brett` the open exercise is meant (`wo_bin_ich`).

use lern_core::bretter::uebung::{self, blatt};
use lern_core::bruecke::{self, SpurNeu};
use lern_core::cortex::MatheKontext;
use lern_core::loesungsblatt::kern::Wohin;
use lern_core::loesungsblatt::{AbschnittArt, Anker, Fassung, Inhalt, Schicht, Sprache};
use lern_core::Id;
use serde_json::{json, Value};

use crate::bretter::{fehler, pruefe_pdf_quelle};
use crate::schreiben::Wunsch;
use crate::schrittpruefung::{
    entpacke_einzel_dollar_formel, pruefe_rechenschritt_pflicht, PruefSiegel,
};
use crate::werkzeuge::{pretty, ToolResult, Werkzeuge};

fn jetzt() -> chrono::DateTime<chrono::FixedOffset> {
    chrono::Local::now().fixed_offset()
}

fn feld<T: serde::de::DeserializeOwned>(e: &Value, k: &str) -> ToolResult<Option<T>> {
    match &e[k] {
        Value::Null => Ok(None),
        v => serde_json::from_value(v.clone())
            .map(Some)
            .map_err(|f| format!("Fehler: `{k}`: {f}")),
    }
}

fn id(e: &Value, k: &str) -> ToolResult<Option<Id>> {
    e[k].as_str()
        .map(|s| {
            s.trim()
                .parse::<Id>()
                .map_err(|_| format!("Fehler: `{k}` ist die ID einer Zeile des Blatts."))
        })
        .transpose()
}

impl Werkzeuge {
    /// `brett`, else the board of the open exercise.
    fn uebung_brett(&self, e: &Value) -> ToolResult<String> {
        if let Some(b) = e["brett"].as_str() {
            return Ok(b.trim().to_string());
        }
        blatt::offene(&self.vault)
            .map_err(fehler)?
            .map(|o| o.brett)
            .ok_or_else(|| {
                "Fehler: Es läuft keine Übung. Er startet sie in der App oder mit `uebung_starten`."
                    .into()
            })
    }

    fn spur(&self, werkzeug: &str, pfad: &str, brett: &str, w: &Wunsch) -> ToolResult<()> {
        let spur = SpurNeu {
            werkzeug: werkzeug.into(),
            aktion: "neu".into(),
            pfad: pfad.into(),
            id: Some(brett.into()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|e| format!("Fehler (Spur): {e} Es wurde nichts eingetragen."))
    }

    /// Writing the exercise's log: free, not dry, under the lock, with its line of the trail.
    fn uebung_schreiben<T>(
        &self,
        werkzeug: &str,
        pfad: &str,
        brett: &str,
        w: &Wunsch,
        tun: impl FnOnce() -> lern_core::Result<T>,
    ) -> ToolResult<Option<T>> {
        self.schreiben_frei(w)?;
        if w.trocken {
            return Ok(None);
        }
        let _sperre = self.sperre(w)?;
        self.spur(werkzeug, pfad, brett, w)?;
        tun().map(Some).map_err(fehler)
    }

    /// One line on the solution sheet: appended (`abschnitt` opens a new section) or, with
    /// `ersetzt`, in place of a line. Only through the gate of K2; dry runs the gate only.
    pub fn loesungsblatt_schreiben(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let fassung: Fassung = feld(e, "zeile")?.ok_or("Fehler: `zeile` fehlt.")?;
        let sprache: Option<Sprache> = feld(e, "sprache")?;
        let tat = match (id(e, "ersetzt")?, &e["abschnitt"]) {
            (Some(z), Value::Null) => blatt::Tat::Ersetzen(z),
            (Some(_), _) => {
                return Err(
                    "Fehler: `ersetzt` ersetzt eine Zeile an ihrer Stelle, ohne \
                            `abschnitt`."
                        .into(),
                )
            }
            (None, Value::Null) => blatt::Tat::Anhaengen(Wohin::Unten),
            (None, a) => blatt::Tat::Anhaengen(Wohin::Neu {
                art: feld(a, "art")?.ok_or("Fehler: `abschnitt.art` fehlt.")?,
                aufgabe: feld(a, "aufgabe")?,
                teil: feld(a, "teil")?,
                titel: feld(a, "titel")?,
            }),
        };
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        // The gate before the trail, under the lock: a refused line leaves no line behind.
        let ersetzt = matches!(tat, blatt::Tat::Ersetzen(_));
        uebung::pruefe_zeile(&self.vault, &brett, fassung.herkunft, ersetzt).map_err(fehler)?;
        if let Some(skript) = &fassung.skript {
            pruefe_pdf_quelle(
                &self.vault,
                &skript.quelle,
                Some(skript.seite),
                "zeile.skript",
            )?;
        }
        let (vorher, kontext) = loesungsblatt_kontext(&self.vault, &brett, Some(&tat));
        let siegel = pruefe_fassung(&fassung.inhalt, vorher.as_deref(), kontext.as_ref());
        if w.trocken {
            let mut out = json!({
                "gespeichert": false,
                "trocken": true,
                "pruef_siegel": siegel,
            });
            haenge_warnung_an(&mut out, &siegel);
            return pretty(&out);
        }
        self.spur("loesungsblatt_schreiben", "loesungsblaetter", &brett, w)?;
        let (b, zeile) = blatt::schreiben_mit_siegel(
            &self.vault,
            &brett,
            tat,
            fassung,
            sprache,
            Some(siegel.clone()),
            jetzt(),
        )
        .map_err(fehler)?;
        let mut out = json!({
            "loesungsblatt": b.id.to_string(),
            "zeile": zeile.to_string(),
            "fassung": b.fassung,
            "pruef_siegel": siegel,
        });
        haenge_warnung_an(&mut out, &siegel);
        pretty(&out)
    }

    /// He said a line: logged, so exactly one line `angesagt` may follow.
    pub fn zeile_angesagt(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let satz = e["satz"].as_str().ok_or("Fehler: `satz` fehlt.")?;
        let formel = e["formel"].as_str();
        let ziel = uebung::AngesagtZiel {
            zeile: id(e, "zeile")?,
            schicht: feld::<Schicht>(e, "schicht")?,
            bestaetigt: e["bestaetigt"].as_bool() == Some(true),
        };
        let Some(was) = self.uebung_schreiben("zeile_angesagt", "sitzungen", &brett, w, || {
            uebung::zeile_angesagt_mit_ziel(&self.vault, &brett, satz, formel, ziel, jetzt())
        })?
        else {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        };
        let hinweis = match was {
            uebung::Angesagt::Frei => "Schreib genau diese Zeile mit `loesungsblatt_schreiben`, \
                                       `herkunft` `angesagt`, sonst nichts dazu."
                .to_string(),
            uebung::Angesagt::OhneFormel => "Die Lösung steht verdeckt auf dem Blatt. Ruf \
                                             `zeile_angesagt` noch einmal mit `formel` (seine \
                                             Zeile als `$…$`) oder mit `bestaetigt: true` (wenn \
                                             fachlich bestätigt), dann deckt das Programm auf."
                .to_string(),
            uebung::Angesagt::KeinTreffer => {
                let verdeckt = uebung::verdeckte_zeilen(&self.vault, &brett).unwrap_or_default();
                let liste = if verdeckt.is_empty() {
                    String::new()
                } else {
                    format!("\nNächste verdeckte Schicht dieser Teilaufgabe:\n{verdeckt}")
                };
                format!(
                    "Seine Zeile passt nicht wörtlich zu einer verdeckten Zeile dieser \
                     Teilaufgabe.{liste}Prüf fachlich, ob seine Antwort trotzdem mathematisch \
                     äquivalent und richtig ist (z. B. andere Schreibweise, normierter Faktor \
                     oder anderer Weg). Wenn ja, ruf `zeile_angesagt` mit `bestaetigt: true` \
                     (und optional der passenden `zeile`-ID oder `schicht`) auf, um aufzudecken; \
                     sonst sag es ihm ehrlich — schreib nichts aufs Blatt."
                )
            }
            uebung::Angesagt::Treffer(offen) => format!(
                "Treffer: Diese Zeilen sind jetzt offen:\n{offen}Bestätige ihn in einem Satz; \
                 schreib nichts aufs Blatt."
            ),
        };
        pretty(&json!({ "gespeichert": true, "hinweis": hinweis }))
    }

    /// „Hilfe“: the next stage, or the one he names (`stufe`).
    pub fn uebung_hilfe(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let stufe = e["stufe"].as_u64();
        if !e["stufe"].is_null() && stufe.is_none() {
            return Err("Fehler: `stufe` ist 1 bis 4.".into());
        }
        if let Some(s) = stufe {
            if !(1..=4).contains(&s) {
                return Err("Fehler: Hilfe gibt es nur in den Stufen 1 bis 4.".into());
            }
        }
        let spaeter = e["spaeter"].as_bool() == Some(true);
        if spaeter && stufe.is_some() {
            return Err("Fehler: `spaeter` schiebt das Skriptum auf, ohne `stufe`.".into());
        }
        let auftrag =
            self.uebung_schreiben("uebung_hilfe", "sitzungen", &brett, w, || match stufe {
                _ if spaeter => uebung::skriptum_spaeter(&self.vault, &brett, jetzt()),
                Some(s) => uebung::hilfe_waehlen(&self.vault, &brett, s, jetzt()),
                None => uebung::hilfe(&self.vault, &brett, jetzt()),
            })?;
        auftrag_antwort(auftrag)
    }

    /// „Zuerst Theorie“ (UE5): the short lesson on the theory of the task.
    pub fn uebung_theorie(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let auftrag = self.uebung_schreiben("uebung_theorie", "sitzungen", &brett, w, || {
            uebung::theorie(&self.vault, &brett, jetzt())
        })?;
        auftrag_antwort(auftrag)
    }

    /// „Zeitdruck“, on his word only: the whole task now, counted.
    pub fn uebung_zeitdruck(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let auftrag = self.uebung_schreiben("uebung_zeitdruck", "sitzungen", &brett, w, || {
            uebung::zeitdruck(&self.vault, &brett, jetzt())
        })?;
        auftrag_antwort(auftrag)
    }

    /// His result is off (NO9): the first of his lines that parts from the prepared sheet.
    pub fn uebung_rechenfehler(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let formeln: Vec<String> = feld(e, "formeln")?.ok_or("Fehler: `formeln` fehlt.")?;
        let refs: Vec<&str> = formeln.iter().map(String::as_str).collect();
        let (_, kontext) = loesungsblatt_kontext(&self.vault, &brett, None);
        let siegel = pruefe_rechenschritt_pflicht(&refs, kontext.as_ref());
        if siegel.ist_richtig() && !uebung::hat_ansatz_abweichung(&self.vault, &brett, &formeln) {
            let hinweis =
                "Deterministische Prüfung stuft den Schritt als äquivalent/richtig ein — \
                           bitte erst prüfen, bevor ein Rechenfehler geloggt wird.";
            return pretty(&json!({
                "gespeichert": false,
                "pruef_siegel": siegel,
                "hinweis": hinweis,
                "auftrag": hinweis,
            }));
        }
        let auftrag =
            self.uebung_schreiben("uebung_rechenfehler", "sitzungen", &brett, w, || {
                uebung::rechenfehler(&self.vault, &brett, &formeln, jetzt())
            })?;
        match auftrag {
            None => pretty(&json!({
                "gespeichert": false,
                "trocken": true,
                "pruef_siegel": siegel,
            })),
            Some(a) => pretty(&json!({
                "auftrag": a,
                "pruef_siegel": siegel,
            })),
        }
    }

    /// Without `urteil` the order to listen to his explanation; with it, how it went.
    pub fn uebung_erklaeren(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let Some(urteil) = e["urteil"].as_str() else {
            let a = uebung::erklaeren_auftrag(&self.vault, &brett).map_err(fehler)?;
            return pretty(&json!({ "auftrag": a }));
        };
        let punkte: Vec<usize> = feld(e, "punkte")?.unwrap_or_default();
        let r = self.uebung_schreiben("uebung_erklaeren", "sitzungen", &brett, w, || {
            uebung::erklaeren(&self.vault, &brett, urteil, &punkte, jetzt())
        })?;
        pretty(&json!({ "gespeichert": r.is_some(), "trocken": r.is_none() }))
    }

    /// Where every part of the exercise stands.
    pub fn uebung_teilaufgaben(&self, e: &Value) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let t = uebung::teilaufgaben(&self.vault, &brett).map_err(fehler)?;
        pretty(&json!({ "brett": brett, "teilaufgaben": t }))
    }

    /// Puts numbers with units into an expression or integrates it; the number comes from the code.
    pub fn rechnen(&self, e: &Value) -> ToolResult {
        use lern_core::pruefen::rechnen;
        let text = |k: &str| e[k].as_str();
        if let Some(schritte) = e["schritte"].as_array() {
            let liste = |v: &[Value]| -> Option<Vec<String>> {
                v.iter().map(|s| s.as_str().map(str::to_string)).collect()
            };
            let s = liste(schritte).ok_or("Fehler: `schritte` sind Texte.")?;
            let sym = liste(e["symbole"].as_array().map_or(&[][..], Vec::as_slice))
                .ok_or("Fehler: `symbole` sind Texte.")?;
            let b = rechnen::schritte(&s, &sym).map_err(|f| format!("Fehler: {f}"))?;
            let b: Vec<Value> = b
                .into_iter()
                .enumerate()
                .map(|(i, b)| {
                    let mut v = json!(b);
                    v["von"] = json!(i + 1);
                    v["nach"] = json!(i + 2);
                    v
                })
                .collect();
            return pretty(&json!({ "schritte": b }));
        }
        let ausdruck = text("ausdruck").ok_or("Fehler: `ausdruck` fehlt.")?;
        let mut werte = std::collections::BTreeMap::new();
        if let Some(o) = e["werte"].as_object() {
            for (k, v) in o {
                let v = v.as_str().ok_or_else(|| {
                    format!("Fehler: `werte.{k}` muss Text sein, z. B. \"2 kg\".")
                })?;
                werte.insert(k.clone(), v.to_string());
            }
        }
        let r = match text("variable") {
            None => rechnen::einsetzen(ausdruck, &werte, text("ziel")),
            Some(v) => {
                let von = text("von").ok_or("Fehler: `von` fehlt (Integral).")?;
                let bis = text("bis").ok_or("Fehler: `bis` fehlt (Integral).")?;
                rechnen::integral(ausdruck, v, von, bis, &werte, text("ziel"))
            }
        };
        let w = r.map_err(|f| format!("Fehler: {f}"))?;
        pretty(&json!({ "wert": w.wert, "einheit": w.einheit }))
    }

    /// A hint of the tutor's at a line of the sheet, optionally at a circled part.
    pub fn loesungsblatt_hinweis(&self, e: &Value, w: &Wunsch) -> ToolResult {
        let brett = self.uebung_brett(e)?;
        let zeile = id(e, "zeile")?.ok_or("Fehler: `zeile` fehlt.")?;
        let text = e["text"].as_str().ok_or("Fehler: `text` fehlt.")?;
        let anker = Anker {
            zeile,
            ausschnitt: e["ausschnitt"].as_str().map(str::to_string),
        };
        let r = self.uebung_schreiben(
            "loesungsblatt_hinweis",
            "loesungsblaetter",
            &brett,
            w,
            || blatt::hinweis(&self.vault, &brett, anker, text),
        )?;
        match r {
            None => pretty(&json!({ "gespeichert": false, "trocken": true })),
            Some((b, h)) => {
                pretty(&json!({ "loesungsblatt": b.id.to_string(), "hinweis": h.to_string() }))
            }
        }
    }
}

fn auftrag_antwort(auftrag: Option<String>) -> ToolResult {
    match auftrag {
        None => pretty(&json!({ "gespeichert": false, "trocken": true })),
        Some(a) => pretty(&json!({ "auftrag": a })),
    }
}

/// Loads the math context (board Cortex + sheet symbols) and optionally the preceding visible
/// formula in the current `Schritt` section in a single sheet read (before the end for appends,
/// or before the replaced line for replacements).
fn loesungsblatt_kontext(
    vault: &lern_core::Vault,
    brett: &str,
    tat: Option<&blatt::Tat>,
) -> (Option<String>, Option<MatheKontext>) {
    let b = blatt::zum_brett(vault, brett).ok().flatten();
    let vorher = b.as_ref().zip(tat).and_then(|(b, tat)| match tat {
        blatt::Tat::Anhaengen(Wohin::Unten) => {
            let abschnitt = b.abschnitte.last()?;
            if abschnitt.art != AbschnittArt::Schritt {
                return None;
            }
            let letzte = abschnitt.zeilen.iter().rev().find(|z| !z.verdeckt)?;
            vorher_formel(letzte)
        }
        blatt::Tat::Ersetzen(ziel) => {
            let (abschnitt, pos) = b
                .abschnitte
                .iter()
                .find_map(|a| a.zeilen.iter().position(|z| z.id == *ziel).map(|p| (a, p)))?;
            if abschnitt.art != AbschnittArt::Schritt {
                return None;
            }
            let letzte = abschnitt.zeilen[..pos].iter().rev().find(|z| !z.verdeckt)?;
            vorher_formel(letzte)
        }
        blatt::Tat::Anhaengen(Wohin::Neu { .. }) => None,
    });
    let kontext = blatt::mathe_kontext(vault, brett, b.as_ref());
    (vorher, kontext)
}

fn vorher_formel(zeile: &lern_core::loesungsblatt::Zeile) -> Option<String> {
    match &zeile.fassung.inhalt {
        Inhalt::Formel { formel, .. } | Inhalt::Ergebnis { formel, .. } => Some(formel.clone()),
        Inhalt::Kette { formeln } => formeln.last().cloned(),
        Inhalt::Satz { .. } => None,
    }
}

fn pruefe_fassung(
    inhalt: &Inhalt,
    vorher: Option<&str>,
    kontext: Option<&MatheKontext>,
) -> PruefSiegel {
    match inhalt {
        Inhalt::Kette { formeln } => {
            if formeln.len() < 2 {
                return formeln.first().map_or_else(
                    || pruefe_rechenschritt_pflicht(&[], kontext),
                    |f| pruefe_formel_gegen_vorher(f, vorher, kontext),
                );
            }
            if let s @ PruefSiegel::GeprueftFalsch { .. } =
                pruefe_formel_gegen_vorher(&formeln[0], None, kontext)
            {
                return s;
            }
            let mut erstes_ungeprueft: Option<PruefSiegel> = None;
            for paar in formeln.windows(2) {
                match pruefe_formel_gegen_vorher(&paar[1], Some(&paar[0]), kontext) {
                    s @ PruefSiegel::GeprueftFalsch { .. } => return s,
                    s @ PruefSiegel::Ungeprueft { .. } => {
                        erstes_ungeprueft.get_or_insert(s);
                    }
                    PruefSiegel::GeprueftRichtig => {}
                }
            }
            erstes_ungeprueft.unwrap_or(PruefSiegel::GeprueftRichtig)
        }
        Inhalt::Formel { formel, .. } | Inhalt::Ergebnis { formel, .. } => {
            pruefe_formel_gegen_vorher(formel, vorher, kontext)
        }
        Inhalt::Satz { text } => pruefe_rechenschritt_pflicht(&[text.as_str()], kontext),
    }
}

fn pruefe_formel_gegen_vorher(
    formel: &str,
    vorher: Option<&str>,
    kontext: Option<&MatheKontext>,
) -> PruefSiegel {
    match vorher {
        Some(v) => {
            let paar = pruefe_rechenschritt_pflicht(&[v, formel], kontext);
            let PruefSiegel::GeprueftFalsch { ref grund } = paar else {
                return paar;
            };
            let v_sauber = entpacke_einzel_dollar_formel(v).unwrap_or(v);
            let f_sauber = entpacke_einzel_dollar_formel(formel).unwrap_or(formel);
            let ist_fortsetzung = f_sauber.trim_start().starts_with('=');
            // Keep standalone errors (dimensions, pure-number arithmetic, syntax), except for
            // `= …` continuations which are always syntactically invalid on their own.
            if !ist_fortsetzung {
                let allein = pruefe_rechenschritt_pflicht(&[formel], kontext);
                if matches!(allein, PruefSiegel::GeprueftFalsch { .. }) || allein.ist_richtig() {
                    return allein;
                }
            }
            // Only record a mismatch against the previous line if this line is recognisably
            // a transformation of it rather than a new independent equation or substitution.
            let vz_oder_faktor = grund.contains("Vorzeichen") || grund.contains("Faktor");
            if lern_core::schrittpruefung::ist_umformung_von(
                v_sauber,
                f_sauber,
                vz_oder_faktor,
                kontext,
            ) {
                paar
            } else {
                let grund = if ist_fortsetzung {
                    "Werte eingesetzt; nicht gegen die Vorzeile geprüft."
                } else {
                    "Unabhängige Gleichung; nicht gegen die Vorzeile geprüft."
                };
                PruefSiegel::Ungeprueft {
                    grund: grund.into(),
                }
            }
        }
        None => {
            let f_sauber = entpacke_einzel_dollar_formel(formel).unwrap_or(formel);
            if f_sauber.trim_start().starts_with('=') {
                return PruefSiegel::Ungeprueft {
                    grund: "Fortsetzungszeile ohne unmittelbare Vorzeile; nicht geprüft.".into(),
                };
            }
            pruefe_rechenschritt_pflicht(&[formel], kontext)
        }
    }
}

fn haenge_warnung_an(out: &mut Value, siegel: &PruefSiegel) {
    if let Some(grund) = siegel.falsch_grund() {
        out["warnung"] = json!(format!(
            "Achtung (deterministische Schrittprüfung): {grund} Bitte prüfe den Rechenschritt \
             sorgfältig und bestätige keinen falschen Schritt als richtig."
        ));
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use crate::schreiben::Wunsch;
    use crate::Werkzeuge;

    /// BF-T07 (Karte 3312): `zeile_angesagt` on `KeinTreffer` before `ansatz_bewerten` must not
    /// leak `Zwischen` or `Ergebnis` lines into the MCP hint.
    #[test]
    fn bf_t07_zeile_angesagt_kein_treffer_leaks_no_zwischen_or_ergebnis() {
        let dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();
        let drive = tempfile::tempdir().unwrap();
        std::fs::write(drive.path().join("mech.pdf"), "%PDF").unwrap();
        let vid = lern_core::dateien::einrichten(&vault, drive.path())
            .unwrap()
            .id;
        lern_core::dateien::einlesen(&vault, vid).unwrap();
        let blatt_id = lern_core::dateien::dateien(&vault, vid).unwrap()[0]
            .kennung
            .to_string();
        let wunsch: lern_core::bretter::uebung::UebungWunsch = serde_json::from_value(json!({
            "blatt": blatt_id,
            "theorie_zuerst": false,
            "selbst": true
        }))
        .unwrap();
        let antwort = "Titel: Mechanik Blatt 1\n\
            1. Aufgabe 1: Kinetische Energie\n   - a) Berechne die Gesamtenergie\n\n\
            Aufgabe 1: Freies Teilchen (V = 0).\n\
            ```loesung\n\
            {\"sprache\": \"de\", \"abschnitte\": [\
            {\"aufgabe\": \"1\", \"teil\": \"a\", \"art\": \"schritt\", \"titel\": \"Energie\", \"zeilen\": [\
              {\"art\": \"formel\", \"formel\": \"$E = T + V$\", \"schicht\": \"ansatz\"},\
              {\"art\": \"formel\", \"formel\": \"$T = \\\\frac{1}{2} m v^2$\", \"schicht\": \"zwischen\"},\
              {\"art\": \"ergebnis\", \"formel\": \"$E = \\\\frac{1}{2} m v^2$\", \"stufe\": \"schluss\", \"schicht\": \"ergebnis\"}]}\
            ]}\n```\n";
        let p = lern_core::bretter::uebung::plan_fuer(&vault, &wunsch, antwort).unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let b = lern_core::bretter::uebung::beginne(&vault, &wunsch, &p, jetzt).unwrap();
        let brett = b.kopf.id.as_str();
        lern_core::bretter::uebung::weiter(&vault, brett, jetzt).unwrap();
        lern_core::bretter::uebung::weiter(&vault, brett, jetzt).unwrap();

        let w = Werkzeuge::new(vault);
        let bruecke = Wunsch {
            client: Some("test".into()),
            ..Default::default()
        };
        let out = w
            .zeile_angesagt(
                &json!({
                    "brett": brett,
                    "satz": "E = m v",
                    "formel": "$E = m v$"
                }),
                &bruecke,
            )
            .unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&out).unwrap();
        let hinweis = parsed["hinweis"].as_str().unwrap();
        assert!(hinweis.contains("E = T + V"), "{hinweis}");
        assert!(
            !hinweis.contains("Zwischen")
                && !hinweis.contains("Ergebnis")
                && !hinweis.contains("\\frac{1}{2}"),
            "KeinTreffer hint leaked Zwischen/Ergebnis: {hinweis}"
        );
    }

    /// BF-T21 (Karte 3326): `loesungsblatt_schreiben` must reject non-existent PDFs and pages
    /// beyond the known page count in `zeile.skript`, while accepting valid PDFs and pages.
    #[test]
    fn bf_t21_loesungsblatt_schreiben_rejects_missing_or_out_of_range_skript_pdf() {
        let dir = tempfile::tempdir().unwrap();
        let vault = lern_core::Vault::init(dir.path()).unwrap();
        vault.set_device("pc").unwrap();
        lern_core::bruecke::schreiben_setzen(&vault, true).unwrap();

        let drive = tempfile::tempdir().unwrap();
        std::fs::write(drive.path().join("mech.pdf"), "%PDF").unwrap();
        let vid = lern_core::dateien::einrichten(&vault, drive.path())
            .unwrap()
            .id;
        lern_core::dateien::einlesen(&vault, vid).unwrap();
        let blatt_id = lern_core::dateien::dateien(&vault, vid).unwrap()[0]
            .kennung
            .to_string();
        let wunsch: lern_core::bretter::uebung::UebungWunsch = serde_json::from_value(json!({
            "blatt": blatt_id,
            "theorie_zuerst": false,
            "selbst": true
        }))
        .unwrap();
        let antwort = "Titel: Mechanik Blatt 1\n\
            1. Aufgabe 1: Kinetische Energie\n   - a) Berechne die Gesamtenergie\n\n\
            Aufgabe 1: Freies Teilchen.\n";
        let p = lern_core::bretter::uebung::plan_fuer(&vault, &wunsch, antwort).unwrap();
        let jetzt = chrono::Local::now().fixed_offset();
        let b = lern_core::bretter::uebung::beginne(&vault, &wunsch, &p, jetzt).unwrap();
        let brett = b.kopf.id.clone();
        lern_core::bretter::uebung::weiter(&vault, &brett, jetzt).unwrap();
        lern_core::bretter::uebung::weiter(&vault, &brett, jetzt).unwrap();

        // Add a real 20-page PDF to the vault and cache its page count.
        let pdf_pfad = vault
            .path("quellen")
            .join("dateien")
            .join("Optik/Skript.pdf");
        std::fs::create_dir_all(pdf_pfad.parent().unwrap()).unwrap();
        std::fs::write(&pdf_pfad, lern_core::testvault::pdf("Skript", 20)).unwrap();
        let seiten: Vec<lern_core::quelltext::SeitenText> = (1..=20)
            .map(|seite| lern_core::quelltext::SeitenText {
                seite,
                text: format!("Optik Skript Seite {seite}"),
            })
            .collect();
        lern_core::pdftext::ablegen(&vault, "Optik/Skript.pdf", &seiten).unwrap();

        let w = Werkzeuge::new(vault);
        let bruecke = Wunsch {
            client: Some("test".into()),
            ..Default::default()
        };
        // Unlock `zeitdruck` so `loesungsblatt_schreiben` reaches the skript check.
        w.uebung_zeitdruck(&json!({"brett": brett}), &bruecke)
            .unwrap();

        let aufruf = |quelle: &str, seite: u32| {
            json!({
                "brett": brett,
                "sprache": "de",
                "abschnitt": {"art": "schritt", "aufgabe": "1", "teil": "a", "titel": "Ansatz"},
                "zeile": {
                    "art": "formel",
                    "formel": "$E = \\frac{1}{2} m v^2$",
                    "herkunft": "zeitdruck",
                    "skript": {"quelle": quelle, "seite": seite}
                }
            })
        };

        // 1. Non-existent PDF is rejected.
        let err_missing = w
            .loesungsblatt_schreiben(&aufruf("Fantasie.pdf", 42), &bruecke)
            .unwrap_err();
        assert!(
            err_missing.contains("Fantasie.pdf"),
            "expected missing PDF error, got: {err_missing}"
        );

        // 2. Page > kopf.seiten is rejected.
        let err_page = w
            .loesungsblatt_schreiben(&aufruf("Optik/Skript.pdf", 999), &bruecke)
            .unwrap_err();
        assert!(
            err_page.contains("999") && err_page.contains("20"),
            "expected out-of-range page error, got: {err_page}"
        );

        // 3. Valid PDF + valid page succeeds.
        let ok = w.loesungsblatt_schreiben(&aufruf("Optik/Skript.pdf", 12), &bruecke);
        assert!(ok.is_ok(), "{ok:?}");
    }
}
