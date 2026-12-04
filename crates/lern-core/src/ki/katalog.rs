//! Tool `zeige_applet`: the tutor may only offer applets that exist in the
//! vault (`applets/<key>/` with a valid `meta.json` and `applet.js`). The key
//! the model sends is checked again like `lernen::applet_quelle` does, so a
//! made-up name or a path never reaches the app.

use serde::Serialize;
use serde_json::{json, Value};

use super::{werkzeuge, Result, Werkzeugergebnis, WERKZEUG_APPLET};
use crate::lektion::{self, Stufe};
use crate::{lernen, Vault};

/// One applet the tutor may offer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppletEintrag {
    pub key: String,
    pub titel: String,
}

/// All applets of the vault that would load, sorted by key. Broken ones are
/// left out; `lern pruefe` reports them.
pub fn applet_katalog(vault: &Vault) -> Result<Vec<AppletEintrag>> {
    let ordner = vault.path("applets");
    let eintraege = match std::fs::read_dir(&ordner) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(crate::error::io(&ordner)(e).into()),
    };
    let mut katalog = Vec::new();
    for e in eintraege.flatten() {
        let Some(key) = e.file_name().to_str().map(str::to_string) else {
            continue;
        };
        if lernen::applet_quelle(vault, &key)?.is_none() {
            continue;
        }
        let Ok(meta) = lektion::lade_applet(&e.path()) else {
            continue;
        };
        katalog.push(AppletEintrag {
            titel: if meta.titel.trim().is_empty() {
                key.clone()
            } else {
                meta.titel
            },
            key,
        });
    }
    katalog.sort_by(|a, b| a.key.cmp(&b.key));
    Ok(katalog)
}

/// Tool definitions for a turn: `hinweis_anfordern` always, `zeige_applet`
/// only with a catalog, and then limited to its keys.
pub fn werkzeuge_mit(katalog: &[AppletEintrag]) -> Value {
    let mut alle = werkzeuge();
    if katalog.is_empty() {
        return alle;
    }
    let liste: Vec<String> = katalog
        .iter()
        .map(|a| format!("{} ({})", a.key, a.titel))
        .collect();
    let keys: Vec<&str> = katalog.iter().map(|a| a.key.as_str()).collect();
    if let Value::Array(a) = &mut alle {
        a.push(json!({
            "name": WERKZEUG_APPLET,
            "description": format!(
                "Bietet dem Lernenden ein Applet aus seinem Vault als Knopf an, wenn ein Bild \
                 oder ein Experiment ihm beim Denken hilft. Nur diese gibt es: {}.",
                liste.join(", ")
            ),
            "input_schema": {
                "type": "object",
                "properties": {"key": {"type": "string", "enum": keys}},
                "required": ["key"],
            },
        }));
    }
    alle
}

/// What in the current step forbids an applet right now. Asked live from
/// the lesson when the tutor calls `zeige_applet`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AppletSperre {
    /// A bet is open or being measured: predict first, then measure.
    pub wette_aktiv: bool,
    /// The step asks something not solved yet: recall first, then look.
    pub frage_offen: bool,
}

