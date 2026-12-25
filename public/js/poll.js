// Chat polls: a mod or the broadcaster types
//   !poll [seconds] Question | Option 1 | Option 2 …   (// works in place of |)
// and viewers vote by sending just the option's number. Results stay pinned
// above the chat while the poll runs and for AFTER seconds once it ends.
// !endpoll ends it early. Votes from every connected platform count together;
// one vote per person, and a new number changes their vote.

import { cleanText } from "./filter.js";

const DEFAULT_TIME = 60;
const MIN_TIME = 10;
const MAX_TIME = 600;
const MAX_OPTIONS = 9;
const AFTER = 15; // seconds the final results stay up

let poll = null; // { question, options, votes: Map(userKey -> option index), ends, box, timer }

// Emotes count as their names in a !poll line, but a vote with an emote in it isn't just a number.
const plainText = (m, emoteText) => (m.fragments || []).map((f) => (f.type === "text" ? f.text : emoteText ?? f.name)).join("").trim();
const canRun = (m) => !!(m.roles?.mod || m.roles?.owner);

// Handles poll commands and votes. Returns true when the message is a poll command,
// which isn't shown in chat. Votes are counted and still shown.
export function pollMessage(m) {
  const text = plainText(m, "\u0000");
  if (canRun(m)) {
    if (/^!endpoll$/i.test(text)) {
      if (poll && !poll.done) finish();
      return true;
    }
    const start = plainText(m).match(/^!poll\s+([\s\S]+)$/i);
    if (start && startPoll(start[1])) return true;
  }
  if (poll && !poll.done && /^\d+$/.test(text)) {
    const n = Number(text);
    const who = m.userKey || `${m.platform}:${(m.login || m.user || "").toLowerCase()}`;
    if (n >= 1 && n <= poll.options.length && who) {
      poll.votes.set(who, n - 1);
      draw();
    }
  }
  return false;
}

function startPoll(args) {
  const parts = args.split(/\||\/\//).map((s) => s.trim());
  const options = parts.slice(1).filter(Boolean).slice(0, MAX_OPTIONS);
  if (options.length < 2) return false; // not a poll: shown as a normal message
  let question = parts[0];
  let secs = DEFAULT_TIME;
  const t = question.match(/^(\d+)\s*s?\b\s*/i);
  if (t) { secs = Math.min(MAX_TIME, Math.max(MIN_TIME, Number(t[1]))); question = question.slice(t[0].length); }
  stop();
  poll = { question: cleanText(question), options: options.map(cleanText), votes: new Map(), ends: Date.now() + secs * 1000, done: false, box: build() };
  poll.timer = setInterval(() => (Date.now() >= poll.ends ? finish() : draw()), 250);
  draw();
  return true;
}

function finish() {
  clearInterval(poll.timer);
  poll.done = true;
  poll.box.classList.add("done");
  draw();
  const p = poll;
  poll.timer = setTimeout(() => { if (poll === p) stop(); }, AFTER * 1000);
}

function stop() {
  if (!poll) return;
  clearInterval(poll.timer);
  clearTimeout(poll.timer);
  const box = poll.box;
  box.classList.add("out");
  setTimeout(() => box.remove(), 650);
  poll = null;
}

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

// The poll card goes first in #pins, above any pinned events.
function build() {
  const box = el("div", "poll enter");
  box.addEventListener("animationend", () => box.classList.remove("enter"), { once: true });
  const head = el("div", "poll-head");
  head.append(el("span", "poll-icon", "📊"), el("span", "poll-q"), el("span", "poll-time"));
  box.append(head, el("div", "poll-opts"));
  const host = document.getElementById("pins") || document.body;
  host.prepend(box);
  return box;
}

function draw() {
  const { box, options, votes } = poll;
  const counts = options.map(() => 0);
  for (const i of votes.values()) counts[i]++;
  const total = votes.size;
  const best = Math.max(...counts);
  box.querySelector(".poll-q").textContent = poll.question || "Poll";
  const left = Math.max(0, Math.ceil((poll.ends - Date.now()) / 1000));
  box.querySelector(".poll-time").textContent = poll.done
    ? `Final · ${total} vote${total === 1 ? "" : "s"}`
    : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} · type 1–${options.length}`;
  const list = box.querySelector(".poll-opts");
  if (list.children.length !== options.length) {
    list.replaceChildren(...options.map((o, i) => {
      const row = el("div", "poll-opt");
      row.append(el("span", "poll-bar"), el("span", "poll-num", String(i + 1)), el("span", "poll-label", o), el("span", "poll-pct"));
      return row;
    }));
  }
  options.forEach((_, i) => {
    const row = list.children[i];
    const pct = total ? Math.round((counts[i] / total) * 100) : 0;
    row.style.setProperty("--pct", pct + "%");
    row.querySelector(".poll-pct").textContent = `${pct}% (${counts[i]})`;
    row.classList.toggle("win", poll.done && total > 0 && counts[i] === best);
  });
}
