//! Stück 9 (NO9): what the exercise notes beside the help ladder, all in the board's log. A
//! wrong start only gets the direction the first time and the main script offered the second
//! (now or later, `skriptum_spaeter`); a miscalculation is pointed at, never solved
//! (`rechenfehler`); a prepared line the tutor replaces is a step with help (`ersetzt`). The
//! close reads it per part through [`super::teilaufgaben`]. See `docs/format/whiteboard.md`,
//! „Übungsregeln“.

use chrono::{DateTime, FixedOffset};
use serde_json::{json, Value};

use super::{
    begonnen, laufende, leiter, loesung, offener_ansatz, punkt_name, schreibe_tat, tat, vorab,
    WO_ANFANGEN,
};
use crate::bretter::abgelehnt;
use crate::bretter::plan::Lauf;
use crate::bretter::protokoll;
use crate::loesungsblatt::Zeile;
use crate::log::Event;
use crate::{Result, Vault};

/// A wrong start before any help (code before AI: the tutor judged it, the code decides what
/// follows). First miss: only the direction, nothing uncovered. Second: the place in the main
/// script, offered, not shown. `None` from the third on or once help came: the ladder as before.
pub(super) fn daneben(
    vault: &Vault,
    brett: &str,
    l: &Lauf,
    seit: &[Event],
    jetzt: DateTime<FixedOffset>,
) -> Result<Option<String>> {
    let mal = seit.iter().filter(|e| tat(e) == Some("daneben")).count();
    if leiter(seit) > 0 || mal > 1 {
        return Ok(None);
    }
    let (s, t) = begonnen(l)?;
    schreibe_tat(vault, brett, l, "daneben", None, None, jetzt)?;
    let punkt = punkt_name(l, s, t);
    Ok(Some(if mal == 0 {
        format!(
            "Sein Anfang bei {punkt} trägt so nicht. Nenn ihm in einem Satz nur die Richtung, in \
             die er denken soll, ohne den Anfang zu verraten und ohne etwas vorzurechnen; auf dem \
             Blatt bleibt alles zu. {WO_ANFANGEN}"
        )
    } else {
        format!(
            "Auch sein zweiter Anfang bei {punkt} trägt nicht. Biete ihm die Stelle im \
             Hauptskriptum an, zwing sie nicht auf: „Willst du die Stelle im Skriptum jetzt \
             lesen oder später?“ Jetzt: `uebung_hilfe` mit `stufe` 1. Später: `uebung_hilfe` \
             mit `spaeter` true. Schreib keine Zeile der Lösung. Dann halte an."
        )
    }))
}

/// „Später“ to the script offered after his second miss: kept as an open point for the close
/// (`skriptum_spaeter`), no help counted; the question for his start stays open.
pub fn skriptum_spaeter(
    vault: &Vault,
    brett: &str,
    jetzt: DateTime<FixedOffset>,
) -> Result<String> {
    let (l, _) = offener_ansatz(vault, brett)?;
    let (s, t) = begonnen(&l)?;
    schreibe_tat(vault, brett, &l, "skriptum_spaeter", None, None, jetzt)?;
    Ok(format!(
        "Er liest die Stelle im Skriptum später; sie steht beim Abschluss als offener Punkt. Sag \
         das in einem Satz und frag noch einmal, wie er bei {punkt} anfangen würde. Weiß er es \
         nicht, sagt er „Hilfe“. Schreib keine Zeile der Lösung. Dann halte an.",
        punkt = punkt_name(&l, s, t),
    ))
}

/// Index in `zeilen` of the first line where his formulas part from the sheet: the line after
/// the last one his formulas matched, in his order. `None` when every formula of his matches,
/// and on a part without lines, where there is nothing to point at.
pub(super) fn erste_abweichung(zeilen: &[&Zeile], seine: &[String]) -> Option<usize> {
    if zeilen.is_empty() {
        return None;
    }
    let mut nach = 0;
    for f in seine.iter().filter(|f| !f.trim().is_empty()) {
        match zeilen[nach.min(zeilen.len())..]
            .iter()
            .position(|z| loesung::passt(f, z))
        {
            Some(i) => nach += i + 1,
            None => return Some(nach.min(zeilen.len().saturating_sub(1))),
        }
    }
    None
}

