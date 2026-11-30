//! EventKit glue. Every function here runs on the actor thread (it takes a
//! `&Ctx` or is called from a job) except the completion and notification
//! blocks, which run wherever EventKit calls them.
//!
//! Functions return [`Fact`]s: plain strings tagged by what they hold, so the
//! caller redacts ids and titles before printing or reporting.

use std::ffi::{CStr, c_char, c_void};
use std::ptr::NonNull;
use std::sync::Mutex;
use std::time::Instant;

use block2::RcBlock;
use objc2::AnyThread;
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool};
use objc2_core_graphics::CGColor;
use objc2_event_kit::{
    EKAlarm, EKAuthorizationStatus, EKCalendar, EKCalendarItem, EKEntityType, EKEvent,
    EKEventStore, EKEventStoreChangedNotification, EKReminder, EKSource, EKSourceType, EKSpan,
};
use objc2_foundation::{
    NSArray, NSCalendar, NSCalendarOptions, NSCalendarUnit, NSDate, NSDateComponentUndefined,
    NSError, NSNotification, NSNotificationCenter, NSString, NSThread, NSTimeZone, NSURL, NSUUID,
};
use tokio::sync::{mpsc, oneshot};

use crate::actor::Ctx;
use crate::mapping;

pub const CAL_A: &str = "Harvey Spike A";
pub const CAL_B: &str = "Harvey Spike B";
pub const LIST: &str = "Harvey Spike";
/// Every title the spike may create, and the only ones `cleanup` deletes.
pub const SPIKE_TITLES: [&str; 3] = [CAL_A, CAL_B, LIST];

/// One line of output. Ids and titles are redacted by the caller.
#[derive(Debug, Clone)]
pub enum Fact {
    Section(String),
    Text(String, String),
    Id(String, Option<String>),
    Title(String, String),
}

fn text(key: &str, value: impl std::fmt::Display) -> Fact {
    Fact::Text(key.to_owned(), value.to_string())
}

fn id(key: &str, value: Option<String>) -> Fact {
    Fact::Id(key.to_owned(), value)
}

pub type Facts = Vec<Fact>;

// ---------------------------------------------------------------- threads

/// Where a block or a job ran: evidence for the run-loop question.
pub fn thread_info() -> String {
    let thread = NSThread::currentThread();
    let name = std::thread::current()
        .name()
        .map(str::to_owned)
        .or_else(|| {
            thread
                .name()
                .map(|n| n.to_string())
                .filter(|n| !n.is_empty())
        })
        .unwrap_or_else(|| "?".into());
    format!(
        "thread={name} main={} queue={}",
        thread.isMainThread(),
        current_queue_label()
    )
}

/// Label of the dispatch queue running the caller. On a plain thread (the
/// actor), libdispatch reports the default root queue
/// (`com.apple.root.default-qos.overcommit`, observed on macOS 27.0.1), so
/// the label is only meaningful for EventKit's completion/notification blocks.
fn current_queue_label() -> String {
    unsafe extern "C" {
        fn dispatch_queue_get_label(queue: *const c_void) -> *const c_char;
    }
    // SAFETY: libdispatch is part of libSystem. A null queue is
    // DISPATCH_CURRENT_QUEUE_LABEL; the result is a NUL-terminated string
    // owned by the queue (or null), valid while we copy it here.
    let label = unsafe { dispatch_queue_get_label(std::ptr::null()) };
    if label.is_null() {
        return "none".into();
    }
    // SAFETY: non-null, NUL-terminated, see above.
    unsafe { CStr::from_ptr(label) }
        .to_string_lossy()
        .into_owned()
}

// ----------------------------------------------------------- permissions

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Events,
    Reminders,
}

impl Kind {
    pub const BOTH: [Self; 2] = [Self::Events, Self::Reminders];

    pub fn label(self) -> &'static str {
        match self {
            Self::Events => "events",
            Self::Reminders => "reminders",
        }
    }

    fn entity(self) -> EKEntityType {
        match self {
            Self::Events => EKEntityType::Event,
            Self::Reminders => EKEntityType::Reminder,
        }
    }
}

pub fn status_raw(kind: Kind) -> isize {
    // SAFETY: class method with a valid entity type; no other preconditions.
    let status: EKAuthorizationStatus =
        unsafe { EKEventStore::authorizationStatusForEntityType(kind.entity()) };
    status.0
}

pub fn status_facts() -> Facts {
    Kind::BOTH
        .iter()
        .map(|&kind| {
            let (name, harvey) = mapping::authorization(status_raw(kind));
            text(kind.label(), format!("{name} → {harvey}"))
        })
        .collect()
}

fn error_text(error: &NSError) -> String {
    format!("{} code {}", error.domain(), error.code())
}

/// `requestFullAccessTo…WithCompletion:`. The oneshot is resolved from the
/// completion block, on whatever thread EventKit picks.
pub fn request_access(ctx: &Ctx, kind: Kind, reply: oneshot::Sender<Facts>) {
    let started = Instant::now();
    let reply = Mutex::new(Some(reply));
    let block = RcBlock::new(move |granted: Bool, error: *mut NSError| {
        // SAFETY: EventKit passes nil or a valid NSError for the duration of
        // the call.
        let error = unsafe { error.as_ref() };
        let facts = vec![
            text(
                &format!("{} granted", kind.label()),
                format!("{} after {:?}", granted.as_bool(), started.elapsed()),
            ),
            text(
                &format!("{} error", kind.label()),
                error.map_or_else(|| "none".to_owned(), error_text),
            ),
            text(&format!("{} completion on", kind.label()), thread_info()),
        ];
        if let Some(reply) = reply.lock().ok().and_then(|mut r| r.take()) {
            let _ = reply.send(facts);
        }
    });
    let completion = RcBlock::as_ptr(&block);
    match kind {
        // SAFETY: `completion` points to a live block; EventKit copies
        // (retains) it before returning, so dropping `block` here is fine.
        Kind::Events => unsafe {
            ctx.store
                .requestFullAccessToEventsWithCompletion(completion);
        },
        // SAFETY: as above.
        Kind::Reminders => unsafe {
            ctx.store
                .requestFullAccessToRemindersWithCompletion(completion);
        },
    }
}

