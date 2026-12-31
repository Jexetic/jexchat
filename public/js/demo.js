// Sample chat for the setup page preview (?demo=1). Runs the real handlers
// with made-up messages, real 7TV paints/badges and real emotes.
import { stv } from "./seventv.js";
import { feedTwitchLine } from "./twitch.js";
import { feedKickEvent } from "./kick.js";
import { feedYouTubeEvent, feedStreamerbotFollow, feedStreamerbotPoll, feedStreamerbotPrediction } from "./youtube.js";

const FEELSDANK = "01GCVYQFF00002V2TK95VWTGZJ"; // FeelsDankMan
const STEER = "01FHPDFPMG000DWASEV07BSCYM";     // SteerR (zero-width)
const GACHI = "01FAKVAFMR0002EV4FV3363QF2";     // gachiGASM

const tw = (id, user, color, badges, text, extra = "", emotes = "") =>
  `@badges=${badges};color=${color};display-name=${user};emotes=${emotes};id=demo-${id}-${n};user-id=${id}${extra} :${user.toLowerCase()}!x@x PRIVMSG #demo :${text}`;
const kappa = (id, user, color) => tw(id, user, color, "", "Kappa", "", "25:0-4");

let n = 0;
// The events the alerts overlay shows too.
// subscriber/0 is the global sub badge; month badges like subscriber/12 only exist per channel.
const sub = () => feedTwitchLine(`@badges=subscriber/0;color=#FF69B4;display-name=late_night_larry;emotes=;id=demo-n${n};login=late_night_larry;msg-id=resub;msg-param-cumulative-months=12;system-msg=late_night_larry\\ssubscribed\\sat\\sTier\\s1.\\sThey've\\ssubscribed\\sfor\\s12\\smonths!;user-id=9003 :tmi.twitch.tv USERNOTICE #demo :a whole year already`);
const gift = () => feedKickEvent("App\\Events\\GiftedSubscriptionsEvent", { gifter_username: "streamfan22", gifted_usernames: ["a", "b", "c", "d", "e"] });
const streak = () => feedTwitchLine(`@badges=;color=;display-name=qwerty;emotes=;id=demo-w${n};login=qwerty;msg-id=viewermilestone;msg-param-category=watch-streak;msg-param-value=7;system-msg=qwerty\\swatched\\s7\\sconsecutive\\sstreams\\sthis\\smonth\\sand\\ssparked\\sa\\swatch\\sstreak!;user-id=9004 :tmi.twitch.tv USERNOTICE #demo :lets go`);
const bits = () => feedTwitchLine(tw(9005, "Cheerleader", "#FFD700", "bits/1000", "Cheer100 great stream!", ";bits=100"));
const script = [
  () => feedTwitchLine(kappa(9201, "ComboOne", "#FF7F50")),
  () => feedTwitchLine(kappa(9202, "ComboTwo", "#7FFFD4")),
  () => feedTwitchLine(kappa(9203, "ComboThree", "#DDA0DD")),
  () => feedTwitchLine(kappa(9204, "ComboFour", "#F0E68C")),
  () => feedTwitchLine(tw(9001, "PixelPanda", "#1E90FF", "subscriber/0,premium/1", "that clutch was insane FeelsDankMan SteerR")),
  () => feedKickEvent("App\\Events\\ChatMessageEvent", {
    id: "demo-k" + n, content: "hello from kick! [emote:37226:KEKW]",
    sender: { id: 9101, username: "greenwave", identity: { color: "#53FC18", badges: [{ type: "og", text: "OG" }, { type: "subscriber", text: "Sub", count: 3 }] } },
  }),
  () => feedYouTubeEvent("Message", {
    eventId: "demo-y" + n, message: "watching from YouTube 👋",
    user: { id: "UCdemo0000000000000000001", name: "TubeWatcher", isModerator: true },
  }),
  () => feedTwitchLine(tw(9301, "ModifierFan", "#00CED1", "", "h! CiGrip ffzSpin and :tf: ffzRainbow w! CiGrip")),
  () => feedTwitchLine(tw(9401, "PointSpender", "#40E0D0", "", "play the spooky game next", ";custom-reward-id=demo-reward")),
  () => feedTwitchLine(tw(9402, "Clipper", "#FFA07A", "", "that was some crazy shit, clip it: https://clips.twitch.tv/AbcDef")),
  () => feedTwitchLine(tw(9002, "ModSquad", "#00FF7F", "moderator/1", "reminder: be nice in chat gachiGASM")),
  sub,
  gift,
  streak,
  bits,
  () => feedKickEvent("App\\Events\\ChatMessageEvent", {
    id: "demo-r" + n, content: "what game is next?", type: "reply",
    metadata: { original_sender: { username: "PixelPanda" }, original_message: { content: "that clutch was insane" } },
    sender: { id: 9102, username: "replyguy", identity: { color: "#FF6B6B", badges: [{ type: "vip" }] } },
  }),
];

