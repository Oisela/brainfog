//! Extracts JSON payloads from LLM text responses (with or without Markdown code fences).

use serde::de::IgnoredAny;

/// Strips an optional Markdown code fence (including preamble/epilogue around it and an
/// optional language tag such as `json`). Prefers the first non-empty `json` fence over
/// other fences, and returns the trimmed input unchanged when no fence is present.
pub fn entzaune(roh: &str) -> &str {
    let getrimmt = roh.trim();
    let bloecke = zaun_bloecke(getrimmt);
    bloecke
        .iter()
        .find(|&&(ist_json, inhalt)| ist_json && !inhalt.trim().is_empty())
        .or_else(|| {
            bloecke
                .iter()
                .find(|&&(_, inhalt)| !inhalt.trim().is_empty())
        })
        .or_else(|| bloecke.first())
        .map_or(getrimmt, |&(_, inhalt)| inhalt.trim())
}

/// Extracts the first valid top-level JSON object (`{...}`) from an LLM response.
pub fn objekt_slice(roh: &str) -> Option<&str> {
    extrahiere_klammer(roh, b'{', b'}')
}

/// Extracts the first valid top-level JSON array (`[...]`) from an LLM response.
pub fn array_slice(roh: &str) -> Option<&str> {
    extrahiere_klammer(roh, b'[', b']')
}

fn extrahiere_klammer(roh: &str, auf: u8, zu: u8) -> Option<&str> {
    let getrimmt = roh.trim();
    let bloecke = zaun_bloecke(getrimmt);
    bloecke
        .iter()
        .filter(|&&(ist_json, _)| ist_json)
        .chain(bloecke.iter().filter(|&&(ist_json, _)| !ist_json))
        .find_map(|&(_, inhalt)| klammer_slice(inhalt, auf, zu))
        .or_else(|| klammer_slice(getrimmt, auf, zu))
}

fn zaehle_backticks(s: &str) -> usize {
    s.bytes().take_while(|&b| b == b'`').count()
}

