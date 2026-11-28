const defaults = { apiUrl: "https://api.openai.com/v1/chat/completions", apiKey: "", model: "gpt-4.1-mini", variants: 3 };
const form = document.querySelector("#settings-form");
chrome.storage.local.get(defaults).then((settings) => Object.entries(settings).forEach(([key, value]) => { document.querySelector(`#${key}`).value = value; }));
const templateForm = document.querySelector("#template-form");
const templateList = document.querySelector("#template-list");
const templateStatus = document.querySelector("#template-status");
const pricingForm = document.querySelector("#pricing-form");
const pricingStatus = document.querySelector("#pricing-status");
const numberFormatter = new Intl.NumberFormat(undefined);

function formatCost(value) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 4 }).format(Number(value) || 0);
}

function providerName(apiUrl) {
  try { return new URL(apiUrl).origin; } catch { return apiUrl; }
}

function usageKey(provider, model) {
  return `${provider}\u0000${model}`;
}

async function renderUsage() {
  const { apiUsageStats = {}, pricing = {}, pricingByModel = {}, apiUrl, model } = await chrome.storage.local.get({
    apiUsageStats: {},
    pricing: { inputPerMillion: 0, outputPerMillion: 0 },
    pricingByModel: {},
    apiUrl: defaults.apiUrl,
    model: defaults.model,
  });
  document.querySelector("#usage-cost").textContent = formatCost(apiUsageStats.cost);
  document.querySelector("#usage-requests").textContent = numberFormatter.format(Number(apiUsageStats.requests) || 0);
  document.querySelector("#usage-input-tokens").textContent = numberFormatter.format(Number(apiUsageStats.inputTokens) || 0);
  document.querySelector("#usage-output-tokens").textContent = numberFormatter.format(Number(apiUsageStats.outputTokens) || 0);
  const provider = providerName(apiUrl);
  const key = usageKey(provider, model);
  const currentPricing = pricingByModel[key] || pricing;
  document.querySelector("#pricing-target").textContent = `${provider} · ${model}`;
  document.querySelector("#input-per-million").value = Number(currentPricing.inputPerMillion) || 0;
  document.querySelector("#output-per-million").value = Number(currentPricing.outputPerMillion) || 0;
  const table = document.querySelector("#usage-by-model");
  const entries = Object.values(apiUsageStats.byModel || {}).sort((a, b) => (Number(b.cost) || 0) - (Number(a.cost) || 0));
  table.replaceChildren(...entries.map((entry) => {
    const row = document.createElement("tr");
    for (const value of [entry.provider, entry.model, numberFormatter.format(Number(entry.requests) || 0), numberFormatter.format(Number(entry.totalTokens) || 0), formatCost(entry.cost)]) {
      const cell = document.createElement("td");
      cell.textContent = value;
      row.append(cell);
    }
    return row;
  }));
  if (!entries.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 5;
    cell.textContent = "No requests recorded yet.";
    row.append(cell);
    table.append(row);
  }
}

renderUsage();

pricingForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const inputPerMillion = Number(document.querySelector("#input-per-million").value);
  const outputPerMillion = Number(document.querySelector("#output-per-million").value);
  if (!Number.isFinite(inputPerMillion) || !Number.isFinite(outputPerMillion) || inputPerMillion < 0 || outputPerMillion < 0) {
    pricingStatus.textContent = "Enter prices of zero or more.";
    return;
  }
  const { apiUrl, model, pricingByModel = {} } = await chrome.storage.local.get({ apiUrl: defaults.apiUrl, model: defaults.model, pricingByModel: {} });
  const key = usageKey(providerName(apiUrl), model);
  await chrome.storage.local.set({ pricingByModel: { ...pricingByModel, [key]: { inputPerMillion, outputPerMillion } } });
  pricingStatus.textContent = "Pricing saved";
  setTimeout(() => { pricingStatus.textContent = ""; }, 1800);
});

document.querySelector("#reset-usage").addEventListener("click", async () => {
  await chrome.storage.local.set({ apiUsageStats: {} });
  renderUsage();
});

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
  renderUsage();
  document.querySelector("#status").textContent = "Saved";
  setTimeout(() => document.querySelector("#status").textContent = "", 1800);
});
