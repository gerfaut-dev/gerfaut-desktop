//! Notifications on Windows, posted here rather than through the
//! notification plugin.
//!
//! A toast takes the place of an earlier one when both carry the same
//! tag and group, in the Action Center as on screen. The plugin posts
//! with neither, so the confirmation of a payment used to sit beside
//! its pending notice. Here a notice about a payment carries a tag
//! drawn from its [`NoticeId`], and the next notice of that payment
//! replaces it, as the id does on Linux. A notice about the timelocks of
//! a wallet carries a tag of that wallet's own, for the same reason, and
//! another when it goes beside those that press more.
//!
//! The tag names the payment without saying which: a keyed hash of the
//! wallet and the txid, under a key drawn when the process starts.
//! Windows keeps its notifications in a database of its own, and a txid
//! there would tie the machine to a transaction on the chain. The price
//! is the one Linux pays already, where the server's ids do not outlive
//! the process: a notice posted before a restart stays beside its
//! confirmation.
//!
//! A click brings Gerfaut forward, whatever the toast says, and opens
//! nothing of the vault: a locked one stays locked. Windows 11 starts no
//! program for it. It tells the process that posted the toast, for as
//! long as that process runs, and the process raises its own window. A
//! toast clicked after that process is gone only goes away: for Gerfaut
//! to be started, the installer would have to register it with the
//! system.
//!
//! No single toast serves both places a click comes from. A plain one
//! lets its app take the front and the keyboard, but tells of a click on
//! the banner alone. One with an address to open is heard from the
//! Action Center too, but the system keeps the front for itself. So the
//! plain one is shown first, and once its banner has gone unanswered, the
//! other takes its place in the Action Center without a banner or a
//! sound. While the Action Center is open over a banner that has not gone
//! yet, the plain one is still there, and a click on it is not told.
//!
//! Hiding the amounts takes back the toasts that tell one, and removing a
//! wallet takes back its own, from the screen and from the Action Center.
//! The system keeps the words of a toast with it, so those of an earlier
//! run go too, and nothing more is written down for it.

use std::collections::HashMap;
use std::collections::hash_map::RandomState;
use std::hash::BuildHasher;
use std::path::Path;
use std::sync::{Mutex, MutexGuard, PoisonError};

use gerfaut_core::live::notice::{APP_TITLE, Notice, NoticeId, NoticeKind, safe_title};
use gerfaut_core::wallet::meta::WalletMeta;

/// The group every notice with a tag is posted in. A toast is known by
/// its tag and its group together.
#[cfg(windows)]
pub(crate) const GROUP: &str = "payments";

/// Sent to the window when a click brought it above the others without
/// the keyboard: the page hears of no focus then. It carries nothing.
#[cfg(windows)]
const EVENT_RAISED: &str = "window://raised";

/// The AppUserModelID Windows files a toast under when the build runs
/// from the cargo target directory, where no shortcut names the app:
/// PowerShell's, as the plugin does, so a development build still
/// shows its notifications.
pub(crate) const DEVELOPMENT_APP_ID: &str =
    "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

/// The tags of this run.
#[derive(Debug, Default)]
pub(crate) struct Tags {
    key: RandomState,
}

impl Tags {
    /// The tag of a payment's notices: the same for every notice of one
    /// payment in one wallet during this run, sixteen hex digits, which
    /// every Windows 10 takes.
    pub(crate) fn of(&self, id: &NoticeId) -> String {
        format!("{:016x}", self.key.hash_one(id))
    }

    /// The tag a notice is posted under: its payment's, or the one of
    /// its wallet's timelocks. None for a line that counts the rest,
    /// which takes no one's place.
    pub(crate) fn for_notice(&self, notice: &Notice) -> Option<String> {
        match notice.kind {
            NoticeKind::Timelock => notice.wallet_id.as_ref().map(|wallet_id| {
                let place = ("timelock", wallet_id, notice.behind);
                format!("{:016x}", self.key.hash_one(place))
            }),
            NoticeKind::Transaction | NoticeKind::Dropped => {
                notice.id.as_ref().map(|id| self.of(id))
            }
        }
    }
}

/// The tag of a toast that has none of its own, which nothing else
/// carries: it takes no one's place, not even that of a toast left in the
/// Action Center by an earlier run.
fn alone() -> String {
    format!("{:016x}", RandomState::new().hash_one(()))
}

