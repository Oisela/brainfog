//! The brain: a graph built from all `knoten` files and the `lehrt` attributes of lessons.
//!
//! Edges live only in the node files (`folgt_aus`, `verwechselbar_mit`, `quellen`) and in
//! lesson step headings (`lehrt`), see `docs/FORMAT.md`. Nothing here is stored: the graph
//! is rebuilt from the files, mastery is computed from the logs. Broken references are
//! reported as warnings, never fatal, so one hand-edited file cannot hide the brain.

use std::collections::btree_map::Entry;
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

use serde::Serialize;
use serde_json::Value;
use serde_yaml::Value as Yaml;

use crate::error::Result;
use crate::fortschritt::{self, Stufe};
use crate::log::Event;
use crate::objekte::{self, Objekt, Typ};
use crate::zuruecksetzen::{self, Sicht};
use crate::{Id, Vault};

mod ansicht;
pub mod chronik;
pub mod diagnostik;
pub mod fire;
pub mod handlung;
pub mod kachel_routing;
pub mod lernstand;
mod pruefung;
pub mod tabelle;
pub mod verlauf;
pub mod wirkt;
pub mod wissen;
pub use ansicht::{
    ansicht, quelle_datei, thema_aendern, GehirnAnsicht, GehirnAufgabe, GehirnEintrag, GehirnFach,
    GehirnKnoten, GehirnNotiz, GehirnThema, GehirnVerweis, GehirnVoraussetzung,
};
pub use chronik::{chronik, ChronikArt, ChronikEintrag, ChronikZiel};
pub use diagnostik::{
    Beobachtung, DiagnoseErgebnis, DiagnostikStand, FehlkonzeptEintrag, FehlkonzeptTag,
    FehlkonzeptZaehlung, KnotenDiagnostik,
};
pub use fire::{
    fire_gutschriften, fire_gutschriften_mit, fire_stabilitaet, ist_teilfaehigkeit, FireGutschrift,
    STANDARD_DAEMPFUNG, STANDARD_MAX_TIEFE, TEILFAEHIGKEIT_ARTEN,
};
pub use handlung::{
    ausblend_stufe, nachpruefen, thema_ausblend_stufe, verdeckte_schritt_indizes, AusblendStufe,
    Handlung, Handlungen, NachpruefEintrag,
};
pub use kachel_routing::{
    berechne_objektiv, berechne_wirkung, darf_befoerdern, g1_pruefen, verarbeite_logs, waehle_top3,
    BetaPosterior, G1Urteil, HaktArt, KachelStatistik, KoennenStufe, KontextRaster, LernArt,
    PendingEintrag, RoutingAuswahl, RoutingGrund, RoutingLogEintrag, RoutingStand, WirkungsSignal,
    BETA_PRIOR_ALPHA, BETA_PRIOR_BETA, GEWICHT_AB, GEWICHT_RETENTION_7T, GEWICHT_TRANSFER,
    TOP_KACHELN,
};
pub use lernstand::{
    lernstand, Beleg, BelegArt, Gewissheit, KantenStand, KettenStand, KnotenStand, Koennen,
    Lernstand, ThemaStand, ThemaWert, ThemaWerte,
};
pub use pruefung::{
    pruefe_knoten, pruefe_uebernahme, pruefe_vorschlag, KnotenBefund, KnotenPruefung, ARTEN,
};
pub use tabelle::{tabelle, tabelle_aus, TutorTabelle, TutorUrteil, TutorZeile, MAX_TABELLE};
pub use verlauf::{verlauf, Frische, GehirnVerlauf, VerlaufKante, VerlaufKnoten};
pub use wirkt::{WasWirkt, WirktArt};
pub use wissen::{Aussage, KantenArt, Kette, Wissen};

/// A `quellen` entry of a node in the notation of `docs/FORMAT.md`.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum Quelle {
    /// `lektion:<id>#s-<schritt>`; `schritt` keeps the `s-` prefix like the logs do.
    Schritt { lektion: Id, schritt: String },
    /// `quelle:<id>#S<seite>`
    Seite { quelle: Id, seite: u32 },
    /// `sitzung:<id>`
    Sitzung(Id),
    /// `learnharness:<sitzung>#<nachricht>` or `learnharness:<sitzung>`: origin in the data of
    /// LearnHarness (see [`crate::learnharness`]). Its IDs are not ULIDs.
    LearnHarness {
        sitzung: String,
        nachricht: Option<String>,
    },
    /// Any other text, kept (and reported) so that nothing written by hand is lost.
    Unbekannt(String),
}

impl Quelle {
    /// One of the known forms, `None` for anything else.
    pub fn parse(s: &str) -> Option<Quelle> {
        let (art, rest) = s.trim().split_once(':')?;
        let (id, anker) = match rest.split_once('#') {
            Some((id, anker)) => (id, Some(anker)),
            None => (rest, None),
        };
        if art == "learnharness" {
            let gueltig = fremd_id_gueltig(id) && anker.is_none_or(fremd_id_gueltig);
            return gueltig.then(|| Quelle::LearnHarness {
                sitzung: id.to_string(),
                nachricht: anker.map(str::to_string),
            });
        }
        let id: Id = id.parse().ok()?;
        match (art, anker) {
            ("lektion", Some(a)) if a.strip_prefix("s-").is_some_and(schritt_id_gueltig) => {
                Some(Quelle::Schritt {
                    lektion: id,
                    schritt: a.to_string(),
                })
            }
            ("quelle", Some(a)) => {
                // Digits only: `u32::from_str` would also take `S+12`.
                let ziffern = a.strip_prefix('S')?;
                if ziffern.is_empty() || !ziffern.bytes().all(|b| b.is_ascii_digit()) {
                    return None;
                }
                let seite = ziffern.parse().ok().filter(|s| *s >= 1)?;
                Some(Quelle::Seite { quelle: id, seite })
            }
            ("sitzung", None) => Some(Quelle::Sitzung(id)),
            _ => None,
        }
    }
}

/// The notation of `docs/FORMAT.md`, so that `parse(to_string())` gives the same value back.
impl fmt::Display for Quelle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Quelle::Schritt { lektion, schritt } => write!(f, "lektion:{lektion}#{schritt}"),
            Quelle::Seite { quelle, seite } => write!(f, "quelle:{quelle}#S{seite}"),
            Quelle::Sitzung(id) => write!(f, "sitzung:{id}"),
            Quelle::LearnHarness {
                sitzung,
                nachricht: Some(n),
            } => write!(f, "learnharness:{sitzung}#{n}"),
            Quelle::LearnHarness {
                sitzung,
                nachricht: None,
            } => write!(f, "learnharness:{sitzung}"),
            Quelle::Unbekannt(text) => f.write_str(text),
        }
    }
}

/// An ID from another program (LearnHarness): 1 to 128 characters `A-Z`, `a-z`, `0-9`, `_`,
/// `-`, `.` or `:`. `#` separates session and message, and whitespace or `/` would make the
/// entry ambiguous in YAML and in file names, so neither may appear.
pub(crate) fn fremd_id_gueltig(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
}

