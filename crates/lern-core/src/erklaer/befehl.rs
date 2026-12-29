//! A question in between while a prepared lesson plays (0.8.9, H6): what the tutor reads about the
//! tile on show (step, parts, sliders), his commands to it as `wb_befehl`, and how the tile goes
//! back to where the script stood when the lesson goes on. See `docs/format/erklaerkachel.md`.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{abschnitte, befehl_fehler, liste, probe_von, Abschnitt, Befehl, Probe, MAX_BEFEHLE};
use crate::bretter::protokoll;
use crate::error::{Error, Result};
use crate::log::Event;
use crate::{tafeln, Vault};

/// The place in a lesson: the section of point `punkt` of `plan`, at line `zeile` of its script.
struct Ort {
    abschnitt: Abschnitt,
    probe: Option<Probe>,
    /// The step the script put the tile on by this line.
    schritt: u32,
    /// The tutor's commands at this place so far, oldest first.
    befehle: Vec<Befehl>,
}

fn ist(e: &Event, art: &str) -> bool {
    e.get("art").and_then(Value::as_str) == Some(art)
}

/// The step after these commands, starting at `schritt`.
fn nach(schritt: u32, befehle: &[Befehl]) -> u32 {
    befehle.iter().fold(schritt, |s, b| match b {
        Befehl::Schritt(n) => *n,
        _ => s,
    })
}

fn ort(vault: &Vault, plan: &str, punkt: usize, zeile: usize) -> Result<Ort> {
    let abschnitt = abschnitte(vault, plan)?
        .into_iter()
        .find(|a| a.punkt == punkt)
        .ok_or_else(|| {
            Error::Rejected(format!(
                "Zu `punkt` {punkt} gibt es in der Lektion {plan} keinen Abschnitt."
            ))
        })?;
    let n = abschnitt.drehbuch.len();
    if zeile >= n {
        return Err(Error::Rejected(format!(
            "`zeile` ist {zeile}, das Drehbuch hat {n} Sätze (gezählt ab 0)."
        )));
    }
    let gesagt: Vec<Befehl> = abschnitt.drehbuch[..=zeile]
        .iter()
        .flat_map(|s| s.befehle.clone())
        .collect();
    // shortcut: a lesson played twice shares its place with the first run; key by run if the
    // window ever replays a plan.
    let befehle = protokoll::lesen(vault, None)?
        .into_iter()
        .filter(|e| {
            ist(e, "wb_befehl")
                && e.get("plan").and_then(Value::as_str) == Some(plan)
                && e.get("punkt").and_then(Value::as_u64) == Some(punkt as u64)
                && e.get("zeile").and_then(Value::as_u64) == Some(zeile as u64)
        })
        .filter_map(|e| serde_json::from_value::<Vec<Befehl>>(e.get("befehle")?.clone()).ok())
        .flatten()
        .collect();
    Ok(Ort {
        probe: probe_von(vault, &abschnitt.tafel)?,
        schritt: nach(0, &gesagt),
        abschnitt,
        befehle,
    })
}