export async function startDemo() {
  // Real 7TV cosmetics, applied to the demo users.
  const demoEmotes = [
    { id: FEELSDANK, name: "FeelsDankMan" },
    { id: STEER, name: "SteerR", zw: true },
    { id: GACHI, name: "gachiGASM" },
  ];
  await Promise.all([
    stv.demoUser("twitch:9001", "01GHBZ7FYR0003RRR5MD0WJMT5", "01GAFARYP0000E8VNG1S1RMTBJ", demoEmotes), // Berry Good paint
    stv.demoUser("kick:9101", "01JFQV4W300XYMWDJW7E1TVY34", null),                                    // Winter Snowfall paint
    stv.demoUser("twitch:9002", null, null, demoEmotes),
  ]);
  const tick = () => { script[n % script.length](); n++; };
  for (let i = 0; i < 10; i++) tick();
  setInterval(tick, 2200);
}

// Sample events for the alerts overlay: one of every type that is turned on, a new one
// as each leaves the screen. Types with an image go first, so the setup preview shows them soon.
const alertEvents = {
  sub, gift, bits, streak,
  raid: () => feedTwitchLine(`@badges=;color=#1E90FF;display-name=PixelPanda;emotes=;id=demo-raid${n};login=pixelpanda;msg-id=raid;msg-param-viewerCount=42;system-msg=42\\sraiders\\sfrom\\sPixelPanda\\shave\\sjoined!;user-id=9001 :tmi.twitch.tv USERNOTICE #demo`),
  announcement: () => feedTwitchLine(`@badges=moderator/1;color=#00FF7F;display-name=ModSquad;emotes=;id=demo-ann${n};login=modsquad;msg-id=announcement;msg-param-color=PURPLE;system-msg=;user-id=9002 :tmi.twitch.tv USERNOTICE #demo :new video is out tomorrow`),
  charity: () => feedTwitchLine(`@badges=;color=#FFD700;display-name=Cheerleader;emotes=;id=demo-charity${n};login=cheerleader;msg-id=charitydonation;system-msg=Cheerleader:\\sDonated\\s$25\\sto\\ssupport\\sa\\sgood\\scause;user-id=9005 :tmi.twitch.tv USERNOTICE #demo`),
  follow: () => feedStreamerbotFollow("Twitch", { targetUser: { id: "demo" + n, login: "newfriend", name: "NewFriend" } }),
  poll: () => feedStreamerbotPoll("Twitch", "PollCreated", { id: "demo" + n, title: "Which game next?", choices: [{ title: "Hades" }, { title: "Celeste" }, { title: "Tetris" }] }),
  prediction: () => feedStreamerbotPrediction("PredictionCompleted", {
    id: "demo" + n, title: "Will we beat the boss?", winning_outcome_id: "1",
    outcomes: [{ id: "1", title: "Yes", users: 37, channel_points: 30000 }, { id: "2", title: "No", users: 21, channel_points: 18200 }],
  }),
};
export function startAlertDemo({ time, on, image }) {
  const types = Object.keys(alertEvents).filter(on).sort((a, b) => !!image(b) - !!image(a));
  if (!types.length) return;
  const tick = () => { alertEvents[types[n % types.length]](); n++; };
  tick();
  setInterval(tick, time * 1000 + 700); // on screen, then the fade
}
