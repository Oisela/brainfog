//! How old the things in the brain are, and how the brain looked on days gone by.
//!
//! Nothing here is stored: like the state itself all of it is a pure function of the files and
//! logs, so a sync or a changed constant acts on the next read. `docs/format/verlauf.md` states
//! the rules for readers outside the code.
//!
//! - **Since when** a node is in the brain: the day its proposal was confirmed, else the day in
//!   its ID, and never later than the first evidence (a lesson can teach a node long before the
//!   node gets a file). An import makes its IDs without a real time; such a node has its first
//!   evidence or nothing.
//! - **A line** is as old as its younger end. No file says when a line was drawn, and new lines
//!   come with new nodes: only a confirmed node adds any, the bridge never touches `knoten/`.
//! - **Seen** is the last day with evidence. A line counts as seen when both ends were used
//!   together, or when both have been in use since, because it lives as long as its weaker end.

use std::collections::BTreeMap;

use chrono::{DateTime, Days, FixedOffset, NaiveDate};
use serde::Serialize;

use super::lernstand::{
    kanten_staerke, kanten_tage, knoten_tage, rund, staerke, Eingaben, Gelesen, Koennen, Tag,
};
use super::wissen::KantenArt;
use super::Gehirn;
use crate::error::Result;
use crate::{Id, Vault};

/// So long something is new. A week: the brain's rhythm everywhere else as well.
pub const NEU_TAGE: i64 = 7;
/// After four weeks without being seen it fades. Well before the evidence itself has lost half
/// its weight (45 days), so there is still something to bring back.
pub const VERBLASST_TAGE: i64 = 28;
/// Up to this much history the look back goes in days, beyond that in weeks: a young brain has
/// no weeks to show yet.
pub const TAGE_BIS: i64 = 14;
/// A year of weeks. More would not fit a slider, and what lies further back has faded anyway.
pub const MAX_STICHTAGE: usize = 52;
/// IDs say something about their time only from here on: 2020-01-01. An import uses 0.
const FRUEHESTE_ID_MS: u64 = 1_577_836_800_000;

/// How recent something is, which the cloud shows as a look: new shines, older things are calm,
/// what has not been seen for long fades.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "Frische.ts"))]
pub enum Frische {
    Neu,
    #[default]
    Ruhig,
    Verblasst,
}

/// Recency as of `heute`. What came in lately is new even if nothing has happened to it since,
/// and without any date nothing can be said, so it stays calm.
pub fn frische(seit: Option<NaiveDate>, zuletzt: Option<NaiveDate>, heute: NaiveDate) -> Frische {
    let tage = |d: NaiveDate| (heute - d).num_days();
    if seit.is_some_and(|s| tage(s) < NEU_TAGE) {
        return Frische::Neu;
    }
    match seit.into_iter().chain(zuletzt).max() {
        Some(d) if tage(d) >= VERBLASST_TAGE => Frische::Verblasst,
        _ => Frische::Ruhig,
    }
}

/// The time in an ID, in the offset of `jetzt`. `None` for a made-up time.
pub(crate) fn zeit_der_id(id: Id, jetzt: DateTime<FixedOffset>) -> Option<DateTime<FixedOffset>> {
    if id.ms() < FRUEHESTE_ID_MS {
        return None;
    }
    let t = DateTime::from_timestamp_millis(i64::try_from(id.ms()).ok()?)?;
    Some(t.with_timezone(&jetzt.timezone())).filter(|t| *t <= jetzt)
}

fn tag_der_id(id: Id, jetzt: DateTime<FixedOffset>) -> Option<NaiveDate> {
    zeit_der_id(id, jetzt).map(|t| t.date_naive())
}

/// The day a node came into the brain, see the top of this file.
pub(crate) fn seit_knoten(
    id: Id,
    tage: &BTreeMap<NaiveDate, Tag>,
    bestaetigt: &BTreeMap<Id, NaiveDate>,
    jetzt: DateTime<FixedOffset>,
) -> Option<NaiveDate> {
    let datei = bestaetigt.get(&id).copied().or(tag_der_id(id, jetzt));
    let beleg = tage.range(..=jetzt.date_naive()).next().map(|(d, _)| *d);
    datei.into_iter().chain(beleg).min()
}

