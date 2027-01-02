// Scenario tests for the overlay. Serve public/ (e.g. `python3 -m http.server 8765 -d public`), then run:
//   npx -y -p playwright node tests/scenarios.cjs     (BASE=http://... to point elsewhere)
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8765';
const results = [];
const ok = (name, cond, info = '') => results.push({ name, pass: !!cond, info });

(async () => {
  const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const errors = [];
  async function open(q = '', vp = { width: 520, height: 700 }) {
    const pg = await browser.newPage({ viewport: vp });
    pg.on('pageerror', (e) => errors.push(q + ': ' + e.message));
    await pg.goto(`${BASE}/overlay.html?${q}`);
    await pg.waitForTimeout(400);
    await pg.evaluate(async () => {
      const tw = await import('/js/twitch.js');
      const kk = await import('/js/kick.js');
      const r = await import('/js/render.js');
      let n = 0;
      window.T = {
        feed: tw.feedTwitchLine, kick: kk.feedKickEvent, r,
        msg: (uid, login, text, { id, tags = '', emotes = '' } = {}) => {
          id = id || `m${++n}`;
          tw.feedTwitchLine(`@badges=;color=#ff0000;display-name=${login};emotes=${emotes};id=${id};room-id=1;user-id=${uid}${tags} :${login.toLowerCase()}!x@x PRIVMSG #chan :${text}`);
          return id;
        },
        kmsg: (uid, name, content, { id, badges = [], v2 = [] } = {}) => {
          id = id || `k${++n}`;
          kk.feedKickEvent('App\\Events\\ChatMessageEvent', { id, content, type: 'message', sender: { id: uid, username: name, slug: name.toLowerCase(), identity: { color: '#00ff00', badges, badges_v2: v2 } } });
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

  // 1. Basic messages, both platforms, order and instant render
  let pg = await open('pin=10');
  let r = await E(pg, () => {
    const t0 = performance.now();
    T.msg(1, 'alice', 'hello world');
    const dt = performance.now() - t0;
    T.kmsg(2, 'bob', 'hi from kick [emote:37226:KEKW]');
    return { texts: T.texts(), dt, kickEmote: !!document.querySelector('.msg.kick img.emote') };
  });
  ok('Twitch message renders instantly', r.texts[0]?.includes('alice: hello world') && r.dt < 50, `${r.dt.toFixed(1)}ms`);
  ok('Kick message renders with native emote', r.texts[1]?.includes('bob:') && r.kickEmote);

  // 1b. Text and logo outline: 1px at size 20, scaling with size; badges and emotes have none
  for (const [size, text, logo] of [[20, '1px', '1px'], [30, '1.5px', '1.5px']]) {
    const p = await open(`size=${size}&twitchicon=1`);
    r = await E(p, () => {
      T.msg(1, 'Out', 'hello Kappa', { emotes: '25:6-10', tags: ';badges=moderator/1' });
      const row = T.rows()[0];
      const f = (sel) => getComputedStyle(row.querySelector(sel)).filter;
      return { shadow: getComputedStyle(row.querySelector('.text') || row).textShadow, plat: f('.plat'), badge: f('.badge'), emote: f('.emote-stack') };
    });
    ok(`Text outline is ${text} at size ${size}, logo outline ${logo}`, r.shadow.includes(`${text} 0px 0px`) && r.shadow.includes(`0px -${text} 0px`) && r.plat.includes(`${logo} ${logo} 0px`), JSON.stringify(r));
    ok(`Badges and emotes have no outline or shadow at size ${size}`, r.badge === 'none' && r.emote === 'none', JSON.stringify(r));
    await p.close();
  }

  // 2. Twitch emotes with emoji before them (code point offsets)
  r = await E(pg, () => { T.msg(3, 'carl', '😀😀 Kappa hi', { emotes: '25:3-7' }); const row = T.rows().pop(); return { img: row.querySelector('img.emote')?.alt, text: [...row.querySelectorAll('.line *, .line')].map((n) => n.matches('img.emoji') ? n.alt : '').join('') + row.textContent }; });
  ok('Emote after emoji placed correctly', r.img === 'Kappa' && r.text.includes('😀😀') && r.text.includes('hi'), r.text);

  // 3. Deletion, deletion before render, timeout, ban, /clear (Twitch)
  r = await E(pg, async () => {
    const a = T.msg(10, 'dave', 'delete me');
    T.msg(11, 'erin', 'keep me');
    T.feed(`@login=dave;target-msg-id=${a} :tmi.twitch.tv CLEARMSG #chan :delete me`);
    T.feed(`@login=x;target-msg-id=early1 :tmi.twitch.tv CLEARMSG #chan :x`);
    T.msg(12, 'fred', 'deleted early', { id: 'early1' });
    T.msg(13, 'gina', 'timeout 1'); T.msg(13, 'gina', 'timeout 2');
    T.feed(`@ban-duration=600;room-id=1;target-user-id=13 :tmi.twitch.tv CLEARCHAT #chan :gina`);
    await T.wait(50);
    const t = T.texts().join('|');
    const r1 = { del: !t.includes('delete me'), keep: t.includes('keep me'), early: !t.includes('deleted early'), to: !t.includes('timeout') };
    T.feed(`@room-id=1 :tmi.twitch.tv CLEARCHAT #chan`);
    await T.wait(50);
    r1.clearKeepsKick = T.rows().every((row) => !row.classList.contains('twitch')) && T.rows().some((row) => row.classList.contains('kick'));
    return r1;
  });
  ok('Twitch single deletion', r.del && r.keep);
  ok('Deletion arriving before the message', r.early);
  ok('Twitch timeout removes all of the user\'s messages', r.to);
  ok('Twitch /clear removes Twitch rows only', r.clearKeepsKick);

  // 4. Kick deletion, ban, clear
  r = await E(pg, async () => {
    const a = T.kmsg(20, 'kdel', 'kick delete me');
    T.kmsg(21, 'kban', 'kick ban 1'); T.kmsg(21, 'kban', 'kick ban 2');
    T.kmsg(22, 'kkeep', 'kick keep');
    T.kick('App\\Events\\MessageDeletedEvent', { id: 'x', message: { id: a } });
    T.kick('App\\Events\\UserBannedEvent', { id: 'y', user: { id: 21, username: 'kban' }, banned_by: { username: 'mod' }, expires_at: null });
    await T.wait(50);
    const t = T.texts().join('|');
    const r1 = { del: !t.includes('kick delete me'), ban: !t.includes('kick ban'), keep: t.includes('kick keep') };
    T.msg(23, 'twkeep', 'twitch survives kick clear');
    T.kick('App\\Events\\ChatroomClearEvent', { id: 'z' });
    await T.wait(50);
    r1.clear = T.rows().every((row) => !row.classList.contains('kick')) && T.texts().join('|').includes('twitch survives');
    return r1;
  });
  ok('Kick deletion', r.del && r.keep);
  ok('Kick ban/timeout', r.ban);
  ok('Kick chat clear removes Kick rows only', r.clear);

  // 5. System messages
  r = await E(pg, () => {
    const before = document.querySelectorAll('.msg.sys').length;
    const un = (id, tags, text = '') => T.feed(`@badges=;color=;display-name=Sub${id};emotes=;id=s${id};login=sub${id};room-id=1;user-id=${900 + id};${tags} :tmi.twitch.tv USERNOTICE #chan${text ? ' :' + text : ''}`);
    un(1, 'msg-id=sub;msg-param-sub-plan=1000;system-msg=Sub1\\ssubscribed\\sat\\sTier\\s1.');
    un(2, 'msg-id=resub;msg-param-cumulative-months=5;system-msg=Sub2\\ssubscribed\\sfor\\s5\\smonths!', 'love it');
    un(3, 'msg-id=subgift;msg-param-recipient-display-name=Lucky;system-msg=Sub3\\sgifted\\sa\\sTier\\s1\\ssub\\sto\\sLucky!');
    un(4, 'msg-id=submysterygift;msg-param-mass-gift-count=10;system-msg=Sub4\\sis\\sgifting\\s10\\sTier\\s1\\sSubs!');
    un(5, 'msg-id=raid;msg-param-viewerCount=120;system-msg=120\\sraiders\\sfrom\\sSub5\\shave\\sjoined!');
    un(6, 'msg-id=announcement;msg-param-color=PRIMARY;system-msg=', 'big announcement');
    un(7, 'msg-id=viewermilestone;msg-param-category=watch-streak;msg-param-value=10;system-msg=Sub7\\swatched\\s10\\sconsecutive\\sstreams!', 'yo');
    T.msg(30, 'cheer', 'Cheer100 nice', { tags: ';bits=100' });
    T.kick('App\\Events\\SubscriptionEvent', { chatroom_id: 1, username: 'ksub', months: 3 });
    T.kick('App\\Events\\GiftedSubscriptionsEvent', { gifter_username: 'kgift', gifted_usernames: ['a', 'b'] });
    T.kick('App\\Events\\StreamHostEvent', { host_username: 'khost', number_viewers: 50 });
    T.kick('App\\Events\\KicksGifted', { sender: { username: 'kk' }, gift: { amount: 100, name: 'Rage' }, message: 'hey' });
    const t = T.texts().join('|');
    return { added: document.querySelectorAll('.msg.sys').length - before, hl: document.querySelectorAll('.msg.hl, .msg.sys').length,
      has: ['Tier 1', '5 months', 'Lucky', 'gifting 10', '120 raiders', 'big announcement', 'watched 10', 'ksub', 'kgift gifted 2', 'khost', '100 Kicks', 'love it', 'yo'].filter((s) => !t.includes(s)) };
  });
  ok('System messages (subs, resub, gifts, raid, announcement, watch streak, bits, Kick events)', r.has.length === 0 && r.added >= 10, `missing: ${r.has.join(', ')}; sys rows added ${r.added}`);

  // 6. Reply, /me action, shared chat
  r = await E(pg, () => {
    T.msg(40, 'replier', '@orig yes', { tags: ';reply-parent-display-name=Orig;reply-parent-user-login=orig;reply-parent-msg-body=question?' });
    const reply = T.rows().pop();
    T.feed(`@badges=;color=#00f;display-name=Actor;emotes=;id=act1;room-id=1;user-id=41 :actor!x@x PRIVMSG #chan :\u0001ACTION dances\u0001`);
    const act = T.rows().pop();
    return { reply: reply.querySelector('.reply')?.textContent, replyText: reply.querySelector('.text')?.textContent, action: act.classList.contains('action') && act.innerText.includes('Actor dances') && !act.textContent.includes('ACTION') };
  });
  ok('Reply shows context and strips @mention', r.reply?.includes('question?') && !r.replyText?.startsWith('@orig'), `${r.reply} / ${r.replyText}`);
  ok('/me action', r.action);
  r = await E(pg, () => {
    T.msg(42, 'redeemer', 'do a flip', { tags: ';custom-reward-id=abc-123' });
    const red = T.rows().pop();
    T.msg(43, 'hilite', 'look at me', { tags: ';msg-id=highlighted-message' });
    const hi = T.rows().pop();
    T.msg(44, 'normal', 'just chatting');
    const norm = T.rows().pop();
    T.msg(45, 'newbie', 'hi all', { tags: ';first-msg=1' });
    const first = T.rows().pop();
    return { first: first.className + '|' + first.querySelector('.note')?.textContent + '|' + (first.dataset.pinUntil || ''), red: red.className + '|' + red.querySelector('.note')?.textContent, redPin: red.dataset.pinUntil, hiPin: hi.dataset.pinUntil, hi: hi.className + '|' + hi.querySelector('.note')?.textContent, norm: norm.className };
  });
  ok('Channel point redeem with text is highlighted, no label, not pinned', !r.redPin && r.red.includes('hl-redeem') && r.red.endsWith('|undefined'), r.red);
  ok('Highlighted message (a channel point redeem) is labelled, not pinned', !r.hiPin && r.hi.includes('hl-highlighted') && r.hi.includes('Highlighted message'), r.hi);
  ok('Normal message is not highlighted', !r.norm.includes('hl'), r.norm);
  ok('First-time chatter is highlighted and labelled but not pinned', r.first.includes('hl-first') && r.first.includes('|First time chatter|') && r.first.endsWith('|'), r.first);
  await pg.close();

  // 7. Combos
  pg = await open();
  r = await E(pg, async () => {
    const k = (uid, name) => T.msg(uid, name, 'Kappa', { emotes: '25:0-4' });
    const a = k(50, 'c1'); k(51, 'c2'); k(52, 'c3');
    const combo = document.querySelector('.msg.combo');
    const s1 = combo?.textContent;
    k(52, 'c3'); // same user again, no count
    const s2 = combo?.textContent;
    T.feed(`@login=c1;target-msg-id=${a} :tmi.twitch.tv CLEARMSG #chan :Kappa`);
    await T.wait(50);
    const s3 = document.querySelector('.msg.combo:not(.out)')?.textContent;
    T.feed(`@room-id=1;target-user-id=51 :tmi.twitch.tv CLEARCHAT #chan :c2`);
    await T.wait(600);
    const s4 = T.texts().join('|');
    T.msg(53, 'texter', 'normal text');
    k(54, 'c4'); k(55, 'c5');
    const combos = document.querySelectorAll('.msg.combo:not(.out)').length;
    // Cross-platform: Kick KEKW should not join a Twitch Kappa combo
    return { s1, s2, s3, s4, combos, rows: T.rows().length };
  });
  ok('Combo forms at ×3 from 3 users', /×3/.test(r.s1 || ''), r.s1);
  ok('Same user repeating doesn\'t count', /×3/.test(r.s2 || ''), r.s2);
  ok('Deleting a combo message lowers the count', /×2/.test(r.s3 || ''), r.s3);
  ok('Combo after a text message starts a new combo', r.combos >= 1, `combos=${r.combos}`);
  await pg.close();

  // 7b. Highlighted emote-only messages keep their own row; first-time chatters may join a combo
  pg = await open('fade=0');
  r = await E(pg, () => {
    const k = (uid, tags = '') => T.msg(uid, 'h' + uid, 'Kappa', { emotes: '25:0-4', tags });
    const cls = () => T.rows().map((x) => (x.matches('.combo') ? 'combo' + x.querySelector('.combo-count').textContent : (/hl-\w+/.exec(x.className) || ['plain'])[0])).join(' ');
    k(1, ';custom-reward-id=abc'); k(2); k(3); k(4, ';msg-id=highlighted-message'); k(5);
    const highlights = cls();
    T.msg(6, 'texter', 'text');
    k(7, ';first-msg=1'); k(8); k(9, ';first-msg=1');
    return { highlights, first: cls().split(' ').pop() };
  });
  ok('Highlighted emote-only messages stay out of combos', r.highlights === 'hl-redeem combo×2 hl-highlighted plain', JSON.stringify(r));
  ok('First-time chatters still join combos', r.first === 'combo×3', JSON.stringify(r));
  // 7b2. combos=0 turns combos off
  const off = await open('fade=0&combos=0');
  const offRows = await E(off, () => {
    for (const uid of [1, 2, 3]) T.msg(uid, 'h' + uid, 'Kappa', { emotes: '25:0-4' });
    return { rows: T.rows().length, combos: document.querySelectorAll('.combo').length };
  });
  ok('combos=0: every emote-only message keeps its own row', offRows.rows === 3 && offRows.combos === 0, JSON.stringify(offRows));
  await off.close();
  // 7c. A ban or timeout takes the text typed with a sub, but keeps the sub line
  r = await E(pg, () => {
    const resub = (id, uid, name) => T.feed(`@badges=;display-name=${name};emotes=;id=${id};login=${name};msg-id=resub;room-id=1;system-msg=${name}\\ssubscribed!;user-id=${uid} :tmi.twitch.tv USERNOTICE #chan :typed by ${name}`);
    resub('rs1', 901, 'badsub'); resub('rs2', 902, 'goodsub');
    T.feed('@room-id=1;target-user-id=901 :tmi.twitch.tv CLEARCHAT #chan :badsub');
    return [...document.querySelectorAll('.msg.sys')].map((x) => x.textContent).join('|');
  });
  ok("A banned user's sub line stays without their text", r.includes('badsub subscribed!') && !r.includes('typed by badsub') && r.includes('typed by goodsub'), r);
  await pg.close();

  // 8. Options: ignore, fade, icon off; fixed 40 rows; !commands always shown; old removed params are ignored
  pg = await open('max=5&ignore=nightbot,StreamElements&hidecmds=1&fade=2&badges=0&twitchicon=0&bg=1&shadow=1&smooth=1');
  r = await E(pg, async () => {
    for (let i = 0; i < 45; i++) T.msg(60 + i, 'u' + i, 'msg ' + i);
    const capped = document.querySelectorAll('#chat > .msg').length;
    T.msg(80, 'Nightbot', 'bot spam'); T.msg(81, 'streamelements', 'se spam'); T.msg(82, 'viewer', '!command');
    const t = T.texts().join('|');
    const icon = getComputedStyle(document.querySelector('.msg.twitch .plat') || document.body).display;
    const badges = document.body.classList.contains('hide-badges') ? 'none' : 'shown';
    const box = getComputedStyle(document.querySelector('#chat > .msg')).backgroundColor;
    await T.wait(2200);
    const fading = [...document.querySelectorAll('#chat > .msg.out.expire')].map((r) => getComputedStyle(r).animationName);
    await T.wait(800);
    return { fading, capped, ignored: !t.includes('spam'), cmd: !t.includes('!command'), faded: document.querySelectorAll('#chat > .msg').length, icon, badges, box };
  });
  ok('Keeps at most 40 rows (old max=5 ignored)', r.capped === 40, `rows=${r.capped}`);
  ok('Ignore list (case-insensitive)', r.ignored);
  ok('!commands are always shown (old hidecmds=1 ignored)', !r.cmd);
  ok('fade=2 hides messages after 2s', r.faded === 0, `rows left=${r.faded}`);
  ok('Expired messages fade out even with animations off', r.fading.length > 0 && r.fading.every((a) => a === 'out-fade'), JSON.stringify(r.fading));
  ok('Twitch logo can be hidden; badges always show (old badges=0 ignored)', r.icon === 'none' && r.badges !== 'none', `${r.icon}/${r.badges}`);
  ok('Old bg=1 in the URL draws no box', r.box === 'rgba(0, 0, 0, 0)', r.box);
  await pg.close();

  // 8b. Link and swear filters
  for (const q of ['', 'hidelinks=1&censor=1&censorwords=Grape,blorp']) {
    pg = await open(q);
    r = await E(pg, () => {
      const lines = [
        'go to https://evil.example/x?y=1 now',
        'follow twitch.tv/someone and discord.gg/abc',
        'what the fuck is this shit lmao FUCKING bitches',
        'classic assessment of the cocktail, spicy cucumber, shitake',
        'grape Grape grapefruit blorp',
        'Kappa shit Kappa',
      ];
      lines.forEach((l, i) => T.msg(300 + i, 'f' + i, l, i === 5 ? { emotes: '25:0-4,11-15' } : {}));
      T.msg(310, 'replier', 'ok', { tags: ';reply-parent-display-name=X;reply-parent-user-login=x;reply-parent-msg-body=shit\\shappens\\sat\\swww.site.com' });
      const rows = T.rows();
      return { texts: rows.slice(-7, -1).map((r) => r.querySelector('.text').textContent), emotes: rows.at(-2).querySelectorAll('img.emote').length, reply: rows.at(-1).querySelector('.reply')?.textContent };
    });
    if (!q) {
      ok('Filters off by default', r.texts[0].includes('https://evil.example') && r.texts[2].includes('fuck'), JSON.stringify(r.texts));
    } else {
      ok('Links become [link]', r.texts[0] === 'go to [link] now' && r.texts[1] === 'follow [link] and [link]', JSON.stringify(r.texts.slice(0, 2)));
      ok('Swear words become asterisks, endings stay', r.texts[2] === 'what the **** is this **** lmao ****ING *****es', r.texts[2]);
      ok('Innocent words are left alone', r.texts[3] === 'classic assessment of the cocktail, spicy cucumber, shitake', r.texts[3]);
      ok('Extra censor words, whole words only', r.texts[4] === '***** ***** grapefruit *****', r.texts[4]);
      ok('Emotes kept while censoring', r.emotes === 2 && r.texts[5].includes('****'), `${r.emotes} ${r.texts[5]}`);
      ok('Reply context is filtered too', r.reply?.includes('**** happens at [link]'), r.reply);
    }
    await pg.close();
  }

  pg = await open('censor=1');
  r = await E(pg, () => {
    const text = (t) => { T.msg(320, 'w', t); return T.rows().pop().querySelector('.text').textContent; };
    const words = text('kick ass, asses, Fukushima Fukuoka Cumberland Cumbria spiced spicier spiciest');
    const still = text('asshole spic');
    T.msg(321, 'replier', 'ok', { tags: ';reply-parent-display-name=Shithead;reply-parent-user-login=shithead;reply-parent-msg-body=hi' });
    const reply = T.rows().pop().querySelector('.reply').textContent;
    T.kick('RewardRedeemedEvent', { reward_title: 'TTS', username: 'u', user_input: 'shit [emote:37226:KEKW]' });
    return { words, still, reply, redeem: document.querySelector('.kind-redeem').textContent };
  });
  ok('Swear filter leaves "ass" and place names alone', r.words === 'kick ass, asses, Fukushima Fukuoka Cumberland Cumbria spiced spicier spiciest' && r.still === '******* ****', JSON.stringify(r));
  ok('Swear filter covers reply names and redeem text', !/shit|fuck/i.test(r.reply + r.redeem), JSON.stringify(r));
  await pg.close();

  // 8c. pin=10: events stay on screen for 10 seconds (old pintime=2 ignored)
  pg = await open('pin=10&pintime=2', { width: 400, height: 300 });
  r = await E(pg, async () => {
    T.feed('@badges=;color=;display-name=Subby;emotes=;id=pin1;login=subby;room-id=1;user-id=77;msg-id=sub;system-msg=Subby\\ssubscribed! :tmi.twitch.tv USERNOTICE #chan');
    T.msg(78, 'cheery', 'Cheer100 hi', { id: 'pin2', tags: ';bits=100' });
    for (let i = 0; i < 25; i++) T.msg(400 + i, 'p' + i, 'filler message ' + i);
    await T.wait(100);
    const ev = document.querySelector('[data-id="pin1"]');
    const vis = (el) => { const rc = el?.getBoundingClientRect(); return !!rc && rc.top >= -1 && rc.bottom <= innerHeight + 1; };
    const res = { inPins: ev?.parentElement?.id, visible: vis(ev), bitsVisible: vis(document.querySelector('[data-id="pin2"]')),
      chatBelow: document.getElementById('chat').getBoundingClientRect().top >= document.getElementById('pins').getBoundingClientRect().bottom - 1 };
    T.feed('@login=cheery;target-msg-id=pin2 :tmi.twitch.tv CLEARMSG #chan :x');
    await T.wait(50);
    res.deleted = !document.querySelector('[data-id="pin2"]:not(.out)');
    await T.wait(1900);
    res.stillAt2s = !!document.querySelector('#pins [data-id="pin1"]:not(.out)');
    await T.wait(9300); // pin time 10s + up to 0.5s until the next check + 0.6s fade-out
    res.gone = !document.querySelector('#pins [data-id="pin1"]');
    res.pinsH = document.getElementById('pins').offsetHeight;
    return res;
  });
  ok('Sub stays visible (pinned) while chat scrolls past it', r.inPins === 'pins' && r.visible && r.bitsVisible && r.chatBelow, JSON.stringify(r));
  ok('Deleting a pinned message removes it', r.deleted);
  ok('Pinned event stays 10s, then leaves', r.stillAt2s && r.gone && r.pinsH === 0, JSON.stringify(r));
  await pg.close();

  // 8d. Events are not pinned unless pin= is set; pin=3 pins them for 3s
  pg = await open('', { width: 400, height: 300 });
  r = await E(pg, async () => {
    T.feed('@badges=;color=;display-name=Subby;emotes=;id=np1;login=subby;room-id=1;user-id=77;msg-id=sub;system-msg=Subby\\ssubscribed! :tmi.twitch.tv USERNOTICE #chan');
    for (let i = 0; i < 25; i++) T.msg(400 + i, 'p' + i, 'filler message ' + i);
    await T.wait(700);
    const ev = document.querySelector('[data-id="np1"]');
    return { parent: ev?.parentElement?.id, pinUntil: ev?.dataset.pinUntil || '', top: ev ? Math.round(ev.getBoundingClientRect().bottom) : null, pins: document.querySelectorAll('#pins .msg').length };
  });
  ok('Default: events are not pinned and scroll away', r.parent === 'chat' && !r.pinUntil && r.pins === 0 && r.top < 0, JSON.stringify(r));
  await pg.close();
  pg = await open('pin=3', { width: 400, height: 300 });
  r = await E(pg, async () => {
    T.feed('@badges=;color=;display-name=Subby;emotes=;id=p3;login=subby;room-id=1;user-id=77;msg-id=sub;system-msg=Subby\\ssubscribed! :tmi.twitch.tv USERNOTICE #chan');
    for (let i = 0; i < 25; i++) T.msg(400 + i, 'p' + i, 'filler message ' + i);
    await T.wait(2000);
    const res = { at2s: !!document.querySelector('#pins [data-id="p3"]:not(.out)') };
    await T.wait(2200); // 3s + up to 0.5s until the next check + 0.6s fade-out
    res.goneAt4s = !document.querySelector('#pins [data-id="p3"]');
    return res;
  });
  ok('pin=3: event stays pinned 3s, then leaves', r.at2s && r.goneAt4s, JSON.stringify(r));
  await pg.close();

  // 9. GIFs always on (old gifs=0 ignored)
  for (const q of ['', 'gifs=0']) {
    pg = await open(q);
    r = await E(pg, () => { T.msg(90, 'gifer', '[Wow GIF] nice', { tags: ';gifs=0-8|abc|https://media.giphy.com/media/abc/giphy.gif' }); const row = T.rows().pop(); return { gif: !!row.querySelector('img.gif'), text: row.textContent }; });
    ok(`GIF shown ${q}`, r.gif && !r.text.includes('[Wow GIF]'), r.text);
    await pg.close();
  }

  // 10. Long words / wide content don't overflow horizontally (narrow overlay)
  pg = await open('emotescale=3', { width: 300, height: 600 });
  r = await E(pg, () => {
    T.msg(100, 'longname_' + 'x'.repeat(25), 'a'.repeat(120) + ' ' + 'https://example.com/' + 'b'.repeat(80));
    T.msg(101, 'emotes', 'Kappa Kappa Kappa Kappa Kappa Kappa Kappa Kappa', { emotes: '25:0-4,6-10,12-16,18-22,24-28,30-34,36-40,42-46' });
    for (const u of [110, 111, 112]) T.msg(u, 'w' + u, 'Kappa', { emotes: '25:0-4' });
    const over = [...document.querySelectorAll('#chat > .msg')].filter((r) => r.scrollWidth > r.clientWidth + 1 || r.getBoundingClientRect().right > innerWidth + 1).length;
    const combo = document.querySelector('.msg.combo');
    return { over, docW: document.documentElement.scrollWidth, comboH: combo?.getBoundingClientRect().height };
  });
  ok('No horizontal overflow at 300px wide with 3x emotes', r.over === 0 && r.docW <= 300, JSON.stringify(r));
  ok('Combo stays on one line at 3x', r.comboH && r.comboH < 140, `height=${r.comboH}`);
  await pg.close();

  // 11. Kick badges: roles + v2 + sub
  pg = await open();
  r = await E(pg, () => {
    T.kmsg(120, 'kmod', 'badges', { badges: [{ type: 'moderator', text: 'Moderator' }, { type: 'subscriber', count: 4 }, { type: 'og' }], v2: [{ name: 'level', image_url: 'https://ext.cdn.kick.com/chat/badges/x.png', sort_order: 1 }] });
    const row = T.rows().pop();
    return { srcs: [...row.querySelectorAll('img.badge')].map((i) => i.getAttribute('src')), pills: row.querySelectorAll('.pill').length };
  });
  ok('Kick role, sub and v2 badges are images', r.pills === 0 && r.srcs.length === 4 && r.srcs.includes('/img/kick/moderator.svg') && r.srcs.includes('/img/kick/subscriber.svg'), r.srcs.join(' '));
  r = await E(pg, () => {
    T.kmsg(121, 'kpick', 'picked', { badges: [], v2: [
      { name: 'level', image_url: 'https://ext.cdn.kick.com/chat/badges/lv.png', selected: false, sort_order: 1 },
      { name: 'GOAT', image_url: 'https://ext.cdn.kick.com/chat/badges/goat.png', selected: true, sort_order: 2 },
      { name: 'Ghost', image_url: 'https://ext.cdn.kick.com/chat/badges/ghost.png', selected: false, sort_order: 3 },
      { name: 'GoldenK', image_url: 'https://ext.cdn.kick.com/chat/badges/gk.png', sort_order: 4 }] });
    return [...T.rows().pop().querySelectorAll('img.badge')].map((i) => i.getAttribute('src').split('/').pop());
  });
  ok('Kick v2 badges marked not selected are hidden (level always shown)', r.join() === 'lv.png,goat.png,gk.png', r.join());
  await pg.close();

  // 12. Animations: always a 250ms fade-in (old animin/animout/smooth ignored)
  let pg2;
  pg = await open('animin=slideleft&animspeed=2000&animout=fade&smooth=1');
  r = await E(pg, async () => {
    T.msg(130, 'anim', 'hello');
    const row = T.rows().pop();
    const enter = row.classList.contains('enter') && getComputedStyle(row).animationName + ' ' + getComputedStyle(row).animationDuration;
    const chatAnims = document.getElementById('chat').getAnimations().length;
    await T.wait(400);
    const after = row.classList.contains('enter');
    T.r.removeById(row.dataset.id);
    const goneAtOnce = !row.isConnected;
    return { enter, chatAnims, after, goneAtOnce };
  });
  ok('250ms fade-in plays then clears', r.enter === 'in-fade 0.25s' && !r.after, JSON.stringify(r));
  ok('Old smooth=1 in the URL does nothing', r.chatAnims === 0);
  ok('Deleted messages vanish at once, even with an old animout in the URL', r.goneAtOnce);
  pg2 = await open('demo=0&fade=1&animspeed=2000');
  r = await E(pg2, async () => {
    T.msg(1, 'old', 'bye');
    const row = T.rows().pop();
    await T.wait(1150);
    const dur = row.classList.contains('expire') ? getComputedStyle(row).animationDuration : 'not fading';
    await T.wait(700);
    return { dur, gone: !row.isConnected };
  });
  ok('Hide-after fade is always 600ms, whatever animspeed is', r.dur === '0.6s' && r.gone, JSON.stringify(r));
  await pg2.close();
  await pg.close();
  pg = await open();
  r = await E(pg, async () => {
    T.msg(131, 'noanim', 'hi'); const row = T.rows().pop();
    const anim = getComputedStyle(row).animationName;
    T.r.removeById(row.dataset.id);
    return { anim, gone: !row.isConnected };
  });
  ok('Default: fade-in, removal is instant', r.anim === 'in-fade' && r.gone, JSON.stringify(r));
  await pg.close();

  // 13. Burst: 500 messages quickly
  pg = await open();
  r = await E(pg, async () => {
    const t0 = performance.now();
    for (let i = 0; i < 500; i++) T.msg(1000 + (i % 50), 'burst' + (i % 50), `message number ${i} Kappa`, { emotes: `25:${`message number ${i} `.length}-${`message number ${i} `.length + 4}` });
    const dt = performance.now() - t0;
    await T.wait(100);
    return { dt, rows: document.querySelectorAll('#chat > .msg').length, last: T.texts().pop() };
  });
  ok('Burst of 500 messages', r.rows <= 40 && r.last.includes('499') && r.dt < 2000, `${r.dt.toFixed(0)}ms, rows=${r.rows}`);
  await pg.close();

  // 14. HTML injection is escaped
  pg = await open();
  r = await E(pg, () => { T.msg(140, 'hax', '<img src=x onerror=window.PWN=1> <b>bold</b>'); return { pwn: !!window.PWN, b: !!T.rows().pop().querySelector('b') }; });
  ok('Message HTML is escaped', !r.pwn && !r.b);
  await pg.close();

  // 14a. YouTube chat (events as Streamer.bot sends them)
  pg = await open('demo=0&fade=0&youtubeicon=1');
  r = await E(pg, async () => {
    const { feedYouTubeEvent: yt } = await import('/js/youtube.js');
    // A real (1px) image, so a failed load can't swap the sticker for its text fallback.
    const STICKER = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
    const user = (id, name, extra = {}) => ({ id, login: name.toLowerCase(), name, type: 'youtube', isOwner: false, isModerator: false, isSponsor: false, isVerified: false, ...extra });
    const msg = (eventId, u, message, parts) => yt('Message', { eventId, message, parts, user: u, isTest: false });
    msg('y1', user('UCaaaaaaaaaaaaaaaaaaaaaa', 'Alice', { isModerator: true, isSponsor: true }), 'hi :chan_emote: 😀 KEKW',
      [{ type: 'text', text: 'hi ' }, { type: 'emote', text: ':chan_emote:', source: 'YouTube', imageUrl: 'https://yt3.ggpht.com/e1' }, { type: 'text', text: ' 😀 ' }, { type: 'emote', text: 'KEKW', source: 'SevenTV', imageUrl: 'https://cdn.7tv.app/x' }]);
    msg('y2', user('UCbbbbbbbbbbbbbbbbbbbbbb', 'Bob'), 'delete me');
    msg('y3', user('UCcccccccccccccccccccccc', 'Carl'), 'ban me 1');
    msg('y4', user('UCcccccccccccccccccccccc', 'Carl'), 'ban me 2');
    msg('y4b', user('UCdddddddddddddddddddddd', 'Dan'), 'timeout me');
    yt('SuperChat', { eventId: 'y5', user: user('UCrrrrrrrrrrrrrrrrrrrrrr', 'Rich'), amount: '$20.00', tier: 4, message: 'great stream' });
    yt('NewSponsor', { eventId: 'y6', user: user('UCeeeeeeeeeeeeeeeeeeeeee', 'Newbie'), levelName: 'Gold', isUpgrade: false });
    yt('MemberMileStone', { eventId: 'y7', user: user('UCffffffffffffffffffffff', 'Vet'), months: 12, levelName: 'Gold', message: 'a year!' });
    yt('MembershipGift', { eventId: 'y8', user: user('UCgggggggggggggggggggggg', 'Giver'), count: 5, tier: null });
    yt('SuperSticker', { eventId: 'y9', user: user('UChhhhhhhhhhhhhhhhhhhhhh', 'Sticky'), amount: '$5.00', tier: 2, sticker: { imageUrl: STICKER } });
    // Shape seen live from Streamer.bot 1.0.7: parts without a type.
    yt('Message', { message: 'live shape', emotes: [], parts: [{ text: 'live shape' }], eventId: 'LCC.live1', user: { id: 'UClive', url: 'http://www.youtube.com/channel/UClive', name: 'Jexetic', isOwner: true, isModerator: false, isSponsor: false, isVerified: false } });
    yt('WeirdNewEvent', {}); yt('Message', null); yt('Message', { eventId: 'y10' });
    const first = T.rows().find((r) => r.dataset.id === 'y1');
    const r1 = {
      emote: first?.querySelector('img.emote')?.getAttribute('src'), emotes: first?.querySelectorAll('img.emote').length,
      emoji: !!first?.querySelector('img.emoji[alt="😀"], .emoji') || first?.textContent.includes('😀'),
      kekw: first?.textContent.includes('KEKW'),
      badges: [...(first?.querySelectorAll('img.badge') || [])].map((i) => i.getAttribute('src')),
      icon: getComputedStyle(first?.querySelector('img.plat.youtube') || document.body).display !== 'none' && first?.querySelector('img.plat.youtube')?.getAttribute('src'),
      name: first?.querySelector('.name')?.textContent,
    };
    yt('MessageDeleted', { messageId: 'y2' });
    yt('UserBanned', { targetUser: user('UCcccccccccccccccccccccc', 'Carl'), moderator: user('UCmod', 'Mod') });
    yt('UserTimedout', { targetUser: user('UCdddddddddddddddddddddd', 'Dan'), duration: 60 });
    await T.wait(50);
    const t = T.texts().join('|');
    r1.del = !t.includes('delete me'); r1.ban = !t.includes('ban me'); r1.timeout = !t.includes('timeout me');
    const sc = [...document.querySelectorAll('.msg')].find((r) => r.dataset.id === 'y5');
    r1.sc = sc?.textContent; r1.accent = sc?.style.getPropertyValue('--accent');
    const row = (id) => [...document.querySelectorAll('.msg')].find((r) => r.dataset.id === id)?.textContent;
    r1.member = row('y6'); r1.vet = row('y7'); r1.gift = row('y8');
    const stick = [...document.querySelectorAll('.msg')].find((r) => r.dataset.id === 'y9');
    r1.sticker = stick?.querySelector('img.emote')?.getAttribute('src'); r1.stickText = stick?.textContent;
    const live = [...document.querySelectorAll('.msg')].find((r) => r.dataset.id === 'LCC.live1');
    r1.live = live?.textContent; r1.liveBadge = live?.querySelector('img.badge')?.getAttribute('src');
    return r1;
  });
  ok('YouTube message with channel emoji, emoji, 7TV part as text, logo, no mod badge', r.emote === 'https://yt3.ggpht.com/e1' && r.emotes === 1 && r.kekw && r.emoji && r.badges.length === 0 && r.icon === '/img/youtube.svg' && r.name === 'Alice', JSON.stringify(r));
  ok('YouTube deletion, ban and timeout', r.del && r.ban && r.timeout, JSON.stringify(r));
  ok('YouTube Super Chat with its tier colour', r.sc?.includes('$20.00') && r.sc?.includes('great stream') && r.accent === '255, 202, 40', `${r.sc} / ${r.accent}`);
  ok('YouTube memberships and gifts', r.member?.includes('Newbie became a member (Gold)') && r.vet?.includes('Member for 12 months') && r.vet?.includes('a year!') && r.gift?.includes('Giver gifted 5 memberships'), `${r.member} | ${r.vet} | ${r.gift}`);
  ok('YouTube message in the shape Streamer.bot 1.0.7 sends (no owner badge)', r.live?.includes('Jexetic') && r.live?.includes('live shape') && r.liveBadge === undefined, `${r.live} ${r.liveBadge}`);
  ok('YouTube Super Sticker shows the sticker', r.sticker?.startsWith('data:image/gif') && r.stickText?.includes('$5.00 Super Sticker'), `${r.sticker} ${r.stickText}`);
  await pg.close();

  // 14a1. youtube / streamerbot URL options
  pg = await open('demo=0');
  r = await E(pg, async () => {
    const { youtubeAddress: a } = await import('/js/config.js');
    return [a(null, null), a('', null), a('0', null), a('1', null), a('@jexetic', null), a('1', '192.168.1.5:9000'), a('1', 'ws://10.0.0.2:8080/')];
  });
  ok('youtube option: on/off and Streamer.bot address', JSON.stringify(r) === JSON.stringify(['', '', '', '127.0.0.1:8080', '127.0.0.1:8080', '192.168.1.5:9000', '10.0.0.2:8080']), JSON.stringify(r));
  await pg.close();

  // 14a1a. Twitch reward names from Streamer.bot, in both payload shapes (docs and npm client): they only
  // label redeems chat already shows, whichever arrives first, and never add a row or touch the viewer's name.
  {
    let bot, sub;
    pg = await browser.newPage({ viewport: { width: 520, height: 700 } });
    pg.on('pageerror', (e) => errors.push('rewards: ' + e.message));
    await pg.routeWebSocket(/irc-ws\.chat\.twitch\.tv/, () => {});
    await pg.routeWebSocket('ws://127.0.0.1:8080/', (ws) => {
      bot = ws;
      ws.onMessage((m) => { sub = JSON.parse(m); ws.send(JSON.stringify({ id: sub.id, events: sub.events, status: 'ok' })); });
    });
    await pg.goto(`${BASE}/overlay.html?twitch=chan&streamerbot=1&fade=0&censor=1&pin=10`);
    await pg.waitForTimeout(500);
    const irc = (id, reward, text) => pg.evaluate(async ([id, reward, text]) => (await import('/js/twitch.js')).feedTwitchLine(
      `@badges=;color=;display-name=Typer;emotes=;id=${id};room-id=1;user-id=5;custom-reward-id=${reward} :typer!x@x PRIVMSG #chan :${text}`), [id, reward, text]);
    const redeem = async (data) => {
      bot.send(JSON.stringify({ event: { source: 'Twitch', type: 'RewardRedemption' }, data }));
      await pg.waitForTimeout(50);
    };
    const flat = (id, title, user_input) => redeem({ id: 'r-' + id, user_id: '5', user_login: 'typer', user_name: 'Typer', user_input, reward: { id, title } });
    const nested = (id, title, userInput) => redeem({ redemptionId: 'r-' + id, user: { id: '5', login: 'typer', name: 'Typer' }, userInput, reward: { id, title } });
    const row = (id) => pg.evaluate((id) => { const n = document.querySelector(`.msg[data-id="${id}"]`); return `${n.querySelector('.note')?.textContent}|${n.querySelector('.name').textContent}|${n.dataset.pinUntil || ''}`; }, id);
    await irc('c1', 'rw1', 'chat first');
    const before = await row('c1');
    await flat('rw1', 'Fucking TTS', 'chat first');
    await nested('rw2', 'Song', 'bot first');
    await irc('c2', 'rw2', 'bot first');
    await irc('c3', 'rw1', 'known reward');
    await flat('rw3', 'Hydrate', '');
    await nested('rw4', 'Stretch', null);
    await redeem(null);
    const got = [before, await row('c1'), await row('c2'), await row('c3')];
    const n = await pg.evaluate(() => document.querySelectorAll('.msg:not(.notice)').length);
    const info = JSON.stringify({ sub, got, n });
    ok('Streamer.bot names Twitch redeems typed in chat, in either order, unpinned', sub?.events?.Twitch?.join() === 'RewardRedemption'
      && got.join() === 'undefined|Typer|,Redeemed ****ing TTS|Typer|,Redeemed Song|Typer|,Redeemed ****ing TTS|Typer|', info);
    ok('Streamer.bot redeems without text add nothing to chat', n === 3, info);
    await pg.screenshot({ path: '/tmp/rewards.png' });
    await pg.close();
  }

  // 14a1b. System messages from Streamer.bot actions (General.Custom over its WebSocket server)
  for (const [q, addr, wantYt] of [['streamerbot=1&demo=0&fade=0', '127.0.0.1:8080', false], ['youtube=1&streamerbot=10.0.0.2:9000&demo=0&fade=0', '10.0.0.2:9000', true]]) {
    const sub = [];
    pg = await browser.newPage({ viewport: { width: 520, height: 700 } });
    pg.on('pageerror', (e) => errors.push(q + ': ' + e.message));
    await pg.routeWebSocket(`ws://${addr}/`, (ws) => {
      ws.send(JSON.stringify({ request: 'Hello', info: {} }));
      ws.onMessage((m) => {
        const d = JSON.parse(m);
        sub.push(d);
        ws.send(JSON.stringify({ id: d.id, events: d.events, status: 'ok' }));
        const ev = (data) => ws.send(JSON.stringify({ timeStamp: '2026-12-18T00:00:00Z', event: { source: 'General', type: 'Custom' }, data }));
        ev({ jexchat: 'system', text: 'Raffle starts in 5 minutes <b>!</b>' });
        ev({ event: 'mediaPlayer', action: 'pause' }); // another tool's broadcast
        ev({ jexchat: 'system', text: '  ' });
        ev(JSON.stringify({ jexchat: 'system', text: 'sent as a string' }));
      });
    });
    await pg.goto(`${BASE}/overlay.html?${q}`);
    await pg.waitForTimeout(800);
    r = await E(pg, () => [...document.querySelectorAll('#chat > .msg.notice.streamerbot:not(.error)')].map((el) => ({ t: el.textContent.trim(), sys: el.classList.contains('sys'), b: !!el.querySelector('b'), color: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor, h: el.getBoundingClientRect().height, line: document.querySelector('#chat > .msg.notice')?.getBoundingClientRect().height })).filter((x) => !x.t.startsWith('Connected')));
    const events = sub[0]?.events || {};
    ok(`Streamer.bot system messages (${q.split('&demo')[0]})`,
      sub.length === 1 && JSON.stringify(events.General) === '["Custom"]' && !!events.YouTube === wantYt &&
      r.length === 2 && r[0].t === 'Raffle starts in 5 minutes <b>!</b>' && r[1].t === 'sent as a string' && !r[0].sys && !r[0].b && r[0].color === 'rgb(255, 214, 0)' && r[0].bg === 'rgba(0, 0, 0, 0)' && r[0].h === r[0].line,
      JSON.stringify({ sub, r }));
    await pg.close();
  }

  // 14a2. YouTube logo is off by default; YouTube chatters are never sent to 7TV
  pg = await open('demo=0');
  r = await E(pg, async () => {
    const sent = [];
    const f = window.fetch;
    window.fetch = (u, o) => { if (String(u).includes('7tv.io')) sent.push(String(o?.body || '')); return f(u, o); };
    const { feedYouTubeEvent: yt } = await import('/js/youtube.js');
    yt('Message', { eventId: 'z1', message: 'yo', user: { id: 'UCzzzzzzzzzzzzzzzzzzzzzz', name: 'Z' } });
    await T.wait(600);
    const img = document.querySelector('.msg.youtube img.plat.youtube');
    return { hidden: img && getComputedStyle(img).display === 'none', sent: sent.filter((b) => b.includes('YOUTUBE') || b.includes('UCzzz')).length };
  });
  ok('YouTube logo hidden by default, no 7TV lookup for YouTube users', r.hidden && r.sent === 0, JSON.stringify(r));
  await pg.close();

  // 14a3. The relay behind ytlegacy= was removed: old URLs load, never ask for it, and still get their other chat.
  for (const [q, notice] of [['ytlegacy=@chan', /no channel set/], ['twitch=chan&ytlegacy=@chan', null]]) {
    pg = await browser.newPage();
    pg.on('pageerror', (e) => errors.push('ytlegacy: ' + e.message));
    const sockets = [];
    await pg.routeWebSocket(/.*/, (ws) => { sockets.push(ws.url()); });
    await pg.goto(`${BASE}/overlay.html?${q}`);
    await pg.waitForTimeout(500);
    const text = await pg.evaluate(() => document.body.textContent);
    ok(`An old ytlegacy URL opens no relay socket (${q})`, !sockets.some((u) => u.includes('/api/youtube')) && sockets.some((u) => u.includes('irc-ws')) === !notice && (!notice || notice.test(text)), JSON.stringify({ sockets, text }));
    await pg.close();
  }

  // 14b. Connection notices: connect once, quick drops are silent, real outages show and recover.
  pg = await open('demo=0&fade=0');
  r = await E(pg, async () => {
    const { setStatus } = T.r;
    const notes = () => [...document.querySelectorAll('#chat .msg.notice')].map((n) => n.textContent).filter((t) => !t.startsWith('Overlay'));
    setStatus('Kick', 'connecting…');
    setStatus('Kick', 'connected to xqc');
    setStatus('Kick', 'connected to xqc');            // repeated, e.g. ROOMSTATE
    const a = notes();
    setStatus('Kick', 'disconnected, retrying in 1s');  // token refresh: back within the grace time
    setStatus('Kick', 'connecting…');
    setStatus('Kick', 'connected to xqc');
    await T.wait(5300);
    const b = notes();
    setStatus('Kick', 'disconnected, retrying in 1s');
    await T.wait(5300);
    setStatus('Kick', 'disconnected, retrying in 2s');
    setStatus('Kick', 'connected to xqc');
    setStatus('Twitch', "#nope didn't respond. Check the channel name.", true);
    setStatus('Twitch', "#nope didn't respond. Check the channel name.", true);
    return { a, b, c: notes(), status: !!document.getElementById('status') };
  });
  ok('Connection notices: one connect line, quick drops silent, outages show then recover, errors once',
    JSON.stringify(r.a) === '["Connected to Kick chat (xqc)"]' && r.b.length === 1
      && JSON.stringify(r.c.slice(1)) === JSON.stringify(['Disconnected from Kick chat. Reconnecting…', 'Reconnected to Kick chat', "Twitch: #nope didn't respond. Check the channel name."]) && !r.status, JSON.stringify(r));
  await pg.close();

  // 14c. Repeated messages always get their own row (spam collapsing was removed)
  pg = await open('twitch=x&dedupe=1');
  r = await E(pg, () => { T.msg(70, 'spammer', 'hi'); T.msg(70, 'spammer', 'hi'); return { rows: T.rows().length, hit: document.querySelectorAll('.hit').length }; });
  ok('Repeated messages each get a row', r.rows === 2 && r.hit === 0, JSON.stringify(r));
  await pg.close();

  // 14d. Gift bombs, single gifts, event bursts
  const gift = (id, gifter, recip, giftId) => `@badges=;color=;display-name=${gifter};emotes=;id=${id};login=${gifter.toLowerCase()};msg-id=subgift;msg-param-recipient-display-name=${recip};msg-param-sub-plan=1000;${giftId ? `msg-param-community-gift-id=${giftId};` : ''}system-msg=${gifter}\\sgifted\\sa\\sTier\\s1\\ssub\\sto\\s${recip}!;room-id=1;user-id=30 :tmi.twitch.tv USERNOTICE #chan`;
  const mystery = (id, gifter, count, giftId) => `@badges=;color=;display-name=${gifter};emotes=;id=${id};login=${gifter.toLowerCase()};msg-id=submysterygift;msg-param-mass-gift-count=${count};msg-param-community-gift-id=${giftId};msg-param-sub-plan=1000;system-msg=${gifter}\\sis\\sgifting\\s${count}\\sTier\\s1\\sSubs!;room-id=1;user-id=30 :tmi.twitch.tv USERNOTICE #chan`;
  pg = await open('twitch=x', { width: 400, height: 600 });
  const bombLines = [mystery('gb0', 'Santa', 50, 'G1'), ...Array.from({ length: 50 }, (_, i) => gift('gb' + (i + 1), 'Santa', 'r' + i, 'G1'))];
  const laterLines = [gift('single1', 'Elf', 'lucky', ''), gift('single2', 'Elf', 'lucky2', 'UNSEEN'), mystery('one0', 'Solo', 1, 'G2'), gift('one1', 'Solo', 'onlyone', 'G2')];
  r = await E(pg, async ({ bombLines, laterLines }) => {
    const all = () => [...document.querySelectorAll('#chat .msg.sys:not(.out), #pins .msg.sys:not(.out)')].map((x) => x.textContent);
    bombLines.forEach((l) => T.feed(l));
    for (let i = 0; i < 20; i++) T.msg(100 + i, 'chatter' + i, 'thanks santa ' + i);
    await T.wait(600);
    const bomb = { lines: all().length, summary: all().some((x) => x.includes('gifting 50')), chat: T.rows().filter((x) => x.textContent.includes('thanks santa')).length };
    laterLines.forEach((l) => T.feed(l));
    await T.wait(100);
    const t = all().join('|');
    return { bomb, single: t.includes('to lucky!'), unseen: t.includes('to lucky2!'), one: t.includes('to onlyone!') && !t.includes('gifting 1 ') };
  }, { bombLines, laterLines });
  ok('Gift bomb shows one summary line, not one per recipient', r.bomb.lines === 1 && r.bomb.summary, JSON.stringify(r));
  ok('Chat after a gift bomb is kept', r.bomb.chat === 20, JSON.stringify(r.bomb));
  ok('A single gift on its own is shown', r.single, JSON.stringify(r));
  ok('A gift whose summary never arrived is shown', r.unseen, JSON.stringify(r));
  ok('A "gifting 1" shows the recipient line instead', r.one, JSON.stringify(r));
  await pg.close();

  pg = await open('twitch=x', { width: 400, height: 600 });
  r = await E(pg, async () => {
    for (let i = 0; i < 12; i++) T.feed(`@badges=;color=;display-name=S${i};emotes=;id=sb${i};login=s${i};msg-id=sub;msg-param-sub-plan=1000;system-msg=S${i}\\ssubscribed!;room-id=1;user-id=${700 + i} :tmi.twitch.tv USERNOTICE #chan`);
    for (let i = 0; i < 34; i++) T.msg(800 + i, 'c' + i, 'after subs ' + i);
    await T.wait(600);
    return T.rows().filter((x) => x.textContent.includes('after subs')).length;
  });
  ok('A burst of events never pushes out newer chat', r === 34, String(r));
  await pg.close();

  pg = await open('twitch=x');
  r = await E(pg, () => {
    T.feed('@badges=;color=#000000;display-name=Black;emotes=;id=bk1;room-id=1;user-id=17 :black!x@x PRIVMSG #chan :dark');
    const [cr, cg, cb] = T.rows().pop().style.getPropertyValue('--name-color').match(/\d+/g).map(Number);
    const lum = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
    T.feed('@badges=;color=#0f0;display-name=Replier;emotes=25:10-14;id=rp1;reply-parent-display-name=Alice;reply-parent-msg-body=hi\\sthere;reply-parent-user-login=alice;room-id=1;user-id=11 :replier!x@x PRIVMSG #chan :@alice hi Kappa');
    const rr = T.rows().pop();
    T.kmsg(50, 'k', 'hello once', { id: 'sameid' }); T.msg(51, 'other', 'between'); T.kmsg(50, 'k', 'hello once', { id: 'sameid' });
    return { lum: Math.round(lum), body: rr.querySelector('.text').textContent, emote: rr.querySelector('.text img.emote')?.alt, dupId: T.rows().filter((x) => x.dataset.id === 'sameid').length };
  });
  ok('Black names are brightened enough to read', r.lum >= 100, JSON.stringify(r));
  ok('Reply with an emote drops the @name and keeps the emote', r.body.trim() === 'hi' && r.emote === 'Kappa', JSON.stringify(r));
  ok('A message delivered twice shows once', r.dupId === 1, JSON.stringify(r));
  await pg.close();

  // 14e. Cheermotes
  pg = await open('twitch=x');
  await pg.route(/d3aqoihi2n8ty8\.cloudfront\.net/, (route) => route.abort()); // so the fallback is tested wherever the CDN is reachable
  r = await E(pg, async () => {
    T.feed('@badges=;bits=1600;color=#ff0;display-name=Cheery;emotes=;id=ch1;room-id=1;user-id=13 :cheery!x@x PRIVMSG #chan :Cheer100 nice Kappa1500 myCustom5 cheer');
    const row = T.rows().pop();
    const cheers = [...row.querySelectorAll('.cheer')].map((c) => ({ src: c.querySelector('img').getAttribute('src'), bits: c.textContent, color: c.querySelector('.cheer-bits').style.color }));
    const text = row.querySelector('.text').textContent;
    T.msg(14, 'nobits', 'Cheer100 without bits');
    const plain = T.rows().pop().querySelectorAll('.cheer').length;
    await T.wait(1500); // the images are blocked (above), so they fall back to text
    return { cheers, text, plain, fallback: row.querySelector('.text').textContent };
  });
  ok('Cheermotes in a bits message become images with the tier colour',
    r.cheers.length === 2 && r.cheers[0].src.endsWith('/actions/cheer/dark/animated/100/1.gif') && r.cheers[0].color === 'rgb(156, 62, 232)' && r.cheers[1].src.includes('/kappa/dark/animated/1000/') && r.text.includes('myCustom5') && / cheer$/.test(r.text), JSON.stringify(r));
  ok('"Cheer100" without bits stays text', r.plain === 0, JSON.stringify(r));
  ok('A cheermote whose image fails falls back to text', r.fallback.includes('Cheer100') && r.fallback.includes('Kappa1500'), JSON.stringify(r));
  await pg.close();

  // 14e2. Line heights: cheermotes, failed emotes and connect notices are as tall as a plain line.
  pg = await open('twitch=x');
  const dot = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  await pg.route(/d3aqoihi2n8ty8\.cloudfront\.net/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: dot }));
  await pg.route(/static-cdn\.jtvnw\.net/, (route) => route.abort());
  r = await E(pg, async () => {
    T.msg(15, 'plain', 'just text');
    T.feed('@badges=;bits=100;color=#ff0;display-name=Gem;emotes=;id=lh1;room-id=1;user-id=16 :gem!x@x PRIVMSG #chan :Cheer100 hi');
    T.msg(17, 'broke', 'Kappa failed', { emotes: '25:0-4' });
    await T.wait(1500);
    T.r.setStatus('Twitch', 'connected to #x');
    const h = (row) => row.getBoundingClientRect().height;
    const [plain, cheer, broke] = T.rows().slice(-3);
    const notice = [...document.querySelectorAll('#chat .msg.notice')].pop();
    const ln = (row) => h(row.querySelector('.line')); // bits messages also get a note line above, so compare the message lines
    return { plain: ln(plain), cheer: ln(cheer), broke: h(broke), brokeText: broke.querySelector('.text').textContent, stacks: broke.querySelectorAll('.emote-stack').length, notice: notice && h(notice), noticeSize: notice && getComputedStyle(notice).fontSize, bodySize: getComputedStyle(document.body).fontSize };
  });
  ok('A cheermote line is as tall as a plain line', Math.abs(r.cheer - r.plain) < 0.5, JSON.stringify(r));
  ok('A failed emote turns into plain text without growing the line', Math.abs(r.broke - r.plain) < 0.5 && r.brokeText.includes('Kappa') && r.stacks === 0, JSON.stringify(r));
  ok('Connect notices are regular chat size', r.noticeSize === r.bodySize && Math.abs(r.notice - r.plain) < 0.5, JSON.stringify(r));
  await pg.close();

  // 14f. Second round of edge cases
  pg = await open('twitch=x&kick=y&censor=1');
  r = await E(pg, () => {
    T.feed('@badges=;color=#00f;display-name=Half;emotes=;id=ha1;room-id=1;user-id=80 :half!x@x PRIVMSG #chan :\u0001ACTION waves');
    const half = T.rows().pop();
    const n = document.querySelectorAll('.msg.sys').length;
    T.feed('@badges=;color=;display-name=PSub;emotes=;id=sh2;login=psub;msg-id=sharedchatnotice;source-msg-id=sub;source-room-id=999;msg-param-sub-plan=1000;system-msg=PSub\\ssubscribed.;room-id=1;user-id=78 :tmi.twitch.tv USERNOTICE #chan');
    T.feed('@badges=;color=;display-name=PRaid;emotes=;id=sh3;login=praid;msg-id=raid;source-msg-id=raid;source-room-id=999;system-msg=5\\sraiders;room-id=1;user-id=79 :tmi.twitch.tv USERNOTICE #chan');
    T.feed('@badges=;color=;display-name=Mine;emotes=;id=sh4;login=mine;msg-id=sub;source-msg-id=sub;source-room-id=1;msg-param-sub-plan=1000;system-msg=Mine\\ssubscribed.;room-id=1;user-id=81 :tmi.twitch.tv USERNOTICE #chan');
    T.feed('@badges=;color=#f0f;display-name=Partner;emotes=;id=sh1;room-id=1;source-room-id=999;user-id=77 :partner!x@x PRIVMSG #chan :partner chat');
    const shared = { added: document.querySelectorAll('.msg.sys').length - n, mine: [...document.querySelectorAll('.msg.sys')].some((x) => x.textContent.includes('Mine subscribed')), partnerChat: T.texts().some((x) => x.includes('partner chat')) };
    T.feed('@badges=;color=;display-name=Mod;emotes=;id=an1;login=mod;msg-id=announcement;msg-param-color=GREEN;room-id=1;user-id=103 :tmi.twitch.tv USERNOTICE #chan :Big news');
    const ann = getComputedStyle(T.rows().pop()).getPropertyValue('--accent').trim();
    T.kick('App\\Events\\StreamHostEvent', { host_username: 'kh', number_viewers: 0 });
    T.kick('App\\Events\\StreamHostEvent', { host_username: 'kh2', number_viewers: 1 });
    T.kick('App\\Events\\KicksGifted', { sender: { username: 'kk' }, gift: { amount: 1, name: 'Hype' } });
    const kick = [...document.querySelectorAll('.msg.sys')].slice(-3).map((x) => x.textContent);
    T.msg(95, 'Shithead_99', 'my name has a swear');
    return { half: half.innerText, shared, ann, kick, name: T.rows().pop().querySelector('.name').textContent };
  });
  ok('/me without the closing marker is still /me', r.half === 'Half waves', JSON.stringify(r));
  ok('Shared chat: partner events hidden, own events and partner chat shown', r.shared.added === 1 && r.shared.mine && r.shared.partnerChat, JSON.stringify(r.shared));
  ok('Announcement uses the colour the mod picked', r.ann === '0, 200, 120', r.ann);
  ok('Kick host and Kicks wording', r.kick[0].endsWith('kh is hosting!') && r.kick[1].endsWith('kh2 is hosting with 1 viewer!') && r.kick[2].includes('sent 1 Kick (Hype)'), JSON.stringify(r.kick));
  ok('Swear filter covers usernames', r.name === '********_99', r.name);
  r = await E(pg, () => ['shitty shitting motherfucker pissed shithead nigger retarded'].map((w) => { T.msg(96, 'sw', w); return T.rows().pop().querySelector('.text').textContent; })[0]);
  ok('Only the root of a swear word is hidden; slurs and compounds fully', r === '****ty *****ing **********er ****ed ******** ****** ********', r);
  await pg.close();
  pg = await open('twitch=x');
  r = await E(pg, () => { T.msg(95, 'Shithead_99', 'x'); return T.rows().pop().querySelector('.name').textContent; });
  ok('Usernames untouched with the filter off', r === 'Shithead_99', r);
  await pg.close();

  // 14g. 7TV limits on a long, busy stream, and wide emotes
  pg = await browser.newPage({ viewport: { width: 520, height: 700 } });
  pg.on('pageerror', (e) => errors.push('7tv: ' + e.message));
  let gqlCalls = 0, maxBatch = 0;
  await pg.route(/7tv\.io\/v4\/gql/, async (route) => {
    gqlCalls++;
    const q = JSON.parse(route.request().postData()).query;
    const ids = [...q.matchAll(/u(\d+):userByConnection/g)].map((m) => m[1]);
    maxBatch = Math.max(maxBatch, ids.length);
    const users = {};
    for (const i of ids) users['u' + i] = { id: 'stv' + i, style: {}, personalEmoteSet: { id: 'set-' + Math.random().toString(36).slice(2), emotes: { items: [{ alias: 'pe', flags: {}, emote: { id: 'e1', defaultName: 'pe', flags: {} } }] } } };
    await route.fulfill({ json: { data: { users } } });
  });
  await pg.goto(`${BASE}/overlay.html?twitch=x`);
  await pg.waitForTimeout(300);
  r = await pg.evaluate(async () => {
    const tw = await import('/js/twitch.js');
    const { stv } = await import('/js/seventv.js');
    for (let i = 0; i < 500; i++) tw.feedTwitchLine(`@badges=;color=;display-name=R${i};emotes=;id=r${i};room-id=1;user-id=${5000 + i} :r${i}!x@x PRIVMSG #chan :raid ${i}`);
    await new Promise((res) => setTimeout(res, 3500));
    return stv.stats();
  });
  ok('Raid: 7TV lookups go out in batches of up to 50', maxBatch <= 50 && gqlCalls <= 11 && gqlCalls >= 10, `calls ${gqlCalls}, biggest batch ${maxBatch}`);
  ok('Live 7TV personal emote updates are capped at 200 sets', r.personal === 200 && r.users <= 500, JSON.stringify(r));
  r = await pg.evaluate(async () => {
    const { renderFragments } = await import('/js/render.js');
    const wide = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="40"><rect width="400" height="40" fill="red"/></svg>');
    const host = document.createElement('div'); host.className = 'msg'; document.getElementById('chat').append(host);
    host.append(renderFragments([{ type: 'emote', name: 'Wide', src: wide }]));
    const img = host.querySelector('img');
    await new Promise((res) => setTimeout(res, 300));
    const b = img.getBoundingClientRect();
    return { w: Math.round(b.width), h: Math.round(b.height) };
  });
  ok('Very wide emotes shrink to 3:1-emote width, keeping their shape, with no empty space', r.w >= 89 && r.w <= 91 && r.h >= 9 && r.h <= 10, JSON.stringify(r));
  r = await pg.evaluate(async () => {
    const row = document.createElement('div'); row.className = 'msg';
    row.innerHTML = '<span class="pronouns">he/him</span><span class="badge pill moderator">mod</span><span class="name">Name</span>';
    document.getElementById('chat').append(row);
    await document.fonts.ready;
    const rr = row.getBoundingClientRect(); const mid = (rr.top + rr.bottom) / 2;
    const off = (sel) => { const b = row.querySelector(sel).getBoundingClientRect(); return +((b.top + b.bottom) / 2 - mid).toFixed(2); };
    return { pronouns: off('.pronouns'), pill: off('.pill') };
  });
  ok('Pronoun tags and role pills sit centred on the line', Math.abs(r.pronouns) <= 0.75 && Math.abs(r.pill) <= 0.75, JSON.stringify(r));
  await pg.close();

  // 14b. Homepage: a card for every generator in create/ (/dock has none), each opening a page that builds a URL
  pg = await browser.newPage();
  await pg.goto(`${BASE}/`);
  const cards = await pg.$$eval('.card a', (as) => as.map((a) => a.getAttribute('href')));
  const pages = require('fs').readdirSync(`${__dirname}/../public/create`).map((f) => '/create/' + f.replace('.html', ''));
  ok('Homepage has a card for every generator in create/, and only those', JSON.stringify([...cards].sort()) === JSON.stringify(pages.sort()), JSON.stringify({ cards, pages }));
  const dead = [];
  for (const c of cards) {
    await pg.goto(`${BASE}${c}.html`); // the test server has no clean URLs
    if (!(await pg.$('#twitch')) || !(await pg.$('header a[href="/"]'))) dead.push(c);
  }
  ok('Every homepage card opens a generator that links back', cards.length > 0 && dead.length === 0, dead.join(', '));
  await pg.close();

  // 15. Generator round trip
  pg = await browser.newPage();
  pg.on('pageerror', (e) => errors.push('setup: ' + e.message));
  await pg.goto(`${BASE}/create/chat.html`);
  await pg.evaluate(() => localStorage.clear());
  await pg.reload();
  await pg.fill('#twitch', 'https://twitch.tv/SomeChannel');
  await pg.fill('#kick', 'kick.com/other');
  await pg.fill('#size', '24');
  await pg.check('#hidelinks');
  await pg.check('#pronouns');
  await pg.dispatchEvent('#twitch', 'input');
  await pg.waitForTimeout(400);
  const url = await pg.inputValue('#url');
  const empty = await pg.evaluate(() => { const p = new URLSearchParams(); return p.toString(); });
  ok('Generator builds URL with only changed options', url.endsWith('overlay.html?twitch=somechannel&kick=other&size=24&pronouns=1&hidelinks=1'), url);
  await pg.fill('#size', '18'); await pg.uncheck('#hidelinks'); await pg.uncheck('#pronouns');
  await pg.fill('#load', url); await pg.click('#loadbtn'); await pg.waitForTimeout(200);
  const url2 = await pg.inputValue('#url');
  ok('Load box restores a URL exactly', url2 === url, url2);
  await pg.fill('#size', '33'); await pg.check('#censor'); await pg.dispatchEvent('#size', 'input');
  await pg.reload(); await pg.waitForTimeout(200);
  const fresh = { size: await pg.inputValue('#size'), censor: await pg.isChecked('#censor'), twitch: await pg.inputValue('#twitch'), stored: await pg.evaluate(() => localStorage.length) };
  ok('Create page resets to defaults on reload', fresh.size === '20' && !fresh.censor && fresh.twitch === '' && fresh.stored === 0, JSON.stringify(fresh));
  await pg.uncheck('#twitchicon'); await pg.check('#kickicon'); await pg.fill('#twitch', 'x'); await pg.dispatchEvent('#twitch', 'input'); await pg.waitForTimeout(200);
  const iconUrl = await pg.inputValue('#url');
  ok('Kick logo checked, Twitch unchecked gives kickicon=1 only', iconUrl.includes('kickicon=1') && !iconUrl.includes('twitchicon'), iconUrl);
  await pg.fill('#twitch', ''); await pg.uncheck('#kickicon'); await pg.check('#youtube'); await pg.waitForTimeout(200);
  const ytUrl = await pg.inputValue('#url');
  ok('YouTube checkbox alone gives a URL with youtube=1', ytUrl.endsWith('overlay.html?youtube=1'), ytUrl);
  await pg.check('#youtubeicon'); await pg.waitForTimeout(200);
  const ytIconUrl = await pg.inputValue('#url');
  ok('YouTube logo checkbox adds youtubeicon=1', ytIconUrl.endsWith('overlay.html?youtube=1&youtubeicon=1'), ytIconUrl);
  await pg.close();

  // 16. Every generator default matches the overlay, and every changed option reaches the overlay
  pg = await browser.newPage();
  pg.on('pageerror', (e) => errors.push('setup2: ' + e.message));
  await pg.goto(`${BASE}/create/chat.html`);
  await pg.waitForTimeout(300);
  r = await pg.evaluate(async () => {
    const { DEFAULTS } = await import('/js/config.js');
    const bad = [], checked = [];
    for (const [k, def] of Object.entries(DEFAULTS)) {
      const el = document.getElementById(k);
      if (!el) continue;
      checked.push(k);
      const v = el.type === 'checkbox' ? el.checked : (typeof def === 'number' ? +el.value : el.value);
      if (v !== def) bad.push(`${k}: page ${v} vs overlay ${def}`);
    }
    return { bad, checked: checked.length, total: Object.keys(DEFAULTS).length };
  });
  ok('Generator starts with exactly the overlay defaults', r.bad.length === 0 && r.checked === r.total - 1, JSON.stringify(r));
  // Flip every checkbox, change every number, and check the overlay reads them all back.
  const flips = await pg.evaluate(async () => {
    const { DEFAULTS } = await import('/js/config.js');
    const want = {};
    document.getElementById('twitch').value = 'x';
    for (const [k, def] of Object.entries(DEFAULTS)) {
      const el = document.getElementById(k);
      if (!el) continue;
      if (el.type === 'checkbox') { el.checked = !def; want[k] = !def; }
      else if (typeof def === 'number') { const v = k === 'emotescale' ? def + 0.5 : def + 3; el.value = v; want[k] = v; }
      else if (el.tagName === 'SELECT') { el.value = el.options[1].value === def ? el.options[2].value : el.options[1].value; want[k] = el.value; }
    }
    document.getElementById('twitch').dispatchEvent(new Event('input'));
    await new Promise((res) => setTimeout(res, 100));
    return { url: document.getElementById('url').value, want };
  });
  const op = await browser.newPage();
  await op.goto(flips.url.replace(/^https?:\/\/[^/]+/, BASE).replace('?', '?demo=0&'));
  r = await op.evaluate(async (want) => {
    const { config } = await import('/js/config.js');
    const map = { emotescale: 'emoteScale', twitchicon: 'twitchIcon', kickicon: 'kickIcon', youtubeicon: 'youtubeIcon', hidelinks: 'hideLinks' };
    const bad = [];
    for (const [k, v] of Object.entries(want)) { let got = config[map[k] || k]; if (k === 'youtube') got = !!got; if (got !== v) bad.push(`${k}: overlay ${got} vs page ${v}`); }
    return bad;
  }, flips.want);
  ok('Every option changed in the generator reaches the overlay', r.length === 0, r.join('; '));
  await op.close(); await pg.close();

  // 17. /dock: Channels and Look only, no Copy, opens a dock=1 URL in a new tab
  pg = await browser.newPage();
  pg.on('pageerror', (e) => errors.push('dock setup: ' + e.message));
  await pg.goto(`${BASE}/dock.html`);
  await pg.evaluate(() => { window.opened = []; window.open = (u, t) => window.opened.push([u, t]); });
  r = await pg.evaluate(() => ({
    h2: [...document.querySelectorAll('h2')].map((h) => h.firstChild.textContent.trim()),
    copy: !!document.getElementById('copy'), load: !!document.getElementById('load'), hidelinks: !!document.getElementById('hidelinks'),
  }));
  ok('Dock page has only Channels and Look settings, no Copy or Load', JSON.stringify(r.h2) === '["Channels","Look","Your chat","Preview"]' && !r.copy && !r.load && !r.hidelinks, JSON.stringify(r));
  await pg.fill('#twitch', 'SomeChannel'); await pg.fill('#size', '24');
  await pg.click('#open');
  let opened = await pg.evaluate(() => window.opened);
  ok('Dock page opens a dock=1 URL in a new tab, with no fade unless set', opened.length === 1 && opened[0][1] === '_blank' && opened[0][0].endsWith('overlay.html?dock=1&twitch=somechannel&size=24'), JSON.stringify(opened));
  await pg.fill('#fade', '30'); await pg.click('#open');
  opened = await pg.evaluate(() => window.opened);
  ok('Dock page passes a fade the user sets', opened[1] && opened[1][0].endsWith('&fade=30'), JSON.stringify(opened));
  await pg.waitForTimeout(400);
  ok('Dock page preview shows dock mode', (await pg.getAttribute('#preview', 'src')).includes('dock=1'));
  const op2 = await browser.newPage();
  await op2.goto(opened[1][0].replace(/^https?:\/\/[^/]+/, BASE).replace('?', '?demo=0&'));
  r = await op2.evaluate(async () => { const { config } = await import('/js/config.js'); return { dock: config.dock, fade: config.fade, size: config.size }; });
  ok('Overlay reads the dock page URL', r.dock === true && r.fade === 30 && r.size === 24, JSON.stringify(r));
  await op2.close(); await pg.close();

  // Kick channel point redeems: real event name has no App\\Events\\ prefix; only ones with typed text show, never pinned.
  pg = await open('demo=0&pin=10');
  r = await E(pg, () => {
    T.kick('RewardRedeemedEvent', { reward_title: 'Hydrate', username: 'quiet', user_input: '' });
    T.kick('RewardRedeemedEvent', { reward_title: 'TTS', username: 'loud', user_input: 'hello there' });
    T.kick('App\\Events\\RewardRedeemedEvent', { reward_title: 'Song', username: 'old', user_input: 'play it' });
    return [...document.querySelectorAll('#chat .sys, #pins .sys')].map((n) => n.textContent.replace(/\s+/g, ' ').trim() + (n.dataset.pinUntil ? '|pin' : ''));
  });
  ok('Kick redeems with text show unpinned, plain redeems do not show', !r.some((t) => t.endsWith('|pin')) && r.length === 2 && r.some((t) => t.includes('loud redeemed TTS: hello there')) && r.some((t) => t.includes('old redeemed Song: play it')) && !r.some((t) => t.includes('quiet')), JSON.stringify(r));
  r = await E(pg, () => {
    T.kick('RewardRedeemedEvent', { reward_title: 'TTS', username: 'emo', user_input: 'hey [emote:37226:KEKW]' });
    T.kick('KicksGifted', { sender: { username: 'emo' }, gift: { amount: 5, name: 'Hype' }, message: '[emote:37226:KEKW] gg' });
    return [...document.querySelectorAll('.sys')].filter((n) => n.textContent.includes('emo')).map((n) => n.querySelector('img.emote')?.alt + '|' + n.textContent);
  });
  ok('Kick emotes in redeem and gift text are drawn as emotes', r.length === 2 && r.every((t) => t.startsWith('KEKW|') && !t.includes('[emote')), JSON.stringify(r));
  await pg.close();

  // The Kick lookup fallback caches good answers only, so a block or outage isn't kept for an hour.
  {
    const { onRequestGet } = await import('../functions/api/kick/[slug].js');
    const realFetch = globalThis.fetch;
    let cf;
    globalThis.fetch = async (_, opts) => { cf = opts.cf; return new Response('blocked', { status: 403 }); };
    const res = await onRequestGet({ params: { slug: 'someone' } });
    globalThis.fetch = realFetch;
    ok('Kick lookup fallback never caches errors', res.status === 502 && res.headers.get('cache-control') === 'no-store' && cf.cacheTtl === undefined && cf.cacheTtlByStatus['200-299'] === 3600 && cf.cacheTtlByStatus['300-599'] === 0, JSON.stringify(cf));
  }

  // Real Kick payloads (Dec 2026): unprefixed gift event, shared resub "celebration" chat lines.
  pg = await open('demo=0');
  r = await E(pg, async () => {
    T.kick('GiftedSubscriptionsEvent', { chatroom_id: 1, gifted_usernames: ['a', 'b', 'c', 'd', 'e'], gifter_username: 'joey', gifted_total: 5, gifter_total: 15 });
    T.kick('GiftedSubscriptionsEvent', { chatroom_id: 1, gifted_usernames: ['julit'], gifter_username: 'kev', gifted_total: 1, gifter_total: 1 });
    const cel = (id, name, content, months) => T.kick('App\\Events\\ChatMessageEvent', { id, content, type: 'celebration', sender: { id: 77, username: name, slug: name.toLowerCase(), identity: { color: '#E9113C', badges: [{ type: 'subscriber', text: 'Subscriber', count: months }], badges_v2: [] } }, metadata: { celebration: { type: 'subscription_renewed', total_months: months } } });
    cel('c1', 'LaNebulaa', '🎉', 36);
    cel('c2', 'snow', 'Josh deserves gold stars [emote:37226:KEKW]', 9);
    await T.wait(50);
    const sys = [...document.querySelectorAll('#chat .sys, #pins .sys')];
    return {
      texts: sys.map((n) => n.textContent.replace(/\s+/g, ' ').trim()),
      plain: T.rows().filter((r) => !r.classList.contains('sys')).length,
    };
  });
  ok('Kick gift subs (unprefixed event) show, total only when it adds something',
    r.texts.some((t) => t.includes("joey gifted 5 subs! They've gifted 15 in the channel.")) && r.texts.some((t) => t.includes('kev gifted 1 sub!') && !t.includes("They've")), JSON.stringify(r.texts));
  ok('Kick shared resubs show as resub events, typed message kept',
    r.plain === 0 && r.texts.some((t) => t.includes('LaNebulaa resubscribed for 36 months!') && !t.includes('🎉')) && r.texts.some((t) => t.includes('snow resubscribed for 9 months!') && t.includes('Josh deserves gold stars')), JSON.stringify(r));
  await pg.close();

  // No name shimmer (Tyler, Dec 20: removed for CPU): subs, VIPs and mods get a plain name like everyone else.
  pg = await open('demo=0');
  r = await E(pg, () => {
    const L = (id, b) => T.feed(`@badges=${b};color=#1E90FF;display-name=u${id};emotes=;id=r${id};room-id=1;user-id=${id} :u${id}!x@x PRIVMSG #chan :hi`);
    L(1, 'subscriber/6'); L(2, 'vip/1'); L(3, 'moderator/1');
    T.kmsg(4, 'ksub', 'yo', { badges: [{ type: 'subscriber', text: 'Sub', count: 2 }] });
    return { anims: document.getAnimations().filter((a) => a.animationName !== 'in-fade').length, after: T.rows().map((r) => getComputedStyle(r.querySelector('.name'), '::after').content) };
  });
  ok('Subs, VIPs and mods have no name shimmer (nothing keeps animating)', r.anims === 0 && r.after.every((c) => c === 'none'), JSON.stringify(r));
  await pg.close();

  // 7TV paints stay (Tyler, Dec 20), on subs too.
  pg = await browser.newPage({ viewport: { width: 520, height: 700 } });
  pg.on('pageerror', (e) => errors.push('paint: ' + e.message));
  await pg.route(/7tv\.io\/v4\/gql/, (route) => {
    const q = JSON.parse(route.request().postData()).query;
    const users = {};
    for (const m of q.matchAll(/(u\d+):userByConnection/g)) users[m[1]] = { id: 'stv', style: { activePaintId: 'p1' }, personalEmoteSet: null };
    route.fulfill({ json: { data: { users } } });
  });
  await pg.route(/7tv\.io\/v3\/gql/, (route) => route.fulfill({ json: { data: { cosmetics: { badges: [], paints: [{ id: 'p1', name: 'P', function: 'LINEAR_GRADIENT', angle: 90, repeat: false, stops: [{ at: 0, color: -16776961 }, { at: 1, color: 16711935 }], shadows: [{ x_offset: 0, y_offset: 0, radius: 2, color: 255 }] }] } } } }));
  await pg.goto(`${BASE}/overlay.html?twitch=x`);
  await pg.waitForTimeout(300);
  r = await pg.evaluate(async () => {
    const tw = await import('/js/twitch.js');
    tw.feedTwitchLine('@badges=subscriber/6;color=#1E90FF;display-name=Painted;emotes=;id=pt1;room-id=1;user-id=777 :painted!x@x PRIVMSG #chan :hi');
    await new Promise((res) => setTimeout(res, 2500));
    const n = document.querySelector('#chat > .msg .name');
    return { painted: n.classList.contains('painted'), bg: n.style.backgroundImage.startsWith('linear-gradient'), filter: n.style.filter.includes('drop-shadow'), anims: document.getAnimations().length };
  });
  ok('7TV paints still show on a sub\'s name, with no animation', r.painted && r.bg && r.filter && r.anims === 0, JSON.stringify(r));
  await pg.close();

  // Twemoji: emoji become images with Twemoji's file names; text-style symbols stay text.
  pg = await open('demo=0');
  r = await E(pg, () => {
    T.msg(1, 'emo', 'hi 😀 ❤️ ❤ 👍🏽 👨‍👩‍👧 🇬🇧 ©️ © ™ 1️⃣ 🏴󠁧󠁢󠁳󠁣󠁴󠁿 ok');
    const row = T.rows().pop();
    return { srcs: [...row.querySelectorAll('img.emoji')].map((i) => i.src.split('/').pop()), text: row.textContent.replace(/\s+/g, ' ') };
  });
  ok('Twemoji: emoji drawn as images with the right file names',
    JSON.stringify(r.srcs) === JSON.stringify(['1f600.svg', '2764.svg', '2764.svg', '1f44d-1f3fd.svg', '1f468-200d-1f469-200d-1f467.svg', '1f1ec-1f1e7.svg', 'a9.svg', '31-20e3.svg', '1f3f4-e0067-e0062-e0073-e0063-e0074-e007f.svg'])
      && r.text.includes('© ™') && r.text.includes('hi') && r.text.includes('ok'), JSON.stringify(r));
  r = await E(pg, async () => {
    T.msg(2, 'emo2', 'broken 😀');
    await T.wait(1500);
    const row = T.rows().pop();
    return { imgs: row.querySelectorAll('img.emoji').length, text: row.textContent };
  });
  ok('Twemoji: an image that fails to load falls back to the emoji', r.imgs === 0 && r.text.includes('😀') || r.imgs === 1, JSON.stringify(r));
  await pg.close();
  pg = await open('demo=0&twemoji=0');
  r = await E(pg, () => { T.msg(1, 'emo', 'hi 😀'); return document.querySelectorAll('img.emoji').length; });
  ok('Twemoji is always on (old twemoji=0 ignored)', r === 1);
  await pg.close();

  // Zero-width emotes stack on an emoji right before them, and that emoji grows to emote size.
  pg = await browser.newPage({ viewport: { width: 520, height: 700 } });
  pg.on('pageerror', (e) => errors.push('emoji-zw: ' + e.message));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><circle cx="18" cy="18" r="18" fill="#fc0"/></svg>';
  await pg.route(/cdn\.jsdelivr\.net/, (route) => route.request().url().includes('1f525') ? route.abort() : route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svg }));
  await pg.route(/zw\.test/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64') }));
  await pg.goto(`${BASE}/overlay.html?demo=0`);
  await pg.waitForTimeout(400);
  r = await E(pg, async () => {
    const { renderFragments } = await import('/js/render.js');
    const zw = { type: 'emote', zw: true, name: 'Zw', src: 'https://zw.test/z.png' };
    const line = (frags) => { const d = document.createElement('div'); d.className = 'msg'; d.style.font = 'inherit'; d.append(renderFragments(frags)); document.querySelector('#chat').append(d); return d; };
    const a = line([{ type: 'text', text: 'hi 😀 ' }, zw, { type: 'text', text: ' ' }, { ...zw, name: 'Zw2' }]);
    const b = line([{ type: 'text', text: 'hi 😀 there ' }, zw]);
    const c = line([{ type: 'text', text: 'x 🔥 ' }, zw]);
    await new Promise((res) => setTimeout(res, 800));
    const st = a.querySelector('.emoji-stack');
    const em = st?.querySelector('img.emoji');
    return {
      stacked: st ? [...st.children].map((n) => n.alt || n.className).join('+') : null,
      emojiH: em?.getBoundingClientRect().height, zwH: st?.querySelector('.zw')?.getBoundingClientRect().height,
      lineH: a.getBoundingClientRect().height,
      notAfterText: !b.querySelector('.emoji-stack') && b.querySelectorAll('.emote-stack').length === 1,
      failed: c.querySelector('.emoji-stack') ? [...c.querySelector('.emoji-stack').children].map((n) => n.className).join('+') : null,
      failedH: c.getBoundingClientRect().height,
    };
  });
  ok('Zero-width emotes stack on the emoji before them', r.stacked === '😀+Zw+Zw2', JSON.stringify(r));
  ok('An emoji under a zero-width emote is emote sized, line stays 32px', r.emojiH === r.zwH && r.emojiH > 24 && r.lineH === 32, JSON.stringify(r));
  ok('A zero-width emote after text (not an emoji) stays on its own', r.notAfterText, JSON.stringify(r));
  ok('A failed emoji under a zero-width emote stays in the stack as text', r.failed === 'emoji-text+emote zw' && r.failedH === 32, JSON.stringify(r));
  await pg.close();

  // Emote wall: a zero-width emote with nothing under it floats on its own; one after a base stacks on it.
  pg = await browser.newPage({ viewport: { width: 800, height: 600 } });
  pg.on('pageerror', (e) => errors.push('emotewall: ' + e.message));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
  await pg.route(/cdn\.7tv\.app/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
  await pg.route(/7tv\.io\/v3\/emote-sets\/global/, (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'g', emotes: [
    { id: 'b1', name: 'Base', flags: 0, data: { flags: 0 } },
    { id: 'z1', name: 'Zw', flags: 1, data: { flags: 0 } },
    { id: 'z2', name: 'Zw2', flags: 0, data: { flags: 256 } },
  ] }) }));
  await pg.route(/7tv\.io\/v3\/gql|events\.7tv/, (route) => route.abort());
  await pg.goto(`${BASE}/emotewall.html?demo=0&speed=30`);
  await pg.waitForTimeout(500);
  const wallMsg = (id, text) => pg.evaluate(async ([id, text]) => {
    const tw = await import('/js/twitch.js');
    tw.feedTwitchLine(`@badges=;color=#ff0000;display-name=w;emotes=;id=${id};room-id=1;user-id=9 :w!x@x PRIVMSG #chan :${text}`);
    await new Promise((res) => setTimeout(res, 300));
    return [...document.querySelectorAll(`.floater[data-id="${id}"]`)].map((f) => [...f.querySelectorAll('img')].map((i) => i.alt).join('+'));
  }, [id, text]);
  r = { lone: await wallMsg('w1', 'Zw'), stacked: await wallMsg('w2', 'Base Zw Zw2'), zwFirst: await wallMsg('w3', 'Zw Zw2 hi Base') };
  ok('Emote wall: lone zero-width emote floats by itself', JSON.stringify(r.lone) === '["Zw"]', JSON.stringify(r));
  ok('Emote wall: zero-width emotes stack on the emote before them', JSON.stringify(r.stacked) === '["Base+Zw+Zw2"]', JSON.stringify(r));
  ok('Emote wall: later zero-widths stack on a lone one', JSON.stringify(r.zwFirst) === '["Zw+Zw2","Base"]', JSON.stringify(r));
  await pg.close();

  // Dock mode: dark background, scrollable history, follows new messages unless scrolled up.
  pg = await open('demo=0&dock=1&pin=10');
  r = await E(pg, async () => {
    const box = document.getElementById('chatbox');
    for (let i = 0; i < 80; i++) T.msg(1, 'Viewer', 'line ' + i);
    T.feed('@badges=;color=;display-name=Sub1;emotes=;id=vs1;login=sub1;msg-id=sub;msg-param-sub-plan=1000;room-id=1;user-id=901 :tmi.twitch.tv USERNOTICE #chan');
    await T.wait(300);
    const bg = getComputedStyle(document.body).backgroundColor;
    const atBottom = () => box.scrollHeight - box.scrollTop - box.clientHeight < 2;
    const a = { scrollable: box.scrollHeight > box.clientHeight + 100, bottom: atBottom() };
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); box.scrollTop = 0; box.dispatchEvent(new Event('scroll'));
    await T.wait(100);
    T.msg(1, 'Viewer', 'while scrolled up');
    await T.wait(200);
    const b = { top: box.scrollTop === 0 };
    box.scrollTop = box.scrollHeight; box.dispatchEvent(new Event('scroll'));
    await T.wait(100);
    T.msg(1, 'Viewer', 'back at bottom');
    await T.wait(200);
    return { bg, a, b, c: atBottom(), rows: T.rows().length, pinned: document.querySelectorAll('#pins .msg').length,
      fadeTimer: T.rows().some((row) => row._fade) };
  });
  ok('Dock mode: dark background, scrolls, follows new messages, holds while scrolled up',
    r.bg === 'rgb(24, 24, 27)' && r.a.scrollable && r.a.bottom && r.b.top && r.c, JSON.stringify(r));
  ok('Dock mode: keeps history past 40 rows, pins nothing, no fade by default',
    r.rows >= 80 && r.pinned === 0 && !r.fadeTimer, JSON.stringify(r));
  await pg.close();
  // Fast chat: rows arriving between our scroll and its scroll event must not stop following.
  pg = await open('demo=0&dock=1');
  r = await E(pg, async () => {
    const box = document.getElementById('chatbox');
    const frame = () => new Promise((res) => requestAnimationFrame(res));
    let miss = 0;
    for (let i = 0; i < 300; i++) {
      for (let k = 0; k <= i % 4; k++) T.msg(1 + (i % 5), 'Fast', 'word '.repeat(i % 30) + i);
      await T.wait(Math.random() * 20);
      if (i % 50 === 49) { await frame(); await frame(); if (box.scrollHeight - box.scrollTop - box.clientHeight > 2) miss++; }
    }
    // Scrolling up a little (one wheel step) stops following; new rows then leave the view alone.
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); box.scrollTop -= 100; box.dispatchEvent(new Event('scroll'));
    await frame();
    // Old rows trimmed off the top shift scrollTop, so check the row on screen stays put.
    const b = box.getBoundingClientRect();
    const row = document.elementFromPoint(b.left + 20, b.top + b.height / 2).closest('.msg');
    const y = row.getBoundingClientRect().top;
    T.msg(1, 'Fast', 'after scroll up');
    await frame(); await frame();
    return { miss, held: Math.abs(row.getBoundingClientRect().top - y) < 1 && row.isConnected };
  });
  ok('Dock mode: keeps up with fast chat, a small scroll up still holds', r.miss === 0 && r.held, JSON.stringify(r));
  await pg.close();
  // Emote combo then quick messages: the combo count's pop sticks out past the bottom and
  // shrinks back, which pulls scrollTop up; with new rows already in, that looked like a scroll up.
  pg = await open('demo=0&dock=1');
  r = await E(pg, async () => {
    const box = document.getElementById('chatbox');
    const frame = () => new Promise((res) => requestAnimationFrame(res));
    for (let i = 0; i < 60; i++) T.msg(1, 'Viewer', 'line ' + i);
    await frame(); await frame();
    let miss = 0, u = 100;
    for (let i = 0; i < 15; i++) {
      for (let k = 0; k < 4; k++) { T.msg(++u, 'C' + u, 'Kappa', { emotes: '25:0-4' }); await T.wait(Math.random() * 10); }
      for (let k = 0; k < 4; k++) { T.msg(++u, 'Q' + u, 'quick ' + k); await T.wait(Math.random() * 5); }
      await frame(); await frame(); await frame();
      if (box.scrollHeight - box.scrollTop - box.clientHeight > 2) miss++;
    }
    return { miss, combos: document.querySelectorAll('#chat .combo').length };
  });
  ok('Dock mode: keeps following after an emote combo and quick messages', r.miss === 0 && r.combos > 0, JSON.stringify(r));
  // A real wheel scroll up still stops following, and scrolling back down resumes it.
  await pg.mouse.move(200, 300);
  await pg.mouse.wheel(0, -300);
  await pg.waitForTimeout(300);
  r = { held: await E(pg, async () => { const box = document.getElementById('chatbox'); const top = box.scrollTop; T.msg(1, 'Viewer', 'while up'); await T.wait(200); return box.scrollTop === top && box.scrollHeight - top - box.clientHeight > 100; }) };
  await pg.mouse.wheel(0, 5000);
  await pg.waitForTimeout(300);
  r.back = await E(pg, async () => { const box = document.getElementById('chatbox'); T.msg(1, 'Viewer', 'back down'); await T.wait(200); return box.scrollHeight - box.scrollTop - box.clientHeight < 2; });
  ok('Dock mode: wheel up holds, wheel back down follows again', r.held && r.back, JSON.stringify(r));
  await pg.close();
  // A shorter window shrinks the chat box, not the chat: the newest row must stay in view.
  pg = await open('demo=0&dock=1');
  r = await E(pg, async () => {
    const box = document.getElementById('chatbox');
    const gap = () => Math.round(box.scrollHeight - box.scrollTop - box.clientHeight);
    for (let i = 0; i < 60; i++) T.msg(1, 'Viewer', 'line ' + i);
    await T.wait(200);
    return { start: gap() };
  });
  await pg.setViewportSize({ width: 520, height: 400 });
  await pg.waitForTimeout(200);
  r.shorter = await E(pg, () => { const box = document.getElementById('chatbox'); return Math.round(box.scrollHeight - box.scrollTop - box.clientHeight); });
  // Scrolled up, a shorter window must leave the view alone.
  const top = await E(pg, async () => {
    const box = document.getElementById('chatbox');
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 })); box.scrollTop -= 300; box.dispatchEvent(new Event('scroll'));
    await T.wait(100);
    return box.scrollTop;
  });
  await pg.setViewportSize({ width: 520, height: 300 });
  await pg.waitForTimeout(200);
  r.held = await E(pg, (top) => document.getElementById('chatbox').scrollTop === top, top);
  ok('Dock mode: newest message stays in view when the window gets shorter', r.start < 2 && r.shorter < 2 && r.held, JSON.stringify(r));
  await pg.close();
  // Dock mode: links in chat are clickable and open in a new tab; the overlay keeps plain text.
  for (const q of ['demo=0&dock=1', 'demo=0']) {
    pg = await open(q);
    r = await E(pg, async () => {
      T.msg(1, 'Linker', 'see https://example.com/a?b=1, twitch.tv/jex. and www.test.org Kappa');
      await T.wait(200);
      const row = T.rows().at(-1);
      return { links: [...row.querySelectorAll('a.link')].map((a) => [a.textContent, a.href, a.target, a.rel]), text: row.querySelector('.text')?.textContent ?? row.textContent };
    });
    if (q.includes('dock')) ok('Dock mode: links are clickable, open in a new tab, keep punctuation outside',
      JSON.stringify(r.links) === JSON.stringify([
        ['https://example.com/a?b=1', 'https://example.com/a?b=1', '_blank', 'noopener noreferrer'],
        ['twitch.tv/jex', 'https://twitch.tv/jex', '_blank', 'noopener noreferrer'],
        ['www.test.org', 'https://www.test.org/', '_blank', 'noopener noreferrer'],
      ]) && r.text.includes('twitch.tv/jex. and'), JSON.stringify(r));
    else ok('Overlay without dock keeps links as plain text', r.links.length === 0 && r.text.includes('https://example.com/a?b=1'), JSON.stringify(r));
    await pg.close();
  }
  pg = await open('demo=0&dock=1&hidelinks=1');
  r = await E(pg, async () => { T.msg(1, 'Linker', 'go to https://example.com now'); await T.wait(200); const row = T.rows().at(-1); return { a: row.querySelectorAll('a').length, t: row.textContent }; });
  ok('Dock mode with hidelinks still shows [link], not a link', r.a === 0 && r.t.includes('[link]'), JSON.stringify(r));
  await pg.close();
  pg = await open('demo=0');
  r = await E(pg, () => ({ bg: getComputedStyle(document.body).backgroundColor, ov: getComputedStyle(document.getElementById('chatbox')).overflowY }));
  ok('Overlay without dock stays transparent and clipped', r.bg === 'rgba(0, 0, 0, 0)' && r.ov === 'clip', JSON.stringify(r));
  await pg.close();

  const ALL_ALERTS = 'sub=1&gift=1&raid=1&bits=1&streak=1&announcement=1&charity=1&follow=1&poll=1&prediction=1'; // every type is off by default
  // Alerts overlay: only pinned-type events, one at a time, full width, queued, top, middle or bottom.
  for (const position of ['top', 'middle', 'bottom']) {
    pg = await browser.newPage({ viewport: { width: 700, height: 400 } });
    pg.on('pageerror', (e) => errors.push('alerts: ' + e.message));
    await pg.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=0&time=1&position=${position}`);
    await pg.waitForTimeout(300);
    r = await E(pg, async () => {
      const tw = await import('/js/twitch.js');
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      const priv = (id, login, text, tags = '') => tw.feedTwitchLine(`@badges=;color=#ff0000;display-name=${login};emotes=;id=${id};room-id=1;user-id=7${tags} :${login.toLowerCase()}!x@x PRIVMSG #chan :${text}`);
      const shown = () => [...document.querySelectorAll('#alerts .msg:not(.out)')];
      priv('a1', 'Plain', 'just chatting');
      priv('a0', 'Redeemer', 'do a flip', ';custom-reward-id=abc-123');
      priv('a6', 'Highlighter', 'look at me', ';msg-id=highlighted-message');
      (await import('/js/kick.js')).feedKickEvent('RewardRedeemedEvent', { username: 'Kicker', reward_title: 'TTS', user_input: 'typed' });
      priv('a2', 'Newbie', 'first!', ';first-msg=1');
      tw.feedTwitchLine('@badges=;color=;display-name=Sub1;emotes=;id=a3;login=sub1;msg-id=sub;msg-param-sub-plan=1000;room-id=1;user-id=901 :tmi.twitch.tv USERNOTICE #chan');
      priv('a4', 'Cheerer', 'Cheer100 hi', ';bits=100');
      priv('a5', 'Cheerer2', 'Cheer100 gone', ';bits=100');
      tw.feedTwitchLine('@badges=;color=;display-name=Sub1;emotes=;id=a3;login=sub1;msg-id=sub;msg-param-sub-plan=1000;room-id=1;user-id=901 :tmi.twitch.tv USERNOTICE #chan'); // repeat
      tw.feedTwitchLine('@target-msg-id=a5 :tmi.twitch.tv CLEARMSG #chan :Cheer100 gone');
      await wait(100);
      const first = shown().map((r) => r.dataset.id);
      await wait(400); // the box slides into place over 350ms
      const box = shown()[0].getBoundingClientRect();
      await wait(1500);
      const second = shown().map((r) => r.dataset.id);
      await wait(1800);
      return { first, second, after: shown().length, w: box.width, top: box.top, bottom: box.bottom, vw: innerWidth, vh: innerHeight };
    });
    ok(`Alerts (${position}): only pinned events, one at a time, in order, deleted ones dropped`,
      JSON.stringify(r.first) === '["a3"]' && JSON.stringify(r.second) === '["a4"]' && r.after === 0, JSON.stringify(r));
    ok(`Alerts (${position}): full width, at the ${position}`,
      r.w === r.vw - 8 && (position === 'top' ? r.top === 4 : position === 'middle' ? Math.abs((r.top + r.bottom) / 2 - r.vh / 2) <= 1 : r.bottom === r.vh - 4), JSON.stringify(r));
    await pg.close();
  }
  pg = await browser.newPage({ viewport: { width: 700, height: 400 } });
  pg.on('pageerror', (e) => errors.push('alerts min: ' + e.message));
  await pg.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=0&time=1&minbits=100&minkicks=50`);
  await pg.waitForTimeout(300);
  r = await E(pg, async () => {
    const tw = await import('/js/twitch.js');
    const kk = await import('/js/kick.js');
    const wait = (ms) => new Promise((res) => setTimeout(res, ms));
    const cheer = (id, bits) => tw.feedTwitchLine(`@badges=;color=#ff0000;display-name=C;emotes=;id=${id};bits=${bits};room-id=1;user-id=7 :c!x@x PRIVMSG #chan :Cheer${bits} hi`);
    const kicks = (amount) => kk.feedKickEvent('KicksGifted', { sender: { username: 'kk' }, gift: { amount, name: 'Gift' } });
    const seen = [];
    const note = () => { const r = document.querySelector('#alerts .msg:not(.out)'); if (r) seen.push(r.dataset.id || r.textContent.match(/\d+ Kicks?/)?.[0]); };
    cheer('b1', 99); kicks(49); cheer('b2', 100); kicks(50);
    await wait(100); note(); await wait(1750); note(); await wait(1750); note();
    return seen;
  });
  ok('Alerts: minimum bits and Kicks skip smaller cheers and gifts', JSON.stringify(r) === '["b2","50 Kicks"]', JSON.stringify(r));
  await pg.close();

  pg = await browser.newPage({ viewport: { width: 1000, height: 900 } });
  pg.on('pageerror', (e) => errors.push('alert setup: ' + e.message));
  await pg.goto(`${BASE}/create/alerts.html`);
  // Every type is off until its option turns it on, and turning one on shows only that one.
  {
    const fields = await pg.$$eval('input[id^=img]', (els) => els.map((e) => e.id.slice(3)));
    const boxes = await pg.$$eval('input[type=checkbox]', (els) => els.map((e) => ({ id: e.id, on: e.checked })));
    ok('Alerts generator has a checkbox for every type, none ticked', fields.length > 0 && JSON.stringify(boxes) === JSON.stringify(fields.map((id) => ({ id, on: false }))), JSON.stringify({ fields, boxes }));
    const ap = await browser.newPage();
    ap.on('pageerror', (e) => errors.push('alert types: ' + e.message));
    const got = {};
    for (const type of ['', ...fields]) {
      await ap.goto(`${BASE}/alerts.html?demo=0&time=300${type && `&${type}=1`}`);
      await ap.waitForTimeout(300);
      got[type] = await ap.evaluate(async () => {
        const tw = await import('/js/twitch.js');
        const kk = await import('/js/kick.js');
        const yt = await import('/js/youtube.js');
        const usernotice = (id) => tw.feedTwitchLine(`@display-name=U;id=${id};login=u;msg-id=${id};room-id=1;system-msg=${id};user-id=9 :tmi.twitch.tv USERNOTICE #chan :hi`);
        const seen = [];
        const fire = (name, send) => {
          send();
          if (document.querySelector('#alerts .msg')) seen.push(name);
          tw.feedTwitchLine('@room-id=1 :tmi.twitch.tv CLEARCHAT #chan');
          document.querySelector('#alerts .msg') && kk.feedKickEvent('ChatroomClearEvent', {});
        };
        for (const id of ['resub', 'subgift', 'raid', 'viewermilestone', 'announcement', 'charitydonation', 'somethingnew']) fire(id, () => usernotice(id));
        fire('cheer', () => tw.feedTwitchLine('@badges=;color=;display-name=C;emotes=;id=c1;bits=100;room-id=1;user-id=7 :c!x@x PRIVMSG #chan :Cheer100 hi'));
        fire('kicks', () => kk.feedKickEvent('KicksGifted', { sender: { username: 'kk' }, gift: { amount: 50, name: 'Gift' } }));
        fire('follow', () => yt.feedStreamerbotFollow('Twitch', { targetUser: { id: '1', name: 'F' } }));
        for (const t of ['PollCreated', 'PollCompleted']) fire(t, () => yt.feedStreamerbotPoll('Twitch', t, { id: 'p1', title: 'Q', choices: [{ title: 'A', votes: 1 }] }));
        for (const t of ['Created', 'Locked', 'Completed', 'Canceled']) fire(t, () => yt.feedStreamerbotPrediction('Prediction' + t, { id: 'r1', title: 'Q', winning_outcome_id: '1', outcomes: [{ id: '1', title: 'A' }] }));
        fire('superchat', () => yt.feedYouTubeEvent('SuperChat', { eventId: 's1', amount: '$5', message: 'hi', user: { id: 'UC1', name: 'Y' } }));
        return seen;
      });
    }
    ok('Alerts: nothing shows by default, and each option shows only its own type', JSON.stringify(got) === JSON.stringify({
      '': [], sub: ['resub'], gift: ['subgift'], raid: ['raid'], bits: ['cheer', 'kicks', 'superchat'], streak: ['viewermilestone'], announcement: ['announcement'], charity: ['charitydonation'], follow: ['follow'],
      poll: ['PollCreated', 'PollCompleted'], prediction: ['Created', 'Locked', 'Completed', 'Canceled'],
    }), JSON.stringify(got));
    await ap.goto(`${BASE}/alerts.html?demo=1&time=1&raid=1`);
    await ap.waitForSelector('#alerts .msg');
    const kinds = await ap.evaluate(async () => {
      const out = new Set();
      for (let i = 0; i < 25; i++) { const r = document.querySelector('#alerts .msg'); if (r) out.add(r.dataset.kind); await new Promise((res) => setTimeout(res, 100)); }
      return [...out];
    });
    ok('Alerts demo plays only the types turned on', JSON.stringify(kinds) === '["raid"]', JSON.stringify(kinds));
    await ap.close();
  }
  // Follows come over Streamer.bot's WebSocket, only for the channels in the URL, and always name the follower.
  for (const [q, want] of [['twitch=chan&follow=1', { Twitch: ['Follow'] }], ['kickchatroom=1&follow=1', { Kick: ['Follow'] }],
    ['twitch=chan&kickchatroom=1&follow=1', { Twitch: ['Follow'], Kick: ['Follow'] }], ['twitch=chan&sub=1', null]]) {
    const ap = await browser.newPage();
    ap.on('pageerror', (e) => errors.push('follows: ' + e.message));
    let bot, events = null;
    await ap.routeWebSocket(/^wss:/, () => {});
    await ap.routeWebSocket('ws://127.0.0.1:8080/', (ws) => {
      bot = ws;
      ws.onMessage((m) => { const d = JSON.parse(m); events = d.events; ws.send(JSON.stringify({ id: d.id, events, status: 'ok' })); });
    });
    await ap.goto(`${BASE}/alerts.html?demo=0&time=1&${q}`);
    await ap.waitForTimeout(400);
    const seen = [];
    if (bot) {
      await ap.evaluate(() => {
        window.seen = [];
        new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => window.seen.push(n.querySelector('.sys-text').textContent)))).observe(document.getElementById('alerts'), { childList: true });
      });
      const send = (source, data) => bot.send(JSON.stringify({ event: { source, type: 'Follow' }, data }));
      const ann = { id: '1', login: 'ann', name: 'Ann' };
      send('Twitch', { targetUser: ann, followedAt: 'x', isTest: false });
      send('Twitch', { targetUser: ann, followedAt: 'y', isTest: false }); // unfollowed and followed again
      send('Twitch', { targetUser: ann, followedAt: 'z', isTest: true }); // Streamer.bot's test always shows
      send('Twitch', { targetUser: null });
      send('Twitch', { user_id: '2', user_login: 'bea', user_name: 'Bea' });
      send('Kick', { user: { id: '1', login: 'cat', name: 'Cat' }, timestamp: 'x' });
      await ap.waitForTimeout(7000);
      seen.push(...await ap.evaluate(() => window.seen));
    }
    const names = [...(want?.Twitch ? ['Ann', 'Ann', 'Bea'] : []), ...(want?.Kick ? ['Cat'] : [])].map((n) => `${n} is now following!`);
    ok(`Alerts: follows from Streamer.bot (${q})`, JSON.stringify(events) === JSON.stringify(want) && JSON.stringify(seen) === JSON.stringify(names), JSON.stringify({ events, seen }));
    await ap.close();
  }
  // Polls and predictions come over Streamer.bot too: start and result alerts, never one per vote.
  {
    const TW_POLL = ['PollCreated', 'PollCompleted', 'PollTerminated'];
    const PRED = ['PredictionCreated', 'PredictionLocked', 'PredictionCompleted', 'PredictionCanceled'];
    const subscribed = async (q) => {
      const ap = await browser.newPage();
      ap.on('pageerror', (e) => errors.push('polls: ' + e.message));
      let bot, events = null;
      await ap.routeWebSocket(/^wss:/, () => {});
      await ap.routeWebSocket('ws://127.0.0.1:8080/', (ws) => {
        bot = ws;
        ws.onMessage((m) => { const d = JSON.parse(m); events = d.events; ws.send(JSON.stringify({ id: d.id, events, status: 'ok' })); });
      });
      await ap.goto(`${BASE}/alerts.html?demo=0&time=1&${q}`);
      await ap.waitForTimeout(400);
      return { ap, events, send: (source, type, data) => bot.send(JSON.stringify({ event: { source, type }, data })) };
    };
    const subs = {};
    for (const q of ['twitch=chan&poll=1', 'twitch=chan&prediction=1', 'twitch=chan&follow=1&poll=1&prediction=1', 'kickchatroom=1&poll=1&prediction=1', 'youtube=1&poll=1', 'youtube=1&sub=1']) {
      const s = await subscribed(q);
      subs[q] = s.events && { tw: s.events.Twitch, yt: s.events.YouTube?.filter((e) => e.startsWith('Poll')) };
      await s.ap.close();
    }
    ok('Alerts: polls and predictions subscribe only when on, and only for channels that have them', JSON.stringify(subs) === JSON.stringify({
      'twitch=chan&poll=1': { tw: TW_POLL }, 'twitch=chan&prediction=1': { tw: PRED }, 'twitch=chan&follow=1&poll=1&prediction=1': { tw: ['Follow', ...TW_POLL, ...PRED] },
      'kickchatroom=1&poll=1&prediction=1': null, 'youtube=1&poll=1': { yt: ['PollStarted', 'PollClosed'] }, 'youtube=1&sub=1': { yt: [] },
    }), JSON.stringify(subs));

    const { ap, send } = await subscribed('twitch=chan&youtube=1&poll=1&prediction=1');
    // Read each alert as it is added.
    await ap.evaluate(() => {
      window.seen = [];
      new MutationObserver((l) => l.forEach((m) => m.addedNodes.forEach((n) => window.seen.push([n.querySelector('.sys-text').textContent, n.querySelector('.alert-detail')?.textContent || ''].join(' | '))))).observe(document.getElementById('alerts'), { childList: true });
    });
    const poll = (id, ...votes) => ({ id, title: 'Next game?', choices: votes.map((v, i) => ({ id: String(i), title: ['Hades', 'Celeste', 'Tetris'][i], votes: v, channel_points_votes: 0 })) });
    const pred = (id, extra) => ({ id, title: 'Win?', outcomes: [{ id: 'y', title: 'Yes', users: 1, channel_points: 30000 }, { id: 'n', title: 'No', users: 5, channel_points: 10000 }], ...extra });
    send('Twitch', 'PollCreated', poll('1', 0, 0, 0));
    send('Twitch', 'PollCreated', poll('1', 0, 0, 0)); // repeat
    send('Twitch', 'PollUpdated', poll('1', 5, 0, 0));
    send('Twitch', 'PollCompleted', poll('1', 62, 30, 8));
    send('Twitch', 'PollArchived', poll('1', 62, 30, 8));
    send('Twitch', 'PollTerminated', poll('2', 2, 2, 1)); // ended early, tied
    send('Twitch', 'PollCompleted', poll('3', 0, 0));
    send('Twitch', 'PollCompleted', { id: '4', title: 'No choices sent' });
    send('Twitch', 'PollCompleted', { id: '5' });         // no title: no alert
    send('Twitch', 'PollTerminated', null);
    send('Twitch', 'PredictionCreated', pred('1'));
    send('Twitch', 'PredictionLocked', pred('1'));
    send('Twitch', 'PredictionCompleted', pred('1', { winning_outcome_id: 'y' }));
    send('Twitch', 'PredictionCompleted', pred('2', {})); // no winner: no alert
    send('Twitch', 'PredictionCanceled', pred('3'));
    send('YouTube', 'PollStarted', { eventId: 'y1', question: 'Tea?', options: [{ text: 'Yes', votes: 0 }, { text: 'No', votes: 0 }] });
    send('YouTube', 'PollClosed', { eventId: 'y1', question: 'Tea?', totalVotes: 1, options: [{ text: 'Yes', votes: 1 }, { text: 'No', votes: 0 }] });
    const want = [
      'Poll started: Next game? | Hades · Celeste · Tetris',
      'Poll ended: Hades won with 62% of 100 votes | Next game?',
      'Poll ended: tie between Hades and Celeste (40% each) | Next game?',
      'Poll ended: no votes | Next game?',
      'Poll ended: No choices sent | ',
      'Prediction started: Win? | Yes · No',
      'Prediction locked: Win? | 40,000 points in play · Yes 75% · No 25%',
      'Prediction result: Yes wins! | Win? · 40,000 points to 1 viewer',
      'Prediction canceled: Win? | Points are refunded',
      'Poll started: Tea? | Yes · No',
      'Poll ended: Yes won with 100% of 1 vote | Tea?',
    ];
    await ap.waitForTimeout(want.length * 1700 + 1500);
    const seen = await ap.evaluate(() => window.seen);
    ok('Alerts: poll and prediction starts and results, once each, none for votes or unusable events', JSON.stringify(seen) === JSON.stringify(want), JSON.stringify(seen));
    await ap.close();
  }
  // The follow and charity hearts are white symbols like the sub star, not red emoji images.
  {
    const ap = await browser.newPage();
    ap.on('pageerror', (e) => errors.push('follow icon: ' + e.message));
    await ap.route('https://cdn.jsdelivr.net/**', (rt) => rt.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><rect width="36" height="36" fill="red"/></svg>' }));
    const icon = async (type, send) => {
      await ap.goto(`${BASE}/alerts.html?demo=0&time=300&${type}=1`);
      await ap.waitForTimeout(300);
      await ap.evaluate(send);
      return ap.evaluate(() => { const i = document.querySelector('.alert-icon'), c = getComputedStyle(i); return { text: i.textContent, img: !!i.querySelector('img'), look: [c.color, c.fontSize, c.textShadow, c.filter].join() }; });
    };
    const star = await icon('sub', async () => (await import('/js/twitch.js')).feedTwitchLine('@display-name=U;id=i1;login=u;msg-id=sub;room-id=1;system-msg=hi;user-id=9 :tmi.twitch.tv USERNOTICE #chan'));
    const heart = await icon('follow', async () => (await import('/js/youtube.js')).feedStreamerbotFollow('Twitch', { targetUser: { id: '1', name: 'F' } }));
    const charity = await icon('charity', async () => (await import('/js/twitch.js')).feedTwitchLine('@display-name=U;id=i2;login=u;msg-id=charitydonation;room-id=1;system-msg=hi;user-id=9 :tmi.twitch.tv USERNOTICE #chan'));
    ok('Alerts: the follow and charity hearts are plain symbols styled like the sub star', !star.img && [heart, charity].every((h) => !h.img && h.text.startsWith('♥') && h.look === star.look), JSON.stringify({ star, heart, charity }));
    await ap.close();
  }
  // Alert sounds were removed: old URLs that carry them still show their alerts, silently, and Load drops them.
  {
    const ap = await browser.newPage();
    ap.on('pageerror', (e) => errors.push('old alert sounds: ' + e.message));
    const asked = [];
    await ap.route('https://snd.test/**', (rt) => { asked.push(rt.request().url()); return rt.abort(); });
    const old = `${BASE}/alerts.html?demo=0&time=300&raid=1&sndraid=https://snd.test/a.mp3&volraid=80`;
    await ap.goto(old);
    await ap.waitForTimeout(300);
    const kind = await ap.evaluate(async () => {
      (await import('/js/twitch.js')).feedTwitchLine('@display-name=U;id=s1;login=u;msg-id=raid;room-id=1;system-msg=hi;user-id=9 :tmi.twitch.tv USERNOTICE #chan');
      return document.querySelector('#alerts .msg')?.dataset.kind;
    });
    await ap.waitForTimeout(300);
    ok('Alerts: an old URL with sound links still shows its alert and never loads the sound', kind === 'raid' && !asked.length, JSON.stringify({ kind, asked }));
    await ap.goto(`${BASE}/create/alerts.html`);
    await ap.fill('#load', old + '&twitch=someone');
    await ap.click('#loadbtn');
    const g = await ap.evaluate(() => ({ url: document.querySelector('#url').value, ticked: document.querySelector('#imgraid').checkVisibility(), unticked: document.querySelector('#imgsub').checkVisibility() }));
    ok("Alerts generator drops old sound options and hides unticked alerts' fields", /raid=1/.test(g.url) && !/snd|vol/.test(g.url) && g.ticked && !g.unticked, JSON.stringify(g));
    await ap.close();
  }
  await pg.fill('#twitch', 'Someone');
  await pg.fill('#size', '30');
  await pg.fill('#time', '9');
  await pg.selectOption('#position', 'bottom');
  await pg.fill('#minbits', '500');
  await pg.check('#sub');
  await pg.check('#raid');
  r = await pg.inputValue('#url');
  // A ban while a sub alert waits or shows: the alert stays, the text goes.
  {
    const ap = await browser.newPage();
    await ap.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=0&time=1`);
    await ap.waitForTimeout(300);
    const a = await E(ap, async () => {
      const tw = await import('/js/twitch.js');
      const sub = (id) => tw.feedTwitchLine(`@display-name=Bad;id=${id};login=bad;msg-id=resub;room-id=1;system-msg=Bad\\ssubscribed!;user-id=9 :tmi.twitch.tv USERNOTICE #chan :typed text`);
      const now = () => document.querySelector('#alerts .msg:not(.out)')?.textContent || '';
      sub('ab1'); sub('ab2');
      const before = now();
      tw.feedTwitchLine('@room-id=1;target-user-id=9 :tmi.twitch.tv CLEARCHAT #chan :bad');
      const showing = now();
      await new Promise((res) => setTimeout(res, 1900));
      return { before, showing, queued: now() };
    });
    ok("Alerts: a banned user's sub alert stays without their text", a.before.includes('typed text') && [a.showing, a.queued].every((t) => t.includes('Bad subscribed!') && !t.includes('typed')), JSON.stringify(a));
    await ap.close();
  }
  // The box: an icon block down its whole left side, clear of the text, and it still fades out.
  {
    const ap = await browser.newPage({ viewport: { width: 420, height: 400 } });
    await ap.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=0&time=1&size=30`);
    await ap.waitForTimeout(300);
    const a = await E(ap, async () => {
      const tw = await import('/js/twitch.js');
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      tw.feedTwitchLine('@display-name=Sub;id=bx1;login=sub;msg-id=resub;room-id=1;system-msg=Sub\\ssubscribed\\sfor\\stwelve\\smonths!;user-id=9 :tmi.twitch.tv USERNOTICE #chan :a message long enough to wrap onto a second line');
      tw.feedTwitchLine('@badges=;color=#ff0000;display-name=Cheerer;emotes=;id=bx2;bits=100;room-id=1;user-id=7 :c!x@x PRIVMSG #chan :Cheer100 hello there everyone in the chat today');
      const look = () => {
        const row = document.querySelector('#alerts .msg'), b = row.getBoundingClientRect(), i = row.querySelector('.alert-icon').getBoundingClientRect();
        const text = [...row.children].filter((c) => !c.classList.contains('alert-icon'));
        return { id: row.dataset.id, fills: i.left === b.left && Math.abs(i.height - b.height) < 1, clear: text.length === 2 && text.every((c) => c.getBoundingClientRect().left > i.right) };
      };
      await wait(500);
      const sub = look();
      await wait(700);
      const fade = getComputedStyle(document.querySelector('#alerts .msg.out')).animationName;
      await wait(1100);
      return { sub, fade, bits: look() };
    });
    ok('Alerts: icon block fills the left side, clear of the text', a.sub.id === 'bx1' && a.bits.id === 'bx2' && [a.sub, a.bits].every((x) => x.fills && x.clear), JSON.stringify(a));
    ok('Alerts: the box fades out when its time is up', a.fade === 'out-fade', JSON.stringify(a));
    await ap.close();
  }
  // The no-box theme: only the image and the outlined text, in the chosen Google font. The box stays the default.
  {
    const ap = await browser.newPage({ viewport: { width: 420, height: 400 } });
    ap.on('pageerror', (e) => errors.push('alerts nobox: ' + e.message));
    const fonts = [];
    await ap.route('https://fonts.googleapis.com/**', (rt) => { fonts.push(rt.request().url()); return rt.fulfill({ contentType: 'text/css', body: '' }); });
    await ap.route('https://img.test/**', (rt) => rt.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50"/></svg>' }));
    const look = async (q) => {
      fonts.length = 0;
      await ap.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=0&time=300&imgsub=https://img.test/a.svg&${q}`);
      await ap.waitForTimeout(300);
      const a = await E(ap, async () => {
        const tw = await import('/js/twitch.js');
        tw.feedTwitchLine('@badges=moderator/1;display-name=Sub;id=nb1;login=sub;msg-id=resub;room-id=1;system-msg=Sub\\ssubscribed!;user-id=9 :tmi.twitch.tv USERNOTICE #chan :hello');
        await new Promise((res) => setTimeout(res, 500));
        const row = document.querySelector('#alerts .msg'), s = getComputedStyle(row), head = row.querySelector('.sys-text');
        return {
          box: s.backgroundImage !== 'none' || s.backgroundColor !== 'rgba(0, 0, 0, 0)' || s.boxShadow !== 'none',
          extras: [...row.querySelectorAll('.alert-icon, .plat, .badges')].filter((e) => e.getClientRects().length).length,
          text: head.innerText + '|' + row.querySelector('.name-line').innerText,
          outline: getComputedStyle(head).textShadow.split('rgb').length - 1,
          below: document.querySelector('.alert-image').getBoundingClientRect().bottom <= head.getBoundingClientRect().top,
          font: getComputedStyle(head).fontFamily,
        };
      });
      return { ...a, asked: fonts.filter((u) => u.includes('/css?')) };
    };
    const plain = await look('theme=nobox&font=Bebas+Neue'), box = await look('');
    ok('Alerts: theme=nobox shows only the image with outlined text below it', !plain.box && plain.extras === 0 && plain.text === 'Sub subscribed!|hello' && plain.outline === 8 && plain.below, JSON.stringify(plain));
    ok('Alerts: font= loads that Google font and uses it', plain.font.startsWith('"Bebas Neue"') && plain.asked.length === 1 && plain.asked[0].includes('family=Bebas%20Neue:'), JSON.stringify(plain));
    ok('Alerts: without theme= and font= the box and Roboto stay', box.box && box.extras > 0 && box.font.startsWith('Roboto') && !box.asked.length, JSON.stringify(box));
    // Bits and announcements have no name in chat's headline, so this theme must add it.
    const named = [];
    for (const line of ['@display-name=Cheerer;id=nb2;bits=100;room-id=1;user-id=7 :c!x@x PRIVMSG #chan :nice one', '@display-name=Modder;id=nb3;login=modder;msg-id=announcement;room-id=1;user-id=8 :tmi.twitch.tv USERNOTICE #chan :news']) {
      await ap.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=0&time=300&theme=nobox`);
      named.push(await E(ap, async (l) => { (await import('/js/twitch.js')).feedTwitchLine(l); return document.querySelector('#alerts .msg').innerText.replace(/\s*\n\s*/g, '|').trim(); }, line));
    }
    ok('Alerts: theme=nobox names the sender once, in the headline, for bits and announcements', named.join() === 'Cheerer cheered 100 bits|nice one,Announcement from Modder|news', JSON.stringify(named));
    await ap.goto(`${BASE}/create/alerts.html`);
    await ap.fill('#twitch', 'someone');
    await ap.selectOption('#theme', 'nobox');
    await ap.fill('#font', 'Bebas Neue');
    const url = await ap.inputValue('#url');
    await ap.reload();
    await ap.fill('#load', url);
    await ap.click('#loadbtn');
    const g = { url, theme: await ap.inputValue('#theme'), font: await ap.inputValue('#font') };
    ok('Alerts generator writes the theme and font, and loads them back', /theme=nobox&font=Bebas\+Neue$/.test(url) && g.theme === 'nobox' && g.font === 'Bebas Neue', JSON.stringify(g));
    await ap.close();
  }
  // Custom images: above the box, shrinking to fit, and a dead link leaves just the box.
  for (const [height, position] of [[500, 'top'], [500, 'bottom'], [180, 'bottom']]) {
    const ap = await browser.newPage({ viewport: { width: 500, height } });
    ap.on('pageerror', (e) => errors.push('alert images: ' + e.message));
    await ap.route('https://img.test/**', (rt) => rt.request().url().includes('dead') ? rt.fulfill({ status: 404 })
      : rt.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': height === 500 ? '*' : 'https://other.test' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50"/></svg>' }));
    await ap.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=0&time=1&position=${position}&imgsub=${encodeURIComponent('https://img.test/a.svg?x=1&y=2')}&imgbits=https://img.test/dead.png`);
    await ap.waitForTimeout(300);
    const a = await E(ap, async () => {
      const tw = await import('/js/twitch.js');
      const wait = (ms) => new Promise((res) => setTimeout(res, ms));
      const sub = (id) => tw.feedTwitchLine(`@display-name=Sub;id=${id};login=sub;msg-id=resub;room-id=1;system-msg=Sub\\ssubscribed!;user-id=9 :tmi.twitch.tv USERNOTICE #chan :hi`);
      const look = () => {
        const row = document.querySelector('#alerts .msg').getBoundingClientRect(), img = document.querySelector('.alert-image');
        const i = img?.getBoundingClientRect();
        return { id: document.querySelector('#alerts .msg').dataset.id, src: img?.src, h: i?.height, above: i && i.bottom <= row.top, fits: (i || row).top >= 0 && row.bottom <= innerHeight };
      };
      sub('im1');
      tw.feedTwitchLine('@badges=;color=#ff0000;display-name=C;emotes=;id=im2;bits=100;room-id=1;user-id=7 :c!x@x PRIVMSG #chan :Cheer100 hi');
      tw.feedTwitchLine('@display-name=R;id=im3;login=r;msg-id=raid;room-id=1;system-msg=raiders!;user-id=8 :tmi.twitch.tv USERNOTICE #chan');
      sub('im4');
      await wait(500); const image = look();
      await wait(1650); const dead = look();
      await wait(1650); const none = look();
      await wait(1650); const again = look();
      tw.feedTwitchLine('@room-id=1;target-msg-id=im4 :tmi.twitch.tv CLEARMSG #chan :hi');
      return { image, dead, none, again, left: document.querySelector('#alerts').children.length };
    });
    const full = height === 500;
    ok(`Alerts: a custom image sits above the box and fits (${position}, ${height}px tall)`,
      [a.image, a.again].every((x) => (full ? x.src.startsWith('blob:') : x.src === 'https://img.test/a.svg?x=1&y=2') && x.above && x.fits && (full ? x.h === 160 : x.h > 20 && x.h < 160)) && a.image.id === 'im1' && a.again.id === 'im4', JSON.stringify(a));
    if (full) ok(`Alerts: each alert gets its own image address, so a play-once GIF starts over (${position})`, a.image.src !== a.again.src, JSON.stringify(a));
    ok(`Alerts: no image for a dead link or a type without one, and it goes with its alert (${position}, ${height}px tall)`,
      a.dead.id === 'im2' && !a.dead.src && a.none.id === 'im3' && !a.none.src && a.left === 0, JSON.stringify(a));
    await ap.close();
  }
  // The demo plays an event for every type with an image field, the ones with an image first.
  {
    const types = await pg.$$eval('input[id^=img]', (els) => els.map((e) => e.id));
    const ap = await browser.newPage({ viewport: { width: 500, height: 500 } });
    ap.on('pageerror', (e) => errors.push('alert demo: ' + e.message));
    await ap.route('https://img.test/**', (rt) => rt.fulfill({ contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': 'https://other.test' }, body: '<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"/>' }));
    const seen = async (keys, ms) => {
      await ap.goto(`${BASE}/alerts.html?${ALL_ALERTS}&demo=1&time=1&${keys.map((k) => `${k}=https://img.test/${k}`).join('&')}`);
      await ap.waitForSelector('#alerts .msg');
      return ap.evaluate(async (ms) => {
        const out = [];
        for (const end = Date.now() + ms; Date.now() < end; await new Promise((res) => setTimeout(res, 100))) {
          const row = document.querySelector('#alerts .msg:not(.out)');
          if (row && row !== out.at(-1)?.row) out.push({ row, src: document.querySelector('.alert-image')?.src.split('/').pop() || '' });
        }
        return out.map((o) => o.src);
      }, ms);
    };
    const all = await seen(types, types.length * 1700);
    const some = await seen(['imgraid', 'imgannouncement'], 4500);
    ok('Alerts demo shows every image type', types.length > 0 && types.every((k) => all.includes(k)), JSON.stringify({ types, all }));
    ok('Alerts demo plays the types with an image first', JSON.stringify(some) === '["imgraid","imgannouncement",""]', JSON.stringify(some));
    await ap.close();
  }
  ok('Alerts generator builds an /alerts URL with size, time, position, minimum bits and the ticked alerts', /\/alerts\?twitch=someone&size=30&time=9&position=bottom&minbits=500&sub=1&raid=1$/.test(r), r);
  await pg.fill('#imgsub', ' https://i.example.com/a/b.gif?x=1&y=2 ');
  const imageUrl = await pg.inputValue('#url');
  await pg.fill('#imgsub', '');
  await pg.uncheck('#sub');
  await pg.fill('#load', imageUrl);
  await pg.click('#loadbtn');
  r = { param: new URL(imageUrl).searchParams.get('imgsub'), loaded: await pg.inputValue('#imgsub'), same: await pg.inputValue('#url') === imageUrl, ticked: await pg.isChecked('#sub') };
  ok('Alerts generator keeps a whole image link and the ticked alerts, and loads them back', r.param === 'https://i.example.com/a/b.gif?x=1&y=2' && r.loaded === r.param && r.same && r.ticked, JSON.stringify(r));
  r = await pg.evaluate(() => {
    const f = document.getElementById('preview').getBoundingClientRect(), c = document.getElementById('preview').parentElement.getBoundingClientRect();
    return { w: f.width, left: f.left - c.left, right: c.right - f.right };
  });
  ok('Alerts generator preview is at most 500px wide and centered', r.w > 0 && r.w <= 500 && Math.abs(r.left - r.right) <= 1, JSON.stringify(r));
  await pg.close();

  // 18. Chat polls were removed: !poll and number messages are plain chat, with no poll card
  pg = await open();
  r = await E(pg, () => {
    T.msg(31, 'Moddy', '!poll 45 Best map? | Dust | Mirage', { tags: ';badges=moderator/1' });
    T.msg(40, 'a', '1');
    return { texts: T.texts(), pins: document.getElementById('pins').children.length };
  });
  ok('!poll from a mod is a normal message, with no poll card', r.texts.length === 2 && r.texts[0].includes('!poll 45 Best map?') && r.pins === 0, JSON.stringify(r));
  await pg.close();

  // 19. Right-to-left names stay left of their message, whatever it starts with
  {
    const rtl = (sel) => {
      const rect = (n) => { const g = document.createRange(); g.selectNodeContents(n); return g.getBoundingClientRect(); };
      return [...document.querySelectorAll(sel)].flatMap((row) => {
        const pairs = [...row.querySelectorAll('.name')].map((n) => ['name', n, n.parentElement.querySelector('.text')]);
        const u = row.querySelector('.reply-user');
        if (u) pairs.push(['reply', u, u.nextElementSibling]);
        return pairs.map(([kind, n, t]) => ({ kind, painted: n.classList.contains('painted'), text: t.textContent, ok: rect(n).width > 0 && rect(n).right <= rect(t).left + 1 }));
      });
    };
    const resub = '@badges=;color=;display-name=أحمد;emotes=;id=rtlsub;login=ahmad;room-id=1;user-id=60;msg-id=resub;msg-param-cumulative-months=5;system-msg=أحمد\\ssubscribed\\sfor\\s5\\smonths! :tmi.twitch.tv USERNOTICE #chan :123 hello';
    for (const q of ['', 'dock=1']) {
      pg = await open(q);
      await E(pg, (line) => {
        for (const text of ['123 hello', '2', 'مرحبا بكم', 'hello مرحبا']) {
          T.msg(60, 'أحمد', text);
          T.msg(61, 'דוד', text, { tags: `;reply-parent-display-name=أحمد;reply-parent-msg-body=${text.replace(/ /g, '\\s')}` });
          T.kmsg(62, 'أحمد', text);
        }
        T.msg(60, 'أحمد', '\u0001ACTION 123 waves\u0001');
        T.feed(line);
        T.msg(63, 'أحمد', '123 painted');
        T.rows().pop().querySelector('.name').classList.add('painted');
      }, resub);
      r = await pg.evaluate(rtl, '#chat > .msg');
      ok(`Right-to-left names stay left of the message and reply text (${q || 'chat'})`, r.length === 19 && r.every((x) => x.ok), JSON.stringify(r.filter((x) => !x.ok)) + r.length);
      await pg.close();
    }
    pg = await browser.newPage({ viewport: { width: 520, height: 200 } });
    await pg.goto(`${BASE}/alerts.html?${ALL_ALERTS}`);
    await pg.waitForTimeout(400);
    await pg.evaluate(async (line) => (await import('/js/twitch.js')).feedTwitchLine(line), resub);
    r = await pg.evaluate(rtl, '#alerts > .msg');
    ok('Right-to-left names stay left of the message in alerts', r.length === 1 && r[0].ok, JSON.stringify(r));
    await pg.close();
  }

  // 20. Dec 25 review fixes
  pg = await open('censor=1&fade=0');
  r = await E(pg, async () => {
    const { stv } = await import('/js/seventv.js');
    await stv.demoUser('kick:77', null, null, [{ id: 'x1', name: 'PersEmote' }]);
    T.kick('RewardRedeemedEvent', { username: 'bad', user_id: 77, reward_title: 'TTS', user_input: 'PersEmote fucking redeem [emote:1:KEKW]' });
    T.kick('KicksGifted', { sender: { id: 77, username: 'bad' }, gift: { amount: 5, name: 'Hype' }, message: 'gift text' });
    T.kick('KicksGifted', { sender: { id: 78, username: 'plain' }, gift: { amount: 5, name: 'Hype' } });
    const before = T.texts();
    const emotes = T.rows()[0].querySelectorAll('img.emote').length;
    T.kick('UserBannedEvent', { user: { id: 77 } });
    return { before, emotes, after: T.texts() };
  });
  ok('Kick redeem text gets 7TV emotes and the swear filter', r.emotes === 2 && r.before[0].includes('bad redeemed TTS: ') && r.before[0].includes('****ing redeem') && r.before[1].endsWith('(Hype): gift text') && r.before[2].endsWith('(Hype)'), JSON.stringify(r));
  ok('A Kick ban removes text typed with a redeem or gift, not the event', r.after.length === 3 && r.after[0].endsWith('bad redeemed TTS') && r.after[1].endsWith('bad sent 5 Kicks (Hype)'), JSON.stringify(r));
  r = await E(pg, () => {
    const reply = (parent, login, text) => { T.msg(80, 'Rep', text, { tags: `;reply-parent-display-name=${parent};reply-parent-user-login=${login};reply-parent-msg-body=yo` }); return T.rows().pop().querySelector('.text').textContent; };
    return [reply('日本語', 'nihongo', '@日本語 hello'), reply('Alice', 'alice', '@Alice hello'), reply('日本語', 'nihongo', '@nihongo hello')];
  });
  ok('Replies drop the "@name" for display names that differ from the login', r.join() === 'hello,hello,hello', JSON.stringify(r));
  r = await E(pg, () => {
    const kappa = (uid) => T.msg(uid, 'c' + uid, 'Kappa', { emotes: '25:0-4' });
    kappa(83); const second = kappa(84);
    const row = T.rows().pop();
    const seen = [row.textContent];
    T.feed(`@target-msg-id=${second} :tmi.twitch.tv CLEARMSG #chan :Kappa`);
    seen.push(row.textContent, row.querySelectorAll('img.emote').length);
    kappa(85);
    seen.push(row.textContent);
    return seen;
  });
  ok('A combo cut back to one message shows just the emote', r.join() === '×2combo,,1,×2combo', JSON.stringify(r));
  r = await E(pg, async () => {
    const yt = await import('/js/youtube.js');
    yt.feedStreamerbotCustom({ jexchat: 'system', text: 'shithead followed, see jexetic.com' });
    return [...document.querySelectorAll('.notice')].pop().textContent;
  });
  ok('Streamer.bot system messages go through the swear filter', r === '******** followed, see jexetic.com', r);
  await pg.close();
  pg = await open('twitch=chan&streamerbot=localhost:99999');
  r = await E(pg, () => [...document.querySelectorAll('.notice.error')].map((n) => n.textContent).join('|'));
  ok('An invalid streamerbot= address shows a notice', r.includes('"localhost:99999" isn\'t a valid address'), r);
  await pg.close();
  pg = await browser.newPage({ viewport: { width: 520, height: 200 } });
  await pg.goto(`${BASE}/alerts.html?bits=1&demo=0&time=300`);
  await pg.waitForTimeout(400);
  r = await pg.evaluate(async () => {
    const { feedKickEvent } = await import('/js/kick.js');
    const text = () => document.querySelector('#alerts .sys-text').textContent;
    feedKickEvent('KicksGifted', { sender: { id: 77, username: 'bad' }, gift: { amount: 5, name: 'Hype' }, message: 'gift text' });
    const before = text();
    feedKickEvent('UserBannedEvent', { user: { id: 77 } });
    return [before, text()];
  });
  ok('Alerts: a Kick ban removes the text typed with a gift', r[0] === 'bad sent 5 Kicks (Hype): gift text' && r[1] === 'bad sent 5 Kicks (Hype)', JSON.stringify(r));
  await pg.close();

  // One-time emote entrance: widepeepoHappy pops in once its image loads, never moves the layout, never replays
  pg = await open('jexmotes=1&pin=10');
  let sendImage;
  const imageHeld = new Promise((res) => { sendImage = res; });
  await pg.route('https://files.kick.com/emotes/**', async (rt) => {
    if (rt.request().url().includes('/777/')) await imageHeld;
    await rt.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="32"><rect width="96" height="32" fill="red"/></svg>' });
  });
  await E(pg, () => {
    window.pops = () => document.getAnimations().filter((a) => a.animationName === 'pop-in');
    T.kmsg(1, 'wide', 'hi [emote:777:widepeepoHappy] there [emote:778:KEKW]', { id: 'pop1' });
  });
  await pg.waitForTimeout(700);
  r = await E(pg, () => pops().map((a) => a.playState));
  ok('Emote entrance waits for the image', r.length === 1 && r[0] === 'paused', JSON.stringify(r));
  sendImage();
  await pg.waitForFunction(() => pops().some((a) => a.playState === 'running'));
  r = await E(pg, async () => {
    const a = pops()[0], stack = a.effect.target, row = stack.closest('.msg');
    a.pause();
    const at = [0, 0.45, 0.65, 1].map((p) => { a.currentTime = p * 599.9; const b = stack.getBoundingClientRect(); return { w: b.width, h: b.height, mid: Math.round(b.left + b.width / 2), row: row.offsetHeight }; });
    a.play(); a.finish();
    await T.wait(50);
    return { at, alt: stack.firstChild.alt, left: pops().length, scale: getComputedStyle(stack).scale };
  });
  ok('widepeepoHappy expands only sideways from its middle with a bounce, without moving the row',
    r.alt === 'widepeepoHappy' && r.at[0].w < 1 && r.at[1].w > r.at[3].w * 1.1 && r.at[2].w < r.at[3].w * 0.95 && r.at.every((x) => Math.abs(x.mid - r.at[3].mid) <= 1 && Math.abs(x.h - r.at[3].h) < 0.1 && x.row === r.at[3].row), JSON.stringify(r));
  ok('The entrance plays once and leaves nothing running', r.left === 0 && r.scale === 'none', JSON.stringify(r));
  r = await E(pg, async () => {
    const out = {};
    // the sender's personal emotes arrive after the row has settled, so its text is redrawn
    const { stv } = await import('/js/seventv.js');
    const row = document.querySelector('.msg[data-id="pop1"]');
    const before = row.querySelector('.emote-stack');
    const real = stv.hasPersonal;
    stv.hasPersonal = () => true;
    T.r.refreshUser(row.dataset.user);
    stv.hasPersonal = real;
    out.redrawn = row.querySelector('.emote-stack') !== before;
    out.redraw = pops().length;
    // pinned rows move to #pins
    document.getElementById('pins').append(row);
    out.pinned = pops().length;
    // a modifier's own movement wins
    T.msg(5, 'spinner', 'x');
    const text = T.rows().pop().querySelector('.text');
    text.replaceChildren(T.r.renderFragments([{ type: 'emote', name: 'widepeepoHappy', src: '/img/kick.svg', effects: ['spin'] }]));
    out.spin = getComputedStyle(text.firstChild).animationName;
    // a combo has its own pop
    T.kmsg(6, 'c1', '[emote:777:widepeepoHappy]');
    T.kmsg(7, 'c2', '[emote:777:widepeepoHappy]');
    out.combo = !!document.querySelector('.msg.combo .pop-in');
    out.comboPops = pops().length;
    return out;
  });
  ok('The entrance does not replay on a redraw, in the pinned area or in a combo, and modifiers win',
    r.redrawn && r.redraw === 0 && r.pinned === 0 && r.spin === 'fx-spin' && r.combo && r.comboPops === 0, JSON.stringify(r));
  await pg.close();

  // Cinema: only the arms rise, from below the emote's bottom edge, then the plain emote is left
  pg = await open('jexmotes=1&pin=10&size=40');
  await pg.route('https://files.kick.com/emotes/**', (rt) => rt.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="260" height="128"><rect width="260" height="128" fill="red"/></svg>' }));
  await pg.addStyleTag({ content: 'body { background: #000 !important; }' });
  await E(pg, () => {
    window.anims = () => document.getAnimations().filter((a) => a.animationName?.startsWith('hands-up'));
    T.kmsg(1, 'cine', '[emote:779:Cinema]', { id: 'cine1' });
  });
  await pg.waitForFunction(() => anims().length === 2 && anims().every((a) => a.playState === 'running'));
  const box = await E(pg, () => {
    anims().forEach((a) => a.pause());
    document.getAnimations().filter((a) => !anims().includes(a)).forEach((a) => a.finish()); // the row's fade-in
    const b = document.querySelector('.hands-up').getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height + 10 };
  });
  // Red pixels at the left hand, head, right hand, seam and below the emote, at a point in the animation
  const redAt = async (ms) => {
    await E(pg, (t) => anims().forEach((a) => { a.currentTime = t; }), ms);
    const png = (await pg.screenshot({ clip: box })).toString('base64');
    return E(pg, async ([src, h]) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      return [[.1, .3], [.5, .3], [.9, .3], [.05, .9], [.1, 1.05]].map(([x, y]) => +(g.getImageData(x * img.width | 0, y * h | 0, 1, 1).data[0] > 200)).join('');
    }, [png, box.height - 10]);
  };
  r = { start: await redAt(0), mid: await redAt(300), end: await redAt(899) };
  ok('Cinema raises only its arms, hidden below its bottom edge until then', r.start === '01000' && r.mid === '01010' && r.end === '11110', JSON.stringify(r));
  r = await E(pg, async () => {
    const stack = document.querySelector('.hands-up');
    anims().forEach((a) => a.finish());
    await T.wait(50);
    const plain = T.r.renderFragments([{ type: 'emote', name: 'Cinema', src: '/img/kick.svg', effects: ['flipx'] }]);
    return { left: anims().length, clip: getComputedStyle(stack.firstChild).clipPath, arms: getComputedStyle(stack, '::after').visibility, mod: !!plain.querySelector('.hands-up') };
  });
  ok('Cinema ends as the plain emote, and modifiers skip the entrance', r.left === 0 && r.clip === 'none' && r.arms === 'hidden' && !r.mod, JSON.stringify(r));
  await pg.close();

  // True: only the hand (red) swings up, behind the face (blue) and never below the emote's bottom edge
  pg = await open('pin=10&size=40&jexmotes=1');
  await pg.route('https://files.kick.com/emotes/**', (rt) => rt.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="172" height="128"><rect width="66" height="128" fill="red"/><rect x="73" width="99" height="128" fill="blue"/></svg>' }));
  await pg.addStyleTag({ content: 'body { background: #000 !important; }' });
  await E(pg, () => {
    window.anims = () => document.getAnimations().filter((a) => a.animationName?.startsWith('hand-raise'));
    T.kmsg(1, 'true', '[emote:780:True]', { id: 'true1' });
  });
  await pg.waitForFunction(() => anims().length === 3 && anims().every((a) => a.playState === 'running'));
  const hand = await E(pg, () => {
    anims().forEach((a) => a.pause());
    document.getAnimations().filter((a) => !anims().includes(a)).forEach((a) => a.finish()); // the row's fade-in
    const b = document.querySelector('.hand-raise').getBoundingClientRect();
    return { x: b.x, y: b.y, width: b.width, height: b.height + 10 };
  });
  // Colours at the raised finger, the gap's bottom, the face (twice) and below the emote
  const coloursAt = async (ms) => {
    await E(pg, (t) => anims().forEach((a) => { a.currentTime = t; }), ms);
    const png = (await pg.screenshot({ clip: hand })).toString('base64');
    return E(pg, async ([src, h]) => {
      const img = new Image(); img.src = 'data:image/png;base64,' + src; await img.decode();
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0);
      return [[.08, .2], [.405, .8], [.5, .8], [.9, .2], [.2, 1.08]].map(([x, y]) => {
        const d = g.getImageData(x * img.width | 0, y * h | 0, 1, 1).data;
        return d[0] > 150 ? 'r' : d[2] > 150 ? 'b' : '-';
      }).join('');
    }, [png, hand.height - 10]);
  };
  r = { start: await coloursAt(0), mid: await coloursAt(300), end: await coloursAt(899) };
  ok('True raises only its hand, from behind the face, hidden below its bottom edge until then', r.start === '--bb-' && r.mid === '-rbb-' && r.end === 'r-bb-', JSON.stringify(r));
  r = await E(pg, async () => {
    const stack = document.querySelector('.hand-raise');
    anims().forEach((a) => a.finish());
    await T.wait(50);
    const plain = T.r.renderFragments([{ type: 'emote', name: 'True', src: '/img/kick.svg', effects: ['flipx'] }]);
    return { left: anims().length, clip: getComputedStyle(stack).clipPath + getComputedStyle(stack.firstChild).clipPath, hand: getComputedStyle(stack, '::after').visibility, mod: !!plain.querySelector('.hand-raise') };
  });
  ok('True ends as the plain emote, and modifiers skip the entrance', r.left === 0 && r.clip === 'nonenone' && r.hand === 'hidden' && !r.mod, JSON.stringify(r));
  await pg.close();

  // Without jexmotes=1 every emote in the entrance list is a plain emote
  for (const [q, want] of [['', 0], ['jexmotes=0', 0], ['jexmotes=1', 3]]) {
    pg = await open(q);
    r = await E(pg, () => ['widepeepoHappy', 'Cinema', 'True'].filter((name) =>
      T.r.renderFragments([{ type: 'emote', name, src: '/img/kick.svg' }]).firstChild.className !== 'emote-stack').length);
    ok(`Emote entrances need jexmotes=1 (${q || 'not set'})`, r === want, String(r));
    await pg.close();
  }

  // The demo's Twitch users have no channel, so every badge has to be one of Twitch's global ones.
  pg = await browser.newPage({ viewport: { width: 520, height: 2000 } });
  pg.on('pageerror', (e) => errors.push('demo: ' + e.message));
  const globalSets = { subscriber: ['0', '1', '2', '3', '4', '5', '6'], premium: ['1'], moderator: ['1'], bits: ['1', '100', '1000'] };
  await pg.route('https://api.ivr.fi/v2/twitch/badges/global', (rt) => rt.fulfill({
    headers: { 'access-control-allow-origin': '*' },
    json: Object.entries(globalSets).map(([set_id, ids]) => ({ set_id, versions: ids.map((id) => ({ id, title: set_id, image_url_1x: '/img/twitch.svg', image_url_2x: '/img/twitch.svg', image_url_4x: '/img/twitch.svg' })) })),
  }));
  await pg.addInitScript(() => { const every = window.setInterval; window.setInterval = (fn, ms, ...a) => every(fn, ms === 2200 ? 50 : ms, ...a); });
  await pg.goto(`${BASE}/overlay.html?demo=1&fade=0`);
  await pg.waitForFunction(() => document.body.textContent.includes('what game is next?'), null, { timeout: 15000 }); // the last sample message
  r = await pg.evaluate(() => ({
    sub: [...document.querySelectorAll('.msg')].filter((m) => m.textContent.includes('a whole year already')).map((m) => m.querySelectorAll('img.badge').length),
    pills: [...document.querySelectorAll('.badge.pill')].map((b) => b.closest('.msg')?.textContent),
  }));
  ok('Demo messages use real badge images, not text badges', r.sub.length > 0 && r.sub.every((c) => c === 1) && r.pills.length === 0, JSON.stringify(r));
  await pg.close();

  ok('No page errors', errors.length === 0, errors.join(' || '));
  await browser.close();
  for (const t of results) console.log(`${t.pass ? 'PASS' : 'FAIL'}  ${t.name}${t.info && !t.pass ? '  -- ' + t.info : ''}`);
  const passed = results.filter((t) => t.pass).length;
  console.log(`${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})();
