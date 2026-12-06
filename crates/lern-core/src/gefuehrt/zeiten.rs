//! Where the wait of a typed tutor turn goes (TW1): median and p90 over the measured answers of
//! the log, per part (whole turn, first word, each call of the model, each tool, context size).
//! Reads only; the numbers come from the `tutor_nachricht` lines (`Messung`).

use std::collections::BTreeMap;

use serde_json::{Map, Value};

use super::{Aufrufzeit, Rundenzeit, ORDNER};
use crate::{log, Result, Vault};

/// One part with its count, median and 90th percentile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Teilzeit {
    pub name: String,
    pub anzahl: usize,
    pub median: u64,
    pub p90: u64,
}

/// The report over the last measured turns.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Zeiten {
    pub zuege: usize,
    /// Durations in ms.
    pub teile: Vec<Teilzeit>,
    /// Tokens of a call of the model.
    pub tokens: Vec<Teilzeit>,
    /// Model time of calls whose tool was refused and had to be written again, in ms.
    pub abgelehnt_ms: u64,
    /// Model time of all calls, in ms.
    pub modell_ms: u64,
}

/// Nearest-rank percentile `p` (0..=100) of `werte`; `None` when empty.
fn perzentil(werte: &mut [u64], p: usize) -> Option<u64> {
    if werte.is_empty() {
        return None;
    }
    werte.sort_unstable();
    let rang = (werte.len() * p).div_ceil(100).max(1);
    Some(werte[rang - 1])
}

fn teil(name: &str, mut werte: Vec<u64>) -> Option<Teilzeit> {
    Some(Teilzeit {
        name: name.to_string(),
        anzahl: werte.len(),
        median: perzentil(&mut werte, 50)?,
        p90: perzentil(&mut werte, 90)?,
    })
}

fn zahl(e: &Map<String, Value>, k: &str) -> Option<u64> {
    e.get(k).and_then(Value::as_u64)
}

/// Evaluates the last `letzte` measured answers of the tutor in the log.
pub fn auswerten(vault: &Vault, letzte: usize) -> Result<Zeiten> {
    let gelesen = log::read_shared(&vault.path(ORDNER))?;
    let mut zuege: Vec<&Map<String, Value>> = gelesen
        .events
        .iter()
        .filter(|e| {
            e.get("art").and_then(Value::as_str) == Some("tutor_nachricht")
                && e.get("rolle").and_then(Value::as_str) == Some("tutor")
                && e.get("dauer_ms").is_some()
        })
        .collect();
    zuege.drain(..zuege.len().saturating_sub(letzte));
    Ok(rechnen(&zuege))
}

/// Why the `brett_block` calls of the tutor were refused (test point 20, 0.8), from the trail of
/// the bridge: the reasons of the newest `letzte` refusals, each cut at its first sentence, with
/// how often it came, most frequent first. Reads only.
pub fn ablehnungen(vault: &Vault, letzte: usize) -> Result<Vec<(String, usize)>> {
    let gelesen = log::read_shared(&vault.path(crate::bruecke::SPUR_ORDNER))?;
    let mut nein: Vec<&Map<String, Value>> = gelesen
        .events
        .iter()
        .filter(|e| {
            let s = |k: &str| e.get(k).and_then(Value::as_str);
            s("art") == Some(crate::bruecke::TUTOR_ART)
                && s("werkzeug") == Some("brett_block")
                && s("ergebnis") == Some("abgelehnt")
        })
        .collect();
    nein.drain(..nein.len().saturating_sub(letzte));
    let mut zaehler: BTreeMap<String, usize> = BTreeMap::new();
    for e in nein {
        let grund = e
            .get("grund")
            .and_then(Value::as_str)
            .unwrap_or("ohne Grund");
        let satz = erster_satz(grund);
        *zaehler.entry(satz.chars().take(70).collect()).or_default() += 1;
    }
    let mut liste: Vec<_> = zaehler.into_iter().collect();
    liste.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    Ok(liste)
}

/// The first sentence of a reason: up to a full stop or colon that is followed by a space (or ends
/// the text). A point or colon inside a word, as in a field name `titel.zeile` or `wb:feld`, does not
/// end it (#139).
fn erster_satz(grund: &str) -> &str {
    let b = grund.as_bytes();
    for (i, c) in grund.char_indices() {
        if (c == '.' || c == ':') && b.get(i + 1).is_none_or(|n| n.is_ascii_whitespace()) {
            return grund[..i].trim();
        }
    }
    grund.trim()
}

