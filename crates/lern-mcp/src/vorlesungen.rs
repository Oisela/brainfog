//! `vorlesungen`, `vorlesung_lesen` and `marker_erledigen` (VL10): what was said in a lecture and
//! what the student marked while listening. The text and the markers come from
//! `lern_core::vorlesung`; the answer is small, so a long lecture never fills the chat: the
//! overview names the markers, and the text comes in a window around one second or marker.
//! Ticking a marker off is the one write: a log line, never a card, a level or a file.

use lern_core::objekte::{self, Typ};
use lern_core::vorlesung::{self, aufarbeiten, zeit, Marker, Vorlesung};
use lern_core::{bruecke::SpurNeu, Id};
use serde_json::{json, Value};

use crate::schreiben::Wunsch;
use crate::werkzeuge::{fehler, pretty, ToolResult, Werkzeuge};

/// Seconds read before and after a marker or second.
pub const FENSTER_HALB: u32 = 120;
/// The text of one answer is at most this many characters; the rest is marked as cut.
pub const MAX_ZEICHEN: usize = 6000;
/// Markers named in the overview.
const MAX_MARKER: usize = 100;

fn kurz(v: &Vorlesung, marker: &[Marker]) -> Value {
    json!({
        "id": v.id.to_string(),
        "fach": v.fach,
        "titel": v.titel,
        "nummer": v.nummer,
        "datum": v.datum.to_string(),
        "dauer": zeit(v.dauer),
        "text": !v.stuecke.is_empty(),
        "marker_offen": marker.iter().filter(|m| !m.erledigt).count(),
        "marker_gesamt": marker.len(),
    })
}

fn marker_json(m: &Marker) -> Value {
    json!({
        "id": m.id.to_string(),
        "was": m.was,
        "bei": zeit(m.sekunde),
        "sekunde": m.sekunde,
        "text": m.text,
        "erledigt": m.erledigt,
    })
}

/// Reads `h:mm:ss`, `m:ss` or plain seconds.
fn sekunden(s: &str) -> Option<u32> {
    let teile: Vec<u32> = s
        .trim()
        .split(':')
        .map(|t| t.trim().parse().ok())
        .collect::<Option<_>>()?;
    match teile[..] {
        [s] => Some(s),
        [m, s] if s < 60 => m.checked_mul(60)?.checked_add(s),
        [h, m, s] if m < 60 && s < 60 => h
            .checked_mul(3600)?
            .checked_add(m.checked_mul(60)?)?
            .checked_add(s),
        _ => None,
    }
}

impl Werkzeuge {
    fn fach_ids(&self, fach: Option<&str>) -> ToolResult<Vec<String>> {
        if let Some(f) = fach.map(str::trim).filter(|f| !f.is_empty()) {
            return Ok(vec![self.fach(f)?.id]);
        }
        let (liste, _) = objekte::list(&self.vault, Typ::Fach).map_err(fehler("Fächer"))?;
        Ok(liste
            .iter()
            .filter_map(|o| o.id().map(|i| i.to_string()))
            .collect())
    }

    fn alle_vorlesungen(&self, fach: Option<&str>) -> ToolResult<Vec<Vorlesung>> {
        let mut out = Vec::new();
        for f in self.fach_ids(fach)? {
            out.extend(vorlesung::liste(&self.vault, &f).map_err(fehler("Vorlesungen"))?);
        }
        Ok(out)
    }

    /// One lecture by ID, number (with `fach`) or a part of its title.
    fn vorlesung_finden(&self, eingabe: &str, fach: Option<&str>) -> ToolResult<Vorlesung> {
        let gesucht = eingabe.trim().to_lowercase();
        let alle = self.alle_vorlesungen(fach)?;
        if let Some(v) = alle
            .iter()
            .find(|v| v.id.to_string().to_lowercase() == gesucht)
        {
            return Ok(v.clone());
        }
        let nummer: Option<u32> = gesucht.parse().ok().filter(|_| fach.is_some());
        let treffer: Vec<&Vorlesung> = alle
            .iter()
            .filter(|v| {
                Some(v.nummer) == nummer
                    || (!gesucht.is_empty() && v.titel.to_lowercase().contains(&gesucht))
            })
            .collect();
        match treffer[..] {
            [v] => Ok(v.clone()),
            [] => Err(format!(
                "Fehler: Keine Vorlesung zu `{}`. Das Werkzeug `vorlesungen` listet sie.",
                eingabe.trim()
            )),
            _ => Err(format!(
                "Fehler: `{}` passt auf {} Vorlesungen ({}). Nimm die `id`.",
                eingabe.trim(),
                treffer.len(),
                treffer
                    .iter()
                    .map(|v| format!("{} · {}", v.titel, v.id))
                    .collect::<Vec<_>>()
                    .join("; ")
            )),
        }
    }

