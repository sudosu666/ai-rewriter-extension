# AI Rewriter — browser extension

Rewrites selected text in `textarea`, `input`, and editable (`contenteditable`) fields using AI.

## Rewrite modes

- **Cloud API** — uses an OpenAI-compatible provider such as OpenAI or OpenRouter. The selected text is sent to that provider.
- **Chrome built-in AI** — uses Chrome's on-device model when Chrome and the device support it. No API key is required and text remains on the device.
- **Local WebLLM model** — downloads and runs the selected Qwen model locally using WebGPU. The initial download can be large; text remains on the device.

The two local modes currently require Chrome. Firefox can continue using Cloud API.

## Install

1. Run `npm install` and `npm run build`.
2. Open `chrome://extensions` (or `edge://extensions` in Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select the `build/chrome` folder.
4. Open the extension settings and enter your API key, model, and API endpoint.
5. Select text in an input field → right-click → **Rewrite with AI**.

The default is the OpenAI Chat Completions API. To use another OpenAI-compatible service, enter the full `.../v1/chat/completions` URL. When saving, the browser requests access only to the selected API domain.

For Firefox Cloud API testing, load the project root temporarily through `about:debugging`. Local modes are Chrome-only.

## Build

The local WebLLM engine is bundled into `build/chrome/dist/local-engine.js`. Rebuild it after changing `local-engine.js`:

```bash
npm install
npm run build
```
