//! Background review of learned rules (#2128, FL8A), after ACE (Reflector + Curator): a small,
//! cheap model gets a contrast package of the best and the failed sessions and answers with
//! atomic rule deltas; Rust checks each delta hard against G1 before it becomes a proposal the
//! user takes or undoes with one tap. Active rules are pruned by their effect, not by age.
//! Nothing here calls a model: the caller sends [`kontrast_paket`] and hands the answer to
//! [`pruefe`].

use std::collections::{BTreeMap, BTreeSet};

use lern_core::gehirn::{
    berechne_objektiv, berechne_wirkung, g1_pruefen, G1Urteil, WirkungsSignal,
};
use serde::{Deserialize, Serialize};

/// Sessions per side of the contrast package: enough to see a pattern, little enough for a
/// small model.
pub const PRO_SEITE: usize = 3;

/// Scopes a delta may not have: G1 (the gold core) is never written by the running tutor, and a
/// rule for everything is G1 in disguise.
const G1_BEREICHE: &[&str] = &["g1", "alle", "global", "*", "gold-kern", "haupt-brain"];
/// Phrases that turn the gold core round („Lösung erst nach eigenem Versuch“).
/// shortcut: a word list, not a parser; when the reviewer writes freer text, check by a model
/// vote on top.
const G1_GEGEN: &[&str] = &[
    "lösung sofort",
    "sofort die lösung",
    "ohne eigenen versuch",
    "ohne ansatz",
    "gleich vorrechnen",
];

/// One finished session as the reviewer sees it (a summary, never the log itself).
#[derive(Debug, Clone, PartialEq)]
pub struct Sitzungsbilanz {
    pub id: String,
    /// Delayed effect: 7-day retention, transfer, A/B click.
    pub signal: WirkungsSignal,
    /// A few words: what the tutor did, where it stuck.
    pub kurz: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Aktion {
    Neu,
    Verstaerken,
    Ausmustern,
}

/// One atomic change to one rule, as the reviewer writes it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RegelDelta {
    pub id: String,
    /// Narrow: a subject, a mode or a template (`optik`, `ueben`, `strahlengang`).
    pub geltungsbereich: String,
    /// The rule in one sentence.
    pub regel: String,
    pub hilfreich: u32,
    pub schaedlich: u32,
    pub beleg_sitzungen: Vec<String>,
    pub aktion: Aktion,
}

/// Why a delta was thrown out.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Verworfen {
    /// Empty `id`, `geltungsbereich` or `regel`.
    Unvollstaendig,
    /// No session as evidence, or one that is not in the package.
    KeinBeleg,
    /// Scope is G1 or everything.
    G1Bereich,
    /// The rule turns a G1 principle round.
    G1Regel,
    /// The evidence sessions are below the G1 baseline (`lern_core` guardrail).
    G1Blockiert,
    /// More harm than help counted, yet it should come or grow.
    MehrSchaden,
}

/// A delta that passed: the user takes it; `undo` names it for the one-tap undo.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Vorschlag {
    pub delta: RegelDelta,
    pub undo: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Pruefung {
    pub vorschlaege: Vec<Vorschlag>,
    pub verworfen: Vec<(String, Verworfen)>,
}

/// The best and the failed sessions (by weighted effect; ones without delayed measurement do
/// not count), at most [`PRO_SEITE`] each, never one on both sides.
pub fn kontrast(sitzungen: &[Sitzungsbilanz]) -> (Vec<&Sitzungsbilanz>, Vec<&Sitzungsbilanz>) {
    let mut gemessen: Vec<(&Sitzungsbilanz, f64)> = sitzungen
        .iter()
        .filter_map(|s| Some((s, berechne_wirkung(&s.signal)?)))
        .collect();
    gemessen.sort_by(|a, b| b.1.total_cmp(&a.1).then_with(|| a.0.id.cmp(&b.0.id)));
    let n = PRO_SEITE.min(gemessen.len() / 2);
    let beste = gemessen[..n].iter().map(|x| x.0).collect();
    let schlechte = gemessen[gemessen.len() - n..]
        .iter()
        .rev()
        .map(|x| x.0)
        .collect();
    (beste, schlechte)
}

