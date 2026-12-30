// 新版只操作用户已经打开的同源报告，不依赖 Vue 私有状态或站点 API。
export const REPORT_PATH = /^\/v2\/web\/student-lesson-report\/[^/]+\/[^/]+\/[^/]+\/?$/;
const DETAIL = '.stu-problem-detail-wrap-pc';
const ROWS = '.quiz-table .list-content > .list-item .item-info';
const TABS = '.left-panel-tab-title > .box-start > .tab-item';
const FILTERS = '.left-panel-tab-content .tab-wrap > .tab-item';

function nodeText(node){
    return node ? node.textContent.trim() : '';
}

export function reportContext(doc = document){
    if (!REPORT_PATH.test(doc.location.pathname)) return null;
    var header = doc.querySelector('.lesson-header');
    var frame = doc.querySelector('iframe.lesson-report-mobile');
    if (!header || !frame) return null;
    return { header, frame, document: doc, identity: doc.location.pathname,
        filename: (nodeText(doc.querySelector('.lesson-title')) || '雨课堂课件') + '.pdf' };
}

export function imageKey(value, base){
    var url = new URL(value, base);
    url.searchParams.delete('e');
    url.searchParams.delete('token');
    url.hash = '';
    return url.href;
}

export function slideDedupKey(value, base){
    var raw = String(value || '');
    if (raw.startsWith('data:') || raw.startsWith('blob:')) return raw;
    try {
        var url = new URL(raw, base);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return url.href;
        var rawQuery = url.search.startsWith('?') ? url.search.slice(1) : url.search;
        if (!rawQuery) return url.origin + url.pathname;
        var kept = rawQuery.split('&').filter(Boolean).filter(part => {
            var eq = part.indexOf('=');
            var rawKey = eq >= 0 ? part.slice(0, eq) : part;
            var lk = rawKey.toLowerCase();
            return !(
                lk === 'e' || lk === 'token' || lk === 'expires' || lk === 'signature' || lk === 'ossaccesskeyid' ||
                lk === 'x-oss-process' || lk === 'imageprocess' || lk === 'thumbnail' ||
                lk.startsWith('imageview2') || lk.startsWith('imagemogr2')
            );
        });
        return url.origin + url.pathname + (kept.length ? '?' + kept.join('&') : '');
    } catch (err) {
        try {
            return imageKey(raw, base);
        } catch (err2) {
            return raw;
        }
    }
}

export function parsePageNumber(text){
    if (!text) return null;
    var trimmed = String(text).trim();
    var m = /^(?:P\s*(\d+)|第\s*(\d+)\s*页)$/i.exec(trimmed);
    if (!m) return null;
    var n = Number(m[1] || m[2]);
    return Number.isFinite(n) && n >= 1 && n <= 9999 ? n : null;
}

export function extractPageNumberFromText(text){
    if (!text) return null;
    var strict = parsePageNumber(text);
    if (strict !== null) return strict;
    var trimmed = String(text).trim();
    if (!trimmed || trimmed.length > 40) return null;
    var m = /(?:^|[\s·|/:：\-—(（\[【])P\s*(\d+)(?=$|[\s·|/:：\-—)）\]】])/i.exec(trimmed) ||
        /第\s*(\d+)\s*页/.exec(trimmed);
    if (!m) return null;
    var n = Number(m[1]);
    return Number.isFinite(n) && n >= 1 && n <= 9999 ? n : null;
}

