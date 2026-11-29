/**
 * Options page controller:
 * - Provider presets, endpoint validation, connection test, and model suggestions.
 * - Global temperature, variants count, and floating button visibility mode.
 * - CRUD and reordering for instruction templates (with optional per-template temperature).
 * - Per-provider/per-model token usage and configurable token pricing.
 */

const form = document.querySelector("#settings-form");
const presetSelect = document.querySelector("#provider-preset");
const apiUrlInput = document.querySelector("#apiUrl");
const apiKeyInput = document.querySelector("#apiKey");
const modelInput = document.querySelector("#model");
const modelSuggestions = document.querySelector("#model-suggestions");
const testConnectionButton = document.querySelector("#test-connection");
const settingsStatus = document.querySelector("#status");

const templateForm = document.querySelector("#template-form");
const templateNameInput = document.querySelector("#template-name");
const templateInstructionInput = document.querySelector("#template-instruction");
const templateTemperatureInput = document.querySelector("#template-temperature");
const templateSubmitButton = document.querySelector("#template-submit");
const templateCancelButton = document.querySelector("#template-cancel");
const restoreTemplatesButton = document.querySelector("#restore-templates");
const templateList = document.querySelector("#template-list");
const templateStatus = document.querySelector("#template-status");
const pricingForm = document.querySelector("#pricing-form");
const pricingStatus = document.querySelector("#pricing-status");
const numberFormatter = new Intl.NumberFormat(undefined);

let editingTemplateIndex = null;

for (const preset of PROVIDER_PRESETS) {
  const option = document.createElement("option");
  option.value = preset.id;
  option.textContent = preset.name;
  presetSelect.append(option);
}

function syncPresetFromUrl(apiUrl) {
  const normalized = apiUrl.trim();
  const match = PROVIDER_PRESETS.find((preset) => preset.apiUrl && preset.apiUrl === normalized);
  presetSelect.value = match ? match.id : "custom";
}

presetSelect.addEventListener("change", () => {
  const preset = PROVIDER_PRESETS.find((item) => item.id === presetSelect.value);
  if (!preset || preset.id === "custom") return;
  apiUrlInput.value = preset.apiUrl;
  if (preset.model) modelInput.value = preset.model;
});

apiUrlInput.addEventListener("input", () => {
  syncPresetFromUrl(apiUrlInput.value);
});

chrome.storage.local.get(DEFAULT_SETTINGS).then((settings) => {
  for (const [key, value] of Object.entries(settings)) {
    const field = document.querySelector(`#${key}`);
    if (field) field.value = value;
  }
  syncPresetFromUrl(settings.apiUrl || DEFAULT_SETTINGS.apiUrl);
});

function formatCost(value) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 4,
  }).format(Number(value) || 0);
}

function setStatus(element, message, { isError = false, temporary = false } = {}) {
  element.textContent = message;
  element.classList.toggle("error", isError);
  if (temporary) {
    setTimeout(() => {
      if (element.textContent === message) {
        element.textContent = "";
        element.classList.remove("error");
      }
    }, 2200);
  }
}

async function ensureOriginPermission(apiUrl) {
  let origin;
  try {
    const url = new URL(apiUrl);
    if (!["https:", "http:"].includes(url.protocol)) throw new Error("protocol");
    origin = url.origin + "/*";
  } catch {
    setStatus(
      settingsStatus,
      "Enter a complete URL, for example https://openrouter.ai/api/v1/chat/completions",
      { isError: true }
    );
    return false;
  }

  try {
    const granted = await chrome.permissions.request({ origins: [origin] });
    if (!granted) {
      setStatus(settingsStatus, `Allow access to ${origin}`, { isError: true });
      return false;
    }
    return true;
  } catch (error) {
    setStatus(settingsStatus, `Could not request access to ${origin}: ${error.message}`, { isError: true });
    return false;
  }
}

testConnectionButton.addEventListener("click", async () => {
  const apiUrl = apiUrlInput.value.trim();
  const apiKey = apiKeyInput.value.trim();
  const model = modelInput.value.trim();

  if (!apiKey && !isLocalEndpoint(apiUrl)) {
    setStatus(settingsStatus, "Enter an API key (only local endpoints can omit it).", { isError: true });
    return;
  }
  const hasPermission = await ensureOriginPermission(apiUrl);
  if (!hasPermission) return;

  testConnectionButton.disabled = true;
  setStatus(settingsStatus, "Testing connection…");
  try {
    const result = await chrome.runtime.sendMessage({
      type: "TEST_CONNECTION",
      settings: { apiUrl, apiKey, model },
    });
    if (!result?.ok) {
      setStatus(settingsStatus, result?.error || "Connection test failed.", { isError: true });
      return;
    }
    if (Array.isArray(result.models) && result.models.length) {
      modelSuggestions.replaceChildren(
        ...result.models.map((id) => {
          const option = document.createElement("option");
          option.value = id;
          return option;
        })
      );
    }
    setStatus(settingsStatus, result.message || "Connected successfully.");
  } catch (error) {
    setStatus(settingsStatus, error.message || "Connection test failed.", { isError: true });
  } finally {
    testConnectionButton.disabled = false;
  }
});

