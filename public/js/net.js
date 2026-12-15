// Shared fetch helpers for the emote, badge and channel lookups.

// GET (or POST) JSON. A request that hangs is given up on after 15s. A 4xx answer (other
// than "too many requests" or a timeout) is marked `permanent`: the channel or account just
// isn't there (404), so retry() doesn't keep asking.
export async function getJSON(url, opts = {}) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 15000);
  try {
    const res = await fetch(url, { ...opts, signal: ac.signal });
    if (!res.ok) {
      const e = new Error(`${res.status} ${url}`);
      e.status = res.status;
      e.permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
      throw e;
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

// Runs load() until it works, waiting 5s, 10s, 20s … (at most 5 minutes) between tries,
// so an overlay started while the network is down fills in once it's back.
// An error marked `permanent` stops the retries.
export async function retry(name, load) {
  for (let wait = 5000; ; wait = Math.min(300000, wait * 2)) {
    try {
      return await load();
    } catch (e) {
      if (e?.permanent) { console.warn(`[${name}] ${e.message}`); return; }
      console.warn(`[${name}] failed (${e?.message}), retrying in ${Math.round(wait / 1000)}s`);
      await new Promise((r) => setTimeout(r, wait + Math.random() * 1000));
    }
  }
}
