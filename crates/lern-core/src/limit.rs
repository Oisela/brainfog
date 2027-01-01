//! A provider that says "limit" (AW1, #1178): recognising it in code, remembering until when the
//! connection is skipped, and choosing the next connection from the order in the settings.
//! The runs in the app call this; nothing here talks to a provider.

use std::collections::BTreeMap;

use chrono::{DateTime, Duration, FixedOffset, TimeZone, Utc};

use crate::verbindungen::{ist_gehirn, Verbindung, Verbindungen};

/// How long a connection is skipped when the provider does not say when its limit ends.
pub const STANDARD_SPERRE_MIN: i64 = 30;
/// Short cooldown when a provider is unreachable or returns 5xx, so the next turn does not hang
/// on the same outage while still recovering quickly.
pub const AUSFALL_SPERRE_MIN: i64 = 2;

/// Why the app switched away from a connection (AW1, T6p).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AusweichGrund {
    Limit,
    Ausfall,
}

fn hat_wort(k: &str, wort: &str) -> bool {
    k.split(|c: char| !c.is_ascii_alphanumeric())
        .any(|w| w == wort)
}

/// Does this error say that the provider's pot is empty (subscription used up, quota, 429, 402)?
/// Other failures (no key, bad request, network) never count: another provider would not help.
pub fn ist_limit(meldung: &str) -> bool {
    let k = meldung.to_lowercase();
    // "429" / "402" only as whole numbers: "204293 tokens" must not count as a limit.
    hat_wort(&k, "429")
        || hat_wort(&k, "402")
        || [
            "rate limit",
            "rate_limit",
            "ratelimit",
            "usage limit",
            "limit reached",
            "limit des claude-abos",
            "too many requests",
            "zu viele anfragen",
            "quota",
            "resource_exhausted",
            "credit balance",
            "payment required",
            "payment_required",
            "insufficient_quota",
            "grenze dieser verbindung reicht nicht",
        ]
        .iter()
        .any(|s| k.contains(s))
}

/// Does this error say that the provider could not be reached or failed transiently (network,
/// timeout, 5xx, overloaded, silent CLI timeout)? Auth, missing key, bad request and abort never
/// count.
pub fn ist_ausfall(meldung: &str) -> bool {
    let k = meldung.to_lowercase();
    ["500", "502", "503", "504", "529"]
        .iter()
        .any(|code| hat_wort(&k, code))
        || [
            "keine verbindung zum ki-dienst",
            "netzfehler beim ki-dienst",
            "der ki-dienst hat gerade ein problem",
            "internal server error",
            "overloaded",
            "service_unavailable",
            "service unavailable",
            "bad gateway",
            "gateway timeout",
            "request timeout",
            "connection timeout",
            "nichts gesagt und wurde beendet",
            "anbieter nicht erreichbar",
            "timed out",
            // An own server (`lern_ki_http::eigener_server`) joins the fallback order by itself, so
            // one that cannot answer must not end the chain of a provider. That includes a refused
            // request: a small context or missing vision is the limit of its model, not of the next.
            "eigener modell-server ist nicht erreichbar",
            "eigener modell-server hat nicht rechtzeitig geantwortet",
            "eigener modell-server hat den zugriff abgelehnt",
            "eigener modell-server leitet auf eine andere adresse um",
            "eigener modell-server meldet einen fehler",
            "eigener modell-server hat die anfrage abgelehnt",
            "eigener modell-server ist nicht richtig eingerichtet",
            "eigener modell-server hatte noch nichts geschrieben",
            "kann auf deinem server keine werkzeuge aufrufen",
            "gibt es auf deinem server nicht",
        ]
        .iter()
        .any(|s| k.contains(s))
}

