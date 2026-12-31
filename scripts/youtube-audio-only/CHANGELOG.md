# Changelog

All notable changes to **YouTube Audio Only** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.1.1] - 2026-12-31

### Added

- Configured `@updateURL` and `@downloadURL` metadata pointing to the `main` branch raw GitHub URL for automatic Tampermonkey updates.

## [1.1.0] - 2026-12-31

### Added

- Separate per-site configuration profiles (`youtube` and `youtubeMusic`) stored in Tampermonkey storage, with automatic migration from legacy v1.0.x flat settings.
- `YouTube` | `YT Music` tab switcher inside the floating control panel to configure each site independently without affecting the other.
- Per-site panel collapse state and site-scoped `Alt + A` keyboard shortcut.

## [1.0.2] - 2026-12-29

### Fixed

- Fixed infinite loading spinner on YouTube Music by keeping `MediaSource` intact (no `fetch`/`XHR` aborts and no `video.src` hijacking on `music.youtube.com`).
- Fixed SPA track-transition race condition where `setInterval` could overwrite a new track's `blob:` source with the previous track's audio URL.
- Added `recoverStalledPlayer()` (`loadVideoById`) when `/watch` falls back from strict stream blocking so the player never stays stuck buffering.

### Added

- Bound captured `audioUrl` strictly to `audioVideoId` and applied once per track.
- Added **Strict Block (/watch)** toggle in the floating control panel for `www.youtube.com/watch`.
- Added stable YouTube Music mode: auto-switches to native **Song** mode (`ytmusic-av-toggle`), and falls back to `144p` (`tiny`) + hidden `<video>` + thumbnail overlay for video-only tracks.

## [1.0.1] - 2026-12-29

### Fixed

- Replaced `innerHTML` panel creation with Trusted Types-safe DOM construction (`document.createElement` / `textContent`) so the control panel and initialization no longer fail under YouTube / YouTube Music's `TrustedHTML` CSP.

### Added

- Automatic switching to YouTube Music's native **Song** mode (`ytmusic-av-toggle`) when available on the current track.
- Faster SABR/UMP fallback detection (`144p` / `tiny`) with `<video>` hidden (`opacity: 0`) and thumbnail overlay displayed.
- `YT Music Song Mode` status indicator in the floating control panel.

## [1.0.0] - 2026-12-29

### Added

- Network interception (`fetch` and `XMLHttpRequest` via `unsafeWindow` at `document-start`) to block `mime=video/*` playback requests on `www.youtube.com/watch` and `music.youtube.com`.
- Automatic capture of deciphered `mime=audio/*` stream URLs (with player-response fallback) and direct attachment to the active media element.
- Graceful per-track fallback to lowest quality (`tiny` / `144p`) when a stream cannot be played directly.
- Thumbnail overlay with audio codec status badge inside the player viewport.
- Anti-idle / keep-playing support for dismissing continue-watching dialogs and maintaining background playback.
- Collapsible floating control panel with blocked video request counter and persistent Tampermonkey settings.
- Keyboard shortcut `Alt + A` to toggle Audio-Only mode while preserving playback timestamp.

### Known limitations

- Relies on YouTube's `googlevideo.com/videoplayback` URL parameters and DOM selectors, which may change over time.
- SABR/UMP-only streams without direct audio URLs fall back to `144p` instead of pure audio-only.
- Live browser compatibility and runtime behavior have not yet been verified.
