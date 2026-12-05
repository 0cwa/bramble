//! Security-key unlock for the desktop app, whose webview has no usable WebAuthn. macOS and Linux
//! talk to a USB key directly through authenticator-rs (Firefox's own CTAP stack; hid.rs); Windows
//! goes through its WebAuthn API. Core's WebAuthn backend (src/adapters/security-key.ts) calls these
//! commands, and Bramble's own prompt follows the `security-key-status` events, PIN entry included.
//! See docs/security-keys-desktop-firefox.md.

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use serde::{Deserialize, Serialize};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};
use zeroize::Zeroize;

#[cfg(any(target_os = "macos", target_os = "linux"))]
mod hid;

const STATUS_EVENT: &str = "security-key-status";

/// How long a ceremony waits for the key: about what the browsers give a WebAuthn prompt.
#[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
const TIMEOUT_MS: u64 = 120_000;

/// What the prompt shows. Serialized as `{ state, attemptsLeft? }`, the shape the UI reads.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "kebab-case")]
pub enum Status {
    /// No key has answered yet.
    Insert,
    Touch,
    /// Several keys are plugged in: touch the one to use.
    Choose,
    Pin {
        #[serde(rename = "attemptsLeft", skip_serializing_if = "Option::is_none")]
        attempts_left: Option<u8>,
    },
    PinWrong {
        #[serde(rename = "attemptsLeft", skip_serializing_if = "Option::is_none")]
        attempts_left: Option<u8>,
    },
    /// Too many wrong PINs: only a reset of the key brings it back.
    PinBlocked,
    /// Three wrong PINs in a row: unplug the key and plug it back in.
    PinAuthBlocked,
    /// The key has no PIN yet, and a new key must use one.
    PinCreate,
    /// A key is there but this user may not open it (Linux without the FIDO udev rules).
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    NoAccess,
    Done,
}

pub type Emit = Arc<dyn Fn(Status) + Send + Sync>;

/// A command's rejection. `code` "NotAllowedError" is WebAuthn's cancel-or-timeout, which core's
/// copy already explains; the rest carry their own message.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct KeyError {
    pub code: &'static str,
    pub message: String,
}

impl KeyError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

