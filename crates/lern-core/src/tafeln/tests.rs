use super::*;
use crate::objekte::Typ;
use serde_json::json;

fn jetzt() -> DateTime<FixedOffset> {
    DateTime::parse_from_rfc3339("2026-11-09T18:00:00+01:00").unwrap()
}

/// A vault with one topic and one node, their IDs.
fn vault() -> (tempfile::TempDir, Vault, String, String) {
    let dir = tempfile::tempdir().unwrap();
    let v = Vault::init(dir.path()).unwrap();
    let fach = objekte::create(&v, Typ::Fach, "Optik", None).unwrap().id();
    let thema = objekte::create(&v, Typ::Thema, "Beugung", fach).unwrap();
    let knoten = objekte::create(&v, Typ::Knoten, "Gitterformel", None).unwrap();
    let (t, k) = (thema.id().unwrap(), knoten.id().unwrap());
    (dir, v, t.to_string(), k.to_string())
}

fn neu_html(v: &Vault, html: &str) -> Result<Neu> {
    neu(v, "Tafel", Quelle::Html(html), None, &[], jetzt())
}

const SEITE: &str = "<!doctype html>\r\n<html><head><style>.f { color: var(--accent) }</style></head>\r\n<body><p class=\"f\">$d \\sin\\theta = m\\lambda$</p>\r\n<input id=\"m\" type=\"range\" min=\"1\" max=\"3\">\r\n<script>\r\nconst m = document.getElementById(\"m\")\r\n</script>\r\n<SCRIPT type=\"text/javascript\">m.addEventListener(\"input\", () => {})</SCRIPT>\r\n</body></html>\r\n";

#[test]
fn a_tafel_is_written_as_a_whole_read_and_listed() {
    let (_d, v, thema, knoten) = vault();
    let n = neu(
        &v,
        "  Beugung am Gitter ",
        Quelle::Html(SEITE),
        Some(thema.as_str()),
        std::slice::from_ref(&knoten),
        jetzt(),
    )
    .unwrap();
    assert!(!v.path(ORDNER).exists(), "a dry run writes nothing");
    let t = schreiben(&v, &n).unwrap();
    assert_eq!(t.titel, "Beugung am Gitter");
    assert_eq!(t.ordner, format!("tafeln/{}-beugung-am-gitter", t.id));
    assert_eq!(t.erstellt, "2026-11-09T18:00:00+01:00");

    let ordner = v.root().join(&t.ordner);
    let doc = frontmatter::read(&ordner.join(DATEI)).unwrap();
    assert_eq!(doc.get_str("typ"), Some("tafel"));
    assert_eq!(doc.get_str("id"), Some(t.id.as_str()));
    assert_eq!(doc.meta.get("schema").and_then(Value::as_u64), Some(1));
    assert_eq!(doc.get_str("thema"), Some(thema.as_str()));
    assert!(!doc.body.contains("<script") && !doc.body.contains("<SCRIPT"));
    assert!(!doc.body.contains('\r'), "LF only");
    assert!(doc.body.contains("<style>") && doc.body.contains("type=\"range\""));
    let js = std::fs::read_to_string(ordner.join(SKRIPT)).unwrap();
    assert_eq!(
        js,
        "const m = document.getElementById(\"m\")\n;\nm.addEventListener(\"input\", () => {})\n"
    );
    // Nothing of the building folder is left over.
    let namen: Vec<_> = std::fs::read_dir(v.path(ORDNER)).unwrap().collect();
    assert_eq!(namen.len(), 1);

    let inhalt = lesen(&v, &t.id).unwrap();
    assert_eq!(inhalt.tafel, t);
    assert_eq!(inhalt.html, doc.body);
    assert_eq!(inhalt.skript, Some(ordner.join(SKRIPT)));

    // ULIDs of one millisecond are in random order.
    std::thread::sleep(std::time::Duration::from_millis(2));
    let spaeter = schreiben(&v, &neu_html(&v, "<p>Zweite</p>").unwrap()).unwrap();
    let alle = liste(&v, None).unwrap();
    assert_eq!(
        alle.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
        [spaeter.id.as_str(), t.id.as_str()],
        "newest first"
    );
    assert_eq!(liste(&v, Some(thema.as_str())).unwrap(), vec![t.clone()]);
    assert!(liste(&v, Some(knoten.as_str())).unwrap().is_empty());
    assert_eq!(pruefe(&v).unwrap().1, Vec::new(), "lern pruefe passes");
}

#[test]
fn a_page_without_script_has_no_script_file() {
    let (_d, v, _, _) = vault();
    let t = schreiben(&v, &neu_html(&v, "<p>Nur Text</p>").unwrap()).unwrap();
    assert!(!v.root().join(&t.ordner).join(SKRIPT).exists());
    assert_eq!(lesen(&v, &t.id).unwrap().skript, None);
    assert_eq!(lesen(&v, &t.id).unwrap().html, "<p>Nur Text</p>\n");
}

#[test]
fn nothing_may_load_from_outside() {
    let (_d, v, _, _) = vault();
    for (html, grund) in [
        (
            "<script src=\"https://cdn.x/k.js\"></script>",
            "<script src",
        ),
        ("<script src=kit.js></script>", "<script src"),
        ("<img src=\"anhang/bild.png\">", "`src=`"),
        ("<a href=\"https://de.wikipedia.org\">W</a>", "`href=`"),
        ("<a href=\"javascript:f()\">W</a>", "`href=`"),
        ("<link rel=\"stylesheet\" href=\"x.css\">", "`href=`"),
        ("<svg><image xlink:href=\"bild.png\"/></svg>", "`href=`"),
        ("<style>@import 'x.css';</style>", "@import"),
        (
            "<div style=\"background: url(bild.png)\"></div>",
            "`url(…)`",
        ),
        ("<iframe srcdoc=\"<p>x</p>\"></iframe>", "<iframe"),
        ("<meta http-equiv=\"refresh\" content=\"0\">", "http-equiv"),
        ("<p>Siehe https://example.org</p>", "https://example.org"),
        ("<script>fetch(\"/daten\")</script>", "`fetch` (Netzwerk)"),
        ("<script>window.fetch ('/x')</script>", "`fetch` (Netzwerk)"),
        (
            "<script>new WebSocket(u)</script>",
            "`WebSocket` (Netzwerk)",
        ),
        (
            "<script>import('./m.js')</script>",
            "`import` (Nachladen von Code)",
        ),
        // The sandbox check of the applets (`applet.sandbox`) holds for tafeln too.
        (
            "<script>new Function(\"a\", \"b\")</script>",
            "`new Function` (eval)",
        ),
        ("<script>eval(t)</script>", "`eval` (eval)"),
        (
            "<script>localStorage.x = 1</script>",
            "`localStorage` (Speicher)",
        ),
        ("<script>new Worker(u)</script>", "`Worker` (Worker)"),
        (
            "<script>window.open(u)</script>",
            "`window.open` (neue Fenster)",
        ),
        (
            "<script>\nlet a = 1;\nlet c = document.cookie</script>",
            "Zeile 2",
        ),
        ("<script>const u = 'wss://x.org'</script>", "wss://x.org"),
        ("<button onclick=\"f()\">Los</button>", "`onclick=`"),
        ("<input type=range\n  oninput = \"f()\">", "`oninput=`"),
        ("<script>let a = 1", "</script>"),
    ] {
        let e = neu_html(&v, html).unwrap_err().to_string();
        assert!(e.contains(grund), "{html}: {e}");
    }
    for html in [
        "<svg xmlns=\"http://www.w3.org/2000/svg\" xmlns:xlink=\"http://www.w3.org/1999/xlink\"><defs><linearGradient id=\"g\"/></defs><rect fill=\"url(#g)\"/><use href=\"#g\"/></svg>",
        "<img src=\"data:image/png;base64,iVBORw0KGgo=\" alt=\"Skizze\">",
        "<a href=\"#oben\">nach oben</a> <a href=\"\">leer</a>",
        "<p>Elektron = Teilchen, Photon und Neutron, on = off, Option</p><select><option value=\"1\">eins</option></select>",
        "<script>const ns = \"http://www.w3.org/2000/svg\"; const prefetch = 1; el.addEventListener(\"input\", f); el.dataset.onload = 1</script>",
    ] {
        assert!(neu_html(&v, html).is_ok(), "{html}: {:?}", neu_html(&v, html).err());
    }
}