/// A step ID after `s-` as in `docs/FORMAT.md`: `a-z`, `0-9` and single `-`, at most 40
/// characters. Anything else cannot name a step, so the source would point nowhere.
fn schritt_id_gueltig(r: &str) -> bool {
    r.len() <= 40
        && r.split('-').all(|t| {
            !t.is_empty()
                && t.bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

/// One node of the brain with its outgoing edges as written in its file.
#[derive(Debug, Clone, PartialEq)]
pub struct Knoten {
    pub id: Id,
    pub titel: String,
    pub art: Option<String>,
    pub aussage: Option<String>,
    /// Other wordings of the same statement.
    pub aliase: Vec<String>,
    pub fach: Option<Id>,
    pub themen: Vec<Id>,
    /// Premise sets, each sorted: the IDs of one set only hold together (AND), several
    /// sets are independent justifications (OR). A set with an unknown ID is already
    /// removed (and reported).
    pub folgt_aus: Vec<Vec<Id>>,
    pub verwechselbar_mit: Vec<Id>,
    pub quellen: Vec<Quelle>,
}

/// What the brain needs from a lesson: which steps teach which nodes.
#[derive(Debug, Clone, PartialEq)]
pub struct Lektion {
    pub id: Id,
    pub titel: String,
    pub fach: Option<Id>,
    /// Frontmatter `thema`.
    pub thema: Option<Id>,
    /// Frontmatter `rolle` (`uebung`, `altaufgabe`): a task instead of a learning path.
    pub rolle: Option<String>,
    /// Frontmatter `knoten` (may name nodes without a step).
    pub knoten: Vec<Id>,
    /// `(schritt, knoten)` in file order; `schritt` with `s-` prefix, as in the logs.
    pub lehrt: Vec<(String, Vec<Id>)>,
    /// Heading of every step with an ID, also of those that teach no node.
    pub schritte: BTreeMap<String, String>,
}

impl Lektion {
    /// All nodes of the lesson: frontmatter `knoten` and every `lehrt`, without duplicates.
    pub fn alle_knoten(&self) -> BTreeSet<Id> {
        self.knoten
            .iter()
            .chain(self.lehrt.iter().flat_map(|(_, k)| k))
            .copied()
            .collect()
    }
}

/// A problem found while building the graph. Reported, never fatal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Warnung {
    /// The object whose file contains the problem.
    pub objekt: Option<Id>,
    pub text: String,
}

impl fmt::Display for Warnung {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.objekt {
            Some(id) => write!(f, "{id}: {}", self.text),
            None => f.write_str(&self.text),
        }
    }
}

/// How well a node is mastered, ordered: `Ord` means "better".
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Default, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Beherrschung.ts"))]
pub enum Beherrschung {
    #[default]
    Neu,
    Gesehen,
    MitHilfe,
    Allein,
}

impl Beherrschung {
    pub fn as_str(self) -> &'static str {
        match self {
            Beherrschung::Neu => "neu",
            Beherrschung::Gesehen => "gesehen",
            Beherrschung::MitHilfe => "mit_hilfe",
            Beherrschung::Allein => "allein",
        }
    }

    /// Stage C shows everything, H only hints, A nothing: the masks map onto
    /// "seen", "with help" and "alone". "A?" already counts as alone; the stress test
    /// only confirms it.
    fn aus_stufe(stufe: Stufe) -> Beherrschung {
        match stufe {
            Stufe::C => Beherrschung::Gesehen,
            Stufe::H => Beherrschung::MitHilfe,
            Stufe::AVorlaeufig | Stufe::A => Beherrschung::Allein,
        }
    }
}

/// "What do I need for X?": X with every justification expanded transitively.
///
/// Flat on purpose: nested `Vec<Baum>` would be dropped, cloned and compared
/// recursively, which overflows the stack for a long chain of derivations (Android).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Baum {
    /// In depth-first order; index 0 is X itself.
    pub knoten: Vec<BaumKnoten>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BaumKnoten {
    pub knoten: Id,
    /// One entry per justification, each with the indices of its premises in
    /// [`Baum::knoten`].
    pub begruendungen: Vec<Vec<usize>>,
    /// The node was already expanded earlier in this tree (or lies on the current path,
    /// i.e. closes a cycle) and is not expanded again. Keeps the tree finite and small.
    pub abgeschnitten: bool,
}

impl Baum {
    pub fn wurzel(&self) -> &BaumKnoten {
        &self.knoten[0]
    }

    /// Premise `k` of justification `j` of the node at index `i`.
    pub fn praemisse(&self, i: usize, j: usize, k: usize) -> &BaumKnoten {
        &self.knoten[self.knoten[i].begruendungen[j][k]]
    }
}

#[derive(Debug, Clone, Default)]
pub struct Gehirn {
    pub knoten: BTreeMap<Id, Knoten>,
    pub lektionen: BTreeMap<Id, Lektion>,
    /// Justification depth: 0 for foundations, otherwise one more than the deepest
    /// premise. All nodes of a cycle share one level.
    pub tiefe: BTreeMap<Id, u32>,
    /// Every cycle of `folgt_aus` (strongly connected component), nodes sorted.
    pub zyklen: Vec<Vec<Id>>,
    pub warnungen: Vec<Warnung>,
}

impl Gehirn {
    /// Builds the brain from all nodes and lessons of the vault.
    pub fn laden(vault: &Vault) -> Result<Gehirn> {
        let (knoten, w1) = objekte::list(vault, Typ::Knoten)?;
        let (lektionen, w2) = objekte::list_mit_archiv(vault, Typ::Lektion)?;
        let mut g = Gehirn::aus_objekten(&knoten, &lektionen);
        let datei_warnungen = w1.into_iter().chain(w2).map(|w| Warnung {
            objekt: None,
            text: format!("{}: {}", w.path.display(), w.message),
        });
        g.warnungen.splice(0..0, datei_warnungen);
        Ok(g)
    }

    /// Builds the brain from already loaded objects (pure, no file access).
    pub fn aus_objekten(knoten: &[Objekt], lektionen: &[Objekt]) -> Gehirn {
        let mut g = Gehirn::default();
        // Keep the first file so the result does not depend on which one wins.
        let doppelt = |id: Id, was: &str, o: &Objekt| Warnung {
            objekt: Some(id),
            text: format!("duplicate {was} id in {}", o.path.display()),
        };
        for o in knoten {
            if let Some(k) = lies_knoten(o, &mut g.warnungen) {
                match g.knoten.entry(k.id) {
                    Entry::Vacant(e) => drop(e.insert(k)),
                    Entry::Occupied(e) => g.warnungen.push(doppelt(*e.key(), "node", o)),
                }
            }
        }
        for o in lektionen {
            if let Some(l) = lies_lektion(o, &mut g.warnungen) {
                match g.lektionen.entry(l.id) {
                    Entry::Vacant(e) => drop(e.insert(l)),
                    Entry::Occupied(e) => g.warnungen.push(doppelt(*e.key(), "lesson", o)),
                }
            }
        }
        g.entferne_unbekannte();
        g.berechne_tiefe();
        g
    }

    fn warne(&mut self, objekt: Option<Id>, text: impl Into<String>) {
        self.warnungen.push(Warnung {
            objekt,
            text: text.into(),
        });
    }

    /// Drops references to nodes that do not exist, so every later step can rely on them.
    fn entferne_unbekannte(&mut self) {
        let bekannt: BTreeSet<Id> = self.knoten.keys().copied().collect();
        let mut w = Vec::new();
        let mut behalte = |objekt: Id, feld: &str, liste: &mut Vec<Id>| {
            liste.retain(|z| {
                let ok = bekannt.contains(z);
                if !ok {
                    w.push(Warnung {
                        objekt: Some(objekt),
                        text: format!("{feld}: unknown node {z}"),
                    });
                }
                ok
            });
        };
        for k in self.knoten.values_mut() {
            // A justification with a missing premise is incomplete: keeping the rest would
            // claim the node follows from fewer premises than written, so it goes entirely.
            k.folgt_aus.retain_mut(|b| {
                let vorher = b.len();
                behalte(k.id, "folgt_aus", b);
                b.len() == vorher
            });
            behalte(k.id, "verwechselbar_mit", &mut k.verwechselbar_mit);
        }
        for l in self.lektionen.values_mut() {
            behalte(l.id, "knoten", &mut l.knoten);
            for (_, ks) in &mut l.lehrt {
                behalte(l.id, "lehrt", ks);
            }
        }
        self.warnungen.extend(w);
    }

