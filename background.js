/**
 * Background service worker / script:
 * - Routes REWRITE requests to Cloud/Local-Server API or Chrome Built-in AI (via offscreen document).
 * - Handles TEST_CONNECTION checks, JSON-mode fallbacks, timeouts, and usage tracking.
 * - Seeds starter templates and manages keyboard shortcuts and context menus.
 */

if (typeof DEFAULT_TEMPLATES === "undefined" && typeof importScripts === "function") {
  importScripts("defaults.js");
}

const MENU_ROOT_ID = "ai-rewrite-root";
const MENU_CUSTOM_ID = "ai-rewrite-custom";
const MENU_SEP_ID = "ai-rewrite-sep";
const MENU_TEMPLATE_PREFIX = "ai-rewrite-tpl-";
const ENGINE_PORT_NAME = "ai-rewriter-local-engine";
const LOCAL_ENGINE_URL = "local-engine.html";
const REQUEST_TIMEOUT_MS = 45_000;
const LOCAL_REQUEST_TIMEOUT_MS = 120_000;

const pendingLocalRequests = new Map();
let localPort = null;
let engineCreation = null;
let menuRebuildQueue = Promise.resolve();

async function ensureDefaultTemplates() {
  const stored = await chrome.storage.local.get("instructionTemplates");
  if (stored.instructionTemplates === undefined) {
    const initial = DEFAULT_TEMPLATES.map((item) => ({ ...item }));
    await chrome.storage.local.set({ instructionTemplates: initial });
    return initial;
  }
  return Array.isArray(stored.instructionTemplates) ? stored.instructionTemplates : [];
}

