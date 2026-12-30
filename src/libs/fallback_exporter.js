/* global jspdf, html2canvas */
import { order_config } from './common.js';
import { extractReportSlideMeta, extractGenericSlidePageNum, organizeSlides } from './page_adapter.js';

const WIDGET_ID = 'ykt-fallback-pdf-widget';
const TOGGLE_BTN_ID = 'ykt-fallback-pdf-collapse';
const ACTION_BTN_ID = 'ykt-fallback-pdf-btn';
const STYLE_ID = 'ykt-fallback-pdf-style';

const PRIMARY_SLIDE_SELECTORS = [
    '.ppt-img img',
    'img.ppt-img',
    '.slide-img',
    'img.slide-img',
    '.ppt_img_box img',
    '.swiper-slide img',
    '[class*="ppt"] img',
    '[class*="slide"] img',
    '[class*="courseware"] img'
].join(', ');

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function getJsPDFCtor() {
    if (typeof jspdf !== 'undefined' && jspdf && jspdf.jsPDF) return jspdf.jsPDF;
    if (window.jspdf && window.jspdf.jsPDF) return window.jspdf.jsPDF;
    if (typeof window.jsPDF === 'function') return window.jsPDF;
    return null;
}

function getAccessibleDocuments() {
    const docs = [];
    const visited = new Set();
    function visit(doc) {
        if (!doc || visited.has(doc)) return;
        visited.add(doc);
        docs.push(doc);
        let frames = [];
        try {
            frames = Array.from(doc.querySelectorAll('iframe, frame'));
        } catch (err) {
            return;
        }
        for (const frame of frames) {
            try {
                if (frame.contentDocument) {
                    visit(frame.contentDocument);
                }
            } catch (err) {
                // Ignore cross-origin frames
            }
        }
    }
    visit(document);
    return docs;
}

function getImageUrlFromElement(img, baseURI) {
    if (!img) return '';
    const candidates = [
        img.getAttribute('data-src'),
        img.dataset ? img.dataset.src : '',
        img.getAttribute('data-original'),
        img.getAttribute('data-url'),
        img.currentSrc,
        img.src
    ];
    for (const raw of candidates) {
        if (!raw) continue;
        const trimmed = raw.trim();
        if (!trimmed || trimmed === 'about:blank' || trimmed.startsWith('javascript:')) continue;
        if (trimmed.startsWith('data:image/svg+xml')) continue;
        try {
            if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed;
            return new URL(trimmed, baseURI || location.href).href;
        } catch (err) {
            continue;
        }
    }
    return '';
}

function isInsideHtmlSlideAssetContainer(img) {
    if (!img || !img.closest) return false;
    if (img.closest('.courseware, [class*="courseware-html"], [class*="html-ppt"], [class*="ppt-html"]')) {
        return true;
    }
    const slideBox = img.closest('.swiper-slide, .slide-item, .ppt-item, .ppt-page');
    if (slideBox) {
        const win = (slideBox.ownerDocument && slideBox.ownerDocument.defaultView) || window;
        const visibleImgs = Array.from(slideBox.querySelectorAll('img')).filter((el) => {
            const st = win.getComputedStyle(el);
            return st.display !== 'none' && st.visibility !== 'hidden';
        });
        if (visibleImgs.length >= 3) {
            return true;
        }
    }
    return false;
}

function isDecorOrTinyImage(img, url, insideSlideSelector) {
    if (isInsideHtmlSlideAssetContainer(img)) return true;

    const rect = img.getBoundingClientRect();
    const nw = img.naturalWidth || 0;
    const nh = img.naturalHeight || 0;
    const rw = rect.width || 0;
    const rh = rect.height || 0;

    const cls = `${img.className || ''} ${img.parentElement ? img.parentElement.className || '' : ''}`;
    const meta = `${cls} ${img.alt || ''} ${url}`.toLowerCase();

    if (/avatar|headimg|portrait|user[-_]?icon|favicon|qrcode|emoji|loading|spinner/.test(meta)) {
        if (rw < 200 && nw < 240) return true;
    }
    if (/logo/.test(meta) && rw < 220 && nw < 240) {
        return true;
    }
    if (img.closest && img.closest('header, nav, .el-header, .sidebar-logo, .user-info, .avatar')) {
        if (!insideSlideSelector && nw < 360 && rw < 320) return true;
    }

    if (nw > 0 && nh > 0) {
        const ratio = nw / nh;
        if (ratio > 2.6 || ratio < 0.45) return true;
        const hasThumbParam = /imageview2|imagemogr2|x-oss-process/i.test(url);
        if (!hasThumbParam && nw < 220 && nh < 180) return true;
    }

    if (insideSlideSelector) {
        if (nw > 0 && nh > 0 && nw < 80 && nh < 60 && rw < 80) return true;
        if (nw === 0 && rw > 0 && rw < 60 && rh > 0 && rh < 45) return true;
        return false;
    }

    const wideEnough = nw >= 320 || rw >= 280;
    const tallEnough = nh >= 160 || rh >= 140;
    return !(wideEnough && tallEnough);
}

