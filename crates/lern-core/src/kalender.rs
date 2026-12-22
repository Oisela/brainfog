//! The appointments of one day from an iCalendar text (RFC 5545), for "Heute".
//!
//! Only what a day view needs, without a dependency: lectures are nearly always recurring, so
//! `RRULE`, `EXDATE` and moved instances (`RECURRENCE-ID`) count; `RDATE` and hourly rules do
//! not. Times with a `TZID` are taken as wall clock: a calendar is written in the zone its owner
//! lives in, and the time zone database would be a large dependency for the rare exception.
//! A broken entry is skipped, the rest of the calendar still shows.

use chrono::{
    DateTime, Datelike, Duration, FixedOffset, Months, NaiveDate, NaiveDateTime, NaiveTime,
    Timelike, Weekday,
};
use serde::Serialize;

/// Counting `COUNT` walks day by day; a rule older than this does not end by count any more.
const MAX_TAGE_ZAEHLEN: i64 = 20_000;
/// Longest event looked back for, so a broken `DTEND` cannot make the search run for long.
const MAX_DAUER_TAGE: i64 = 366;

/// One appointment of the day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(feature = "ts", ts(export, export_to = "KalenderTermin.ts"))]
pub struct KalenderTermin {
    pub titel: String,
    /// `14:15`; `None` for an appointment of the whole day.
    pub von: Option<String>,
    pub bis: Option<String>,
    /// It is over at the time of the call. An appointment of the whole day never is.
    pub vorbei: bool,
}

/// Date and time of a value, in the wall clock of the learner.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Zeit {
    Tag(NaiveDate),
    Uhr(NaiveDateTime),
}

impl Zeit {
    fn datum(self) -> NaiveDate {
        match self {
            Zeit::Tag(d) => d,
            Zeit::Uhr(t) => t.date(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Frequenz {
    Taeglich,
    Woechentlich,
    Monatlich,
    Jaehrlich,
}

#[derive(Debug, Clone, PartialEq)]
struct Regel {
    frequenz: Frequenz,
    intervall: i64,
    anzahl: Option<u32>,
    bis: Option<NaiveDate>,
    /// `BYDAY`: `2MO` is the second Monday of a month, `MO` every Monday.
    tage: Vec<(Option<i32>, Weekday)>,
    monatstage: Vec<i32>,
    monate: Vec<u32>,
    wochenstart: Weekday,
}

#[derive(Debug, Default)]
struct Roh {
    uid: String,
    titel: String,
    start: Option<Zeit>,
    ende: Option<Zeit>,
    dauer: Option<Duration>,
    regel: Option<Regel>,
    aus: Vec<NaiveDate>,
    ersetzt: Option<NaiveDate>,
    abgesagt: bool,
}

/// Lines with their continuation lines put back together.
fn zeilen(ics: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for zeile in ics.split('\n') {
        let zeile = zeile.strip_suffix('\r').unwrap_or(zeile);
        match (zeile.chars().next(), out.last_mut()) {
            (Some(' ' | '\t'), Some(letzte)) => letzte.push_str(&zeile[1..]),
            _ if zeile.is_empty() => {}
            _ => out.push(zeile.to_string()),
        }
    }
    out
}

/// Name in capitals, parameters and value of one line.
type Eigenschaft<'a> = (String, Vec<(String, String)>, &'a str);

/// `NAME;PARAM=x;PARAM="a:b":WERT`: splits at the separators outside quotes.
fn zerlege(zeile: &str) -> Option<Eigenschaft<'_>> {
    let mut in_quotes = false;
    let mut trenner = Vec::new();
    let mut wert = None;
    for (i, c) in zeile.char_indices() {
        match c {
            '"' => in_quotes = !in_quotes,
            ';' if !in_quotes => trenner.push(i),
            ':' if !in_quotes => {
                wert = Some(i);
                break;
            }
            _ => {}
        }
    }
    let wert = wert?;
    let name_ende = trenner.first().copied().unwrap_or(wert);
    let name = zeile[..name_ende].to_ascii_uppercase();
    let mut params = Vec::new();
    for (i, &von) in trenner.iter().enumerate() {
        let bis = trenner.get(i + 1).copied().unwrap_or(wert);
        if let Some((k, v)) = zeile[von + 1..bis].split_once('=') {
            params.push((k.to_ascii_uppercase(), v.trim_matches('"').to_string()));
        }
    }
    Some((name, params, &zeile[wert + 1..]))
}

fn unescape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut zeichen = text.chars();
    while let Some(c) = zeichen.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match zeichen.next() {
            Some('n' | 'N') => out.push(' '),
            Some(anders) => out.push(anders),
            None => {}
        }
    }
    out.trim().to_string()
}

