// Builds streamerbot/system-message.sb, the Streamer.bot import string for the
// "jexchat - System Message" action, from system-message.cs.
//   node streamerbot/build-import.mjs           write the file
//   node streamerbot/build-import.mjs --check   fail if the file is out of date (CI)
// Format: base64("SBAE" + gzip(export JSON)). The JSON follows a real Streamer.bot 1.0.4
// export with one Execute C# Code sub-action (type 99999, source as base64 in byteCode).
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync, gunzipSync } from "node:zlib";

const dir = new URL(".", import.meta.url);
const code = readFileSync(new URL("system-message.cs", dir), "utf8").replace(/\r?\n/g, "\r\n");

const exported = {
  meta: { name: "jexchat - System Message", author: "jexchat", version: "1.0.0",
    description: "Sends the \"text\" argument to the jexchat overlay as a system message.", autoRunAction: null, minimumVersion: null },
  data: {
    actions: [{
      id: "3b0f6c2e-8d4a-4c1b-9e7f-2a5d1c8b6e40", // fixed ids: importing a newer version replaces the old action
      queue: "00000000-0000-0000-0000-000000000000",
      enabled: true, excludeFromHistory: false, excludeFromPending: false,
      name: "jexchat - System Message", group: "jexchat",
      alwaysRun: false, randomAction: false, concurrent: true,
      triggers: [],
      subActions: [{
        name: "Send to jexchat", description: "",
        references: [
          "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\mscorlib.dll",
          "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\System.dll",
          "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\System.Core.dll",
          ".\\Newtonsoft.Json.dll",
        ],
        byteCode: Buffer.from(code, "utf8").toString("base64"),
        precompile: false, delayStart: false, saveResultToVariable: false, saveToVariable: "",
        id: "9a7e4d13-5c26-4f80-b1e9-6d3c2a0f8b57", weight: 0.0, type: 99999, parentId: "", enabled: true, index: 0,
      }],
      collapsedGroups: [],
    }],
    queues: [], commands: [], websocketServers: [], websocketClients: [], timers: [],
  },
  version: 23,
  exportedFrom: "1.0.4",
  minimumVersion: "1.0.0-alpha.1",
};

const gz = gzipSync(Buffer.from(JSON.stringify(exported), "utf8"), { level: 9 });
gz[9] = 255; // gzip's OS byte, so machines differ less (the compressed bytes still depend on Node's zlib)
const out = Buffer.concat([Buffer.from("SBAE"), gz]).toString("base64") + "\n";

// Whether an import string decodes to this export. Compares the content, not the string: different
// zlib builds (Homebrew's Node, for one) compress the same JSON into different bytes.
const matches = (str) => {
  try {
    const raw = Buffer.from(str.trim(), "base64");
    return raw.subarray(0, 4).toString() === "SBAE" && gunzipSync(raw.subarray(4)).toString() === JSON.stringify(exported);
  } catch { return false; }
};
if (!matches(out)) throw new Error("import string doesn't decode");

const file = new URL("system-message.sb", dir);
if (process.argv.includes("--check")) {
  if (!matches(readFileSync(file, "utf8"))) { console.error("FAIL  streamerbot/system-message.sb is out of date: run node streamerbot/build-import.mjs"); process.exit(1); }
  console.log("PASS  streamerbot/system-message.sb matches system-message.cs");
} else {
  writeFileSync(file, out);
  console.log("Wrote streamerbot/system-message.sb");
}
