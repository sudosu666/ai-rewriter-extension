const settingsButton = document.querySelector("#settings");
const settingsUrl = chrome.runtime.getURL("options.html");
if (/Android/i.test(navigator.userAgent)) settingsButton.textContent = "Open settings (new tab)";
settingsButton.onclick = async () => {
  settingsButton.disabled = true;
  document.querySelector("#status").textContent = "Opening settings…";
  try {
    const tabs = await chrome.tabs.query({ url: settingsUrl });
    if (tabs.length) {
      await chrome.tabs.update(tabs[0].id, { active: true });
      if (tabs[0].windowId != null) await chrome.windows.update(tabs[0].windowId, { focused: true });
    } else {
      await chrome.tabs.create({ url: settingsUrl });
    }
  } catch {
    await chrome.runtime.openOptionsPage();
  }
  window.close();
};
document.querySelector("#rewrite-selection").onclick = async () => {
  const status = document.querySelector("#status");
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("Could not find the current tab.");
    const response = await chrome.tabs.sendMessage(tab.id, { type: "OPEN_REWRITE_SELECTION" });
    if (response?.ok) window.close();
    else status.textContent = response?.error || "Select text on the page first.";
  } catch {
    status.textContent = "Select text on a regular webpage first. This page may not allow extensions.";
  }
};
