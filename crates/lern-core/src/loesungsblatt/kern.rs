//! Carrying the solution sheet on (0.8.21, K1): append a line at the bottom, replace a line in
//! its place, notes of the user's and hints of the tutor's, symbols. Every operation reads the
//! sheet, changes it and writes it through [`schreiben`] under one lock per sheet, so the rules
//! of the format („oben bleibt alles“) hold for every caller. Each line written also goes to the
//! log as `wb_blatt_geaendert` (append-only); [`stand`] reads file and log together.

use chrono::{DateTime, FixedOffset};
use serde::Serialize;
use serde_json::{json, Value};

use super::*;
use crate::bretter::protokoll;

/// Who changes the sheet. Notes are only the user's, hints only the tutor's: neither touches the
/// other's (v0.8.21, „Der Tutor ändert sie nie“).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wer {
    Nutzer,
    Tutor,
}

/// Where an appended line goes: at the end of the last section, or as the first line of a new
/// section at the end.
#[derive(Debug, Clone, PartialEq)]
pub enum Wohin {
    Unten,
    Neu {
        art: AbschnittArt,
        aufgabe: Option<String>,
        teil: Option<String>,
        titel: Option<String>,
    },
}

impl Sprache {
    /// Heading of Given and Wanted in the language of the exercise sheet; a step has its own.
    pub fn ueberschrift(self, art: AbschnittArt) -> Option<&'static str> {
        match (self, art) {
            (Sprache::De, AbschnittArt::Gegeben) => Some("Gegeben"),
            (Sprache::De, AbschnittArt::Gesucht) => Some("Gesucht"),
            (Sprache::En, AbschnittArt::Gegeben) => Some("Given"),
            (Sprache::En, AbschnittArt::Gesucht) => Some("Wanted"),
            (_, AbschnittArt::Schritt) => None,
        }
    }
}

fn nein(g: impl Into<String>) -> Error {
    Error::Rejected(format!("Lösungsblatt abgelehnt: {}", g.into()))
}

/// A new sheet on the board `brett` with the whole prepared solution, every line covered (LZ1).
pub fn anlegen_vorbereitet(
    vault: &Vault,
    titel: &str,
    brett: Id,
    sprache: Sprache,
    datei: Option<Id>,
    plan: Option<Id>,
    abschnitte: Vec<Abschnitt>,
) -> Result<Loesungsblatt> {
    let mut b = Loesungsblatt::neu(titel, brett, sprache);
    b.datei = datei;
    b.plan = plan;
    b.abschnitte = abschnitte;
    let _sperre = crate::bretter::sperre(vault, b.id)?;
    schreiben(vault, b, None)
}

/// A new, empty sheet on the board `brett`.
pub fn anlegen(
    vault: &Vault,
    titel: &str,
    brett: Id,
    sprache: Sprache,
    datei: Option<Id>,
    plan: Option<Id>,
) -> Result<Loesungsblatt> {
    let mut b = Loesungsblatt::neu(titel, brett, sprache);
    b.datei = datei;
    b.plan = plan;
    let _sperre = crate::bretter::sperre(vault, b.id)?;
    schreiben(vault, b, None)
}

/// Reads the current state under the sheet's lock, lets `aendern` change it, writes it, and runs
/// `nachher` (e.g. appending to the log) while still holding the lock.
fn aendern_mit<T>(
    vault: &Vault,
    id: Id,
    braucht_geraet: bool,
    aendern: impl FnOnce(&mut Loesungsblatt) -> Result<T>,
    nachher: impl FnOnce(&Loesungsblatt, &T) -> Result<()>,
) -> Result<(Loesungsblatt, T)> {
    if braucht_geraet && vault.device()?.is_none() {
        return Err(Error::NoDevice);
    }
    let _sperre = crate::bretter::sperre(vault, id)?;
    let datei = lesen(vault, id)?.ok_or_else(|| nein(format!("Das Blatt {id} gibt es nicht.")))?;
    let mut b = mit_log(vault, datei.clone())?;
    let wert = aendern(&mut b)?;
    let b = schreiben(vault, b, Some(datei.fassung))?;
    nachher(&b, &wert)?;
    Ok((b, wert))
}

