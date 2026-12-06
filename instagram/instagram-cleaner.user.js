// ==UserScript==
// @name         Instagram Cleaner (iPhone Safari)
// @namespace    ad-blocker
// @version      1.3.0
// @description  Instagram in Safari with only accounts you follow: no Reels feed, no suggested posts, no ads, no Explore grid. Reels still work from search, people you follow, and DMs.
// @match        *://www.instagram.com/*
// @match        *://instagram.com/*
// @run-at       document-start
// @inject-into  auto
// @grant        none
// ==/UserScript==

(function () {
  'use strict';
  if (window.__igCleanerInstalled) return;
  window.__igCleanerInstalled = true;

  // ===== SETTINGS =====
  // true = no Reels tab / Reels feed. Reels still open when you search for them, when they're
  //        from people you follow, or when someone sends you one.
  const HIDE_REELS_FEED = true;
  // true = your home feed only shows posts and reels from accounts you follow (and your own).
  const ONLY_FOLLOWING_IN_FEED = true;
  // true = remove the grid of recommended posts on the Explore/search page (search still works).
  const HIDE_EXPLORE_GRID = true;
  // true = remove ads ("Sponsored") everywhere.
  const HIDE_ADS = true;
  // true = remove "Suggested for you" accounts, suggested posts and suggested reels.
  const HIDE_SUGGESTIONS = true;
  // true = remove the "Open in the Instagram app" banner and "Open app" / "Use the app" prompts.
  const HIDE_OPEN_APP = true;
  // true = briefly show "Instagram Cleaner is on" when a page loads, so you know it's running.
  const SHOW_STATUS = true;
  // ====================

  // Your own account ID (Instagram keeps it in a readable cookie), so your own posts are never hidden.
  function viewerId() {
    const m = document.cookie.match(/(?:^|;\s*)ds_user_id=(\d+)/);
    return m ? m[1] : null;
  }

  const path = () => location.pathname;
  const onHomeFeed = () => path() === '/' || path() === '';

  // ---------------------------------------------------------------------------
  // Layer 1: clean Instagram's data before it's shown.
  // ---------------------------------------------------------------------------

  // Feed entries that are suggestions rather than posts.
  const SUGGESTION_KEY = /netego|^suggested_|^suggestions?$|^explore_story$|^stories_netego$|^clips_netego$|^bloks_netego$/;

  function findMedia(item) {
    if (!item || typeof item !== 'object') return null;
    const n = item.node && typeof item.node === 'object' ? item.node : null;
    const cand = [item.media, item.media_or_ad, n && n.media, n && n.media_or_ad, n, item];
    for (const c of cand) {
      if (c && typeof c === 'object' && c.user && typeof c.user === 'object' && (c.code || c.shortcode || c.media_type != null)) return c;
    }
    return null;
  }

  function isAd(item, media) {
    const n = item.node && typeof item.node === 'object' ? item.node : {};
    if (item.ad_id || n.ad_id || (item.ad && typeof item.ad === 'object') || (n.ad && typeof n.ad === 'object')) return true;
    if (media && (media.ad_id || media.ad_action || media.injected || media.is_ad || media.ad_metadata || media.is_sponsored)) return true;
    const tn = String(item.__typename || n.__typename || '');
    return /Ad(Item|Media)?$|Sponsored/.test(tn);
  }

  function isSuggestion(item) {
    const n = item.node && typeof item.node === 'object' ? item.node : {};
    for (const k of Object.keys(item).concat(Object.keys(n))) {
      if (SUGGESTION_KEY.test(k) && (item[k] || n[k])) return true;
    }
    return false;
  }

  function isNotFollowed(media) {
    if (!media || !media.user) return false;
    const fs = media.user.friendship_status;
    if (!fs || fs.following !== false) return false; // unknown = keep
    const me = viewerId();
    const uid = String(media.user.pk || media.user.id || '');
    return !(me && uid === me);
  }

  function isReel(media) {
    return !!media && media.product_type === 'clips';
  }

  let removed = 0;

  function shouldDrop(item, home) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const media = findMedia(item);
    if (HIDE_ADS && isAd(item, media)) return true;
    if (HIDE_SUGGESTIONS && isSuggestion(item)) return true;
    if (home && ONLY_FOLLOWING_IN_FEED && isNotFollowed(media)) return true;
    if (home && HIDE_REELS_FEED && isReel(media) && isNotFollowed(media)) return true;
    return false;
  }

  function prune(obj, home, depth) {
    if (!obj || typeof obj !== 'object' || depth > 40) return obj;
    if (Array.isArray(obj)) {
      for (let i = obj.length - 1; i >= 0; i--) {
        if (shouldDrop(obj[i], home)) {
          obj.splice(i, 1);
          removed++;
        } else prune(obj[i], home, depth + 1);
      }
      return obj;
    }
    // Only whole entries are removed from lists. Fields inside objects are never deleted:
    // Instagram's app expects them, and a missing one makes it throw away and rebuild the feed.
    for (const k in obj) {
      const v = obj[k];
      if (v && typeof v === 'object') prune(v, home, depth + 1);
    }
    return obj;
  }

  function safePrune(obj) {
    try {
      return prune(obj, onHomeFeed(), 0);
    } catch (e) {
      return obj;
    }
  }

  // Instagram sometimes prefixes JSON with "for (;;);" and sometimes streams several JSON
  // documents separated by newlines. Handle both.
  function cleanText(text) {
    let prefix = '';
    let body = text;
    const m = body.match(/^\s*for\s*\(;;\);/);
    if (m) {
      prefix = m[0];
      body = body.slice(m[0].length);
    }
    try {
      return prefix + JSON.stringify(safePrune(origParse(body)));
    } catch (e) {}
    const lines = body.split('\n');
    let changed = false;
    const out = lines.map((line) => {
      if (!line.trim()) return line;
      try {
        changed = true;
        return JSON.stringify(safePrune(origParse(line)));
      } catch (e) {
        return line;
      }
    });
    return changed ? prefix + out.join('\n') : text;
  }

  // Only responses that carry feed lists are worth cleaning.
  const FEED_HINT = /feed|timeline|edges|items|explore|clips|netego|suggested/;
  const HINT = /friendship_status|netego|suggested|ad_id|ad_action|explore_story|product_type|"injected"/;
  const API_RE = /\/(api\/graphql|graphql\/query|api\/v1\/)/;

  // JSON.parse: catches data embedded in the page and parsed by Instagram's code.
  const origParse = JSON.parse;
  JSON.parse = function (text, reviver) {
    const result = origParse.call(this, text, reviver);
    if (typeof text === 'string' && text.length > 200 && FEED_HINT.test(text) && HINT.test(text)) safePrune(result);
    return result;
  };

  // fetch
  const origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function (input) {
      const url = typeof input === 'string' ? input : input && input.url;
      const p = origFetch.apply(this, arguments);
      if (!url || !API_RE.test(url)) return p;
      return p.then(async (res) => {
        try {
          const text = await res.clone().text();
          if (!HINT.test(text)) return res;
          const out = new Response(cleanText(text), { status: res.status, statusText: res.statusText, headers: res.headers });
          try {
            Object.defineProperty(out, 'url', { value: res.url });
          } catch (e) {}
          return out;
        } catch (e) {
          return res;
        }
      });
    };
  }

  // XMLHttpRequest
  const cleanedObjects = new WeakSet();
  const XHR = window.XMLHttpRequest;
  if (XHR) {
    const origOpen = XHR.prototype.open;
    XHR.prototype.open = function (method, url) {
      this.__igc = typeof url === 'string' && API_RE.test(url);
      this.__igcCache = undefined;
      return origOpen.apply(this, arguments);
    };
    for (const prop of ['responseText', 'response']) {
      const desc = Object.getOwnPropertyDescriptor(XHR.prototype, prop);
      if (!desc || !desc.get) continue;
      Object.defineProperty(XHR.prototype, prop, {
        configurable: true,
        get() {
          const v = desc.get.call(this);
          if (!this.__igc || this.readyState !== 4) return v;
          try {
            if (typeof v === 'string') {
              if (this.__igcCache === undefined) this.__igcCache = HINT.test(v) ? cleanText(v) : v;
              return this.__igcCache;
            }
            if (v && typeof v === 'object' && !(v instanceof ArrayBuffer) && !(v instanceof Blob)) {
              if (!cleanedObjects.has(v)) {
                cleanedObjects.add(v);
                safePrune(v);
              }
              return v;
            }
          } catch (e) {}
          return v;
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Layer 2: page rules — Reels feed redirects, Explore grid, page markers.
  // ---------------------------------------------------------------------------

  function routeCheck() {
    const p = path();
    if (HIDE_REELS_FEED) {
      // The Reels tab (endless recommended reels) -> home feed.
      if (/^\/reels\/?$/.test(p)) return location.replace('/');
      // A reel opened in the swipeable Reels viewer -> open just that one reel.
      const m = p.match(/^\/reels\/([\w-]+)\/?$/);
      if (m && m[1] !== 'audio') return location.replace('/reel/' + m[1] + '/');
    }
    const root = document.documentElement;
    if (root) {
      root.classList.toggle('igc-home', onHomeFeed());
      root.classList.toggle('igc-explore', /^\/explore\/?$/.test(p));
    }
  }

  // Catch Instagram's in-app navigation immediately.
  for (const fn of ['pushState', 'replaceState']) {
    const orig = history[fn];
    history[fn] = function () {
      const r = orig.apply(this, arguments);
      try {
        routeCheck();
      } catch (e) {}
      return r;
    };
  }
  window.addEventListener('popstate', routeCheck);

  // ---------------------------------------------------------------------------
  // Layer 3: hide anything left on screen (works even if Instagram changes its data).
  // ---------------------------------------------------------------------------

  const CSS = [
    HIDE_REELS_FEED ? `a[href="/reels/"], a[href^="/reels/?"] { display: none !important; }` : '',
    HIDE_EXPLORE_GRID
      ? `html.igc-explore main a[href*="/p/"], html.igc-explore main a[href*="/reel/"],
         html.igc-explore main a[href*="/reels/"] { display: none !important; }`
      : '',
    HIDE_OPEN_APP
      ? `a[href*="apps.apple.com"], a[href*="itunes.apple.com"], a[href^="instagram://"] { display: none !important; }`
      : '',
    `[data-igc-hidden] { display: none !important; }`,
  ].join('\n');

  function injectCSS() {
    if (document.getElementById('igc-style')) return;
    const style = document.createElement('style');
    style.id = 'igc-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  // ---------------------------------------------------------------------------
  // On-screen layer. Built to stay out of the way while you scroll:
  //  - only NEW content is checked (each post once, as Instagram adds it), never the whole page;
  //  - text is read with textContent, which is cheap. innerText, which forces Safari to
  //    recalculate the layout, is only used for the rare label that looks split up;
  //  - work runs in small time slices so scrolling never waits on it.
  // ---------------------------------------------------------------------------

  const squash = (t) => (t || '').replace(/\s+/g, ' ').trim();
  const raw = (el) => squash(el.textContent);

  const AD_TEXT = /^(sponsored|ad|ads|paid partnership with meta)$/i;
  const SUGGESTION_TEXT =
    /^(suggested for you|suggested posts|suggested post|suggested reels|suggested reel|suggestions for you|suggested accounts|suggested threads|you might like|discover more|recommended for you|based on your activity|more posts for you|popular on instagram|trending reels|reels for you)$/i;
  // Buttons that push you to the Instagram app.
  const OPEN_APP_TEXT =
    /^(open( it)?( in)?( the)?( instagram)?( app)?( now)?|use( the)?( instagram)? app( now)?|get( the)?( instagram)? app( now)?|download( the)?( instagram)?( app)?( now)?|install( the)?( instagram)?( app)?( now)?|switch to( the)? app|continue in( the)? app|view in( the)? app|see (it|this|more) in( the)? app|open instagram( app)?|get instagram|get the full experience)$/i;
  // Text on the banner/popup itself.
  const APP_PROMO_TEXT = /(get the (full )?(instagram )?(app|experience)|instagram is better on the app|see more (posts )?(in|on) the app|continue (in|on) the app|use the app|download (the )?instagram|open (in )?(the )?(instagram )?app)/i;
  const DISMISS_TEXT = /^(not now|close|cancel|no thanks|dismiss|maybe later|continue on web|stay on web|use (the )?(mobile )?web(site)?)$/i;
  const APP_LINK_SEL =
    'a[href*="apps.apple.com"], a[href*="itunes.apple.com"], a[href^="instagram://"], a[href^="itms-apps:"], a[href*="app.link"], a[href$="/download/"]';

  // A label split up with hidden decoy letters ("Spo<hidden>q</hidden>nsored") only reads
  // correctly with innerText. Only call it for short text that could be such a label.
  const MAYBE_SPLIT = /^s\W*p.*d$|^s\W*u\W*g.*u$|^s\W*u\W*g.*s$/i;
  function labelOf(el) {
    const t = raw(el);
    if (t.length > 40) return '';
    if (!AD_TEXT.test(t) && !SUGGESTION_TEXT.test(t) && t.length >= 8 && MAYBE_SPLIT.test(t.replace(/\s/g, ''))) {
      return squash(el.innerText);
    }
    return t;
  }

  function hide(el, reason) {
    if (el && el !== document.body && el !== document.documentElement && !el.hasAttribute('data-igc-hidden')) {
      el.setAttribute('data-igc-hidden', '');
      if (reason) el.setAttribute('data-igc-reason', reason);
      removed++;
    }
  }

  const POST_SEL = 'article, div[role="article"]';

  // The block (post, carousel, section) that `el` belongs to inside the feed list.
  function feedBlockOf(el) {
    const post = el.closest(POST_SEL);
    if (post) return post;
    const anyPost = document.querySelector(POST_SEL);
    if (anyPost) {
      const chain = new Set();
      for (let a = anyPost; a; a = a.parentElement) chain.add(a);
      let cur = el;
      while (cur.parentElement && !chain.has(cur.parentElement)) cur = cur.parentElement;
      if (cur.parentElement && cur !== document.body) return cur;
    }
    // No posts to compare with: climb to a reasonably sized block, never the whole page.
    let cur = el;
    while (cur.parentElement && cur.parentElement !== document.body && cur.parentElement.tagName !== 'MAIN') {
      const parent = cur.parentElement;
      if (parent.childElementCount >= 3 && cur.getBoundingClientRect().height > 80) break;
      cur = parent;
    }
    return cur;
  }

  // Elements holding short pieces of text inside `root` (labels, buttons). Walks text nodes,
  // which is far cheaper than looking at every element.
  const SKIP_POSTS = {
    acceptNode: (n) =>
      n.nodeType === 1
        ? n.matches(POST_SEL) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
        : NodeFilter.FILTER_ACCEPT,
  };

  function shortTextParents(root, fn, skipPosts) {
    const walker = skipPosts
      ? document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, SKIP_POSTS)
      : document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const seen = new Set();
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const v = n.nodeValue;
      if (!v || v.length > 60 || !v.trim()) continue;
      // The label may be spread over sibling spans: also offer the parent and grandparent.
      for (let el = n.parentElement, i = 0; el && i < 3; el = el.parentElement, i++) {
        if (seen.has(el)) break;
        seen.add(el);
        if ((el.textContent || '').length > 60) break;
        if (fn(el) === false) return;
      }
    }
  }

  let postsHaveDates = false;

  function checkPost(art) {
    let reason = null;
    shortTextParents(art, (el) => {
      const t = labelOf(el);
      if (!t) return;
      if (HIDE_ADS && AD_TEXT.test(t)) reason = 'ad';
      else if (HIDE_SUGGESTIONS && SUGGESTION_TEXT.test(t)) reason = 'suggested';
      // Instagram only shows a "Follow" button on posts from accounts you don't follow.
      else if (ONLY_FOLLOWING_IN_FEED && /^follow$/i.test(t) && (el.tagName === 'BUTTON' || el.closest('button, [role="button"]')))
        reason = 'not-following';
      if (reason) return false;
    });
    if (!reason && HIDE_ADS) {
      const aria = art.querySelector('[aria-label="Sponsored" i], [aria-label="Ad" i]');
      if (aria) reason = 'ad';
    }
    // Ads have no post date. Only used when other posts on the page show dates, so this
    // can never empty your feed.
    if (!reason && HIDE_ADS && postsHaveDates && !art.querySelector('time') && art.querySelector('img[src], video'))
      reason = 'ad (no date)';
    return reason;
  }

  function dismissOrHideAppPrompt(el) {
    if (el.closest('[data-igc-hidden]')) return;
    const dialog = el.closest('[role="dialog"], [role="alertdialog"], dialog');
    if (dialog) {
      const dismiss = Array.from(dialog.querySelectorAll('button, [role="button"], a')).find(
        (b) => b !== el && (DISMISS_TEXT.test(raw(b)) || /^(close|dismiss)$/i.test(b.getAttribute('aria-label') || '') || !!b.querySelector('svg[aria-label="Close"]'))
      );
      if (dismiss) return dismiss.click();
      // Never hide a login form: just remove the app link inside it.
      return hide(dialog.querySelector('input[type="password"]') ? el : dialog);
    }
    hide(bannerOf(el));
  }

  // Look at one newly added piece of the page.
  function processRoot(root, home, inDMs) {
    if (!root.isConnected || root.closest('[data-igc-hidden]')) return;

    // Posts: the new post itself, posts inside it, or the post it was added into.
    if (home) {
      const posts = root.matches(POST_SEL) ? [root] : Array.from(root.querySelectorAll(POST_SEL));
      const outer = root.parentElement && root.parentElement.closest(POST_SEL);
      if (outer) posts.push(outer);
      for (const art of posts) {
        if (art.hasAttribute('data-igc-hidden')) continue;
        const reason = checkPost(art);
        if (reason) hide(art, reason);
      }
    }
    if (inDMs) return;

    // Suggestion blocks and "open in app" prompts. On Home, posts were fully checked above.
    if (home && root.parentElement && root.parentElement.closest(POST_SEL)) return;
    shortTextParents(root, (el) => {
      if (el.closest('[data-igc-hidden]')) return;
      const t = labelOf(el);
      if (!t) return;
      if (HIDE_SUGGESTIONS && SUGGESTION_TEXT.test(t)) {
        for (const c of el.children) if (raw(c) === t) return; // act on the innermost element
        hide(feedBlockOf(el), 'suggested');
      } else if (HIDE_OPEN_APP && OPEN_APP_TEXT.test(t)) {
        const btn = el.closest('button, a, [role="button"], [role="link"]');
        if (btn) dismissOrHideAppPrompt(btn);
      }
    }, home);
    if (HIDE_OPEN_APP) {
      if (root.matches && root.matches(APP_LINK_SEL)) dismissOrHideAppPrompt(root);
      root.querySelectorAll(APP_LINK_SEL).forEach(dismissOrHideAppPrompt);
    }
  }

  // ---- Queue of newly added content, processed in small slices ----
  const pending = new Set();
  let flushTimer = 0;

  function enqueue(node) {
    if (!node) return;
    const el = node.nodeType === 1 ? node : node.parentElement;
    if (!el || el.id === 'igc-status' || el.id === 'igc-style') return;
    pending.add(el);
    if (!flushTimer) flushTimer = setTimeout(flush, 120);
  }

  function flush() {
    flushTimer = 0;
    routeCheck();
    if (!document.body) return;
    const home = onHomeFeed();
    const inDMs = path().startsWith('/direct');
    if (home) postsHaveDates = !!document.querySelector('article time, div[role="article"] time');
    if (HIDE_OPEN_APP) document.querySelectorAll('meta[name="apple-itunes-app"]').forEach((m) => m.remove());

    // Skip pieces that sit inside another queued piece: the outer one covers them.
    const roots = Array.from(pending);
    const rootSet = new Set(roots);
    pending.clear();
    const t0 = performance.now();
    for (let i = 0; i < roots.length; i++) {
      const r = roots[i];
      let covered = false;
      for (let p = r.parentElement; p; p = p.parentElement) if (rootSet.has(p)) { covered = true; break; }
      if (!covered) {
        try {
          processRoot(r, home, inDMs);
        } catch (e) {}
      }
      // Never hold up scrolling for long: continue in the next slice.
      if (performance.now() - t0 > 8 && i < roots.length - 1) {
        for (let j = i + 1; j < roots.length; j++) pending.add(roots[j]);
        flushTimer = setTimeout(flush, 30);
        return;
      }
    }
  }

  // Kept for compatibility: a full check of the page (used at start and on page changes).
  function sweep() {
    enqueue(document.body);
  }

  // ---- "Open in app" banner shape ----

  // Instagram's own navigation (Home, Search, Messages, Notifications...). Never hide it.
  const NAV_SEL =
    'a[href="/"], a[href^="/direct"], a[href^="/explore"], a[href*="/accounts/activity"], a[href="/reels/"], ' +
    'svg[aria-label="Home"], svg[aria-label="Messenger"], svg[aria-label="Direct"], svg[aria-label="Notifications"], ' +
    'svg[aria-label="New post"], svg[aria-label="Search"], svg[aria-label="Activity Feed"]';

  // The whole banner around an "Open app" button: the fixed/sticky bar, or the slim
  // full-width strip, that holds it. Never Instagram's own nav bar.
  function bannerOf(btn) {
    const vw = window.innerWidth || 400;
    let best = btn;
    for (let cur = btn.parentElement, i = 0; cur && cur !== document.body && i < 8; cur = cur.parentElement, i++) {
      if (cur.tagName === 'MAIN' || cur.tagName === 'ARTICLE') break;
      if (cur.querySelector(NAV_SEL)) break;
      const r = cur.getBoundingClientRect();
      if (r.height > 200) break;
      best = cur;
      const pos = getComputedStyle(cur).position;
      if (pos === 'fixed' || pos === 'sticky') return cur;
      if (r.width >= vw * 0.9 && r.height >= 30 && APP_PROMO_TEXT.test(raw(cur))) return cur;
    }
    return best;
  }

  function showStatus() {
    if (!SHOW_STATUS || !document.body || document.getElementById('igc-status')) return;
    const el = document.createElement('div');
    el.id = 'igc-status';
    el.textContent = 'Instagram Cleaner is on';
    el.style.cssText =
      'position:fixed;left:50%;top:12px;transform:translateX(-50%);z-index:2147483647;' +
      'background:rgba(20,20,20,.9);color:#fff;font:600 13px/1.2 -apple-system,system-ui,sans-serif;' +
      'padding:8px 14px;border-radius:16px;pointer-events:none;transition:opacity .4s;';
    document.body.appendChild(el);
    setTimeout(() => (el.style.opacity = '0'), 2500);
    setTimeout(() => el.remove(), 3000);
  }

  // Remove Safari's "Open in the Instagram app" banner tag as soon as it appears.
  if (HIDE_OPEN_APP && document.documentElement) {
    const mo = new MutationObserver((muts) => {
      for (const m of muts)
        for (const n of m.addedNodes)
          if (n.nodeName === 'META' && n.getAttribute('name') === 'apple-itunes-app') n.remove();
    });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener('DOMContentLoaded', () => setTimeout(() => mo.disconnect(), 5000), { once: true });
  }

  function start() {
    injectCSS();
    showStatus();
    sweep();
    // Only look at what Instagram adds, as it adds it.
    new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === 'characterData') enqueue(m.target);
        else for (const n of m.addedNodes) enqueue(n);
      }
    }).observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true });
    // Page changes inside the app (Home -> profile -> Home): check the page once more.
    let lastPath = path();
    setInterval(() => {
      injectCSS();
      routeCheck();
      if (path() !== lastPath) {
        lastPath = path();
        sweep();
      }
    }, 1000);
  }

  routeCheck();
  if (document.documentElement) injectCSS();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.__igCleaner = {
    prune: safePrune,
    stats: () => ({ removed, hiddenOnScreen: document.querySelectorAll('[data-igc-hidden]').length }),
  };
})();