export function extractReportSlideMeta(node){
    if (!node) return { label: '', pageNum: null };
    var directSpans = Array.from(node.querySelectorAll('.slide-desc > span'));
    var nestedSpans = Array.from(node.querySelectorAll('.slide-desc span'));
    var allSpans = directSpans.concat(nestedSpans.filter(el => !directSpans.includes(el)));
    for (var span of allSpans) {
        var txt = nodeText(span);
        var p = parsePageNumber(txt);
        if (p !== null) return { label: txt, pageNum: p };
    }
    var descEl = node.querySelector('.slide-desc');
    var descText = nodeText(descEl);
    var descNum = extractPageNumberFromText(descText);
    if (descNum !== null) return { label: descText, pageNum: descNum };

    var leafEls = Array.from(node.querySelectorAll('span, p, div, em, b, small'));
    for (var el of leafEls) {
        if (el.children && el.children.length > 0) continue;
        var leafTxt = nodeText(el);
        if (!leafTxt || leafTxt.length > 16) continue;
        var leafNum = parsePageNumber(leafTxt);
        if (leafNum !== null) return { label: leafTxt, pageNum: leafNum };
    }
    return { label: nodeText(node.querySelector('.slide-desc > span')) || descText, pageNum: null };
}

export function extractGenericSlidePageNum(el){
    if (!el || !el.querySelectorAll) return null;
    var priorityNodes = Array.from(el.querySelectorAll('.slide-desc > span, .slide-desc, [class*="page"], [class*="num"], [class*="index"]'));
    for (var node of priorityNodes) {
        var txt = (node.textContent || '').trim();
        var num = parsePageNumber(txt);
        if (num !== null) return num;
        var extra = extractPageNumberFromText(txt);
        if (extra !== null) return extra;
    }
    var leafEls = Array.from(el.querySelectorAll('span, p, div, em, b, small'));
    for (var leaf of leafEls) {
        if (leaf.children && leaf.children.length > 0) continue;
        var leafTxt = (leaf.textContent || '').trim();
        if (!leafTxt || leafTxt.length > 16) continue;
        var leafNum = parsePageNumber(leafTxt);
        if (leafNum !== null) return leafNum;
    }
    return null;
}

