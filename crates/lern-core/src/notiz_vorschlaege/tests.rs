use super::*;

const TEXT: &str = "Die Energie ist $E = mc^2$. Die Masse ist träge.\nDie Masse ist schwer.\n";

fn vault_mit_notiz(text: &str) -> (tempfile::TempDir, Vault, Id) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let n = notizen::anlegen(&v, "Energie", None, &[], &[]).unwrap();
    match notizen::speichern(&v, n.id, text, &n.stand).unwrap() {
        NotizGespeichert::Ok { .. } => {}
        andere => panic!("{andere:?}"),
    }
    (dir, v, n.id)
}

fn vorschlag(anker: &str, ersatz: &str) -> NeuerVorschlag {
    NeuerVorschlag {
        anker: Anker::neu(anker, None, None),
        ersatz: ersatz.into(),
        grund: "Weil.".into(),
        sorte: Sorte::Korrektur,
    }
}

fn mit_kontext(anker: &str, davor: &str, danach: &str, ersatz: &str) -> NeuerVorschlag {
    NeuerVorschlag {
        anker: Anker::neu(anker, Some(davor), Some(danach)),
        ..vorschlag(anker, ersatz)
    }
}

fn probleme(text: &str, neu: &[NeuerVorschlag]) -> Vec<(usize, Problem)> {
    vorschlaege_pruefen(text, neu)
        .into_iter()
        .map(|b| (b.nr, b.problem))
        .collect()
}

#[test]
fn an_anchor_is_found_once_with_context_or_not_at_all() {
    assert_eq!(
        finde(TEXT, &Anker::neu("Energie", None, None)),
        Fund::Genau(4..11)
    );
    assert_eq!(
        finde(TEXT, &Anker::neu("Die Masse ist", None, None)),
        Fund::Mehrere(2)
    );
    let zweite = Anker::neu("Die Masse ist", Some("\n"), None);
    match finde(TEXT, &zweite) {
        Fund::Genau(r) => assert_eq!(&TEXT[r.end..r.end + 7], " schwer"),
        andere => panic!("{andere:?}"),
    }
    assert_eq!(
        finde(TEXT, &Anker::neu("Die Masse ist", Some("x"), None)),
        Fund::KontextPasstNicht(2)
    );
    assert_eq!(finde(TEXT, &Anker::neu("Impuls", None, None)), Fund::Keiner);
    // Overlapping places count: "aa" stands twice in "aaa".
    assert_eq!(
        finde("aaa", &Anker::neu("aa", None, None)),
        Fund::Mehrere(2)
    );
    // CRLF from a client is the LF of the text.
    assert!(matches!(
        finde("a\nb", &Anker::neu("a\r\nb", None, None)),
        Fund::Genau(_)
    ));
}

#[test]
fn checks_say_what_is_wrong_with_each_suggestion() {
    assert!(probleme(TEXT, &[vorschlag("Energie", "Ruheenergie")]).is_empty());
    assert_eq!(
        probleme(TEXT, &[vorschlag("ist", "war")]),
        [(1, Problem::AnkerMehrfach(3))]
    );
    assert_eq!(
        probleme(TEXT, &[vorschlag("Di", "X")]),
        [(1, Problem::AnkerZuKurz)]
    );
    assert_eq!(
        probleme(TEXT, &[vorschlag("  ", "X")]),
        [(1, Problem::AnkerLeer)]
    );
    // The rendered formula is not the source.
    assert_eq!(
        probleme(TEXT, &[vorschlag("$E=mc^2$", "$E = m c^2$")]),
        [(1, Problem::AnkerFehlt { formel: true })]
    );
    assert_eq!(
        probleme(TEXT, &[vorschlag("Energie", "Energie")]),
        [(1, Problem::ErsatzGleich)]
    );
    // Half a formula in the replacement would break the rest of the page.
    assert_eq!(
        probleme(TEXT, &[vorschlag("Energie", "$E")]),
        [(1, Problem::FormelOffen)]
    );
    assert!(probleme(TEXT, &[vorschlag("$E = mc^2$", "$E_0 = mc^2$")]).is_empty());
    let mut ohne_grund = vorschlag("Energie", "X");
    ohne_grund.grund = " ".into();
    assert_eq!(probleme(TEXT, &[ohne_grund]), [(1, Problem::GrundFehlt)]);
    assert_eq!(
        probleme(
            TEXT,
            &[
                vorschlag("Die Energie", "Energie"),
                vorschlag("Energie ist", "E ist")
            ]
        ),
        [(2, Problem::Ueberlappt(1))]
    );
    // Touching places do not overlap.
    assert!(probleme(
        TEXT,
        &[vorschlag("Die Ener", ""), vorschlag("gie ist", "E")]
    )
    .is_empty());
    for p in [
        Problem::AnkerMehrfach(2),
        Problem::AnkerFehlt { formel: true },
        Problem::FormelOffen,
    ] {
        assert!(p.to_string().contains('`'), "{p}");
    }
}