/// The last toast shown under a tag.
#[derive(Debug)]
struct Place {
    /// How many were shown under the tag before it.
    turn: u64,
    /// The wallet it is about.
    wallet_id: Option<String>,
}

/// The last toast this run showed under each tag, so that the one put in
/// the Action Center for a banner that is over never covers a newer notice,
/// and that a removed wallet takes its own along.
#[derive(Debug, Default)]
pub(crate) struct Places(Mutex<HashMap<String, Place>>);

impl Places {
    fn places(&self) -> MutexGuard<'_, HashMap<String, Place>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Posts a toast under a tag, with the turn [`settle`](Self::settle)
    /// asks for. One is posted at a time, or the order kept here would not
    /// be theirs. One that was not shown takes no one's place.
    fn take<E>(
        &self,
        tag: &str,
        wallet_id: Option<&str>,
        post: impl FnOnce(u64) -> Result<bool, E>,
    ) -> Result<bool, E> {
        let mut places = self.places();
        let turn = places.get(tag).map_or(0, |last| last.turn + 1);
        let shown = post(turn)?;
        if shown {
            let wallet_id = wallet_id.map(str::to_owned);
            places.insert(tag.to_owned(), Place { turn, wallet_id });
        }
        Ok(shown)
    }

    /// Posts what takes over from the toast of that turn, while no later
    /// one was shown under its tag.
    fn settle<T>(&self, tag: &str, turn: u64, post: impl FnOnce() -> T) -> Option<T> {
        let places = self.places();
        (places.get(tag).map(|last| last.turn) == Some(turn)).then(post)
    }

    /// Has the toasts that tell an amount taken back, whichever run posted
    /// them. None is posted meanwhile, as for [`take`](Self::take).
    fn withdraw_amounts<T>(&self, take_back: impl FnOnce(&dyn Fn(&Words) -> bool) -> T) -> T {
        let _places = self.places();
        take_back(&|toast| crate::live::tells_amount(&toast.body))
    }

    /// Has the toasts of a removed wallet taken back, and forgets them:
    /// those this run posted for it, and those of an earlier run under the
    /// `title` that is its alone, when it has one.
    fn withdraw_wallet<T>(
        &self,
        wallet_id: &str,
        title: Option<&str>,
        take_back: impl FnOnce(&dyn Fn(&Words) -> bool) -> T,
    ) -> T {
        let mut places = self.places();
        let taken = take_back(&|toast| match places.get(&toast.tag) {
            Some(place) => place.wallet_id.as_deref() == Some(wallet_id),
            None => title == Some(toast.title.as_str()),
        });
        places.retain(|_, place| place.wallet_id.as_deref() != Some(wallet_id));
        taken
    }
}

/// A toast the system holds, as far as taking it back goes.
#[derive(Debug)]
struct Words {
    tag: String,
    title: String,
    body: String,
}

/// The title that only the notices of this wallet carry. None when another
/// wallet goes by the same name, or when it reads like the app's own, which
/// every notice posted behind the lock carries.
fn title_alone(wallet_id: &str, wallets: &[WalletMeta]) -> Option<String> {
    let title = safe_title(&wallets.iter().find(|wallet| wallet.id == wallet_id)?.name);
    let shared = wallets
        .iter()
        .any(|other| other.id != wallet_id && safe_title(&other.name) == title);
    (!shared && title != APP_TITLE).then_some(title)
}

/// The AppUserModelID to post under. The installer gives the Start menu
/// shortcut the bundle identifier, and a toast posted under it shows
/// with the app's name and icon. A build run from `target/debug` or
/// `target/release` has no such shortcut: it posts as PowerShell.
pub(crate) fn app_id<'a>(exe_dir: &Path, identifier: &'a str) -> &'a str {
    let target = Path::new("target");
    if exe_dir.ends_with(target.join("debug")) || exe_dir.ends_with(target.join("release")) {
        DEVELOPMENT_APP_ID
    } else {
        identifier
    }
}

/// The address a click in the Action Center opens: the program itself. It
/// is there for that click to be told: without an address, an app that
/// registers no COM server hears only of a click on a banner. Windows 11
/// declines to start a program this way. A system that did would do what
/// the shortcut does: start Gerfaut, or bring forward the one that runs.
fn launch(exe: &Path) -> Option<String> {
    tauri::Url::from_file_path(exe).ok().map(String::from)
}