/// A line is as old as its younger end. With one end of unknown age the other one decides.
pub(crate) fn seit_kante(a: Option<NaiveDate>, b: Option<NaiveDate>) -> Option<NaiveDate> {
    a.into_iter().chain(b).max()
}

/// The last day of a line: used together, or both ends in use since.
pub(crate) fn zuletzt_kante(
    gemeinsam: Option<NaiveDate>,
    a: Option<NaiveDate>,
    b: Option<NaiveDate>,
) -> Option<NaiveDate> {
    gemeinsam.into_iter().chain(a.min(b)).max()
}

fn letzter(tage: Option<&BTreeMap<NaiveDate, Tag>>, bis: NaiveDate) -> Option<NaiveDate> {
    tage?.range(..=bis).next_back().map(|(d, _)| *d)
}

/// A node over the days of the look back, from day `ab` on. Before that it was not there yet.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VerlaufKnoten.ts"))]
pub struct VerlaufKnoten {
    pub id: Id,
    pub ab: u32,
    pub koennen: Vec<Koennen>,
    pub frische: Vec<Frische>,
}

/// A line over the days of the look back, from day `ab` on.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "VerlaufKante.ts"))]
pub struct VerlaufKante {
    pub von: Id,
    pub nach: Id,
    pub art: KantenArt,
    pub ab: u32,
    pub staerke: Vec<f64>,
    pub frische: Vec<Frische>,
}

/// The brain on the days gone by: all it takes to run the cloud backwards without another read.
/// The last day is today and says exactly what [`super::lernstand`] says.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "GehirnVerlauf.ts"))]
pub struct GehirnVerlauf {
    /// Oldest first, ending today.
    #[cfg_attr(feature = "ts", ts(type = "Array<string>"))]
    pub stichtage: Vec<NaiveDate>,
    pub knoten: Vec<VerlaufKnoten>,
    pub kanten: Vec<VerlaufKante>,
}

/// The days to look at: back to the first day that had anything, in steps of one day or a week.
fn stichtage(frueheste: Option<NaiveDate>, heute: NaiveDate) -> Vec<NaiveDate> {
    let spanne = frueheste.map_or(0, |d| (heute - d).num_days().max(0));
    let schritt: i64 = if spanne <= TAGE_BIS { 1 } else { 7 };
    let n = usize::try_from(spanne / schritt).unwrap_or(0) + 1;
    (0..n.min(MAX_STICHTAGE))
        .rev()
        .filter_map(|i| heute.checked_sub_days(Days::new(i as u64 * schritt as u64)))
        .collect()
}

/// The first of the days on which something that came on `seit` is there. Something without a
/// date has always been there.
fn erster(tage: &[NaiveDate], seit: Option<NaiveDate>) -> usize {
    seit.map_or(0, |s| tage.partition_point(|d| *d < s))
}

fn zahl(i: usize) -> u32 {
    u32::try_from(i).unwrap_or(u32::MAX)
}

