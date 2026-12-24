const $ = (id) => document.getElementById(id);
const statusEl = $("status");
function setStatus(msg, ok) { statusEl.textContent = msg || ""; statusEl.className = "status " + (ok ? "ok" : ok === false ? "err" : ""); }

async function load() {
  const res = await chrome.runtime.sendMessage({ type: "GET_CONFIG" });
  const cfg = res?.cfg || {};
  $("veylUrl").value = cfg.veylUrl || "https://cephalon-veyl.c0def4ce.workers.dev";
  $("syncToken").value = cfg.syncToken || "";
  $("platform").value = cfg.platform || "pc";
  renderCapture(cfg.lastCapture);
  if (cfg.lastSubmit?.at) {
    setStatus((cfg.lastSubmit.ok ? "Last submit OK: " : "Last submit failed: ") + (cfg.lastSubmit.data?.message || cfg.lastSubmit.data?.error || cfg.lastSubmit.status || "") + " (" + cfg.lastSubmit.at + ")", !!cfg.lastSubmit.ok);
  }
}

function renderCapture(capture) {
  const el = $("captureStatus");
  if (!capture || !capture.profilePayload) { el.textContent = "None yet. Open your Warframe profile page while logged in."; return; }
  const p = capture.profilePayload?.Results?.[0] || capture.profilePayload?.results?.[0] || capture.profilePayload;
  const name = p?.DisplayName || p?.displayName || p?.PlayerName || "(unknown)";
  const mr = p?.PlayerLevel ?? p?.playerLevel ?? p?.MasteryRank ?? "?";
  el.textContent = `Captured ${name} (MR ${mr})\nAccount ID: ${capture.accountId || "(not detected)"}\nPlatform hint: ${capture.platformHint || "?"}\nAt: ${capture.capturedAt || ""}`;
}

$("save").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "SET_CONFIG", data: {
    veylUrl: $("veylUrl").value.trim(),
    syncToken: $("syncToken").value.trim(),
    platform: $("platform").value
  }});
  setStatus("Saved.", true);
});

$("openProfile").addEventListener("click", async () => {
  // Open warframe.com profile page; user must be logged in.
  await chrome.tabs.create({ url: "https://www.warframe.com/user" });
});

$("submit").addEventListener("click", async () => {
  setStatus("Submitting...", null);
  const veylUrl = $("veylUrl").value.trim();
  const syncToken = $("syncToken").value.trim();
  const platform = $("platform").value;
  await chrome.runtime.sendMessage({ type: "SET_CONFIG", data: { veylUrl, syncToken, platform } });
  const res = await chrome.runtime.sendMessage({ type: "SUBMIT_PROFILE", veylUrl, syncToken, platform });
  if (res?.ok) {
    const s = res.data?.summary || {};
    setStatus(`Synced: ${s.displayName || "account"} MR ${s.masteryRank ?? "?"}\nChanges: ${(res.data?.changes||[]).length}`, true);
  } else {
    setStatus("Failed: " + (res?.data?.error || res?.error || res?.status || "unknown"), false);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.lastCapture) renderCapture(changes.lastCapture.newValue);
});

load();
