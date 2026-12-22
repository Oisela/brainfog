//! Pure-Rust 3-way text merge (via `diffy`), conflict-free append-only JSONL union,
//! and all 4 conflict resolution strategies.

use std::collections::HashSet;

use crate::error::{Error, Result};

/// A single conflict hunk extracted from a Diff3-marked merge result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KonfliktBlock {
    pub index: usize,
    pub basis: String,
    pub lokal: String,
    pub remote: String,
}

/// Outcome of a 3-way text merge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MergeErgebnis {
    Sauber(String),
    Konflikt {
        markiert: String,
        bloecke: Vec<KonfliktBlock>,
    },
}

/// Per-block choice when resolving conflicts paragraph by paragraph.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BlockWahl {
    Lokal,
    Remote,
    Beide,
}

/// All 4 conflict resolution strategies offered in the conflict dialog.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KonfliktLoesung {
    LokalBehalten,
    RemoteUebernehmen,
    BeideBehalten,
    AbsatzweiseZusammenfuehren(Vec<BlockWahl>),
}

/// Resolved file contents ready to be written back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LoesungsErgebnis {
    EineDatei(String),
    ZweiDateien { haupt: String, kopie: String },
}

/// Returns `true` for append-only JSONL log files matching `<device>-<YYYY-MM>.jsonl`
/// (consistent with `vault::REGEL_LOGS`). Other `.jsonl` files such as `quellen/<id>.text.jsonl`
/// are rewritten in full and must stay conflicts.
pub fn ist_jsonl_log(pfad: &str) -> bool {
    let name = pfad.rsplit('/').next().unwrap_or(pfad).to_ascii_lowercase();
    crate::log::device_from_log_filename(&name).is_some()
}

/// Returns `true` for UTF-8 text files eligible for 3-way line merging.
pub fn ist_text_datei(pfad: &str) -> bool {
    let klein = pfad.to_ascii_lowercase();
    let endung = klein.rsplit_once('.').map(|(_, ext)| ext).unwrap_or("");
    matches!(
        endung,
        "md" | "tex" | "json" | "bib" | "cls" | "sty" | "txt" | "yaml" | "yml" | "toml"
    )
}

/// Performs a pure-Rust 3-way merge using `diffy` with Diff3 conflict markers.
pub fn drei_wege_merge(basis: &str, lokal: &str, remote: &str) -> MergeErgebnis {
    let mut opts = diffy::MergeOptions::new();
    opts.set_conflict_style(diffy::ConflictStyle::Diff3);
    match opts.merge(basis, lokal, remote) {
        Ok(sauber) => MergeErgebnis::Sauber(sauber),
        Err(markiert) => {
            let bloecke = konflikt_bloecke_auslesen(&markiert);
            MergeErgebnis::Konflikt { markiert, bloecke }
        }
    }
}

/// Conflict-free line union for append-only JSONL logs.
///
/// Preserves existing order from `basis`, then appends unseen valid JSON object lines from
/// `lokal` and `remote`. Truncated or corrupt lines are skipped instead of poisoning the log.
pub fn jsonl_vereinigen(basis: &str, lokal: &str, remote: &str) -> String {
    let mut gesehen: HashSet<&str> = HashSet::new();
    let mut zeilen: Vec<&str> = Vec::new();
    for quelle in [basis, lokal, remote] {
        for zeile in quelle.lines() {
            if zeile.trim().is_empty() {
                continue;
            }
            if !serde_json::from_str::<serde_json::Value>(zeile).is_ok_and(|v| v.is_object()) {
                continue;
            }
            if gesehen.insert(zeile) {
                zeilen.push(zeile);
            }
        }
    }
    if zeilen.is_empty() {
        return String::new();
    }
    let mut out = zeilen.join("\n");
    out.push('\n');
    out
}

/// Applies one of the 4 conflict resolution strategies.
pub fn konflikt_loesen(
    lokal: &str,
    remote: &str,
    markiert: &str,
    loesung: &KonfliktLoesung,
) -> Result<LoesungsErgebnis> {
    match loesung {
        KonfliktLoesung::LokalBehalten => Ok(LoesungsErgebnis::EineDatei(lokal.to_string())),
        KonfliktLoesung::RemoteUebernehmen => Ok(LoesungsErgebnis::EineDatei(remote.to_string())),
        KonfliktLoesung::BeideBehalten => Ok(LoesungsErgebnis::ZweiDateien {
            haupt: lokal.to_string(),
            kopie: remote.to_string(),
        }),
        KonfliktLoesung::AbsatzweiseZusammenfuehren(wahlen) => {
            let teile = teile_zerlegen(markiert);
            let anzahl_konflikte = teile
                .iter()
                .filter(|t| matches!(t, Segment::Konflikt(_)))
                .count();
            if wahlen.len() != anzahl_konflikte {
                return Err(Error::Rejected(format!(
                    "expected {anzahl_konflikte} conflict choices, got {}",
                    wahlen.len()
                )));
            }
            let mut ergebnis = String::new();
            let mut wahl_idx = 0;
            for teil in teile {
                match teil {
                    Segment::Normal(s) => ergebnis.push_str(&s),
                    Segment::Konflikt(block) => {
                        match wahlen[wahl_idx] {
                            BlockWahl::Lokal => ergebnis.push_str(&block.lokal),
                            BlockWahl::Remote => ergebnis.push_str(&block.remote),
                            BlockWahl::Beide => {
                                ergebnis.push_str(&block.lokal);
                                if !block.lokal.is_empty()
                                    && !block.lokal.ends_with('\n')
                                    && !block.remote.is_empty()
                                {
                                    ergebnis.push('\n');
                                }
                                ergebnis.push_str(&block.remote);
                            }
                        }
                        wahl_idx += 1;
                    }
                }
            }
            Ok(LoesungsErgebnis::EineDatei(ergebnis))
        }
    }
}

