//! macOS and Linux: CTAP2 over USB HID through authenticator-rs, the stack Firefox itself runs
//! there. PRF goes in as PRF values, so the library applies WebAuthn's PRF-to-hmac-secret hash, the
//! same bytes a browser gets for the same credential (measured in the 2026-12-05 spike). Each
//! slot's own salt rides `eval_by_credential`, so several keys still cost one prompt.

use super::{
    encode_secret, not_allowed, CreateOut, CreateReq, Emit, GetOut, GetReq, KeyError, SecurityKeys,
    Status, B64, TIMEOUT_MS,
};
use authenticator::authenticatorservice::{AuthenticatorService, RegisterArgs, SignArgs};
use authenticator::crypto::COSEAlgorithm;
use authenticator::ctap2::attestation::AuthenticatorDataFlags;
use authenticator::ctap2::commands::StatusCode;
use authenticator::ctap2::server::{
    AuthenticationExtensionsClientInputs, AuthenticationExtensionsPRFInputs,
    AuthenticationExtensionsPRFValues, PublicKeyCredentialDescriptor,
    PublicKeyCredentialParameters, PublicKeyCredentialUserEntity, RelyingParty,
    ResidentKeyRequirement, Transport, UserVerificationRequirement,
};
use authenticator::errors::{AuthenticatorError, CommandError, HIDError, PinError};
use authenticator::statecallback::StateCallback;
use authenticator::{Pin, RegisterResult, SignResult, StatusPinUv, StatusUpdate};
use base64::Engine as _;
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use zeroize::Zeroize;

/// The key, as a ceremony sees it: blocking calls, so a test can stand in for the hardware.
pub trait Token: Send + Sync {
    fn register(
        &self,
        timeout_ms: u64,
        args: RegisterArgs,
        status: Sender<StatusUpdate>,
    ) -> Result<RegisterResult, AuthenticatorError>;
    fn sign(
        &self,
        timeout_ms: u64,
        args: SignArgs,
        status: Sender<StatusUpdate>,
    ) -> Result<SignResult, AuthenticatorError>;
    fn set_pin(
        &self,
        timeout_ms: u64,
        pin: Pin,
        status: Sender<StatusUpdate>,
    ) -> Result<(), AuthenticatorError>;
    fn cancel(&self);
}

/// Every USB key plugged in. The service lock is held only while a request starts, never while
/// it waits, so a cancel always gets through.
pub struct HidToken(Mutex<AuthenticatorService>);

impl HidToken {
    pub fn open() -> Result<Arc<dyn Token>, KeyError> {
        let mut service =
            AuthenticatorService::new().map_err(|e| KeyError::new("Internal", e.to_string()))?;
        service.add_u2f_usb_hid_platform_transports();
        Ok(Arc::new(HidToken(Mutex::new(service))))
    }

    fn service(&self) -> std::sync::MutexGuard<'_, AuthenticatorService> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// Start a callback-style request and wait for its answer.
fn wait<T: Send + 'static>(
    start: impl FnOnce(StateCallback<authenticator::Result<T>>) -> authenticator::Result<()>,
) -> Result<T, AuthenticatorError> {
    let (tx, rx) = channel();
    start(StateCallback::new(Box::new(move |result| {
        let _ = tx.send(result);
    })))?;
    rx.recv()
        .unwrap_or(Err(AuthenticatorError::CancelledByUser))
}

impl Token for HidToken {
    fn register(
        &self,
        timeout_ms: u64,
        args: RegisterArgs,
        status: Sender<StatusUpdate>,
    ) -> Result<RegisterResult, AuthenticatorError> {
        wait(|done| self.service().register(timeout_ms, args, status, done))
    }

    fn sign(
        &self,
        timeout_ms: u64,
        args: SignArgs,
        status: Sender<StatusUpdate>,
    ) -> Result<SignResult, AuthenticatorError> {
        wait(|done| self.service().sign(timeout_ms, args, status, done))
    }

    fn set_pin(
        &self,
        timeout_ms: u64,
        pin: Pin,
        status: Sender<StatusUpdate>,
    ) -> Result<(), AuthenticatorError> {
        wait(|done| self.service().set_pin(timeout_ms, pin, status, done))
    }