/// `20261031`, `20261031T141500` or `20261031T131500Z`; UTC moves into the learner's zone.
fn zeit(wert: &str, versatz: FixedOffset) -> Option<Zeit> {
    let wert = wert.trim();
    if wert.len() == 8 {
        return NaiveDate::parse_from_str(wert, "%Y%m%d")
            .ok()
            .map(Zeit::Tag);
    }
    let (kern, utc) = match wert.strip_suffix(['Z', 'z']) {
        Some(k) => (k, true),
        None => (wert, false),
    };
    let t = NaiveDateTime::parse_from_str(kern, "%Y%m%dT%H%M%S").ok()?;
    Some(Zeit::Uhr(if utc {
        t.checked_add_signed(Duration::seconds(i64::from(versatz.local_minus_utc())))?
    } else {
        t
    }))
}

/// `P1D`, `PT1H30M`, `P1W`; a negative or unreadable value counts as missing.
fn dauer(wert: &str) -> Option<Duration> {
    let wert = wert.trim();
    let rest = wert.strip_prefix('+').unwrap_or(wert).strip_prefix('P')?;
    let mut summe = Duration::zero();
    let mut zahl = String::new();
    for c in rest.chars() {
        match c {
            'T' => {}
            '0'..='9' => zahl.push(c),
            'W' | 'D' | 'H' | 'M' | 'S' => {
                let n: i64 = zahl.parse().ok()?;
                zahl.clear();
                let sekunden = match c {
                    'W' => 7 * 86_400,
                    'D' => 86_400,
                    'H' => 3600,
                    'M' => 60,
                    _ => 1,
                };
                summe = summe.checked_add(&Duration::try_seconds(n.checked_mul(sekunden)?)?)?;
            }
            _ => return None,
        }
    }
    zahl.is_empty().then_some(summe)
}

fn wochentag(text: &str) -> Option<Weekday> {
    match text {
        "MO" => Some(Weekday::Mon),
        "TU" => Some(Weekday::Tue),
        "WE" => Some(Weekday::Wed),
        "TH" => Some(Weekday::Thu),
        "FR" => Some(Weekday::Fri),
        "SA" => Some(Weekday::Sat),
        "SU" => Some(Weekday::Sun),
        _ => None,
    }
}

/// `None` for a rule that cannot be read or has no known frequency: the series then only has
/// its first date, instead of a wrong guess on every day.
fn regel(wert: &str, versatz: FixedOffset) -> Option<Regel> {
    let mut r = Regel {
        frequenz: Frequenz::Woechentlich,
        intervall: 1,
        anzahl: None,
        bis: None,
        tage: Vec::new(),
        monatstage: Vec::new(),
        monate: Vec::new(),
        wochenstart: Weekday::Mon,
    };
    let mut frequenz = None;
    for teil in wert.trim().split(';') {
        let Some((k, v)) = teil.split_once('=') else {
            continue;
        };
        let v = v.trim();
        match k.trim().to_ascii_uppercase().as_str() {
            "FREQ" => {
                frequenz = match v.to_ascii_uppercase().as_str() {
                    "DAILY" => Some(Frequenz::Taeglich),
                    "WEEKLY" => Some(Frequenz::Woechentlich),
                    "MONTHLY" => Some(Frequenz::Monatlich),
                    "YEARLY" => Some(Frequenz::Jaehrlich),
                    _ => None,
                }
            }
            "INTERVAL" => r.intervall = v.parse::<i64>().ok().filter(|n| *n > 0)?,
            "COUNT" => r.anzahl = v.parse().ok(),
            "UNTIL" => r.bis = zeit(v, versatz).map(Zeit::datum),
            "BYDAY" => {
                for tag in v.split(',') {
                    let tag = tag.trim().to_ascii_uppercase();
                    let schnitt = tag.len().checked_sub(2)?;
                    let name = wochentag(tag.get(schnitt..)?)?;
                    let n = tag.get(..schnitt)?;
                    r.tage
                        .push(((!n.is_empty()).then(|| n.parse().ok()).flatten(), name));
                }
            }
            "BYMONTHDAY" => {
                r.monatstage = v.split(',').filter_map(|n| n.trim().parse().ok()).collect()
            }
            "BYMONTH" => r.monate = v.split(',').filter_map(|n| n.trim().parse().ok()).collect(),
            "WKST" => r.wochenstart = wochentag(&v.to_ascii_uppercase()).unwrap_or(Weekday::Mon),
            _ => {}
        }
    }
    r.frequenz = frequenz?;
    Some(r)
}

