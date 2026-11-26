const MENU_ID = "ai-rewrite-selection";
const ENGINE_PORT_NAME = "ai-rewriter-local-engine";
const pendingLocalRequests = new Map();
let localPort;
let engineCreation;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: MENU_ID,
    title: "Rewrite with AI",
    contexts: ["editable"],
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID || !tab?.id) return;
  chrome.tabs.sendMessage(tab.id, { type: "OPEN_REWRITE", text: info.selectionText || "" });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type !== "REWRITE") return;
  rewrite(message.text, message.instruction)
    .then((variants) => sendResponse({ ok: true, variants }))
    .catch((error) => sendResponse({ ok: false, error: error.message }));
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== ENGINE_PORT_NAME) return;
  localPort = port;
  port.onMessage.addListener((message) => {
    if (message.type === "LOCAL_STATUS") return;
    const pending = pendingLocalRequests.get(message.id);
    if (!pending) return;
    pendingLocalRequests.delete(message.id);
    message.ok ? pending.resolve(message.raw) : pending.reject(new Error(message.error));
  });
  port.onDisconnect.addListener(() => {
    if (localPort === port) localPort = undefined;
  });
});

async function rewrite(text, instruction) {
  const settings = await chrome.storage.local.get({
    mode: "cloud",
    apiUrl: "https://api.openai.com/v1/chat/completions",
    apiKey: "",
    model: "gpt-4.1-mini",
    variants: 3,
    localModel: "Qwen3.5-0.8B-q4f16_1-MLC",
  });
  settings.apiUrl = settings.apiUrl.trim();
  settings.apiKey = settings.apiKey.trim();
  settings.model = settings.model.trim();
  text = String(text || "").trim();
  if (!text) throw new Error("No selected text was received. Select text inside an editable field and try again.");
  const count = Math.min(Math.max(Number(settings.variants) || 3, 1), 5);
  if (settings.mode === "chrome" || settings.mode === "webllm") {
    const raw = await rewriteLocally(settings.mode, { text, instruction, variants: count, model: settings.localModel });
    const variants = extractVariants(raw);
    if (variants.length) return variants;
    throw new Error("The local model returned an unexpected response format. Please try again.");
  }
  if (!settings.apiKey) throw new Error("Add an API key in the extension settings.");
  const response = await fetch(settings.apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      model: settings.model,
      temperature: 0.8,
      max_tokens: 1500,
      messages: [{
        role: "user",
        content: `You are a text editor. Return ONLY valid JSON, with no Markdown, comments, or text before or after the JSON: {"variants":["rewritten version 1","rewritten version 2"]}. Each variants item must contain only the final rewritten text: no introductions, labels, numbering, quotation marks, explanations, or other boilerplate. ALWAYS write every rewritten version in the language of the source text. The instruction may be in a different language; it must never change the output language or translate the source text. Preserve the source text's facts, meaning, and formatting. Make each version meaningfully different.\n\nRewrite the following source text. Instruction: ${instruction || "Make it clearer and more natural"}. Provide ${count} versions.\n\nSource text:\n${text}`,
      }],
    }),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`API error (${response.status}): ${body.slice(0, 250)}`);
  }
  const data = await response.json();
  const raw = data.choices?.[0]?.message?.content;
  if (!raw) throw new Error("The API returned an empty response.");
  const variants = extractVariants(raw);
  if (variants.length) return variants;
  throw new Error("The API returned an unexpected response format. Please try again.");
}

async function rewriteLocally(mode, payload) {
  await ensureLocalEngine();
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingLocalRequests.delete(id);
      reject(new Error("The local model did not respond in time. It may still be downloading."));
    }, 10 * 60 * 1000);
    pendingLocalRequests.set(id, {
      resolve: (raw) => { clearTimeout(timer); resolve(raw); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    localPort.postMessage({ type: "LOCAL_REWRITE", id, mode, ...payload });
  });
}

async function ensureLocalEngine() {
  if (localPort) return;
  if (!chrome.offscreen) {
    throw new Error("Local AI modes are currently available in Chrome only. Use Cloud API in this browser.");
  }
  if (!engineCreation) {
    engineCreation = (async () => {
      const hasDocument = await hasLocalEngineDocument();
      if (!hasDocument) {
        await chrome.offscreen.createDocument({
          url: "local-engine.html",
          reasons: ["WORKERS"],
          justification: "Run private on-device text rewriting.",
        }).catch((error) => {
          if (!/already exists/i.test(error.message)) throw error;
        });
      }
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Could not start the local AI engine.")), 10_000);
        const check = () => {
          if (localPort) { clearTimeout(timer); resolve(); }
          else setTimeout(check, 50);
        };
        check();
      });
    })().finally(() => { engineCreation = undefined; });
  }
  await engineCreation;
}

async function hasLocalEngineDocument() {
  if (chrome.offscreen.hasDocument) return chrome.offscreen.hasDocument();
  if (!chrome.runtime.getContexts) return false;
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ["OFFSCREEN_DOCUMENT"],
    documentUrls: [chrome.runtime.getURL("local-engine.html")],
  });
  return contexts.length > 0;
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
    } catch { /* try the next JSON shape */ }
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
