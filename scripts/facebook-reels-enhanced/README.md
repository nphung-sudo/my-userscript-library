# Facebook Reels Enhanced

A userscript for enhancing the Facebook Reels browsing experience with playback controls, automation, keyboard shortcuts, and local watch history.

Part of the **my-userscript-library** collection.

## Features

- Automatically advance to the next Reel when playback ends.
- Automatically play videos and attempt to unmute them.
- Skip advertisements when recognizable sponsored labels are present.
- Remember volume and playback speed (0.25x–3x).
- Pause playback when switching tabs and resume when returning.
- Hide supported comment sections and enable a focus mode.
- Open direct HTTP/HTTPS video sources when available.
- Store up to 500 watched Reels locally, with JSON export and history clearing.
- Configure features through a collapsible floating control panel.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) in your browser.
2. Open `facebook-reels-enhanced.user.js` in this directory on GitHub and select **Raw**.
3. Confirm installation in Tampermonkey. Alternatively, copy the script into a new userscript and save it.
4. Enable **Allow User Scripts** if required by your browser.
5. Open [Facebook Reels](https://www.facebook.com/reels/) and refresh the page.

The control panel appears in the bottom-right corner of the Reels page.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Down / J | Next Reel |
| Up / K | Previous Reel |
| Space | Play / pause |
| Right / Left | Seek forward / backward 5 seconds |
| M | Toggle mute |
| + / - | Increase / decrease volume |
| ] / [ | Increase / decrease playback speed |
| A | Toggle auto-next |
| F | Toggle focus mode |
| D | Open direct video source |
| H | View watch history |

## Updates

Automatic updates can be enabled by configuring `@updateURL` and `@downloadURL` in the userscript metadata to point to its raw GitHub URL. Each release must increment `@version`.

See [CHANGELOG.md](CHANGELOG.md) for version history.

## Privacy

Settings and watch history are stored locally using Tampermonkey storage. The script does not require an external backend, Facebook access token, or third-party JavaScript library.

## Compatibility and limitations

- Designed for desktop Facebook Reels and Tampermonkey. Other browsers and userscript managers have not been verified.
- Facebook UI changes may affect navigation, advertisement detection, and comment hiding.
- Browser autoplay policies may prevent automatic playback with sound.
- Direct video source opening does not support Blob, MediaSource, or DASH streams.
- History requires a Reel ID in the URL.
- Version 1.0.0 has not yet been validated through live Facebook browser testing.

## Project structure

```text
my-userscript-library/
└── scripts/
    └── facebook-reels-enhanced/
        ├── facebook-reels-enhanced.user.js
        ├── README.md
        └── CHANGELOG.md
```

## License

See the repository license, if provided.

## Disclaimer

This is an independent project and is not affiliated with Meta or Facebook. Use it responsibly and respect applicable terms and content rights.
