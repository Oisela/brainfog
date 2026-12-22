//! The tutor on a board (B4): which board a lesson hour writes on, the boards the tutor may not
//! touch, and the short view `brett_lesen` gives. Where his elements go is `platz`'s.
//! See `docs/format/bretter.md`, "Der Tutor am Brett".

use serde_json::json;

use super::*;

/// Where a lesson hour writes: a board that is there, or one still to be made.
#[derive(Debug, Clone, PartialEq)]
pub enum Wahl {
    Da(BrettKopf),
    /// Made only by [`Wahl::anlegen`], so a refused step leaves no empty board behind.
    Neu {
        titel: String,
        thema: Option<String>,
        lektion: Option<String>,
    },
}

impl Wahl {
    /// A free board: no subject, topic or lesson (where WB2 folds calculations).
    pub fn frei(&self) -> bool {
        match self {
            Wahl::Da(k) => k.fach.is_none() && k.thema.is_none() && k.lektion.is_none(),
            Wahl::Neu { thema, lektion, .. } => thema.is_none() && lektion.is_none(),
        }
    }

    pub fn id(&self) -> Option<&str> {
        match self {
            Wahl::Da(k) => Some(&k.id),
            Wahl::Neu { .. } => None,
        }
    }

    pub fn anlegen(self, vault: &Vault) -> Result<BrettKopf> {
        match self {
            Wahl::Da(k) => Ok(k),
            Wahl::Neu {
                titel,
                thema,
                lektion,
            } => anlegen(vault, &titel, None, thema.as_deref(), lektion.as_deref()),
        }
    }
}

/// A `lektion` that is no ID counts as kept back: in doubt the board stays closed.
fn lektion_zurueck(k: &BrettKopf, zurueck: &BTreeSet<Id>) -> bool {
    k.lektion
        .as_deref()
        .is_some_and(|l| l.parse::<Id>().map_or(true, |l| zurueck.contains(&l)))
}

