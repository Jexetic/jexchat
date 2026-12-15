// Entry point for overlay.html.
import { config } from "./config.js";
import { refreshUser, setStatus, addSystem } from "./render.js";
import { stv, onUserChange, onChannelEmoteAdded } from "./seventv.js";
import { connectTwitch } from "./twitch.js";
import { connectKick } from "./kick.js";
import { loadTwitchBadges } from "./twitch-badges.js";
import { loadThirdPartyGlobal } from "./thirdparty.js";

onUserChange(refreshUser);

// "Jexetic added 7TV emote [emote] NAME" when the channel's 7TV set gains an emote.
onChannelEmoteAdded(({ platform, emote, actor }) => {
  addSystem({
    platform,
    kind: "7tv-emote",
    text: `${actor || "Someone"} added 7TV emote`,
    topFragments: [{ type: "text", text: " " }, emote, { type: "text", text: ` ${emote.name}` }],
  });
});

stv.loadGlobal();
loadThirdPartyGlobal();

if (config.demo) {
  // Badge images for the sample chat, but don't hold the preview up for long.
  await Promise.race([loadTwitchBadges(""), new Promise((r) => setTimeout(r, 3000))]);
  const { startDemo } = await import("./demo.js");
  startDemo();
} else {
  if (!config.twitch && !config.kick && !config.kickChatroom) {
    setStatus("Overlay", "no channel set. Open the setup page to build your URL.", true);
  }
  if (config.twitch) connectTwitch(config.twitch);
  if (config.kick || config.kickChatroom) connectKick();
}