/// What the tutor reads with a question while the section of `punkt` plays at line `zeile`:
/// the tile, the step it stands on, the parts seen and still to come, the sliders, and how to
/// answer. Fixed words, so going on afterwards is not left to his mood.
pub fn kontext(vault: &Vault, plan: &str, punkt: usize, zeile: usize) -> Result<String> {
    let o = ort(vault, plan, punkt, zeile)?;
    let titel = tafeln::lesen(vault, &o.abschnitt.tafel)?.tafel.titel;
    let schritt = nach(o.schritt, &o.befehle);
    let d = &o.abschnitt.drehbuch;
    let mut aus = format!(
        "Zwischenfrage in der vorbereiteten Lektion: Gezeigt ist die Erklärkachel „{titel}“ \
         (Abschnitt {}, Satz {} von {}: „{}“).",
        punkt + 1,
        zeile + 1,
        d.len(),
        d[zeile].satz
    );
    match &o.probe {
        Some(p) => {
            let (da, spaeter): (Vec<_>, Vec<_>) = p.teile.iter().partition(|t| t.ab <= schritt);
            aus.push_str(&format!(
                " Sie steht auf Schritt {schritt} von {}. Zu sehen: {}.",
                p.schritte,
                liste(da.iter().map(|t| t.name.clone()))
            ));
            if !spaeter.is_empty() {
                let s = liste(
                    spaeter
                        .iter()
                        .map(|t| format!("{} (ab Schritt {})", t.name, t.ab)),
                );
                aus.push_str(&format!(" Erst später: {s}."));
            }
            if !p.regler.is_empty() {
                let r = liste(
                    p.regler
                        .iter()
                        .map(|r| format!("{} ({} bis {})", r.name, r.von, r.bis)),
                );
                aus.push_str(&format!(" Regler: {r}."));
            }
        }
        None => aus.push_str(&format!(
            " Sie steht auf Schritt {schritt}; ihre Probe fehlt, Teile und Regler sind unbekannt."
        )),
    }
    aus.push_str(&format!(
        "\nAntworte kurz im Chat. Zeig dabei in der Kachel mit `erklaer_befehl` (`plan` {plan}, \
         `punkt` {punkt}, `zeile` {zeile}); es wirkt sofort: `schritt`, `zeige` auf einen Teil, \
         der zu sehen ist, `regler`, `weg`. Bei `regler` klar trennen: Soll er selbst \
         ausprobieren („Stell mal auf …“), ruf keinen `regler`-Befehl auf und warte; \
         demonstrierst du es selbst, sag es in der Ich-Form („Ich stelle den Regler jetzt \
         auf …“) und setze den Befehl. Braucht die Antwort ein neues Bild, bau eine Kachel \
         mit `erklaer_bauen` (derselbe `plan`) und sag vorher kurz „ich zeichne kurz“; \
         `erklaer_bauen` legt nichts aufs Whiteboard, also leg sie danach mit `brett_lege` als \
         `tafel` hin (`ziel` die zurückgegebene `tafel`, `b` und `h` ihre Größe in px durch 10, \
         sonst 96 und 54). Danach geht das Drehbuch mit seinem Weiter an derselben Stelle weiter; mach nicht selbst \
         weiter.\n"
    ));
    Ok(aus)
}

/// The line `wb_befehl` for commands at this place, with the tile of the section and the
/// whiteboard its plan runs on, if it runs yet. [`protokoll::schreibe`] checks it.
pub fn ereignis(
    vault: &Vault,
    plan: &str,
    punkt: usize,
    zeile: usize,
    befehle: &Value,
) -> Result<Event> {
    let o = ort(vault, plan, punkt, zeile)?;
    let brett = protokoll::lesen(vault, None)?
        .into_iter()
        .rev()
        .find(|e| ist(e, "wb_plan") && e.get("plan").and_then(Value::as_str) == Some(plan))
        .and_then(|e| e.get("brett").cloned());
    let mut e = Event::new();
    e.insert("art".into(), "wb_befehl".into());
    e.insert("plan".into(), plan.into());
    e.insert("punkt".into(), punkt.into());
    e.insert("zeile".into(), zeile.into());
    e.insert("tafel".into(), o.abschnitt.tafel.into());
    e.insert("befehle".into(), befehle.clone());
    if let Some(b) = brett {
        e.insert("brett".into(), b);
    }
    Ok(e)
}

/// What the log needs for `wb_befehl`: the section and line exist, the tile is the section's,
/// and every command names a step, a part seen by then or a slider in range of its probe.
pub fn pruefe(vault: &Vault, e: &Event) -> Result<std::result::Result<(), String>> {
    let Some(punkt) = e.get("punkt").and_then(Value::as_u64) else {
        return Ok(Err("`punkt` fehlt oder ist keine ganze Zahl ab 0.".into()));
    };
    let Some(zeile) = e.get("zeile").and_then(Value::as_u64) else {
        return Ok(Err("`zeile` fehlt oder ist keine ganze Zahl ab 0.".into()));
    };
    let plan = e.get("plan").and_then(Value::as_str).unwrap_or_default();
    let o = match ort(vault, plan, punkt as usize, zeile as usize) {
        Ok(o) => o,
        Err(Error::Rejected(t)) => return Ok(Err(t)),
        Err(f) => return Err(f),
    };
    if e.get("tafel").and_then(Value::as_str) != Some(o.abschnitt.tafel.as_str()) {
        return Ok(Err(format!(
            "`tafel` ist die Kachel des Abschnitts, {}.",
            o.abschnitt.tafel
        )));
    }
    let befehle: Vec<Befehl> =
        match serde_json::from_value(e.get("befehle").cloned().unwrap_or(Value::Null)) {
            Ok(b) => b,
            Err(f) => return Ok(Err(format!("`befehle`: {f}"))),
        };
    if !(1..=MAX_BEFEHLE).contains(&befehle.len()) {
        return Ok(Err(format!(
            "`befehle` hat 1 bis {MAX_BEFEHLE} Befehle, nicht {}.",
            befehle.len()
        )));
    }
    let mut schritt = nach(o.schritt, &o.befehle);
    let fehler: Vec<String> = befehle
        .iter()
        .enumerate()
        .filter_map(|(j, b)| {
            befehl_fehler(b, o.probe.as_ref(), &mut schritt).map(|f| format!("`befehle[{j}]`: {f}"))
        })
        .collect();
    Ok(match fehler.is_empty() {
        true => Ok(()),
        false => Err(fehler.join(" ")),
    })
}

