# Changelog

All notable changes to **YouTube Audio Only** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