/// Collects `(is_json, body)` slices for Markdown code fences in `text`.
/// Inline fences (not at line start) are only recognized before the first `{` or `[`, and only
/// when they carry a `json` tag/prefix or close on the same line, so stray ```` ``` ```` in
/// prose never swallow a real fence on a following line.
fn zaun_bloecke(text: &str) -> Vec<(bool, &str)> {
    let erster_json = text.find(['{', '[']).unwrap_or(text.len());
    let mut bloecke = Vec::new();
    let mut pos = 0;
    let mut am_zeilenanfang = true;

    while pos < text.len() {
        let rest_ab_pos = &text[pos..];
        let zeile_len = rest_ab_pos
            .find('\n')
            .map_or(rest_ab_pos.len(), |nl| nl + 1);
        let zeile = &rest_ab_pos[..zeile_len];
        let zeile_ende = pos + zeile_len;

        let zeilenanfang_zaun = am_zeilenanfang
            .then(|| {
                let ohne_ws = zeile.trim_start_matches([' ', '\t']);
                (zaehle_backticks(ohne_ws) >= 3).then_some(pos + (zeile.len() - ohne_ws.len()))
            })
            .flatten();
        let ist_inline = zeilenanfang_zaun.is_none();
        let zaun_pos = zeilenanfang_zaun.or_else(|| {
            (pos < erster_json)
                .then(|| {
                    text[pos..zeile_ende.min(erster_json)]
                        .find("```")
                        .map(|rel| pos + rel)
                })
                .flatten()
        });

        let Some(start) = zaun_pos else {
            pos = zeile_ende;
            am_zeilenanfang = true;
            continue;
        };

        let zaun_len = zaehle_backticks(&text[start..]);
        let nach_ticks = start + zaun_len;
        let zeilenrest_ende = text[nach_ticks..]
            .find('\n')
            .map_or(text.len(), |nl| nach_ticks + nl);
        let zeilenrest = &text[nach_ticks..zeilenrest_ende];
        let tag = zeilenrest.trim();
        let ist_json_tag = tag
            .strip_suffix(':')
            .unwrap_or(tag)
            .eq_ignore_ascii_case("json");
        let inline_json_start = {
            let ohne_ws = zeilenrest.trim_start_matches([' ', '\t']);
            let ws_len = zeilenrest.len() - ohne_ws.len();
            (ohne_ws
                .get(..4)
                .is_some_and(|p| p.eq_ignore_ascii_case("json"))
                && ohne_ws[4..]
                    .starts_with(|c: char| c.is_whitespace() || matches!(c, '{' | '[' | '`')))
            .then_some(nach_ticks + ws_len + 4)
        };

        let (ist_json, inhalt_start, mehrzeilig, nur_gleiche_zeile) = if ist_json_tag
            || (!ist_inline
                && tag
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
        {
            (
                ist_json_tag,
                (zeilenrest_ende + 1).min(text.len()),
                true,
                false,
            )
        } else if let Some(s) = inline_json_start {
            let nach_json = text[s..zeilenrest_ende].trim_start_matches([' ', '\t']);
            if !ist_inline
                || nach_json.starts_with(['{', '[', '`'])
                || finde_inline_abschluss(&text[s..zeilenrest_ende], zaun_len).is_some()
            {
                (true, s, false, false)
            } else {
                pos = nach_ticks;
                am_zeilenanfang = false;
                continue;
            }
        } else if ist_inline {
            (false, nach_ticks, false, true)
        } else {
            (false, nach_ticks, false, false)
        };

        if nur_gleiche_zeile {
            if let Some((rel_ende, rel_nach)) =
                finde_inline_abschluss(&text[inhalt_start..zeilenrest_ende], zaun_len)
            {
                bloecke.push((ist_json, &text[inhalt_start..inhalt_start + rel_ende]));
                pos = inhalt_start + rel_nach;
            } else {
                pos = nach_ticks;
            }
            am_zeilenanfang = false;
            continue;
        }

        let inhalt_rest = &text[inhalt_start..];
        let abschluss = if mehrzeilig {
            finde_zeilen_abschluss(inhalt_rest, zaun_len)
                .map(|(s, e)| (s, e, true))
                .or_else(|| {
                    finde_inline_abschluss(inhalt_rest, zaun_len).map(|(s, e)| (s, e, false))
                })
        } else {
            finde_inline_abschluss(inhalt_rest, zaun_len).map(|(s, e)| (s, e, false))
        };

        match abschluss {
            Some((rel_ende, rel_nach, zeilen_ende_erreicht)) => {
                bloecke.push((ist_json, &inhalt_rest[..rel_ende]));
                pos = inhalt_start + rel_nach;
                am_zeilenanfang = zeilen_ende_erreicht;
            }
            None => {
                bloecke.push((ist_json, inhalt_rest));
                break;
            }
        }
    }

    bloecke
}

fn finde_zeilen_abschluss(inhalt: &str, zaun_len: usize) -> Option<(usize, usize)> {
    let mut offset = 0;
    for zeile in inhalt.split_inclusive('\n') {
        let ohne_ws = zeile.trim_start_matches([' ', '\t']);
        let n = zaehle_backticks(ohne_ws);
        if n >= zaun_len && ohne_ws[n..].trim().is_empty() {
            return Some((offset, offset + zeile.len()));
        }
        offset += zeile.len();
    }
    None
}

fn finde_inline_abschluss(inhalt: &str, zaun_len: usize) -> Option<(usize, usize)> {
    let bytes = inhalt.as_bytes();
    let mut in_string = false;
    let mut escape = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if in_string {
            if escape {
                escape = false;
            } else if b == b'\\' {
                escape = true;
            } else if b == b'"' {
                in_string = false;
            }
            i += 1;
            continue;
        }
        if b == b'"' {
            in_string = true;
            i += 1;
        } else if b == b'`' {
            let start = i;
            while i < bytes.len() && bytes[i] == b'`' {
                i += 1;
            }
            if i - start >= zaun_len {
                return Some((start, i));
            }
        } else {
            i += 1;
        }
    }
    None
}

fn klammer_slice(text: &str, auf: u8, zu: u8) -> Option<&str> {
    let bytes = text.as_bytes();
    let mut pos = 0;
    while let Some(rel) = bytes[pos..].iter().position(|&b| b == auf) {
        let start = pos + rel;
        let ende = finde_passende_klammer(bytes, start, auf, zu)?;
        let kandidat = &text[start..=ende];
        if serde_json::from_str::<IgnoredAny>(kandidat).is_ok() {
            return Some(kandidat);
        }
        pos = ende + 1;
    }
    None
}

