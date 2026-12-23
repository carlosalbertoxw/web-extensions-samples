// A service worker has no DOM: there is no `document`, no DOMParser, no
// <audio>, no canvas and no clipboard. MV2 background *pages* had all of that,
// and an offscreen document is what replaces them: an invisible HTML page the
// extension can open when it genuinely needs a DOM, and should close again when
// it is done.
//
// Every offscreen document must declare one of the reasons Chrome recognises,
// and only one can exist at a time.

const OFFSCREEN_PATH = "offscreen.html";

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target === "offscreen") {
    return; // Not ours: this one is addressed to the offscreen document.
  }

  if (message.action === "parseHtml") {
    // Always answer, even on failure, or the popup would wait forever.
    parseHtml(message.html).then(sendResponse, (error) =>
      sendResponse({ error: error.message })
    );
    return true; // Keep the message channel open for the async reply.
  }
});

// Kept simple on purpose: it handles one request at a time, which is all the popup
// can send because it disables its button while waiting. An extension with
// overlapping requests must also make sure it neither creates the document twice
// nor closes it while another request is still using it.
async function parseHtml(html) {
  // A document can be left over if the worker was stopped halfway through.
  const existing = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
  });
  if (existing.length === 0) {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: [chrome.offscreen.Reason.DOM_PARSER],
      justification: "Parse an HTML string with DOMParser, which the worker lacks.",
    });
  }

  try {
    // The message is broadcast to every extension context, so the offscreen
    // document filters on `target` and the listener above ignores it in turn.
    return await chrome.runtime.sendMessage({
      target: "offscreen",
      action: "parseHtml",
      html,
    });
  } finally {
    // An open document consumes memory for as long as it exists.
    await chrome.offscreen.closeDocument();
  }
}
