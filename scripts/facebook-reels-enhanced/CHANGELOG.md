# Changelog

All notable changes to **Facebook Reels Enhanced** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - Initial version

### Added

- Automatic Reel navigation on playback completion, with loop-detection fallback.
- Automatic playback and unmute options.
- Sponsored-label-based advertisement skipping.
- Persistent volume and playback speed settings.
- Tab visibility-based playback pause and resume.
- Keyboard shortcuts for navigation, playback, seeking, volume, and speed.
- Collapsible floating control panel with configurable features.
- Focus mode and supported comment-section hiding.
- Direct HTTP/HTTPS video source opening.
- Local watch history limited to 500 entries, with viewing, JSON export, and clearing.
- SPA navigation detection using MutationObserver, scroll events, and periodic scanning.
- WeakSet-based video event registration to avoid duplicate listeners.

### Known limitations

- Navigation, advertisement detection, and UI hiding depend on Facebook's current DOM.
- Autoplay with audio may be blocked by the browser.
- Blob, MediaSource, and DASH video downloads are not supported.
- Watch history requires a Reel ID in the page URL.
- Live browser compatibility and runtime behavior have not yet been verified.