fn not_allowed() -> KeyError {
    KeyError::new(
        "NotAllowedError",
        "The security key prompt was cancelled or timed out.",
    )
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AllowIn {
    credential_id_b64: String,
    salt_b64: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CreateOut {
    pub raw_id_b64: String,
    pub prf_enabled: Option<bool>,
    pub prf_first_b64: Option<String>,
    pub uv: bool,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GetOut {
    pub raw_id_b64: String,
    pub prf_first_b64: Option<String>,
    pub uv: bool,
}

#[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
pub struct CreateReq {
    pub rp_id: String,
    pub user_name: String,
    pub user_id: Vec<u8>,
    pub salt: Vec<u8>,
}

#[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
pub struct GetReq {
    pub rp_id: String,
    /// (credential id, that slot's own salt)
    pub allow: Vec<(Vec<u8>, Vec<u8>)>,
    pub salt: Vec<u8>,
    pub user_verification: String,
}

/// The ceremony in flight, if any. One at a time: a second would fight the first for the key.
#[derive(Default)]
pub struct SecurityKeys {
    active: Mutex<Option<Active>>,
}

struct Active {
    cancel: Arc<dyn Fn() + Send + Sync>,
    /// Hands the PIN to the key that asked for it. Dropping it unanswered ends that wait.
    pin: Option<Box<dyn FnOnce(String) + Send>>,
    new_pin: Option<Sender<String>>,
}

/// Ends the ceremony's turn when dropped, however it ended.
pub struct Guard<'a> {
    keys: &'a SecurityKeys,
}

impl Drop for Guard<'_> {
    fn drop(&mut self) {
        *self.keys.active.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }
}

impl SecurityKeys {
    fn lock(&self) -> std::sync::MutexGuard<'_, Option<Active>> {
        self.active.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn begin(&self, cancel: Box<dyn Fn() + Send + Sync>) -> Result<Guard<'_>, KeyError> {
        let mut active = self.lock();
        if active.is_some() {
            return Err(KeyError::new(
                "Busy",
                "Another security key prompt is already open.",
            ));
        }
        *active = Some(Active {
            cancel: Arc::from(cancel),
            pin: None,
            new_pin: None,
        });
        Ok(Guard { keys: self })
    }

    /// The key asked for its PIN; `reply` hands it over.
    pub fn await_pin(&self, reply: Box<dyn FnOnce(String) + Send>) {
        if let Some(active) = self.lock().as_mut() {
            active.pin = Some(reply);
        }
    }

    /// Give the waiting key its PIN. False when nothing is waiting, so a late answer cannot reach
    /// a later prompt.
    pub fn answer_pin(&self, pin: String) -> bool {
        let reply = self.lock().as_mut().and_then(|a| a.pin.take());
        match reply {
            Some(reply) => {
                reply(pin);
                true
            }
            None => false,
        }
    }

    /// Block until the user chooses a PIN for a key that has none, or the ceremony is cancelled.
    #[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
    pub fn wait_new_pin(&self) -> Result<String, KeyError> {
        let (tx, rx) = channel();
        match self.lock().as_mut() {
            Some(active) => active.new_pin = Some(tx),
            None => return Err(not_allowed()),
        }
        rx.recv().map_err(|_| not_allowed())
    }

    pub fn answer_new_pin(&self, pin: String) -> bool {
        let tx = self.lock().as_mut().and_then(|a| a.new_pin.take());
        tx.is_some_and(|tx| tx.send(pin).is_ok())
    }

    /// Stop the ceremony: drop any unanswered PIN request, then tell the key.
    pub fn cancel(&self) {
        let canceller = {
            let mut active = self.lock();
            let Some(active) = active.as_mut() else {
                return;
            };
            active.pin = None;
            active.new_pin = None;
            active.cancel.clone()
        };
        canceller();
    }
}

/// The app's one ceremony slot, shared by every window.
fn keys() -> &'static Arc<SecurityKeys> {
    static KEYS: OnceLock<Arc<SecurityKeys>> = OnceLock::new();
    KEYS.get_or_init(Default::default)
}

fn decode(b64: &str) -> Result<Vec<u8>, KeyError> {
    B64.decode(b64)
        .map_err(|_| KeyError::new("Internal", "Malformed security key request."))
}

fn emitter(app: AppHandle) -> Emit {
    Arc::new(move |status| {
        let _ = app.emit(STATUS_EVENT, status);
    })
}

async fn run_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, KeyError> + Send + 'static,
) -> Result<T, KeyError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| KeyError::new("Internal", e.to_string()))?
}

/// Whether this build can reach a security key at all; false hides the feature.
#[tauri::command]
pub fn security_key_available() -> bool {
    cfg!(any(target_os = "macos", target_os = "linux"))
}

#[tauri::command]
pub async fn security_key_create(
    app: AppHandle,
    rp_id: String,
    user_name: String,
    user_id_b64: String,
    salt_b64: String,
) -> Result<CreateOut, KeyError> {
    let req = CreateReq {
        rp_id,
        user_name,
        user_id: decode(&user_id_b64)?,
        salt: decode(&salt_b64)?,
    };
    let emit = emitter(app);
    run_blocking(move || create_here(emit, req)).await
}

#[tauri::command]
pub async fn security_key_get(
    app: AppHandle,
    rp_id: String,
    allow: Vec<AllowIn>,
    salt_b64: String,
    user_verification: String,
) -> Result<GetOut, KeyError> {
    let allow = allow
        .iter()
        .map(|a| Ok((decode(&a.credential_id_b64)?, decode(&a.salt_b64)?)))
        .collect::<Result<Vec<_>, KeyError>>()?;
    let req = GetReq {
        rp_id,
        allow,
        salt: decode(&salt_b64)?,
        user_verification,
    };
    let emit = emitter(app);
    run_blocking(move || get_here(emit, req)).await
}