function createMenuItem(properties) {
  return new Promise((resolve) => {
    chrome.contextMenus.create(properties, () => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function clearMenuItems() {
  return new Promise((resolve) => {
    chrome.contextMenus.removeAll(() => {
      void chrome.runtime.lastError;
      resolve();
    });
  });
}

function scheduleContextMenuRebuild() {
  if (!chrome.contextMenus) return;
  menuRebuildQueue = menuRebuildQueue
    .then(async () => {
      const templates = await ensureDefaultTemplates();
      await clearMenuItems();
      const contexts = ["selection", "editable"];
      await createMenuItem({
        id: MENU_ROOT_ID,
        title: "Rewrite with AI",
        contexts,
      });

      if (!templates.length) return;

      await createMenuItem({
        id: MENU_CUSTOM_ID,
        parentId: MENU_ROOT_ID,
        title: "Custom instruction…",
        contexts,
      });
      await createMenuItem({
        id: MENU_SEP_ID,
        parentId: MENU_ROOT_ID,
        type: "separator",
        contexts,
      });

      for (const [index, template] of templates.entries()) {
        if (!template?.name) continue;
        await createMenuItem({
          id: `${MENU_TEMPLATE_PREFIX}${index}`,
          parentId: MENU_ROOT_ID,
          title: template.name,
          contexts,
        });
      }
    })
    .catch(() => {});
}

chrome.runtime.onInstalled.addListener(() => {
  ensureDefaultTemplates().then(() => scheduleContextMenuRebuild());
});

chrome.runtime.onStartup?.addListener(() => {
  scheduleContextMenuRebuild();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.instructionTemplates) {
    scheduleContextMenuRebuild();
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== ENGINE_PORT_NAME) return;
  localPort = port;
  port.onMessage.addListener((message) => {
    if (message.type === "LOCAL_STATUS") {
      const request = pendingLocalRequests.get(message.id);
      if (request?.tabId !== undefined) {
        const sendOptions = typeof request.frameId === "number" ? { frameId: request.frameId } : undefined;
        chrome.tabs
          .sendMessage(
            request.tabId,
            { type: "REWRITE_STATUS", requestId: request.requestId, text: message.text },
            sendOptions
          )
          .catch(() => {});
      }
      return;
    }

    const pending = pendingLocalRequests.get(message.id);
    if (!pending) return;
    pendingLocalRequests.delete(message.id);
    if (message.ok) pending.resolve(message.raw);
    else pending.reject(new Error(message.error || "Local AI failed."));
  });

  port.onDisconnect.addListener(() => {
    if (localPort === port) localPort = null;
  });
});

chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  const menuId = String(info.menuItemId || "");
  const fallbackText = info.selectionText || "";
  const targetOptions = typeof info.frameId === "number" ? { frameId: info.frameId } : undefined;

  if (menuId === MENU_ROOT_ID || menuId === MENU_CUSTOM_ID) {
    chrome.tabs
      .sendMessage(tab.id, { type: "OPEN_REWRITE_SELECTION", fallbackText }, targetOptions)
      .catch(() => {});
    return;
  }

  if (menuId.startsWith(MENU_TEMPLATE_PREFIX)) {
    const index = Number(menuId.slice(MENU_TEMPLATE_PREFIX.length));
    const { instructionTemplates = [] } = await chrome.storage.local.get({ instructionTemplates: [] });
    const template = instructionTemplates[index];
    if (!template) return;
    chrome.tabs
      .sendMessage(
        tab.id,
        {
          type: "OPEN_REWRITE_SELECTION",
          fallbackText,
          instruction: template.instruction,
          temperature: template.temperature,
          autoRun: true,
        },
        targetOptions
      )
      .catch(() => {});
  }
});

chrome.commands?.onCommand.addListener(async (command) => {
  if (command !== "rewrite-selection") return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    await chrome.tabs.sendMessage(tab.id, { type: "OPEN_REWRITE_SELECTION" });
  } catch {
    // Restricted browser pages do not allow content script messaging.
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "REWRITE") {
    rewrite(message.text, message.instruction, message.temperature, {
      tabId: sender.tab?.id,
      frameId: sender.frameId,
      requestId: message.requestId,
    })
      .then((variants) => sendResponse({ ok: true, variants }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }

  if (message.type === "TEST_CONNECTION") {
    testConnection(message.settings)
      .then((details) => sendResponse({ ok: true, ...details }))
      .catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
});

function buildHeaders(apiKey) {
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

async function fetchWithTimeout(url, options, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } catch (error) {
    if (error.name === "AbortError") {
      throw new Error("The API request timed out. Check your endpoint or try again.");
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function modelsEndpoint(apiUrl) {
  try {
    const url = new URL(apiUrl);
    if (url.pathname.endsWith("/chat/completions")) {
      url.pathname = url.pathname.replace(/\/chat\/completions$/, "/models");
      url.search = "";
      return url.toString();
    }
  } catch {
    return null;
  }
  return null;
}

async function testConnection(inputSettings = {}) {
  const apiUrl = String(inputSettings.apiUrl || "").trim();
  const apiKey = String(inputSettings.apiKey || "").trim();
  const model = String(inputSettings.model || "").trim();

  if (!apiUrl) throw new Error("Enter an API endpoint URL.");
  if (!apiKey && !isLocalEndpoint(apiUrl)) {
    throw new Error("Add an API key (only local endpoints can omit it).");
  }

  const headers = buildHeaders(apiKey);
  const modelsUrl = modelsEndpoint(apiUrl);
  if (modelsUrl) {
    try {
      const response = await fetchWithTimeout(modelsUrl, { method: "GET", headers }, 12_000);
      if (response.ok) {
        const data = await response.json();
        const models = Array.isArray(data.data)
          ? data.data.map((item) => item?.id).filter((id) => typeof id === "string")
          : [];
        const modelFound = !model || !models.length || models.includes(model);
        return {
          models: models.slice(0, 100),
          message: modelFound
            ? `Connected (${models.length} models listed).`
            : `Connected, but "${model}" was not found in the provider's model list.`,
        };
      }
      if (response.status === 401 || response.status === 403) {
        const body = await response.text();
        throw new Error(`Authentication failed (${response.status}): ${body.slice(0, 200)}`);
      }
    } catch (error) {
      if (error.message.startsWith("Authentication failed")) throw error;
      // Fall back to a minimal completions check if /models is unavailable.
    }
  }

  const response = await fetchWithTimeout(
    apiUrl,
    {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 5,
        temperature: 0,
        messages: [{ role: "user", content: "Reply with OK." }],
      }),
    },
    15_000
  );
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`API error (${response.status}): ${body.slice(0, 220)}`);
  }
  return { models: [], message: "Connected successfully." };
}

async function requestCompletion(settings, payload) {
  return fetchWithTimeout(settings.apiUrl, {
    method: "POST",
    headers: buildHeaders(settings.apiKey),
    body: JSON.stringify(payload),
  });
}

async function hasLocalEngineDocument() {
  if (!chrome.offscreen) return false;
  if (chrome.offscreen.hasDocument) return chrome.offscreen.hasDocument();
  if (!chrome.runtime.getContexts) return false;
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL(LOCAL_ENGINE_URL)],
  });
  return contexts.length > 0;
}

