# CEPHALON VEYL Rich Presence

Shows this card on the Discord account signed in to the Discord desktop app on this computer:

> **Listening to Cephalon Veyl**  
> **Monitoring the Origin System**  
> Please disregard the screaming. Everything is fine.  
> Access Orbiter

## Why this is not the C++ file

`c++_for_rich_presence.txt` is a Discord **Social SDK** snippet. The Social SDK needs the
C++ SDK, a compiler, CMake, and a Discord OAuth token with Social SDK scopes. None of
that is required for Rich Presence.

This folder is a zero-dependency Node client that speaks Discord's local RPC protocol
directly. It produces the same activity with no build step, and it works with the same
application already used by the bot (`1579898887999725610`).

Rich Presence is inherently local: it is set by a program on the same PC as the Discord
desktop client. A Cloudflare Worker cannot set it, so nothing here is deployed.

## Requirements

- Discord desktop open and signed in on this computer.
- Node.js 22 or newer.

## Use

```sh
node presence/presence.mjs          # keep the presence live
node presence/presence.mjs --test   # show it for five seconds
node presence/presence.mjs --clear  # remove it
```

Or double-click `presence/start.cmd`.

The script stays connected and reconnects automatically if Discord restarts. Closing it
(or pressing `Ctrl+C`) clears the presence. Only one account can display it at a time:
the account signed in to the local Discord client.

## The artwork

The card's image comes from the Discord application's Rich Presence art assets, not
from a URL in the code.

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) and
   select the CEPHALON VEYL application.
2. Go to **Rich Presence** (or **Game Assets**) and upload `assets/Cephalon_Veyl.png` from
   the project root. It is already 1024x1024, which meets the 512x512 minimum.
3. Name the asset key `veyl` (lowercase, no extension).
4. Wait a few minutes for Discord to process it, then restart the presence script.

If no image appears, the key is missing or still processing. To use a different key,
change `largeImage` in `presence/config.json`. Set it to `""` to show no image.

## Configuration

Edit `presence/config.json`:

| Field | Meaning |
| --- | --- |
| `clientId` | Discord application ID. Leave as-is for CEPHALON VEYL. |
| `type` | Activity type. `2` is Listening, `0` Playing, `3` Watching. |
| `details` | First line, up to 128 characters. |
| `state` | Second line, up to 128 characters. |
| `largeImage` | Art asset key, or `""` for none. |
| `largeText` | Tooltip for the artwork. |
| `buttonLabel` | Button text, up to 32 characters. Empty removes the button. |
| `buttonUrl` | Button link, must start with `http://` or `https://`. |
| `showElapsed` | `true` shows the elapsed timer. |
| `refreshSeconds` | How often the activity is re-sent. Minimum 15. |
| `reconnectSeconds` | Delay before reconnecting to Discord. Minimum 5. |

## Start with Windows

```powershell
powershell -ExecutionPolicy Bypass -File presence/install-startup.ps1
```

This adds a hidden shortcut to the current user's Startup folder. Remove it with:

```powershell
powershell -ExecutionPolicy Bypass -File presence/install-startup.ps1 -Remove
```

The autostart entry launches `node` without a console window, so it will not appear in
the taskbar. Quit it from Task Manager (look for Node.js) if needed.