/// Posts a notice as a toast. The system is waited for on a thread of
/// its own, never by the caller.
#[cfg(windows)]
pub(crate) fn post(app: &tauri::AppHandle, notice: &Notice) {
    use tauri::Manager;

    let tag = app.state::<crate::AppState>().live.tags.for_notice(notice);
    let notice = notice.clone();
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let wallet_id = notice.wallet_id.as_deref();
        match raise(&app, &notice.title, &notice.body, tag.as_deref(), wallet_id) {
            Ok(true) => crate::live::opening_posted(&app, &notice),
            Ok(false) => {}
            Err(error) => eprintln!("gerfaut: a notice was not posted: {error}"),
        }
    });
}

/// Posts the toast of a new version, under a tag of its own in [`GROUP`]:
/// the toast of the version after it takes its place.
#[cfg(windows)]
pub(crate) fn post_update(app: &tauri::AppHandle, title: String, body: &'static str) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = raise(&app, &title, body, Some("update"), None) {
            eprintln!("gerfaut: the new version was not notified: {error}");
        }
    });
}

/// Shows a toast whose click brings Gerfaut forward. False when the amount
/// it tells is hidden by now. That is asked once no other can be posted or
/// taken back: amounts hidden after it take this one back.
#[cfg(windows)]
fn raise(
    app: &tauri::AppHandle,
    title: &str,
    body: &str,
    tag: Option<&str>,
    wallet_id: Option<&str>,
) -> windows::core::Result<bool> {
    use tauri::Manager;

    let live = &app.state::<crate::AppState>().live;
    let tag = &tag.map_or_else(alone, str::to_owned);
    live.places.take(tag, wallet_id, |turn| {
        if live.withholds(body) {
            return Ok(false);
        }
        banner(app, title, body, tag, turn).map(|()| true)
    })
}

/// Shows the plain toast, and has [`keep`] take over once its banner has
/// gone unanswered. Under "Do not disturb" that is at once.
#[cfg(windows)]
fn banner(
    app: &tauri::AppHandle,
    title: &str,
    body: &str,
    tag: &str,
    turn: u64,
) -> windows::core::Result<()> {
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{ToastDismissalReason, ToastDismissedEventArgs};

    let toast = toast(title, body, tag, None)?;
    on_click(&toast, app, false)?;
    let app_id = app_id_of(app);
    let app = app.clone();
    let words = [title, body, tag].map(str::to_owned);
    let over = TypedEventHandler::new(
        move |_, event: windows::core::Ref<'_, ToastDismissedEventArgs>| {
            if event.ok()?.Reason()? == ToastDismissalReason::TimedOut {
                let (app, words) = (app.clone(), words.clone());
                // Off the thread of the system, which may be waiting.
                tauri::async_runtime::spawn_blocking(move || {
                    let [title, body, tag] = &words;
                    if let Err(error) = keep(&app, title, body, tag, turn) {
                        eprintln!("gerfaut: a toast was left deaf to a click: {error}");
                    }
                });
            }
            Ok(())
        },
    );
    toast.Dismissed(&over)?;
    show(&app_id, &toast)
}

/// Puts the toast that hears a click in the Action Center in the place of
/// the plain one, if that one is still there. The system also calls a
/// banner over after its toast was clicked or cleared in the Action
/// Center, and what the person took away must not come back, nor what
/// [`withdraw`] did. It says what the plain one says already.
#[cfg(windows)]
fn keep(
    app: &tauri::AppHandle,
    title: &str,
    body: &str,
    tag: &str,
    turn: u64,
) -> windows::core::Result<()> {
    use tauri::Manager;

    let app_id = app_id_of(app);
    let live = &app.state::<crate::AppState>().live;
    let posted = live.places.settle(tag, turn, || {
        // Hidden since, whatever became of the plain one: its amount is not
        // told again.
        if live.withholds(body) {
            return take_back(&app_id, &|toast| toast.tag == tag);
        }
        if !standing(&app_id, tag)? {
            return Ok(());
        }
        let exe = tauri::utils::platform::current_exe().unwrap_or_default();
        let Some(launch) = launch(&exe) else {
            eprintln!("gerfaut: no path to this program, a toast was left deaf to a click");
            return Ok(());
        };
        let toast = toast(title, body, tag, Some(&launch))?;
        on_click(&toast, app, true)?;
        show(&app_id, &toast)
    });
    posted.unwrap_or(Ok(()))
}