async function ensureLocalEngine() {
  if (localPort) return;
  if (!chrome.offscreen) {
    throw new Error("Chrome built-in AI is only available in Google Chrome. Switch to Cloud / Local Server API in this browser.");
  }
  if (!engineCreation) {
    engineCreation = (async () => {
      const hasDocument = await hasLocalEngineDocument();
      if (!hasDocument) {
        await chrome.offscreen
          .createDocument({
            url: LOCAL_ENGINE_URL,
            reasons: ["WORKERS"],
            justification: "Run private in-browser text rewriting with Chrome built-in AI.",
          })
          .catch((error) => {
            if (!/already exists/i.test(error.message)) throw error;
          });
      }

      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Could not start the local AI engine.")), 10_000);
        const check = () => {
          if (localPort) {
            clearTimeout(timer);
            resolve();
          } else {
            setTimeout(check, 50);
          }
        };
        check();
      });
    })().finally(() => {
      engineCreation = null;
    });
  }
  await engineCreation;
}

async function rewriteLocally(mode, payload, statusContext = {}) {
  await ensureLocalEngine();
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingLocalRequests.delete(id);
      reject(new Error("The local AI model did not respond in time. Please try again."));
    }, LOCAL_REQUEST_TIMEOUT_MS);

    pendingLocalRequests.set(id, {
      ...statusContext,
      resolve: (raw) => {
        clearTimeout(timer);
        resolve(raw);
      },
      reject: (error) => {
        clearTimeout(timer);
        reject(error);
      },
    });
    localPort.postMessage({ type: "LOCAL_REWRITE", id, mode, ...payload });
  });
}

async function rewrite(text, instruction, requestedTemperature, statusContext) {
  const settings = await chrome.storage.local.get({
    mode: DEFAULT_SETTINGS.mode,
    apiUrl: DEFAULT_SETTINGS.apiUrl,
    apiKey: DEFAULT_SETTINGS.apiKey,
    model: DEFAULT_SETTINGS.model,
    variants: DEFAULT_SETTINGS.variants,
    temperature: DEFAULT_SETTINGS.temperature,
    chromeOutputLanguage: DEFAULT_SETTINGS.chromeOutputLanguage,
  });
  settings.apiUrl = settings.apiUrl.trim();
  settings.apiKey = settings.apiKey.trim();
  settings.model = settings.model.trim();

  const count = Math.min(Math.max(Number(settings.variants) || 3, 1), 5);

  if (settings.mode === "chrome") {
    const raw = await rewriteLocally(
      "chrome",
      {
        text,
        instruction,
        variants: count,
        outputLanguage: settings.chromeOutputLanguage || "auto",
      },
      statusContext
    );
    const variants = extractVariants(raw);
    if (variants.length) return variants;
    const trimmed = String(raw || "").trim();
    if (trimmed && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
      return [stripServicePrefix(trimmed)];
    }
    throw new Error("Chrome built-in AI returned an unexpected response format. Please try again.");
  }

  if (!settings.apiKey && !isLocalEndpoint(settings.apiUrl)) {
    throw new Error("Add an API key in the extension settings.");
  }

  const temperature = clampTemperature(
    requestedTemperature !== undefined && requestedTemperature !== null && requestedTemperature !== ""
      ? requestedTemperature
      : settings.temperature,
    DEFAULT_SETTINGS.temperature
  );

  const basePayload = {
    model: settings.model,
    temperature,
    messages: [
      {
        role: "system",
        content:
          'You are a text editor. Return ONLY valid JSON, with no Markdown, comments, or text before or after the JSON: {"variants":["rewritten version 1","rewritten version 2"]}. Each variants item must contain only the final rewritten text: no introductions, labels, numbering, quotation marks, explanations, or other boilerplate. ALWAYS write every rewritten version in the language of the source text. The instruction may be in a different language; it must never change the output language or translate the source text. Preserve the source text\'s facts, meaning, and formatting. Make each version meaningfully different.',
      },
      {
        role: "user",
        content: `Rewrite the text. Instruction: ${instruction || DEFAULT_INSTRUCTION}. Provide ${count} versions.\n\nSource text:\n${text}`,
      },
    ],
  };

  let response = await requestCompletion(settings, {
    ...basePayload,
    response_format: { type: "json_object" },
  });

  // Some OpenAI-compatible and local providers reject response_format: json_object with 400/422.
  if (response.status === 400 || response.status === 422) {
    response = await requestCompletion(settings, basePayload);
  }

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`API error (${response.status}): ${body.slice(0, 250)}`);
  }

  const data = await response.json();
  await recordUsage(data.usage, settings);
  const raw = data.choices?.[0]?.message?.content;
  if (!raw) throw new Error("The API returned an empty response.");

  const variants = extractVariants(raw);
  if (variants.length) return variants;

  // Fallback for local/custom models that return plain text despite JSON instructions.
  const trimmed = raw.trim();
  if (trimmed && !trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    return [stripServicePrefix(trimmed)];
  }
  throw new Error("The API returned an unexpected response format. Please try again.");
}