    fn cancel(&self) {
        let _ = self.service().cancel();
    }
}

/// Add a key: a new credential, PIN required. A key with no PIN yet gets one first, chosen in
/// Bramble's prompt, and the create runs again with it.
pub fn create(
    keys: &Arc<SecurityKeys>,
    token: Arc<dyn Token>,
    emit: Emit,
    req: CreateReq,
) -> Result<CreateOut, KeyError> {
    let canceller = token.clone();
    let _turn = keys.begin(Box::new(move || canceller.cancel()))?;
    let finished = Arc::new(AtomicBool::new(false));
    let result = start(&emit).and_then(|()| {
        let mut pin: Option<String> = None;
        let outcome = loop {
            let args = build_register_args(
                &req.rp_id,
                &req.user_name,
                &req.user_id,
                &req.salt,
                pin.as_deref(),
            );
            match token.register(TIMEOUT_MS, args, listen(keys, &emit, &finished)) {
                Err(AuthenticatorError::PinError(PinError::PinNotSet)) if pin.is_none() => {
                    let new_pin = match keys.wait_new_pin() {
                        Ok(new_pin) => new_pin,
                        Err(e) => break Err(e),
                    };
                    let set = token.set_pin(
                        TIMEOUT_MS,
                        Pin::new(&new_pin),
                        listen(keys, &emit, &finished),
                    );
                    pin = Some(new_pin);
                    if let Err(e) = set {
                        break Err(map_error(e));
                    }
                }
                other => break other.map_err(map_error).and_then(created),
            }
        };
        if let Some(pin) = pin.as_mut() {
            pin.zeroize();
        }
        outcome
    });
    finished.store(true, Ordering::SeqCst);
    emit(Status::Done);
    result
}

/// Read a key's secret: one prompt for every allowed key, each with its own salt.
pub fn get(
    keys: &Arc<SecurityKeys>,
    token: Arc<dyn Token>,
    emit: Emit,
    req: GetReq,
) -> Result<GetOut, KeyError> {
    let canceller = token.clone();
    let _turn = keys.begin(Box::new(move || canceller.cancel()))?;
    let finished = Arc::new(AtomicBool::new(false));
    let result = start(&emit).and_then(|()| {
        let args = build_sign_args(&req.rp_id, &req.allow, &req.salt, &req.user_verification)?;
        let answer = token
            .sign(TIMEOUT_MS, args, listen(keys, &emit, &finished))
            .map_err(map_error)?;
        asserted(answer, &req.allow)
    });
    finished.store(true, Ordering::SeqCst);
    emit(Status::Done);
    result
}

/// The prompt's first word, unless this user cannot open the key at all.
fn start(emit: &Emit) -> Result<(), KeyError> {
    #[cfg(target_os = "linux")]
    if fido_hidraw_unreadable(Path::new("/sys/class/hidraw"), Path::new("/dev")) {
        emit(Status::NoAccess);
        return Err(KeyError::new(
            "NoAccess",
            "Bramble can't open your security key. See \"Security keys on Linux\" in Bramble's help.",
        ));
    }
    emit(Status::Insert);
    Ok(())
}

