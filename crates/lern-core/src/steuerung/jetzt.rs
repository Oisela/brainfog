//! The one button of a subject: what is next, worked out from the logs, with one reason. The
//! order is fixed here and nowhere else; every other way through the subject stays free.

use chrono::{DateTime, FixedOffset, NaiveDate};
use serde::Serialize;

use super::{Bild, SteuerLage, SteuerZiel, Uebung, Umfang};
use crate::altpruefung::{self, Art};
use crate::blatt::{self, BlattFrist};
use crate::error::{Error, Result};
use crate::fortschritt::Stufe;
use crate::gehirn::lernstand::Gelesen;
use crate::gehirn::Gehirn;
use crate::probepruefung::{self, Phase};
use crate::uebersicht::{self, FachZeile};
use crate::{Id, Vault};

/// From here on a mock exam is due: later there is no time left to act on what it finds.
const PROBE_VOR_TERMIN_TAGE: i64 = 28;

/// One step with the reason for it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "JetztSchritt.ts"))]
pub struct JetztSchritt {
    pub ziel: SteuerZiel,
    pub grund: String,
}

/// What the head of a subject and its task tab need.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "FachJetzt.ts"))]
pub struct FachJetzt {
    /// `None` when there is nothing to say, which is the case without any content.
    pub jetzt: Option<JetztSchritt>,
    /// The tasks that may come today, topics taking turns.
    pub gemischt: Vec<SteuerZiel>,
}

fn tage_text(tage: i64) -> String {
    match tage {
        0 => "heute".to_string(),
        1 => "morgen".to_string(),
        n => format!("in {n} Tagen"),
    }
}

fn blatt_grund(f: &BlattFrist, offen: u32) -> String {
    format!("Abgabe {}, {offen} offen.", tage_text(f.tage))
}

/// Tasks that may come today, one topic after the other, each in its order of practice. Mixing
/// is what makes tasks work: it asks which method fits before it asks for the method.
pub(super) fn mischen(uebungen: &[Uebung]) -> Vec<SteuerZiel> {
    let mut stapel: Vec<(Option<Id>, Vec<&Uebung>)> = Vec::new();
    for u in uebungen.iter().filter(|u| u.dran) {
        match stapel.iter_mut().find(|(t, _)| *t == u.thema) {
            Some((_, s)) => s.push(u),
            None => stapel.push((u.thema, vec![u])),
        }
    }
    let mut out = Vec::new();
    for runde in 0.. {
        let zug: Vec<&Uebung> = stapel
            .iter()
            .filter_map(|(_, s)| s.get(runde).copied())
            .collect();
        if zug.is_empty() {
            break;
        }
        out.extend(zug.into_iter().map(|u| SteuerZiel::Lektion {
            lektion: u.lektion,
            titel: u.titel.clone(),
            thema: u.thema,
            schritt: None,
            aufgabe: true,
        }));
    }
    out
}

fn lernpfad(f: &FachZeile) -> Option<JetztSchritt> {
    let t = f.themen.iter().find(|t| t.stufe != Some(Stufe::A))?;
    let grund = match t.stufe {
        Some(s) => format!("Steht auf Stufe {}.", s.as_str()),
        None if t.verteilung.gesamt() > t.verteilung.offen => "Teilweise bearbeitet.".to_string(),
        None => "Noch nicht begonnen.".to_string(),
    };
    Some(JetztSchritt {
        ziel: SteuerZiel::Thema {
            thema: t.id.parse().ok()?,
            titel: t.titel.clone(),
        },
        grund,
    })
}