    /// The lectures of a subject, or of all, newest first, with their open markers.
    pub fn vorlesungen(&self, fach: Option<&str>) -> ToolResult {
        let mut alle = self.alle_vorlesungen(fach)?;
        alle.sort_by_key(|v| std::cmp::Reverse((v.datum, v.nummer)));
        let mut out = Vec::new();
        for v in &alle {
            let m = vorlesung::marker(&self.vault, v.id).map_err(fehler("Marker"))?;
            out.push(kurz(v, &m));
        }
        pretty(&json!({
            "vorlesungen": out,
            "hinweis": "`vorlesung_lesen` mit der `id` zeigt Marker und Text. Offene Marker sind das, was er beim Zuhören festhielt.",
        }))
    }

    /// The overview of a lecture, or a window of its text around an `abschnitt`, a `marker` or a second.
    pub fn vorlesung_lesen(
        &self,
        vorlesung: &str,
        fach: Option<&str>,
        abschnitt: Option<&str>,
        marker: Option<&str>,
        sekunde: Option<&str>,
    ) -> ToolResult {
        let v = self.vorlesung_finden(vorlesung, fach)?;
        let markers = vorlesung::marker(&self.vault, v.id).map_err(fehler("Marker"))?;
        let (mitte, ort) = match (abschnitt, marker, sekunde) {
            (None, None, None) => {
                let mut o = kurz(&v, &markers);
                o["marker"] = markers.iter().take(MAX_MARKER).map(marker_json).collect();
                o["abschnitte"] = v
                    .abschnitte
                    .iter()
                    .enumerate()
                    .map(|(i, a)| {
                        json!({
                            "nr": i + 1,
                            "bei": zeit(a.sekunde),
                            "titel": a.titel,
                            "themen": a.themen,
                        })
                    })
                    .collect();
                o["hinweis"] = json!("Den Text liest du mit `abschnitt` (Nummer oder Titel), `marker` (ID oder Nummer aus der Liste) oder `sekunde` (z. B. 1:02:30): bei Marker und Sekunde zwei Minuten davor und danach.");
                return pretty(&o);
            }
            (Some(a), _, _) => {
                let index = abschnitt_finden(&v, a)?;
                let (von, bis) =
                    vorlesung::abschnitt_grenzen(&v, index).ok_or("Fehler: Abschnitt fehlt.")?;
                let titel = v.abschnitte[index].titel.clone();
                // The section from its start to the next one, cut like every answer.
                return antwort(&v, von, bis, json!({ "nr": index + 1, "titel": titel }));
            }
            (None, Some(m), _) => {
                let m = marker_finden(&markers, m)?;
                (m.sekunde, json!(marker_json(m)))
            }
            (None, None, Some(s)) => {
                let s =
                    sekunden(s).ok_or("Fehler: `sekunde` ist `h:mm:ss`, `m:ss` oder eine Zahl.")?;
                if s > v.dauer {
                    return Err(format!(
                        "Fehler: Die Vorlesung dauert nur {}.",
                        zeit(v.dauer)
                    ));
                }
                (s, Value::Null)
            }
        };
        antwort(
            &v,
            mitte.saturating_sub(FENSTER_HALB),
            mitte.saturating_add(FENSTER_HALB),
            ort,
        )
    }

