/**
 * Offscreen document engine for in-browser AI (Chrome Built-in AI / Gemini Nano).
 * Communicates with background.js over a persistent runtime port.
 */

const ENGINE_PORT_NAME = "ai-rewriter-local-engine";

const CHROME_SYSTEM_PROMPT =
  'You are a text editor. Return ONLY valid JSON in this exact shape: {"variants":["rewritten version 1","rewritten version 2"]}. Each item must contain only the final rewritten text without labels, numbering, explanations, or Markdown. Preserve facts, meaning, and formatting. Always write every version in the requested language (or the source text language when auto).';

const VARIANTS_JSON_SCHEMA = {
  type: "object",
  properties: {
    variants: {
      type: "array",
      items: { type: "string" },
    },
  },
  required: ["variants"],
  additionalProperties: false,
};

let port = null;

function connect() {
  port = chrome.runtime.connect({ name: ENGINE_PORT_NAME });
  port.onDisconnect.addListener(() => {
    port = null;
    setTimeout(connect, 150);
  });
  port.onMessage.addListener(handleMessage);
}

function sendStatus(id, text) {
  try {
    port?.postMessage({ type: "LOCAL_STATUS", id, text });
  } catch {
    // Ignore status delivery failures if port reconnecting.
  }
}

async function handleMessage(message) {
  if (message.type !== "LOCAL_REWRITE") return;
  try {
    if (message.mode !== "chrome") {
      throw new Error(`Unsupported local AI mode "${message.mode}".`);
    }
    const raw = await rewriteWithChromeAi(message);
    port?.postMessage({ id: message.id, ok: true, raw });
  } catch (error) {
    port?.postMessage({
      id: message.id,
      ok: false,
      error: error.message || "Chrome built-in AI failed.",
    });
  }
}

async function detectTextLanguage(text) {
  if (globalThis.LanguageDetector) {
    try {
      const detectorAvailability = await globalThis.LanguageDetector.availability();
      if (detectorAvailability === "available") {
        const detector = await globalThis.LanguageDetector.create();
        try {
          const results = await detector.detect(text.slice(0, 5000));
          if (results?.[0]?.confidence >= 0.5) {
            return results[0].detectedLanguage;
          }
        } finally {
          detector.destroy?.();
        }
      }
    } catch {
      // Fall back to script-based heuristics below.
    }
  }

  // Catch common non-Latin scripts even when LanguageDetector is unavailable.
  if (/[ІіЇїЄєҐґ]/u.test(text)) return "uk";
  if (/[А-Яа-яЁё]/u.test(text)) return "ru";
  if (/[\u4e00-\u9fff]/u.test(text) && !/[\u3040-\u30ff]/u.test(text)) return "zh";
  if (/[\u0600-\u06ff]/u.test(text)) return "ar";
  if (/[\uac00-\ud7af]/u.test(text)) return "ko";
  if (/[\u0370-\u03ff]/u.test(text)) return "el";
  if (/[\u0900-\u097f]/u.test(text)) return "hi";
  if (/[\u3040-\u30ff]/u.test(text)) return "ja";
  return undefined;
}

async function rewriteWithChromeAi({ id, text, instruction, variants, outputLanguage = "auto" }) {
  const api = globalThis.LanguageModel;
  if (!api) {
    throw new Error(
      "Chrome built-in AI (LanguageModel API) is unavailable in this browser. Use desktop Chrome with on-device AI enabled or switch to Cloud / Local Server API."
    );
  }

  sendStatus(id, "Detecting language…");
  const targetLanguage = outputLanguage === "auto" ? await detectTextLanguage(text) : outputLanguage;

  if (targetLanguage && !CHROME_SUPPORTED_LANGUAGES.includes(targetLanguage)) {
    const label = LANGUAGE_LABELS[targetLanguage] || targetLanguage;
    throw new Error(
      `Chrome built-in AI does not support ${label} (${targetLanguage}). It currently supports English, German, Spanish, French, and Japanese. Switch to Cloud / Local Server API for this text.`
    );
  }

  const resolvedLanguage = targetLanguage || "en";
  const languageOptions = getChromeModelOptions(resolvedLanguage);

  sendStatus(id, "Checking Chrome built-in model availability…");
  const availability = await api.availability(languageOptions);

  if (availability === "unavailable") {
    throw new Error(
      "Chrome built-in AI is unavailable on this device. Check Extension Settings for requirements or switch to Cloud / Local Server API."
    );
  }
  if (availability === "downloadable") {
    throw new Error(
      "The Chrome built-in model is not downloaded yet. Open Extension Settings, select Chrome Built-in AI, and click “Download Chrome model”."
    );
  }
  if (availability === "downloading") {
    throw new Error(
      "The Chrome built-in model is still downloading. Wait for download completion in Extension Settings and try again."
    );
  }

  sendStatus(id, "Starting Chrome built-in AI…");
  const session = await api.create({
    ...languageOptions,
    initialPrompts: [{ role: "system", content: CHROME_SYSTEM_PROMPT }],
  });

  try {
    sendStatus(id, "Generating versions with Chrome AI…");
    const languageName = LANGUAGE_LABELS[resolvedLanguage];
    const languagePrompt = targetLanguage
      ? `Write every version in ${languageName}.`
      : "Keep every version in the exact same language as the source text.";

    const userPrompt = `Rewrite the source text. ${languagePrompt} Instruction: ${instruction || DEFAULT_INSTRUCTION}. Provide ${variants} distinct versions.\n\nSource text:\n${text}`;

    try {
      return await session.prompt(userPrompt, { responseConstraint: VARIANTS_JSON_SCHEMA });
    } catch {
      return await session.prompt(userPrompt);
    }
  } finally {
    session.destroy?.();
  }
}

connect();