/// A mock exam once the date is near, the exam kept back for it first. An exam whose mock exam was
/// handed in has done its work.
fn probe(vault: &Vault, f: &FachZeile, gelesen: &Gelesen) -> Result<Option<JetztSchritt>> {
    let Some(tage) = f
        .tage_bis
        .filter(|t| (0..=PROBE_VOR_TERMIN_TAGE).contains(t))
    else {
        return Ok(None);
    };
    let Some(dir) = uebersicht::fach_verzeichnis(vault, &f.id)? else {
        return Ok(None);
    };
    let abgegeben: Vec<Id> = probepruefung::probe_ids(&gelesen.sitzungen.events)
        .into_iter()
        .filter(|(probe, _, _)| {
            probepruefung::stand(&gelesen.sitzungen.events, *probe, None)
                .is_some_and(|s| s.phase == Phase::Abgegeben)
        })
        .map(|(_, pruefung, _)| pruefung)
        .collect();
    let (pruefungen, _) = altpruefung::lade_fach(&dir)?;
    let mut frei: Vec<_> = pruefungen
        .into_iter()
        .filter(|p| p.art != Art::Uebung && p.art != Art::Altfragen)
        .filter(|p| !abgegeben.contains(&p.id))
        .collect();
    // Kept back first, then the real ones, the youngest in front.
    frei.sort_by_key(|p| (!p.unberuehrt, !p.art.ist_echt(), std::cmp::Reverse(p.datum)));
    Ok(frei.first().map(|p| JetztSchritt {
        ziel: SteuerZiel::Probe {
            pruefung: p.id,
            titel: p.titel.clone(),
            fach: f.id.clone(),
        },
        grund: format!("Noch {tage} Tage bis zur Prüfung."),
    }))
}

impl Bild {
    fn jetzt_fuer(
        &self,
        vault: &Vault,
        fach: &str,
        heute: NaiveDate,
        gelesen: &Gelesen,
        lage: &SteuerLage,
    ) -> Result<Option<JetztSchritt>> {
        if let Some(s) = lage.schwaechen.iter().find(|s| s.aus_probe) {
            return Ok(Some(JetztSchritt {
                ziel: s.ziel.clone(),
                grund: s.gruende.first().cloned().unwrap_or_default(),
            }));
        }
        for b in blatt::blaetter(vault, fach, heute)? {
            if let Some(n) = blatt::nah(&b) {
                return Ok(Some(JetztSchritt {
                    ziel: SteuerZiel::Blatt {
                        blatt: b
                            .id
                            .parse()
                            .map_err(|e: ulid::DecodeError| Error::Rejected(e.to_string()))?,
                        titel: b.titel,
                        fach: fach.to_string(),
                        nr: None,
                    },
                    grund: blatt_grund(&n.frist, n.offen),
                }));
            }
        }
        let versucht = |u: &&Uebung| self.versuche.contains_key(&u.lektion);
        if let Some(u) = lage.uebungen.iter().filter(|u| u.dran).find(versucht) {
            return Ok(Some(JetztSchritt {
                ziel: SteuerZiel::Lektion {
                    lektion: u.lektion,
                    titel: u.titel.clone(),
                    thema: u.thema,
                    schritt: None,
                    aufgabe: true,
                },
                grund: u.warum.clone().unwrap_or_default(),
            }));
        }
        if let Some(e) = self.blatt_wieder(Umfang::Fach(fach)).into_iter().next() {
            return Ok(Some(JetztSchritt {
                ziel: e.ziel,
                grund: e.warum,
            }));
        }
        let faecher = uebersicht::faecher(vault, heute)?.faecher;
        let Some(f) = faecher.iter().find(|f| f.id == fach) else {
            return Ok(None);
        };
        if let Some(s) = lernpfad(f) {
            return Ok(Some(s));
        }
        probe(vault, f, gelesen)
    }
}

/// The button of a subject and the mixed start of its tasks.
pub fn jetzt(vault: &Vault, jetzt: DateTime<FixedOffset>, fach: &str) -> Result<FachJetzt> {
    let gelesen = Gelesen::laden(vault)?;
    let bild = Bild::aufbauen_mit(vault, jetzt, Gehirn::laden(vault)?, &gelesen)?;
    let lage = bild.lage(vault, Umfang::Fach(fach))?;
    Ok(FachJetzt {
        jetzt: bild.jetzt_fuer(vault, fach, jetzt.date_naive(), &gelesen, &lage)?,
        gemischt: mischen(&lage.uebungen),
    })
}