    /// VL11: where he stands in a lecture he works through: the open markers in order with their
    /// section and cards, and how many new cards the day still allows.
    pub fn vorlesung_stand(
        &self,
        vorlesung: &str,
        fach: Option<&str>,
        tag: chrono::NaiveDate,
    ) -> ToolResult {
        let v = self.vorlesung_finden(vorlesung, fach)?;
        let st = aufarbeiten::stand(&self.vault, &v, tag).map_err(fehler("Stand"))?;
        let offen: Vec<Value> = st
            .offen
            .iter()
            .map(|o| {
                let mut m = marker_json(&o.marker);
                m["abschnitt"] = json!(o.abschnitt + 1);
                m["abschnitt_titel"] =
                    json!(v.abschnitte.get(o.abschnitt).and_then(|a| a.titel.clone()));
                m["karten"] = json!(o.karten);
                m
            })
            .collect();
        pretty(&json!({
            "vorlesung": v.id.to_string(),
            "titel": v.titel,
            "noch_heute": st.noch_heute,
            "start": aufarbeiten::startkachel(&self.vault, &v).map_err(fehler("Startkachel"))?,
            "erledigt": st.erledigt,
            "offen": offen,
            "hinweis": "Der erste offene Marker ist der nächste. Hake ihn erst mit `marker_erledigen` ab, wenn er zufrieden ist; hört er auf, bleibt er offen und morgen steht er hier wieder oben.",
        }))
    }

    /// VL11: a card for an open marker. The code holds the limits and looks for doubles.
    pub fn vorlesung_karte(&self, e: &Value, w: &Wunsch, tag: chrono::NaiveDate) -> ToolResult {
        let text = |k: &str| e[k].as_str().ok_or(format!("Fehler: `{k}` fehlt."));
        let art = text("art")?;
        if !matches!(art, "formel" | "mc") {
            return Err("Fehler: `art` ist `formel` oder `mc`.".into());
        }
        let v = self.vorlesung_finden(text("vorlesung")?, None)?;
        let markers = vorlesung::marker(&self.vault, v.id).map_err(fehler("Marker"))?;
        let m = marker_finden(&markers, text("marker")?)?;
        let neu = lern_core::karten::NeueKarte {
            art: art.to_string(),
            thema: text("thema")?.to_string(),
            frage: text("frage")?.to_string(),
            loesung: Some(text("loesung")?.to_string()),
            ..lern_core::karten::NeueKarte::default()
        };
        self.schreiben_frei(w)?;
        if w.trocken {
            return pretty(&json!({ "gespeichert": false, "trocken": true }));
        }
        let _sperre = self.sperre(w)?;
        let a = aufarbeiten::karte_anlegen(&self.vault, &v, m.id, &neu, tag)
            .map_err(|f| format!("Fehler: {f}"))?;
        pretty(&json!({
            "gespeichert": true,
            "id": a.karte.to_string(),
            "noch_heute": a.noch_heute,
            "noch_am_marker": a.noch_am_marker,
        }))
    }

    /// Ticks a marker off (or back on): one log line, nothing else changes.
    pub fn marker_erledigen(
        &self,
        vorlesung: &str,
        marker: &str,
        erledigt: Option<bool>,
        w: &Wunsch,
    ) -> ToolResult {
        let v = self.vorlesung_finden(vorlesung, None)?;
        let markers = vorlesung::marker(&self.vault, v.id).map_err(fehler("Marker"))?;
        let m = marker_finden(&markers, marker)?;
        let erledigt = erledigt.unwrap_or(true);
        self.schreiben_frei(w)?;
        let _sperre = self.sperre(w)?;
        if w.trocken {
            return pretty(
                &json!({ "gespeichert": false, "trocken": true, "marker": marker_json(m) }),
            );
        }
        let spur = SpurNeu {
            werkzeug: "marker_erledigen".into(),
            aktion: "neu".into(),
            pfad: "sitzungen".into(),
            id: Some(m.id.to_string()),
            client: w.client.clone(),
            ..SpurNeu::default()
        };
        lern_core::bruecke::spur_anhaengen(&self.vault, &spur)
            .map_err(|f| format!("Fehler (Spur): {f} Es wurde nichts eingetragen."))?;
        let neu = vorlesung::marker_erledigen(&self.vault, v.id, m.id, erledigt)
            .map_err(|f| format!("Fehler: {f}"))?;
        pretty(&json!({
            "gespeichert": true,
            "marker": marker_json(&neu),
            "hinweis": "Nur der Haken am Marker. Der Lernstand ändert sich dadurch nicht.",
        }))
    }
}

