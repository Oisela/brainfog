//! FIRe (Fractional Implicit Repetition) over the `folgt_aus` knowledge graph.
//!
//! When a learner successfully solves an advanced node, directly and transitively required
//! sub-skills (`folgt_aus`) receive decayed repetition credit. Pure conceptual/understanding
//! prerequisites (`begriff`, `aussage`, `groessenordnung`, `skizze`, or untyped nodes) are
//! excluded so only actively practiced sub-skills (`methode`, `formel`, `aufgabe`) are credited.

use std::collections::{BTreeSet, VecDeque};

use serde::Serialize;

use super::{Gehirn, Knoten};
use crate::fsrs::{self, Gedaechtnis, EASY, HARD};
use crate::Id;

/// Default decay factor per `folgt_aus` edge (`gewicht = daempfung^tiefe`).
pub const STANDARD_DAEMPFUNG: f64 = 0.5;
/// Default maximum traversal depth in the `folgt_aus` graph.
pub const STANDARD_MAX_TIEFE: usize = 3;
/// Node kinds (`art`) that count as actively practiced sub-skills rather than pure
/// conceptual/understanding prerequisites.
pub const TEILFAEHIGKEIT_ARTEN: &[&str] = &["methode", "formel", "aufgabe"];

const S_MIN: f64 = 0.001;
const S_MAX: f64 = 36_500.0;
const D_STANDARD: f64 = 5.0;

/// Implicit repetition credit for one prerequisite sub-skill.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct FireGutschrift {
    pub knoten: Id,
    /// Shortest distance from the solved target node in the `folgt_aus` graph (`1..=max_tiefe`).
    pub tiefe: usize,
    /// Decayed credit weight in `(0.0, 1.0]`.
    pub gewicht: f64,
}

/// Whether a node represents an actively practiced sub-skill eligible for FIRe credit.
pub fn ist_teilfaehigkeit(knoten: &Knoten) -> bool {
    knoten
        .art
        .as_deref()
        .is_some_and(|art| TEILFAEHIGKEIT_ARTEN.contains(&art))
}

/// Computes FIRe credits for a review of `ziel` with FSRS grade `note` using default decay
/// ([`STANDARD_DAEMPFUNG`]) and depth limit ([`STANDARD_MAX_TIEFE`]).
pub fn fire_gutschriften(gehirn: &Gehirn, ziel: Id, note: u8) -> Vec<FireGutschrift> {
    fire_gutschriften_mit(gehirn, ziel, note, STANDARD_DAEMPFUNG, STANDARD_MAX_TIEFE)
}

/// Computes FIRe credits for a review of `ziel` with configurable decay factor and max depth.
pub fn fire_gutschriften_mit(
    gehirn: &Gehirn,
    ziel: Id,
    note: u8,
    daempfung: f64,
    max_tiefe: usize,
) -> Vec<FireGutschrift> {
    if !(HARD..=EASY).contains(&note)
        || max_tiefe == 0
        || !daempfung.is_finite()
        || daempfung <= 0.0
        || !gehirn.knoten.contains_key(&ziel)
    {
        return Vec::new();
    }
    let faktor = daempfung.min(1.0);
    let mut besucht = BTreeSet::from([ziel]);
    let mut warteschlange = VecDeque::from([(ziel, 0usize)]);
    let mut out = Vec::new();

    while let Some((aktuell, tiefe)) = warteschlange.pop_front() {
        if tiefe >= max_tiefe {
            continue;
        }
        let naechste_tiefe = tiefe + 1;
        let gewicht = faktor.powi(naechste_tiefe.min(i32::MAX as usize) as i32);
        if gewicht <= 0.0 {
            continue;
        }
        let Some(knoten) = gehirn.knoten.get(&aktuell) else {
            continue;
        };
        for &praemisse in knoten.folgt_aus.iter().flatten() {
            if !besucht.insert(praemisse) {
                continue;
            }
            let Some(voraussetzung) = gehirn.knoten.get(&praemisse) else {
                continue;
            };
            if !ist_teilfaehigkeit(voraussetzung) {
                continue;
            }
            out.push(FireGutschrift {
                knoten: praemisse,
                tiefe: naechste_tiefe,
                gewicht,
            });
            warteschlange.push_back((praemisse, naechste_tiefe));
        }
    }

    out.sort_by_key(|g| (g.tiefe, g.knoten));
    out
}

fn bereinige_gedaechtnis(g: Gedaechtnis) -> Gedaechtnis {
    let stabilitaet = if g.stabilitaet.is_finite() {
        g.stabilitaet.clamp(S_MIN, S_MAX)
    } else if g.stabilitaet.is_infinite() && g.stabilitaet.is_sign_positive() {
        S_MAX
    } else {
        S_MIN
    };
    let schwierigkeit = if g.schwierigkeit.is_finite() {
        g.schwierigkeit.clamp(1.0, 10.0)
    } else {
        D_STANDARD
    };
    Gedaechtnis {
        stabilitaet,
        schwierigkeit,
    }
}