#[test]
fn what_a_replacement_keeps_is_counted_from_both_ends() {
    assert_eq!(
        unveraendert("Die Masse ist träge.", "Die Masse ist schwer."),
        14 + 1
    );
    assert_eq!(unveraendert("aaa", "aa"), 2);
    assert_eq!(unveraendert("abc", "xyz"), 0);
}

#[test]
fn suggesting_leaves_the_note_and_lists_the_open_ones_with_their_place() {
    let (_d, v, id) = vault_mit_notiz(TEXT);
    let vorher = notizen::lesen(&v, id).unwrap();
    let a = vorschlagen(
        &v,
        id,
        &[
            vorschlag("träge", "träge und schwer"),
            mit_kontext("Die Masse ist", "\n", " schwer", "Sie ist"),
        ],
        VON_MCP,
        Some("claude-ai\u{7}"),
    )
    .unwrap();
    assert_eq!(a.ids.len(), 2);
    assert!(
        a.pfad.starts_with("notizen-vorschlaege/unbekannt-"),
        "{}",
        a.pfad
    );
    assert_eq!(notizen::lesen(&v, id).unwrap(), vorher);

    let l = liste(&v, id, None).unwrap();
    assert_eq!(l.offen, 2);
    assert_eq!(l.stand, vorher.stand);
    let e = &l.eintraege[0];
    assert_eq!(e.id, a.ids[0]);
    assert_eq!((e.art, e.status), (Eintragsart::Vorschlag, Status::Offen));
    assert_eq!(e.ersatz.as_deref(), Some("träge und schwer"));
    assert_eq!(e.client.as_deref(), Some("claude-ai"));
    assert_eq!(e.stand.as_deref(), Some(vorher.stand.as_str()));
    // UTF-16 like the editor: "ä" is one unit, `$` too.
    let stelle = e.stelle.unwrap();
    let vor: Vec<u16> = TEXT.encode_utf16().collect();
    assert_eq!(
        String::from_utf16(&vor[stelle.von as usize..stelle.bis as usize]).unwrap(),
        "träge"
    );
    assert_eq!(l.eintraege[1].stelle.unwrap().zeile, 2);

    // Another text, as the editor has it: the place moves, a lost anchor is outdated.
    let anders = liste(&v, id, Some("Neu.\nDie Masse ist schwer.\n")).unwrap();
    assert_eq!(anders.eintraege[0].status, Status::Veraltet);
    assert_eq!(anders.eintraege[1].stelle.unwrap().zeile, 2);
    assert_eq!(anders.offen, 1);

    // Nothing is written when one of them does not fit.
    let err = vorschlagen(
        &v,
        id,
        &[vorschlag("Energie", "E"), vorschlag("fehlt", "x")],
        VON_MCP,
        None,
    )
    .unwrap_err()
    .to_string();
    assert!(err.contains("Vorschlag 2"), "{err}");
    assert_eq!(liste(&v, id, None).unwrap().eintraege.len(), 2);
    assert!(vorschlagen(&v, id, &[], VON_MCP, None).is_err());
    assert!(vorschlagen(&v, Id::new(), &[vorschlag("Energie", "E")], VON_MCP, None).is_err());
}

#[test]
fn taking_one_after_another_finds_the_others_anew() {
    let (_d, v, id) = vault_mit_notiz(TEXT);
    let a = vorschlagen(
        &v,
        id,
        &[
            vorschlag("Energie", "Ruheenergie"),
            vorschlag("träge", "träge."),
        ],
        VON_MCP,
        None,
    )
    .unwrap();
    let erste = annehmen(&v, id, Some(&a.ids[..1]), TEXT).unwrap();
    assert_eq!(
        erste.ersetzungen,
        [Ersetzung {
            id: a.ids[0],
            von: 4,
            bis: 11,
            ersatz: "Ruheenergie".into()
        }]
    );
    assert!(erste.text.starts_with("Die Ruheenergie ist"));
    // The editor saves; the second one is found in the new text.
    let l = liste(&v, id, Some(&erste.text)).unwrap();
    assert_eq!(l.eintraege[0].status, Status::Angenommen);
    assert!(l.eintraege[0].entschieden_am.is_some());
    assert_eq!(l.eintraege[1].status, Status::Offen);
    let zweite = annehmen(&v, id, Some(&a.ids[1..]), &erste.text).unwrap();
    assert!(zweite.text.contains("träge.."));
    // Taken twice is skipped, not applied twice.
    let nochmal = annehmen(&v, id, Some(&a.ids[1..]), &zweite.text).unwrap();
    assert!(nochmal.ersetzungen.is_empty());
    assert_eq!(nochmal.uebersprungen[0].grund, "Schon angenommen.");
    assert!(annehmen(&v, id, Some(&[Id::new()]), TEXT).is_err());
}