/// The text between two seconds, cut at [`MAX_ZEICHEN`].
fn antwort(v: &Vorlesung, von: u32, bis: u32, ort: Value) -> ToolResult {
    let mut text = vorlesung::text_schreiben(&vorlesung::bereich(v, von, bis));
    let gekuerzt = text.chars().count() > MAX_ZEICHEN;
    if gekuerzt {
        text = text.chars().take(MAX_ZEICHEN).collect();
    }
    pretty(&json!({
        "vorlesung": v.id.to_string(),
        "titel": v.titel,
        "ort": ort,
        "von": zeit(von),
        "bis": zeit(bis.min(v.dauer)),
        "text": text.trim_end(),
        "gekuerzt": gekuerzt,
        "hinweis": if v.stuecke.is_empty() { "Zu dieser Vorlesung gibt es noch keinen Text." } else { "Mit `sekunde` liest du weiter davor oder danach." },
    }))
}

/// A section by its number in the overview or a part of its title.
fn abschnitt_finden(v: &Vorlesung, eingabe: &str) -> ToolResult<usize> {
    if v.abschnitte.is_empty() {
        return Err(
            "Fehler: Diese Vorlesung hat noch keine Abschnitte. Lies mit `marker` oder `sekunde`."
                .into(),
        );
    }
    let e = eingabe.trim().to_lowercase();
    let nach_nummer = e
        .parse::<usize>()
        .ok()
        .and_then(|n| n.checked_sub(1))
        .filter(|i| *i < v.abschnitte.len());
    nach_nummer
        .or_else(|| {
            v.abschnitte.iter().position(|a| {
                !e.is_empty() && a.titel.as_ref().is_some_and(|t| t.to_lowercase().contains(&e))
            })
        })
        .ok_or_else(|| {
            format!(
                "Fehler: Abschnitt `{}` gibt es nicht. `vorlesung_lesen` ohne `abschnitt` listet sie.",
                eingabe.trim()
            )
        })
}