/// The board of a lesson hour: one per lesson; without a lesson one per topic and day; without
/// both one free board per day. The day is the one the board was made (its ID) in the offset of
/// `jetzt`. Of several the smallest ID counts, as in `lern pruefe`. A board of a lesson kept back
/// is never chosen, and such a lesson gets none.
pub fn der_stunde(
    vault: &Vault,
    lektion: Option<&str>,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Wahl> {
    let lektion = lektion
        .map(|l| objekt_id(vault, l, "lektion"))
        .transpose()?;
    let thema = match lektion {
        Some(_) => None,
        None => thema.map(|t| objekt_id(vault, t, "thema")).transpose()?,
    };
    let zurueck = steuerung::zurueckgehaltene_lektionen(vault)?;
    if lektion.is_some_and(|l| zurueck.contains(&l)) {
        return Err(abgelehnt(
            "Die Lektion gehört zu einer zurückgehaltenen Prüfung.",
        ));
    }
    let heute = jetzt.date_naive();
    let am = |id: &str| {
        let ms = id.parse::<Id>().ok()?.ms();
        let t = DateTime::from_timestamp_millis(i64::try_from(ms).ok()?)?;
        Some(t.with_timezone(jetzt.offset()).date_naive())
    };
    let thema_text = thema.map(|t| t.to_string());
    for o in ordner_liste(vault)? {
        let Ok(doc) = frontmatter::read(&o.join(DATEI)) else {
            continue;
        };
        let k = kopf_aus(vault, &o, &doc);
        if lektion_zurueck(&k, &zurueck) {
            continue;
        }
        let passt = match lektion {
            Some(l) => k.lektion == Some(l.to_string()),
            None => {
                k.lektion.is_none()
                    && k.thema == thema_text
                    && (thema.is_some() || k.fach.is_none())
                    && am(&k.id) == Some(heute)
            }
        };
        if passt {
            return Ok(Wahl::Da(k));
        }
    }
    let feld = |id: Id, k: &str| -> Result<Option<String>> {
        Ok(objekte::find(vault, id)?.and_then(|o| frontmatter::text(&o.doc, k)))
    };
    let (titel, thema, lektion) = match (lektion, thema) {
        (Some(l), _) => {
            let titel = feld(l, "titel")?.unwrap_or_else(|| "Lektion".into());
            // The topic of the lesson, so the board stands there too; one that is gone is left out.
            let thema = feld(l, "thema")?.filter(|t| objekt_id(vault, t, "thema").is_ok());
            (titel, thema, Some(l.to_string()))
        }
        (None, t) => return neues_zum_thema(vault, t.map(|t| t.to_string()).as_deref(), jetzt),
    };
    Ok(Wahl::Neu {
        titel: titel.chars().take(MAX_TITEL).collect(),
        thema,
        lektion,
    })
}

/// A new board of a topic, or a free one without; never one that is there. In the app a new
/// topic always gets a new whiteboard (Z1b, test point 26: one of the same day was taken over).
pub fn neues_zum_thema(
    vault: &Vault,
    thema: Option<&str>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Wahl> {
    let Some(t) = thema else {
        return Ok(neues_freies(jetzt));
    };
    let t = objekt_id(vault, t, "thema")?;
    let titel = objekte::find(vault, t)?
        .and_then(|o| frontmatter::text(&o.doc, "titel"))
        .unwrap_or_else(|| "Thema".into());
    Ok(Wahl::Neu {
        titel: format!("{titel} ({})", jetzt.format("%-d. %-m. %Y"))
            .chars()
            .take(MAX_TITEL)
            .collect(),
        thema: Some(t.to_string()),
        lektion: None,
    })
}

/// A new free board, a whiteboard once it is made: as the hour's when there is none of today, and
/// whenever the app shows no board (Nachtest 0.6, N1: a new question landed on today's first).
pub fn neues_freies(jetzt: DateTime<FixedOffset>) -> Wahl {
    Wahl::Neu {
        titel: format!("Whiteboard vom {}", jetzt.format("%-d. %-m. %Y")),
        thema: None,
        lektion: None,
    }
}

/// The board with this ID as the tutor may use it. One of a lesson kept back is refused, for
/// reading as for writing: `lesen` only leaves out the lesson's name.
pub fn fuer_tutor(vault: &Vault, id: &str) -> Result<BrettKopf> {
    let (_, k) = finde(vault, id)?;
    if lektion_zurueck(&k, &steuerung::zurueckgehaltene_lektionen(vault)?) {
        return Err(abgelehnt(
            "Dieses Brett gehört zu einer Lektion, die für eine Prüfung zurückgehalten wird.",
        ));
    }
    Ok(k)
}

/// Characters of the short text of an element in [`kurz`].
const KURZ: usize = 20;

fn zahl(el: &Map<String, Value>, k: &str) -> f64 {
    el.get(k).and_then(Value::as_f64).unwrap_or(0.0)
}

fn zeichen(el: &Map<String, Value>, k: &str) -> f64 {
    el.get(k)
        .and_then(Value::as_str)
        .map_or(0, |s| s.chars().count()) as f64
}

/// `[x, y, b, h]` of a lying element. Texts and formulas carry no size, so theirs is guessed from
/// their length (a character about 0.8 units wide, a line 2.4 high, a formula's source about half
/// as wide as it reads): rough, but enough not to write over them.
pub(super) fn rahmen(el: &Map<String, Value>) -> [f64; 4] {
    let (x, y) = (zahl(el, "x"), zahl(el, "y"));
    match el.get("art").and_then(Value::as_str).unwrap_or_default() {
        "text" => {
            let f = match el.get("groesse").and_then(Value::as_str) {
                Some("klein") => 0.8,
                Some("gross") => 1.6,
                _ => 1.0,
            };
            let text = el.get("text").and_then(Value::as_str).unwrap_or_default();
            let breiten: Vec<f64> = text
                .lines()
                .map(|l| l.chars().count() as f64 * 0.8 * f)
                .collect();
            let b = el
                .get("b")
                .and_then(Value::as_f64)
                .unwrap_or_else(|| breiten.iter().copied().fold(1.0, f64::max).min(60.0));
            let zeilen: f64 = breiten.iter().map(|w| (w / b).ceil().max(1.0)).sum();
            [x, y, b, zeilen.max(1.0) * 2.4 * f]
        }
        // FG1: rows of a `formel` stand under each other, each with its label beside it.
        "formel" if el.get("zeilen").is_some() => {
            let zeilen: Vec<&Map<String, Value>> = el
                .get("zeilen")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_object)
                .collect();
            let b = zeilen
                .iter()
                .map(|z| {
                    let text = zeichen(z, "text");
                    zeichen(z, "formel") * 0.5 + if text > 0.0 { text * 0.8 + 2.0 } else { 0.0 }
                })
                .fold(2.0, f64::max);
            [x, y, b, zeilen.len().max(1) as f64 * 5.0 + 1.0]
        }
        "formel" => [x, y, (zeichen(el, "formel") * 0.5).max(2.0), 4.0],
        "zeile" => {
            let warum = zeichen(el, "warum");
            let warum = if warum > 0.0 { warum * 0.8 + 2.0 } else { 0.0 };
            [x, y, (zeichen(el, "formel") * 0.5).max(2.0) + warum, 4.0]
        }
        "pfeil" => {
            let p = |k: &str, i: usize| {
                el.get(k)
                    .and_then(|v| v.get(i))
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0)
            };
            let (x0, x1) = (p("von", 0), p("nach", 0));
            let (y0, y1) = (p("von", 1), p("nach", 1));
            [
                x0.min(x1),
                y0.min(y1),
                (x1 - x0).abs().max(1.0),
                (y1 - y0).abs().max(1.0),
            ]
        }
        // Measured in the app: 6.5 units a line, 5 for title and margins (five lines are 325 px;
        // 4 a line put the next block into it, overall view 0.6, finding 1). 40 wide unless `b`
        // says otherwise.
        "rechnung" => {
            let zeilen = el
                .get("zeilen")
                .and_then(Value::as_array)
                .map_or(1, Vec::len);
            let b = el.get("b").and_then(Value::as_f64).unwrap_or(40.0);
            [x, y, b, zeilen as f64 * 6.5 + 5.0]
        }
        "strich" => {
            let achse = |i: usize| -> (f64, f64) {
                el.get("punkte")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(|p| p.get(i)?.as_f64())
                    .fold((f64::INFINITY, f64::NEG_INFINITY), |(lo, hi), v| {
                        (lo.min(v), hi.max(v))
                    })
            };
            let ((x0, x1), (y0, y1)) = (achse(0), achse(1));
            [x0, y0, (x1 - x0).max(1.0), (y1 - y0).max(1.0)]
        }
        _ => [x, y, zahl(el, "b"), zahl(el, "h")],
    }
}

