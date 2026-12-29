// ==UserScript==
// @name         Windows ISO Direct Downloader
// @namespace    windows-iso-downloader
// @version      1.0.0
// @description  Download official Windows 10 & Windows 11 ISO files directly on Microsoft's software-download pages without Media Creation Tool
// @author       User
// @match        https://www.microsoft.com/*/software-download/windows10*
// @match        https://www.microsoft.com/*/software-download/windows11*
// @match        https://www.microsoft.com/software-download/windows10*
// @match        https://www.microsoft.com/software-download/windows11*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_setClipboard
// @connect      microsoft.com
// @connect      www.microsoft.com
// @connect      vlscppe.microsoft.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    // ========================================
    // CONSTANTS & CONFIGURATION
    // ========================================

    const STORAGE_KEY = 'winIsoDownloaderConfig';
    const DEFAULT_PROFILE_ID = '606624d44113';
    const ORG_ID = 'y6jn8c31';
    const LINUX_UA = 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0';
    const CONNECTOR_BASE = 'https://www.microsoft.com/software-download-connector/api';

    const PRIORITY_LANGUAGES = [
        'English (United States)',
        'English International',
        'Vietnamese'
    ];

    const defaults = {
        targetOs: detectCurrentOsFromUrl(),
        preferredLanguage: 'English (United States)',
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
        os: detectCurrentOsFromUrl(),
        profileId: DEFAULT_PROFILE_ID,
        sessionId: '',
        sessionWhitelisted: false,
        editions: [], // [{ id, name }]
        selectedEditionId: '',
        skus: [], // [{ id, language, localizedLanguage }]
        selectedSkuId: '',
        downloads: [], // [{ uri, label, filename, expiration }]
        loading: false,
        statusType: 'idle', // 'idle' | 'loading' | 'success' | 'error'
        statusMessage: 'Sẵn sàng lấy link ISO chính thức từ Microsoft.'
    };

    const refs = {};

    // ========================================
    // URL & LOCALE HELPERS
    // ========================================

    function detectCurrentOsFromUrl() {
        const path = location.pathname.toLowerCase();
        if (path.includes('windows10')) {
            return 'windows10';
        }
        return 'windows11';
    }

    function getLocaleInfo() {
        const match = location.pathname.match(/^\/([a-z]{2}-[a-z]{2})\//i);
        if (match) {
            const parts = match[1].split('-');
            return {
                slug: `${parts[0].toLowerCase()}-${parts[1].toLowerCase()}`,
                apiLocale: `${parts[0].toLowerCase()}-${parts[1].toUpperCase()}`
            };
        }
        return {
            slug: 'en-us',
            apiLocale: 'en-US'
        };
    }

    function getTargetPageUrl(os) {
        const { slug } = getLocaleInfo();
        const page = os === 'windows10' ? 'windows10ISO' : 'windows11';
        return `https://www.microsoft.com/${slug}/software-download/${page}`;
    }

    function generateUuid() {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return crypto.randomUUID();
        }
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
            const r = (Math.random() * 16) | 0;
            const v = c === 'x' ? r : (r & 0x3) | 0x8;
            return v.toString(16);
        });
    }

    function getOrCreateSessionId() {
        if (state.sessionId) {
            return state.sessionId;
        }
        const domSession =
            document.querySelector('input[id*="session" i]')?.value ||
            document.querySelector('[data-session-id]')?.getAttribute('data-session-id');

        if (domSession && /^[0-9a-f-]{36}$/i.test(domSession.trim())) {
            state.sessionId = domSession.trim();
            state.sessionWhitelisted = true;
            return state.sessionId;
        }

        state.sessionId = generateUuid();
        state.sessionWhitelisted = false;
        return state.sessionId;
    }

    function resetSessionId() {
        state.sessionId = generateUuid();
        state.sessionWhitelisted = false;
        return state.sessionId;
    }

    // ========================================
    // NETWORK HELPERS
    // ========================================

    function gmRequest(options) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: options.method || 'GET',
                url: options.url,
                headers: options.headers || {},
                timeout: options.timeout || 25000,
                onload: (response) => {
                    if (response.status >= 200 && response.status < 300) {
                        resolve(response);
                    } else {
                        reject(new Error(`HTTP ${response.status} khi gọi ${options.url}`));
                    }
                },
                onerror: () => reject(new Error(`Lỗi mạng khi gọi ${options.url}`)),
                ontimeout: () => reject(new Error(`Hết thời gian chờ khi gọi ${options.url}`))
            });
        });
    }

    async function whitelistSession(sessionId) {
        if (state.sessionWhitelisted) {
            return;
        }
        const tagUrl = `https://vlscppe.microsoft.com/tags?org_id=${ORG_ID}&session_id=${encodeURIComponent(sessionId)}`;
        try {
            await gmRequest({
                url: tagUrl,
                headers: {
                    'User-Agent': LINUX_UA,
                    Accept: '*/*'
                },
                timeout: 10000
            });
            state.sessionWhitelisted = true;
        } catch (_) {
            // Non-fatal: browser session on microsoft.com may already be valid.
        }
    }

    async function fetchConnectorJson(url, refererUrl, preferPageFetch) {
        let pageFetchError = null;

        if (preferPageFetch) {
            try {
                const res = await fetch(url, {
                    method: 'GET',
                    credentials: 'include',
                    headers: {
                        Accept: 'application/json, text/plain, */*'
                    }
                });
                if (res.ok) {
                    const data = await res.json();
                    if (!hasApiErrors(data)) {
                        return data;
                    }
                    pageFetchError = extractApiError(data);
                }
            } catch (err) {
                pageFetchError = err.message;
            }
        }

        try {
            const response = await gmRequest({
                url,
                headers: {
                    Accept: 'application/json, text/plain, */*',
                    Referer: refererUrl,
                    'User-Agent': LINUX_UA
                }
            });
            const data = JSON.parse(response.responseText);
            if (hasApiErrors(data)) {
                throw new Error(extractApiError(data));
            }
            return data;
        } catch (err) {
            throw new Error(err.message || pageFetchError || 'Không thể kết nối API Microsoft.');
        }
    }

    function hasApiErrors(data) {
        return Array.isArray(data?.Errors) && data.Errors.length > 0;
    }

    function extractApiError(data) {
        if (!Array.isArray(data?.Errors) || data.Errors.length === 0) {
            return 'Microsoft trả về lỗi không xác định.';
        }
        const first = data.Errors[0];
        const key = first.Key || '';
        const value = first.Value || '';
        if (/Sentinel/i.test(key) || /unable to complete your request/i.test(value)) {
            return 'Microsoft Sentinel tạm chặn yêu cầu tự động (Error 715-123130). Hãy tắt VPN/Proxy, thử lại hoặc dùng nút "Điền form gốc".';
        }
        return value || key || 'Microsoft từ chối yêu cầu.';
    }

    // ========================================
    // EDITION, SKU & DOWNLOAD PARSING
    // ========================================

    function parseEditionsFromDocument(doc) {
        const select = doc.querySelector('#product-edition');
        if (!select) {
            return [];
        }
        const editions = [];
        const seen = new Set();

        for (const option of select.querySelectorAll('option')) {
            const id = (option.value || '').trim();
            const name = (option.textContent || '').trim();
            if (!id || id === '0' || !/^\d+$/.test(id) || !name || seen.has(id)) {
                continue;
            }
            seen.add(id);
            editions.push({ id, name });
        }
        return editions;
    }

    function extractProfileIdFromHtml(html) {
        const match = html.match(/profile['"]?\s*[:=]\s*['"]([0-9a-f]{12})['"]/i);
        return match ? match[1] : DEFAULT_PROFILE_ID;
    }

    async function loadEditions(os) {
        state.os = os;
        state.editions = [];
        state.selectedEditionId = '';
        state.skus = [];
        state.selectedSkuId = '';
        state.downloads = [];
        setLoading(true, `Đang tải danh sách phiên bản ${os === 'windows10' ? 'Windows 10' : 'Windows 11'}...`);
        renderAll();

        try {
            const currentOs = detectCurrentOsFromUrl();
            let editions = [];

            // Reuse DOM directly if we are already on the matching page and it has the ISO selector
            if (currentOs === os) {
                editions = parseEditionsFromDocument(document);
                const pageProfile = extractProfileIdFromHtml(document.documentElement.innerHTML || '');
                if (pageProfile) {
                    state.profileId = pageProfile;
                }
            }

            // Otherwise fetch the ISO page with a Linux User-Agent so Microsoft serves the ISO selector
            if (editions.length === 0) {
                const targetUrl = getTargetPageUrl(os);
                const response = await gmRequest({
                    url: targetUrl,
                    headers: {
                        'User-Agent': LINUX_UA,
                        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                        'Accept-Language': `${getLocaleInfo().apiLocale},en;q=0.9`
                    }
                });

                const html = response.responseText || '';
                state.profileId = extractProfileIdFromHtml(html);

                const parser = new DOMParser();
                const doc = parser.parseFromString(html, 'text/html');
                editions = parseEditionsFromDocument(doc);
            }

            if (editions.length === 0) {
                throw new Error('Không tìm thấy danh sách phiên bản ISO trên trang Microsoft.');
            }

            state.editions = editions;
            state.selectedEditionId = editions[0].id;
            setStatus('success', `Đã tải ${editions.length} phiên bản. Đang lấy danh sách ngôn ngữ...`);
            renderAll();

            await loadSkusForEdition(state.selectedEditionId);
        } catch (err) {
            setLoading(false);
            setStatus('error', err.message || 'Không thể tải danh sách phiên bản.');
            renderAll();
        }
    }

    function sortSkus(skus) {
        return [...skus].sort((a, b) => {
            const idxA = PRIORITY_LANGUAGES.findIndex(
                (lang) => lang.toLowerCase() === (a.language || '').toLowerCase()
            );
            const idxB = PRIORITY_LANGUAGES.findIndex(
                (lang) => lang.toLowerCase() === (b.language || '').toLowerCase()
            );

            if (idxA !== -1 && idxB !== -1) return idxA - idxB;
            if (idxA !== -1) return -1;
            if (idxB !== -1) return 1;
            return (a.localizedLanguage || a.language).localeCompare(b.localizedLanguage || b.language);
        });
    }

    async function loadSkusForEdition(editionId) {
        state.selectedEditionId = editionId;
        state.skus = [];
        state.selectedSkuId = '';
        state.downloads = [];
        setLoading(true, 'Đang lấy danh sách ngôn ngữ từ Microsoft...');
        renderAll();

        try {
            const sessionId = getOrCreateSessionId();
            await whitelistSession(sessionId);

            const { apiLocale } = getLocaleInfo();
            const url =
                `${CONNECTOR_BASE}/getskuinformationbyproductedition` +
                `?profile=${encodeURIComponent(state.profileId)}` +
                `&productEditionId=${encodeURIComponent(editionId)}` +
                `&SKU=undefined` +
                `&friendlyFileName=undefined` +
                `&Locale=${encodeURIComponent(apiLocale)}` +
                `&sessionID=${encodeURIComponent(sessionId)}`;

            const refererUrl = getTargetPageUrl(state.os);
            const preferPageFetch = detectCurrentOsFromUrl() === state.os;
            const data = await fetchConnectorJson(url, refererUrl, preferPageFetch);

            const rawSkus = Array.isArray(data?.Skus) ? data.Skus : [];
            const parsedSkus = rawSkus
                .filter((sku) => sku && sku.Id)
                .map((sku) => ({
                    id: String(sku.Id),
                    language: sku.Language || sku.LocalizedLanguage || 'Unknown',
                    localizedLanguage: sku.LocalizedLanguage || sku.Language || 'Unknown'
                }));

            if (parsedSkus.length === 0) {
                throw new Error('Không tìm thấy ngôn ngữ nào cho phiên bản này.');
            }

            state.skus = sortSkus(parsedSkus);

            const preferred = state.skus.find(
                (s) =>
                    s.language.toLowerCase() === (config.preferredLanguage || '').toLowerCase() ||
                    s.localizedLanguage.toLowerCase() === (config.preferredLanguage || '').toLowerCase()
            );
            state.selectedSkuId = preferred ? preferred.id : state.skus[0].id;

            setLoading(false);
            setStatus('success', `Đã tải ${state.skus.length} ngôn ngữ. Nhấn "Lấy link tải ISO" để tạo link.`);
            renderAll();
        } catch (err) {
            setLoading(false);
            setStatus('error', err.message || 'Không thể lấy danh sách ngôn ngữ.');
            renderAll();
        }
    }

    function extractFilenameFromUri(uri) {
        try {
            const parsed = new URL(uri);
            const seg = parsed.pathname.split('/').filter(Boolean).pop();
            return seg ? decodeURIComponent(seg) : 'Windows.iso';
        } catch (_) {
            return 'Windows.iso';
        }
    }

    function formatDownloadLabel(option, filename) {
        const lowerName = (filename || '').toLowerCase();
        const type = option.DownloadType;

        if (lowerName.includes('arm64') || type === 2) {
            return 'ARM64 ISO';
        }
        if (lowerName.includes('x64') || lowerName.includes('64') || type === 1) {
            return '64-bit (x64) ISO';
        }
        if (lowerName.includes('x32') || lowerName.includes('x86') || lowerName.includes('32') || type === 0) {
            return '32-bit (x86) ISO';
        }
        return option.Name || option.LocalizedProductDisplayName || 'Windows ISO';
    }

    async function fetchDownloadLinks() {
        if (!state.selectedSkuId) {
            setStatus('error', 'Vui lòng chọn phiên bản và ngôn ngữ trước.');
            renderAll();
            return;
        }

        state.downloads = [];
        setLoading(true, 'Đang tạo link tải ISO chính thức từ máy chủ Microsoft...');
        renderAll();

        try {
            const sessionId = getOrCreateSessionId();
            await whitelistSession(sessionId);

            const { apiLocale } = getLocaleInfo();
            const url =
                `${CONNECTOR_BASE}/GetProductDownloadLinksBySku` +
                `?profile=${encodeURIComponent(state.profileId)}` +
                `&productEditionId=undefined` +
                `&SKU=${encodeURIComponent(state.selectedSkuId)}` +
                `&friendlyFileName=undefined` +
                `&Locale=${encodeURIComponent(apiLocale)}` +
                `&sessionID=${encodeURIComponent(sessionId)}`;

            const refererUrl = getTargetPageUrl(state.os);
            const preferPageFetch = detectCurrentOsFromUrl() === state.os;
            const data = await fetchConnectorJson(url, refererUrl, preferPageFetch);

            const options = Array.isArray(data?.ProductDownloadOptions)
                ? data.ProductDownloadOptions
                : [];

            const expirationRaw = data?.DownloadExpirationDatetime || '';
            const downloads = options
                .filter((opt) => opt && opt.Uri)
                .map((opt) => {
                    const filename = extractFilenameFromUri(opt.Uri);
                    return {
                        uri: opt.Uri,
                        filename,
                        label: formatDownloadLabel(opt, filename),
                        expiration: expirationRaw
                    };
                });

            if (downloads.length === 0) {
                throw new Error('Microsoft không trả về link tải nào cho SKU này.');
            }

            state.downloads = downloads;
            setLoading(false);
            setStatus('success', `Đã tạo ${downloads.length} link tải ISO chính thức (hiệu lực 24 giờ).`);
            renderAll();
        } catch (err) {
            // Prepare a fresh session ID for the next retry
            resetSessionId();
            setLoading(false);
            setStatus('error', err.message || 'Không thể lấy link tải ISO.');
            renderAll();
        }
    }

    // ========================================
    // NATIVE FORM FALLBACK HELPER
    // ========================================

    function hasNativeIsoForm() {
        return Boolean(document.querySelector('#product-edition') && document.querySelector('#submit-product-edition'));
    }

    function autoFillNativeForm() {
        const editionSelect = document.querySelector('#product-edition');
        const editionBtn = document.querySelector('#submit-product-edition');

        if (!editionSelect || !editionBtn) {
            setStatus('error', 'Trang hiện tại không có form ISO gốc (hãy chuyển sang trang Windows 11 hoặc đổi UA).');
            renderAll();
            return;
        }

        if (state.selectedEditionId) {
            editionSelect.value = state.selectedEditionId;
            editionSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }

        editionSelect.scrollIntoView({ behavior: 'smooth', block: 'center' });
        editionBtn.click();
        setStatus('success', 'Đã tự động điền và xác nhận Edition trên form gốc của Microsoft.');
        renderAll();
    }

    // ========================================
    // UI CONSTRUCTION (CSP / TrustedHTML SAFE)
    // ========================================

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function injectStyles() {
        if (document.getElementById('wid-styles')) {
            return;
        }
        const style = document.createElement('style');
        style.id = 'wid-styles';
        style.textContent = `
            #wid-root {
                position: fixed;
                right: 18px;
                bottom: 18px;
                z-index: 2147483647;
                font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, Roboto, sans-serif;
                font-size: 13px;
                color: #f3f4f6;
                width: 360px;
                max-width: calc(100vw - 24px);
                background: #141821;
                border: 1px solid #2b3447;
                border-radius: 12px;
                box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
                overflow: hidden;
            }
            #wid-root.wid-collapsed {
                width: auto;
            }
            .wid-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                padding: 10px 12px;
                background: #1c2333;
                border-bottom: 1px solid #2b3447;
                cursor: pointer;
                user-select: none;
            }
            #wid-root.wid-collapsed .wid-header {
                border-bottom: none;
            }
            .wid-title {
                font-weight: 600;
                font-size: 13px;
                color: #ffffff;
                display: flex;
                align-items: center;
                gap: 6px;
            }
            .wid-badge {
                font-size: 10px;
                font-weight: 700;
                padding: 2px 6px;
                border-radius: 999px;
                background: #0078d4;
                color: #ffffff;
            }
            .wid-toggle-btn {
                background: transparent;
                border: 1px solid #3b4761;
                color: #d1d5db;
                border-radius: 6px;
                padding: 2px 8px;
                font-size: 11px;
                cursor: pointer;
            }
            .wid-toggle-btn:hover {
                background: #2b3447;
                color: #ffffff;
            }
            .wid-body {
                padding: 12px;
                display: flex;
                flex-direction: column;
                gap: 10px;
                max-height: 75vh;
                overflow-y: auto;
            }
            #wid-root.wid-collapsed .wid-body {
                display: none;
            }
            .wid-tabs {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: 6px;
            }
            .wid-tab {
                padding: 7px 10px;
                border-radius: 8px;
                border: 1px solid #2f3a52;
                background: #1b2130;
                color: #cbd5e1;
                font-weight: 600;
                font-size: 12px;
                cursor: pointer;
                transition: background 0.15s, border-color 0.15s;
            }
            .wid-tab:hover {
                background: #252e42;
            }
            .wid-tab.wid-active {
                background: #0078d4;
                border-color: #2b95e8;
                color: #ffffff;
            }
            .wid-field {
                display: flex;
                flex-direction: column;
                gap: 4px;
            }
            .wid-label {
                font-size: 11px;
                font-weight: 600;
                color: #9ca3af;
                text-transform: uppercase;
                letter-spacing: 0.03em;
            }
            .wid-select {
                width: 100%;
                padding: 7px 9px;
                border-radius: 8px;
                border: 1px solid #323e57;
                background: #0f131b;
                color: #f9fafb;
                font-size: 12.5px;
                outline: none;
            }
            .wid-select:focus {
                border-color: #38bdf8;
            }
            .wid-select:disabled {
                opacity: 0.55;
                cursor: not-allowed;
            }
            .wid-actions {
                display: flex;
                gap: 6px;
            }
            .wid-btn {
                flex: 1;
                padding: 8px 10px;
                border-radius: 8px;
                border: none;
                font-weight: 600;
                font-size: 12.5px;
                cursor: pointer;
                transition: opacity 0.15s, background 0.15s;
            }
            .wid-btn:disabled {
                opacity: 0.55;
                cursor: not-allowed;
            }
            .wid-btn-primary {
                background: #0078d4;
                color: #ffffff;
            }
            .wid-btn-primary:hover:not(:disabled) {
                background: #1084dd;
            }
            .wid-btn-secondary {
                flex: 0 0 auto;
                background: #232c3f;
                color: #e5e7eb;
                border: 1px solid #34415c;
            }
            .wid-btn-secondary:hover:not(:disabled) {
                background: #2d3850;
            }
            .wid-status {
                padding: 8px 10px;
                border-radius: 8px;
                font-size: 12px;
                line-height: 1.4;
                background: #1b2232;
                border: 1px solid #2b354b;
                color: #cbd5e1;
            }
            .wid-status.wid-status-loading {
                border-color: #0284c7;
                color: #7dd3fc;
            }
            .wid-status.wid-status-success {
                border-color: #15803d;
                color: #86efac;
            }
            .wid-status.wid-status-error {
                border-color: #b91c1c;
                color: #fca5a5;
            }
            .wid-downloads {
                display: flex;
                flex-direction: column;
                gap: 8px;
            }
            .wid-dl-card {
                padding: 9px 10px;
                border-radius: 8px;
                background: #0f131b;
                border: 1px solid #2c3852;
                display: flex;
                flex-direction: column;
                gap: 6px;
            }
            .wid-dl-head {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 6px;
            }
            .wid-dl-arch {
                font-weight: 700;
                font-size: 12.5px;
                color: #38bdf8;
            }
            .wid-dl-file {
                font-size: 11px;
                color: #9ca3af;
                word-break: break-all;
            }
            .wid-dl-btns {
                display: flex;
                gap: 6px;
            }
            .wid-dl-link {
                flex: 1;
                text-align: center;
                text-decoration: none;
                padding: 6px 8px;
                border-radius: 6px;
                background: #16a34a;
                color: #ffffff !important;
                font-weight: 600;
                font-size: 12px;
            }
            .wid-dl-link:hover {
                background: #15803d;
            }
            .wid-dl-copy {
                padding: 6px 10px;
                border-radius: 6px;
                border: 1px solid #384664;
                background: #1e2638;
                color: #e2e8f0;
                font-weight: 600;
                font-size: 12px;
                cursor: pointer;
            }
            .wid-dl-copy:hover {
                background: #2a354d;
            }
            .wid-footer {
                font-size: 11px;
                color: #6b7280;
                display: flex;
                justify-content: space-between;
                align-items: center;
            }
        `;
        document.head.appendChild(style);
    }

    function createPanel() {
        if (document.getElementById('wid-root')) {
            return;
        }
        injectStyles();

        const root = el('div');
        root.id = 'wid-root';
        if (config.panelCollapsed) {
            root.classList.add('wid-collapsed');
        }

        // Header
        const header = el('div', 'wid-header');
        const title = el('div', 'wid-title');
        title.appendChild(el('span', 'wid-badge', 'ISO'));
        title.appendChild(el('span', '', 'Windows ISO Downloader'));

        const toggleBtn = el('button', 'wid-toggle-btn', config.panelCollapsed ? 'Mở' : 'Thu gọn');
        toggleBtn.type = 'button';

        header.appendChild(title);
        header.appendChild(toggleBtn);
        header.addEventListener('click', () => {
            togglePanelCollapse();
        });

        // Body
        const body = el('div', 'wid-body');

        // OS Tabs
        const tabs = el('div', 'wid-tabs');
        const tabWin11 = el('button', 'wid-tab', 'Windows 11');
        tabWin11.type = 'button';
        tabWin11.addEventListener('click', () => {
            if (state.loading || state.os === 'windows11') return;
            config.targetOs = 'windows11';
            saveConfig();
            loadEditions('windows11');
        });

        const tabWin10 = el('button', 'wid-tab', 'Windows 10');
        tabWin10.type = 'button';
        tabWin10.addEventListener('click', () => {
            if (state.loading || state.os === 'windows10') return;
            config.targetOs = 'windows10';
            saveConfig();
            loadEditions('windows10');
        });

        tabs.appendChild(tabWin11);
        tabs.appendChild(tabWin10);

        // Edition select
        const editionField = el('div', 'wid-field');
        editionField.appendChild(el('label', 'wid-label', 'Phiên bản (Edition)'));
        const editionSelect = el('select', 'wid-select');
        editionSelect.addEventListener('change', () => {
            if (!editionSelect.value) return;
            loadSkusForEdition(editionSelect.value);
        });
        editionField.appendChild(editionSelect);

        // Language select
        const langField = el('div', 'wid-field');
        langField.appendChild(el('label', 'wid-label', 'Ngôn ngữ (Language)'));
        const langSelect = el('select', 'wid-select');
        langSelect.addEventListener('change', () => {
            state.selectedSkuId = langSelect.value;
            const chosen = state.skus.find((s) => s.id === state.selectedSkuId);
            if (chosen) {
                config.preferredLanguage = chosen.language;
                saveConfig();
            }
            state.downloads = [];
            renderDownloads();
        });
        langField.appendChild(langSelect);

        // Action buttons
        const actions = el('div', 'wid-actions');
        const getLinksBtn = el('button', 'wid-btn wid-btn-primary', 'Lấy link tải ISO');
        getLinksBtn.type = 'button';
        getLinksBtn.addEventListener('click', () => {
            fetchDownloadLinks();
        });

        const refreshBtn = el('button', 'wid-btn wid-btn-secondary', 'Tải lại');
        refreshBtn.type = 'button';
        refreshBtn.title = 'Làm mới phiên và danh sách phiên bản';
        refreshBtn.addEventListener('click', () => {
            resetSessionId();
            loadEditions(state.os);
        });

        actions.appendChild(getLinksBtn);
        actions.appendChild(refreshBtn);

        // Optional Native Form fallback button
        const nativeFallbackBtn = el('button', 'wid-btn wid-btn-secondary', 'Điền form gốc trên trang');
        nativeFallbackBtn.type = 'button';
        nativeFallbackBtn.style.display = 'none';
        nativeFallbackBtn.addEventListener('click', () => {
            autoFillNativeForm();
        });

        // Status box
        const statusBox = el('div', 'wid-status', state.statusMessage);

        // Downloads container
        const downloadsContainer = el('div', 'wid-downloads');

        // Footer
        const footer = el('div', 'wid-footer');
        footer.appendChild(el('span', '', 'Nguồn: microsoft.com (chính thức)'));
        footer.appendChild(el('span', '', 'Phím tắt: Alt+W'));

        body.appendChild(tabs);
        body.appendChild(editionField);
        body.appendChild(langField);
        body.appendChild(actions);
        body.appendChild(nativeFallbackBtn);
        body.appendChild(statusBox);
        body.appendChild(downloadsContainer);
        body.appendChild(footer);

        root.appendChild(header);
        root.appendChild(body);
        document.body.appendChild(root);

        refs.root = root;
        refs.toggleBtn = toggleBtn;
        refs.tabWin11 = tabWin11;
        refs.tabWin10 = tabWin10;
        refs.editionSelect = editionSelect;
        refs.langSelect = langSelect;
        refs.getLinksBtn = getLinksBtn;
        refs.refreshBtn = refreshBtn;
        refs.nativeFallbackBtn = nativeFallbackBtn;
        refs.statusBox = statusBox;
        refs.downloadsContainer = downloadsContainer;
    }

    function togglePanelCollapse() {
        config.panelCollapsed = !config.panelCollapsed;
        saveConfig();
        if (refs.root && refs.toggleBtn) {
            refs.root.classList.toggle('wid-collapsed', config.panelCollapsed);
            refs.toggleBtn.textContent = config.panelCollapsed ? 'Mở' : 'Thu gọn';
        }
    }

    function setLoading(isLoading, message) {
        state.loading = isLoading;
        if (isLoading && message) {
            state.statusType = 'loading';
            state.statusMessage = message;
        }
    }

    function setStatus(type, message) {
        state.statusType = type;
        state.statusMessage = message;
    }

    function renderSelectOptions(selectEl, items, selectedValue, placeholder) {
        while (selectEl.firstChild) {
            selectEl.removeChild(selectEl.firstChild);
        }
        if (items.length === 0) {
            const opt = el('option', '', placeholder);
            opt.value = '';
            selectEl.appendChild(opt);
            selectEl.disabled = true;
            return;
        }
        for (const item of items) {
            const opt = el('option', '', item.label);
            opt.value = item.value;
            if (item.value === selectedValue) {
                opt.selected = true;
            }
            selectEl.appendChild(opt);
        }
        selectEl.disabled = state.loading;
    }

    function renderDownloads() {
        const container = refs.downloadsContainer;
        if (!container) return;

        while (container.firstChild) {
            container.removeChild(container.firstChild);
        }

        for (const item of state.downloads) {
            const card = el('div', 'wid-dl-card');

            const head = el('div', 'wid-dl-head');
            head.appendChild(el('span', 'wid-dl-arch', item.label));
            head.appendChild(el('span', 'wid-dl-file', 'Hiệu lực 24h'));

            const fileEl = el('div', 'wid-dl-file', item.filename);

            const btns = el('div', 'wid-dl-btns');

            const dlLink = el('a', 'wid-dl-link', 'Tải xuống ISO');
            dlLink.href = item.uri;
            dlLink.target = '_blank';
            dlLink.rel = 'noopener noreferrer';

            const copyBtn = el('button', 'wid-dl-copy', 'Copy Link');
            copyBtn.type = 'button';
            copyBtn.addEventListener('click', () => {
                try {
                    if (typeof GM_setClipboard === 'function') {
                        GM_setClipboard(item.uri, 'text');
                    } else if (navigator.clipboard) {
                        navigator.clipboard.writeText(item.uri);
                    }
                    copyBtn.textContent = 'Đã copy!';
                    setTimeout(() => {
                        copyBtn.textContent = 'Copy Link';
                    }, 1800);
                } catch (_) {
                    copyBtn.textContent = 'Lỗi copy';
                }
            });

            btns.appendChild(dlLink);
            btns.appendChild(copyBtn);

            card.appendChild(head);
            card.appendChild(fileEl);
            card.appendChild(btns);
            container.appendChild(card);
        }
    }

    function renderAll() {
        if (!refs.root) return;

        refs.tabWin11.classList.toggle('wid-active', state.os === 'windows11');
        refs.tabWin10.classList.toggle('wid-active', state.os === 'windows10');

        renderSelectOptions(
            refs.editionSelect,
            state.editions.map((e) => ({ value: e.id, label: e.name })),
            state.selectedEditionId,
            state.loading ? 'Đang tải...' : 'Chưa có phiên bản'
        );

        renderSelectOptions(
            refs.langSelect,
            state.skus.map((s) => ({
                value: s.id,
                label:
                    s.localizedLanguage && s.localizedLanguage !== s.language
                        ? `${s.language} (${s.localizedLanguage})`
                        : s.language
            })),
            state.selectedSkuId,
            state.loading ? 'Đang tải...' : 'Chọn phiên bản trước'
        );

        refs.getLinksBtn.disabled = state.loading || !state.selectedSkuId;
        refs.getLinksBtn.textContent = state.loading ? 'Đang xử lý...' : 'Lấy link tải ISO';
        refs.refreshBtn.disabled = state.loading;

        refs.nativeFallbackBtn.style.display =
            state.statusType === 'error' && hasNativeIsoForm() ? 'block' : 'none';

        refs.statusBox.className = `wid-status wid-status-${state.statusType}`;
        refs.statusBox.textContent = state.statusMessage;

        renderDownloads();
    }

    // ========================================
    // KEYBOARD SHORTCUT & INIT
    // ========================================

    function initKeyboardShortcut() {
        window.addEventListener('keydown', (e) => {
            if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'w') {
                e.preventDefault();
                togglePanelCollapse();
            }
        });
    }

    function init() {
        createPanel();
        initKeyboardShortcut();
        const initialOs = detectCurrentOsFromUrl();
        loadEditions(initialOs);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
