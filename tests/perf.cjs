// Rendering cost check (not in CI: timings depend on the machine). Serve public/ on :8765, then:
//   NODE_PATH=$(npm root -g) node tests/perf.cjs
// Prints the CPU used by the whole browser (all its processes, as % of one core) and the
// page's main-thread time per second, for an idle overlay and for busy chat.
// Headless Chromium paints in software, so paint-heavy cases read higher than OBS on a GPU.
const { chromium } = require('playwright');
const fs = require('fs');
const { execSync } = require('child_process');
const BASE = process.env.BASE || 'http://localhost:8765';
const SECS = 10;

function tree(pid) {
  let out = [pid];
  try { for (const c of execSync(`pgrep -P ${pid}`).toString().trim().split('\n').filter(Boolean)) out = out.concat(tree(+c)); } catch {}
  return out;
}
// CPU seconds used by this process and every browser process under it (Linux /proc, 100 ticks/s).
function cpu() {
  let t = 0;
  for (const p of tree(process.pid)) {
    try { const f = fs.readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' '); t += +f[11] + +f[12]; } catch {}
  }
  return t / 100;
}

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--js-flags=--expose-gc'] });
  // fill: rows shown before measuring; sub: whether they have a sub badge (name shimmer);
  // rate: messages a second while measuring (every third one a sub); css: extra CSS to try a change.
  async function run(name, { fill = 0, sub = true, rate = 0, css = '' } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 450, height: 900 } });
    const pg = await ctx.newPage();
    await pg.route((u) => !u.href.startsWith(BASE), (r) => r.abort());
    await pg.goto(`${BASE}/overlay.html?twitch=x&fade=0`);
    await pg.waitForTimeout(500);
    if (css) await pg.addStyleTag({ content: css });
    await pg.evaluate(async ({ fill, sub }) => {
      const tw = await import('/js/twitch.js');
      let n = 0;
      window.M = (s) => {
        const u = ++n % 300;
        tw.feedTwitchLine(`@badges=${s ? 'subscriber/12' : ''};color=#ff4400;display-name=User${u};emotes=;id=p${n};room-id=1;user-id=${u} :user${u}!x@x PRIVMSG #chan :hello there this is message ${n} with a few more words to wrap`);
      };
      for (let i = 0; i < fill; i++) M(sub);
    }, { fill, sub });
    await pg.waitForTimeout(1500);
    const cdp = await ctx.newCDPSession(pg);
    await cdp.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((x) => [x.name, x.value]));
    const m0 = await metrics(), c0 = cpu(), t0 = Date.now();
    if (rate) {
      await pg.evaluate(({ rate, secs }) => new Promise((res) => {
        let k = 0;
        const iv = setInterval(() => { M(k++ % 3 === 0); if (k >= rate * secs) { clearInterval(iv); res(); } }, 1000 / rate);
      }), { rate, secs: SECS });
    } else await pg.waitForTimeout(SECS * 1000);
    const wall = (Date.now() - t0) / 1000, c1 = cpu(), m1 = await metrics();
    const d = (k) => ((m1[k] - m0[k]) / wall * 1000).toFixed(0).padStart(4);
    const info = await pg.evaluate(() => { window.gc?.(); return { nodes: document.getElementsByTagName('*').length, heap: (performance.memory.usedJSHeapSize / 1e6).toFixed(1), anims: document.getAnimations().length }; });
    console.log(`${name.padEnd(36)} browser CPU ${(100 * (c1 - c0) / wall).toFixed(0).padStart(3)}% | main thread ms/s: total ${d('TaskDuration')}, script ${d('ScriptDuration')}, style ${d('RecalcStyleDuration')}, layout ${d('LayoutDuration')} | ${info.nodes} nodes, ${info.heap}MB heap, ${info.anims} animations`);
    await ctx.close();
  }
  await run('Empty overlay, idle');
  await run('40 rows, no subs, idle', { fill: 40, sub: false });
  await run('40 sub rows (name shimmer), idle', { fill: 40 });
  await run('40 sub rows, shimmer off, idle', { fill: 40, css: '.subgrad .name::after { animation: none !important; }' });
  await run('Busy chat, 10 msg/s', { fill: 40, sub: false, rate: 10 });
  await run('Busy chat, 10 msg/s, shimmer off', { fill: 40, sub: false, rate: 10, css: '.subgrad .name::after { animation: none !important; }' });
  await run('Flood, 50 msg/s', { fill: 40, sub: false, rate: 50 });
  await browser.close();
})();