#[test]
fn taking_all_works_on_one_text_and_leaves_overlaps() {
    let (_d, v, id) = vault_mit_notiz(TEXT);
    let a = vorschlagen(
        &v,
        id,
        &[vorschlag("ist träge", "bleibt träge")],
        VON_MCP,
        None,
    )
    .unwrap();
    let b = vorschlagen(
        &v,
        id,
        &[vorschlag("träge.", "träge!"), vorschlag("Energie", "E")],
        VON_MCP,
        None,
    )
    .unwrap();
    kommentieren(
        &v,
        id,
        &NeuerKommentar {
            anker: None,
            text: "Schöner Absatz.".into(),
        },
        VON_MCP,
        None,
    )
    .unwrap();
    let alle = annehmen(&v, id, None, TEXT).unwrap();
    // In order of the text, positions in the text before.
    let ids: Vec<Id> = alle.ersetzungen.iter().map(|e| e.id).collect();
    assert_eq!(ids, [b.ids[1], a.ids[0]]);
    assert_eq!(alle.uebersprungen.len(), 1);
    assert_eq!(alle.uebersprungen[0].id, b.ids[0]);
    assert_eq!(
        alle.text,
        "Die E ist $E = mc^2$. Die Masse bleibt träge.\nDie Masse ist schwer.\n"
    );
    // The skipped one is looked for again in the new text, where it still fits once.
    let l = liste(&v, id, Some(&alle.text)).unwrap();
    let rest = l.eintraege.iter().find(|e| e.id == b.ids[0]).unwrap();
    assert_eq!(rest.status, Status::Offen);
    let danach = annehmen(&v, id, None, &alle.text).unwrap();
    assert!(danach.text.contains("bleibt träge!"));
    // The comment stays open, comments are no changes.
    assert_eq!(liste(&v, id, Some(&danach.text)).unwrap().offen, 1);
}

#[test]
fn refusing_answering_and_taking_back_are_events() {
    let (_d, v, id) = vault_mit_notiz(TEXT);
    let a = vorschlagen(&v, id, &[vorschlag("Energie", "E")], VON_MCP, None).unwrap();
    let vid = a.ids[0];
    antworten(&v, id, vid, "Warum kürzer?", VON_NUTZER).unwrap();
    antworten(&v, id, vid, "Weil E üblich ist.", VON_MCP).unwrap();
    assert!(antworten(&v, id, vid, " ", VON_NUTZER).is_err());
    assert!(antworten(&v, id, Id::new(), "x", VON_NUTZER).is_err());
    entscheiden(&v, id, vid, Entscheidung::Ablehnen).unwrap();
    let e = liste(&v, id, None).unwrap().eintraege.remove(0);
    assert_eq!(e.status, Status::Abgelehnt);
    assert_eq!(e.antworten.len(), 2);
    assert_eq!(
        (e.antworten[0].von.as_str(), e.antworten[1].von.as_str()),
        ("nutzer", "mcp")
    );
    // Refused by mistake: open again, and it can be taken.
    entscheiden(&v, id, vid, Entscheidung::Zuruecknehmen).unwrap();
    assert_eq!(liste(&v, id, None).unwrap().offen, 1);
    let t = annehmen(&v, id, None, TEXT).unwrap();
    assert_eq!(t.ersetzungen.len(), 1);
    // Taken back after taking: open again (the editor puts the old text back).
    entscheiden(&v, id, vid, Entscheidung::Zuruecknehmen).unwrap();
    assert_eq!(
        liste(&v, id, None).unwrap().eintraege[0].status,
        Status::Offen
    );

    let k = kommentieren(
        &v,
        id,
        &NeuerKommentar {
            anker: Some(Anker::neu("träge", None, None)),
            text: "Hier fehlt die Definition.".into(),
        },
        VON_MCP,
        None,
    )
    .unwrap();
    entscheiden(&v, id, k.ids[0], Entscheidung::Ablehnen).unwrap();
    let l = liste(&v, id, None).unwrap();
    let kom = l.eintraege.iter().find(|e| e.id == k.ids[0]).unwrap();
    assert_eq!(
        (kom.art, kom.status),
        (Eintragsart::Kommentar, Status::Erledigt)
    );
    let err = entscheiden(&v, id, k.ids[0], Entscheidung::Ablehnen).unwrap_err();
    assert_eq!(err.to_string(), "Schon erledigt.");
    assert!(kommentieren(
        &v,
        id,
        &NeuerKommentar {
            anker: None,
            text: String::new()
        },
        VON_MCP,
        None
    )
    .unwrap_err()
    .to_string()
    .contains("`text` ist leer"));
}