export function organizeSlides(items, { sortByPageNumber = true, allowMultiDeckSplit = true } = {}){
    var list = Array.isArray(items) ? items : [];
    var rawCount = list.length;
    if (!sortByPageNumber || rawCount <= 1) {
        return {
            slides: list.slice(),
            rawCount,
            dedupCount: 0,
            reordered: false,
            sortedByPage: false
        };
    }

    var getKey = item => (item && (item.dedupKey || item.key || item.primaryUrl || item.url)) || '';
    var getPageNum = item => (item && typeof item.pageNum === 'number' && Number.isFinite(item.pageNum)) ? item.pageNum : null;

    var preDedup = [];
    var seenKeyPage = new Set();
    var seenUnlabeledByKey = new Map();
    var labeledKeys = new Set();

    for (var i = 0; i < list.length; i++) {
        var item = list[i];
        var key = getKey(item);
        var pageNum = getPageNum(item);
        if (key) {
            if (pageNum !== null) {
                var kp = `${key}\0${pageNum}`;
                if (seenKeyPage.has(kp)) continue;
                if (seenUnlabeledByKey.has(key)) {
                    var oldIdx = seenUnlabeledByKey.get(key);
                    preDedup[oldIdx] = { item, key, pageNum, seq: preDedup[oldIdx].seq };
                    seenUnlabeledByKey.delete(key);
                    labeledKeys.add(key);
                    seenKeyPage.add(kp);
                    continue;
                }
                labeledKeys.add(key);
                seenKeyPage.add(kp);
            } else {
                if (labeledKeys.has(key) || seenUnlabeledByKey.has(key)) continue;
                seenUnlabeledByKey.set(key, preDedup.length);
            }
        }
        preDedup.push({ item, key, pageNum, seq: i });
    }

    var labeledCount = preDedup.filter(x => x.pageNum !== null).length;
    var canSortByPage = labeledCount >= 2 && labeledCount >= Math.ceil(preDedup.length * 0.5);
    if (!canSortByPage) {
        return {
            slides: preDedup.map(x => x.item),
            rawCount,
            dedupCount: rawCount - preDedup.length,
            reordered: false,
            sortedByPage: false
        };
    }

    var segments = [];
    if (allowMultiDeckSplit) {
        var currentSeg = [];
        var prefixPages = new Set();
        var WINDOW = 5;
        for (var idx = 0; idx < preDedup.length; idx++) {
            var cur = preDedup[idx];
            if (cur.pageNum !== null && prefixPages.has(cur.pageNum) && currentSeg.length > 0) {
                var collidingInWindow = new Set();
                var checkedLabeled = 0;
                for (var j = idx; j < preDedup.length && checkedLabeled < WINDOW; j++) {
                    var cand = preDedup[j];
                    if (cand.pageNum !== null) {
                        checkedLabeled++;
                        if (prefixPages.has(cand.pageNum)) {
                            collidingInWindow.add(cand.pageNum);
                        }
                    }
                }
                if (collidingInWindow.size >= 2) {
                    segments.push(currentSeg);
                    currentSeg = [];
                    prefixPages = new Set();
                }
            }
            currentSeg.push(cur);
            if (cur.pageNum !== null) {
                prefixPages.add(cur.pageNum);
            }
        }
        if (currentSeg.length > 0) {
            segments.push(currentSeg);
        }
    } else {
        segments.push(preDedup);
    }

    var finalWrapped = [];
    for (var seg of segments) {
        var segSeen = new Set();
        var segUnlabeledSeen = new Set();
        var segLabeledSeenKeys = new Set();
        var labeled = [];
        var unlabeled = [];
        for (var entry of seg) {
            if (entry.key) {
                if (entry.pageNum !== null) {
                    var skp = `${entry.key}\0${entry.pageNum}`;
                    if (segSeen.has(skp)) continue;
                    segSeen.add(skp);
                    segLabeledSeenKeys.add(entry.key);
                } else {
                    if (segLabeledSeenKeys.has(entry.key) || segUnlabeledSeen.has(entry.key)) continue;
                    segUnlabeledSeen.add(entry.key);
                }
            }
            if (entry.pageNum !== null) labeled.push(entry);
            else unlabeled.push(entry);
        }
        labeled.sort((a, b) => (a.pageNum - b.pageNum) || (a.seq - b.seq));
        finalWrapped.push(...labeled, ...unlabeled);
    }

    var reordered = false;
    for (var m = 1; m < finalWrapped.length; m++) {
        if (finalWrapped[m].seq < finalWrapped[m - 1].seq) {
            reordered = true;
            break;
        }
    }

    return {
        slides: finalWrapped.map(x => x.item),
        rawCount,
        dedupCount: rawCount - finalWrapped.length,
        reordered,
        sortedByPage: true
    };
}

export function reportSlides(doc){
    var nodes = Array.from(doc.querySelectorAll('.slide-detail-wrap .slide-list > .slide-item'));
    if (!nodes.length) throw new Error('没有提取到完整课件，请等待课件加载后重试');
    return nodes.map((node, index) => {
        var img = node.querySelector('.slide-img img');
        var value = img && (img.getAttribute('data-src') || img.getAttribute('src'));
        if (!value || value.startsWith('data:')) throw new Error(`第 ${index + 1} 页缺少真实图片地址`);
        var url = new URL(value, doc.baseURI).href;
        if (!/^https?:/.test(url)) throw new Error(`第 ${index + 1} 页图片地址无效`);
        var meta = extractReportSlideMeta(node);
        return { index, url, key: imageKey(url), dedupKey: slideDedupKey(url), label: meta.label, pageNum: meta.pageNum };
    });
}

function coursewareFilenames(groups){
    var used = new Set();
    return groups.map(group => {
        var base = group.title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '').slice(0, 160) || '雨课堂课件';
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(base)) base = '_' + base;
        var name = base, suffix = 2;
        while (used.has(name.toLowerCase())) name = `${base} (${suffix++})`;
        used.add(name.toLowerCase());
        return { ...group, filename: name + '.pdf' };
    });
}