fn zurueck_aus(o: &Ort, zeile: usize) -> Vec<Befehl> {
    if o.befehle.is_empty() {
        return Vec::new();
    }
    let mut aus = vec![Befehl::Weg(true), Befehl::Schritt(o.schritt)];
    for b in o.abschnitt.drehbuch[..=zeile]
        .iter()
        .flat_map(|s| &s.befehle)
    {
        if let Befehl::Regler(r) = b {
            aus.retain(|x| !matches!(x, Befehl::Regler(a) if a.name == r.name));
            aus.push(b.clone());
        }
    }
    aus
}

/// What brings the tile back to where the script stood at this line, once the lesson goes on
/// after a question: empty if the tutor sent nothing here, else all marks away, the step of the
/// script and the sliders it set.
// shortcut: a slider the tutor moved that the script never set keeps his value, and a `streichen`
// of the script before this line goes with `weg`; the probe would need each slider's start value.
pub fn zurueck(vault: &Vault, plan: &str, punkt: usize, zeile: usize) -> Result<Vec<Befehl>> {
    let o = ort(vault, plan, punkt, zeile)?;
    Ok(zurueck_aus(&o, zeile))
}

/// IPC-/JSON-ready return payload for a side-branch question in a prepared lesson (DID-02):
/// identifies the tile, script position, optional board anchor, and the exact commands that
/// restore step, marks, and sliders in one click.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Ruecksprung {
    pub plan: String,
    pub punkt: usize,
    pub zeile: usize,
    pub tafel: String,
    pub schritt: u32,
    pub befehle: Vec<Befehl>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anker: Option<crate::bretter::plan::SeitenastKontext>,
}

