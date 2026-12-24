// content.js - injected on warframe.com pages
(() => {
  const SOURCE = "veyl-sync";

  function post(payload) {
    window.postMessage({ source: SOURCE, ...payload }, "*");
  }

  // Inject page-context hook to capture getProfileViewingData responses
  const script = document.createElement("script");
  script.textContent = `(() => {
    const SOURCE = ${JSON.stringify(SOURCE)};
    function emit(data){ try { window.postMessage({ source: SOURCE, type:'captured', data }, '*'); } catch {} }
    function tryCapture(url, bodyText) {
      try {
        const u = new URL(url, location.href);
        if (!/getProfileViewingData\.php/i.test(u.pathname)) return;
        const accountId = u.searchParams.get('playerId') || u.searchParams.get('accountId') || null;
        let profilePayload = null;
        try { profilePayload = JSON.parse(bodyText); } catch { return; }
        if (!profilePayload || typeof profilePayload !== 'object') return;
        emit({ accountId, profilePayload, url: u.toString(), platformHint: location.host.includes('ps4') ? 'psn' : location.host.includes('xb1') ? 'xbox' : location.host.includes('swi') ? 'switch' : location.host.includes('mob') ? 'mobile' : 'pc', capturedAt: new Date().toISOString() });
      } catch {}
    }
    const origFetch = window.fetch;
    window.fetch = async function(...args) {
      const res = await origFetch.apply(this, args);
      try {
        const req = args[0];
        const url = typeof req === 'string' ? req : (req && req.url) || '';
        if (/getProfileViewingData\.php/i.test(url)) {
          const clone = res.clone();
          clone.text().then(t => tryCapture(url, t)).catch(()=>{});
        }
      } catch {}
      return res;
    };
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function(method, url, ...rest) { this.__veylUrl = url; return origOpen.call(this, method, url, ...rest); };
    XMLHttpRequest.prototype.send = function(...args) {
      this.addEventListener('load', function() {
        try { if (this.__veylUrl && /getProfileViewingData\.php/i.test(String(this.__veylUrl))) tryCapture(this.__veylUrl, this.responseText); } catch {}
      });
      return origSend.apply(this, args);
    };
  })();`;
  (document.documentElement || document.head || document.body).appendChild(script);
  script.remove();

  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const msg = ev.data;
    if (!msg || msg.source !== SOURCE || msg.type !== "captured") return;
    const data = msg.data || {};
    if (!data.profilePayload) return;
    chrome.runtime.sendMessage({ type: "CAPTURED_PROFILE", data }, () => {});
    // also show a small in-page badge
    try {
      let badge = document.getElementById("veyl-sync-badge");
      if (!badge) {
        badge = document.createElement("div");
        badge.id = "veyl-sync-badge";
        badge.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:2147483647;background:#120000;color:#fff;border:1px solid #b30000;padding:8px 10px;font:12px/1.3 monospace;box-shadow:0 0 12px rgba(0,0,0,.6)";
        document.documentElement.appendChild(badge);
      }
      badge.textContent = "Cephalon Veyl: profile captured. Open extension to sync.";
    } catch {}
  });
})();
