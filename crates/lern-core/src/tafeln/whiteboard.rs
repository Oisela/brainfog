//! Rules of the template `whiteboard` that its schema cannot say (docs/format/tafeln.md,
//! "Vorlage `whiteboard`"): y of an arrow end, formulas in `$…$`, free SVG without script,
//! names (`id`) of the form `a-z0-9-` and unique on the board, and the `bereich` of a `quelle`
//! on its page.
//! Checked when a tafel is written and by `lern pruefe` on a saved `daten.json`.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::buehne::Bereich;

pub(super) const KEY: &str = "whiteboard";
const MAX_Y: f64 = 90.0;
/// The lists of elements, each of which may carry an `id`.
const ELEMENTE: &[&str] = &["kaesten", "texte", "formeln", "pfeile", "skizzen", "svg"];

/// Every rule `daten` breaks, each with its place (`daten.schritte[2].svg[0].svg`).
pub(super) fn pruefe(daten: &Value) -> Vec<String> {
    let mut fehler = Vec::new();
    let mut namen: BTreeMap<String, String> = BTreeMap::new();
    let schritte = daten.get("schritte").and_then(Value::as_array);
    for (i, s) in schritte.into_iter().flatten().enumerate() {
        let liste = |name: &str| s.get(name).and_then(Value::as_array).cloned();
        for art in ELEMENTE {
            for (j, e) in liste(art).into_iter().flatten().enumerate() {
                let Some(id) = e.get("id").and_then(Value::as_str) else {
                    continue;
                };
                let stelle = format!("daten.schritte[{i}].{art}[{j}].id");
                if !crate::lernen::gueltiger_applet_key(id) {
                    fehler.push(format!(
                        "`{stelle}`: ein Name aus a-z, 0-9 und -, höchstens 20 Zeichen. Beispiel: \"kasten-linear\""
                    ));
                } else if let Some(erst) = namen.insert(id.to_string(), stelle.clone()) {
                    fehler.push(format!(
                        "`{stelle}`: „{id}“ steht schon bei `{erst}`; ein Name gilt einmal je Tafel."
                    ));
                }
            }
        }
        let bereich = s.pointer("/quelle/bereich").cloned();
        if let Some(b) = bereich.and_then(|b| serde_json::from_value::<Bereich>(b).ok()) {
            if !b.auf_seite() {
                fehler.push(format!(
                    "`daten.schritte[{i}].quelle.bereich`: ein Rahmen in Anteilen der Seite (0 bis 1, von links oben), `b` und `h` größer als 0, ganz auf der Seite. Beispiel: {{\"x\": 0.1, \"y\": 0.4, \"b\": 0.5, \"h\": 0.2}}"
                ));
            }
        }
        for (j, p) in liste("pfeile").into_iter().flatten().enumerate() {
            for ende in ["von", "nach"] {
                let y = p.get(ende).and_then(|e| e.get(1)).and_then(Value::as_f64);
                if y.is_some_and(|y| y > MAX_Y) {
                    fehler.push(format!(
                        "`daten.schritte[{i}].pfeile[{j}].{ende}[1]`: y ist höchstens 90 (die Tafel ist 160 × 90)."
                    ));
                }
            }
        }
        for (j, f) in liste("formeln").into_iter().flatten().enumerate() {
            let formel = f.get("formel").and_then(Value::as_str).unwrap_or_default();
            let t = formel.trim();
            if t.len() < 3 || !t.starts_with('$') || !t.ends_with('$') {
                fehler.push(format!(
                    "`daten.schritte[{i}].formeln[{j}].formel`: eine Formel steht ganz in `$…$`. Beispiel: \"$\\\\delta = n\\\\pi$\""
                ));
            }
        }
        for (j, v) in liste("svg").into_iter().flatten().enumerate() {
            let markup = v.get("svg").and_then(Value::as_str).unwrap_or_default();
            for f in svg_fehler(markup) {
                fehler.push(format!("`daten.schritte[{i}].svg[{j}].svg`: {f}"));
            }
        }
    }
    fehler
}

