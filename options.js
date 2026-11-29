/**
 * Options page controller:
 * - Mode switching between Cloud/Local-Server API and Chrome Built-in AI.
 * - Provider presets, endpoint validation, connection test, model suggestions.
 * - Chrome model availability check and download initiation.
 * - Template CRUD with per-template temperature, usage stats, and pricing.
 */

const form = document.querySelector("#settings-form");
const modeSelect = document.querySelector("#mode");
const cloudSettings = document.querySelector("#cloud-settings");
const chromeSettings = document.querySelector("#chrome-settings");
const presetSelect = document.querySelector("#provider-preset");
const apiUrlInput = document.querySelector("#apiUrl");
const apiKeyInput = document.querySelector("#apiKey");
const modelInput = document.querySelector("#model");
const modelSuggestions = document.querySelector("#model-suggestions");
const testConnectionButton = document.querySelector("#test-connection");
const settingsStatus = document.querySelector("#status");

const chromeModelStatus = document.querySelector("#chrome-model-status");
const chromeProgress = document.querySelector("#chrome-progress");
const downloadChromeModelBtn = document.querySelector("#download-chrome-model");
const checkChromeModelBtn = document.querySelector("#check-chrome-model");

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
let chromeModelBusy = false;

// ─── Mode switching ───────────────────────────────────────────────────────────

function applyMode(modeValue) {
  const isChrome = modeValue === "chrome";
  cloudSettings.hidden = isChrome;
  chromeSettings.hidden = !isChrome;
  testConnectionButton.hidden = isChrome;
  if (isChrome) updateChromeModelStatus();
}

modeSelect.addEventListener("change", () => applyMode(modeSelect.value));

// ─── Provider presets (cloud mode) ───────────────────────────────────────────

for (const preset of PROVIDER_PRESETS) {
  const option = document.createElement("option");
  option.value = preset.id;
  option.textContent = preset.name;
  presetSelect.append(option);
}

function syncPresetFromUrl(apiUrl) {
  const normalized = apiUrl.trim();
  const match = PROVIDER_PRESETS.find((p) => p.apiUrl && p.apiUrl === normalized);
  presetSelect.value = match ? match.id : "custom";
}

presetSelect.addEventListener("change", () => {
  const preset = PROVIDER_PRESETS.find((p) => p.id === presetSelect.value);
  if (!preset || preset.id === "custom") return;
  apiUrlInput.value = preset.apiUrl;
  if (preset.model) modelInput.value = preset.model;
});

apiUrlInput.addEventListener("input", () => syncPresetFromUrl(apiUrlInput.value));

// ─── Load saved settings ──────────────────────────────────────────────────────

chrome.storage.local.get(DEFAULT_SETTINGS).then((settings) => {
  modeSelect.value = settings.mode || "cloud";

  for (const [key, value] of Object.entries(settings)) {
    const field = document.querySelector(`#${key}`);
    if (field) field.value = value;
  }

  // Variants is shared; also mirror into chrome-variants
  document.querySelector("#chrome-variants").value = settings.variants;

  syncPresetFromUrl(settings.apiUrl || DEFAULT_SETTINGS.apiUrl);
  applyMode(modeSelect.value);
});

// ─── Helpers ──────────────────────────────────────────────────────────────────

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
    }, 2400);
  }
}

