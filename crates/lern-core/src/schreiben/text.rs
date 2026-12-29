//! Finding words and sentences in a Markdown text, the fixed rules and the word count.
//! Everything here works on byte offsets; `schreiben` turns them into UTF-16 for the editor.
//! Ported from the `logic` block of `docs/entwurf/v0.8.30/schreib-coach/index.html`, which
//! stays the reference for the behaviour (its tests are in `tests.rs`).

use super::Art;

/// Inline Markdown emphasis/highlight markers (`**`, `*`, `__`, `_`, `~~`, `==`).
pub(crate) const MD_INLINE: &[char] = &['*', '_', '~', '='];

/// A word char of the draft's TOKEN: letters, digits and combining marks.
fn word_char(c: char) -> bool {
    c.is_alphanumeric() || combining(c)
}

/// Combining marks, so a decomposed umlaut (u + U+0308) stays one word.
fn combining(c: char) -> bool {
    matches!(c as u32, 0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F)
}

fn letter(c: char) -> bool {
    c.is_alphabetic()
}

/// Replaces every non-`\n` byte in `out[start..end]` with ASCII space and marks `skipped`,
/// preserving exact byte offsets and line boundaries (`start` and `end` must be char boundaries).
fn mask_bytes(out: &mut [u8], skipped: &mut [bool], start: usize, end: usize) {
    for (b, s) in out[start..end].iter_mut().zip(&mut skipped[start..end]) {
        if *b != b'\n' {
            *b = b' ';
        }
        *s = true;
    }
}

/// Length of leading blockquote markers (`^\s*(?:>[ \t]?)*`) on a single line.
fn quote_prefix_len(line: &str) -> usize {
    let bytes = line.as_bytes();
    let mut i = 0;
    let mut last_quote = 0;
    loop {
        while i < bytes.len() && matches!(bytes[i], b' ' | b'\t') {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == b'>' {
            i += 1;
            if i < bytes.len() && matches!(bytes[i], b' ' | b'\t') {
                i += 1;
            }
            last_quote = i;
        } else {
            return last_quote;
        }
    }
}

/// YAML frontmatter at byte 0 (`---\n...\n---` or `...`): returns its end byte offset if present.
fn frontmatter_end(text: &str) -> Option<usize> {
    let first_nl = text.find('\n')?;
    if text[..first_nl].trim_end_matches('\r') != "---" {
        return None;
    }
    let mut i = first_nl + 1;
    let mut has_key = false;
    while i < text.len() {
        let nl = text[i..].find('\n').map_or(text.len(), |k| i + k);
        let line = text[i..nl].trim_end_matches('\r');
        let next = if nl < text.len() { nl + 1 } else { nl };
        if line == "---" || line == "..." {
            return has_key.then_some(next);
        }
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            let yaml_like = line.starts_with([' ', '\t'])
                || trimmed.starts_with('#')
                || trimmed.starts_with("- ")
                || trimmed.contains(':');
            if !yaml_like {
                return None;
            }
            if trimmed.contains(':') {
                has_key = true;
            }
        }
        i = next;
    }
    None
}

/// End of a fenced code block starting at `p` (line content after optional spaces/`>`).
/// Unclosed fences mask to EOF so live typing inside a code block causes no false positives.
fn fenced_code_end(text: &str, p: usize, line_end: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let ch = *bytes.get(p)?;
    if ch != b'`' && ch != b'~' {
        return None;
    }
    let mut n = 0;
    while p + n < line_end && bytes[p + n] == ch {
        n += 1;
    }
    if n < 3 {
        return None;
    }
    // CommonMark: backtick info strings cannot contain backticks (```` ```code``` ```` is inline).
    if ch == b'`' && text[p + n..line_end].contains('`') {
        return None;
    }
    let mut i = if line_end < text.len() {
        line_end + 1
    } else {
        return Some(text.len());
    };
    let mut loose_close = None;
    while i < text.len() {
        let nl = text[i..].find('\n').map_or(text.len(), |k| i + k);
        let q = i + quote_prefix_len(&text[i..nl]);
        let trimmed = text[q..nl].trim_start_matches([' ', '\t']);
        let fence_start = nl - trimmed.len();
        let mut m = 0;
        while fence_start + m < nl && bytes[fence_start + m] == ch {
            m += 1;
        }
        if m >= n {
            let tail = &text[fence_start + m..nl];
            if tail.trim_end_matches([' ', '\t', '\r']).is_empty() {
                return Some(fence_start + m);
            }
            // Keep compatibility with ```` ```\ncode\n``` Ende ```` when no proper closing fence follows.
            if loose_close.is_none() && tail.starts_with([' ', '\t']) {
                loose_close = Some(fence_start + m);
            }
        }
        i = if nl < text.len() { nl + 1 } else { nl };
    }
    Some(loose_close.unwrap_or(text.len()))
}

/// End of a `$$` block starting on its own line (matches `mathe.ts`: stops at `$$` or blank line).
fn display_math_block_end(text: &str, p: usize, line_end: usize) -> Option<usize> {
    if !text[p..line_end].starts_with("$$") {
        return None;
    }
    // Single-line `$$...$$` is handled inline below.
    if find_unescaped(&text[p + 2..line_end], "$$").is_some() {
        return None;
    }
    let mut i = if line_end < text.len() {
        line_end + 1
    } else {
        return Some(text.len());
    };
    while i < text.len() {
        let nl = text[i..].find('\n').map_or(text.len(), |k| i + k);
        let q = i + quote_prefix_len(&text[i..nl]);
        if let Some(k) = find_unescaped(&text[q..nl], "$$") {
            return Some(q + k + 2);
        }
        if text[q..nl].trim().is_empty() {
            return Some(i);
        }
        i = if nl < text.len() { nl + 1 } else { nl };
    }
    Some(text.len())
}

