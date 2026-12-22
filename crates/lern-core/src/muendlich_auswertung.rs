//! Deterministic topic evaluation and prioritized question ordering from oral-exam protocols
//! (`pruefung_muendlich`). Pure computation without I/O so callers can reuse it in CLI, UI,
//! and examiner prompts alike.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::pruefung_muendlich::{MuendlichProtokoll, MuendlichStand};

/// Aggregated mastery state of a topic across oral-exam protocols.
/// Variant order matches review priority: `Unsicher` < `Offen` < `Sitzt`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ThemenStand {
    Unsicher,
    Offen,
    Sitzt,
}

/// Deterministic summary of one topic derived from oral-exam history.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ThemenAuswertung {
    pub thema: String,
    pub stand: ThemenStand,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trefferquote: Option<f64>,
    pub versuche: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letzte_abfrage: Option<DateTime<Utc>>,
}

struct Akkumulator {
    thema: String,
    punkte: f64,
    versuche: u32,
    letzter_stand: Option<MuendlichStand>,
    letzte_abfrage: Option<DateTime<Utc>>,
}

fn normalisiere_thema(thema: &str) -> String {
    thema
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}

fn bereinige_anzeige(thema: &str) -> String {
    thema.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn punkte_fuer_stand(stand: MuendlichStand) -> f64 {
    match stand {
        MuendlichStand::Sitzt => 1.0,
        MuendlichStand::Wacklig => 0.5,
        MuendlichStand::Nicht => 0.0,
    }
}

fn protokoll_zeitpunkt(p: &MuendlichProtokoll) -> Option<DateTime<Utc>> {
    // Prefer completion time; fall back to start time for incomplete protocols.
    for raw in [p.abgeschlossen_am.as_deref(), p.gestartet_am.as_deref()]
        .into_iter()
        .flatten()
    {
        if let Ok(dt) = DateTime::parse_from_rfc3339(raw.trim()) {
            return Some(dt.with_timezone(&Utc));
        }
    }
    None
}

fn vergleiche_prioritaet(a: &ThemenAuswertung, b: &ThemenAuswertung) -> Ordering {
    let nach_stand = a.stand.cmp(&b.stand);
    if nach_stand != Ordering::Equal {
        return nach_stand;
    }

    let nach_metrik = match a.stand {
        ThemenStand::Unsicher => a
            .trefferquote
            .unwrap_or(0.0)
            .total_cmp(&b.trefferquote.unwrap_or(0.0))
            .then_with(|| a.letzte_abfrage.cmp(&b.letzte_abfrage)),
        ThemenStand::Offen => Ordering::Equal,
        ThemenStand::Sitzt => a.letzte_abfrage.cmp(&b.letzte_abfrage).then_with(|| {
            a.trefferquote
                .unwrap_or(1.0)
                .total_cmp(&b.trefferquote.unwrap_or(1.0))
        }),
    };

    nach_metrik
        .then_with(|| normalisiere_thema(&a.thema).cmp(&normalisiere_thema(&b.thema)))
        .then_with(|| a.thema.cmp(&b.thema))
}

/// Evaluates all known and previously examined topics from oral-exam protocols.
///
/// Protocols may be passed in any order; chronological order is reconstructed from RFC 3339
/// timestamps (with protocol ULID as deterministic tie-breaker). Returned items are sorted by
/// oral-exam review priority.
pub fn themen_auswerten(
    protokolle: &[MuendlichProtokoll],
    bekannte_themen: &[String],
) -> Vec<ThemenAuswertung> {
    let mut eintraege: BTreeMap<String, Akkumulator> = BTreeMap::new();

    for thema in bekannte_themen {
        let key = normalisiere_thema(thema);
        if key.is_empty() {
            continue;
        }
        eintraege.entry(key).or_insert_with(|| Akkumulator {
            thema: bereinige_anzeige(thema),
            punkte: 0.0,
            versuche: 0,
            letzter_stand: None,
            letzte_abfrage: None,
        });
    }

    let mut geordnet: Vec<(Option<DateTime<Utc>>, &MuendlichProtokoll)> = protokolle
        .iter()
        .map(|p| (protokoll_zeitpunkt(p), p))
        .collect();
    // Sort chronologically before folding so unsorted input produces identical state and names.
    geordnet.sort_by(|(ta, pa), (tb, pb)| ta.cmp(tb).then_with(|| pa.id.cmp(&pb.id)));

    for (zeitpunkt, p) in geordnet {
        for thema in &p.themen {
            let key = normalisiere_thema(thema);
            if key.is_empty() {
                continue;
            }
            eintraege.entry(key).or_insert_with(|| Akkumulator {
                thema: bereinige_anzeige(thema),
                punkte: 0.0,
                versuche: 0,
                letzter_stand: None,
                letzte_abfrage: None,
            });
        }

        for b in &p.bewertungen {
            let key = normalisiere_thema(&b.thema);
            if key.is_empty() {
                continue;
            }
            let akk = eintraege.entry(key).or_insert_with(|| Akkumulator {
                thema: bereinige_anzeige(&b.thema),
                punkte: 0.0,
                versuche: 0,
                letzter_stand: None,
                letzte_abfrage: None,
            });
            akk.versuche = akk.versuche.saturating_add(1);
            akk.punkte += punkte_fuer_stand(b.stand);
            akk.letzter_stand = Some(b.stand);
            if let Some(t) = zeitpunkt {
                akk.letzte_abfrage = Some(t);
            }
        }
    }

    let mut auswertung: Vec<ThemenAuswertung> = eintraege
        .into_values()
        .map(|akk| {
            let (stand, trefferquote) = if akk.versuche == 0 {
                (ThemenStand::Offen, None)
            } else {
                let stand = match akk.letzter_stand {
                    Some(MuendlichStand::Sitzt) => ThemenStand::Sitzt,
                    _ => ThemenStand::Unsicher,
                };
                let quote = (akk.punkte / f64::from(akk.versuche)).clamp(0.0, 1.0);
                (stand, Some(quote))
            };
            ThemenAuswertung {
                thema: akk.thema,
                stand,
                trefferquote,
                versuche: akk.versuche,
                letzte_abfrage: akk.letzte_abfrage,
            }
        })
        .collect();

    auswertung.sort_by(vergleiche_prioritaet);
    auswertung
}

/// Suggests up to `anzahl` topics for the next oral-exam round in deterministic priority order:
/// 1. `Unsicher` (lowest hit rate, then oldest attempt first),
/// 2. `Offen` (never examined yet),
/// 3. `Sitzt` (oldest attempt first).
///
/// Ties are broken deterministically by normalized topic name.
pub fn abfrage_reihenfolge(
    protokolle: &[MuendlichProtokoll],
    bekannte_themen: &[String],
    anzahl: usize,
) -> Vec<ThemenAuswertung> {
    if anzahl == 0 {
        return Vec::new();
    }
    let mut liste = themen_auswerten(protokolle, bekannte_themen);
    liste.truncate(anzahl);
    liste
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pruefung_muendlich::ThemaBewertung;
    use crate::Id;

    fn utc(ts: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(ts)
            .unwrap()
            .with_timezone(&Utc)
    }

    fn protokoll(
        id_ms: u64,
        abgeschlossen_am: Option<&str>,
        bewertungen: Vec<(&str, MuendlichStand)>,
    ) -> MuendlichProtokoll {
        MuendlichProtokoll {
            id: Id::from_parts(id_ms, 1),
            fach: "e4".into(),
            gestartet_am: None,
            abgeschlossen_am: abgeschlossen_am.map(str::to_string),
            themen: Vec::new(),
            dauer_min: None,
            stil: None,
            eingabe: None,
            fragen: Vec::new(),
            haenger: Vec::new(),
            dauer_s: None,
            bewertungen: bewertungen
                .into_iter()
                .map(|(thema, stand)| ThemaBewertung {
                    thema: thema.into(),
                    stand,
                    grund: String::new(),
                    muster_antwort: None,
                })
                .collect(),
            fazit: None,
        }
    }

    #[test]
    fn empty_inputs_return_empty_without_panic_or_nan() {
        assert!(themen_auswerten(&[], &[]).is_empty());
        assert!(abfrage_reihenfolge(&[], &[], 5).is_empty());
        assert!(abfrage_reihenfolge(&[], &[], 0).is_empty());
    }

    #[test]
    fn known_topics_without_protocols_are_offen_with_none_quote() {
        let bekannt = vec!["Wellenpaket".into(), "  ".into(), "Atombau".into()];
        let res = themen_auswerten(&[], &bekannt);
        assert_eq!(res.len(), 2);
        assert_eq!(res[0].thema, "Atombau");
        assert_eq!(res[0].stand, ThemenStand::Offen);
        assert_eq!(res[0].trefferquote, None);
        assert_eq!(res[0].versuche, 0);
        assert_eq!(res[0].letzte_abfrage, None);
        assert_eq!(res[1].thema, "Wellenpaket");
        assert_eq!(res[1].stand, ThemenStand::Offen);
    }

    #[test]
    fn evaluates_all_three_states_hit_rate_and_last_timestamp() {
        let p1 = protokoll(
            1_000,
            Some("2026-12-10T10:00:00+01:00"),
            vec![
                ("Wellenpaket", MuendlichStand::Sitzt),
                ("Tunneleffekt", MuendlichStand::Wacklig),
                ("Harmonischer Oszillator", MuendlichStand::Nicht),
            ],
        );
        let bekannt = vec!["Drehimpuls".into(), "Wellenpaket".into()];

        let res = themen_auswerten(&[p1], &bekannt);
        assert_eq!(res.len(), 4);

        // Priority: Unsicher (0.0 before 0.5) -> Offen -> Sitzt
        assert_eq!(res[0].thema, "Harmonischer Oszillator");
        assert_eq!(res[0].stand, ThemenStand::Unsicher);
        assert_eq!(res[0].trefferquote, Some(0.0));
        assert_eq!(res[0].versuche, 1);
        assert_eq!(res[0].letzte_abfrage, Some(utc("2026-12-10T09:00:00Z")));

        assert_eq!(res[1].thema, "Tunneleffekt");
        assert_eq!(res[1].stand, ThemenStand::Unsicher);
        assert_eq!(res[1].trefferquote, Some(0.5));
        assert_eq!(res[1].versuche, 1);

        assert_eq!(res[2].thema, "Drehimpuls");
        assert_eq!(res[2].stand, ThemenStand::Offen);
        assert_eq!(res[2].trefferquote, None);
        assert_eq!(res[2].versuche, 0);
        assert_eq!(res[2].letzte_abfrage, None);

        assert_eq!(res[3].thema, "Wellenpaket");
        assert_eq!(res[3].stand, ThemenStand::Sitzt);
        assert_eq!(res[3].trefferquote, Some(1.0));
        assert_eq!(res[3].versuche, 1);
    }

    #[test]
    fn mixed_history_respects_chronological_order_on_unsorted_protocols() {
        // Deliberately unsorted: newer protocol comes first, and uses a different timezone offset.
        let p_neu = protokoll(
            2_000,
            Some("2026-12-15T12:00:00+02:00"), // 10:00Z
            vec![
                ("Wellenpaket", MuendlichStand::Sitzt),
                ("Tunneleffekt", MuendlichStand::Wacklig),
            ],
        );
        let p_alt = protokoll(
            1_000,
            Some("2026-12-10T09:00:00Z"),
            vec![
                ("Wellenpaket", MuendlichStand::Nicht),
                ("Tunneleffekt", MuendlichStand::Sitzt),
            ],
        );

        let res_unsortiert = themen_auswerten(&[p_neu.clone(), p_alt.clone()], &[]);
        let res_sortiert = themen_auswerten(&[p_alt, p_neu], &[]);
        assert_eq!(res_unsortiert, res_sortiert);

        // Tunneleffekt regressed from Sitzt to Wacklig -> Unsicher, quote (1.0 + 0.5) / 2 = 0.75
        assert_eq!(res_unsortiert[0].thema, "Tunneleffekt");
        assert_eq!(res_unsortiert[0].stand, ThemenStand::Unsicher);
        assert_eq!(res_unsortiert[0].trefferquote, Some(0.75));
        assert_eq!(res_unsortiert[0].versuche, 2);
        assert_eq!(
            res_unsortiert[0].letzte_abfrage,
            Some(utc("2026-12-15T10:00:00Z"))
        );

        // Wellenpaket improved from Nicht to Sitzt -> Sitzt, quote (0.0 + 1.0) / 2 = 0.5
        assert_eq!(res_unsortiert[1].thema, "Wellenpaket");
        assert_eq!(res_unsortiert[1].stand, ThemenStand::Sitzt);
        assert_eq!(res_unsortiert[1].trefferquote, Some(0.5));
        assert_eq!(res_unsortiert[1].versuche, 2);
        assert_eq!(
            res_unsortiert[1].letzte_abfrage,
            Some(utc("2026-12-15T10:00:00Z"))
        );
    }

    #[test]
    fn priority_orders_unsicher_by_quote_then_age_and_sitzt_by_age() {
        let p_alt = protokoll(
            1_000,
            Some("2026-12-01T10:00:00Z"),
            vec![
                ("Unsicher Alt", MuendlichStand::Wacklig),
                ("Sitzt Alt", MuendlichStand::Sitzt),
            ],
        );
        let p_neu = protokoll(
            2_000,
            Some("2026-12-12T10:00:00Z"),
            vec![
                ("Unsicher Neu", MuendlichStand::Wacklig),
                ("Unsicher Schlecht", MuendlichStand::Nicht),
                ("Sitzt Neu", MuendlichStand::Sitzt),
            ],
        );
        let bekannt = vec!["Offen B".into(), "Offen A".into()];

        let namen: Vec<String> = abfrage_reihenfolge(&[p_neu, p_alt], &bekannt, 10)
            .into_iter()
            .map(|e| e.thema)
            .collect();

        assert_eq!(
            namen,
            vec![
                "Unsicher Schlecht", // Unsicher, quote 0.0
                "Unsicher Alt",      // Unsicher, quote 0.5, older
                "Unsicher Neu",      // Unsicher, quote 0.5, newer
                "Offen A",           // Offen, alphabetical tie-break
                "Offen B",           // Offen
                "Sitzt Alt",         // Sitzt, older
                "Sitzt Neu",         // Sitzt, newer
            ]
        );
    }

    #[test]
    fn tie_breaking_is_deterministic_and_normalizes_whitespace_and_case() {
        let p = protokoll(
            1_000,
            Some("2026-12-10T10:00:00Z"),
            vec![
                ("zeta", MuendlichStand::Wacklig),
                ("Alpha", MuendlichStand::Wacklig),
                ("  alpha  ", MuendlichStand::Wacklig),
                ("beta", MuendlichStand::Wacklig),
            ],
        );

        let res = themen_auswerten(&[p], &["Alpha".into()]);
        assert_eq!(res.len(), 3);
        let namen: Vec<&str> = res.iter().map(|e| e.thema.as_str()).collect();
        assert_eq!(namen, vec!["Alpha", "beta", "zeta"]);
        assert_eq!(res[0].versuche, 2);
        assert_eq!(res[0].trefferquote, Some(0.5));
    }

    #[test]
    fn abfrage_reihenfolge_handles_zero_and_oversized_counts() {
        let bekannt = vec!["Thema B".into(), "Thema A".into()];
        assert!(abfrage_reihenfolge(&[], &bekannt, 0).is_empty());

        let eins = abfrage_reihenfolge(&[], &bekannt, 1);
        assert_eq!(eins.len(), 1);
        assert_eq!(eins[0].thema, "Thema A");

        let alle = abfrage_reihenfolge(&[], &bekannt, 99);
        assert_eq!(alle.len(), 2);
        assert_eq!(alle[0].thema, "Thema A");
        assert_eq!(alle[1].thema, "Thema B");
    }

    #[test]
    fn falls_back_to_gestartet_am_and_includes_unrated_protocol_topics() {
        let mut p = protokoll(1_000, None, vec![("Optik", MuendlichStand::Sitzt)]);
        p.gestartet_am = Some("2026-12-11T08:30:00Z".into());
        p.themen = vec!["Optik".into(), "Thermodynamik".into()];

        let res = themen_auswerten(&[p], &[]);
        assert_eq!(res.len(), 2);
        assert_eq!(res[0].thema, "Thermodynamik");
        assert_eq!(res[0].stand, ThemenStand::Offen);
        assert_eq!(res[1].thema, "Optik");
        assert_eq!(res[1].stand, ThemenStand::Sitzt);
        assert_eq!(res[1].letzte_abfrage, Some(utc("2026-12-11T08:30:00Z")));
    }
}
