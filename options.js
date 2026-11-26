const defaults = { mode: "cloud", apiUrl: "https://api.openai.com/v1/chat/completions", apiKey: "", model: "gpt-4.1-mini", localModel: "Qwen3.5-0.8B-q4f16_1-MLC", variants: 3 };
const form = document.querySelector("#settings-form");
const mode = document.querySelector("#mode");
const cloudSettings = document.querySelector("#cloud-settings");
const localSettings = document.querySelector("#local-settings");
const chromeHint = document.querySelector("#chrome-hint");
const cloudHint = document.querySelector("#cloud-hint");

function updateMode() {
  const isCloud = mode.value === "cloud";
  cloudSettings.style.display = isCloud ? "grid" : "none";
  cloudHint.style.display = isCloud ? "block" : "none";
  localSettings.style.display = mode.value === "webllm" ? "grid" : "none";
  chromeHint.style.display = mode.value === "chrome" ? "block" : "none";
  for (const field of cloudSettings.querySelectorAll("input")) field.required = isCloud;
}

chrome.storage.local.get(defaults).then((settings) => {
  Object.entries(settings).forEach(([key, value]) => { document.querySelector(`#${key}`).value = value; });
  updateMode();
});
mode.addEventListener("change", updateMode);

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const settings = Object.fromEntries(new FormData(form));
  settings.apiUrl = settings.apiUrl.trim();
  settings.apiKey = settings.apiKey.trim();
  settings.model = settings.model.trim();
  settings.variants = Number(settings.variants);
  if (settings.mode === "cloud") {
    let origin;
    try {
      const url = new URL(settings.apiUrl);
      if (!["https:", "http:"].includes(url.protocol)) throw new Error("protocol");
      origin = url.origin + "/*";
    } catch {
      document.querySelector("#status").textContent = "Enter a complete URL, for example https://openrouter.ai/api/v1/chat/completions";
      return;
    }
    try {
      const granted = await chrome.permissions.request({ origins: [origin] });
      if (!granted) { document.querySelector("#status").textContent = `Allow access to ${origin}`; return; }
    } catch (error) {
      document.querySelector("#status").textContent = `Could not request access to ${origin}: ${error.message}`;
      return;
    }
  }
  await chrome.storage.local.set(settings);
  document.querySelector("#status").textContent = "Saved";
  setTimeout(() => document.querySelector("#status").textContent = "", 1800);
});
