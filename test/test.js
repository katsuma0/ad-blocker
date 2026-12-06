// Offline test: serves a fake m.youtube.com page that behaves like YouTube's ad
// system and checks the userscript removes / skips every ad.
// Run: node test/test.js
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const SCRIPT = fs.readFileSync(path.join(__dirname, '../youtube/youtube-adblock.user.js'), 'utf8');

// Tiny silent WebM-free "video": we fake duration via a data-driven stub instead of real media.
const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width">
<meta name="apple-itunes-app" content="app-id=544007664, app-argument=vnd.youtube://m.youtube.com/watch?v=abc">
<script>window.__pageSawVisibility = 0; document.addEventListener('visibilitychange', () => window.__pageSawVisibility++);</script>
<script>document.addEventListener('DOMContentLoaded', () => { window.__bannerTagSeenByPage = !!document.querySelector('meta[name="apple-itunes-app"]'); });</script>
<script>
  // Inline initial data, exactly like YouTube does it
  var ytInitialPlayerResponse = {
    videoDetails: { videoId: 'abc', title: 'Real video' },
    streamingData: { formats: [1] },
    adPlacements: [{ adPlacementRenderer: {} }],
    playerAds: [{ playerLegacyDesktopWatchAdsRenderer: {} }],
    adSlots: [{ adSlotRenderer: {} }]
  };
  var ytInitialData = { contents: { items: [
    { richItemRenderer: { content: { videoRenderer: { videoId: 'v1' } } } },
    { richItemRenderer: { content: { adSlotRenderer: { ad: 1 } } } },
    { promotedSparklesWebRenderer: { ad: 1 } },
    { richSectionRenderer: { content: { statementBannerRenderer: { ad: 1 } } } },
    { richItemRenderer: { content: { videoRenderer: { videoId: 'v2' } } } },
    { richSectionRenderer: { content: { richShelfRenderer: { isShorts: true, contents: [{ richItemRenderer: { content: { shortsLockupViewModel: { id: 's1' } } } }] } } } },
    { richItemRenderer: { content: { shortsLockupViewModel: { id: 's2' } } } },
    { reelShelfRenderer: { items: [{ reelItemRenderer: { videoId: 's3' } }] } }
  ]},
  pivotBar: { items: [
    { pivotBarItemRenderer: { pivotIdentifier: 'FEwhat_to_watch', navigationEndpoint: { browseEndpoint: { browseId: 'FEwhat_to_watch' } } } },
    { pivotBarItemRenderer: { pivotIdentifier: 'FEshorts', navigationEndpoint: { browseEndpoint: { browseId: 'FEshorts' } } } },
    { pivotBarItemRenderer: { pivotIdentifier: 'FEsubscriptions', navigationEndpoint: { browseEndpoint: { browseId: 'FEsubscriptions' } } } }
  ]}};
</script></head><body>
<header class="mobile-topbar-header">
  <ytm-button-renderer id="openAppBtn"><button>Open App</button></ytm-button-renderer>
  <ytm-button-renderer id="openAppLink"><a href="vnd.youtube://watch?v=abc">YouTube</a></ytm-button-renderer>
  <ytm-button-renderer id="searchBtn"><button aria-label="Search YouTube">Search</button></ytm-button-renderer>