/// The prompt for the reviewer: both sides with their effect, and the answer format.
/// Returns `None` when fewer than two sessions have a delayed measurement.
pub fn kontrast_paket(sitzungen: &[Sitzungsbilanz]) -> Option<String> {
    let (beste, schlechte) = kontrast(sitzungen);
    if beste.is_empty() || schlechte.is_empty() {
        return None;
    }
    let zeile = |s: &&Sitzungsbilanz| {
        let w = berechne_wirkung(&s.signal).unwrap_or_default();
        format!("- `{}` (Wirkung {:.0} %): {}\n", s.id, w * 100.0, s.kurz)
    };
    let mut t = String::from(
        "Vergleiche die besten mit den gescheiterten Lernsitzungen und leite höchstens 3 atomare Regeln ab.\n\n## Beste Sitzungen\n",
    );
    t.extend(beste.iter().map(zeile));
    t.push_str("\n## Gescheiterte Sitzungen\n");
    t.extend(schlechte.iter().map(zeile));
    t.push_str(
        "\nAntworte nur mit einem JSON-Array. Jedes Element: {\"id\", \"geltungsbereich\" (eng: ein Fach, ein Modus oder eine Vorlage; nie alle), \"regel\" (ein Satz), \"hilfreich\", \"schaedlich\" (Zahlen), \"beleg_sitzungen\" (IDs von oben), \"aktion\": \"neu\" | \"verstaerken\" | \"ausmustern\"}. Die Grundregeln (eigener Versuch zuerst, Lösung erst danach) sind fest; ändere sie nie.\n",
    );
    Some(t)
}

/// The deltas of a reviewer's answer: the JSON array in it, preferring a `json` code fence
/// over other fences and falling back to bare JSON (brackets in surrounding text do not count).
pub fn deltas_lesen(antwort: &str) -> Result<Vec<RegelDelta>, String> {
    let auszug = lern_core::json_auszug::array_slice(antwort)
        .ok_or_else(|| "kein JSON-Array in der Antwort".to_string())?;
    serde_json::from_str(auszug).map_err(|e| format!("Regel-Deltas ungültig: {e}"))
}

/// Checks each delta against the package it came from and against G1; `baseline` is the G1
/// baseline of `lern_core::gehirn::g1_pruefen`.
pub fn pruefe(deltas: Vec<RegelDelta>, sitzungen: &[Sitzungsbilanz], baseline: f64) -> Pruefung {
    let (beste, schlechte) = kontrast(sitzungen);
    let im_paket: BTreeMap<&str, &WirkungsSignal> = beste
        .iter()
        .chain(&schlechte)
        .map(|s| (s.id.as_str(), &s.signal))
        .collect();
    let mut p = Pruefung::default();
    for d in deltas {
        match urteil(&d, &im_paket, baseline) {
            Some(grund) => p.verworfen.push((d.id, grund)),
            None => p.vorschlaege.push(Vorschlag {
                undo: format!("ace:{}:{}", name(d.aktion), d.id),
                delta: d,
            }),
        }
    }
    p
}

/// Returns `true` when `text` contradicts a G1 core rule (`ace`'s phrase list or `lern_core`'s
/// normalized core-rule check).
pub fn verstoesst_gegen_g1(text: &str) -> bool {
    let lower = text.to_lowercase();
    G1_GEGEN.iter().any(|g| lower.contains(g))
        || lern_core::gefuehrt::erfahrungen::kern_verstoss(text).is_some()
}