    /// Premises of a node (union over all justifications).
    fn praemissen(&self, id: Id) -> impl Iterator<Item = Id> + '_ {
        self.knoten
            .get(&id)
            .into_iter()
            .flat_map(|k| k.folgt_aus.iter().flatten().copied())
    }

    /// Depth as in the spec: longest chain from the foundations, cycles count as one
    /// level. Done on the condensation into strongly connected components (Tarjan),
    /// which come out with premises before conclusions.
    fn berechne_tiefe(&mut self) {
        let sccs = self.komponenten();
        let mut komponente: BTreeMap<Id, usize> = BTreeMap::new();
        for (i, scc) in sccs.iter().enumerate() {
            for id in scc {
                komponente.insert(*id, i);
            }
        }
        let mut tiefe_k = vec![0u32; sccs.len()];
        for (i, scc) in sccs.iter().enumerate() {
            let mut t = 0;
            for id in scc {
                for p in self.praemissen(*id) {
                    let j = komponente[&p];
                    if j != i {
                        t = t.max(tiefe_k[j] + 1);
                    }
                }
            }
            tiefe_k[i] = t;
            let selbst = scc.len() == 1 && self.praemissen(scc[0]).any(|p| p == scc[0]);
            if scc.len() > 1 || selbst {
                let mut z = scc.clone();
                z.sort();
                self.zyklen.push(z);
            }
        }
        for (id, i) in komponente {
            self.tiefe.insert(id, tiefe_k[i]);
        }
        for z in self.zyklen.clone() {
            let liste: Vec<String> = z.iter().map(Id::to_string).collect();
            self.warne(Some(z[0]), format!("folgt_aus cycle: {}", liste.join(", ")));
        }
        self.zyklen.sort();
    }

    /// Iterative Tarjan over the `folgt_aus` edges (node -> premise). Iterative because a
    /// long chain of derivations must not overflow the stack on Android.
    fn komponenten(&self) -> Vec<Vec<Id>> {
        let ids: Vec<Id> = self.knoten.keys().copied().collect();
        let pos: BTreeMap<Id, usize> = ids.iter().enumerate().map(|(i, id)| (*id, i)).collect();
        let nachbarn: Vec<Vec<usize>> = ids
            .iter()
            .map(|id| {
                let set: BTreeSet<usize> = self.praemissen(*id).map(|p| pos[&p]).collect();
                set.into_iter().collect()
            })
            .collect();
        let n = ids.len();
        let mut index = vec![usize::MAX; n];
        let mut low = vec![0; n];
        let mut auf_stapel = vec![false; n];
        let mut stapel = Vec::new();
        let mut naechster = 0;
        let mut out = Vec::new();
        for start in 0..n {
            if index[start] != usize::MAX {
                continue;
            }
            // (node, next neighbour to look at)
            let mut rufe = vec![(start, 0usize)];
            index[start] = naechster;
            low[start] = naechster;
            naechster += 1;
            stapel.push(start);
            auf_stapel[start] = true;
            while let Some(&mut (v, ref mut i)) = rufe.last_mut() {
                if let Some(&w) = nachbarn[v].get(*i) {
                    *i += 1;
                    if index[w] == usize::MAX {
                        index[w] = naechster;
                        low[w] = naechster;
                        naechster += 1;
                        stapel.push(w);
                        auf_stapel[w] = true;
                        rufe.push((w, 0));
                    } else if auf_stapel[w] {
                        low[v] = low[v].min(index[w]);
                    }
                    continue;
                }
                rufe.pop();
                if let Some(&(u, _)) = rufe.last() {
                    low[u] = low[u].min(low[v]);
                }
                if low[v] == index[v] {
                    let mut scc = Vec::new();
                    while let Some(w) = stapel.pop() {
                        auf_stapel[w] = false;
                        scc.push(ids[w]);
                        if w == v {
                            break;
                        }
                    }
                    out.push(scc);
                }
            }
        }
        out
    }

    /// "What do I need for X?" `None` if X is not a node.
    ///
    /// Built with an explicit stack for the same reason as [`Gehirn::komponenten`].
    pub fn voraussetzungen(&self, id: Id) -> Option<Baum> {
        let knoten = |id: Id, abgeschnitten: bool| BaumKnoten {
            knoten: id,
            begruendungen: if abgeschnitten {
                Vec::new()
            } else {
                vec![Vec::new(); self.knoten[&id].folgt_aus.len()]
            },
            abgeschnitten,
        };
        // `(justification index, premise)` of a node, in file order.
        let kinder = |id: Id| -> Vec<(usize, Id)> {
            self.knoten[&id]
                .folgt_aus
                .iter()
                .enumerate()
                .flat_map(|(j, b)| b.iter().map(move |p| (j, *p)))
                .collect()
        };
        if !self.knoten.contains_key(&id) {
            return None;
        }
        let mut baum = Baum {
            knoten: vec![knoten(id, false)],
        };
        let mut gesehen = BTreeSet::from([id]);
        // (index in the tree, its children, next child)
        let mut stapel = vec![(0usize, kinder(id), 0usize)];
        while let Some((i, ks, naechstes)) = stapel.last_mut() {
            let Some(&(j, p)) = ks.get(*naechstes) else {
                stapel.pop();
                continue;
            };
            *naechstes += 1;
            let i = *i;
            let neu = baum.knoten.len();
            baum.knoten[i].begruendungen[j].push(neu);
            if gesehen.insert(p) {
                baum.knoten.push(knoten(p, false));
                stapel.push((neu, kinder(p), 0));
            } else {
                baum.knoten.push(knoten(p, true));
            }
        }
        Some(baum)
    }

    /// "What depends on X?": every node that is justified by X directly or transitively,
    /// sorted by depth (nearest conclusions first), then by ID. Empty if X is unknown.
    pub fn haengt_an(&self, id: Id) -> Vec<Id> {
        self.haengt_an_in(&self.schluesse(), id)
    }

    /// Premise -> nodes justified by it directly.
    fn schluesse(&self) -> BTreeMap<Id, Vec<Id>> {
        let mut schluesse: BTreeMap<Id, Vec<Id>> = BTreeMap::new();
        for k in self.knoten.values() {
            for p in k.folgt_aus.iter().flatten() {
                schluesse.entry(*p).or_default().push(k.id);
            }
        }
        schluesse
    }

    /// [`Gehirn::haengt_an`] on a prepared [`Gehirn::schluesse`], for queries over all nodes.
    fn haengt_an_in(&self, schluesse: &BTreeMap<Id, Vec<Id>>, id: Id) -> Vec<Id> {
        let mut gefunden = BTreeSet::new();
        let mut offen = vec![id];
        while let Some(v) = offen.pop() {
            for s in schluesse.get(&v).into_iter().flatten() {
                if *s != id && gefunden.insert(*s) {
                    offen.push(*s);
                }
            }
        }
        let mut out: Vec<Id> = gefunden.into_iter().collect();
        out.sort_by_key(|k| (self.tiefe.get(k).copied().unwrap_or(0), *k));
        out
    }

    /// Nodes that can be confused with X; `verwechselbar_mit` is undirected.
    pub fn verwechselbar(&self, id: Id) -> Vec<Id> {
        let mut out = BTreeSet::new();
        for k in self.knoten.values() {
            if k.id == id {
                out.extend(k.verwechselbar_mit.iter().copied());
            } else if k.verwechselbar_mit.contains(&id) {
                out.insert(k.id);
            }
        }
        out.remove(&id);
        out.into_iter().collect()
    }

    /// Lesson steps that teach X, as `(lektion, schritt)`.
    pub fn gelehrt_in(&self, id: Id) -> Vec<(Id, String)> {
        let mut out = Vec::new();
        for l in self.lektionen.values() {
            for (schritt, ks) in &l.lehrt {
                if ks.contains(&id) {
                    out.push((l.id, schritt.clone()));
                }
            }
        }
        out
    }

    /// Mastery of every node, from the session and progress logs. The best evidence wins:
    /// like stages, mastery is an achievement and never goes down.
    ///
    /// - `fortschritt/`: the stage of a node, or of a lesson for all its nodes
    ///   (C → seen, H → with help, A?/A → alone).
    /// - `sitzungen/`: a revealed or tried step → seen; a correct answer → with help;
    ///   a clean correct answer (no hint, no solution before it, a choice question right
    ///   on the first try) in a session played with mask A → alone. Masks C and H show
    ///   the applet and the explanation, which is help.
    pub fn beherrschung(
        &self,
        sitzungen: &[Event],
        fortschritt_events: &[Event],
    ) -> BTreeMap<Id, Beherrschung> {
        let mut out: BTreeMap<Id, Beherrschung> = self
            .knoten
            .keys()
            .map(|id| (*id, Beherrschung::Neu))
            .collect();
        let mut hebe = |id: Id, b: Beherrschung| {
            if let Some(alt) = out.get_mut(&id) {
                *alt = (*alt).max(b);
            }
        };

        let stand = fortschritt::stand(fortschritt_events, fortschritt::standard_abstand);
        for (objekt, s) in &stand {
            let Ok(id) = objekt.parse::<Id>() else {
                continue;
            };
            let b = Beherrschung::aus_stufe(s.stufe);
            match self.lektionen.get(&id) {
                Some(l) => l.alle_knoten().into_iter().for_each(|k| hebe(k, b)),
                None => hebe(id, b),
            }
        }

        for ((lektion, schritt), b) in schritt_ergebnisse(sitzungen) {
            let Some(l) = lektion.parse().ok().and_then(|id| self.lektionen.get(&id)) else {
                continue;
            };
            for (s, ks) in &l.lehrt {
                if *s == schritt {
                    ks.iter().for_each(|k| hebe(*k, b));
                }
            }
        }
        out
    }

    /// Reads the logs of the vault and computes [`Gehirn::beherrschung`].
    pub fn beherrschung_laden(&self, vault: &Vault) -> Result<BTreeMap<Id, Beherrschung>> {
        let sitzungen = zuruecksetzen::lesen(vault, "sitzungen", Sicht::Lernstand)?;
        let fortschritt = zuruecksetzen::lesen(vault, "fortschritt", Sicht::Lernstand)?;
        Ok(self.beherrschung(&sitzungen.events, &fortschritt.events))
    }
}