// --------------------------------------------------------------- sources

fn sources(store: &EKEventStore) -> Vec<Retained<EKSource>> {
    // SAFETY: plain getter on the store, on its owning thread.
    unsafe { store.sources() }.to_vec()
}

fn calendars(store: &EKEventStore, kind: Kind) -> Vec<Retained<EKCalendar>> {
    // SAFETY: plain getter on the store, on its owning thread.
    unsafe { store.calendarsForEntityType(kind.entity()) }.to_vec()
}

fn source_label(source: &EKSource) -> &'static str {
    // SAFETY: plain getters on an EKSource of this store.
    let (raw, title) = unsafe { (source.sourceType(), source.title()) };
    mapping::source_type(raw.0, &title.to_string())
}

fn color_hex(calendar: &EKCalendar) -> String {
    // SAFETY: plain getter; returns a retained CGColor or nil.
    let Some(color) = (unsafe { calendar.CGColor() }) else {
        return "none".into();
    };
    let count = CGColor::number_of_components(Some(&color));
    let ptr = CGColor::components(Some(&color));
    if ptr.is_null() || count == 0 {
        return "none".into();
    }
    // SAFETY: CGColorGetComponents returns `count` CGFloats owned by
    // `color`, which outlives this slice.
    let comps = unsafe { std::slice::from_raw_parts(ptr, count) };
    mapping::color_hex(comps).unwrap_or_else(|| format!("unsupported ({count} components)"))
}

pub fn sources_facts(ctx: &Ctx) -> Facts {
    let mut facts = vec![Fact::Section("Sources".into())];
    for (index, source) in sources(&ctx.store).iter().enumerate() {
        // SAFETY: plain getters on an EKSource of this store.
        let (title, ident, delegate) = unsafe {
            (
                source.title(),
                source.sourceIdentifier(),
                source.isDelegate(),
            )
        };
        facts.push(Fact::Title(
            format!("source[{index}] title"),
            title.to_string(),
        ));
        facts.push(text(
            &format!("source[{index}]"),
            format!("type={} delegate={delegate}", source_label(source)),
        ));
        facts.push(id(&format!("source[{index}] id"), Some(ident.to_string())));
    }
    for kind in Kind::BOTH {
        let label = match kind {
            Kind::Events => "Calendars",
            Kind::Reminders => "Reminder lists",
        };
        facts.push(Fact::Section(label.into()));
        for (i, cal) in calendars(&ctx.store, kind).iter().enumerate() {
            // SAFETY: plain getters on an EKCalendar of this store.
            let (title, cal_type, modifiable, immutable, subscribed, source) = unsafe {
                (
                    cal.title(),
                    cal.r#type(),
                    cal.allowsContentModifications(),
                    cal.isImmutable(),
                    cal.isSubscribed(),
                    cal.source(),
                )
            };
            let (source_title, source_type) = source.as_deref().map_or_else(
                || ("none".to_owned(), "none"),
                // SAFETY: plain getter on this calendar's source.
                |s| (unsafe { s.title() }.to_string(), source_label(s)),
            );
            // Shared detection is best effort: EventKit has no "shared" flag.
            // A CalDAV calendar that does not allow modifications is almost
            // always a calendar shared read-only with the user.
            let shared_guess = cal_type.0 == 1 && !modifiable;
            facts.push(Fact::Title(
                format!("{label}[{i}] title"),
                title.to_string(),
            ));
            facts.push(Fact::Title(format!("{label}[{i}] source"), source_title));
            facts.push(text(
                &format!("{label}[{i}]"),
                format!(
                    "color={} source_type={source_type} cal_type={} modifiable={modifiable} \
                     immutable={immutable} subscribed={subscribed} shared_guess={shared_guess}",
                    color_hex(cal),
                    mapping::calendar_type(cal_type.0),
                ),
            ));
        }
    }
    facts
}

/// Source for spike calendars: `--source <index>`, else local, else the
/// CalDAV source titled "iCloud".
fn choose_source(ctx: &Ctx, index: Option<usize>) -> Result<Retained<EKSource>, String> {
    let all = sources(&ctx.store);
    if let Some(index) = index {
        return all
            .get(index)
            .cloned()
            .ok_or_else(|| format!("--source {index}: only {} sources", all.len()));
    }
    // SAFETY: plain getters on EKSources of this store.
    let pick = |want: EKSourceType, title: Option<&str>| {
        all.iter()
            .find(|s| unsafe {
                s.sourceType() == want && title.is_none_or(|t| s.title().to_string() == t)
            })
            .cloned()
    };
    pick(EKSourceType::Local, None)
        .or_else(|| pick(EKSourceType::CalDAV, Some("iCloud")))
        .ok_or_else(|| {
            "no writable source: no local source and no CalDAV source titled iCloud \
             (is access granted? use --source <index> from `sources`)"
                .into()
        })
}

pub fn source_is_local(ctx: &Ctx, index: Option<usize>) -> Result<bool, String> {
    let source = choose_source(ctx, index)?;
    // SAFETY: plain getter.
    Ok(unsafe { source.sourceType() } == EKSourceType::Local)
}

fn find_calendar(ctx: &Ctx, kind: Kind, title: &str) -> Option<Retained<EKCalendar>> {
    calendars(&ctx.store, kind)
        .into_iter()
        // SAFETY: plain getter.
        .find(|c| unsafe { c.title() }.to_string() == title)
}

fn same_source(a: &EKSource, b: &EKSource) -> bool {
    // SAFETY: plain getters on EKSources of this store.
    unsafe { a.sourceIdentifier().to_string() == b.sourceIdentifier().to_string() }
}

