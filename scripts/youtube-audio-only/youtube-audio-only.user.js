// ==UserScript==
// @name         YouTube Audio Only
// @namespace    youtube-audio-only
// @version      1.0.1
// @description  Load audio-only streams on YouTube (/watch) and YouTube Music without downloading video streams
// @author       User
// @match        https://www.youtube.com/*
// @match        https://music.youtube.com/*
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
    // CONFIGURATION
    // ========================================

    const STORAGE_KEY = 'ytAudioOnlyConfig';

    const defaults = {
        enabled: true,
        showThumbnail: true,
        keepPlaying: true,
        panelCollapsed: false
    };

    const config = {
        ...defaults,
        ...GM_getValue(STORAGE_KEY, {})
    };

    function saveConfig() {
        GM_setValue(STORAGE_KEY, config);
    }

    // ========================================
    // STATE
    // ========================================

    const state = {
        videoId: '',
        audioUrl: '',
        audioMime: '',
        status: 'idle', // 'idle' | 'waiting' | 'active' | 'ytm-song' | 'fallback' | 'disabled'
        fallbackForVideoId: '',
        applyingAudio: false,
        fallbackTimer: null,
        blockedVideoRequests: 0,
        sawSabr: false
    };

    const observedVideos = new WeakSet();
    let panelEl = null;
    let panelRefs = null;
    let overlayEl = null;
    let lastUrl = location.href;

    // ========================================
    // PAGE & URL HELPERS
    // ========================================

    function isYouTubeMusic() {
        return location.hostname === 'music.youtube.com';
    }

    function isWatchPage() {
        return location.hostname === 'www.youtube.com' && location.pathname === '/watch';
    }

    function isTargetPage() {
        return isYouTubeMusic() || isWatchPage();
    }

    function isAudioOnlyActiveForCurrentTrack() {
        if (!config.enabled || !isTargetPage()) {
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
        if (!isYouTubeMusic() || !config.enabled) {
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
        // Strip chunk/range parameters so the browser streams the full audio via native HTTP range requests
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

        if (!isAudioOnlyActiveForCurrentTrack()) {
            return { block: false };
        }

        // Block video streams so no video data is downloaded
        if (info.mime.startsWith('video/')) {
            state.blockedVideoRequests += 1;
            updateUI();
            return { block: true };
        }

        // Capture deciphered audio stream URL
        if (info.mime.startsWith('audio/')) {
            const cleanUrl = buildCleanAudioUrl(info.parsed);
            if (cleanUrl && cleanUrl !== state.audioUrl) {
                state.audioUrl = cleanUrl;
                state.audioMime = info.mime;
                scheduleApplyAudioStream();
            }
            return { block: false };
        }

        // Detect SABR/UMP streams (no mime param in URL) so we can fall back promptly
        if (info.isSabr) {
            state.sawSabr = true;
        }

        return { block: false };
    }

    function installNetworkHooks() {
        // Hook window.fetch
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

        // Hook XMLHttpRequest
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

    // Install hooks immediately at document-start
    installNetworkHooks();

    // ========================================
    // VIDEO VISIBILITY & AUDIO STREAM CONTROL
    // ========================================

    function syncVideoVisibility() {
        const video = getActiveVideo();
        if (!video) {
            return;
        }

        const shouldHideVideo =
            config.enabled &&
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

    function scheduleApplyAudioStream() {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => applyAudioStream(), { once: true });
            return;
        }
        setTimeout(() => applyAudioStream(), 50);
    }

    function applyAudioStream() {
        if (!isAudioOnlyActiveForCurrentTrack()) {
            syncVideoVisibility();
            return;
        }

        // On YouTube Music, prefer native Song mode first when available
        if (isYouTubeMusic() && trySwitchYouTubeMusicToSong()) {
            state.status = 'ytm-song';
            clearFallbackTimer();
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        const video = getActiveVideo();
        if (!video) {
            return;
        }

        registerVideoListeners(video);
        syncVideoVisibility();

        if (!state.audioUrl) {
            const direct = extractDirectAudioFromPlayerResponse();
            if (direct) {
                state.audioUrl = direct.url;
                state.audioMime = direct.mime;
            }
        }

        if (!state.audioUrl) {
            state.status = 'waiting';
            updateOverlay();
            updateUI();
            return;
        }

        if (video.src === state.audioUrl) {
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
            // Replacing blob: MediaSource URL detaches MSE and stops video chunk loading
            video.src = state.audioUrl;
            video.volume = prevVolume;
            video.muted = prevMuted;
            video.playbackRate = prevRate;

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

    function triggerFallbackForCurrentTrack() {
        const vid = getCurrentVideoId();
        clearFallbackTimer();

        if (!config.enabled || !isTargetPage()) {
            return;
        }

        if (vid) {
            state.fallbackForVideoId = vid;
        }
        state.status = 'fallback';
        state.audioUrl = '';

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
            if (isAudioOnlyActiveForCurrentTrack() && state.audioUrl && video.src === state.audioUrl) {
                triggerFallbackForCurrentTrack();
            }
        });

        video.addEventListener('loadeddata', () => {
            if (isAudioOnlyActiveForCurrentTrack() && video.src === state.audioUrl) {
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

        if (!isTargetPage()) {
            state.status = 'idle';
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        if (!config.enabled) {
            state.status = 'disabled';
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            return;
        }

        if (newVideoId !== state.videoId) {
            state.videoId = newVideoId;
            state.audioUrl = '';
            state.audioMime = '';
            state.fallbackForVideoId = '';
            state.sawSabr = false;
            state.status = 'waiting';
            clearFallbackTimer();

            // If no direct audio stream is captured (e.g. SABR/UMP-only stream), fall back to 144p + hidden video
            const timeoutMs = state.sawSabr ? 2500 : 4500;
            state.fallbackTimer = setTimeout(() => {
                if (state.status === 'waiting' && isAudioOnlyActiveForCurrentTrack()) {
                    if (isYouTubeMusic() && trySwitchYouTubeMusicToSong()) {
                        state.status = 'ytm-song';
                        syncVideoVisibility();
                        removeOverlay();
                        updateUI();
                        return;
                    }

                    const direct = extractDirectAudioFromPlayerResponse();
                    if (direct) {
                        state.audioUrl = direct.url;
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
        // Dismiss "Video paused. Continue watching?" confirmation dialogs
        setInterval(() => {
            if (!config.keepPlaying || !isTargetPage()) {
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

        // Keep audio playing when switching tabs
        document.addEventListener('visibilitychange', () => {
            if (!config.keepPlaying || !isTargetPage()) {
                return;
            }
            if (document.hidden) {
                const video = getActiveVideo();
                if (video && !video.paused && (state.status === 'active' || state.status === 'fallback')) {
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
        const shouldShow =
            config.enabled &&
            config.showThumbnail &&
            isTargetPage() &&
            !isYouTubeMusicInSongMode() &&
            (state.status === 'active' || state.status === 'waiting' || state.status === 'fallback');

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
        if (!config.enabled) {
            return { text: 'Video Mode', color: '#9ca3af' };
        }
        switch (state.status) {
            case 'active':
                return { text: 'Audio Only Active', color: '#22c55e' };
            case 'ytm-song':
                return { text: 'YT Music Song Mode', color: '#22c55e' };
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
            width: '236px',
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

        const statusRow = document.createElement('div');
        Object.assign(statusRow.style, {
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            color: '#d1d5db'
        });

        const statusEl = document.createElement('span');
        statusEl.textContent = 'Standby';

        const blockedEl = document.createElement('span');
        blockedEl.title = 'Blocked video stream requests';
        Object.assign(blockedEl.style, {
            fontSize: '11px',
            color: '#9ca3af'
        });
        blockedEl.textContent = '0 blocked';

        statusRow.appendChild(statusEl);
        statusRow.appendChild(blockedEl);

        const enabledRow = createToggleRow('Audio-Only Mode');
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
        body.appendChild(enabledRow.label);
        body.appendChild(thumbRow.label);
        body.appendChild(idleRow.label);
        body.appendChild(reloadBtn);

        panelEl.appendChild(header);
        panelEl.appendChild(body);
        document.body.appendChild(panelEl);

        panelRefs = {
            dot,
            statusEl,
            blockedEl,
            body,
            collapseIcon,
            toggleEnabled: enabledRow.input,
            toggleThumb: thumbRow.input,
            toggleIdle: idleRow.input
        };

        header.addEventListener('click', () => {
            config.panelCollapsed = !config.panelCollapsed;
            saveConfig();
            updateUI();
        });

        enabledRow.input.addEventListener('change', () => {
            toggleAudioOnlyMode(enabledRow.input.checked);
        });

        thumbRow.input.addEventListener('change', () => {
            config.showThumbnail = thumbRow.input.checked;
            saveConfig();
            updateOverlay();
        });

        idleRow.input.addEventListener('change', () => {
            config.keepPlaying = idleRow.input.checked;
            saveConfig();
        });

        reloadBtn.addEventListener('click', () => {
            reloadCurrentVideoWithTime();
        });

        updateUI();
    }

    function toggleAudioOnlyMode(nextEnabled) {
        config.enabled = typeof nextEnabled === 'boolean' ? nextEnabled : !config.enabled;
        saveConfig();

        if (!config.enabled) {
            state.status = 'disabled';
            state.audioUrl = '';
            syncVideoVisibility();
            removeOverlay();
            updateUI();
            if (isTargetPage()) {
                reloadCurrentVideoWithTime();
            }
            return;
        }

        state.fallbackForVideoId = '';
        state.audioUrl = '';
        state.sawSabr = false;
        state.status = 'waiting';
        updateUI();
        if (isTargetPage()) {
            reloadCurrentVideoWithTime();
        }
    }

    function updateUI() {
        if (!panelEl || !panelRefs) {
            return;
        }

        panelEl.style.display = isTargetPage() ? 'block' : 'none';

        const meta = getStatusMeta();
        panelRefs.dot.style.background = meta.color;
        panelRefs.statusEl.textContent = meta.text;
        panelRefs.blockedEl.textContent = `${state.blockedVideoRequests} blocked`;
        panelRefs.body.style.display = config.panelCollapsed ? 'none' : 'flex';
        panelRefs.collapseIcon.textContent = config.panelCollapsed ? '+' : '−';
        panelRefs.toggleEnabled.checked = config.enabled;
        panelRefs.toggleThumb.checked = config.showThumbnail;
        panelRefs.toggleIdle.checked = config.keepPlaying;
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

            // Alt + A: Toggle Audio-Only Mode
            if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'a') {
                event.preventDefault();
                toggleAudioOnlyMode(!config.enabled);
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

        // Listen for YouTube SPA navigation events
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

        // Periodic check for SPA URL, track changes, and YouTube Music Song/Video toggle
        setInterval(() => {
            if (document.body && (!panelEl || !document.body.contains(panelEl))) {
                createPanel();
            }

            if (location.href !== lastUrl) {
                lastUrl = location.href;
                onTrackOrRouteChange();
                return;
            }

            if (isTargetPage() && config.enabled) {
                if (isYouTubeMusic() && trySwitchYouTubeMusicToSong()) {
                    if (state.status !== 'ytm-song') {
                        state.status = 'ytm-song';
                        clearFallbackTimer();
                        syncVideoVisibility();
                        removeOverlay();
                        updateUI();
                    }
                    return;
                }

                const vid = getCurrentVideoId();
                if (vid && vid !== state.videoId) {
                    onTrackOrRouteChange();
                } else if (state.audioUrl && isAudioOnlyActiveForCurrentTrack()) {
                    const video = getActiveVideo();
                    if (video && video.src !== state.audioUrl && !state.applyingAudio) {
                        applyAudioStream();
                    }
                } else if (state.status === 'fallback') {
                    applyLowestQuality();
                    syncVideoVisibility();
                    updateOverlay();
                }
            }
        }, 1200);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDom, { once: true });
    } else {
        initDom();
    }
})();
