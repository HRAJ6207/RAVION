# RAVION Desktop Companion (Standalone Tauri v2 Sidecar)

> White-labeled local-first companion sidecar for **RAVION / RIVO / RIVA** (Creator & Founder: **HR.Himanshu**). Pairs strictly over loopback (`127.0.0.1` / `[::1]`) with `/api/desktop-companion/*`.

## Features

1. **Loopback Pairing & Per-User Session Binding**
   - Generate a one-time pairing code (`XXXX-XXXX`, 5-min TTL) in RAVION under **Automations → Desktop Control** (Developer Controls enabled).
   - Companion exchanges the code over `http://127.0.0.1:3000/api/desktop-companion/pair/complete` (non-loopback requests return `403`).
   - Receives a high-entropy `x-ravion-sidecar-token` bound strictly to the signed-in user and session (stored server-side as a SHA-256 hash). Unauthenticated or stale calls return `401`.

2. **OS-Level Kill Switch (`Double-Esc` + Tray Stop Button)**
   - Global shortcut listens for **`Escape` pressed twice within 600ms**, plus a system tray **`Stop — Kill Switch (Esc×2)`** menu button.
   - Immediately stops capture, cancels all queued `PENDING_APPROVAL` actions in SQLite (`approval_status = 'KILLED'`), and logs `BLOCKED` to `desktop_action_audit_logs`.

3. **Governed Executor Contract & Capability Negotiation**
   - Server authoritatively negotiates `sidecar_live` (when a valid loopback sidecar session is active) vs. `browser_sandbox` (when unpaired or in browser preview).
   - High-risk actions (`send_message`, `delete_item`, `purchase`, `shell_exec`, `file_write`) **always** pause for explicit confirmation (`202 PENDING_APPROVAL`).

4. **Opt-In Capture, Active-Window Overlay & Clean Teardown**
   - Displays a persistent pulsing **`RECORDING ACTIVE`** indicator whenever opt-in capture is running.
   - Reports active-app and window-title metadata on heartbeat.
   - Cleanly clears capture and revokes the session token on Disconnect, Tray Quit, or Kill Switch.

## Paired Loopback Endpoints
- `POST /api/desktop-companion/pair/init` (authenticated web user — issues one-time code)
- `POST /api/desktop-companion/pair/complete` (loopback-only — exchanges code for `sidecarToken`)
- `POST /api/desktop-companion/pair/heartbeat` (loopback + `x-ravion-sidecar-token`)
- `POST /api/desktop-companion/pair/disconnect` (clean teardown, reverts to `browser_sandbox`)
- `GET  /api/desktop-companion/status`
- `POST /api/desktop-companion/actions`
- `POST /api/desktop-companion/actions/:actionId/decide`
- `POST /api/desktop-companion/kill-switch`
- `GET  /api/desktop-companion/audit`

## Exact Run / Build / Test Commands

### Prerequisites (for native Tauri v2 desktop binary)
- Node.js 20+
- Rust (`rustup`) & platform WebView toolchain (Windows WebView2 / macOS Xcode CLT / Linux `libwebkit2gtk-4.1-dev` + `libayatana-appindicator3-dev`)

### Standalone Tauri v2 Sidecar
```bash
# Install Tauri CLI
npm --prefix desktop-companion install

# Run Rust unit tests (loopback guard, HITL gate, Double-Esc, capture teardown)
npm --prefix desktop-companion run test:rust

# Type-check Rust crate
npm --prefix desktop-companion run check

# Launch sidecar in development mode
npm --prefix desktop-companion run dev

# Build native release installer / binary
npm --prefix desktop-companion run build
```

### Paired Web App & Server Protocol Tests (runs without Rust)
```bash
# Start RAVION server on loopback port 3000
npm run dev

# Run TypeScript, lint, build & Vitest suite (includes pairing, kill switch & audit tests)
npx tsc --noEmit && npm run lint && npm run build && npx vitest run
```