/// Decodes numeric HTML entities (`&#106;`, `&#x6a;`) and scheme-relevant named entities
/// (`&Tab;`, `&NewLine;`, `&colon;`, `&nbsp;`), then strips whitespace/control chars and
/// lowercases, so obfuscated `javascript:` / `vbscript:` cannot slip past.
fn normalisiere_schema_check(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(amp) = rest.find('&') {
        out.push_str(&rest[..amp]);
        let nach = &rest[amp + 1..];
        if let Some(num) = nach.strip_prefix('#') {
            let (cp, verbraucht) = if let Some(hex) = num.strip_prefix(['x', 'X']) {
                let n = hex.bytes().take_while(u8::is_ascii_hexdigit).count();
                let cp = (n > 0)
                    .then(|| u32::from_str_radix(hex[..n].trim_start_matches('0'), 16).ok())
                    .flatten()
                    .or_else(|| (n > 0 && hex[..n].bytes().all(|b| b == b'0')).then_some(0));
                (cp, 1 + 1 + n)
            } else {
                let n = num.bytes().take_while(u8::is_ascii_digit).count();
                let cp = (n > 0)
                    .then(|| num[..n].trim_start_matches('0').parse::<u32>().ok())
                    .flatten()
                    .or_else(|| (n > 0 && num[..n].bytes().all(|b| b == b'0')).then_some(0));
                (cp, 1 + n)
            };
            if let Some(c) = cp.and_then(char::from_u32) {
                out.push(c);
                let weiter = &nach[verbraucht..];
                rest = weiter.strip_prefix(';').unwrap_or(weiter);
                continue;
            }
        } else if let Some(semi) = nach.find(';').filter(|&n| n <= 8) {
            let ersatz = match nach[..semi].to_ascii_lowercase().as_str() {
                "tab" => Some('\t'),
                "newline" => Some('\n'),
                "nbsp" => Some(' '),
                "colon" => Some(':'),
                _ => None,
            };
            if let Some(c) = ersatz {
                out.push(c);
                rest = &nach[semi + 1..];
                continue;
            }
        }
        out.push('&');
        rest = nach;
    }
    out.push_str(rest);
    out.chars()
        .filter(|c| !c.is_whitespace() && !c.is_control())
        .flat_map(char::to_lowercase)
        .collect()
}