fn text(e: &Event, key: &str) -> Option<String> {
    e.get(key).and_then(Value::as_str).map(str::to_string)
}

/// Per step attempt in one session.
#[derive(Default)]
struct Versuchslage {
    beruehrt: bool,
    richtig: bool,
    hilfe_vorher: bool,
    loesung_vorher: bool,
    offen_mit_text: bool,
    versucht: bool,
    erster_nicht_richtig: bool,
}

/// Best mastery per `(lektion, schritt)` over all sessions. Events are expected in time
/// order, as [`log::read_all`] returns them.
fn schritt_ergebnisse(events: &[Event]) -> BTreeMap<(String, String), Beherrschung> {
    let mut maske: BTreeMap<String, String> = BTreeMap::new();
    let mut bau: BTreeSet<String> = BTreeSet::new();
    let mut lagen: BTreeMap<(String, String, String), Versuchslage> = BTreeMap::new();
    for e in events {
        let (Some(sitzung), Some(art)) = (text(e, "sitzung"), text(e, "art")) else {
            continue;
        };
        if art == "start" {
            if text(e, "modus").as_deref() == Some("bau") {
                bau.insert(sitzung);
                continue;
            }
            if let Some(s) = text(e, "stufe") {
                maske.insert(sitzung.clone(), s);
            }
            continue;
        }
        if bau.contains(&sitzung) {
            continue;
        }
        let (Some(lektion), Some(schritt)) = (text(e, "lektion"), text(e, "schritt")) else {
            continue;
        };
        if art == "sprung" {
            // The steps before the target were only passed on the way, nobody looked at them.
            lagen.retain(|(s, l, x), _| *s != sitzung || *l != lektion || *x == schritt);
            continue;
        }
        let lage = lagen.entry((sitzung, lektion, schritt)).or_default();
        if lage.richtig {
            // Hints or a solution after the correct answer cost nothing.
            continue;
        }
        match art.as_str() {
            "schritt" => lage.beruehrt = true,
            "hinweis" => {
                lage.beruehrt = true;
                lage.hilfe_vorher = true;
            }
            "loesung" => {
                lage.beruehrt = true;
                lage.loesung_vorher = true;
            }
            "versuch" => {
                lage.beruehrt = true;
                let ergebnis = text(e, "ergebnis");
                if !lage.versucht {
                    // "Weiß ich nicht" has no `ergebnis`, so it is "not right" here too.
                    lage.erster_nicht_richtig = ergebnis.as_deref() != Some("richtig");
                }
                lage.versucht = true;
                match ergebnis.as_deref() {
                    Some("richtig") => {
                        lage.richtig = true;
                        // Only a choice answer carries `wahl`: there a wrong or "don't
                        // know" first try means guessing, which must not count as alone.
                        if e.contains_key("wahl") && lage.erster_nicht_richtig {
                            lage.hilfe_vorher = true;
                        }
                    }
                    Some("offen") => {
                        lage.offen_mit_text |= text(e, "text").is_some_and(|t| !t.trim().is_empty())
                    }
                    _ => {}
                }
            }
            "selbstvergleich" => {
                lage.beruehrt = true;
                if lage.offen_mit_text && e.get("richtig") == Some(&Value::Bool(true)) {
                    lage.richtig = true;
                }
            }
            _ => {}
        }
    }

    let mut out: BTreeMap<(String, String), Beherrschung> = BTreeMap::new();
    for ((sitzung, lektion, schritt), lage) in lagen {
        // Copying the opened solution is not solving: like the grade "nochmal", only seen.
        let b = if lage.richtig && !lage.loesung_vorher {
            if !lage.hilfe_vorher && maske.get(&sitzung).map(String::as_str) == Some("A") {
                Beherrschung::Allein
            } else {
                Beherrschung::MitHilfe
            }
        } else if lage.beruehrt {
            Beherrschung::Gesehen
        } else {
            continue;
        };
        let alt = out.entry((lektion, schritt)).or_default();
        *alt = (*alt).max(b);
    }
    out
}

/// The texts of a list; anything else is left out, aliases are display only.
fn texte(wert: Option<&Yaml>) -> Vec<String> {
    match wert {
        Some(Yaml::Sequence(items)) => items
            .iter()
            .filter_map(Yaml::as_str)
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(str::to_string)
            .collect(),
        _ => Vec::new(),
    }
}

fn ids(doc_value: Option<&Yaml>, objekt: Id, feld: &str, w: &mut Vec<Warnung>) -> Vec<Id> {
    match doc_value {
        None | Some(Yaml::Null) => Vec::new(),
        Some(Yaml::Sequence(items)) => ids_aus(items, objekt, feld, w),
        Some(other) => {
            w.push(Warnung {
                objekt: Some(objekt),
                text: format!("{feld}: expected a list, got {other:?}"),
            });
            Vec::new()
        }
    }
}

fn ids_aus(items: &[Yaml], objekt: Id, feld: &str, w: &mut Vec<Warnung>) -> Vec<Id> {
    let mut out = Vec::new();
    for item in items {
        match item.as_str().map(|s| s.trim().parse::<Id>()) {
            Some(Ok(id)) => out.push(id),
            _ => w.push(Warnung {
                objekt: Some(objekt),
                text: format!("{feld}: not an id: {item:?}"),
            }),
        }
    }
    out
}

/// One premise set of `folgt_aus`. `None` (after a warning) if it is empty or an entry is
/// not an ID: the rest alone would claim the node follows from fewer premises than written.
fn praemissen_menge(items: &[Yaml], objekt: Id, w: &mut Vec<Warnung>) -> Option<Vec<Id>> {
    let vorher = w.len();
    let mut b = ids_aus(items, objekt, "folgt_aus", w);
    if items.is_empty() {
        w.push(Warnung {
            objekt: Some(objekt),
            text: "folgt_aus: empty premise set".into(),
        });
    }
    b.sort();
    b.dedup();
    (w.len() == vorher).then_some(b)
}