fn lies(ics: &str, versatz: FixedOffset) -> Vec<Roh> {
    let mut out = Vec::new();
    let mut aktuell: Option<Roh> = None;
    // Nested components (a VALARM has a text of its own) must not overwrite the event.
    let mut tiefe = 0usize;
    for zeile in zeilen(ics) {
        let Some((name, params, wert)) = zerlege(&zeile) else {
            continue;
        };
        let wort = wert.trim().to_ascii_uppercase();
        match name.as_str() {
            "BEGIN" if aktuell.is_some() => {
                tiefe += 1;
                continue;
            }
            "BEGIN" if wort == "VEVENT" => {
                aktuell = Some(Roh::default());
                tiefe = 0;
                continue;
            }
            "END" if tiefe > 0 => {
                tiefe -= 1;
                continue;
            }
            "END" if wort == "VEVENT" => {
                out.extend(aktuell.take());
                continue;
            }
            _ => {}
        }
        let Some(e) = aktuell.as_mut().filter(|_| tiefe == 0) else {
            continue;
        };
        let nur_tag = params
            .iter()
            .any(|(k, v)| k == "VALUE" && v.eq_ignore_ascii_case("DATE"));
        let zeit_von = |w: &str| match (zeit(w, versatz), nur_tag) {
            (Some(Zeit::Uhr(t)), true) => Some(Zeit::Tag(t.date())),
            (z, _) => z,
        };
        match name.as_str() {
            "UID" => e.uid = wert.trim().to_string(),
            "SUMMARY" => e.titel = unescape(wert),
            "DTSTART" => e.start = zeit_von(wert),
            "DTEND" => e.ende = zeit_von(wert),
            "DURATION" => e.dauer = dauer(wert),
            "RRULE" => e.regel = regel(wert, versatz),
            "EXDATE" => e
                .aus
                .extend(wert.split(',').filter_map(zeit_von).map(Zeit::datum)),
            "RECURRENCE-ID" => e.ersetzt = zeit_von(wert).map(Zeit::datum),
            "STATUS" => e.abgesagt = wort == "CANCELLED",
            _ => {}
        }
    }
    out
}

fn tage_im_monat(d: NaiveDate) -> i32 {
    NaiveDate::from_ymd_opt(d.year(), d.month(), 1)
        .and_then(|erster| erster.checked_add_months(Months::new(1)))
        .and_then(|naechster| naechster.pred_opt())
        .map_or(31, |letzter| letzter.day() as i32)
}

fn tag_passt(r: &Regel, erster: NaiveDate, c: NaiveDate) -> bool {
    let tag = c.day() as i32;
    let laenge = tage_im_monat(c);
    if !r.tage.is_empty() {
        return r.tage.iter().any(|(n, w)| {
            *w == c.weekday()
                && match n {
                    None => true,
                    Some(n) if *n > 0 => (tag - 1) / 7 + 1 == *n,
                    Some(n) => n.checked_neg().is_some_and(|k| (laenge - tag) / 7 + 1 == k),
                }
        });
    }
    if !r.monatstage.is_empty() {
        return r
            .monatstage
            .iter()
            .any(|n| *n == tag || (*n < 0 && (laenge + 1).checked_add(*n) == Some(tag)));
    }
    c.day() == erster.day()
}

