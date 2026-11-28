const defaults = { apiUrl: "https://api.openai.com/v1/chat/completions", apiKey: "", model: "gpt-4.1-mini", variants: 3 };
const form = document.querySelector("#settings-form");
chrome.storage.local.get(defaults).then((settings) => Object.entries(settings).forEach(([key, value]) => { document.querySelector(`#${key}`).value = value; }));
const templateForm = document.querySelector("#template-form");
const templateList = document.querySelector("#template-list");
const templateStatus = document.querySelector("#template-status");

async function renderTemplates() {
  const { instructionTemplates = [] } = await chrome.storage.local.get({ instructionTemplates: [] });
  templateList.replaceChildren(...instructionTemplates.map((template, index) => {
    const item = document.createElement("li");
    const details = document.createElement("div");
    const name = document.createElement("strong");
    const instruction = document.createElement("p");
    const remove = document.createElement("button");
    name.textContent = template.name;
    instruction.textContent = template.instruction;
    remove.type = "button";
    remove.className = "remove-template";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${template.name}`);
    remove.addEventListener("click", async () => {
      const { instructionTemplates: current = [] } = await chrome.storage.local.get({ instructionTemplates: [] });
      current.splice(index, 1);
      await chrome.storage.local.set({ instructionTemplates: current });
      renderTemplates();
    });
    details.append(name, instruction);
    item.append(details, remove);
    return item;
  }));
}

renderTemplates();

templateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = document.querySelector("#template-name").value.trim();
  const instruction = document.querySelector("#template-instruction").value.trim();
  if (!name || !instruction) return;
  const { instructionTemplates = [] } = await chrome.storage.local.get({ instructionTemplates: [] });
  instructionTemplates.push({ name, instruction });
  await chrome.storage.local.set({ instructionTemplates });
  templateForm.reset();
  templateStatus.textContent = "Template added";
  renderTemplates();
  setTimeout(() => { templateStatus.textContent = ""; }, 1800);
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const settings = Object.fromEntries(new FormData(form));
  settings.apiUrl = settings.apiUrl.trim();
  settings.apiKey = settings.apiKey.trim();
  settings.model = settings.model.trim();
  settings.variants = Number(settings.variants);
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
  await chrome.storage.local.set(settings);
  document.querySelector("#status").textContent = "Saved";
  setTimeout(() => document.querySelector("#status").textContent = "", 1800);
});
