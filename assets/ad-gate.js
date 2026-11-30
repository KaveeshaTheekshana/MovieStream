/* MovieStream Unified Ad-Gate Coordinator (1 Ad <-> 1 Site Action, Zero Button Blocking) */
(function (global) {
    "use strict";

    var NEXT_AD_KEY = "ms_sl_next_is_ad";
    var ODD_TURN_KEY = "ms_sl_odd_turn";
    var AD_STACK_RE = /al5sm\.com|quge5\.com|6opo\.com|255md\.com|rtmark\.net|bancadeltempoidea\.org|iclick|monetag/i;
    var UI_EXCLUDE_SEL = "input, textarea, select, option, label, video, [data-no-ad], #mv_magic_controls, #mv_close_player_btn, .ms-modal-close, [aria-label*='Close']";
    var INTERACTIVE_SEL = "a, button, [role='button'], .ms-card, .ms-bento-card, .ms-quality-card, .ms-mirror-btn, .ms-ep-btn, .ms-chip, .ms-hero-card";
    var OWN_UI_CONTAINER_SEL = "header, .ms-notice-bar, .ms-movie-hero, main, footer, .ms-modal-backdrop, .ms-mobile-sticky-cta, .ms-mobile-tabbar, #ms_toast_box";
    var AD_SLOT_CONTAINER_SEL = ".ms-ad-slot, .ms-ad-300x250-box, .ms-native-ad-wrap, [id^='container-']";

    var memNextAd = true;
    var memOddTurn = "monetag";
    var suppressAdUntil = 0;
    var monetagFiredThisGesture = false;
    var lastMonetagPopAt = 0;
    var totalAdsFired = 0;
    var lastAdProvider = "";
    var lastGateableAt = 0;
    var lastAdWidgetCloseAt = 0;
    var lastAdWidgetContinueAt = 0;
    var touchStartX = 0;
    var touchStartY = 0;
    var touchMoved = false;
    var shadowHostToRoot = typeof WeakMap === "function" ? new WeakMap() : null;

    if (global.Element && global.Element.prototype && typeof global.Element.prototype.attachShadow === "function") {
        var origAttachShadow = global.Element.prototype.attachShadow;
        global.Element.prototype.attachShadow = function () {
            var sr = origAttachShadow.apply(this, arguments);
            try {
                if (shadowHostToRoot && sr) shadowHostToRoot.set(this, sr);
            } catch (_) { }
            return sr;
        };
    }

    function isNextClickAd() {
        try {
            var v = sessionStorage.getItem(NEXT_AD_KEY);
            if (v === "0") return false;
            if (v === "1") return true;
        } catch (_) { }
        return memNextAd;
    }

    function syncTurnBodyClass() {
        var isSiteTurn = !isNextClickAd();
        try {
            if (global.document && global.document.documentElement) {
                global.document.documentElement.classList.toggle("ms-site-turn", isSiteTurn);
            }
            if (global.document && global.document.body) {
                global.document.body.classList.toggle("ms-site-turn", isSiteTurn);
            }
        } catch (_) { }
    }

    function setNextClickAd(val) {
        memNextAd = Boolean(val);
        try {
            sessionStorage.setItem(NEXT_AD_KEY, memNextAd ? "1" : "0");
        } catch (_) { }
        syncTurnBodyClass();
    }

    function getOddAdTurn() {
        try {
            var t = sessionStorage.getItem(ODD_TURN_KEY);
            if (t === "smartlink" || t === "monetag") return t;
        } catch (_) { }
        return memOddTurn;
    }

    function flipOddAdTurn() {
        var next = getOddAdTurn() === "monetag" ? "smartlink" : "monetag";
        memOddTurn = next;
        try {
            sessionStorage.setItem(ODD_TURN_KEY, next);
        } catch (_) { }
        return next;
    }

    function markAdFiredNow(provider) {
        var isMonetag = (provider !== "smartlink");
        lastMonetagPopAt = Date.now();
        totalAdsFired += 1;
        lastAdProvider = provider || "monetag";
        if (isMonetag) {
            if (!monetagFiredThisGesture) {
                flipOddAdTurn();
            }
            monetagFiredThisGesture = true;
            setNextClickAd(false);
            suppressAdsFor(550);
        } else {
            monetagFiredThisGesture = false;
        }
    }

    function getStats() {
        return { totalAdsFired: totalAdsFired, lastAdProvider: lastAdProvider };
    }

    function consumeMonetagFired() {
        var fired = monetagFiredThisGesture;
        monetagFiredThisGesture = false;
        return fired;
    }

    function didAdFireRecently(windowMs) {
        return monetagFiredThisGesture || (lastMonetagPopAt > 0 && (Date.now() - lastMonetagPopAt) < (windowMs || 400));
    }

    function suppressAdsFor(ms) {
        var until = Date.now() + (ms || 600);
        if (until > suppressAdUntil) suppressAdUntil = until;
    }

    function isExcludedTarget(el) {
        if (!el || !el.closest) return false;
        if (el.closest(UI_EXCLUDE_SEL)) return true;
        if (el.closest("[data-ms-ad-card='1']")) return false;
        if (el.closest("[data-ms-ad-overlay='1']")) return false;
        return false;
    }

    function isVisibleAdContainer(el) {
        if (!el || !el.closest) return false;
        return Boolean(el.closest(AD_SLOT_CONTAINER_SEL));
    }

    function resolveEventTarget(e) {
        if (!e) return null;
        try {
            if (typeof e.composedPath === "function") {
                var path = e.composedPath();
                if (path && path.length && path[0] && path[0].closest) return path[0];
            }
        } catch (_) { }
        return (e.target && e.target.closest) ? e.target : null;
    }

    function isInsideOwnUi(el) {
        var cur = el;
        while (cur) {
            if (cur.closest && cur.closest(OWN_UI_CONTAINER_SEL)) return true;
            var root = cur.getRootNode ? cur.getRootNode() : null;
            cur = (root && root.host) ? root.host : null;
        }
        return false;
    }

    function isFloatingAdWidgetTarget(el) {
        if (!el || !el.closest) return false;
        if (el === global.document || el === global.document.documentElement || el === global.document.body) return false;
        if (el.closest("[data-ms-ad-card='1']")) return true;
        if (el.closest("[data-ms-ad-overlay='1']")) return false;
        if (isVisibleAdContainer(el)) return true;
        if (isInsideOwnUi(el)) return false;
        return true;
    }

    function isAdCloseButton(el) {
        if (!el || !el.closest) return false;
        var btn = el.closest("button, a, [role='button'], span, div") || el;
        var aria = btn.getAttribute ? (btn.getAttribute("aria-label") || "") : "";
        var title = btn.getAttribute ? (btn.getAttribute("title") || "") : "";
        var cls = typeof btn.className === "string" ? btn.className : "";
        var txt = (btn.textContent || "").replace(/\s+/g, " ").trim().slice(0, 32);
        var meta = [aria, title, btn.id || "", cls].join(" ");
        if (/\b(?:close|dismiss|cancel|skip|decline)\b/i.test(meta)) return true;
        if (/^(?:close|dismiss|cancel|skip|no thanks|[×✕✖✗x])$/i.test(txt)) return true;
        return false;
    }

    function isGateableTarget(el) {
        if (!el || !el.closest) return false;
        if (isExcludedTarget(el)) return false;
        if (isVisibleAdContainer(el)) return false;
        if (!el.closest(OWN_UI_CONTAINER_SEL)) return false;
        return Boolean(el.closest(INTERACTIVE_SEL));
    }

    function isOwnCallStack(stack) {
        if (!stack) return false;
        if (AD_STACK_RE.test(stack)) return false;
        var lines = String(stack).split(/\r?\n/).slice(1);
        var origin = "";
        try { origin = global.location && global.location.origin ? global.location.origin : ""; } catch (_) { }
        var sawOwn = false;
        var hasSentinel = /sentinel\.js/i.test(stack);
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            if (!line || /ad-gate\.js/i.test(line)) continue;
            if (/blob:|data:|eval at /i.test(line)) {
                if (!hasSentinel) return false;
                continue;
            }
            var urls = line.match(/https?:\/\/[^\s)"']+/gi);
            if (urls && urls.length) {
                for (var u = 0; u < urls.length; u++) {
                    var cleanUrl = urls[u].replace(/:\d+(?::\d+)?$/, "");
                    var matchedOrigin = false;
                    try {
                        matchedOrigin = Boolean(origin && new URL(cleanUrl).origin === origin);
                    } catch (_) {
                        matchedOrigin = Boolean(origin && cleanUrl.indexOf(origin) === 0);
                    }
                    if (matchedOrigin || /cloudflareinsights\.com/i.test(cleanUrl)) {
                        sawOwn = true;
                    } else {
                        return false;
                    }
                }
            } else if (/^\s*at\s+(?:Object\.|window\.)?(?:<anonymous>|anonymous)\b|\(\s*<anonymous>:\d+:\d+\s*\)/i.test(line)) {
                if (!hasSentinel) return false;
            }
        }
        return sawOwn;
    }

    function shouldAllowMonetagEvent(e, isGlobalTarget) {
        if (global.__KV_BLOCKED) return false;
        var type = (e && e.type ? String(e.type) : "").toLowerCase();
        var target = resolveEventTarget(e);
        var now = Date.now();

        // Direct user interaction on visible floating ad widget (Close / Continue) or banner box MUST ALWAYS work!
        if (target && isFloatingAdWidgetTarget(target)) {
            if (isAdCloseButton(target)) {
                lastAdWidgetCloseAt = now;
                lastAdWidgetContinueAt = 0;
            } else {
                lastAdWidgetContinueAt = now;
                lastAdWidgetCloseAt = 0;
            }
            if (!isGlobalTarget) {
                return true;
            }
            // Allow delegated click/release on floating ad widget while blocking surprise window mousedown popunders on Close
            return (type === "click" || type === "mouseup" || type === "touchend") && !touchMoved;
        }

        // Never trigger MovieStream click-ads during scroll-start / pointerdown / move events
        if (type === "touchstart" || type === "touchmove" || type === "pointerdown" || type === "pointermove" || type === "mousemove") {
            return false;
        }
        if (type === "touchend" && touchMoved) {
            return false;
        }
        if (now < suppressAdUntil) return false;
        if (!isNextClickAd()) return false;
        if (getOddAdTurn() !== "monetag") return false;
        if (monetagFiredThisGesture) return false;
        if (!target || !isGateableTarget(target)) return false;
        lastGateableAt = now;
        return true;
    }

    function isKnownUiRootElement(el) {
        if (!el || el.nodeType !== 1) return true;
        var tag = el.tagName;
        if (tag === "HEADER" || tag === "MAIN" || tag === "FOOTER" || tag === "NAV" || tag === "SCRIPT" || tag === "STYLE" || tag === "LINK" || tag === "SECTION" || tag === "HEAD" || tag === "BODY" || tag === "HTML") {
            return true;
        }
        var id = typeof el.id === "string" ? el.id : "";
        var cls = typeof el.className === "string" ? el.className : "";
        if (/(?:^|\b)(?:ms-|ms_|mv_|cat_|dl_|container-)/.test(id + " " + cls)) return true;
        if (el.closest && el.closest("#mv_player_stage, .ms-ad-300x250-box, .ms-native-ad-wrap, [id^='container-'], .ms-modal-backdrop")) {
            return true;
        }
        return false;
    }

    function getShadowRootAny(node) {
        if (!node) return null;
        if (node.shadowRoot) return node.shadowRoot;
        try {
            if (shadowHostToRoot && shadowHostToRoot.has(node)) return shadowHostToRoot.get(node);
        } catch (_) { }
        return null;
    }

    function getAlphaFromColor(bg) {
        if (!bg || bg === "transparent") return 0;
        var m = String(bg).match(/rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*[,/]\s*([0-9.]+))?\s*\)/i);
        if (!m) return 1;
        if (m[1] === undefined) return 1;
        var a = parseFloat(m[1]);
        return isNaN(a) ? 1 : a;
    }

    function nudgeTopRightStackBelowHeader(cardEntries, vw, vh) {
        try {
            var topRightFixed = [];
            var hasHeaderOverlap = false;
            var minTop = vh;
            for (var i = 0; i < cardEntries.length; i++) {
                var entry = cardEntries[i];
                var el = entry.el, rc = entry.rect, st = entry.st;
                if (!el || !el.style || !st || st.position !== "fixed") continue;
                if (rc.right > vw * 0.42 && rc.width < 520 && rc.top >= 0 && rc.top < 260 && rc.height < vh * 0.45) {
                    topRightFixed.push(entry);
                    if (rc.top < 70) hasHeaderOverlap = true;
                    if (rc.top < minTop) minTop = rc.top;
                }
            }
            if (!hasHeaderOverlap || !topRightFixed.length) return false;
            var delta = Math.max(0, Math.round(72 - minTop));
            if (!delta) return false;
            var changed = false;
            for (var j = 0; j < topRightFixed.length; j++) {
                var item = topRightFixed[j];
                if (item.el.dataset && item.el.dataset.msHeaderNudged === "1") continue;
                item.el.style.setProperty("top", Math.round(item.rect.top + delta) + "px", "important");
                item.el.style.setProperty("bottom", "auto", "important");
                if (item.el.dataset) item.el.dataset.msHeaderNudged = "1";
                changed = true;
            }
            return changed;
        } catch (_) { }
        return false;
    }

    function computeVisibleCardsUnionInIframe(iframeEl, doc, vw, vh) {
        try {
            var body = doc && doc.body;
            if (!body) return null;
            var view = doc.defaultView || global;
            var candidates = body.querySelectorAll("div, section, article, table, form, a, button");
            var entries = [];
            for (var i = 0; i < candidates.length && i < 120; i++) {
                var el = candidates[i];
                if (!el || !el.getBoundingClientRect) continue;
                var st = view.getComputedStyle ? view.getComputedStyle(el) : null;
                if (!st || st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) < 0.05) continue;
                var rc = el.getBoundingClientRect();
                if (rc.width < 60 || rc.height < 36) continue;
                if (rc.width >= vw * 0.85 && rc.height >= vh * 0.85) continue;
                var alpha = getAlphaFromColor(st.backgroundColor);
                var hasShadow = Boolean(st.boxShadow && st.boxShadow !== "none");
                var hasBorder = Boolean(parseFloat(st.borderTopWidth) > 0 || parseFloat(st.borderLeftWidth) > 0);
                var hasControls = el.querySelectorAll("button, a, [role='button']").length > 0;
                var txtLen = (el.textContent || "").trim().length;
                if ((alpha >= 0.15 || hasShadow || hasBorder) && (hasControls || txtLen >= 4)) {
                    entries.push({ el: el, rect: rc, st: st });
                }
            }
            if (!entries.length) return null;
            var nudged = nudgeTopRightStackBelowHeader(entries, vw, vh);
            var rects = [];
            for (var j = 0; j < entries.length; j++) {
                var updated = nudged ? entries[j].el.getBoundingClientRect() : entries[j].rect;
                if (updated.width >= 60 && updated.height >= 36 && updated.width < vw * 0.9 && updated.height < vh * 0.88) {
                    rects.push(updated);
                }
            }
            if (!rects.length) return null;
            var minL = vw, minT = vh, maxR = 0, maxB = 0;
            for (var r = 0; r < rects.length; r++) {
                if (rects[r].left < minL) minL = rects[r].left;
                if (rects[r].top < minT) minT = rects[r].top;
                if (rects[r].right > maxR) maxR = rects[r].right;
                if (rects[r].bottom > maxB) maxB = rects[r].bottom;
            }
            if (maxR <= minL || maxB <= minT) return null;
            return { left: minL, top: minT, right: maxR, bottom: maxB, width: maxR - minL, height: maxB - minT };
        } catch (_) { }
        return null;
    }

    function syncSameOriginAdIframeClip(node, st, vw, vh) {
        if (!node || node.tagName !== "IFRAME") return false;
        var doc = null;
        try { doc = node.contentDocument; } catch (_) { doc = null; }
        if (!doc) return false;
        var rect = node.getBoundingClientRect();
        var isLarge = rect.width >= vw * 0.55 && rect.height >= vh * 0.55;
        if (!isLarge) return true;

        var box = computeVisibleCardsUnionInIframe(node, doc, vw, vh);
        if (!box) {
            node.style.removeProperty("clip-path");
            node.style.removeProperty("-webkit-clip-path");
            node.setAttribute("data-ms-ad-overlay", "1");
            return true;
        }
        // Only clip when visible cards do not span almost the entire screen
        if (box.width < vw * 0.88 && box.height < vh * 0.88) {
            var pad = 14;
            var top = Math.max(0, Math.round(box.top - pad));
            var left = Math.max(0, Math.round(box.left - pad));
            var right = Math.max(0, Math.round(vw - (box.right + pad)));
            var bottom = Math.max(0, Math.round(vh - (box.bottom + pad)));
            var clipVal = "inset(" + top + "px " + right + "px " + bottom + "px " + left + "px round 16px)";
            node.removeAttribute("data-ms-ad-overlay");
            node.style.setProperty("clip-path", clipVal, "important");
            node.style.setProperty("-webkit-clip-path", clipVal, "important");
            return true;
        }
        return false;
    }

    function markInnerFloatingAdCards(rootNode, vw, vh) {
        try {
            var root = getShadowRootAny(rootNode) || rootNode;
            if (!root || !root.querySelectorAll) return;
            if (root !== rootNode && !root.querySelector("[data-ms-ad-shadow-fix='1']") && global.document) {
                var stEl = global.document.createElement("style");
                stEl.setAttribute("data-ms-ad-shadow-fix", "1");
                stEl.textContent = ":host{pointer-events:none!important;} [data-ms-ad-card='1'],[data-ms-ad-card='1'] *{pointer-events:auto!important;}";
                root.appendChild(stEl);
            }
            var kids = root.querySelectorAll("div, section, article, a, button, table, iframe");
            var cardEntries = [];
            for (var i = 0; i < kids.length && i < 80; i++) {
                var k = kids[i];
                if (!k || !k.getBoundingClientRect) continue;
                var kst = global.getComputedStyle ? global.getComputedStyle(k) : null;
                if (!kst || kst.display === "none" || kst.visibility === "hidden") continue;
                var krc = k.getBoundingClientRect();
                if (krc.width < 36 || krc.height < 24) continue;
                if (krc.width >= vw * 0.72 && krc.height >= vh * 0.72) continue;
                var kAlpha = getAlphaFromColor(kst.backgroundColor);
                var isCardLike = kAlpha >= 0.15 || (kst.boxShadow && kst.boxShadow !== "none") || k.tagName === "IFRAME" || k.tagName === "BUTTON" || k.tagName === "A";
                if (isCardLike) {
                    cardEntries.push({ el: k, rect: krc, st: kst });
                    k.setAttribute("data-ms-ad-card", "1");
                }
            }
            nudgeTopRightStackBelowHeader(cardEntries, vw, vh);
        } catch (_) { }
    }

    function checkAndFlagOverlayNode(node) {
        try {
            if (!node || node.nodeType !== 1) return;
            var tag = node.tagName;
            if (tag !== "DIV" && tag !== "A" && tag !== "IFRAME" && tag !== "SPAN" && tag !== "INS" && tag !== "SECTION") return;
            if (isKnownUiRootElement(node)) return;
            var st = global.getComputedStyle ? global.getComputedStyle(node) : null;
            if (!st) return;
            var vw = global.innerWidth || 360;
            var vh = global.innerHeight || 640;

            if (tag === "IFRAME" && syncSameOriginAdIframeClip(node, st, vw, vh)) {
                return;
            }

            if (st.position !== "fixed" && st.position !== "absolute") {
                if (node.getAttribute("data-ms-ad-overlay") === "1") node.removeAttribute("data-ms-ad-overlay");
                return;
            }

            var rect = node.getBoundingClientRect();
            // Compact floating push card directly mounted on body: keep clickable, only nudge clear of sticky navbar
            if (rect.width < vw * 0.55 && rect.height < vh * 0.55) {
                if (node.getAttribute("data-ms-ad-overlay") === "1") node.removeAttribute("data-ms-ad-overlay");
                nudgeTopRightStackBelowHeader([{ el: node, rect: rect, st: st }], vw, vh);
                return;
            }

            var isFullScreenTrap = rect.width >= vw * 0.55 && rect.height >= vh * 0.55;
            var isAnchorTrap = (tag === "A") && rect.width >= vw * 0.45 && rect.height >= vh * 0.4;
            if (isFullScreenTrap || isAnchorTrap) {
                // Make full-screen ad wrapper/backdrop click-through while preserving inner ad cards as clickable!
                node.setAttribute("data-ms-ad-overlay", "1");
                markInnerFloatingAdCards(node, vw, vh);
            }
        } catch (_) { }
    }

    function flagInvisibleFullOverlays(rootEl) {
        try {
            var docEl = global.document && global.document.documentElement;
            if (docEl && docEl.children) {
                for (var h = 0; h < docEl.children.length; h++) {
                    checkAndFlagOverlayNode(docEl.children[h]);
                }
            }
            var bodyEl = global.document && global.document.body;
            if (bodyEl && bodyEl.children) {
                for (var b = 0; b < bodyEl.children.length; b++) {
                    checkAndFlagOverlayNode(bodyEl.children[b]);
                }
            }
            if (rootEl && rootEl !== docEl && rootEl !== bodyEl) {
                checkAndFlagOverlayNode(rootEl);
                if (rootEl.querySelectorAll) {
                    var nested = rootEl.querySelectorAll("div, a, iframe, span, ins");
                    for (var n = 0; n < nested.length && n < 30; n++) {
                        checkAndFlagOverlayNode(nested[n]);
                    }
                }
            }
        } catch (_) { }
    }

    // Wrap EventTarget.prototype.addEventListener BEFORE external Monetag tags run
    var origAEL = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, fn, opts) {
        if (typeof fn === "function" && /^(?:click|mousedown|mouseup|pointerdown|pointerup|touchstart|touchend|touchmove|auxclick)$/i.test(type)) {
            var stack = "";
            try { stack = new Error().stack || ""; } catch (_) { }
            var isGlobalTarget = (this === global || this === global.document || this === global.document.documentElement || this === global.document.body);
            var isAdSource = AD_STACK_RE.test(stack) || !isOwnCallStack(stack);

            if (isAdSource) {
                var prop = isGlobalTarget ? "__msWrappedGlobalAdFn" : "__msWrappedElAdFn";
                var wrappedFn = fn[prop];
                if (!wrappedFn) {
                    wrappedFn = function (ev) {
                        if (!shouldAllowMonetagEvent(ev, isGlobalTarget)) {
                            return;
                        }
                        return fn.apply(this, arguments);
                    };
                    try { fn[prop] = wrappedFn; } catch (_) { }
                }
                return origAEL.call(this, type, wrappedFn, opts);
            }
        }
        return origAEL.apply(this, arguments);
    };

    function recordPointerContext(e) {
        var target = resolveEventTarget(e);
        if (!target) return;
        var now = Date.now();
        if (isFloatingAdWidgetTarget(target)) {
            if (isAdCloseButton(target)) {
                lastAdWidgetCloseAt = now;
                lastAdWidgetContinueAt = 0;
            } else {
                lastAdWidgetContinueAt = now;
                lastAdWidgetCloseAt = 0;
            }
        } else if (isGateableTarget(target)) {
            lastGateableAt = now;
        }
    }

    // Track gateable presses, floating widget Close/Continue & scroll detection cleanly using raw origAEL
    origAEL.call(global.document, "touchstart", function (e) {
        touchMoved = false;
        if (e && e.touches && e.touches[0]) {
            touchStartX = e.touches[0].clientX;
            touchStartY = e.touches[0].clientY;
        }
        recordPointerContext(e);
    }, { capture: true, passive: true });

    origAEL.call(global.document, "touchmove", function (e) {
        if (touchMoved || !e || !e.touches || !e.touches[0]) return;
        if (Math.abs(e.touches[0].clientX - touchStartX) > 10 || Math.abs(e.touches[0].clientY - touchStartY) > 10) {
            touchMoved = true;
        }
    }, { capture: true, passive: true });

    origAEL.call(global.document, "pointerdown", function (e) {
        recordPointerContext(e);
        flagInvisibleFullOverlays(global.document.body);
    }, true);

    origAEL.call(global.document, "mousedown", recordPointerContext, true);

    function isMessagingHref(rawHref) {
        if (!rawHref) return false;
        try {
            var u = new URL(String(rawHref).trim(), global.location.href);
            return /(?:^|\.)(?:wa\.me|whatsapp\.com|t\.me|telegram\.me)$/i.test(u.hostname);
        } catch (_) { }
        return false;
    }

    function canExternalRedirectFireNow(stack, rawHref) {
        if (global.__KV_BLOCKED) return false;
        if (!AD_STACK_RE.test(stack) && isOwnCallStack(stack)) return true;
        if (isMessagingHref(rawHref)) return true;
        var now = Date.now();
        // Explicit clicks on visible floating ad widget Continue / banner cards bypass site alternating gate
        if (lastAdWidgetContinueAt > 0 && (now - lastAdWidgetContinueAt) < 1000 && lastAdWidgetContinueAt > lastAdWidgetCloseAt) {
            return true;
        }
        // Close/dismiss clicks on floating ad widgets must only close, never spawn popup redirects
        if (lastAdWidgetCloseAt > 0 && (now - lastAdWidgetCloseAt) < 900) return false;
        if (now < suppressAdUntil) return false;
        if (!isNextClickAd()) return false;
        if (getOddAdTurn() !== "monetag") return false;
        if (monetagFiredThisGesture) return false;
        if ((now - lastGateableAt) > 1200) return false;
        markAdFiredNow("monetag");
        return true;
    }

    function bindIframeDocPointerListeners(iframeEl) {
        try {
            if (!iframeEl || iframeEl.tagName !== "IFRAME") return;
            var doc = iframeEl.contentDocument;
            if (!doc || doc.__msPointerBound) return;
            doc.__msPointerBound = true;
            var onIframeTap = function (e) {
                var target = (e && e.target) ? e.target : iframeEl;
                var now = Date.now();
                if (target !== doc && target !== doc.documentElement && target !== doc.body && isAdCloseButton(target)) {
                    lastAdWidgetCloseAt = now;
                    lastAdWidgetContinueAt = 0;
                } else {
                    lastAdWidgetContinueAt = now;
                    lastAdWidgetCloseAt = 0;
                }
            };
            origAEL.call(doc, "pointerdown", onIframeTap, true);
            origAEL.call(doc, "mousedown", onIframeTap, true);
            origAEL.call(doc, "touchstart", onIframeTap, { capture: true, passive: true });
            origAEL.call(doc, "click", onIframeTap, true);
            if (typeof global.MutationObserver === "function" && doc.documentElement) {
                var reclipPending = false;
                var scheduleIframeReclip = function () {
                    if (reclipPending) return;
                    reclipPending = true;
                    setTimeout(function () {
                        reclipPending = false;
                        checkAndFlagOverlayNode(iframeEl);
                    }, 40);
                };
                var iframeMo = new global.MutationObserver(scheduleIframeReclip);
                iframeMo.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "class", "hidden"] });
            }
        } catch (_) { }
    }

    function guardIframeWindowOpen(node) {
        try {
            if (!node || node.nodeType !== 1 || node.tagName !== "IFRAME") return;
            if (node.id && /^(?:ms_|mv_|cat_|dl_)/.test(node.id)) return;
            bindIframeDocPointerListeners(node);
            checkAndFlagOverlayNode(node);
            if (!node.__msLoadBound) {
                node.__msLoadBound = true;
                origAEL.call(node, "load", function () {
                    bindIframeDocPointerListeners(node);
                    checkAndFlagOverlayNode(node);
                    setTimeout(function () { checkAndFlagOverlayNode(node); }, 180);
                    setTimeout(function () { checkAndFlagOverlayNode(node); }, 700);
                }, false);
            }
            var cw = node.contentWindow;
            if (!cw || typeof cw.open !== "function" || cw.__msOpenGuarded) return;
            var cwOrigOpen = cw.open;
            cw.__msOpenGuarded = true;
            cw.open = function (url) {
                var stack = "";
                try { stack = new Error().stack || ""; } catch (_) { }
                if (!canExternalRedirectFireNow(stack, url)) {
                    return null;
                }
                return cwOrigOpen.apply(this, arguments);
            };
        } catch (_) { }
    }

    if (global.Node && global.Node.prototype) {
        var origAppendChild = global.Node.prototype.appendChild;
        if (typeof origAppendChild === "function") {
            global.Node.prototype.appendChild = function (child) {
                var res = origAppendChild.apply(this, arguments);
                guardIframeWindowOpen(child);
                return res;
            };
        }
        var origInsertBefore = global.Node.prototype.insertBefore;
        if (typeof origInsertBefore === "function") {
            global.Node.prototype.insertBefore = function (newNode) {
                var res = origInsertBefore.apply(this, arguments);
                guardIframeWindowOpen(newNode);
                return res;
            };
        }
    }

    // Guard window.open so external ad tags cannot fire multiple popups or fire on button site-turns
    var internalOpenDepth = 0;
    var nativeOpen = typeof global.open === "function" ? global.open : null;
    if (nativeOpen) {
        global.open = function (url) {
            if (internalOpenDepth > 0) {
                return nativeOpen.apply(global, arguments);
            }
            var stack = "";
            try { stack = new Error().stack || ""; } catch (_) { }
            if (!canExternalRedirectFireNow(stack, url)) {
                return null;
            }
            return nativeOpen.apply(global, arguments);
        };
    }

    // Guard synthetic HTMLAnchorElement.prototype.click used by anti-adblock popunders
    if (global.HTMLAnchorElement && global.HTMLAnchorElement.prototype && typeof global.HTMLAnchorElement.prototype.click === "function") {
        var nativeAnchorClick = global.HTMLAnchorElement.prototype.click;
        global.HTMLAnchorElement.prototype.click = function () {
            if (internalOpenDepth > 0 || (this.hasAttribute && this.hasAttribute("download"))) {
                return nativeAnchorClick.apply(this, arguments);
            }
            var href = this.getAttribute ? (this.getAttribute("href") || this.href || "") : (this.href || "");
            var stack = "";
            try { stack = new Error().stack || ""; } catch (_) { }
            if (!canExternalRedirectFireNow(stack, href)) {
                return;
            }
            return nativeAnchorClick.apply(this, arguments);
        };
    }

    function openSmartlinkTrusted(url) {
        monetagFiredThisGesture = false;
        markAdFiredNow("smartlink");
        monetagFiredThisGesture = false;
        internalOpenDepth++;
        try {
            return global.open(url, "_blank", "noopener,noreferrer");
        } finally {
            internalOpenDepth--;
        }
    }

    syncTurnBodyClass();
    if (typeof global.MutationObserver === "function" && global.document && global.document.documentElement) {
        var earlyMo = new global.MutationObserver(function (mutations) {
            for (var m = 0; m < mutations.length; m++) {
                var added = mutations[m].addedNodes;
                if (added) {
                    for (var a = 0; a < added.length; a++) {
                        if (added[a] && added[a].nodeType === 1) {
                            guardIframeWindowOpen(added[a]);
                            flagInvisibleFullOverlays(added[a]);
                        }
                    }
                }
                if (mutations[m].type === "attributes" && mutations[m].target && mutations[m].target.tagName === "IFRAME") {
                    guardIframeWindowOpen(mutations[m].target);
                }
            }
        });
        earlyMo.observe(global.document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["srcdoc", "style", "class"] });
    }
    origAEL.call(global.document, "DOMContentLoaded", function () {
        syncTurnBodyClass();
        flagInvisibleFullOverlays(global.document.body);
    });
    origAEL.call(global, "pageshow", syncTurnBodyClass);
    origAEL.call(global, "focus", syncTurnBodyClass);
    origAEL.call(global, "resize", function () {
        flagInvisibleFullOverlays(global.document && global.document.body);
    }, { passive: true });

    global.__MS_AD_GATE = {
        isNextClickAd: isNextClickAd,
        setNextClickAd: setNextClickAd,
        getOddAdTurn: getOddAdTurn,
        flipOddAdTurn: flipOddAdTurn,
        syncTurnBodyClass: syncTurnBodyClass,
        markAdFiredNow: markAdFiredNow,
        consumeMonetagFired: consumeMonetagFired,
        didAdFireRecently: didAdFireRecently,
        suppressAdsFor: suppressAdsFor,
        isExcludedTarget: isExcludedTarget,
        isGateableTarget: isGateableTarget,
        openSmartlinkTrusted: openSmartlinkTrusted,
        getStats: getStats
    };
})(window);
