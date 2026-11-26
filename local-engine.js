import { CreateMLCEngine } from "@mlc-ai/web-llm";

let webLlmEngine;
let webLlmModel;

const SYSTEM_PROMPT = `You are a text editor. Return ONLY valid JSON in this exact shape: {"variants":["..."]}. Each item must contain only a rewritten version, without labels, numbering, explanations, or Markdown. Always preserve the language of the source text, even if the instruction is written in another language. Preserve facts, meaning, and formatting.`;

let port;
function connect() {
  port = chrome.runtime.connect({ name: "ai-rewriter-local-engine" });
  port.onDisconnect.addListener(() => setTimeout(connect, 100));
  port.onMessage.addListener(handleMessage);
}

async function handleMessage(message) {
  if (message.type !== "LOCAL_REWRITE") return;
  try {
    const raw = message.mode === "chrome" ? await rewriteWithChromeAi(message) : await rewriteWithWebLlm(message);
    port.postMessage({ id: message.id, ok: true, raw });
  } catch (error) {
    port.postMessage({ id: message.id, ok: false, error: error.message || "Local AI failed." });
  }
}

connect();

async function rewriteWithChromeAi({ text, instruction, variants }) {
  if (!globalThis.LanguageModel) {
    throw new Error("Chrome built-in AI is unavailable in this browser.");
  }
  const availability = await LanguageModel.availability();
  if (availability === "unavailable") {
    throw new Error("Chrome built-in AI is unavailable on this device.");
  }
  const session = await LanguageModel.create({
    initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }],
  });
  try {
    return await session.prompt(`Rewrite the source text. Instruction: ${instruction || "Make it clearer and more natural"}. Create ${variants} versions.\n\nSource text:\n${text}`);
  } finally {
    session.destroy?.();
  }
}

async function rewriteWithWebLlm({ text, instruction, variants, model }) {
  if (!navigator.gpu) throw new Error("WebGPU is unavailable. Local WebLLM requires a WebGPU-capable browser and device.");
  if (!webLlmEngine || webLlmModel !== model) {
    port.postMessage({ type: "LOCAL_STATUS", text: "Downloading and loading the local model. This may take several minutes the first time…" });
    webLlmEngine = await CreateMLCEngine(model, {
      initProgressCallback: (progress) => port.postMessage({ type: "LOCAL_STATUS", text: progress.text }),
    });
    webLlmModel = model;
  }
  const completion = await webLlmEngine.chat.completions.create({
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `Rewrite the source text. Instruction: ${instruction || "Make it clearer and more natural"}. Create ${variants} versions.\n\nSource text:\n${text}` },
    ],
    temperature: 0.7,
    max_tokens: 1024,
  });
  return completion.choices?.[0]?.message?.content || "";
}
