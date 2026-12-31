// ==UserScript==
// @name         YouTube Audio Only
// @namespace    youtube-audio-only
// @version      1.1.1
// @description  Audio-only mode with separate per-site settings for YouTube (/watch) and YouTube Music
// @author       User
// @match        https://www.youtube.com/*
// @match        https://music.youtube.com/*
// @updateURL    https://raw.githubusercontent.com/nphung-sudo/my-userscript-library/main/scripts/youtube-audio-only/youtube-audio-only.user.js
// @downloadURL  https://raw.githubusercontent.com/nphung-sudo/my-userscript-library/main/scripts/youtube-audio-only/youtube-audio-only.user.js
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @run-at       document-start
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;

    // ========================================
    // PAGE & SITE HELPERS
    // ========================================

    const SITE_KEYS = {
        YOUTUBE: 'youtube',
        YT_MUSIC: 'youtubeMusic'
    };

    function isYouTubeMusic() {
        return location.hostname === 'music.youtube.com';
    }

    function isWatchPage() {
        return location.hostname === 'www.youtube.com' && location.pathname === '/watch';
    }

    function isTargetPage() {
        return isYouTubeMusic() || isWatchPage();
    }

    function getCurrentSiteKey() {
        return isYouTubeMusic() ? SITE_KEYS.YT_MUSIC : SITE_KEYS.YOUTUBE;
    }

    // ========================================
    // PER-SITE CONFIGURATION
    // ========================================

    const STORAGE_KEY = 'ytAudioOnlyConfig';

    const siteDefaults = {
        [SITE_KEYS.YOUTUBE]: {
            enabled: true,
            strictWatchBlock: true,
            showThumbnail: true,
            keepPlaying: true,
            panelCollapsed: false
        },
        [SITE_KEYS.YT_MUSIC]: {
            enabled: true,
            showThumbnail: true,
            keepPlaying: true,
            panelCollapsed: false
        }
    };

    function loadAllConfig() {
        const stored = GM_getValue(STORAGE_KEY, null);

        // Current v2 per-site schema
        if (stored && stored.sites && typeof stored.sites === 'object') {
            return {
                version: 2,
                sites: {
                    [SITE_KEYS.YOUTUBE]: {
                        ...siteDefaults[SITE_KEYS.YOUTUBE],
                        ...(stored.sites[SITE_KEYS.YOUTUBE] || {})
                    },
                    [SITE_KEYS.YT_MUSIC]: {
                        ...siteDefaults[SITE_KEYS.YT_MUSIC],
                        ...(stored.sites[SITE_KEYS.YT_MUSIC] || {})
                    }
                }
            };
        }

        // Migrate legacy v1.0.x flat config into both site profiles
        if (stored && typeof stored === 'object') {
            const migrated = {
                version: 2,
                sites: {
                    [SITE_KEYS.YOUTUBE]: {
                        ...siteDefaults[SITE_KEYS.YOUTUBE],
                        ...(typeof stored.enabled === 'boolean' ? { enabled: stored.enabled } : {}),
                        ...(typeof stored.strictWatchBlock === 'boolean'
                            ? { strictWatchBlock: stored.strictWatchBlock }
                            : {}),
                        ...(typeof stored.showThumbnail === 'boolean'
                            ? { showThumbnail: stored.showThumbnail }
                            : {}),
                        ...(typeof stored.keepPlaying === 'boolean'
                            ? { keepPlaying: stored.keepPlaying }
                            : {}),
                        ...(typeof stored.panelCollapsed === 'boolean'
                            ? { panelCollapsed: stored.panelCollapsed }
                            : {})
                    },
                    [SITE_KEYS.YT_MUSIC]: {
                        ...siteDefaults[SITE_KEYS.YT_MUSIC],
                        ...(typeof stored.enabled === 'boolean' ? { enabled: stored.enabled } : {}),
                        ...(typeof stored.showThumbnail === 'boolean'
                            ? { showThumbnail: stored.showThumbnail }
                            : {}),
                        ...(typeof stored.keepPlaying === 'boolean'
                            ? { keepPlaying: stored.keepPlaying }
                            : {}),
                        ...(typeof stored.panelCollapsed === 'boolean'
                            ? { panelCollapsed: stored.panelCollapsed }
                            : {})
                    }
                }
            };
            GM_setValue(STORAGE_KEY, migrated);
            return migrated;
        }

        return {
            version: 2,
            sites: {
                [SITE_KEYS.YOUTUBE]: { ...siteDefaults[SITE_KEYS.YOUTUBE] },
                [SITE_KEYS.YT_MUSIC]: { ...siteDefaults[SITE_KEYS.YT_MUSIC] }
            }
        };
    }

    const allConfig = loadAllConfig();

    function getSiteConfig(siteKey) {
        const key = siteKey || getCurrentSiteKey();
        return allConfig.sites[key] || allConfig.sites[SITE_KEYS.YOUTUBE];
    }

    function saveConfig() {
        GM_setValue(STORAGE_KEY, allConfig);
    }

    // ========================================
    // STATE
    // ========================================

    const state = {
        videoId: '',
        audioUrl: '',
        audioVideoId: '',
        audioMime: '',
        appliedForVideoId: '',
        status: 'idle', // 'idle' | 'waiting' | 'active' | 'ytm-song' | 'low-quality' | 'fallback' | 'disabled'
        fallbackForVideoId: '',
        applyingAudio: false,
        fallbackTimer: null,
        blockedVideoRequests: 0,
        sawSabr: false,
        selectedTab: getCurrentSiteKey()
    };

    const observedVideos = new WeakSet();
    let panelEl = null;
    let panelRefs = null;
    let overlayEl = null;
    let lastUrl = location.href;

    // ========================================
    // MEDIA & PLAYER HELPERS
    // ========================================

    /**
     * Strict network blocking & video.src replacement is ONLY used on www.youtube.com/watch.
     * On music.youtube.com, we keep MediaSource intact to avoid SPA queue/loading freezes.
     */
    function shouldUseStrictStreamBlock() {
        const cfg = getSiteConfig(SITE_KEYS.YOUTUBE);
        if (!cfg.enabled || !cfg.strictWatchBlock || !isWatchPage()) {
            return false;
        }
        const vid = getCurrentVideoId();
        if (vid && state.fallbackForVideoId === vid) {
            return false;
        }
        return true;
    }

    function getCurrentVideoId() {
        try {
            const url = new URL(location.href);
            const v = url.searchParams.get('v');
            if (v) {
                return v;
            }
        } catch (_) {
            // ignore URL parse error
        }

        const player = getMoviePlayer();
        if (player && typeof player.getVideoData === 'function') {
            try {
                const data = player.getVideoData();
                if (data && data.video_id) {
                    return data.video_id;
                }
            } catch (_) {
                // ignore
            }
        }

        return '';
    }

    function getMoviePlayer() {
        return document.getElementById('movie_player');
    }

    function getActiveVideo() {
        return (
            document.querySelector('#movie_player video.html5-main-video') ||
            document.querySelector('video.html5-main-video') ||
            document.querySelector('video')
        );
    }

    function getThumbnailUrl(videoId) {
        if (!videoId) {
            return '';
        }
        return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
    }

    // ========================================
    // YOUTUBE MUSIC NATIVE SONG MODE
    // ========================================

    function isYouTubeMusicInSongMode() {
        if (!isYouTubeMusic()) {
            return false;
        }
        const avToggle = document.querySelector('ytmusic-av-toggle');
        if (!avToggle) {
            return false;
        }
        if (avToggle.getAttribute('playback-mode') === 'ATV_PREFERRED') {
            return true;
        }
        const songBtn = avToggle.querySelector('.song-button');
        return Boolean(songBtn && songBtn.getAttribute('aria-pressed') === 'true');
    }

    function trySwitchYouTubeMusicToSong() {
        const cfg = getSiteConfig(SITE_KEYS.YT_MUSIC);
        if (!isYouTubeMusic() || !cfg.enabled) {
            return false;
        }

        const avToggle = document.querySelector('ytmusic-av-toggle');
        if (!avToggle) {
            return false;
        }

        if (isYouTubeMusicInSongMode()) {
            return true;
        }

        const songBtn = avToggle.querySelector('.song-button');
        if (!songBtn) {
            return false;
        }

        const isDisabled =
            songBtn.hasAttribute('disabled') ||
            songBtn.getAttribute('aria-disabled') === 'true' ||
            avToggle.hasAttribute('toggle-disabled');

        if (isDisabled) {
            return false;
        }

        try {
            songBtn.click();
            return true;
        } catch (_) {
            return false;
        }
    }

    // ========================================
    // STREAM URL PARSING
    // ========================================

    function parsePlaybackUrl(rawUrl) {
        if (!rawUrl || typeof rawUrl !== 'string') {
            return null;
        }
        if (!rawUrl.includes('googlevideo.com/videoplayback')) {
            return null;
        }

        try {
            const parsed = new URL(rawUrl, location.origin);
            const mime = (parsed.searchParams.get('mime') || '').toLowerCase();
            const isSabr =
                !mime &&
                (parsed.searchParams.has('sabr') || parsed.searchParams.get('ump') === '1');
            return { parsed, mime, isSabr };
        } catch (_) {
            return null;
        }
    }

    function buildCleanAudioUrl(parsedUrl) {
        const clean = new URL(parsedUrl.toString());
        const paramsToRemove = ['range', 'rn', 'rbuf', 'ump', 'srfvp', 'alr'];
        for (const param of paramsToRemove) {
            clean.searchParams.delete(param);
        }
        return clean.toString();
    }

    function extractDirectAudioFromPlayerResponse() {
        const candidates = [];

        try {
            const player = getMoviePlayer();
            if (player && typeof player.getPlayerResponse === 'function') {
                const resp = player.getPlayerResponse();
                if (resp) {
                    candidates.push(resp);
                }
            }
        } catch (_) {
            // ignore
        }

        try {
            if (pageWindow.ytInitialPlayerResponse) {
                candidates.push(pageWindow.ytInitialPlayerResponse);
            }
        } catch (_) {
            // ignore
        }

        for (const resp of candidates) {
            const formats = resp?.streamingData?.adaptiveFormats;
            if (!Array.isArray(formats)) {
                continue;
            }

            const audioFormats = formats
                .filter(
                    (fmt) =>
                        fmt &&
                        typeof fmt.url === 'string' &&
                        typeof fmt.mimeType === 'string' &&
                        fmt.mimeType.startsWith('audio/')
                )
                .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));

            if (audioFormats.length > 0) {
                return {
                    url: audioFormats[0].url,
                    mime: audioFormats[0].mimeType.split(';')[0]
                };
            }
        }

        return null;
    }

    // ========================================
    // NETWORK INTERCEPTION (FETCH & XHR)
    // ========================================

    function handlePlaybackRequest(rawUrl) {
        const info = parsePlaybackUrl(rawUrl);
        if (!info) {
            return { block: false };
        }

        if (!shouldUseStrictStreamBlock()) {
            return { block: false };
        }

        // Block video streams so no video data is downloaded on /watch
        if (info.mime.startsWith('video/')) {
            state.blockedVideoRequests += 1;
            updateUI();
            return { block: true };
        }

        // Capture deciphered audio stream URL bound to the current videoId
        if (info.mime.startsWith('audio/')) {
            const currentVid = getCurrentVideoId();
            const cleanUrl = buildCleanAudioUrl(info.parsed);
            if (cleanUrl && currentVid && (cleanUrl !== state.audioUrl || state.audioVideoId !== currentVid)) {
                state.audioUrl = cleanUrl;
                state.audioVideoId = currentVid;
                state.audioMime = info.mime;
                scheduleApplyAudioStream();
            }
            return { block: false };
        }

        if (info.isSabr) {
            state.sawSabr = true;
        }

        return { block: false };
    }

    function installNetworkHooks() {
        const originalFetch = pageWindow.fetch;
        if (typeof originalFetch === 'function') {
            pageWindow.fetch = function (input) {
                const reqUrl =
                    typeof input === 'string'
                        ? input
                        : input && typeof input.url === 'string'
                            ? input.url
                            : '';

                const decision = handlePlaybackRequest(reqUrl);
                if (decision.block) {
                    return Promise.reject(
                        new DOMException('Video stream blocked by YouTube Audio Only', 'AbortError')
                    );
                }

                return originalFetch.apply(this, arguments);
            };
        }

        const XHRProto = pageWindow.XMLHttpRequest && pageWindow.XMLHttpRequest.prototype;
        if (XHRProto) {
            const originalOpen = XHRProto.open;
            const originalSend = XHRProto.send;

            XHRProto.open = function (method, url) {
                this.__ytAudioOnlyUrl = typeof url === 'string' ? url : String(url || '');
                return originalOpen.apply(this, arguments);
            };

            XHRProto.send = function () {
                const decision = handlePlaybackRequest(this.__ytAudioOnlyUrl);
                if (decision.block) {
                    try {
                        this.abort();
                    } catch (_) {
                        // ignore
                    }
                    return;
                }
                return originalSend.apply(this, arguments);
            };
        }
    }

    // Install hooks immediately at document-start (only blocks on www.youtube.com/watch)
    installNetworkHooks();

    // ========================================
    // VIDEO VISIBILITY & AUDIO STREAM CONTROL
    // ========================================

    function syncVideoVisibility() {
        const video = getActiveVideo();
        if (!video) {
            return;
        }

        const cfg = getSiteConfig();
        const shouldHideVideo =
            cfg.enabled &&
            isTargetPage() &&
            !isYouTubeMusicInSongMode();

        video.style.opacity = shouldHideVideo ? '0' : '';
    }

    function clearFallbackTimer() {
        if (state.fallbackTimer) {
            clearTimeout(state.fallbackTimer);
            state.fallbackTimer = null;
        }
    }

    function applyLowestQuality() {
        const player = getMoviePlayer();
        if (!player) {
            return;
        }
        try {
            if (typeof player.setPlaybackQualityRange === 'function') {
                player.setPlaybackQualityRange('tiny', 'tiny');
            }
            if (typeof player.setPlaybackQuality === 'function') {
                player.setPlaybackQuality('tiny');
            }
        } catch (_) {
            // ignore
        }
    }

    function recoverStalledPlayer(videoId) {
        const player = getMoviePlayer();
        if (!player || !videoId) {
            return;
        }

        try {
            // Player states: -1 (unstarted), 3 (buffering)
            const playerState = typeof player.getPlayerState === 'function' ? player.getPlayerState() : -1;
            const video = getActiveVideo();
            const currentTime = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;

            if ((playerState === -1 || playerState === 3) && typeof player.loadVideoById === 'function') {
                player.loadVideoById(videoId, currentTime);
            }
        } catch (_) {
            // ignore
        }
    }

    function scheduleApplyAudioStream() {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => applyAudioStream(), { once: true });
            return;
        }
        setTimeout(() => applyAudioStream(), 50);
    }

    function applyYouTubeMusicAudioMode() {
        const cfg = getSiteConfig(SITE_KEYS.YT_MUSIC);
        if (!cfg.enabled) {
            state.status = 'disabled';
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        if (trySwitchYouTubeMusicToSong()) {
            state.status = 'ytm-song';
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        // Video-only track on YouTube Music: keep MSE intact, drop to 144p, hide video, show thumbnail
        state.status = 'low-quality';
        applyLowestQuality();
        syncVideoVisibility();
        updateOverlay();
        updateUI();
    }

    function applyAudioStream() {
        if (!isTargetPage()) {
            return;
        }

        // YouTube Music uses stable native Song mode / 144p hidden-video mode (never hijacks video.src)
        if (isYouTubeMusic()) {
            applyYouTubeMusicAudioMode();
            return;
        }

        const cfg = getSiteConfig(SITE_KEYS.YOUTUBE);
        if (!cfg.enabled) {
            state.status = 'disabled';
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        // Safe mode on www.youtube.com/watch (when Strict Block is turned off)
        if (!cfg.strictWatchBlock) {
            state.status = 'low-quality';
            applyLowestQuality();
            syncVideoVisibility();
            updateOverlay();
            updateUI();
            return;
        }

        if (!shouldUseStrictStreamBlock()) {
            syncVideoVisibility();
            return;
        }

        const currentVid = getCurrentVideoId();
        const video = getActiveVideo();
        if (!video || !currentVid) {
            return;
        }

        registerVideoListeners(video);
        syncVideoVisibility();

        if (!state.audioUrl || state.audioVideoId !== currentVid) {
            const direct = extractDirectAudioFromPlayerResponse();
            if (direct) {
                state.audioUrl = direct.url;
                state.audioVideoId = currentVid;
                state.audioMime = direct.mime;
            }
        }

        if (!state.audioUrl || state.audioVideoId !== currentVid) {
            state.status = 'waiting';
            updateOverlay();
            updateUI();
            return;
        }

        // Prevent re-applying if already applied for this videoId
        if (state.appliedForVideoId === currentVid && video.src === state.audioUrl) {
            state.status = 'active';
            clearFallbackTimer();
            updateOverlay();
            updateUI();
            return;
        }

        const prevTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
        const wasPaused = video.paused;
        const prevVolume = video.volume;
        const prevMuted = video.muted;
        const prevRate = video.playbackRate;

        state.applyingAudio = true;

        try {
            video.src = state.audioUrl;
            video.volume = prevVolume;
            video.muted = prevMuted;
            video.playbackRate = prevRate;
            state.appliedForVideoId = currentVid;

            if (prevTime > 0.5) {
                video.addEventListener(
                    'loadedmetadata',
                    () => {
                        if (Number.isFinite(video.duration) && prevTime < video.duration) {
                            video.currentTime = prevTime;
                        }
                    },
                    { once: true }
                );
            }

            if (!wasPaused) {
                video.play().catch(() => {
                    // Autoplay may be blocked by browser policy
                });
            }

            state.status = 'active';
            clearFallbackTimer();
            updateOverlay();
            updateUI();
        } catch (_) {
            triggerFallbackForCurrentTrack();
        } finally {
            setTimeout(() => {
                state.applyingAudio = false;
            }, 300);
        }
    }

    function triggerFallbackForCurrentTrack() {
        const cfg = getSiteConfig(SITE_KEYS.YOUTUBE);
        const vid = getCurrentVideoId();
        clearFallbackTimer();

        if (!cfg.enabled || !isWatchPage()) {
            return;
        }

        if (vid) {
            state.fallbackForVideoId = vid;
        }
        state.status = 'fallback';
        state.audioUrl = '';
        state.audioVideoId = '';
        state.appliedForVideoId = '';

        // Unblock and recover stalled MSE player if it was waiting on aborted video chunks
        recoverStalledPlayer(vid);
        applyLowestQuality();
        syncVideoVisibility();
        updateOverlay();
        updateUI();
    }

    function registerVideoListeners(video) {
        if (!video || observedVideos.has(video)) {
            return;
        }
        observedVideos.add(video);

        video.addEventListener('error', () => {
            if (shouldUseStrictStreamBlock() && state.audioUrl && video.src === state.audioUrl) {
                triggerFallbackForCurrentTrack();
            }
        });

        video.addEventListener('loadeddata', () => {
            if (shouldUseStrictStreamBlock() && video.src === state.audioUrl) {
                state.status = 'active';
                clearFallbackTimer();
                syncVideoVisibility();
                updateOverlay();
                updateUI();
            }
        });
    }

    // ========================================
    // NAVIGATION & TRACK CHANGE HANDLING
    // ========================================

    function onTrackOrRouteChange() {
        const newVideoId = getCurrentVideoId();
        const cfg = getSiteConfig();

        if (!isTargetPage()) {
            state.status = 'idle';
            clearFallbackTimer();
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        if (!cfg.enabled) {
            state.status = 'disabled';
            clearFallbackTimer();
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        if (isYouTubeMusic()) {
            state.videoId = newVideoId;
            clearFallbackTimer();
            applyYouTubeMusicAudioMode();
            return;
        }

        // www.youtube.com/watch
        if (newVideoId !== state.videoId) {
            state.videoId = newVideoId;
            state.audioUrl = '';
            state.audioVideoId = '';
            state.audioMime = '';
            state.appliedForVideoId = '';
            state.fallbackForVideoId = '';
            state.sawSabr = false;
            clearFallbackTimer();

            if (!cfg.strictWatchBlock) {
                state.status = 'low-quality';
                applyLowestQuality();
                syncVideoVisibility();
                updateOverlay();
                updateUI();
                return;
            }

            state.status = 'waiting';
            const timeoutMs = state.sawSabr ? 2500 : 4000;
            state.fallbackTimer = setTimeout(() => {
                if (state.status === 'waiting' && shouldUseStrictStreamBlock()) {
                    const direct = extractDirectAudioFromPlayerResponse();
                    if (direct) {
                        state.audioUrl = direct.url;
                        state.audioVideoId = getCurrentVideoId();
                        state.audioMime = direct.mime;
                        applyAudioStream();
                    } else {
                        triggerFallbackForCurrentTrack();
                    }
                }
            }, timeoutMs);
        }

        syncVideoVisibility();
        updateOverlay();
        updateUI();
        applyAudioStream();
    }

    function reloadCurrentVideoWithTime() {
        const video = getActiveVideo();
        const currentTime = video && Number.isFinite(video.currentTime) ? Math.floor(video.currentTime) : 0;

        try {
            const url = new URL(location.href);
            if (currentTime > 1 && isWatchPage()) {
                url.searchParams.set('t', `${currentTime}s`);
            }
            location.href = url.toString();
        } catch (_) {
            location.reload();
        }
    }

    // ========================================
    // ANTI-IDLE / KEEP PLAYING
    // ========================================

    function installAntiIdle() {
        setInterval(() => {
            const cfg = getSiteConfig();
            if (!cfg.keepPlaying || !isTargetPage()) {
                return;
            }

            const confirmDialog = document.querySelector('yt-confirm-dialog-renderer, ytmusic-you-there-renderer');
            if (confirmDialog && confirmDialog.offsetParent !== null) {
                const confirmBtn = confirmDialog.querySelector(
                    '#confirm-button button, tp-yt-paper-button#button, yt-button-renderer#confirm-button button'
                );
                if (confirmBtn) {
                    confirmBtn.click();
                }
            }
        }, 3000);

        document.addEventListener('visibilitychange', () => {
            const cfg = getSiteConfig();
            if (!cfg.keepPlaying || !isTargetPage()) {
                return;
            }
            if (document.hidden) {
                const video = getActiveVideo();
                if (video && !video.paused && cfg.enabled) {
                    setTimeout(() => {
                        if (video.paused) {
                            video.play().catch(() => {});
                        }
                    }, 200);
                }
            }
        });
    }

    // ========================================
    // THUMBNAIL OVERLAY (TRUSTED-TYPES SAFE)
    // ========================================

    function ensureOverlay() {
        const container = getMoviePlayer();
        if (!container) {
            return null;
        }

        if (overlayEl && container.contains(overlayEl)) {
            return overlayEl;
        }

        overlayEl = document.createElement('div');
        overlayEl.id = 'yt-audio-only-overlay';
        Object.assign(overlayEl.style, {
            position: 'absolute',
            inset: '0',
            zIndex: '12',
            display: 'none',
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            backgroundColor: '#0f0f0f',
            backgroundSize: 'cover',
            backgroundPosition: 'center',
            pointerEvents: 'none',
            userSelect: 'none'
        });

        const backdrop = document.createElement('div');
        backdrop.className = 'yt-ao-backdrop';
        Object.assign(backdrop.style, {
            position: 'absolute',
            inset: '0',
            background: 'rgba(10, 10, 14, 0.72)',
            backdropFilter: 'blur(18px)'
        });

        const card = document.createElement('div');
        card.className = 'yt-ao-card';
        Object.assign(card.style, {
            position: 'relative',
            zIndex: '1',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '12px',
            padding: '16px 24px',
            textAlign: 'center',
            color: '#fff',
            fontFamily: 'Roboto, Arial, sans-serif'
        });

        const thumb = document.createElement('img');
        thumb.className = 'yt-ao-thumb';
        thumb.alt = 'Audio Only Thumbnail';
        Object.assign(thumb.style, {
            width: 'min(320px, 60%)',
            aspectRatio: '16 / 9',
            objectFit: 'cover',
            borderRadius: '12px',
            boxShadow: '0 10px 30px rgba(0, 0, 0, 0.55)',
            border: '1px solid rgba(255, 255, 255, 0.14)'
        });

        const badge = document.createElement('div');
        badge.className = 'yt-ao-badge';
        Object.assign(badge.style, {
            padding: '5px 12px',
            borderRadius: '999px',
            background: 'rgba(255, 255, 255, 0.14)',
            border: '1px solid rgba(255, 255, 255, 0.2)',
            fontSize: '12px',
            fontWeight: '600',
            letterSpacing: '0.3px',
            color: '#f1f1f1'
        });
        badge.textContent = 'AUDIO ONLY';

        card.appendChild(thumb);
        card.appendChild(badge);
        overlayEl.appendChild(backdrop);
        overlayEl.appendChild(card);

        container.appendChild(overlayEl);
        return overlayEl;
    }

    function updateOverlay() {
        const cfg = getSiteConfig();
        const shouldShow =
            cfg.enabled &&
            cfg.showThumbnail &&
            isTargetPage() &&
            !isYouTubeMusicInSongMode() &&
            (state.status === 'active' ||
                state.status === 'waiting' ||
                state.status === 'low-quality' ||
                state.status === 'fallback');

        if (!shouldShow) {
            removeOverlay();
            return;
        }

        const el = ensureOverlay();
        if (!el) {
            return;
        }

        const vid = getCurrentVideoId();
        const thumbUrl = getThumbnailUrl(vid);
        const thumbImg = el.querySelector('.yt-ao-thumb');
        const badge = el.querySelector('.yt-ao-badge');

        if (thumbUrl) {
            el.style.backgroundImage = `url("${thumbUrl}")`;
            if (thumbImg) {
                thumbImg.src = thumbUrl;
                thumbImg.style.display = 'block';
            }
        } else if (thumbImg) {
            thumbImg.style.display = 'none';
        }

        if (badge) {
            if (state.status === 'active') {
                const codec = state.audioMime ? ` · ${state.audioMime.replace('audio/', '').toUpperCase()}` : '';
                badge.textContent = `AUDIO ONLY${codec}`;
            } else if (state.status === 'low-quality') {
                badge.textContent = 'AUDIO ONLY · 144P SAFE MODE';
            } else if (state.status === 'fallback') {
                badge.textContent = 'AUDIO ONLY · FALLBACK (144P)';
            } else {
                badge.textContent = 'AUDIO ONLY · LOADING...';
            }
        }

        el.style.display = 'flex';
    }

    function removeOverlay() {
        if (overlayEl) {
            overlayEl.style.display = 'none';
        }
    }

    // ========================================
    // FLOATING CONTROL PANEL (TRUSTED-TYPES SAFE)
    // ========================================

    function getStatusMeta() {
        const cfg = getSiteConfig();
        if (!cfg.enabled) {
            return { text: 'Video Mode', color: '#9ca3af' };
        }
        switch (state.status) {
            case 'active':
                return { text: 'Audio Only Active', color: '#22c55e' };
            case 'ytm-song':
                return { text: 'YT Music Song Mode', color: '#22c55e' };
            case 'low-quality':
                return { text: 'Audio Mode (144p Safe)', color: '#22c55e' };
            case 'waiting':
                return { text: 'Capturing Audio...', color: '#f59e0b' };
            case 'fallback':
                return { text: 'Fallback (144p)', color: '#eab308' };
            default:
                return { text: 'Standby', color: '#9ca3af' };
        }
    }

    function createToggleRow(labelText) {
        const label = document.createElement('label');
        Object.assign(label.style, {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            cursor: 'pointer'
        });

        const span = document.createElement('span');
        span.textContent = labelText;

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.style.cursor = 'pointer';

        label.appendChild(span);
        label.appendChild(input);
        return { label, input };
    }

    function createSiteTabButton(text, siteKey) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = text;
        Object.assign(btn.style, {
            flex: '1',
            padding: '5px 8px',
            borderRadius: '6px',
            border: '1px solid transparent',
            background: 'transparent',
            color: '#9ca3af',
            cursor: 'pointer',
            fontSize: '11px',
            fontWeight: '600',
            transition: 'background 0.15s, color 0.15s'
        });
        btn.addEventListener('click', () => {
            state.selectedTab = siteKey;
            updateUI();
        });
        return btn;
    }

    function createPanel() {
        if (!document.body) {
            return;
        }
        if (panelEl && document.body.contains(panelEl)) {
            return;
        }

        panelEl = document.createElement('div');
        panelEl.id = 'yt-audio-only-panel';
        Object.assign(panelEl.style, {
            position: 'fixed',
            right: '16px',
            bottom: isYouTubeMusic() ? '92px' : '16px',
            zIndex: '2147483640',
            width: '248px',
            background: 'rgba(18, 18, 22, 0.94)',
            color: '#f3f4f6',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            borderRadius: '12px',
            boxShadow: '0 8px 28px rgba(0, 0, 0, 0.5)',
            fontFamily: 'Roboto, Arial, sans-serif',
            fontSize: '12px',
            backdropFilter: 'blur(10px)',
            overflow: 'hidden'
        });

        // Header
        const header = document.createElement('div');
        Object.assign(header.style, {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 12px',
            cursor: 'pointer',
            borderBottom: '1px solid rgba(255, 255, 255, 0.08)'
        });

        const titleWrap = document.createElement('div');
        Object.assign(titleWrap.style, {
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            fontWeight: '600'
        });

        const dot = document.createElement('span');
        Object.assign(dot.style, {
            width: '8px',
            height: '8px',
            borderRadius: '50%',
            background: '#22c55e',
            display: 'inline-block'
        });

        const titleText = document.createElement('span');
        titleText.textContent = 'YT Audio Only';

        titleWrap.appendChild(dot);
        titleWrap.appendChild(titleText);

        const collapseIcon = document.createElement('span');
        Object.assign(collapseIcon.style, {
            opacity: '0.75',
            fontSize: '12px'
        });
        collapseIcon.textContent = '−';

        header.appendChild(titleWrap);
        header.appendChild(collapseIcon);

        // Body
        const body = document.createElement('div');
        Object.assign(body.style, {
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
        });

        // Status row
        const statusRow = document.createElement('div');
        Object.assign(statusRow.style, {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            color: '#d1d5db'
        });

        const statusEl = document.createElement('span');
        statusEl.textContent = 'Standby';

        const metaEl = document.createElement('span');
        Object.assign(metaEl.style, {
            fontSize: '11px',
            color: '#9ca3af'
        });
        metaEl.textContent = isYouTubeMusic() ? 'Stable' : '0 blocked';

        statusRow.appendChild(statusEl);
        statusRow.appendChild(metaEl);

        // Per-site tab bar (YouTube | YT Music)
        const tabBar = document.createElement('div');
        Object.assign(tabBar.style, {
            display: 'flex',
            gap: '4px',
            padding: '3px',
            borderRadius: '8px',
            background: 'rgba(255, 255, 255, 0.06)',
            border: '1px solid rgba(255, 255, 255, 0.08)'
        });

        const ytTabBtn = createSiteTabButton('YouTube', SITE_KEYS.YOUTUBE);
        const ytmTabBtn = createSiteTabButton('YT Music', SITE_KEYS.YT_MUSIC);
        tabBar.appendChild(ytTabBtn);
        tabBar.appendChild(ytmTabBtn);

        const scopeHint = document.createElement('div');
        Object.assign(scopeHint.style, {
            fontSize: '11px',
            color: '#9ca3af',
            marginTop: '-2px'
        });
        scopeHint.textContent = '';

        const enabledRow = createToggleRow('Audio-Only Mode');
        const strictRow = createToggleRow('Strict Block (/watch)');
        const thumbRow = createToggleRow('Thumbnail Overlay');
        const idleRow = createToggleRow('Keep Playing (Anti-Idle)');

        const reloadBtn = document.createElement('button');
        reloadBtn.type = 'button';
        reloadBtn.textContent = 'Reload Stream';
        Object.assign(reloadBtn.style, {
            marginTop: '2px',
            padding: '6px 10px',
            borderRadius: '8px',
            border: '1px solid rgba(255, 255, 255, 0.16)',
            background: 'rgba(255, 255, 255, 0.08)',
            color: '#f3f4f6',
            cursor: 'pointer',
            fontSize: '12px'
        });

        body.appendChild(statusRow);
        body.appendChild(tabBar);
        body.appendChild(scopeHint);
        body.appendChild(enabledRow.label);
        body.appendChild(strictRow.label);
        body.appendChild(thumbRow.label);
        body.appendChild(idleRow.label);
        body.appendChild(reloadBtn);

        panelEl.appendChild(header);
        panelEl.appendChild(body);
        document.body.appendChild(panelEl);

        panelRefs = {
            dot,
            statusEl,
            metaEl,
            body,
            collapseIcon,
            ytTabBtn,
            ytmTabBtn,
            scopeHint,
            strictLabel: strictRow.label,
            toggleEnabled: enabledRow.input,
            toggleStrict: strictRow.input,
            toggleThumb: thumbRow.input,
            toggleIdle: idleRow.input
        };

        header.addEventListener('click', () => {
            const currentCfg = getSiteConfig();
            currentCfg.panelCollapsed = !currentCfg.panelCollapsed;
            saveConfig();
            updateUI();
        });

        enabledRow.input.addEventListener('change', () => {
            toggleAudioOnlyMode(enabledRow.input.checked, state.selectedTab);
        });

        strictRow.input.addEventListener('change', () => {
            const ytCfg = getSiteConfig(SITE_KEYS.YOUTUBE);
            ytCfg.strictWatchBlock = strictRow.input.checked;
            saveConfig();
            updateUI();
            if (isWatchPage() && state.selectedTab === SITE_KEYS.YOUTUBE) {
                reloadCurrentVideoWithTime();
            }
        });

        thumbRow.input.addEventListener('change', () => {
            const targetCfg = getSiteConfig(state.selectedTab);
            targetCfg.showThumbnail = thumbRow.input.checked;
            saveConfig();
            if (state.selectedTab === getCurrentSiteKey()) {
                updateOverlay();
            }
        });

        idleRow.input.addEventListener('change', () => {
            const targetCfg = getSiteConfig(state.selectedTab);
            targetCfg.keepPlaying = idleRow.input.checked;
            saveConfig();
        });

        reloadBtn.addEventListener('click', () => {
            reloadCurrentVideoWithTime();
        });

        updateUI();
    }

    function toggleAudioOnlyMode(nextEnabled, targetSiteKey) {
        const siteKey = targetSiteKey || getCurrentSiteKey();
        const targetCfg = getSiteConfig(siteKey);
        targetCfg.enabled = typeof nextEnabled === 'boolean' ? nextEnabled : !targetCfg.enabled;
        saveConfig();

        // If user edited the other site's tab, just persist without disrupting current page
        if (siteKey !== getCurrentSiteKey()) {
            updateUI();
            return;
        }

        if (!targetCfg.enabled) {
            state.status = 'disabled';
            state.audioUrl = '';
            state.audioVideoId = '';
            state.appliedForVideoId = '';
            clearFallbackTimer();
            syncVideoVisibility();
            removeOverlay();
            updateUI();

            // Only reload if we actually replaced video.src on /watch
            if (isWatchPage() && targetCfg.strictWatchBlock) {
                reloadCurrentVideoWithTime();
            }
            return;
        }

        state.fallbackForVideoId = '';
        state.audioUrl = '';
        state.audioVideoId = '';
        state.appliedForVideoId = '';
        state.sawSabr = false;

        if (isYouTubeMusic()) {
            applyYouTubeMusicAudioMode();
            return;
        }

        if (isWatchPage() && targetCfg.strictWatchBlock) {
            state.status = 'waiting';
            updateUI();
            reloadCurrentVideoWithTime();
        } else {
            onTrackOrRouteChange();
        }
    }

    function styleTabButton(btn, isSelected) {
        if (isSelected) {
            btn.style.background = 'rgba(255, 255, 255, 0.16)';
            btn.style.borderColor = 'rgba(255, 255, 255, 0.2)';
            btn.style.color = '#ffffff';
        } else {
            btn.style.background = 'transparent';
            btn.style.borderColor = 'transparent';
            btn.style.color = '#9ca3af';
        }
    }

    function updateUI() {
        if (!panelEl || !panelRefs) {
            return;
        }

        panelEl.style.display = isTargetPage() ? 'block' : 'none';

        const currentSite = getCurrentSiteKey();
        const currentCfg = getSiteConfig(currentSite);
        const tabCfg = getSiteConfig(state.selectedTab);
        const isEditingCurrent = state.selectedTab === currentSite;

        const meta = getStatusMeta();
        panelRefs.dot.style.background = meta.color;
        panelRefs.statusEl.textContent = meta.text;
        panelRefs.metaEl.textContent = isYouTubeMusic()
            ? 'Stable'
            : `${state.blockedVideoRequests} blocked`;

        styleTabButton(panelRefs.ytTabBtn, state.selectedTab === SITE_KEYS.YOUTUBE);
        styleTabButton(panelRefs.ytmTabBtn, state.selectedTab === SITE_KEYS.YT_MUSIC);

        const siteLabel = state.selectedTab === SITE_KEYS.YT_MUSIC ? 'YouTube Music' : 'YouTube (/watch)';
        panelRefs.scopeHint.textContent = isEditingCurrent
            ? `Settings for ${siteLabel} (current)`
            : `Settings for ${siteLabel} (other site)`;

        panelRefs.strictLabel.style.display =
            state.selectedTab === SITE_KEYS.YOUTUBE ? 'flex' : 'none';
        panelRefs.body.style.display = currentCfg.panelCollapsed ? 'none' : 'flex';
        panelRefs.collapseIcon.textContent = currentCfg.panelCollapsed ? '+' : '−';

        panelRefs.toggleEnabled.checked = Boolean(tabCfg.enabled);
        panelRefs.toggleStrict.checked = Boolean(getSiteConfig(SITE_KEYS.YOUTUBE).strictWatchBlock);
        panelRefs.toggleThumb.checked = Boolean(tabCfg.showThumbnail);
        panelRefs.toggleIdle.checked = Boolean(tabCfg.keepPlaying);
    }

    // ========================================
    // KEYBOARD SHORTCUTS
    // ========================================

    function installShortcuts() {
        document.addEventListener('keydown', (event) => {
            if (!isTargetPage()) {
                return;
            }
            const tag = event.target && event.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || (event.target && event.target.isContentEditable)) {
                return;
            }

            // Alt + A: Toggle Audio-Only Mode for the current site only
            if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'a') {
                event.preventDefault();
                const currentSite = getCurrentSiteKey();
                const currentCfg = getSiteConfig(currentSite);
                toggleAudioOnlyMode(!currentCfg.enabled, currentSite);
            }
        });
    }

    // ========================================
    // INITIALIZATION
    // ========================================

    function initDom() {
        createPanel();
        installAntiIdle();
        installShortcuts();
        onTrackOrRouteChange();

        window.addEventListener('yt-navigate-finish', () => {
            lastUrl = location.href;
            onTrackOrRouteChange();
        });

        window.addEventListener('popstate', () => {
            if (location.href !== lastUrl) {
                lastUrl = location.href;
                onTrackOrRouteChange();
            }
        });

        // Periodic sync for SPA route/track changes (never overwrites video.src in this loop)
        setInterval(() => {
            if (document.body && (!panelEl || !document.body.contains(panelEl))) {
                createPanel();
            }

            if (location.href !== lastUrl) {
                lastUrl = location.href;
                onTrackOrRouteChange();
                return;
            }

            const cfg = getSiteConfig();
            if (!isTargetPage() || !cfg.enabled) {
                return;
            }

            if (isYouTubeMusic()) {
                applyYouTubeMusicAudioMode();
                return;
            }

            const vid = getCurrentVideoId();
            if (vid && vid !== state.videoId) {
                onTrackOrRouteChange();
            } else if (state.status === 'fallback' || state.status === 'low-quality') {
                applyLowestQuality();
                syncVideoVisibility();
                updateOverlay();
            }
        }, 1200);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDom, { once: true });
    } else {
        initDom();
    }
})();
