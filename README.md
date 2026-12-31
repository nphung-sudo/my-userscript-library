# My Userscript Library

A personal collection of custom userscripts for browser automation, website enhancements, productivity improvements, and a better browsing experience.

## Available scripts

| Script | Version | Description | Documentation |
| --- | --- | --- | --- |
| Facebook Reels Enhanced | 1.0.0 | Automatic Reel navigation, playback controls, keyboard shortcuts, watch history, and focus mode. | [README](scripts/facebook-reels-enhanced/README.md) · [Changelog](scripts/facebook-reels-enhanced/CHANGELOG.md) |
| Windows ISO Direct Downloader | 1.0.0 | Download official Windows 10 & Windows 11 ISO files directly on Microsoft's software-download pages without Media Creation Tool. | [README](scripts/windows-iso-downloader/README.md) · [Changelog](scripts/windows-iso-downloader/CHANGELOG.md) |
| YouTube Audio Only | 1.1.1 | Load audio-only streams with independent settings for YouTube (`/watch`) and YouTube Music. | [README](scripts/youtube-audio-only/README.md) · [Changelog](scripts/youtube-audio-only/CHANGELOG.md) |

## Getting started

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser.
2. Open the desired `.user.js` file in this repository and select **Raw** to install it. Alternatively, copy its contents into a new Tampermonkey script and save it.
3. Review the script permissions before confirming installation.
4. Visit the supported website and follow the script-specific documentation.

### Install Facebook Reels Enhanced

Open [facebook-reels-enhanced.user.js](scripts/facebook-reels-enhanced/facebook-reels-enhanced.user.js) and select **Raw**.

### Install Windows ISO Direct Downloader

Open [windows-iso-downloader.user.js](scripts/windows-iso-downloader/windows-iso-downloader.user.js) and select **Raw**.

### Install YouTube Audio Only

Open [youtube-audio-only.user.js](scripts/youtube-audio-only/youtube-audio-only.user.js) and select **Raw**.

## Repository structure

```text
my-userscript-library/
├── scripts/
│   ├── facebook-reels-enhanced/
│   │   ├── facebook-reels-enhanced.user.js
│   │   ├── README.md
│   │   └── CHANGELOG.md
│   ├── windows-iso-downloader/
│   │   ├── windows-iso-downloader.user.js
│   │   ├── README.md
│   │   └── CHANGELOG.md
│   └── youtube-audio-only/
│       ├── youtube-audio-only.user.js
│       ├── README.md
│       └── CHANGELOG.md
├── .gitignore
├── CHANGELOG.md
└── README.md
```

## Development

Each userscript is maintained independently and has its own source file, documentation, changelog, and version number. The current scripts use vanilla JavaScript and require no build process.

To add a new script:

1. Create a directory under `scripts/` using a lowercase, kebab-case name.
2. Add a `<script-name>.user.js` file with the appropriate userscript metadata and narrowly scoped permissions.
3. Add a `README.md` and `CHANGELOG.md` for the script.
4. Test it on the target website and update the script catalog above.

## Versioning and updates

Each script follows [Semantic Versioning](https://semver.org/) independently: `MAJOR.MINOR.PATCH`. Update the `@version` metadata and the corresponding changelog whenever releasing a new version.

Automatic updates require valid `@updateURL` and `@downloadURL` metadata pointing to accessible raw script files. Otherwise, update scripts manually. Never install updates from an untrusted source.

## Compatibility and privacy

Tampermonkey is the target userscript manager. Compatibility with other managers is not guaranteed. Website changes and browser restrictions may affect script behavior. Facebook Reels Enhanced has not yet been verified against the live website in this environment.

Review each script's documentation and permissions. The current Facebook Reels script stores its settings and watch history locally through Tampermonkey and does not send them to an external server.

## Issues and feedback

Use the repository's Issues tab to report bugs or request features. Include the script name, version, browser, userscript manager version, and steps to reproduce the issue. Remove any sensitive information before posting logs or screenshots.

## License

No license has been specified yet. Public availability alone does not grant permission to redistribute or modify the code.

This is an independent personal project and is not affiliated with Facebook, Meta, or Tampermonkey.