</header>
<ytm-mealbar-promo-renderer id="getAppPromo">Get the YouTube app</ytm-mealbar-promo-renderer>
<div id="movie_player" class="html5-video-player"><video disablepictureinpicture></video></div>
<script>
  // Stand-in for YouTube's player API
  window.__quality = []; window.__playerRate = null;
  const mp = document.getElementById('movie_player');
  mp.getAvailableQualityLevels = () => ['hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'auto'];
  mp.getPlaybackQuality = () => window.__quality[window.__quality.length - 1] || 'medium';
  mp.setPlaybackQualityRange = (a) => window.__quality.push(a);
  mp.setPlaybackRate = (r) => (window.__playerRate = r);
  document.querySelector('video').requestPictureInPicture = () => { window.__pipRequested = true; return Promise.resolve(); };
</script>
<ytm-promoted-sparkles-web-renderer id="promo">AD</ytm-promoted-sparkles-web-renderer>
<ytm-companion-ad-renderer id="companion">AD</ytm-companion-ad-renderer>
<div id="real">real content</div>
<ytm-reel-shelf-renderer id="shortsShelf">SHORTS</ytm-reel-shelf-renderer>
<ytm-pivot-bar-item-renderer id="shortsTab"><div class="pivot-shorts">Shorts</div></ytm-pivot-bar-item-renderer>
<ytm-pivot-bar-item-renderer id="homeTab"><div class="pivot-w2w">Home</div></ytm-pivot-bar-item-renderer>
<ytm-video-with-context-renderer id="shortResult"><a href="/shorts/xyz12345678">a short</a></ytm-video-with-context-renderer>
<ytm-video-with-context-renderer id="videoResult"><a href="/watch?v=xyz12345678">a video</a></ytm-video-with-context-renderer>
</body></html>`;

const PLAYER_API = {
  videoDetails: { videoId: 'next' },
  adPlacements: [{ x: 1 }],
  playerAds: [{ x: 1 }],
};
const SEARCH_API = {
  contents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [
    { videoRenderer: { videoId: 'normal1', navigationEndpoint: { watchEndpoint: { videoId: 'normal1' } } } },
    { reelShelfRenderer: { items: [{ reelItemRenderer: { videoId: 'sh1' } }] } },
    { videoRenderer: { videoId: 'short1', navigationEndpoint: { reelWatchEndpoint: { videoId: 'short1' } } } },
    { videoRenderer: { videoId: 'normal2', navigationEndpoint: { watchEndpoint: { videoId: 'normal2' } } } },
  ] } }] } },
};
const NEXT_API = {
  contents: {
    results: [
      { compactVideoRenderer: { videoId: 'ok' } },
      { compactPromotedVideoRenderer: { ad: 1 } },
      { adSlotRenderer: { ad: 1 } },
    ],
  },
  overlay: { enforcementMessageViewModel: { text: 'Ad blockers violate YouTube Terms' } },
};

const VID = 'Xk9yZ3pQ2wE';
const SPONSOR_LIST = [
  { videoID: 'OtherVideo1', segments: [{ segment: [1, 2], category: 'sponsor', actionType: 'skip', UUID: 'x' }] },
  { videoID: VID, segments: [
    { segment: [10, 40], category: 'sponsor', actionType: 'skip', UUID: 'u1' },
    { segment: [100, 110], category: 'selfpromo', actionType: 'mute', UUID: 'u2' },
  ] },
];
let sponsorRequestPath = null;

const HOME_PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body>
<ytm-feed-filter-chip-bar-renderer id="chips"><button>All</button><button>Music</button><button>Gaming</button></ytm-feed-filter-chip-bar-renderer>
<ytm-rich-grid-renderer>
  <ytm-rich-item-renderer id="homeVideo"><a href="/watch?v=homeVideo01">a video</a></ytm-rich-item-renderer>
  <ytm-rich-section-renderer id="postShelf"><ytm-rich-shelf-renderer><h2>Latest YouTube posts</h2>
    <ytm-backstage-post-thread-renderer>post</ytm-backstage-post-thread-renderer></ytm-rich-shelf-renderer></ytm-rich-section-renderer>
  <ytm-rich-section-renderer id="postShelfNewTag"><div><h2><span>Latest YouTube posts</span></h2><div>new post layout</div></div></ytm-rich-section-renderer>
  <ytm-rich-item-renderer id="singlePost"><ytm-post-renderer>a post</ytm-post-renderer></ytm-rich-item-renderer>
  <ytm-rich-section-renderer id="otherShelf"><h2>Trending</h2><a href="/watch?v=homeVideo02">v</a></ytm-rich-section-renderer>
</ytm-rich-grid-renderer></body></html>`;

const HOME_BROWSE = {
  contents: { richGridRenderer: { contents: [
    { richItemRenderer: { content: { videoRenderer: { videoId: 'keep1' } } } },
    { richSectionRenderer: { content: { richShelfRenderer: { title: 'Latest YouTube posts', contents: [
      { richItemRenderer: { content: { backstagePostThreadRenderer: { post: {} } } } }] } } } },
    { richItemRenderer: { content: { postRenderer: { postId: 'p1' } } } },
    { richItemRenderer: { content: { videoRenderer: { videoId: 'keep2' } } } },
  ] } },
};

let failures = 0;
function check(name, cond) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}`);
  if (!cond) failures++;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'] });
  await ctx.route('https://m.youtube.com/**', (route) => {
    const u = route.request().url();
    if (u.includes('/youtubei/v1/player'))
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(PLAYER_API) });
    if (u.includes('/youtubei/v1/browse'))
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(HOME_BROWSE) });
    if (new URL(u).pathname === '/' || new URL(u).pathname === '/results')
      return route.fulfill({ contentType: 'text/html', body: HOME_PAGE });
    if (u.includes('/youtubei/v1/search'))
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(SEARCH_API) });
    if (u.includes('/youtubei/v1/next'))
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(NEXT_API) });
    return route.fulfill({ contentType: 'text/html', body: PAGE });
  });
  await ctx.route('https://sponsor.ajay.app/**', (route) => {
    sponsorRequestPath = new URL(route.request().url()).pathname;
    return route.fulfill({
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify(SPONSOR_LIST),
    });
  });
  // Same as Userscripts' @run-at document-start + @inject-into page
  await ctx.route('https://i.ytimg.com/**', (route) => route.fulfill({ contentType: 'image/gif', body: '' }));
  await ctx.addInitScript(SCRIPT);
  const page = await ctx.newPage();
  await page.goto('https://m.youtube.com/watch?v=' + VID);
  const loadedAt = Date.now();

  const init = await page.evaluate(() => ({
    pr: window.ytInitialPlayerResponse,
    feed: window.ytInitialData.contents.items,
  }));
  check('initial player response: adPlacements removed', !('adPlacements' in init.pr));
  check('initial player response: playerAds removed', !('playerAds' in init.pr));
  check('initial player response: adSlots removed', !('adSlots' in init.pr));
  check('initial player response: real video kept', init.pr.videoDetails.videoId === 'abc' && init.pr.streamingData);
  check('home feed: ads and Shorts removed, 2 videos kept', init.feed.length === 2 && JSON.stringify(init.feed).indexOf('adSlot') < 0);
  check('home feed: no Shorts left', !/shortsLockup|reelShelf|reelItem/.test(JSON.stringify(init.feed)));
  const tabs = await page.evaluate(() => window.ytInitialData.pivotBar.items.map((i) => i.pivotBarItemRenderer.pivotIdentifier));
  check('bottom bar: Shorts tab removed, Home & Subscriptions kept', tabs.join() === 'FEwhat_to_watch,FEsubscriptions');

  const player = await page.evaluate(async () => (await fetch('/youtubei/v1/player?key=x', { method: 'POST' })).json());
  check('fetch /player: ads stripped', !player.adPlacements && !player.playerAds && player.videoDetails.videoId === 'next');

  const next = await page.evaluate(async () => (await fetch('/youtubei/v1/next')).json());
  check('fetch /next: promoted results removed', next.contents.results.length === 1);
  check('fetch /next: anti-adblock popup removed', !JSON.stringify(next).includes('enforcementMessage'));

  const search = await page.evaluate(async () => (await fetch('/youtubei/v1/search')).json());
  const ids = search.contents.sectionListRenderer.contents[0].itemSectionRenderer.contents.map((c) => c.videoRenderer && c.videoRenderer.videoId);
  check('search: Shorts shelf and Short results removed, normal videos kept', ids.join() === 'normal1,normal2');

  const xhr = await page.evaluate(
    () =>
      new Promise((r) => {
        const x = new XMLHttpRequest();
        x.open('POST', '/youtubei/v1/player');
        x.onload = () => r(JSON.parse(x.responseText));
        x.send();
      })
  );
  check('XHR /player: ads stripped', !xhr.adPlacements && !xhr.playerAds);

  const parsed = await page.evaluate(() => JSON.parse('{"adPlacements":[1],"playerAds":[2],"videoDetails":{"id":"z"}}'));
  check('JSON.parse path: ads stripped', !parsed.adPlacements && parsed.videoDetails.id === 'z');

  const hidden = await page.evaluate(() => ({
    promo: getComputedStyle(document.getElementById('promo')).display,
    comp: getComputedStyle(document.getElementById('companion')).display,
    real: getComputedStyle(document.getElementById('real')).display,
  }));
  check('ad elements hidden by CSS', hidden.promo === 'none' && hidden.comp === 'none');
  const openApp = await page.evaluate(
    () =>
      new Promise((resolve) =>
        setTimeout(() => {
          const d = (id) => getComputedStyle(document.getElementById(id)).display;
          resolve({
            seenByPage: window.__bannerTagSeenByPage,
            tagLeft: !!document.querySelector('meta[name="apple-itunes-app"]'),
            btn: d('openAppBtn'), link: d('openAppLink'), promo: d('getAppPromo'), search: d('searchBtn'),
          });
        }, 700)
      )
  );
  check('Safari "Open in app" banner tag already gone when the page finishes loading', openApp.seenByPage === false && !openApp.tagLeft);
  check('"Open App" header button, app link and "Get the app" promo hidden', openApp.btn === 'none' && openApp.link === 'none' && openApp.promo === 'none');
  check('other header buttons (Search) still visible', openApp.search !== 'none');

  const shortsDom = await page.evaluate(() => {
    const d = (id) => getComputedStyle(document.getElementById(id)).display;
    return { shelf: d('shortsShelf'), tab: d('shortsTab'), home: d('homeTab'), sr: d('shortResult'), vr: d('videoResult') };
  });
  check('Shorts shelf, Shorts tab and Short results hidden', shortsDom.shelf === 'none' && shortsDom.tab === 'none' && shortsDom.sr === 'none');
  check('Home tab and normal video results still visible', shortsDom.home !== 'none' && shortsDom.vr !== 'none');
  check('real content still visible', hidden.real !== 'none');

  // ---- Background play ----
  const bg = await page.evaluate(() => {
    document.dispatchEvent(new Event('visibilitychange'));
    return { saw: window.__pageSawVisibility, hidden: document.hidden, state: document.visibilityState };
  });
  check('background play: page always looks visible to YouTube', bg.hidden === false && bg.state === 'visible');
  check('background play: YouTube never hears "page hidden" (no auto-pause)', bg.saw === 0);

  // ---- Picture-in-picture ----
  const pip = await page.evaluate(
    () =>
      new Promise((resolve) =>
        setTimeout(() => {
          const btn = document.querySelector('#movie_player #ytab-pip');
          const v = document.querySelector('video');
          if (btn) btn.click();
          resolve({ btn: !!btn, disabled: v.hasAttribute('disablepictureinpicture'), requested: !!window.__pipRequested });
        }, 300)
      )
  );
  check('PiP: button added to the player', pip.btn);
  check("PiP: YouTube's PiP block removed from the video", !pip.disabled);
  check('PiP: tapping the button starts picture-in-picture', pip.requested);

  // ---- Auto quality ----
  const q = await page.evaluate(() => window.__quality);
  check('quality: picks 1080p (best within the cap), not 4K', q.length > 0 && q.every((x) => x === 'hd1080'));

  // ---- SponsorBlock ----
  await page.waitForFunction(() => window.__ytAdBlock.sponsorSegments().length > 0, null, { timeout: 5000 }).catch(() => {});
  check('SponsorBlock: only a 4-character hash prefix is sent, not the video ID',
    /^\/api\/skipSegments\/[0-9a-f]{4}$/.test(sponsorRequestPath || '') && !(sponsorRequestPath || '').includes(VID));
  const sponsor = await page.evaluate(() => {
    const v = document.querySelector('video');
    let t = 12;
    Object.defineProperty(v, 'currentTime', { get: () => t, set: (x) => (t = x), configurable: true });
    v.dispatchEvent(new Event('timeupdate'));
    const afterFirst = t;
    const toastText = (document.getElementById('ytab-toast') || {}).textContent;
    t = 15; // user scrubs back into the sponsor on purpose
    v.dispatchEvent(new Event('timeupdate'));
    const afterScrubBack = t;
    t = 105; // inside a 'mute'-type segment: must not be skipped
    v.dispatchEvent(new Event('timeupdate'));
    return { afterFirst, toastText, afterScrubBack, muteSeg: t, segs: window.__ytAdBlock.sponsorSegments().length };
  });
  check('SponsorBlock: only skip-type segments for this video are loaded', sponsor.segs === 1);
  check('SponsorBlock: sponsor segment skipped (12s -> 40s)', sponsor.afterFirst === 40);
  check('SponsorBlock: shows a "Skipped sponsor" message', sponsor.toastText === 'Skipped sponsor');
  check('SponsorBlock: you can still scrub back into it on purpose', sponsor.afterScrubBack === 15);
  check('SponsorBlock: non-skip segments left alone', sponsor.muteSeg === 105);

  // ---- "Continue watching?" ----
  const still = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let clicked = false;
        const d = document.createElement('yt-confirm-dialog-renderer');
        d.innerHTML = '<div>Video paused. Continue watching?</div><div id="confirm-button"><button>Yes</button></div>';
        d.querySelector('button').onclick = () => (clicked = true);
        document.body.appendChild(d);
        setTimeout(() => resolve({ clicked, lact: Date.now() - (window._lact || 0) }), 700);
      })
  );
  check('"Continue watching?" answered automatically', still.clicked);
  check("YouTube's last-activity timer kept fresh", still.lact < 2000);

  // Simulate an ad that still makes it into the player + a skip button.
  const skip = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const v = document.querySelector('video');
        Object.defineProperty(v, 'duration', { value: 15, configurable: true });
        let t = 0;
        Object.defineProperty(v, 'currentTime', { get: () => t, set: (x) => (t = x), configurable: true });
        let clicked = false;
        const btn = document.createElement('button');
        btn.className = 'ytp-skip-ad-button';
        btn.onclick = () => (clicked = true);
        document.getElementById('movie_player').appendChild(btn);
        document.getElementById('movie_player').classList.add('ad-showing');
        setTimeout(() => resolve({ t, clicked, muted: v.muted, rate: v.playbackRate }), 700);
      })
  );
  check('ad in player: jumped to end', skip.t === 15);
  check('ad in player: skip button clicked', skip.clicked);
  check('ad in player: muted while ad runs', skip.muted === true);

  const after = await page.evaluate(
    () =>
      new Promise((resolve) => {
        document.getElementById('movie_player').classList.remove('ad-showing');
        setTimeout(() => {
          const v = document.querySelector('video');
          resolve({ muted: v.muted, rate: v.playbackRate });
        }, 700);
      })
  );
  check('after ad: sound and speed restored', after.muted === false && after.rate === 1);

  // ---- Recommendation pop-ups on the player ----
  const ov = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const p = document.getElementById('movie_player');
        p.style.cssText = 'position:relative;display:block;width:390px;height:220px;';
        // Player controls with the full-screen button, and an end-screen card next to it
        p.insertAdjacentHTML('beforeend', `
          <div class="player-controls-bottom" style="position:absolute;bottom:0;left:0;right:0;height:40px">
            <button class="fullscreen-icon" aria-label="Enter full screen">[ ]</button>
            <div id="cornerCard" style="position:absolute;right:4px;bottom:44px;width:120px;height:68px">
              <a href="/watch?v=NextVideo99"><img src="https://i.ytimg.com/vi/NextVideo99/hqdefault.jpg"></a></div>
          </div>
          <div id="unknownPlayerOverlay" class="brand-new-thing"><a href="/watch?v=OtherVid111">x</a></div>
          <a id="titleLink" href="/watch?v=Xk9yZ3pQ2wE">This video's title</a>`);
        const pr = p.getBoundingClientRect();
        // Floating carousel of suggestions over the page, just under the player
        document.body.insertAdjacentHTML('beforeend', `
          <div id="floatingCarousel" style="position:absolute;left:0;top:${pr.bottom + window.scrollY + 10}px;width:390px;height:180px">
            <div><a href="/watch?v=CarouselAAA"><img src="https://i.ytimg.com/vi/CarouselAAA/hq.jpg"></a>
                 <a href="/watch?v=CarouselBBB"><img src="https://i.ytimg.com/vi/CarouselBBB/hq.jpg"></a></div></div>
          <div id="comments" style="height:60px">Comments 140</div>
          <div id="relatedList">
            <div class="item" style="position:relative"><a href="/watch?v=Related0001"><img style="position:absolute" src="https://i.ytimg.com/vi/Related0001/hq.jpg"></a></div>
            <div class="item" style="position:relative"><a href="/watch?v=Related0002"><img style="position:absolute" src="https://i.ytimg.com/vi/Related0002/hq.jpg"></a></div>
          </div>`);
        setTimeout(() => {
          const vis = (id) => { const e = document.getElementById(id); return getComputedStyle(e).display !== 'none' && !e.closest('[data-ytab-overlay]'); };
          resolve({
            corner: vis('cornerCard'), unknown: vis('unknownPlayerOverlay'), carousel: vis('floatingCarousel'),
            fullscreen: getComputedStyle(document.querySelector('.fullscreen-icon')).display !== 'none' && !document.querySelector('.fullscreen-icon').closest('[data-ytab-overlay]'),
            controls: vis('movie_player') && !document.querySelector('.player-controls-bottom').closest('[data-ytab-overlay]'),
            video: !document.querySelector('#movie_player video').closest('[data-ytab-overlay]'),
            title: vis('titleLink'), comments: vis('comments'), related: vis('relatedList') &&
              [...document.querySelectorAll('#relatedList .item')].every((i) => !i.closest('[data-ytab-overlay]')),
          });
        }, 1200);
      })
  );
  check('player: "next video" card that covered the full-screen button removed', !ov.corner);
  check('player: unrecognized suggestion overlay inside the player removed', !ov.unknown);
  check('page: floating suggestion carousel under the player removed', !ov.carousel);
  check('player: full-screen button, controls and video untouched', ov.fullscreen && ov.controls && ov.video);
  check("player: this video's own title kept", ov.title);
  check('page: comments and the normal related-videos list kept', ov.comments && ov.related);

  // ---- Remember speed ----
  await page.waitForTimeout(Math.max(0, loadedAt + 4500 - Date.now())); // let the new-video settle window pass
  const speed1 = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const v = document.querySelector('video');
        v.playbackRate = 1.5; // user picks 1.5x
        setTimeout(() => resolve(localStorage.getItem('ytab-speed')), 200);
      })
  );
  check('speed: your chosen speed (1.5x) is saved', speed1 === '1.5');
  const speed2 = await page.evaluate(
    () =>
      new Promise((resolve) => {
        history.pushState({}, '', '/watch?v=NextVideo12'); // next video
        const v = document.querySelector('video');
        v.playbackRate = 1; // YouTube resets to 1x on the new video
        setTimeout(() => resolve({ rate: v.playbackRate, player: window.__playerRate, saved: localStorage.getItem('ytab-speed') }), 1000);
      })
  );
  check('speed: next video plays at 1.5x again', speed2.rate === 1.5 && speed2.player === 1.5);
  check("speed: YouTube's reset to 1x doesn't overwrite your choice", speed2.saved === '1.5');

  const dialog = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const d = document.createElement('ytm-enforcement-message-view-model');
        document.body.appendChild(d);
        setTimeout(() => resolve(!document.querySelector('ytm-enforcement-message-view-model')), 700);
      })
  );
  check('anti-adblock dialog removed from page', dialog);

  // Opening a Shorts link should land on the normal video player instead.
  await page.goto('https://m.youtube.com/shorts/dQw4w9WgXcQ');
  await page.waitForURL(/watch\?v=/, { timeout: 5000 }).catch(() => {});
  check('Shorts link opens as a normal video (/watch?v=…)', page.url() === 'https://m.youtube.com/watch?v=dQw4w9WgXcQ');

  // ---- Home page: posts and category buttons ----
  await page.goto('https://m.youtube.com/');
  await page.waitForTimeout(800);
  const hp = await page.evaluate(async () => {
    const vis = (id) => { const e = document.getElementById(id); return getComputedStyle(e).display !== 'none' && !e.closest('[data-ytab-overlay]'); };
    const data = await (await fetch('/youtubei/v1/browse', { method: 'POST' })).json();
    return {
      chips: vis('chips'), postShelf: vis('postShelf'), postShelfNewTag: vis('postShelfNewTag'), singlePost: vis('singlePost'),
      video: vis('homeVideo'), other: vis('otherShelf'),
      data: JSON.stringify(data),
    };
  });
  check('home: category buttons (All / Music / Gaming) removed', !hp.chips);
  check('home: "Latest YouTube posts" shelf removed', !hp.postShelf && !hp.postShelfNewTag);
  check('home: single community post removed', !hp.singlePost);
  check('home: videos and other shelves kept', hp.video && hp.other);
  check("home data: posts removed from YouTube's feed data, videos kept",
    !/backstagePost|postRenderer/.test(hp.data) && hp.data.includes('keep1') && hp.data.includes('keep2'));

  await page.goto('https://m.youtube.com/results?search_query=cats');
  await page.waitForTimeout(500);
  check('search page: filter buttons NOT removed (only the home page)', await page.evaluate(() => getComputedStyle(document.getElementById('chips')).display !== 'none'));
  const chanData = await page.evaluate(async () => JSON.stringify(await (await fetch('/youtubei/v1/browse', { method: 'POST' })).json()));
  check("other pages: posts kept (e.g. a channel's Posts tab)", /backstagePost/.test(chanData));

  await browser.close();
  console.log(failures ? `\n${failures} FAILED` : '\nAll tests passed');
  process.exit(failures ? 1 : 0);
})();