/// [`ablehnungen`] as plain text, empty without a refusal.
pub fn ablehnungen_text(liste: &[(String, usize)]) -> String {
    if liste.is_empty() {
        return String::new();
    }
    let alle: usize = liste.iter().map(|(_, n)| n).sum();
    let mut t = format!("\nAbgelehnte Blöcke (`brett_block`): {alle}\n");
    for (grund, n) in liste {
        t.push_str(&format!("{n:>5}  {grund}\n"));
    }
    t
}

/// End of the first `brett_block` that was not refused, with the tools before it in its round.
fn erste_kachel(runden: &[Rundenzeit]) -> Option<u64> {
    runden.iter().find_map(|r| {
        let mut bis = u64::from(r.ende_ms);
        for w in &r.werkzeuge {
            bis += u64::from(w.dauer_ms);
            if w.werkzeug == "brett_block" && !w.abgelehnt {
                return Some(bis);
            }
        }
        None
    })
}

fn rechnen(zuege: &[&Map<String, Value>]) -> Zeiten {
    let mut mit = Vec::new();
    let mut ohne = Vec::new();
    let mut wort = Vec::new();
    let mut kachel = Vec::new();
    let mut modell = Vec::new();
    let mut kontext = Vec::new();
    let mut aus = Vec::new();
    let mut werkzeuge: BTreeMap<String, Vec<u64>> = BTreeMap::new();
    let mut z = Zeiten {
        zuege: zuege.len(),
        ..Zeiten::default()
    };
    for e in zuege {
        let dauer = zahl(e, "dauer_ms").unwrap_or(0);
        if zahl(e, "werkzeug_runden").unwrap_or(0) > 0 {
            mit.push(dauer);
        } else {
            ohne.push(dauer);
        }
        wort.extend(zahl(e, "erstes_wort_ms"));
        let runden: Vec<Rundenzeit> = e
            .get("runden")
            .and_then(|r| serde_json::from_value(r.clone()).ok())
            .unwrap_or_default();
        // A line from before TW2 has no `erste_kachel_ms`: the first block stood once its call ran.
        let aufrufe: Vec<Aufrufzeit> = e
            .get("aufrufe")
            .and_then(|r| serde_json::from_value(r.clone()).ok())
            .unwrap_or_default();
        kachel.extend(
            zahl(e, "erste_kachel_ms")
                .or_else(|| erste_kachel(&runden))
                .or_else(|| super::erste_kachel(&aufrufe).map(u64::from)),
        );
        for r in runden {
            let ms = u64::from(r.ende_ms.saturating_sub(r.start_ms));
            modell.push(ms);
            z.modell_ms += ms;
            kontext.push(r.kontext_tokens);
            aus.push(r.aus_tokens);
            if r.werkzeuge.iter().any(|w| w.abgelehnt) {
                z.abgelehnt_ms += ms;
            }
            for w in r.werkzeuge {
                werkzeuge
                    .entry(w.werkzeug)
                    .or_default()
                    .push(u64::from(w.dauer_ms));
            }
        }
    }
    z.teile = [
        teil("Zug mit Werkzeug", mit),
        teil("Zug ohne Werkzeug", ohne),
        teil("Erstes Wort", wort),
        teil("Erste Kachel", kachel),
        teil("Modell je Aufruf", modell),
    ]
    .into_iter()
    .flatten()
    .chain(
        werkzeuge
            .into_iter()
            .filter_map(|(n, w)| teil(&format!("Werkzeug {n}"), w)),
    )
    .collect();
    z.tokens = [teil("Kontext", kontext), teil("Ausgabe", aus)]
        .into_iter()
        .flatten()
        .collect();
    z
}