/** 只从 dedupKey 剥离易变鉴权与缩略图参数，保留 primaryUrl/fallbackUrl 的鉴权参数。 */
export function parseImageUrlVariants(url) {
    if (url.startsWith('data:') || url.startsWith('blob:')) {
        return { dedupKey: url, primaryUrl: url, fallbackUrl: url, hasResizeParam: false };
    }
    try {
        const u = new URL(url, location.href);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            return { dedupKey: u.href, primaryUrl: url, fallbackUrl: url, hasResizeParam: false };
        }
        const rawQuery = u.search.startsWith('?') ? u.search.slice(1) : u.search;
        if (!rawQuery) {
            const clean = u.origin + u.pathname;
            return { dedupKey: clean, primaryUrl: url, fallbackUrl: url, hasResizeParam: false };
        }

        const parts = rawQuery.split('&').filter(Boolean);
        const primaryParts = [];
        const dedupParts = [];
        let strippedResize = false;

        for (const part of parts) {
            const key = part.split('=')[0].toLowerCase();
            const isResize = (
                key === 'x-oss-process' ||
                key === 'imageprocess' ||
                key === 'thumbnail' ||
                key.startsWith('imageview2') ||
                key.startsWith('imagemogr2')
            );
            const isVolatileAuth = (
                key === 'e' ||
                key === 'token' ||
                key === 'expires' ||
                key === 'signature' ||
                key === 'ossaccesskeyid'
            );
            if (isResize) {
                strippedResize = true;
            } else {
                primaryParts.push(part);
                if (!isVolatileAuth) {
                    dedupParts.push(part);
                }
            }
        }

        const rebuiltPrimarySearch = primaryParts.length > 0 ? `?${primaryParts.join('&')}` : '';
        const rebuiltDedupSearch = dedupParts.length > 0 ? `?${dedupParts.join('&')}` : '';
        const dedupKey = `${u.origin}${u.pathname}${rebuiltDedupSearch}`;
        const primaryUrl = strippedResize ? `${u.origin}${u.pathname}${rebuiltPrimarySearch}${u.hash}` : url;
        return {
            dedupKey,
            primaryUrl,
            fallbackUrl: url,
            hasResizeParam: strippedResize
        };
    } catch (err) {
        return { dedupKey: url, primaryUrl: url, fallbackUrl: url, hasResizeParam: false };
    }
}

export function findSingleSlideContainer(img, slideImgSet) {
    if (!img || !img.parentElement) return null;
    let current = img.parentElement;
    let best = null;
    for (let depth = 0; depth < 4 && current; depth++) {
        if (current.tagName === 'BODY' || current.tagName === 'HTML') break;
        let count = 0;
        const nestedImgs = current.querySelectorAll('img');
        for (const candidate of nestedImgs) {
            if (slideImgSet.has(candidate)) {
                count++;
                if (count > 1) break;
            }
        }
        if (count === 1) {
            best = current;
            current = current.parentElement;
        } else {
            break;
        }
    }
    return best;
}

function findSlideGroupKey(img) {
    let el = img.parentElement;
    for (let i = 0; i < 4 && el; i++) {
        if (el.tagName === 'UL' || el.tagName === 'OL' || /list|wrap|swiper|slides|thumb|ppt/i.test(el.className || '')) {
            return el;
        }
        el = el.parentElement;
    }
    return img.parentElement || document.body;
}

function isPageOrderEnabled() {
    try {
        return !!order_config.enabled;
    } catch (err) {
        return true;
    }
}

