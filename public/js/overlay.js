// Entry point for overlay.html.
import { config } from "./config.js";
import { refreshUser, setStatus } from "./render.js";
import { stv, onUserChange } from "./seventv.js";
import { connectTwitch } from "./twitch.js";
import { connectKick } from "./kick.js";
import { connectYouTube } from "./youtube.js";
import { loadTwitchBadges } from "./twitch-badges.js";
import { loadThirdPartyGlobal } from "./thirdparty.js";

onUserChange(refreshUser);

if (config.sevenTV) stv.loadGlobal();
loadThirdPartyGlobal();

if (config.demo) {
  await loadTwitchBadges("");
  const { startDemo } = await import("./demo.js");
  startDemo();
} else {
  if (!config.twitch && !config.kick && !config.kickChatroom && !config.youtube) {
    setStatus("Overlay", "no channel set. Open the setup page to build your URL.", true);
  }
  if (config.twitch) connectTwitch(config.twitch);
  if (config.kick || config.kickChatroom) connectKick();
  if (config.youtube) connectYouTube(config.youtube);
}