/// First unescaped occurrence of ASCII `needle` in `s`.
fn find_unescaped(s: &str, needle: &str) -> Option<usize> {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i + needle.len() <= bytes.len() {
        if bytes[i] == b'\\' {
            i += 2;
            continue;
        }
        if &bytes[i..i + needle.len()] == needle.as_bytes() {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// Byte offset of the next blank line (LF/CRLF or blockquote-only blank line) after `from`.
fn paragraph_end(text: &str, from: usize) -> usize {
    let mut pos = from;
    while let Some(k) = text[pos..].find('\n') {
        let line_start = pos + k + 1;
        let nl = text[line_start..]
            .find('\n')
            .map_or(text.len(), |m| line_start + m);
        let q = quote_prefix_len(&text[line_start..nl]);
        if text[line_start + q..nl].trim().is_empty() {
            return pos + k;
        }
        pos = nl;
    }
    text.len()
}

/// Inline code span starting at `i` (at `` ` ``): exact run of `n` backticks on the same line,
/// or within the current paragraph (stopping at blank lines) for `n >= 3` inline fences.
fn inline_code_end(text: &str, i: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let mut n = 0;
    while i + n < bytes.len() && bytes[i + n] == b'`' {
        n += 1;
    }
    if n == 0 {
        return None;
    }
    let limit = if n >= 3 {
        paragraph_end(text, i + n)
    } else {
        text[i + n..].find('\n').map_or(text.len(), |k| i + n + k)
    };
    let mut j = i + n;
    while j < limit {
        if bytes[j] == b'`' {
            let mut m = 0;
            while j + m < limit && bytes[j + m] == b'`' {
                m += 1;
            }
            if m == n {
                return Some(j + m);
            }
            j += m;
        } else {
            j += 1;
        }
    }
    None
}

/// Matching `]` on the same line for `[` at `open`, handling escapes, inline code and nested `[]`.
fn find_closing_bracket(text: &str, open: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let line_end = text[open..].find('\n').map_or(text.len(), |k| open + k);
    let mut i = open + 1;
    let mut depth = 1u32;
    while i < line_end {
        match bytes[i] {
            b'\\' => i += 2,
            b'`' => {
                if let Some(e) = inline_code_end(text, i) {
                    i = e.min(line_end);
                } else {
                    i += 1;
                }
            }
            b'[' => {
                depth += 1;
                i += 1;
            }
            b']' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    None
}

/// Matching `)` on the same line for `(` at `open` (Markdown link destination with nested parens
/// like Wikipedia URLs or `<...>` destinations).
fn find_link_dest_end(text: &str, open: usize) -> Option<usize> {
    let bytes = text.as_bytes();
    let line_end = text[open..].find('\n').map_or(text.len(), |k| open + k);
    let mut i = open + 1;
    let mut depth = 1u32;
    let mut in_angle = false;
    while i < line_end {
        match bytes[i] {
            b'\\' => i += 2,
            b'<' if !in_angle && depth == 1 => {
                in_angle = true;
                i += 1;
            }
            b'>' if in_angle => {
                in_angle = false;
                i += 1;
            }
            b'(' if !in_angle => {
                depth += 1;
                i += 1;
            }
            b')' if !in_angle => {
                depth -= 1;
                if depth == 0 {
                    return Some(i + 1);
                }
                i += 1;
            }
            _ => i += 1,
        }
    }
    None
}

/// If `open` (`[`) opens `[Label](dest)` or `[Label][ref]`, returns `(close_bracket, link_end)`.
fn link_parts(text: &str, open: usize) -> Option<(usize, usize)> {
    let close = find_closing_bracket(text, open)?;
    let bytes = text.as_bytes();
    match bytes.get(close + 1).copied() {
        Some(b'(') => Some((close, find_link_dest_end(text, close + 1)?)),
        Some(b'[') => {
            let ref_end = find_closing_bracket(text, close + 1)?;
            Some((close, ref_end + 1))
        }
        _ => None,
    }
}

/// Autolink (`<https://...>`, `<mailto:...>`, `<a@b.c>`) or HTML tag (`<br>`, `</sub>`, `<a href="...">`).
fn html_or_autolink_end(text: &str, i: usize) -> Option<usize> {
    let line_end = text[i..].find('\n').map_or(text.len(), |k| i + k);
    let rest = &text[i + 1..line_end];
    let close_rel = rest.find('>')?;
    let inner = &rest[..close_rel];
    if inner.is_empty() || inner.contains('<') {
        return None;
    }
    // Autolink: no whitespace, contains `://` or `@` (or `mailto:`).
    if !inner.contains(char::is_whitespace)
        && (inner.contains("://") || inner.starts_with("mailto:") || inner.contains('@'))
    {
        return Some(i + 1 + close_rel + 1);
    }
    // HTML tag: `</?tagName` followed by `>`, `/>`, or whitespace + attributes (`=` / `/` / `open`).
    let tag = inner.strip_prefix('/').unwrap_or(inner);
    let mut chars = tag.chars();
    if !chars.next().is_some_and(|c| c.is_ascii_alphabetic()) {
        return None;
    }
    let name_len = tag
        .find(|c: char| !(c.is_ascii_alphanumeric() || c == '-'))
        .unwrap_or(tag.len());
    let after = &tag[name_len..];
    let valid_tag = after.is_empty()
        || after == "/"
        || (after.starts_with([' ', '\t'])
            && !inner.starts_with('/')
            && (after.contains('=')
                || after.trim_end().ends_with('/')
                || after.trim().eq_ignore_ascii_case("open")));
    valid_tag.then_some(i + 1 + close_rel + 1)
}

/// Length of a footnote definition prefix `[^id]:` at the start of `s` (non-empty `id` without
/// whitespace or `]`).
fn footnote_def_len(s: &str) -> Option<usize> {
    let rest = s.strip_prefix("[^")?;
    let k = rest.find("]:")?;
    let id = &rest[..k];
    (k > 0 && !id.contains(|c: char| c.is_whitespace() || c == ']')).then_some(2 + k + 2)
}

/// Length of an Obsidian/GitHub callout marker `[!KIND]`, `[!KIND]+`, or `[!KIND]-` at the start
/// of `s` (non-empty `KIND` without whitespace).
fn callout_marker_len(s: &str) -> Option<usize> {
    let rest = s.strip_prefix("[!")?;
    let k = rest.find(']')?;
    if k == 0 || rest[..k].contains(char::is_whitespace) {
        return None;
    }
    let mut end = 2 + k + 1;
    if matches!(s.as_bytes().get(end), Some(b'+' | b'-')) {
        end += 1;
    }
    Some(end)
}

/// Whether the remainder after `[label]:` is a valid CommonMark link reference destination
/// (single non-whitespace token or `<...>`) plus an optional quoted/parenthesized title.
fn is_link_ref_rest(s: &str) -> bool {
    let s = s.trim();
    if s.is_empty() {
        return false;
    }
    let after_dest = if let Some(inner) = s.strip_prefix('<') {
        let Some(gt) = find_unescaped(inner, ">") else {
            return false;
        };
        if inner[..gt].contains('<') {
            return false;
        }
        &inner[gt + 1..]
    } else {
        let end = s.find(char::is_whitespace).unwrap_or(s.len());
        &s[end..]
    };
    let title = after_dest.trim();
    if title.is_empty() {
        return true;
    }
    if after_dest.len() == title.len() {
        return false;
    }
    let (open, close) = match title.as_bytes()[0] {
        b'"' => ('"', "\""),
        b'\'' => ('\'', "'"),
        b'(' => ('(', ")"),
        _ => return false,
    };
    let inner = &title[open.len_utf8()..];
    find_unescaped(inner, close).is_some_and(|k| k + close.len() == inner.len())
}

/// Number of `>` markers in `line[..prefix_len]`.
fn quote_depth(line: &str, prefix_len: usize) -> usize {
    line.as_bytes()[..prefix_len]
        .iter()
        .filter(|&&b| b == b'>')
        .count()
}

/// The text with every never-checked part replaced by spaces (preserving `\n`), byte for byte,
/// so offsets and line boundaries stay identical.
pub(crate) fn mask(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = bytes.to_vec();
    let mut skipped = vec![false; bytes.len()];
    let mut i = 0;

    if let Some(end) = frontmatter_end(text) {
        mask_bytes(&mut out, &mut skipped, 0, end);
        i = end;
    }

    while i < text.len() {
        // Line-start Markdown blocks: fenced code, display math blocks, link ref defs, footnotes, callouts.
        if i == 0 || bytes[i - 1] == b'\n' {
            let line_end = text[i..].find('\n').map_or(text.len(), |k| i + k);
            let q = quote_prefix_len(&text[i..line_end]);
            let lead_ws = text[i + q..line_end].len()
                - text[i + q..line_end].trim_start_matches([' ', '\t']).len();
            let p = i + q + lead_ws;
            if p < line_end {
                if let Some(end) = fenced_code_end(text, p, line_end) {
                    mask_bytes(&mut out, &mut skipped, p, end);
                    i = end;
                    continue;
                }
                if let Some(end) = display_math_block_end(text, p, line_end) {
                    mask_bytes(&mut out, &mut skipped, p, end);
                    i = end;
                    continue;
                }
                // Footnote definition prefix `[^id]:` -> mask prefix only so its prose is checked.
                if let Some(len) = footnote_def_len(&text[p..line_end]) {
                    mask_bytes(&mut out, &mut skipped, p, p + len);
                } else if text[p..line_end].starts_with('[') && !text[p..line_end].starts_with("[[")
                {
                    // Link reference definition `[id]: url ...` -> mask whole line.
                    if let Some(close) = find_closing_bracket(text, p) {
                        if close > p + 1
                            && bytes.get(close + 1) == Some(&b':')
                            && is_link_ref_rest(&text[close + 2..line_end])
                        {
                            mask_bytes(&mut out, &mut skipped, p, line_end);
                            i = line_end;
                            continue;
                        }
                    }
                }
                // Blockquote callout marker `> [!NOTE]` / `> [!TIP]+`
                if q > 0 {
                    if let Some(len) = callout_marker_len(&text[p..line_end]) {
                        mask_bytes(&mut out, &mut skipped, p, p + len);
                    }
                }
            }
        }

        // Already masked (e.g. closing `](dest)` or `]]` of a link whose label was scanned).
        if skipped[i] {
            i += 1;
            continue;
        }

        let r = &text[i..];

        // HTML comment `<!-- ... -->` (multi-line; unclosed masks to EOF).
        if let Some(rest) = r.strip_prefix("<!--") {
            let end = rest.find("-->").map_or(text.len(), |k| i + 4 + k + 3);
            mask_bytes(&mut out, &mut skipped, i, end);
            i = end;
            continue;
        }

        // Display math `$$...$$`
        if let Some(rest) = r.strip_prefix("$$") {
            if let Some(k) = find_unescaped(rest, "$$") {
                let end = i + 2 + k + 2;
                mask_bytes(&mut out, &mut skipped, i, end);
                i = end;
            } else {
                i += 2;
            }
            continue;
        }

        // Inline math `$...$` (stays on one line; respects `\$`).
        if r.starts_with('$') {
            let line_end = r.find('\n').map_or(text.len(), |k| i + k);
            if let Some(k) = find_unescaped(&text[i + 1..line_end], "$") {
                if k > 0 {
                    let end = i + 1 + k + 1;
                    mask_bytes(&mut out, &mut skipped, i, end);
                    i = end;
                    continue;
                }
            }
        }

        // Backslash: LaTeX math `\(..\)` / `\[..\]`, LaTeX `\cmd`, or escaped punctuation (`\$`, `\*`, ...).
        if let Some(rest) = r.strip_prefix('\\') {
            if let Some(inner) = rest.strip_prefix('(') {
                if let Some(k) = inner.find("\\)") {
                    let end = i + 2 + k + 2;
                    mask_bytes(&mut out, &mut skipped, i, end);
                    i = end;
                    continue;
                }
            }
            if let Some(inner) = rest.strip_prefix('[') {
                if let Some(k) = inner.find("\\]") {
                    let end = i + 2 + k + 2;
                    mask_bytes(&mut out, &mut skipped, i, end);
                    i = end;
                    continue;
                }
            }
            let k = rest
                .find(|c: char| !c.is_ascii_alphabetic())
                .unwrap_or(rest.len());
            if k > 0 {
                let end = i + 1 + k;
                mask_bytes(&mut out, &mut skipped, i, end);
                i = end;
                continue;
            }
            if let Some(next) = rest.chars().next().filter(|c| c.is_ascii_punctuation()) {
                mask_bytes(&mut out, &mut skipped, i, i + 1);
                i += 1 + next.len_utf8();
                continue;
            }
        }

        // Inline code (`` `...` ``, `` ``...`` ``, inline ```` ```...``` ````).
        if r.starts_with('`') {
            if let Some(end) = inline_code_end(text, i) {
                mask_bytes(&mut out, &mut skipped, i, end);
                i = end;
                continue;
            }
            let mut n = 0;
            while i + n < bytes.len() && bytes[i + n] == b'`' {
                n += 1;
            }
            i += n;
            continue;
        }

        // Wikilink embed `![[...]]`
        if r.starts_with("![[") {
            let line_end = r.find('\n').map_or(text.len(), |k| i + k);
            if let Some(k) = text[i + 3..line_end].find("]]") {
                let end = i + 3 + k + 2;
                mask_bytes(&mut out, &mut skipped, i, end);
                i = end;
                continue;
            }
        }

        // Image `![alt](dest)` or `![alt][ref]`
        if r.starts_with("![") {
            if let Some((_, end)) = link_parts(text, i + 1) {
                mask_bytes(&mut out, &mut skipped, i, end);
                i = end;
                continue;
            }
        }

        // Wikilink `[[target]]` (masked whole) or `[[target|Alias]]` (alias kept for spell check).
        if r.starts_with("[[") {
            let line_end = r.find('\n').map_or(text.len(), |k| i + k);
            if let Some(k) = text[i + 2..line_end].find("]]") {
                let close = i + 2 + k;
                let inner = &text[i + 2..close];
                if let Some(bar) = inner.find('|') {
                    if !inner[bar + 1..].trim().is_empty() {
                        mask_bytes(&mut out, &mut skipped, i, i + 2 + bar + 1);
                        mask_bytes(&mut out, &mut skipped, close, close + 2);
                        i = i + 2 + bar + 1;
                        continue;
                    }
                }
                mask_bytes(&mut out, &mut skipped, i, close + 2);
                i = close + 2;
                continue;
            }
        }

        // Inline footnote reference `[^id]`
        if r.starts_with("[^") {
            let line_end = r.find('\n').map_or(text.len(), |k| i + k);
            if let Some(k) = text[i + 2..line_end].find(']') {
                if k > 0 && !text[i + 2..i + 2 + k].contains(char::is_whitespace) {
                    let end = i + 2 + k + 1;
                    mask_bytes(&mut out, &mut skipped, i, end);
                    i = end;
                    continue;
                }
            }
        }

        // Markdown link `[Label](dest)` or `[Label][ref]` -> keep `Label`, mask `[` and `](dest)`.
        if r.starts_with('[') {
            if let Some((close, end)) = link_parts(text, i) {
                mask_bytes(&mut out, &mut skipped, i, i + 1);
                mask_bytes(&mut out, &mut skipped, close, end);
                i += 1;
                continue;
            }
        }

        // Autolink or HTML tag `<...>`
        if r.starts_with('<') {
            if let Some(end) = html_or_autolink_end(text, i) {
                mask_bytes(&mut out, &mut skipped, i, end);
                i = end;
                continue;
            }
        }

        // Bare URLs (`https://...`, `http://...`, `www....`)
        let mut url_end = None;
        for prefix in ["https://", "http://", "www."] {
            if let Some(rest) = r.strip_prefix(prefix) {
                let k = rest.find(char::is_whitespace).unwrap_or(rest.len());
                if k > 0 {
                    url_end = Some(i + prefix.len() + k);
                    break;
                }
            }
        }
        if let Some(end) = url_end {
            mask_bytes(&mut out, &mut skipped, i, end);
            i = end;
            continue;
        }

        let c = r.chars().next().expect("char boundary");
        i += c.len_utf8();
    }

    String::from_utf8(out).expect("mask preserves UTF-8 char boundaries")
}

/// Whether an AI finding over `text[a..e]` with replacement `right` would flag or corrupt Markdown
/// syntax (masked code/math/links/HTML, bare syntax markers, or dropped inline formatting).
pub(crate) fn touches_markdown(text: &str, masked: &str, a: usize, e: usize, right: &str) -> bool {
    if a >= e
        || e > text.len()
        || !text.is_char_boundary(a)
        || !text.is_char_boundary(e)
        || masked.as_bytes()[a..e] != text.as_bytes()[a..e]
    {
        return true;
    }
    let slice = &text[a..e];
    let has_prose = slice.chars().any(|c| {
        c.is_alphanumeric()
            || matches!(
                c,
                '.' | ',' | ';' | ':' | '!' | '?' | '-' | '\'' | '’' | '"' | '„' | '“'
            )
    });
    if !has_prose {
        return true;
    }
    for pat in ["*", "_", "~~", "=="] {
        if slice.matches(pat).count() != right.matches(pat).count() {
            return true;
        }
    }
    false
}

/// The draft's TOKEN at `i` (a word char there): word chars joined by `'`, `’` or `-`.
fn token_end(t: &str, i: usize) -> usize {
    let run = |from: usize| {
        t[from..]
            .find(|c: char| !word_char(c))
            .map_or(t.len(), |k| from + k)
    };
    let mut end = run(i);
    loop {
        let mut it = t[end..].chars();
        match (it.next(), it.next()) {
            (Some(j @ ('\'' | '’' | '-')), Some(c)) if word_char(c) => {
                end = run(end + j.len_utf8());
            }
            _ => return end,
        }
    }
}

/// All tokens of `t` as byte ranges, left to right.
fn tokens(t: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(k) = t[i..].find(word_char) {
        let start = i + k;
        let end = token_end(t, start);
        out.push((start, end));
        i = end;
    }
    out
}

/// A word with its place (bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct W {
    pub word: String,
    pub start: usize,
    pub end: usize,
}

/// The words to check: no digits, at least two letters, nothing in formulas, code or links.
pub(crate) fn words(text: &str) -> Vec<W> {
    words_masked(text, &mask(text))
}

pub(crate) fn words_masked(text: &str, masked: &str) -> Vec<W> {
    tokens(masked)
        .into_iter()
        .filter_map(|(start, end)| {
            let w = &text[start..end];
            let ok =
                !w.chars().any(char::is_numeric) && w.chars().filter(|c| letter(*c)).count() >= 2;
            ok.then(|| W {
                word: w.to_string(),
                start,
                end,
            })
        })
        .collect()
}

// shortcut: a short list of abbreviations; an unknown one ends the sentence and rule b may mark
// one word too many, upgrade by adding it here.
const ABBR: [&str; 21] = [
    "bzw.", "usw.", "vgl.", "ca.", "etc.", "evtl.", "ggf.", "inkl.", "bspw.", "Bsp.", "Nr.", "Dr.",
    "Prof.", "Abb.", "Kap.", "Gl.", "ff.", "resp.", "vs.", "Fig.", "Eq.",
];

/// `z.B.`, `3.` or a listed abbreviation.
fn is_abbr(tok: &str) -> bool {
    let letters_dots = {
        let cs: Vec<char> = tok.chars().collect();
        !cs.is_empty()
            && cs.len().is_multiple_of(2)
            && cs.chunks(2).all(|p| letter(p[0]) && p[1] == '.')
    };
    // An ordinal ("am 3. Mai") has one or two digits; "2020." ends the sentence.
    let number = tok
        .strip_suffix('.')
        .is_some_and(|n| (1..=2).contains(&n.len()) && n.chars().all(|c| c.is_ascii_digit()));
    letters_dots || number || ABBR.contains(&tok)
}

/// The last run of non-space chars (`\S+$`), empty if there is none at the very end.
fn last_token(s: &str) -> &str {
    s.rsplit(char::is_whitespace).next().unwrap_or("")
}

fn trim_lead_nonword(s: &str) -> &str {
    s.trim_start_matches(|c: char| !c.is_alphanumeric())
}

const CLOSE_MD: &[char] = &[
    '"', '\'', '»', '«', '“', '”', '„', '‘', '’', ')', ']', '*', '_', '~', '=',
];

fn is_setext_underline(head: &str) -> bool {
    let t = head.trim_end();
    !t.is_empty() && (t.bytes().all(|b| b == b'=') || t.bytes().all(|b| b == b'-'))
}

fn is_table_separator(head: &str) -> bool {
    let t = head.trim_end();
    t.contains('|')
        && t.contains('-')
        && t.bytes()
            .all(|b| matches!(b, b'|' | b'-' | b':' | b' ' | b'\t'))
}

/// A sentence with its place (bytes). `done`: it may be checked.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct S {
    pub start: usize,
    pub end: usize,
    pub text: String,
    pub done: bool,
    pub prev: String,
}

/// Sentences with positions. Done: ended by `.`, `!`, `?` (also at the end of the text), by a
/// line break, or (the last one) after the pause with the cursor not inside its last word.
/// Headings, list points without end mark and empty lines are none.
// shortcut: a list point counts as "without verb" when it has no end mark, upgrade if he writes
// list points as sentences without one.
pub(crate) fn sentences(text: &str, pos: Option<usize>, idle: bool) -> Vec<S> {
    sentences_masked(text, &mask(text), pos, idle)
}

pub(crate) fn sentences_masked(text: &str, masked: &str, pos: Option<usize>, idle: bool) -> Vec<S> {
    let mut lines: Vec<(usize, usize)> = Vec::new();
    let mut ls = 0;
    for line in masked.split('\n') {
        let le = ls + line.len();
        lines.push((ls, le));
        ls = le + 1;
    }

    // Detect table blocks (including headerless `a | b` tables anchored by a `--- | ---` separator).
    let mut table_row = vec![false; lines.len()];
    for (idx, &(a, b)) in lines.iter().enumerate() {
        let q = quote_prefix_len(&masked[a..b]);
        let qd = quote_depth(&masked[a..b], q);
        let head = masked[a + q..b].trim_start();
        if head.starts_with('|') {
            table_row[idx] = true;
        }
        if is_table_separator(head) {
            table_row[idx] = true;
            if idx > 0 {
                let (pa, pb) = lines[idx - 1];
                let pq = quote_prefix_len(&masked[pa..pb]);
                if quote_depth(&masked[pa..pb], pq) == qd && masked[pa + pq..pb].contains('|') {
                    table_row[idx - 1] = true;
                }
            }
            for k in (idx + 1)..lines.len() {
                let (na, nb) = lines[k];
                let nq = quote_prefix_len(&masked[na..nb]);
                let nh = masked[na + nq..nb].trim_start();
                if quote_depth(&masked[na..nb], nq) != qd || nh.is_empty() || !nh.contains('|') {
                    break;
                }
                table_row[k] = true;
            }
        }
    }

    let mut out: Vec<S> = Vec::new();
    let mut add = |mut a: usize, mut b: usize, done: Option<bool>| {
        let lead = text[a..b].len() - text[a..b].trim_start().len();
        a += lead;
        b = a + text[a..b].trim_end().len();
        if !masked[a..b].chars().any(letter) {
            return;
        }
        let s = &text[a..b];
        let last = last_token(s).len();
        let done = done.unwrap_or_else(|| idle && !pos.is_some_and(|p| p > b - last && p < b));
        let prev = out.last().map(|x: &S| x.text.clone()).unwrap_or_default();
        out.push(S {
            start: a,
            end: b,
            text: s.to_string(),
            done,
            prev,
        });
    };

    for (idx, &(line_start, le)) in lines.iter().enumerate() {
        let line = &masked[line_start..le];
        let nl = le < text.len();
        let q = quote_prefix_len(line);
        let qd = quote_depth(line, q);
        let raw_trimmed = text[line_start + q..le].trim_start_matches([' ', '\t']);
        let raw_start = le - raw_trimmed.len();
        // Skip footnote definition prefix `[^id]:` like a list marker so sentence rules see prose.
        let content_start = if let Some(fn_len) = footnote_def_len(raw_trimmed) {
            let after = &raw_trimmed[fn_len..];
            let sp = after.len() - after.trim_start_matches([' ', '\t']).len();
            raw_start + fn_len + sp
        } else {
            line_start + q
        };
        let content_masked = &masked[content_start..le];
        let head = content_masked.trim_start();
        let head_start = le - head.len();
        if head.is_empty() || head.starts_with('#') || table_row[idx] {
            continue;
        }
        // Callout header line `> [!NOTE] Titel` behaves like a heading.
        if q > 0 && callout_marker_len(raw_trimmed).is_some() {
            continue;
        }
        // Setext heading: non-empty line immediately followed by `===` or `---`.
        if let Some(&(na, nb)) = lines.get(idx + 1) {
            let nq = quote_prefix_len(&masked[na..nb]);
            if quote_depth(&masked[na..nb], nq) == qd
                && is_setext_underline(masked[na + nq..nb].trim_start())
            {
                continue;
            }
        }
        // Check list marker on raw text at `head_start` so a masked formula (`- $x$ ...`) is not skipped.
        let item = (masked.as_bytes()[head_start] == text.as_bytes()[head_start])
            .then(|| list_item(&text[head_start..le]))
            .flatten();
        if item.is_some()
            && !content_masked
                .trim_end_matches(|c: char| c.is_whitespace() || CLOSE_MD.contains(&c))
                .ends_with(['.', '!', '?', ':', '…'])
        {
            continue;
        }
        // From the text, not the masked head: a leading formula belongs to the sentence.
        let mut s = item.map_or(content_start, |n| head_start + n);
        for (at, len, close) in end_marks(line, &text[line_start..le]) {
            let mark_end = line_start + at + len;
            let cut = mark_end + close;
            if cut >= le {
                break;
            }
            // The dot of a numbered list marker ("1. ") is not an end; the draft crashed here.
            if cut <= s || mark_end <= s {
                continue;
            }
            if &line[at..at + len] == "."
                && is_abbr(
                    trim_lead_nonword(last_token(&masked[s..mark_end])).trim_end_matches(CLOSE_MD),
                )
            {
                continue;
            }
            add(s, cut, Some(true));
            s = cut;
        }
        // . ! ? at the end of the text ends the sentence at once, unless the last token is an
        // abbreviation (or masked, as a URL).
        let tok = trim_lead_nonword(last_token(
            line[s - line_start..]
                .trim_end_matches(|c: char| c.is_whitespace() || CLOSE_MD.contains(&c)),
        ));
        let ended = tok.ends_with(['.', '!', '?']) && !is_abbr(tok);
        add(s, le, (nl || ended).then_some(true));
    }
    out
}

/// Length of a list marker with its spaces (`- `, `* `, `+ `, `• `, `1. `, `2) `), plus optional
/// task-list checkbox (`[ ] `, `[x] `, `[X] `).
fn list_item(head: &str) -> Option<usize> {
    let c = head.chars().next()?;
    let mark = if matches!(c, '-' | '*' | '+' | '•') {
        c.len_utf8()
    } else {
        let d = head
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(head.len());
        if d == 0 || !head[d..].starts_with(['.', ')']) {
            return None;
        }
        d + 1
    };
    let rest = &head[mark..];
    let sp = rest.len() - rest.trim_start_matches([' ', '\t']).len();
    if sp == 0 {
        return None;
    }
    let mut len = mark + sp;
    let after = &head[len..];
    if after.starts_with("[ ]") || after.starts_with("[x]") || after.starts_with("[X]") {
        let after_box = &after[3..];
        let bsp = after_box.len() - after_box.trim_start_matches([' ', '\t']).len();
        if bsp > 0 || after_box.is_empty() {
            len += 3 + bsp;
        }
    }
    Some(len)
}

/// Runs of `.`, `!`, `?`, maybe with closing quotes, brackets, inline Markdown markers, or a
/// trailing masked link suffix (`](url)`, `]]`), followed by whitespace or EOL, as
/// `(offset, length of the run, length of the closing chars)`.
fn end_marks(line_masked: &str, line_raw: &str) -> Vec<(usize, usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    let raw_bytes = line_raw.as_bytes();
    let mask_bytes = line_masked.as_bytes();
    while let Some(k) = line_masked[i..].find(['.', '!', '?']) {
        let a = i + k;
        let e = line_masked[a..]
            .find(|c: char| !matches!(c, '.' | '!' | '?'))
            .map_or(line_masked.len(), |k| a + k);
        let mut end = e;
        while end < line_raw.len() {
            let c = line_raw[end..].chars().next().unwrap();
            if CLOSE_MD.contains(&c) {
                end += c.len_utf8();
            } else if mask_bytes[end] != raw_bytes[end] && !c.is_whitespace() {
                // Masked link destination `](url)` or closing `]]` attached to the punctuation.
                end += c.len_utf8();
            } else {
                break;
            }
        }
        if line_raw[end..]
            .chars()
            .next()
            .is_none_or(char::is_whitespace)
        {
            out.push((a, e - a, end - e));
        }
        i = e;
    }
    out
}

/// A finding of the fixed rules or of Claude (bytes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct F {
    pub start: usize,
    pub end: usize,
    pub word: String,
    pub art: Art,
    pub frage: String,
    pub right: String,
}

/// The three fixed rules for one sentence, no Claude.
pub(crate) fn rule_findings(text: &str, masked: &str, s: &S) -> Vec<F> {
    let mut out = Vec::new();
    let mut add = |start: usize, word: &str, art: Art, frage: &str, right: String| {
        out.push(F {
            start,
            end: start + word.len(),
            word: word.to_string(),
            art,
            frage: frage.to_string(),
            right,
        })
    };
    // b) small first letter. Step past leading inline Markdown markers (`**das** ist gut.`) while
    // leaving masked starts (`$x$`, `` `code` ``, `[[link]]`, `[link](url)`) untouched.
    let lead_md = s.text.len() - s.text.trim_start_matches(MD_INLINE).len();
    let b_start = s.start + lead_md;
    let first = text[b_start..].chars().next().filter(|c| word_char(*c));
    if first.is_some()
        && b_start < text.len()
        && masked.as_bytes()[b_start] == text.as_bytes()[b_start]
    {
        let tok_end = token_end(text, b_start);
        // Do not split mid-word emphasis like `**d**as`.
        let split_word = lead_md > 0
            && text[tok_end..]
                .trim_start_matches(MD_INLINE)
                .chars()
                .next()
                .is_some_and(word_char)
            && text[tok_end..].starts_with(MD_INLINE);
        if !split_word {
            let tok = &text[b_start..tok_end];
            let mut cs = tok.chars();
            let c0 = cs.next().expect("token");
            if c0.is_lowercase() && !tok.chars().any(char::is_uppercase) {
                add(
                    b_start,
                    tok,
                    Art::Gross,
                    "Wie fängt ein Satz an?",
                    c0.to_uppercase().chain(cs).collect(),
                );
            }
        }
    }
    // c) space before a punctuation mark
    for (a, p, q) in space_before_mark(&s.text) {
        if masked.as_bytes()[s.start + q] != s.text.as_bytes()[q] {
            continue;
        }
        // Never slice across masked Markdown syntax (links, wikilinks, code, math, HTML).
        if masked.as_bytes()[s.start + a..s.start + p] != s.text.as_bytes()[a..p] {
            continue;
        }
        let mut a = a;
        let tok = &s.text[a..p];
        // Skip bare Markdown markers (`>`, `-`, `**`, `|`) before punctuation.
        if tok
            .chars()
            .all(|c| matches!(c, '*' | '_' | '~' | '=' | '#' | '>' | '-' | '+' | '|'))
        {
            continue;
        }
        // Strip unmatched opening inline emphasis (e.g. `**fett ,**` -> `fett ,`).
        if tok.starts_with(MD_INLINE) && !tok.ends_with(MD_INLINE) {
            let skip = tok.len() - tok.trim_start_matches(MD_INLINE).len();
            a += skip;
        }
        let at = s.start + a;
        let word = &s.text[a..=q];
        let right = format!("{}{}", &s.text[a..p], &s.text[q..=q]);
        add(
            at,
            word,
            Art::Zeichen,
            "Hier steht ein Leerzeichen zu viel.",
            right,
        );
    }
    // a) a done sentence or paragraph ends without . ! ? :
    if s.done
        && !masked[s.start..s.end]
            .trim_end_matches(|c: char| c.is_whitespace() || CLOSE_MD.contains(&c))
            .ends_with(['.', '!', '?', ':', '…'])
    {
        let last = last_token(&s.text);
        let last_start = s.end - last.len();
        // Trim outer Markdown inline formatting (`**wichtig**` -> `wichtig` -> `wichtig.`)
        // so replacing keeps `**...**` intact and does not overlap hidden Live-Preview markers.
        let trim_end = last.trim_end_matches(MD_INLINE);
        let lead = trim_end.len() - trim_end.trim_start_matches(MD_INLINE).len();
        let core = &trim_end[lead..];
        let (mark_start, mark_word) = if !core.is_empty() && !core.contains(MD_INLINE) {
            (last_start + lead, core)
        } else {
            (last_start, last)
        };
        let mark_end = mark_start + mark_word.len();
        // Skip when the marked span touches masked Markdown syntax (links, wikilinks, HTML, code),
        // except plain inline math (`$...$`, which stays atomic).
        let masked_non_math = masked.as_bytes()[mark_start..mark_end]
            != text.as_bytes()[mark_start..mark_end]
            && !last.ends_with('$');
        if !masked_non_math {
            let right = format!("{}.", mark_word.trim_end_matches([',', ';']));
            add(
                mark_start,
                mark_word,
                Art::Zeichen,
                "Hier fehlt ein Satzzeichen am Ende.",
                right,
            );
        }
    }
    out
}

/// The draft's `(\S+)[ \t]+([,.!?;:])(?=\s|$)`: (start of the word, end of the word, the mark).
fn space_before_mark(t: &str) -> Vec<(usize, usize, usize)> {
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(k) = t[i..].find(|c: char| !c.is_whitespace()) {
        let a = i + k;
        let p = t[a..].find(char::is_whitespace).map_or(t.len(), |k| a + k);
        let sp = t[p..].len() - t[p..].trim_start_matches([' ', '\t']).len();
        let q = p + sp;
        let mark = t[q..].chars().next();
        let after = t.get(q + 1..).and_then(|r| r.chars().next());
        if sp > 0
            && matches!(mark, Some(',' | '.' | '!' | '?' | ';' | ':'))
            && after.is_none_or(char::is_whitespace)
        {
            out.push((a, p, q));
            i = q + 1;
        } else {
            i = p;
        }
    }
    out
}

/// Headings whose section does not count (with the heading), until the next heading of the
/// same or a higher level.
const REFERENCES: [&str; 9] = [
    "literaturverzeichnis",
    "literatur",
    "quellen",
    "quellenverzeichnis",
    "bibliographie",
    "bibliografie",
    "references",
    "bibliography",
    "literature",
];

/// Words as a writer counts them: every token with a letter or digit, numbers too; formulas,
/// code and links are not words. Returns (all, without the references section).
pub(crate) fn count(text: &str) -> (usize, usize) {
    let masked = mask(text);
    let (mut all, mut without) = (0, 0);
    let mut skip_level: Option<usize> = None;
    for line in masked.split('\n') {
        let head = line.trim_start();
        let level = head.chars().take_while(|c| *c == '#').count();
        if (1..=6).contains(&level) && head[level..].starts_with([' ', '\t']) {
            if skip_level.is_some_and(|l| level <= l) {
                skip_level = None;
            }
            let title = head[level..]
                .trim()
                .trim_end_matches(':')
                .trim()
                .to_lowercase();
            if skip_level.is_none() && REFERENCES.contains(&title.as_str()) {
                skip_level = Some(level);
            }
        }
        // "3,5" and "3.14" are one word: a single `,` or `.` between digits joins two tokens.
        let ts = tokens(line);
        let joined = ts
            .windows(2)
            .filter(|p| {
                let gap = &line[p[0].1..p[1].0];
                (gap == "," || gap == ".")
                    && line[..p[0].1].ends_with(|c: char| c.is_ascii_digit())
                    && line[p[1].0..].starts_with(|c: char| c.is_ascii_digit())
            })
            .count();
        let n = ts.len() - joined;
        all += n;
        if skip_level.is_none() {
            without += n;
        }
    }
    (all, without)
}