/// Builds the deterministic JSON-/IPC-ready return payload for `(plan, punkt, zeile)`, optionally
/// attaching the running board's [`crate::bretter::plan::SeitenastKontext`].
pub fn ruecksprung(
    vault: &Vault,
    plan: &str,
    punkt: usize,
    zeile: usize,
    brett: Option<&str>,
) -> Result<Ruecksprung> {
    let o = ort(vault, plan, punkt, zeile)?;
    let befehle = zurueck_aus(&o, zeile);
    let anker = match brett {
        Some(b) => crate::bretter::plan::seitenast_anker(vault, b, Some(punkt), Some(zeile))?,
        None => None,
    };
    Ok(Ruecksprung {
        plan: plan.to_string(),
        punkt,
        zeile,
        tafel: o.abschnitt.tafel,
        schritt: o.schritt,
        befehle,
        anker,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::erklaer::ReglerWert;
    use crate::tafeln::Quelle;
    use chrono::{DateTime, FixedOffset};
    use serde_json::json;

    const PLAN: &str = "01M61H2E00000000000000PA01";
    const SEITE: &str = r#"<div data-schritt="1" data-teil="linie">Linie</div>
<div data-schritt="3" data-teil="zylinder">Zylinder</div>
<div data-schritt="3" data-teil="deckel">Deckel</div>"#;

    fn jetzt() -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339("2026-11-30T10:00:00+01:00").unwrap()
    }

    fn schreibe(v: &Vault, e: Value) -> Result<()> {
        protokoll::schreibe(v, e.as_object().unwrap().clone(), jetzt()).map(drop)
    }

    /// A vault with a probed tile and the section of point 0 in three lines.
    fn lektion() -> (tempfile::TempDir, Vault, String) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let n = tafeln::neu(
            &v,
            "Linienladung",
            Quelle::Geruest(SEITE),
            None,
            &[],
            jetzt(),
        );
        let tafel = tafeln::schreiben(&v, &n.unwrap()).unwrap().id;
        schreibe(&v, json!({"art": "wb_probe", "plan": PLAN, "tafel": tafel, "schritte": 3,
            "teile": [{"name": "linie", "ab": 1}, {"name": "zylinder", "ab": 3}, {"name": "deckel", "ab": 3}],
            "regler": [{"name": "lambda", "von": -2, "bis": 2}], "befunde": []}))
        .unwrap();
        schreibe(&v, json!({"art": "wb_abschnitt", "plan": PLAN, "punkt": 0, "tafel": tafel,
            "drehbuch": [
                {"satz": "Eine lange Linie mit $\\lambda$.", "befehle": [{"schritt": 1}]},
                {"satz": "Darum ein Zylinder.", "befehle": [{"schritt": 3}, {"regler": {"name": "lambda", "wert": 2}}]},
                {"satz": "Der Fluss geht nur durch den Mantel."},
            ]}))
        .unwrap();
        (dir, v, tafel)
    }

    fn befehl(v: &Vault, zeile: usize, b: Value) -> Result<()> {
        let e = ereignis(v, PLAN, 0, zeile, &b)?;
        protokoll::schreibe(v, e, jetzt()).map(drop)
    }

    /// Test point 7 (core): the question knows the tile, its step, its parts and sliders, the
    /// tool and that the script goes on at the same place.
    #[test]
    fn the_question_gets_the_tile_its_step_parts_and_sliders() {
        let (_d, v, _) = lektion();
        let k = kontext(&v, PLAN, 0, 0).unwrap();
        for w in [
            "„Linienladung“",
            "Satz 1 von 3: „Eine lange Linie mit $\\lambda$.“",
            "Schritt 1 von 3",
            "Zu sehen: linie.",
            "Erst später: deckel (ab Schritt 3), zylinder (ab Schritt 3).",
            "Regler: lambda (-2 bis 2).",
            "`erklaer_befehl` (`plan` 01M61H2E00000000000000PA01, `punkt` 0, `zeile` 0)",
            "„ich zeichne kurz“",
            "mit `brett_lege` als `tafel` hin (`ziel` die zurückgegebene `tafel`",
            "an derselben Stelle weiter",
            "keinen `regler`-Befehl",
            "Ich-Form",
        ] {
            assert!(k.contains(w), "{w} fehlt: {k}");
        }
        let k = kontext(&v, PLAN, 0, 2).unwrap();
        assert!(k.contains("Zu sehen: deckel, linie, zylinder.") && !k.contains("Erst später"));
        let f = kontext(&v, PLAN, 0, 3).unwrap_err().to_string();
        assert!(f.contains("das Drehbuch hat 3 Sätze"), "{f}");
        let f = kontext(&v, PLAN, 1, 0).unwrap_err().to_string();
        assert!(f.contains("keinen Abschnitt"), "{f}");
    }

    /// Test point 7 (core): „kreist den Deckel ein“ is checked like the script, against the step
    /// the tile stands on, and the tutor's own jump counts for what follows.
    #[test]
    fn a_command_is_checked_against_the_step_the_tile_stands_on() {
        let (_d, v, tafel) = lektion();
        let kreis = json!([{"zeige": {"art": "kreis", "teil": "deckel"}}]);
        let f = befehl(&v, 0, kreis.clone()).unwrap_err().to_string();
        assert!(f.contains("Teil „deckel“ ist erst ab Schritt 3"), "{f}");
        let f = befehl(&v, 2, json!([{"zeige": {"art": "kreis", "teil": "boden"}}]));
        assert!(f
            .unwrap_err()
            .to_string()
            .contains("es gibt: deckel, linie, zylinder"));
        let f = befehl(&v, 2, json!([{"regler": {"name": "lambda", "wert": 5}}]));
        assert!(f.unwrap_err().to_string().contains("von -2 bis 2, nicht 5"));
        assert!(befehl(&v, 2, json!([])).is_err());
        befehl(&v, 2, kreis.clone()).unwrap();
        // A jump of his own first, then the lid is there; and the next question knows it.
        befehl(
            &v,
            0,
            json!([{"schritt": 3}, {"zeige": {"art": "kreis", "teil": "deckel"}}]),
        )
        .unwrap();
        befehl(&v, 0, kreis).unwrap();
        assert!(kontext(&v, PLAN, 0, 0).unwrap().contains("Schritt 3 von 3"));
        let log: Vec<Event> = protokoll::lesen(&v, None)
            .unwrap()
            .into_iter()
            .filter(|e| ist(e, "wb_befehl"))
            .collect();
        assert_eq!(log.len(), 3);
        assert_eq!(log[0]["tafel"], tafel.as_str());
        assert!(log[0].get("brett").is_none());
        // Another tile than the section's is refused.
        let mut e = ereignis(&v, PLAN, 0, 2, &json!([{"weg": true}])).unwrap();
        e.insert("tafel".into(), "01M61H2E00000000000000TA99".into());
        let f = protokoll::schreibe(&v, e, jetzt()).unwrap_err().to_string();
        assert!(f.contains("Kachel des Abschnitts"), "{f}");
    }

    /// Once the lesson runs on a whiteboard, the command names it, so the app finds it there.
    #[test]
    fn a_command_names_the_whiteboard_of_its_lesson() {
        let (_d, v, _) = lektion();
        let brett = crate::bretter::anlegen(&v, "Gauß", None, None, None)
            .unwrap()
            .id;
        schreibe(
            &v,
            json!({"art": "wb_plan", "brett": brett, "plan": PLAN, "ablauf": "lektion",
            "schritte": [{"titel": "Gauß"}]}),
        )
        .unwrap();
        let e = ereignis(&v, PLAN, 0, 0, &json!([{"weg": true}])).unwrap();
        assert_eq!(e["brett"], brett.as_str());
        protokoll::schreibe(&v, e, jetzt()).unwrap();
    }

    /// Test point 7 (core): after „Weiter“ the tile stands where the script left it, so the next
    /// line plays as prepared; untouched, it stays as it is.
    #[test]
    fn going_on_puts_the_tile_back_where_the_script_stood() {
        let (_d, v, _) = lektion();
        assert!(zurueck(&v, PLAN, 0, 2).unwrap().is_empty());
        befehl(&v, 0, json!([{"schritt": 3}])).unwrap();
        assert_eq!(
            zurueck(&v, PLAN, 0, 0).unwrap(),
            [Befehl::Weg(true), Befehl::Schritt(1)]
        );
        befehl(&v, 2, json!([{"regler": {"name": "lambda", "wert": -1}}])).unwrap();
        assert_eq!(
            zurueck(&v, PLAN, 0, 2).unwrap(),
            [
                Befehl::Weg(true),
                Befehl::Schritt(3),
                Befehl::Regler(ReglerWert {
                    name: "lambda".into(),
                    wert: 2.0
                })
            ]
        );
    }

    /// DID-02: IPC-/JSON-ready return payload carries anchor + exact step and slider reset.
    #[test]
    fn ruecksprung_serializes_anchor_and_restores_step_and_sliders() {
        let (_d, v, tafel) = lektion();
        let brett = crate::bretter::anlegen(&v, "Gauß", None, None, None)
            .unwrap()
            .id;
        schreibe(
            &v,
            json!({
                "art": "wb_plan",
                "brett": brett,
                "plan": PLAN,
                "ablauf": "lektion",
                "schritte": [{"titel": "Linienladung"}, {"titel": "Kugel"}]
            }),
        )
        .unwrap();
        schreibe(
            &v,
            json!({"art": "wb_schritt", "brett": brett, "plan": PLAN, "schritt": 0}),
        )
        .unwrap();

        let leer = ruecksprung(&v, PLAN, 0, 2, Some(&brett)).unwrap();
        assert_eq!(leer.plan, PLAN);
        assert_eq!(leer.punkt, 0);
        assert_eq!(leer.zeile, 2);
        assert_eq!(leer.tafel, tafel);
        assert_eq!(leer.schritt, 3);
        assert!(leer.befehle.is_empty());
        let anker = leer.anker.as_ref().expect("running lesson anchor");
        assert_eq!(anker.schritt_nr, 1);
        assert_eq!(anker.gesamt, 2);
        assert_eq!(anker.titel, "Linienladung");
        assert_eq!(anker.abschnitt_punkt, Some(0));
        assert_eq!(anker.drehbuch_zeile, Some(2));

        befehl(
            &v,
            2,
            json!([{"schritt": 1}, {"regler": {"name": "lambda", "wert": -1}}]),
        )
        .unwrap();
        let danach = ruecksprung(&v, PLAN, 0, 2, Some(&brett)).unwrap();
        assert_eq!(
            danach.befehle,
            [
                Befehl::Weg(true),
                Befehl::Schritt(3),
                Befehl::Regler(ReglerWert {
                    name: "lambda".into(),
                    wert: 2.0,
                }),
            ]
        );
        let wert = serde_json::to_value(&danach).unwrap();
        let rundreise: Ruecksprung = serde_json::from_value(wert).unwrap();
        assert_eq!(rundreise, danach);
    }
}
