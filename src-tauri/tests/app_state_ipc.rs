//! The saved-state commands with the arguments `app/lib/keptState.ts` sends.

mod common;

use common::{app_in, call, TempDir};
use serde_json::json;

#[test]
fn what_one_run_saves_the_next_one_reads() {
    let dir = TempDir::new("state");
    let settings = r#"{"state":{"theme":"oled","clientId":"abc"},"version":2}"#;
    {
        let (_app, window) = app_in(&dir);
        assert_eq!(
            call(&window, "state_load", json!({})).unwrap(),
            json!({ "generation": 0, "entries": {} })
        );
        let generation = call(
            &window,
            "state_save",
            json!({ "changes": { "ss.settings": settings, "ss.auth": r#"{"refreshToken":"r1"}"# } }),
        );
        assert_eq!(generation, Ok(json!(1)));
        // A refresh rotates the token; leaving the demo removes its key.
        call(
            &window,
            "state_save",
            json!({ "changes": { "ss.auth": r#"{"refreshToken":"r2"}"#, "ss.demo": null } }),
        )
        .unwrap();
        let refused = call(
            &window,
            "state_save",
            json!({ "changes": { "ss.auth": null, "__proto__": "x" } }),
        )
        .unwrap_err();
        assert!(refused.contains("not a Statsify setting"), "{refused}");
    }

    let (_app, window) = app_in(&dir);
    assert_eq!(
        call(&window, "state_load", json!({})).unwrap(),
        json!({ "generation": 2, "entries": {
            "ss.auth": r#"{"refreshToken":"r2"}"#,
            "ss.demo": null,
            "ss.settings": settings,
        } })
    );
}
