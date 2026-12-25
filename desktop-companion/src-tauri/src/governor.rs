use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

pub const DOUBLE_ESC_WINDOW: Duration = Duration::from_millis(600);

pub const HIGH_RISK_ACTIONS: &[&str] = &[
    "send_message",
    "delete_item",
    "purchase",
    "shell_exec",
    "file_write",
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CapabilityMode {
    BrowserSandbox,
    SidecarLive,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionRisk {
    pub risk_level: String,
    pub requires_approval: bool,
    pub reason: String,
}

pub fn evaluate_action_risk(action_type: &str) -> ActionRisk {
    match action_type {
        "purchase" => ActionRisk {
            risk_level: "CRITICAL".to_string(),
            requires_approval: true,
            reason: "Financial / purchase actions always pause for explicit confirmation.".to_string(),
        },
        "delete_item" => ActionRisk {
            risk_level: "CRITICAL".to_string(),
            requires_approval: true,
            reason: "Destructive delete actions always pause for explicit confirmation.".to_string(),
        },
        "shell_exec" => ActionRisk {
            risk_level: "CRITICAL".to_string(),
            requires_approval: true,
            reason: "Shell commands are halted until explicitly approved by the operator.".to_string(),
        },
        "file_write" => ActionRisk {
            risk_level: "HIGH".to_string(),
            requires_approval: true,
            reason: "File write actions pause for explicit confirmation.".to_string(),
        },
        "send_message" => ActionRisk {
            risk_level: "HIGH".to_string(),
            requires_approval: true,
            reason: "Outbound send actions pause for confirmation.".to_string(),
        },
        "click" | "type_text" => ActionRisk {
            risk_level: "MEDIUM".to_string(),
            requires_approval: false,
            reason: "Interactive input logged to SQLite audit history.".to_string(),
        },
        _ => ActionRisk {
            risk_level: "LOW".to_string(),
            requires_approval: false,
            reason: "Non-destructive context observation.".to_string(),
        },
    }
}

pub fn negotiate_mode(is_paired: bool) -> CapabilityMode {
    if is_paired {
        CapabilityMode::SidecarLive
    } else {
        CapabilityMode::BrowserSandbox
    }
}

/// Tracks Escape key presses and triggers when pressed twice within 600ms.
#[derive(Default)]
pub struct DoubleEscDetector {
    last_press: Option<Instant>,
}

impl DoubleEscDetector {
    pub fn record_press(&mut self, now: Instant) -> bool {
        if let Some(prev) = self.last_press {
            if now.duration_since(prev) <= DOUBLE_ESC_WINDOW {
                self.last_press = None;
                return true;
            }
        }
        self.last_press = Some(now);
        false
    }

    pub fn reset(&mut self) {
        self.last_press = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hitl_gates_all_high_risk_actions() {
        for action in HIGH_RISK_ACTIONS {
            assert!(evaluate_action_risk(action).requires_approval, "must gate {action}");
        }
        assert!(!evaluate_action_risk("read_screen").requires_approval);
    }

    #[test]
    fn double_esc_triggers_within_600ms_only() {
        let mut detector = DoubleEscDetector::default();
        let t0 = Instant::now();
        assert!(!detector.record_press(t0));
        assert!(detector.record_press(t0 + Duration::from_millis(450)));

        // Too slow -> does not trigger
        assert!(!detector.record_press(t0 + Duration::from_millis(1000)));
        assert!(!detector.record_press(t0 + Duration::from_millis(1700)));
    }

    #[test]
    fn negotiates_capability_mode_honestly() {
        assert_eq!(negotiate_mode(false), CapabilityMode::BrowserSandbox);
        assert_eq!(negotiate_mode(true), CapabilityMode::SidecarLive);
    }
}