/// A marker by its ID, or by its place in the list of the overview (1, 2, …).
fn marker_finden<'a>(markers: &'a [Marker], eingabe: &str) -> ToolResult<&'a Marker> {
    let e = eingabe.trim();
    if let Ok(id) = e.parse::<Id>() {
        if let Some(m) = markers.iter().find(|m| m.id == id) {
            return Ok(m);
        }
    }
    e.parse::<usize>()
        .ok()
        .and_then(|n| n.checked_sub(1))
        .and_then(|i| markers.get(i))
        .ok_or_else(|| {
            format!("Fehler: Marker `{e}` gibt es in dieser Vorlesung nicht. `vorlesung_lesen` ohne `marker` listet sie.")
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testhilfe::{beispiel, json as parse, FACH};
    use lern_core::vorlesung::{Quelle, Stueck, Was};

    fn wunsch(trocken: bool) -> Wunsch {
        Wunsch {
            trocken,
            ..Wunsch::default()
        }
    }

    /// A lecture of 90 minutes with a text every 5 minutes and two markers.
    fn mit_vorlesung(w: &Werkzeuge) -> (Vorlesung, Vec<Marker>) {
        let v = Vorlesung {
            id: Id::new(),
            fach: FACH.into(),
            titel: "VO 01 · 14.10.".into(),
            nummer: 1,
            datum: "2026-10-14".parse().unwrap(),
            dauer: 5400,
            quelle: Quelle::Mikro,
            modell: Some("parakeet-v3".into()),
            stuecke: (0..18)
                .map(|i| Stueck {
                    sekunde: i * 300,
                    text: format!("Satz {i}"),
                })
                .collect(),
            abschnitte: vec![],
            kandidaten: vec![],
            text_bis: None,
        };
        w.vault.set_device("pc").unwrap();
        vorlesung::schreiben(&w.vault, &v).unwrap();
        let a =
            vorlesung::marker_setzen(&w.vault, v.id, Was::NichtVerstanden, 1810, "Warum?").unwrap();
        let b = vorlesung::marker_setzen(&w.vault, v.id, Was::Todo, 3000, "Blatt lesen").unwrap();
        (v, vec![a, b])
    }

    /// VL11: the stand names the open markers and the cards left today; a card for a marker is
    /// written, counted and not made twice; a dry run writes nothing.
    #[test]
    fn working_a_lecture_through_counts_cards_and_keeps_the_stand() {
        let (_d, w) = beispiel();
        let (v, m) = mit_vorlesung(&w);
        let tag: chrono::NaiveDate = "2026-12-06".parse().unwrap();
        let st = parse(&w.vorlesung_stand("VO 01", None, tag).unwrap());
        assert_eq!(
            (
                st["noch_heute"].clone(),
                st["offen"].as_array().unwrap().len()
            ),
            (5.into(), 2)
        );
        assert_eq!(st["offen"][0]["id"], m[0].id.to_string());
        let karte = |frage: &str, trocken: bool| {
            w.vorlesung_karte(
                &json!({
                    "vorlesung": v.id.to_string(), "marker": m[0].id.to_string(), "art": "formel",
                    "thema": crate::testhilfe::THEMA, "frage": frage, "loesung": "$a=b$",
                }),
                &wunsch(trocken),
                tag,
            )
        };
        let trocken = parse(&karte("Wie lautet die Bewegungsgleichung der Masse?", true).unwrap());
        assert_eq!(trocken["gespeichert"], false);
        let echt = parse(&karte("Wie lautet die Bewegungsgleichung der Masse?", false).unwrap());
        assert_eq!(
            (echt["noch_heute"].clone(), echt["noch_am_marker"].clone()),
            (4.into(), 1.into())
        );
        let doppelt = karte("Bewegungsgleichung der Masse: wie lautet sie?", false).unwrap_err();
        assert!(doppelt.contains("gibt es schon"), "{doppelt}");
        let st = parse(&w.vorlesung_stand("VO 01", None, tag).unwrap());
        assert_eq!(
            (st["noch_heute"].clone(), st["offen"][0]["karten"].clone()),
            (4.into(), 1.into())
        );
    }

    #[test]
    fn the_overview_names_the_markers_and_has_no_text() {
        let (_d, w) = beispiel();
        let (v, m) = mit_vorlesung(&w);
        let alle = parse(&w.vorlesungen(None).unwrap());
        assert_eq!(alle["vorlesungen"][0]["id"], v.id.to_string());
        assert_eq!(alle["vorlesungen"][0]["marker_offen"], 2);
        let o = parse(&w.vorlesung_lesen("VO 01", None, None, None, None).unwrap());
        assert_eq!(o["marker"].as_array().unwrap().len(), 2);
        assert_eq!(o["marker"][0]["id"], m[0].id.to_string());
        assert_eq!(o["abschnitte"], json!([]));
        assert_eq!(o["text"], true);
    }

    #[test]
    fn a_marker_or_a_second_reads_two_minutes_around() {
        let (_d, w) = beispiel();
        let (v, _) = mit_vorlesung(&w);
        let id = v.id.to_string();
        // Marker 1 at 30:10: the pieces from 25:00 (running) and 30:00; 32:10 still lies in 30:00.
        let r = parse(&w.vorlesung_lesen(&id, None, None, Some("1"), None).unwrap());
        let text = r["text"].as_str().unwrap();
        assert!(text.contains("Satz 5") && text.contains("Satz 6"), "{text}");
        assert!(
            !text.contains("Satz 3") && !text.contains("Satz 8"),
            "{text}"
        );
        assert_eq!(r["ort"]["was"], "nicht_verstanden");
        let r = parse(
            &w.vorlesung_lesen(&id, None, None, None, Some("1:30:00"))
                .unwrap(),
        );
        assert!(r["text"].as_str().unwrap().contains("Satz 17"));
        assert!(w
            .vorlesung_lesen(&id, None, None, None, Some("2:00:00"))
            .is_err());
        assert!(w.vorlesung_lesen(&id, None, None, Some("9"), None).is_err());
    }

    #[test]
    fn a_section_reads_up_to_the_next_one() {
        use lern_core::vorlesung::Abschnitt;
        let (_d, w) = beispiel();
        let (mut v, _) = mit_vorlesung(&w);
        let id = v.id.to_string();
        // Without sections the answer says so.
        let e = w
            .vorlesung_lesen(&id, None, Some("Linsen"), None, None)
            .unwrap_err();
        assert!(e.contains("keine Abschnitte"), "{e}");
        v.abschnitte = [
            (0, "Begrüßung"),
            (600, "Linsengleichung"),
            (1800, "Blenden"),
        ]
        .into_iter()
        .map(|(sekunde, t)| Abschnitt {
            sekunde,
            titel: Some(t.into()),
            themen: vec![],
        })
        .collect();
        vorlesung::schreiben(&w.vault, &v).unwrap();
        let o = parse(&w.vorlesung_lesen(&id, None, None, None, None).unwrap());
        assert_eq!(o["abschnitte"].as_array().unwrap().len(), 3);
        assert_eq!(o["abschnitte"][1]["titel"], "Linsengleichung");
        assert_eq!(o["abschnitte"][1]["bei"], "0:10:00");
        // Section 2 runs from 10:00 to 30:00: the pieces at 600, 900 and 1200, 1500 and the one
        // from 1500 that still runs; not the one at 1800.
        let r = parse(&w.vorlesung_lesen(&id, None, Some("2"), None, None).unwrap());
        let text = r["text"].as_str().unwrap();
        assert!(text.contains("Satz 2") && text.contains("Satz 5"), "{text}");
        assert!(
            !text.contains("Satz 1\n") && !text.contains("Satz 7"),
            "{text}"
        );
        assert_eq!(r["ort"]["titel"], "Linsengleichung");
        // By title, and the last one runs to the end.
        let r = parse(
            &w.vorlesung_lesen(&id, None, Some("blenden"), None, None)
                .unwrap(),
        );
        assert!(r["text"].as_str().unwrap().contains("Satz 17"));
        assert!(w.vorlesung_lesen(&id, None, Some("9"), None, None).is_err());
    }

    #[test]
    fn the_text_of_an_answer_is_cut() {
        let (_d, w) = beispiel();
        let (mut v, _) = mit_vorlesung(&w);
        v.stuecke = vec![Stueck {
            sekunde: 0,
            text: "x".repeat(MAX_ZEICHEN * 2),
        }];
        vorlesung::schreiben(&w.vault, &v).unwrap();
        let r = parse(
            &w.vorlesung_lesen(&v.id.to_string(), None, None, None, Some("0"))
                .unwrap(),
        );
        assert_eq!(r["gekuerzt"], true);
        assert!(r["text"].as_str().unwrap().chars().count() <= MAX_ZEICHEN);
    }

    #[test]
    fn ticking_a_marker_off_writes_only_its_line() {
        let (d, w) = beispiel();
        let (v, m) = mit_vorlesung(&w);
        let id = v.id.to_string();
        let trocken = parse(&w.marker_erledigen(&id, "2", None, &wunsch(true)).unwrap());
        assert_eq!(trocken["gespeichert"], false);
        assert!(!vorlesung::marker(&w.vault, v.id).unwrap()[1].erledigt);
        let vorher = std::fs::read(d.path().join(format!(
            "faecher/{}/vorlesungen/{}.md",
            crate::testhilfe::FACH_ORDNER.trim_start_matches("faecher/"),
            v.id
        )))
        .unwrap();
        let r = parse(
            &w.marker_erledigen(&id, &m[1].id.to_string(), Some(true), &wunsch(false))
                .unwrap(),
        );
        assert_eq!(r["gespeichert"], true);
        let stand = vorlesung::marker(&w.vault, v.id).unwrap();
        assert!(!stand[0].erledigt && stand[1].erledigt);
        let nachher = std::fs::read(d.path().join(format!(
            "faecher/{}/vorlesungen/{}.md",
            crate::testhilfe::FACH_ORDNER.trim_start_matches("faecher/"),
            v.id
        )))
        .unwrap();
        assert_eq!(vorher, nachher, "the lecture file stays as it was");
        // And back again.
        w.marker_erledigen(&id, "2", Some(false), &wunsch(false))
            .unwrap();
        assert!(!vorlesung::marker(&w.vault, v.id).unwrap()[1].erledigt);
    }

    #[test]
    fn seconds_are_read_in_three_forms() {
        assert_eq!(sekunden("90"), Some(90));
        assert_eq!(sekunden("1:30"), Some(90));
        assert_eq!(sekunden("1:02:30"), Some(3750));
        assert_eq!(sekunden("1:75"), None);
        assert_eq!(sekunden("x"), None);
        assert_eq!(sekunden("99999999:00:00"), None);
        assert_eq!(sekunden("999999999:00"), None);
    }
}