#[test]
fn title_size_and_references_are_checked() {
    let (_d, v, thema, knoten) = vault();
    let titel = |t: &str| neu(&v, t, Quelle::Html("<p>x</p>"), None, &[], jetzt());
    assert!(titel(" ").unwrap_err().to_string().contains("`titel`"));
    assert!(titel("Zwei\nZeilen").is_err());
    assert!(titel(&"a".repeat(201)).is_err());
    assert!(titel(&"ä".repeat(200)).is_ok());

    let gross = format!("<p>{}</p>", "x".repeat(MAX_BYTES));
    assert!(neu_html(&v, &gross)
        .unwrap_err()
        .to_string()
        .contains("512 KB"));
    // Written and checked count alike, frontmatter included: what is saved can be shown.
    let knapp = format!("<p>{}</p>", "x".repeat(MAX_BYTES - 7 - 50));
    let e = neu_html(&v, &knapp).unwrap_err().to_string();
    assert!(e.contains("mit Metadaten") && e.contains("512 KB"), "{e}");
    let passt = format!("<p>{}</p>", "x".repeat(MAX_BYTES - 7 - 1000));
    let t = schreiben(&v, &neu_html(&v, &passt).unwrap()).unwrap();
    assert!(lesen(&v, &t.id).is_ok());
    assert_eq!(pruefe(&v).unwrap().1, Vec::new());
    assert!(neu_html(&v, " \n").is_err());

    let falsch = neu(
        &v,
        "T",
        Quelle::Html("<p>x</p>"),
        Some(knoten.as_str()),
        &[],
        jetzt(),
    )
    .unwrap_err();
    assert!(falsch.to_string().contains("kein Thema"), "{falsch}");
    let fehlt = neu(
        &v,
        "T",
        Quelle::Html("<p>x</p>"),
        None,
        &["01JC8Z5Q6V3T9X0M2K4N7R8S1A".into()],
        jetzt(),
    );
    assert!(fehlt.unwrap_err().to_string().contains("kein Knoten"));
    assert!(neu(&v, "T", Quelle::Html("<p>x</p>"), None, &[thema], jetzt()).is_err());
    assert!(neu(
        &v,
        "T",
        Quelle::Html("<p>x</p>"),
        None,
        &vec![knoten; 21],
        jetzt()
    )
    .is_err());
}

#[test]
fn a_broken_tafel_is_reported_and_not_shown() {
    let (_d, v, _, _) = vault();
    let t = schreiben(
        &v,
        &neu_html(&v, "<p>x</p><script>let a = 1</script>").unwrap(),
    )
    .unwrap();
    let ordner = v.root().join(&t.ordner);
    let datei = ordner.join(DATEI);
    let text = std::fs::read_to_string(&datei).unwrap();
    std::fs::write(
        &datei,
        format!("{text}<script>fetch('https://x.org')</script>\n"),
    )
    .unwrap();

    let (dateien, befunde) = pruefe(&v).unwrap();
    assert_eq!(dateien, vec![datei.clone()]);
    let texte: Vec<&str> = befunde.iter().map(|(_, b)| b.text.as_str()).collect();
    assert!(
        texte
            .iter()
            .any(|t| t.contains("Skripte stehen in tafel.js")),
        "{texte:?}"
    );
    assert!(
        texte.iter().any(|t| t.contains("https://x.org")),
        "{texte:?}"
    );
    assert!(befunde
        .iter()
        .all(|(d, b)| *d == datei && b.schwere == crate::lektion::Schwere::Fehler));
    let e = lesen(&v, &t.id).unwrap_err().to_string();
    assert!(e.contains("besteht die Prüfung nicht"), "{e}");

    // A folder whose name does not start with its ID, and one without tafel.md.
    std::fs::write(&datei, text.replace(&t.id, "01JC8Z5Q6V3T9X0M2K4N7R8S1A")).unwrap();
    std::fs::create_dir_all(v.path(ORDNER).join("leer")).unwrap();
    let texte: Vec<String> = pruefe(&v)
        .unwrap()
        .1
        .into_iter()
        .map(|(_, b)| b.text)
        .collect();
    assert!(texte.iter().any(|t| t.contains("`id`")), "{texte:?}");
    assert!(
        texte.iter().any(|t| t.contains("tafel.md fehlt")),
        "{texte:?}"
    );
    assert_eq!(
        liste(&v, None).unwrap().len(),
        1,
        "the one without tafel.md is left out"
    );
}

#[test]
fn location_and_top_in_script_warn_but_do_not_refuse() {
    let (_d, v, _, _) = vault();
    let html =
        "<p>Tafel</p><script>\nlocation.href = '#';\ntop.window;\nconst locations = 1;\n</script>";
    let n = neu_html(&v, html).expect("neu allows location and top");
    let t = schreiben(&v, &n).unwrap();
    // lesen succeeds despite warnings
    let inhalt = lesen(&v, &t.id).expect("lesen succeeds with warnings");
    assert_eq!(inhalt.tafel.id, t.id);

    let (dateien, befunde) = pruefe(&v).unwrap();
    assert_eq!(dateien.len(), 1);
    let warnungen: Vec<_> = befunde
        .iter()
        .filter(|(_, b)| b.schwere == crate::lektion::Schwere::Warnung)
        .collect();
    assert_eq!(warnungen.len(), 2, "{warnungen:?}");
    assert!(warnungen[0].0.ends_with(SKRIPT));
    assert_eq!(warnungen[0].1.zeile, Some(1));
    assert!(warnungen[0].1.text.contains("location"));
    assert!(warnungen[1].0.ends_with(SKRIPT));
    assert_eq!(warnungen[1].1.zeile, Some(2));
    assert!(warnungen[1].1.text.contains("top."));
}