/// Free SVG runs no script and loads nothing: the rules of free tafel markup, plus no
/// `<script>` (the template inserts it as markup, not as `tafel.js`), no `javascript:` and no
/// `foreignObject` (HTML inside would escape the rectangle). The CSP of the frame is the real
/// limit; this tells the model before the drawing silently fails.
fn svg_fehler(markup: &str) -> Vec<String> {
    let klein = markup.to_ascii_lowercase();
    let mut fehler = super::pruefe_inhalt(markup, "", false);
    if super::finde_tag(&klein, "<script", 0).is_some() {
        fehler.push("`<script>` geht in freiem SVG nicht, es zeichnet nur.".into());
    }
    if super::finde_tag(&klein, "<foreignobject", 0).is_some() {
        fehler.push("`<foreignObject>` geht in freiem SVG nicht; Text und Formeln über `texte` und `formeln`.".into());
    }
    let norm = normalisiere_schema_check(markup);
    for schema in ["javascript:", "vbscript:"] {
        if norm.contains(schema) {
            fehler.push(format!("`{schema}` geht in freiem SVG nicht."));
        }
    }
    fehler
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn mit(schritt: Value) -> Vec<String> {
        pruefe(&json!({ "titel": "T", "schritte": [{ "satz": "a" }, schritt] }))
    }

    #[test]
    fn good_data_passes() {
        let gut = mit(json!({
            "satz": "b",
            "formeln": [{ "formel": " $x$ ", "x": 1, "y": 1 }],
            "pfeile": [{ "von": [0, 90], "nach": [160, 0] }],
            "svg": [{ "x": 0, "y": 0, "b": 1, "h": 1,
                      "svg": "<svg viewBox=\"0 0 2 2\" xmlns=\"http://www.w3.org/2000/svg\"><path d=\"M0 0 L2 2\" stroke=\"currentColor\"/><use href=\"#a\"/></svg>" }]
        }));
        assert!(gut.is_empty(), "{gut:?}");
    }

    #[test]
    fn arrow_y_above_90_and_formula_without_dollars_are_refused_with_their_place() {
        let f = mit(json!({
            "satz": "b",
            "formeln": [{ "formel": "x = 1", "x": 1, "y": 1 }, { "formel": "$", "x": 1, "y": 1 }],
            "pfeile": [{ "von": [0, 91], "nach": [1, 1] }]
        }));
        assert_eq!(f.len(), 3, "{f:?}");
        assert!(f[0].starts_with("`daten.schritte[1].pfeile[0].von[1]`"));
        assert!(f[1].starts_with("`daten.schritte[1].formeln[0].formel`"));
        assert!(f[2].starts_with("`daten.schritte[1].formeln[1].formel`"));
    }

    #[test]
    fn names_have_a_form_and_count_once_per_board_and_a_source_frame_lies_on_its_page() {
        let f = pruefe(&json!({ "titel": "T", "schritte": [
            { "satz": "a", "kaesten": [{ "id": "k-1", "x": 0, "y": 0, "b": 1, "h": 1 }] },
            { "satz": "b",
              "formeln": [{ "id": "k-1", "formel": "$x$", "x": 0, "y": 0 }],
              "texte": [{ "id": "Gross", "text": "t", "x": 0, "y": 0 }, { "id": "t", "text": "t", "x": 0, "y": 0 }],
              "quelle": { "datei": "a.pdf", "seite": 1, "bereich": { "x": 0.6, "y": 0, "b": 0.5, "h": 0.1 } } },
            { "satz": "c", "quelle": { "datei": "a.pdf", "seite": 1, "bereich": { "x": 0.5, "y": 0.5, "b": 0.5, "h": 0.5 } } }
        ]}));
        assert_eq!(f.len(), 3, "{f:?}");
        assert!(f[0].starts_with("`daten.schritte[1].texte[0].id`"), "{f:?}");
        assert!(
            f[1].starts_with("`daten.schritte[1].formeln[0].id`")
                && f[1].contains("daten.schritte[0].kaesten[0].id"),
            "{f:?}"
        );
        assert!(
            f[2].starts_with("`daten.schritte[1].quelle.bereich`"),
            "{f:?}"
        );
    }

    #[test]
    fn svg_with_script_handler_link_or_foreign_object_is_refused() {
        for (markup, grund) in [
            ("<svg><script>alert(1)</script></svg>", "<script>"),
            ("<svg><circle onclick=\"x()\" r=\"1\"/></svg>", "onclick="),
            (
                "<svg><a href=\"javascript:x()\"><text>a</text></a></svg>",
                "javascript:",
            ),
            ("<svg><image href=\"https://x.org/a.png\"/></svg>", "href="),
            (
                "<svg><foreignObject><div>a</div></foreignObject></svg>",
                "foreignObject",
            ),
        ] {
            let f = mit(
                json!({ "satz": "b", "svg": [{ "x": 0, "y": 0, "b": 1, "h": 1, "svg": markup }] }),
            );
            assert!(
                f.iter()
                    .any(|t| t.starts_with("`daten.schritte[1].svg[0].svg`") && t.contains(grund)),
                "{markup}: {f:?}"
            );
        }
    }

    #[test]
    fn entity_and_whitespace_obfuscated_schemes_in_svg_are_refused() {
        for (markup, grund) in [
            (
                "<svg><a href=\"&#x6a;avascript:alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"&#106;avascript:alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"&#00000000106;avascript:alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"java&Tab;script:alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"java&NewLine;script:alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"javascript&colon;alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"java&#9;script:alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"java\t\n script:alert(1)\"><text>x</text></a></svg>",
                "javascript:",
            ),
            (
                "<svg><a href=\"&#x76;bscript:msgbox(1)\"><text>x</text></a></svg>",
                "vbscript:",
            ),
            ("<svg/onload=alert(1)></svg>", "`onload=`"),
        ] {
            let f = mit(
                json!({ "satz": "b", "svg": [{ "x": 0, "y": 0, "b": 1, "h": 1, "svg": markup }] }),
            );
            assert!(
                f.iter()
                    .any(|t| t.starts_with("`daten.schritte[1].svg[0].svg`") && t.contains(grund)),
                "{markup}: {f:?}"
            );
        }
    }
}