impl Gehirn {
    /// Pure, like [`Gehirn::lernstand_aus`]: the same input gives the same result.
    pub fn verlauf_aus(&self, e: &Eingaben, jetzt: DateTime<FixedOffset>) -> GehirnVerlauf {
        let vorfaelle = self.vorfaelle(e);
        let tage_je_knoten = knoten_tage(&vorfaelle);
        let leer = BTreeMap::new();
        let tage_von = |id: &Id| tage_je_knoten.get(id).unwrap_or(&leer);
        let seit: BTreeMap<Id, Option<NaiveDate>> = self
            .knoten
            .values()
            .filter(|k| k.ist_wissen())
            .map(|k| {
                (
                    k.id,
                    seit_knoten(k.id, tage_von(&k.id), e.bestaetigt, jetzt),
                )
            })
            .collect();

        let heute = jetzt.date_naive();
        let tage = stichtage(seit.values().flatten().min().copied(), heute);
        // Lines ask for the strength of their ends again and again.
        let staerken: BTreeMap<Id, Vec<f64>> = seit
            .keys()
            .map(|id| {
                let s = tage.iter().map(|t| staerke(tage_von(id), *t));
                (*id, s.collect())
            })
            .collect();

        let knoten = seit
            .iter()
            .map(|(id, seit)| {
                let ab = erster(&tage, *seit);
                let spaeter = tage.iter().enumerate().skip(ab);
                VerlaufKnoten {
                    id: *id,
                    ab: zahl(ab),
                    koennen: staerken[id][ab..]
                        .iter()
                        .map(|s| Koennen::aus_staerke(*s))
                        .collect(),
                    frische: spaeter
                        .map(|(_, t)| frische(*seit, letzter(tage_je_knoten.get(id), *t), *t))
                        .collect(),
                }
            })
            .collect();

        let wissen = self.wissen();
        let kanten = wissen
            .kanten
            .iter()
            .zip(kanten_tage(&wissen.kanten, &vorfaelle))
            .filter_map(|((von, nach, art), gemeinsam)| {
                let (sa, sb) = (staerken.get(von)?, staerken.get(nach)?);
                let beginn = seit_kante(seit[von], seit[nach]);
                let ab = erster(&tage, beginn);
                let s = (ab..tage.len())
                    .map(|i| kanten_staerke(rund(sa[i]), rund(sb[i]), &gemeinsam, tage[i]));
                let f = tage[ab..].iter().map(|t| {
                    let gesehen = zuletzt_kante(
                        letzter(Some(&gemeinsam), *t),
                        letzter(tage_je_knoten.get(von), *t),
                        letzter(tage_je_knoten.get(nach), *t),
                    );
                    frische(beginn, gesehen, *t)
                });
                Some(VerlaufKante {
                    von: *von,
                    nach: *nach,
                    art: *art,
                    ab: zahl(ab),
                    staerke: s.collect(),
                    frische: f.collect(),
                })
            })
            .collect();

        GehirnVerlauf {
            stichtage: tage,
            knoten,
            kanten,
        }
    }
}