#[test]
fn an_unknown_id_is_no_tafel() {
    let (_d, v, thema, _) = vault();
    for id in [
        "",
        "../applets",
        "01JC8Z5Q6V3T9X0M2K4N7R8S1A",
        thema.as_str(),
    ] {
        let e = lesen(&v, id).unwrap_err().to_string();
        assert!(e.contains("Keine Tafel"), "{id}: {e}");
    }
}

#[test]
fn the_search_finds_a_tafel() {
    let (_d, v, _, _) = vault();
    let html = "<p>Interferenzmaxima</p>";
    let t = schreiben(
        &v,
        &neu(&v, "Gitter", Quelle::Html(html), None, &[], jetzt()).unwrap(),
    )
    .unwrap();
    let mut idx = crate::index::Index::open(&v).unwrap();
    idx.refresh().unwrap();
    let treffer = idx.search("Interferenzmaxima", 5).unwrap();
    assert_eq!(treffer[0].typ.as_deref(), Some("tafel"));
    assert_eq!(treffer[0].id.as_deref(), Some(t.id.as_str()));
    assert_eq!(treffer[0].pfad, format!("{}/tafel.md", t.ordner));
}

/// A small template of the tests (synthetic): steps one below the other, built by its script.
fn vorlage(v: &Vault) -> PathBuf {
    let o = v.path(VORLAGEN).join("schritte");
    std::fs::create_dir_all(&o).unwrap();
    std::fs::write(
        o.join(VORLAGE_HTML),
        "<ol id=\"liste\"></ol>\n<script>\nconst liste = document.getElementById(\"liste\");\nfor (const s of window.__TAFEL_DATEN__.schritte) {\n  const li = document.createElement(\"li\");\n  li.textContent = s;\n  liste.appendChild(li);\n}\nrenderMathInElement(liste);\n</script>\n",
    )
    .unwrap();
    std::fs::write(
        o.join(VORLAGE_SCHEMA),
        r#"{"additionalProperties": false, "properties": {"schritte": {"items": {"examples": ["$E = mc^2$"], "type": "string"}, "minItems": 1, "type": "array"}}, "required": ["schritte"], "title": "Schritte untereinander", "type": "object"}"#,
    )
    .unwrap();
    o
}

fn aus_vorlage(v: &Vault, key: &str, daten: &serde_json::Value) -> Result<Neu> {
    neu(
        v,
        "Herleitung",
        Quelle::Vorlage { key, daten },
        None,
        &[],
        jetzt(),
    )
}

#[test]
fn a_tafel_from_a_template_keeps_markup_script_and_data() {
    let (_d, v, _, _) = vault();
    vorlage(&v);
    let daten = json!({"schritte": ["$a$", "$b$"]});
    let t = schreiben(&v, &aus_vorlage(&v, "schritte", &daten).unwrap()).unwrap();
    assert_eq!(t.vorlage.as_deref(), Some("schritte"));
    let ordner = v.root().join(&t.ordner);
    assert_eq!(
        std::fs::read_to_string(ordner.join(DATEN)).unwrap(),
        "{\n  \"schritte\": [\n    \"$a$\",\n    \"$b$\"\n  ]\n}\n"
    );
    let doc = frontmatter::read(&ordner.join(DATEI)).unwrap();
    assert_eq!(doc.get_str("vorlage"), Some("schritte"));
    let inhalt = lesen(&v, &t.id).unwrap();
    assert_eq!(inhalt.daten, Some(daten));
    assert_eq!(inhalt.html, "<ol id=\"liste\"></ol>\n\n");
    let js = std::fs::read_to_string(inhalt.skript.unwrap()).unwrap();
    assert!(
        js.starts_with("const liste") && js.contains("__TAFEL_DATEN__"),
        "{js}"
    );
    assert_eq!(pruefe(&v).unwrap().1, Vec::new(), "lern pruefe passes");
    assert_eq!(
        liste(&v, None).unwrap()[0].vorlage.as_deref(),
        Some("schritte")
    );

    // The tafel stays as it was shown, also without its template; without its data it is broken.
    std::fs::remove_dir_all(v.path(VORLAGEN)).unwrap();
    assert!(lesen(&v, &t.id).is_ok());
    std::fs::remove_file(ordner.join(DATEN)).unwrap();
    let e = lesen(&v, &t.id).unwrap_err().to_string();
    assert!(e.contains("gehört daten.json dazu"), "{e}");
}

#[test]
fn data_that_do_not_fit_the_template_are_refused_with_place_and_example() {
    let (_d, v, _, _) = vault();
    vorlage(&v);
    let e = aus_vorlage(&v, "schritte", &json!({"schritte": ["a", 3]}))
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("`daten.schritte[1]`: erwartet Text, gefunden Zahl 3. Beispiel: \"$E = mc^2$\""),
        "{e}"
    );
    let e = aus_vorlage(&v, "schritte", &json!({"x": 1}))
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("`daten.schritte` fehlt") && e.contains("`daten.x` gibt es"),
        "{e}"
    );
    for key in ["gibt-es-nicht", "../tafeln", ""] {
        let e = aus_vorlage(&v, key, &json!({})).unwrap_err().to_string();
        assert!(e.contains("Keine Vorlage"), "{key}: {e}");
    }
    assert!(!v.path(ORDNER).exists(), "nothing written");
    let alle = vorlagen(&v).unwrap();
    assert_eq!(alle.len(), 1);
    assert_eq!(alle[0].key, "schritte");
    assert_eq!(alle[0].schema["title"], "Schritte untereinander");
}

#[test]
fn a_broken_template_is_reported_and_not_used() {
    let (_d, v, _, _) = vault();
    let o = vorlage(&v);
    std::fs::write(
        o.join(VORLAGE_SCHEMA),
        r#"{"type": "object", "properties": {"x": {"type": "string", "pattern": "^a"}}}"#,
    )
    .unwrap();
    std::fs::write(
        o.join(VORLAGE_HTML),
        "<img src=\"bild.png\"><script>let a</script>",
    )
    .unwrap();
    std::fs::create_dir_all(v.path(VORLAGEN).join("Gross")).unwrap();

    let (dateien, befunde) = pruefe(&v).unwrap();
    assert_eq!(dateien.len(), 2);
    let bei = |datei: &str, text: &str| {
        befunde
            .iter()
            .any(|(d, b)| d.ends_with(datei) && b.text.contains(text))
    };
    assert!(
        bei("schritte/schema.json", "`pattern` kennt der Code nicht"),
        "{befunde:?}"
    );
    assert!(bei("schritte/vorlage.html", "`src=`"), "{befunde:?}");
    assert!(bei("Gross/vorlage.html", "kein Key"), "{befunde:?}");
    assert!(bei("Gross/schema.json", "schema.json fehlt"), "{befunde:?}");

    let e = aus_vorlage(&v, "schritte", &json!({"x": "a"}))
        .unwrap_err()
        .to_string();
    assert!(e.contains("besteht die Prüfung nicht"), "{e}");
    assert!(vorlagen(&v).unwrap().is_empty());
}

