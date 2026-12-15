// YouTube chat relay Worker. Its Durable Object (relay.js) polls a channel's live chat
// once and pushes it to every overlay watching. Overlays reach it through the Pages
// site's /api/youtube/ws, which is bound to it; an entry module may only export handlers.
export { YouTubeChat } from "./relay.js";

// The Worker itself has no public routes: only the Pages site reaches the object, through its binding.
export default {
  fetch() {
    return new Response("not found", { status: 404 });
  },
};
