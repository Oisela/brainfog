//! A reader for the `tafel.js` of an Erklärkachel: not a JS parser, just enough to see names and
//! the punctuation of code, with strings, comments, regular expressions and template literals
//! skipped (the code inside `${…}` is read). Used for the beat in every loop and the forbidden
//! names, `docs/format/erklaerkachel.md`.

/// A piece of code: a name (identifier or keyword), a literal, or one punctuation byte.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Art<'a> {
    Name(&'a str),
    Wert,
    Zeichen(u8),
}

#[derive(Debug, Clone, Copy)]
pub(super) struct Tok<'a> {
    pub art: Art<'a>,
    /// Byte offset of its first byte.
    pub pos: usize,
    pub zeile: usize,
}

/// Keywords after which `/` starts a regular expression, not a division.
const VOR_AUSDRUCK: &[&str] = &[
    "return",
    "typeof",
    "instanceof",
    "in",
    "of",
    "new",
    "delete",
    "void",
    "throw",
    "case",
    "do",
    "else",
    "yield",
    "await",
];

fn name_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || b >= 0x80
}

/// The pieces of `js` in their order, or why it cannot be read to the end (German, with line).
pub(super) fn lies(js: &str) -> Result<Vec<Tok<'_>>, String> {
    let b = js.as_bytes();
    let mut aus: Vec<Tok> = Vec::new();
    let (mut i, mut zeile) = (0, 1);
    let mut tiefe = 0usize;
    // The brace depth at which each open `${` of a template literal started.
    let mut vorlagen: Vec<usize> = Vec::new();
    // Inside the text of a template literal (also after its `${…}` closed).
    let mut im_text = false;
    let mut start_zeile = 0;
    while i < b.len() || im_text {
        if im_text {
            // Reads template text up to its end or the next `${`.
            loop {
                match b.get(i) {
                    None => {
                        return Err(format!(
                            "Zeile {start_zeile}: Das Vorlagen-Literal (`…`) ist nicht geschlossen."
                        ))
                    }
                    Some(b'\\') => {
                        if b.get(i + 1) == Some(&b'\n') {
                            zeile += 1;
                        }
                        i += 2;
                    }
                    Some(b'`') => {
                        i += 1;
                        im_text = false;
                        aus.push(Tok {
                            art: Art::Wert,
                            pos: i - 1,
                            zeile,
                        });
                        break;
                    }
                    Some(b'$') if b.get(i + 1) == Some(&b'{') => {
                        i += 2;
                        vorlagen.push(tiefe);
                        im_text = false;
                        break;
                    }
                    Some(b'\n') => {
                        zeile += 1;
                        i += 1;
                    }
                    Some(_) => i += 1,
                }
            }
            continue;
        }
        let c = b[i];
        let tok = move |art, pos| Tok { art, pos, zeile };
        match c {
            b'\n' => {
                zeile += 1;
                i += 1;
            }
            _ if c.is_ascii_whitespace() => i += 1,
            b'/' if b.get(i + 1) == Some(&b'/') => {
                while i < b.len() && b[i] != b'\n' {
                    i += 1;
                }
            }
            b'/' if b.get(i + 1) == Some(&b'*') => {
                let ab = zeile;
                let ende = js[i + 2..].find("*/").ok_or_else(|| {
                    format!("Zeile {ab}: Der Kommentar /* … */ ist nicht geschlossen.")
                })?;
                zeile += js[i..i + 2 + ende].matches('\n').count();
                i += ende + 4;
            }
            b'"' | b'\'' => {
                let ab = zeile;
                i += 1;
                loop {
                    match b.get(i) {
                        Some(b'\\') => {
                            if b.get(i + 1) == Some(&b'\n') {
                                zeile += 1;
                            }
                            i += 2;
                        }
                        Some(&q) if q == c => break,
                        None | Some(b'\n') => {
                            return Err(format!(
                                "Zeile {ab}: Die Zeichenkette ({}) endet nicht in ihrer Zeile.",
                                c as char
                            ))
                        }
                        Some(_) => i += 1,
                    }
                }
                aus.push(tok(Art::Wert, i));
                i += 1;
            }
            b'`' => {
                start_zeile = zeile;
                im_text = true;
                i += 1;
            }
            b'/' if regex_moeglich(&aus) => {
                let ab = zeile;
                let mut klasse = false;
                i += 1;
                loop {
                    match b.get(i) {
                        Some(b'\\') => i += 2,
                        Some(b'[') => {
                            klasse = true;
                            i += 1;
                        }
                        Some(b']') => {
                            klasse = false;
                            i += 1;
                        }
                        Some(b'/') if !klasse => break,
                        None | Some(b'\n') => {
                            return Err(format!(
                                "Zeile {ab}: Der reguläre Ausdruck /…/ endet nicht in seiner Zeile."
                            ))
                        }
                        Some(_) => i += 1,
                    }
                }
                i += 1;
                while i < b.len() && b[i].is_ascii_alphabetic() {
                    i += 1;
                }
                aus.push(tok(Art::Wert, i));
            }
            b'0'..=b'9' => {
                let pos = i;
                while i < b.len() && (name_byte(b[i]) || b[i] == b'.') {
                    i += 1;
                }
                aus.push(tok(Art::Wert, pos));
            }
            _ if name_byte(c) => {
                let pos = i;
                while i < b.len() && name_byte(b[i]) {
                    i += 1;
                }
                aus.push(tok(Art::Name(&js[pos..i]), pos));
            }
            b'{' => {
                tiefe += 1;
                aus.push(tok(Art::Zeichen(c), i));
                i += 1;
            }
            b'}' if vorlagen.last() == Some(&tiefe) => {
                vorlagen.pop();
                im_text = true;
                i += 1;
            }
            _ => {
                if c == b'}' {
                    tiefe = tiefe.saturating_sub(1);
                }
                aus.push(tok(Art::Zeichen(c), i));
                i += 1;
            }
        }
    }
    if !vorlagen.is_empty() {
        return Err(format!(
            "Zeile {start_zeile}: Das Vorlagen-Literal (`…${{…}}…`) ist nicht geschlossen."
        ));
    }
    Ok(aus)
}