fn kopiere(von: &std::path::Path, nach: &std::path::Path) {
    if von.is_dir() {
        std::fs::create_dir_all(nach).unwrap();
        for e in std::fs::read_dir(von).unwrap() {
            let e = e.unwrap();
            let ziel = nach.join(e.file_name());
            kopiere(&e.path(), &ziel);
        }
    } else {
        std::fs::copy(von, nach).unwrap();
    }
}

fn beispiel_vault() -> (tempfile::TempDir, Vault) {
    let dir = tempfile::tempdir().unwrap();
    let quelle = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../docs/beispiel/vault");
    kopiere(&quelle, dir.path());
    let v = Vault::init(dir.path()).unwrap();
    (dir, v)
}

#[test]
fn the_five_templates_are_valid_and_listed() {
    let (_d, v) = beispiel_vault();
    let keys: Vec<_> = vorlagen(&v).unwrap().into_iter().map(|v| v.key).collect();
    assert_eq!(
        keys,
        ["funktion", "herleitung", "skizze", "whiteboard", "zeiger"]
    );
    let (_, befunde) = pruefe(&v).unwrap();
    assert!(befunde.is_empty(), "all templates pass pruefe: {befunde:?}");
}

#[test]
fn template_funktion_valid_invalid_too_large() {
    let (_d, v) = beispiel_vault();

    // 1. Gültig
    let gut = json!({
        "titel": "Sinus",
        "formel": "$f(x) = a \\sin(b x)$",
        "x_min": -10.0,
        "x_max": 10.0,
        "funktionen": [
            {
                "ausdruck": "a * sin(b * x)",
                "bezeichnung": "f(x)",
                "farbe": "accent",
                "stil": "durchgezogen"
            }
        ],
        "regler": [
            {
                "name": "a",
                "titel": "Amplitude a",
                "min": 0,
                "max": 5,
                "wert": 1,
                "schritt": 0.1,
                "einheit": "m"
            }
        ]
    });
    let n = aus_vorlage(&v, "funktion", &gut).unwrap();
    let t = schreiben(&v, &n).unwrap();
    assert_eq!(t.vorlage.as_deref(), Some("funktion"));
    let inhalt = lesen(&v, &t.id).unwrap();
    assert_eq!(inhalt.daten, Some(gut));

    // 2. Ungültig: Pflichtfeld funktionen fehlt
    let e = aus_vorlage(&v, "funktion", &json!({}))
        .unwrap_err()
        .to_string();
    assert!(e.contains("`daten.funktionen` fehlt"), "{e}");

    // 2. Ungültig: falscher Typ im Ausdruck
    let e = aus_vorlage(&v, "funktion", &json!({"funktionen": [{"ausdruck": 123}]}))
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("`daten.funktionen[0].ausdruck`: erwartet Text"),
        "{e}"
    );

    // 2. Ungültig: unbekanntes Feld
    let e = aus_vorlage(
        &v,
        "funktion",
        &json!({"funktionen": [{"ausdruck": "x"}], "unbekannt": 1}),
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("`daten.unbekannt` gibt es"), "{e}");

    // 2. Ungültig: ungültige Farbe außerhalb Enum
    let e = aus_vorlage(
        &v,
        "funktion",
        &json!({"funktionen": [{"ausdruck": "x", "farbe": "neonpink"}]}),
    )
    .unwrap_err()
    .to_string();
    assert!(
        e.contains("`daten.funktionen[0].farbe`: erlaubt sind"),
        "{e}"
    );

    // 3. Zu groß: mehr als 4 Funktionen
    let zu_viele_f = json!({
        "funktionen": [
            {"ausdruck": "x"},
            {"ausdruck": "2*x"},
            {"ausdruck": "3*x"},
            {"ausdruck": "4*x"},
            {"ausdruck": "5*x"}
        ]
    });
    let e = aus_vorlage(&v, "funktion", &zu_viele_f)
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("`daten.funktionen`: 5 Einträge, höchstens 4"),
        "{e}"
    );

    // 3. Zu groß: mehr als 6 Regler
    let zu_viele_r = json!({
        "funktionen": [{"ausdruck": "x"}],
        "regler": [
            {"name": "a", "min": 0, "max": 1, "wert": 0},
            {"name": "b", "min": 0, "max": 1, "wert": 0},
            {"name": "c", "min": 0, "max": 1, "wert": 0},
            {"name": "d", "min": 0, "max": 1, "wert": 0},
            {"name": "e", "min": 0, "max": 1, "wert": 0},
            {"name": "f", "min": 0, "max": 1, "wert": 0},
            {"name": "g", "min": 0, "max": 1, "wert": 0}
        ]
    });
    let e = aus_vorlage(&v, "funktion", &zu_viele_r)
        .unwrap_err()
        .to_string();
    assert!(e.contains("`daten.regler`: 7 Einträge, höchstens 6"), "{e}");
}

#[test]
fn template_skizze_valid_and_invalid() {
    let (_d, v) = beispiel_vault();
    let gut = json!({
        "titel": "Brewster-Winkel",
        "bereich": 4,
        "achsen": {"x": {"name": "x", "einheit": "m"}, "y": {"name": "y"}},
        "punkte": [{"name": "P", "x": 2, "y": 1.5, "farbe": "accent"}],
        "linien": [
            {"von": [-3, 3], "bis": [0, 0], "name": "einfallender Strahl"},
            {"von": [0, 0], "bis": [3, -3], "stil": "gestrichelt", "pfeil": false}
        ]
    });
    let n = aus_vorlage(&v, "skizze", &gut).unwrap();
    let t = schreiben(&v, &n).unwrap();
    assert_eq!(t.vorlage.as_deref(), Some("skizze"));
    assert_eq!(lesen(&v, &t.id).unwrap().daten, Some(gut));

    // The axes are needed: a sketch without named axes is the 9 of 36 rejected blocks.
    let e = aus_vorlage(&v, "skizze", &json!({"punkte": []}))
        .unwrap_err()
        .to_string();
    assert!(e.contains("`daten.achsen` fehlt"), "{e}");
    let e = aus_vorlage(&v, "skizze", &json!({"achsen": {"x": {"name": "x"}}}))
        .unwrap_err()
        .to_string();
    assert!(e.contains("y"), "{e}");
}