fn aendern<T>(
    vault: &Vault,
    id: Id,
    aendern: impl FnOnce(&mut Loesungsblatt) -> Result<T>,
) -> Result<(Loesungsblatt, T)> {
    aendern_mit(vault, id, false, aendern, |_, _| Ok(()))
}

fn protokollieren(
    vault: &Vault,
    b: &Loesungsblatt,
    tat: &str,
    abschnitt: Id,
    zeile: &Zeile,
    jetzt: DateTime<FixedOffset>,
) -> Result<()> {
    let mut e = json!({
        "art": "wb_blatt_geaendert",
        "brett": b.brett.to_string(),
        "loesungsblatt": b.id.to_string(),
        "tat": tat,
        "abschnitt": abschnitt.to_string(),
        "zeile": zeile.id.to_string(),
        "womit": Zeile { vorher: Vec::new(), ..zeile.clone() },
        "herkunft": zeile.fassung.herkunft,
    });
    if let Some(p) = b.plan {
        e["plan"] = json!(p.to_string());
    }
    let Value::Object(e) = e else { unreachable!() };
    protokoll::schreibe(vault, e, jetzt).map(|_| ())
}

/// Appends a line at the bottom (`Wohin::Unten`) or as the first line of a new section. Gives
/// the sheet as written and the new line's ID.
pub fn anhaengen(
    vault: &Vault,
    blatt: Id,
    wohin: Wohin,
    fassung: Fassung,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Loesungsblatt, Id)> {
    anhaengen_mit_siegel(vault, blatt, wohin, fassung, None, jetzt)
}

/// Like [`anhaengen`], storing an optional deterministic [`PruefSiegel`] alongside the line.
pub fn anhaengen_mit_siegel(
    vault: &Vault,
    blatt: Id,
    wohin: Wohin,
    fassung: Fassung,
    pruef_siegel: Option<PruefSiegel>,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Loesungsblatt, Id)> {
    let zeile = Zeile {
        id: Id::new(),
        fassung,
        vorher: Vec::new(),
        schicht: None,
        verdeckt: false,
        pruef_siegel,
    };
    let (b, _) = aendern_mit(
        vault,
        blatt,
        true,
        |b| {
            if let Wohin::Neu {
                art,
                aufgabe,
                teil,
                titel,
            } = wohin
            {
                b.abschnitte.push(Abschnitt {
                    id: Id::new(),
                    art,
                    aufgabe,
                    teil,
                    titel,
                    zeilen: Vec::new(),
                });
            }
            let a = b.abschnitte.last_mut().ok_or_else(|| {
                nein("Das Blatt hat noch keinen Abschnitt; die erste Zeile kommt mit einem neuen.")
            })?;
            a.zeilen.push(zeile.clone());
            Ok(a.id)
        },
        |b, abschnitt| protokollieren(vault, b, "angehaengt", *abschnitt, &zeile, jetzt),
    )?;
    Ok((b, zeile.id))
}

/// Replaces the line `zeile` in its place; the old version goes to the end of `vorher`, which
/// is the mark „geändert“. Nothing above or below moves.
pub fn ersetzen(
    vault: &Vault,
    blatt: Id,
    zeile: Id,
    fassung: Fassung,
    jetzt: DateTime<FixedOffset>,
) -> Result<Loesungsblatt> {
    ersetzen_mit_siegel(vault, blatt, zeile, fassung, None, jetzt)
}

