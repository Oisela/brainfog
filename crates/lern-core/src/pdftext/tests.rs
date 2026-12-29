use super::*;
use crate::index::Index;
use crate::Id;

const FACH: &str = "01M61H2CE45YKR6N0PCTWSMM3C";

fn vault_mit_uni() -> (tempfile::TempDir, Vault, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(&dir.path().join("v")).unwrap();
    let uni = dir.path().join("uni");
    std::fs::create_dir_all(uni.join("Optik")).unwrap();
    std::fs::create_dir_all(uni.join("Altklausuren")).unwrap();
    std::fs::write(uni.join("Optik/Skript.pdf"), "pdf").unwrap();
    std::fs::write(uni.join("Altklausuren/SoSe.pdf"), "pdf").unwrap();
    pdf::ordner_hinzufuegen(&v, &uni).unwrap();
    (dir, v, uni)
}

fn seite(seite: u32, text: &str) -> SeitenText {
    SeitenText {
        seite,
        text: text.into(),
    }
}

fn zurueckhalten(v: &Vault, link: &str) {
    let fach = v.path("faecher").join(format!("{FACH}-optik"));
    let ordner = fach.join("pruefungen");
    std::fs::create_dir_all(&ordner).unwrap();
    std::fs::write(
        fach.join("fach.md"),
        format!("---\nid: {FACH}\ntyp: fach\nschema: 1\ntitel: Optik\n---\n"),
    )
    .unwrap();
    std::fs::write(
        ordner.join("p.md"),
        format!("---\nid: {}\ntyp: pruefung\nschema: 1\ntitel: SoSe\nfach: {FACH}\nart: pruefung\nunberuehrt: true\nlink: {link}\nteilaufgaben: []\n---\n", Id::new()),
    )
    .unwrap();
}