/** 打印菜单封面是分组起点，支持按课件原页码重排去重与多课件划分容错。 */
export function reportCoursewares(doc, slides, fallbackTitle, { sortByPageNumber = true } = {}){
    if (!slides.length) {
        throw new Error('没有提取到完整课件，请等待课件加载后重试');
    }
    var buildGroup = (title, coverKey, rawSlides, allowMultiDeckSplit) => {
        var organized = organizeSlides(rawSlides, { sortByPageNumber, allowMultiDeckSplit });
        return {
            title,
            coverKey,
            startIndex: rawSlides.length ? rawSlides[0].index : 0,
            pageCount: organized.slides.length,
            rawCount: organized.rawCount,
            dedupCount: organized.dedupCount,
            reordered: organized.reordered,
            sortedByPage: organized.sortedByPage,
            slideIndices: organized.slides.map(s => s.index)
        };
    };
    var singleFallback = () => coursewareFilenames([
        buildGroup(fallbackTitle || '雨课堂课件', slides[0].key, slides, true)
    ]);

    var menu = Array.from(doc.querySelectorAll('.print-btn .ppt-list-item'));
    if (!menu.length) {
        return singleFallback();
    }

    var menuEntries = [];
    var seenCoverKeys = new Set();
    var seenCoverDedupKeys = new Set();
    var hasDuplicateCover = false;
    for (var item of menu) {
        var title = nodeText(item.querySelector('.ppt-title')) || fallbackTitle || '雨课堂课件';
        var img = item.querySelector('.ppt-cover img');
        var value = img && (img.getAttribute('data-src') || img.getAttribute('src'));
        var coverKey = '';
        var coverDedupKey = '';
        if (value) {
            coverKey = imageKey(value, doc.baseURI);
            coverDedupKey = slideDedupKey(value, doc.baseURI);
            if ((coverKey && seenCoverKeys.has(coverKey)) || (coverDedupKey && seenCoverDedupKeys.has(coverDedupKey))) {
                hasDuplicateCover = true;
            }
            if (coverKey) seenCoverKeys.add(coverKey);
            if (coverDedupKey) seenCoverDedupKeys.add(coverDedupKey);
        }
        menuEntries.push({ title, coverKey, coverDedupKey });
    }

    if (menuEntries.length === 1) {
        var only = menuEntries[0];
        return coursewareFilenames([
            buildGroup(only.title, only.coverKey || slides[0].key, slides, false)
        ]);
    }

    if (hasDuplicateCover) {
        return singleFallback();
    }

    var matchedEntries = menuEntries.filter(entry =>
        (entry.coverKey || entry.coverDedupKey) &&
        slides.some(slide =>
            (entry.coverKey && slide.key === entry.coverKey) ||
            (entry.coverDedupKey && slide.dedupKey === entry.coverDedupKey)
        )
    );

    if (matchedEntries.length < 2) {
        return singleFallback();
    }

    var coverToGroup = new Map();
    matchedEntries.forEach((entry, gIdx) => {
        if (entry.coverKey) coverToGroup.set(entry.coverKey, gIdx);
        if (entry.coverDedupKey) coverToGroup.set(entry.coverDedupKey, gIdx);
    });

    var buckets = matchedEntries.map(() => []);
    var firstCover = slides.find(s => coverToGroup.has(s.key) || (s.dedupKey && coverToGroup.has(s.dedupKey)));
    var currentGroup = firstCover
        ? (coverToGroup.has(firstCover.key) ? coverToGroup.get(firstCover.key) : coverToGroup.get(firstCover.dedupKey))
        : 0;
    for (var slide of slides) {
        if (coverToGroup.has(slide.key)) {
            currentGroup = coverToGroup.get(slide.key);
        } else if (slide.dedupKey && coverToGroup.has(slide.dedupKey)) {
            currentGroup = coverToGroup.get(slide.dedupKey);
        }
        buckets[currentGroup].push(slide);
    }

    var allowMultiDeckSplit = matchedEntries.length < menuEntries.length;
    var validGroups = [];
    matchedEntries.forEach((entry, gIdx) => {
        var bucket = buckets[gIdx];
        if (bucket.length > 0) {
            validGroups.push(buildGroup(entry.title, entry.coverKey || bucket[0].key, bucket, allowMultiDeckSplit));
        }
    });

    return validGroups.length ? coursewareFilenames(validGroups) : singleFallback();
}

