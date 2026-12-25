pub mod capture;
pub mod governor;
pub mod pairing;
pub mod tray;

use capture::CaptureState;
use governor::{negotiate_mode, CapabilityMode, DoubleEscDetector};
use pairing::{
    validate_loopback_endpoint, HeartbeatPayload, HeartbeatResponse, KillSwitchResponse,
    PairCompletePayload, PairCompleteResponse, SIDECAR_TOKEN_HEADER,
};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};
use uuid::Uuid;

#[derive(Default)]
pub struct SidecarInner {
    pub endpoint: Option<String>,
    pub sidecar_token: Option<String>,
    pub device_id: Option<String>,
    pub device_name: String,
    pub session_id: Option<String>,
    pub kill_switch_active: bool,
    pub capture: CaptureState,
    pub esc_detector: DoubleEscDetector,
}

#[derive(Clone)]
pub struct SidecarState {
    pub inner: Arc<Mutex<SidecarInner>>,
    pub http: Client,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionSnapshot {
    pub paired: bool,
    pub endpoint: Option<String>,
    pub capability_mode: CapabilityMode,
    pub device_id: Option<String>,
    pub session_id: Option<String>,
    pub kill_switch_active: bool,
    pub capture: CaptureState,
}

fn snapshot_from(inner: &SidecarInner) -> CompanionSnapshot {
    let paired = inner.sidecar_token.is_some();
    CompanionSnapshot {
        paired,
        endpoint: inner.endpoint.clone(),
        capability_mode: negotiate_mode(paired),
        device_id: inner.device_id.clone(),
        session_id: inner.session_id.clone(),
        kill_switch_active: inner.kill_switch_active,
        capture: inner.capture.clone(),
    }
}

#[tauri::command]
fn get_companion_state(state: State<'_, SidecarState>) -> CompanionSnapshot {
    let inner = state.inner.lock().unwrap();
    snapshot_from(&inner)
}

#[tauri::command]
async fn pair_sidecar(
    state: State<'_, SidecarState>,
    endpoint: String,
    pairing_code: String,
    device_name: Option<String>,
) -> Result<CompanionSnapshot, String> {
    let validated_endpoint = validate_loopback_endpoint(&endpoint)?;
    let device_id = format!("rav_tauri_{}", Uuid::new_v4().simple());
    let name = device_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "RAVION Desktop Companion".to_string());

    let payload = PairCompletePayload {
        pairing_code: pairing_code.trim().to_uppercase(),
        device_id: device_id.clone(),
        device_name: name.clone(),
        runtime: "tauri".to_string(),
        capabilities: vec![
            "read_screen".into(),
            "focus_window".into(),
            "click".into(),
            "type_text".into(),
            "hitl_gate".into(),
            "kill_switch".into(),
        ],
    };

    let url = format!("{validated_endpoint}/api/desktop-companion/pair/complete");
    let res = state
        .http
        .post(&url)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Loopback pairing failed: {e}"))?;

    if !res.status().is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(format!("Pairing rejected: {body}"));
    }

    let parsed: PairCompleteResponse = res
        .json()
        .await
        .map_err(|e| format!("Invalid pairing response: {e}"))?;

    let mut inner = state.inner.lock().unwrap();
    inner.endpoint = Some(validated_endpoint);
    inner.sidecar_token = Some(parsed.sidecar_token);
    inner.device_id = Some(parsed.paired_device.device_id);
    inner.device_name = name;
    inner.session_id = Some(parsed.paired_device.session_id);
    inner.kill_switch_active = parsed.kill_switch_active;
    Ok(snapshot_from(&inner))
}

#[tauri::command]
async fn disconnect_sidecar(state: State<'_, SidecarState>) -> Result<CompanionSnapshot, String> {
    let (endpoint, token) = {
        let mut inner = state.inner.lock().unwrap();
        inner.capture.teardown();
        let ep = inner.endpoint.take();
        let tk = inner.sidecar_token.take();
        inner.device_id = None;
        inner.session_id = None;
        (ep, tk)
    };

    if let (Some(ep), Some(tk)) = (endpoint, token) {
        let url = format!("{ep}/api/desktop-companion/pair/disconnect");
        let _ = state
            .http
            .post(&url)
            .header(SIDECAR_TOKEN_HEADER, tk)
            .send()
            .await;
    }

    let inner = state.inner.lock().unwrap();
    Ok(snapshot_from(&inner))
}

