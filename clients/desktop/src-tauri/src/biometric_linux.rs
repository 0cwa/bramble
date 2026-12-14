//! Fingerprint through fprintd on the system bus. Offered only when fprintd and logind both
//! answer; see docs/desktop-biometric-unlock.md.

use super::{BioError, BioResult, Status};
use std::sync::OnceLock;
use zbus::{blocking::Connection, zvariant::OwnedObjectPath};

const FPRINT: &str = "net.reactivated.Fprint";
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
        Some("net.reactivated.Fprint.Device"),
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

pub fn has(_vault_id: &str) -> bool {
    false
}

pub fn arm(_vault_id: &str, _allow_passcode: bool) -> BioResult<()> {
    Err(BioError::unavailable())
}

pub fn unlock(_vault_id: &str, _allow_passcode: bool) -> BioResult<()> {
    Err(BioError::unavailable())
}

pub fn delete(_vault_id: &str) -> BioResult<()> {
    Ok(())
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
}