/// Finds or creates a spike calendar (exact spike title only), in the chosen
/// source. A spike calendar left in another source (e.g. iCloud after
/// `keep --source <n>`) is never reused: `bench` checked only the chosen
/// source before asking for `--yes`.
fn ensure_calendar(
    ctx: &Ctx,
    source_index: Option<usize>,
    kind: Kind,
    title: &str,
    facts: &mut Facts,
) -> Result<Retained<EKCalendar>, String> {
    assert!(SPIKE_TITLES.contains(&title), "not a spike title: {title}");
    let mut candidates = vec![choose_source(ctx, source_index)?];
    if kind == Kind::Reminders {
        // The local source may not accept reminder lists; fall back to the
        // source of the default reminder list.
        // SAFETY: plain getters.
        if let Some(src) = unsafe { ctx.store.defaultCalendarForNewReminders() }
            .and_then(|c| unsafe { c.source() })
        {
            candidates.push(src);
        }
    }
    let existing: Vec<_> = calendars(&ctx.store, kind)
        .into_iter()
        // SAFETY: plain getter.
        .filter(|c| unsafe { c.title() }.to_string() == title)
        .collect();
    // SAFETY: plain getter on a calendar of this store.
    let in_candidates = |c: &EKCalendar| {
        unsafe { c.source() }.is_some_and(|s| candidates.iter().any(|c| same_source(c, &s)))
    };
    if let Some(found) = existing.iter().find(|c| in_candidates(c)) {
        return Ok(found.clone());
    }
    if let Some(other) = existing.first() {
        // SAFETY: plain getter.
        let source_type = unsafe { other.source() }.map_or("none", |s| source_label(&s));
        return Err(format!(
            "{title} already exists in another source (type {source_type}); \
             run `cleanup` or pass --source <index> for that source"
        ));
    }
    let mut last_error = String::new();
    for source in candidates {
        // SAFETY: creating a calendar bound to this store, on its thread.
        let calendar =
            unsafe { EKCalendar::calendarForEntityType_eventStore(kind.entity(), &ctx.store) };
        // SAFETY: setters on a new, unsaved calendar of this store.
        unsafe {
            calendar.setTitle(&NSString::from_str(title));
            calendar.setSource(Some(&source));
        }
        // SAFETY: saving a calendar created from this same store.
        match unsafe { ctx.store.saveCalendar_commit_error(&calendar, true) } {
            Ok(()) => {
                facts.push(text(
                    &format!("created {title}"),
                    format!("in source type {}", source_label(&source)),
                ));
                return Ok(calendar);
            }
            Err(e) => last_error = error_text(&e),
        }
    }
    Err(format!("cannot create {title}: {last_error}"))
}

pub fn cleanup(ctx: &Ctx) -> Facts {
    let mut facts = vec![Fact::Section("Cleanup".into())];
    for kind in Kind::BOTH {
        for cal in calendars(&ctx.store, kind) {
            // SAFETY: plain getter.
            let title = unsafe { cal.title() }.to_string();
            if !SPIKE_TITLES.contains(&title.as_str()) {
                continue;
            }
            // SAFETY: removing a calendar fetched from this store. Only the
            // spike's own calendars reach this line (exact title match).
            let result = unsafe { ctx.store.removeCalendar_commit_error(&cal, true) };
            facts.push(text(
                &format!("remove {} {title}", kind.label()),
                result.map_or_else(|e| error_text(&e), |()| "ok".into()),
            ));
        }
    }
    if facts.len() == 1 {
        facts.push(text("remove", "nothing to remove"));
    }
    facts
}

// ----------------------------------------------------------------- items

fn now_plus(secs: f64) -> Retained<NSDate> {
    NSDate::dateWithTimeIntervalSinceNow(secs)
}

fn unix(date: &NSDate) -> f64 {
    date.timeIntervalSince1970()
}

fn harvey_url() -> (String, Retained<NSURL>) {
    let uuid = NSUUID::UUID().UUIDString().to_string().to_lowercase();
    let raw = format!("harvey://matter/{uuid}");
    let url = NSURL::URLWithString(&NSString::from_str(&raw)).expect("valid harvey:// URL");
    (raw, url)
}

fn item_ids(item: &EKCalendarItem) -> (String, Option<String>) {
    // SAFETY: plain getters.
    unsafe {
        (
            item.calendarItemIdentifier().to_string(),
            item.calendarItemExternalIdentifier().map(|s| s.to_string()),
        )
    }
}

fn url_of(item: &EKCalendarItem) -> String {
    // SAFETY: plain getter.
    unsafe { item.URL() }
        .and_then(|u| u.absoluteString())
        .map_or_else(|| "nil".into(), |s| s.to_string())
}

fn alarms_of(item: &EKCalendarItem) -> String {
    // SAFETY: plain getters; alarm offsets are plain doubles.
    let offsets: Vec<String> = unsafe { item.alarms() }
        .map(|a| a.to_vec())
        .unwrap_or_default()
        .iter()
        .map(|a| format!("{}", unsafe { a.relativeOffset() }))
        .collect();
    format!("[{}] (order as returned)", offsets.join(", "))
}

fn set_common(item: &EKCalendarItem, title: &str, url: &NSURL) {
    let alarms = NSArray::from_retained_slice(&[
        // SAFETY: class constructors with plain offsets.
        unsafe { EKAlarm::alarmWithRelativeOffset(-900.0) },
        unsafe { EKAlarm::alarmWithRelativeOffset(-3600.0) },
    ]);
    // SAFETY: setters on an item of this store, on its thread.
    unsafe {
        item.setTitle(Some(&NSString::from_str(title)));
        item.setLocation(Some(&NSString::from_str("Tribunal judiciaire, salle 2")));
        // Trailing whitespace on purpose: content_hash must normalise it.
        item.setNotes(Some(&NSString::from_str("Spike note line 1\nline 2  \n")));
        item.setURL(Some(url));
        item.setAlarms(Some(&alarms));
    }
}