#[test]
fn only_open_or_outdated_suggestions_can_be_refused() {
    let (_d, v, id) = vault_mit_notiz(TEXT);
    let a = vorschlagen(
        &v,
        id,
        &[vorschlag("Energie", "E"), vorschlag("schwer", "träge")],
        VON_MCP,
        None,
    )
    .unwrap();
    // Taken: its text is in the note, the list must not say refused.
    let t = annehmen(&v, id, Some(&a.ids[..1]), TEXT).unwrap();
    assert_eq!(t.ersetzungen.len(), 1);
    let err = entscheiden(&v, id, a.ids[0], Entscheidung::Ablehnen).unwrap_err();
    assert_eq!(err.to_string(), "Schon angenommen.");
    let status = |zu: Id| {
        liste(&v, id, None)
            .unwrap()
            .eintraege
            .into_iter()
            .find(|e| e.id == zu)
            .unwrap()
            .status
    };
    assert_eq!(status(a.ids[0]), Status::Angenommen);
    // Taken back first, then it can be refused.
    entscheiden(&v, id, a.ids[0], Entscheidung::Zuruecknehmen).unwrap();
    entscheiden(&v, id, a.ids[0], Entscheidung::Ablehnen).unwrap();
    assert_eq!(status(a.ids[0]), Status::Abgelehnt);
    let err = entscheiden(&v, id, a.ids[0], Entscheidung::Ablehnen).unwrap_err();
    assert_eq!(err.to_string(), "Schon abgelehnt.");

    // Outdated (its text is gone from the note): still refusable.
    let s = notizen::lesen(&v, id).unwrap();
    notizen::speichern(&v, id, "Ganz anderer Text.\n", &s.stand).unwrap();
    assert_eq!(status(a.ids[1]), Status::Veraltet);
    entscheiden(&v, id, a.ids[1], Entscheidung::Ablehnen).unwrap();
    assert_eq!(status(a.ids[1]), Status::Abgelehnt);
}

#[test]
fn taking_in_the_file_checks_the_state_like_saving() {
    let (_d, v, id) = vault_mit_notiz(TEXT);
    let a = vorschlagen(&v, id, &[vorschlag("Energie", "E")], VON_MCP, None).unwrap();
    let stand = notizen::lesen(&v, id).unwrap().stand;
    let alt = annehmen_gespeichert(&v, id, None, "0000000000000000").unwrap();
    assert!(matches!(
        alt.gespeichert,
        NotizGespeichert::Geaendert { .. }
    ));
    assert_eq!(liste(&v, id, None).unwrap().offen, 1);

    let ok = annehmen_gespeichert(&v, id, None, &stand).unwrap();
    let NotizGespeichert::Ok { stand: neu, .. } = ok.gespeichert else {
        panic!("{:?}", ok.gespeichert);
    };
    let seite = notizen::lesen(&v, id).unwrap();
    assert!(seite.text.starts_with("Die E ist"));
    assert_eq!(seite.stand, neu);
    assert_eq!(liste(&v, id, None).unwrap().eintraege[0].id, a.ids[0]);
    assert_eq!(
        liste(&v, id, None).unwrap().eintraege[0].status,
        Status::Angenommen
    );
}