#[test]
fn template_zeiger_valid_invalid_too_large() {
    let (_d, v) = beispiel_vault();

    // 1. Gültig
    let gut = json!({
        "titel": "Interferenz",
        "formel": "$E_\\text{ges} = E_1 + E_2$",
        "modus": "kette",
        "summe": true,
        "r_max": 3.0,
        "einheit": "V",
        "zeiger": [
            {"name": "E_1", "betrag": 1.0, "winkel_grad": 0.0, "farbe": "accent", "stil": "durchgezogen"},
            {"name": "E_2", "betrag": 1.0, "winkel_grad": 90.0}
        ]
    });
    let n = aus_vorlage(&v, "zeiger", &gut).unwrap();
    let t = schreiben(&v, &n).unwrap();
    assert_eq!(t.vorlage.as_deref(), Some("zeiger"));
    let inhalt = lesen(&v, &t.id).unwrap();
    assert_eq!(inhalt.daten, Some(gut));

    // 2. Ungültig: Pflichtfeld zeiger fehlt
    let e = aus_vorlage(&v, "zeiger", &json!({}))
        .unwrap_err()
        .to_string();
    assert!(e.contains("`daten.zeiger` fehlt"), "{e}");

    // 2. Ungültig: Betrag kleiner als 0
    let e = aus_vorlage(
        &v,
        "zeiger",
        &json!({"zeiger": [{"name": "z", "betrag": -1.0, "winkel_grad": 0}]}),
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("ist kleiner als das Minimum 0"), "{e}");

    // 2. Ungültig: ungültiger Modus
    let e = aus_vorlage(
        &v,
        "zeiger",
        &json!({"modus": "kreis", "zeiger": [{"name": "z", "betrag": 1.0, "winkel_grad": 0}]}),
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("`daten.modus`: erlaubt sind"), "{e}");

    // 2. Ungültig: ungültige Farbe außerhalb Enum
    let e = aus_vorlage(
        &v,
        "zeiger",
        &json!({"zeiger": [{"name": "z", "betrag": 1.0, "winkel_grad": 0, "farbe": "neonpink"}]}),
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("`daten.zeiger[0].farbe`: erlaubt sind"), "{e}");

    // 3. Zu groß: mehr als 8 Zeiger
    let zu_viele_z = json!({
        "zeiger": [
            {"name": "1", "betrag": 1, "winkel_grad": 0},
            {"name": "2", "betrag": 1, "winkel_grad": 10},
            {"name": "3", "betrag": 1, "winkel_grad": 20},
            {"name": "4", "betrag": 1, "winkel_grad": 30},
            {"name": "5", "betrag": 1, "winkel_grad": 40},
            {"name": "6", "betrag": 1, "winkel_grad": 50},
            {"name": "7", "betrag": 1, "winkel_grad": 60},
            {"name": "8", "betrag": 1, "winkel_grad": 70},
            {"name": "9", "betrag": 1, "winkel_grad": 80}
        ]
    });
    let e = aus_vorlage(&v, "zeiger", &zu_viele_z)
        .unwrap_err()
        .to_string();
    assert!(e.contains("`daten.zeiger`: 9 Einträge, höchstens 8"), "{e}");
}

#[test]
fn template_herleitung_valid_invalid_too_large() {
    let (_d, v) = beispiel_vault();

    // 1. Gültig
    let gut = json!({
        "titel": "Wellen",
        "ziel": "Wellengleichung",
        "schritte": [
            {
                "formel": "$E = E_0 \\cos(kz - \\omega t)$",
                "erklaerung": "Ansatz",
                "hinweis": "Kettenregel",
                "nummer": "(1)"
            }
        ]
    });
    let n = aus_vorlage(&v, "herleitung", &gut).unwrap();
    let t = schreiben(&v, &n).unwrap();
    assert_eq!(t.vorlage.as_deref(), Some("herleitung"));
    let inhalt = lesen(&v, &t.id).unwrap();
    assert_eq!(inhalt.daten, Some(gut));

    // 2. Ungültig: Pflichtfeld schritte fehlt
    let e = aus_vorlage(&v, "herleitung", &json!({}))
        .unwrap_err()
        .to_string();
    assert!(e.contains("`daten.schritte` fehlt"), "{e}");

    // 2. Ungültig: leeres Array (minItems 1)
    let e = aus_vorlage(&v, "herleitung", &json!({"schritte": []}))
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("`daten.schritte`: 0 Einträge, mindestens 1"),
        "{e}"
    );

    // 2. Ungültig: Pflichtfeld formel fehlt im Schritt
    let e = aus_vorlage(
        &v,
        "herleitung",
        &json!({"schritte": [{"erklaerung": "Ansatz ohne Formel"}]}),
    )
    .unwrap_err()
    .to_string();
    assert!(e.contains("`daten.schritte[0].formel` fehlt"), "{e}");

    // 3. Zu groß: mehr als 20 Schritte
    let mut schritte = Vec::new();
    for i in 0..21 {
        schritte.push(json!({"formel": format!("$x_{i}$")}));
    }
    let e = aus_vorlage(&v, "herleitung", &json!({"schritte": schritte}))
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("`daten.schritte`: 21 Einträge, höchstens 20"),
        "{e}"
    );

    // 3. Zu groß: Formel länger als 500 Zeichen
    let riesige_formel = "a".repeat(501);
    let zu_gross = json!({
        "schritte": [
            {"formel": riesige_formel}
        ]
    });
    let e = aus_vorlage(&v, "herleitung", &zu_gross)
        .unwrap_err()
        .to_string();
    assert!(
        e.contains("`daten.schritte[0].formel`: 501 Zeichen, höchstens 500"),
        "{e}"
    );
}

#[test]
fn template_whiteboard_takes_its_example_and_refuses_wrong_data_with_place_and_example() {
    let (_d, v) = beispiel_vault();
    let info = vorlagen(&v)
        .unwrap()
        .into_iter()
        .find(|i| i.key == "whiteboard")
        .unwrap();
    let beispiel = info.schema["examples"][0].clone();
    let t = schreiben(&v, &aus_vorlage(&v, "whiteboard", &beispiel).unwrap()).unwrap();
    assert_eq!(lesen(&v, &t.id).unwrap().daten, Some(beispiel));
    let (_, befunde) = pruefe(&v).unwrap();
    assert!(befunde.is_empty(), "{befunde:?}");

    let schritt = |s: serde_json::Value| json!({"titel": "T", "schritte": [s]});
    for (falsch, stelle) in [
        (
            schritt(json!({"satz": "a", "kaesten": [{"x": 200, "y": 1, "b": 1, "h": 1}]})),
            "`daten.schritte[0].kaesten[0].x`",
        ),
        (
            schritt(
                json!({"satz": "a", "skizzen": [{"form": "dreieck", "x": 1, "y": 1, "b": 1, "h": 1}]}),
            ),
            "`daten.schritte[0].skizzen[0].form`",
        ),
        (schritt(json!({"satz": ""})), "`daten.schritte[0].satz`"),
        (
            schritt(
                json!({"satz": "a", "svg": [{"x": 1, "y": 1, "b": 1, "h": 1, "svg": "<svg onload=\"x()\"/>"}]}),
            ),
            "`daten.schritte[0].svg[0].svg`",
        ),
    ] {
        let e = aus_vorlage(&v, "whiteboard", &falsch)
            .unwrap_err()
            .to_string();
        assert!(e.contains(stelle), "{stelle}: {e}");
    }
    let e = aus_vorlage(&v, "whiteboard", &schritt(json!({"satz": ""})))
        .unwrap_err()
        .to_string();
    assert!(e.contains("Beispiel"), "{e}");
}