/// The day fits the pattern of the rule; `COUNT` and `UNTIL` are checked in [`findet_statt`].
fn im_muster(r: &Regel, erster: NaiveDate, c: NaiveDate) -> bool {
    if c == erster {
        return true;
    }
    if c < erster {
        return false;
    }
    match r.frequenz {
        Frequenz::Taeglich => {
            (c - erster).num_days() % r.intervall == 0
                && (r.tage.is_empty() || r.tage.iter().any(|(_, w)| *w == c.weekday()))
        }
        Frequenz::Woechentlich => {
            let woche = |d: NaiveDate| {
                let versatz = (7 + d.weekday().num_days_from_monday()
                    - r.wochenstart.num_days_from_monday())
                    % 7;
                d.checked_sub_signed(Duration::days(i64::from(versatz)))
            };
            let (Some(wc), Some(we)) = (woche(c), woche(erster)) else {
                return false;
            };
            (wc - we).num_days() / 7 % r.intervall == 0
                && if r.tage.is_empty() {
                    c.weekday() == erster.weekday()
                } else {
                    r.tage.iter().any(|(_, w)| *w == c.weekday())
                }
        }
        Frequenz::Monatlich => {
            let monate = (i64::from(c.year()) - i64::from(erster.year())) * 12
                + i64::from(c.month())
                - i64::from(erster.month());
            monate % r.intervall == 0
                && (r.monate.is_empty() || r.monate.contains(&c.month()))
                && tag_passt(r, erster, c)
        }
        Frequenz::Jaehrlich => {
            let monat = if r.monate.is_empty() {
                c.month() == erster.month()
            } else {
                r.monate.contains(&c.month())
            };
            (i64::from(c.year()) - i64::from(erster.year())) % r.intervall == 0
                && monat
                && tag_passt(r, erster, c)
        }
    }
}

fn findet_statt(r: &Regel, erster: NaiveDate, c: NaiveDate) -> bool {
    if !im_muster(r, erster, c) || r.bis.is_some_and(|bis| c > bis) {
        return false;
    }
    let Some(anzahl) = r.anzahl else {
        return true;
    };
    if anzahl == 0 {
        return false;
    }
    let tage = (c - erster).num_days();
    if !(0..=MAX_TAGE_ZAEHLEN).contains(&tage) {
        return false;
    }
    let grenze = anzahl as usize;
    let bis_hier = (0..=tage)
        .filter(|&n| {
            erster
                .checked_add_signed(Duration::days(n))
                .is_some_and(|d| im_muster(r, erster, d))
        })
        .take(grenze.saturating_add(1))
        .count();
    bis_hier <= grenze
}