/// Reason to fall back to the next connection, or `None` for errors that belong to the request or
/// credentials rather than the provider's availability.
pub fn ausweich_grund(meldung: &str) -> Option<AusweichGrund> {
    // Words of his own server are on the screen already: a second answer must not follow them,
    // whatever error the server quotes.
    if meldung.contains("eigener Modell-Server war mitten in der Antwort") {
        None
    } else if ist_limit(meldung) {
        Some(AusweichGrund::Limit)
    } else if ist_ausfall(meldung) {
        Some(AusweichGrund::Ausfall)
    } else {
        None
    }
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

/// Until when to skip a connection for `grund`.
pub fn sperre_bis(
    grund: AusweichGrund,
    meldung: &str,
    jetzt: DateTime<FixedOffset>,
) -> DateTime<FixedOffset> {
    match grund {
        AusweichGrund::Limit => limit_bis(meldung, jetzt),
        AusweichGrund::Ausfall => jetzt + Duration::minutes(AUSFALL_SPERRE_MIN),
    }
}

/// Connections skipped until a time (by connection ID), together with why.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Sperren {
    bis: BTreeMap<String, (DateTime<FixedOffset>, AusweichGrund)>,
}

impl Sperren {
    pub fn sperre(&mut self, id: &str, bis: DateTime<FixedOffset>) {
        self.sperre_mit(id, bis, AusweichGrund::Limit);
    }

    pub fn sperre_mit(&mut self, id: &str, bis: DateTime<FixedOffset>, grund: AusweichGrund) {
        self.bis.insert(id.into(), (bis, grund));
    }

    /// Skipped at `jetzt`? A passed time frees the connection again.
    pub fn gesperrt(&self, id: &str, jetzt: DateTime<FixedOffset>) -> bool {
        self.grund(id, jetzt).is_some()
    }

    /// Why `id` is still skipped at `jetzt`, or `None` once its time has passed.
    pub fn grund(&self, id: &str, jetzt: DateTime<FixedOffset>) -> Option<AusweichGrund> {
        self.bis
            .get(id)
            .filter(|(b, _)| *b > jetzt)
            .map(|(_, g)| *g)
    }
}

/// Current paid API spending for cost-protection checks during automatic fallback (KF2389).
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct FallbackKosten {
    pub heute_usd: f64,
    pub monat_usd: f64,
}

/// Why a paid API fallback candidate was blocked by cost protection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KostenschutzSperre {
    Deaktiviert,
    TageslimitErreicht,
    MonatslimitErreicht,
}

impl KostenschutzSperre {
    pub fn meldung(self) -> &'static str {
        match self {
            KostenschutzSperre::Deaktiviert => {
                "Kostenpflichtiger API-Fallback ist durch den Kostenschutz gesperrt (Einstellungen › Verbindungen & MCP)."
            }
            KostenschutzSperre::TageslimitErreicht => {
                "Tageslimit für kostenpflichtigen API-Fallback erreicht (Einstellungen › Verbindungen & MCP)."
            }
            KostenschutzSperre::MonatslimitErreicht => {
                "Monatslimit für kostenpflichtigen API-Fallback erreicht (Einstellungen › Verbindungen & MCP)."
            }
        }
    }
}

/// Result of searching for the next fallback connection with cost protection.
#[derive(Debug, Clone, PartialEq)]
pub enum AusweichWahl<'a> {
    Verbindung(&'a Verbindung),
    Kostenschutz(KostenschutzSperre),
    Keine,
}

impl Verbindungen {
    /// Checks whether falling back to a paid per-call API connection is currently allowed.
    pub fn kostenpflichtig_erlaubt(
        &self,
        kosten: FallbackKosten,
    ) -> Result<(), KostenschutzSperre> {
        if !self.fallback.kostenpflichtig_erlauben {
            return Err(KostenschutzSperre::Deaktiviert);
        }
        if let Some(max) = self.fallback.max_tages_usd {
            if kosten.heute_usd >= max {
                return Err(KostenschutzSperre::TageslimitErreicht);
            }
        }
        if let Some(max) = self.fallback.max_monats_usd {
            if kosten.monat_usd >= max {
                return Err(KostenschutzSperre::MonatslimitErreicht);
            }
        }
        Ok(())
    }

