//! When a routine is due that has times of its own, such as Sundays at 9:00, instead of a place in the
//! queue. Roshi starts nothing: an agent that asks for the next routine gets one whose time has come,
//! so it starts the first time an agent asks after that. Times are this Mac's local ones.

use crate::board::Result;
use chrono::{DateTime, Datelike, Days, Duration, Local, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Schedule {
    /// 1 to 7, from Monday to Sunday.
    pub days: Vec<u32>,
    /// As in "09:00".
    pub times: Vec<String>,
}

fn time(text: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(text, "%H:%M").ok()
}

impl Schedule {
    /// The same one in order and with nothing in it twice, if it's one that ever comes.
    pub fn checked(&self) -> Result<Self> {
        let (mut days, mut times) = (self.days.clone(), vec![]);
        if days.is_empty() || self.times.is_empty() {
            return Err("A schedule needs a day and a time".into());
        }
        if let Some(day) = days.iter().find(|day| !(1..=7).contains(*day)) {
            return Err(format!("{day} isn't a day: 1 is Monday and 7 is Sunday"));
        }
        for text in &self.times {
            times.push(time(text).ok_or_else(|| format!("“{text}” isn't a time, as 09:00 is"))?.format("%H:%M").to_string());
        }
        times.sort();
        times.dedup();
        days.sort();
        days.dedup();
        Ok(Self { days, times })
    }

    /// Its times on the day that's `offset` days from `now`'s, in order.
    fn on<Tz: TimeZone>(&self, now: &DateTime<Tz>, offset: i64) -> Vec<i64> {
        let today = now.date_naive();
        let days = Days::new(offset.unsigned_abs());
        let Some(date) = (if offset < 0 { today.checked_sub_days(days) } else { today.checked_add_days(days) }) else { return vec![] };
        if !self.days.contains(&date.weekday().number_from_monday()) {
            return vec![];
        }
        let mut at: Vec<i64> = self
            .times
            .iter()
            .filter_map(|text| {
                let local = date.and_time(time(text)?);
                // When clocks go forward an hour is left out: what's in it comes an hour later.
                let zone = now.timezone();
                zone.from_local_datetime(&local).earliest().or_else(|| zone.from_local_datetime(&(local + Duration::hours(1))).earliest())
            })
            .map(|at| at.timestamp_millis())
            .collect();
        at.sort();
        at
    }

    fn last_of<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<i64> {
        (0..=7).find_map(|ago| self.on(now, -ago).into_iter().rfind(|at| *at <= now.timestamp_millis()))
    }

    fn next_of<Tz: TimeZone>(&self, now: &DateTime<Tz>) -> Option<i64> {
        (0..=7).find_map(|ahead| self.on(now, ahead).into_iter().find(|at| *at > now.timestamp_millis()))
    }

    /// Its latest time up to `now`.
    pub fn last(&self, now: i64) -> Option<i64> {
        self.last_of(&Local.timestamp_millis_opt(now).single()?)
    }

    /// Its first time after `now`.
    pub fn next(&self, now: i64) -> Option<i64> {
        self.next_of(&Local.timestamp_millis_opt(now).single()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::{FixedOffset, Utc};

    fn schedule(days: &[u32], times: &[&str]) -> Schedule {
        Schedule { days: days.to_vec(), times: times.iter().map(|t| t.to_string()).collect() }
    }

    #[test]
    fn finds_the_times_around_now() {
        let zone = FixedOffset::east_opt(3600).unwrap();
        let at = |day, hour, minute| zone.with_ymd_and_hms(2027, 1, day, hour, minute, 0).unwrap();
        let ms = |day, hour, minute| Some(at(day, hour, minute).timestamp_millis());
        // January 3 is a Sunday.
        let weekly = schedule(&[7], &["09:00"]);
        assert_eq!((weekly.last_of(&at(3, 9, 0)), weekly.next_of(&at(3, 9, 0))), (ms(3, 9, 0), ms(10, 9, 0)));
        assert_eq!((weekly.last_of(&at(10, 8, 59)), weekly.next_of(&at(10, 8, 59))), (ms(3, 9, 0), ms(10, 9, 0)));
        let daily = schedule(&[1, 2, 3, 4, 5, 6, 7], &["08:00", "18:00"]);
        assert_eq!((daily.last_of(&at(5, 7, 0)), daily.next_of(&at(5, 7, 0))), (ms(4, 18, 0), ms(5, 8, 0)));
        assert_eq!((daily.last_of(&at(5, 12, 0)), daily.next_of(&at(5, 12, 0))), (ms(5, 8, 0), ms(5, 18, 0)));
        // Late in the evening here it can be another day elsewhere, and only here counts.
        let sunday = schedule(&[7], &["00:30"]);
        assert_eq!(sunday.last_of(&at(3, 0, 45)), ms(3, 0, 30));
        assert_eq!(sunday.last_of(&at(3, 0, 45).with_timezone(&Utc)), Some(Utc.with_ymd_and_hms(2026, 12, 27, 0, 30, 0).unwrap().timestamp_millis()));
    }

    #[test]
    fn keeps_only_schedules_that_come() {
        assert_eq!(schedule(&[7, 1, 7], &["18:00", "9:00", "09:00"]).checked().unwrap(), schedule(&[1, 7], &["09:00", "18:00"]));
        for (days, times) in [(&[][..], &["09:00"][..]), (&[1], &[]), (&[0], &["09:00"]), (&[8], &["09:00"]), (&[1], &["25:00"]), (&[1], &["soon"])] {
            assert!(schedule(days, times).checked().is_err(), "{days:?} {times:?}");
        }
    }
}
