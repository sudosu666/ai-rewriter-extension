const MENU_ID = "ai-rewrite-selection";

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

async function rewrite(text, instruction) {
  const settings = await chrome.storage.local.get({
    apiUrl: "https://api.openai.com/v1/chat/completions",
    apiKey: "",
    model: "gpt-4.1-mini",
    variants: 3,
  });
  settings.apiUrl = settings.apiUrl.trim();
  settings.apiKey = settings.apiKey.trim();
  settings.model = settings.model.trim();
  if (!settings.apiKey) throw new Error("Add an API key in the extension settings.");

  const count = Math.min(Math.max(Number(settings.variants) || 3, 1), 5);
  const response = await fetch(settings.apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${settings.apiKey}` },
    body: JSON.stringify({
      model: settings.model,
      temperature: 0.8,
      messages: [
        {
          role: "system",
          content: "You are a text editor. Return ONLY valid JSON, with no Markdown, comments, or text before or after the JSON: {\"variants\":[\"rewritten version 1\",\"rewritten version 2\"]}. Each variants item must contain only the final rewritten text: no introductions, labels, numbering, quotation marks, explanations, or other boilerplate. ALWAYS write every rewritten version in the language of the source text. The instruction may be in a different language; it must never change the output language or translate the source text. Preserve the source text's facts, meaning, and formatting. Make each version meaningfully different.",
        },
        {
          role: "user",
          content: `Rewrite the text. Instruction: ${instruction || "Make it clearer and more natural"}. Provide ${count} versions.\n\nSource text:\n${text}`,
        },
      ],
      response_format: { type: "json_object" },
    }),
  });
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
  throw new Error("The API returned an unexpected response format. Please try again.");
}

function usageKey(provider, model) {
  return `${provider}\u0000${model}`;
}

function providerName(apiUrl) {
  try { return new URL(apiUrl).origin; } catch { return apiUrl; }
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
  const calculatedCost = (inputTokens * (Number(currentPricing.inputPerMillion) || 0) + outputTokens * (Number(currentPricing.outputPerMillion) || 0)) / 1_000_000;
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
