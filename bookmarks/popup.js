// chrome.bookmarks exposes the browser's bookmark tree. The "bookmarks"
// permission is a powerful one — Chrome warns the user about it at install
// time — so an extension should only ask for it if it really needs the data.
//
// Reading the current tab's URL and title needs no "tabs" permission here:
// opening the popup grants "activeTab", which covers exactly that tab.

const status = document.getElementById("status");
const list = document.getElementById("list");

document.getElementById("add").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

  // This example only bookmarks websites. tab.url is also undefined on pages the
  // extension has no access to.
  if (!tab.url || !/^https?:/.test(tab.url)) {
    status.textContent = "Open a normal website to bookmark it.";
    return;
  }

  try {
    // Without a parentId the bookmark goes to "Other bookmarks". Folder ids are
    // internal and differ between browsers, so it is better not to hardcode one.
    await chrome.bookmarks.create({
      title: tab.title || tab.url,
      url: tab.url,
    });
    // No refresh() here: the onCreated listener below updates the list.
    status.textContent = "Bookmarked in Other bookmarks.";
  } catch (error) {
    status.textContent = "Could not create the bookmark.";
    console.error(error);
  }
});

// getRecent returns only real bookmarks, never folders, newest first.
async function refresh() {
  const recent = await chrome.bookmarks.getRecent(10);
  list.replaceChildren();

  if (recent.length === 0) {
    list.textContent = "No bookmarks yet.";
    return;
  }

  for (const bookmark of recent) {
    // A real <button>, unlike a clickable <li>, can be reached with the keyboard.
    const button = document.createElement("button");
    button.textContent = bookmark.title || bookmark.url;
    button.title = bookmark.url;
    button.addEventListener("click", () => {
      chrome.tabs.create({ url: bookmark.url });
      window.close();
    });
    const entry = document.createElement("li");
    entry.append(button);
    list.append(entry);
  }
}

// The tree changes from anywhere in the browser, so the popup listens rather
// than assuming its snapshot stays correct.
chrome.bookmarks.onCreated.addListener(refresh);
chrome.bookmarks.onRemoved.addListener(refresh);

refresh();
