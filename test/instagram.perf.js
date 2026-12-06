// Scroll benchmark: a long fake Instagram feed that keeps loading posts (like scrolling),
// measuring how smoothly the page keeps drawing frames with the Instagram Cleaner running.
// Run: node test/instagram.perf.js [path/to/script.user.js]
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');

const scriptPath = process.argv[2] || path.join(__dirname, '../instagram/instagram-cleaner.user.js');
const SCRIPT = scriptPath === 'none' ? '' : fs.readFileSync(scriptPath, 'utf8');

const POST = (i) => `<div class="row"><article><div><header><div><span><a href="/user${i}/"><span>user${i}</span></a></span>
<span> • </span><time datetime="2026-12-06T10:00:00Z">${i}h</time></div><div><span>Location ${i}</span></div>
<div role="button"><svg aria-label="More options"></svg></div></header>
<div><div><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" style="width:100%;height:400px"></div></div>
<section><span><button><svg aria-label="Like"></svg></button></span><span><button><svg aria-label="Comment"></svg></button></span></section>
<section><div><span>${i * 13} likes</span></div></section>
<div><span><a href="/user${i}/">user${i}</a></span> <span>caption text number ${i} with some #tags and words to make it realistic, follow me for more</span></div>
<div><a href="/p/${i}/comments/">View all ${i} comments</a></div>
${Array.from({ length: 8 }, (_, c) => `<div><span><a href="/c${c}/">c${c}</a></span> <span>comment ${c} on post ${i}</span></div>`).join('')}
</div></article></div>`;

const PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body>
<nav><a href="/">Home</a><a href="/explore/">Search</a><a href="/direct/inbox/">Messages</a></nav>
<main><div id="feed">${Array.from({ length: 30 }, (_, i) => POST(i)).join('')}</div></main></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['iPhone 15 Pro'] });
  await ctx.route('https://www.instagram.com/**', (r) => r.fulfill({ contentType: 'text/html', body: PAGE }));
  if (scriptPath !== 'none') await ctx.addInitScript(SCRIPT);
  const page = await ctx.newPage();
  // Slow the CPU down to roughly phone speed so differences show up.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto('https://www.instagram.com/');
  await page.waitForTimeout(1500);

  const res = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const feed = document.getElementById('feed');
        const tpl = feed.firstElementChild.outerHTML;
        let n = 1000;
        let frames = 0;
        let worst = 0;
        let last = performance.now();
        const t0 = last;
        // "Scrolling": Instagram keeps adding posts and updating the page.
        const adder = setInterval(() => {
          for (let k = 0; k < 6; k++) feed.insertAdjacentHTML('beforeend', tpl.replace(/user0/g, 'user' + n++));
          window.scrollBy(0, 300);
        }, 100);
        function tick(now) {
          frames++;
          worst = Math.max(worst, now - last);
          last = now;
          if (now - t0 < 5000) requestAnimationFrame(tick);
          else {
            clearInterval(adder);
            resolve({ fps: Math.round((frames / (now - t0)) * 1000), worstFrameMs: Math.round(worst) });
          }
        }
        requestAnimationFrame(tick);
      })
  );
  console.log(JSON.stringify(res));
  await browser.close();
})();
