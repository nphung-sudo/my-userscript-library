# Windows ISO Direct Downloader

A Tampermonkey userscript for downloading official Windows 10 and Windows 11 ISO files directly on Microsoft's `software-download` pages without needing the Media Creation Tool or manually spoofing the browser User-Agent.

Part of the **my-userscript-library** collection.

## Features

- **Direct ISO on Windows 10 & Windows 11**: Automatically retrieves live `productEditionId` values directly from Microsoft (`windows11` and `windows10ISO` via a Linux User-Agent request when Microsoft hides the ISO selector on Windows).
- **Official Microsoft CDN Links**: Queries Microsoft's `software-download-connector` API (`getskuinformationbyproductedition` and `GetProductDownloadLinksBySku`) to generate official 24-hour ISO download links for 64-bit (`x64`), 32-bit (`x86`), and `ARM64` builds.
- **Quick Switching & Saved Preferences**: Switch between Windows 11 and Windows 10 from either page, with English and Vietnamese pinned to the top and your preferred language persisted via `GM_getValue`/`GM_setValue`.
- **One-Click Download & Copy Link**: Start downloading directly in the browser or copy the official CDN URL (`GM_setClipboard`) for external download managers such as IDM or aria2.
- **Native Form Fallback**: If Microsoft Sentinel temporarily blocks automated API calls on a page with the native ISO form, provides a one-click helper to auto-fill and submit the page's built-in form.
- **CSP-Safe Floating Panel**: Collapsible dark floating panel built with `document.createElement` and `textContent` (no `innerHTML`), toggleable with `Alt + W`.

## Supported pages

- `https://www.microsoft.com/*/software-download/windows10*`
- `https://www.microsoft.com/*/software-download/windows11*`
- `https://www.microsoft.com/software-download/windows10*`
- `https://www.microsoft.com/software-download/windows11*`

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open `windows-iso-downloader.user.js` in this directory on GitHub and select **Raw**.
3. Confirm installation in Tampermonkey. Alternatively, copy the script into a new userscript and save it.
4. Visit Microsoft's [Windows 11](https://www.microsoft.com/software-download/windows11) or [Windows 10](https://www.microsoft.com/software-download/windows10) download page.
5. Approve the `@connect` prompts for `www.microsoft.com` and `vlscppe.microsoft.com` if Tampermonkey asks.

The floating panel appears in the bottom-right corner on supported pages.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Alt + W` | Collapse or expand the floating downloader panel |

## Permissions

- `GM_xmlhttpRequest` (`@connect microsoft.com`, `www.microsoft.com`, `vlscppe.microsoft.com`): Fetches Microsoft's `windows10ISO` edition list with a Linux `User-Agent`, whitelists the session ID, and queries the official connector API.
- `GM_getValue` / `GM_setValue`: Stores preferred language, selected OS tab, and panel collapsed state locally.
- `GM_setClipboard`: Copies generated ISO download URLs to the clipboard.

## Privacy

All requests go exclusively to official Microsoft domains (`microsoft.com`, `www.microsoft.com`, `vlscppe.microsoft.com`). Preferences are stored locally in Tampermonkey storage.

## Compatibility and limitations

- Designed for desktop browsers with Tampermonkey.
- Microsoft Sentinel may occasionally reject requests from VPN, proxy, or datacenter IP addresses (`Error 715-123130`). Disabling VPN/proxy or using the **Điền form gốc trên trang** fallback button resolves most cases.
- Official Microsoft ISO links expire 24 hours after creation.
- Version 1.0.0 has not yet been validated through live browser testing in this environment.

## Project structure

```text
my-userscript-library/
└── scripts/
    └── windows-iso-downloader/
        ├── windows-iso-downloader.user.js
        ├── README.md
        └── CHANGELOG.md
```

## License

See the repository license, if provided.

## Disclaimer

This is an independent project and is not affiliated with Microsoft or Tampermonkey. All ISO files are downloaded directly from Microsoft's official servers.
