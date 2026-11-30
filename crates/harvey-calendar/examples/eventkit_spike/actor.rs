//! The `harvey-eventkit` actor thread.
//!
//! Design proven by the spike (#25):
//!
//! - One OS thread creates and exclusively owns the `EKEventStore`
//!   (`Retained<EKEventStore>` is neither `Send` nor `Sync`; it never leaves
//!   this thread). Every EventKit object it hands out also stays here: jobs
//!   return plain Rust values (strings, numbers) only.
//! - Commands are boxed closures sent over `std::sync::mpsc`. Each command
//!   carries a `tokio::sync::oneshot::Sender` for its reply, so the Tokio
//!   caller only ever `.await`s and never blocks.
//! - Async EventKit APIs (`requestFullAccessTo…WithCompletion:`,
//!   `fetchRemindersMatchingPredicate:completion:`) get the oneshot sender
//!   moved into a `block2::RcBlock`; whatever thread EventKit calls the block
//!   on resolves the reply directly (`call_async`).
//!
//! Run loop (the question the spike must answer), selected by `--runloop`:
//!
//! - `none`: the thread blocks on `Receiver::recv`. No run loop ever runs on
//!   it. Completion handlers still fire because EventKit calls them on its own
//!   private dispatch queues, not on the caller's run loop (logged per call:
//!   thread, `isMainThread`, dispatch queue label).
//! - `pump`: the thread runs `CFRunLoopRunInMode(kCFRunLoopDefaultMode, 1 s,
//!   returnAfterSourceHandled: true)` and drains the channel between runs.
//!   A custom version-0 `CFRunLoopSource` (no-op `perform`) is attached;
//!   senders call `CFRunLoopSourceSignal` + `CFRunLoopWakeUp` after each send,
//!   which makes the run return `HandledSource` at once. Measured on the dev
//!   Mac: `CFRunLoopWakeUp` alone does **not** end `CFRunLoopRunInMode` (the
//!   run loop wakes, finds nothing to handle and sleeps again until the
//!   timeout), so every command then waited ~1 s; the signalled source is
//!   required. This is Apple's documented custom-input-source pattern.
//!
//! `EKEventStoreChangedNotification` is observed with
//! `addObserverForName:object:queue:usingBlock:` and `queue = nil`, which
//! delivers on the posting thread, so neither mode needs the main run loop.
//! The `watch` command records the delivering thread in both modes; see the
//! findings in `README.md` and ADR-002.

use std::cell::RefCell;
use std::sync::{Arc, mpsc};
use std::thread::JoinHandle;
use std::time::Duration;

use objc2::AnyThread;
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_core_foundation::{
    CFRetained, CFRunLoop, CFRunLoopSource, CFRunLoopSourceContext, kCFRunLoopDefaultMode,
};
use objc2_event_kit::EKEventStore;
use objc2_foundation::NSObjectProtocol;
use tokio::sync::oneshot;

use crate::cli::RunLoopMode;

pub const THREAD_NAME: &str = "harvey-eventkit";

/// State owned by the actor thread. Only ever borrowed on that thread.
#[derive(Debug)]
pub struct Ctx {
    pub store: Retained<EKEventStore>,
    /// `EKEventStoreChangedNotification` observer tokens, removed on exit.
    pub observers: RefCell<Vec<Retained<ProtocolObject<dyn NSObjectProtocol>>>>,
}

type Job = Box<dyn FnOnce(&Ctx) + Send>;

/// The actor's run loop and its command source, used from other threads
/// only to signal "a command is waiting".
#[derive(Debug)]
struct Waker {
    run_loop: CFRetained<CFRunLoop>,
    source: CFRetained<CFRunLoopSource>,
}

impl Waker {
    fn wake(&self) {
        self.source.signal();
        self.run_loop.wake_up();
    }
}

// SAFETY: `CFRunLoopSourceSignal` and `CFRunLoopWakeUp` are documented as
// callable from any thread (Threading Programming Guide › Run Loops ›
// "Configuring a custom input source"; CFRunLoop is thread-safe), and
// `Waker` exposes nothing else. CFRetained's retain/release are atomic.
unsafe impl Send for Waker {}
// SAFETY: see `Send` above; `wake` takes `&self` and is thread-safe.
unsafe impl Sync for Waker {}

/// `perform` callback of the command source: nothing to do here, handling
/// the source is what makes `CFRunLoopRunInMode` return so the loop drains
/// the channel.
unsafe extern "C-unwind" fn perform_noop(_info: *mut std::ffi::c_void) {}