/// Whether a `/` after the tokens `aus` begins a regular expression: not after a value, a name,
/// a closing bracket or `++`/`--`, where it divides.
// shortcut: after `}` it counts as division (an object), though a block may end there; a regex
// at the start of a statement after a block is rare, upgrade if one is ever refused.
fn regex_moeglich(aus: &[Tok]) -> bool {
    match aus {
        [] => true,
        [.., a, b] if a.art == b.art && matches!(b.art, Art::Zeichen(b'+' | b'-')) => false,
        [.., t] => match t.art {
            Art::Wert => false,
            Art::Name(n) => VOR_AUSDRUCK.contains(&n),
            Art::Zeichen(c) => !matches!(c, b')' | b']' | b'}'),
        },
    }
}

/// The index of the token that closes the bracket `toks[auf]`.
pub(super) fn passend(toks: &[Tok], auf: usize) -> Option<usize> {
    let Art::Zeichen(a) = toks[auf].art else {
        return None;
    };
    let z = match a {
        b'(' => b')',
        b'{' => b'}',
        b'[' => b']',
        _ => return None,
    };
    let mut tiefe = 0usize;
    for (i, t) in toks.iter().enumerate().skip(auf) {
        match t.art {
            Art::Zeichen(c) if c == a => tiefe += 1,
            Art::Zeichen(c) if c == z => {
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

    fn namen(js: &str) -> Vec<&str> {
        lies(js)
            .unwrap()
            .into_iter()
            .filter_map(|t| match t.art {
                Art::Name(n) => Some(n),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn names_in_text_comments_and_regexes_are_not_read() {
        assert_eq!(
            namen("a /* b */ + 'c' + \"d\" // e\n+ /f/g.test(x) + `g${h}i` + j / k / l"),
            ["a", "test", "x", "h", "j", "k", "l"]
        );
        // A `/` after `++` or `--` divides.
        assert_eq!(namen("n++ / 2; m-- / k / l"), ["n", "m", "k", "l"]);
        // Lines are counted through every kind of text.
        let t = lies("'a'\n/* \n */ `\n${\nb}`").unwrap();
        let b = t.iter().find(|t| t.art == Art::Name("b")).unwrap();
        assert_eq!(b.zeile, 5);
    }
}