/// Like [`ersetzen`], updating the line's optional deterministic [`PruefSiegel`].
/// In a `Schritt` section, any derived seal on the next visible `Formel`/`Ergebnis` line is
/// cleared because it was checked against the old version of this line.
pub fn ersetzen_mit_siegel(
    vault: &Vault,
    blatt: Id,
    zeile: Id,
    fassung: Fassung,
    pruef_siegel: Option<PruefSiegel>,
    jetzt: DateTime<FixedOffset>,
) -> Result<Loesungsblatt> {
    let (b, _) = aendern_mit(
        vault,
        blatt,
        true,
        |b| {
            let (a_idx, z_idx) = b
                .abschnitte
                .iter()
                .enumerate()
                .find_map(|(ai, a)| {
                    a.zeilen
                        .iter()
                        .position(|z| z.id == zeile)
                        .map(|zi| (ai, zi))
                })
                .ok_or_else(|| nein(format!("Die Zeile {zeile} gibt es auf dem Blatt nicht.")))?;
            let a = &mut b.abschnitte[a_idx];
            let z = &mut a.zeilen[z_idx];
            if z.fassung == fassung {
                return Err(nein(format!("Die Zeile {zeile} ist schon so.")));
            }
            let alt = std::mem::replace(&mut z.fassung, fassung);
            z.vorher.push(alt);
            z.pruef_siegel = pruef_siegel;
            let war_verdeckt = z.verdeckt;
            let neu = z.clone();
            let abschnitt_id = a.id;
            if a.art == AbschnittArt::Schritt && !war_verdeckt {
                if let Some(folge) = a.zeilen[z_idx + 1..].iter_mut().find(|f| !f.verdeckt) {
                    if matches!(
                        folge.fassung.inhalt,
                        Inhalt::Formel { .. } | Inhalt::Ergebnis { .. }
                    ) {
                        folge.pruef_siegel = None;
                    }
                }
            }
            Ok((abschnitt_id, neu))
        },
        |b, (abschnitt, neu)| protokollieren(vault, b, "ersetzt", *abschnitt, neu, jetzt),
    )?;
    Ok(b)
}

/// Log event of lines uncovered (LZ1).
pub const AUFGEDECKT: &str = "wb_blatt_aufgedeckt";

/// How lines were uncovered: a click (counts as help), his own line matched one (`treffer`),
/// „Weiter“ (he says he has it), his start, or „Zeitdruck“.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Wie {
    Klick,
    Treffer,
    Weiter,
    Ansatz,
    Zeitdruck,
}

/// Uncovers the covered lines among `zeilen` and logs them as one `wb_blatt_aufgedeckt`. Gives the
/// sheet and the IDs uncovered now (lines already open are left out; none is no error).
pub fn aufdecken(
    vault: &Vault,
    blatt: Id,
    zeilen: &[Id],
    wie: Wie,
    jetzt: DateTime<FixedOffset>,
) -> Result<(Loesungsblatt, Vec<Id>)> {
    let (b, offen) = aendern_mit(
        vault,
        blatt,
        true,
        |b| {
            let mut offen = Vec::new();
            for z in b.abschnitte.iter_mut().flat_map(|a| &mut a.zeilen) {
                if z.verdeckt && zeilen.contains(&z.id) {
                    z.verdeckt = false;
                    offen.push(z.id);
                }
            }
            Ok(offen)
        },
        |b, offen| {
            if offen.is_empty() {
                return Ok(());
            }
            let mut e = json!({
                "art": AUFGEDECKT,
                "brett": b.brett.to_string(),
                "loesungsblatt": b.id.to_string(),
                "zeilen": offen.iter().map(Id::to_string).collect::<Vec<_>>(),
                "wie": wie,
            });
            if let Some(p) = b.plan {
                e["plan"] = json!(p.to_string());
            }
            let Value::Object(e) = e else { unreachable!() };
            protokoll::schreibe(vault, e, jetzt).map(|_| ())
        },
    )?;
    Ok((b, offen))
}

/// The next stage to uncover among `abschnitte` (sections in sheet order): in the first section
/// that still has a covered line, from its first covered line on, every following covered line of
/// the same layer within that section (never across section boundaries). Empty when all are open.
pub fn naechste_stufe(abschnitte: &[&Abschnitt]) -> Vec<Id> {
    let Some((a, i)) = abschnitte
        .iter()
        .find_map(|a| a.zeilen.iter().position(|z| z.verdeckt).map(|i| (*a, i)))
    else {
        return Vec::new();
    };
    let schicht = a.zeilen[i].schicht;
    a.zeilen[i..]
        .iter()
        .take_while(|z| z.verdeckt && z.schicht == schicht)
        .map(|z| z.id)
        .collect()
}

fn liste(b: &mut Loesungsblatt, wer: Wer) -> &mut Vec<Notiz> {
    match wer {
        Wer::Nutzer => &mut b.notizen,
        Wer::Tutor => &mut b.hinweise,
    }
}

/// A note or a hint (tutor) at a line, optionally at a cut-out of its formula. Gives
/// the sheet and the new ID.
pub fn notiz(
    vault: &Vault,
    blatt: Id,
    wer: Wer,
    anker: Anker,
    text: &str,
) -> Result<(Loesungsblatt, Id)> {
    let id = Id::new();
    aendern(vault, blatt, |b| {
        liste(b, wer).push(Notiz {
            id,
            anker,
            text: text.into(),
        });
        Ok(id)
    })
}

