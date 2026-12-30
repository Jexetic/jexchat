// Entry point for overlay.html.
import { config } from "./config.js";
import { refreshUser, setStatus, addSystem } from "./render.js";
import { stv, onUserChange, onChannelEmoteChange } from "./seventv.js";
import { connectTwitch } from "./twitch.js";
import { connectKick } from "./kick.js";
import { connectYouTube } from "./youtube.js";
import { connectYouTubeLegacy } from "./youtube-legacy.js";
import { loadTwitchBadges } from "./twitch-badges.js";
import { loadThirdPartyGlobal, loadHomiesBadges } from "./thirdparty.js";

onUserChange(refreshUser);

// "Jexetic added 7TV emote [emote] NAME" / "Jexetic renamed 7TV emote OLD to [emote] NEW":
// a highlighted line with the 7TV logo that scrolls away like chat (not pinned).
onChannelEmoteChange(({ kind, platform, emote, oldName, actor }) => {
  const who = actor || "Someone";
  addSystem({
    platform,
    kind: "7tv-emote",
    icon: "/img/7tv.svg",
    noPin: true,
    text: kind === "renamed" ? `${who} renamed 7TV emote ${oldName} to` : `${who} added 7TV emote`,
    topFragments: [{ type: "text", text: " " }, emote, { type: "text", text: ` ${emote.name}` }],
  });
});

stv.loadGlobal();
loadThirdPartyGlobal();
if (config.homies) loadHomiesBadges();

if (config.demo) {
  // Badge images for the sample chat, but don't hold the preview up for long.
  await Promise.race([loadTwitchBadges(""), new Promise((r) => setTimeout(r, 3000))]);
  const { startDemo } = await import("./demo.js");
  startDemo();
} else {
  if (!config.twitch && !config.kick && !config.kickChatroom && !config.streamerbot && !config.ytLegacy) {
    setStatus("Overlay", "no channel set. Open the setup page to build your URL.", true);
  }
  if (config.twitch) connectTwitch(config.twitch);
  if (config.kick || config.kickChatroom) connectKick();
  if (config.ytLegacy) connectYouTubeLegacy(config.ytLegacy);
  // Streamer.bot: YouTube chat (unless ytlegacy has it), system messages from its actions, and the names of Twitch rewards.
  if (config.streamerbot) connectYouTube(config.streamerbot, { youtube: !!config.youtube && !config.ytLegacy, system: true, rewards: !!config.twitch });
}
