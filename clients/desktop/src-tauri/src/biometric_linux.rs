//! Fingerprint through fprintd on the system bus. Offered only when fprintd and logind both
//! answer; see docs/desktop-biometric-unlock.md.

use super::{install_vek, session_vek, BioError, BioResult, Status};
use async_io::Timer;
use futures_util::{
    future::{select, Either},
    StreamExt,
};
use sha2::{Digest, Sha256};
use std::{
    pin::pin,
    sync::{Mutex, MutexGuard, OnceLock},
    time::{Duration, Instant},
};
use zbus::{
    blocking::Connection, names::OwnedUniqueName, zvariant::OwnedObjectPath, MatchRule,
    MessageStream,
};
use zeroize::{Zeroize, Zeroizing};

const FPRINT: &str = "net.reactivated.Fprint";
const DEVICE: &str = "net.reactivated.Fprint.Device";
/// A scan nobody answers gives the reader back after this.
const SCAN_TIMEOUT: Duration = Duration::from_secs(30);
const FOCUS_POLL: Duration = Duration::from_millis(250);
const NO_ENROLLED_PRINTS: &str = "net.reactivated.Fprint.Error.NoEnrolledPrints";

fn system_bus() -> Option<&'static Connection> {
    static BUS: OnceLock<Option<Connection>> = OnceLock::new();
    BUS.get_or_init(|| Connection::system().ok()).as_ref()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Reader {
    Missing,
    NoPrints,
    Enrolled,
}

/// fprintd answers "no prints" with an error rather than an empty list.
fn reader_from(fingers: Result<Vec<String>, Option<&str>>) -> Reader {
    match fingers {
        Ok(f) if f.is_empty() => Reader::NoPrints,
        Ok(_) => Reader::Enrolled,
        Err(Some(NO_ENROLLED_PRINTS)) => Reader::NoPrints,
        Err(_) => Reader::Missing,
    }
}

fn default_device(bus: &Connection) -> Option<OwnedObjectPath> {
    bus.call_method(
        Some(FPRINT),
        "/net/reactivated/Fprint/Manager",
        Some("net.reactivated.Fprint.Manager"),
        "GetDefaultDevice",
        &(),
    )
    .ok()?
    .body()
    .deserialize()
    .ok()
}

fn reader() -> Reader {
    let Some(bus) = system_bus() else {
        return Reader::Missing;
    };
    let Some(device) = default_device(bus) else {
        return Reader::Missing;
    };
    // An empty user name is the caller's own.
    let reply = bus.call_method(
        Some(FPRINT),
        device.as_ref(),
        Some(DEVICE),
        "ListEnrolledFingers",
        &("",),
    );
    match reply {
        Ok(msg) => reader_from(msg.body().deserialize::<Vec<String>>().map_err(|_| None)),
        Err(zbus::Error::MethodError(name, _, _)) => reader_from(Err(Some(name.as_str()))),
        Err(_) => reader_from(Err(None)),
    }
}

fn status_from(reader: Reader, logind: bool) -> Status {
    let offered = logind && reader != Reader::Missing;
    Status {
        available: offered && reader == Reader::Enrolled,
        biometry_type: if offered { "fingerprint" } else { "" },
        biometry_enrolled: offered && reader == Reader::Enrolled,
    }
}

pub fn status() -> Status {
    let logind = crate::os_session::session().on_screen.is_some();
    status_from(reader(), logind)
}

/// Failed scans in a row that wipe the cached key.
const SCAN_LIMIT: u8 = 3;
/// How long a cached key outlives the auto-lock that cached it.
const CACHE_CAP_MS: u64 = 8 * 60 * 60 * 1000;
/// Longer than any base64 VEK, so the cache never reallocates out of its locked page.
const KEY_CAP: usize = 64;

/// A key's bytes in memory of their own, kept out of swap and wiped on drop.
struct LockedKey {
    buf: Box<[u8; KEY_CAP]>,
    len: usize,
}