/// Forward the library's progress to the prompt, and keep a PIN request for its answer. Stops
/// once the ceremony has finished, so a late update cannot reopen a closed prompt.
fn listen(
    keys: &Arc<SecurityKeys>,
    emit: &Emit,
    finished: &Arc<AtomicBool>,
) -> Sender<StatusUpdate> {
    let (tx, rx) = channel::<StatusUpdate>();
    let (keys, emit, finished) = (keys.clone(), emit.clone(), finished.clone());
    std::thread::spawn(move || {
        let show = |status| {
            if !finished.load(Ordering::SeqCst) {
                emit(status);
            }
        };
        for update in rx {
            match update {
                StatusUpdate::PresenceRequired => show(Status::Touch),
                StatusUpdate::SelectDeviceNotice => show(Status::Choose),
                StatusUpdate::PinUvError(StatusPinUv::PinRequired(reply)) => {
                    keys.await_pin(pin_reply(reply));
                    show(Status::Pin {
                        attempts_left: None,
                    });
                }
                StatusUpdate::PinUvError(StatusPinUv::InvalidPin(reply, left)) => {
                    keys.await_pin(pin_reply(reply));
                    show(Status::PinWrong {
                        attempts_left: left,
                    });
                }
                StatusUpdate::PinUvError(StatusPinUv::PinAuthBlocked) => {
                    show(Status::PinAuthBlocked)
                }
                StatusUpdate::PinUvError(StatusPinUv::PinBlocked) => show(Status::PinBlocked),
                StatusUpdate::PinUvError(
                    StatusPinUv::PinNotSet
                    | StatusPinUv::PinIsTooShort
                    | StatusPinUv::PinIsTooLong(_),
                ) => show(Status::PinCreate),
                // A key with a fingerprint reader that did not match asks for another touch.
                StatusUpdate::PinUvError(StatusPinUv::InvalidUv(_) | StatusPinUv::UvBlocked) => {
                    show(Status::Touch)
                }
                // Only for discoverable credentials and key management, which Bramble never asks
                // for; dropping the request's reply ends it.
                StatusUpdate::InteractiveManagement(_) | StatusUpdate::SelectResultNotice(..) => {}
            }
        }
    });
    tx
}

fn pin_reply(reply: Sender<Pin>) -> Box<dyn FnOnce(String) + Send> {
    Box::new(move |mut pin: String| {
        let _ = reply.send(Pin::new(&pin));
        pin.zeroize();
    })
}

fn random_hash() -> [u8; 32] {
    // No relying party checks this: there is no server, only the key's secret.
    let mut hash = [0u8; 32];
    getrandom::fill(&mut hash).expect("the OS random source is available");
    hash
}

fn prf(first: &[u8]) -> AuthenticationExtensionsPRFValues {
    AuthenticationExtensionsPRFValues {
        first: first.to_vec(),
        second: None,
    }
}

pub fn build_register_args(
    rp_id: &str,
    user_name: &str,
    user_id: &[u8],
    salt: &[u8],
    pin: Option<&str>,
) -> RegisterArgs {
    RegisterArgs {
        client_data_hash: random_hash(),
        relying_party: RelyingParty {
            id: rp_id.into(),
            name: Some("Vault".into()),
        },
        origin: format!("https://{rp_id}"),
        user: PublicKeyCredentialUserEntity {
            id: user_id.to_vec(),
            name: Some(user_name.into()),
            display_name: Some(user_name.into()),
        },
        pub_cred_params: vec![
            PublicKeyCredentialParameters {
                alg: COSEAlgorithm::ES256,
            },
            PublicKeyCredentialParameters {
                alg: COSEAlgorithm::RS256,
            },
        ],
        exclude_list: vec![],
        // A key computes a different secret without its PIN, so a new key always uses it.
        user_verification_req: UserVerificationRequirement::Required,
        // The unlock handle lives in the vault file; resident slots on a key are few.
        resident_key_req: ResidentKeyRequirement::Discouraged,
        extensions: AuthenticationExtensionsClientInputs {
            prf: Some(AuthenticationExtensionsPRFInputs {
                eval: Some(prf(salt)),
                eval_by_credential: None,
            }),
            ..Default::default()
        },
        pin: pin.map(Pin::new),
        use_ctap1_fallback: false,
    }
}

