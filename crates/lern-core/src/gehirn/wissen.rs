//! Layer 1 of the brain: what is known about the world, independent of the learner.
//!
//! Statements and chains as in `docs/LEHRMOTOR-SPEZ.md` section 4, read from the node files
//! that already exist: a statement is a node, a chain is one premise set of its `folgt_aus`.
//! Nothing here is stored, and nothing here knows the learner: how well something is held is
//! layer 2 ([`super::lernstand`]).

use std::collections::BTreeSet;

use serde::Serialize;

use super::{Gehirn, Knoten};
use crate::learnharness;
use crate::Id;

/// Nodes of this kind are exercises, not statements about the world (spec 4.1), so they stay out
/// of the knowledge layer. They keep their stage and their place in the list.
const ART_AUFGABE: &str = "aufgabe";

/// A true, objective sentence about the world.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Aussage.ts"))]
pub struct Aussage {
    pub id: Id,
    /// Display only, never an identity.
    pub name: String,
    /// The full sentence; the name if the node has none yet.
    pub text: String,
    pub aliase: Vec<String>,
    pub art: Option<String>,
    pub tiefe: u32,
    /// `quellen` of the node. The first entry is the birth source of the spec.
    pub herkunft: Vec<String>,
}

/// One justification of a statement: the premises hold only together.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Kette.ts"))]
pub struct Kette {
    /// `k-<hash>` over conclusion and sorted premises, so the same chain has the same ID on
    /// every device and a new justification of the conclusion does not rename the others.
    pub id: String,
    /// Sorted.
    pub praemissen: Vec<Id>,
    pub schluss: Id,
}

/// What a line between two statements stands for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KantenArt.ts"))]
pub enum KantenArt {
    /// `von` is a premise of `nach`.
    Folgt,
    /// `verwechselbar_mit`, undirected; `von` is the smaller ID.
    Verwechselbar,
}

/// The knowledge layer: statements, chains and the edges that follow from them. Edges are never
/// stored (spec 4.1), they are read off the chains and `verwechselbar_mit`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Wissen {
    /// Sorted by ID.
    pub aussagen: Vec<Aussage>,
    /// Sorted by conclusion, then premises.
    pub ketten: Vec<Kette>,
    /// `(von, nach, art)`, each once.
    pub kanten: Vec<(Id, Id, KantenArt)>,
}

