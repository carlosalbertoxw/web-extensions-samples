// The chrome.tabs API lets an extension read and control the browser's tabs.

const tabList = document.getElementById("tabList");

// List every tab in the current window and let the user jump to one.
async function listTabs() {
  const tabs = await chrome.tabs.query({ currentWindow: true });

  for (const tab of tabs) {
    // A real <button>, unlike a clickable <li>, can be reached with the keyboard.
    const button = document.createElement("button");
    button.textContent = tab.title || tab.url;
    button.title = tab.url;
    button.addEventListener("click", async () => {
      // Activate (focus) the clicked tab.
      await chrome.tabs.update(tab.id, { active: true });
      window.close();
    });
    const item = document.createElement("li");
    item.append(button);
    tabList.append(item);
  }
}

// Open a brand new tab.
document.getElementById("openTab").addEventListener("click", () => {
  chrome.tabs.create({ url: "https://chrome.dev" });
});

listTabs();