fn finde_passende_klammer(bytes: &[u8], start: usize, auf: u8, zu: u8) -> Option<usize> {
    let mut tiefe = 0usize;
    let mut in_string = false;
    let mut escape = false;
    for (i, &b) in bytes.iter().enumerate().skip(start) {
        if in_string {
            if escape {
                escape = false;
            } else if b == b'\\' {
                escape = true;
            } else if b == b'"' {
                in_string = false;
            }
            continue;
        }
        match b {
            b'"' => in_string = true,
            x if x == auf => tiefe += 1,
            x if x == zu => {
                tiefe -= 1;
                if tiefe == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn entzaune_strips_fences_with_preamble_epilogue_and_case_variants() {
        assert_eq!(entzaune(r#"  {"a": 1}  "#), r#"{"a": 1}"#);
        assert_eq!(entzaune("```json\n{\"a\": 1}\n```"), r#"{"a": 1}"#);
        assert_eq!(entzaune("```JSON\r\n{\"a\": 1}\r\n```"), r#"{"a": 1}"#);
        assert_eq!(entzaune("```\n[1, 2]\n```"), "[1, 2]");
        assert_eq!(
            entzaune("Hier ist die Antwort:\n```json\n{\"a\": 1}\n```\nViel Erfolg!"),
            r#"{"a": 1}"#
        );
        assert_eq!(entzaune("```json {\"a\": 1} ```"), r#"{"a": 1}"#);
        assert_eq!(entzaune("```json\n{\"a\": 1}"), r#"{"a": 1}"#);
        assert_eq!(
            entzaune("Hinweis:\n```text\nfoo\n```\nAntwort:\n```json\n{\"ok\": true}\n```"),
            r#"{"ok": true}"#
        );
        // Backticks inside bare or fenced JSON strings must not truncate the payload.
        assert_eq!(
            entzaune(r#"{"code": "```py\nx=1\n```"}"#),
            r#"{"code": "```py\nx=1\n```"}"#
        );
        assert_eq!(
            entzaune("```json\n{\"code\": \"```x```\"}\n```"),
            r#"{"code": "```x```"}"#
        );
    }

    #[test]
    fn objekt_slice_handles_bare_fenced_nested_and_surrounding_text() {
        assert_eq!(objekt_slice(r#"{"a": 1}"#), Some(r#"{"a": 1}"#));
        assert_eq!(objekt_slice("   {}\n"), Some("{}"));
        assert_eq!(
            objekt_slice(
                "Präambel:\n```json\n{\"a\": {\"b\": [1, {\"c\": \"}\"}]}}\n```\nNachspann"
            ),
            Some(r#"{"a": {"b": [1, {"c": "}"}]}}"#)
        );
        assert_eq!(
            objekt_slice(r#"Antwort: {"x": "escaped \"}" , "y": "\\"} (siehe {Kapitel 3})"#),
            Some(r#"{"x": "escaped \"}" , "y": "\\"}"#)
        );
        assert_eq!(
            objekt_slice(r#"Hinweis {kein json}: {"ok": true}"#),
            Some(r#"{"ok": true}"#)
        );
    }

    #[test]
    fn array_slice_handles_bare_fenced_nested_and_preamble_brackets() {
        assert_eq!(array_slice("[]"), Some("[]"));
        assert_eq!(
            array_slice("[[1, 2], [{\"k\": \"[x]\"}]]"),
            Some("[[1, 2], [{\"k\": \"[x]\"}]]")
        );
        assert_eq!(
            array_slice("Vergleich [s5 vs s4]:\n```json\n[{\"id\": \"r1\"}]\n```\nEnde [1]"),
            Some(r#"[{"id": "r1"}]"#)
        );
        assert_eq!(
            array_slice(r#"Vergleich [s5 vs s4]: [{"id": "r1"}] Hinweis [Ende]"#),
            Some(r#"[{"id": "r1"}]"#)
        );
    }

    #[test]
    fn rejects_empty_missing_truncated_and_broken_json() {
        for leer in ["", "   \n\t ", "kein json", "```json\n```", "```json"] {
            assert_eq!(objekt_slice(leer), None, "{leer:?}");
            assert_eq!(array_slice(leer), None, "{leer:?}");
        }
        assert_eq!(objekt_slice("} {"), None);
        assert_eq!(array_slice("] ["), None);
        assert_eq!(objekt_slice(r#"{"a": 1"#), None);
        assert_eq!(objekt_slice(r#"{"a": "unclosed}"#), None);
        assert_eq!(objekt_slice(r#"{"a": }"#), None);
        assert_eq!(array_slice("[1, 2"), None);
        assert_eq!(array_slice("[1, ]"), None);
        assert_eq!(objekt_slice("[1, 2]"), None);
        assert_eq!(array_slice(r#"{"a": 1}"#), None);
        // Truncated outer object must not silently return an inner sub-object.
        assert_eq!(
            objekt_slice(r#"{"variante_a": {"titel": "A"}, "variante_b": {"titel": "B""#),
            None
        );
    }

    #[test]
    fn handles_utf8_in_preamble_tags_and_values() {
        let mit_utf8 = "Übersicht (λ, ψₙ, 🚀):\n```json\n{\"formel\": \"ΔE = ħω\", \"zeichen\": \"äöüß — ✓\"}\n```\nSchluss €";
        assert_eq!(
            entzaune(mit_utf8),
            r#"{"formel": "ΔE = ħω", "zeichen": "äöüß — ✓"}"#
        );
        assert_eq!(
            objekt_slice(mit_utf8),
            Some(r#"{"formel": "ΔE = ħω", "zeichen": "äöüß — ✓"}"#)
        );
        assert_eq!(
            array_slice("€€ [\"äöü\", \"ψ(x)\"] €€"),
            Some(r#"["äöü", "ψ(x)"]"#)
        );
        // Multi-byte chars directly after an opening fence must not panic on slicing.
        assert_eq!(entzaune("```€€{\"a\": 1}```"), r#"€€{"a": 1}"#);
        assert_eq!(objekt_slice("```€€{\"a\": 1}```"), Some(r#"{"a": 1}"#));
    }

    #[test]
    fn handles_backticks_in_strings_with_preamble_single_line_unclosed_and_quad_fences() {
        // Bare JSON with preamble containing triple backticks inside a string value.
        let bare_preamble =
            "Hier die Antwort:\n{\"variante_a\": {\"html\": \"```py\\nx=1\\n```\"}}";
        assert_eq!(entzaune(bare_preamble), bare_preamble);
        assert_eq!(
            objekt_slice(bare_preamble),
            Some(r#"{"variante_a": {"html": "```py\nx=1\n```"}}"#)
        );
        assert_eq!(
            array_slice("Antwort:\n[{\"regel\": \"```x```\"}]"),
            Some(r#"[{"regel": "```x```"}]"#)
        );

        // Single-line and unclosed fences with backticks inside JSON strings.
        let single_line = "```json {\"code\": \"```x```\"} ```";
        assert_eq!(entzaune(single_line), r#"{"code": "```x```"}"#);
        assert_eq!(objekt_slice(single_line), Some(r#"{"code": "```x```"}"#));

        let unclosed = "```json\n{\"code\": \"```x```\"}";
        assert_eq!(entzaune(unclosed), r#"{"code": "```x```"}"#);
        assert_eq!(objekt_slice(unclosed), Some(r#"{"code": "```x```"}"#));

        // Inline opening fence with preamble before the JSON payload.
        assert_eq!(entzaune("Antwort: ```json\n{\"a\": 1}\n```"), r#"{"a": 1}"#);
        assert_eq!(
            objekt_slice("Antwort: ```json\n{\"a\": 1}\n```"),
            Some(r#"{"a": 1}"#)
        );

        // Quadruple-backtick fences (including triple backticks inside).
        assert_eq!(entzaune("````json\n{\"a\": 1}\n````"), r#"{"a": 1}"#);
        assert_eq!(
            objekt_slice("````json\n{\"code\": \"```x```\"}\n````"),
            Some(r#"{"code": "```x```"}"#)
        );
    }

    #[test]
    fn skips_preceding_non_json_and_empty_fences_and_falls_back_to_bare_json() {
        // Non-JSON fence followed by bare JSON.
        let text_dann_nackt = "Hinweis:\n```text\nBeispiel\n```\nAntwort:\n{\"ok\": true}";
        assert_eq!(objekt_slice(text_dann_nackt), Some(r#"{"ok": true}"#));

        // Non-JSON fence followed by untagged JSON fence.
        let text_dann_zaun = "Hinweis:\n```text\nfoo\n```\nAntwort:\n```\n{\"ok\": true}\n```";
        assert_eq!(objekt_slice(text_dann_zaun), Some(r#"{"ok": true}"#));

        // Empty json fence followed by populated json fence.
        let leer_dann_json = "```json\n```\n```json\n{\"ok\": true}\n```";
        assert_eq!(entzaune(leer_dann_json), r#"{"ok": true}"#);
        assert_eq!(objekt_slice(leer_dann_json), Some(r#"{"ok": true}"#));

        // Same fallback behavior for JSON arrays.
        assert_eq!(
            array_slice("Hinweis:\n```text\nBeispiel\n```\nAntwort:\n[1, 2]"),
            Some("[1, 2]")
        );
        assert_eq!(
            array_slice("```json\n```\n```json\n[1, 2]\n```"),
            Some("[1, 2]")
        );
    }

    #[test]
    fn ignores_stray_inline_backticks_in_prose_and_accepts_valid_inline_fences() {
        let prosa_text = "Hinweis: Statt ```text liefere ich JSON:\n```json\n{\"ok\": true}\n```";
        assert_eq!(entzaune(prosa_text), r#"{"ok": true}"#);
        assert_eq!(objekt_slice(prosa_text), Some(r#"{"ok": true}"#));

        let prosa_mit_alt_json =
            "Hinweis: Statt ```text (z. B. {\"alt\": 1}) liefere ich JSON:\n```json\n{\"neu\": 2}\n```";
        assert_eq!(entzaune(prosa_mit_alt_json), r#"{"neu": 2}"#);
        assert_eq!(objekt_slice(prosa_mit_alt_json), Some(r#"{"neu": 2}"#));

        let prosa_leer_zaun = "Hinweis: ```\n```json\n{\"ok\": true}\n```";
        assert_eq!(entzaune(prosa_leer_zaun), r#"{"ok": true}"#);
        assert_eq!(objekt_slice(prosa_leer_zaun), Some(r#"{"ok": true}"#));

        let prosa_offenes_zitat = "Hinweis: nutze ``` für \"Code.\n```json\n{\"ok\": true}\n```";
        assert_eq!(entzaune(prosa_offenes_zitat), r#"{"ok": true}"#);
        assert_eq!(objekt_slice(prosa_offenes_zitat), Some(r#"{"ok": true}"#));

        let prosa_json_wort =
            "Hinweis: Statt ```json bitte kein Markdown:\n```json\n{\"ok\": true}\n```";
        assert_eq!(entzaune(prosa_json_wort), r#"{"ok": true}"#);
        assert_eq!(objekt_slice(prosa_json_wort), Some(r#"{"ok": true}"#));

        // Valid inline fences: same-line closed untagged, inline json, and colon-tagged json.
        assert_eq!(entzaune("Antwort: ```{\"a\": 1}```"), r#"{"a": 1}"#);
        assert_eq!(
            objekt_slice("Antwort: ```{\"a\": 1}```"),
            Some(r#"{"a": 1}"#)
        );
        assert_eq!(entzaune("Antwort: ```json {\"a\": 1} ```"), r#"{"a": 1}"#);
        assert_eq!(
            objekt_slice("Antwort: ```json {\"a\": 1} ```"),
            Some(r#"{"a": 1}"#)
        );
        assert_eq!(
            entzaune("Antwort: ```json:\n{\"a\": 1}\n```"),
            r#"{"a": 1}"#
        );
        assert_eq!(
            objekt_slice("Antwort: ```json:\n{\"a\": 1}\n```"),
            Some(r#"{"a": 1}"#)
        );
    }
}