/// Makes one toast: the title, the body and the tag in [`GROUP`]. With
/// the address of [`launch`], it is the one for the Action Center, which
/// no banner shows. The text goes in as text nodes of the system's own
/// template, never through markup: a wallet name cannot shape the toast,
/// nor what a click opens.
#[cfg(windows)]
fn toast(
    title: &str,
    body: &str,
    tag: &str,
    launch: Option<&str>,
) -> windows::core::Result<windows::UI::Notifications::ToastNotification> {
    use windows::UI::Notifications::{
        ToastNotification, ToastNotificationManager, ToastTemplateType,
    };
    use windows::core::HSTRING;

    let xml = ToastNotificationManager::GetTemplateContent(ToastTemplateType::ToastText02)?;
    let lines = xml.GetElementsByTagName(&HSTRING::from("text"))?;
    for (index, text) in (0u32..).zip([title, body]) {
        let node = xml.CreateTextNode(&HSTRING::from(text))?;
        lines.Item(index)?.AppendChild(&node)?;
    }
    if let Some(launch) = launch {
        let root = xml.DocumentElement()?;
        root.SetAttribute(&HSTRING::from("activationType"), &HSTRING::from("protocol"))?;
        root.SetAttribute(&HSTRING::from("launch"), &HSTRING::from(launch))?;
    }
    let toast = ToastNotification::CreateToastNotification(&xml)?;
    toast.SetTag(&HSTRING::from(tag))?;
    toast.SetGroup(&HSTRING::from(GROUP))?;
    toast.SetSuppressPopup(launch.is_some())?;
    Ok(toast)
}

/// Has a click on a toast bring Gerfaut forward. The system keeps the
/// handler, on screen and in the Action Center: nothing of the toast has
/// to be held here for a click to be told.
///
/// Asking for the front is enough after a click on a banner. After one in
/// the Action Center the system declines: the window is then lifted above
/// the others, where it is seen, and the keyboard follows when it is
/// clicked. The page is told, since it gets no focus to go by.
#[cfg(windows)]
fn on_click(
    toast: &windows::UI::Notifications::ToastNotification,
    app: &tauri::AppHandle,
    lift: bool,
) -> windows::core::Result<()> {
    use tauri::{Emitter, Manager};
    use windows::Foundation::TypedEventHandler;

    let app = app.clone();
    toast.Activated(&TypedEventHandler::new(move |_, _| {
        crate::show_main_window(&app);
        if lift && let Some(window) = app.get_webview_window("main") {
            let _ = window.set_always_on_top(true);
            let _ = window.set_always_on_top(false);
            let _ = app.emit(EVENT_RAISED, ());
        }
        Ok(())
    }))?;
    Ok(())
}

/// The [`app_id`] of the program that runs.
#[cfg(windows)]
fn app_id_of(app: &tauri::AppHandle) -> String {
    let exe = tauri::utils::platform::current_exe().unwrap_or_default();
    let exe_dir = exe.parent().unwrap_or(Path::new(""));
    app_id(exe_dir, &app.config().identifier).to_owned()
}

/// Whether the system still holds a toast under this tag.
#[cfg(windows)]
fn standing(app_id: &str, tag: &str) -> windows::core::Result<bool> {
    Ok(held(app_id)?.iter().any(|toast| toast.tag == tag))
}

/// The toasts of [`GROUP`] the system holds, on screen or in the Action
/// Center. One that cannot be read is left out, and the others are not.
#[cfg(windows)]
fn held(app_id: &str) -> windows::core::Result<Vec<Words>> {
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager};
    use windows::core::HSTRING;

    let read = |toast: ToastNotification| -> windows::core::Result<Words> {
        let lines = toast
            .Content()?
            .GetElementsByTagName(&HSTRING::from("text"))?;
        Ok(Words {
            tag: toast.Tag()?.to_string(),
            title: lines.Item(0)?.InnerText()?.to_string(),
            body: lines.Item(1)?.InnerText()?.to_string(),
        })
    };
    let history = ToastNotificationManager::History()?;
    let held = history.GetHistoryWithId(&HSTRING::from(app_id))?;
    Ok(held
        .into_iter()
        .filter(|toast| toast.Group().is_ok_and(|group| group == GROUP))
        .filter_map(|toast| read(toast).ok())
        .collect())
}

/// Takes back the toasts that tell an amount, the amounts being hidden now.
#[cfg(windows)]
pub(crate) fn withdraw_amounts(app: &tauri::AppHandle) {
    withdraw(app, |places, app_id| {
        places.withdraw_amounts(|gone| take_back(app_id, gone))
    });
}

