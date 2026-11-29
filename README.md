# AI Rewriter — Browser Extension

Rewrites selected text using any OpenAI-compatible API (cloud or local) **or Chrome's built-in Gemini Nano** (no API key, no network, fully private). Works inside `textarea`, `input`, and `contenteditable` fields — including open Shadow DOM components and iframes — while preserving browser undo where supported, and also works on read-only selections across any webpage with one-click copy.

## Features

- **Provider presets & local LLMs**:
  - Built-in presets for **OpenAI**, **OpenRouter**, **Groq**, **Ollama (local)**, **LM Studio (local)**, and **Custom endpoint**.
  - Local endpoints (`localhost`, `127.0.0.1`, `::1`, `*.local`) work without an API key.
  - **Test connection** button checks reachability and credentials (via `/models` with a minimal completions fallback) and populates model autocomplete suggestions.
  - Automatic fallback when a provider rejects `response_format: { type: "json_object" }` or returns plain text.
- **Chrome Built-in AI (Gemini Nano)** *(Chrome 127+ only)*:
  - Runs entirely inside the browser with **no API key, no server, no data leaving your device**.
  - Switch mode in **Settings → AI Mode → Chrome Built-in AI**.
  - Language limitation: output supported in **English, German, Spanish, French, Japanese only** — Russian, Ukrainian, and other languages are not yet supported by the on-device model.
  - Requires two Chrome flags to be enabled (see [Setup](#chrome-built-in-ai-setup) below) and ~1.5–3 GB of free disk space for the model download.
  - Use **Check model status** / **Download model** buttons in Settings to monitor or trigger the download; a progress bar shows download progress.
- **Multiple launch options**:
  - **Floating `Rewrite` button** beside editable text selections (configurable: *Always*, *Touch devices only*, or *Off*).
  - **Keyboard shortcut**: `Alt+Shift+R` (customizable in `chrome://extensions/shortcuts` or Firefox's Manage Extension Shortcuts).
  - **Right-click context menu**: **Rewrite with AI** with **Custom instruction…** and quick submenus for all saved templates (desktop browsers).
  - **Toolbar popup**: click **Rewrite selected text** to open the dialog for any active selection.
- **Quick instruction templates & creativity (`temperature`)**:
  - Comes with 4 starter templates (*Fix grammar*, *Shorter*, *Formal*, *Friendly*), each with sensible default `temperature`.
  - Rendered as one-click chips inside the dialog that immediately trigger generation.
  - Add, edit, reorder (`↑` / `↓`), remove, or restore starter templates in **Settings**, with optional per-template `temperature` overrides.
- **Word-level diff highlighting & dark mode**:
  - Highlights added and removed words between the original selection and each rewritten version (with a **Highlight changes** toggle).
  - The floating button and modal dialog render inside an isolated Shadow DOM (`ai-rewriter-host`) with automatic light/dark theme support via `prefers-color-scheme`.
  - Keyboard-friendly dialog: `Enter` generates variants, `Esc` closes the dialog.
- **Read-only & clipboard support**:
  - Editable fields offer both **Replace** (via `execCommand("insertText")` with `setRangeText` / `Range` fallback to preserve `Ctrl+Z` undo) and **Copy**.
  - Read-only page selections offer **Copy** directly from each variant card.
- **Usage & cost tracking**:
  - Tracks request count, input/output tokens, and estimated USD cost per provider and model locally in `chrome.storage.local`.

## Installation (Chrome / Edge)

1. Open `chrome://extensions` (or `edge://extensions`).
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this repository folder.
4. Open the extension **Settings** (via the toolbar popup or extension details) and configure your mode:
   - **Cloud / Local-server mode**: set Provider preset, API endpoint, API key, Model, temperature, variants count.
   - **Chrome Built-in AI mode**: see section below.
5. Click **Test connection** or **Save**.

## Chrome Built-in AI Setup

> ⚠️ Chrome Built-in AI output is currently limited to **English, German, Spanish, French, Japanese**. Russian, Ukrainian, and other languages are not supported by the on-device model yet.

1. Open Chrome 127 or newer.
2. Enable the following flags (paste in the address bar and set to **Enabled**):
   - `chrome://flags/#optimization-guide-on-device-model` → **Enabled BypassPerfRequirement**
   - `chrome://flags/#prompt-api-for-gemini-nano` → **Enabled**
3. Restart Chrome.
4. Open the extension **Settings**, select **Chrome Built-in AI** as the AI Mode.
5. Click **Check model status**. If it shows *Not available*, click **Download model** (Chrome begins the download in the background — requires ~1.5–3 GB disk space).
6. Wait for the status to show *Ready* (may take several minutes depending on your connection).
7. Choose output language and number of variants, then **Save**.

**Architecture note**: The on-device model runs in a Chrome [Offscreen Document](https://developer.chrome.com/docs/extensions/reference/api/offscreen) (`local-engine.html`) so the `LanguageModel` API — unavailable in service workers — has access to a stable document context. Status messages stream back to the content script dialog in real time.

## Usage

1. Select text in an input field or anywhere on a webpage.
2. Trigger **AI Rewriter** using any method:
   - Click the floating **Rewrite** button (editable fields).
   - Press `Alt+Shift+R`.
   - Right-click → **Rewrite with AI** → choose **Custom instruction…** or a template (automatically generates variants).
   - Click the extension icon → **Rewrite selected text**.
3. Pick a quick template chip or type a custom instruction and press `Enter` / **Generate versions**.
4. Toggle **Highlight changes** if you want to compare wording against the original selection.
5. Click **Replace** (or the variant card text) to insert it in place, or **Copy** to copy it to your clipboard.

> Note: The system prompt instructs the model to preserve the source text's language, facts, meaning, and formatting even if your instruction is written in another language.

## Firefox & Firefox for Android

- Use [manifest.firefox.json](manifest.firefox.json) as `manifest.json` when packaging or testing in Firefox (it configures `background.scripts`, `options_ui`, and `browser_specific_settings.gecko`).
- Chrome and Edge continue to use [manifest.json](manifest.json).
- Desktop context menus (`chrome.contextMenus`) and keyboard commands (`chrome.commands`) are feature-detected at runtime so the extension runs safely on Firefox for Android, where those APIs may be unavailable.
- Firefox for Android requires add-ons to be signed via Mozilla's distribution flow (AMO) for regular installation; some pages or protected fields may restrict selection access.

## Project Structure

| File | Responsibility |
| --- | --- |
| `manifest.json` / `manifest.firefox.json` | MV3 extension manifests for Chromium and Firefox (`all_frames: true`) |
| `defaults.js` | Shared default settings, provider presets, starter templates, Chrome AI language list, and helper utilities |
| `background.js` | API requests (cloud path), Chrome AI mode routing, offscreen document lifecycle, usage stats, commands, and context menus |
| `content.js` | Deep Shadow DOM/iframe selection tracking, isolated UI, template chips, word diff, copy, and replacement; handles live status updates from Chrome AI |
| `local-engine.html` / `local-engine.js` | Offscreen document that hosts the Chrome Built-in AI (`LanguageModel`) engine; communicates with background via port |
| `popup.html` / `popup.css` / `popup.js` | Extension toolbar popup (shows current mode: cloud model or Chrome Built-in AI) |
| `options.html` / `options.css` / `options.js` | Settings — mode selector, provider presets, connection testing, Chrome AI status/download, template manager, pricing, and usage statistics |

## Verification

Run syntax, manifest, and helper sanity checks with Node.js:

```bash
node --check defaults.js background.js content.js options.js popup.js local-engine.js
node -e 'JSON.parse(require("fs").readFileSync("manifest.json","utf8")); JSON.parse(require("fs").readFileSync("manifest.firefox.json","utf8"));'
```
