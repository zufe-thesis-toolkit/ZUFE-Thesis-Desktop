//! A document revision alone does not identify a rendering: changing the font
//! directory changes its layout without editing the document.
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PreviewIdentity {
    pub revision: u64,
    pub font_generation: u64,
}

impl PreviewIdentity {
    pub fn new(revision: u64, font_generation: u64) -> Self {
        Self {
            revision,
            font_generation,
        }
    }

    pub fn is_current(self, revision: Option<u64>, font_generation: u64) -> bool {
        revision == Some(self.revision) && font_generation == self.font_generation
    }
}

#[derive(Default)]
pub struct PreviewCache(HashMap<String, (PreviewIdentity, Vec<u8>)>);

impl PreviewCache {
    pub fn get(&self, project_id: &str, identity: PreviewIdentity) -> Option<Vec<u8>> {
        self.0
            .get(project_id)
            .filter(|(actual, _)| *actual == identity)
            .map(|(_, bytes)| bytes.clone())
    }

    /// Check the live identity at publication, not merely when export started.
    /// The key remains attached to the bytes even if fonts change immediately
    /// afterwards, so an old completion cannot become a new-font cache hit.
    pub fn publish(
        &mut self,
        project_id: String,
        identity: PreviewIdentity,
        latest_revision: Option<u64>,
        font_generation: u64,
        bytes: Vec<u8>,
    ) -> bool {
        if !identity.is_current(latest_revision, font_generation) {
            return false;
        }
        self.0.insert(project_id, (identity, bytes));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changing_fonts_invalidates_pdf_without_a_document_edit() {
        let mut cache = PreviewCache::default();
        let previous = PreviewIdentity::new(12, 1);
        let current = PreviewIdentity::new(12, 2);
        assert!(cache.publish("paper".into(), previous, Some(12), 1, b"font A".to_vec()));
        assert_eq!(cache.get("paper", previous), Some(b"font A".to_vec()));
        assert_eq!(cache.get("paper", current), None);
        assert!(cache.publish("paper".into(), current, Some(12), 2, b"font B".to_vec()));
        assert_eq!(cache.get("paper", current), Some(b"font B".to_vec()));
    }

    #[test]
    fn late_old_font_export_cannot_overwrite_the_new_font_pdf() {
        let mut cache = PreviewCache::default();
        let previous = PreviewIdentity::new(12, 1);
        let current = PreviewIdentity::new(12, 2);
        assert!(cache.publish("paper".into(), current, Some(12), 2, b"font B".to_vec()));
        assert!(!cache.publish("paper".into(), previous, Some(12), 2, b"late A".to_vec()));
        assert_eq!(cache.get("paper", current), Some(b"font B".to_vec()));
        assert_eq!(cache.get("paper", previous), None);
    }

    #[test]
    fn in_flight_export_checks_font_generation_after_waiting_to_publish() {
        use std::sync::{
            atomic::{AtomicU64, Ordering},
            Arc, Barrier, Mutex,
        };
        let cache = Arc::new(Mutex::new(PreviewCache::default()));
        let generation = Arc::new(AtomicU64::new(1));
        let finished_export = Arc::new(Barrier::new(2));
        let publish_export = Arc::new(Barrier::new(2));
        let old = {
            let cache = Arc::clone(&cache);
            let generation = Arc::clone(&generation);
            let finished_export = Arc::clone(&finished_export);
            let publish_export = Arc::clone(&publish_export);
            std::thread::spawn(move || {
                let identity = PreviewIdentity::new(12, generation.load(Ordering::Acquire));
                finished_export.wait();
                publish_export.wait();
                cache.lock().unwrap().publish(
                    "paper".into(),
                    identity,
                    Some(12),
                    generation.load(Ordering::Acquire),
                    b"late old PDF".to_vec(),
                )
            })
        };
        finished_export.wait();
        generation.store(2, Ordering::Release);
        let current = PreviewIdentity::new(12, 2);
        assert!(cache.lock().unwrap().publish(
            "paper".into(),
            current,
            Some(12),
            2,
            b"new PDF".to_vec(),
        ));
        publish_export.wait();
        assert!(!old.join().unwrap());
        assert_eq!(
            cache.lock().unwrap().get("paper", current),
            Some(b"new PDF".to_vec())
        );
    }

    #[test]
    fn revision_cancellation_and_project_isolation_still_apply() {
        let mut cache = PreviewCache::default();
        let identity = PreviewIdentity::new(12, 2);
        assert!(!cache.publish("paper".into(), identity, Some(13), 2, vec![1]));
        assert!(!cache.publish("paper".into(), identity, None, 2, vec![1]));
        assert!(cache.publish("paper".into(), identity, Some(12), 2, vec![2]));
        assert_eq!(cache.get("other", identity), None);
        assert_eq!(cache.get("paper", PreviewIdentity::new(13, 2)), None);
        // Reselecting the same path is a new font generation too (its bytes
        // may have changed); only that new render can populate its cache key.
        assert_eq!(cache.get("paper", PreviewIdentity::new(12, 3)), None);
    }
}
