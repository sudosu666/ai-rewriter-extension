/**
 * Shared defaults, provider presets, and helper functions used across background,
 * options, popup, content, and local-engine scripts.
 */

const DEFAULT_INSTRUCTION = "Make it clearer and more natural";

const DEFAULT_SETTINGS = {
  mode: "cloud",
  apiUrl: "https://api.openai.com/v1/chat/completions",
  apiKey: "",
  model: "gpt-4.1-mini",
  variants: 3,
  temperature: 0.7,
  chromeOutputLanguage: "auto",
  floatingButtonMode: "always",
};

const CHROME_SUPPORTED_LANGUAGES = ["en", "de", "es", "fr", "ja"];

const LANGUAGE_LABELS = {
  en: "English",
  de: "German",
  es: "Spanish",
  fr: "French",
  ja: "Japanese",
  ru: "Russian",
  uk: "Ukrainian",
  zh: "Chinese",
  ar: "Arabic",
  ko: "Korean",
  el: "Greek",
  hi: "Hindi",
};

const PROVIDER_PRESETS = [
  {
    id: "openai",
    name: "OpenAI",
    apiUrl: "https://api.openai.com/v1/chat/completions",
    model: "gpt-4.1-mini",
    requiresKey: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    apiUrl: "https://openrouter.ai/api/v1/chat/completions",
    model: "openai/gpt-4.1-mini",
    requiresKey: true,
  },
  {
    id: "groq",
    name: "Groq",
    apiUrl: "https://api.groq.com/openai/v1/chat/completions",
    model: "llama-3.3-70b-versatile",
    requiresKey: true,
  },
  {
    id: "ollama",
    name: "Ollama (local)",
    apiUrl: "http://localhost:11434/v1/chat/completions",
    model: "llama3.2",
    requiresKey: false,
  },
  {
    id: "lmstudio",
    name: "LM Studio (local)",
    apiUrl: "http://localhost:1234/v1/chat/completions",
    model: "local-model",
    requiresKey: false,
  },
  {
    id: "custom",
    name: "Custom endpoint",
    apiUrl: "",
    model: "",
    requiresKey: false,
  },
];

const DEFAULT_TEMPLATES = [
  {
    name: "Fix grammar",
    instruction: "Fix grammar, spelling, and punctuation errors without changing the tone or meaning.",
    temperature: 0.2,
  },
  {
    name: "Shorter",
    instruction: "Make the text more concise while keeping all key information.",
    temperature: 0.4,
  },
  {
    name: "Formal",
    instruction: "Rewrite in a clear, polite, professional tone.",
    temperature: 0.5,
  },
  {
    name: "Friendly",
    instruction: "Rewrite in a warm, natural, friendly tone.",
    temperature: 0.8,
  },
];

function providerName(apiUrl) {
  try {
    return new URL(apiUrl).origin;
  } catch {
    return apiUrl;
  }
}

function usageKey(provider, model) {
  return `${provider}\u0000${model}`;
}

function isLocalEndpoint(apiUrl) {
  try {
    const { hostname } = new URL(apiUrl);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname.endsWith(".local")
    );
  } catch {
    return false;
  }
}

function clampTemperature(value, fallback = DEFAULT_SETTINGS.temperature) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(2, Math.max(0, Math.round(numeric * 10) / 10));
}

function getChromeModelOptions(outputLanguage = "en") {
  const targetLang = CHROME_SUPPORTED_LANGUAGES.includes(outputLanguage) ? outputLanguage : "en";
  const inputLanguages = targetLang === "en" ? ["en"] : ["en", targetLang];
  return {
    expectedInputs: [{ type: "text", languages: inputLanguages }],
    expectedOutputs: [{ type: "text", languages: [targetLang] }],
  };
}