/// The look back over the vault as of `jetzt`. Only reads.
pub fn verlauf(vault: &Vault, jetzt: DateTime<FixedOffset>) -> Result<GehirnVerlauf> {
    let g = Gehirn::laden(vault)?;
    Ok(g.verlauf_aus(&Gelesen::laden(vault)?.eingaben(), jetzt))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frontmatter;
    use crate::log::Event;
    use crate::objekte::Objekt;
    use serde_json::json;
    use std::path::PathBuf;

    const L1: &str = "01M61H2D000000000000000A01";
    /// Well before any real ID, as an import makes them.
    const IMPORT: &str = "00000000000000000000000K01";

    fn id(n: u8) -> String {
        format!("01M61H2D000000000000000K0{n}")
    }

    fn kid(n: u8) -> Id {
        id(n).parse().unwrap()
    }

    fn objekt(pfad: &str, text: String) -> Objekt {
        Objekt {
            path: PathBuf::from(pfad),
            doc: frontmatter::parse(&text).unwrap(),
        }
    }

    fn knoten(kennung: &str, zusatz: &str) -> Objekt {
        objekt(
            &format!("{kennung}.md"),
            format!("---\nid: {kennung}\ntyp: knoten\nschema: 1\ntitel: K\n{zusatz}\n---\n"),
        )
    }

    /// Node 1 and 2 are taught by one step each, node 2 follows from node 1.
    fn gehirn() -> Gehirn {
        let (k1, k2) = (id(1), id(2));
        Gehirn::aus_objekten(
            &[
                knoten(&k1, "aussage: A"),
                knoten(&k2, &format!("aussage: B\nfolgt_aus: [[{k1}]]")),
            ],
            &[objekt(
                "l.md",
                format!(
                    "---\nid: {L1}\ntyp: lektion\nschema: 1\ntitel: L\nknoten: [{k1}, {k2}]\n---\n\
                     ## Eins {{#s-eins verdeckt_ab=A lehrt={k1}}}\nText\n\n\
                     ## Zwei {{#s-zwei verdeckt_ab=A lehrt={k2}}}\nText\n"
                ),
            )],
        )
    }

    fn zeit(tag: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(&format!("{tag}T12:00:00+01:00")).unwrap()
    }

    fn datum(tag: &str) -> NaiveDate {
        tag.parse().unwrap()
    }

    fn ereignis(sitzung: &str, tag: &str, art: &str, schritt: Option<&str>) -> Event {
        let mut e = json!({
            "art": art, "sitzung": sitzung, "lektion": L1, "t": zeit(tag).to_rfc3339(),
            "stufe": "A", "ergebnis": "richtig", "text": "x",
        });
        if let Some(s) = schritt {
            e["schritt"] = s.into();
        }
        e.as_object().unwrap().clone()
    }

    /// One session that answers a step right.
    fn lernen(sitzung: &str, tag: &str, schritte: &[&str]) -> Vec<Event> {
        let mut out = vec![ereignis(sitzung, tag, "start", None)];
        for s in schritte {
            out.push(ereignis(sitzung, tag, "schritt", Some(s)));
            out.push(ereignis(sitzung, tag, "versuch", Some(s)));
        }
        out
    }

    fn eingaben<'a>(
        sitzungen: &'a [Event],
        bestaetigt: &'a BTreeMap<Id, NaiveDate>,
        karten: &'a BTreeMap<Id, super::super::lernstand::KarteKurz>,
    ) -> Eingaben<'a> {
        Eingaben {
            reviews: &[],
            sitzungen,
            fortschritt: &[],
            pruefungen: &[],
            karten,
            bestaetigt,
        }
    }

    #[test]
    fn something_is_new_then_calm_then_faded() {
        let heute = datum("2026-10-30");
        let vor = |n| Some(heute - chrono::Days::new(n));
        assert_eq!(frische(vor(0), None, heute), Frische::Neu);
        assert_eq!(frische(vor(6), None, heute), Frische::Neu);
        assert_eq!(frische(vor(7), None, heute), Frische::Ruhig);
        assert_eq!(frische(vor(27), None, heute), Frische::Ruhig);
        assert_eq!(frische(vor(28), None, heute), Frische::Verblasst);
        // Seeing it again brings it back, but it does not make it new.
        assert_eq!(frische(vor(60), vor(3), heute), Frische::Ruhig);
        assert_eq!(frische(vor(60), vor(30), heute), Frische::Verblasst);
        assert_eq!(frische(None, None, heute), Frische::Ruhig);
        assert_eq!(frische(None, vor(40), heute), Frische::Verblasst);
    }

    #[test]
    fn a_node_counts_from_its_confirmation_or_id_but_never_after_its_evidence() {
        let jetzt = zeit("2026-11-20");
        let k = kid(1);
        let aus_id = tag_der_id(k, jetzt).unwrap();
        let nichts = BTreeMap::new();
        assert_eq!(
            seit_knoten(k, &nichts, &nichts_bestaetigt(), jetzt),
            Some(aus_id)
        );

        // Confirmed three weeks after it was proposed: only then it came into the brain.
        let spaet = datum("2026-11-10");
        let bestaetigt = BTreeMap::from([(k, spaet)]);
        assert_eq!(seit_knoten(k, &nichts, &bestaetigt, jetzt), Some(spaet));

        // A lesson taught it before: then it was known before the file came.
        let mut tage = BTreeMap::new();
        tage.entry(datum("2026-11-01")).or_insert_with(Tag::default);
        assert_eq!(
            seit_knoten(k, &tage, &bestaetigt, jetzt),
            Some(datum("2026-11-01"))
        );
        // A day after `jetzt` is not there yet.
        tage.clear();
        tage.entry(datum("2026-11-25")).or_insert_with(Tag::default);
        assert_eq!(seit_knoten(k, &tage, &bestaetigt, jetzt), Some(spaet));
    }

    fn nichts_bestaetigt() -> BTreeMap<Id, NaiveDate> {
        BTreeMap::new()
    }

    #[test]
    fn an_import_has_no_day_in_its_id() {
        let jetzt = zeit("2026-11-20");
        let import: Id = IMPORT.parse().unwrap();
        assert_eq!(tag_der_id(import, jetzt), None);
        assert_eq!(
            seit_knoten(import, &BTreeMap::new(), &nichts_bestaetigt(), jetzt),
            None
        );
        // An ID from the future comes from a wrong clock.
        assert_eq!(tag_der_id(kid(1), zeit("2020-02-01")), None);
    }

    #[test]
    fn a_line_is_as_young_as_its_younger_end_and_seen_with_its_weaker_end() {
        let (a, b) = (datum("2026-10-01"), datum("2026-10-20"));
        assert_eq!(seit_kante(Some(a), Some(b)), Some(b));
        assert_eq!(seit_kante(None, Some(b)), Some(b));
        assert_eq!(zuletzt_kante(None, Some(a), Some(b)), Some(a));
        assert_eq!(zuletzt_kante(Some(b), Some(a), None), Some(b));
        assert_eq!(zuletzt_kante(None, Some(a), None), None);
    }

    #[test]
    fn the_state_carries_age_and_recency() {
        let g = gehirn();
        let sitzungen = lernen("S1", "2026-10-29", &["s-eins", "s-zwei"]);
        let (b, k) = (BTreeMap::new(), BTreeMap::new());
        let stand = g.lernstand_aus(&eingaben(&sitzungen, &b, &k), zeit("2026-12-20"));
        let knoten = stand.knoten(kid(1)).unwrap();
        assert_eq!(knoten.frische, Frische::Verblasst);
        assert!(knoten.seit.is_some());
        let kante = &stand.kanten[0];
        assert_eq!(kante.zuletzt, Some(datum("2026-10-29")));
        assert_eq!(kante.frische, Frische::Verblasst);

        let stand = g.lernstand_aus(&eingaben(&sitzungen, &b, &k), kante_tag());
        assert_eq!(stand.kanten[0].frische, Frische::Ruhig);
    }

    fn kante_tag() -> DateTime<FixedOffset> {
        zeit("2026-11-20")
    }

    #[test]
    fn the_days_go_in_days_while_young_and_in_weeks_after_that() {
        let heute = datum("2026-11-30");
        assert_eq!(stichtage(None, heute), vec![heute]);
        assert_eq!(stichtage(Some(heute), heute), vec![heute]);
        assert_eq!(
            stichtage(Some(datum("2026-11-28")), heute),
            vec![datum("2026-11-28"), datum("2026-11-29"), heute]
        );
        assert_eq!(
            stichtage(Some(datum("2026-11-10")), heute),
            vec![datum("2026-11-16"), datum("2026-11-23"), heute]
        );
        // Something from the far past does not make the slider endless.
        let lang = stichtage(Some(datum("2020-01-01")), heute);
        assert_eq!(lang.len(), MAX_STICHTAGE);
        assert_eq!(*lang.last().unwrap(), heute);
        // A clock that runs back must not panic.
        assert_eq!(stichtage(Some(datum("2027-01-01")), heute), vec![heute]);
    }

    #[test]
    fn the_last_day_is_the_state_of_today() {
        let g = gehirn();
        let mut sitzungen = lernen("S1", "2026-11-02", &["s-eins", "s-zwei"]);
        sitzungen.extend(lernen("S2", "2026-11-12", &["s-eins"]));
        sitzungen.extend(lernen("S3", "2026-11-20", &["s-eins", "s-zwei"]));
        let (b, k) = (BTreeMap::new(), BTreeMap::new());
        let e = eingaben(&sitzungen, &b, &k);
        let jetzt = zeit("2026-11-30");
        let v = g.verlauf_aus(&e, jetzt);
        let stand = g.lernstand_aus(&e, jetzt);

        assert_eq!(v.stichtage.last(), Some(&jetzt.date_naive()));
        assert_eq!(v.knoten.len(), 2);
        for k in &v.knoten {
            let s = stand.knoten(k.id).unwrap();
            assert_eq!(*k.koennen.last().unwrap(), s.koennen);
            assert_eq!(*k.frische.last().unwrap(), s.frische);
            assert_eq!(
                k.koennen.len(),
                v.stichtage.len() - k.ab as usize,
                "one value per day from `ab` on"
            );
        }
        let (kante, s) = (&v.kanten[0], &stand.kanten[0]);
        assert_eq!(*kante.staerke.last().unwrap(), s.staerke);
        assert_eq!(*kante.frische.last().unwrap(), s.frische);
        assert_eq!(kante.staerke.len(), kante.frische.len());
    }

    #[test]
    fn the_past_knows_nothing_of_later_days() {
        let g = gehirn();
        let spaet = datum("2026-11-05");
        let bestaetigt = BTreeMap::from([(kid(2), spaet)]);
        let sitzungen = lernen("S1", "2026-11-06", &["s-eins"]);
        let k = BTreeMap::new();
        let v = g.verlauf_aus(&eingaben(&sitzungen, &bestaetigt, &k), zeit("2026-11-07"));
        let n2 = v.knoten.iter().find(|k| k.id == kid(2)).unwrap();
        let tag = v.stichtage[n2.ab as usize];
        assert_eq!(tag, spaet, "a node appears on the day it came");
        assert!(n2.frische.iter().all(|f| *f == Frische::Neu));
        // Its line comes with the younger end.
        assert_eq!(v.kanten[0].ab, n2.ab);

        // Before the session node 1 had no evidence; after it, it has.
        let n1 = v.knoten.iter().find(|k| k.id == kid(1)).unwrap();
        let davor = n1.koennen.first().unwrap();
        let danach = n1.koennen.last().unwrap();
        assert_eq!(*davor, Koennen::Kaum);
        assert!(danach > davor);
    }

    #[test]
    fn exercises_stay_out_and_nothing_is_written() {
        let d = tempfile::tempdir().unwrap();
        let v = Vault::init(d.path()).unwrap();
        v.set_device("test").unwrap();
        let (k1, k2) = (id(1), id(2));
        let pfad = v.path("knoten");
        std::fs::create_dir_all(&pfad).unwrap();
        std::fs::write(
            pfad.join(format!("{k1}-a.md")),
            format!("---\nid: {k1}\ntyp: knoten\nschema: 1\ntitel: A\n---\n"),
        )
        .unwrap();
        std::fs::write(
            pfad.join(format!("{k2}-b.md")),
            format!("---\nid: {k2}\ntyp: knoten\nschema: 1\ntitel: B\nart: aufgabe\n---\n"),
        )
        .unwrap();
        let vorher: Vec<_> = walkdir_namen(d.path());
        let stand = verlauf(&v, zeit("2026-11-20")).unwrap();
        assert_eq!(stand.knoten.len(), 1);
        assert_eq!(stand.knoten[0].id.to_string(), k1);
        assert_eq!(walkdir_namen(d.path()), vorher);
    }

    fn walkdir_namen(wurzel: &std::path::Path) -> Vec<(PathBuf, u64)> {
        let mut offen = vec![wurzel.to_path_buf()];
        let mut out = Vec::new();
        while let Some(o) = offen.pop() {
            for e in std::fs::read_dir(o).unwrap().flatten() {
                let m = e.metadata().unwrap();
                if m.is_dir() {
                    offen.push(e.path());
                } else {
                    out.push((e.path(), m.len()));
                }
            }
        }
        out.sort();
        out
    }
}