async function ensureOriginPermission(apiUrl) {
  let origin;
  try {
    const url = new URL(apiUrl);
    if (!["https:", "http:"].includes(url.protocol)) throw new Error("protocol");
    origin = url.origin + "/*";
  } catch {
    setStatus(settingsStatus, "Enter a complete URL, e.g. https://openrouter.ai/api/v1/chat/completions", {
      isError: true,
    });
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

// ─── Test connection (cloud mode) ─────────────────────────────────────────────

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

// ─── Chrome model management ──────────────────────────────────────────────────

async function updateChromeModelStatus() {
  if (!globalThis.LanguageModel) {
    chromeModelStatus.textContent =
      "Chrome built-in AI (LanguageModel API) is not available in this browser. See the requirements below.";
    downloadChromeModelBtn.disabled = true;
    checkChromeModelBtn.disabled = true;
    return;
  }

  chromeModelStatus.textContent = "Checking model status…";
  downloadChromeModelBtn.disabled = true;

  try {
    const opts = getChromeModelOptions("en");
    const availability = await globalThis.LanguageModel.availability(opts);

    if (availability === "available") {
      chromeModelStatus.textContent = "✅ Model is downloaded and ready on this device.";
      downloadChromeModelBtn.textContent = "Re-check model";
      downloadChromeModelBtn.disabled = false;
    } else if (availability === "downloading") {
      chromeModelStatus.textContent = "⏳ Model is currently downloading in Chrome. You can use the extension once it finishes.";
      downloadChromeModelBtn.textContent = "Refresh status";
      downloadChromeModelBtn.disabled = false;
    } else if (availability === "downloadable") {
      chromeModelStatus.textContent = "⬇️ Model is available but not downloaded. Click the button below to start.";
      downloadChromeModelBtn.textContent = "Download Chrome model";
      downloadChromeModelBtn.disabled = false;
    } else {
      chromeModelStatus.textContent =
        "❌ Chrome built-in AI is not supported on this device. Check the requirements below.";
      downloadChromeModelBtn.disabled = true;
    }
  } catch (error) {
    chromeModelStatus.textContent = `Error checking model status: ${error.message}`;
    downloadChromeModelBtn.disabled = true;
  }
}

checkChromeModelBtn.addEventListener("click", updateChromeModelStatus);

downloadChromeModelBtn.addEventListener("click", async () => {
  if (!globalThis.LanguageModel || chromeModelBusy) return;
  chromeModelBusy = true;
  downloadChromeModelBtn.disabled = true;
  checkChromeModelBtn.disabled = true;
  chromeProgress.hidden = false;
  chromeProgress.removeAttribute("value");
  chromeModelStatus.textContent = "Starting Chrome model setup…";

  // Chrome requires a user gesture to initiate model download, so we call create() here.
  let downloadProgressFired = false;
  let availabilityPollInterval = null;

  availabilityPollInterval = setInterval(async () => {
    if (downloadProgressFired) return;
    try {
      const opts = getChromeModelOptions("en");
      const state = await globalThis.LanguageModel.availability(opts);
      if (state === "available") {
        chromeModelStatus.textContent = "✅ Model is ready.";
        chromeProgress.value = 1;
      } else if (state === "downloading") {
        chromeModelStatus.textContent = "⏳ Downloading… (Chrome hasn't reported exact progress yet)";
      }
    } catch {
      /* ignore poll errors */
    }
  }, 2500);

  try {
    const opts = getChromeModelOptions("en");
    const session = await globalThis.LanguageModel.create({
      ...opts,
      initialPrompts: [{ role: "system", content: "You are a text editor." }],
      monitor(monitor) {
        monitor.addEventListener("downloadprogress", (event) => {
          downloadProgressFired = true;
          const percent = Math.round(event.loaded * 100);
          chromeProgress.value = event.loaded;
          chromeModelStatus.textContent = `⏳ Downloading Chrome model: ${percent}%`;
        });
      },
    });
    session.destroy?.();
    chromeProgress.value = 1;
    chromeModelStatus.textContent = "✅ Chrome model is downloaded and ready on this device.";
  } catch (error) {
    chromeModelStatus.textContent = `❌ Model setup failed: ${error.message}`;
  } finally {
    clearInterval(availabilityPollInterval);
    chromeModelBusy = false;
    chromeProgress.hidden = true;
    downloadChromeModelBtn.disabled = false;
    checkChromeModelBtn.disabled = false;
  }
});

// ─── Save settings ────────────────────────────────────────────────────────────

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  const mode = modeSelect.value;

  const settings = {
    mode,
    floatingButtonMode: data.floatingButtonMode,
  };

  if (mode === "chrome") {
    settings.chromeOutputLanguage = data.chromeOutputLanguage || "auto";
    settings.variants = Number(data["chrome-variants"]) || DEFAULT_SETTINGS.variants;
  } else {
    settings.apiUrl = (data.apiUrl || "").trim();
    settings.apiKey = (data.apiKey || "").trim();
    settings.model = (data.model || "").trim();
    settings.variants = Number(data.variants) || DEFAULT_SETTINGS.variants;
    settings.temperature = clampTemperature(data.temperature);

    if (!settings.apiKey && !isLocalEndpoint(settings.apiUrl)) {
      setStatus(settingsStatus, "Enter an API key (only local endpoints can omit it).", { isError: true });
      return;
    }
    const hasPermission = await ensureOriginPermission(settings.apiUrl);
    if (!hasPermission) return;
  }

  await chrome.storage.local.set(settings);
  renderUsage();
  setStatus(settingsStatus, "Saved", { temporary: true });
});

