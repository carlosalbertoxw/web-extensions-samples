// The background service worker listens for messages from the popup. Every time
// an analysis is reported it increases a counter and shows it on the badge, so
// the full round trip (popup -> content script -> popup -> background) is visible.

// The worker is stopped after about 30 seconds of inactivity, which wipes every
// variable declared here. A plain `let analysisCount = 0` would silently reset
// the badge, so the counter lives in chrome.storage.session instead: it survives
// the worker being suspended and is cleared when the browser closes.
const COUNTER_KEY = "analysisCount";

// Top-level code runs every time the worker starts, which covers both a fresh
// install and a browser restart. The call is cheap and idempotent.
chrome.action.setBadgeBackgroundColor({ color: "#34a853" });

chrome.runtime.onMessage.addListener((message) => {
  if (message.action === "analysisDone") {
    incrementCounter();
  }
  // Returning nothing (undefined) keeps the message channel synchronous: this
  // listener never calls sendResponse.
});

// Reading and writing storage is asynchronous, so two messages arriving close
// together could both read the same value and lose one increment. Chaining the
// updates on a single promise serializes them. The catch() keeps one failed write
// from blocking every update queued after it.
let pending = Promise.resolve();

function incrementCounter() {
  pending = pending.then(async () => {
    const stored = await chrome.storage.session.get({ [COUNTER_KEY]: 0 });
    const next = stored[COUNTER_KEY] + 1;
    await chrome.storage.session.set({ [COUNTER_KEY]: next });
    await chrome.action.setBadgeText({ text: String(next) });
  }).catch((error) => console.error(error));
  return pending;
}