    /// Connections in the configured fallback order, appending any unlisted connections afterward.
    /// Unlisted connections (and the default order when `reihenfolge` is empty) place subscriptions
    /// (`!kostet()`) ahead of paid per-call API connections.
    pub fn fallback_kandidaten(&self) -> Vec<&Verbindung> {
        let mut gesehen = std::collections::BTreeSet::new();
        let mut geordnet: Vec<&Verbindung> = self
            .fallback
            .reihenfolge
            .iter()
            .filter(|id| gesehen.insert(id.as_str()))
            .filter_map(|id| self.verbindungen.iter().find(|v| &v.id == id))
            .collect();
        for bezahlt in [false, true] {
            for v in &self.verbindungen {
                if v.kostet() == bezahlt && gesehen.insert(v.id.as_str()) {
                    geordnet.push(v);
                }
            }
        }
        geordnet
    }

    /// What was meant for the learner's own server never goes on to a provider by itself. `nicht`
    /// starts with the connection that was chosen; later ones are fallbacks already.
    fn bleibt_beim_eigenen_server(&self, nicht: &[&str]) -> bool {
        nicht.first().is_some_and(|id| {
            self.verbindungen
                .iter()
                .any(|v| v.id == *id && v.ist_eigener_server())
        })
    }

    /// The next connection to try when the one in use hit its limit: the first in the fallback
    /// order that is not in `nicht`, not skipped, and one this build can run as a brain
    /// (`arten` as in [`Verbindungen::pruefe`]; a kind without models, like ElevenLabs, never).
    pub fn ausweichen(
        &self,
        nicht: &[&str],
        sperren: &Sperren,
        jetzt: DateTime<FixedOffset>,
        arten: &[(&str, &[&str])],
    ) -> Option<&Verbindung> {
        if !self.fallback.aktiv {
            return None;
        }
        if self.bleibt_beim_eigenen_server(nicht) {
            return None;
        }
        self.fallback_kandidaten().into_iter().find(|v| {
            !nicht.contains(&v.id.as_str())
                && !sperren.gesperrt(&v.id, jetzt)
                && arten.iter().any(|(a, m)| *a == v.art && ist_gehirn(a, m))
        })
    }

    /// Like [`Verbindungen::ausweichen`], enforcing cost protection before switching to any paid
    /// per-call API connection. If a paid candidate is blocked, continues searching for a later
    /// subscription candidate before reporting [`AusweichWahl::Kostenschutz`].
    pub fn ausweichen_mit_kostenschutz(
        &self,
        nicht: &[&str],
        sperren: &Sperren,
        jetzt: DateTime<FixedOffset>,
        arten: &[(&str, &[&str])],
        kosten: FallbackKosten,
    ) -> AusweichWahl<'_> {
        if !self.fallback.aktiv || self.bleibt_beim_eigenen_server(nicht) {
            return AusweichWahl::Keine;
        }
        let mut blockiert: Option<KostenschutzSperre> = None;
        for v in self.fallback_kandidaten() {
            if nicht.contains(&v.id.as_str())
                || sperren.gesperrt(&v.id, jetzt)
                || !arten.iter().any(|(a, m)| *a == v.art && ist_gehirn(a, m))
            {
                continue;
            }
            if v.kostet() {
                match self.kostenpflichtig_erlaubt(kosten) {
                    Ok(()) => return AusweichWahl::Verbindung(v),
                    Err(sperre) => blockiert = blockiert.or(Some(sperre)),
                }
            } else {
                return AusweichWahl::Verbindung(v);
            }
        }
        match blockiert {
            Some(sperre) => AusweichWahl::Kostenschutz(sperre),
            None => AusweichWahl::Keine,
        }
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
    fn nothing_meant_for_the_own_server_goes_on_to_a_provider() {
        use crate::verbindungen::{ART_ABO, ART_EIGENER_SERVER};
        let mut alle = Verbindungen::aus_alt(&Default::default(), false);
        alle.verbindungen = vec![v("heim", ART_EIGENER_SERVER), v("abo", ART_ABO)];
        let arten: &[(&str, &[&str])] = &[(ART_EIGENER_SERVER, &[]), (ART_ABO, &["m"])];
        let (s, jetzt) = (Sperren::default(), t("2026-12-01T10:00:00+01:00"));
        let wahl = |nicht: &[&str]| {
            alle.ausweichen_mit_kostenschutz(nicht, &s, jetzt, arten, FallbackKosten::default())
        };
        assert_eq!(wahl(&["heim"]), AusweichWahl::Keine);
        assert!(alle.ausweichen(&["heim"], &s, jetzt, arten).is_none());
        // The other way round stays an ordinary, announced fallback.
        assert_eq!(
            wahl(&["abo"]),
            AusweichWahl::Verbindung(&alle.verbindungen[0])
        );
    }

