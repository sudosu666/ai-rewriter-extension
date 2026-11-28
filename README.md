# AI Rewriter — browser extension

Rewrites selected text in `textarea`, `input`, and editable (`contenteditable`) fields using AI.

## Install

1. Open `chrome://extensions` (or `edge://extensions` in Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Open the extension settings and enter your API key, model, and API endpoint.
5. Select text in an input field → right-click → **Rewrite with AI**.

The default is the OpenAI Chat Completions API. To use another OpenAI-compatible service, enter the full `.../v1/chat/completions` URL. When saving, the browser requests access only to the selected API domain.

## Firefox for Android

Use `manifest.firefox.json` as the Firefox manifest. For local testing, make a copy of the extension files and name that manifest `manifest.json`, then load the extension in Firefox for Android using Firefox's supported add-on installation flow. Chrome continues to use the existing `manifest.json`.

Firefox for Android requires extensions to be signed and installed through Mozilla's add-on distribution flow for normal use. Publish the extension to AMO and add Android compatibility before distributing it to users. The context menu and selected-text behavior depend on the webpage exposing the selection to extensions; some Android pages or protected fields may not allow it.