/// `[x, y, b, h]` of the box around all of `r`, none for none.
pub(super) fn umfasst(r: &[[f64; 4]]) -> Option<[f64; 4]> {
    let [x0, y0, x1, y1] = r.iter().fold(
        [f64::MAX, f64::MAX, f64::MIN, f64::MIN],
        |[a, b, c, d], [x, y, w, h]| [a.min(*x), b.min(*y), c.max(x + w), d.max(y + h)],
    );
    (!r.is_empty()).then_some([x0, y0, x1 - x0, y1 - y0])
}

/// The boxes of the board `brett` as the app shows it (stage state, at most
/// [`crate::buehne::FRISCH_MINUTEN`] old), on either side; empty where it does not show it.
pub fn gezeigt(
    vault: &Vault,
    brett: &str,
    jetzt: DateTime<FixedOffset>,
) -> BTreeMap<String, [i32; 4]> {
    let Some(z) = crate::buehne::zustand_frisch(vault, jetzt) else {
        return BTreeMap::new();
    };
    [z.brett, z.links.and_then(|l| l.brett)]
        .into_iter()
        .flatten()
        .find(|s| s.id == brett)
        .map(|s| s.kisten)
        .unwrap_or_default()
}

/// What the learner wrote himself goes whole (up to `MAX_TEXT`): the tutor has to read it.
fn kurztext(el: &Map<String, Value>, max: usize) -> Option<String> {
    let t = ["text", "formel", "titel", "ziel"]
        .iter()
        .find_map(|k| el.get(*k).and_then(Value::as_str))
        // A `formel` with rows (FG1) by its first row.
        .or_else(|| el.get("zeilen")?.get(0)?.get("formel")?.as_str())?;
    let mut k: String = t.chars().take(max).collect();
    if t.chars().count() > max {
        k.push('…');
    }
    Some(k)
}