/// Answer to `zeige_applet`. Offers the applet as a button. No applet is
/// offered where the lesson itself keeps the picture or its values from the
/// learner (FORMAT.md, Stufen): at level A the picture comes from memory, at
/// level H sliders and values are hidden, during an open bet nothing may be
/// read off, and before an unsolved question the values would give the answer
/// away. The tutor applet has no mask of its own, so it is refused instead.
pub fn applet_anbieten(
    katalog: &[AppletEintrag],
    eingabe: &Value,
    stufe: Option<Stufe>,
    sperre: AppletSperre,
) -> Werkzeugergebnis {
    let abgelehnt = |text: &str| Werkzeugergebnis {
        text: text.to_string(),
        fehler: true,
        angeboten: None,
        applet: None,
    };
    if stufe == Some(Stufe::A) {
        return abgelehnt(
            "Auf Stufe A skizziert der Lernende das Bild aus dem Kopf; ein Applet gibt es hier \
             nicht. Frag ihn, was er sich vorstellt.",
        );
    }
    if stufe == Some(Stufe::H) {
        return abgelehnt(
            "Auf Stufe H rechnet der Lernende ohne Regler und Messwerte; ein Applet gibt es hier \
             nicht. Frag ihn nach seinem Ansatz.",
        );
    }
    if sperre.wette_aktiv {
        return abgelehnt(
            "Gerade läuft eine Wette: Erst sagt der Lernende vorher, dann misst er. Ein Applet \
             gibt es erst danach. Frag ihn nach seiner Vorhersage.",
        );
    }
    if sperre.frage_offen {
        return abgelehnt(
            "Der Schritt hat eine offene Frage: Erst antwortet der Lernende selbst, das Applet \
             würde die Antwort verraten. Frag ihn nach seinem Ansatz.",
        );
    }
    let key = eingabe.get("key").and_then(Value::as_str).unwrap_or("");
    match katalog.iter().find(|a| a.key == key) {
        Some(a) => Werkzeugergebnis {
            text: format!(
                "Der Lernende sieht jetzt einen Knopf für das Applet „{}“ und öffnet es selbst, \
                 wenn er will. Frag ihn, was er darin beobachten will.",
                a.titel
            ),
            fehler: false,
            angeboten: None,
            applet: Some(a.key.clone()),
        },
        None => abgelehnt("Dieses Applet gibt es nicht. Biete nur Applets aus der Liste an."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault_mit_applets() -> (tempfile::TempDir, Vault) {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        let beispiel = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../docs/beispiel/vault/applets/test-feder/meta.json");
        let ordner = v.path("applets").join("test-feder");
        std::fs::create_dir_all(&ordner).unwrap();
        std::fs::copy(beispiel, ordner.join("meta.json")).unwrap();
        std::fs::write(ordner.join("applet.js"), "Kit.start({});\n").unwrap();
        // Without applet.js and with a broken meta.json: not in the catalog.
        let ohne = v.path("applets").join("ohne-code");
        std::fs::create_dir_all(&ohne).unwrap();
        std::fs::copy(ordner.join("meta.json"), ohne.join("meta.json")).unwrap();
        let kaputt = v.path("applets").join("kaputt");
        std::fs::create_dir_all(&kaputt).unwrap();
        std::fs::write(kaputt.join("meta.json"), "{").unwrap();
        std::fs::write(kaputt.join("applet.js"), "").unwrap();
        // Not a valid key.
        let gross = v.path("applets").join("Gross");
        std::fs::create_dir_all(&gross).unwrap();
        std::fs::copy(ordner.join("meta.json"), gross.join("meta.json")).unwrap();
        std::fs::write(gross.join("applet.js"), "").unwrap();
        (dir, v)
    }

    #[test]
    fn catalog_lists_only_applets_that_load() {
        let (_d, v) = vault_mit_applets();
        let k = applet_katalog(&v).unwrap();
        assert_eq!(k.len(), 1, "{k:?}");
        assert_eq!(k[0].key, "test-feder");
        assert!(!k[0].titel.is_empty());

        let leer = tempfile::tempdir().unwrap();
        let v = Vault::init(leer.path()).unwrap();
        assert!(applet_katalog(&v).unwrap().is_empty());
    }

    #[test]
    fn tool_only_exists_with_a_catalog_and_names_its_keys() {
        assert_eq!(werkzeuge_mit(&[]), werkzeuge());
        let k = [AppletEintrag {
            key: "test-feder".into(),
            titel: "Federpendel".into(),
        }];
        let w = werkzeuge_mit(&k);
        let a = &w[1];
        assert_eq!(a["name"], WERKZEUG_APPLET);
        assert_eq!(
            a["input_schema"]["properties"]["key"]["enum"],
            json!(["test-feder"])
        );
        assert!(a["description"].as_str().unwrap().contains("Federpendel"));
    }

    #[test]
    fn offers_only_catalog_keys_and_nothing_at_level_a() {
        let k = [AppletEintrag {
            key: "test-feder".into(),
            titel: "Federpendel".into(),
        }];
        let ok = applet_anbieten(
            &k,
            &json!({"key": "test-feder"}),
            Some(Stufe::C),
            AppletSperre::default(),
        );
        assert_eq!(ok.applet.as_deref(), Some("test-feder"));
        assert!(!ok.fehler);
        assert_eq!(ok.angeboten, None);

        for eingabe in [
            json!({"key": "../../etc"}),
            json!({"key": "erfunden"}),
            json!({}),
        ] {
            let r = applet_anbieten(&k, &eingabe, None, AppletSperre::default());
            assert!(r.fehler);
            assert_eq!(r.applet, None);
        }
        // Levels that keep the picture or its values from the learner.
        for stufe in [Stufe::A, Stufe::H] {
            let r = applet_anbieten(
                &k,
                &json!({"key": "test-feder"}),
                Some(stufe),
                AppletSperre::default(),
            );
            assert!(r.fehler, "{stufe:?}");
            assert_eq!(r.applet, None);
        }
        // During a bet or before an unsolved question nothing is offered.
        for (sperre, wort) in [
            (
                AppletSperre {
                    wette_aktiv: true,
                    frage_offen: false,
                },
                "Wette",
            ),
            (
                AppletSperre {
                    wette_aktiv: false,
                    frage_offen: true,
                },
                "Frage",
            ),
        ] {
            let r = applet_anbieten(&k, &json!({"key": "test-feder"}), Some(Stufe::C), sperre);
            assert!(r.fehler);
            assert_eq!(r.applet, None);
            assert!(r.text.contains(wort));
        }
    }
}