#[test]
fn what_is_read_once_is_not_open_until_the_file_changes() {
    let (_d, v, uni) = vault_mit_uni();
    let mut offen_jetzt = offen(&v).unwrap();
    offen_jetzt.sort();
    assert_eq!(offen_jetzt, ["Altklausuren/SoSe.pdf", "Optik/Skript.pdf"]);

    ablegen(
        &v,
        "Optik/Skript.pdf",
        &[seite(1, " Fresnel "), seite(2, " "), seite(3, "Beugung")],
    )
    .unwrap();
    assert_eq!(offen(&v).unwrap(), ["Altklausuren/SoSe.pdf"]);
    let (kopf, seiten) = lesen(&v, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!((kopf.titel.as_str(), kopf.seiten), ("Skript", 3));
    assert_eq!(seiten, [seite(1, "Fresnel"), seite(3, "Beugung")]);

    // A scan has no text; it is kept too, so it is not read again and again.
    ablegen(&v, "Altklausuren/SoSe.pdf", &[]).unwrap();
    assert!(offen(&v).unwrap().is_empty());
    assert_eq!(lesen(&v, "Altklausuren/SoSe.pdf").unwrap().unwrap().1, []);

    std::fs::write(uni.join("Optik/Skript.pdf"), "neue fassung").unwrap();
    assert_eq!(offen(&v).unwrap(), ["Optik/Skript.pdf"]);

    // Nothing of it goes into the vault's git: no source object, no file outside `.lern/`.
    assert!(v.root().join(".lern/pdf-text").is_dir());
    assert!(crate::objekte::list(&v, crate::objekte::Typ::Quelle)
        .unwrap()
        .0
        .is_empty());
    assert!(crate::quelltext::liste(&v)
        .unwrap()
        .iter()
        .all(|q| q.id.is_none()));
    assert!(lesen(&v, "Optik/Fehlt.pdf").unwrap().is_none());
    assert!(ablegen(&v, "Optik/Fehlt.pdf", &[seite(1, "x")]).is_err());
}

#[test]
fn an_exam_kept_back_is_never_read_or_shown() {
    let (_d, v, _uni) = vault_mit_uni();
    ablegen(
        &v,
        "Altklausuren/SoSe.pdf",
        &[seite(1, "Aufgabe 1: Gitter")],
    )
    .unwrap();
    let textdatei = datei(&v, "Altklausuren/SoSe.pdf");
    assert!(textdatei.is_file());
    zurueckhalten(&v, "sose.pdf#page=2");
    assert_eq!(offen(&v).unwrap(), ["Optik/Skript.pdf"]);
    assert!(!textdatei.exists(), "its old text is gone too");
    assert!(ablegen(&v, "Altklausuren/SoSe.pdf", &[seite(1, "x")]).is_err());
    assert!(lesen(&v, "Altklausuren/SoSe.pdf").is_err());
}

#[test]
fn the_text_of_a_vanished_pdf_goes_unless_a_folder_is_missing() {
    let (d, v, uni) = vault_mit_uni();
    ablegen(&v, "Optik/Skript.pdf", &[seite(1, "Fresnel")]).unwrap();
    std::fs::remove_file(uni.join("Optik/Skript.pdf")).unwrap();
    // A second folder that is not there (drive not mounted): nothing is dropped.
    let weg = d.path().join("usb");
    std::fs::create_dir_all(&weg).unwrap();
    pdf::ordner_hinzufuegen(&v, &weg).unwrap();
    std::fs::remove_dir(&weg).unwrap();
    offen(&v).unwrap();
    assert!(datei(&v, "Optik/Skript.pdf").is_file());
    // An empty folder is a mount point without its drive: nothing is dropped either.
    std::fs::create_dir_all(&weg).unwrap();
    offen(&v).unwrap();
    assert!(datei(&v, "Optik/Skript.pdf").is_file());
    pdf::ordner_entfernen(&v, &weg).unwrap();
    offen(&v).unwrap();
    assert!(!datei(&v, "Optik/Skript.pdf").exists());
}

#[test]
fn the_search_index_finds_the_text_of_a_pdf() {
    let (_d, v, _uni) = vault_mit_uni();
    ablegen(
        &v,
        "Optik/Skript.pdf",
        &[seite(4, "Die Fresnelsche Zonenplatte")],
    )
    .unwrap();
    let mut idx = Index::open(&v).unwrap();
    idx.refresh().unwrap();
    let hits = idx.search("Zonenplatte", 5).unwrap();
    assert_eq!(hits.len(), 1, "{hits:?}");
    assert_eq!(hits[0].typ.as_deref(), Some("pdf"));
    assert_eq!(kopf(&v, &hits[0].pfad).unwrap().quelle, "Optik/Skript.pdf");

    // Read again: the index follows on the next refresh, and a rebuild keeps it.
    ablegen(&v, "Optik/Skript.pdf", &[seite(1, "Huygens")]).unwrap();
    idx.refresh().unwrap();
    assert!(idx.search("Zonenplatte", 5).unwrap().is_empty());
    assert_eq!(idx.rebuild().unwrap(), 1);
    assert_eq!(idx.search("Huygens", 5).unwrap().len(), 1);
    assert!(kopf(&v, "notizen/x.md").is_none());
}

/// Test F41: a PDF the app has not read yet is read at once, only the pages asked for, and not
/// kept (the app's pdf.js reads it whole later).
#[test]
fn pages_not_read_yet_are_read_at_once() {
    let (_d, v, uni) = vault_mit_uni();
    std::fs::write(
        uni.join("Optik/Skript.pdf"),
        crate::testvault::pdf("Skript", 3),
    )
    .unwrap();
    let (kopf, seiten) = sofort(&v, "Skript.pdf", 2, 5).unwrap().unwrap();
    assert_eq!(
        (kopf.quelle.as_str(), kopf.titel.as_str(), kopf.seiten),
        ("Optik/Skript.pdf", "Skript", 3)
    );
    assert_eq!(seiten.iter().map(|s| s.seite).collect::<Vec<_>>(), [2, 3]);
    assert!(seiten[0].text.contains("Seite 2"), "{seiten:?}");
    assert!(lesen(&v, "Optik/Skript.pdf").unwrap().is_none(), "not kept");
    let (_, eine) = sofort(&v, "Skript.pdf", 1, 0).unwrap().unwrap();
    assert_eq!(
        eine.len(),
        1,
        "one more than asked for, for `weiter_ab_seite`"
    );
    assert!(sofort(&v, "Fehlt.pdf", 1, 2).unwrap().is_none());
    // Not a PDF inside: nothing to read, no error for the tutor to stop at.
    assert!(sofort(&v, "Altklausuren/SoSe.pdf", 1, 2).unwrap().is_none());
    zurueckhalten(&v, "skript.pdf");
    assert!(sofort(&v, "Optik/Skript.pdf", 1, 2).is_err());
}

#[test]
fn truncated_scan_keeps_cached_pdf_texts() {
    let (_d, v, uni) = vault_mit_uni();
    ablegen(&v, "Optik/Skript.pdf", &[seite(1, "Fresnel")]).unwrap();
    ablegen(&v, "Altklausuren/SoSe.pdf", &[seite(1, "Gitter")]).unwrap();
    zurueckhalten(&v, "sose.pdf#page=2");
    for i in 0..6 {
        std::fs::write(uni.join(format!("extra-{i}.txt")), "x").unwrap();
    }

    let (bestand, _, abgeschnitten) = pdf::bestand_mit_limit(&v, 2).unwrap();
    assert!(abgeschnitten);
    offen_fuer(&v, bestand, abgeschnitten).unwrap();
    assert!(
        datei(&v, "Optik/Skript.pdf").is_file(),
        "cached text must survive a truncated scan"
    );
    assert!(
        !datei(&v, "Altklausuren/SoSe.pdf").exists(),
        "held-back exam text must still be removed even on a truncated scan"
    );
}

#[test]
fn bereich_lesen_validates_range_enforces_limits_and_escalates() {
    let (_d, v, uni) = vault_mit_uni();
    let pdf_pfad = uni.join("Optik/Skript.pdf");
    std::fs::write(&pdf_pfad, crate::testvault::pdf("Skript", 50)).unwrap();

    // Invalid bounds are rejected before touching the PDF.
    assert!(bereich_lesen(&v, "Optik/Skript.pdf", 0, 2, false).is_err());
    assert!(bereich_lesen(&v, "Optik/Skript.pdf", 1, 0, false).is_err());
    assert!(bereich_lesen(&v, "Optik/Skript.pdf", 5, 3, false).is_err());
    let zu_gross = bereich_lesen(
        &v,
        "Optik/Skript.pdf",
        1,
        STANDARD_BEREICH_SEITEN + 1,
        false,
    )
    .unwrap_err()
    .to_string();
    assert!(zu_gross.contains("eskalation"), "{zu_gross}");

    // Without cached text, reads directly via lopdf for the exact requested pages.
    let roh = bereich_lesen(&v, "Optik/Skript.pdf", 2, 4, false)
        .unwrap()
        .unwrap();
    assert!(!roh.aus_cache);
    assert!(!roh.eskaliert);
    assert!(!roh.abgeschnitten);
    assert_eq!(roh.weiter_ab_seite, None);
    assert_eq!(
        roh.seiten.iter().map(|s| s.seite).collect::<Vec<_>>(),
        [2, 3, 4]
    );

    // Store fresh cache and verify escalation + whole-PDF pagination.
    let seiten: Vec<SeitenText> = (1..=50)
        .map(|s| SeitenText {
            seite: s,
            text: format!("Cache-Seite {s}"),
        })
        .collect();
    ablegen(&v, "Optik/Skript.pdf", &seiten).unwrap();

    let teil = bereich_lesen(&v, "Optik/Skript.pdf", 1, 15, true)
        .unwrap()
        .unwrap();
    assert!(teil.aus_cache);
    assert!(teil.eskaliert);
    assert!(!teil.abgeschnitten);
    assert_eq!(teil.seiten.len(), 15);
    assert!(teil.seiten[0].text.contains("Cache-Seite 1"));

    let ganz = bereich_lesen(&v, "Optik/Skript.pdf", 1, 50, true)
        .unwrap()
        .unwrap();
    assert!(ganz.abgeschnitten);
    assert_eq!(ganz.seiten.len(), ESKALATION_BEREICH_SEITEN as usize);
    assert_eq!(ganz.weiter_ab_seite, Some(ESKALATION_BEREICH_SEITEN + 1));

    // Beyond end rejects; `bis` past end clamps with `bis_begrenzt`.
    assert!(bereich_lesen(&v, "Optik/Skript.pdf", 51, 52, false).is_err());
    let gekappt = bereich_lesen(&v, "Optik/Skript.pdf", 49, 55, false)
        .unwrap()
        .unwrap();
    assert!(gekappt.bis_begrenzt);
    assert_eq!(gekappt.bis, 50);

    // A single page exceeding `STANDARD_BEREICH_ZEICHEN` is cut and sets `abgeschnitten`.
    let lang = vec![SeitenText {
        seite: 1,
        text: "x".repeat(STANDARD_BEREICH_ZEICHEN + 25),
    }];
    ablegen(&v, "Optik/Skript.pdf", &lang).unwrap();
    let einzeln = bereich_lesen(&v, "Optik/Skript.pdf", 1, 1, false)
        .unwrap()
        .unwrap();
    assert!(einzeln.abgeschnitten);
    assert_eq!(einzeln.weiter_ab_seite, None);
    assert_eq!(
        einzeln.seiten[0].text.chars().count(),
        STANDARD_BEREICH_ZEICHEN
    );

    // Stale cache (size changed) is bypassed in favor of fresh lopdf read.
    let mut b = std::fs::read(&pdf_pfad).unwrap();
    b.extend_from_slice(b"\n% neu\n");
    std::fs::write(&pdf_pfad, b).unwrap();
    let frisch = bereich_lesen(&v, "Optik/Skript.pdf", 1, 2, false)
        .unwrap()
        .unwrap();
    assert!(!frisch.aus_cache);
    assert!(frisch.seiten[0].text.contains("Seite 1"));

    // Held-back exam is refused; missing file returns None.
    assert!(bereich_lesen(&v, "Optik/Fehlt.pdf", 1, 2, false)
        .unwrap()
        .is_none());
    zurueckhalten(&v, "skript.pdf");
    assert!(bereich_lesen(&v, "Optik/Skript.pdf", 1, 2, false).is_err());
}

#[test]
fn pdf_worker_catches_panic_as_error() {
    let err = mit_pdf_worker::<(), _>(|| panic!("kaputter pdf-parser")).unwrap_err();
    let text = err.to_string();
    assert!(text.contains("PDF konnte nicht verarbeitet werden"));
    assert!(text.contains("kaputter pdf-parser"));
}

#[test]
fn pdf_worker_provides_large_stack_for_deep_parsing() {
    // 4 MB of stack frames exceeds Windows' 1–2 MB default thread stack but fits easily in 16 MB.
    fn tief(rest: usize) -> usize {
        let mut puffer = [0u8; 64 * 1024];
        puffer[0] = (rest & 0xff) as u8;
        let wert = std::hint::black_box(puffer[0]) as usize;
        if rest == 0 {
            wert
        } else {
            wert.wrapping_add(tief(rest - 1))
        }
    }
    let summe = mit_pdf_worker(|| Ok(tief(64))).unwrap();
    assert!(summe > 0);
}

#[test]
fn aus_text_and_kopf_von_handle_bom_crlf_empty_and_invalid_pages() {
    assert!(aus_text("").is_none());
    assert!(aus_text("\u{FEFF}").is_none());
    assert!(aus_text("kein json\r\n").is_none());

    let bom_crlf = "\u{FEFF}{\"quelle\":\"Optik/Skript.pdf\",\"titel\":\"Skript\",\"stempel\":\"1-2\",\"seiten\":3}\r\n\
        {\"seite\":0,\"text\":\"ungültig\"}\r\n\
        {\"seite\":-1,\"text\":\"negativ\"}\r\n\
        {\"seite\":99999999999999999999,\"text\":\"ueberlauf\"}\r\n\
        kaputt\r\n\
        {\"seite\":1,\"text\":\"Übung ∫∑π 🔥\"}\r\n\
        {\"seite\":2,\"text\":\"Zeile 1\\r\\nZeile 2\"}\r\n";
    let (k, seiten) = aus_text(bom_crlf).expect("BOM + CRLF JSONL must parse");
    assert_eq!(k.quelle, "Optik/Skript.pdf");
    assert_eq!(k.seiten, 3);
    assert_eq!(
        seiten,
        [seite(1, "Übung ∫∑π 🔥"), seite(2, "Zeile 1\r\nZeile 2"),]
    );

    let dir = tempfile::tempdir().unwrap();
    let datei = dir.path().join("cache.jsonl");
    std::fs::write(&datei, bom_crlf).unwrap();
    assert_eq!(kopf_von(&datei).unwrap().quelle, "Optik/Skript.pdf");
    std::fs::write(&datei, "").unwrap();
    assert!(kopf_von(&datei).is_none());
}

#[test]
fn titel_von_handles_multibyte_utf8_without_panicking() {
    assert_eq!(titel_von("Optik/Übung.PDF"), "Übung");
    assert_eq!(titel_von("äbä"), "äbä");
    assert_eq!(titel_von("π∑🔥"), "π∑🔥");
    assert_eq!(titel_von(""), "");
}

#[test]
fn page_bounds_and_multibyte_utf8_truncation_do_not_panic() {
    let (_d, v, uni) = vault_mit_uni();
    let pdf_pfad = uni.join("Optik/Skript.pdf");
    std::fs::write(&pdf_pfad, crate::testvault::pdf("Skript", 3)).unwrap();

    // `sofort` clamps ab=0 to page 1 and handles u32::MAX / usize::MAX cleanly.
    let (_, ab_null) = sofort(&v, "Optik/Skript.pdf", 0, 2).unwrap().unwrap();
    assert_eq!(ab_null.first().map(|s| s.seite), Some(1));
    let (_, hinter_ende) = sofort(&v, "Optik/Skript.pdf", u32::MAX, usize::MAX)
        .unwrap()
        .unwrap();
    assert!(hinter_ende.is_empty());

    // `seiten_jetzt` handles empty, inverted, zero, and u32::MAX ranges cleanly.
    assert!(seiten_jetzt(&v, "Optik/Skript.pdf", &[])
        .unwrap()
        .unwrap()
        .is_empty());
    assert!(seiten_jetzt(
        &v,
        "Optik/Skript.pdf",
        &[(0, 0), (5, 2), (u32::MAX, u32::MAX)]
    )
    .unwrap()
    .unwrap()
    .is_empty());
    let alle = seiten_jetzt(&v, "Optik/Skript.pdf", &[(0, u32::MAX)])
        .unwrap()
        .unwrap();
    assert_eq!(alle.len(), 3);

    // `bereich_lesen` with u32::MAX bounds and multi-byte UTF-8 text at the truncation boundary.
    assert!(bereich_lesen(&v, "Optik/Skript.pdf", 1, u32::MAX, false).is_err());
    assert!(bereich_lesen(&v, "Optik/Skript.pdf", u32::MAX, u32::MAX, true).is_err());
    let bis_max = bereich_lesen(&v, "Optik/Skript.pdf", 1, u32::MAX, true)
        .unwrap()
        .unwrap();
    assert!(bis_max.bis_begrenzt);
    assert_eq!(bis_max.bis, 3);

    let utf8_text = "äöü∫∑π🔥".repeat(STANDARD_BEREICH_ZEICHEN / 7 + 5);
    ablegen(&v, "Optik/Skript.pdf", &[seite(1, &utf8_text)]).unwrap();
    let gekuerzt = bereich_lesen(&v, "Optik/Skript.pdf", 1, 1, false)
        .unwrap()
        .unwrap();
    assert!(gekuerzt.abgeschnitten);
    assert_eq!(
        gekuerzt.seiten[0].text.chars().count(),
        STANDARD_BEREICH_ZEICHEN
    );

    // Cached 0-page scan PDF behaves consistently with non-cached 0-page handling.
    ablegen(&v, "Optik/Skript.pdf", &[]).unwrap();
    let scan = bereich_lesen(&v, "Optik/Skript.pdf", 1, u32::MAX, true)
        .unwrap()
        .unwrap();
    assert!(scan.seiten.is_empty());
    assert_eq!(scan.bis, 0);
    assert!(scan.bis_begrenzt);
    assert!(!scan.abgeschnitten);
    assert_eq!(scan.weiter_ab_seite, None);
}

#[test]
fn aufraeumen_removes_cached_text_and_invalidates_file_cache() {
    let (_d, v, uni) = vault_mit_uni();
    ablegen(&v, "Optik/Skript.pdf", &[seite(1, "Fresnel")]).unwrap();
    ablegen(
        &v,
        "Altklausuren/SoSe.pdf",
        &[seite(1, "Aufgabe 1: Gitter")],
    )
    .unwrap();

    let skript_cache = datei(&v, "Optik/Skript.pdf");
    let klausur_cache = datei(&v, "Altklausuren/SoSe.pdf");
    let _ = crate::datei_cache::lies_bytes_pfad(&skript_cache).unwrap();
    let _ = crate::datei_cache::lies_bytes_pfad(&klausur_cache).unwrap();
    assert!(crate::datei_cache::global_enthaelt(&skript_cache));
    assert!(crate::datei_cache::global_enthaelt(&klausur_cache));

    std::fs::remove_file(uni.join("Optik/Skript.pdf")).unwrap();
    zurueckhalten(&v, "sose.pdf");
    assert!(offen(&v).unwrap().is_empty());

    assert!(!skript_cache.exists());
    assert!(!klausur_cache.exists());
    assert!(!crate::datei_cache::global_enthaelt(&skript_cache));
    assert!(!crate::datei_cache::global_enthaelt(&klausur_cache));
}

#[test]
fn pdf_text_strips_raw_ascii_control_characters() {
    assert_eq!(
        bereinige_text("a\u{0000}b\u{0008}c\td\ne\u{000b}f\u{000c}g\rh\u{0012}i\u{0013}j\u{001f}k"),
        "abc\td\nefg\rhijk"
    );

    let (_d, v, uni) = vault_mit_uni();
    let pdf_pfad = uni.join("Optik/Skript.pdf");
    // Same byte length as the placeholder so the xref offsets of the minimal PDF stay valid.
    let mut bytes = crate::testvault::pdf("AXXBYYC", 1);
    let pos = bytes.windows(7).position(|w| w == b"AXXBYYC").unwrap();
    bytes[pos..pos + 7].copy_from_slice(b"A\x12B\x13C\x01D");
    std::fs::write(&pdf_pfad, bytes).unwrap();

    let (_, sofort_seiten) = sofort(&v, "Optik/Skript.pdf", 1, 1).unwrap().unwrap();
    assert!(!sofort_seiten[0]
        .text
        .chars()
        .any(|c| matches!(c, '\u{0000}'..='\u{001f}') && !matches!(c, '\t' | '\n' | '\r')));
    assert!(sofort_seiten[0].text.contains("ABCD"), "{sofort_seiten:?}");

    let jetzt_seiten = seiten_jetzt(&v, "Optik/Skript.pdf", &[(1, 1)])
        .unwrap()
        .unwrap();
    assert!(jetzt_seiten[0].text.contains("ABCD"), "{jetzt_seiten:?}");

    let bereich = bereich_lesen(&v, "Optik/Skript.pdf", 1, 1, false)
        .unwrap()
        .unwrap();
    assert!(bereich.seiten[0].text.contains("ABCD"), "{bereich:?}");

    ablegen(
        &v,
        "Optik/Skript.pdf",
        &[
            seite(1, "Klammer \u{0012}x\u{0013}\t=\n1\u{0000}"),
            seite(2, "\u{0012}\u{0013}"),
        ],
    )
    .unwrap();
    let (_, gespeichert) = lesen(&v, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(gespeichert, [seite(1, "Klammer x\t=\n1")]);
}

#[test]
fn aus_text_and_cache_readers_strip_control_characters_from_legacy_cache() {
    let (_d, v, uni) = vault_mit_uni();
    let pdf_pfad = uni.join("Optik/Skript.pdf");
    std::fs::write(&pdf_pfad, crate::testvault::pdf("Skript", 2)).unwrap();
    let st = stempel(&pdf_pfad).unwrap();
    let alt_jsonl = format!(
        "{{\"quelle\":\"Optik/Skript.pdf\",\"titel\":\"Skript\",\"stempel\":\"{st}\",\"seiten\":2}}\n\
         {{\"seite\":1,\"text\":\"Bestimme \\u0012x\\u0013 und \\u0000y\\u001f.\\r\\nZweite\\tZeile\"}}\n\
         {{\"seite\":2,\"text\":\"\\u0012\\u0013\"}}\n"
    );
    let ziel = datei(&v, "Optik/Skript.pdf");
    std::fs::create_dir_all(ziel.parent().unwrap()).unwrap();
    std::fs::write(&ziel, &alt_jsonl).unwrap();

    let (_, aus) = aus_text(&alt_jsonl).unwrap();
    assert_eq!(aus, [seite(1, "Bestimme x und y.\r\nZweite\tZeile")]);

    let (_, gelesen) = lesen(&v, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(gelesen, [seite(1, "Bestimme x und y.\r\nZweite\tZeile")]);

    let bereich = bereich_lesen(&v, "Optik/Skript.pdf", 1, 2, false)
        .unwrap()
        .unwrap();
    assert!(bereich.aus_cache);
    assert_eq!(
        bereich.seiten,
        [seite(1, "Bestimme x und y.\r\nZweite\tZeile")]
    );
}

#[test]
fn short_name_and_subfolder_path_share_canonical_cache_and_page_labels() {
    let (_d, v, uni) = vault_mit_uni();
    let pdf_pfad = uni.join("Optik/Skript.pdf");
    std::fs::write(&pdf_pfad, crate::testvault::pdf("Skript", 2)).unwrap();

    // Stored under subfolder path -> hit via short name, keeping /PageLabels and cache hit.
    let labels = vec!["iv".to_string(), "17".to_string()];
    ablegen_mit_labels(
        &v,
        "Optik/Skript.pdf",
        &[seite(1, "Vorwort"), seite(2, "Interferenz")],
        &labels,
    )
    .unwrap();
    let (kopf_kurz, seiten_kurz) = aktuell_mit_kopf(&v, "Skript.pdf").unwrap().unwrap();
    assert_eq!(kopf_kurz.quelle, "Optik/Skript.pdf");
    assert_eq!(kopf_kurz.labels, labels);
    assert_eq!(seiten_kurz, [seite(1, "Vorwort"), seite(2, "Interferenz")]);
    assert_eq!(lesen(&v, "Skript.pdf").unwrap().unwrap().0.labels, labels);
    let bereich = bereich_lesen(&v, "Skript.pdf", 1, 2, false)
        .unwrap()
        .unwrap();
    assert!(bereich.aus_cache);
    assert_eq!(bereich.kopf.quelle, "Optik/Skript.pdf");
    assert_eq!(bereich.kopf.labels, labels);

    // Stored via short name -> lands under canonical subfolder path and updates the same cache.
    let neue_labels = vec!["i".to_string(), "1".to_string()];
    ablegen_mit_labels(
        &v,
        "Skript.pdf",
        &[seite(1, "Neu"), seite(2, "Beugung")],
        &neue_labels,
    )
    .unwrap();
    assert!(datei(&v, "Optik/Skript.pdf").is_file());
    assert!(!datei(&v, "Skript.pdf").exists());
    let (kopf_voll, seiten_voll) = aktuell_mit_kopf(&v, "Optik/Skript.pdf").unwrap().unwrap();
    assert_eq!(kopf_voll.quelle, "Optik/Skript.pdf");
    assert_eq!(kopf_voll.labels, neue_labels);
    assert_eq!(seiten_voll, [seite(1, "Neu"), seite(2, "Beugung")]);

    // Deleted PDF -> no stale cache hit via either path or short name.
    std::fs::remove_file(&pdf_pfad).unwrap();
    assert!(aktuell_mit_kopf(&v, "Skript.pdf").unwrap().is_none());
    assert!(aktuell_mit_kopf(&v, "Optik/Skript.pdf").unwrap().is_none());
}