/// Changes the text of an own note or hint, `None` takes it away. A note of the user's is never
/// the tutor's to change, and a hint of the tutor's not the user's.
pub fn notiz_aendern(
    vault: &Vault,
    blatt: Id,
    wer: Wer,
    id: Id,
    text: Option<&str>,
) -> Result<Loesungsblatt> {
    aendern(vault, blatt, |b| {
        let fremd = match wer {
            Wer::Nutzer => &b.hinweise,
            Wer::Tutor => &b.notizen,
        };
        if fremd.iter().any(|n| n.id == id) {
            return Err(nein(match wer {
                Wer::Tutor => "Notizen des Nutzers ändert der Tutor nie.",
                Wer::Nutzer => "Ein Hinweis des Tutors ist keine eigene Notiz.",
            }));
        }
        let l = liste(b, wer);
        let i = l
            .iter()
            .position(|n| n.id == id)
            .ok_or_else(|| nein(format!("Die Notiz {id} gibt es auf dem Blatt nicht.")))?;
        match text {
            Some(t) => l[i].text = t.into(),
            None => {
                l.remove(i);
            }
        }
        Ok(())
    })
    .map(|(b, ())| b)
}

/// Meaning and unit of a symbol; one already there with the same `zeichen` is replaced.
pub fn symbol(vault: &Vault, blatt: Id, s: Symbol) -> Result<Loesungsblatt> {
    aendern(vault, blatt, |b| {
        match b.symbole.iter_mut().find(|x| x.zeichen == s.zeichen) {
            Some(x) => *x = s,
            None => b.symbole.push(s),
        }
        Ok(())
    })
    .map(|(b, ())| b)
}

