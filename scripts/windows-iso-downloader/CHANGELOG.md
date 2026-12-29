# Changelog

All notable changes to **Windows ISO Direct Downloader** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-12-29

### Added

- Floating Tampermonkey control panel on Microsoft's official Windows 10 and Windows 11 `software-download` pages.
- Dynamic edition discovery: parses `#product-edition` from the current DOM or fetches `/software-download/windows10ISO` via `GM_xmlhttpRequest` with a Linux `User-Agent` so Windows users can download Windows 10 ISO files directly without Media Creation Tool.
- Direct integration with Microsoft's `software-download-connector` API (`getskuinformationbyproductedition` and `GetProductDownloadLinksBySku`) with session tag whitelisting (`vlscppe.microsoft.com/tags`).
- Language sorting with English and Vietnamese prioritized, plus persistent preferences (`GM_getValue`/`GM_setValue`).
- Official 24-hour ISO download links with one-click download and **Copy Link** (`GM_setClipboard`) buttons for IDM / external downloaders.
- Fallback button to auto-fill and submit Microsoft's native page form when available.
- Keyboard shortcut `Alt + W` to collapse/expand the floating panel.

### Known limitations

- Microsoft Sentinel may reject automated API requests from VPN/proxy IPs (`Error 715-123130`).
- Live browser compatibility and runtime behavior have not yet been verified in this environment.