#[test]
fn events_are_logs_per_device_with_sorted_keys_and_other_notes_stay_apart() {
    let (d, v, id) = vault_mit_notiz(TEXT);
    v.set_device("tower").unwrap();
    let a = vorschlagen(
        &v,
        id,
        &[mit_kontext("Masse ist", "Die ", " träge", "Masse bleibt")],
        VON_MCP,
        None,
    )
    .unwrap();
    assert!(a.pfad.starts_with("notizen-vorschlaege/tower-"));
    let zeile = std::fs::read_to_string(&a.datei).unwrap();
    let ev: Value = serde_json::from_str(zeile.trim()).unwrap();
    assert_eq!(ev["art"], "vorschlag");
    assert_eq!(ev["anker"]["davor"], "Die ");
    assert_eq!(ev["sorte"], "korrektur");
    assert_eq!(ev["geraet"], "tower");
    assert!(zeile.find("\"anker\"").unwrap() < zeile.find("\"art\"").unwrap());

    // Another device decides; a broken line costs only itself.
    v.set_device("surface").unwrap();
    entscheiden(&v, id, a.ids[0], Entscheidung::Ablehnen).unwrap();
    std::fs::write(
        d.path().join("notizen-vorschlaege/surface-2000-01.jsonl"),
        "{\"art\":\"abgel",
    )
    .unwrap();
    let andere = notizen::anlegen(&v, "Andere", None, &[], &[]).unwrap();
    assert!(liste(&v, andere.id, None).unwrap().eintraege.is_empty());
    let l = liste(&v, id, None).unwrap();
    assert_eq!(l.eintraege[0].status, Status::Abgelehnt);
    assert_eq!(l.unlesbar, 1);
    // The notes area does not see the folder.
    assert_eq!(notizen::liste(&v).unwrap().kaputt.len(), 0);
}

#[test]
fn md_dateipfad_kommentare_anlegen_antworten_erledigen_ohne_datei_zu_aendern() {
    let (d, v, notiz_id) = vault_mit_notiz(TEXT);
    // Optional .md file on disk: must stay untouched.
    let md_disk = d.path().join("Physik/Mechanik.md");
    std::fs::create_dir_all(md_disk.parent().unwrap()).unwrap();
    let md_text = "Die Kraft ist $F = ma$.\nDie Masse ist träge.\nDie Masse ist schwer.\n";
    std::fs::write(&md_disk, md_text).unwrap();

    let ziel = Ziel::datei("Physik\\Mechanik.md").unwrap();
    assert_eq!(ziel, Ziel::Datei("Physik/Mechanik.md".into()));
    let ziel_alt = Ziel::datei("./Physik/Mechanik.md").unwrap();
    assert_eq!(ziel, ziel_alt);

    // Create anchored comment with context on the .md path.
    let k = NeuerKommentar {
        anker: Some(Anker::neu("Die Masse ist", Some("\n"), Some(" schwer"))),
        text: "Hier träge vs. schwer klarer abgrenzen.".into(),
    };
    let a = kommentieren_fuer(&v, &ziel, Some(md_text), &k, VON_NUTZER, None).unwrap();
    assert_eq!(a.ids.len(), 1);
    assert!(a.pfad.starts_with("notizen-vorschlaege/"));

    // The .md file itself is untouched.
    assert_eq!(std::fs::read_to_string(&md_disk).unwrap(), md_text);

    // List computes exact UTF-16 position and line number (line 3).
    let l = liste_fuer(&v, &ziel, Some(md_text)).unwrap();
    assert_eq!(l.notiz, "Physik/Mechanik.md");
    assert_eq!(l.offen, 1);
    assert_eq!(l.eintraege.len(), 1);
    let e = &l.eintraege[0];
    assert_eq!(e.art, Eintragsart::Kommentar);
    assert_eq!(e.von, VON_NUTZER);
    assert_eq!(e.status, Status::Offen);
    let st = e.stelle.expect("Anker sollte gefunden werden");
    assert_eq!(st.zeile, 3);
    assert_eq!(
        &md_text.encode_utf16().collect::<Vec<_>>()[st.von as usize..st.bis as usize],
        "Die Masse ist"
            .encode_utf16()
            .collect::<Vec<_>>()
            .as_slice()
    );

    // Reply in thread (user + tutor).
    antworten_fuer(&v, &ziel, e.id, "Guter Punkt, ergänze ich.", VON_NUTZER).unwrap();
    antworten_fuer(&v, &ziel, e.id, "Äquivalenzprinzip erwähnen.", VON_TUTOR).unwrap();
    let l = liste_fuer(&v, &ziel, Some(md_text)).unwrap();
    assert_eq!(l.eintraege[0].antworten.len(), 2);
    assert_eq!(l.eintraege[0].antworten[0].von, VON_NUTZER);
    assert_eq!(l.eintraege[0].antworten[1].von, VON_TUTOR);

    // Resolve and reopen.
    entscheiden_fuer(&v, &ziel, e.id, Entscheidung::Ablehnen).unwrap();
    let l = liste_fuer(&v, &ziel, Some(md_text)).unwrap();
    assert_eq!(l.offen, 0);
    assert_eq!(l.eintraege[0].status, Status::Erledigt);

    entscheiden_fuer(&v, &ziel, e.id, Entscheidung::Zuruecknehmen).unwrap();
    let l = liste_fuer(&v, &ziel, Some(md_text)).unwrap();
    assert_eq!(l.offen, 1);
    assert_eq!(l.eintraege[0].status, Status::Offen);

    // Outdated if the anchor disappears from the current text.
    let l_alt = liste_fuer(&v, &ziel, Some("Ganz anderer Text.\n")).unwrap();
    assert_eq!(l_alt.eintraege[0].status, Status::Veraltet);
    assert!(l_alt.eintraege[0].stelle.is_none());

    // Existing note IDs remain completely compatible and isolated from .md path comments.
    assert!(liste(&v, notiz_id, None).unwrap().eintraege.is_empty());
    let nk = kommentieren(
        &v,
        notiz_id,
        &NeuerKommentar {
            anker: Some(Anker::neu("Energie", None, None)),
            text: "Notiz-Kommentar".into(),
        },
        VON_NUTZER,
        None,
    )
    .unwrap();
    assert_eq!(liste(&v, notiz_id, None).unwrap().eintraege.len(), 1);
    assert_eq!(
        liste(&v, notiz_id, None).unwrap().eintraege[0].id,
        nk.ids[0]
    );
    assert_eq!(
        liste_fuer(&v, &ziel, Some(md_text))
            .unwrap()
            .eintraege
            .len(),
        1
    );
}

