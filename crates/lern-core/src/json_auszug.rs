//! Extracts JSON payloads from LLM text responses (with or without Markdown code fences).

use serde::de::IgnoredAny;

/// Strips an optional Markdown code fence (including preamble/epilogue around it and an
/// optional language tag such as `json`). Returns the trimmed input unchanged when no fence
/// is present.
pub fn entzaune(roh: &str) -> &str {
    let getrimmt = roh.trim();
    let Some(start) = finde_oeffnenden_zaun(getrimmt) else {
        return getrimmt;
    };
    let inhalt = strip_zaun_sprache(&getrimmt[start + 3..]);
    match finde_schliessenden_zaun(inhalt) {
        Some(ende) => inhalt[..ende].trim(),
        None => inhalt.trim(),
    }
}

/// Extracts the first valid top-level JSON object (`{...}`) from an LLM response.
pub fn objekt_slice(roh: &str) -> Option<&str> {
    klammer_slice(entzaune(roh), b'{', b'}')
}

/// Extracts the first valid top-level JSON array (`[...]`) from an LLM response.
pub fn array_slice(roh: &str) -> Option<&str> {
    klammer_slice(entzaune(roh), b'[', b']')
}

fn finde_oeffnenden_zaun(text: &str) -> Option<usize> {
    let mut erster: Option<usize> = None;
    let mut offset = 0;
    for zeile in text.split_inclusive('\n') {
        let rest = zeile.trim_start_matches([' ', '\t']);
        if let Some(nach) = rest.strip_prefix("```") {
            let pos = offset + (zeile.len() - rest.len());
            if nach.trim().eq_ignore_ascii_case("json") {
                return Some(pos);
            }
            erster.get_or_insert(pos);
        }
        offset += zeile.len();
    }
    if erster.is_some() {
        return erster;
    }
    // Avoid matching backticks inside a bare JSON string value.
    if text.starts_with(['{', '[']) {
        return None;
    }
    text.find("```")
}

fn strip_zaun_sprache(rest: &str) -> &str {
    if let Some(nl) = rest.find('\n') {
        let kopf = rest[..nl].trim();
        if kopf
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        {
            return &rest[nl + 1..];
        }
    }
    let ohne_ws = rest.trim_start_matches([' ', '\t']);
    if ohne_ws
        .get(..4)
        .is_some_and(|p| p.eq_ignore_ascii_case("json"))
    {
        let nach = &ohne_ws[4..];
        if nach.is_empty()
            || nach.starts_with(|c: char| c.is_whitespace() || matches!(c, '{' | '[' | '`'))
        {
            return nach;
        }
    }
    rest
}

fn finde_schliessenden_zaun(inhalt: &str) -> Option<usize> {
    let mut offset = 0;
    for zeile in inhalt.split_inclusive('\n') {
        if zeile.trim_start_matches([' ', '\t']).starts_with("```") {
            return Some(offset);
        }
        offset += zeile.len();
    }
    inhalt.find("```")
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
}
