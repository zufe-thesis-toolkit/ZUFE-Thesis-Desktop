//! Cooperating windows/processes serialize mutations and snapshot creation.
use std::{
    fs::{File, OpenOptions},
    time::{Duration, Instant},
};
pub struct ProjectWorktreeLock(File);
impl Drop for ProjectWorktreeLock {
    fn drop(&mut self) {
        let _ = fs4::FileExt::unlock(&self.0);
    }
}
impl ProjectWorktreeLock {
    fn acquire(id: &str, exclusive: bool) -> Result<Self, String> {
        crate::zufe_thesis::library::validate_id(id)?;
        let locks = crate::zufe_thesis::library::data()?.join("project-worktree-locks");
        std::fs::create_dir_all(&locks).map_err(|e| e.to_string())?;
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(locks.join(format!("{id}.lock")))
            .map_err(|e| e.to_string())?;
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            let result = if exclusive {
                fs4::FileExt::try_lock(&file)
            } else {
                fs4::FileExt::try_lock_shared(&file)
            };
            match result {
                Ok(()) => return Ok(Self(file)),
                Err(fs4::TryLockError::WouldBlock) if Instant::now() < deadline => {
                    std::thread::sleep(Duration::from_millis(10))
                }
                Err(fs4::TryLockError::WouldBlock) => return Err("论文正在保存，请稍后重试".into()),
                Err(fs4::TryLockError::Error(e)) => return Err(e.to_string()),
            }
        }
    }
    pub fn shared(id: &str) -> Result<Self, String> {
        Self::acquire(id, false)
    }
    pub fn exclusive(id: &str) -> Result<Self, String> {
        Self::acquire(id, true)
    }
}
