# Cephalon Veyl Browser Companion

Lightweight Manifest V3 extension (Chrome/Edge) for connecting a Warframe account to Cephalon Veyl without copy/pasting profile JSON.

## What it does
- Captures the public Warframe profile payload when you visit Warframe.com while logged in.
- Sends the minimum required profile data to your Cephalon Veyl Worker using a short-lived sync token from the dashboard.
- Does **not** collect or transmit Warframe passwords, session cookies, XSRF tokens, or auth credentials.

## Install (unpacked)
1. Open `chrome://extensions` (or Edge extensions).
2. Enable Developer mode.
3. Click "Load unpacked" and select this `browser-companion/` folder.

## Use
1. Sign in to Cephalon Veyl dashboard and link/verify your Warframe account.
2. Generate a sync token in the dashboard (Progress Tracker / Account Sync).
3. Paste the token into the extension popup and click Save.
4. Click "Open Warframe.com" and sign in to Warframe.com.
5. Visit your profile page so the profile data loads.
6. Open the extension and click "Send to Veyl".

## Notes
- Server-side profile refresh may be blocked by upstream protections; browser-assisted sync remains available.
- The extension only reads profile responses on warframe.com pages; it does not modify game files or the game client.