/// Takes back the toasts of a wallet that was removed, `wallets` being those
/// there were before.
#[cfg(windows)]
pub(crate) fn withdraw_wallet(app: &tauri::AppHandle, wallet_id: &str, wallets: &[WalletMeta]) {
    let title = title_alone(wallet_id, wallets);
    let wallet_id = wallet_id.to_owned();
    withdraw(app, move |places, app_id| {
        places.withdraw_wallet(&wallet_id, title.as_deref(), |gone| take_back(app_id, gone))
    });
}

/// Runs a withdrawal on a thread of its own: the system is never waited for
/// by the caller.
#[cfg(windows)]
fn withdraw(
    app: &tauri::AppHandle,
    run: impl FnOnce(&Places, &str) -> windows::core::Result<()> + Send + 'static,
) {
    use tauri::Manager;

    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let places = &app.state::<crate::AppState>().live.places;
        if let Err(error) = run(places, &app_id_of(&app)) {
            eprintln!("gerfaut: a notification was not taken back: {error}");
        }
    });
}

/// Removes the toasts that `gone` picks, from the screen and from the Action
/// Center. One the system will not remove does not keep the others.
#[cfg(windows)]
fn take_back(app_id: &str, gone: &dyn Fn(&Words) -> bool) -> windows::core::Result<()> {
    use windows::UI::Notifications::ToastNotificationManager;
    use windows::core::HSTRING;

    let history = ToastNotificationManager::History()?;
    let (group, app) = (HSTRING::from(GROUP), HSTRING::from(app_id));
    let mut result = Ok(());
    for toast in held(app_id)?.iter().filter(|toast| gone(toast)) {
        let removed = history.RemoveGroupedTagWithId(&HSTRING::from(&toast.tag), &group, &app);
        result = result.and(removed);
    }
    result
}