impl LockedKey {
    fn new(key: &str) -> Option<Self> {
        if key.len() > KEY_CAP {
            return None;
        }
        let mut buf = Box::new([0u8; KEY_CAP]);
        // Unprivileged RLIMIT_MEMLOCK can refuse; the key is then cached without it.
        if unsafe { libc::mlock(buf.as_ptr().cast(), KEY_CAP) } != 0 {
            log::warn!("biometric: mlock refused, cached key may reach swap");
        }
        buf[..key.len()].copy_from_slice(key.as_bytes());
        Some(Self {
            buf,
            len: key.len(),
        })
    }

    fn reveal(&self) -> Zeroizing<String> {
        Zeroizing::new(String::from_utf8_lossy(&self.buf[..self.len]).into_owned())
    }
}

impl Drop for LockedKey {
    fn drop(&mut self) {
        self.buf.zeroize();
        unsafe { libc::munlock(self.buf.as_ptr().cast(), KEY_CAP) };
    }
}

struct Armed {
    vault_id: String,
    digest: [u8; 32],
}

struct Cached {
    vault_id: String,
    key: LockedKey,
    at_ms: u64,
    failed: u8,
}

/// Arming lives only in memory: after a start the master password opens the vault, and the core
/// arms again.
#[derive(Default)]
struct Cache {
    armed: Option<Armed>,
    cached: Option<Cached>,
}

fn nothing_cached() -> BioError {
    BioError::new("invalidated", "Unlock with your master password")
}

fn digest(key: &str) -> [u8; 32] {
    Sha256::digest(key.as_bytes()).into()
}

impl Cache {
    fn arm(&mut self, vault_id: &str, session_key: &str) {
        self.cached = None;
        self.armed = Some(Armed {
            vault_id: vault_id.into(),
            digest: digest(session_key),
        });
    }

    fn disarm(&mut self, vault_id: &str) {
        if self.armed.as_ref().is_some_and(|a| a.vault_id == vault_id) {
            self.armed = None;
        }
        if self.cached.as_ref().is_some_and(|c| c.vault_id == vault_id) {
            self.cached = None;
        }
    }

    /// The idle auto-lock is about to drop `session_key`. Kept only when it is the key the armed
    /// vault was open with, so another vault's key never lands under this vault's id.
    fn keep(&mut self, session_key: &str, now_ms: u64) {
        self.cached = self
            .armed
            .as_ref()
            .filter(|a| a.digest == digest(session_key))
            .and_then(|a| {
                Some(Cached {
                    vault_id: a.vault_id.clone(),
                    key: LockedKey::new(session_key)?,
                    at_ms: now_ms,
                    failed: 0,
                })
            });
    }

    fn forget(&mut self) {
        self.cached = None;
    }

    fn expire(&mut self, now_ms: u64) {
        if self
            .cached
            .as_ref()
            .is_some_and(|c| now_ms.saturating_sub(c.at_ms) >= CACHE_CAP_MS || now_ms < c.at_ms)
        {
            self.cached = None;
        }
    }

    fn holds(&mut self, vault_id: &str, now_ms: u64) -> bool {
        self.expire(now_ms);
        self.cached.as_ref().is_some_and(|c| c.vault_id == vault_id)
    }

    /// A scan's verdict for `vault_id`: the key, taken out of the cache, on a match.
    fn settle(
        &mut self,
        vault_id: &str,
        matched: bool,
        now_ms: u64,
    ) -> BioResult<Zeroizing<String>> {
        if !self.holds(vault_id, now_ms) {
            return Err(nothing_cached());
        }
        if matched {
            let c = self.cached.take().expect("held");
            return Ok(c.key.reveal());
        }
        let c = self.cached.as_mut().expect("held");
        c.failed += 1;
        if c.failed >= SCAN_LIMIT {
            self.cached = None;
            return Err(BioError::new("lockout", "Too many failed scans"));
        }
        Err(BioError::new("failed", "Fingerprint not recognised"))
    }
}

