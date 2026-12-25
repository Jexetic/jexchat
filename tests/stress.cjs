// Stress tests: try to break the overlay. Serve public/ on :8765 like scenarios.cjs, then:
//   NODE_PATH=... CHROME=... node tests/stress.cjs
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8765';
const results = [];
const ok = (name, cond, info = '') => { results.push({ name, pass: !!cond, info }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`); };

// A fake WebSocket the tests can drive: every socket the page opens is kept in window.__ws.
const FAKE_WS = () => {
  window.__ws = [];
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; window.__ws.push(this); setTimeout(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.(); } }, 5); }
    send(d) { if (this.readyState !== 1) throw new Error('send on closed socket'); this.sent.push(String(d)); }
    close() { if (this.readyState >= 2) return; this.readyState = 3; setTimeout(() => this.onclose?.({ code: 1000 }), 0); }
    recv(d) { this.onmessage?.({ data: d }); }
    die() { if (this.readyState >= 2) return; this.readyState = 3; this.onerror?.(); setTimeout(() => this.onclose?.({ code: 1006 }), 0); }
  }
  window.WebSocket = FakeWS;
};

(async () => {
  const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}), args: ['--js-flags=--expose-gc', '--enable-precise-memory-info'] });
  const errors = [];
  const consoleErrors = [];
  async function open(q = '', { fakeWs = false, clock = false, setup = null } = {}) {
    const ctx = await browser.newContext({ viewport: { width: 520, height: 700 } });
    if (fakeWs) await ctx.addInitScript(FAKE_WS);
    const pg = await ctx.newPage();
    if (clock) await pg.clock.install();
    // Nothing outside the test server: third-party APIs fail fast, like a bad network day.
    await pg.route((u) => !u.href.startsWith(BASE), (r) => r.abort());
    if (setup) await setup(pg);
    pg.on('pageerror', (e) => errors.push(q + ': ' + e.message));
    pg.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_FAILED|WebSocket connection to/.test(m.text())) consoleErrors.push(q + ': ' + m.text()); });
    await pg.goto(`${BASE}/overlay.html?${q}`);
    await pg.waitForTimeout(300);
    await pg.evaluate(async () => {
      const tw = await import('/js/twitch.js');
      const kk = await import('/js/kick.js');
      let n = 0;
      window.T = {
        feed: tw.feedTwitchLine, kick: kk.feedKickEvent,
        msg: (uid, login, text, { id, tags = '', emotes = '' } = {}) => {
          id = id || `m${++n}`;
          tw.feedTwitchLine(`@badges=subscriber/12,vip/1;color=#ff0000;display-name=${login};emotes=${emotes};id=${id};room-id=1;user-id=${uid}${tags} :${login.toLowerCase()}!x@x PRIVMSG #chan :${text}`);
          return id;
        },
        kmsg: (uid, name, content, { id } = {}) => {
          id = id || `k${++n}`;
          kk.feedKickEvent('ChatMessageEvent', { id, content, type: 'message', sender: { id: uid, username: name, slug: name.toLowerCase(), identity: { color: '#00ff00', badges: [{ type: 'subscriber', count: 3 }] } } });
          return id;
        },
        rows: () => [...document.querySelectorAll('#chat > .msg:not(.out):not(.notice)')],
        texts: () => T.rows().map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
        wait: (ms) => new Promise((res) => setTimeout(res, ms)),
      };
    });
    return pg;
  }
  const E = (pg, fn, arg) => pg.evaluate(fn, arg);

  // 1. Flood: 5,000 messages from 2,000 chatters, both platforms, as fast as possible.
  let pg = await open('twitch=x');
  let r = await E(pg, async () => {
    const t0 = performance.now();
    for (let i = 0; i < 5000; i++) {
      const u = i % 2000;
      if (i % 3) T.msg(u, 'user' + u, `message number ${i} with some words Kappa`, { emotes: '25:' + (`message number ${i} with some words `.length) + '-' + (`message number ${i} with some words `.length + 4) });
      else T.kmsg(u, 'kuser' + u, `kick ${i} [emote:37226:KEKW] hi`);
    }
    const dt = performance.now() - t0;
    await T.wait(300);
    return { dt, rows: document.querySelectorAll('#chat > .msg').length, nodes: document.getElementsByTagName('*').length };
  });
  // GitHub's shared runners are much slower and noisier than a dev machine (0.7ms here; 5.5-6.7ms seen on CI), so CI gets a looser budget.
  const floodBudget = process.env.CI ? 8 : 2;
  ok(`Flood of 5,000 messages: under ${floodBudget}ms each`, r.dt / 5000 < floodBudget, `${(r.dt / 5000).toFixed(2)}ms each`);
  ok('Flood: rows stay at max', r.rows <= 42, `${r.rows} rows, ${r.nodes} DOM nodes`);
  await pg.close();

  // 2. Malformed Twitch lines must not throw or show junk.
  pg = await open('twitch=x');
  r = await E(pg, () => {
    const bad = [
      '', '@', '@;;; ', ':', 'PRIVMSG', '@a=b PRIVMSG', ':x PRIVMSG #c', '@id=1 :x!x@x PRIVMSG #c :',
      '@emotes=25:abc;id=b1;user-id=5 :x!x@x PRIVMSG #c :hello',
      '@emotes=25:5-2;id=b2;user-id=5 :x!x@x PRIVMSG #c :hello there',
      '@emotes=25:100-200;id=b3;user-id=5 :x!x@x PRIVMSG #c :short',
      '@emotes=::/:/25;id=b4;user-id=5 :x!x@x PRIVMSG #c :hi',
      '@emotes=25:0-4,0-4,2-3;id=b5;user-id=5 :x!x@x PRIVMSG #c :Kappa',
      '@gifs=0-5|x|;id=b6;user-id=5 :x!x@x PRIVMSG #c :[gif] ok',
      '@badges=,,,/,subscriber/;id=b7;user-id=5 :x!x@x PRIVMSG #c :badges',
      '@bits=abc;id=b8;user-id=5 :x!x@x PRIVMSG #c :Cheer99999999999999999999 x',
      '@id=b9;user-id=5 :x!x@x PRIVMSG #c :\u0001ACTION\u0001',
      '@id=b10;user-id=5 :x!x@x PRIVMSG #c :\u0001ACTION',
      '@id=b11;reply-parent-display-name=;user-id=5 :x!x@x PRIVMSG #c :@ reply',
      '@msg-id=submysterygift;msg-param-mass-gift-count=NaN;id=b12 :tmi.twitch.tv USERNOTICE #c',
      '@msg-id=;id=b13 :tmi.twitch.tv USERNOTICE #c',
      '@msg-id=sharedchatnotice;source-room-id=1;room-id=1;id=b14 :tmi.twitch.tv USERNOTICE #c',
      ':tmi.twitch.tv CLEARMSG #c', '@target-msg-id= :tmi.twitch.tv CLEARMSG #c :x',
      '@display-name=<img src=x onerror=window.pwned=1>;id=b15;user-id=6;color=javascript:alert(1) :x!x@x PRIVMSG #c :<b>bold</b><script>window.pwned=1</script>',
      '@color=#zzzzzz;id=b16;user-id=7 :x!x@x PRIVMSG #c :bad colour',
    ];
    const thrown = [];
    for (const l of bad) { try { T.feed(l); } catch (e) { thrown.push(l + ' -> ' + e.message); } }
    return { thrown, injected: !!document.querySelector('#chat b, #chat script, #chat img:not(.emote):not(.badge):not(.emoji):not(.plat):not(.gif):not(.cheer-img)') || !!window.pwned,
      texts: T.texts() };
  });
  ok('Malformed Twitch lines never throw', r.thrown.length === 0, r.thrown.join(' | '));
  ok('Names/text with HTML are shown as text, never as markup', !r.injected);
  ok('Malformed emote positions still show the text, once', r.texts.some((t) => t.endsWith('x: hello')) && r.texts.some((t) => t.endsWith('x: hello there')) && r.texts.some((t) => t.endsWith('x: short')), r.texts.slice(0, 6).join(' / '));
  r = await E(pg, () => { T.feed('@id=c1;user-id=3;display-name=C;emotes=25:9-1 :c!c@c PRIVMSG #c :three'); return T.texts().pop(); });
  ok('Emote range that ends before it starts is ignored', r.endsWith('C: three'), r);
  await pg.close();

  // 3. Malformed Kick events.
  pg = await open('twitch=x');
  r = await E(pg, () => {
    const thrown = [];
    const tries = [
      ['ChatMessageEvent', null], ['ChatMessageEvent', 'not json'], ['ChatMessageEvent', {}], ['ChatMessageEvent', { sender: null, content: null }],
      ['ChatMessageEvent', { id: 'k1', content: 12345, sender: { id: 1, username: 'num', identity: null } }],
      ['ChatMessageEvent', { id: 'k2', content: '[emote:1:', sender: { id: 1, username: 'a', identity: { badges: 'x', badges_v2: 'y' } } }],
      ['ChatMessageEvent', { id: 'k3', content: 'r', type: 'reply', metadata: { original_sender: {}, original_message: {} }, sender: { id: 2, username: 'b' } }],
      ['ChatMessageEvent', { id: 'k4', content: '', type: 'celebration', metadata: null, sender: { id: 3 } }],
      ['MessageDeletedEvent', null], ['MessageDeletedEvent', {}], ['UserBannedEvent', null], ['ChatroomClearEvent', null],
      ['SubscriptionEvent', {}], ['GiftedSubscriptionsEvent', { gifted_usernames: 'nope' }], ['StreamHostEvent', null],
      ['RewardRedeemedEvent', { user_input: { x: 1 } }], ['KicksGifted', { gift: null }], ['SomethingNew', null],
    ];
    for (const [e, d] of tries) { try { T.kick(e, d); } catch (err) { thrown.push(e + ' ' + JSON.stringify(d) + ' -> ' + err.message); } }
    return { thrown, texts: T.texts() };
  });
  ok('Malformed Kick events never throw', r.thrown.length === 0, r.thrown.join(' | '));
  await pg.close();

  // 4. Removal storms and edge cases.
  pg = await open('twitch=x');
  r = await E(pg, async () => {
    for (let i = 0; i < 3000; i++) T.feed(`@target-msg-id=nope${i} :tmi.twitch.tv CLEARMSG #c :x`);
    for (let i = 0; i < 300; i++) T.feed(`@target-user-id=${i} :tmi.twitch.tv CLEARCHAT #c :u`);
    T.feed(':tmi.twitch.tv CLEARCHAT #c');
    // Combo, then delete every member one by one.
    const ids = [];
    for (let u = 0; u < 5; u++) ids.push(T.msg(100 + u, 'c' + u, 'Kappa', { emotes: '25:0-4' }));
    const combo = !!document.querySelector('.msg.combo');
    for (const id of ids) T.feed(`@target-msg-id=${id} :tmi.twitch.tv CLEARMSG #c :x`);
    const comboGone = !document.querySelector('#chat .msg.combo:not(.out)');
    // Spam, then the user is banned.
    for (let i = 0; i < 20; i++) T.msg(200, 'spammer', 'same thing');
    T.feed('@target-user-id=200 :tmi.twitch.tv CLEARCHAT #c :spammer');
    const spamGone = !T.texts().some((t) => t.includes('same thing'));
    // A message, its deletion, then the same id again (reconnect replay).
    const id = T.msg(300, 'z', 'deleted then replayed');
    T.feed(`@target-msg-id=${id} :tmi.twitch.tv CLEARMSG #c :x`);
    T.msg(300, 'z', 'deleted then replayed', { id });
    await T.wait(100);
    return { combo, comboGone, spamGone, replay: !T.texts().some((t) => t.includes('replayed')), rows: T.rows().length };
  });
  ok('Thousands of deletes/bans for unknown messages are harmless', r.rows === 0, `${r.rows} rows left`);
  ok('Deleting every combo member removes the combo', r.combo && r.comboGone);
  ok('Ban during spam removes every row', r.spamGone);
  ok('Deleted message replayed after a reconnect stays hidden', r.replay);
  await pg.close();

  // 5. Messages built to wreck the layout.
  pg = await open('twitch=x');
  r = await E(pg, async () => {
    const long = 'A'.repeat(500);
    T.msg(1, 'longword', long);
    const zalgo = 'h' + '̶̷̸̀́̂̃̄'.repeat(40) + 'i';
    T.msg(2, 'zalgo', zalgo + ' ' + zalgo);
    T.msg(3, 'rtl', '‮abc reversed ‭ tail');
    const many = Array.from({ length: 150 }, () => 'Kappa').join(' ');
    const em = Array.from({ length: 150 }, (_, i) => `${i * 6}-${i * 6 + 4}`).join(',');
    T.msg(4, 'emotes', many, { emotes: '25:' + em });
    T.msg(5, 'Ａ'.repeat(25) + 'VeryLongDisplayNameThatGoesOnAndOn', 'name');
    T.msg(6, 'newline', 'line1\nline2\r\nline3');
    T.msg(7, 'emoji', '👨‍👩‍👧‍👦'.repeat(100));
    await T.wait(200);
    const w = document.getElementById('chat').getBoundingClientRect().width;
    const rows = T.rows().map((row) => ({ w: row.scrollWidth, h: row.getBoundingClientRect().height, t: row.textContent.slice(0, 20) }));
    const zrow = T.rows()[1].getBoundingClientRect();
    const next = T.rows()[2].getBoundingClientRect();
    return { w, rows, overlap: zrow.bottom > next.top + 1, zh: zrow.height };
  });
  ok('Very long words, emote walls and emoji walls stay inside the overlay width', r.rows.every((x) => x.w <= r.w + 1), r.rows.map((x) => `${x.t.trim()}:${x.w}`).join(', '));
  ok('Zalgo text does not cover the next message', !r.overlap, `zalgo row ${r.zh}px`);
  await pg.close();

  // 5b. Every row is a whole number of pixels tall. A fractional row puts the rows above it on a
  // fraction of a pixel, and there images (badges) round differently from text, so badges hop 1px.
  // Stand-in images in the shapes that matter: square and wide emotes, and GIFs, one of them wider than the overlay.
  const shapes = { 'wide.test': [128, 32], 'verywide.test': [300, 32], 'gif.test': [498, 280], 'widegif.test': [640, 150], 'tallgif.test': [200, 401] };
  const svgImg = (rt) => {
    const [w, h] = shapes[new URL(rt.request().url()).hostname] || [28, 28];
    return rt.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="#fc0"/></svg>` });
  };
  const sendJson = (body) => (rt) => rt.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  const stvEmote = (name, host, flags = 0) => ({ id: name, name, flags, data: { id: name, name, flags: 0, host: { url: `https://${host}`, files: [{ name: '1x.webp' }] } } });
  const rowSetup = async (p) => {
    await p.route((u) => /jtvnw\.net|cloudfront\.net|jsdelivr\.net|\.test$/.test(u.hostname), svgImg);
    await p.route('https://7tv.io/v3/emote-sets/global', sendJson({ id: 'g', emotes: [stvEmote('Norm', 'norm.test'), stvEmote('Wide', 'wide.test'), stvEmote('VeryWide', 'verywide.test'), stvEmote('Zw', 'zw.test', 1), stvEmote('ZwWide', 'wide.test', 1)] }));
    await p.route('https://api.pronouns.alejo.io/v1/pronouns', sendJson({ hehim: { subject: 'He', object: 'Him', singular: false } }));
    await p.route('https://api.pronouns.alejo.io/v1/users/*', (rt) => (rt.request().url().endsWith('/prono') ? sendJson({ pronoun_id: 'hehim' })(rt) : rt.fulfill({ status: 404 })));
  };
  const bad = [], missing = new Set();
  for (const size of [16, 20, 22, 27]) {
    for (const scale of [1, 1.25, 1.5, 2.3]) {
      pg = await open(`twitch=x&pronouns=1&size=${size}&emotescale=${scale}`, { setup: rowSetup });
      r = await E(pg, async () => {
        const names = {};
        const msg = (name, ...a) => { names[T.msg(...a)] = name; };
        msg('plain', 1, 'plain', 'hello there');
        msg('reply', 2, 'reply', 'yes', { tags: ';reply-parent-display-name=Someone;reply-parent-msg-body=an\\searlier\\smessage;reply-parent-msg-id=p1;reply-parent-user-login=someone' });
        msg('reply to emoji', 6, 'replye', 'yes', { tags: ';reply-parent-display-name=Someone;reply-parent-msg-body=nice\\s😀;reply-parent-msg-id=p2;reply-parent-user-login=someone' });
        msg('first', 3, 'first', 'hi all', { tags: ';first-msg=1' });
        msg('emote', 4, 'emote', 'look Kappa here', { emotes: '25:5-9' });
        msg('emoji', 5, 'emoji', 'nice 😀 one');
        for (let i = 0; i < 4; i++) T.msg(10 + i, 'c' + i, 'Kappa', { emotes: '25:0-4' });
        T.feed('@msg-id=resub;msg-param-cumulative-months=5;system-msg=Sub\\sresubscribed;display-name=Sub;color=#00ff00;badges=subscriber/12;id=s1;user-id=20;room-id=1 :tmi.twitch.tv USERNOTICE #c :still here');
        msg('redeem', 30, 'redeemer', 'do a flip', { tags: ';custom-reward-id=abc-123' });
        msg('highlighted', 31, 'hl', 'look at me', { tags: ';msg-id=highlighted-message' });
        msg('bits', 32, 'cheery', 'Cheer100 nice', { tags: ';bits=100' });
        msg('pronouns', 33, 'prono', 'hello there');
        msg('wide emote', 34, 'wide', 'a Wide b');
        msg('very wide emote', 35, 'vwide', 'a VeryWide b');
        msg('w! emote', 36, 'fxwide', 'a w! Norm b');
        msg('zero-width', 37, 'zw', 'a Norm Zw b');
        msg('wide zero-width', 38, 'zww', 'a Norm ZwWide b');
        msg('zero-width on emoji', 39, 'zwe', 'a 😀 Zw b');
        for (const [i, host] of ['gif.test', 'widegif.test', 'tallgif.test'].entries()) msg(host, 40 + i, 'gifer' + i, '[Wow GIF] nice', { tags: `;gifs=0-8|g${i}|https://${host}/g.gif` });
        for (let i = 0; i < 4; i++) T.msg(50 + i, 'v' + i, 'VeryWide');
        for (let i = 0; i < 4; i++) T.msg(55 + i, 'w' + i, 'Wide');
        T.msg(60, 'Moddy', '!poll 60 Best map? | Dust | A much longer option label that has to wrap onto a second line here | Inferno', { tags: ';badges=moderator/1' });
        T.msg(61, 'voter', '2');
        // Until every image and lookup is in, plus a moment for load handlers.
        for (let i = 0; i < 60 && ([...document.images].some((im) => !im.complete) || !document.querySelector('.gif')); i++) await T.wait(50);
        await T.wait(200);
        // The special parts must really be there, or the heights below prove nothing.
        const has = { redeem: '.hl-redeem', gif: '.gif', bits: '.cheer-img', pronouns: '.pronouns:not(:empty)', 'very wide emote': '.line .emote.capped', 'very wide combo': '.combo .emote.capped', 'w! emote': '.emote.fx-wide', 'zero-width': '.emote-stack > .emote + .zw', 'zero-width on emoji': '.emoji-stack > .emoji + .zw', emoji: '.text > .emoji', 'reply to emoji': '.reply .emoji', poll: '.poll' };
        const gone = Object.keys(has).filter((k) => !document.querySelector(has[k]));
        const measure = (tag) => [...document.querySelectorAll('#chat > .msg, #pins > .msg, #pins > .poll')]
          .map((row) => [(names[row.dataset.id] || row.className.replace(/\b(msg|enter)\b/g, '').trim()) + tag, row.getBoundingClientRect().height]);
        const rows = measure('');
        T.feed('@badges=moderator/1;display-name=Moddy;id=endp;room-id=1;user-id=60 :moddy!x@x PRIVMSG #c :!endpoll');
        return { gone, rows: [...rows, ...measure(' (ended)').filter(([n]) => n.startsWith('poll'))] };
      });
      for (const k of r.gone) missing.add(k);
      for (const [cls, h] of r.rows) if (Math.abs(h - Math.round(h)) > 0.01) bad.push(`size ${size} scale ${scale} ${cls}: ${h.toFixed(2)}px`);
      await pg.close();
    }
  }
  ok('Row height check really renders every kind of row', missing.size === 0, [...missing].join(', '));
  ok('Every kind of row is a whole number of pixels tall (badges stay put as chat scrolls)', bad.length === 0, bad.join(', '));

  // 6. Event bursts: 200-sub gift bomb with every recipient line, plus 100 raids.
  pg = await open('twitch=x&pin=10');
  r = await E(pg, async () => {
    const t0 = performance.now();
    T.feed('@msg-id=submysterygift;msg-param-mass-gift-count=200;msg-param-community-gift-id=G1;system-msg=Big\\sgifted\\s200;id=g0;user-id=9;room-id=1 :tmi.twitch.tv USERNOTICE #c');
    for (let i = 0; i < 200; i++) T.feed(`@msg-id=subgift;msg-param-community-gift-id=G1;system-msg=Big\\sgifted\\sto\\sU${i};id=g${i + 1};user-id=9;room-id=1 :tmi.twitch.tv USERNOTICE #c`);
    for (let i = 0; i < 100; i++) T.feed(`@msg-id=raid;system-msg=raid\\s${i};id=r${i};user-id=${1000 + i};room-id=1 :tmi.twitch.tv USERNOTICE #c`);
    for (let i = 0; i < 50; i++) T.msg(i, 'after' + i, 'chat after the burst ' + i);
    const dt = performance.now() - t0;
    await T.wait(700);
    return { dt, gifts: document.querySelectorAll('.kind-subgift').length, pins: document.querySelectorAll('#pins .msg:not(.out)').length, rows: document.querySelectorAll('#chat > .msg').length,
      lastVisible: (() => { const l = T.rows().pop(); return l && l.getBoundingClientRect().bottom <= innerHeight + 1; })() };
  });
  ok('Gift bomb of 200 shows one line', r.gifts === 0, `${r.gifts} per-recipient lines`);
  ok('100 raids at once: at most 3 pinned, newest chat still visible', r.pins <= 3 && r.lastVisible && r.rows <= 43, `pins ${r.pins}, rows ${r.rows}, ${r.dt.toFixed(0)}ms`);
  await pg.close();

  // 7. Silly URL values.
  for (const q of ['size=0', 'size=-10', 'size=99999', 'emotescale=1e9', 'emotescale=-2', 'fade=-1', 'max=-5&outline=500&gifheight=-1&pintime=99999999&animspeed=abc&animin=<script>', 'censorwords=(,),[,*,\\', 'ignore=,,,', 'twitch=%00%0d%0aPRIVMSG']) {
    pg = await open('twitch=x&' + q);
    r = await E(pg, async () => {
      const t0 = performance.now();
      for (let i = 0; i < 50; i++) T.msg(i, 'u' + i, 'hello there ' + i);
      const dt = performance.now() - t0;
      await T.wait(50);
      const last = T.rows().pop();
      const b = last?.getBoundingClientRect();
      return { dt, n: T.rows().length, visible: !!b && b.height > 4 && b.bottom <= innerHeight + 2 };
    });
    ok(`URL ${q}: messages still show`, r.n > 0 && r.visible && r.dt < 500, `${r.n} rows, ${r.dt.toFixed(0)}ms`);
    await pg.close();
  }

  // 8. Twitch connection: drops, RECONNECT, half-open socket, flapping.
  let stvChannelLoads = 0;
  pg = await open('twitch=chan&pin=10', { fakeWs: true, clock: true, setup: (p) => p.route(/7tv\.io\/v3\/users\/twitch\//, (route) => { stvChannelLoads++; route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ user: { id: 'u1' }, emote_set: { id: 's1', emotes: [] } }) }); }) });
  r = await E(pg, async () => {
    const tw = () => window.__ws.filter((w) => w.url.includes('twitch'));
    const live = () => tw().filter((w) => w.readyState === 1);
    const join = (w) => w.recv('@room-id=1 :tmi.twitch.tv ROOMSTATE #chan\r\n');
    return { n: tw().length, sent: tw()[0]?.sent };
  });
  ok('Twitch connects once', r.n === 1);
  await pg.clock.runFor(100);
  r = await E(pg, async () => {
    const tw = window.__ws.filter((w) => w.url.includes('twitch'));
    tw[0].recv('@room-id=1 :tmi.twitch.tv ROOMSTATE #chan\r\n');
    tw[0].recv('PING :tmi.twitch.tv\r\n@id=a;user-id=1;display-name=A :a!a@a PRIVMSG #chan :one\r\nGARBAGE LINE\r\n@id=b;user-id=2;display-name=B :b!b@b PRIVMSG #chan :two\r\n');
    tw[0].recv('@id=c;user-id=3;display-name=C;emotes=25:9-1 :c!c@c PRIVMSG #chan :three\r\n@id=d;user-id=4;display-name=D :d!d@d PRIVMSG #chan :four\r\n');
    return { pong: tw[0].sent.some((s) => s.startsWith('PONG')), texts: T.texts() };
  });
  ok('Twitch answers PING and handles a batch with junk lines', r.pong && ['one', 'two', 'four'].every((w) => r.texts.some((t) => t.endsWith(w))), r.texts.join(' / '));
  // Half-open socket: no data at all for a long time must trigger a reconnect.
  await pg.clock.runFor(6 * 60 * 1000);
  r = await E(pg, () => window.__ws.filter((w) => w.url.includes('twitch')).length);
  ok('Twitch: a silent dead socket is noticed and replaced', r >= 2, `${r} sockets opened`);
  // Flapping: 20 drops in a row never leave two sockets open at once.
  for (let i = 0; i < 20; i++) {
    await E(pg, () => { const tw = window.__ws.filter((w) => w.url.includes('twitch') && w.readyState === 1); tw.forEach((w) => w.die()); });
    await pg.clock.runFor(31000);
  }
  r = await E(pg, () => ({ open: window.__ws.filter((w) => w.url.includes('twitch') && w.readyState <= 1).length, notices: document.querySelectorAll('.msg.notice').length }));
  ok('Twitch: 20 drops in a row leave exactly one live socket', r.open === 1, `${r.open} open`);
  ok('Twitch: drops don\'t pile up notice lines', r.notices <= 6, `${r.notices} notices`);
  // RECONNECT command: the backoff is short (not the 30s cap reached while flapping).
  r = await E(pg, async () => {
    const w = window.__ws.filter((x) => x.url.includes('twitch') && x.readyState === 1)[0];
    w.recv('@room-id=1 :tmi.twitch.tv ROOMSTATE #chan\r\n');
    const before = window.__ws.length;
    w.recv(':tmi.twitch.tv RECONNECT\r\n');
    return before;
  });
  await pg.clock.runFor(2500);
  r = await E(pg, (before) => window.__ws.length - before, r);
  ok('Twitch RECONNECT after a good connection reconnects within ~2s', r === 1, `${r} new sockets`);
  // 7TV live updates: a socket that goes quiet after its hello is replaced.
  r = await E(pg, () => { const s = window.__ws.filter((w) => w.url.includes('7tv')); s.at(-1)?.recv(JSON.stringify({ op: 1, d: { heartbeat_interval: 25000 } })); return s.length; });
  await pg.clock.runFor(3 * 60 * 1000);
  r = await E(pg, (before) => ({ before, after: window.__ws.filter((w) => w.url.includes('7tv')).length, open: window.__ws.filter((w) => w.url.includes('7tv') && w.readyState <= 1).length }), r);
  ok('7TV: a silent live-update socket is noticed and replaced', r.after > r.before && r.open === 1, `${r.before} -> ${r.after} sockets, ${r.open} open`);
  // After a drop, the new socket's hello must reload the channel's emote set (updates sent while down are lost).
  const hello = () => E(pg, () => { const s = window.__ws.filter((w) => w.url.includes('7tv') && w.readyState === 1).at(-1); s?.recv(JSON.stringify({ op: 1, d: { heartbeat_interval: 25000 } })); return !!s; });
  r = await hello();
  await pg.clock.runFor(1000);
  stvChannelLoads = 0;
  await E(pg, () => window.__ws.filter((w) => w.url.includes('7tv') && w.readyState === 1).forEach((w) => w.die()));
  await pg.clock.runFor(65000);
  r = r && (await hello());
  await pg.clock.runFor(1000);
  await pg.waitForTimeout(200);
  ok('7TV: reconnecting reloads the channel emote set', r && stvChannelLoads === 1, `${stvChannelLoads} reloads`);
  // A new channel emote is announced once (even if 7TV sends the change twice), and works in chat.
  r = await E(pg, () => {
    const s = window.__ws.filter((w) => w.url.includes('7tv') && w.readyState === 1).at(-1);
    const body = { id: 's1', actor: { display_name: 'Jexetic' }, pushed: [{ key: 'emotes', value: { id: 'n1', name: 'NewOne', data: { host: { url: '/img/twitch.svg#' } } } }] };
    s.recv(JSON.stringify({ op: 0, d: { type: 'emote_set.update', body } }));
    s.recv(JSON.stringify({ op: 0, d: { type: 'emote_set.update', body } }));
    s.recv(JSON.stringify({ op: 0, d: { type: 'emote_set.update', body: { ...body, pushed: [], pulled: [{ key: 'emotes', old_value: { id: 'x', name: 'Gone' } }] } } }));
    const tw = window.__ws.filter((w) => w.url.includes('twitch') && w.readyState === 1).at(-1);
    tw.recv('@id=ne;user-id=9;display-name=N :n!n@n PRIVMSG #chan :NewOne\r\n');
    s.recv(JSON.stringify({ op: 0, d: { type: 'emote_set.update', body: { id: 's1', actor: { display_name: 'Jexetic' }, updated: [{ key: 'emotes', old_value: { id: 'n1', name: 'NewOne' }, value: { id: 'n1', name: 'Renamed', data: { host: { url: '/img/twitch.svg#' } } } }] } } }));
    tw.recv('@id=rn;user-id=9;display-name=N :n!n@n PRIVMSG #chan :Renamed\r\n');
    const cards = [...document.querySelectorAll('.msg.kind-7tv-emote')];
    const c = cards[0];
    return { n: cards.length, text: c?.textContent, rename: cards[1]?.textContent, img: !!c?.querySelector('img.emote'), logo: c?.querySelector('img.plat')?.getAttribute('src'), plats: c?.querySelectorAll('img.plat').length, icon: !!c?.querySelector('.sys-icon'), pinned: cards.some((x) => x.dataset.pinUntil), chat: !!document.querySelector('.msg[data-id="ne"] img.emote') && !!document.querySelector('.msg[data-id="rn"] img.emote') };
  });
  ok('7TV: a newly added channel emote is announced once, with the 7TV logo, not pinned', r.n === 2 && /Jexetic added 7TV emote\s+NewOne/.test(r.text) && r.img && r.chat && r.logo === '/img/7tv.svg' && r.plats === 1 && !r.icon && !r.pinned, JSON.stringify(r));
  ok('7TV: a renamed channel emote is announced', /Jexetic renamed 7TV emote NewOne to\s+Renamed/.test(r.rename || ''), r.rename);
  await pg.close();

  // 9. Kick connection: relay drops, token failures, silent socket.
  let tokenOk = true;
  pg = await open('kick=chan&kickchatroom=1&kickchannel=2&kickuser=3', { fakeWs: true, clock: true, setup: (p) => p.route(/\/api\/kick\/token/, (route) => tokenOk
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 't' }) })
    : route.fulfill({ status: 502, body: '<html>bad gateway</html>' })) });
  await pg.clock.runFor(2000);
  r = await E(pg, () => {
    const k = window.__ws.filter((w) => w.url.includes('/api/kick/ws'));
    const w = k[k.length - 1];
    if (!w) return { n: 0 };
    w.recv(JSON.stringify({ id: 1, connect: { ttl: 3600 } }) + '\n' + JSON.stringify({ id: 2, subscribe: {} }));
    w.recv('{}\nnot json\n' + JSON.stringify({ push: { pub: { data: { event: 'ChatMessageEvent', data: JSON.stringify({ id: 'kk1', content: 'hello kick', sender: { id: 5, username: 'kx', identity: {} } }) } } } }) + '\n' +
      JSON.stringify({ push: { pub: { data: { event: 'ChatMessageEvent', data: '{broken' } } } }) + '\n' +
      JSON.stringify({ push: { pub: { data: { event: 'ChatMessageEvent', data: JSON.stringify({ id: 'kk2', content: 'still here', sender: { id: 6, username: 'ky' } }) } } } }));
    return { n: k.length, texts: T.texts() };
  });
  ok('Kick: pings, junk and broken payloads don\'t stop later messages', r.n >= 1 && r.texts.length === 2 && r.texts.some((t) => t.includes('hello kick')) && r.texts.some((t) => t.includes('still here')), r.texts.join(' / '));
  await pg.clock.runFor(3 * 60 * 1000);
  r = await E(pg, () => window.__ws.filter((w) => w.url.includes('/api/kick/ws')).length);
  ok('Kick: a silent dead socket is noticed and replaced', r >= 2, `${r} sockets`);
  tokenOk = false;
  await E(pg, () => window.__ws.filter((w) => w.url.includes('/api/kick/ws') && w.readyState === 1).forEach((w) => w.die()));
  await pg.clock.runFor(5 * 60 * 1000);
  tokenOk = true;
  await pg.clock.runFor(65000);
  r = await E(pg, () => ({ open: window.__ws.filter((w) => w.url.includes('/api/kick/ws') && w.readyState <= 1).length }));
  ok('Kick: recovers after the token relay fails for 5 minutes', r.open === 1, `${r.open} open`);
  await pg.close();

  // 9 (cont). Connected, but the chat subscription is refused: a notice, then a new try that works.
  pg = await open('kick=chan&kickchatroom=1', { fakeWs: true, clock: true, setup: (p) => p.route(/\/api\/kick\/token/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 't' }) })) });
  await pg.clock.runFor(1000);
  await E(pg, () => window.__ws.find((w) => w.url.includes('/api/kick/ws')).recv(JSON.stringify({ id: 1, connect: { ttl: 3600 } }) + '\n' + JSON.stringify({ id: 2, error: { code: 100, message: 'internal server error' } })));
  await pg.clock.runFor(3000);
  r = await E(pg, () => {
    const k = window.__ws.filter((w) => w.url.includes('/api/kick/ws'));
    const notices = () => [...document.querySelectorAll('.notice')].map((n) => n.textContent).join(' | ');
    const refused = notices();
    k.at(-1).recv(JSON.stringify({ id: 2, subscribe: {} }));
    return { sockets: k.length, open: k.filter((w) => w.readyState <= 1).length, refused, after: notices() };
  });
  ok('Kick: a refused chat subscription shows a notice and is retried', r.sockets === 2 && r.open === 1 && r.refused.includes('subscription refused') && r.after.includes('Connected to Kick chat'), JSON.stringify(r));
  await pg.close();

  // 9 (cont). The token runs out: the old socket keeps bringing chat until the new one is subscribed.
  tokenOk = true;
  pg = await open('kick=chan&kickchatroom=1&fade=0', { fakeWs: true, clock: true, setup: (p) => p.route(/\/api\/kick\/token/, (route) => tokenOk
    ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token: 't' }) })
    : route.fulfill({ status: 502, body: 'bad gateway' })) });
  await pg.clock.runFor(1000);
  await E(pg, () => {
    window.K = {
      all: () => window.__ws.filter((w) => w.url.includes('/api/kick/ws')),
      join: (w, ttl) => w.recv(JSON.stringify({ id: 1, connect: { ttl } }) + '\n' + JSON.stringify({ id: 2, subscribe: {} })),
      say: (w, id) => w.recv(JSON.stringify({ push: { pub: { data: { event: 'ChatMessageEvent', data: JSON.stringify({ id, content: id, sender: { id: 5, username: 'kx' } }) } } } })),
      open: () => K.all().filter((w) => w.readyState <= 1).length,
      notices: () => [...document.querySelectorAll('.notice')].map((n) => n.textContent).join(' | '),
    };
    K.join(K.all()[0], 120);
  });
  await pg.clock.runFor(59000);
  const before = await E(pg, () => K.all().length);
  // The first refresh fails: nothing is lost or shown while it is tried again.
  tokenOk = false;
  await pg.clock.runFor(1500);
  await pg.waitForTimeout(100);
  tokenOk = true;
  await pg.clock.runFor(1500);
  await pg.waitForTimeout(100);
  await pg.clock.runFor(100);
  r = await E(pg, () => {
    const [a, b] = K.all();
    K.say(a, 'during');
    const both = K.open();
    K.join(b, 3600);
    K.say(b, 'after');
    return { sockets: K.all().length, both, open: K.open(), aOpen: a.readyState <= 1, texts: T.texts().join(' / ') };
  });
  await pg.clock.runFor(8000);
  r.notices = await E(pg, () => K.notices());
  ok('Kick: a token refresh loses no chat and shows no notice', before === 1 && r.sockets === 2 && r.both === 2 && r.open === 1 && !r.aOpen && r.texts.includes('during') && r.texts.includes('after') && r.notices === 'Connected to Kick chat (chan)', JSON.stringify(r));
  // Kick ends the chat subscription on an open socket; other channels' don't matter.
  await E(pg, () => K.all()[1].recv(JSON.stringify({ push: { channel: 'chatroom_1', unsubscribe: { code: 2500 } } })));
  await pg.clock.runFor(2000);
  const other = await E(pg, () => K.all().length);
  await E(pg, () => K.all()[1].recv(JSON.stringify({ push: { channel: 'chatrooms.1.v2', unsubscribe: { code: 2500 } } })));
  await pg.clock.runFor(1500);
  await pg.waitForTimeout(100);
  await pg.clock.runFor(100);
  r = await E(pg, () => ({ sockets: K.all().length, open: K.open() }));
  ok('Kick: an ended chat subscription reconnects', other === 2 && r.sockets === 3 && r.open === 1, `${other} -> ${JSON.stringify(r)}`);
  // The live socket dies while its replacement is on the way: still only one new socket.
  await E(pg, () => K.join(K.all()[2], 90));
  await pg.clock.runFor(30000);
  await pg.waitForTimeout(100);
  await pg.clock.runFor(100);
  await E(pg, () => K.all()[2].die());
  await pg.clock.runFor(3000);
  r = await E(pg, () => { const n = K.all().length, open = K.open(); K.join(K.all().at(-1), 3600); return { n, open }; });
  ok('Kick: a socket that dies during its refresh is replaced once', r.n === 4 && r.open === 1, JSON.stringify(r));
  await pg.close();

  // 9 (cont). Twitch doesn't confirm the join: asked again until it does, with one notice.
  let bttvLoads = 0;
  pg = await open('twitch=chan&fade=0', { fakeWs: true, clock: true, setup: (p) => p.route(/betterttv\.net\/3\/cached\/users\/twitch\//, (route) => {
    bttvLoads++;
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ channelEmotes: bttvLoads > 1 ? [{ id: 'b1', code: 'AddedInGap' }] : [], sharedEmotes: [] }) });
  }) });
  await pg.clock.runFor(31000);
  r = await E(pg, async () => {
    const tw = window.__ws.filter((w) => w.url.includes('twitch'));
    const joins = () => tw[0].sent.filter((s) => s === 'JOIN #chan').length;
    const asked = joins();
    tw[0].recv('@room-id=1 :tmi.twitch.tv ROOMSTATE #chan\r\n');
    return { sockets: tw.length, asked, errors: document.querySelectorAll('.notice.error').length };
  });
  await pg.clock.runFor(20000);
  r.later = await E(pg, () => window.__ws.find((w) => w.url.includes('twitch')).sent.filter((s) => s === 'JOIN #chan').length);
  ok('Twitch: an unconfirmed join is tried again until it works', r.sockets === 1 && r.asked === 3 && r.later === 3 && r.errors === 1, JSON.stringify(r));

  // BTTV emotes added while its live socket was down show up once it reconnects.
  const loadsBefore = bttvLoads;
  await E(pg, () => window.__ws.find((w) => w.url.includes('betterttv')).die());
  await pg.clock.runFor(2000);
  await pg.waitForTimeout(200);
  r = await E(pg, () => { T.msg(5, 'user', 'AddedInGap'); return !!T.rows().pop().querySelector('img.emote'); });
  ok('BTTV: a reconnect reloads the channel emotes', loadsBefore === 1 && bttvLoads === 2 && r, `${loadsBefore} -> ${bttvLoads} loads, emote ${r}`);
  await pg.close();

  // Rows pushed off the top are let go right away, however long fade= is.
  pg = await open('fade=3600');
  r = await E(pg, async () => {
    const row = () => { T.msg(1, 'a', 'first'); return new WeakRef(T.rows().pop()); };
    const ref = row();
    for (let i = 0; i < 60; i++) T.msg(2, 'b', 'more ' + i);
    for (let i = 0; i < 5; i++) { await new Promise((res) => setTimeout(res, 50)); window.gc(); }
    return { gone: !ref.deref(), rows: T.rows().length };
  });
  ok('Trimmed rows leave memory with a long fade', r.gone && r.rows === 40, JSON.stringify(r));
  await pg.close();

  // 9a. Streamer.bot socket (YouTube): subscribes, survives junk, reconnects one socket at a time.
  pg = await open('youtube=1&fade=0', { fakeWs: true, clock: true });
  await pg.clock.runFor(1000);
  r = await E(pg, () => {
    const y = window.__ws.filter((w) => w.url.startsWith('ws://127.0.0.1:8080'));
    const w = y[y.length - 1];
    if (!w) return { n: 0 };
    const ev = (type, data) => JSON.stringify({ timeStamp: 'x', event: { source: 'YouTube', type }, data });
    const user = { id: 'UCyyyyyyyyyyyyyyyyyyyyyy', name: 'yt' };
    w.recv(JSON.stringify({ request: 'Hello', info: { version: '1.0.0' } }));
    w.recv(JSON.stringify({ id: 'jexchat', status: 'ok', events: { YouTube: ['Message'] } }));
    w.recv('not json'); w.recv('null'); w.recv(JSON.stringify({ event: { source: 'Twitch', type: 'ChatMessage' }, data: { message: 'not youtube' } }));
    w.recv(ev('Message', { eventId: 'ya', message: 'hello yt', user }));
    w.recv(ev('Message', { eventId: 'yb', parts: 'bad', user: 'bad' }));
    w.recv(ev('SuperChat', null));
    w.recv(ev('Message', { eventId: 'yc', message: 'still here', user }));
    const sub = JSON.parse(w.sent[0] || '{}');
    return { n: y.length, sub, texts: T.texts(), notice: [...document.querySelectorAll('.msg.notice')].map((n) => n.textContent).join('|') };
  });
  ok('YouTube: subscribes to Streamer.bot\'s YouTube events', r.n === 1 && r.sub.request === 'Subscribe' && r.sub.events?.YouTube?.includes('Message') && r.sub.events.YouTube.includes('MessageDeleted'), JSON.stringify(r));
  ok('YouTube: junk frames, other platforms and broken events don\'t stop later messages', r.texts.some((t) => t.includes('hello yt')) && r.texts.some((t) => t.includes('still here')) && !r.texts.some((t) => t.includes('not youtube')) && r.texts.length === 2, JSON.stringify(r.texts));
  ok('YouTube: connect notice says only Streamer.bot and its address', r.notice === 'Connected to Streamer.bot (127.0.0.1:8080)', r.notice);
  for (let i = 0; i < 6; i++) {
    await E(pg, () => window.__ws.filter((w) => w.url.startsWith('ws://127.0.0.1:8080') && w.readyState <= 1).forEach((w) => w.die()));
    await pg.clock.runFor(40000);
  }
  r = await E(pg, () => ({ n: window.__ws.filter((w) => w.url.startsWith('ws://127.0.0.1:8080')).length, open: window.__ws.filter((w) => w.url.startsWith('ws://127.0.0.1:8080') && w.readyState <= 1).length, notice: [...document.querySelectorAll('.msg.notice')].map((n) => n.textContent).join('|') }));
  ok('YouTube: keeps reconnecting to Streamer.bot through repeated drops, one socket at a time', r.n === 7 && r.open === 1, JSON.stringify(r));
  ok('YouTube: drop notice names Streamer.bot, not YouTube chat', r.notice.includes('Disconnected from Streamer.bot. Reconnecting…') && !r.notice.includes('YouTube'), r.notice);
  await pg.close();

  // 9a2. Streamer.bot asks for a password: one notice, then no more reconnecting. Custom address.
  pg = await open('youtube=1&streamerbot=192.168.1.5:9000&fade=0', { fakeWs: true, clock: true });
  await pg.clock.runFor(1000);
  await E(pg, () => {
    const w = window.__ws.find((x) => x.url.includes('192.168.1.5'));
    w.recv(JSON.stringify({ request: 'Hello', info: {}, authentication: { salt: 's', challenge: 'c' } }));
  });
  await pg.clock.runFor(5 * 60 * 1000);
  r = await E(pg, () => ({ urls: window.__ws.map((w) => w.url).filter((u) => u.includes('192.168.1.5')), notice: [...document.querySelectorAll('.msg.notice')].map((n) => n.textContent).join('|') }));
  ok('YouTube: Streamer.bot password shows one notice and stops reconnecting', r.urls.length === 1 && r.urls[0] === 'ws://192.168.1.5:9000/' && /asks for a password/.test(r.notice), JSON.stringify(r));
  await pg.close();

  // 9a3. Legacy YouTube relay socket (ytlegacy): junk frames, pings, silence, drops, one socket at a time.
  pg = await open('ytlegacy=@chan&fade=0', { fakeWs: true, clock: true });
  await pg.clock.runFor(1000);
  r = await E(pg, () => {
    const y = window.__ws.filter((w) => w.url.includes('/api/youtube/ws'));
    const w = y[y.length - 1];
    if (!w) return { n: 0 };
    const act = (id, t) => ({ addChatItemAction: { item: { liveChatTextMessageRenderer: { id, authorName: { simpleText: '@yt' }, authorExternalChannelId: 'UCyyyyyyyyyyyyyyyyyyyyyy', message: { runs: [{ text: t }] } } } } });
    w.recv(JSON.stringify({ type: 'status', state: 'live' }));
    w.recv('pong'); w.recv('not json'); w.recv('null'); w.recv(JSON.stringify({ type: 'actions', actions: 'nope' }));
    w.recv(JSON.stringify({ type: 'actions', actions: [act('ya', 'hello yt'), { addChatItemAction: { item: { liveChatTextMessageRenderer: { id: 'yb', message: { runs: 'bad' }, authorBadges: 'bad' } } } }, act('yc', 'still here')] }));
    return { n: y.length, url: w.url, texts: T.texts() };
  });
  ok('YouTube legacy: junk frames and broken items don\'t stop later messages', r.n === 1 && r.url.endsWith('channel=%40chan') && r.texts.some((t) => t.includes('hello yt')) && r.texts.some((t) => t.includes('still here')), JSON.stringify(r));
  await pg.clock.runFor(35000);
  r = await E(pg, () => window.__ws.filter((w) => w.url.includes('/api/youtube/ws'))[0].sent);
  ok('YouTube legacy: pings the relay every 30s', r.includes('ping'), r.join(','));
  await pg.clock.runFor(3 * 60 * 1000);
  r = await E(pg, () => ({ n: window.__ws.filter((w) => w.url.includes('/api/youtube/ws')).length, open: window.__ws.filter((w) => w.url.includes('/api/youtube/ws') && w.readyState <= 1).length }));
  ok('YouTube legacy: a silent dead socket is noticed and replaced, one open', r.n >= 2 && r.open === 1, JSON.stringify(r));
  for (let i = 0; i < 6; i++) {
    await E(pg, () => window.__ws.filter((w) => w.url.includes('/api/youtube/ws') && w.readyState <= 1).forEach((w) => w.die()));
    await pg.clock.runFor(40000);
  }
  r = await E(pg, () => window.__ws.filter((w) => w.url.includes('/api/youtube/ws') && w.readyState <= 1).length);
  ok('YouTube legacy: keeps reconnecting through repeated drops, one socket at a time', r === 1, `${r} open`);
  await pg.close();

  // 9a4. Legacy relay: a channel the site doesn't allow: one notice, then no more reconnecting.
  pg = await open('ytlegacy=@other&fade=0', { fakeWs: true, clock: true });
  await pg.clock.runFor(1000);
  await E(pg, () => {
    const w = window.__ws.filter((x) => x.url.includes('/api/youtube/ws'))[0];
    w.recv(JSON.stringify({ type: 'status', state: 'notallowed' }));
    w.close();
  });
  await pg.clock.runFor(5 * 60 * 1000);
  r = await E(pg, () => ({ n: window.__ws.filter((w) => w.url.includes('/api/youtube/ws')).length, notice: [...document.querySelectorAll('.msg.notice')].map((n) => n.textContent).join('|') }));
  ok('YouTube legacy: a refused channel shows one notice and stops reconnecting', r.n === 1 && /owner's channels/.test(r.notice), JSON.stringify(r));
  await pg.close();

  // 9b. Network down when the overlay starts: emotes, badges, Kick chat and 7TV users fill in once it's back.
  let netUp = false;
  let gqlCalls = 0;
  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  pg = await open('twitch=chan&kick=kchan', { fakeWs: true, clock: true, setup: async (p) => {
    await p.route(/7tv\.io\/v3\/emote-sets\/global/, (route) => netUp ? json(route, { id: 'g', emotes: [{ id: 'e1', name: 'GlobalOne', data: { host: { url: '/img/twitch.svg#' } } }] }) : route.abort());
    await p.route(/kick\.com\/api\/v2\/channels\/|\/api\/kick\/kchan/, (route) => netUp ? json(route, { id: 2, user_id: 3, chatroom: { id: 1 } }) : route.abort());
    await p.route(/\/api\/kick\/token/, (route) => json(route, { token: 't' }));
    await p.route(/api\.ivr\.fi\/v2\/twitch\/badges\/global/, (route) => netUp ? json(route, [{ set_id: 'testbadge', versions: [{ id: '1', title: 'Test', image_url_1x: '/img/twitch.svg', image_url_2x: '/img/twitch.svg', image_url_4x: '/img/twitch.svg' }] }]) : route.abort());
    await p.route(/7tv\.io\/v4\/gql/, (route) => { gqlCalls++; netUp ? json(route, { data: { users: {} } }) : route.abort(); });
  } });
  // Small steps, so real network replies land between timers (a 15s request timeout must not beat them).
  const step = async (ms) => { for (let t = 0; t < ms; t += 1000) { await pg.clock.runFor(1000); await pg.waitForTimeout(15); } };
  await step(3000);
  r = await E(pg, () => {
    window.__ws.filter((w) => w.url.includes('twitch')).forEach((w) => w.recv('@room-id=1 :tmi.twitch.tv ROOMSTATE #chan\r\n'));
    T.msg(77, 'early', 'first try');
    return { kick: window.__ws.filter((w) => w.url.includes('/api/kick/ws')).length };
  });
  await step(2000);
  const gqlDown = gqlCalls;
  netUp = true;
  await step(30000);
  r = await E(pg, (before) => {
    T.feed('@badges=testbadge/1;id=nb1;user-id=78;display-name=later :later!x@x PRIVMSG #chan :GlobalOne');
    const row = T.rows().pop();
    return { before, kick: window.__ws.filter((w) => w.url.includes('/api/kick/ws')).length, emote: !!row?.querySelector('img.emote'), badge: !!row?.querySelector('img.badge') };
  }, r.kick);
  ok('Network down at start: Kick chat connects once the lookup works', r.before === 0 && r.kick >= 1, `${r.before} -> ${r.kick} sockets`);
  ok('Network down at start: 7TV global emotes load later', r.emote);
  ok('Network down at start: Twitch badges load later', r.badge);
  await step(1000); // the lookup for 'later' goes out
  const gqlBefore = gqlCalls;
  await E(pg, () => { T.msg(77, 'early', 'second'); });
  await step(1000);
  const gqlSoon = gqlCalls;
  await step(61000);
  await E(pg, () => { T.msg(77, 'early', 'third'); });
  await step(1000);
  ok('7TV: a failed user lookup is tried again on a later message, not every message', gqlDown >= 1 && gqlSoon === gqlBefore && gqlCalls === gqlSoon + 1, `calls: ${gqlDown} while down, ${gqlSoon - gqlBefore} on a message soon after, ${gqlCalls - gqlSoon} a minute later`);
  // BTTV live updates: a socket that stays silent for 10 minutes is replaced, leaving one open.
  r = await E(pg, () => window.__ws.filter((w) => w.url.includes('betterttv')).length);
  await step(11 * 60 * 1000);
  r = await E(pg, (before) => ({ before, after: window.__ws.filter((w) => w.url.includes('betterttv')).length, open: window.__ws.filter((w) => w.url.includes('betterttv') && w.readyState <= 1).length }), r);
  ok('BTTV: a silent live-update socket is replaced', r.before >= 1 && r.after > r.before && r.open === 1, `${r.before} -> ${r.after} sockets, ${r.open} open`);
  await pg.close();

  // 10. Long run: 40,000 messages with deletes, bans, combos and events; memory stays flat.
  pg = await open('twitch=x&fade=0');
  r = await E(pg, async () => {
    const snap = () => ({ nodes: document.getElementsByTagName('*').length, heap: performance.memory?.usedJSHeapSize || 0 });
    let i = 0;
    const round = async (n) => {
      for (let k = 0; k < n; k++, i++) {
        const u = i % 5000;
        const id = T.msg(u, 'u' + u, i % 7 ? `talking ${i}` : 'Kappa', { emotes: i % 7 ? '' : '25:0-4' });
        if (i % 11 === 0) T.feed(`@target-msg-id=${id} :tmi.twitch.tv CLEARMSG #c :x`);
        if (i % 97 === 0) T.feed(`@target-user-id=${u} :tmi.twitch.tv CLEARCHAT #c :x`);
        if (i % 50 === 0) T.feed(`@msg-id=sub;system-msg=sub\\s${i};id=s${i};user-id=${u};room-id=1 :tmi.twitch.tv USERNOTICE #c`);
        if (i % 13 === 0) T.kmsg(u, 'k' + u, `kick ${i}`);
      }
      await T.wait(50);
    };
    await round(5000);
    if (window.gc) window.gc();
    const a = snap();
    for (let j = 0; j < 7; j++) await round(5000);
    if (window.gc) window.gc();
    const b = snap();
    return { a, b };
  });
  ok('Long run (40k messages): DOM stays the same size', r.b.nodes <= r.a.nodes * 1.3 + 50, `${r.a.nodes} -> ${r.b.nodes} nodes`);
  ok('Long run: JS heap doesn\'t keep growing', !r.a.heap || r.b.heap < r.a.heap * 1.6 + 5e6, `${(r.a.heap / 1e6).toFixed(1)}MB -> ${(r.b.heap / 1e6).toFixed(1)}MB`);
  await pg.close();

  // 10b. Finished combos are let go even when nobody is ever deleted or banned.
  pg = await open('fade=0');
  {
    const cdp = await pg.context().newCDPSession(pg);
    const nodes = async () => { await cdp.send('HeapProfiler.collectGarbage'); return (await cdp.send('Memory.getDOMCounters')).nodes; };
    const run = () => E(pg, async () => {
      for (let i = 0; i < 300; i++) { T.msg(1, 'a', 'Kappa', { emotes: '25:0-4' }); T.msg(2, 'b', 'Kappa', { emotes: '25:0-4' }); T.msg(3, 'c', 'text'); }
      await T.wait(400);
    });
    await run(); const n1 = await nodes();
    await run(); const n2 = await nodes();
    ok('Long run: old combos are not kept in memory', n2 < n1 + 1000, `${n1} -> ${n2} nodes`);
  }
  await pg.close();

  // 11. Emote wall under a flood.
  pg = await browser.newPage({ viewport: { width: 800, height: 600 } });
  pg.on('pageerror', (e) => errors.push('emotewall: ' + e.message));
  await pg.route((u) => !u.href.startsWith(BASE), (rt) => rt.abort());
  await pg.goto(`${BASE}/emotewall.html?twitch=x`);
  await pg.waitForTimeout(300);
  r = await E(pg, async () => {
    const tw = await import('/js/twitch.js');
    for (let i = 0; i < 3000; i++) tw.feedTwitchLine(`@id=w${i};user-id=${i};emotes=25:0-4,6-10,12-16 :u!u@u PRIVMSG #c :Kappa Kappa Kappa`);
    await new Promise((r) => setTimeout(r, 300));
    return document.querySelectorAll('.floater').length;
  });
  ok('Emote wall: 3,000 emote messages keep floaters capped at maxemotes', r > 0 && r <= 60, `${r} floaters`);
  await pg.close();

  // 12. Emote combos overlay under a flood of different emotes and people.
  pg = await browser.newPage({ viewport: { width: 500, height: 300 } });
  pg.on('pageerror', (e) => errors.push('combos: ' + e.message));
  await pg.route((u) => !u.href.startsWith(BASE), (rt) => rt.abort());
  await pg.goto(`${BASE}/combos.html?twitch=x&within=1&stay=1`);
  await pg.waitForTimeout(300);
  r = await E(pg, async () => {
    const tw = await import('/js/twitch.js');
    const t0 = performance.now();
    for (let i = 0; i < 20000; i++) tw.feedTwitchLine(`@id=f${i};user-id=${i};emotes=${i % 2 ? 25 : 100000 + i}:0-4 :u!u@u PRIVMSG #c :Kappa`);
    const ms = performance.now() - t0;
    const rows = document.querySelectorAll('.combo').length;
    const count = document.querySelector('.combo-count')?.textContent;
    await new Promise((r) => setTimeout(r, 2200));
    return { ms, rows, count, left: document.querySelectorAll('#combos > *').length };
  });
  ok('Emote combos: 20,000 messages make one combo, which then goes away', r.rows === 1 && r.count === '×10000' && r.left === 0, JSON.stringify(r));
  await pg.close();

  ok('No page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  ok('No console errors', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' | '));
  await browser.close();
  const pass = results.filter((x) => x.pass).length;
  console.log(`${pass}/${results.length} passed`);
  process.exit(pass === results.length ? 0 : 1);
})();
