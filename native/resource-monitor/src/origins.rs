use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

/// The only variables that leave this process: an environment also holds secrets.
const TAGS: [&str; 4] = [
    "SOLUS_SESSION_ID",
    "SOLUS_SERVER_PROVIDER",
    "SOLUS_TERMINAL_ID",
    "CODEX_TOOL_CALL_ID",
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Origin {
    pid: u32,
    started_at_unix_seconds: u64,
    working_directory: Option<String>,
    tags: Option<[Option<String>; TAGS.len()]>,
}

fn read_tags<'a>(environment: impl Iterator<Item = &'a str>) -> [Option<String>; TAGS.len()] {
    let mut tags = [const { None }; TAGS.len()];
    for (name, value) in environment.filter_map(|entry| entry.split_once('=')) {
        if let Some(index) = TAGS.iter().position(|tag| *tag == name)
            && !value.is_empty()
        {
            tags[index] = Some(value.to_owned());
        }
    }
    tags
}

pub fn read(pids: impl Iterator<Item = String>) -> Vec<Origin> {
    let pids: Vec<Pid> = pids.filter_map(|pid| pid.parse().ok()).collect();
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        false,
        ProcessRefreshKind::nothing()
            .with_environ(UpdateKind::Always)
            .with_cwd(UpdateKind::Always)
            .without_tasks(),
    );
    pids.iter()
        .filter_map(|pid| system.process(*pid))
        .map(|process| Origin {
            pid: process.pid().as_u32(),
            started_at_unix_seconds: process.start_time(),
            working_directory: process
                .cwd()
                .and_then(|path| path.to_str())
                .map(str::to_owned),
            tags: (!process.environ().is_empty())
                .then(|| read_tags(process.environ().iter().filter_map(|entry| entry.to_str()))),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_only_the_solus_tags() {
        let environment = [
            "ANTHROPIC_API_KEY=secret",
            "SOLUS_SESSION_ID=session-1",
            "SOLUS_TERMINAL_ID=",
            "SOLUS_SERVER_PROVIDER=codex",
        ];
        assert_eq!(
            read_tags(environment.into_iter()),
            [Some("session-1".into()), Some("codex".into()), None, None]
        );
    }
}
