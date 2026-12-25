use crate::owned_tree::OwnedTree;
use std::collections::HashSet;
use std::io::{self, Write};
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{FILETIME, HANDLE, HWND, LPARAM, WAIT_TIMEOUT};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::SystemInformation::GetSystemTimeAsFileTime;
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
    PROCESS_TERMINATE, TerminateProcess, WaitForSingleObject,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowThreadProcessId, IsWindowVisible,
};
use windows::core::{BOOL, Owned};

const FILETIME_TICKS_PER_MS: u64 = 10_000;
const UNIX_EPOCH_IN_FILETIME_MS: u64 = 11_644_473_600_000;
const CLOCK_SLACK_MS: u64 = 100;
const ROOT_POLL_MS: u32 = 200;
const ROOT_EXIT_LIMIT: Duration = Duration::from_secs(30);

fn ticks(time: FILETIME) -> u64 {
    (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
}

fn ticks_from_unix_ms(ms: u64) -> u64 {
    (ms + UNIX_EPOCH_IN_FILETIME_MS) * FILETIME_TICKS_PER_MS
}

fn now() -> u64 {
    ticks(unsafe { GetSystemTimeAsFileTime() })
}

fn pin(pid: u32) -> Option<(Owned<HANDLE>, u64)> {
    let rights = PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE | PROCESS_TERMINATE;
    let handle = unsafe { Owned::new(OpenProcess(rights, false, pid).ok()?) };
    let (mut created, mut exited, mut kernel, mut user) = Default::default();
    unsafe { GetProcessTimes(*handle, &mut created, &mut exited, &mut kernel, &mut user) }.ok()?;
    Some((handle, ticks(created)))
}

fn process_table() -> windows::core::Result<Vec<(u32, u32)>> {
    let snapshot = unsafe { Owned::new(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?) };
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut rows = Vec::new();
    let mut read = unsafe { Process32FirstW(*snapshot, &mut entry) };
    while read.is_ok() {
        rows.push((entry.th32ProcessID, entry.th32ParentProcessID));
        read = unsafe { Process32NextW(*snapshot, &mut entry) };
    }
    Ok(rows)
}

fn adopt_running(tree: &mut OwnedTree<Owned<HANDLE>>) -> windows::core::Result<()> {
    let taken_at = now();
    let table = process_table()?;
    // A later process can take an id from the table before it is pinned.
    tree.adopt(&table, |pid| {
        pin(pid).filter(|(_, created)| *created <= taken_at)
    });
    Ok(())
}

unsafe extern "system" fn note_window(window: HWND, owners: LPARAM) -> BOOL {
    let owners = unsafe { &mut *(owners.0 as *mut HashSet<u32>) };
    if unsafe { IsWindowVisible(window) }.as_bool() {
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
        owners.insert(pid);
    }
    true.into()
}

fn visible_window_owners() -> windows::core::Result<HashSet<u32>> {
    let mut owners = HashSet::new();
    unsafe { EnumWindows(Some(note_window), LPARAM(&raw mut owners as isize)) }?;
    Ok(owners)
}

fn report(line: &str) {
    // The host can quit first. The work must still finish.
    let mut stdout = io::stdout().lock();
    let _ = writeln!(stdout, "{line}").and_then(|()| stdout.flush());
}

/// Waits for the root to exit, then ends what it left running. `started_after` and `started_before`
/// are the Unix times in milliseconds around the start of the root.
pub fn run(root: u32, started_after: u64, started_before: u64) -> io::Result<()> {
    let earliest = ticks_from_unix_ms(started_after.saturating_sub(CLOCK_SLACK_MS));
    let latest = ticks_from_unix_ms(started_before + CLOCK_SLACK_MS);
    let pinned = pin(root);
    let (root_handle, root_children) = match pinned {
        Some((handle, created)) if (earliest..=latest).contains(&created) => {
            (Some(handle), created..=u64::MAX)
        }
        Some((_, taken_over_at)) => (None, earliest..=taken_over_at.saturating_sub(1)),
        None => (None, earliest..=now()),
    };
    let mut tree = OwnedTree::new(root, root_children);
    adopt_running(&mut tree)?;
    report("ready");

    if let Some(root) = root_handle.as_ref() {
        let waiting_since = Instant::now();
        while unsafe { WaitForSingleObject(**root, ROOT_POLL_MS) } == WAIT_TIMEOUT {
            if waiting_since.elapsed() > ROOT_EXIT_LIMIT {
                return Err(io::Error::other("The root process did not exit"));
            }
            adopt_running(&mut tree)?;
        }
    }

    let mut ended = HashSet::new();
    // The second pass takes what a member started just before it ended.
    for _ in 0..2 {
        adopt_running(&mut tree)?;
        let windowed = visible_window_owners()?;
        for (pid, handle) in tree.unseen(&windowed) {
            if unsafe { WaitForSingleObject(**handle, 0) } == WAIT_TIMEOUT
                && unsafe { TerminateProcess(**handle, 1) }.is_ok()
            {
                ended.insert(pid);
            }
        }
    }
    report(&format!("ended {}", ended.len()));
    Ok(())
}