#[tauri::command]
pub fn security_key_cancel() {
    keys().cancel();
}

#[tauri::command]
pub fn security_key_pin(pin: String) {
    keys().answer_pin(pin);
}

#[tauri::command]
pub fn security_key_set_pin(pin: String) {
    keys().answer_new_pin(pin);
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn create_here(emit: Emit, req: CreateReq) -> Result<CreateOut, KeyError> {
    hid::create(keys(), hid::HidToken::open()?, emit, req)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn get_here(emit: Emit, req: GetReq) -> Result<GetOut, KeyError> {
    hid::get(keys(), hid::HidToken::open()?, emit, req)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn create_here(_emit: Emit, _req: CreateReq) -> Result<CreateOut, KeyError> {
    Err(unsupported())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn get_here(_emit: Emit, _req: GetReq) -> Result<GetOut, KeyError> {
    Err(unsupported())
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn unsupported() -> KeyError {
    KeyError::new(
        "NotSupported",
        "Security keys are not supported on this system yet.",
    )
}

/// Base64 of a secret, wiping the bytes it came from.
#[cfg_attr(not(any(target_os = "macos", target_os = "linux")), allow(dead_code))]
fn encode_secret(mut secret: Vec<u8>) -> String {
    let encoded = B64.encode(&secret);
    secret.zeroize();
    encoded
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_ceremony_is_busy() {
        let keys = SecurityKeys::default();
        let _first = keys
            .begin(Box::new(|| {}))
            .expect("the first ceremony starts");
        let second = keys.begin(Box::new(|| {}));
        assert_eq!(second.err().map(|e| e.code), Some("Busy"));
    }

    #[test]
    fn a_finished_ceremony_frees_the_key_for_the_next() {
        let keys = SecurityKeys::default();
        drop(keys.begin(Box::new(|| {})).unwrap());
        assert!(keys.begin(Box::new(|| {})).is_ok());
    }

    #[test]
    fn cancel_runs_the_ceremonys_canceller_and_drops_its_pin_reply() {
        let keys = SecurityKeys::default();
        let cancelled = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let flag = cancelled.clone();
        let _guard = keys
            .begin(Box::new(move || {
                flag.store(true, std::sync::atomic::Ordering::SeqCst)
            }))
            .unwrap();
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        keys.await_pin(Box::new(move |pin| {
            let _ = tx.send(pin);
        }));
        keys.cancel();
        assert!(cancelled.load(std::sync::atomic::Ordering::SeqCst));
        // The reply was dropped unanswered, which is what ends the library's wait.
        assert!(rx.recv().is_err());
    }

    #[test]
    fn a_pin_goes_to_the_waiting_ceremony_once() {
        let keys = SecurityKeys::default();
        let _guard = keys.begin(Box::new(|| {})).unwrap();
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        keys.await_pin(Box::new(move |pin| {
            let _ = tx.send(pin);
        }));
        assert!(keys.answer_pin("1234".into()));
        assert_eq!(rx.recv().unwrap(), "1234");
        // Nothing is waiting any more: a second answer goes nowhere rather than to a later prompt.
        assert!(!keys.answer_pin("5678".into()));
    }

    #[test]
    fn statuses_reach_the_ui_in_the_shape_it_reads() {
        let json = |s: Status| serde_json::to_value(s).unwrap();
        assert_eq!(json(Status::Touch), serde_json::json!({ "state": "touch" }));
        assert_eq!(
            json(Status::PinWrong {
                attempts_left: Some(3)
            }),
            serde_json::json!({ "state": "pin-wrong", "attemptsLeft": 3 })
        );
        assert_eq!(
            json(Status::Pin {
                attempts_left: None
            }),
            serde_json::json!({ "state": "pin" })
        );
        assert_eq!(
            json(Status::PinAuthBlocked),
            serde_json::json!({ "state": "pin-auth-blocked" })
        );
        assert_eq!(
            json(Status::NoAccess),
            serde_json::json!({ "state": "no-access" })
        );
    }
}
