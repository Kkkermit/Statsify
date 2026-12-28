//! `window_set_material` with the arguments `desktopMaterialWindow()` in `app/lib/platform.ts` sends.
//! What it does to a window happens only on Windows; its steps are tested in
//! `src/window_material.rs`.

mod common;

use common::{app, call};
use serde_json::{json, Value};

#[test]
fn accepts_every_material_the_ui_sends_and_reasserts() {
    let (_app, window) = app();
    for (material, reassert) in [
        ("none", false),
        ("acrylic", false),
        ("acrylic", true),
        ("mica", false),
        ("mica", true),
        ("acrylic", false),
        ("none", false),
        ("none", true),
    ] {
        let args = json!({ "material": material, "reassert": reassert });
        let answer = call(&window, "window_set_material", args.clone());
        assert_eq!(answer, Ok(Value::Null), "{args}");
    }
}

#[test]
fn refuses_anything_else() {
    let (_app, window) = app();
    for args in [
        json!({ "material": "blur", "reassert": false }),
        json!({ "material": "tabbed", "reassert": false }),
        json!({ "material": "Acrylic", "reassert": false }),
        json!({ "material": 3, "reassert": false }),
        json!({ "material": null, "reassert": false }),
        json!({ "material": "acrylic" }),
        json!({ "material": "acrylic", "reassert": "yes" }),
        json!({}),
    ] {
        let answer = call(&window, "window_set_material", args.clone());
        assert!(answer.is_err(), "{args} was accepted");
    }
}