fn event_readback(event: &EKEvent, facts: &mut Facts, prefix: &str) {
    // SAFETY: plain getters on an event of this store.
    let (all_day, start, end, tz, location, notes) = unsafe {
        (
            event.isAllDay(),
            event.startDate(),
            event.endDate(),
            event.timeZone(),
            event.location(),
            event.notes(),
        )
    };
    let (start, end) = (unix(&start), unix(&end));
    facts.push(text(
        &format!("{prefix} times"),
        format!(
            "all_day={all_day} start={} end={} timeZone={}",
            mapping::iso_utc(start),
            mapping::iso_utc(end),
            tz.map_or_else(|| "nil (floating)".into(), |t| t.name().to_string())
        ),
    ));
    if all_day {
        let shape = mapping::all_day_end(start, end);
        facts.push(text(
            &format!("{prefix} all-day end"),
            format!(
                "span={}s days_inclusive={} end_is_235959_inclusive={} → exclusive end = \
                 end + {}s",
                shape.span_secs,
                shape.days_inclusive,
                shape.end_is_inclusive_235959,
                if shape.end_is_inclusive_235959 { 1 } else { 0 }
            ),
        ));
    }
    facts.push(text(
        &format!("{prefix} fields"),
        format!(
            "location_set={} notes={:?} url={} alarms={}",
            location.is_some(),
            notes.map(|n| n.to_string()).unwrap_or_default(),
            url_of(event),
            alarms_of(event)
        ),
    ));
}

fn save_event(store: &EKEventStore, event: &EKEvent) -> Result<(), String> {
    // SAFETY: saving an event created from / fetched by this store.
    unsafe { store.saveEvent_span_commit_error(event, EKSpan::ThisEvent, true) }
        .map_err(|e| error_text(&e))
}

fn remove_event(store: &EKEventStore, event: &EKEvent, commit: bool) -> Result<(), String> {
    // SAFETY: removing an event fetched from this store, inside a spike
    // calendar (callers only pass spike events).
    unsafe { store.removeEvent_span_commit_error(event, EKSpan::ThisEvent, commit) }
        .map_err(|e| error_text(&e))
}

fn remove_reminder(store: &EKEventStore, reminder: &EKReminder) -> Result<(), String> {
    // SAFETY: removing a reminder fetched from this store, inside a spike
    // list (callers only pass spike reminders).
    unsafe { store.removeReminder_commit_error(reminder, true) }.map_err(|e| error_text(&e))
}

fn lookup(ctx: &Ctx, item_id: &str, external: Option<&str>, facts: &mut Facts, prefix: &str) {
    // SAFETY: lookups by identifier on this store.
    let by_id = unsafe {
        ctx.store
            .calendarItemWithIdentifier(&NSString::from_str(item_id))
    };
    facts.push(text(
        &format!("{prefix} by calendarItemIdentifier"),
        by_id.as_deref().map_or_else(
            || "not found".into(),
            // `check-url` takes any id: keep only spike-made URLs, which
            // hold a random UUID, never a user's own URL.
            |i| {
                let url = url_of(i);
                if url == "nil" || url.starts_with("harvey://") {
                    format!("found url={url}")
                } else {
                    "found url=<non-harvey url, redacted>".to_owned()
                }
            },
        ),
    ));
    if let Some(ext) = external {
        // SAFETY: as above.
        let by_ext = unsafe {
            ctx.store
                .calendarItemsWithExternalIdentifier(&NSString::from_str(ext))
        };
        facts.push(text(
            &format!("{prefix} by calendarItemExternalIdentifier"),
            format!("{} match(es)", by_ext.count()),
        ));
    }
}

/// Removes a spike item exactly once: explicitly with [`Undo::run`] at the
/// end of a round trip, or on drop when a step fails before that, so the
/// item is not left behind.
struct Undo<F: FnOnce() -> Result<(), String>>(Option<F>);

impl<F: FnOnce() -> Result<(), String>> Undo<F> {
    fn run(mut self) -> Result<(), String> {
        self.0.take().map_or(Ok(()), |remove| remove())
    }
}

impl<F: FnOnce() -> Result<(), String>> Drop for Undo<F> {
    fn drop(&mut self) {
        if let Some(remove) = self.0.take() {
            let _ = remove();
        }
    }
}

/// Event round trip: create (timed + all-day), save, fetch both ways,
/// update, move A → B, re-fetch, read back, delete.
pub fn roundtrip_event(ctx: &Ctx, source: Option<usize>) -> Facts {
    let mut facts = vec![Fact::Section("Event round trip".into())];
    if let Err(e) = roundtrip_event_inner(ctx, source, &mut facts) {
        facts.push(text("event round trip FAILED", e));
    }
    facts
}

