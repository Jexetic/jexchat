// Sample chat for the setup page preview (?demo=1). Runs the real handlers
// with made-up messages, real 7TV paints/badges and real emotes.
import { stv } from "./seventv.js";
import { feedTwitchLine } from "./twitch.js";
import { feedKickEvent } from "./kick.js";
import { feedYouTubeActions } from "./youtube.js";

const FEELSDANK = "01GCVYQFF00002V2TK95VWTGZJ"; // FeelsDankMan
const STEER = "01FHPDFPMG000DWASEV07BSCYM";     // SteerR (zero-width)
const GACHI = "01FAKVAFMR0002EV4FV3363QF2";     // gachiGASM

const tw = (id, user, color, badges, text, extra = "", emotes = "") =>
  `@badges=${badges};color=${color};display-name=${user};emotes=${emotes};id=demo-${id}-${n};user-id=${id}${extra} :${user.toLowerCase()}!x@x PRIVMSG #demo :${text}`;
const kappa = (id, user, color) => tw(id, user, color, "", "Kappa", "", "25:0-4");

let n = 0;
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
  () => feedYouTubeActions([{ addChatItemAction: { item: { liveChatTextMessageRenderer: {
    id: "demo-y" + n, authorName: { simpleText: "@TubeWatcher" }, authorExternalChannelId: "UCdemo0000000000000000001",
    authorBadges: [{ liveChatAuthorBadgeRenderer: { icon: { iconType: "MODERATOR" }, tooltip: "Moderator" } }],
    message: { runs: [{ text: "watching from YouTube " }, { emoji: { emojiId: "👋", shortcuts: [":wave:"] } }] },
  } } } }]),
  () => feedTwitchLine(tw(9301, "ModifierFan", "#00CED1", "", "h! CiGrip ffzSpin and :tf: ffzRainbow w! CiGrip")),
  () => feedTwitchLine(tw(9401, "PointSpender", "#40E0D0", "", "play the spooky game next", ";custom-reward-id=demo-reward")),
  () => feedTwitchLine(tw(9402, "Clipper", "#FFA07A", "", "that was some crazy shit, clip it: https://clips.twitch.tv/AbcDef")),
  () => feedTwitchLine(tw(9002, "ModSquad", "#00FF7F", "moderator/1", "reminder: be nice in chat gachiGASM")),
  () => feedTwitchLine(`@badges=subscriber/12;color=#FF69B4;display-name=late_night_larry;emotes=;id=demo-n${n};login=late_night_larry;msg-id=resub;msg-param-cumulative-months=12;system-msg=late_night_larry\\ssubscribed\\sat\\sTier\\s1.\\sThey've\\ssubscribed\\sfor\\s12\\smonths!;user-id=9003 :tmi.twitch.tv USERNOTICE #demo :a whole year already`),
  () => feedKickEvent("App\\Events\\GiftedSubscriptionsEvent", { gifter_username: "streamfan22", gifted_usernames: ["a", "b", "c", "d", "e"] }),
  () => feedTwitchLine(`@badges=;color=;display-name=qwerty;emotes=;id=demo-w${n};login=qwerty;msg-id=viewermilestone;msg-param-category=watch-streak;msg-param-value=7;system-msg=qwerty\\swatched\\s7\\sconsecutive\\sstreams\\sthis\\smonth\\sand\\ssparked\\sa\\swatch\\sstreak!;user-id=9004 :tmi.twitch.tv USERNOTICE #demo :lets go`),
  () => feedTwitchLine(tw(9005, "Cheerleader", "#FFD700", "bits/1000", "Cheer100 great stream!", ";bits=100")),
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