/// Proportionally extends a sub-skill's FSRS stability by a FIRe credit weight `gewicht` in
/// `[0.0, 1.0]`. Failed grades (`AGAIN`) or non-positive weights never add credit or penalize.
pub fn fire_stabilitaet(g: Gedaechtnis, tage: i64, note: u8, gewicht: f64) -> Gedaechtnis {
    let basis = bereinige_gedaechtnis(g);
    if !(HARD..=EASY).contains(&note) || !gewicht.is_finite() || gewicht <= 0.0 {
        return basis;
    }
    let anteil = gewicht.clamp(0.0, 1.0);
    let voll = fsrs::weiter(basis, tage.max(0), note);
    let zuwachs = if voll.stabilitaet.is_finite() {
        (voll.stabilitaet - basis.stabilitaet).max(0.0)
    } else {
        0.0
    };
    Gedaechtnis {
        stabilitaet: (basis.stabilitaet + anteil * zuwachs).clamp(S_MIN, S_MAX),
        schwierigkeit: basis.schwierigkeit,
    }
}

impl Gehirn {
    /// Implicit FIRe credits for prerequisite sub-skills after solving `ziel` with FSRS `note`.
    pub fn fire_gutschriften(&self, ziel: Id, note: u8) -> Vec<FireGutschrift> {
        fire_gutschriften(self, ziel, note)
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::frontmatter;
    use crate::fsrs::{erste, weiter, AGAIN, EASY, GOOD, HARD};
    use crate::objekte::Objekt;

    fn id_str(n: u8) -> String {
        format!("01M61H2D000000000000000F{n:02}")
    }

    fn id(n: u8) -> Id {
        id_str(n).parse().unwrap()
    }

    fn knoten(n: u8, art: Option<&str>, folgt_aus: &[&[u8]]) -> Objekt {
        let mut zusatz = String::new();
        if let Some(a) = art {
            zusatz.push_str(&format!("art: {a}\n"));
        }
        if !folgt_aus.is_empty() {
            let gruppen: Vec<String> = folgt_aus
                .iter()
                .map(|g| {
                    let ids: Vec<String> = g.iter().map(|&x| id_str(x)).collect();
                    format!("[{}]", ids.join(", "))
                })
                .collect();
            zusatz.push_str(&format!("folgt_aus: [{}]\n", gruppen.join(", ")));
        }
        let text = format!(
            "---\nid: {}\ntyp: knoten\nschema: 1\ntitel: K{n}\n{zusatz}---\n",
            id_str(n)
        );
        Objekt {
            path: PathBuf::from(format!("k{n}.md")),
            doc: frontmatter::parse(&text).unwrap(),
        }
    }

    fn gehirn(k: &[Objekt]) -> Gehirn {
        Gehirn::aus_objekten(k, &[])
    }

    #[test]
    fn direct_and_transitive_chain_decays_by_depth_and_respects_limit() {
        // K5 -> K4 -> K3 -> K2 -> K1 (depth 4, cut off by STANDARD_MAX_TIEFE = 3)
        let g = gehirn(&[
            knoten(1, Some("formel"), &[]),
            knoten(2, Some("methode"), &[&[1]]),
            knoten(3, Some("formel"), &[&[2]]),
            knoten(4, Some("methode"), &[&[3]]),
            knoten(5, Some("aufgabe"), &[&[4]]),
        ]);

        let out = g.fire_gutschriften(id(5), GOOD);
        assert_eq!(
            out,
            vec![
                FireGutschrift {
                    knoten: id(4),
                    tiefe: 1,
                    gewicht: 0.5,
                },
                FireGutschrift {
                    knoten: id(3),
                    tiefe: 2,
                    gewicht: 0.25,
                },
                FireGutschrift {
                    knoten: id(2),
                    tiefe: 3,
                    gewicht: 0.125,
                },
            ]
        );
    }

    #[test]
    fn diamond_uses_shortest_depth_and_sorts_deterministically() {
        // K4 -> [K3, K2], K3 -> [K1], K2 -> [K1], K4 -> [K1] (direct shortcut to K1)
        let g = gehirn(&[
            knoten(1, Some("formel"), &[]),
            knoten(2, Some("methode"), &[&[1]]),
            knoten(3, Some("methode"), &[&[1]]),
            knoten(4, Some("aufgabe"), &[&[3, 2], &[1]]),
        ]);

        let out = fire_gutschriften(&g, id(4), GOOD);
        assert_eq!(
            out,
            vec![
                FireGutschrift {
                    knoten: id(1),
                    tiefe: 1,
                    gewicht: 0.5,
                },
                FireGutschrift {
                    knoten: id(2),
                    tiefe: 1,
                    gewicht: 0.5,
                },
                FireGutschrift {
                    knoten: id(3),
                    tiefe: 1,
                    gewicht: 0.5,
                },
            ]
        );
    }

    #[test]
    fn cycles_terminate_without_self_credit() {
        // Self-loop on K1 and 3-cycle K4 -> K3 -> K2 -> K4
        let g = gehirn(&[
            knoten(1, Some("methode"), &[&[1]]),
            knoten(2, Some("formel"), &[&[4]]),
            knoten(3, Some("methode"), &[&[2]]),
            knoten(4, Some("aufgabe"), &[&[3]]),
        ]);

        assert!(fire_gutschriften(&g, id(1), GOOD).is_empty());
        assert_eq!(
            fire_gutschriften(&g, id(4), GOOD),
            vec![
                FireGutschrift {
                    knoten: id(3),
                    tiefe: 1,
                    gewicht: 0.5,
                },
                FireGutschrift {
                    knoten: id(2),
                    tiefe: 2,
                    gewicht: 0.25,
                },
            ]
        );
    }

    #[test]
    fn excludes_pure_conceptual_prerequisites_and_stops_traversal_there() {
        // K10 (aufgabe) depends on all node kinds; K1 (methode) sits behind K2 (begriff).
        let g = gehirn(&[
            knoten(1, Some("methode"), &[]),
            knoten(2, Some("begriff"), &[&[1]]),
            knoten(3, Some("aussage"), &[]),
            knoten(4, Some("groessenordnung"), &[]),
            knoten(5, Some("skizze"), &[]),
            knoten(6, None, &[]),
            knoten(7, Some("methode"), &[]),
            knoten(8, Some("formel"), &[]),
            knoten(9, Some("aufgabe"), &[]),
            knoten(10, Some("aufgabe"), &[&[2, 3, 4, 5, 6, 7, 8, 9]]),
        ]);

        let out = fire_gutschriften(&g, id(10), GOOD);
        let ids: Vec<Id> = out.iter().map(|g| g.knoten).collect();
        assert_eq!(ids, vec![id(7), id(8), id(9)]);
    }

    #[test]
    fn failed_or_invalid_grade_produces_no_credit() {
        let g = gehirn(&[
            knoten(1, Some("methode"), &[]),
            knoten(2, Some("aufgabe"), &[&[1]]),
        ]);

        assert!(fire_gutschriften(&g, id(2), AGAIN).is_empty());
        assert!(fire_gutschriften(&g, id(2), 0).is_empty());
        assert!(fire_gutschriften(&g, id(2), 5).is_empty());
        assert_eq!(fire_gutschriften(&g, id(2), HARD).len(), 1);
        assert_eq!(fire_gutschriften(&g, id(2), EASY).len(), 1);
    }

    #[test]
    fn stability_extension_is_monotonic_bounded_and_safe_against_nan_and_overflow() {
        let basis = erste(GOOD);

        // AGAIN never grants credit and never penalizes the sub-skill.
        assert_eq!(fire_stabilitaet(basis, 5, AGAIN, 0.5), basis);
        // Zero or negative weight leaves state unchanged.
        assert_eq!(fire_stabilitaet(basis, 5, GOOD, 0.0), basis);
        assert_eq!(fire_stabilitaet(basis, 5, GOOD, -0.5), basis);

        // Monotonic in weight between 0.0 and 1.0; difficulty stays untouched.
        let s_viertel = fire_stabilitaet(basis, 5, GOOD, 0.25);
        let s_halb = fire_stabilitaet(basis, 5, GOOD, 0.5);
        let s_voll = fire_stabilitaet(basis, 5, GOOD, 1.0);
        let direkt = weiter(basis, 5, GOOD);

        assert!(basis.stabilitaet < s_viertel.stabilitaet);
        assert!(s_viertel.stabilitaet < s_halb.stabilitaet);
        assert!(s_halb.stabilitaet < s_voll.stabilitaet);
        assert!((s_voll.stabilitaet - direkt.stabilitaet).abs() < 1e-12);
        assert_eq!(s_halb.schwierigkeit, basis.schwierigkeit);

        // Bounded at S_MAX even for extreme elapsed days or weight > 1.
        let hoch = Gedaechtnis {
            stabilitaet: 30_000.0,
            schwierigkeit: 1.0,
        };
        let begrenzt = fire_stabilitaet(hoch, i64::MAX, EASY, 5.0);
        assert!(begrenzt.stabilitaet.is_finite());
        assert!(begrenzt.stabilitaet >= hoch.stabilitaet);
        assert!(begrenzt.stabilitaet <= S_MAX);

        // NaN / Infinity inputs never produce NaN or Infinity.
        let nan_gewicht = fire_stabilitaet(basis, 5, GOOD, f64::NAN);
        assert_eq!(nan_gewicht, basis);

        let kaputt = Gedaechtnis {
            stabilitaet: f64::NAN,
            schwierigkeit: f64::INFINITY,
        };
        let sicher = fire_stabilitaet(kaputt, 5, GOOD, 0.5);
        assert!(sicher.stabilitaet.is_finite());
        assert!(sicher.schwierigkeit.is_finite());
        assert!((S_MIN..=S_MAX).contains(&sicher.stabilitaet));
        assert!((1.0..=10.0).contains(&sicher.schwierigkeit));
    }
}