async function renderUsage() {
  const {
    apiUsageStats = {},
    pricing = {},
    pricingByModel = {},
    apiUrl,
    model,
  } = await chrome.storage.local.get({
    apiUsageStats: {},
    pricing: { inputPerMillion: 0, outputPerMillion: 0 },
    pricingByModel: {},
    apiUrl: DEFAULT_SETTINGS.apiUrl,
    model: DEFAULT_SETTINGS.model,
  });

  document.querySelector("#usage-cost").textContent = formatCost(apiUsageStats.cost);
  document.querySelector("#usage-requests").textContent = numberFormatter.format(Number(apiUsageStats.requests) || 0);
  document.querySelector("#usage-input-tokens").textContent = numberFormatter.format(
    Number(apiUsageStats.inputTokens) || 0
  );
  document.querySelector("#usage-output-tokens").textContent = numberFormatter.format(
    Number(apiUsageStats.outputTokens) || 0
  );

  const provider = providerName(apiUrl);
  const key = usageKey(provider, model);
  const currentPricing = pricingByModel[key] || pricing;
  document.querySelector("#pricing-target").textContent = `${provider} · ${model}`;
  document.querySelector("#input-per-million").value = Number(currentPricing.inputPerMillion) || 0;
  document.querySelector("#output-per-million").value = Number(currentPricing.outputPerMillion) || 0;

  const table = document.querySelector("#usage-by-model");
  const entries = Object.values(apiUsageStats.byModel || {}).sort(
    (a, b) => (Number(b.cost) || 0) - (Number(a.cost) || 0)
  );
  table.replaceChildren(
    ...entries.map((entry) => {
      const row = document.createElement("tr");
      for (const value of [
        entry.provider,
        entry.model,
        numberFormatter.format(Number(entry.requests) || 0),
        numberFormatter.format(Number(entry.totalTokens) || 0),
        formatCost(entry.cost),
      ]) {
        const cell = document.createElement("td");
        cell.textContent = value;
        row.append(cell);
      }
      return row;
    })
  );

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
  if (
    !Number.isFinite(inputPerMillion) ||
    !Number.isFinite(outputPerMillion) ||
    inputPerMillion < 0 ||
    outputPerMillion < 0
  ) {
    setStatus(pricingStatus, "Enter prices of zero or more.", { isError: true });
    return;
  }
  const { apiUrl, model, pricingByModel = {} } = await chrome.storage.local.get({
    apiUrl: DEFAULT_SETTINGS.apiUrl,
    model: DEFAULT_SETTINGS.model,
    pricingByModel: {},
  });
  const key = usageKey(providerName(apiUrl), model);
  await chrome.storage.local.set({
    pricingByModel: { ...pricingByModel, [key]: { inputPerMillion, outputPerMillion } },
  });
  setStatus(pricingStatus, "Pricing saved", { temporary: true });
});

document.querySelector("#reset-usage").addEventListener("click", async () => {
  await chrome.storage.local.set({ apiUsageStats: {} });
  renderUsage();
});

function resetTemplateEditor() {
  editingTemplateIndex = null;
  templateForm.reset();
  templateSubmitButton.textContent = "Add template";
  templateCancelButton.hidden = true;
}

async function getTemplates() {
  const stored = await chrome.storage.local.get("instructionTemplates");
  if (stored.instructionTemplates === undefined) {
    const initial = DEFAULT_TEMPLATES.map((item) => ({ ...item }));
    await chrome.storage.local.set({ instructionTemplates: initial });
    return initial;
  }
  return Array.isArray(stored.instructionTemplates) ? stored.instructionTemplates : [];
}

async function saveTemplates(templates) {
  await chrome.storage.local.set({ instructionTemplates: templates });
  await renderTemplates();
}