async function recordUsage(usage, settings) {
  if (!usage || typeof usage !== "object") return;
  const inputTokens = Number(usage.prompt_tokens ?? usage.input_tokens ?? 0) || 0;
  const outputTokens = Number(usage.completion_tokens ?? usage.output_tokens ?? 0) || 0;
  const totalTokens = Number(usage.total_tokens) || inputTokens + outputTokens;
  const apiCost = Number(usage.cost);
  const provider = providerName(settings.apiUrl);
  const model = settings.model || "Unknown model";
  const key = usageKey(provider, model);
  const { apiUsageStats = {}, pricing = {}, pricingByModel = {} } = await chrome.storage.local.get({
    apiUsageStats: {},
    pricing: { inputPerMillion: 0, outputPerMillion: 0 },
    pricingByModel: {},
  });
  const currentPricing = pricingByModel[key] || pricing;
  const calculatedCost =
    (inputTokens * (Number(currentPricing.inputPerMillion) || 0) +
      outputTokens * (Number(currentPricing.outputPerMillion) || 0)) /
    1_000_000;
  const cost = Number.isFinite(apiCost) && apiCost >= 0 ? apiCost : calculatedCost;
  const previous = apiUsageStats.byModel?.[key] || {};
  await chrome.storage.local.set({
    apiUsageStats: {
      requests: (Number(apiUsageStats.requests) || 0) + 1,
      inputTokens: (Number(apiUsageStats.inputTokens) || 0) + inputTokens,
      outputTokens: (Number(apiUsageStats.outputTokens) || 0) + outputTokens,
      totalTokens: (Number(apiUsageStats.totalTokens) || 0) + totalTokens,
      cost: (Number(apiUsageStats.cost) || 0) + cost,
      startedAt: apiUsageStats.startedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      byModel: {
        ...(apiUsageStats.byModel || {}),
        [key]: {
          provider,
          model,
          requests: (Number(previous.requests) || 0) + 1,
          inputTokens: (Number(previous.inputTokens) || 0) + inputTokens,
          outputTokens: (Number(previous.outputTokens) || 0) + outputTokens,
          totalTokens: (Number(previous.totalTokens) || 0) + totalTokens,
          cost: (Number(previous.cost) || 0) + cost,
        },
      },
    },
  });
}

function extractVariants(raw) {
  // Most providers return plain JSON; JSON wrapped in a ```json block is also supported.
  const unwrapped = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  const candidates = [unwrapped];
  const start = unwrapped.indexOf("{");
  const end = unwrapped.lastIndexOf("}");
  if (start !== -1 && end > start) candidates.push(unwrapped.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate);
      if (!Array.isArray(value.variants)) continue;
      const variants = value.variants
        .filter((item) => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean)
        .map(stripServicePrefix);
      if (variants.length) return [...new Set(variants)];
    } catch {
      /* try the next JSON shape */
    }
  }
  return [];
}

function stripServicePrefix(text) {
  // Remove a common label or introduction if a model adds one despite the prompt.
  return text
    .replace(/^\s*(?:variant|version|option)\s*\d*\s*[:.)-]\s*/i, "")
    .replace(/^\s*\d+\s*[.)-]\s*/, "")
    .replace(/^\s*(?:here(?:'s| is)\s+(?:the\s+)?(?:rewritten\s+text|version)\s*[:.-]?|rewritten\s+text\s*[:.-]?)\s*/i, "")
    .trim();
}