fn roundtrip_event_inner(
    ctx: &Ctx,
    source: Option<usize>,
    facts: &mut Facts,
) -> Result<(), String> {
    let store = &ctx.store;
    let cal_a = ensure_calendar(ctx, source, Kind::Events, CAL_A, facts)?;
    let cal_b = ensure_calendar(ctx, source, Kind::Events, CAL_B, facts)?;
    let calendar = NSCalendar::currentCalendar();

    for all_day in [false, true] {
        let prefix = if all_day { "all-day" } else { "timed" };
        let (url_raw, url) = harvey_url();
        // SAFETY: creating an event bound to this store.
        let event = unsafe { EKEvent::eventWithEventStore(store) };
        set_common(&event, "Spike audience", &url);
        let start = if all_day {
            calendar.startOfDayForDate(&now_plus(2.0 * 86_400.0))
        } else {
            now_plus(86_400.0)
        };
        let end = if all_day {
            // One calendar day, not 86 400 s: a DST day is 23 h or 25 h.
            calendar
                .dateByAddingUnit_value_toDate_options(
                    NSCalendarUnit::Day,
                    1,
                    &start,
                    NSCalendarOptions::empty(),
                )
                .ok_or("cannot add one day to the all-day start")?
        } else {
            start.dateByAddingTimeInterval(3600.0)
        };
        // SAFETY: setters on a new event of this store.
        unsafe {
            event.setCalendar(Some(&cal_a));
            event.setAllDay(all_day);
            event.setStartDate(Some(&start));
            event.setEndDate(Some(&end));
        }
        let t = Instant::now();
        save_event(store, &event)?;
        // A failed step below must not leave the event in the spike calendar.
        let undo = Undo(Some(|| remove_event(store, &event, true)));
        facts.push(text(
            &format!("{prefix} create+save"),
            format!("{:?}", t.elapsed()),
        ));
        facts.push(text(
            &format!("{prefix} url set"),
            url_raw.starts_with("harvey://matter/"),
        ));
        let (item_id, external) = item_ids(&event);
        facts.push(id(
            &format!("{prefix} calendarItemIdentifier"),
            Some(item_id.clone()),
        ));
        facts.push(id(
            &format!("{prefix} calendarItemExternalIdentifier"),
            external.clone(),
        ));
        // SAFETY: plain getter.
        let event_id = unsafe { event.eventIdentifier() }.map(|s| s.to_string());
        facts.push(id(&format!("{prefix} eventIdentifier"), event_id));
        lookup(
            ctx,
            &item_id,
            external.as_deref(),
            facts,
            &format!("{prefix} fetch"),
        );
        event_readback(&event, facts, &format!("{prefix} read-back"));

        // Update.
        // SAFETY: setter on a saved event of this store.
        unsafe { event.setTitle(Some(&NSString::from_str("Spike audience (updated)"))) };
        save_event(store, &event)?;
        facts.push(text(&format!("{prefix} update"), "ok"));

        // Move A → B.
        // SAFETY: setter; both calendars belong to this store.
        unsafe { event.setCalendar(Some(&cal_b)) };
        save_event(store, &event)?;
        let (moved_id, moved_ext) = item_ids(&event);
        facts.push(text(
            &format!("{prefix} move A→B"),
            format!(
                "calendarItemIdentifier changed={} external changed={}",
                moved_id != item_id,
                moved_ext != external
            ),
        ));
        facts.push(id(
            &format!("{prefix} id after move"),
            Some(moved_id.clone()),
        ));
        lookup(
            ctx,
            &moved_id,
            moved_ext.as_deref(),
            facts,
            &format!("{prefix} re-fetch"),
        );
        // Fresh object from the store, not the instance we hold.
        // SAFETY: lookup by identifier on this store.
        if let Some(fresh) =
            unsafe { store.calendarItemWithIdentifier(&NSString::from_str(&moved_id)) }
                .and_then(|i| i.downcast::<EKEvent>().ok())
        {
            event_readback(&fresh, facts, &format!("{prefix} re-read"));
        }

        undo.run()?;
        // SAFETY: lookup by identifier on this store.
        let gone =
            unsafe { store.calendarItemWithIdentifier(&NSString::from_str(&moved_id)) }.is_none();
        facts.push(text(&format!("{prefix} delete"), format!("gone={gone}")));
    }
    Ok(())
}

/// Reminder round trip, part 1 (sync): create and save in the spike list.
/// Returns the item id for parts 2 and 3.
pub fn reminder_create(ctx: &Ctx, source: Option<usize>) -> (Facts, Option<String>) {
    let mut facts = vec![Fact::Section("Reminder round trip".into())];
    let result = (|| {
        let list = ensure_calendar(ctx, source, Kind::Reminders, LIST, &mut facts)?;
        let (_, url) = harvey_url();
        // SAFETY: creating a reminder bound to this store.
        let reminder = unsafe { EKReminder::reminderWithEventStore(&ctx.store) };
        set_common(&reminder, "Spike échéance", &url);
        // Due *date* only (no hour): the all-day form.
        let due = NSCalendar::currentCalendar().components_fromDate(
            NSCalendarUnit::Year | NSCalendarUnit::Month | NSCalendarUnit::Day,
            &now_plus(3.0 * 86_400.0),
        );
        // SAFETY: setters on a new reminder of this store.
        unsafe {
            reminder.setCalendar(Some(&list));
            reminder.setDueDateComponents(Some(&due));
            reminder.setPriority(1);
        }
        save_reminder(&ctx.store, &reminder)?;
        let (item_id, external) = item_ids(&reminder);
        facts.push(id("reminder calendarItemIdentifier", Some(item_id.clone())));
        facts.push(id(
            "reminder calendarItemExternalIdentifier",
            external.clone(),
        ));
        lookup(
            ctx,
            &item_id,
            external.as_deref(),
            &mut facts,
            "reminder fetch",
        );
        reminder_readback(&reminder, &mut facts, "reminder read-back (date only)");
        Ok::<_, String>(item_id)
    })();
    match result {
        Ok(item_id) => (facts, Some(item_id)),
        Err(e) => {
            facts.push(text("reminder create FAILED", e));
            (facts, None)
        }
    }
}

fn save_reminder(store: &EKEventStore, reminder: &EKReminder) -> Result<(), String> {
    // SAFETY: saving a reminder created from / fetched by this store.
    unsafe { store.saveReminder_commit_error(reminder, true) }.map_err(|e| error_text(&e))
}

fn reminder_readback(reminder: &EKReminder, facts: &mut Facts, prefix: &str) {
    // SAFETY: plain getters on a reminder of this store.
    let (due, priority, completed, completion) = unsafe {
        (
            reminder.dueDateComponents(),
            reminder.priority(),
            reminder.isCompleted(),
            reminder.completionDate(),
        )
    };
    let due = due.map_or_else(
        || "nil".into(),
        |c| {
            let hour = c.hour();
            format!(
                "{:04}-{:02}-{:02} hour={} timeZone={}",
                c.year(),
                c.month(),
                c.day(),
                if hour == NSDateComponentUndefined {
                    "undefined (date only)".to_owned()
                } else {
                    format!("{hour}:{:02}", c.minute())
                },
                c.timeZone()
                    .map_or_else(|| "nil (floating)".into(), |t| t.name().to_string())
            )
        },
    );
    facts.push(text(
        prefix,
        format!(
            "due={due} priority={priority} ({}) completed={completed} completionDate={} url={} \
             alarms={}",
            mapping::priority_label(priority),
            completion.map_or_else(|| "nil".into(), |d| mapping::iso_utc(unix(&d))),
            url_of(reminder),
            alarms_of(reminder),
        ),
    ));
}

