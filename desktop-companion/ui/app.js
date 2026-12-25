/* RAVION Desktop Companion UI — zero external dependencies, strict white-label */
(function () {
  const tauri = window.__TAURI__;
  const invoke = tauri?.core?.invoke;
  const listen = tauri?.event?.listen;

  const $ = (id) => document.getElementById(id);
  const modeBadge = $('modeBadge');
  const recordBadge = $('recordBadge');
  const statusBanner = $('statusBanner');
  const bindingMeta = $('bindingMeta');
  const captureMeta = $('captureMeta');
  const pairBtn = $('pairBtn');
  const disconnectBtn = $('disconnectBtn');
  const startCapBtn = $('startCapBtn');
  const stopCapBtn = $('stopCapBtn');
  const dispatchBtn = $('dispatchBtn');
  const killBtn = $('killBtn');
  const resetKillBtn = $('resetKillBtn');
  const refreshAuditBtn = $('refreshAuditBtn');
  const auditCount = $('auditCount');
  const auditList = $('auditList');

  let lastEsc = 0;

  function showBanner(msg) {
    statusBanner.textContent = msg;
    statusBanner.classList.remove('hidden');
  }

  function clearEl(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function badgeClass(badge) {
    if (badge === 'LIVE') return 'badge badge-live';
    if (badge === 'BLOCKED') return 'badge badge-blocked';
    return 'badge badge-sandbox';
  }

  function renderState(snap) {
    if (!snap) return;
    const isPaired = Boolean(snap.paired);
    const isLive = snap.capabilityMode === 'sidecar_live';
    modeBadge.textContent = isLive ? 'SIDECAR_LIVE' : 'BROWSER_SANDBOX';
    modeBadge.className = isLive ? 'badge badge-live' : 'badge badge-sandbox';

    disconnectBtn.disabled = !isPaired;
    dispatchBtn.disabled = !isPaired;
    refreshAuditBtn.disabled = !isPaired;

    bindingMeta.textContent = isPaired
      ? `Paired (${snap.deviceId}) · Session ${snap.sessionId}`
      : 'Not paired. Calls remain unauthenticated until paired.';

    const rec = Boolean(snap.capture?.recordingActive);
    recordBadge.classList.toggle('hidden', !rec);
    startCapBtn.disabled = rec || Boolean(snap.killSwitchActive);
    stopCapBtn.disabled = !rec;
    captureMeta.textContent = rec
      ? `Recording: ${snap.capture.appName} — ${snap.capture.windowTitle}`
      : 'Standby — no screen capture active.';

    killBtn.classList.toggle('hidden', Boolean(snap.killSwitchActive));
    resetKillBtn.classList.toggle('hidden', !snap.killSwitchActive);
  }

  function renderAudit(logs) {
    const items = Array.isArray(logs) ? logs : [];
    auditCount.textContent = String(items.length);
    clearEl(auditList);
    if (items.length === 0) {
      const p = document.createElement('p');
      p.className = 'meta';
      p.textContent = 'No desktop companion actions logged yet.';
      auditList.appendChild(p);
      return;
    }

    items.forEach((entry) => {
      const card = document.createElement('div');
      card.className = 'audit-item';

      const info = document.createElement('div');
      const head = document.createElement('div');
      head.className = 'row';

      const title = document.createElement('strong');
      title.textContent = String(entry.actionType || 'action');
      head.appendChild(title);

      const badge = document.createElement('span');
      badge.className = badgeClass(entry.executionBadge);
      badge.textContent = String(entry.executionBadge || 'SIMULATED');
      head.appendChild(badge);

      const status = document.createElement('span');
      status.className = 'meta';
      status.textContent = `${entry.riskLevel} · ${entry.approvalStatus}`;
      head.appendChild(status);

      const summary = document.createElement('p');
      summary.className = 'meta';
      summary.textContent = String(entry.targetSummary || '');

      info.appendChild(head);
      info.appendChild(summary);
      card.appendChild(info);

      if (entry.approvalStatus === 'PENDING_APPROVAL' && invoke) {
        const actions = document.createElement('div');
        actions.className = 'row';

        const approve = document.createElement('button');
        approve.className = 'btn btn-primary btn-sm';
        approve.textContent = 'Approve';
        approve.onclick = async () => {
          try {
            await invoke('decide_action', { actionId: entry.id, decision: 'approve' });
            await loadAudit();
          } catch (err) {
            showBanner(String(err));
          }
        };

        const deny = document.createElement('button');
        deny.className = 'btn btn-danger btn-sm';
        deny.textContent = 'Deny';
        deny.onclick = async () => {
          try {
            await invoke('decide_action', { actionId: entry.id, decision: 'deny' });
            await loadAudit();
          } catch (err) {
            showBanner(String(err));
          }
        };

        actions.appendChild(approve);
        actions.appendChild(deny);
        card.appendChild(actions);
      }

      auditList.appendChild(card);
    });
  }

  async function loadAudit() {
    if (!invoke) return;
    try {
      const res = await invoke('refresh_audit');
      renderAudit(res?.logs || []);
    } catch (err) {
      showBanner(String(err));
    }
  }

  async function syncState() {
    if (!invoke) {
      showBanner('Standalone companion shell not attached. Run inside the desktop launcher.');
      return;
    }
    try {
      const snap = await invoke('get_companion_state');
      renderState(snap);
      if (snap?.paired) await loadAudit();
    } catch (err) {
      showBanner(String(err));
    }
  }

  async function engageKillSwitch(reason) {
    if (!invoke) return;
    try {
      const res = await invoke('trigger_kill_switch', { reason });
      showBanner(`Kill Switch ENGAGED (${res.cancelledCount || 0} queued cancelled, logged BLOCKED).`);
      await syncState();
    } catch (err) {
      showBanner(String(err));
    }
  }

  pairBtn.onclick = async () => {
    if (!invoke) return;
    try {
      const snap = await invoke('pair_sidecar', {
        endpoint: $('endpointInput').value,
        pairingCode: $('codeInput').value,
        deviceName: $('deviceInput').value,
      });
      renderState(snap);
      showBanner('Paired over loopback. Capability mode negotiated: SIDECAR_LIVE.');
      await loadAudit();
    } catch (err) {
      showBanner(String(err));
    }
  };

  disconnectBtn.onclick = async () => {
    if (!invoke) return;
    try {
      const snap = await invoke('disconnect_sidecar');
      renderState(snap);
      renderAudit([]);
      showBanner('Disconnected cleanly. Capture stopped and session reverted to BROWSER_SANDBOX.');
    } catch (err) {
      showBanner(String(err));
    }
  };

  startCapBtn.onclick = async () => {
    if (!invoke) return;
    try {
      const snap = await invoke('set_capture_state', {
        active: true,
        appName: $('appNameInput').value,
        windowTitle: $('windowTitleInput').value,
      });
      renderState(snap);
      showBanner('Opt-in capture active. Recording badge is visible.');
    } catch (err) {
      showBanner(String(err));
    }
  };

  stopCapBtn.onclick = async () => {
    if (!invoke) return;
    try {
      const snap = await invoke('set_capture_state', { active: false });
      renderState(snap);
      showBanner('Capture stopped cleanly.');
    } catch (err) {
      showBanner(String(err));
    }
  };

  dispatchBtn.onclick = async () => {
    if (!invoke) return;
    try {
      const res = await invoke('submit_action', {
        actionType: $('actionType').value,
        targetSummary: $('targetSummary').value,
      });
      if (res?.action?.approvalStatus === 'PENDING_APPROVAL') {
        showBanner('Paused for HITL confirmation. Approve or Deny in audit history below.');
      } else if (res?.action?.executionBadge === 'BLOCKED') {
        showBanner('Action BLOCKED by active Kill Switch.');
      } else {
        showBanner(`Action logged: ${res?.action?.executionBadge || 'SIMULATED'}.`);
      }
      await loadAudit();
    } catch (err) {
      showBanner(String(err));
    }
  };

  killBtn.onclick = () => engageKillSwitch('Companion Stop button');
  resetKillBtn.onclick = async () => {
    if (!invoke) return;
    try {
      const snap = await invoke('reset_kill_switch');
      renderState(snap);
      showBanner('Kill Switch cleared.');
    } catch (err) {
      showBanner(String(err));
    }
  };
  refreshAuditBtn.onclick = loadAudit;

  // Fallback Double-Esc listener while focused inside companion window
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const now = Date.now();
    if (now - lastEsc <= 600) {
      lastEsc = 0;
      void engageKillSwitch('Double-Esc hotkey');
    } else {
      lastEsc = now;
    }
  });

  if (listen) {
    listen('ravion://kill-switch-triggered', (event) => {
      void engageKillSwitch(String(event?.payload || 'Global Double-Esc hotkey'));
    });
    listen('ravion://stop-capture', () => {
      void syncState();
    });
    listen('ravion://disconnect-and-quit', () => {
      if (invoke) void invoke('disconnect_sidecar');
    });
  }

  void syncState();
})();