#[tauri::command]
async fn set_capture_state(
    state: State<'_, SidecarState>,
    active: bool,
    app_name: Option<String>,
    window_title: Option<String>,
) -> Result<CompanionSnapshot, String> {
    let (endpoint, token, payload) = {
        let mut inner = state.inner.lock().unwrap();
        if active && inner.kill_switch_active {
            return Err("Capture blocked while Kill Switch is active.".to_string());
        }
        if active {
            inner.capture.start(app_name, window_title);
        } else {
            inner.capture.teardown();
        }
        (
            inner.endpoint.clone(),
            inner.sidecar_token.clone(),
            HeartbeatPayload {
                capture_active: inner.capture.recording_active,
                active_app_name: Some(inner.capture.app_name.clone()),
                active_window_title: Some(inner.capture.window_title.clone()),
            },
        )
    };

    if let (Some(ep), Some(tk)) = (endpoint, token) {
        let url = format!("{ep}/api/desktop-companion/pair/heartbeat");
        let res = state
            .http
            .post(&url)
            .header(SIDECAR_TOKEN_HEADER, tk)
            .json(&payload)
            .send()
            .await;
        if let Ok(r) = res {
            if let Ok(hb) = r.json::<HeartbeatResponse>().await {
                if !hb.capture_allowed {
                    let mut inner = state.inner.lock().unwrap();
                    inner.kill_switch_active = hb.kill_switch_active;
                    inner.capture.teardown();
                }
            }
        }
    }

    let inner = state.inner.lock().unwrap();
    Ok(snapshot_from(&inner))
}

#[tauri::command]
async fn submit_action(
    state: State<'_, SidecarState>,
    action_type: String,
    target_summary: String,
) -> Result<serde_json::Value, String> {
    let (endpoint, token, app_name, window_title) = {
        let inner = state.inner.lock().unwrap();
        (
            inner.endpoint.clone().ok_or("Sidecar is not paired.")?,
            inner.sidecar_token.clone().ok_or("Sidecar is not paired.")?,
            inner.capture.app_name.clone(),
            inner.capture.window_title.clone(),
        )
    };

    let url = format!("{endpoint}/api/desktop-companion/actions");
    let res = state
        .http
        .post(&url)
        .header(SIDECAR_TOKEN_HEADER, token)
        .json(&json!({
            "actionType": action_type,
            "targetSummary": target_summary,
            "appName": app_name,
            "windowTitle": window_title,
        }))
        .send()
        .await
        .map_err(|e| format!("Action dispatch failed: {e}"))?;

    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid action response: {e}"))
}

#[tauri::command]
async fn decide_action(
    state: State<'_, SidecarState>,
    action_id: String,
    decision: String,
) -> Result<serde_json::Value, String> {
    let (endpoint, token) = {
        let inner = state.inner.lock().unwrap();
        (
            inner.endpoint.clone().ok_or("Sidecar is not paired.")?,
            inner.sidecar_token.clone().ok_or("Sidecar is not paired.")?,
        )
    };

    let url = format!("{endpoint}/api/desktop-companion/actions/{action_id}/decide");
    let res = state
        .http
        .post(&url)
        .header(SIDECAR_TOKEN_HEADER, token)
        .json(&json!({ "decision": decision }))
        .send()
        .await
        .map_err(|e| format!("Decision failed: {e}"))?;

    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid decision response: {e}"))
}

#[tauri::command]
async fn trigger_kill_switch(
    state: State<'_, SidecarState>,
    reason: Option<String>,
) -> Result<serde_json::Value, String> {
    let (endpoint, token) = {
        let mut inner = state.inner.lock().unwrap();
        inner.kill_switch_active = true;
        inner.capture.teardown();
        (inner.endpoint.clone(), inner.sidecar_token.clone())
    };

    let msg = reason.unwrap_or_else(|| "Operator activated instant abort (Double-Esc).".into());
    if let (Some(ep), Some(tk)) = (endpoint, token) {
        let url = format!("{ep}/api/desktop-companion/kill-switch");
        let res = state
            .http
            .post(&url)
            .header(SIDECAR_TOKEN_HEADER, tk)
            .json(&json!({ "active": true, "reason": msg }))
            .send()
            .await
            .map_err(|e| format!("Kill switch sync failed: {e}"))?;
        let parsed: KillSwitchResponse = res
            .json()
            .await
            .map_err(|e| format!("Invalid kill switch response: {e}"))?;
        return Ok(json!({
            "active": parsed.active,
            "cancelledCount": parsed.cancelled_count.unwrap_or(0),
            "badge": parsed.badge.unwrap_or_else(|| "BLOCKED".into())
        }));
    }

    Ok(json!({ "active": true, "cancelledCount": 0, "badge": "BLOCKED" }))
}

