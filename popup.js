/**
 * Extension toolbar popup controller:
 * - Triggers rewriting for the active tab's selection.
 * - Opens settings (in a new tab on Android or focuses an existing settings tab).
 */

const settingsButton = document.querySelector("#settings");
const metaEl = document.querySelector("#meta");
const settingsUrl = chrome.runtime.getURL("options.html");

if (/Android/i.test(navigator.userAgent)) {
  settingsButton.textContent = "Open settings (new tab)";
}

chrome.storage.local
  .get({ mode: DEFAULT_SETTINGS.mode, apiUrl: DEFAULT_SETTINGS.apiUrl, model: DEFAULT_SETTINGS.model, apiKey: "" })
  .then((settings) => {
    if (settings.mode === "chrome") {
      metaEl.textContent = "Active: Chrome Built-in AI (Gemini Nano, private)";
    } else {
      const host = providerName(settings.apiUrl);
      metaEl.textContent = settings.apiKey
        ? `Active: ${settings.model} (${host})`
        : "No API key configured yet — open settings to set up.";
    }
  })
  .catch(() => {});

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