/// What `brett_lesen` gives: each element with ID, `art`, `lage` (`[x, y, b, h]`, see [`rahmen`]),
/// a short text, its step and `wer: ich` only if the learner laid it; the lines of a `rechnung`
/// or `tabelle`, the functions, variable and sliders of a `graph`, sliders and field of a `dreid`
/// as they lie; the learner's strokes as one entry (count and the box around them, he sends
/// them as a picture, audit 0.6, 14); the learner's answers to a `frage` if there are any; the
/// steps, the connections, and `farben`: each colour in use with the first thing that carries it,
/// so a colour keeps one meaning on a board (rule 6). A short form, for the model's context; the
/// whole state is [`lesen`]. No free places: the core lays his elements itself (`platz`, 0.7).
/// A box in `gezeigt` (the app's, see [`gezeigt`]) counts instead of the guess: the surface knows
/// the real sizes (overall view 0.6, finding 1). With [`BrettStand::mit_art`] `orange` and
/// `accent` count as taken: the app colours the pointers of such a block itself.
pub fn kurz(st: &BrettStand, gezeigt: &BTreeMap<String, [i32; 4]>) -> Value {
    // Whole units: a guess needs no decimals, and `2` is shorter than `2.0`.
    let runde = |r: [f64; 4]| r.map(|v| v.round() as i64);
    let rahmen_alle: Vec<[f64; 4]> = super::platz::liegt(st, gezeigt)
        .into_iter()
        .map(|l| l.kiste)
        .collect();
    // Handwriting goes to the tutor as a picture (A7); listed stroke by stroke it filled his
    // context with every call (audit 0.6, 14). His own strokes stay, he may take them away.
    let seine = |l: &&Liegend| {
        l.wer == Wer::Ich && l.element.get("art").and_then(Value::as_str) == Some("strich")
    };
    let mut elemente: Vec<Value> = st
        .elemente
        .iter()
        .zip(&rahmen_alle)
        .filter(|(l, _)| !seine(l))
        .map(|(l, r)| {
            let mut e = json!({"id": l.element["id"], "art": l.element["art"], "lage": runde(*r)});
            let max = if l.wer == Wer::Ich { MAX_TEXT } else { KURZ };
            if let Some(k) = kurztext(&l.element, max) {
                e["kurz"] = k.into();
            }
            // What he needs to name a line or to change a tile without guessing: `aendere`
            // replaces a list as a whole (test report 0.6, finding 8).
            for k in ["zeilen", "funktionen", "variable", "regler", "feld"]
                .iter()
                .chain(super::matrix::FELDER.iter())
            {
                if let Some(v) = l.element.get(*k) {
                    e[*k] = v.clone();
                }
            }
            if let Some(s) = l.schritt {
                e["schritt"] = s.into();
            }
            if l.wer == Wer::Ich {
                e["wer"] = "ich".into();
            }
            e
        })
        .collect();
    let striche: Vec<[f64; 4]> = st
        .elemente
        .iter()
        .zip(&rahmen_alle)
        .filter(|(l, _)| seine(l))
        .map(|(_, r)| *r)
        .collect();
    if let Some(r) = umfasst(&striche) {
        elemente.push(
            json!({"art": "strich", "wer": "ich", "anzahl": striche.len(), "lage": runde(r)}),
        );
    }
    let mut farben = Map::new();
    for l in &st.elemente {
        if let Some(f) = l.element.get("farbe").and_then(Value::as_str) {
            if !farben.contains_key(f) {
                let was = kurztext(&l.element, KURZ).unwrap_or_default();
                farben.insert(f.into(), was.into());
            }
        }
    }
    if st.mit_art {
        for (f, was) in [("orange", "streichen"), ("accent", "kreis, pfeil")] {
            farben.entry(f).or_insert(was.into());
        }
    }
    let mut aus = json!({
        "id": st.id,
        "titel": st.titel,
        "schritte": st.schritte,
        "elemente": elemente,
        "verbindungen": st.verbindungen.iter().map(|v| {
            let mut e = json!({"id": v.id, "von": v.von, "nach": v.nach});
            if let Some(t) = &v.text {
                e["text"] = t.clone().into();
            }
            if let Some(richtung) = v.richtung {
                e["richtung"] = json!(richtung);
            }
            if let Some(f) = v.farbe {
                e["farbe"] = json!(f);
            }
            if let Some(seite) = v.seite {
                e["seite"] = json!(seite);
            }
            if let Some(seite) = v.von_seite {
                e["von_seite"] = json!(seite);
            }
            e
        }).collect::<Vec<_>>(),
    });
    if !farben.is_empty() {
        aus["farben"] = farben.into();
    }
    if !st.fremde.is_empty() {
        aus["fremde"] = st.fremde.len().into();
    }
    if !st.gemeldet.is_empty() {
        aus["gemeldet"] = st.gemeldet.len().into();
    }
    if !st.antworten.is_empty() {
        aus["antworten"] = json!(st.antworten);
    }
    if let Some(fa) = &st.feld_analyse {
        let mut felder_json = Map::new();
        if !fa.uebersetzungen.is_empty() {
            felder_json.insert("uebersetzungen".into(), json!(fa.uebersetzungen));
        }
        if !fa.bruchstellen.is_empty() {
            felder_json.insert("bruchstellen".into(), json!(fa.bruchstellen));
        }
        if !fa.feld_c_tutor_ids.is_empty() {
            felder_json.insert("feld_c_tutor_ids".into(), json!(fa.feld_c_tutor_ids));
        }
        if !felder_json.is_empty() {
            aus["felder"] = felder_json.into();
        }
    }
    aus
}