export function coursewareSignature(result){
    return JSON.stringify([result.coursewares, result.slides.map(slide => slide.key)]);
}

export function coursewareContent(result, group){
    var selectedSlides = Array.isArray(group.slideIndices)
        ? group.slideIndices.map(idx => result.slides[idx]).filter(Boolean)
        : result.slides.slice(group.startIndex, group.startIndex + group.pageCount);

    var answerBySlideIndex = new Map();
    var answerByKey = new Map();
    for (var answer of (result.answers || [])) {
        if (!answerBySlideIndex.has(answer.index)) {
            answerBySlideIndex.set(answer.index, answer);
        }
        var origSlide = result.slides[answer.index];
        if (origSlide && origSlide.key && !answerByKey.has(origSlide.key)) {
            answerByKey.set(origSlide.key, answer);
        }
    }

    var remappedAnswers = [];
    selectedSlides.forEach((slide, newIdx) => {
        var matched = answerBySlideIndex.get(slide.index) || (slide.key && answerByKey.get(slide.key));
        if (matched) {
            remappedAnswers.push({ ...matched, index: newIdx });
        }
    });

    return {
        filename: group.filename,
        slides: selectedSlides,
        answers: remappedAnswers
    };
}

function textTab(doc, selector, text){
    return Array.from(doc.querySelectorAll(selector)).find(el => el.textContent.trim() === text);
}

function activeText(doc, selector){
    return nodeText(doc.querySelector(selector + '.active'));
}

function filtersFor(tab){
    var content = tab === '课件' ? '.slide-detail-wrap' : '.courseware-cmp-wrap';
    return `.left-panel-tab-content ${content} .tab-wrap > .tab-item`;
}

function detailImage(doc){
    var img = doc.querySelector(`${DETAIL} .answer-box img.slide-img`);
    var value = img && (img.getAttribute('data-src') || img.getAttribute('src'));
    return value ? imageKey(value, doc.baseURI) : null;
}

export function matchAnswer(slides, answers, key, ans){
    var targets = slides.filter(slide => slide.key === key);
    if (!targets.length) throw new Error('习题图片无法关联到课件，已停止附答案');
    for (let slide of targets){
        let old = answers.find(answer => answer.index === slide.index);
        if (old && old.ans !== ans) throw new Error(`第 ${slide.index + 1} 页出现冲突答案`);
        if (!old) answers.push({ index: slide.index, ans });
    }
}