#[test]
fn lern_pruefe_checks_the_free_svg_of_a_saved_whiteboard() {
    let (_d, v) = beispiel_vault();
    let gut = json!({"titel": "T", "schritte": [{"satz": "a"}]});
    let t = schreiben(&v, &aus_vorlage(&v, "whiteboard", &gut).unwrap()).unwrap();
    let schlecht = json!({"titel": "T", "schritte": [{"satz": "a", "svg": [
        {"x": 1, "y": 1, "b": 1, "h": 1, "svg": "<svg><script>x()</script></svg>"}
    ]}]});
    let pfad = v.path(&t.ordner).join("daten.json");
    std::fs::write(&pfad, serde_json::to_string_pretty(&schlecht).unwrap()).unwrap();
    let (_, befunde) = pruefe(&v).unwrap();
    let text = format!("{befunde:?}");
    assert!(
        text.contains("svg[0].svg") && text.contains("<script>"),
        "{text}"
    );
}

/// The test tafeln of the app's self test (`app/src/applet/tafel-proben/`, 0.7, Z6-T): a free page
/// with script (the tafel from the user's test on 23. 11.), one without script, one from a template.
/// Their files are what this core writes and reads back, so the real frame in the real webview
/// loads exactly what `tafel_quelle` would hand it. `LERN_TAFEL_PROBEN=schreiben` renews them.
#[test]
fn the_app_test_tafeln_are_what_the_core_writes() {
    let ordner =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../app/src/applet/tafel-proben");
    let lies = |n: &str| std::fs::read_to_string(ordner.join(n)).unwrap();
    let (_d, v) = beispiel_vault();
    let daten: serde_json::Value = serde_json::from_str(&lies("vorlage.daten.json")).unwrap();
    let proben: [(&str, Result<Neu>); 3] = [
        ("frei", neu_html(&v, &lies("frei.quelle.html"))),
        ("ohne", neu_html(&v, &lies("ohne.quelle.html"))),
        ("vorlage", aus_vorlage(&v, "funktion", &daten)),
    ];
    let schreiben_erlaubt = std::env::var("LERN_TAFEL_PROBEN").as_deref() == Ok("schreiben");
    for (name, n) in proben {
        let t = schreiben(&v, &n.unwrap()).unwrap();
        let inhalt = lesen(&v, &t.id).unwrap();
        let skript = inhalt.skript.map(|p| std::fs::read_to_string(p).unwrap());
        assert_eq!(skript.is_some(), name != "ohne", "{name}: script");
        let mut dateien = vec![(format!("{name}.html"), inhalt.html)];
        dateien.extend(skript.map(|s| (format!("{name}.js"), s)));
        for (datei, soll) in dateien {
            if schreiben_erlaubt {
                std::fs::write(ordner.join(&datei), &soll).unwrap();
            }
            assert_eq!(lies(&datei), soll, "{datei} is stale: LERN_TAFEL_PROBEN=schreiben cargo test -p lern-core app_test_tafeln");
        }
    }
}

#[test]
fn a_stamp_sized_tile_and_a_determinant_called_matrix_are_sent_back_with_the_way_out() {
    assert!(pruefe_groesse(40.0, 30.0).is_ok());
    assert!(pruefe_groesse(28.0, 20.0).is_ok());
    let e = pruefe_groesse(12.0, 8.0).unwrap_err();
    assert!(
        e.contains("mindestens 28 mal 20") && e.contains("12 × 8"),
        "{e}"
    );
    assert!(pruefe_groesse(40.0, 10.0).is_err());

    let det = r"<p>$\begin{vmatrix}1&2\\3&4\end{vmatrix}$</p>";
    let h = matrix_hinweis("Beispielmatrix", det).unwrap();
    assert!(h.contains("pmatrix") && h.contains("Determinante"), "{h}");
    // Meant as a determinant, or really a matrix: no hint.
    assert!(matrix_hinweis("Determinante einer 2×2-Matrix", det).is_none());
    assert!(matrix_hinweis("Beispielmatrix", r"$\begin{pmatrix}1&2\\3&4\end{pmatrix}$").is_none());
    assert!(matrix_hinweis("Fadenpendel", det).is_none());
    // Norm and absolute value never trigger it.
    assert!(matrix_hinweis("Matrixnorm", r"$\left\| A \right\|$").is_none());
    assert!(matrix_hinweis("Drehmatrix", r"$\lvert v \rvert$").is_none());
}

fn gelesen(v: &Vault, id: &str) -> Inhalt {
    lesen(v, id).unwrap()
}