/// The appointments of the day of `jetzt`: whole days first, then by time.
pub fn termine_am(ics: &str, jetzt: DateTime<FixedOffset>) -> Vec<KalenderTermin> {
    let heute = jetzt.date_naive();
    let jetzt_lokal = jetzt.naive_local();
    let eintraege = lies(ics, *jetzt.offset());
    // A moved or cancelled instance replaces that one day of the series.
    let ersetzt: Vec<(&str, NaiveDate)> = eintraege
        .iter()
        .filter_map(|e| Some((e.uid.as_str(), e.ersetzt?)))
        .collect();

    let mut out = Vec::new();
    for e in &eintraege {
        let Some(start) = e.start.filter(|_| !e.abgesagt) else {
            continue;
        };
        let erster = start.datum();
        let (ganz, laenge) = match (start, e.ende, e.dauer) {
            (Zeit::Tag(s), Some(Zeit::Tag(z)), _) => (true, (z - s).max(Duration::days(1))),
            (Zeit::Tag(_), _, Some(d)) => (true, d.max(Duration::days(1))),
            (Zeit::Tag(_), _, None) => (true, Duration::days(1)),
            (Zeit::Uhr(s), Some(Zeit::Uhr(z)), _) => (false, (z - s).max(Duration::zero())),
            (Zeit::Uhr(_), _, Some(d)) => (false, d),
            (Zeit::Uhr(_), _, None) => (false, Duration::zero()),
        };
        let laenge = laenge.min(Duration::days(MAX_DAUER_TAGE));
        let uhrzeit = match start {
            Zeit::Uhr(t) => t.time(),
            Zeit::Tag(_) => NaiveTime::MIN,
        };
        let rueckblick =
            (laenge + Duration::seconds(i64::from(uhrzeit.num_seconds_from_midnight()))).num_days();
        for zurueck in 0..=rueckblick {
            let Some(c) = heute.checked_sub_signed(Duration::days(zurueck)) else {
                break;
            };
            let gilt = match &e.regel {
                _ if e.aus.contains(&c) => false,
                _ if e.ersetzt.is_none() && ersetzt.contains(&(e.uid.as_str(), c)) => false,
                Some(r) if e.ersetzt.is_none() => findet_statt(r, erster, c),
                _ => c == erster,
            };
            if !gilt {
                continue;
            }
            let beginn = c.and_time(uhrzeit);
            let Some(ende) = beginn.checked_add_signed(laenge) else {
                continue;
            };
            let endet_davor =
                ende.date() == heute && ende.time() == NaiveTime::MIN && !laenge.is_zero();
            if beginn.date() > heute || ende.date() < heute || endet_davor {
                continue;
            }
            let titel = if e.titel.is_empty() {
                "Termin".to_string()
            } else {
                e.titel.clone()
            };
            out.push(if ganz {
                KalenderTermin {
                    titel,
                    von: None,
                    bis: None,
                    vorbei: false,
                }
            } else {
                KalenderTermin {
                    titel,
                    von: Some(beginn.format("%H:%M").to_string()),
                    bis: (!laenge.is_zero()).then(|| ende.format("%H:%M").to_string()),
                    vorbei: if laenge.is_zero() {
                        beginn < jetzt_lokal
                    } else {
                        ende <= jetzt_lokal
                    },
                }
            });
            break;
        }
    }
    out.sort_by(|a, b| {
        (&a.von, &a.titel, &a.bis, a.vorbei).cmp(&(&b.von, &b.titel, &b.bis, b.vorbei))
    });
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn um(s: &str) -> DateTime<FixedOffset> {
        DateTime::parse_from_rfc3339(s).unwrap()
    }

    /// A calendar around the given lines of a VEVENT each.
    fn ics(eintraege: &[&str]) -> String {
        let mut text = String::from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n");
        for e in eintraege {
            text.push_str("BEGIN:VEVENT\r\n");
            text.push_str(&e.replace('\n', "\r\n"));
            text.push_str("\r\nEND:VEVENT\r\n");
        }
        text.push_str("END:VCALENDAR\r\n");
        text
    }

    fn titel(text: &str, jetzt: &str) -> Vec<String> {
        termine_am(text, um(jetzt))
            .into_iter()
            .map(|t| t.titel)
            .collect()
    }

    // 2. 11. 2026 is a Monday.
    const MONTAG: &str = "2026-11-02T08:00:00+01:00";

    #[test]
    fn single_appointments_of_the_day_in_order_with_whole_days_first() {
        let text = ics(&[
            "UID:b\nSUMMARY:Spaet\nDTSTART:20261102T181500\nDTEND:20261102T190000",
            "UID:a\nSUMMARY:Frueh\nDTSTART;TZID=Europe/Vienna:20261102T090000\nDTEND;TZID=Europe/Vienna:20261102T100000",
            "UID:c\nSUMMARY:Feiertag\nDTSTART;VALUE=DATE:20261102\nDTEND;VALUE=DATE:20261103",
            "UID:d\nSUMMARY:Morgen\nDTSTART:20261103T090000",
        ]);
        let t = termine_am(&text, um(MONTAG));
        assert_eq!(t.len(), 3);
        assert_eq!(
            t[0],
            KalenderTermin {
                titel: "Feiertag".into(),
                von: None,
                bis: None,
                vorbei: false,
            }
        );
        assert_eq!(t[1].von.as_deref(), Some("09:00"));
        assert_eq!(t[1].bis.as_deref(), Some("10:00"));
        assert_eq!(t[2].titel, "Spaet");
    }

    #[test]
    fn utc_moves_into_the_zone_of_the_learner_and_past_appointments_are_marked() {
        let text = ics(&["UID:a\nSUMMARY:X\nDTSTART:20261102T130000Z\nDTEND:20261102T140000Z"]);
        let vorher = &termine_am(&text, um("2026-11-02T14:30:00+01:00"))[0];
        assert_eq!(vorher.von.as_deref(), Some("14:00"));
        assert!(!vorher.vorbei);
        assert!(termine_am(&text, um("2026-11-02T15:00:00+01:00"))[0].vorbei);
        // 23:30 UTC on the 1st is the 2nd here
        let spaet = ics(&["UID:b\nSUMMARY:Nacht\nDTSTART:20261101T233000Z"]);
        assert_eq!(titel(&spaet, MONTAG), ["Nacht"]);
    }

    #[test]
    fn multi_day_events_cover_their_days_and_the_end_date_is_exclusive() {
        let text = ics(&[
            "UID:a\nSUMMARY:Exkursion\nDTSTART;VALUE=DATE:20261031\nDTEND;VALUE=DATE:20261102",
        ]);
        assert_eq!(titel(&text, "2026-11-01T12:00:00+01:00"), ["Exkursion"]);
        assert!(titel(&text, MONTAG).is_empty());
        // through midnight, and an end exactly at midnight belongs to the day before
        let nacht = ics(&[
            "UID:b\nSUMMARY:Lang\nDTSTART:20261101T220000\nDTEND:20261102T020000",
            "UID:c\nSUMMARY:Kurz\nDTSTART:20261101T220000\nDTEND:20261102T000000",
        ]);
        assert_eq!(titel(&nacht, MONTAG), ["Lang"]);
    }

    #[test]
    fn weekly_lecture_with_end_and_a_free_week() {
        let text = ics(&[
            "UID:vo\nSUMMARY:E4 Vorlesung\nDTSTART;TZID=Europe/Vienna:20261005T101500\n\
             DTEND;TZID=Europe/Vienna:20261005T114500\n\
             RRULE:FREQ=WEEKLY;BYDAY=MO,TH;UNTIL=20261201T225959Z\n\
             EXDATE;TZID=Europe/Vienna:20261109T101500",
        ]);
        assert_eq!(titel(&text, MONTAG), ["E4 Vorlesung"]);
        assert_eq!(titel(&text, "2026-11-05T08:00:00+01:00"), ["E4 Vorlesung"]);
        assert!(titel(&text, "2026-11-03T08:00:00+01:00").is_empty());
        assert!(
            titel(&text, "2026-11-09T08:00:00+01:00").is_empty(),
            "EXDATE"
        );
        assert!(
            titel(&text, "2026-12-03T08:00:00+01:00").is_empty(),
            "UNTIL"
        );
        assert!(
            titel(&text, "2026-10-01T08:00:00+02:00").is_empty(),
            "before the first date"
        );
    }

    #[test]
    fn interval_count_and_monthly_rules() {
        let zwei = ics(&[
            "UID:a\nSUMMARY:Jede zweite\nDTSTART:20261005T100000\nRRULE:FREQ=WEEKLY;INTERVAL=2",
        ]);
        assert_eq!(titel(&zwei, MONTAG), ["Jede zweite"]);
        assert!(titel(&zwei, "2026-11-09T08:00:00+01:00").is_empty());

        let drei =
            ics(&["UID:b\nSUMMARY:Dreimal\nDTSTART:20261031T100000\nRRULE:FREQ=DAILY;COUNT=3"]);
        assert_eq!(titel(&drei, MONTAG), ["Dreimal"]);
        assert!(titel(&drei, "2026-11-03T08:00:00+01:00").is_empty());

        let zweiter = ics(&[
            "UID:c\nSUMMARY:Zweiter Montag\nDTSTART:20261012T100000\nRRULE:FREQ=MONTHLY;BYDAY=2MO",
        ]);
        assert_eq!(
            titel(&zweiter, "2026-11-09T08:00:00+01:00"),
            ["Zweiter Montag"]
        );
        assert!(titel(&zweiter, MONTAG).is_empty());

        let letzter = ics(&[
            "UID:d\nSUMMARY:Letzter Freitag\nDTSTART:20261030T100000\nRRULE:FREQ=MONTHLY;BYDAY=-1FR",
        ]);
        assert_eq!(
            titel(&letzter, "2026-11-27T08:00:00+01:00"),
            ["Letzter Freitag"]
        );
        assert!(titel(&letzter, "2026-11-20T08:00:00+01:00").is_empty());

        let jahr =
            ics(&["UID:e\nSUMMARY:Jahrestag\nDTSTART;VALUE=DATE:20201102\nRRULE:FREQ=YEARLY"]);
        assert_eq!(titel(&jahr, MONTAG), ["Jahrestag"]);
    }

    #[test]
    fn a_moved_or_cancelled_instance_replaces_that_day_of_the_series() {
        let text = ics(&[
            "UID:s\nSUMMARY:Seminar\nDTSTART:20261005T100000\nRRULE:FREQ=WEEKLY",
            "UID:s\nRECURRENCE-ID:20261102T100000\nSUMMARY:Seminar verlegt\nDTSTART:20261103T120000",
            "UID:s\nRECURRENCE-ID:20261109T100000\nSTATUS:CANCELLED\nSUMMARY:Seminar\nDTSTART:20261109T100000",
        ]);
        assert!(titel(&text, MONTAG).is_empty());
        assert_eq!(
            titel(&text, "2026-11-03T08:00:00+01:00"),
            ["Seminar verlegt"]
        );
        assert!(titel(&text, "2026-11-09T08:00:00+01:00").is_empty());
        assert_eq!(titel(&text, "2026-11-16T08:00:00+01:00"), ["Seminar"]);
    }

    #[test]
    fn cancelled_alarms_folds_and_escapes() {
        let text = ics(&[
            "UID:a\nSUMMARY:Abgesagt\nSTATUS:CANCELLED\nDTSTART:20261102T100000",
            "UID:b\nSUMMARY:Sprechstunde\\, Raum 2\nDTSTART:20261102T110000\n\
             BEGIN:VALARM\nDESCRIPTION:Erinnerung\nSUMMARY:Nicht das hier\nEND:VALARM",
            "UID:c\nSUMMARY:Lange Zeile,\n  aber eine\nDTSTART:20261102T120000",
            "UID:d\nDTSTART:20261102T130000",
        ]);
        assert_eq!(
            titel(&text, MONTAG),
            ["Sprechstunde, Raum 2", "Lange Zeile, aber eine", "Termin"]
        );
    }

    #[test]
    fn broken_entries_are_skipped_and_nothing_panics() {
        let text = ics(&[
            "UID:a\nSUMMARY:Ohne Beginn",
            "UID:b\nSUMMARY:Kaputt\nDTSTART:morgen",
            "UID:c\nSUMMARY:Schlechte Regel\nDTSTART:20261102T090000\nRRULE:FREQ=WEEKLY;INTERVAL=0",
            "UID:d\nSUMMARY:Gut\nDTSTART:20261102T100000",
        ]);
        // A rule that cannot be read leaves the first date of the series.
        assert_eq!(titel(&text, MONTAG), ["Schlechte Regel", "Gut"]);
        for kaputt in [
            "",
            "BEGIN:VEVENT",
            "END:VEVENT\nBEGIN",
            ":::",
            "\u{fffd}\u{fffd}",
            "ä\n ü",
        ] {
            assert!(termine_am(kaputt, um(MONTAG)).is_empty(), "{kaputt}");
        }
        let riesig = ics(&["UID:e\nSUMMARY:X\nDTSTART:20261102T100000\nDURATION:P99999999999W"]);
        assert_eq!(titel(&riesig, MONTAG), ["X"]);
    }

    #[test]
    fn durations() {
        let text = ics(&["UID:a\nSUMMARY:X\nDTSTART:20261102T100000\nDURATION:PT1H30M"]);
        assert_eq!(
            termine_am(&text, um(MONTAG))[0].bis.as_deref(),
            Some("11:30")
        );
        assert_eq!(dauer("P1W"), Some(Duration::days(7)));
        assert_eq!(dauer("P1DT2H"), Some(Duration::hours(26)));
        assert_eq!(dauer("-PT5M"), None);
        assert_eq!(dauer("PT"), Some(Duration::zero()));
        assert_eq!(dauer("Px"), None);
    }

    #[test]
    fn extreme_dates_and_old_count_do_not_panic_or_hang() {
        let min_dt = NaiveDate::MIN
            .and_hms_opt(0, 0, 0)
            .unwrap()
            .and_local_timezone(FixedOffset::east_opt(0).unwrap())
            .unwrap();
        let max_dt = NaiveDate::MAX
            .and_hms_opt(23, 0, 0)
            .unwrap()
            .and_local_timezone(FixedOffset::east_opt(0).unwrap())
            .unwrap();
        let lang = ics(&["UID:m\nSUMMARY:Lang\nDTSTART:20261102T100000\nDURATION:P10D"]);
        assert!(termine_am(&lang, min_dt).is_empty());
        assert!(termine_am(&lang, max_dt).is_empty());

        let alt = ics(&[
            "UID:c\nSUMMARY:Alt\nDTSTART:19800101T100000\nDURATION:P300D\nRRULE:FREQ=DAILY;COUNT=2",
        ]);
        assert!(termine_am(&alt, um(MONTAG)).is_empty());
    }

    #[test]
    fn leap_years_valid_and_invalid_dates_and_recurrences() {
        let utc = FixedOffset::east_opt(0).unwrap();
        assert!(zeit("20240229", utc).is_some());
        assert!(zeit("20250229", utc).is_none());
        assert!(zeit("20000229", utc).is_some());
        assert!(zeit("19000229", utc).is_none());

        let text = ics(&[
            "UID:schalt\nSUMMARY:Schalttag\nDTSTART;VALUE=DATE:20240229\nRRULE:FREQ=YEARLY",
            "UID:ungueltig1\nSUMMARY:Kein2025\nDTSTART;VALUE=DATE:20250229",
            "UID:ungueltig2\nSUMMARY:Kein1900\nDTSTART;VALUE=DATE:19000229",
            "UID:ultimo\nSUMMARY:Monatsende\nDTSTART;VALUE=DATE:20240131\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-1",
        ]);
        assert_eq!(
            titel(&text, "2024-02-29T10:00:00+01:00"),
            ["Monatsende", "Schalttag"]
        );
        assert_eq!(titel(&text, "2025-02-28T10:00:00+01:00"), ["Monatsende"]);
        assert_eq!(
            titel(&text, "2028-02-29T10:00:00+01:00"),
            ["Monatsende", "Schalttag"]
        );
        assert!(titel(&text, "2025-03-01T10:00:00+01:00").is_empty());
    }

    #[test]
    fn month_and_year_transitions_and_utc_shift() {
        let text = ics(&[
            "UID:silvester\nSUMMARY:Ueber Mitternacht\nDTSTART:20261231T230000\nDTEND:20270101T020000",
            "UID:punkt\nSUMMARY:Bis Null\nDTSTART:20261231T220000\nDTEND:20270101T000000",
            "UID:utc\nSUMMARY:Neujahr UTC\nDTSTART:20261231T233000Z\nDTEND:20270101T003000Z",
            "UID:serie\nSUMMARY:Drei Tage\nDTSTART:20261230T090000\nRRULE:FREQ=DAILY;COUNT=3",
        ]);
        assert_eq!(
            titel(&text, "2026-12-31T12:00:00+01:00"),
            ["Drei Tage", "Bis Null", "Ueber Mitternacht"]
        );
        let neujahr = termine_am(&text, um("2027-01-01T01:00:00+01:00"));
        assert_eq!(
            neujahr.iter().map(|t| t.titel.as_str()).collect::<Vec<_>>(),
            ["Neujahr UTC", "Drei Tage", "Ueber Mitternacht"]
        );
        assert_eq!(neujahr[0].von.as_deref(), Some("00:30"));
        assert_eq!(neujahr[0].bis.as_deref(), Some("01:30"));
        assert!(titel(&text, "2027-01-02T10:00:00+01:00").is_empty());
    }

    #[test]
    fn extreme_rule_numbers_and_reversed_end_do_not_panic() {
        let text = ics(&[
            "UID:byday-min\nSUMMARY:MinDay\nDTSTART:20261005T090000\nRRULE:FREQ=MONTHLY;BYDAY=-2147483648MO",
            "UID:byday-max\nSUMMARY:MaxDay\nDTSTART:20261005T091500\nRRULE:FREQ=MONTHLY;BYDAY=2147483647MO,0MO",
            "UID:bymd\nSUMMARY:MinMd\nDTSTART:20261005T093000\nRRULE:FREQ=MONTHLY;BYMONTHDAY=-2147483648,2147483647,0",
            "UID:imax\nSUMMARY:IntMax\nDTSTART:20261005T094500\nRRULE:FREQ=DAILY;INTERVAL=9223372036854775807",
            "UID:imin\nSUMMARY:IntMin\nDTSTART:20261102T100000\nRRULE:FREQ=DAILY;INTERVAL=-9223372036854775808",
            "UID:cmax\nSUMMARY:CntMax\nDTSTART:20261102T101500\nRRULE:FREQ=DAILY;COUNT=4294967295",
            "UID:c0\nSUMMARY:CntZero\nDTSTART:20261102T103000\nRRULE:FREQ=DAILY;COUNT=0",
            "UID:umax\nSUMMARY:DurMax\nDTSTART:20261102T104500\nDURATION:P18446744073709551615W",
            "UID:dneg\nSUMMARY:DurNeg\nDTSTART:20261102T110000\nDURATION:-PT30M",
            "UID:rev\nSUMMARY:Umgekehrt\nDTSTART:20261102T140000\nDTEND:20261102T120000",
        ]);
        assert_eq!(
            titel(&text, MONTAG),
            ["IntMin", "CntMax", "DurMax", "DurNeg", "Umgekehrt"]
        );
    }
}