fn lies_knoten(o: &Objekt, w: &mut Vec<Warnung>) -> Option<Knoten> {
    let id = o.id()?;
    let meta = &o.doc.meta;
    let get = |k: &str| meta.get(k);
    let mut folgt_aus = Vec::new();
    match get("folgt_aus") {
        None | Some(Yaml::Null) => {}
        Some(Yaml::Sequence(items)) => {
            // The flat form `folgt_aus: [A, B]` means "follows from A and B together"
            // (spec of PR #5); bare entries next to sets likewise form one more set. A bare
            // entry that is not an ID (`~`, a number) spoils that set like any other.
            let mut lose = Vec::new();
            for item in items {
                match item {
                    Yaml::Sequence(menge) => folgt_aus.extend(praemissen_menge(menge, id, w)),
                    _ => lose.push(item.clone()),
                }
            }
            if !lose.is_empty() {
                w.push(Warnung {
                    objekt: Some(id),
                    text: "folgt_aus: expected a list of premise sets ([[A, B], [C]]), read the bare ids as one set".into(),
                });
                folgt_aus.extend(praemissen_menge(&lose, id, w));
            }
        }
        Some(other) => w.push(Warnung {
            objekt: Some(id),
            text: format!("folgt_aus: expected a list of premise sets, got {other:?}"),
        }),
    }
    folgt_aus.sort();
    folgt_aus.dedup();

    let mut quellen = Vec::new();
    match get("quellen") {
        None | Some(Yaml::Null) => {}
        Some(Yaml::Sequence(items)) => {
            for item in items {
                let Some(text) = item.as_str() else {
                    w.push(Warnung {
                        objekt: Some(id),
                        text: format!("quellen: not a text: {item:?}"),
                    });
                    continue;
                };
                quellen.push(Quelle::parse(text).unwrap_or_else(|| {
                    w.push(Warnung {
                        objekt: Some(id),
                        text: format!(
                            "quellen: unknown form {text:?}, expected lektion:<id>#s-<schritt>, \
                             quelle:<id>#S<seite>, sitzung:<id> or learnharness:<sitzung>#<nachricht>"
                        ),
                    });
                    Quelle::Unbekannt(text.trim().to_string())
                }));
            }
        }
        Some(other) => w.push(Warnung {
            objekt: Some(id),
            text: format!("quellen: expected a list, got {other:?}"),
        }),
    }
    let opt_id = |k: &str| o.doc.get_str(k).and_then(|s| s.trim().parse().ok());
    Some(Knoten {
        id,
        titel: o.titel().to_string(),
        art: o.doc.get_str("art").map(str::to_string),
        aussage: o.doc.get_str("aussage").map(str::to_string),
        aliase: texte(get("aliase")),
        fach: opt_id("fach"),
        themen: ids(get("themen"), id, "themen", w),
        folgt_aus,
        verwechselbar_mit: ids(get("verwechselbar_mit"), id, "verwechselbar_mit", w),
        quellen,
    })
}

fn lies_lektion(o: &Objekt, w: &mut Vec<Warnung>) -> Option<Lektion> {
    let id = o.id()?;
    let mut lehrt = Vec::new();
    let mut schritte = BTreeMap::new();
    for kopf in schritt_koepfe(&o.doc.body) {
        schritte.insert(kopf.schritt.clone(), kopf.titel);
        let Some(roh) = kopf.lehrt else {
            continue;
        };
        let schritt = kopf.schritt;
        let mut ks = Vec::new();
        for teil in roh.split(',').filter(|s| !s.is_empty()) {
            match teil.parse::<Id>() {
                Ok(k) => ks.push(k),
                Err(_) => w.push(Warnung {
                    objekt: Some(id),
                    text: format!("lehrt in {schritt}: not an id: {teil:?}"),
                }),
            }
        }
        lehrt.push((schritt, ks));
    }
    Some(Lektion {
        id,
        titel: o.titel().to_string(),
        fach: o.doc.get_str("fach").and_then(|s| s.trim().parse().ok()),
        thema: o.doc.get_str("thema").and_then(|s| s.trim().parse().ok()),
        rolle: o
            .doc
            .get_str("rolle")
            .map(str::trim)
            .filter(|r| !r.is_empty())
            .map(str::to_string),
        knoten: ids(o.doc.meta.get("knoten"), id, "knoten", w),
        lehrt,
        schritte,
    })
}

/// A step heading with an ID.
struct SchrittKopf {
    /// `s-<id>`.
    schritt: String,
    titel: String,
    /// The value of the `lehrt` attribute.
    lehrt: Option<String>,
}

