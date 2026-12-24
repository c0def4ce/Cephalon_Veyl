// background.js - stores config and relays submit
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    if (msg?.type === "GET_CONFIG") {
      const cfg = await chrome.storage.local.get(["veylUrl","syncToken","platform","lastCapture","lastSubmit"]);
      sendResponse({ ok: true, cfg });
      return;
    }
    if (msg?.type === "SET_CONFIG") {
      await chrome.storage.local.set(msg.data || {});
      sendResponse({ ok: true });
      return;
    }
    if (msg?.type === "CAPTURED_PROFILE") {
      await chrome.storage.local.set({ lastCapture: msg.data });
      sendResponse({ ok: true });
      return;
    }
    if (msg?.type === "SUBMIT_PROFILE") {
      const cfg = await chrome.storage.local.get(["veylUrl","syncToken","platform","lastCapture"]);
      const veylUrl = String(msg.veylUrl || cfg.veylUrl || "https://cephalon-veyl.c0def4ce.workers.dev").replace(/\/+$/,"");
      const token = String(msg.syncToken || cfg.syncToken || "").trim();
      const capture = msg.capture || cfg.lastCapture;
      if (!token) { sendResponse({ ok:false, error:"Missing sync token." }); return; }
      if (!capture?.profilePayload) { sendResponse({ ok:false, error:"No captured profile. Open your Warframe profile page while logged in." }); return; }
      const body = {
        token,
        platform: msg.platform || cfg.platform || capture.platform || "pc",
        accountId: capture.accountId,
        source: "browser_companion",
        profile: capture.profilePayload
      };
      const res = await fetch(veylUrl + "/api/companion/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      const out = { ok: res.ok && data.ok !== false, status: res.status, data };
      await chrome.storage.local.set({ lastSubmit: { at: new Date().toISOString(), ...out } });
      sendResponse(out);
      return;
    }
    sendResponse({ ok:false, error:"Unknown message" });
  })().catch(e => sendResponse({ ok:false, error:String(e?.message||e) }));
  return true;
});
