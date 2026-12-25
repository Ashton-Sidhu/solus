use std::collections::{HashMap, HashSet};
use std::ops::RangeInclusive;

struct Member<H> {
    parent: u32,
    created: u64,
    handle: H,
}

/// The processes below one root. Windows keeps the parent id of a process after the parent exits
/// and can give that id to another process, so a parent id alone proves nothing. A member holds an
/// open handle, which reserves its id, and a child must be created after its parent.
pub struct OwnedTree<H> {
    root: u32,
    root_children: RangeInclusive<u64>,
    members: HashMap<u32, Member<H>>,
    strangers: HashSet<u32>,
}

impl<H> OwnedTree<H> {
    pub fn new(root: u32, root_children: RangeInclusive<u64>) -> Self {
        Self {
            root,
            root_children,
            members: HashMap::new(),
            strangers: HashSet::new(),
        }
    }

    pub fn adopt(&mut self, table: &[(u32, u32)], mut pin: impl FnMut(u32) -> Option<(H, u64)>) {
        self.strangers.clear();
        loop {
            let mut grew = false;
            for &(pid, parent) in table {
                if pid == self.root
                    || self.members.contains_key(&pid)
                    || self.strangers.contains(&pid)
                {
                    continue;
                }
                let born = if parent == self.root {
                    self.root_children.clone()
                } else if let Some(member) = self.members.get(&parent) {
                    member.created..=u64::MAX
                } else {
                    continue;
                };
                match pin(pid) {
                    Some((handle, created)) if born.contains(&created) => {
                        self.members.insert(
                            pid,
                            Member {
                                parent,
                                created,
                                handle,
                            },
                        );
                        grew = true;
                    }
                    _ => {
                        self.strangers.insert(pid);
                    }
                }
            }
            if !grew {
                return;
            }
        }
    }

    /// Members the user cannot see. A visible window, such as a browser or a game that the agent
    /// opened, belongs to the user now, and so does everything below it.
    pub fn unseen(&self, windowed: &HashSet<u32>) -> impl Iterator<Item = (u32, &H)> {
        self.members
            .iter()
            .filter(|(pid, _)| !self.in_windowed_subtree(**pid, windowed))
            .map(|(pid, member)| (*pid, &member.handle))
    }

    fn in_windowed_subtree(&self, pid: u32, windowed: &HashSet<u32>) -> bool {
        let mut next = Some(pid);
        while let Some(pid) = next {
            if windowed.contains(&pid) {
                return true;
            }
            next = self
                .members
                .get(&pid)
                .map(|member| member.parent)
                .filter(|parent| *parent != self.root);
        }
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROOT: u32 = 10;

    fn unseen(rows: &[(u32, u32, u64)], windowed: &[u32]) -> Vec<u32> {
        let mut tree = OwnedTree::new(ROOT, 100..=u64::MAX);
        adopt(&mut tree, rows);
        ended(&tree, windowed)
    }

    fn adopt(tree: &mut OwnedTree<()>, rows: &[(u32, u32, u64)]) {
        let table: Vec<_> = rows.iter().map(|row| (row.0, row.1)).collect();
        tree.adopt(&table, |pid| {
            rows.iter().find(|row| row.0 == pid).map(|row| ((), row.2))
        });
    }

    fn ended(tree: &OwnedTree<()>, windowed: &[u32]) -> Vec<u32> {
        let mut pids: Vec<_> = tree
            .unseen(&windowed.iter().copied().collect())
            .map(|(pid, _)| pid)
            .collect();
        pids.sort();
        pids
    }

    #[test]
    fn takes_every_level_below_the_root_in_any_order() {
        let rows = [
            (13, 12, 130),
            (12, 11, 120),
            (11, ROOT, 110),
            (ROOT, 1, 100),
        ];
        assert_eq!(unseen(&rows, &[]), [11, 12, 13]);
    }

    #[test]
    fn leaves_unrelated_and_orphaned_processes() {
        assert_eq!(
            unseen(&[(11, ROOT, 110), (20, 1, 120), (21, 999, 130)], &[]),
            [11]
        );
    }

    #[test]
    fn leaves_processes_older_than_the_parent_their_id_names() {
        let rows = [
            (11, ROOT, 110),
            (30, ROOT, 50),
            (31, 11, 105),
            (32, 31, 200),
        ];
        assert_eq!(unseen(&rows, &[]), [11]);
    }

    #[test]
    fn leaves_children_of_a_process_that_took_the_root_id() {
        let mut tree = OwnedTree::new(ROOT, 100..=200);
        adopt(&mut tree, &[(11, ROOT, 150), (40, ROOT, 260)]);
        assert_eq!(ended(&tree, &[]), [11]);
    }

    #[test]
    fn leaves_a_visible_window_and_everything_below_it() {
        let rows = [(11, ROOT, 110), (12, 11, 120), (13, 12, 130), (14, 11, 140)];
        assert_eq!(unseen(&rows, &[12]), [11, 14]);
    }

    #[test]
    fn keeps_a_grandchild_whose_parent_exits_during_the_stop() {
        let mut tree = OwnedTree::new(ROOT, 100..=u64::MAX);
        adopt(&mut tree, &[(11, ROOT, 110)]);
        adopt(&mut tree, &[(12, 11, 120)]);
        assert_eq!(ended(&tree, &[]), [11, 12]);
    }
}