/// True if a prepared sheet exists for the current part and the learner's first line already
/// parts from it (wrong starting equation, even when subsequent algebra is internally valid).
pub fn hat_ansatz_abweichung(vault: &Vault, brett: &str, formeln: &[String]) -> bool {
    let Ok((l, _)) = laufende(vault, brett) else {
        return false;
    };
    let Ok((s, t)) = begonnen(&l) else {
        return false;
    };
    let Ok(Some(b)) = vorab(vault, brett) else {
        return false;
    };
    let zeilen = loesung::teil_zeilen(&b, &l, s, t, false);
    erste_abweichung(&zeilen, formeln) == Some(0)
}

/// His result is off: the code compares his lines with the prepared ones of the part and
/// names the first that differs (`rechenfehler`, with its index in the part). The tutor only
/// points at it; nothing is uncovered or replaced.
pub fn rechenfehler(
    vault: &Vault,
    brett: &str,
    formeln: &[String],
    jetzt: DateTime<FixedOffset>,
) -> Result<String> {
    let (l, _) = laufende(vault, brett)?;
    let (s, t) = begonnen(&l)?;
    if formeln.iter().all(|f| f.trim().is_empty()) {
        return Err(abgelehnt(
            "`formeln` sind seine Zeilen in seiner Reihenfolge, je eine als `$…$`.",
        ));
    }
    let Some(b) = vorab(vault, brett)? else {
        return Err(abgelehnt(
            "Ohne vorbereitete Lösung auf dem Blatt vergleicht das Programm nichts: prüf seine \
             Zeilen selbst und zeig auf die erste, die nicht stimmt.",
        ));
    };
    let zeilen = loesung::teil_zeilen(&b, &l, s, t, false);
    if zeilen.is_empty() {
        return Err(abgelehnt(
            "Das Lösungsblatt hat zu dieser Teilaufgabe keine Zeile: prüf seine Zeilen selbst.",
        ));
    }
    let punkt = punkt_name(&l, s, t);
    let Some(i) = erste_abweichung(&zeilen, formeln) else {
        return Ok(format!(
            "Seine Zeilen bei {punkt} passen alle zum Blatt. Steckt trotzdem ein Fehler drin, \
             dann beim Einsetzen der Zahlen: prüf es mit `rechnen` und sag ihm nur, wo."
        ));
    };
    let mut e = json!({"art": "wb_uebung", "brett": brett, "plan": l.plan,
        "tat": "rechenfehler", "schritt": s, "zeile": i});
    if let Some(t) = t {
        e["teil"] = t.into();
    }
    let Value::Object(e) = e else { unreachable!() };
    protokoll::schreibe(vault, e, jetzt)?;
    Ok(format!(
        "Rechenfehler bei {punkt}: Seine Rechnung läuft in Zeile {n} dieser Teilaufgabe \
         auseinander (Zeile {id} des Lösungsblatts). Zeig nur auf diese Zeile und frag, was dort \
         anders sein muss. Rechne nicht vor, ersetze nichts und deck nichts auf. Dann halte an.",
        n = i + 1,
        id = zeilen[i].id,
    ))
}

/// After a line of a prepared sheet was replaced (a hang-up: the step written out at length,
/// the short version kept): `ersetzt` at the part it happened, so the close counts it as help.
/// Nothing when no exercise runs on the board any more.
pub(super) fn ersetzt(vault: &Vault, brett: &str, jetzt: DateTime<FixedOffset>) -> Result<()> {
    let Ok((l, _)) = laufende(vault, brett) else {
        return Ok(());
    };
    if l.bei.is_none() {
        return Ok(());
    }
    schreibe_tat(vault, brett, &l, "ersetzt", None, None, jetzt)
}
