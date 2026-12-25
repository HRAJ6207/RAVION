use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureState {
    pub recording_active: bool,
    pub app_name: String,
    pub window_title: String,
    pub updated_at_ms: u64,
}

impl Default for CaptureState {
    fn default() -> Self {
        Self {
            recording_active: false,
            app_name: "Idle (No capture active)".to_string(),
            window_title: "RAVION Desktop Companion".to_string(),
            updated_at_ms: now_ms(),
        }
    }
}

impl CaptureState {
    pub fn start(&mut self, app_name: Option<String>, window_title: Option<String>) {
        self.recording_active = true;
        if let Some(app) = app_name.filter(|s| !s.trim().is_empty()) {
            self.app_name = app.trim().chars().take(100).collect();
        }
        if let Some(title) = window_title.filter(|s| !s.trim().is_empty()) {
            self.window_title = title.trim().chars().take(160).collect();
        }
        self.updated_at_ms = now_ms();
    }

    pub fn teardown(&mut self) {
        self.recording_active = false;
        self.app_name = "Idle (Capture stopped)".to_string();
        self.window_title = "Disconnected / Standby".to_string();
        self.updated_at_ms = now_ms();
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_teardown_clears_recording_flag() {
        let mut cap = CaptureState::default();
        assert!(!cap.recording_active);
        cap.start(Some("Code Editor".into()), Some("workspace.rs".into()));
        assert!(cap.recording_active);
        assert_eq!(cap.app_name, "Code Editor");
        cap.teardown();
        assert!(!cap.recording_active);
        assert_eq!(cap.window_title, "Disconnected / Standby");
    }
}