/// FNV-1a over the text: small, stable across platforms and versions, unlike `DefaultHasher`.
fn fnv1a(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ u64::from(b)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

fn kette(schluss: Id, praemissen: Vec<Id>) -> Kette {
    let schluessel: Vec<String> = praemissen.iter().map(Id::to_string).collect();
    Kette {
        id: format!(
            "k-{:016x}",
            fnv1a(&format!("{schluss}<{}", schluessel.join(",")))
        ),
        praemissen,
        schluss,
    }
}

impl Knoten {
    /// A statement about the world, not an exercise.
    pub fn ist_wissen(&self) -> bool {
        self.art.as_deref() != Some(ART_AUFGABE)
    }
}

impl Gehirn {
    /// Layer 1, computed from the node files. A chain that leads through an exercise node or
    /// back to its own conclusion is left out, and so is one that follows from the others
    /// (spec 4.2): those are the same simplifications the import from LearnHarness makes, and
    /// the file itself stays as it is.
    pub fn wissen(&self) -> Wissen {
        let aussagen = self
            .knoten
            .values()
            .filter(|k| k.ist_wissen())
            .map(|k| Aussage {
                id: k.id,
                name: k.titel.clone(),
                text: k.aussage.clone().unwrap_or_else(|| k.titel.clone()),
                aliase: k.aliase.clone(),
                art: k.art.clone(),
                tiefe: self.tiefe.get(&k.id).copied().unwrap_or(0),
                herkunft: k.quellen.iter().map(ToString::to_string).collect(),
            })
            .collect::<Vec<_>>();
        let wissen = |id: &Id| self.knoten.get(id).is_some_and(Knoten::ist_wissen);
        let roh: Vec<learnharness::Kette> = aussagen
            .iter()
            .flat_map(|a| {
                let schluss = a.id;
                self.knoten[&schluss]
                    .folgt_aus
                    .iter()
                    .filter(move |b| !b.contains(&schluss))
                    .filter(|b| b.iter().all(wissen))
                    .map(move |b| learnharness::Kette {
                        praemissen: b.iter().map(Id::to_string).collect(),
                        schluss: schluss.to_string(),
                        herkunft: Vec::new(),
                    })
            })
            .collect();
        let mut ketten: Vec<Kette> = learnharness::vereinfache(roh)
            .into_iter()
            .filter_map(|k| {
                let schluss = k.schluss.parse().ok()?;
                let praemissen: Option<Vec<Id>> =
                    k.praemissen.iter().map(|p| p.parse().ok()).collect();
                Some(kette(schluss, praemissen?))
            })
            .collect();
        ketten.sort_by(|a, b| (a.schluss, &a.praemissen).cmp(&(b.schluss, &b.praemissen)));

        let mut kanten: BTreeSet<(Id, Id, KantenArt)> = ketten
            .iter()
            .flat_map(|k| {
                k.praemissen
                    .iter()
                    .map(|p| (*p, k.schluss, KantenArt::Folgt))
            })
            .collect();
        for a in &aussagen {
            for b in self.verwechselbar(a.id).into_iter().filter(|b| wissen(b)) {
                kanten.insert((a.id.min(b), a.id.max(b), KantenArt::Verwechselbar));
            }
        }
        Wissen {
            aussagen,
            ketten,
            kanten: kanten.into_iter().collect(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter;
    use crate::objekte::Objekt;
    use std::path::PathBuf;

    fn id(n: u8) -> String {
        format!("01M61H2D000000000000000K0{n}")
    }

    fn knoten(n: u8, zusatz: &str) -> Objekt {
        let text = format!(
            "---\nid: {}\ntyp: knoten\nschema: 1\ntitel: K{n}\n{zusatz}\n---\n",
            id(n)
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
    fn a_node_is_a_statement_and_a_premise_set_is_a_chain() {
        let g = gehirn(&[
            knoten(
                1,
                "art: formel\naussage: Satz\naliase:\n- Anders\nquellen:\n- sitzung:01M61H2D000000000000000S01",
            ),
            knoten(2, "art: begriff"),
            knoten(
                3,
                &format!("folgt_aus: [[{}, {}], [{}]]", id(1), id(2), id(2)),
            ),
        ]);
        let w = g.wissen();
        assert_eq!(w.aussagen.len(), 3);
        assert_eq!(w.aussagen[0].text, "Satz");
        assert_eq!(w.aussagen[0].aliase, vec!["Anders"]);
        assert_eq!(
            w.aussagen[0].herkunft,
            vec!["sitzung:01M61H2D000000000000000S01"]
        );
        // Without a sentence the name stands in.
        assert_eq!(w.aussagen[1].text, "K2");

        // [1, 2] follows from [2]: only the shorter justification stays (spec 4.2).
        assert_eq!(w.ketten.len(), 1);
        assert_eq!(w.ketten[0].schluss.to_string(), id(3));
        assert_eq!(w.ketten[0].praemissen[0].to_string(), id(2));
        assert_eq!(w.kanten.len(), 1);
        assert_eq!(w.kanten[0].2, KantenArt::Folgt);
    }

    #[test]
    fn two_justifications_are_two_chains_with_stable_ids() {
        let g = gehirn(&[
            knoten(1, ""),
            knoten(2, ""),
            knoten(3, &format!("folgt_aus: [[{}], [{}]]", id(1), id(2))),
        ]);
        let w = g.wissen();
        assert_eq!(w.ketten.len(), 2);
        assert_ne!(w.ketten[0].id, w.ketten[1].id);
        assert!(w.ketten[0].id.starts_with("k-"));
        assert_eq!(
            w,
            gehirn(&[
                knoten(1, ""),
                knoten(2, ""),
                knoten(3, &format!("folgt_aus: [[{}], [{}]]", id(2), id(1)))
            ])
            .wissen()
        );
    }

    #[test]
    fn exercises_are_no_knowledge_and_no_chain_leads_through_them() {
        let g = gehirn(&[
            knoten(1, ""),
            knoten(2, &format!("art: aufgabe\nfolgt_aus: [[{}]]", id(1))),
            knoten(3, &format!("folgt_aus: [[{}]]", id(2))),
            knoten(4, &format!("verwechselbar_mit: [{}]", id(2))),
        ]);
        let w = g.wissen();
        assert_eq!(w.aussagen.len(), 3);
        assert!(w.ketten.is_empty());
        assert!(w.kanten.is_empty());
    }

    #[test]
    fn a_confusable_pair_is_one_edge_from_either_side() {
        let g = gehirn(&[
            knoten(1, &format!("verwechselbar_mit: [{}]", id(2))),
            knoten(2, &format!("verwechselbar_mit: [{}]", id(1))),
        ]);
        let w = g.wissen();
        assert_eq!(w.kanten.len(), 1);
        assert_eq!(w.kanten[0].0.to_string(), id(1));
        assert_eq!(w.kanten[0].2, KantenArt::Verwechselbar);
    }

    #[test]
    fn a_premise_that_is_its_own_conclusion_makes_no_chain() {
        let g = gehirn(&[knoten(1, &format!("folgt_aus: [[{}]]", id(1)))]);
        assert!(g.wissen().ketten.is_empty());
    }
}