/// Async `fetchRemindersMatchingPredicate:completion:` over the given spike
/// lists. Resolves `reply` from the completion block with facts: the count
/// of reminders and of `harvey://` URLs, the completion thread, and one
/// (redacted) id per reminder.
pub fn fetch_spike_reminders(ctx: &Ctx, label: String, reply: oneshot::Sender<Facts>) {
    let lists: Vec<_> = SPIKE_TITLES
        .iter()
        .filter_map(|t| find_calendar(ctx, Kind::Reminders, t))
        .collect();
    if lists.is_empty() {
        let _ = reply.send(vec![text(&label, "no spike reminder list")]);
        return;
    }
    let lists = NSArray::from_retained_slice(&lists);
    // SAFETY: predicate built by this store from its own calendars.
    let predicate = unsafe { ctx.store.predicateForRemindersInCalendars(Some(&lists)) };
    let started = Instant::now();
    let reply = Mutex::new(Some(reply));
    let block = RcBlock::new(move |reminders: *mut NSArray<EKReminder>| {
        // SAFETY: EventKit passes nil or a valid array for the call's duration.
        let reminders = unsafe { reminders.as_ref() }
            .map(NSArray::to_vec)
            .unwrap_or_default();
        let urls: Vec<String> = reminders
            .iter()
            .map(|r| url_of(r))
            .filter(|u| u.starts_with("harvey://"))
            .collect();
        let mut facts = vec![
            text(
                &label,
                format!(
                    "{} reminder(s), {} with harvey:// URL, after {:?}",
                    reminders.len(),
                    urls.len(),
                    started.elapsed()
                ),
            ),
            text(&format!("{label} completion on"), thread_info()),
        ];
        facts.extend(
            reminders
                .iter()
                .map(|r| id(&format!("{label} item"), Some(item_ids(r).0))),
        );
        if let Some(reply) = reply.lock().ok().and_then(|mut r| r.take()) {
            let _ = reply.send(facts);
        }
    });
    // SAFETY: the predicate came from this store; EventKit copies the block.
    // The returned fetch id is only needed for cancelFetchRequest:.
    let _fetch: Retained<AnyObject> = unsafe {
        ctx.store
            .fetchRemindersMatchingPredicate_completion(&predicate, &block)
    };
}

fn reminder_by_id(ctx: &Ctx, item_id: &str) -> Option<Retained<EKReminder>> {
    // SAFETY: lookup by identifier on this store.
    unsafe {
        ctx.store
            .calendarItemWithIdentifier(&NSString::from_str(item_id))
    }
    .and_then(|i| i.downcast::<EKReminder>().ok())
}

/// Reminder round trip, part 3 (sync): due date-time, complete, move to
/// the second spike list, re-fetch, delete.
pub fn reminder_finish(ctx: &Ctx, source: Option<usize>, item_id: &str) -> Facts {
    let mut facts = Vec::new();
    let result = (|| {
        let reminder = reminder_by_id(ctx, item_id).ok_or("reminder not found by id")?;
        // A failed step below must not leave the reminder in a spike list.
        let undo = Undo(Some(|| remove_reminder(&ctx.store, &reminder)));
        // Due date-time: hour + minute + explicit time zone.
        let due = NSCalendar::currentCalendar().components_fromDate(
            NSCalendarUnit::Year
                | NSCalendarUnit::Month
                | NSCalendarUnit::Day
                | NSCalendarUnit::Hour
                | NSCalendarUnit::Minute,
            &now_plus(4.0 * 86_400.0),
        );
        due.setTimeZone(Some(&NSTimeZone::localTimeZone()));
        // SAFETY: setters on a saved reminder of this store.
        unsafe {
            reminder.setDueDateComponents(Some(&due));
            reminder.setPriority(5);
            reminder.setCompleted(true);
        }
        save_reminder(&ctx.store, &reminder)?;
        reminder_readback(
            &reminder,
            &mut facts,
            "reminder read-back (date-time, completed)",
        );

        let list_b = ensure_calendar(ctx, source, Kind::Reminders, CAL_B, &mut facts)?;
        // SAFETY: setter; the list belongs to this store.
        unsafe { reminder.setCalendar(Some(&list_b)) };
        save_reminder(&ctx.store, &reminder)?;
        let (moved_id, moved_ext) = item_ids(&reminder);
        facts.push(text(
            "reminder move to list B",
            format!("calendarItemIdentifier changed={}", moved_id != item_id),
        ));
        lookup(
            ctx,
            &moved_id,
            moved_ext.as_deref(),
            &mut facts,
            "reminder re-fetch",
        );

        undo.run()?;
        let gone = reminder_by_id(ctx, &moved_id).is_none();
        facts.push(text("reminder delete", format!("gone={gone}")));
        Ok::<_, String>(())
    })();
    if let Err(e) = result {
        facts.push(text("reminder finish FAILED", e));
    }
    facts
}

// ------------------------------------------------------- keep / check-url

