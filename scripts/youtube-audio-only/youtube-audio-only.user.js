// ==UserScript==
// @name         YouTube Audio Only
// @namespace    youtube-audio-only
// @version      1.0.0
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
        status: 'idle', // 'idle' | 'waiting' | 'active' | 'fallback' | 'disabled'
        fallbackForVideoId: '',
        applyingAudio: false,
        fallbackTimer: null,
        blockedVideoRequests: 0
    };

    const observedVideos = new WeakSet();
    let panelEl = null;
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
            return { parsed, mime };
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
                .filter((fmt) => fmt && typeof fmt.url === 'string' && typeof fmt.mimeType === 'string' && fmt.mimeType.startsWith('audio/'))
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
        }

        return { block: false };
    }

    function installNetworkHooks() {
        // Hook window.fetch
        const originalFetch = pageWindow.fetch;
        if (typeof originalFetch === 'function') {
            pageWindow.fetch = function (input, init) {
                const reqUrl = typeof input === 'string'
                    ? input
                    : (input && typeof input.url === 'string' ? input.url : '');

                const decision = handlePlaybackRequest(reqUrl);
                if (decision.block) {
                    return Promise.reject(new DOMException('Video stream blocked by YouTube Audio Only', 'AbortError'));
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
    // AUDIO STREAM APPLICATION & FALLBACK
    // ========================================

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
            return;
        }

        const video = getActiveVideo();
        if (!video) {
            return;
        }

        registerVideoListeners(video);

        if (!state.audioUrl) {
            const direct = extractDirectAudioFromPlayerResponse();
            if (direct) {
                state.audioUrl = direct.url;
                state.audioMime = direct.mime;
            }
        }

        if (!state.audioUrl) {
            state.status = 'waiting';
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
                video.addEventListener('loadedmetadata', () => {
                    if (Number.isFinite(video.duration) && prevTime < video.duration) {
                        video.currentTime = prevTime;
                    }
                }, { once: true });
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

        // Attempt to drop quality to lowest available (144p / tiny) as fallback
        const player = getMoviePlayer();
        if (player) {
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
            removeOverlay();
            updateUI();
            return;
        }

        if (!config.enabled) {
            state.status = 'disabled';
            removeOverlay();
            updateUI();
            return;
        }

        if (newVideoId !== state.videoId) {
            state.videoId = newVideoId;
            state.audioUrl = '';
            state.audioMime = '';
            state.fallbackForVideoId = '';
            state.status = 'waiting';
            clearFallbackTimer();

            // If no direct audio stream is captured within 8s (e.g. SABR-only stream), fall back gracefully
            state.fallbackTimer = setTimeout(() => {
                if (state.status === 'waiting' && isAudioOnlyActiveForCurrentTrack()) {
                    const direct = extractDirectAudioFromPlayerResponse();
                    if (direct) {
                        state.audioUrl = direct.url;
                        state.audioMime = direct.mime;
                        applyAudioStream();
                    } else {
                        triggerFallbackForCurrentTrack();
                    }
                }
            }, 8000);
        }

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
                if (video && !video.paused && state.status === 'active') {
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
    // THUMBNAIL OVERLAY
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
    // FLOATING CONTROL PANEL
    // ========================================

    function getStatusMeta() {
        if (!config.enabled) {
            return { text: 'Video Mode', color: '#9ca3af' };
        }
        switch (state.status) {
            case 'active':
                return { text: 'Audio Only Active', color: '#22c55e' };
            case 'waiting':
                return { text: 'Capturing Audio...', color: '#f59e0b' };
            case 'fallback':
                return { text: 'Fallback (144p)', color: '#eab308' };
            default:
                return { text: 'Standby', color: '#9ca3af' };
        }
    }

    function createPanel() {
        if (panelEl || !document.body) {
            return;
        }

        panelEl = document.createElement('div');
        panelEl.id = 'yt-audio-only-panel';
        Object.assign(panelEl.style, {
            position: 'fixed',
            right: '16px',
            bottom: isYouTubeMusic() ? '86px' : '16px',
            zIndex: '2147483640',
            width: '232px',
            background: 'rgba(18, 18, 22, 0.92)',
            color: '#f3f4f6',
            border: '1px solid rgba(255, 255, 255, 0.14)',
            borderRadius: '12px',
            boxShadow: '0 8px 28px rgba(0, 0, 0, 0.45)',
            fontFamily: 'Roboto, Arial, sans-serif',
            fontSize: '12px',
            backdropFilter: 'blur(10px)',
            overflow: 'hidden'
        });

        panelEl.innerHTML = `
            <div id="yt-ao-header" style="display:flex;align-items:center;justify-content:space-between;padding:10px 12px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,0.08);">
                <div style="display:flex;align-items:center;gap:8px;font-weight:600;">
                    <span id="yt-ao-dot" style="width:8px;height:8px;border-radius:50%;background:#22c55e;display:inline-block;"></span>
                    <span>YT Audio Only</span>
                </div>
                <span id="yt-ao-collapse-icon" style="opacity:0.7;font-size:11px;">−</span>
            </div>
            <div id="yt-ao-body" style="padding:10px 12px;display:flex;flex-direction:column;gap:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;color:#d1d5db;">
                    <span id="yt-ao-status">Standby</span>
                    <span id="yt-ao-blocked" title="Blocked video stream requests" style="font-size:11px;color:#9ca3af;">0 blocked</span>
                </div>
                <label style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;">
                    <span>Audio-Only Mode</span>
                    <input id="yt-ao-toggle-enabled" type="checkbox" style="cursor:pointer;" />
                </label>
                <label style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;">
                    <span>Thumbnail Overlay</span>
                    <input id="yt-ao-toggle-thumb" type="checkbox" style="cursor:pointer;" />
                </label>
                <label style="display:flex;justify-content:space-between;align-items:center;cursor:pointer;">
                    <span>Keep Playing (Anti-Idle)</span>
                    <input id="yt-ao-toggle-idle" type="checkbox" style="cursor:pointer;" />
                </label>
                <button id="yt-ao-reload" type="button" style="margin-top:2px;padding:6px 10px;border-radius:8px;border:1px solid rgba(255,255,255,0.16);background:rgba(255,255,255,0.08);color:#f3f4f6;cursor:pointer;font-size:12px;">
                    Reload Stream
                </button>
            </div>
        `;

        document.body.appendChild(panelEl);

        const header = panelEl.querySelector('#yt-ao-header');
        const toggleEnabled = panelEl.querySelector('#yt-ao-toggle-enabled');
        const toggleThumb = panelEl.querySelector('#yt-ao-toggle-thumb');
        const toggleIdle = panelEl.querySelector('#yt-ao-toggle-idle');
        const reloadBtn = panelEl.querySelector('#yt-ao-reload');

        header.addEventListener('click', () => {
            config.panelCollapsed = !config.panelCollapsed;
            saveConfig();
            updateUI();
        });

        toggleEnabled.addEventListener('change', () => {
            toggleAudioOnlyMode(toggleEnabled.checked);
        });

        toggleThumb.addEventListener('change', () => {
            config.showThumbnail = toggleThumb.checked;
            saveConfig();
            updateOverlay();
        });

        toggleIdle.addEventListener('change', () => {
            config.keepPlaying = toggleIdle.checked;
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
            removeOverlay();
            updateUI();
            if (isTargetPage()) {
                reloadCurrentVideoWithTime();
            }
            return;
        }

        state.fallbackForVideoId = '';
        state.audioUrl = '';
        state.status = 'waiting';
        updateUI();
        if (isTargetPage()) {
            reloadCurrentVideoWithTime();
        }
    }

    function updateUI() {
        if (!panelEl) {
            return;
        }

        panelEl.style.display = isTargetPage() ? 'block' : 'none';

        const dot = panelEl.querySelector('#yt-ao-dot');
        const statusEl = panelEl.querySelector('#yt-ao-status');
        const blockedEl = panelEl.querySelector('#yt-ao-blocked');
        const body = panelEl.querySelector('#yt-ao-body');
        const collapseIcon = panelEl.querySelector('#yt-ao-collapse-icon');
        const toggleEnabled = panelEl.querySelector('#yt-ao-toggle-enabled');
        const toggleThumb = panelEl.querySelector('#yt-ao-toggle-thumb');
        const toggleIdle = panelEl.querySelector('#yt-ao-toggle-idle');

        const meta = getStatusMeta();
        if (dot) {
            dot.style.background = meta.color;
        }
        if (statusEl) {
            statusEl.textContent = meta.text;
        }
        if (blockedEl) {
            blockedEl.textContent = `${state.blockedVideoRequests} blocked`;
        }
        if (body) {
            body.style.display = config.panelCollapsed ? 'none' : 'flex';
        }
        if (collapseIcon) {
            collapseIcon.textContent = config.panelCollapsed ? '+' : '−';
        }
        if (toggleEnabled) {
            toggleEnabled.checked = config.enabled;
        }
        if (toggleThumb) {
            toggleThumb.checked = config.showThumbnail;
        }
        if (toggleIdle) {
            toggleIdle.checked = config.keepPlaying;
        }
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

        // Periodic check for SPA URL or track changes (especially on YouTube Music)
        setInterval(() => {
            if (!panelEl && document.body) {
                createPanel();
            }

            if (location.href !== lastUrl) {
                lastUrl = location.href;
                onTrackOrRouteChange();
                return;
            }

            if (isTargetPage() && config.enabled) {
                const vid = getCurrentVideoId();
                if (vid && vid !== state.videoId) {
                    onTrackOrRouteChange();
                } else if (state.audioUrl && isAudioOnlyActiveForCurrentTrack()) {
                    const video = getActiveVideo();
                    if (video && video.src !== state.audioUrl && !state.applyingAudio) {
                        applyAudioStream();
                    }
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