// ─── Usage stats ──────────────────────────────────────────────────────────────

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
  document.querySelector("#usage-requests").textContent = numberFormatter.format(
    Number(apiUsageStats.requests) || 0
  );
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
      for (const val of [
        entry.provider,
        entry.model,
        numberFormatter.format(Number(entry.requests) || 0),
        numberFormatter.format(Number(entry.totalTokens) || 0),
        formatCost(entry.cost),
      ]) {
        const cell = document.createElement("td");
        cell.textContent = val;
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
  if (!Number.isFinite(inputPerMillion) || !Number.isFinite(outputPerMillion) || inputPerMillion < 0 || outputPerMillion < 0) {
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

// ─── Template management ──────────────────────────────────────────────────────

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
      if (template.temperature !== undefined && template.temperature !== null) {
        const badge = document.createElement("span");
        badge.className = "template-meta";
        badge.textContent = `t=${template.temperature}`;
        name.append(badge);
      }
      instruction.textContent = template.instruction;
      details.append(name, instruction);

      const actions = document.createElement("div");
      actions.className = "template-actions";

      const makeBtn = (label, ariaLabel, onClick, secondary = false) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = secondary ? "secondary-button" : "icon-button";
        btn.textContent = label;
        btn.setAttribute("aria-label", ariaLabel);
        btn.addEventListener("click", onClick);
        return btn;
      };

      const moveUp = makeBtn("↑", `Move ${template.name} up`, async () => {
        const current = await getTemplates();
        if (index <= 0) return;
        [current[index - 1], current[index]] = [current[index], current[index - 1]];
        if (editingTemplateIndex === index) editingTemplateIndex = index - 1;
        else if (editingTemplateIndex === index - 1) editingTemplateIndex = index;
        await saveTemplates(current);
      });
      moveUp.disabled = index === 0;

      const moveDown = makeBtn("↓", `Move ${template.name} down`, async () => {
        const current = await getTemplates();
        if (index >= current.length - 1) return;
        [current[index], current[index + 1]] = [current[index + 1], current[index]];
        if (editingTemplateIndex === index) editingTemplateIndex = index + 1;
        else if (editingTemplateIndex === index + 1) editingTemplateIndex = index;
        await saveTemplates(current);
      });
      moveDown.disabled = index === instructionTemplates.length - 1;

      const edit = makeBtn("Edit", `Edit ${template.name}`, () => {
        editingTemplateIndex = index;
        templateNameInput.value = template.name;
        templateInstructionInput.value = template.instruction;
        templateTemperatureInput.value =
          template.temperature !== undefined ? String(template.temperature) : "";
        templateSubmitButton.textContent = "Save template";
        templateCancelButton.hidden = false;
        templateNameInput.focus();
      }, true);

      const remove = makeBtn("Remove", `Remove ${template.name}`, async () => {
        const current = await getTemplates();
        current.splice(index, 1);
        if (editingTemplateIndex === index) resetTemplateEditor();
        else if (editingTemplateIndex !== null && editingTemplateIndex > index) editingTemplateIndex -= 1;
        await saveTemplates(current);
      }, true);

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
  if (rawTemp !== "") entry.temperature = clampTemperature(rawTemp);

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
