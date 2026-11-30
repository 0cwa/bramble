//! The extension's scrub-only WASM: one export, run in a throwaway Worker that holds no keys.

use js_sys::{Array, Object, Reflect, Uint8Array};
use wasm_bindgen::prelude::*;

use super::Edit;

fn set(target: &Object, key: &str, value: &JsValue) -> Result<(), JsValue> {
    Reflect::set(target, &JsValue::from_str(key), value).map(|_| ())
}

/// `{ outcome, edits }`, each edit `{ start, len }` (keep that span of the source) or
/// `{ bytes }` (insert these).
#[wasm_bindgen]
pub fn scrub_plan(src: &[u8]) -> Result<JsValue, JsValue> {
    let plan = super::plan(src);
    let edits = Array::new();
    for edit in &plan.edits {
        let entry = Object::new();
        match edit {
            Edit::Keep { start, len } => {
                set(&entry, "start", &JsValue::from_f64(*start as f64))?;
                set(&entry, "len", &JsValue::from_f64(*len as f64))?;
            }
            Edit::Insert(bytes) => set(&entry, "bytes", &Uint8Array::from(bytes.as_slice()))?,
        }
        edits.push(&entry);
    }
    let out = Object::new();
    set(&out, "outcome", &JsValue::from_str(plan.outcome.as_str()))?;
    set(&out, "edits", &edits)?;
    Ok(out.into())
}