/// Every step heading that has an ID.
///
/// Only the heading attributes, not a full lesson parser (that is L1): steps are ATX
/// level-2 headings outside code blocks, attributes sit in a trailing `{…}`.
fn schritt_koepfe(body: &str) -> Vec<SchrittKopf> {
    let mut out = Vec::new();
    // Open fence: character and length. As in CommonMark, only a run of the same
    // character that is at least as long closes it.
    let mut zaun: Option<(char, usize)> = None;
    let lauf = |t: &str| {
        let c = t.chars().next().filter(|c| *c == '`' || *c == '~')?;
        let n = t.chars().take_while(|x| *x == c).count();
        (n >= 3).then_some((c, n))
    };
    for line in body.lines() {
        let t = line.trim_start();
        if let Some((c, n)) = zaun {
            let t = t.trim_end();
            if lauf(t).is_some_and(|(c2, n2)| c2 == c && n2 >= n && n2 == t.chars().count()) {
                zaun = None;
            }
            continue;
        }
        if let Some(z) = lauf(t) {
            zaun = Some(z);
            continue;
        }
        let Some(rest) = line.strip_prefix("## ") else {
            continue;
        };
        let rest = rest.trim_end();
        let Some((titel, attr)) = rest
            .strip_suffix('}')
            .and_then(|r| r.rfind('{').map(|i| (&r[..i], &r[i + 1..])))
        else {
            continue;
        };
        let mut schritt = None;
        let mut lehrt = None;
        for a in attr.split_whitespace() {
            if let Some(s) = a.strip_prefix('#') {
                schritt = Some(s.to_string());
            } else if let Some(l) = a.strip_prefix("lehrt=") {
                lehrt = Some(l.to_string());
            }
        }
        if let Some(schritt) = schritt {
            out.push(SchrittKopf {
                schritt,
                titel: titel.trim().to_string(),
                lehrt,
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter::Document;
    use serde_json::json;

    fn id(n: u8) -> Id {
        let c = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ"[usize::from(n)] as char;
        format!("01M61H2D00000000000000000{c}").parse().unwrap()
    }

    fn knoten(n: u8, folgt_aus: &[&[u8]]) -> Objekt {
        let mut doc = Document::new(id(n), "knoten", &format!("K{n}"));
        let fa: Vec<Yaml> = folgt_aus
            .iter()
            .map(|b| Yaml::Sequence(b.iter().map(|p| id(*p).to_string().into()).collect()))
            .collect();
        if !fa.is_empty() {
            doc.set("folgt_aus", Yaml::Sequence(fa));
        }
        Objekt {
            path: format!("knoten/{n}.md").into(),
            doc,
        }
    }

    fn lektion(n: u8, body: &str) -> Objekt {
        let mut doc = Document::new(id(n), "lektion", "L");
        doc.body = body.to_string();
        Objekt {
            path: format!("l/{n}.md").into(),
            doc,
        }
    }

    fn ev(v: serde_json::Value) -> Event {
        let serde_json::Value::Object(m) = v else {
            unreachable!()
        };
        m
    }

    #[test]
    fn depth_counts_longest_chain_from_foundations() {
        // 0, 1 foundations; 2 <- [0,1]; 3 <- [2] or [0]; 4 <- [3]
        let g = Gehirn::aus_objekten(
            &[
                knoten(0, &[]),
                knoten(1, &[]),
                knoten(2, &[&[0, 1]]),
                knoten(3, &[&[2], &[0]]),
                knoten(4, &[&[3]]),
            ],
            &[],
        );
        let t: Vec<u32> = (0..5).map(|n| g.tiefe[&id(n)]).collect();
        assert_eq!(t, vec![0, 0, 1, 2, 3]);
        assert!(g.zyklen.is_empty());
        assert!(g.warnungen.is_empty(), "{:?}", g.warnungen);
    }

    #[test]
    fn cycles_are_reported_and_share_one_level() {
        // 1 <-> 2 cycle on top of foundation 0; 3 builds on the cycle; 4 justifies itself.
        let g = Gehirn::aus_objekten(
            &[
                knoten(0, &[]),
                knoten(1, &[&[0], &[2]]),
                knoten(2, &[&[1]]),
                knoten(3, &[&[2]]),
                knoten(4, &[&[4]]),
            ],
            &[],
        );
        assert_eq!(g.zyklen, vec![vec![id(1), id(2)], vec![id(4)]]);
        assert_eq!(g.tiefe[&id(1)], 1);
        assert_eq!(g.tiefe[&id(2)], 1);
        assert_eq!(g.tiefe[&id(3)], 2);
        assert_eq!(g.tiefe[&id(4)], 0);
        assert_eq!(
            g.warnungen
                .iter()
                .filter(|w| w.text.contains("cycle"))
                .count(),
            2
        );
    }

    #[test]
    fn long_chain_does_not_overflow_the_stack() {
        let n = 20_000u32;
        let ids: Vec<Id> = (0..n).map(|_| Id::new()).collect();
        let objekte: Vec<Objekt> = ids
            .iter()
            .enumerate()
            .map(|(i, k)| {
                let mut doc = Document::new(*k, "knoten", "K");
                if i > 0 {
                    doc.set(
                        "folgt_aus",
                        Yaml::Sequence(vec![Yaml::Sequence(vec![ids[i - 1].to_string().into()])]),
                    );
                }
                Objekt {
                    path: "k.md".into(),
                    doc,
                }
            })
            .collect();
        let g = Gehirn::aus_objekten(&objekte, &[]);
        assert_eq!(g.tiefe[&ids[(n - 1) as usize]], n - 1);
    }

    #[test]
    fn unknown_and_malformed_references_are_warnings() {
        let mut k = knoten(1, &[&[0, 9]]);
        k.doc.set(
            "verwechselbar_mit",
            Yaml::Sequence(vec![id(8).to_string().into(), "kein-id".into()]),
        );
        let g = Gehirn::aus_objekten(&[knoten(0, &[]), k], &[]);
        // The justification [0, 9] is incomplete and dropped entirely.
        assert!(g.knoten[&id(1)].folgt_aus.is_empty());
        assert_eq!(g.tiefe[&id(1)], 0);
        assert!(g.knoten[&id(1)].verwechselbar_mit.is_empty());
        let texte: Vec<String> = g.warnungen.iter().map(|w| w.text.clone()).collect();
        assert_eq!(texte.len(), 3, "{texte:?}");
        assert!(texte.iter().any(|t| t.contains("not an id")));
        assert!(texte.iter().any(|t| t.contains(&id(9).to_string())));
        assert!(texte.iter().any(|t| t.contains(&id(8).to_string())));
    }

    #[test]
    fn flat_folgt_aus_reads_as_one_premise_set_with_warning() {
        let mut k = knoten(2, &[]);
        k.doc.set(
            "folgt_aus",
            Yaml::Sequence(vec![id(1).to_string().into(), id(0).to_string().into()]),
        );
        let g = Gehirn::aus_objekten(&[knoten(0, &[]), knoten(1, &[]), k], &[]);
        assert_eq!(g.knoten[&id(2)].folgt_aus, vec![vec![id(0), id(1)]]);
        assert_eq!(g.warnungen.len(), 1, "{:?}", g.warnungen);
        assert!(g.warnungen[0].text.contains("list of premise sets"));
    }

    #[test]
    fn bare_ids_next_to_sets_form_one_more_set() {
        let mut k = knoten(3, &[]);
        k.doc.set(
            "folgt_aus",
            Yaml::Sequence(vec![
                Yaml::Sequence(vec![id(0).to_string().into()]),
                id(1).to_string().into(),
                id(2).to_string().into(),
            ]),
        );
        let g = Gehirn::aus_objekten(&[knoten(0, &[]), knoten(1, &[]), knoten(2, &[]), k], &[]);
        assert_eq!(
            g.knoten[&id(3)].folgt_aus,
            vec![vec![id(0)], vec![id(1), id(2)]]
        );
        assert_eq!(g.warnungen.len(), 1, "{:?}", g.warnungen);
        // The bare set is AND too: one unknown premise drops the whole set.
        let mut k = knoten(3, &[]);
        k.doc.set(
            "folgt_aus",
            Yaml::Sequence(vec![id(1).to_string().into(), id(9).to_string().into()]),
        );
        let g = Gehirn::aus_objekten(&[knoten(1, &[]), k], &[]);
        assert!(g.knoten[&id(3)].folgt_aus.is_empty());
    }

    #[test]
    fn malformed_or_empty_premise_sets_are_dropped() {
        let mut k = knoten(2, &[]);
        k.doc.set(
            "folgt_aus",
            Yaml::Sequence(vec![
                Yaml::Sequence(vec![id(0).to_string().into(), "kaputt".into()]),
                Yaml::Sequence(vec![]),
                Yaml::Sequence(vec![id(1).to_string().into(), id(1).to_string().into()]),
                Yaml::Number(7.into()),
            ]),
        );
        let g = Gehirn::aus_objekten(&[knoten(0, &[]), knoten(1, &[]), k], &[]);
        assert_eq!(g.knoten[&id(2)].folgt_aus, vec![vec![id(1)]]);
        let texte: Vec<&str> = g.warnungen.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(texte.len(), 4, "{texte:?}");
        assert!(texte[0].contains("not an id"), "{texte:?}");
        assert!(texte[1].contains("empty premise set"), "{texte:?}");
        // The bare 7 is read as a loose entry: one more set, which it spoils.
        assert!(texte[2].contains("list of premise sets"), "{texte:?}");
        assert!(texte[3].contains("not an id"), "{texte:?}");

        // A flat list with an empty entry (`- A` and `-`) does not shrink to [A].
        for kaputt in [Yaml::Null, Yaml::Number(7.into())] {
            let mut k = knoten(2, &[]);
            k.doc.set(
                "folgt_aus",
                Yaml::Sequence(vec![id(0).to_string().into(), kaputt]),
            );
            let g = Gehirn::aus_objekten(&[knoten(0, &[]), k], &[]);
            assert!(g.knoten[&id(2)].folgt_aus.is_empty(), "{:?}", g.warnungen);
        }
    }

    #[test]
    fn prerequisite_tree_and_dependents() {
        // 3 <- [1, 2]; 1 <- [0]; 2 <- [0]; 4 <- [3]
        let g = Gehirn::aus_objekten(
            &[
                knoten(0, &[]),
                knoten(1, &[&[0]]),
                knoten(2, &[&[0]]),
                knoten(3, &[&[1, 2]]),
                knoten(4, &[&[3]]),
            ],
            &[],
        );
        let b = g.voraussetzungen(id(3)).unwrap();
        assert_eq!(b.wurzel().knoten, id(3));
        assert_eq!(b.wurzel().begruendungen.len(), 1);
        let [eins, zwei] = b.wurzel().begruendungen[0][..] else {
            panic!("two premises")
        };
        assert_eq!(b.knoten[eins].knoten, id(1));
        assert!(!b.praemisse(eins, 0, 0).abgeschnitten);
        // The shared foundation is expanded once, then cut.
        assert_eq!(b.praemisse(zwei, 0, 0).knoten, id(0));
        assert!(b.praemisse(zwei, 0, 0).abgeschnitten);
        assert_eq!(b.knoten.len(), 5);
        assert!(g.voraussetzungen(id(9)).is_none());

        assert_eq!(g.haengt_an(id(0)), vec![id(1), id(2), id(3), id(4)]);
        assert_eq!(g.haengt_an(id(3)), vec![id(4)]);
        assert!(g.haengt_an(id(4)).is_empty());
    }

    #[test]
    fn prerequisite_tree_terminates_on_cycles() {
        let g = Gehirn::aus_objekten(&[knoten(1, &[&[2]]), knoten(2, &[&[1]])], &[]);
        let b = g.voraussetzungen(id(1)).unwrap();
        let zwei = b.wurzel().begruendungen[0][0];
        let unten = b.praemisse(zwei, 0, 0);
        assert_eq!(unten.knoten, id(1));
        assert!(unten.abgeschnitten);
        assert_eq!(g.haengt_an(id(1)), vec![id(2)]);
    }

    #[test]
    fn confusable_is_undirected() {
        let mut k = knoten(0, &[]);
        k.doc.set(
            "verwechselbar_mit",
            Yaml::Sequence(vec![id(1).to_string().into()]),
        );
        let g = Gehirn::aus_objekten(&[k, knoten(1, &[]), knoten(2, &[])], &[]);
        assert_eq!(g.verwechselbar(id(0)), vec![id(1)]);
        assert_eq!(g.verwechselbar(id(1)), vec![id(0)]);
        assert!(g.verwechselbar(id(2)).is_empty());
    }

    #[test]
    fn lehrt_is_read_from_step_headings_outside_code() {
        let body = format!(
            "Intro\n\n## A {{#s-a lehrt={a}}}\n\n```\n## B {{#s-b lehrt={b}}}\n```\n\n\
             ## C {{#s-c verdeckt_ab=H lehrt={a},{b}}}\n### D {{#s-d lehrt={b}}}\n\
             ## E {{#s-e}}\n## F {{#s-f lehrt=kaputt}}\n",
            a = id(0),
            b = id(1)
        );
        let g = Gehirn::aus_objekten(&[knoten(0, &[]), knoten(1, &[])], &[lektion(5, &body)]);
        let l = &g.lektionen[&id(5)];
        assert_eq!(
            l.lehrt,
            vec![
                ("s-a".to_string(), vec![id(0)]),
                ("s-c".to_string(), vec![id(0), id(1)]),
                ("s-f".to_string(), vec![]),
            ]
        );
        assert_eq!(g.warnungen.len(), 1, "{:?}", g.warnungen);
        assert_eq!(g.gelehrt_in(id(1)), vec![(id(5), "s-c".to_string())]);
    }

    #[test]
    fn fences_need_same_char_and_enough_length() {
        let body = format!(
            "````md\n```\n## X {{#s-x lehrt={a}}}\n```\n````\n\
             ~~~\n## Y {{#s-y lehrt={a}}}\n```\n~~~\n## Z {{#s-z lehrt={a}}}\n",
            a = id(0)
        );
        let g = Gehirn::aus_objekten(&[knoten(0, &[])], &[lektion(5, &body)]);
        assert_eq!(
            g.lektionen[&id(5)].lehrt,
            vec![("s-z".to_string(), vec![id(0)])]
        );
    }

    #[test]
    fn duplicate_ids_keep_the_first_file() {
        let erst = knoten(0, &[]);
        let mut zweit = knoten(0, &[]);
        zweit.doc.set("titel", "Doppelt");
        let g = Gehirn::aus_objekten(&[erst, zweit], &[lektion(5, ""), lektion(5, "")]);
        assert_eq!(g.knoten[&id(0)].titel, "K0");
        assert_eq!(g.warnungen.len(), 2, "{:?}", g.warnungen);
    }

    #[test]
    fn nested_cycles_form_one_component() {
        // 1 -> 2 -> 3 -> 1 with a side branch 3 -> 4 -> 2: all four are one cycle.
        let g = Gehirn::aus_objekten(
            &[
                knoten(0, &[]),
                knoten(1, &[&[2]]),
                knoten(2, &[&[3], &[0]]),
                knoten(3, &[&[1], &[4]]),
                knoten(4, &[&[2]]),
                knoten(5, &[&[4]]),
            ],
            &[],
        );
        assert_eq!(g.zyklen, vec![vec![id(1), id(2), id(3), id(4)]]);
        assert!((1..=4).all(|n| g.tiefe[&id(n)] == 1));
        assert_eq!(g.tiefe[&id(5)], 2);
    }

    #[test]
    fn prerequisite_tree_of_a_long_chain_does_not_overflow() {
        let ids: Vec<Id> = (0..20_000).map(|_| Id::new()).collect();
        let objekte: Vec<Objekt> = ids
            .iter()
            .enumerate()
            .map(|(i, k)| {
                let mut doc = Document::new(*k, "knoten", "K");
                if i > 0 {
                    doc.set(
                        "folgt_aus",
                        Yaml::Sequence(vec![Yaml::Sequence(vec![ids[i - 1].to_string().into()])]),
                    );
                }
                Objekt {
                    path: "k.md".into(),
                    doc,
                }
            })
            .collect();
        let g = Gehirn::aus_objekten(&objekte, &[]);
        // Built, cloned, compared and dropped like any caller would.
        let b = g.voraussetzungen(*ids.last().unwrap()).unwrap();
        assert_eq!(b.knoten.len(), ids.len());
        assert_eq!(b.knoten.last().unwrap().knoten, ids[0]);
        assert_eq!(b.clone(), b);
        drop(b);
    }

    #[test]
    fn quellen_forms() {
        let l = id(3);
        assert_eq!(
            Quelle::parse(&format!("lektion:{l}#s-periode")),
            Some(Quelle::Schritt {
                lektion: l,
                schritt: "s-periode".into()
            })
        );
        assert_eq!(
            Quelle::parse(&format!(" quelle:{l}#S12 ")),
            Some(Quelle::Seite {
                quelle: l,
                seite: 12
            })
        );
        assert_eq!(
            Quelle::parse(&format!("sitzung:{l}")),
            Some(Quelle::Sitzung(l))
        );
        let lang = format!("s-{}", "a".repeat(40));
        for gut in [format!("lektion:{l}#s-a-1"), format!("lektion:{l}#{lang}")] {
            assert!(
                matches!(Quelle::parse(&gut), Some(Quelle::Schritt { .. })),
                "{gut}"
            );
        }
        for falsch in [
            "irgendwas".to_string(),
            // The old forms without a prefix are no longer valid.
            format!("{l}#s-periode"),
            format!("{l}#S12"),
            format!("lektion:{l}#periode"),
            format!("lektion:{l}#s-"),
            format!("lektion:{l}"),
            format!("lektion:{l}#s-Ansatz"),
            format!("lektion:{l}#s-a b"),
            format!("lektion:{l}#s-a#b"),
            format!("lektion:{l}#s-a--b"),
            format!("lektion:{l}#s--a"),
            format!("lektion:{l}#{lang}a"),
            format!("quelle:{l}#S"),
            format!("quelle:{l}#S+12"),
            format!("quelle:{l}#S0"),
            format!("quelle:{l}#12"),
            format!("quelle:{l}#s-a"),
            "sitzung:kein-id".to_string(),
            format!("sitzung:{l}#s-a"),
            "learnharness:".to_string(),
            "learnharness:#m_1".to_string(),
            "learnharness:chat_1#".to_string(),
            "learnharness:chat 1".to_string(),
            "learnharness:chat_1#m_1#m_2".to_string(),
            "learnharness:../auth.json".to_string(),
            format!("learnharness:{}", "a".repeat(129)),
        ] {
            assert_eq!(Quelle::parse(&falsch), None, "{falsch}");
        }
    }

    #[test]
    fn learnharness_quellen_and_roundtrip() {
        assert_eq!(
            Quelle::parse("learnharness:chat_1730000000_ab12#msg-7.x:2"),
            Some(Quelle::LearnHarness {
                sitzung: "chat_1730000000_ab12".into(),
                nachricht: Some("msg-7.x:2".into()),
            })
        );
        assert_eq!(
            Quelle::parse(" learnharness:src_9 "),
            Some(Quelle::LearnHarness {
                sitzung: "src_9".into(),
                nachricht: None,
            })
        );
        let l = id(3);
        for text in [
            format!("lektion:{l}#s-periode"),
            format!("quelle:{l}#S12"),
            format!("sitzung:{l}"),
            "learnharness:chat_1#m_1".to_string(),
            "learnharness:chat_1".to_string(),
        ] {
            let q = Quelle::parse(&text).unwrap();
            assert_eq!(q.to_string(), text);
        }
        assert_eq!(Quelle::Unbekannt("frei".into()).to_string(), "frei");
    }

    #[test]
    fn unknown_quellen_are_kept_with_a_warning() {
        let mut k = knoten(0, &[]);
        let gut = format!("lektion:{}#s-a", id(5));
        let alt = format!("{}#s-a", id(5));
        k.doc.set(
            "quellen",
            Yaml::Sequence(vec![
                gut.clone().into(),
                alt.clone().into(),
                Yaml::Number(3.into()),
            ]),
        );
        let g = Gehirn::aus_objekten(&[k], &[]);
        assert_eq!(
            g.knoten[&id(0)].quellen,
            vec![
                Quelle::Schritt {
                    lektion: id(5),
                    schritt: "s-a".into()
                },
                Quelle::Unbekannt(alt.clone()),
            ]
        );
        let texte: Vec<&str> = g.warnungen.iter().map(|w| w.text.as_str()).collect();
        assert_eq!(texte.len(), 2, "{texte:?}");
        assert!(texte[0].contains(&alt), "{texte:?}");
        assert!(
            texte[0].contains(", quelle:<id>#S<seite>, sitzung:<id> or"),
            "{texte:?}"
        );
        assert!(texte[1].contains("not a text"), "{texte:?}");
    }

    fn sitzung_gehirn() -> Gehirn {
        let body = format!(
            "## A {{#s-a lehrt={}}}\n## B {{#s-b lehrt={}}}\n## C {{#s-c lehrt={}}}\n",
            id(0),
            id(1),
            id(2)
        );
        let mut l = lektion(5, &body);
        l.doc
            .set("knoten", Yaml::Sequence(vec![id(3).to_string().into()]));
        Gehirn::aus_objekten(
            &[
                knoten(0, &[]),
                knoten(1, &[]),
                knoten(2, &[]),
                knoten(3, &[]),
                knoten(4, &[]),
            ],
            &[l],
        )
    }

    fn s(sitzung: &str, art: &str, schritt: &str, extra: serde_json::Value) -> Event {
        let mut e = ev(
            json!({"sitzung": sitzung, "art": art, "lektion": id(5).to_string(), "schritt": schritt}),
        );
        if let serde_json::Value::Object(m) = extra {
            e.extend(m);
        }
        e
    }

    #[test]
    fn mastery_from_sessions() {
        let g = sitzung_gehirn();
        let l = id(5).to_string();
        let sitzungen = vec![
            ev(json!({"sitzung": "S1", "art": "start", "lektion": l, "stufe": "A"})),
            // s-a: clean correct in mask A -> alone
            s("S1", "schritt", "s-a", json!({})),
            s(
                "S1",
                "versuch",
                "s-a",
                json!({"ergebnis": "falsch", "text": "x"}),
            ),
            s(
                "S1",
                "versuch",
                "s-a",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
            s("S1", "hinweis", "s-a", json!({"stufe": 1})),
            // s-b: hint before correct -> with help
            s("S1", "hinweis", "s-b", json!({"stufe": 1})),
            s(
                "S1",
                "versuch",
                "s-b",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
            // s-c: only seen
            s("S1", "schritt", "s-c", json!({})),
        ];
        let b = g.beherrschung(&sitzungen, &[]);
        assert_eq!(b[&id(0)], Beherrschung::Allein);
        assert_eq!(b[&id(1)], Beherrschung::MitHilfe);
        assert_eq!(b[&id(2)], Beherrschung::Gesehen);
        assert_eq!(b[&id(3)], Beherrschung::Neu);
        assert_eq!(b[&id(4)], Beherrschung::Neu);
    }

    #[test]
    fn mastery_needs_mask_a_and_honest_choice() {
        let g = sitzung_gehirn();
        let l = id(5).to_string();
        let sitzungen = vec![
            // Mask H: a clean answer is still with help.
            ev(json!({"sitzung": "S1", "art": "start", "lektion": l, "stufe": "H"})),
            s(
                "S1",
                "versuch",
                "s-a",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
            // Mask A, choice question wrong on the first try: with help.
            ev(json!({"sitzung": "S2", "art": "start", "lektion": l, "stufe": "A"})),
            s(
                "S2",
                "versuch",
                "s-b",
                json!({"ergebnis": "falsch", "wahl": [0]}),
            ),
            s(
                "S2",
                "versuch",
                "s-b",
                json!({"ergebnis": "richtig", "wahl": [1]}),
            ),
            // Mask A, self comparison after an open answer with text: alone.
            s(
                "S2",
                "versuch",
                "s-c",
                json!({"ergebnis": "offen", "text": "Antwort"}),
            ),
            s("S2", "selbstvergleich", "s-c", json!({"richtig": true})),
        ];
        let b = g.beherrschung(&sitzungen, &[]);
        assert_eq!(b[&id(0)], Beherrschung::MitHilfe);
        assert_eq!(b[&id(1)], Beherrschung::MitHilfe);
        assert_eq!(b[&id(2)], Beherrschung::Allein);

        // A self comparison without an open answer first counts for nothing.
        let nur_vergleich = vec![
            ev(json!({"sitzung": "S3", "art": "start", "lektion": l, "stufe": "A"})),
            s("S3", "selbstvergleich", "s-c", json!({"richtig": true})),
        ];
        assert_eq!(
            g.beherrschung(&nur_vergleich, &[])[&id(2)],
            Beherrschung::Gesehen
        );
    }

    #[test]
    fn mastery_edge_cases_of_the_grade_rules() {
        let g = sitzung_gehirn();
        let l = id(5).to_string();
        let sitzungen = vec![
            ev(json!({"sitzung": "S1", "art": "start", "lektion": l, "stufe": "A"})),
            // s-a: "don't know" first at a choice question, then right: guessing.
            s(
                "S1",
                "versuch",
                "s-a",
                json!({"weiss_nicht": true, "text": ""}),
            ),
            s(
                "S1",
                "versuch",
                "s-a",
                json!({"ergebnis": "richtig", "wahl": [1]}),
            ),
            // s-b: solution opened before the right answer: only seen.
            s("S1", "loesung", "s-b", json!({})),
            s(
                "S1",
                "versuch",
                "s-b",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
            // s-c: an open answer with text counts even if an empty one follows.
            s(
                "S1",
                "versuch",
                "s-c",
                json!({"ergebnis": "offen", "text": "Antwort"}),
            ),
            s(
                "S1",
                "versuch",
                "s-c",
                json!({"ergebnis": "offen", "text": " "}),
            ),
            s("S1", "selbstvergleich", "s-c", json!({"richtig": true})),
        ];
        let b = g.beherrschung(&sitzungen, &[]);
        assert_eq!(b[&id(0)], Beherrschung::MitHilfe);
        assert_eq!(b[&id(1)], Beherrschung::Gesehen);
        assert_eq!(b[&id(2)], Beherrschung::Allein);

        // "Don't know" first at a non-choice question is honest and costs nothing.
        let ehrlich = vec![
            ev(json!({"sitzung": "S2", "art": "start", "lektion": l, "stufe": "A"})),
            s(
                "S2",
                "versuch",
                "s-a",
                json!({"weiss_nicht": true, "text": ""}),
            ),
            s(
                "S2",
                "versuch",
                "s-a",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
        ];
        assert_eq!(g.beherrschung(&ehrlich, &[])[&id(0)], Beherrschung::Allein);
    }

    #[test]
    fn mastery_without_mask_and_over_several_sessions() {
        let g = sitzung_gehirn();
        let l = id(5).to_string();
        let sitzungen = vec![
            // Start without `stufe`: treated like mask C, so at most with help.
            ev(json!({"sitzung": "S1", "art": "start", "lektion": l})),
            s(
                "S1",
                "versuch",
                "s-a",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
            // s-b alone in S2, only seen in the later S3: the best stays.
            ev(json!({"sitzung": "S2", "art": "start", "lektion": l, "stufe": "A"})),
            s(
                "S2",
                "versuch",
                "s-b",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
            ev(json!({"sitzung": "S3", "art": "start", "lektion": l, "stufe": "A"})),
            s("S3", "schritt", "s-b", json!({})),
        ];
        let b = g.beherrschung(&sitzungen, &[]);
        assert_eq!(b[&id(0)], Beherrschung::MitHilfe);
        assert_eq!(b[&id(1)], Beherrschung::Allein);
    }

    #[test]
    fn mastery_from_progress_takes_the_best_evidence() {
        let g = sitzung_gehirn();
        let t = "2026-11-02T18:00:00+01:00";
        let fortschritt = vec![
            // Lesson stage H lifts all lesson nodes, including frontmatter-only ones.
            ev(
                json!({"t": t, "art": "stufe", "objekt": id(5).to_string(), "stufe": "H", "grund": "x"}),
            ),
            // Node stage A? counts as alone.
            ev(
                json!({"t": t, "art": "stufe", "objekt": id(4).to_string(), "stufe": "A?", "grund": "x"}),
            ),
            // Unknown objects and non-ids are ignored.
            ev(json!({"t": t, "art": "stufe", "objekt": "familie-xy", "stufe": "A", "grund": "x"})),
        ];
        let sitzungen = vec![
            ev(
                json!({"sitzung": "S1", "art": "start", "lektion": id(5).to_string(), "stufe": "A"}),
            ),
            s(
                "S1",
                "versuch",
                "s-a",
                json!({"ergebnis": "richtig", "text": "y"}),
            ),
        ];
        let b = g.beherrschung(&sitzungen, &fortschritt);
        assert_eq!(b[&id(0)], Beherrschung::Allein);
        assert_eq!(b[&id(1)], Beherrschung::MitHilfe);
        assert_eq!(b[&id(3)], Beherrschung::MitHilfe);
        assert_eq!(b[&id(4)], Beherrschung::Allein);
        assert_eq!(b.len(), 5);
    }
}