export function collectSlideEntries() {
    const docs = getAccessibleDocuments();
    const orderEnabled = isPageOrderEnabled();

    // 最高优先级：新版课堂报告页 iframe 内的完整课件列表
    for (const doc of docs) {
        const reportItems = Array.from(doc.querySelectorAll('.slide-detail-wrap .slide-list > .slide-item'));
        if (reportItems.length > 0) {
            const rawEntries = [];
            for (const item of reportItems) {
                const img = item.querySelector('.slide-img img');
                const url = getImageUrlFromElement(img, doc.baseURI);
                if (!url) continue;
                const variants = parseImageUrlVariants(url);
                rawEntries.push({
                    dedupKey: variants.dedupKey,
                    primaryUrl: variants.primaryUrl,
                    fallbackUrl: variants.fallbackUrl,
                    score: 0,
                    pageNum: extractReportSlideMeta(item).pageNum
                });
            }
            if (rawEntries.length > 0) {
                if (!orderEnabled) {
                    const deduped = [];
                    const seenKeys = new Set();
                    for (const entry of rawEntries) {
                        if (seenKeys.has(entry.dedupKey)) continue;
                        seenKeys.add(entry.dedupKey);
                        deduped.push(entry);
                    }
                    return {
                        entries: deduped,
                        stats: {
                            rawCount: rawEntries.length,
                            dedupCount: 0,
                            reordered: false,
                            sortedByPage: false
                        }
                    };
                }

                const menuItems = Array.from(doc.querySelectorAll('.print-btn .ppt-list-item'));
                if (menuItems.length > 1) {
                    const coverKeys = [];
                    const seenCoverKeys = new Set();
                    let hasDuplicateCover = false;
                    for (const mi of menuItems) {
                        const cImg = mi.querySelector('.ppt-cover img');
                        const cUrl = getImageUrlFromElement(cImg, doc.baseURI);
                        if (cUrl) {
                            const ck = parseImageUrlVariants(cUrl).dedupKey;
                            if (seenCoverKeys.has(ck)) hasDuplicateCover = true;
                            seenCoverKeys.add(ck);
                            coverKeys.push(ck);
                        }
                    }
                    if (!hasDuplicateCover) {
                        const matchedCovers = coverKeys.filter((ck) =>
                            rawEntries.some((entry) => entry.dedupKey === ck)
                        );
                        if (matchedCovers.length >= 2) {
                            const coverToGroup = new Map();
                            matchedCovers.forEach((ck, gIdx) => coverToGroup.set(ck, gIdx));
                            const buckets = matchedCovers.map(() => []);
                            const firstCover = rawEntries.find((e) => coverToGroup.has(e.dedupKey));
                            let currentGroup = firstCover ? coverToGroup.get(firstCover.dedupKey) : 0;
                            for (const entry of rawEntries) {
                                if (coverToGroup.has(entry.dedupKey)) {
                                    currentGroup = coverToGroup.get(entry.dedupKey);
                                }
                                buckets[currentGroup].push(entry);
                            }
                            const allowMultiDeckSplit = matchedCovers.length < menuItems.length;
                            const combined = [];
                            let dedupCount = 0;
                            let reordered = false;
                            let sortedByPage = false;
                            for (const bucket of buckets) {
                                if (!bucket.length) continue;
                                const org = organizeSlides(bucket, {
                                    sortByPageNumber: true,
                                    allowMultiDeckSplit
                                });
                                combined.push(...org.slides);
                                dedupCount += org.dedupCount;
                                if (org.reordered) reordered = true;
                                if (org.sortedByPage) sortedByPage = true;
                            }
                            if (combined.length > 0) {
                                return {
                                    entries: combined,
                                    stats: {
                                        rawCount: rawEntries.length,
                                        dedupCount,
                                        reordered,
                                        sortedByPage
                                    }
                                };
                            }
                        }
                    }
                }

                const org = organizeSlides(rawEntries, {
                    sortByPageNumber: true,
                    allowMultiDeckSplit: menuItems.length !== 1
                });
                return {
                    entries: org.slides,
                    stats: {
                        rawCount: org.rawCount,
                        dedupCount: org.dedupCount,
                        reordered: org.reordered,
                        sortedByPage: org.sortedByPage
                    }
                };
            }
        }
    }

    const primaryValid = [];
    const allValid = [];

    for (const doc of docs) {
        const primaryImgs = Array.from(doc.querySelectorAll(PRIMARY_SLIDE_SELECTORS));
        for (const img of primaryImgs) {
            if (img.closest && img.closest(`#${WIDGET_ID}`)) continue;
            const url = getImageUrlFromElement(img, doc.baseURI);
            if (!url || isDecorOrTinyImage(img, url, true)) continue;
            primaryValid.push({ img, url });
        }

        const fallbackImgs = Array.from(doc.querySelectorAll('img'));
        for (const img of fallbackImgs) {
            if (img.closest && img.closest(`#${WIDGET_ID}`)) continue;
            const url = getImageUrlFromElement(img, doc.baseURI);
            if (!url || isDecorOrTinyImage(img, url, false)) continue;
            allValid.push({ img, url });
        }
    }

    let orderedSource = primaryValid;
    if (primaryValid.length >= 2) {
        const groups = new Map();
        for (const item of primaryValid) {
            const gk = findSlideGroupKey(item.img);
            if (!groups.has(gk)) groups.set(gk, []);
            groups.get(gk).push(item);
        }
        let bestGroup = null;
        let bestDistinct = 0;
        for (const list of groups.values()) {
            const keys = new Set(list.map((x) => parseImageUrlVariants(x.url).dedupKey));
            if (keys.size > bestDistinct) {
                bestDistinct = keys.size;
                bestGroup = list;
            }
        }
        if (bestGroup && bestDistinct >= 2) {
            orderedSource = bestGroup;
        }
    } else if (allValid.length > primaryValid.length) {
        orderedSource = allValid;
    }

    if (orderedSource.length === 0) {
        orderedSource = allValid;
    }

    const slideImgSet = new Set(orderedSource.map((x) => x.img));
    const orderedEntries = [];
    const keyToIndex = new Map();
    const byDedupKey = new Map();
    let preDedupDropped = 0;

    function upsertEntry(item, allowAppend) {
        const rect = item.img.getBoundingClientRect();
        const area = (item.img.naturalWidth || 0) * (item.img.naturalHeight || 0) || (rect.width * rect.height) || 0;
        const variants = parseImageUrlVariants(item.url);
        const score = area + (variants.hasResizeParam ? 0 : 10000000);

        if (allowAppend) {
            const container = findSingleSlideContainer(item.img, slideImgSet);
            const pageNum = container ? extractGenericSlidePageNum(container) : null;
            const entryKey = orderEnabled && pageNum !== null
                ? `${variants.dedupKey}\0${pageNum}`
                : variants.dedupKey;
            if (keyToIndex.has(entryKey)) {
                preDedupDropped++;
                const idx = keyToIndex.get(entryKey);
                const existing = orderedEntries[idx];
                if (score > existing.score) {
                    orderedEntries[idx] = {
                        dedupKey: variants.dedupKey,
                        primaryUrl: variants.primaryUrl,
                        fallbackUrl: variants.fallbackUrl,
                        score,
                        pageNum: existing.pageNum !== null ? existing.pageNum : pageNum
                    };
                }
            } else {
                const newIdx = orderedEntries.length;
                keyToIndex.set(entryKey, newIdx);
                if (!byDedupKey.has(variants.dedupKey)) byDedupKey.set(variants.dedupKey, []);
                byDedupKey.get(variants.dedupKey).push(newIdx);
                orderedEntries.push({
                    dedupKey: variants.dedupKey,
                    primaryUrl: variants.primaryUrl,
                    fallbackUrl: variants.fallbackUrl,
                    score,
                    pageNum
                });
            }
        } else if (byDedupKey.has(variants.dedupKey)) {
            for (const idx of byDedupKey.get(variants.dedupKey)) {
                const existing = orderedEntries[idx];
                if (score > existing.score) {
                    orderedEntries[idx] = {
                        dedupKey: variants.dedupKey,
                        primaryUrl: variants.primaryUrl,
                        fallbackUrl: variants.fallbackUrl,
                        score,
                        pageNum: existing.pageNum
                    };
                }
            }
        }
    }

    const appendedImgs = new Set();
    for (const item of orderedSource) {
        appendedImgs.add(item.img);
        upsertEntry(item, true);
    }
    // 严格只对已选中的同一课件集合升级高清链接，不跨组追加杂图
    for (const item of primaryValid) {
        upsertEntry(item, false);
    }
    const allowAppendFallback = orderedSource !== allValid && orderedEntries.length < 2;
    if (allowAppendFallback) {
        for (const item of allValid) slideImgSet.add(item.img);
    }
    for (const item of allValid) {
        if (allowAppendFallback && appendedImgs.has(item.img)) continue;
        upsertEntry(item, allowAppendFallback);
    }

    if (!orderEnabled) {
        return {
            entries: orderedEntries,
            stats: {
                rawCount: orderedEntries.length + preDedupDropped,
                dedupCount: 0,
                reordered: false,
                sortedByPage: false
            }
        };
    }

    const org = organizeSlides(orderedEntries, {
        sortByPageNumber: true,
        allowMultiDeckSplit: true
    });
    return {
        entries: org.slides,
        stats: {
            rawCount: org.rawCount + preDedupDropped,
            dedupCount: org.dedupCount + preDedupDropped,
            reordered: org.reordered,
            sortedByPage: org.sortedByPage
        }
    };
}