#[test]
fn ziel_pfad_normierung_weist_ungueltige_pfade_ab_und_trennt_ids() {
    let id = Id::new();
    assert_eq!(
        Ziel::aus_schluessel(&id.to_string()).unwrap(),
        Ziel::Notiz(id)
    );
    assert_eq!(
        Ziel::aus_schluessel("01JXYZ/Physik/Mechanik.md").unwrap(),
        Ziel::Datei("01JXYZ/Physik/Mechanik.md".into())
    );
    assert_eq!(
        Ziel::aus_schluessel("  ./ordner\\notiz.MD ").unwrap(),
        Ziel::Datei("ordner/notiz.MD".into())
    );

    for schlecht in [
        "",
        "   ",
        "../geheim.md",
        "a/../b.md",
        "/etc/x.md",
        "  /etc/x.md",
        "\\etc\\x.md",
        "//server/share/x.md",
        "\\\\server\\share\\x.md",
        "C:\\geheim\\x.md",
        "C:/geheim/x.md",
        "C:geheim.md",
        "file:///etc/x.md",
        "bild.png",
        "kaputt",
        "a\0b.md",
    ] {
        assert!(
            Ziel::aus_schluessel(schlecht).is_err(),
            "{schlecht:?} sollte abgelehnt werden"
        );
    }

    // Even direct construction of Ziel::Datei cannot escape the vault when reading from disk.
    let (_d, v, _) = vault_mit_notiz(TEXT);
    assert!(liste_fuer(&v, &Ziel::Datei("C:\\geheim\\x.md".into()), None).is_err());
    assert!(liste_fuer(&v, &Ziel::Datei("/etc/passwd.md".into()), None).is_err());
}

#[test]
fn ziel_text_rejects_oversized_file() {
    let (_d, v, _) = vault_mit_notiz(TEXT);
    let pfad = v.path("notizen/gross.md");
    std::fs::write(&pfad, vec![b'a'; crate::lesen::MAX_BYTES as usize + 1]).unwrap();
    assert!(liste_fuer(&v, &Ziel::datei("notizen/gross.md").unwrap(), None).is_err());
}

#[cfg(unix)]
#[test]
fn ziel_text_rejects_symlink_escaping_vault() {
    use std::os::unix::fs::symlink;
    let (_d, v, _) = vault_mit_notiz(TEXT);
    let aussen = tempfile::tempdir().unwrap();
    let geheim = aussen.path().join("geheim.md");
    std::fs::write(&geheim, "geheimer Text\n").unwrap();
    symlink(&geheim, v.path("notizen/raus.md")).unwrap();
    assert!(liste_fuer(&v, &Ziel::datei("notizen/raus.md").unwrap(), None).is_err());
}