pub fn build_sign_args(
    rp_id: &str,
    allow: &[(Vec<u8>, Vec<u8>)],
    salt: &[u8],
    user_verification: &str,
) -> Result<SignArgs, KeyError> {
    let user_verification_req = match user_verification {
        "required" => UserVerificationRequirement::Required,
        "preferred" => UserVerificationRequirement::Preferred,
        "discouraged" => UserVerificationRequirement::Discouraged,
        other => {
            return Err(KeyError::new(
                "Internal",
                format!("Unknown user verification requirement: {other}"),
            ))
        }
    };
    let by_credential: HashMap<Vec<u8>, AuthenticationExtensionsPRFValues> = allow
        .iter()
        .map(|(id, slot_salt)| (id.clone(), prf(slot_salt)))
        .collect();
    Ok(SignArgs {
        client_data_hash: random_hash(),
        origin: format!("https://{rp_id}"),
        relying_party_id: rp_id.into(),
        allow_list: allow
            .iter()
            .map(|(id, _)| PublicKeyCredentialDescriptor {
                id: id.clone(),
                transports: vec![Transport::USB],
            })
            .collect(),
        user_verification_req,
        user_presence_req: true,
        extensions: AuthenticationExtensionsClientInputs {
            prf: Some(AuthenticationExtensionsPRFInputs {
                eval: Some(prf(salt)),
                eval_by_credential: (!by_credential.is_empty()).then_some(by_credential),
            }),
            ..Default::default()
        },
        pin: None,
        use_ctap1_fallback: false,
    })
}

fn created(made: RegisterResult) -> Result<CreateOut, KeyError> {
    let credential = made
        .att_obj
        .auth_data
        .credential_data
        .as_ref()
        .ok_or_else(|| KeyError::new("Internal", "The key returned no credential."))?;
    let prf = made.extensions.prf;
    Ok(CreateOut {
        raw_id_b64: B64.encode(&credential.credential_id),
        prf_enabled: prf.as_ref().and_then(|p| p.enabled),
        prf_first_b64: prf.and_then(|p| p.results).map(|v| encode_secret(v.first)),
        uv: made
            .att_obj
            .auth_data
            .flags
            .contains(AuthenticatorDataFlags::USER_VERIFIED),
    })
}

fn asserted(answer: SignResult, allow: &[(Vec<u8>, Vec<u8>)]) -> Result<GetOut, KeyError> {
    // CTAP 2.0 keys may leave the credential out when only one was allowed.
    let raw_id = match (answer.assertion.credentials, allow) {
        (Some(descriptor), _) => descriptor.id,
        (None, [(only, _)]) => only.clone(),
        (None, _) => {
            return Err(KeyError::new(
                "Internal",
                "The key did not say which credential answered.",
            ))
        }
    };
    Ok(GetOut {
        raw_id_b64: B64.encode(raw_id),
        prf_first_b64: answer
            .extensions
            .prf
            .and_then(|p| p.results)
            .map(|v| encode_secret(v.first)),
        uv: answer
            .assertion
            .auth_data
            .flags
            .contains(AuthenticatorDataFlags::USER_VERIFIED),
    })
}

/// WebAuthn's names for what went wrong, so core's copy applies to the desktop unchanged.
pub fn map_error(error: AuthenticatorError) -> KeyError {
    match error {
        AuthenticatorError::CancelledByUser => not_allowed(),
        // Nothing matched, the touch never came, or the key refused: WebAuthn says NotAllowed for
        // all of them, deliberately, and so does core's copy.
        AuthenticatorError::HIDError(HIDError::Command(CommandError::StatusCode(
            StatusCode::NoCredentials
            | StatusCode::OperationDenied
            | StatusCode::UserActionTimeout
            | StatusCode::ActionTimeout
            | StatusCode::KeepaliveCancel
            | StatusCode::NotAllowed,
            _,
        ))) => not_allowed(),
        AuthenticatorError::PinError(PinError::PinBlocked) => KeyError::new(
            "PinBlocked",
            "This key's PIN is blocked. Reset the key to use it again.",
        ),
        AuthenticatorError::PinError(PinError::PinAuthBlocked) => KeyError::new(
            "PinAuthBlocked",
            "Unplug your key, plug it back in, and try again.",
        ),
        AuthenticatorError::PinError(PinError::PinNotSet) => {
            KeyError::new("PinNotSet", "This key has no PIN. Set one, then try again.")
        }
        other => KeyError::new("Internal", other.to_string()),
    }
}

