
// ==UserScript==
// @name         Facebook Reels Enhanced
// @namespace    fb-reels-enhanced
// @version      1.0.0
// @description  Auto Next, Auto Play, Volume, Speed, History, Focus Mode
// @author       User
// @match        https://www.facebook.com/*
// @match        https://facebook.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    // ========================================
    // CONFIGURATION
    // ========================================

    const defaults = {
        enabled: true,
        autoNext: true,
        skipAds: true,
        autoPlay: true,
        autoUnmute: true,
        rememberVolume: true,
        volume: 0.5,
        speed: 1,
        pauseHidden: true,
        resumeVisible: true,
        saveHistory: true,
        hideComments: false,
        focusMode: false,
        panelCollapsed: false
    };

    const config = {
        ...defaults,
        ...GM_getValue('fbReelsConfig', {})
    };

    let history = GM_getValue('fbReelsHistory', []);
    let activeVideo = null;
    let lastNextTime = 0;
    let wasPlaying = false;
    let lastUrl = '';
    let panel = null;
    let applyingSettings = false;

    const initializedVideos = new WeakSet();
    const processedVideos = new WeakSet();
    const hiddenElements = new Set();

    function saveConfig() {
        GM_setValue('fbReelsConfig', config);
    }

    function isReelsPage() {
        return /^\/reels?(\/|$)/i.test(location.pathname);
    }

    // ========================================
    // VIDEO DETECTION
    // ========================================

    function getActiveVideo() {
        const videos = [...document.querySelectorAll('video')];

        let selected = null;
        let maxScore = 0;

        for (const video of videos) {
            const rect = video.getBoundingClientRect();

            if (rect.width < 100 || rect.height < 100) {
                continue;
            }

            const width = Math.max(
                0,
                Math.min(rect.right, innerWidth)
                - Math.max(rect.left, 0)
            );

            const height = Math.max(
                0,
                Math.min(rect.bottom, innerHeight)
                - Math.max(rect.top, 0)
            );

            const score = width * height;

            if (score > maxScore) {
                selected = video;
                maxScore = score;
            }
        }

        return selected;
    }

    function applyVideoSettings(video) {
        if (!video) return;

        applyingSettings = true;

        try {
            if (config.rememberVolume) {
                video.volume = config.volume;
            }

            video.playbackRate = config.speed;

            if (config.autoUnmute) {
                video.muted = false;
            }

            if (config.autoNext) {
                video.loop = false;
            }
        } finally {
            applyingSettings = false;
        }
    }

    function playVideo(video = activeVideo) {
        if (!video || document.hidden) return;

        video.play().catch(() => {
            // Browser may block autoplay with sound.
        });
    }

    function initializeVideo(video) {
        if (!video || initializedVideos.has(video)) {
            return;
        }

        initializedVideos.add(video);

        video.addEventListener('ended', () => {
            if (
                config.enabled &&
                isReelsPage() &&
                config.autoNext &&
                video === activeVideo &&
                !document.hidden
            ) {
                nextReel();
            }
        });

        // Fallback when Facebook uses looping playback.
        let previousTime = 0;

        video.addEventListener('timeupdate', () => {
            if (
                !config.enabled ||
                !isReelsPage() ||
                video !== activeVideo
            ) {
                return;
            }

            const duration = video.duration;
            const current = video.currentTime;

            if (
                config.autoNext &&
                !document.hidden &&
                Number.isFinite(duration) &&
                duration > 1 &&
                previousTime > duration * 0.90 &&
                current < 0.5 &&
                !video.seeking
            ) {
                nextReel();
            }

            previousTime = current;

            if (current >= 3) {
                addHistory(video);
            }
        });

        video.addEventListener('volumechange', () => {
            if (
                !config.enabled ||
                !isReelsPage() ||
                applyingSettings ||
                !config.rememberVolume ||
                video !== activeVideo
            ) {
                return;
            }

            config.volume = video.volume;
            saveConfig();
            updatePanel();
        });

        video.addEventListener('loadedmetadata', () => {
            processedVideos.delete(video);

            if (
                config.enabled &&
                isReelsPage() &&
                video === activeVideo
            ) {
                applyVideoSettings(video);
            }
        });
    }

    // ========================================
    // NAVIGATION
    // ========================================

    function findNavigationButton(direction) {
        const patterns = direction === 'next'
            ? [
                /^next( reel| video)?$/i,
                /^(reel|video|thước phim) tiếp theo$/i,
                /^tiếp theo$/i
            ]
            : [
                /^previous( reel| video)?$/i,
                /^(reel|video|thước phim) trước( đó)?$/i,
                /^quay lại$/i
            ];

        const buttons = document.querySelectorAll(
            'button, [role="button"]'
        );

        for (const button of buttons) {
            if (panel?.contains(button)) continue;

            const label = (
                button.getAttribute('aria-label') ||
                button.getAttribute('title') ||
                ''
            ).trim();

            const rect = button.getBoundingClientRect();

            if (
                rect.width > 0 &&
                rect.height > 0 &&
                rect.bottom > 0 &&
                rect.top < innerHeight &&
                patterns.some(pattern => pattern.test(label))
            ) {
                return button;
            }
        }

        return null;
    }

    function scrollReel(direction) {
        const delta = direction === 'next' ? 1 : -1;
        let element = activeVideo?.parentElement;

        while (element && element !== document.body) {
            const style = getComputedStyle(element);

            if (
                /auto|scroll/.test(style.overflowY) &&
                element.scrollHeight > element.clientHeight + 20
            ) {
                element.scrollBy({
                    top: element.clientHeight * delta,
                    behavior: 'smooth'
                });

                return;
            }

            element = element.parentElement;
        }

        window.scrollBy({
            top: innerHeight * delta,
            behavior: 'smooth'
        });
    }

    function navigateReel(direction) {
        if (Date.now() - lastNextTime < 1200) return;

        lastNextTime = Date.now();

        const button = findNavigationButton(direction);

        if (button) {
            button.click();
        } else {
            scrollReel(direction);
        }
    }

    function nextReel() {
        navigateReel('next');
    }

    function previousReel() {
        navigateReel('previous');
    }

    // ========================================
    // AD DETECTION
    // ========================================

    function isAdvertisement(video) {
        if (!video) return false;

        const container = video.closest(
            '[role="article"], article'
        );

        if (!container) return false;

        const labels = container.querySelectorAll(
            'span, [aria-label]'
        );

        const adLabels = [
            'sponsored',
            'quảng cáo',
            'được tài trợ'
        ];

        return [...labels].some(element => {
            const text = (
                element.getAttribute('aria-label') ||
                element.textContent ||
                ''
            ).trim().toLowerCase();

            return adLabels.includes(text);
        });
    }

    // ========================================
    // WATCH HISTORY
    // ========================================

    function addHistory(video) {
        if (
            !config.saveHistory ||
            processedVideos.has(video)
        ) {
            return;
        }

        const match = location.pathname.match(
            /\/reels?\/([^/]+)/
        );

        if (!match) return;

        processedVideos.add(video);

        const url = location.origin + location.pathname;

        history = history.filter(item => item.url !== url);

        history.unshift({
            url: url,
            title: document.title,
            time: new Date().toISOString()
        });

        history = history.slice(0, 500);

        GM_setValue('fbReelsHistory', history);
        updatePanel();
    }

    function showHistory() {
        document.getElementById('fre-history')?.remove();

        const modal = document.createElement('div');

        modal.id = 'fre-history';

        Object.assign(modal.style, {
            position: 'fixed',
            inset: '10% 15%',
            background: '#18191a',
            color: '#fff',
            border: '1px solid #555',
            borderRadius: '12px',
            padding: '20px',
            overflow: 'auto',
            zIndex: '2147483647',
            fontFamily: 'Arial'
        });

        const closeButton = document.createElement('button');
        closeButton.textContent = 'Đóng';
        closeButton.style.float = 'right';
        closeButton.onclick = () => modal.remove();

        const title = document.createElement('h2');
        title.textContent = `Lịch sử (${history.length})`;

        modal.append(closeButton, title);

        for (const item of history) {
            const row = document.createElement('div');

            row.style.cssText =
                'padding:10px 0;border-bottom:1px solid #444';

            const link = document.createElement('a');

            link.href = item.url;
            link.textContent = item.url;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.style.color = '#70aaff';

            const time = document.createElement('div');

            time.textContent =
                new Date(item.time).toLocaleString('vi-VN');

            time.style.cssText =
                'font-size:12px;color:#aaa;margin-top:5px';

            row.append(link, time);
            modal.append(row);
        }

        document.body.append(modal);
    }

    function exportHistory() {
        const blob = new Blob(
            [JSON.stringify(history, null, 2)],
            { type: 'application/json' }
        );

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');

        a.href = url;
        a.download = 'facebook-reels-history.json';
        a.click();

        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    // ========================================
    // VIDEO DOWNLOAD
    // ========================================

    function downloadVideo() {
        const video = activeVideo || getActiveVideo();

        if (!video) {
            alert('Không tìm thấy video.');
            return;
        }

        const url = video.currentSrc || video.src;

        if (!/^https?:\/\//i.test(url)) {
            alert(
                'Video sử dụng Blob hoặc MediaSource. ' +
                'Không có URL tải trực tiếp.'
            );
            return;
        }

        window.open(url, '_blank', 'noopener,noreferrer');
    }

    // ========================================
    // FOCUS MODE
    // ========================================

    function hideElement(element) {
        if (!element || hiddenElements.has(element)) return;

        hiddenElements.add(element);
        element.classList.add('fre-hidden');
    }

    function restoreElements() {
        for (const element of hiddenElements) {
            element.classList.remove('fre-hidden');
        }

        hiddenElements.clear();
    }

    function applyFocusMode() {
        restoreElements();

        if (config.focusMode) {
            const selectors = [
                '[role="banner"]',
                '[role="navigation"]',
                '[role="complementary"]'
            ];

            document.querySelectorAll(
                selectors.join(',')
            ).forEach(element => {
                if (
                    !element.contains(activeVideo) &&
                    !element.contains(panel)
                ) {
                    hideElement(element);
                }
            });
        }

        if (config.hideComments) {
            const selectors = [
                '[role="complementary"][aria-label*="Comments"]',
                '[role="complementary"][aria-label*="Bình luận"]',
                '[role="region"][aria-label="Comments"]',
                '[role="region"][aria-label="Bình luận"]'
            ];

            document.querySelectorAll(
                selectors.join(',')
            ).forEach(element => {
                if (!element.contains(activeVideo)) {
                    hideElement(element);
                }
            });
        }
    }

    // ========================================
    // KEYBOARD SHORTCUTS
    // ========================================

    document.addEventListener('keydown', event => {
        if (!config.enabled || !isReelsPage()) return;

        const target = event.target;

        if (
            target.closest?.(
                'input, textarea, select, button, ' +
                '[contenteditable="true"]'
            ) ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey
        ) {
            return;
        }

        const video = activeVideo;

        if (!video) return;

        let handled = true;

        switch (event.key.toLowerCase()) {
            case 'arrowdown':
            case 'j':
                nextReel();
                break;

            case 'arrowup':
            case 'k':
                previousReel();
                break;

            case ' ':
                video.paused ? playVideo(video) : video.pause();
                break;

            case 'arrowright':
                video.currentTime += 5;
                break;

            case 'arrowleft':
                video.currentTime = Math.max(
                    0, video.currentTime - 5
                );
                break;

            case 'm':
                video.muted = !video.muted;
                break;

            case '+':
            case '=':
                video.volume = Math.min(
                    1, video.volume + 0.1
                );
                break;

            case '-':
                video.volume = Math.max(
                    0, video.volume - 0.1
                );
                break;

            case ']':
                config.speed = Math.min(
                    3, config.speed + 0.25
                );
                video.playbackRate = config.speed;
                saveConfig();
                break;

            case '[':
                config.speed = Math.max(
                    0.25, config.speed - 0.25
                );
                video.playbackRate = config.speed;
                saveConfig();
                break;

            case 'a':
                config.autoNext = !config.autoNext;
                saveConfig();
                break;

            case 'f':
                config.focusMode = !config.focusMode;
                saveConfig();
                applyFocusMode();
                break;

            case 'd':
                downloadVideo();
                break;

            case 'h':
                showHistory();
                break;

            default:
                handled = false;
        }

        if (handled) {
            event.preventDefault();
            event.stopPropagation();
            updatePanel();
        }
    }, true);

    // ========================================
    // TAB VISIBILITY
    // ========================================

    document.addEventListener('visibilitychange', () => {
        if (
            !config.enabled ||
            !isReelsPage() ||
            !activeVideo
        ) {
            return;
        }

        if (document.hidden && config.pauseHidden) {
            wasPlaying = !activeVideo.paused;
            activeVideo.pause();
        } else if (
            !document.hidden &&
            config.resumeVisible &&
            wasPlaying
        ) {
            playVideo();
            wasPlaying = false;
        }
    });

    // ========================================
    // CONTROL PANEL
    // ========================================

    function createPanel() {
        if (panel) return;

        const style = document.createElement('style');

        style.textContent = `
            .fre-hidden {
                display: none !important;
            }

            #fre-panel {
                position: fixed;
                right: 16px;
                bottom: 16px;
                width: 245px;
                z-index: 2147483646;
                background: rgba(24,25,26,.96);
                color: #e4e6eb;
                border: 1px solid #444;
                border-radius: 12px;
                padding: 12px;
                font: 13px Arial, sans-serif;
                box-shadow: 0 4px 20px #0005;
                backdrop-filter: blur(10px);
            }

            #fre-panel * {
                box-sizing: border-box;
            }

            #fre-panel button {
                background: #3a3b3c;
                color: white;
                border: 0;
                border-radius: 6px;
                padding: 7px 10px;
                cursor: pointer;
                font-size: 12px;
            }

            #fre-panel button:hover {
                background: #505154;
            }

            #fre-panel label {
                display: flex;
                align-items: center;
                justify-content: space-between;
                padding: 5px 0;
                cursor: pointer;
            }

            #fre-panel input[type="checkbox"] {
                accent-color: #1877f2;
                width: 16px;
                height: 16px;
            }

            #fre-panel input[type="range"] {
                width: 100%;
                accent-color: #1877f2;
            }

            #fre-panel .fre-row {
                display: flex;
                gap: 5px;
                margin-top: 8px;
            }

            #fre-panel .fre-row button {
                flex: 1;
            }

            #fre-panel .fre-divider {
                border-top: 1px solid #444;
                margin: 10px 0;
            }

            #fre-panel select {
                background: #3a3b3c;
                color: white;
                border: none;
                padding: 5px;
                border-radius: 4px;
            }
        `;

        document.head.append(style);

        panel = document.createElement('div');
        panel.id = 'fre-panel';

        panel.innerHTML = `
            <div style="
                display:flex;
                align-items:center;
                justify-content:space-between
            ">
                <strong>Reels Enhanced</strong>
                <button id="fre-collapse">−</button>
            </div>

            <div id="fre-content">

                <div class="fre-divider"></div>

                <div id="fre-settings"></div>

                <div class="fre-divider"></div>

                <label>
                    Âm lượng
                    <span id="fre-volume-label">50%</span>
                </label>

                <input id="fre-volume"
                    type="range"
                    min="0"
                    max="100"
                    step="1">

                <label>
                    Tốc độ phát
                    <select id="fre-speed"></select>
                </label>

                <div class="fre-divider"></div>

                <div class="fre-row">
                    <button id="fre-prev">◀ Trước</button>
                    <button id="fre-play">Play/Pause</button>
                    <button id="fre-next">Sau ▶</button>
                </div>

                <div class="fre-row">
                    <button id="fre-download">Tải video</button>
                    <button id="fre-history-btn">Lịch sử</button>
                </div>

                <div class="fre-row">
                    <button id="fre-export">Export</button>
                    <button id="fre-clear">Xóa lịch sử</button>
                </div>

                <div class="fre-divider"></div>

                <div id="fre-status" style="
                    font-size:11px;
                    color:#aaa;
                    line-height:1.5
                "></div>

            </div>
        `;

        document.body.append(panel);

        const settings = [
            ['enabled', 'Kích hoạt'],
            ['autoNext', 'Tự chuyển Reel'],
            ['skipAds', 'Bỏ qua quảng cáo'],
            ['autoPlay', 'Tự động phát'],
            ['autoUnmute', 'Tự bật âm thanh'],
            ['rememberVolume', 'Nhớ âm lượng'],
            ['pauseHidden', 'Dừng khi chuyển tab'],
            ['resumeVisible', 'Phát khi quay lại'],
            ['saveHistory', 'Lưu lịch sử'],
            ['hideComments', 'Ẩn bình luận'],
            ['focusMode', 'Chế độ tập trung']
        ];

        const settingsContainer = panel.querySelector(
            '#fre-settings'
        );

        for (const [key, text] of settings) {
            const label = document.createElement('label');
            const checkbox = document.createElement('input');

            checkbox.type = 'checkbox';
            checkbox.id = 'fre-' + key;
            checkbox.checked = config[key];

            label.append(document.createTextNode(text), checkbox);

            checkbox.onchange = () => {
                config[key] = checkbox.checked;
                saveConfig();

                if (config.enabled) {
                    applyVideoSettings(activeVideo);
                    applyFocusMode();

                    if (config.autoPlay) {
                        playVideo();
                    }
                } else {
                    restoreElements();
                }

                updatePanel();
            };

            settingsContainer.append(label);
        }

        const volume = panel.querySelector('#fre-volume');

        volume.oninput = () => {
            config.volume = Number(volume.value) / 100;

            if (activeVideo && config.enabled) {
                activeVideo.volume = config.volume;
            }

            saveConfig();
            updatePanel();
        };

        const speed = panel.querySelector('#fre-speed');

        for (let value = 0.25; value <= 3; value += 0.25) {
            const option = document.createElement('option');

            option.value = value;
            option.textContent = value + 'x';

            speed.append(option);
        }

        speed.onchange = () => {
            config.speed = Number(speed.value);

            if (activeVideo && config.enabled) {
                activeVideo.playbackRate = config.speed;
            }

            saveConfig();
            updatePanel();
        };

        panel.querySelector('#fre-collapse').onclick = () => {
            config.panelCollapsed = !config.panelCollapsed;
            saveConfig();
            updatePanel();
        };

        panel.querySelector('#fre-prev').onclick = previousReel;
        panel.querySelector('#fre-next').onclick = nextReel;

        panel.querySelector('#fre-play').onclick = () => {
            if (!activeVideo) return;

            activeVideo.paused
                ? playVideo()
                : activeVideo.pause();
        };

        panel.querySelector('#fre-download').onclick =
            downloadVideo;

        panel.querySelector('#fre-history-btn').onclick =
            showHistory;

        panel.querySelector('#fre-export').onclick =
            exportHistory;

        panel.querySelector('#fre-clear').onclick = () => {
            if (!confirm('Xóa toàn bộ lịch sử Reel?')) return;

            history = [];
            GM_setValue('fbReelsHistory', history);
            updatePanel();
        };

        updatePanel();
    }

    function updatePanel() {
        if (!panel) return;

        panel.querySelector('#fre-content').style.display =
            config.panelCollapsed ? 'none' : 'block';

        panel.querySelector('#fre-collapse').textContent =
            config.panelCollapsed ? '+' : '−';

        panel.querySelector('#fre-volume').value =
            Math.round(config.volume * 100);

        panel.querySelector('#fre-volume-label').textContent =
            Math.round(config.volume * 100) + '%';

        panel.querySelector('#fre-speed').value = config.speed;

        for (const key of Object.keys(config)) {
            const checkbox = panel.querySelector('#fre-' + key);

            if (checkbox?.type === 'checkbox') {
                checkbox.checked = config[key];
            }
        }

        panel.querySelector('#fre-status').textContent =
            `${config.enabled ? 'Đang hoạt động' : 'Đã tắt'} | ` +
            `Lịch sử: ${history.length} video | ` +
            `v1.0.0`;
    }

    // ========================================
    // MAIN LOOP
    // ========================================

    function scan() {
        if (!isReelsPage()) {
            if (panel) panel.style.display = 'none';

            restoreElements();

            activeVideo = null;
            lastUrl = '';
            return;
        }

        createPanel();
        panel.style.display = 'block';

        if (!config.enabled) return;

        const urlChanged = lastUrl !== location.href;

        if (urlChanged) {
            lastUrl = location.href;
        }

        const video = getActiveVideo();

        if (!video) return;

        const videoChanged = activeVideo !== video;

        if (videoChanged || urlChanged) {
            if (
                videoChanged &&
                activeVideo &&
                !activeVideo.paused
            ) {
                activeVideo.pause();
            }

            activeVideo = video;
            processedVideos.delete(video);

            initializeVideo(video);
            applyVideoSettings(video);
            applyFocusMode();

            if (config.autoPlay && !document.hidden) {
                playVideo(video);
            }
        }

        if (
            config.skipAds &&
            !document.hidden &&
            isAdvertisement(video)
        ) {
            nextReel();
        }
    }

    // Limit repeated scans caused by Facebook DOM updates.
    let scanTimer = null;

    function scheduleScan() {
        if (scanTimer !== null) return;

        scanTimer = setTimeout(() => {
            scanTimer = null;
            scan();
        }, 300);
    }

    const observer = new MutationObserver(records => {
        const externalChange = records.some(record => {
            return !panel?.contains(record.target);
        });

        if (externalChange) {
            scheduleScan();
        }
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

    window.addEventListener('scroll', scheduleScan, true);
    window.addEventListener('popstate', scheduleScan);
    window.addEventListener('resize', scheduleScan);

    // Fallback for SPA navigation and reused video elements.
    setInterval(scan, 1000);

    scan();

    console.log('[Reels Enhanced] Initialized v1.0.0');

})();