/// Leaves one event (Spike A) and one reminder (Spike list) with a
/// `harvey://` URL. Returns raw ids for the local state file.
pub fn keep(ctx: &Ctx, source: Option<usize>) -> (Facts, Vec<String>) {
    let mut facts = vec![Fact::Section("Keep".into())];
    let mut ids = Vec::new();
    let result = (|| {
        let cal = ensure_calendar(ctx, source, Kind::Events, CAL_A, &mut facts)?;
        let (_, url) = harvey_url();
        // SAFETY: creating and configuring an event bound to this store.
        let event = unsafe { EKEvent::eventWithEventStore(&ctx.store) };
        set_common(&event, "Spike URL survival", &url);
        let start = now_plus(86_400.0);
        // SAFETY: setters on a new event of this store.
        unsafe {
            event.setCalendar(Some(&cal));
            event.setStartDate(Some(&start));
            event.setEndDate(Some(&start.dateByAddingTimeInterval(1800.0)));
        }
        save_event(&ctx.store, &event)?;
        let (event_id, event_ext) = item_ids(&event);
        facts.push(id("kept event", Some(event_id.clone())));
        facts.push(id("kept event external", event_ext));
        ids.push(event_id);

        let list = ensure_calendar(ctx, source, Kind::Reminders, LIST, &mut facts)?;
        let (_, url) = harvey_url();
        // SAFETY: creating a reminder bound to this store.
        let reminder = unsafe { EKReminder::reminderWithEventStore(&ctx.store) };
        set_common(&reminder, "Spike URL survival", &url);
        // SAFETY: setter on a new reminder of this store.
        unsafe { reminder.setCalendar(Some(&list)) };
        save_reminder(&ctx.store, &reminder)?;
        let (rem_id, rem_ext) = item_ids(&reminder);
        facts.push(id("kept reminder", Some(rem_id.clone())));
        facts.push(id("kept reminder external", rem_ext));
        ids.push(rem_id);
        Ok::<_, String>(())
    })();
    if let Err(e) = result {
        facts.push(text("keep FAILED", e));
    }
    (facts, ids)
}

#[derive(Debug, Clone, Copy)]
pub enum StoreRefresh {
    None,
    Sources,
    Reset,
}

/// Re-reads kept items by id and scans spike calendars for `harvey://` URLs.
pub fn check_url(ctx: &Ctx, ids: &[String], refresh: StoreRefresh) -> Facts {
    let label = match refresh {
        StoreRefresh::None => "initial",
        StoreRefresh::Sources => "after refreshSourcesIfNecessary",
        StoreRefresh::Reset => "after reset",
    };
    let mut facts = vec![Fact::Section(format!("check-url ({label})"))];
    // SAFETY: store maintenance calls on the owning thread.
    match refresh {
        StoreRefresh::None => {}
        StoreRefresh::Sources => unsafe { ctx.store.refreshSourcesIfNecessary() },
        StoreRefresh::Reset => unsafe { ctx.store.reset() },
    }
    for item_id in ids {
        facts.push(id("lookup", Some(item_id.clone())));
        lookup(ctx, item_id, None, &mut facts, "  by id");
    }
    let cals: Vec<_> = [CAL_A, CAL_B]
        .iter()
        .filter_map(|t| find_calendar(ctx, Kind::Events, t))
        .collect();
    if cals.is_empty() {
        facts.push(text("event scan", "no spike calendar"));
        return facts;
    }
    let cals = NSArray::from_retained_slice(&cals);
    // SAFETY: predicate and query built by this store from its own calendars.
    let events = unsafe {
        let predicate = ctx.store.predicateForEventsWithStartDate_endDate_calendars(
            &now_plus(-365.0 * 86_400.0),
            &now_plus(365.0 * 86_400.0),
            Some(&cals),
        );
        ctx.store.eventsMatchingPredicate(&predicate)
    };
    let with_url = events
        .to_vec()
        .iter()
        .filter(|e| url_of(e).starts_with("harvey://"))
        .count();
    facts.push(text(
        "event scan",
        format!("{} event(s), {with_url} with harvey:// URL", events.count()),
    ));
    facts
}

// ------------------------------------------------------------------ watch

/// Registers an `EKEventStoreChangedNotification` observer for the actor's
/// store only (`poll` opens fresh stores, which must not add ticks). The
/// block runs on the posting thread (`queue = nil`) and only forwards a log
/// line.
pub fn observe_changes(ctx: &Ctx, raw: mpsc::UnboundedSender<String>) {
    let block = RcBlock::new(move |note: NonNull<NSNotification>| {
        // SAFETY: EventKit passes a valid notification for the call.
        let note = unsafe { note.as_ref() };
        let _ = raw.send(format!("{} name={}", thread_info(), note.name()));
    });
    let center = NSNotificationCenter::defaultCenter();
    // SAFETY: the name is EventKit's exported constant; the object (the
    // actor's store) is only used to filter senders; queue nil (posting
    // thread); the block only touches Send data.
    let token = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(EKEventStoreChangedNotification),
            Some(AsRef::<AnyObject>::as_ref(&*ctx.store)),
            None,
            &block,
        )
    };
    ctx.observers.borrow_mut().push(token);
}

pub fn remove_observers(ctx: &Ctx) {
    let center = NSNotificationCenter::defaultCenter();
    for token in ctx.observers.borrow_mut().drain(..) {
        // SAFETY: `token` was returned by addObserverForName:… on this center.
        unsafe { center.removeObserver(AsRef::<AnyObject>::as_ref(&*token)) };
    }
}

/// Cheap read every 2 s during `watch`: status, calendar counts on the actor
/// store and on a fresh store (does a (re-)grant need a new store/reset?),
/// and one predicate fetch.
pub fn poll(ctx: &Ctx) -> String {
    let status: Vec<String> = Kind::BOTH
        .iter()
        .map(|&k| format!("{}={}", k.label(), mapping::authorization(status_raw(k)).0))
        .collect();
    // SAFETY: a second store, created and dropped on this thread.
    let fresh = unsafe { EKEventStore::init(EKEventStore::alloc()) };
    let counts = |store: &EKEventStore| {
        format!(
            "{}/{}",
            calendars(store, Kind::Events).len(),
            calendars(store, Kind::Reminders).len()
        )
    };
    let t = Instant::now();
    // SAFETY: predicate and query on the actor's store, all calendars.
    let events = unsafe {
        let predicate = ctx.store.predicateForEventsWithStartDate_endDate_calendars(
            &now_plus(0.0),
            &now_plus(7.0 * 86_400.0),
            None,
        );
        ctx.store.eventsMatchingPredicate(&predicate)
    };
    format!(
        "{} calendars(actor store)={} calendars(fresh store)={} events next 7 days={} ({:?})",
        status.join(" "),
        counts(&ctx.store),
        counts(&fresh),
        events.count(),
        t.elapsed()
    )
}