/** UI 切换均串行等待；取消只终止采集，finally 仍恢复同一报告的视图。 */
export async function collectReport(context, { withAnswers, withCoursewares = false, sortByPageNumber = true, signal, progress = () => {}, timeout = 15000 } = {}){
    var doc;
    try { doc = context.frame.contentDocument; } catch (err) { /* 下面统一提示 */ }
    if (!doc || !doc.querySelector('#content-page-wrap')) throw new Error('课件尚未加载或 iframe 不可访问，请稍后重试');
    var sameReport = () => context.frame.isConnected && context.document.location.pathname === context.identity &&
        context.frame.contentDocument === doc;
    var check = (restoring = false) => {
        if (!sameReport()) throw new Error('报告已切换，已取消下载');
        if (!restoring && signal && signal.aborted) throw new Error('已取消下载');
    };
    var wait = async (predicate, message, restoring = false, maxWait = timeout) => {
        var start = Date.now();
        while (Date.now() - start < maxWait){
            check(restoring);
            var result = predicate();
            if (result) return result;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        throw new Error(message);
    };
    var closeDetail = async restoring => {
        check(restoring);
        if (!doc.querySelector(DETAIL)) return;
        var close = doc.querySelector('.close-change-left');
        if (!close) throw new Error('找不到习题详情返回按钮');
        close.click();
        await wait(() => !doc.querySelector(DETAIL), '关闭习题详情超时', restoring);
    };
    var openDetail = async (index, restoring = false) => {
        check(restoring);
        await closeDetail(restoring);
        var row = doc.querySelectorAll(ROWS)[index];
        if (!row) throw new Error('习题列表发生变化，请重试');
        row.click();
        // 必须等待一次关闭→重新出现，不能沿用上一题的答案节点。
        await wait(() => detailImage(doc), `第 ${index + 1} 道习题加载超时`, restoring);
    };
    var select = async (selector, text, restoring = false) => {
        check(restoring);
        if (!text) return;
        // 页签选中状态先更新，内部组件可能还在异步挂载。
        var tab = await wait(() => textTab(doc, selector, text), `等待“${text}”标签加载超时`, restoring);
        if (!tab.classList.contains('active')) tab.click();
        await wait(() => {
            var current = textTab(doc, selector, text);
            return current && current.classList.contains('active');
        }, `切换“${text}”超时`, restoring);
    };
    var printOpen = () => !!doc.querySelector('.print-btn .ppt-list');
    var setPrintOpen = async (open, restoring = false, maxWait = timeout) => {
        check(restoring);
        if (printOpen() === open) return;
        var trigger = doc.querySelector('.print-btn > span');
        // 没有下拉箭头时单击会直接打印，不能用来探测分组。
        if (!trigger || !trigger.querySelector('.icon-jiantoudan-xiangxia,.icon-jiantoudan-xiangshang')) {
            throw new Error('无法可靠识别课件划分：打印菜单开关不可用');
        }
        trigger.click();
        await wait(() => printOpen() === open, '等待打印课件菜单超时', restoring, maxWait);
    };
    var original = { tab: activeText(doc, TABS), filter: activeText(doc, FILTERS), detail: detailImage(doc), printOpen: printOpen(),
        scroll: Array.from(doc.querySelectorAll('*')).filter(el => el.scrollTop || el.scrollLeft)
            .map(el => ({ el, top: el.scrollTop, left: el.scrollLeft, className: el.className })) };
    var previousRow = -1;
    var touchedDetails = false;
    var touchedPrintMenu = false;
    var failure;
    try {
        progress('整理课件…');
        await select(TABS, '课件');
        await select(filtersFor('课件'), '全部');
        var last = '', stableAt = Date.now();
        await wait(() => {
            var images = Array.from(doc.querySelectorAll('.slide-detail-wrap .slide-list > .slide-item .slide-img img'));
            var signature = images.map(img => img.getAttribute('data-src') || img.getAttribute('src')).join('|');
            if (signature !== last){ last = signature; stableAt = Date.now(); }
            return images.length && Date.now() - stableAt >= 500;
        }, '完整课件加载超时');
        var slides = reportSlides(doc);
        var coursewares;
        if (withCoursewares){
            var printTimeout = Math.min(timeout, 2500);
            try {
                var print = await wait(() => doc.querySelector('.print-btn'), '等待打印课件按钮超时', false, printTimeout);
                if (print.querySelector('.icon-jiantoudan-xiangxia,.icon-jiantoudan-xiangshang')){
                    touchedPrintMenu = true;
                    await setPrintOpen(true, false, printTimeout);
                    var menuLast = '', menuStableAt = Date.now();
                    await wait(() => {
                        var items = Array.from(doc.querySelectorAll('.print-btn .ppt-list-item'));
                        var sig = items.map(el => {
                            var t = nodeText(el.querySelector('.ppt-title'));
                            var img = el.querySelector('.ppt-cover img');
                            var v = img ? (img.getAttribute('data-src') || img.getAttribute('src') || '') : '';
                            return `${t}\0${v}`;
                        }).join('|');
                        if (sig !== menuLast){ menuLast = sig; menuStableAt = Date.now(); }
                        return items.length > 0 && Date.now() - menuStableAt >= 300;
                    }, '打印课件列表加载超时', false, printTimeout);
                }
            } catch (err) {
                check();
            }
            coursewares = reportCoursewares(doc, slides, context.filename.replace(/\.pdf$/i, ''), { sortByPageNumber });
            if (touchedPrintMenu && !original.printOpen) {
                try { await setPrintOpen(false, false, printTimeout); } catch (err) { check(); }
            }
        }
        var answers = [];
        if (withAnswers){
            await wait(() => {
                var heading = Array.from(doc.querySelectorAll('.container-header'))
                    .find(node => nodeText(node).startsWith('课堂习题'));
                var count = heading && nodeText(heading).match(/[（(]\s*(\d+)\s*[）)]/);
                var rows = doc.querySelectorAll(ROWS);
                if (count) return rows.length === Number(count[1]);
                // 无习题的报告不渲染习题区；等待已完成的个人统计/心得区作为就绪标记。
                return !heading && !rows.length && doc.querySelector('.stats-cmp-wrap .info-stats') &&
                    nodeText(doc.querySelector('.stats-cmp-wrap')).includes('学习心得');
            }, '习题总览未完整加载，请稍后重试');
            var rows = Array.from(doc.querySelectorAll(ROWS));
            for (let i = 0; i < rows.length; i++){
                check();
                progress(`收集答案(${i + 1}/${rows.length})`);
                touchedDetails = true;
                await openDetail(i);
                var answerSignature = '', answerAt = Date.now();
                var answer = await wait(() => {
                    var result = doc.querySelector(`${DETAIL} .result-box`);
                    var ans = result && result.textContent.includes('正确答案') && nodeText(result.querySelector('.res-text'));
                    var key = detailImage(doc);
                    var signature = JSON.stringify([key, ans]);
                    if (signature !== answerSignature){ answerSignature = signature; answerAt = Date.now(); }
                    return key && ans && Date.now() - answerAt >= 200 ? { key, ans } : null;
                }, `第 ${i + 1} 道习题未提供正确答案或加载超时，可关闭“课件附答案”后重试`);
                if (answer.key === original.detail) previousRow = i;
                matchAnswer(slides, answers, answer.key, answer.ans);
            }
        }
        return { filename: context.filename, slides, answers, coursewares };
    } catch (err) {
        failure = err;
        throw err;
    } finally {
        if (sameReport()){
            var restoreErrors = [];
            try {
                if (touchedDetails){
                    await closeDetail(true);
                    if (original.detail){
                        // 从已展开的详情启动且尚未遍历到该题时，也恢复它。
                        if (previousRow < 0){
                            for (let i = 0; i < doc.querySelectorAll(ROWS).length; i++){
                                await openDetail(i, true);
                                if (detailImage(doc) === original.detail){ previousRow = i; break; }
                            }
                        }
                        if (previousRow < 0) throw new Error('无法恢复原习题详情');
                        await openDetail(previousRow, true);
                    }
                }
            } catch (err) {
                restoreErrors.push(err.message);
            }
            try {
                await select(TABS, original.tab, true);
                await select(filtersFor(original.tab), original.filter, true);
                if (touchedPrintMenu) {
                    await setPrintOpen(original.printOpen, true);
                    await new Promise(resolve => setTimeout(resolve, 150));
                    check(true);
                    if (printOpen() !== original.printOpen) {
                        await setPrintOpen(original.printOpen, true);
                        await new Promise(resolve => setTimeout(resolve, 150));
                        check(true);
                        if (printOpen() !== original.printOpen) {
                            throw new Error('无法恢复打印课件菜单状态');
                        }
                    }
                }
                for (let saved of original.scroll){
                    let el = saved.el.isConnected ? saved.el : Array.from(doc.querySelectorAll('[class]'))
                        .find(node => node.className === saved.className);
                    if (el){ el.scrollTop = saved.top; el.scrollLeft = saved.left; }
                }
            } catch (err) {
                restoreErrors.push(err.message);
            }
            if (restoreErrors.length){
                var message = `视图恢复失败：${restoreErrors.join('；')}`;
                if (failure) failure.message += `；${message}`;
                else throw new Error(message);
            }
        }
    }
}