#[tauri::command]
async fn reset_kill_switch(state: State<'_, SidecarState>) -> Result<CompanionSnapshot, String> {
    let (endpoint, token) = {
        let mut inner = state.inner.lock().unwrap();
        inner.kill_switch_active = false;
        (inner.endpoint.clone(), inner.sidecar_token.clone())
    };

    if let (Some(ep), Some(tk)) = (endpoint, token) {
        let url = format!("{ep}/api/desktop-companion/kill-switch");
        let _ = state
            .http
            .post(&url)
            .header(SIDECAR_TOKEN_HEADER, tk)
            .json(&json!({ "active": false }))
            .send()
            .await;
    }

    let inner = state.inner.lock().unwrap();
    Ok(snapshot_from(&inner))
}

#[tauri::command]
async fn refresh_audit(state: State<'_, SidecarState>) -> Result<serde_json::Value, String> {
    let (endpoint, token) = {
        let inner = state.inner.lock().unwrap();
        (
            inner.endpoint.clone().ok_or("Sidecar is not paired.")?,
            inner.sidecar_token.clone().ok_or("Sidecar is not paired.")?,
        )
    };

    let url = format!("{endpoint}/api/desktop-companion/audit?limit=40");
    let res = state
        .http
        .get(&url)
        .header(SIDECAR_TOKEN_HEADER, token)
        .send()
        .await
        .map_err(|e| format!("Audit sync failed: {e}"))?;

    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid audit response: {e}"))
}

fn spawn_heartbeat_loop(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(20));
        loop {
            interval.tick().await;
            let state = app.state::<SidecarState>();
            let (ep, tk, payload) = {
                let inner = state.inner.lock().unwrap();
                match (&inner.endpoint, &inner.sidecar_token) {
                    (Some(ep), Some(tk)) => (
                        ep.clone(),
                        tk.clone(),
                        HeartbeatPayload {
                            capture_active: inner.capture.recording_active,
                            active_app_name: Some(inner.capture.app_name.clone()),
                            active_window_title: Some(inner.capture.window_title.clone()),
                        },
                    ),
                    _ => continue,
                }
            };

            let url = format!("{ep}/api/desktop-companion/pair/heartbeat");
            if let Ok(res) = state
                .http
                .post(&url)
                .header(SIDECAR_TOKEN_HEADER, tk)
                .json(&payload)
                .send()
                .await
            {
                if let Ok(hb) = res.json::<HeartbeatResponse>().await {
                    let mut inner = state.inner.lock().unwrap();
                    inner.kill_switch_active = hb.kill_switch_active;
                    if !hb.capture_allowed {
                        inner.capture.teardown();
                        let _ = app.emit("ravion://stop-capture", ());
                    }
                }
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_state = SidecarState {
        inner: Arc::new(Mutex::new(SidecarInner {
            device_name: "RAVION Desktop Companion".into(),
            ..Default::default()
        })),
        http: Client::builder()
            .build()
            .expect("Failed to initialize loopback HTTP client"),
    };

    tauri::Builder::default()
        .manage(sidecar_state.clone())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed && shortcut.matches(tauri_plugin_global_shortcut::Modifiers::empty(), Code::Escape) {
                        let triggered = {
                            let state = app.state::<SidecarState>();
                            let mut inner = state.inner.lock().unwrap();
                            let hit = inner.esc_detector.record_press(Instant::now());
                            if hit {
                                inner.kill_switch_active = true;
                                inner.capture.teardown();
                            }
                            hit
                        };
                        if triggered {
                            let _ = app.emit("ravion://kill-switch-triggered", "Global Double-Esc hotkey");
                        }
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let esc_shortcut = Shortcut::new(None, Code::Escape);
            let _ = app.global_shortcut().register(esc_shortcut);
            tray::build_system_tray(app.handle())?;
            spawn_heartbeat_loop(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_companion_state,
            pair_sidecar,
            disconnect_sidecar,
            set_capture_state,
            submit_action,
            decide_action,
            trigger_kill_switch,
            reset_kill_switch,
            refresh_audit,
        ])
        .run(tauri::generate_context!())
        .expect("error while running RAVION Desktop Companion");
}