/** 挂载通用课件页悬浮导出兜底模块（仅顶层窗口）。 */
export default function startFallbackExporter() {
    if (window.top !== window) return;
    if (window.__YKT_FALLBACK_PDF_LOADED__) return;
    window.__YKT_FALLBACK_PDF_LOADED__ = true;

    let isExporting = false;
    let isCollapsed = false;
    let hasCustomPosition = false;
    let lastCheckedHref = '';
    let resetTimer = null;

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            #${WIDGET_ID} {
                position: fixed;
                right: 24px;
                bottom: 24px;
                z-index: 2147483000;
                display: none;
                align-items: center;
                gap: 4px;
                padding: 4px;
                border-radius: 999px;
                background: rgba(255, 255, 255, 0.96);
                box-shadow: 0 8px 24px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(148, 163, 184, 0.25);
                font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
                user-select: none;
                backdrop-filter: blur(8px);
                transition: opacity 0.2s ease, transform 0.2s ease;
            }
            #${WIDGET_ID}.ykt-subtle {
                opacity: 0.85;
            }
            #${WIDGET_ID}.ykt-subtle:hover {
                opacity: 1;
            }
            #${ACTION_BTN_ID} {
                border: none;
                outline: none;
                cursor: grab;
                display: inline-flex;
                align-items: center;
                gap: 6px;
                padding: 8px 14px;
                border-radius: 999px;
                background: linear-gradient(135deg, #2563eb 0%, #4f46e5 100%);
                color: #ffffff;
                font-size: 13px;
                font-weight: 600;
                line-height: 1.2;
                letter-spacing: 0.2px;
                white-space: nowrap;
                box-shadow: 0 2px 8px rgba(37, 99, 235, 0.35);
                transition: filter 0.15s ease, transform 0.15s ease;
            }
            #${ACTION_BTN_ID}:hover {
                filter: brightness(1.06);
            }
            #${ACTION_BTN_ID}:active {
                cursor: grabbing;
            }
            #${ACTION_BTN_ID}[disabled] {
                cursor: wait;
                opacity: 0.9;
            }
            #${TOGGLE_BTN_ID} {
                border: none;
                outline: none;
                cursor: pointer;
                width: 26px;
                height: 26px;
                border-radius: 50%;
                background: transparent;
                color: #64748b;
                font-size: 14px;
                font-weight: 700;
                line-height: 26px;
                text-align: center;
                padding: 0;
                transition: background-color 0.15s ease, color 0.15s ease;
            }
            #${TOGGLE_BTN_ID}:hover {
                background: #f1f5f9;
                color: #0f172a;
            }
            #${WIDGET_ID}.ykt-collapsed #${TOGGLE_BTN_ID} {
                display: none;
            }
            #${WIDGET_ID}.ykt-collapsed #${ACTION_BTN_ID} {
                padding: 8px 11px;
                font-size: 12px;
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function hasOriginalDownloadButton() {
        if (document.querySelector('[id*="pizyds"], .pizyds_rain_download, .pizyds-rain-download')) {
            return true;
        }
        const candidates = document.querySelectorAll('button, a, [role="button"], .el-button');
        for (const el of candidates) {
            if (el.closest && el.closest(`#${WIDGET_ID}`)) continue;
            const text = (el.textContent || '').trim();
            if (!text || text.length > 30) continue;
            if (/下载课件|下载\s*PDF|PDF\s*下载/i.test(text)) {
                const style = window.getComputedStyle(el);
                if (style.display !== 'none' && style.visibility !== 'hidden') {
                    return true;
                }
            }
        }
        return false;
    }

    function hasCoursewareFeatures() {
        if (!/\.yuketang\.cn$/i.test(location.hostname)) return false;
        if (/(lms|student|courseware|xcloud|cards|lesson|print|ppt|slide|ware)/i.test(location.href)) {
            return true;
        }
        for (const doc of getAccessibleDocuments()) {
            if (doc.querySelector('.slide-detail-wrap .slide-list > .slide-item .slide-img img, .ppt-img, .slide-img, .ppt_img_box, .swiper-slide img, [class*="ppt"] img, [class*="slide"] img, [class*="courseware"] img')) {
                return true;
            }
            let largeImgCount = 0;
            const imgs = doc.querySelectorAll('img');
            for (const img of imgs) {
                const rect = img.getBoundingClientRect();
                if ((img.naturalWidth || 0) >= 320 || rect.width >= 280) {
                    largeImgCount++;
                    if (largeImgCount >= 2) return true;
                }
            }
        }
        return false;
    }

    function ensureWidget() {
        if (!document.body) return null;
        injectStyles();
        let widget = document.getElementById(WIDGET_ID);
        if (widget) return widget;

        widget = document.createElement('div');
        widget.id = WIDGET_ID;

        const actionBtn = document.createElement('button');
        actionBtn.id = ACTION_BTN_ID;
        actionBtn.type = 'button';
        actionBtn.textContent = '📥 导出课件 PDF';
        actionBtn.title = '抓取当前页面所有课件图片并无损合成为 PDF（支持拖拽移动）';

        const toggleBtn = document.createElement('button');
        toggleBtn.id = TOGGLE_BTN_ID;
        toggleBtn.type = 'button';
        toggleBtn.textContent = '−';
        toggleBtn.title = '收起悬浮按钮';

        widget.appendChild(actionBtn);
        widget.appendChild(toggleBtn);
        document.body.appendChild(widget);

        let dragging = false;
        let moved = false;
        let startX = 0;
        let startY = 0;
        let origLeft = 0;
        let origTop = 0;

        actionBtn.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            dragging = true;
            moved = false;
            startX = e.clientX;
            startY = e.clientY;
            const rect = widget.getBoundingClientRect();
            origLeft = rect.left;
            origTop = rect.top;
        });

        window.addEventListener('mousemove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX;
            const dy = e.clientY - startY;
            if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
                moved = true;
                hasCustomPosition = true;
                const maxLeft = Math.max(0, window.innerWidth - widget.offsetWidth);
                const maxTop = Math.max(0, window.innerHeight - widget.offsetHeight);
                const nextLeft = Math.min(Math.max(0, origLeft + dx), maxLeft);
                const nextTop = Math.min(Math.max(0, origTop + dy), maxTop);
                widget.style.left = `${nextLeft}px`;
                widget.style.top = `${nextTop}px`;
                widget.style.right = 'auto';
                widget.style.bottom = 'auto';
            }
        });

        window.addEventListener('mouseup', () => {
            dragging = false;
        });

        actionBtn.addEventListener('click', (e) => {
            if (moved) {
                e.preventDefault();
                e.stopPropagation();
                moved = false;
                return;
            }
            if (isCollapsed) {
                isCollapsed = false;
                widget.classList.remove('ykt-collapsed');
                updateButtonIdleText();
                return;
            }
            handleExportClick();
        });

        toggleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (isExporting) return;
            isCollapsed = true;
            widget.classList.add('ykt-collapsed');
            actionBtn.textContent = 'PDF';
            actionBtn.title = '点击展开雨课堂 PDF 导出按钮';
        });

        return widget;
    }

    function updateButtonIdleText() {
        const widget = document.getElementById(WIDGET_ID);
        const actionBtn = document.getElementById(ACTION_BTN_ID);
        if (!widget || !actionBtn || isExporting || resetTimer) return;
        if (isCollapsed) {
            actionBtn.textContent = 'PDF';
            return;
        }
        const origExists = hasOriginalDownloadButton();
        widget.classList.toggle('ykt-subtle', origExists);
        actionBtn.textContent = '📥 导出课件 PDF';
        actionBtn.title = origExists
            ? '页面已有原版按钮；点击此处可强制抓取当前页全部课件图片合成 PDF'
            : '抓取当前页面所有课件图片并无损合成为 PDF（支持拖拽移动）';
    }

    function syncWidgetVisibility() {
        const widget = ensureWidget();
        if (!widget) return;
        const shouldShow = isExporting || hasCoursewareFeatures();
        widget.style.display = shouldShow ? 'inline-flex' : 'none';
        if (shouldShow && !hasCustomPosition) {
            widget.style.right = '24px';
            widget.style.bottom = '24px';
            widget.style.left = 'auto';
            widget.style.top = 'auto';
        }
        if (shouldShow) {
            updateButtonIdleText();
        }
    }

    function setStatus(text, disabled) {
        const btn = document.getElementById(ACTION_BTN_ID);
        if (!btn) return;
        btn.textContent = text;
        btn.disabled = !!disabled;
    }

    function isScrollableElement(el, doc) {
        if (!el || (doc && el === doc.body)) return false;
        const win = (doc && doc.defaultView) || window;
        const style = win.getComputedStyle(el);
        const overflowY = style.overflowY;
        const canScroll = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
        return canScroll && el.scrollHeight > el.clientHeight + 50;
    }

    async function triggerLazyLoadScroll() {
        const containers = [];
        const seen = new Set();

        for (const doc of getAccessibleDocuments()) {
            const slideImgs = doc.querySelectorAll(`${PRIMARY_SLIDE_SELECTORS}, img`);
            for (const img of slideImgs) {
                let parent = img.parentElement;
                let depth = 0;
                while (parent && depth < 8) {
                    if (!seen.has(parent) && isScrollableElement(parent, doc) && parent.querySelectorAll('img').length >= 2) {
                        seen.add(parent);
                        containers.push(parent);
                    }
                    parent = parent.parentElement;
                    depth++;
                }
            }

            const rootScroller = doc.scrollingElement || doc.documentElement;
            if (rootScroller && !seen.has(rootScroller) && rootScroller.scrollHeight > rootScroller.clientHeight + 120) {
                seen.add(rootScroller);
                containers.push(rootScroller);
            }
        }

        const savedPositions = containers.map((el) => ({ el, top: el.scrollTop }));
        try {
            for (const el of containers) {
                const maxTop = el.scrollHeight - el.clientHeight;
                if (maxTop <= 0) continue;
                const step = Math.max(Math.floor(el.clientHeight * 0.85), 320);
                let steps = 0;
                for (let pos = 0; pos < maxTop && steps < 45; pos += step) {
                    el.scrollTop = pos;
                    steps++;
                    await sleep(90);
                }
                el.scrollTop = maxTop;
                await sleep(140);
            }
        } finally {
            for (const item of savedPositions) {
                item.el.scrollTop = item.top;
            }
        }
    }

    function gmFetchBlob(url) {
        return new Promise((resolve, reject) => {
            if (typeof GM_xmlhttpRequest !== 'function') {
                reject(new Error('GM_xmlhttpRequest unavailable'));
                return;
            }
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                responseType: 'blob',
                timeout: 30000,
                onload: (resp) => {
                    if (resp.status >= 200 && resp.status < 300 && resp.response && resp.response.size > 0) {
                        resolve(resp.response);
                    } else {
                        reject(new Error(`HTTP ${resp.status || 'ERR'}`));
                    }
                },
                onerror: () => reject(new Error('Network error')),
                ontimeout: () => reject(new Error('Request timeout'))
            });
        });
    }

    async function fetchBlobDirect(url) {
        if (url.startsWith('data:') || url.startsWith('blob:')) {
            const res = await fetch(url, { credentials: 'include' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            return res.blob();
        }
        try {
            const res = await fetch(url, { credentials: 'same-origin' });
            if (res.ok) {
                const blob = await res.blob();
                if (blob && blob.size > 0) return blob;
            }
        } catch (err) {
            // Fall through to GM_xmlhttpRequest on CORS or network error
        }
        if (typeof GM_xmlhttpRequest === 'function') {
            return gmFetchBlob(url);
        }
        const fallbackRes = await fetch(url, { credentials: 'include' });
        if (!fallbackRes.ok) throw new Error(`HTTP ${fallbackRes.status}`);
        return fallbackRes.blob();
    }

    function blobToDataUrl(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(new Error('FileReader error'));
            reader.readAsDataURL(blob);
        });
    }

    function loadImageElement(src) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.onload = () => {
                const w = img.naturalWidth || img.width;
                const h = img.naturalHeight || img.height;
                if (w > 0 && h > 0) resolve({ img, w, h });
                else reject(new Error('Invalid image dimensions'));
            };
            img.onerror = () => reject(new Error('Image decode failed'));
            img.src = src;
        });
    }

    async function reencodeToStandardJpeg(dataUrl, width, height) {
        const { img, w, h } = await loadImageElement(dataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = width || w;
        canvas.height = height || h;
        try {
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            return {
                dataUrl: canvas.toDataURL('image/jpeg', 0.95),
                format: 'JPEG',
                w: canvas.width,
                h: canvas.height
            };
        } finally {
            canvas.width = canvas.height = 0;
        }
    }

    async function fetchAndDecodeImage(url, blobMimeHint) {
        const blob = await fetchBlobDirect(url);
        const dataUrl = await blobToDataUrl(blob);
        const { img, w, h } = await loadImageElement(dataUrl);
        const mime = (blob.type || blobMimeHint || '').toLowerCase();
        const dataMimeMatch = /^data:([^;,]+)/i.exec(dataUrl);
        const detectedMime = mime || (dataMimeMatch ? dataMimeMatch[1].toLowerCase() : '');

        if (detectedMime === 'image/jpeg' || detectedMime === 'image/jpg') {
            return { dataUrl, format: 'JPEG', w, h };
        }
        if (detectedMime === 'image/png') {
            return { dataUrl, format: 'PNG', w, h };
        }

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        try {
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            return {
                dataUrl: canvas.toDataURL('image/jpeg', 0.95),
                format: 'JPEG',
                w,
                h
            };
        } finally {
            canvas.width = canvas.height = 0;
        }
    }

    async function downloadEntryWithFallback(entry) {
        const urls = entry.primaryUrl !== entry.fallbackUrl
            ? [entry.primaryUrl, entry.fallbackUrl]
            : [entry.primaryUrl];

        let lastErr = null;
        for (const candidateUrl of urls) {
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    return await fetchAndDecodeImage(candidateUrl);
                } catch (err) {
                    lastErr = err;
                    if (attempt === 0) await sleep(200);
                }
            }
        }
        throw lastErr || new Error('Download failed');
    }

    function getSanitizedFilename() {
        const titleSelectors = [
            '.lesson-title',
            '.courseware-title',
            '.ppt-title',
            '.header-title',
            '.title-name',
            '[class*="courseware"] [class*="title"]',
            'h1',
            'h2'
        ];
        let rawTitle = '';
        for (const doc of getAccessibleDocuments()) {
            for (const sel of titleSelectors) {
                const el = doc.querySelector(sel);
                const txt = el ? (el.textContent || '').trim() : '';
                if (txt && txt.length >= 2 && txt.length <= 120) {
                    rawTitle = txt;
                    break;
                }
            }
            if (rawTitle) break;
        }
        if (!rawTitle) {
            rawTitle = (document.title || '').replace(/\s*[-_|—]\s*雨课堂.*$/i, '').trim();
        }
        const cleaned = (rawTitle || '雨课堂课件')
            .replace(/[\\/:*?"<>|\r\n]+/g, '_')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 100);
        return `${cleaned || '雨课堂课件'}.pdf`;
    }

    async function runConcurrencyPool(items, concurrency, worker) {
        const results = new Array(items.length);
        let cursor = 0;
        const workerCount = Math.min(concurrency, items.length);

        const runners = Array.from({ length: workerCount }, async () => {
            while (cursor < items.length) {
                const index = cursor++;
                results[index] = await worker(items[index], index);
            }
        });
        await Promise.all(runners);
        return results;
    }

    function medianNumber(nums) {
        if (!nums.length) return 0;
        const sorted = nums.slice().sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }

    function pickDominantCluster(candidates) {
        const buckets = new Map();
        for (const p of candidates) {
            const key = Math.round((p.w / p.h) * 10) / 10;
            if (!buckets.has(key)) buckets.set(key, []);
            buckets.get(key).push(p);
        }
        let bestList = null;
        let bestTotalArea = 0;
        for (const list of buckets.values()) {
            if (list.length < 2) continue;
            const totalArea = list.reduce((sum, p) => sum + p.w * p.h, 0);
            if (totalArea > bestTotalArea) {
                bestTotalArea = totalArea;
                bestList = list;
            }
        }
        return bestList;
    }

    function filterToDominantSlides(pages) {
        if (!pages || pages.length === 0) return pages;
        if (pages.length < 3) {
            const basic = pages.filter((p) => {
                const r = p.w / p.h;
                return r <= 3.2 && r >= 0.3;
            });
            return basic.length ? basic : pages;
        }

        const landscapeCandidates = pages.filter((p) => {
            const r = p.w / p.h;
            return p.w >= 400 && p.h >= 220 && r >= 1.15 && r <= 2.15;
        });
        let cluster = pickDominantCluster(landscapeCandidates);

        if (!cluster) {
            const generalCandidates = pages.filter((p) => {
                const r = p.w / p.h;
                return p.w >= 350 && p.h >= 350 && r >= 0.55 && r <= 2.15;
            });
            cluster = pickDominantCluster(generalCandidates);
        }

        if (!cluster) {
            return pages;
        }

        const medianRatio = medianNumber(cluster.map((p) => p.w / p.h));
        const medianArea = medianNumber(cluster.map((p) => p.w * p.h));
        if (!medianRatio || !medianArea) return pages;

        const filtered = pages.filter((p) => {
            const ratio = p.w / p.h;
            const area = p.w * p.h;
            return Math.abs(ratio - medianRatio) / medianRatio <= 0.14 && area >= medianArea * 0.40;
        });

        if (!filtered.length) return pages;
        const removed = pages.length - filtered.length;
        if (removed > 0) {
            console.log(`雨课堂课件PDF下载工具(通用模块)：已自动过滤 ${removed} 张非课件杂图，保留 ${filtered.length} 页完整课件`);
        }
        return filtered;
    }

    async function captureHtmlCoursewarePages() {
        if (typeof html2canvas !== 'function') return [];
        const seen = new Set();
        const elements = [];
        for (const doc of getAccessibleDocuments()) {
            const nodes = doc.querySelectorAll('.pptSwiper .swiper-slide .courseware, .courseware.heightPriority, .swiper-slide .courseware');
            for (const el of nodes) {
                if (!seen.has(el)) {
                    seen.add(el);
                    elements.push(el);
                }
            }
        }
        if (!elements.length) return [];

        const pages = [];
        for (let i = 0; i < elements.length; i++) {
            setStatus(`⏳ 渲染HTML课件 (${i + 1}/${elements.length})...`, true);
            try {
                const canvas = await html2canvas(elements[i], { useCORS: true, logging: false });
                if (canvas && canvas.width > 0 && canvas.height > 0) {
                    pages.push({
                        dataUrl: canvas.toDataURL('image/jpeg', 0.95),
                        format: 'JPEG',
                        w: canvas.width,
                        h: canvas.height
                    });
                    canvas.width = canvas.height = 0;
                }
            } catch (err) {
                console.warn(`雨课堂课件PDF下载工具(通用模块)：HTML 课件第 ${i + 1} 页渲染失败`, err);
            }
        }
        return pages;
    }

    async function handleExportClick() {
        if (isExporting) return;
        const JsPDFCtor = getJsPDFCtor();
        if (!JsPDFCtor) {
            alert('雨课堂课件PDF下载工具：jsPDF 依赖尚未加载完成，请刷新页面后重试。');
            return;
        }

        if (resetTimer) {
            clearTimeout(resetTimer);
            resetTimer = null;
        }

        isExporting = true;
        try {
            setStatus('⏳ 扫描课件页...', true);
            await triggerLazyLoadScroll();

            const collected = collectSlideEntries();
            const entries = collected.entries || [];
            const orderStats = collected.stats || { rawCount: entries.length, dedupCount: 0, reordered: false, sortedByPage: false };
            if (orderStats.sortedByPage && (orderStats.reordered || orderStats.dedupCount > 0)) {
                console.log(
                    `雨课堂课件PDF下载工具(通用模块)：已按课件原页码重排（原始 ${orderStats.rawCount} 页 → 导出 ${entries.length} 页` +
                    `${orderStats.dedupCount > 0 ? `，去重 ${orderStats.dedupCount} 页` : ''}）`
                );
            }
            let validPages = [];
            let total = entries.length;

            if (entries.length > 0) {
                let finished = 0;
                setStatus(`⏳ 正在抓取 (0/${total})...`, true);

                const downloaded = await runConcurrencyPool(entries, 4, async (entry) => {
                    try {
                        return await downloadEntryWithFallback(entry);
                    } catch (err) {
                        console.warn('雨课堂课件PDF下载工具(通用模块)：单页下载失败', entry.fallbackUrl, err);
                        return null;
                    } finally {
                        finished++;
                        setStatus(`⏳ 正在抓取 (${finished}/${total})...`, true);
                    }
                });

                const rawValid = downloaded.filter(Boolean);
                if (!rawValid.length) {
                    alert('课件图片下载全部失败，可能是登录状态失效或图片链接受保护，请刷新页面后重试。');
                    isExporting = false;
                    updateButtonIdleText();
                    document.getElementById(ACTION_BTN_ID).disabled = false;
                    return;
                }
                validPages = filterToDominantSlides(rawValid);
                total = validPages.length;
            } else {
                validPages = await captureHtmlCoursewarePages();
                total = validPages.length;
                if (!validPages.length) {
                    alert('未检测到可导出的课件图片。请先打开或展开课件幻灯片页面后再点击导出。');
                    isExporting = false;
                    updateButtonIdleText();
                    document.getElementById(ACTION_BTN_ID).disabled = false;
                    return;
                }
            }

            setStatus('📄 正在合成 PDF...', true);
            await sleep(20);

            const first = validPages[0];
            const pdf = new JsPDFCtor({
                orientation: first.w >= first.h ? 'l' : 'p',
                unit: 'pt',
                format: [first.w, first.h]
            });

            for (let i = 0; i < validPages.length; i++) {
                const page = validPages[i];
                if (i > 0) {
                    pdf.addPage([page.w, page.h], page.w >= page.h ? 'l' : 'p');
                }
                try {
                    pdf.addImage(page.dataUrl, page.format, 0, 0, page.w, page.h);
                } catch (addErr) {
                    console.warn(`雨课堂课件PDF下载工具(通用模块)：第 ${i + 1} 页原图直嵌失败，改用 Canvas 转码重试`, addErr);
                    const safePage = await reencodeToStandardJpeg(page.dataUrl, page.w, page.h);
                    pdf.addImage(safePage.dataUrl, safePage.format, 0, 0, safePage.w, safePage.h);
                }
            }

            const filename = getSanitizedFilename();
            pdf.save(filename);

            const skippedCount = total - validPages.length;
            let orderNote = '';
            if (orderStats.sortedByPage) {
                if (orderStats.reordered && orderStats.dedupCount > 0) {
                    orderNote = '·重排去重';
                } else if (orderStats.reordered) {
                    orderNote = '·已重排';
                } else if (orderStats.dedupCount > 0) {
                    orderNote = `·去重${orderStats.dedupCount}页`;
                }
            }
            const doneText = skippedCount > 0
                ? `✅ 已导出 (${validPages.length}/${total}页${orderNote})`
                : `✅ 已导出 (${validPages.length}页${orderNote})`;
            setStatus(doneText, false);

            resetTimer = setTimeout(() => {
                resetTimer = null;
                isExporting = false;
                updateButtonIdleText();
                const btn = document.getElementById(ACTION_BTN_ID);
                if (btn) btn.disabled = false;
            }, 3500);
            isExporting = false;
        } catch (err) {
            console.error('雨课堂课件PDF下载工具(通用模块)：导出异常', err);
            alert(`导出 PDF 失败：${err && err.message ? err.message : err}`);
            isExporting = false;
            updateButtonIdleText();
            const btn = document.getElementById(ACTION_BTN_ID);
            if (btn) btn.disabled = false;
        }
    }

    function tick() {
        if (location.href !== lastCheckedHref) {
            lastCheckedHref = location.href;
        }
        syncWidgetVisibility();
    }

    if (/\.yuketang\.cn$/i.test(location.hostname)) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', tick, { once: true });
        } else {
            tick();
        }
        setInterval(tick, 1500);
    }
}
