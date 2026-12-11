// Twitch user pronouns from pronouns.alejo.io (off unless pronouns=1).
import { config } from "./config.js";

const API = "https://api.pronouns.alejo.io/v1";
// Sample values so the generator preview shows what pronouns look like.
const DEMO = { pixelpanda: "She/Her", modsquad: "He/Him", modifierfan: "They/Them" };

let table = null; // Promise<{ id: {subject, object, singular} }>
const users = new Map(); // login -> Promise<string|null>

function loadTable() {
  if (!table) {
    table = fetch(`${API}/pronouns`)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}));
  }
  return table;
}

function label(t, id, altId) {
  const p = t[id];
  if (!p) return null;
  if (altId && t[altId]) return `${p.subject}/${t[altId].subject}`;
  return p.singular ? p.subject : `${p.subject}/${p.object}`;
}

// Resolves to text like "He/Him", or null when the user hasn't set any.
export function pronounsFor(login) {
  login = (login || "").toLowerCase();
  if (!login) return Promise.resolve(null);
  if (config.demo) return Promise.resolve(DEMO[login] || null);
  if (!users.has(login)) {
    users.set(login, Promise.all([
      loadTable(),
      fetch(`${API}/users/${encodeURIComponent(login)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ]).then(([t, u]) => (u ? label(t, u.pronoun_id, u.alt_pronoun_id) : null)));
    // Keep the cache from growing forever on busy channels.
    if (users.size > 3000) users.delete(users.keys().next().value);
  }
  return users.get(login);
}
