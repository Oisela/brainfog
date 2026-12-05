//! A provider that says "limit" (AW1, #1178): recognising it in code, remembering until when the
//! connection is skipped, and choosing the next connection from the order in the settings.
//! The runs in the app call this; nothing here talks to a provider.

use std::collections::BTreeMap;

use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};

use crate::verbindungen::{Verbindung, Verbindungen};

/// How long a connection is skipped when the provider does not say when its limit ends.
pub const STANDARD_SPERRE_MIN: i64 = 30;

/// Does this error say that the provider's pot is empty (subscription used up, quota, 429)?
/// Other failures (no key, bad request, network) never count: another provider would not help.
pub fn ist_limit(meldung: &str) -> bool {
    let k = meldung.to_lowercase();
    // "429" only as a whole number: "204293 tokens" must not count as a limit.
    let status_429 = k
        .split(|c: char| !c.is_ascii_alphanumeric())
        .any(|w| w == "429");
    status_429
        || [
            "rate limit",
            "rate_limit",
            "ratelimit",
            "usage limit",
            "limit reached",
            "limit des claude-abos",
            "too many requests",
            "quota",
            "resource_exhausted",
            "credit balance",
        ]
        .iter()
        .any(|s| k.contains(s))
}

/// Until when to skip the connection: the Unix time after `|` in "usage limit reached|1731340800"
/// (what the Claude CLI prints), else `STANDARD_SPERRE_MIN` from `jetzt`. A time in the past or
/// absurdly far ahead (more than a week) falls back to the standard.
pub fn limit_bis(meldung: &str, jetzt: DateTime<FixedOffset>) -> DateTime<FixedOffset> {
    let standard = jetzt + Duration::minutes(STANDARD_SPERRE_MIN);
    meldung
        .rsplit('|')
        .next()
        .filter(|_| meldung.contains('|'))
        .and_then(|t| t.trim().trim_end_matches(')').parse::<i64>().ok())
        .and_then(|s| Utc.timestamp_opt(s, 0).single())
        .map(|t| t.with_timezone(jetzt.offset()))
        .filter(|t| *t > jetzt && *t < jetzt + Duration::days(7))
        .unwrap_or(standard)
}

/// Connections skipped until a time (by connection ID).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Sperren {
    bis: BTreeMap<String, DateTime<FixedOffset>>,
}

impl Sperren {
    pub fn sperre(&mut self, id: &str, bis: DateTime<FixedOffset>) {
        self.bis.insert(id.into(), bis);
    }

    /// Skipped at `jetzt`? A passed time frees the connection again.
    pub fn gesperrt(&self, id: &str, jetzt: DateTime<FixedOffset>) -> bool {
        self.bis.get(id).is_some_and(|b| *b > jetzt)
    }
}

impl Verbindungen {
    /// The next connection to try when the one in use hit its limit: the first in the order of the
    /// settings that is not in `nicht`, not skipped, and one this build can run as a brain
    /// (`arten` as in [`Verbindungen::pruefe`]; a kind without models, like ElevenLabs, never).
    pub fn ausweichen(
        &self,
        nicht: &[&str],
        sperren: &Sperren,
        jetzt: DateTime<FixedOffset>,
        arten: &[(&str, &[&str])],
    ) -> Option<&Verbindung> {
        self.verbindungen.iter().find(|v| {
            !nicht.contains(&v.id.as_str())
                && !sperren.gesperrt(&v.id, jetzt)
                && arten.iter().any(|(a, m)| *a == v.art && !m.is_empty())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::verbindungen::Tutoren;

    fn t(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    fn v(id: &str, art: &str) -> Verbindung {
        Verbindung {
            id: id.into(),
            name: id.into(),
            art: art.into(),
            modelle: Default::default(),
            schluessel: None,
            rest: Default::default(),
        }
    }

    #[test]
    fn limit_errors_are_told_from_other_errors() {
        for m in [
            "HTTP 429 Too Many Requests",
            "status=429",
            "429",
            "Das Limit des Claude-Abos ist erreicht. (Claude AI usage limit reached|1731340800)",
            "You exceeded your current quota",
            "RESOURCE_EXHAUSTED",
            "Your credit balance is too low",
        ] {
            assert!(ist_limit(m), "{m}");
        }
        for m in [
            "Es fehlt der Schlüssel.",
            "HTTP 401 invalid api key",
            "Claude Code ist nicht angemeldet.",
            "connection reset",
            "prompt is too long: 204293 tokens",
            "request id 14290 failed",
            "error 4291",
        ] {
            assert!(!ist_limit(m), "{m}");
        }
    }

    #[test]
    fn the_end_of_a_limit_comes_from_the_message_or_a_standard() {
        let jetzt = t("2024-11-11T12:00:00+00:00");
        // 1731340800 = 2024-11-11T16:00:00Z
        let bis = limit_bis("Claude AI usage limit reached|1731340800", jetzt);
        assert_eq!(bis, t("2024-11-11T16:00:00+00:00"));
        let standard = jetzt + Duration::minutes(STANDARD_SPERRE_MIN);
        assert_eq!(limit_bis("HTTP 429", jetzt), standard);
        // Already past, or a week away: not trusted.
        assert_eq!(limit_bis("limit|1731000000", jetzt), standard);
        assert_eq!(limit_bis("limit|1741340800", jetzt), standard);
    }

    #[test]
    fn the_next_connection_follows_the_settings_order_and_skips_the_empty() {
        let jetzt = t("2026-12-05T10:00:00+01:00");
        let alle = Verbindungen {
            schema: "verbindungen/1".into(),
            verbindungen: vec![
                v("abo", "claude-abo"),
                v("stimme", "elevenlabs"),
                v("gpt", "openai-abo"),
                v("api", "anthropic-api"),
            ],
            tutoren: Tutoren::default(),
            rest: Default::default(),
        };
        let m: &[&str] = &["m"];
        let arten: &[(&str, &[&str])] = &[
            ("claude-abo", m),
            ("openai-abo", m),
            ("anthropic-api", m),
            ("elevenlabs", &[]),
        ];
        let mut s = Sperren::default();
        // The abo hit its limit: the voice is no brain, so ChatGPT comes next.
        assert_eq!(
            alle.ausweichen(&["abo"], &s, jetzt, arten).unwrap().id,
            "gpt"
        );
        // That one is empty too: skipped until its time passes.
        s.sperre("gpt", jetzt + Duration::hours(2));
        assert_eq!(
            alle.ausweichen(&["abo"], &s, jetzt, arten).unwrap().id,
            "api"
        );
        assert!(alle.ausweichen(&["abo", "api"], &s, jetzt, arten).is_none());
        assert_eq!(
            alle.ausweichen(&["abo"], &s, jetzt + Duration::hours(3), arten)
                .unwrap()
                .id,
            "gpt"
        );
    }
}