#[test]
fn a_tafel_carried_on_keeps_its_id_and_the_old_versions() {
    let (_d, v, thema, knoten) = vault();
    let n = neu(
        &v,
        "Gitter",
        Quelle::Html("<p>Schritt 1</p><script>const a = 1</script>"),
        Some(thema.as_str()),
        std::slice::from_ref(&knoten),
        jetzt(),
    )
    .unwrap();
    let t = schreiben(&v, &n).unwrap();
    assert_eq!(t.fassung, 1);
    let spaeter = DateTime::parse_from_rfc3339("2026-11-09T19:00:00+01:00").unwrap();

    // A step behind the markup: its script follows the old one.
    let f = fortschreiben(
        &v,
        &t.id,
        None,
        None,
        None,
        Aenderung::Anhaengen("<p>Schritt 2</p><script>const b = 2</script>"),
        spaeter,
    )
    .unwrap();
    assert_eq!(
        v.path(ORDNER).read_dir().unwrap().count(),
        1,
        "a dry run writes nothing"
    );
    let t2 = schreiben(&v, &f).unwrap();
    assert_eq!(
        (t2.id.as_str(), t2.fassung, t2.ordner.as_str()),
        (t.id.as_str(), 2, t.ordner.as_str())
    );
    let i = gelesen(&v, &t.id);
    assert!(i.html.contains("Schritt 1") && i.html.contains("Schritt 2"));
    let js = std::fs::read_to_string(i.skript.unwrap()).unwrap();
    assert!(
        js.find("const a").unwrap() < js.find("const b").unwrap(),
        "{js}"
    );
    assert_eq!(i.tafel.erstellt, "2026-11-09T18:00:00+01:00");
    assert_eq!(
        (i.tafel.thema.as_deref(), i.tafel.knoten.clone()),
        (Some(thema.as_str()), vec![knoten.clone()])
    );
    let doc = frontmatter::read(&v.root().join(&t.ordner).join(DATEI)).unwrap();
    assert_eq!(doc.get_str("geaendert"), Some("2026-11-09T19:00:00+01:00"));
    // Version 1 lies in the history, whole.
    let alt = v.root().join(&t.ordner).join("verlauf/1");
    assert!(std::fs::read_to_string(alt.join(DATEI))
        .unwrap()
        .contains("Schritt 1"));
    assert!(!std::fs::read_to_string(alt.join(DATEI))
        .unwrap()
        .contains("Schritt 2"));
    assert!(std::fs::read_to_string(alt.join(SKRIPT))
        .unwrap()
        .contains("const a"));

    // One passage for another; it has to stand there exactly once.
    let ersetzt = |alt: &str| {
        fortschreiben(
            &v,
            &t.id,
            Some("Gitter II"),
            None,
            None,
            Aenderung::Ersetzen {
                alt,
                neu: "<p>Schritt 1, besser</p>",
            },
            spaeter,
        )
    };
    assert!(ersetzt("<p>Schritt 9</p>")
        .unwrap_err()
        .to_string()
        .contains("0-mal"));
    assert!(ersetzt("").unwrap_err().to_string().contains("0-mal"));
    let t3 = schreiben(&v, &ersetzt("<p>Schritt 1</p>").unwrap()).unwrap();
    assert_eq!((t3.fassung, t3.titel.as_str()), (3, "Gitter II"));
    assert!(gelesen(&v, &t.id).html.contains("besser"));
    assert!(v.root().join(&t.ordner).join("verlauf/2").is_dir());

    // The whole page anew drops the script; the list shows one tafel with the newest version.
    let neu_ganz = fortschreiben(
        &v,
        &t.id,
        None,
        None,
        None,
        Aenderung::Neu(Quelle::Html("<p>ganz neu</p>")),
        spaeter,
    )
    .unwrap();
    schreiben(&v, &neu_ganz).unwrap();
    let i = gelesen(&v, &t.id);
    assert!(i.skript.is_none() && i.html.contains("ganz neu"));
    let liste = liste(&v, None).unwrap();
    assert_eq!((liste.len(), liste[0].fassung), (1, 4));
    let (_, befunde) = pruefe(&v).unwrap();
    assert!(befunde.is_empty(), "{befunde:?}");
}

/// A whole new page drops the script and the data of the old one. The first write deletes both,
/// the second finds neither (`NotFound`), which is no error.
#[test]
fn a_new_page_drops_script_and_data_and_missing_ones_are_no_error() {
    let (_d, v, _, _) = vault();
    vorlage(&v);
    let daten = json!({"schritte": ["$a$"]});
    let t = schreiben(&v, &aus_vorlage(&v, "schritte", &daten).unwrap()).unwrap();
    let ordner = v.root().join(&t.ordner);
    assert!(ordner.join(SKRIPT).is_file() && ordner.join(DATEN).is_file());

    // The files are deleted in the building folder: bytes cached from an earlier, broken-off
    // build must not outlive them.
    let bau = v.path(ORDNER).join(format!(".neu-{}", t.id));
    std::fs::create_dir_all(&bau).unwrap();
    let im_bau = [SKRIPT, DATEN].map(|n| bau.join(n));
    for p in &im_bau {
        std::fs::write(p, "alt").unwrap();
        crate::datei_cache::lies_bytes_pfad(p).unwrap();
        assert!(crate::datei_cache::global_enthaelt(p));
    }

    for fassung in [2, 3] {
        let seite = Aenderung::Neu(Quelle::Html("<p>ganz neu</p>"));
        let f = fortschreiben(&v, &t.id, None, None, None, seite, jetzt()).unwrap();
        assert_eq!(schreiben(&v, &f).unwrap().fassung, fassung);
        assert!(!ordner.join(SKRIPT).exists() && !ordner.join(DATEN).exists());
        for p in &im_bau {
            assert!(!crate::datei_cache::global_enthaelt(p));
        }
    }
    // The old version keeps both.
    let alt = ordner.join("verlauf/1");
    assert!(alt.join(SKRIPT).is_file() && alt.join(DATEN).is_file());
}