/// Shows a toast under an AppUserModelID: see [`app_id`].
#[cfg(windows)]
fn show(
    app_id: &str,
    toast: &windows::UI::Notifications::ToastNotification,
) -> windows::core::Result<()> {
    use windows::UI::Notifications::ToastNotificationManager;
    use windows::core::HSTRING;

    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(app_id))?.Show(toast)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn id(wallet_id: &str, txid: &str) -> NoticeId {
        NoticeId {
            wallet_id: wallet_id.to_owned(),
            txid: txid.to_owned(),
        }
    }

    /// Every notice of one payment carries one tag, and the same payment
    /// in another wallet another one: a payment between two watched
    /// wallets is announced for each, and one must not replace the other.
    #[test]
    fn a_payment_keeps_one_tag_and_each_wallet_its_own() {
        let tags = Tags::default();
        let pending = tags.of(&id("w1", "aa"));
        assert_eq!(tags.of(&id("w1", "aa")), pending);
        assert_ne!(tags.of(&id("w2", "aa")), pending);
        assert_ne!(tags.of(&id("w1", "ab")), pending);
        // Short enough for every Windows 10, and nothing but hex digits.
        assert_eq!(pending.len(), 16);
        assert!(pending.chars().all(|c| c.is_ascii_hexdigit()), "{pending}");
    }

    /// The timelocks of a wallet have one tag for all their notices,
    /// which is no other wallet's and no payment's.
    #[test]
    fn the_timelocks_of_a_wallet_keep_a_tag_of_their_own() {
        let notice = |kind: NoticeKind, id: Option<NoticeId>, wallet_id: Option<&str>| Notice {
            title: "Cold storage".to_owned(),
            body: "Recovery is open".to_owned(),
            kind,
            id,
            wallet_id: wallet_id.map(str::to_owned),
            opened: Vec::new(),
            behind: 0,
        };
        let tags = Tags::default();
        let of =
            |wallet_id: &str| tags.for_notice(&notice(NoticeKind::Timelock, None, Some(wallet_id)));
        let tag = of("w1").unwrap();
        assert_eq!(of("w1").as_ref(), Some(&tag));
        assert_ne!(of("w2").as_ref(), Some(&tag));
        assert_eq!(tag.len(), 16);
        // One that can wait does not take the place of one that presses.
        let waits = Notice {
            behind: 1,
            ..notice(NoticeKind::Timelock, None, Some("w1"))
        };
        assert_ne!(tags.for_notice(&waits).unwrap(), tag);

        let payment = notice(NoticeKind::Transaction, Some(id("w1", "aa")), Some("w1"));
        assert_eq!(tags.for_notice(&payment), Some(tags.of(&id("w1", "aa"))));
        assert_ne!(tags.for_notice(&payment), Some(tag));
        for kind in [NoticeKind::Timelock, NoticeKind::Transaction] {
            assert_eq!(tags.for_notice(&notice(kind, None, None)), None);
        }
    }

    /// The tag says nothing of the txid: it holds none of it, and a run
    /// with another key tags the same payment differently.
    #[test]
    fn a_tag_names_no_transaction() {
        let txid = "4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b";
        let tag = Tags::default().of(&id("w1", txid));
        assert!(!txid.contains(&tag), "{tag}");
        let others: Vec<String> = (0..8)
            .map(|_| Tags::default().of(&id("w1", txid)))
            .collect();
        assert!(others.iter().any(|other| other != &tag), "{others:?}");
    }

    #[test]
    fn a_development_build_posts_as_powershell() {
        let identifier = "com.gerfautwallet.gerfaut";
        let under = |parts: &[&str]| parts.iter().collect::<std::path::PathBuf>();
        for profile in ["debug", "release"] {
            let dev = under(&["C:\\", "src", "src-tauri", "target", profile]);
            assert_eq!(app_id(&dev, identifier), DEVELOPMENT_APP_ID, "{dev:?}");
        }
        for installed in [
            under(&["C:\\", "Users", "me", "AppData", "Local", "Gerfaut"]),
            under(&["C:\\", "Program Files", "Gerfaut"]),
            // A folder merely named like one is not the target directory.
            under(&["C:\\", "release"]),
            under(&["C:\\", "debug"]),
        ] {
            assert_eq!(app_id(&installed, identifier), identifier, "{installed:?}");
        }
    }

    /// Once its banner is over, a toast gives its place to the one that
    /// stays in the Action Center, and never when a newer notice took the
    /// place meanwhile: a confirmation is not covered by the pending notice
    /// it replaced.
    #[test]
    fn what_stays_never_covers_a_newer_notice() {
        let places = Places::default();
        let post = |tag: &str, shown: Result<bool, ()>| {
            let mut place = 0;
            let posted = places.take(tag, None, |turn| {
                place = turn;
                shown
            });
            assert_eq!(posted, shown);
            place
        };
        let settles = |tag, turn| places.settle(tag, turn, || ()).is_some();
        let (pending, other) = (post("aa", Ok(true)), post("bb", Ok(true)));
        let confirmed = post("aa", Ok(true));
        assert!(!settles("aa", pending));
        assert!(settles("aa", confirmed));
        // One held back, or refused by the system, leaves the one on screen
        // where it is.
        for not_shown in [Ok(false), Err(())] {
            let newer = post("bb", not_shown);
            assert!(!settles("bb", newer));
        }
        assert!(settles("bb", other));
        // Without a tag of its own, no one's place is taken.
        assert_ne!(alone(), alone());
    }

    /// Those of `toasts` a withdrawal picks, by tag.
    fn picked(toasts: &[Words], gone: &dyn Fn(&Words) -> bool) -> Vec<String> {
        let gone = toasts.iter().filter(|toast| gone(toast));
        gone.map(|toast| toast.tag.clone()).collect()
    }

    fn words(tag: &str, title: &str, body: &str) -> Words {
        let [tag, title, body] = [tag, title, body].map(str::to_owned);
        Words { tag, title, body }
    }

    /// Hiding the amounts takes back every toast that tells one, those an
    /// earlier run posted too, and leaves the rest: a payment said without
    /// its amount, a timelock, a new version, and a wallet merely named
    /// like an amount.
    #[test]
    fn hiding_the_amounts_takes_back_the_toasts_that_tell_one() {
        let toasts = [
            words(
                "a",
                "Savings",
                "Received 0.00\u{202f}150\u{202f}000 BTC · pending",
            ),
            words("b", "Savings", "150 sats left this wallet · confirmed"),
            words("c", "Gerfaut", "New transaction · pending"),
            words("d", "Savings", "Recovery opens in about 12 days"),
            words("e", "My 2 BTC", "3 more transactions"),
            words("update", "Gerfaut 0.2.0 is available", "Open Gerfaut"),
        ];
        let places = Places::default();
        places.take("b", Some("w1"), |_| Ok::<_, ()>(true)).unwrap();
        let gone = places.withdraw_amounts(|gone| picked(&toasts, gone));
        assert_eq!(gone, ["a", "b"]);
    }

    /// A removed wallet takes its toasts along, whatever they say: its
    /// payments, its timelocks, the line that counts the rest, one posted
    /// behind the lock, and those an earlier run left under its name. Not
    /// those of a wallet that took the same name since, and its banners
    /// still on screen leave nothing behind them.
    #[test]
    fn a_removed_wallet_takes_its_toasts_along_and_no_others() {
        let places = Places::default();
        let posted = [
            ("payment", Some("w1")),
            ("timelock", Some("w1")),
            ("locked", Some("w1")),
            ("other", Some("w2")),
            ("update", None),
        ];
        for (tag, wallet_id) in posted {
            places.take(tag, wallet_id, |_| Ok::<_, ()>(true)).unwrap();
        }
        let toasts = [
            words("payment", "Savings", "Received 150 sats · pending"),
            words("timelock", "Savings", "Recovery is open"),
            words("locked", "Gerfaut", "New transaction · pending"),
            words("other", "Savings", "Received 150 sats · pending"),
            words("update", "Gerfaut 0.2.0 is available", "Open Gerfaut"),
            words("earlier", "Savings", "Transaction confirmed"),
            words("earlier too", "Daily", "Transaction confirmed"),
        ];
        let remove = |title| places.withdraw_wallet("w1", title, |gone| picked(&toasts, gone));
        assert_eq!(
            remove(Some("Savings")),
            ["payment", "timelock", "locked", "earlier"]
        );
        assert!(places.settle("payment", 0, || ()).is_none());
        assert!(places.settle("other", 0, || ()).is_some());
    }

    /// The name a wallet was notified under tells its toasts of an earlier
    /// run apart, unless another wallet has it, or the app.
    #[test]
    fn a_name_names_one_wallet_or_none() {
        let wallets = [
            ("w1", "Savings"),
            ("w2", "Daily "),
            ("w3", "Daily"),
            ("w4", "Gerfaut"),
        ]
        .map(|(id, name)| WalletMeta {
            name: name.to_owned(),
            ..crate::live::tests::wallet_synced(id, None)
        });
        assert_eq!(title_alone("w1", &wallets).as_deref(), Some("Savings"));
        for none in ["w2", "w3", "w4", "gone"] {
            assert_eq!(title_alone(none, &wallets), None, "{none}");
        }
    }

    /// What a click opens is the program that posted the toast, as an
    /// address, and nothing when there is no path to name.
    #[test]
    fn a_click_opens_the_program_itself() {
        #[cfg(windows)]
        let (exe, address) = (
            "C:\\Users\\Zoé B\\AppData\\Local\\Gerfaut\\gerfaut-desktop.exe",
            "file:///C:/Users/Zo%C3%A9%20B/AppData/Local/Gerfaut/gerfaut-desktop.exe",
        );
        #[cfg(not(windows))]
        let (exe, address) = (
            "/home/Zoé B/gerfaut-desktop",
            "file:///home/Zo%C3%A9%20B/gerfaut-desktop",
        );
        assert_eq!(launch(Path::new(exe)).as_deref(), Some(address));
        // The form the system gives the path of a running program in.
        #[cfg(windows)]
        assert_eq!(
            launch(Path::new(&format!(r"\\?\{exe}"))).as_deref(),
            Some(address)
        );
        assert_eq!(launch(Path::new("")), None);
    }

    /// The banner names nothing to open, and what stays in the Action
    /// Center asks for its click without a second banner. A wallet name
    /// full of markup changes neither the text nor the address.
    #[cfg(windows)]
    #[test]
    fn a_toast_asks_for_its_click_and_takes_its_text_as_text() {
        let name = r#"</text></binding><toast launch="calc:"> & "x""#;
        let address = "file:///C:/Gerfaut/gerfaut-desktop.exe";
        for (launch, kind) in [(None, ""), (Some(address), "protocol")] {
            let toast = toast(name, "Received", "aa", launch).unwrap();
            assert_eq!(toast.Tag().unwrap(), "aa");
            assert_eq!(toast.Group().unwrap(), GROUP);
            assert_eq!(toast.SuppressPopup().unwrap(), launch.is_some());
            let xml = toast.Content().unwrap();
            let root = xml.DocumentElement().unwrap();
            let attribute = |name: &str| root.GetAttribute(&name.into()).unwrap().to_string();
            assert_eq!(attribute("activationType"), kind);
            assert_eq!(attribute("launch"), launch.unwrap_or(""));
            let lines = xml.GetElementsByTagName(&"text".into()).unwrap();
            assert_eq!(lines.Length().unwrap(), 2);
            assert_eq!(lines.Item(0).unwrap().InnerText().unwrap(), name);
        }
    }

    /// The real thing, on the machine it runs on: a pending notice, its
    /// confirmation under the same tag, then the toast that stays once the
    /// banner is over. The Action Center holds one toast for the payment
    /// at each step, the last one, and none once it is taken away. Posted
    /// as PowerShell. Run by hand: `cargo test -- --ignored`.
    #[cfg(windows)]
    #[test]
    #[ignore = "posts real toasts on this machine"]
    fn a_confirmation_takes_the_place_of_its_pending_toast() {
        use windows::UI::Notifications::ToastNotificationManager;
        use windows::core::HSTRING;

        let tag = Tags::default().of(&id("w1", "aa"));
        let history = ToastNotificationManager::History().unwrap();
        let app_id = HSTRING::from(DEVELOPMENT_APP_ID);
        let post = |body: &str, launch: Option<&str>| {
            let toast = toast("Cold storage", body, &tag, launch).unwrap();
            show(DEVELOPMENT_APP_ID, &toast).unwrap();
            std::thread::sleep(std::time::Duration::from_secs(1));
            let shown = history.GetHistoryWithId(&app_id).unwrap();
            shown
                .into_iter()
                .filter(|toast| toast.Tag().unwrap() == tag.as_str())
                .map(|toast| toast.Content().unwrap().GetXml().unwrap().to_string())
                .collect::<Vec<String>>()
        };
        let pending = post("Received 0.00050000 BTC · pending", None);
        let confirmed = post("Received 0.00049600 BTC · confirmed", None);
        let kept = post(
            "Received 0.00049600 BTC · confirmed",
            Some("file:///C:/g.exe"),
        );
        let stood = standing(DEVELOPMENT_APP_ID, &tag).unwrap();
        history
            .RemoveGroupedTagWithId(&HSTRING::from(tag.as_str()), &HSTRING::from(GROUP), &app_id)
            .unwrap();
        std::thread::sleep(std::time::Duration::from_secs(1));
        for (shown, says) in [
            (pending, "pending"),
            (confirmed, "confirmed"),
            (kept, "g.exe"),
        ] {
            assert_eq!(shown.len(), 1, "{shown:?}");
            assert!(shown[0].contains(says), "{}", shown[0]);
        }
        assert!(stood);
        assert!(!standing(DEVELOPMENT_APP_ID, &tag).unwrap());
    }

    /// The real thing: of the toasts the system holds, the amounts being
    /// hidden takes the one that tells one, then the removal of a wallet
    /// takes its own, and the last one stays. Nothing of it was noted here,
    /// as for the toasts of an earlier run. Run by hand, as above.
    #[cfg(windows)]
    #[test]
    #[ignore = "posts real toasts on this machine"]
    fn the_system_gives_back_the_toasts_it_is_asked_for() {
        let places = Places::default();
        let tags = [alone(), alone(), alone()];
        let said = [
            ("Savings", "Received 150 sats · pending"),
            ("Savings", "Recovery is open"),
            ("Daily", "Transaction confirmed"),
        ];
        for (tag, (title, body)) in tags.iter().zip(said) {
            show(DEVELOPMENT_APP_ID, &toast(title, body, tag, None).unwrap()).unwrap();
        }
        let stand = || {
            std::thread::sleep(std::time::Duration::from_secs(1));
            tags.each_ref()
                .map(|tag| standing(DEVELOPMENT_APP_ID, tag).unwrap())
        };
        let take = |gone: &dyn Fn(&Words) -> bool| take_back(DEVELOPMENT_APP_ID, gone).unwrap();
        let posted = stand();
        places.withdraw_amounts(take);
        let hidden = stand();
        places.withdraw_wallet("w1", Some("Savings"), take);
        let removed = stand();
        take(&|toast| toast.tag == tags[2]);
        assert_eq!(posted, [true, true, true]);
        assert_eq!(hidden, [false, true, true]);
        assert_eq!(removed, [false, false, true]);
    }
}