fn cache() -> MutexGuard<'static, Cache> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    CACHE
        .get_or_init(Mutex::default)
        .lock()
        .unwrap_or_else(|e| e.into_inner())
}

pub fn keep_for_idle() {
    if let Ok(key) = session_vek() {
        cache().keep(&key, crate::autolock::now_ms());
    }
}

pub fn forget() {
    cache().forget();
}

pub fn expire() {
    cache().expire(crate::autolock::now_ms());
}

pub fn has(vault_id: &str) -> bool {
    cache().holds(vault_id, crate::autolock::now_ms())
}

pub fn arm(vault_id: &str, _allow_passcode: bool) -> BioResult<()> {
    let key = session_vek()?;
    cache().arm(vault_id, &key);
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum Scan {
    Match,
    NoMatch,
    Again,
    Broken,
}

/// fprintd's `VerifyStatus`: a retry result (finger too short, off centre) comes with `done`
/// false and the scan goes on.
fn scan_from(result: &str, done: bool) -> Scan {
    match result {
        "verify-match" => Scan::Match,
        "verify-no-match" => Scan::NoMatch,
        _ if !done => Scan::Again,
        _ => Scan::Broken,
    }
}

fn failed(e: zbus::Error) -> BioError {
    BioError::new("failed", e.to_string())
}

fn claim_failed(e: zbus::Error) -> BioError {
    match &e {
        zbus::Error::MethodError(name, _, _)
            if name.as_str() == "net.reactivated.Fprint.Error.AlreadyInUse" =>
        {
            BioError::new("interrupted", "The fingerprint reader is busy")
        }
        _ => failed(e),
    }
}

async fn device_call<B>(
    bus: &zbus::Connection,
    device: &OwnedObjectPath,
    method: &str,
    body: &B,
) -> zbus::Result<()>
where
    B: serde::Serialize + zbus::zvariant::DynamicType,
{
    bus.call_method(Some(FPRINT), device.as_ref(), Some(DEVICE), method, body)
        .await
        .map(drop)
}

async fn scan(
    bus: &zbus::Connection,
    device: &OwnedObjectPath,
    focused: &dyn Fn() -> bool,
) -> BioResult<bool> {
    let owner: OwnedUniqueName = bus
        .call_method(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            Some("org.freedesktop.DBus"),
            "GetNameOwner",
            &(FPRINT,),
        )
        .await
        .map_err(failed)?
        .body()
        .deserialize()
        .map_err(failed)?;
    // Any peer on the system bus can signal us; only fprintd's word about our device counts.
    let rule = MatchRule::builder()
        .msg_type(zbus::message::Type::Signal)
        .sender(owner.as_ref())
        .and_then(|r| r.path(device.as_ref()))
        .and_then(|r| r.interface(DEVICE))
        .and_then(|r| r.member("VerifyStatus"))
        .map_err(failed)?
        .build();
    let statuses = MessageStream::for_match_rule(rule, bus, Some(8))
        .await
        .map_err(failed)?;
    let mut statuses = pin!(statuses);
    device_call(bus, device, "VerifyStart", &("any",))
        .await
        .map_err(failed)?;
    let deadline = Instant::now() + SCAN_TIMEOUT;
    loop {
        if !focused() || Instant::now() >= deadline {
            return Err(BioError::new("cancelled", "Fingerprint scan stopped"));
        }
        let msg = match select(statuses.next(), Timer::after(FOCUS_POLL)).await {
            Either::Right(_) => continue,
            Either::Left((Some(Ok(msg)), _)) => msg,
            Either::Left(_) => return Err(BioError::new("failed", "Lost the fingerprint reader")),
        };
        let Ok((result, done)) = msg.body().deserialize::<(String, bool)>() else {
            continue;
        };
        match scan_from(&result, done) {
            Scan::Match => return Ok(true),
            Scan::NoMatch => return Ok(false),
            Scan::Again => continue,
            Scan::Broken => return Err(BioError::new("failed", result)),
        }
    }
}

/// One scan of any enrolled finger, run only while `focused` holds so the reader stays free for
/// the lock screen and sudo.
fn verify(focused: &dyn Fn() -> bool) -> BioResult<bool> {
    if !focused() {
        return Err(BioError::new(
            "interrupted",
            "Bramble's window isn't focused",
        ));
    }
    let bus = system_bus().ok_or_else(BioError::unavailable)?;
    let device = default_device(bus).ok_or_else(BioError::unavailable)?;
    let bus = bus.inner();
    async_io::block_on(async {
        device_call(bus, &device, "Claim", &("",))
            .await
            .map_err(claim_failed)?;
        let verdict = scan(bus, &device, focused).await;
        // Fails harmlessly when no scan is running.
        let _ = device_call(bus, &device, "VerifyStop", &()).await;
        let _ = device_call(bus, &device, "Release", &()).await;
        verdict
    })
}

pub fn unlock(vault_id: &str, focused: impl Fn() -> bool) -> BioResult<()> {
    if !has(vault_id) {
        return Err(nothing_cached());
    }
    let matched = verify(&focused)?;
    let key = cache().settle(vault_id, matched, crate::autolock::now_ms())?;
    install_vek(key)
}

pub fn delete(vault_id: &str) -> BioResult<()> {
    cache().disarm(vault_id);
    Ok(())
}

const LOGIN1: &str = "org.freedesktop.login1";
const LOGIN1_PATH: &str = "/org/freedesktop/login1";
const LOGIN1_MANAGER: &str = "org.freedesktop.login1.Manager";

/// A delay lock on sleep: logind waits for its fd to close, up to `InhibitDelayMaxSec`.
fn inhibit_sleep(bus: &Connection) -> Option<zbus::zvariant::OwnedFd> {
    bus.call_method(
        Some(LOGIN1),
        LOGIN1_PATH,
        Some(LOGIN1_MANAGER),
        "Inhibit",
        &(
            "sleep",
            "Bramble",
            "Wipes the fingerprint key before sleep",
            "delay",
        ),
    )
    .ok()?
    .body()
    .deserialize()
    .ok()
}

/// `PrepareForSleep(going)`: wipe, then let the system go; after the wake, hold it again.
fn on_prepare_for_sleep<F>(
    going: bool,
    held: &mut Option<F>,
    take: impl FnOnce() -> Option<F>,
    wipe: impl FnOnce(),
) {
    if going {
        wipe();
        *held = None;
    } else if held.is_none() {
        *held = take();
    }
}

fn sleep_watch(bus: &Connection) -> zbus::Result<()> {
    let owner: OwnedUniqueName = bus
        .call_method(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            Some("org.freedesktop.DBus"),
            "GetNameOwner",
            &(LOGIN1,),
        )?
        .body()
        .deserialize()?;
    let rule = MatchRule::builder()
        .msg_type(zbus::message::Type::Signal)
        .sender(owner.as_ref())?
        .path(LOGIN1_PATH)?
        .interface(LOGIN1_MANAGER)?
        .member("PrepareForSleep")?
        .build();
    let signals = zbus::blocking::MessageIterator::for_match_rule(rule, bus, Some(8))?;
    let mut held = inhibit_sleep(bus);
    if held.is_none() {
        log::warn!("biometric: logind refused a sleep delay lock");
    }
    for msg in signals {
        let Ok(going) = msg?.body().deserialize::<bool>() else {
            continue;
        };
        on_prepare_for_sleep(going, &mut held, || inhibit_sleep(bus), forget);
    }
    Ok(())
}

/// Holds the sleep delay lock for the app's lifetime, on machines with a reader only.
pub fn watch_sleep() {
    std::thread::spawn(|| {
        if reader() == Reader::Missing {
            return;
        }
        let Some(bus) = system_bus() else {
            return;
        };
        if let Err(e) = sleep_watch(bus) {
            log::warn!("biometric: sleep watch stopped: {e}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_prints_comes_as_an_error_or_an_empty_list() {
        assert_eq!(reader_from(Err(Some(NO_ENROLLED_PRINTS))), Reader::NoPrints);
        assert_eq!(reader_from(Ok(vec![])), Reader::NoPrints);
        assert_eq!(
            reader_from(Ok(vec!["right-index-finger".into()])),
            Reader::Enrolled
        );
    }

    #[test]
    fn any_other_failure_is_no_reader() {
        for name in [
            Some("net.reactivated.Fprint.Error.PermissionDenied"),
            Some("net.reactivated.Fprint.Error.NoSuchDevice"),
            Some("org.freedesktop.DBus.Error.ServiceUnknown"),
            None,
        ] {
            assert_eq!(reader_from(Err(name)), Reader::Missing, "{name:?}");
        }
    }

    #[test]
    fn offered_only_with_a_reader_and_logind() {
        let s = status_from(Reader::Enrolled, true);
        assert!(s.available && s.biometry_enrolled);
        assert_eq!(s.biometry_type, "fingerprint");

        let s = status_from(Reader::NoPrints, true);
        assert!(!s.available && !s.biometry_enrolled);
        assert_eq!(s.biometry_type, "fingerprint");

        for (reader, logind) in [
            (Reader::Enrolled, false),
            (Reader::NoPrints, false),
            (Reader::Missing, true),
        ] {
            let s = status_from(reader, logind);
            assert!(!s.available && !s.biometry_enrolled);
            assert_eq!(s.biometry_type, "", "{reader:?} {logind}");
        }
    }

    const V: &str = "0f8c2a6e-5b1d-4c7e-9a3f-2d6b8e1c4a90";
    const KEY: &str = "MzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzMzM=";

    fn armed_and_idle() -> Cache {
        let mut c = Cache::default();
        c.arm(V, KEY);
        c.keep(KEY, 1_000);
        c
    }

    #[test]
    fn an_idle_lock_keeps_the_armed_vaults_key_until_a_match() {
        let mut c = armed_and_idle();
        assert!(c.holds(V, 2_000));
        assert_eq!(c.settle(V, true, 2_000).unwrap().as_str(), KEY);
        assert!(!c.holds(V, 2_000));
        assert_eq!(c.settle(V, true, 2_000).unwrap_err().code, "invalidated");
    }

    #[test]
    fn nothing_is_kept_unarmed_or_for_another_vaults_key() {
        let mut c = Cache::default();
        c.keep(KEY, 1_000);
        assert!(!c.holds(V, 1_000));
        c.arm(V, KEY);
        c.keep("b3RoZXIgdmF1bHQncyBrZXk=", 1_000);
        assert!(!c.holds(V, 1_000));
        assert!(!armed_and_idle().holds("another-vault", 1_000));
    }

    #[test]
    fn any_other_lock_or_disarm_wipes_it() {
        let mut c = armed_and_idle();
        c.forget();
        assert!(!c.holds(V, 1_000));
        // Armed still: the next idle lock caches again.
        c.keep(KEY, 1_000);
        assert!(c.holds(V, 1_000));
        c.disarm(V);
        c.keep(KEY, 1_000);
        assert!(!c.holds(V, 1_000));
    }

    #[test]
    fn three_failed_scans_wipe_it() {
        let mut c = armed_and_idle();
        assert_eq!(c.settle(V, false, 1_000).unwrap_err().code, "failed");
        assert_eq!(c.settle(V, false, 1_000).unwrap_err().code, "failed");
        assert_eq!(c.settle(V, false, 1_000).unwrap_err().code, "lockout");
        assert!(!c.holds(V, 1_000));
    }

    #[test]
    fn the_time_cap_or_a_clock_set_back_wipes_it() {
        let mut c = armed_and_idle();
        assert!(c.holds(V, 1_000 + CACHE_CAP_MS - 1));
        assert!(!c.holds(V, 1_000 + CACHE_CAP_MS));
        let mut c = armed_and_idle();
        assert!(!c.holds(V, 999));
    }

    #[test]
    fn rearming_drops_a_key_cached_before() {
        let mut c = armed_and_idle();
        c.arm(V, KEY);
        assert!(!c.holds(V, 1_000));
    }

    #[test]
    fn the_locked_buffer_hands_back_what_it_took() {
        assert_eq!(LockedKey::new(KEY).unwrap().reveal().as_str(), KEY);
        assert!(LockedKey::new(&"x".repeat(KEY_CAP + 1)).is_none());
    }

    #[test]
    fn only_match_and_no_match_end_a_scan_with_a_verdict() {
        assert_eq!(scan_from("verify-match", true), Scan::Match);
        assert_eq!(scan_from("verify-no-match", true), Scan::NoMatch);
        assert_eq!(scan_from("verify-swipe-too-short", false), Scan::Again);
        assert_eq!(scan_from("verify-finger-not-centered", false), Scan::Again);
        assert_eq!(scan_from("verify-disconnected", true), Scan::Broken);
        assert_eq!(scan_from("verify-unknown-error", true), Scan::Broken);
    }

    #[test]
    fn unlock_with_nothing_cached_never_touches_the_reader() {
        let err = unlock("never-armed", || panic!("scanned")).unwrap_err();
        assert_eq!(err.code, "invalidated");
    }

    #[test]
    fn no_scan_without_focus() {
        assert_eq!(verify(&|| false).unwrap_err().code, "interrupted");
    }

    #[test]
    fn sleep_wipes_before_it_lets_go_and_the_wake_takes_the_lock_again() {
        use std::{cell::RefCell, rc::Rc};
        struct Lock(Rc<RefCell<Vec<&'static str>>>);
        impl Drop for Lock {
            fn drop(&mut self) {
                self.0.borrow_mut().push("release");
            }
        }
        let log = Rc::new(RefCell::new(Vec::new()));
        let mut held = Some(Lock(log.clone()));
        on_prepare_for_sleep(
            true,
            &mut held,
            || unreachable!(),
            || log.borrow_mut().push("wipe"),
        );
        assert!(held.is_none());
        assert_eq!(*log.borrow(), ["wipe", "release"]);
        on_prepare_for_sleep(
            false,
            &mut held,
            || Some(Lock(log.clone())),
            || unreachable!(),
        );
        assert!(held.is_some());
        on_prepare_for_sleep(false, &mut held, || unreachable!(), || unreachable!());
        assert!(held.is_some());
        assert_eq!(log.borrow().len(), 2);
    }

    // Takes a real delay lock: `-- --ignored --nocapture takes_a_sleep_delay_lock` at a desk.
    #[test]
    #[ignore]
    fn takes_a_sleep_delay_lock() {
        let bus = system_bus().expect("system bus");
        let fd = inhibit_sleep(bus);
        println!("fd {fd:?}");
        let listed = std::process::Command::new("systemd-inhibit")
            .args(["--list", "--no-pager"])
            .output()
            .unwrap();
        let listed = String::from_utf8_lossy(&listed.stdout);
        println!("{listed}");
        assert!(fd.is_some());
        assert!(listed.contains("Wipes the fingerprint key before sleep"));
    }

    // Reads this machine's fprintd and logind: run by hand (`-- --ignored`) at a desk.
    #[test]
    #[ignore]
    fn reads_this_reader() {
        let r = reader();
        let s = status();
        println!("reader {r:?} status {s:?}");
        assert_ne!(r, Reader::Missing);
        assert_eq!(s.biometry_type, "fingerprint");
    }

    // Touch the reader within 30 s: `-- --ignored --nocapture scans_this_reader`.
    #[test]
    #[ignore]
    fn scans_this_reader() {
        println!("touch the reader");
        println!("verdict {:?}", verify(&|| true));
    }
}
