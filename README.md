# AI Rewriter — browser extension

Rewrites selected text in `textarea`, `input`, and editable (`contenteditable`) fields using AI.

## Install

1. Open `chrome://extensions` (or `edge://extensions` in Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Open the extension settings and enter your API key, model, and API endpoint.
5. Select text in an input field → right-click → **Rewrite with AI**.

The default is the OpenAI Chat Completions API. To use another OpenAI-compatible service, enter the full `.../v1/chat/completions` URL. When saving, the browser requests access only to the selected API domain.