// ------------------------------------------------------------------ bench

/// Deletes every seeded event, even when a bench step fails or panics.
struct BenchGuard<'a> {
    store: &'a EKEventStore,
    events: Vec<Retained<EKEvent>>,
}

impl BenchGuard<'_> {
    /// Removes every seeded event in one commit. Returns the number of
    /// failed removals and the commit error, if any.
    fn delete_all(&mut self) -> (usize, Option<String>) {
        let failed = self
            .events
            .drain(..)
            .filter(|event| remove_event(self.store, event, false).is_err())
            .count();
        // SAFETY: committing this store's pending removals.
        let commit = unsafe { self.store.commit() }.err().map(|e| error_text(&e));
        (failed, commit)
    }
}

impl Drop for BenchGuard<'_> {
    fn drop(&mut self) {
        if !self.events.is_empty() {
            let _ = self.delete_all();
        }
    }
}

pub fn bench(ctx: &Ctx, source: Option<usize>, n: usize) -> Facts {
    let mut facts = vec![Fact::Section(format!("Bench ({n} events)"))];
    if let Err(e) = bench_inner(ctx, source, n, &mut facts) {
        facts.push(text("bench FAILED", e));
    }
    facts
}

fn bench_inner(
    ctx: &Ctx,
    source: Option<usize>,
    n: usize,
    facts: &mut Facts,
) -> Result<(), String> {
    let store = &ctx.store;
    let cal = ensure_calendar(ctx, source, Kind::Events, CAL_A, facts)?;
    let mut guard = BenchGuard {
        store,
        events: Vec::with_capacity(n),
    };
    const TIMED: usize = 50;
    let seeded = n.saturating_sub(TIMED);
    let new_event = |i: usize| {
        // SAFETY: creating and configuring an event bound to this store.
        let event = unsafe { EKEvent::eventWithEventStore(store) };
        // Spread over the coming year, one hour each.
        #[allow(clippy::cast_precision_loss)]
        let start = now_plus((i % 365) as f64 * 86_400.0 + 3600.0);
        // SAFETY: setters on a new event of this store.
        unsafe {
            event.setTitle(Some(&NSString::from_str("Spike bench")));
            event.setCalendar(Some(&cal));
            event.setStartDate(Some(&start));
            event.setEndDate(Some(&start.dateByAddingTimeInterval(3600.0)));
        }
        event
    };

    let t = Instant::now();
    for i in 0..seeded {
        let event = new_event(i);
        // SAFETY: batch save (commit: NO) of an event of this store.
        unsafe { store.saveEvent_span_commit_error(&event, EKSpan::ThisEvent, false) }
            .map_err(|e| error_text(&e))?;
        guard.events.push(event);
    }
    // SAFETY: committing this store's pending saves.
    unsafe { store.commit() }.map_err(|e| error_text(&e))?;
    facts.push(text(
        "seed (batched, one commit)",
        format!("{seeded} in {:?}", t.elapsed()),
    ));

    let mut create_us = Vec::with_capacity(TIMED);
    for i in seeded..n {
        let event = new_event(i);
        let t = Instant::now();
        save_event(store, &event)?;
        create_us.push(micros(t));
        guard.events.push(event);
    }
    facts.push(text("create (save+commit each)", pcts(&create_us)));

    let mut list_us = Vec::new();
    let mut listed = 0;
    let cals = NSArray::from_retained_slice(std::slice::from_ref(&cal));
    for _ in 0..10 {
        let t = Instant::now();
        // SAFETY: predicate and query on this store, spike calendar only.
        let events = unsafe {
            let predicate = store.predicateForEventsWithStartDate_endDate_calendars(
                &now_plus(0.0),
                &now_plus(366.0 * 86_400.0),
                Some(&cals),
            );
            store.eventsMatchingPredicate(&predicate)
        };
        list_us.push(micros(t));
        listed = events.count();
    }
    facts.push(text(
        "list (1-year predicate, 10 runs)",
        format!("{listed} events; {}", pcts(&list_us)),
    ));

    let ids: Vec<String> = guard
        .events
        .iter()
        .step_by(10)
        .map(|e| item_ids(e).0)
        .collect();
    let mut fetch_us = Vec::with_capacity(ids.len());
    for item_id in &ids {
        let ns = NSString::from_str(item_id);
        let t = Instant::now();
        // SAFETY: lookup by identifier on this store.
        let found = unsafe { store.calendarItemWithIdentifier(&ns) };
        fetch_us.push(micros(t));
        if found.is_none() {
            return Err("seeded event not found by id".into());
        }
    }
    facts.push(text(
        &format!("fetch by id ({} runs)", ids.len()),
        pcts(&fetch_us),
    ));

    let t = Instant::now();
    let count = guard.events.len();
    let (failed, commit_error) = guard.delete_all();
    facts.push(text(
        "delete (batched, one commit)",
        format!("{count} in {:?}", t.elapsed()),
    ));
    if failed > 0 || commit_error.is_some() {
        return Err(format!(
            "delete: {failed} removal(s) failed, commit {}; run `cleanup`",
            commit_error.as_deref().unwrap_or("ok")
        ));
    }
    Ok(())
}

fn micros(t: Instant) -> u64 {
    u64::try_from(t.elapsed().as_micros()).unwrap_or(u64::MAX)
}

fn pcts(samples: &[u64]) -> String {
    use crate::heartbeat::percentile_us;
    format!(
        "p50 {} µs, p95 {} µs, max {} µs",
        percentile_us(samples, 50),
        percentile_us(samples, 95),
        samples.iter().copied().max().unwrap_or(0)
    )
}
