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
        rows: () => [...document.querySelectorAll('#chat > .msg:not(.out)')],
        texts: () => T.rows().map((r) => r.textContent.replace(/\s+/g, ' ').trim()),
        wait: (ms) => new Promise((res) => setTimeout(res, ms)),
      };
    });
    return pg;
  }
  const E = (pg, fn, arg) => pg.evaluate(fn, arg);

  // 1. Basic messages, both platforms, order and instant render
  let pg = await open();
  let r = await E(pg, () => {
    const t0 = performance.now();
    T.msg(1, 'alice', 'hello world');
    const dt = performance.now() - t0;
    T.kmsg(2, 'bob', 'hi from kick [emote:37226:KEKW]');
    return { texts: T.texts(), dt, kickEmote: !!document.querySelector('.msg.kick img.emote') };
  });
  ok('Twitch message renders instantly', r.texts[0]?.includes('alice: hello world') && r.dt < 50, `${r.dt.toFixed(1)}ms`);
  ok('Kick message renders with native emote', r.texts[1]?.includes('bob:') && r.kickEmote);

  // 2. Twitch emotes with emoji before them (code point offsets)
  r = await E(pg, () => { T.msg(3, 'carl', '😀😀 Kappa hi', { emotes: '25:3-7' }); const row = T.rows().pop(); return { img: row.querySelector('img.emote')?.alt, text: row.textContent }; });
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
    return { reply: reply.querySelector('.reply')?.textContent, replyText: reply.querySelector('.text')?.textContent, action: act.classList.contains('action') && act.textContent.includes('dances') && !act.textContent.includes('ACTION') };
  });
  ok('Reply shows context and strips @mention', r.reply?.includes('question?') && !r.replyText?.startsWith('@orig'), `${r.reply} / ${r.replyText}`);
  ok('/me action', r.action);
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

  // 8. Options: max, ignore, hidecmds, fade, gifs, pronouns(demo-less => no fetch), badges off, icons off
  pg = await open('max=5&ignore=nightbot,StreamElements&hidecmds=1&fade=1&badges=0&twitchicon=0');
  r = await E(pg, async () => {
    for (let i = 0; i < 12; i++) T.msg(60 + i, 'u' + i, 'msg ' + i);
    const capped = document.querySelectorAll('#chat > .msg').length;
    T.msg(80, 'Nightbot', 'bot spam'); T.msg(81, 'streamelements', 'se spam'); T.msg(82, 'viewer', '!command');
    const t = T.texts().join('|');
    const icon = getComputedStyle(document.querySelector('.msg.twitch .plat') || document.body).display;
    const badges = getComputedStyle(document.querySelector('.badges') || document.body).display;
    await T.wait(1200);
    const fading = [...document.querySelectorAll('#chat > .msg.out.expire')].map((r) => getComputedStyle(r).animationName);
    await T.wait(800);
    return { fading, capped, ignored: !t.includes('spam'), cmd: !t.includes('!command'), faded: document.querySelectorAll('#chat > .msg').length, icon, badges };
  });
  ok('max=5 keeps at most 5 rows', r.capped <= 5, `rows=${r.capped}`);
  ok('Ignore list (case-insensitive)', r.ignored);
  ok('Hide !commands', r.cmd);
  ok('fade=1 hides messages after 1s', r.faded === 0, `rows left=${r.faded}`);
  ok('Expired messages fade out even with animations off', r.fading.length > 0 && r.fading.every((a) => a === 'out-fade'), JSON.stringify(r.fading));
  ok('Badges and Twitch logo can be hidden', r.icon === 'none' && r.badges === 'none', `${r.icon}/${r.badges}`);
  await pg.close();

  // 9. GIFs on/off
  for (const q of ['', 'gifs=0']) {
    pg = await open(q);
    r = await E(pg, () => { T.msg(90, 'gifer', '[Wow GIF] nice', { tags: ';gifs=0-8|abc|https://media.giphy.com/media/abc/giphy.gif' }); const row = T.rows().pop(); return { gif: !!row.querySelector('img.gif'), text: row.textContent }; });
    ok(`GIF ${q || 'on'}`, q ? !r.gif && r.text.includes('[Wow GIF]') : r.gif && !r.text.includes('[Wow GIF]'), r.text);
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
  await pg.close();

  // 12. Animations
  pg = await open('animin=slideleft&animout=fade&smooth=1');
  r = await E(pg, async () => {
    T.msg(130, 'anim', 'hello');
    const row = T.rows().pop();
    const enter = row.classList.contains('enter') && getComputedStyle(row).animationName;
    const chatAnims = document.getElementById('chat').getAnimations().length;
    await T.wait(700);
    const after = row.classList.contains('enter');
    T.r.removeById(row.dataset.id);
    await T.wait(100);
    const stillThere = row.isConnected, outAnim = getComputedStyle(row).animationName;
    await T.wait(700);
    return { enter, chatAnims, after, stillThere, outAnim, gone: !row.isConnected };
  });
  ok('Slide-in plays then clears', r.enter === 'in-slideleft' && !r.after, JSON.stringify(r));
  ok('Smooth scroll animates the list', r.chatAnims >= 1);
  ok('Fade-out plays before removal', r.stillThere && r.outAnim === 'out-fade' && r.gone);
  await pg.close();
  pg = await open();
  r = await E(pg, async () => {
    T.msg(131, 'noanim', 'hi'); const row = T.rows().pop();
    const anim = getComputedStyle(row).animationName;
    T.r.removeById(row.dataset.id);
    return { anim, gone: !row.isConnected };
  });
  ok('Default: no animations, removal is instant', r.anim === 'none' && r.gone, JSON.stringify(r));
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

  // 14a. YouTube chat
  pg = await open();
  r = await E(pg, async () => {
    const { feedYouTubeActions: yt } = await import('/js/youtube.js');
    const item = (id, ch, name, runs, badges = []) => ({ addChatItemAction: { item: { liveChatTextMessageRenderer: { id, authorName: { simpleText: name }, authorExternalChannelId: ch, authorBadges: badges, message: { runs } } } } });
    yt([
      item('y1', 'UCaaaaaaaaaaaaaaaaaaaaaa', '@Alice', [{ text: 'hi ' }, { emoji: { emojiId: 'UCx/abc', shortcuts: [':chan_emote:'], isCustomEmoji: true, image: { thumbnails: [{ url: 'https://yt3.ggpht.com/e1' }] } } }, { text: ' ' }, { emoji: { emojiId: '😀', shortcuts: [':grin:'] } }],
        [{ liveChatAuthorBadgeRenderer: { icon: { iconType: 'MODERATOR' } } }, { liveChatAuthorBadgeRenderer: { customThumbnail: { thumbnails: [{ url: 'https://yt3.ggpht.com/m1' }] }, tooltip: 'Member (6 months)' } }]),
      item('y2', 'UCbbbbbbbbbbbbbbbbbbbbbb', '@Bob', [{ text: 'delete me' }]),
      item('y3', 'UCcccccccccccccccccccccc', '@Carl', [{ text: 'ban me 1' }]),
      item('y4', 'UCcccccccccccccccccccccc', '@Carl', [{ text: 'ban me 2' }]),
      { addChatItemAction: { item: { liveChatPaidMessageRenderer: { id: 'y5', authorName: { simpleText: '@Rich' }, authorExternalChannelId: 'UCdddddddddddddddddddddd', purchaseAmountText: { simpleText: '$20.00' }, bodyBackgroundColor: 4294953512, message: { runs: [{ text: 'great stream' }] } } } } },
      { addChatItemAction: { item: { liveChatMembershipItemRenderer: { id: 'y6', authorName: { simpleText: '@Newbie' }, authorExternalChannelId: 'UCeeeeeeeeeeeeeeeeeeeeee', headerSubtext: { runs: [{ text: 'Welcome to Chan!' }] } } } } },
      { addChatItemAction: { item: { liveChatMembershipItemRenderer: { id: 'y7', authorName: { simpleText: '@Vet' }, authorExternalChannelId: 'UCffffffffffffffffffffff', headerPrimaryText: { runs: [{ text: 'Member for ' }, { text: '12' }, { text: ' months' }] }, headerSubtext: { simpleText: 'Gold' }, message: { runs: [{ text: 'a year!' }] } } } } },
      { addChatItemAction: { item: { liveChatSponsorshipsGiftPurchaseAnnouncementRenderer: { id: 'y8', authorExternalChannelId: 'UCgggggggggggggggggggggg', header: { liveChatSponsorshipsHeaderRenderer: { authorName: { simpleText: '@Giver' }, primaryText: { runs: [{ text: 'Gifted ' }, { text: '5' }, { text: ' Chan memberships' }] } } } } } } },
    ]);
    const first = T.rows().find((r) => r.dataset.id === 'y1');
    const r1 = {
      emote: first?.querySelector('img.emote')?.getAttribute('src'), emoji: first?.textContent.includes('😀'),
      badges: [...(first?.querySelectorAll('img.badge') || [])].map((i) => i.getAttribute('src')),
      icon: first?.querySelector('img.plat.youtube')?.getAttribute('src'),
    };
    yt([{ removeChatItemAction: { targetItemId: 'y2' } }, { removeChatItemByAuthorAction: { externalChannelId: 'UCcccccccccccccccccccccc' } }]);
    await T.wait(50);
    const t = T.texts().join('|');
    r1.del = !t.includes('delete me'); r1.ban = !t.includes('ban me');
    const sc = T.rows().find((r) => r.dataset.id === 'y5');
    r1.sc = sc?.textContent; r1.accent = sc?.style.getPropertyValue('--accent');
    r1.member = T.rows().find((r) => r.dataset.id === 'y6')?.textContent;
    r1.vet = T.rows().find((r) => r.dataset.id === 'y7')?.textContent;
    r1.gift = T.rows().find((r) => r.dataset.id === 'y8')?.textContent;
    return r1;
  });
  ok('YouTube message with custom emoji, emoji, mod and member badges', r.emote === 'https://yt3.ggpht.com/e1' && r.emoji && r.badges.includes('/img/youtube/moderator.svg') && r.badges.includes('https://yt3.ggpht.com/m1') && r.icon === '/img/youtube.svg', JSON.stringify(r));
  ok('YouTube deletion and ban', r.del && r.ban);
  ok('YouTube Super Chat with tier colour', r.sc?.includes('$20.00') && r.sc?.includes('great stream') && r.accent === '255, 202, 40', `${r.sc} / ${r.accent}`);
  ok('YouTube memberships and gifts', r.member?.includes('Newbie became a member') && r.vet?.includes('Member for 12 months') && r.vet?.includes('a year!') && r.gift?.includes('Gifted 5 Chan memberships'), `${r.member} | ${r.vet} | ${r.gift}`);
  await pg.close();

  // 14b. Error status shows, then hides once the platform reconnects
  pg = await open('twitch=x');
  r = await E(pg, async () => {
    const { setStatus } = T.r;
    setStatus('Kick', 'error: boom', true);
    const shown = document.body.classList.contains('show-status');
    setStatus('Kick', 'connected to x');
    return { shown, hidden: !document.body.classList.contains('show-status') };
  });
  ok('Error status shows then hides after reconnect', r.shown && r.hidden, JSON.stringify(r));
  await pg.close();

  // 15. Generator round trip
  pg = await browser.newPage();
  pg.on('pageerror', (e) => errors.push('setup: ' + e.message));
  await pg.goto(`${BASE}/index.html`);
  await pg.evaluate(() => localStorage.clear());
  await pg.reload();
  await pg.fill('#twitch', 'https://twitch.tv/SomeChannel');
  await pg.fill('#kick', 'kick.com/other');
  await pg.fill('#youtube', 'https://www.youtube.com/@SomeTuber/streams');
  await pg.fill('#size', '24');
  await pg.uncheck('#combo');
  await pg.check('#pronouns');
  await pg.selectOption('#animin', 'pop');
  await pg.dispatchEvent('#twitch', 'input');
  await pg.waitForTimeout(400);
  const url = await pg.inputValue('#url');
  const empty = await pg.evaluate(() => { const p = new URLSearchParams(); return p.toString(); });
  ok('Generator builds URL with only changed options', (url.includes('twitch=somechannel') && url.includes('kick=other') && url.includes('youtube=%40SomeTuber') && url.includes('size=24') && url.includes('combo=0') && url.includes('animin=pop') && url.includes('pronouns=1') && !url.includes('max=')), url);
  await pg.fill('#size', '18'); await pg.check('#combo'); await pg.uncheck('#pronouns'); await pg.selectOption('#animin', 'none');
  await pg.fill('#load', url); await pg.click('#loadbtn'); await pg.waitForTimeout(200);
  const url2 = await pg.inputValue('#url');
  ok('Load box restores a URL exactly', url2 === url, url2);
  await pg.close();

  ok('No page errors', errors.length === 0, errors.join(' || '));
  await browser.close();
  for (const t of results) console.log(`${t.pass ? 'PASS' : 'FAIL'}  ${t.name}${t.info && !t.pass ? '  -- ' + t.info : ''}`);
  console.log(`${results.filter((t) => t.pass).length}/${results.length} passed`);
})();