    #[test]
    fn limit_errors_are_told_from_other_errors() {
        for m in [
            "HTTP 429 Too Many Requests",
            "status=429",
            "429",
            "Zu viele Anfragen. Versuch es später noch einmal.",
            "Das Limit des Claude-Abos ist erreicht. (Claude AI usage limit reached|1731340800)",
            "You exceeded your current quota",
            "RESOURCE_EXHAUSTED",
            "Your credit balance is too low",
        ] {
            assert!(ist_limit(m), "{m}");
            assert_eq!(ausweich_grund(m), Some(AusweichGrund::Limit), "{m}");
        }
        for m in [
            "Es fehlt der Schlüssel.",
            "HTTP 401 invalid api key",
            "Claude Code ist nicht angemeldet.",
            "connection reset",
            "prompt is too long: 204293 tokens",
            "request id 14290 failed",
            "error 4291",
            "Abgebrochen.",
        ] {
            assert!(!ist_limit(m), "{m}");
        }
    }

    #[test]
    fn outage_errors_trigger_short_fallback_while_auth_and_request_errors_do_not() {
        for m in [
            "Keine Verbindung zum KI-Dienst: dns error",
            "Netzfehler beim KI-Dienst: operation timed out",
            "Der KI-Dienst hat gerade ein Problem (503).",
            "Der KI-Dienst meldet overloaded_error: Overloaded",
            "HTTP 529 overloaded",
            "Claude Code hat 10 Minuten nichts gesagt und wurde beendet.",
            "Anbieter nicht erreichbar",
        ] {
            assert!(ist_ausfall(m), "{m}");
            assert_eq!(ausweich_grund(m), Some(AusweichGrund::Ausfall), "{m}");
        }
        for m in [
            "Der API-Schlüssel wurde abgelehnt.",
            "HTTP 401 invalid api key",
            "Die Anfrage wurde abgelehnt (400): bad request",
            "prompt is too long: 250300 tokens",
            "Claude Code ist nicht angemeldet.",
            "Abgebrochen.",
            "Der Schlüsselbund des Systems antwortet nicht.",
            "Der Wetterdienst ist gerade nicht erreichbar.",
            "Werkzeug-Timeout beim lokalen Skript.",
        ] {
            assert!(!ist_ausfall(m), "{m}");
            assert_eq!(ausweich_grund(m), None, "{m}");
        }
        let jetzt = t("2026-12-09T10:00:00+01:00");
        assert_eq!(
            sperre_bis(
                AusweichGrund::Ausfall,
                "Keine Verbindung zum KI-Dienst: dns",
                jetzt
            ),
            jetzt + Duration::minutes(AUSFALL_SPERRE_MIN)
        );
        let mut s = Sperren::default();
        s.sperre_mit("api", jetzt + Duration::minutes(2), AusweichGrund::Ausfall);
        assert_eq!(s.grund("api", jetzt), Some(AusweichGrund::Ausfall));
        assert_eq!(s.grund("api", jetzt + Duration::minutes(3)), None);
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
            fallback: Default::default(),
            decision_router: None,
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

    #[test]
    fn cost_protection_blocks_paid_api_fallback_when_disabled_or_limit_reached() {
        let jetzt = t("2026-12-05T10:00:00+01:00");
        let mut alle = Verbindungen {
            schema: "verbindungen/1".into(),
            verbindungen: vec![
                v("abo", "claude-abo"),
                v("api", "anthropic-api"),
                v("gpt", "openai-abo"),
            ],
            tutoren: Tutoren::default(),
            fallback: Default::default(),
            decision_router: None,
            rest: Default::default(),
        };
        let m: &[&str] = &["m"];
        let arten: &[(&str, &[&str])] =
            &[("claude-abo", m), ("openai-abo", m), ("anthropic-api", m)];
        let s = Sperren::default();

        // Default (kostenpflichtig_erlauben = false): skips paid "api", picks free "gpt".
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(&["abo"], &s, jetzt, arten, FallbackKosten::default()),
            AusweichWahl::Verbindung(&alle.verbindungen[2])
        );
        // If only paid "api" is left: blocked by Deaktiviert.
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(
                &["abo", "gpt"],
                &s,
                jetzt,
                arten,
                FallbackKosten::default()
            ),
            AusweichWahl::Kostenschutz(KostenschutzSperre::Deaktiviert)
        );