/// Cloneable, `Send` handle to the actor. Dropping every handle stops it.
#[derive(Debug, Clone)]
pub struct Handle {
    tx: mpsc::Sender<Job>,
    waker: Option<Arc<Waker>>,
}

#[derive(Debug)]
pub struct Actor {
    handle: Handle,
    thread: JoinHandle<()>,
}

impl Actor {
    pub fn spawn(mode: RunLoopMode) -> Self {
        let (tx, rx) = mpsc::channel::<Job>();
        let (ready_tx, ready_rx) = mpsc::channel::<Option<Waker>>();
        let thread = std::thread::Builder::new()
            .name(THREAD_NAME.into())
            .spawn(move || actor_main(mode, &rx, &ready_tx))
            .expect("spawn harvey-eventkit thread");
        let waker = ready_rx
            .recv()
            .expect("actor thread failed to start")
            .map(Arc::new);
        Self {
            handle: Handle { tx, waker },
            thread,
        }
    }

    pub fn handle(&self) -> Handle {
        self.handle.clone()
    }

    /// Drops the handle and joins the thread (blocking; call at exit only).
    pub fn join(self) {
        let Self { handle, thread } = self;
        let waker = handle.waker.clone();
        drop(handle);
        if let Some(waker) = waker {
            waker.wake();
        }
        let _ = thread.join();
    }
}

impl Handle {
    fn send(&self, job: Job) {
        self.tx.send(job).expect("harvey-eventkit thread is gone");
        if let Some(waker) = &self.waker {
            waker.wake();
        }
    }

    /// Runs `f` on the actor thread; the reply comes back over a oneshot.
    pub async fn call<T, F>(&self, f: F) -> T
    where
        T: Send + 'static,
        F: FnOnce(&Ctx) -> T + Send + 'static,
    {
        self.call_async(move |ctx, reply| {
            let _ = reply.send(f(ctx));
        })
        .await
        .expect("synchronous job always replies unless it panicked on the actor thread")
    }

    /// Runs `f` on the actor thread and hands it the oneshot sender, so an
    /// EventKit completion block can resolve the reply later, from any thread.
    /// `Err` when the sender was dropped without a reply (EventKit released
    /// the block without calling it).
    pub async fn call_async<T, F>(&self, f: F) -> Result<T, String>
    where
        T: Send + 'static,
        F: FnOnce(&Ctx, oneshot::Sender<T>) + Send + 'static,
    {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.send(Box::new(move |ctx| f(ctx, reply_tx)));
        reply_rx
            .await
            .map_err(|_| "reply dropped: completion handler never called".to_owned())
    }
}

fn actor_main(mode: RunLoopMode, rx: &mpsc::Receiver<Job>, ready: &mpsc::Sender<Option<Waker>>) {
    let ctx = Ctx {
        // SAFETY: `init` on a fresh allocation is the documented initialiser.
        // The store is created here and never moved off this thread.
        store: unsafe { EKEventStore::init(EKEventStore::alloc()) },
        observers: RefCell::new(Vec::new()),
    };
    match mode {
        RunLoopMode::None => {
            let _ = ready.send(None);
            while let Ok(job) = rx.recv() {
                job(&ctx);
            }
        }
        RunLoopMode::Pump => {
            let run_loop = CFRunLoop::current().expect("current CFRunLoop");
            // SAFETY: reading an immutable CoreFoundation constant.
            let default_mode = unsafe { kCFRunLoopDefaultMode };
            let mut context = CFRunLoopSourceContext {
                version: 0,
                info: std::ptr::null_mut(),
                retain: None,
                release: None,
                copyDescription: None,
                equal: None,
                hash: None,
                schedule: None,
                cancel: None,
                perform: Some(perform_noop),
            };
            // SAFETY: a version-0 context with null `info` and a no-op
            // `perform`; CFRunLoopSourceCreate copies the context struct.
            let source = unsafe { CFRunLoopSource::new(None, 0, &raw mut context) }
                .expect("CFRunLoopSourceCreate");
            // A run loop with no source returns `Finished` immediately; this
            // source also keeps it waiting until signalled or timed out.
            run_loop.add_source(Some(&source), default_mode);
            let _ = ready.send(Some(Waker { run_loop, source }));
            'pump: loop {
                loop {
                    match rx.try_recv() {
                        Ok(job) => job(&ctx),
                        Err(mpsc::TryRecvError::Empty) => break,
                        Err(mpsc::TryRecvError::Disconnected) => break 'pump,
                    }
                }
                CFRunLoop::run_in_mode(default_mode, Duration::from_secs(1).as_secs_f64(), true);
            }
        }
    }
    crate::ek::remove_observers(&ctx);
}