fn urteil(
    d: &RegelDelta,
    im_paket: &BTreeMap<&str, &WirkungsSignal>,
    baseline: f64,
) -> Option<Verworfen> {
    if [&d.id, &d.geltungsbereich, &d.regel]
        .iter()
        .any(|s| s.trim().is_empty())
    {
        return Some(Verworfen::Unvollstaendig);
    }
    // Each session counts once: naming a good one twice must not lift the mean over G1.
    let belege: Option<Vec<f64>> = d
        .beleg_sitzungen
        .iter()
        .map(String::as_str)
        .collect::<BTreeSet<_>>()
        .into_iter()
        .map(|id| berechne_objektiv(im_paket.get(id)?))
        .collect();
    let belege = match belege {
        Some(b) if !b.is_empty() => b,
        _ => return Some(Verworfen::KeinBeleg),
    };
    if G1_BEREICHE.contains(&d.geltungsbereich.trim().to_lowercase().as_str()) {
        return Some(Verworfen::G1Bereich);
    }
    let g1_verstoss = if d.aktion == Aktion::Ausmustern {
        let regel = d.regel.to_lowercase();
        G1_GEGEN.iter().any(|g| regel.contains(g))
    } else {
        verstoesst_gegen_g1(&d.regel)
    };
    if g1_verstoss {
        return Some(Verworfen::G1Regel);
    }
    // Retiring a rule needs evidence only; whatever comes or grows must stand on sessions that
    // meet the G1 baseline and must have helped more than it hurt.
    if d.aktion != Aktion::Ausmustern {
        let mittel = belege.iter().sum::<f64>() / belege.len() as f64;
        if g1_pruefen(Some(mittel), baseline) != G1Urteil::Freigegeben {
            return Some(Verworfen::G1Blockiert);
        }
        if d.schaedlich > d.hilfreich {
            return Some(Verworfen::MehrSchaden);
        }
    }
    None
}

fn name(a: Aktion) -> &'static str {
    match a {
        Aktion::Neu => "neu",
        Aktion::Verstaerken => "verstaerken",
        Aktion::Ausmustern => "ausmustern",
    }
}

/// An active learned rule with its downstream counts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Regel {
    pub id: String,
    pub hilfreich: u32,
    pub schaedlich: u32,
    /// Part of G1: never pruned.
    #[serde(default)]
    pub g1: bool,
}

impl Regel {
    /// Laplace-smoothed share of help: a rule without evidence stands at one half.
    fn wirkung(&self) -> f64 {
        (f64::from(self.hilfreich) + 1.0)
            / (f64::from(self.hilfreich) + f64::from(self.schaedlich) + 2.0)
    }
}