        // Enable paid fallback with daily & monthly limits.
        alle.fallback.kostenpflichtig_erlauben = true;
        alle.fallback.max_tages_usd = Some(2.0);
        alle.fallback.max_monats_usd = Some(10.0);
        // Under limit: allowed.
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(
                &["abo", "gpt"],
                &s,
                jetzt,
                arten,
                FallbackKosten {
                    heute_usd: 1.5,
                    monat_usd: 5.0
                }
            ),
            AusweichWahl::Verbindung(&alle.verbindungen[1])
        );
        // Daily limit reached: blocked.
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(
                &["abo", "gpt"],
                &s,
                jetzt,
                arten,
                FallbackKosten {
                    heute_usd: 2.0,
                    monat_usd: 5.0
                }
            ),
            AusweichWahl::Kostenschutz(KostenschutzSperre::TageslimitErreicht)
        );
        // Monthly limit reached: blocked.
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(
                &["abo", "gpt"],
                &s,
                jetzt,
                arten,
                FallbackKosten {
                    heute_usd: 0.5,
                    monat_usd: 10.0
                }
            ),
            AusweichWahl::Kostenschutz(KostenschutzSperre::MonatslimitErreicht)
        );

        // Explicit fallback order is respected.
        alle.fallback.reihenfolge = vec!["gpt".into(), "api".into()];
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(&["abo"], &s, jetzt, arten, FallbackKosten::default()),
            AusweichWahl::Verbindung(&alle.verbindungen[2])
        );
        // Custom order can also promote a paid API connection ahead of a subscription when allowed.
        alle.fallback.reihenfolge = vec!["api".into(), "gpt".into()];
        assert_eq!(
            alle.ausweichen(&["abo"], &s, jetzt, arten).unwrap().id,
            "api"
        );
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(&["abo"], &s, jetzt, arten, FallbackKosten::default()),
            AusweichWahl::Verbindung(&alle.verbindungen[1])
        );
    }

    #[test]
    fn http_402_and_500_are_recognized_for_fallback() {
        assert!(ist_limit(
            "Die Anfrage wurde abgelehnt (402): payment required"
        ));
        assert_eq!(
            ausweich_grund("HTTP 402 Payment Required"),
            Some(AusweichGrund::Limit)
        );
        assert!(ist_ausfall("HTTP 500 Internal Server Error"));
        assert_eq!(
            ausweich_grund("Der KI-Dienst hat gerade ein Problem (500)."),
            Some(AusweichGrund::Ausfall)
        );
    }

    #[test]
    fn default_fallback_prefers_subscriptions_over_paid_api_and_appends_new_connections() {
        let jetzt = t("2026-12-05T10:00:00+01:00");
        let m: &[&str] = &["m"];
        let arten: &[(&str, &[&str])] =
            &[("claude-abo", m), ("openai-abo", m), ("anthropic-api", m)];
        let s = Sperren::default();

        // Existing config layout: paid "api" appears before free "abo" and "gpt".
        let mut alle = Verbindungen {
            schema: "verbindungen/1".into(),
            verbindungen: vec![
                v("api", "anthropic-api"),
                v("abo", "claude-abo"),
                v("gpt", "openai-abo"),
            ],
            tutoren: Tutoren::default(),
            fallback: Default::default(),
            decision_router: None,
            rest: Default::default(),
        };
        alle.fallback.kostenpflichtig_erlauben = true;

        // Even with paid fallback enabled, empty reihenfolge prefers free "gpt" over paid "api".
        let reihenfolge: Vec<&str> = alle
            .fallback_kandidaten()
            .into_iter()
            .map(|x| x.id.as_str())
            .collect();
        assert_eq!(reihenfolge, vec!["abo", "gpt", "api"]);
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(&["abo"], &s, jetzt, arten, FallbackKosten::default()),
            AusweichWahl::Verbindung(&alle.verbindungen[2])
        );

        // Saved reihenfolge missing newly added "gpt": "gpt" is appended and chosen when paid is off.
        alle.fallback.reihenfolge = vec!["abo".into(), "api".into()];
        alle.fallback.kostenpflichtig_erlauben = false;
        let mit_neu: Vec<&str> = alle
            .fallback_kandidaten()
            .into_iter()
            .map(|x| x.id.as_str())
            .collect();
        assert_eq!(mit_neu, vec!["abo", "api", "gpt"]);
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(&["abo"], &s, jetzt, arten, FallbackKosten::default()),
            AusweichWahl::Verbindung(&alle.verbindungen[2])
        );
    }

    #[test]
    fn per_connection_budget_triggers_limit_fallback_while_global_budget_does_not() {
        let verbindung_voll = "Die Grenze dieser Verbindung reicht nicht: 5.00 $ von 5.00 $ sind ausgegeben. Du kannst sie unter Einstellungen › Verbindungen erhöhen.";
        let gesamt_voll = "Das KI-Budget reicht nicht: 20.00 $ von 20.00 $ sind ausgegeben. Die Lektion läuft ohne Tutor weiter.";
        assert!(ist_limit(verbindung_voll));
        assert_eq!(ausweich_grund(verbindung_voll), Some(AusweichGrund::Limit));
        assert!(!ist_limit(gesamt_voll));
        assert_eq!(ausweich_grund(gesamt_voll), None);
    }

    #[test]
    fn fallback_disabled_prevents_ausweichen_and_cost_guard_switch() {
        let jetzt = t("2026-12-05T10:00:00+01:00");
        let m: &[&str] = &["m"];
        let arten: &[(&str, &[&str])] =
            &[("claude-abo", m), ("openai-abo", m), ("anthropic-api", m)];
        let s = Sperren::default();

        let mut alle = Verbindungen {
            schema: "verbindungen/1".into(),
            verbindungen: vec![
                v("abo", "claude-abo"),
                v("gpt", "openai-abo"),
                v("api", "anthropic-api"),
            ],
            tutoren: Tutoren::default(),
            fallback: Default::default(),
            decision_router: None,
            rest: Default::default(),
        };

        // Default (aktiv = true): switches to next free subscription as before.
        assert_eq!(
            alle.ausweichen(&["abo"], &s, jetzt, arten).unwrap().id,
            "gpt"
        );
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(&["abo"], &s, jetzt, arten, FallbackKosten::default()),
            AusweichWahl::Verbindung(&alle.verbindungen[1])
        );

        // Disabled (aktiv = false): never switches and never reports Kostenschutz.
        alle.fallback.aktiv = false;
        assert!(alle.ausweichen(&["abo"], &s, jetzt, arten).is_none());
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(&["abo"], &s, jetzt, arten, FallbackKosten::default()),
            AusweichWahl::Keine
        );
        assert_eq!(
            alle.ausweichen_mit_kostenschutz(
                &["abo", "gpt"],
                &s,
                jetzt,
                arten,
                FallbackKosten::default()
            ),
            AusweichWahl::Keine
        );
    }
}