async function renderTemplates() {
  const instructionTemplates = await getTemplates();
  if (!instructionTemplates.length) {
    const empty = document.createElement("li");
    const hint = document.createElement("p");
    hint.textContent = "No templates yet. Add one above or restore the starter templates.";
    empty.append(hint);
    templateList.replaceChildren(empty);
    return;
  }

  templateList.replaceChildren(
    ...instructionTemplates.map((template, index) => {
      const item = document.createElement("li");
      const details = document.createElement("div");
      const name = document.createElement("strong");
      const instruction = document.createElement("p");
      name.textContent = template.name;
      if (template.temperature !== undefined && template.temperature !== null && template.temperature !== "") {
        const tempBadge = document.createElement("span");
        tempBadge.className = "template-meta";
        tempBadge.textContent = `t=${template.temperature}`;
        name.append(tempBadge);
      }
      instruction.textContent = template.instruction;
      details.append(name, instruction);

      const actions = document.createElement("div");
      actions.className = "template-actions";

      const moveUp = document.createElement("button");
      moveUp.type = "button";
      moveUp.className = "icon-button";
      moveUp.textContent = "↑";
      moveUp.disabled = index === 0;
      moveUp.setAttribute("aria-label", `Move ${template.name} up`);
      moveUp.addEventListener("click", async () => {
        const current = await getTemplates();
        if (index <= 0 || index >= current.length) return;
        [current[index - 1], current[index]] = [current[index], current[index - 1]];
        if (editingTemplateIndex === index) editingTemplateIndex = index - 1;
        else if (editingTemplateIndex === index - 1) editingTemplateIndex = index;
        await saveTemplates(current);
      });

      const moveDown = document.createElement("button");
      moveDown.type = "button";
      moveDown.className = "icon-button";
      moveDown.textContent = "↓";
      moveDown.disabled = index === instructionTemplates.length - 1;
      moveDown.setAttribute("aria-label", `Move ${template.name} down`);
      moveDown.addEventListener("click", async () => {
        const current = await getTemplates();
        if (index < 0 || index >= current.length - 1) return;
        [current[index], current[index + 1]] = [current[index + 1], current[index]];
        if (editingTemplateIndex === index) editingTemplateIndex = index + 1;
        else if (editingTemplateIndex === index + 1) editingTemplateIndex = index;
        await saveTemplates(current);
      });

      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "secondary-button";
      edit.textContent = "Edit";
      edit.setAttribute("aria-label", `Edit ${template.name}`);
      edit.addEventListener("click", () => {
        editingTemplateIndex = index;
        templateNameInput.value = template.name;
        templateInstructionInput.value = template.instruction;
        templateTemperatureInput.value =
          template.temperature !== undefined && template.temperature !== null ? String(template.temperature) : "";
        templateSubmitButton.textContent = "Save template";
        templateCancelButton.hidden = false;
        templateNameInput.focus();
      });

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "secondary-button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove ${template.name}`);
      remove.addEventListener("click", async () => {
        const current = await getTemplates();
        current.splice(index, 1);
        if (editingTemplateIndex === index) resetTemplateEditor();
        else if (editingTemplateIndex !== null && editingTemplateIndex > index) editingTemplateIndex -= 1;
        await saveTemplates(current);
      });

      actions.append(moveUp, moveDown, edit, remove);
      item.append(details, actions);
      return item;
    })
  );
}

renderTemplates();

templateCancelButton.addEventListener("click", resetTemplateEditor);

restoreTemplatesButton.addEventListener("click", async () => {
  const current = await getTemplates();
  const existingNames = new Set(current.map((item) => item.name.trim().toLowerCase()));
  const missing = DEFAULT_TEMPLATES.filter((item) => !existingNames.has(item.name.toLowerCase()));
  if (!missing.length) {
    setStatus(templateStatus, "All starter templates are already present", { temporary: true });
    return;
  }
  await saveTemplates([...current, ...missing.map((item) => ({ ...item }))]);
  setStatus(templateStatus, `Added ${missing.length} starter template(s)`, { temporary: true });
});

templateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const name = templateNameInput.value.trim();
  const instruction = templateInstructionInput.value.trim();
  const rawTemp = templateTemperatureInput.value.trim();
  if (!name || !instruction) return;

  const entry = { name, instruction };
  if (rawTemp !== "") {
    entry.temperature = clampTemperature(rawTemp);
  }

  const current = await getTemplates();
  if (editingTemplateIndex !== null && current[editingTemplateIndex]) {
    current[editingTemplateIndex] = entry;
    resetTemplateEditor();
    await saveTemplates(current);
    setStatus(templateStatus, "Template updated", { temporary: true });
    return;
  }

  current.push(entry);
  resetTemplateEditor();
  await saveTemplates(current);
  setStatus(templateStatus, "Template added", { temporary: true });
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const settings = Object.fromEntries(new FormData(form));
  settings.apiUrl = settings.apiUrl.trim();
  settings.apiKey = settings.apiKey.trim();
  settings.model = settings.model.trim();
  settings.variants = Number(settings.variants);
  settings.temperature = clampTemperature(settings.temperature);

  if (!settings.apiKey && !isLocalEndpoint(settings.apiUrl)) {
    setStatus(settingsStatus, "Enter an API key (only local endpoints can omit it).", { isError: true });
    return;
  }

  const hasPermission = await ensureOriginPermission(settings.apiUrl);
  if (!hasPermission) return;

  await chrome.storage.local.set(settings);
  renderUsage();
  setStatus(settingsStatus, "Saved", { temporary: true });
});
