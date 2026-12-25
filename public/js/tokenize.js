// Turns message text into text and emote fragments, using 7TV, BTTV and FFZ,
// and applies emote modifiers:
//  - BTTV text modifiers typed before an emote: w! h! v! z! c! l! r! p! s!
//    (as their own word, "w! KEKW", or stuck on, "w!KEKW"; they can be stacked)
//  - FFZ modifier emotes typed after an emote: ffzW ffzX ffzY ffzSpin ffzRainbow …
import { cleanText, filtersOn } from "./filter.js";
import { stv } from "./seventv.js";
import { third } from "./thirdparty.js";

const BTTV_MODS = { w: "wide", h: "flipx", v: "flipy", z: "zw", c: "cursed", l: "rotl", r: "rotr", p: "rainbow", s: "shake" };
const MODS_ONLY = /^(?:[whvzclrps]!)+$/;
const MODS_PREFIX = /^((?:[whvzclrps]!)+)(.+)$/;

function lookup(word, platform, userKey) {
  return (
    stv.personal(word, userKey) ||
    stv.channel(word, platform) ||
    // 7TV has no YouTube channels: YouTube chat gets the Twitch (else Kick) channel's 7TV emotes.
    (platform === "youtube" ? stv.channel(word, "twitch") || stv.channel(word, "kick") : null) ||
    (platform === "twitch" || platform === "youtube" ? third.channel(word) : null) ||
    stv.global(word) ||
    third.global(word)
  );
}

const parseMods = (s) => s.match(/[whvzclrps]!/g).map((m) => BTTV_MODS[m[0]]);

function withEffects(em, effects) {
  const out = { ...em, effects: [...(em.effects && !em.modifier ? em.effects : [])] };
  for (const e of effects) {
    if (e === "zw") out.zw = true;
    else if (!out.effects.includes(e)) out.effects.push(e);
  }
  return out;
}

export function tokenize(fragments, platform, userKey) {
  const out = [];
  let pending = null; // BTTV modifiers waiting for the next emote
  let pendingText = "";

  const flushPending = () => {
    if (pending) out.push({ type: "text", text: pendingText });
    pending = null;
    pendingText = "";
  };
  const pushEmote = (em) => {
    if (pending) {
      // drop the space between the modifiers and the emote
      em = withEffects(em, pending);
      pending = null;
      pendingText = "";
    }
    // FFZ modifier emote: applies to the emote before it.
    if (em.modifier) {
      let i = out.length - 1;
      while (i >= 0 && out[i].type === "text" && !out[i].text.trim()) i--;
      if (i >= 0 && out[i].type === "emote" && !out[i].modifier) {
        out.splice(i + 1); // remove the whitespace between them
        out[i] = withEffects(out[i], em.effects);
        return;
      }
    }
    out.push(em);
  };

  for (const f of fragments) {
    if (f.type === "gif" || f.type === "cheer") { flushPending(); out.push(f); continue; }
    if (f.type !== "text") { pushEmote({ ...f }); continue; }
    for (const word of f.text.split(/(\s+)/)) {
      if (!word) continue;
      if (/^\s+$/.test(word)) {
        if (pending) pendingText += word;
        else out.push({ type: "text", text: word });
        continue;
      }
      if (MODS_ONLY.test(word)) {
        flushPending();
        pending = parseMods(word);
        pendingText = word;
        continue;
      }
      const em = lookup(word, platform, userKey);
      if (em) { pushEmote({ ...em }); continue; }

      const glued = MODS_PREFIX.exec(word);
      const gluedEm = glued ? lookup(glued[2], platform, userKey) : null;
      if (gluedEm) {
        flushPending();
        pushEmote(withEffects(gluedEm, parseMods(glued[1])));
        continue;
      }
      flushPending();
      out.push({ type: "text", text: word });
    }
  }
  flushPending();

  // merge adjacent text
  const merged = [];
  for (const f of out) {
    const last = merged[merged.length - 1];
    if (f.type === "text" && last?.type === "text") last.text += f.text;
    else merged.push(f);
  }
  if (filtersOn()) for (const f of merged) if (f.type === "text") f.text = cleanText(f.text);
  return merged;
}

// The emotes in a tokenized message, each with any zero-width emotes stacked on it.
export function emoteGroups(tokens) {
  const groups = [];
  let last = null;
  for (const f of tokens) {
    if (f.type === "emote") {
      if (f.zw && last) { last.push(f); continue; }
      last = [f]; // a zero-width emote with nothing under it stands on its own
      groups.push(last);
    } else if (f.type !== "text" || f.text.trim()) {
      last = null;
    }
  }
  return groups;
}