/// True when a FIDO key is plugged in but this user may not open it, which is what a missing
/// udev rule looks like. sysfs report descriptors are world-readable and name the FIDO usage
/// page (0xF1D0), so a keyboard or a mouse nobody may open does not count.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn fido_hidraw_unreadable(sys_class_hidraw: &Path, dev: &Path) -> bool {
    let Ok(nodes) = std::fs::read_dir(sys_class_hidraw) else {
        return false;
    };
    nodes.flatten().any(|node| {
        let Ok(descriptor) = std::fs::read(node.path().join("device/report_descriptor")) else {
            return false;
        };
        let fido = descriptor.windows(3).any(|w| w == [0x06, 0xD0, 0xF1]);
        fido && matches!(
            std::fs::OpenOptions::new().read(true).write(true).open(dev.join(node.file_name())),
            Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;

    const SALT: [u8; 32] = [5; 32];

    #[test]
    fn create_asks_for_pin_and_prf() {
        let args = build_register_args("bramble.sh", "YubiKey", &[1, 2], &SALT, None);
        assert_eq!(args.relying_party.id, "bramble.sh");
        assert_eq!(
            args.user_verification_req,
            UserVerificationRequirement::Required
        );
        assert_eq!(args.resident_key_req, ResidentKeyRequirement::Discouraged);
        let algs: Vec<_> = args.pub_cred_params.iter().map(|p| p.alg).collect();
        assert_eq!(algs, vec![COSEAlgorithm::ES256, COSEAlgorithm::RS256]);
        let prf = args.extensions.prf.expect("prf is requested at create");
        assert_eq!(prf.eval.map(|v| v.first), Some(SALT.to_vec()));
        assert!(args.pin.is_none());
    }

    #[test]
    fn get_sends_each_slots_salt_by_credential() {
        let allow = vec![(vec![1u8], vec![11u8; 32]), (vec![2u8], vec![22u8; 32])];
        let args = build_sign_args("bramble.sh", &allow, &SALT, "required").unwrap();
        assert_eq!(args.relying_party_id, "bramble.sh");
        assert_eq!(
            args.user_verification_req,
            UserVerificationRequirement::Required
        );
        let ids: Vec<_> = args.allow_list.iter().map(|d| d.id.clone()).collect();
        assert_eq!(ids, vec![vec![1u8], vec![2u8]]);
        let prf = args.extensions.prf.expect("prf is requested");
        assert_eq!(prf.eval.map(|v| v.first), Some(SALT.to_vec()));
        let by_cred = prf.eval_by_credential.expect("each key gets its own salt");
        assert_eq!(
            by_cred.get(&vec![1u8]).map(|v| v.first.clone()),
            Some(vec![11u8; 32])
        );
        assert_eq!(
            by_cred.get(&vec![2u8]).map(|v| v.first.clone()),
            Some(vec![22u8; 32])
        );
    }

    #[test]
    fn get_asks_the_way_the_key_was_added() {
        let allow = vec![(vec![1u8], vec![11u8; 32])];
        for (asked, expected) in [
            ("required", UserVerificationRequirement::Required),
            ("preferred", UserVerificationRequirement::Preferred),
            ("discouraged", UserVerificationRequirement::Discouraged),
        ] {
            let args = build_sign_args("bramble.sh", &allow, &SALT, asked).unwrap();
            assert_eq!(args.user_verification_req, expected);
        }
        assert!(build_sign_args("bramble.sh", &allow, &SALT, "sometimes").is_err());
    }

    #[test]
    fn a_refusal_or_a_timeout_reads_as_webauthns_not_allowed() {
        // Core's copy ("cancelled or timed out", "registered per browser") keys off this name.
        assert_eq!(
            map_error(AuthenticatorError::CancelledByUser).code,
            "NotAllowedError"
        );
        let no_credentials = AuthenticatorError::HIDError(HIDError::Command(
            CommandError::StatusCode(StatusCode::NoCredentials, None),
        ));
        assert_eq!(map_error(no_credentials).code, "NotAllowedError");
        let denied = AuthenticatorError::HIDError(HIDError::Command(CommandError::StatusCode(
            StatusCode::OperationDenied,
            None,
        )));
        assert_eq!(map_error(denied).code, "NotAllowedError");
        assert_eq!(
            map_error(AuthenticatorError::PinError(PinError::PinBlocked)).code,
            "PinBlocked"
        );
    }

    /// A key that asks for its PIN and then waits, as a real one does until the PIN arrives.
    struct WaitsForPin;
    impl Token for WaitsForPin {
        fn register(
            &self,
            _timeout_ms: u64,
            _args: RegisterArgs,
            status: Sender<StatusUpdate>,
        ) -> Result<RegisterResult, AuthenticatorError> {
            let (tx, rx) = channel();
            status
                .send(StatusUpdate::PinUvError(StatusPinUv::PinRequired(tx)))
                .unwrap();
            match rx.recv() {
                Ok(_) => Err(AuthenticatorError::InternalError("unexpected PIN".into())),
                Err(_) => Err(AuthenticatorError::CancelledByUser),
            }
        }
        fn sign(
            &self,
            _: u64,
            _: SignArgs,
            _: Sender<StatusUpdate>,
        ) -> Result<SignResult, AuthenticatorError> {
            unreachable!()
        }
        fn set_pin(
            &self,
            _: u64,
            _: Pin,
            _: Sender<StatusUpdate>,
        ) -> Result<(), AuthenticatorError> {
            unreachable!()
        }
        fn cancel(&self) {}
    }

    #[test]
    fn cancel_unblocks_a_waiting_ceremony() {
        let keys = Arc::new(SecurityKeys::default());
        let seen = Arc::new(StdMutex::new(Vec::<Status>::new()));
        let log = seen.clone();
        let emit: Emit = Arc::new(move |s| log.lock().unwrap().push(s));
        let ceremony_keys = keys.clone();
        let ceremony = std::thread::spawn(move || {
            create(
                &ceremony_keys,
                Arc::new(WaitsForPin),
                emit,
                CreateReq {
                    rp_id: "bramble.sh".into(),
                    user_name: "YubiKey".into(),
                    user_id: vec![1],
                    salt: SALT.to_vec(),
                },
            )
        });
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !seen.lock().unwrap().contains(&Status::Pin {
            attempts_left: None,
        }) {
            assert!(
                std::time::Instant::now() < deadline,
                "the key never asked for its PIN"
            );
            std::thread::sleep(std::time::Duration::from_millis(10));
        }

        keys.cancel();

        let result = ceremony.join().unwrap();
        assert_eq!(result.err().map(|e| e.code), Some("NotAllowedError"));
        assert_eq!(seen.lock().unwrap().last(), Some(&Status::Done));
        // And the next ceremony can start.
        assert!(keys.begin(Box::new(|| {})).is_ok());
    }

    #[test]
    fn a_key_the_user_may_not_open_is_reported() {
        // sysfs says which hidraw node is a FIDO key (usage page 0xF1D0); the node itself is what
        // a missing udev rule leaves unreadable.
        let root = tempfile::tempdir().unwrap();
        let sys = root.path().join("sys");
        let dev = root.path().join("dev");
        let fido_descriptor = [0x06, 0xD0, 0xF1, 0x09, 0x01, 0xA1, 0x01];
        let keyboard_descriptor = [0x05, 0x01, 0x09, 0x06, 0xA1, 0x01];
        for (node, descriptor) in [
            ("hidraw0", &keyboard_descriptor[..]),
            ("hidraw1", &fido_descriptor[..]),
        ] {
            std::fs::create_dir_all(sys.join(node).join("device")).unwrap();
            std::fs::write(sys.join(node).join("device/report_descriptor"), descriptor).unwrap();
        }
        std::fs::create_dir_all(&dev).unwrap();
        for node in ["hidraw0", "hidraw1"] {
            std::fs::write(dev.join(node), b"").unwrap();
        }
        let mode = |node: &str, bits: u32| {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(dev.join(node), std::fs::Permissions::from_mode(bits))
                .unwrap();
        };

        // Only the FIDO node counts: an unreadable keyboard is not our business.
        mode("hidraw0", 0o000);
        assert!(!fido_hidraw_unreadable(&sys, &dev));
        mode("hidraw1", 0o000);
        assert!(fido_hidraw_unreadable(&sys, &dev));
        mode("hidraw1", 0o600);
        assert!(!fido_hidraw_unreadable(&sys, &dev));
        mode("hidraw0", 0o600);
    }
}