#[test]
fn a_refused_change_leaves_the_tafel_as_it_was() {
    let (_d, v, _t, _k) = vault();
    let t = schreiben(&v, &neu_html(&v, "<p>eins</p>").unwrap()).unwrap();
    let e = fortschreiben(
        &v,
        &t.id,
        None,
        None,
        None,
        Aenderung::Anhaengen("<script src=\"https://x/y.js\"></script>"),
        jetzt(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("<script src"), "{e}");
    assert_eq!(gelesen(&v, &t.id).tafel.fassung, 1);
    assert!(!v.root().join(&t.ordner).join("verlauf").exists());
    let e = fortschreiben(
        &v,
        "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        None,
        None,
        None,
        Aenderung::Anhaengen("<p>x</p>"),
        jetzt(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("Keine Tafel"), "{e}");
    // A bad `fassung` is a finding of `lern pruefe`.
    let datei = v.root().join(&t.ordner).join(DATEI);
    let text =
        std::fs::read_to_string(&datei)
            .unwrap()
            .replacen("schema: 1", "schema: 1\nfassung: 0", 1);
    std::fs::write(&datei, text).unwrap();
    assert!(pruefe(&v)
        .unwrap()
        .1
        .iter()
        .any(|(_, b)| b.text.contains("`fassung`")));
}

#[test]
fn every_template_shows_its_example_once() {
    let (_d, v) = beispiel_vault();
    let keys: Vec<String> = vorlagen(&v).unwrap().into_iter().map(|i| i.key).collect();
    assert_eq!(
        keys,
        ["funktion", "herleitung", "skizze", "whiteboard", "zeiger"]
    );
    for key in &keys {
        let t = beispiel(&v, key, jetzt()).unwrap_or_else(|e| panic!("{key}: {e}"));
        assert!(t.titel.starts_with("Beispiel: "), "{}", t.titel);
        assert_eq!(t.vorlage.as_deref(), Some(key.as_str()));
        // Asked again, the same tafel comes back: no new one per click.
        assert_eq!(beispiel(&v, key, jetzt()).unwrap().id, t.id);
    }
    assert_eq!(liste(&v, None).unwrap().len(), keys.len());
    let (_, befunde) = pruefe(&v).unwrap();
    assert!(befunde.is_empty(), "{befunde:?}");
    assert!(beispiel(&v, "gibts-nicht", jetzt()).is_err());
}

#[test]
fn carrying_on_takes_a_new_topic_and_nodes_or_keeps_the_old_ones() {
    let (_d, v, thema, knoten) = vault();
    let t = schreiben(&v, &neu_html(&v, "<p>eins</p>").unwrap()).unwrap();
    assert!(t.thema.is_none() && t.knoten.is_empty());
    let weiter = |thema: Option<&str>, knoten: Option<&[String]>| {
        let f = fortschreiben(
            &v,
            &t.id,
            None,
            thema,
            knoten,
            Aenderung::Anhaengen("<p>x</p>"),
            jetzt(),
        )
        .unwrap();
        schreiben(&v, &f).unwrap()
    };
    let t2 = weiter(Some(thema.as_str()), Some(std::slice::from_ref(&knoten)));
    assert_eq!(
        (t2.thema.as_deref(), t2.knoten.clone()),
        (Some(thema.as_str()), vec![knoten.clone()])
    );
    // Not given: kept. An unknown ID is refused, like for a new tafel.
    let t3 = weiter(None, None);
    assert_eq!(
        (t3.thema.as_deref(), t3.knoten.clone()),
        (Some(thema.as_str()), vec![knoten.clone()])
    );
    let e = fortschreiben(
        &v,
        &t.id,
        None,
        Some("01ARZ3NDEKTSV4RRFFQ69G5FAV"),
        None,
        Aenderung::Anhaengen("<p>y</p>"),
        jetzt(),
    )
    .unwrap_err();
    assert!(e.to_string().contains("Thema"), "{e}");
}

#[test]
fn a_break_while_carrying_on_leaves_the_old_tafel_whole() {
    let (_d, v, _t, _k) = vault();
    let t = schreiben(
        &v,
        &neu_html(&v, "<p>eins</p><script>const a = 1</script>").unwrap(),
    )
    .unwrap();
    let ordner = v.root().join(&t.ordner);
    // The break between the two renames: the old folder stands as `.alt-<id>`, the folder is gone.
    let weg = v.path(ORDNER).join(format!(
        ".alt-{}",
        ordner.file_name().unwrap().to_string_lossy()
    ));
    std::fs::rename(&ordner, &weg).unwrap();
    assert!(lesen(&v, &t.id).is_err());
    // The next write puts it back first and then carries on from it.
    let f = fortschreiben(
        &v,
        &t.id,
        None,
        None,
        None,
        Aenderung::Anhaengen("<p>zwei</p>"),
        jetzt(),
    )
    .unwrap();
    schreiben(&v, &f).unwrap();
    let i = gelesen(&v, &t.id);
    assert_eq!(i.tafel.fassung, 2);
    assert!(i.html.contains("eins") && i.html.contains("zwei"));
    assert!(ordner.join("verlauf/1").join(DATEI).is_file());
    let rest: Vec<_> = std::fs::read_dir(v.path(ORDNER))
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(
        rest.len(),
        1,
        "no building or backup folder is left: {rest:?}"
    );
}

#[test]
fn slash_and_quote_attribute_bypasses_are_refused() {
    let (_d, v, _t, _k) = vault();
    for (html, grund) in [
        ("<svg/onload=alert(1)>", "`onload=`"),
        ("<img/onerror=alert(1)>", "`onerror=`"),
        ("<img src=\"#\"onerror=\"alert(1)\">", "`onerror=`"),
        ("<a href='#'onclick='alert(1)'>x</a>", "`onclick=`"),
        ("<img/src=\"//evil.example/a.png\">", "`src=`"),
        ("<a href=\"#\"href=\"//evil.example/x\">x</a>", "`href=`"),
        ("<script/src=\"kit.js\"></script>", "<script src"),
    ] {
        let e = neu_html(&v, html).unwrap_err().to_string();
        assert!(e.contains(grund), "{html}: {e}");
    }
}

#[test]
fn fortschreiben_schreiben_waits_for_tafel_lock_and_coexists_with_bruecke_lock() {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    let (dir, v, _t, _k) = vault();
    let t = schreiben(&v, &neu_html(&v, "<p>eins</p>").unwrap()).unwrap();

    // Holding the vault-wide bruecke lock (as lern-mcp does) must not deadlock tafeln.lock.
    {
        let _bruecke = crate::bruecke::sperre_nehmen(&v).unwrap();
        let f = fortschreiben(
            &v,
            &t.id,
            None,
            None,
            None,
            Aenderung::Anhaengen("<p>zwei</p>"),
            jetzt(),
        )
        .unwrap();
        let t2 = schreiben(&v, &f).unwrap();
        assert_eq!(t2.fassung, 2);
    }

    // Holding tafeln.lock blocks a concurrent fortschreiben_schreiben until released.
    let f3 = fortschreiben(
        &v,
        &t.id,
        None,
        None,
        None,
        Aenderung::Anhaengen("<p>drei</p>"),
        jetzt(),
    )
    .unwrap();
    let tafel_sperre = sperre(&v).unwrap();
    let fertig = Arc::new(AtomicBool::new(false));
    let fertig_bg = Arc::clone(&fertig);
    let root = dir.path().to_path_buf();
    let handle = std::thread::spawn(move || {
        let v_bg = Vault::open(&root).unwrap();
        let t3 = schreiben(&v_bg, &f3).unwrap();
        fertig_bg.store(true, Ordering::SeqCst);
        t3
    });
    std::thread::sleep(Duration::from_millis(50));
    assert!(
        !fertig.load(Ordering::SeqCst),
        "fortschreiben_schreiben must wait while tafeln.lock is held"
    );
    drop(tafel_sperre);
    let t3 = handle.join().unwrap();
    assert_eq!(t3.fassung, 3);
    assert!(gelesen(&v, &t.id).html.contains("drei"));
}

#[test]
fn fortschreiben_schreiben_rejects_stale_fassung_under_lock() {
    let (_d, v, _t, _k) = vault();
    let t = schreiben(&v, &neu_html(&v, "<p>eins</p>").unwrap()).unwrap();

    // Two concurrent writers both prepare an update based on fassung 1.
    let f_a = fortschreiben(
        &v,
        &t.id,
        None,
        None,
        None,
        Aenderung::Anhaengen("<p>von-a</p>"),
        jetzt(),
    )
    .unwrap();
    let f_b = fortschreiben(
        &v,
        &t.id,
        None,
        None,
        None,
        Aenderung::Anhaengen("<p>von-b</p>"),
        jetzt(),
    )
    .unwrap();

    let t2 = schreiben(&v, &f_a).unwrap();
    assert_eq!(t2.fassung, 2);

    // Writer B's stale update must be rejected instead of silently overwriting writer A.
    let err = schreiben(&v, &f_b).unwrap_err().to_string();
    assert!(
        err.contains("inzwischen geändert") && err.contains("Fassung 2"),
        "{err}"
    );
    let aktuell = gelesen(&v, &t.id);
    assert_eq!(aktuell.tafel.fassung, 2);
    assert!(aktuell.html.contains("von-a"), "{}", aktuell.html);
    assert!(!aktuell.html.contains("von-b"), "{}", aktuell.html);
}