/// Lines in the log the file does not have (a version lost, e.g. two devices at once) are
/// put back: a lost version of a line among its earlier ones, or as its current one if the log
/// has it after the file's current one; an appended line at the end of the last section if
/// that is its section. The file's current version never goes back to an older one. A whole
/// new section cannot come back, the log has no heading for it.
fn mit_log(vault: &Vault, mut b: Loesungsblatt) -> Result<Loesungsblatt> {
    let blatt = b.id.to_string();
    type LogFassung = (usize, bool, Fassung, Option<PruefSiegel>);
    // Per line, in log order: its section and every version the log has (with global log position
    // and whether it was a replacement).
    let mut zeilen: Vec<(Id, Option<String>, Vec<LogFassung>)> = Vec::new();
    let mut letzte_pos: std::collections::HashMap<Id, usize> = std::collections::HashMap::new();
    let mut letzter_ersatz: std::collections::HashMap<Id, usize> = std::collections::HashMap::new();
    for (log_pos, e) in protokoll::lesen(vault, Some(&b.brett.to_string()))?
        .into_iter()
        .enumerate()
    {
        // An uncovering a lost version of the file forgot stays uncovered (LZ1).
        if e.get("art").and_then(Value::as_str) == Some(AUFGEDECKT)
            && e.get("loesungsblatt").and_then(Value::as_str) == Some(blatt.as_str())
        {
            let ids: Vec<String> = serde_json::from_value(e["zeilen"].clone()).unwrap_or_default();
            for z in b.abschnitte.iter_mut().flat_map(|a| &mut a.zeilen) {
                if ids.contains(&z.id.to_string()) {
                    z.verdeckt = false;
                }
            }
            continue;
        }
        if e.get("art").and_then(Value::as_str) != Some("wb_blatt_geaendert")
            || e.get("loesungsblatt").and_then(Value::as_str) != Some(blatt.as_str())
        {
            continue;
        }
        let Ok(neu) = serde_json::from_value::<Zeile>(e["womit"].clone()) else {
            continue;
        };
        let ersetzt = e.get("tat").and_then(Value::as_str) == Some("ersetzt");
        let abschnitt = e.get("abschnitt").and_then(Value::as_str).map(Into::into);
        letzte_pos.insert(neu.id, log_pos);
        if ersetzt {
            letzter_ersatz.insert(neu.id, log_pos);
        }
        match zeilen.iter_mut().find(|(id, ..)| *id == neu.id) {
            Some((.., f)) => f.push((log_pos, ersetzt, neu.fassung, neu.pruef_siegel)),
            None => zeilen.push((
                neu.id,
                abschnitt,
                vec![(log_pos, ersetzt, neu.fassung, neu.pruef_siegel)],
            )),
        }
    }
    for (id, abschnitt, fassungen) in zeilen {
        let da = b
            .abschnitte
            .iter_mut()
            .flat_map(|a| &mut a.zeilen)
            .find(|z| z.id == id);
        match da {
            Some(z) => {
                // Where the log has the file's current version; not at all counts as newest.
                let jetzt = fassungen
                    .iter()
                    .rposition(|(_, _, f, _)| *f == z.fassung)
                    .unwrap_or(usize::MAX);
                let mut davor = Vec::new();
                let mut danach = Vec::new();
                let mut letztes_siegel = None;
                for (i, (_, _, f, s)) in fassungen.into_iter().enumerate() {
                    let bekannt = [&z.vorher, &davor, &danach].iter().any(|l| l.contains(&f));
                    if f == z.fassung || bekannt {
                        continue;
                    }
                    match i < jetzt {
                        true => davor.push(f),
                        false => {
                            danach.push(f);
                            letztes_siegel = s;
                        }
                    }
                }
                z.vorher.extend(davor);
                if let Some(letzte) = danach.pop() {
                    z.vorher.push(std::mem::replace(&mut z.fassung, letzte));
                    z.vorher.extend(danach);
                    z.pruef_siegel = letztes_siegel;
                }
            }
            None => {
                let Some(a) = b
                    .abschnitte
                    .last_mut()
                    .filter(|a| Some(a.id.to_string()) == abschnitt)
                else {
                    continue;
                };
                let mut f = fassungen.into_iter();
                let (_, _, erste, erstes_siegel) =
                    f.next().expect("a line in the log has a version");
                let mut z = Zeile {
                    id,
                    fassung: erste,
                    vorher: Vec::new(),
                    schicht: None,
                    verdeckt: false,
                    pruef_siegel: erstes_siegel,
                };
                for (_, _, neu, siegel) in f {
                    if neu != z.fassung && !z.vorher.contains(&neu) {
                        z.vorher.push(std::mem::replace(&mut z.fassung, neu));
                        z.pruef_siegel = siegel;
                    }
                }
                a.zeilen.push(z);
            }
        }
    }
    // Mirror `ersetzen_mit_siegel`: if a visible line in a `Schritt` section was replaced in the
    // log after the next visible `Formel`/`Ergebnis` line's last log event, clear the stale seal.
    for a in b
        .abschnitte
        .iter_mut()
        .filter(|a| a.art == AbschnittArt::Schritt)
    {
        for i in 0..a.zeilen.len() {
            if a.zeilen[i].verdeckt {
                continue;
            }
            let Some(&ersatz_pos) = letzter_ersatz.get(&a.zeilen[i].id) else {
                continue;
            };
            if let Some(folge) = a.zeilen[i + 1..].iter_mut().find(|f| !f.verdeckt) {
                if matches!(
                    folge.fassung.inhalt,
                    Inhalt::Formel { .. } | Inhalt::Ergebnis { .. }
                ) && letzte_pos.get(&folge.id).is_none_or(|&p| ersatz_pos > p)
                {
                    folge.pruef_siegel = None;
                }
            }
        }
    }
    // What the exercise sheet itself gives is open from the start (7. 12.); formulas pulled from
    // the script (`skript.is_some()`) stay covered until clicked or answered (#2000).
    for a in b
        .abschnitte
        .iter_mut()
        .filter(|a| a.art == AbschnittArt::Gegeben)
    {
        for z in &mut a.zeilen {
            if z.fassung.skript.is_none() {
                z.verdeckt = false;
            }
        }
    }
    Ok(b)
}

/// The sheet as it stands: the file, with what only the log still has put back. `None` if
/// there is no such sheet.
pub fn stand(vault: &Vault, id: Id) -> Result<Option<Loesungsblatt>> {
    lesen(vault, id)?.map(|b| mit_log(vault, b)).transpose()
}

#[cfg(test)]
mod tests;
