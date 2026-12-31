# YouTube Audio Only

A userscript that loads audio-only streams on YouTube (`/watch`) and YouTube Music (`music.youtube.com`) without downloading video streams.

Part of the **my-userscript-library** collection.

## Features

- Separate per-site settings for **YouTube** (`www.youtube.com/watch`) and **YouTube Music** (`music.youtube.com`), switchable via `YouTube` / `YT Music` tabs in the floating panel.
- Blocks `googlevideo.com/videoplayback` requests for `mime=video/*` at `document-start` on `/watch` (when Strict Block is enabled) so video data is not downloaded.
- Captures the deciphered `mime=audio/*` stream URL (or direct audio format from the player response) and attaches it directly to the player, detaching the video MediaSource.
- Graceful fallback to the lowest quality (`144p` / `tiny`) if a track uses a stream format incompatible with direct audio playback.
- Displays a blurred thumbnail overlay and codec badge inside the player instead of a blank screen.
- Includes anti-idle / keep-playing protection to auto-dismiss "Video paused. Continue watching?" dialogs and prevent tab-switch pauses.
- Collapsible floating control panel with live status, blocked video request counter, and persistent settings via Tampermonkey storage.
- Keyboard shortcut (`Alt + A`) to toggle Audio-Only mode.

## Supported pages

- `https://www.youtube.com/watch*`
- `https://music.youtube.com/*`

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open `youtube-audio-only.user.js` in this directory on GitHub and select **Raw**.
3. Confirm installation in Tampermonkey. Alternatively, copy the script into a new userscript and save it.
4. Enable **Allow User Scripts** if required by your browser.
5. Open a video on [YouTube](https://www.youtube.com/) or [YouTube Music](https://music.youtube.com/) and refresh the page.

The control panel appears in the bottom-right corner on supported pages.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Alt + A` | Toggle Audio-Only mode for the current site only (reloads stream on `/watch` when Strict Block is enabled) |

## Updates

Automatic updates are preconfigured via `@updateURL` and `@downloadURL` pointing to the `main` branch raw GitHub file (`https://raw.githubusercontent.com/nphung-sudo/my-userscript-library/main/scripts/youtube-audio-only/youtube-audio-only.user.js`). The repository must be public, and each release must increment `@version`.

See [CHANGELOG.md](CHANGELOG.md) for version history.

## Privacy

Settings are stored locally using Tampermonkey storage (`GM_getValue` / `GM_setValue`). The script does not require an external backend, API key, or third-party JavaScript library.

## Compatibility and limitations

- Designed for desktop YouTube (`/watch`), YouTube Music, and Tampermonkey. Other browsers and userscript managers have not been verified.
- Requires `@grant unsafeWindow` and `@run-at document-start` to intercept page-level `fetch` and `XMLHttpRequest` calls before video chunks begin loading.
- Streams served exclusively via YouTube SABR/UMP without direct `mime=audio` URLs automatically fall back to lowest video quality (`144p`) to keep playback working.
- Version 1.0.0 has not yet been validated through live browser testing in this environment.

## Project structure

```text
my-userscript-library/
└── scripts/
    └── youtube-audio-only/
        ├── youtube-audio-only.user.js
        ├── README.md
        └── CHANGELOG.md
```

## License

See the repository license, if provided.

## Disclaimer

This is an independent project and is not affiliated with YouTube, Google, or Tampermonkey. Use it responsibly and respect applicable terms and content rights.
