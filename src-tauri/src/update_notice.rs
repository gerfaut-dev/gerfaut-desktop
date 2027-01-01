//! The system notification of a new version.
//!
//! The window says when: unlocked, and not the one in front. What it says
//! is decided here, from what the core holds: the window names neither the
//! version nor the words, so a page gone wrong cannot post what it likes,
//! and the core lets each version through once.
//!
//! It offers nothing to press. A click brings Gerfaut forward where the
//! system passes it on, on Windows and on most Linux desktops, and it is
//! that return that opens the window with what is new. On macOS, and on a
//! Linux desktop that passes no click, coming back by hand does the same.

use crate::{AppState, CommandResult};

/// What the notification says under its title.
const RELEASE: &str = "Open Gerfaut to see what is new.";
/// The same for a release candidate.
const CANDIDATE: &str = "Release candidate, for testing.";

/// The title and the line under it.
fn words(version: &str, candidate: bool) -> (String, &'static str) {
    let body = if candidate { CANDIDATE } else { RELEASE };
    (format!("Gerfaut {version} is available"), body)
}

/// Posts the notification of the version the core has to say, if it has
/// one. Said is written down before it is posted: a system that posts
/// nothing costs a notification, and the window opens all the same.
#[tauri::command]
pub(crate) async fn notify_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
) -> CommandResult<()> {
    state.unlocked()?;
    let status = state
        .manager
        .update_status(&crate::running_version(&app))
        .await;
    let Some(version) = status.notice else {
        return Ok(());
    };
    state.manager.update_notified(&version).await?;
    let (title, body) = words(&version, status.is_candidate);
    post(app, title, body);
    Ok(())
}

/// Through the notification server, straight from the library the plugin
/// uses: the plugin passes no click back. The thread waits for one, or for
/// the notification to go, and leaves with the app: it is not one the
/// runtime waits for.
#[cfg(target_os = "linux")]
fn post(app: tauri::AppHandle, title: String, body: &'static str) {
    std::thread::spawn(move || {
        let posted = notify_rust::Notification::new()
            .summary(&title)
            .body(body)
            .auto_icon()
            // The name of the launcher the packages install, for the
            // icon and for the desktop to group what Gerfaut says.
            .hint(notify_rust::Hint::DesktopEntry("Gerfaut".to_owned()))
            .action("default", "Open")
            .show();
        match posted {
            Ok(handle) => handle.wait_for_action(|action| {
                if action == "default" {
                    crate::show_main_window(&app);
                }
            }),
            Err(error) => eprintln!("gerfaut: the new version was not notified: {error}"),
        }
    });
}

/// As a toast with a tag of its own, which the next version replaces.
#[cfg(windows)]
fn post(app: tauri::AppHandle, title: String, body: &'static str) {
    crate::toast::post_update(&app, title, body);
}

/// Through the plugin, which passes no click back.
#[cfg(not(any(target_os = "linux", windows)))]
fn post(app: tauri::AppHandle, title: String, body: &'static str) {
    use tauri_plugin_notification::NotificationExt;

    let posted = app.notification().builder().title(title).body(body).show();
    if let Err(error) = posted {
        eprintln!("gerfaut: the new version was not notified: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::words;

    #[test]
    fn a_candidate_says_what_it_is() {
        assert_eq!(
            words("0.2.0", false),
            (
                "Gerfaut 0.2.0 is available".to_owned(),
                "Open Gerfaut to see what is new."
            )
        );
        assert_eq!(
            words("0.2.0-rc.4", true),
            (
                "Gerfaut 0.2.0-rc.4 is available".to_owned(),
                "Release candidate, for testing."
            )
        );
    }
}