/// The report as a plain text table.
pub fn tabelle(z: &Zeiten) -> String {
    let mut t = format!("Tutor-Züge mit Messung: {}\n\n", z.zuege);
    t.push_str(&format!(
        "{:<28} {:>6} {:>9} {:>9}\n",
        "Teil", "Anzahl", "Median", "p90"
    ));
    let s = |ms: u64| format!("{:.1} s", ms as f64 / 1000.0);
    for x in &z.teile {
        t.push_str(&format!(
            "{:<28} {:>6} {:>9} {:>9}\n",
            x.name,
            x.anzahl,
            s(x.median),
            s(x.p90)
        ));
    }
    for x in &z.tokens {
        t.push_str(&format!(
            "{:<28} {:>6} {:>9} {:>9}\n",
            format!("{} (Tokens)", x.name),
            x.anzahl,
            x.median,
            x.p90
        ));
    }
    if z.modell_ms > 0 {
        t.push_str(&format!(
            "\nModellzeit in Aufrufen mit abgelehntem Werkzeug: {} von {} ({} %)\n",
            s(z.abgelehnt_ms),
            s(z.modell_ms),
            z.abgelehnt_ms * 100 / z.modell_ms
        ));
    }
    t
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn refused_blocks_are_counted_by_the_first_sentence_of_their_reason() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        let spur = |werkzeug: &str, ergebnis: &str, grund: Option<&str>| {
            crate::bruecke::tutor_spur_mit(&v, werkzeug, ergebnis, None, grund).unwrap()
        };
        spur(
            "brett_block",
            "abgelehnt",
            Some("Die Skizze hat keine Beschriftung. Beschrifte."),
        );
        spur(
            "brett_block",
            "abgelehnt",
            Some("Die Skizze hat keine Beschriftung. Anders."),
        );
        spur(
            "brett_block",
            "abgelehnt",
            Some("Ein anderes Whiteboard ist offen: wechsle."),
        );
        // A point inside a field name does not end the sentence.
        spur(
            "brett_block",
            "abgelehnt",
            Some("Feld `kachel.titel` fehlt: setze es."),
        );
        spur("brett_block", "abgelehnt", None);
        spur("brett_block", "angemerkt", None);
        spur("suche", "abgelehnt", Some("Zählt nicht."));
        let l = ablehnungen(&v, 100).unwrap();
        assert_eq!(
            l,
            [
                ("Die Skizze hat keine Beschriftung".to_string(), 2),
                ("Ein anderes Whiteboard ist offen".to_string(), 1),
                ("Feld `kachel.titel` fehlt".to_string(), 1),
                ("ohne Grund".to_string(), 1),
            ]
        );
        assert_eq!(ablehnungen(&v, 1).unwrap(), [("ohne Grund".to_string(), 1)]);
        let t = ablehnungen_text(&l);
        assert!(t.contains("Abgelehnte Blöcke (`brett_block`): 5"), "{t}");
        assert!(ablehnungen_text(&[]).is_empty());
    }

    #[test]
    fn median_and_p90_per_part_and_the_time_lost_to_refused_tools() {
        let a = json!({"art": "tutor_nachricht", "rolle": "tutor", "dauer_ms": 81_000,
        "erstes_wort_ms": 10_000, "werkzeug_runden": 2, "runden": [
            {"start_ms": 0, "ende_ms": 12_000, "kontext_tokens": 66_000, "aus_tokens": 1_000,
             "werkzeuge": [{"werkzeug": "suche", "dauer_ms": 7_000}]},
            {"start_ms": 19_000, "ende_ms": 58_000, "kontext_tokens": 78_000, "aus_tokens": 4_500,
             "werkzeuge": [{"werkzeug": "brett_block", "dauer_ms": 50, "abgelehnt": true}]},
            {"start_ms": 58_000, "ende_ms": 73_000, "kontext_tokens": 83_000, "aus_tokens": 2_100,
             "werkzeuge": [{"werkzeug": "brett_block", "dauer_ms": 500}]},
        ]});
        let b = json!({"art": "tutor_nachricht", "rolle": "tutor", "dauer_ms": 5_000,
            "erstes_wort_ms": 4_000, "werkzeug_runden": 0, "erste_kachel_ms": 3_000});
        let z = rechnen(&[a.as_object().unwrap(), b.as_object().unwrap()]);
        assert_eq!(z.zuege, 2);
        let von = |n: &str| z.teile.iter().find(|t| t.name == n).cloned().unwrap();
        assert_eq!(von("Zug mit Werkzeug").median, 81_000);
        assert_eq!(von("Zug ohne Werkzeug").median, 5_000);
        assert_eq!(
            (von("Erstes Wort").median, von("Erstes Wort").p90),
            (4_000, 10_000)
        );
        let m = von("Modell je Aufruf");
        assert_eq!((m.anzahl, m.median, m.p90), (3, 15_000, 39_000));
        assert_eq!(von("Werkzeug suche").median, 7_000);
        // Measured (TW2) or, before, the end of the first block that was not refused.
        let k = von("Erste Kachel");
        assert_eq!((k.anzahl, k.median, k.p90), (2, 3_000, 73_500));
        assert_eq!((z.abgelehnt_ms, z.modell_ms), (39_000, 66_000));
        assert_eq!(z.tokens[0].median, 78_000);
        assert!(tabelle(&z).contains("39.0 s von 66.0 s (59 %)"));
    }

    #[test]
    fn an_empty_log_gives_an_empty_report() {
        let z = rechnen(&[]);
        assert_eq!((z.zuege, z.teile.len()), (0, 0));
        assert!(tabelle(&z).starts_with("Tutor-Züge mit Messung: 0"));
    }
}