enum Segment {
    Normal(String),
    Konflikt(KonfliktBlock),
}

enum ParsePhase {
    Normal,
    Lokal,
    Basis,
    Remote,
}

fn konflikt_bloecke_auslesen(markiert: &str) -> Vec<KonfliktBlock> {
    teile_zerlegen(markiert)
        .into_iter()
        .filter_map(|s| match s {
            Segment::Konflikt(b) => Some(b),
            Segment::Normal(_) => None,
        })
        .collect()
}

fn teile_zerlegen(markiert: &str) -> Vec<Segment> {
    let mut segmente = Vec::new();
    let mut phase = ParsePhase::Normal;
    let mut normal = String::new();
    let mut lokal = String::new();
    let mut basis = String::new();
    let mut remote = String::new();
    let mut index = 0usize;

    for zeile in markiert.split_inclusive('\n') {
        let ohne_umbruch = zeile.trim_end_matches(['\r', '\n']);
        match phase {
            ParsePhase::Normal => {
                if ohne_umbruch.starts_with("<<<<<<<") {
                    if !normal.is_empty() {
                        segmente.push(Segment::Normal(std::mem::take(&mut normal)));
                    }
                    phase = ParsePhase::Lokal;
                } else {
                    normal.push_str(zeile);
                }
            }
            ParsePhase::Lokal => {
                if ohne_umbruch.starts_with("|||||||") {
                    phase = ParsePhase::Basis;
                } else if ohne_umbruch == "=======" {
                    phase = ParsePhase::Remote;
                } else {
                    lokal.push_str(zeile);
                }
            }
            ParsePhase::Basis => {
                if ohne_umbruch == "=======" {
                    phase = ParsePhase::Remote;
                } else {
                    basis.push_str(zeile);
                }
            }
            ParsePhase::Remote => {
                if ohne_umbruch.starts_with(">>>>>>>") {
                    segmente.push(Segment::Konflikt(KonfliktBlock {
                        index,
                        basis: std::mem::take(&mut basis),
                        lokal: std::mem::take(&mut lokal),
                        remote: std::mem::take(&mut remote),
                    }));
                    index += 1;
                    phase = ParsePhase::Normal;
                } else {
                    remote.push_str(zeile);
                }
            }
        }
    }

    if !normal.is_empty() {
        segmente.push(Segment::Normal(normal));
    }
    if !matches!(phase, ParsePhase::Normal) {
        let mut rest = String::new();
        rest.push_str(&lokal);
        rest.push_str(&basis);
        rest.push_str(&remote);
        if !rest.is_empty() {
            segmente.push(Segment::Normal(rest));
        }
    }
    segmente
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_three_way_merge_combines_disjoint_edits() {
        let basis = "Zeile 1\nZeile 2\nZeile 3\nZeile 4\nZeile 5\n";
        let lokal = "Zeile 1 lokal\nZeile 2\nZeile 3\nZeile 4\nZeile 5\n";
        let remote = "Zeile 1\nZeile 2\nZeile 3\nZeile 4\nZeile 5 remote\n";

        match drei_wege_merge(basis, lokal, remote) {
            MergeErgebnis::Sauber(merged) => {
                assert_eq!(
                    merged,
                    "Zeile 1 lokal\nZeile 2\nZeile 3\nZeile 4\nZeile 5 remote\n"
                );
            }
            MergeErgebnis::Konflikt { markiert, .. } => {
                panic!("expected clean merge, got conflict:\n{markiert}")
            }
        }
    }

    #[test]
    fn real_conflict_supports_all_four_resolutions() {
        let basis = "Titel\nFormel: E = mc^2\nEnde\n";
        let lokal = "Titel\nFormel: E^2 = (pc)^2 + (mc^2)^2\nEnde\n";
        let remote = "Titel\nFormel: E = gamma * m * c^2\nEnde\n";

        let (markiert, bloecke) = match drei_wege_merge(basis, lokal, remote) {
            MergeErgebnis::Konflikt { markiert, bloecke } => (markiert, bloecke),
            MergeErgebnis::Sauber(s) => panic!("expected conflict, got clean merge:\n{s}"),
        };
        assert_eq!(bloecke.len(), 1);
        assert_eq!(bloecke[0].basis, "Formel: E = mc^2\n");
        assert_eq!(bloecke[0].lokal, "Formel: E^2 = (pc)^2 + (mc^2)^2\n");
        assert_eq!(bloecke[0].remote, "Formel: E = gamma * m * c^2\n");

        // 1. Keep local
        assert_eq!(
            konflikt_loesen(lokal, remote, &markiert, &KonfliktLoesung::LokalBehalten).unwrap(),
            LoesungsErgebnis::EineDatei(lokal.to_string())
        );
        // 2. Take remote
        assert_eq!(
            konflikt_loesen(
                lokal,
                remote,
                &markiert,
                &KonfliktLoesung::RemoteUebernehmen
            )
            .unwrap(),
            LoesungsErgebnis::EineDatei(remote.to_string())
        );
        // 3. Keep both (creates copy)
        assert_eq!(
            konflikt_loesen(lokal, remote, &markiert, &KonfliktLoesung::BeideBehalten).unwrap(),
            LoesungsErgebnis::ZweiDateien {
                haupt: lokal.to_string(),
                kopie: remote.to_string(),
            }
        );
        // 4. Paragraph-by-paragraph merge (choosing Beide)
        assert_eq!(
            konflikt_loesen(
                lokal,
                remote,
                &markiert,
                &KonfliktLoesung::AbsatzweiseZusammenfuehren(vec![BlockWahl::Beide]),
            )
            .unwrap(),
            LoesungsErgebnis::EineDatei(
                "Titel\nFormel: E^2 = (pc)^2 + (mc^2)^2\nFormel: E = gamma * m * c^2\nEnde\n"
                    .to_string()
            )
        );
        // Wrong number of choices is rejected.
        assert!(konflikt_loesen(
            lokal,
            remote,
            &markiert,
            &KonfliktLoesung::AbsatzweiseZusammenfuehren(vec![]),
        )
        .is_err());
    }

    #[test]
    fn jsonl_union_is_conflict_free_and_deduplicated() {
        let basis = "{\"id\":1}\n{\"id\":2}\n";
        let lokal = "{\"id\":1}\n{\"id\":2}\n{\"id\":3,\"dev\":\"pc\"}\n";
        let remote = "{\"id\":1}\n{\"id\":2}\n{\"id\":4,\"dev\":\"laptop\"}\n";

        let vereinigt = jsonl_vereinigen(basis, lokal, remote);
        assert_eq!(
            vereinigt,
            "{\"id\":1}\n{\"id\":2}\n{\"id\":3,\"dev\":\"pc\"}\n{\"id\":4,\"dev\":\"laptop\"}\n"
        );
        assert!(ist_jsonl_log("logs/pc-2026-12.jsonl"));
        assert!(ist_text_datei("notizen/kapitel.tex"));
        assert!(!ist_text_datei("skript/buch.pdf"));
    }

    #[test]
    fn ist_jsonl_log_matches_only_device_month_logs_not_text_jsonl() {
        for echt in [
            "reviews/pc-2026-12.jsonl",
            "sitzungen/mein-laptop-2026-01.jsonl",
            "bretter/01ABC/tablet-2026-12.jsonl",
            "pc-2026-12.jsonl",
        ] {
            assert!(ist_jsonl_log(echt), "{echt:?} must be recognized as log");
        }

        for kein_log in [
            "quellen/abc.text.jsonl",
            "quellen/01JXYZ1234567890ABCDEFGHJK.text.jsonl",
            "sitzungen/-2026-12.jsonl",
            "logs/not-a-log.jsonl",
            "notizen/2026-12.jsonl",
            "notizen/a.md",
        ] {
            assert!(
                !ist_jsonl_log(kein_log),
                "{kein_log:?} must not be line-merged as append-only log"
            );
        }
    }

    #[test]
    fn jsonl_union_skips_corrupt_truncated_and_empty_inputs() {
        assert_eq!(jsonl_vereinigen("", "", ""), "");
        let basis = "{\"id\":1}\n{\"abgeschnitten\":\n";
        let lokal = "{\"id\":1}\nnot json at all\n123\n{\"id\":2}\n";
        let remote = "{\"id\":1}\n[\"array\"]\n{\"id\":3}\n{\"kaputt\":true";
        let vereinigt = jsonl_vereinigen(basis, lokal, remote);
        assert_eq!(vereinigt, "{\"id\":1}\n{\"id\":2}\n{\"id\":3}\n");
    }

    #[test]
    fn truncated_conflict_markers_do_not_drop_trailing_text() {
        let abgeschnitten = "Kopf\n<<<<<<< lokal\nZeile A\n=======\nZeile B\n";
        let loesung = konflikt_loesen(
            "lokal",
            "remote",
            abgeschnitten,
            &KonfliktLoesung::AbsatzweiseZusammenfuehren(vec![]),
        )
        .unwrap();
        assert_eq!(
            loesung,
            LoesungsErgebnis::EineDatei("Kopf\nZeile A\nZeile B\n".to_string())
        );
    }
}
