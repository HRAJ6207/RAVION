use serde::{Deserialize, Serialize};

pub const SIDECAR_TOKEN_HEADER: &str = "x-ravion-sidecar-token";

/// Ensures sidecar pairing and session tokens ONLY ever travel over loopback.
pub fn validate_loopback_endpoint(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let without_scheme = trimmed
        .strip_prefix("http://")
        .ok_or_else(|| "Sidecar endpoint must use http:// on loopback.".to_string())?;
    let host_port = without_scheme
        .split('/')
        .next()
        .unwrap_or("");
    let is_loopback = host_port.starts_with("127.0.0.1:")
        || host_port == "127.0.0.1"
        || host_port.starts_with("[::1]:")
        || host_port == "[::1]"
        || host_port.starts_with("localhost:")
        || host_port == "localhost";

    if !is_loopback {
        return Err(
            "Refusing non-loopback endpoint. Pair only with 127.0.0.1, [::1], or localhost."
                .to_string(),
        );
    }
    Ok(trimmed.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairCompletePayload {
    pub pairing_code: String,
    pub device_id: String,
    pub device_name: String,
    pub runtime: String,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairedDeviceMeta {
    pub device_id: String,
    pub device_name: String,
    pub runtime: String,
    pub capability_mode: String,
    pub session_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PairCompleteResponse {
    pub success: bool,
    pub sidecar_token: String,
    pub capability_mode: String,
    pub sidecar_runtime: String,
    pub os_input_available: bool,
    pub kill_switch_active: bool,
    pub paired_device: PairedDeviceMeta,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartbeatPayload {
    pub capture_active: bool,
    pub active_app_name: Option<String>,
    pub active_window_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeartbeatResponse {
    pub ok: bool,
    pub kill_switch_active: bool,
    pub capture_allowed: bool,
    pub pending_action_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KillSwitchResponse {
    pub active: bool,
    pub cancelled_count: Option<u64>,
    pub badge: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_loopback_hosts_only() {
        assert!(validate_loopback_endpoint("http://127.0.0.1:3000").is_ok());
        assert!(validate_loopback_endpoint("http://[::1]:3000/").is_ok());
        assert!(validate_loopback_endpoint("http://localhost:3000").is_ok());

        assert!(validate_loopback_endpoint("https://example.com").is_err());
        assert!(validate_loopback_endpoint("http://192.168.1.10:3000").is_err());
        assert!(validate_loopback_endpoint("http://127.0.0.1.attacker.test:3000").is_err());
    }
}
