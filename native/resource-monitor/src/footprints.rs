use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::io;
use std::mem::{MaybeUninit, size_of, size_of_val};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Footprint {
    pid: i32,
    ppid: i32,
    started_at: u64,
    bytes: u64,
}

fn identity(pid: i32) -> Option<(i32, u64)> {
    let mut info = MaybeUninit::<libc::proc_bsdinfo>::uninit();
    let size = size_of::<libc::proc_bsdinfo>() as i32;
    let read = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDTBSDINFO,
            0,
            info.as_mut_ptr().cast(),
            size,
        )
    };
    if read != size {
        return None;
    }
    let info = unsafe { info.assume_init() };
    let started_at = info.pbi_start_tvsec * 1000 + info.pbi_start_tvusec / 1000;
    Some((info.pbi_ppid as i32, started_at))
}

fn footprint(pid: i32) -> Option<u64> {
    let mut usage = MaybeUninit::<libc::rusage_info_v0>::uninit();
    let result =
        unsafe { libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V0, usage.as_mut_ptr().cast()) };
    (result == 0).then(|| unsafe { usage.assume_init().ri_phys_footprint })
}

pub fn read() -> io::Result<Vec<Footprint>> {
    let root = unsafe { libc::getppid() };
    if root <= 1 {
        return Err(io::Error::other("Missing host"));
    }
    let mut pids = vec![0i32; 65536];
    let count = unsafe {
        libc::proc_listallpids(
            pids.as_mut_ptr().cast(),
            size_of_val(pids.as_slice()) as i32,
        )
    };
    if count <= 0 || count as usize >= pids.len() {
        return Err(io::Error::other("Incomplete process list"));
    }
    let mut children = HashMap::<i32, Vec<(i32, u64)>>::new();
    for &pid in &pids[..count as usize] {
        if pid > 0
            && pid != std::process::id() as i32
            && let Some((parent, start)) = identity(pid)
        {
            children.entry(parent).or_default().push((pid, start));
        }
    }
    let (parent, start) =
        identity(root).ok_or_else(|| io::Error::other("Missing host identity"))?;
    let mut pending = vec![(root, parent, start)];
    let mut seen = HashSet::new();
    let mut rows = Vec::new();
    while let Some((pid, ppid, started_at)) = pending.pop() {
        if !seen.insert(pid) {
            continue;
        }
        let bytes = footprint(pid);
        if identity(pid) != Some((ppid, started_at)) {
            continue;
        }
        if pid == root && bytes.is_none() {
            return Err(io::Error::other("Missing host footprint"));
        }
        rows.push(Footprint {
            pid,
            ppid,
            started_at,
            bytes: bytes.unwrap_or_default(),
        });
        for (child, start) in children.remove(&pid).unwrap_or_default() {
            if start >= started_at {
                pending.push((child, pid, start));
            }
        }
    }
    Ok(rows)
}