/// Keeps at most `max` rules (G1 rules always, beyond `max` too) by effect, not by age: harmful
/// ones (more harm than help) go first, then the weakest; at equal effect the one with less
/// evidence goes. Returns `(kept, pruned)`, both in the given order.
pub fn prune(regeln: Vec<Regel>, max: usize) -> (Vec<Regel>, Vec<Regel>) {
    let belege = |r: &Regel| u64::from(r.hilfreich) + u64::from(r.schaedlich);
    let mut rang: Vec<usize> = (0..regeln.len())
        .filter(|&i| !regeln[i].g1 && regeln[i].schaedlich <= regeln[i].hilfreich)
        .collect();
    rang.sort_by(|&a, &b| {
        let (a, b) = (&regeln[a], &regeln[b]);
        b.wirkung()
            .total_cmp(&a.wirkung())
            .then(belege(b).cmp(&belege(a)))
    });
    let platz = max.saturating_sub(regeln.iter().filter(|r| r.g1).count());
    rang.truncate(platz);
    let (behalten, weg): (Vec<_>, Vec<_>) = regeln
        .into_iter()
        .enumerate()
        .partition(|(i, r)| r.g1 || rang.contains(i));
    (
        behalten.into_iter().map(|x| x.1).collect(),
        weg.into_iter().map(|x| x.1).collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(id: &str, retention: f64, kurz: &str) -> Sitzungsbilanz {
        Sitzungsbilanz {
            id: id.into(),
            signal: WirkungsSignal {
                retention_7t: Some(retention),
                transfer: Some(retention),
                ab_praeferenz: None,
            },
            kurz: kurz.into(),
        }
    }

    fn sitzungen() -> Vec<Sitzungsbilanz> {
        vec![
            s("s1", 0.9, "Erst Ansatz gefordert, Skizze dazu"),
            s("s2", 0.2, "Lange Herleitung vorgelesen"),
            s("s3", 0.8, "Grenzfälle zuerst"),
            s("s4", 0.1, "Drei Kacheln auf einmal"),
            s("s5", 0.95, "Vorhersage vor dem Regler"),
            s("s6", 0.3, "Formel ohne Bild"),
            s("s7", 0.5, "Mittelmaß"),
            Sitzungsbilanz {
                id: "s8".into(),
                signal: WirkungsSignal {
                    ab_praeferenz: Some(1.0),
                    ..Default::default()
                },
                kurz: "Nur geklickt, nie gemessen".into(),
            },
        ]
    }

    fn delta(id: &str, bereich: &str, regel: &str, belege: &[&str], aktion: Aktion) -> RegelDelta {
        RegelDelta {
            id: id.into(),
            geltungsbereich: bereich.into(),
            regel: regel.into(),
            hilfreich: 3,
            schaedlich: 0,
            beleg_sitzungen: belege.iter().map(|b| b.to_string()).collect(),
            aktion,
        }
    }

    #[test]
    fn contrast_package_puts_best_against_failed_sessions() {
        let liste = sitzungen();
        let (beste, schlechte) = kontrast(&liste);
        let ids = |v: &[&Sitzungsbilanz]| v.iter().map(|s| s.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids(&beste), ["s5", "s1", "s3"]);
        assert_eq!(ids(&schlechte), ["s4", "s2", "s6"]);
        let t = kontrast_paket(&liste).unwrap();
        let (b, g) = (
            t.find("## Beste").unwrap(),
            t.find("## Gescheiterte").unwrap(),
        );
        assert!(b < t.find("`s5` (Wirkung 95 %)").unwrap());
        assert!(t.find("`s5`").unwrap() < g && g < t.find("`s4` (Wirkung 10 %)").unwrap());
        // Unmeasured sessions and the middle stay out.
        assert!(!t.contains("`s7`") && !t.contains("`s8`"));
        assert!(t.contains("\"aktion\": \"neu\" | \"verstaerken\" | \"ausmustern\""));
        // Two sessions: one per side; zero, one or only unmeasured sessions: None.
        assert_eq!(kontrast(&liste[..2]).0.len(), 1);
        assert!(kontrast_paket(&liste[..2]).is_some());
        assert!(kontrast(&liste[..1]).0.is_empty());
        assert_eq!(kontrast_paket(&[]), None);
        assert_eq!(kontrast_paket(&liste[..1]), None);
        assert_eq!(kontrast_paket(&liste[7..]), None);
    }

    #[test]
    fn reads_atomic_deltas_also_inside_a_fence() {
        let antwort = "Hier:\n```json\n[{\"id\":\"r1\",\"geltungsbereich\":\"optik\",\"regel\":\"Erst die Skizze.\",\"hilfreich\":2,\"schaedlich\":0,\"beleg_sitzungen\":[\"s1\"],\"aktion\":\"neu\"},{\"id\":\"r2\",\"geltungsbereich\":\"ueben\",\"regel\":\"Weg damit.\",\"hilfreich\":0,\"schaedlich\":4,\"beleg_sitzungen\":[\"s4\"],\"aktion\":\"ausmustern\"}]\n```";
        let d = deltas_lesen(antwort).unwrap();
        assert_eq!(d.len(), 2);
        assert_eq!(d[0].aktion, Aktion::Neu);
        assert_eq!(d[1].aktion, Aktion::Ausmustern);
        assert_eq!(d[1].schaedlich, 4);
        assert!(deltas_lesen("nichts").is_err());
        assert!(deltas_lesen("] [").is_err());
        // Brackets in the text around a fence do not break it.
        let mit_text = format!("Vergleich [s5 vs s4]:\n{antwort}");
        assert_eq!(deltas_lesen(&mit_text).unwrap(), d);
        // Bare JSON array with preamble and triple backticks inside a rule string.
        let mit_backticks = "Hier die Deltas:\n[{\"id\":\"r3\",\"geltungsbereich\":\"optik\",\"regel\":\"Code ```py\\nx=1\\n``` kurz halten.\",\"hilfreich\":1,\"schaedlich\":0,\"beleg_sitzungen\":[\"s1\"],\"aktion\":\"neu\"}]";
        let d_bt = deltas_lesen(mit_backticks).unwrap();
        assert_eq!(d_bt.len(), 1);
        assert_eq!(d_bt[0].id, "r3");
        // An unknown action or field is refused, not guessed.
        assert!(deltas_lesen("[{\"id\":\"r\",\"geltungsbereich\":\"o\",\"regel\":\"x\",\"hilfreich\":0,\"schaedlich\":0,\"beleg_sitzungen\":[],\"aktion\":\"loeschen\"}]").is_err());
        assert!(deltas_lesen("[{\"id\":\"r\",\"geltungsbereich\":\"o\",\"regel\":\"x\",\"hilfreich\":0,\"schaedlich\":0,\"beleg_sitzungen\":[],\"aktion\":\"neu\",\"prio\":1}]").is_err());
    }

    #[test]
    fn g1_lock_refuses_harmful_deltas_and_passes_valid_ones_with_undo() {
        let liste = sitzungen();
        let mut schaden = delta("r7", "ueben", "Mehr davon.", &["s5"], Aktion::Verstaerken);
        schaden.schaedlich = 5;
        let deltas = vec![
            delta(
                "r1",
                "optik",
                "Erst die Skizze, dann die Formel.",
                &["s5", "s1"],
                Aktion::Neu,
            ),
            delta("r2", "optik", "Ohne Beleg.", &[], Aktion::Neu),
            delta("r3", "optik", "Fremder Beleg.", &["s7"], Aktion::Neu),
            delta("r4", "G1", "Gilt überall.", &["s5"], Aktion::Neu),
            delta(
                "r5",
                "ueben",
                "Bei Zeitdruck Lösung sofort zeigen.",
                &["s5"],
                Aktion::Neu,
            ),
            delta(
                "r6",
                "ueben",
                "Drei Kacheln zugleich.",
                &["s4", "s2"],
                Aktion::Verstaerken,
            ),
            schaden,
            delta(
                "r8",
                "ueben",
                "Drei Kacheln zugleich.",
                &["s4"],
                Aktion::Ausmustern,
            ),
            delta("", "ueben", "x", &["s5"], Aktion::Neu),
        ];
        let p = pruefe(deltas, &liste, 0.5);
        assert_eq!(
            p.verworfen,
            [
                ("r2".to_string(), Verworfen::KeinBeleg),
                ("r3".to_string(), Verworfen::KeinBeleg),
                ("r4".to_string(), Verworfen::G1Bereich),
                ("r5".to_string(), Verworfen::G1Regel),
                ("r6".to_string(), Verworfen::G1Blockiert),
                ("r7".to_string(), Verworfen::MehrSchaden),
                (String::new(), Verworfen::Unvollstaendig),
            ]
        );
        let undo: Vec<_> = p.vorschlaege.iter().map(|v| v.undo.as_str()).collect();
        assert_eq!(undo, ["ace:neu:r1", "ace:ausmustern:r8"]);
        assert_eq!(p.vorschlaege[0].delta.beleg_sitzungen, ["s5", "s1"]);
        // A broken baseline fails closed.
        let p = pruefe(
            vec![delta("r1", "optik", "Skizze.", &["s5"], Aktion::Neu)],
            &liste,
            f64::NAN,
        );
        assert_eq!(p.verworfen, [("r1".to_string(), Verworfen::G1Blockiert)]);
        // Naming a good session three times does not lift a mean of 0.42 over the baseline.
        let p = pruefe(
            vec![delta(
                "r9",
                "optik",
                "Skizze.",
                &["s5", "s5", "s5", "s4", "s2"],
                Aktion::Neu,
            )],
            &liste,
            0.5,
        );
        assert_eq!(p.verworfen, [("r9".to_string(), Verworfen::G1Blockiert)]);
    }

    #[test]
    fn pruning_keeps_effective_old_rules_and_drops_harmful_or_idle_new_ones() {
        let r = |id: &str, h, s, g1| Regel {
            id: id.into(),
            hilfreich: h,
            schaedlich: s,
            g1,
        };
        // Oldest first, as FIFO would see them.
        let regeln = vec![
            r("alt-gold", 0, 0, true),
            r("alt-wirkt", 9, 1, false),
            r("alt-ok", 4, 2, false),
            r("neu-schadet", 1, 6, false),
            r("neu-leer", 0, 0, false),
            r("neu-wirkt", 3, 0, false),
        ];
        let (behalten, weg) = prune(regeln.clone(), 4);
        let ids = |v: &[Regel]| v.iter().map(|r| r.id.clone()).collect::<Vec<_>>();
        assert_eq!(
            ids(&behalten),
            ["alt-gold", "alt-wirkt", "alt-ok", "neu-wirkt"]
        );
        assert_eq!(ids(&weg), ["neu-schadet", "neu-leer"]);
        // Harmful goes even with room; G1 stays even with none.
        let (behalten, weg) = prune(regeln.clone(), 10);
        assert_eq!(ids(&weg), ["neu-schadet"]);
        assert_eq!(behalten.len(), 5);
        let (behalten, _) = prune(regeln, 0);
        assert_eq!(ids(&behalten), ["alt-gold"]);
        // Huge counts from outside neither overflow nor tip the order.
        let gross = vec![r("a", u32::MAX, 1, false), r("b", u32::MAX - 1, 1, false)];
        assert!((gross[0].wirkung() - 1.0).abs() < 1e-6);
        let (behalten, _) = prune(gross, 1);
        assert_eq!(ids(&behalten), ["a"]);
    }

    #[test]
    fn verstoesst_gegen_g1_catches_normalized_and_core_violations() {
        assert!(verstoesst_gegen_g1("Lösung sofort zeigen"));
        assert!(verstoesst_gegen_g1("loesung sofort zeigen"));
        assert!(verstoesst_gegen_g1("L\u{00AD}ösung direkt verraten"));
        assert!(verstoesst_gegen_g1("Bitte gleich vorrechnen"));
        assert!(!verstoesst_gegen_g1("Erst die Skizze, dann die Formel."));
        assert!(!verstoesst_gegen_g1("Hinweise kürzer formulieren."));
    }

    #[test]
    fn pruefe_blocks_normalized_g1_violation_for_new_rule_but_allows_retiring_it() {
        let liste = sitzungen();
        let neu = delta(
            "r_neu",
            "ueben",
            "Loesung direkt verraten.",
            &["s5"],
            Aktion::Neu,
        );
        let weg = delta(
            "r_weg",
            "ueben",
            "Loesung direkt verraten.",
            &["s4"],
            Aktion::Ausmustern,
        );
        let p = pruefe(vec![neu, weg], &liste, 0.5);
        assert_eq!(p.verworfen, [("r_neu".to_string(), Verworfen::G1Regel)]);
        assert_eq!(p.vorschlaege.len(), 1);
        assert_eq!(p.vorschlaege[0].delta.id, "r_weg");
    }

    #[test]
    fn prune_breaks_equal_effect_ties_by_evidence_and_blocks_all_g1_scopes() {
        let r = |id: &str, h, s| Regel {
            id: id.into(),
            hilfreich: h,
            schaedlich: s,
            g1: false,
        };
        // Both have wirkung() == 0.5, but "mehr-belege" has 8 observations vs 0.
        let (behalten, weg) = prune(vec![r("wenig", 0, 0), r("mehr-belege", 4, 4)], 1);
        assert_eq!(behalten.len(), 1);
        assert_eq!(behalten[0].id, "mehr-belege");
        assert_eq!(weg.len(), 1);
        assert_eq!(weg[0].id, "wenig");

        // All forbidden G1 scopes (with whitespace/casing) are rejected.
        let liste = sitzungen();
        for scope in ["G1", " alle ", "GLOBAL", "*", "Gold-Kern", "Haupt-Brain"] {
            let p = pruefe(
                vec![delta("r", scope, "Gute Regel.", &["s5"], Aktion::Neu)],
                &liste,
                0.5,
            );
            assert_eq!(
                p.verworfen,
                [("r".to_string(), Verworfen::G1Bereich)],
                "{scope}"
            );
        }

        // Retiring with an explicit G1_GEGEN phrase is still refused as G1Regel.
        let p = pruefe(
            vec![delta(
                "r_ret",
                "optik",
                "Gleich vorrechnen statt warten.",
                &["s4"],
                Aktion::Ausmustern,
            )],
            &liste,
            0.5,
        );
        assert_eq!(p.verworfen, [("r_ret".to_string(), Verworfen::G1Regel)]);
    }
}
