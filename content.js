/**
 * Content script:
 * - Tracks editable (including open Shadow DOM inputs) and read-only text selections.
 * - Renders the floating Rewrite button and rewrite modal inside an isolated Shadow DOM.
 * - Supports quick template chips, per-template temperature, word-level diff highlighting,
 *   clipboard copy, and Undo-preserving text replacement across frames.
 */

const EDITABLE_INPUT_TYPES = new Set(["", "text", "search", "email", "url", "tel"]);
const CONTENT_EDITABLE_SELECTOR = '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]';
const MAX_DIFF_CELLS = 160_000;

const SHADOW_STYLES = `
:host {
  all: initial !important;
  position: fixed !important;
  inset: 0 !important;
  z-index: 2147483647 !important;
  pointer-events: none !important;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif !important;
  --ai-bg: #ffffff;
  --ai-surface: #f8fafc;
  --ai-surface-hover: #eff6ff;
  --ai-text: #172033;
  --ai-muted: #526076;
  --ai-border: #cbd5e1;
  --ai-card-border: #dbe3ef;
  --ai-primary: #2563eb;
  --ai-primary-hover: #1d4ed8;
  --ai-chip-bg: #f1f5f9;
  --ai-chip-hover: #e2e8f0;
  --ai-chip-active-bg: #dbeafe;
  --ai-chip-active-text: #1d4ed8;
  --ai-chip-active-border: #93c5fd;
  --ai-secondary-bg: #e2e8f0;
  --ai-secondary-text: #1e293b;
  --ai-secondary-hover: #cbd5e1;
  --ai-diff-ins-bg: #dcfce7;
  --ai-diff-ins-text: #166534;
  --ai-diff-del-bg: #fee2e2;
  --ai-diff-del-text: #991b1b;
  --ai-backdrop: rgba(17, 24, 39, 0.5);
  --ai-shadow: 0 24px 80px rgba(0, 0, 0, 0.32);
}

@media (prefers-color-scheme: dark) {
  :host {
    --ai-bg: #0f172a;
    --ai-surface: #1e293b;
    --ai-surface-hover: #1e3a5f;
    --ai-text: #f1f5f9;
    --ai-muted: #94a3b8;
    --ai-border: #334155;
    --ai-card-border: #334155;
    --ai-primary: #3b82f6;
    --ai-primary-hover: #2563eb;
    --ai-chip-bg: #1e293b;
    --ai-chip-hover: #334155;
    --ai-chip-active-bg: #1e3a5f;
    --ai-chip-active-text: #93c5fd;
    --ai-chip-active-border: #3b82f6;
    --ai-secondary-bg: #334155;
    --ai-secondary-text: #f1f5f9;
    --ai-secondary-hover: #475569;
    --ai-diff-ins-bg: rgba(34, 197, 94, 0.22);
    --ai-diff-ins-text: #86efac;
    --ai-diff-del-bg: rgba(239, 68, 68, 0.22);
    --ai-diff-del-text: #fca5a5;
    --ai-backdrop: rgba(2, 6, 23, 0.7);
    --ai-shadow: 0 24px 80px rgba(0, 0, 0, 0.6);
  }
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

.ai-floating-btn {
  position: fixed;
  pointer-events: auto;
  border: 0;
  border-radius: 999px;
  padding: 10px 18px;
  background: var(--ai-primary);
  color: #ffffff;
  font: 600 14px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.3);
  cursor: pointer;
  touch-action: manipulation;
}

.ai-floating-btn:hover {
  background: var(--ai-primary-hover);
}

.ai-floating-btn[hidden] {
  display: none;
}

.ai-rewrite-overlay {
  position: fixed;
  inset: 0;
  pointer-events: auto;
  background: var(--ai-backdrop);
  display: grid;
  place-items: center;
  padding: 16px;
  color: var(--ai-text);
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
}

.ai-rewrite-dialog {
  position: relative;
  width: min(580px, 100%);
  max-height: 84vh;
  overflow: auto;
  background: var(--ai-bg);
  color: var(--ai-text);
  border: 1px solid var(--ai-border);
  border-radius: 14px;
  padding: 24px;
  box-shadow: var(--ai-shadow);
}

.ai-rewrite-dialog h2 {
  font-size: 20px;
  line-height: 1.3;
  margin: 0 0 14px;
  padding-right: 32px;
  font-weight: 700;
}

.ai-chips-wrap {
  margin-bottom: 14px;
}

.ai-chips-label {
  display: block;
  font-size: 12px;
  font-weight: 600;
  color: var(--ai-muted);
  margin-bottom: 8px;
}

.ai-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}

.ai-chip {
  border: 1px solid var(--ai-border);
  border-radius: 999px;
  padding: 6px 12px;
  background: var(--ai-chip-bg);
  color: var(--ai-text);
  font: 500 13px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  cursor: pointer;
  transition: background-color 0.12s ease, border-color 0.12s ease;
}

.ai-chip:hover:not(:disabled) {
  background: var(--ai-chip-hover);
  border-color: var(--ai-primary);
}

.ai-chip.active {
  background: var(--ai-chip-active-bg);
  color: var(--ai-chip-active-text);
  border-color: var(--ai-chip-active-border);
}

.ai-chip:disabled {
  opacity: 0.6;
  cursor: default;
}

.ai-field-label {
  display: grid;
  gap: 6px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ai-text);
}

.ai-instruction {
  width: 100%;
  font: inherit;
  font-size: 15px;
  border: 1px solid var(--ai-border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--ai-surface);
  color: var(--ai-text);
}

.ai-instruction:focus {
  outline: 2px solid var(--ai-primary);
  outline-offset: 1px;
}

.ai-actions-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-top: 12px;
}

.ai-submit {
  background: var(--ai-primary);
  color: #ffffff;
  border: 0;
  border-radius: 8px;
  padding: 10px 16px;
  font: 600 14px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif;
  cursor: pointer;
}

.ai-submit:hover:not(:disabled) {
  background: var(--ai-primary-hover);
}

.ai-submit:disabled {
  opacity: 0.6;
  cursor: default;
}

.ai-diff-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ai-muted);
  cursor: pointer;
  user-select: none;
}

.ai-diff-toggle input {
  accent-color: var(--ai-primary);
  margin: 0;
}

.ai-status {
  margin: 14px 0 10px;
  font-size: 13px;
  color: var(--ai-muted);
  line-height: 1.4;
}

.ai-close {
  position: absolute;
  right: 12px;
  top: 10px;
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font-size: 24px;
  line-height: 1;
  cursor: pointer;
  color: var(--ai-muted);
}

.ai-close:hover {
  background: var(--ai-secondary-bg);
  color: var(--ai-text);
}

.ai-variants {
  display: grid;
  gap: 10px;
}

.ai-variant-card {
  display: grid;
  gap: 8px;
  background: var(--ai-surface);
  border: 1px solid var(--ai-card-border);
  border-radius: 10px;
  padding: 12px;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.ai-variant-card:hover {
  border-color: var(--ai-primary);
  background: var(--ai-surface-hover);
}

.ai-variant-text {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
  color: var(--ai-text);
  cursor: pointer;
}

.ai-diff-ins {
  background: var(--ai-diff-ins-bg);
  color: var(--ai-diff-ins-text);
  text-decoration: none;
  border-radius: 3px;
  padding: 0 2px;
}

.ai-diff-del {
  background: var(--ai-diff-del-bg);
  color: var(--ai-diff-del-text);
  text-decoration: line-through;
  border-radius: 3px;
  padding: 0 2px;
}

.ai-variant-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.ai-variant-btn {
  border: 0;
  border-radius: 6px;
  padding: 6px 12px;
  font: 600 12px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif;
  cursor: pointer;
  background: var(--ai-secondary-bg);
  color: var(--ai-secondary-text);
}

.ai-variant-btn:hover {
  background: var(--ai-secondary-hover);
}

.ai-variant-btn.primary {
  background: var(--ai-primary);
  color: #ffffff;
}

.ai-variant-btn.primary:hover {
  background: var(--ai-primary-hover);
}
`;

let uiHost = null;
let shadowRoot = null;
let floatingButton = null;
let dialogOverlay = null;

let activeEditable = null;
let savedInputSelection = null;
let savedRange = null;
let floatingButtonMode = DEFAULT_SETTINGS.floatingButtonMode;

chrome.storage.local
  .get({ floatingButtonMode: DEFAULT_SETTINGS.floatingButtonMode })
  .then((settings) => {
    floatingButtonMode = settings.floatingButtonMode || DEFAULT_SETTINGS.floatingButtonMode;
    if (!shouldShowFloatingButton()) hideFloatingButton();
  })
  .catch(() => {});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.floatingButtonMode) {
    floatingButtonMode = changes.floatingButtonMode.newValue || DEFAULT_SETTINGS.floatingButtonMode;
    if (!shouldShowFloatingButton()) hideFloatingButton();
  }
});

function shouldShowFloatingButton() {
  if (floatingButtonMode === "off") return false;
  if (floatingButtonMode === "touch") {
    return Boolean(window.matchMedia?.("(pointer: coarse)")?.matches);
  }
  return true;
}

function getDeepActiveElement() {
  let active = document.activeElement;
  while (active && active !== uiHost && active.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
}

function getActiveSelection(deepActive) {
  const root = deepActive?.getRootNode?.();
  if (root instanceof ShadowRoot && typeof root.getSelection === "function") {
    const shadowSelection = root.getSelection();
    if (shadowSelection && !shadowSelection.isCollapsed && shadowSelection.rangeCount) {
      return shadowSelection;
    }
  }
  return window.getSelection();
}

function ensureShadowRoot() {
  if (!uiHost) {
    uiHost = document.createElement("ai-rewriter-host");
    shadowRoot = uiHost.attachShadow({ mode: "open" });
    if ("adoptedStyleSheets" in shadowRoot && typeof CSSStyleSheet === "function") {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(SHADOW_STYLES);
      shadowRoot.adoptedStyleSheets = [sheet];
    } else {
      const style = document.createElement("style");
      style.textContent = SHADOW_STYLES;
      shadowRoot.append(style);
    }
  }
  if (!uiHost.isConnected) {
    (document.documentElement || document.body).append(uiHost);
  }
  return shadowRoot;
}

function isEditableInput(element) {
  if (element instanceof HTMLTextAreaElement) {
    return !element.readOnly && !element.disabled;
  }
  if (element instanceof HTMLInputElement) {
    const type = (element.getAttribute("type") || "text").toLowerCase();
    return EDITABLE_INPUT_TYPES.has(type) && !element.readOnly && !element.disabled;
  }
  return false;
}

function findContentEditable(node) {
  const element = node instanceof Element ? node : node?.parentElement;
  if (!element) return null;
  const target = element.closest(CONTENT_EDITABLE_SELECTOR);
  if (!target || !target.isContentEditable) return null;
  return target;
}

function clearEditableState() {
  activeEditable = null;
  savedInputSelection = null;
  savedRange = null;
}

function showFloatingButton(text, range) {
  if (!shouldShowFloatingButton() || !text?.trim()) {
    hideFloatingButton();
    return;
  }
  const root = ensureShadowRoot();
  if (!floatingButton) {
    floatingButton = document.createElement("button");
    floatingButton.type = "button";
    floatingButton.className = "ai-floating-btn";
    floatingButton.textContent = "Rewrite";
    floatingButton.setAttribute("aria-label", "Rewrite selected text with AI");
    floatingButton.addEventListener("pointerdown", (event) => event.preventDefault());
    floatingButton.addEventListener("click", () => {
      const snapshot = getSelectionSnapshot();
      hideFloatingButton();
      if (snapshot) openDialog(snapshot);
    });
    root.append(floatingButton);
  }
  const rect = range?.getBoundingClientRect() || activeEditable?.getBoundingClientRect();
  floatingButton.style.left = rect ? `${Math.max(8, Math.min(window.innerWidth - 140, rect.left))}px` : "50%";
  floatingButton.style.top = rect ? `${Math.max(8, Math.min(window.innerHeight - 52, rect.bottom + 8))}px` : "50%";
  floatingButton.style.transform = rect ? "none" : "translate(-50%, -50%)";
  floatingButton.hidden = false;
}

function hideFloatingButton() {
  if (floatingButton) floatingButton.hidden = true;
}

document.addEventListener("selectionchange", () => {
  if (dialogOverlay?.isConnected) return;

  const active = getDeepActiveElement();
  if (active === uiHost) return;

  if (isEditableInput(active)) {
    const start = active.selectionStart ?? 0;
    const end = active.selectionEnd ?? start;
    if (start !== end) {
      activeEditable = active;
      savedInputSelection = { start, end };
      savedRange = null;
      showFloatingButton(active.value.slice(start, end), null);
    } else {
      clearEditableState();
      hideFloatingButton();
    }
    return;
  }

  const selection = getActiveSelection(active);
  if (selection && !selection.isCollapsed && selection.rangeCount) {
    const editableRoot = findContentEditable(selection.anchorNode);
    if (editableRoot) {
      activeEditable = editableRoot;
      savedRange = selection.getRangeAt(0).cloneRange();
      savedInputSelection = null;
      showFloatingButton(selection.toString(), savedRange);
      return;
    }
  }

  clearEditableState();
  hideFloatingButton();
});

document.addEventListener("contextmenu", (event) => {
  const path = event.composedPath?.() || [];
  const rawTarget = path.find((node) => node instanceof Element) || event.target;
  if (!(rawTarget instanceof Element) || rawTarget === uiHost) return;

  if (isEditableInput(rawTarget)) {
    activeEditable = rawTarget;
    savedInputSelection = {
      start: rawTarget.selectionStart ?? 0,
      end: rawTarget.selectionEnd ?? rawTarget.selectionStart ?? 0,
    };
    savedRange = null;
    return;
  }

  const editableRoot = findContentEditable(rawTarget);
  if (editableRoot) {
    const selection = getActiveSelection(rawTarget);
    if (selection?.rangeCount && !selection.isCollapsed) {
      activeEditable = editableRoot;
      savedRange = selection.getRangeAt(0).cloneRange();
      savedInputSelection = null;
    }
  }
}, true);

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "REWRITE_STATUS") {
    // Live status update from the Chrome Built-in AI engine while generating.
    const { requestId, status: statusText } = message;
    if (!requestId || !dialogOverlay) return;
    const statusEl = dialogOverlay.querySelector(".ai-status");
    if (statusEl) statusEl.textContent = statusText;
    return;
  }

  if (message.type !== "OPEN_REWRITE_SELECTION") return;
  let snapshot = getSelectionSnapshot();
  if (!snapshot && typeof message.fallbackText === "string" && message.fallbackText.trim()) {
    snapshot = {
      text: message.fallbackText.trim(),
      editable: false,
      target: null,
      input: null,
      range: null,
    };
  }

  if (snapshot) {
    hideFloatingButton();
    openDialog(snapshot, {
      initialInstruction: message.instruction,
      temperature: message.temperature,
      autoRun: Boolean(message.autoRun),
    });
    sendResponse({ ok: true });
    return;
  }

  // With all_frames: true, let subframes claim active selections before top reports empty.
  if (window !== window.top) return;
  setTimeout(() => {
    sendResponse({ ok: false, error: "Select text on the page first." });
  }, 50);
  return true;
});

function getSelectionSnapshot() {
  const active = getDeepActiveElement();
  if (isEditableInput(active)) {
    const start = active.selectionStart ?? 0;
    const end = active.selectionEnd ?? start;
    const text = active.value.slice(start, end).trim();
    if (text) {
      return { text, editable: true, target: active, input: { start, end }, range: null };
    }
  }

  const selection = getActiveSelection(active);
  if (selection && !selection.isCollapsed && selection.rangeCount) {
    const text = selection.toString().trim();
    if (text) {
      const editableRoot = findContentEditable(selection.anchorNode);
      if (editableRoot) {
        return {
          text,
          editable: true,
          target: editableRoot,
          input: null,
          range: selection.getRangeAt(0).cloneRange(),
        };
      }
      return { text, editable: false, target: null, input: null, range: null };
    }
  }

  if (activeEditable && isEditableInput(activeEditable) && activeEditable.isConnected && savedInputSelection) {
    const { start, end } = savedInputSelection;
    const text = activeEditable.value.slice(start, end).trim();
    if (text) {
      return { text, editable: true, target: activeEditable, input: { start, end }, range: null };
    }
  }

  return null;
}

async function copyToClipboard(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand copy below.
  }
  const helper = document.createElement("textarea");
  helper.value = text;
  helper.setAttribute("readonly", "");
  helper.style.cssText = "position:fixed;top:-9999px;left:-9999px;opacity:0;";
  document.body.append(helper);
  helper.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  helper.remove();
  return copied;
}

function computeWordDiff(original, rewritten) {
  const a = original.match(/\S+|\s+/g) || [];
  const b = rewritten.match(/\S+|\s+/g) || [];
  if (a.length * b.length > MAX_DIFF_CELLS) return null;

  const rows = a.length + 1;
  const cols = b.length + 1;
  const dp = new Uint16Array(rows * cols);

  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      const idx = i * cols + j;
      if (a[i] === b[j]) {
        dp[idx] = dp[(i + 1) * cols + (j + 1)] + 1;
      } else {
        const down = dp[(i + 1) * cols + j];
        const right = dp[i * cols + (j + 1)];
        dp[idx] = down >= right ? down : right;
      }
    }
  }

  const segments = [];
  let i = 0;
  let j = 0;
  const push = (type, value) => {
    const prev = segments[segments.length - 1];
    if (prev && prev.type === type) prev.value += value;
    else segments.push({ type, value });
  };

  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push("equal", a[i]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      push("delete", a[i]);
      i += 1;
    } else {
      push("insert", b[j]);
      j += 1;
    }
  }
  while (i < a.length) push("delete", a[i++]);
  while (j < b.length) push("insert", b[j++]);
  return segments;
}

function renderVariantText(element, sourceText, variantText, showDiff) {
  if (!showDiff) {
    element.textContent = variantText;
    return;
  }
  const diff = computeWordDiff(sourceText, variantText);
  if (!diff) {
    element.textContent = variantText;
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const part of diff) {
    if (part.type === "equal") {
      fragment.append(document.createTextNode(part.value));
    } else if (part.type === "insert") {
      const ins = document.createElement("ins");
      ins.className = "ai-diff-ins";
      ins.textContent = part.value;
      fragment.append(ins);
    } else {
      const del = document.createElement("del");
      del.className = "ai-diff-del";
      del.textContent = part.value;
      fragment.append(del);
    }
  }
  element.replaceChildren(fragment);
}

function openDialog(selectionSnapshot, options = {}) {
  if (!selectionSnapshot?.text?.trim()) return;
  const root = ensureShadowRoot();
  dialogOverlay?.remove();

  const overlay = document.createElement("div");
  overlay.className = "ai-rewrite-overlay";
  overlay.innerHTML = `
    <section class="ai-rewrite-dialog" role="dialog" aria-modal="true" aria-labelledby="ai-dialog-title">
      <button type="button" class="ai-close" aria-label="Close">×</button>
      <h2 id="ai-dialog-title">Rewrite text</h2>
      <div class="ai-chips-wrap" hidden>
        <span class="ai-chips-label">Quick templates</span>
        <div class="ai-chips"></div>
      </div>
      <label class="ai-field-label">How should it change?
        <input class="ai-instruction" maxlength="500">
      </label>
      <div class="ai-actions-row">
        <button type="button" class="ai-submit">Generate versions</button>
        <label class="ai-diff-toggle">
          <input type="checkbox" class="ai-diff-checkbox" checked>
          Highlight changes
        </label>
      </div>
      <p class="ai-status"></p>
      <div class="ai-variants"></div>
    </section>`;

  root.append(overlay);
  dialogOverlay = overlay;

  const chipsWrap = overlay.querySelector(".ai-chips-wrap");
  const chipsContainer = overlay.querySelector(".ai-chips");
  const instructionInput = overlay.querySelector(".ai-instruction");
  const submitButton = overlay.querySelector(".ai-submit");
  const diffCheckbox = overlay.querySelector(".ai-diff-checkbox");
  const status = overlay.querySelector(".ai-status");
  const variantsContainer = overlay.querySelector(".ai-variants");

  status.textContent = selectionSnapshot.editable
    ? "Choose a template or enter an instruction to rewrite the selected text."
    : "Read-only selection: generated versions can be copied to clipboard.";

  let isClosed = false;
  let isGenerating = false;
  let activeTemperature = options.temperature;
  let lastVariants = [];

  const close = () => {
    if (isClosed) return;
    isClosed = true;
    window.removeEventListener("keydown", onKeyDown, true);
    overlay.remove();
    if (dialogOverlay === overlay) dialogOverlay = null;
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  };
  window.addEventListener("keydown", onKeyDown, true);

  function setBusy(busy) {
    isGenerating = busy;
    submitButton.disabled = busy;
    for (const chip of chipsContainer.querySelectorAll(".ai-chip")) {
      chip.disabled = busy;
    }
  }

  function highlightMatchingChip(instructionText) {
    const normalized = instructionText.trim();
    for (const chip of chipsContainer.querySelectorAll(".ai-chip")) {
      const matches = chip.dataset.instruction === normalized;
      chip.classList.toggle("active", matches);
      chip.setAttribute("aria-pressed", matches ? "true" : "false");
    }
  }

  function refreshVariantCards() {
    if (!lastVariants.length) return;
    renderVariants(
      variantsContainer,
      lastVariants,
      selectionSnapshot,
      status,
      close,
      diffCheckbox.checked
    );
  }

  async function runGeneration(temperatureOverride = activeTemperature) {
    if (isGenerating || isClosed) return;
    setBusy(true);
    status.textContent = "AI is generating versions…";
    // requestId ties live status updates from the offscreen engine back to this dialog.
    const requestId = crypto.randomUUID();
    overlay.dataset.requestId = requestId;
    try {
      const instruction = instructionInput.value.trim();
      await chrome.storage.local.set({ lastInstruction: instruction || DEFAULT_INSTRUCTION });
      const result = await chrome.runtime.sendMessage({
        type: "REWRITE",
        text: selectionSnapshot.text,
        instruction,
        temperature: temperatureOverride,
        requestId,
      });
      if (isClosed) return;
      if (!result?.ok) {
        status.textContent = result?.error || "The extension did not return a response. Reload it and try again.";
        return;
      }
      lastVariants = result.variants;
      status.textContent = selectionSnapshot.editable
        ? "Choose a version to replace the selected text, or copy it:"
        : "Read-only selection — choose a version to copy:";
      refreshVariantCards();
    } catch (error) {
      if (isClosed) return;
      status.textContent =
        error.message || "Could not contact the extension background script. Reload the add-on and try again.";
    } finally {
      if (!isClosed) setBusy(false);
    }
  }

  chrome.storage.local
    .get({ lastInstruction: DEFAULT_INSTRUCTION, instructionTemplates: undefined, showDiff: true })
    .then((settings) => {
      if (isClosed) return;
      diffCheckbox.checked = settings.showDiff !== false;
      const templates =
        settings.instructionTemplates === undefined
          ? DEFAULT_TEMPLATES
          : Array.isArray(settings.instructionTemplates)
            ? settings.instructionTemplates
            : [];

      const initialInstruction =
        typeof options.initialInstruction === "string" && options.initialInstruction.trim()
          ? options.initialInstruction.trim()
          : settings.lastInstruction || DEFAULT_INSTRUCTION;

      instructionInput.value = initialInstruction;

      if (templates.length) {
        chipsWrap.hidden = false;
        const chipNodes = templates.map((template) => {
          const chip = document.createElement("button");
          chip.type = "button";
          chip.className = "ai-chip";
          chip.textContent = template.name;
          chip.title = template.instruction;
          chip.dataset.instruction = template.instruction.trim();
          chip.setAttribute("aria-pressed", "false");
          chip.addEventListener("click", () => {
            instructionInput.value = template.instruction;
            activeTemperature = template.temperature;
            highlightMatchingChip(template.instruction);
            chrome.storage.local.set({ lastInstruction: template.instruction });
            runGeneration(template.temperature);
          });
          return chip;
        });
        chipsContainer.replaceChildren(...chipNodes);
        highlightMatchingChip(initialInstruction);
      }

      if (options.autoRun) {
        runGeneration(activeTemperature);
      } else {
        instructionInput.focus();
        instructionInput.select();
      }
    });

  diffCheckbox.addEventListener("change", () => {
    chrome.storage.local.set({ showDiff: diffCheckbox.checked });
    refreshVariantCards();
  });

  instructionInput.addEventListener("input", () => {
    activeTemperature = undefined;
    highlightMatchingChip(instructionInput.value);
    chrome.storage.local.set({ lastInstruction: instructionInput.value });
  });

  instructionInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !isGenerating) {
      event.preventDefault();
      runGeneration(activeTemperature);
    }
  });

  overlay.querySelector(".ai-close").addEventListener("click", close);
  overlay.addEventListener("click", (event) => {
    if (event.target === overlay) close();
  });
  submitButton.addEventListener("click", () => runGeneration(activeTemperature));
}

function renderVariants(container, variants, selectionSnapshot, statusEl, close, showDiff) {
  const canReplace = Boolean(selectionSnapshot.editable && selectionSnapshot.target?.isConnected);
  const cards = variants.map((variant) => {
    const card = document.createElement("div");
    card.className = "ai-variant-card";

    const textEl = document.createElement("p");
    textEl.className = "ai-variant-text";
    renderVariantText(textEl, selectionSnapshot.text, variant, showDiff);

    const actions = document.createElement("div");
    actions.className = "ai-variant-actions";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = canReplace ? "ai-variant-btn" : "ai-variant-btn primary";
    copyBtn.textContent = "Copy";

    const handleCopy = async () => {
      const copied = await copyToClipboard(variant);
      if (copied) {
        copyBtn.textContent = "Copied!";
        statusEl.textContent = "Copied to clipboard.";
        setTimeout(() => {
          if (copyBtn.isConnected) copyBtn.textContent = "Copy";
        }, 1600);
      } else {
        statusEl.textContent = "Could not copy automatically. Select and copy the text manually.";
      }
    };
    copyBtn.addEventListener("click", handleCopy);

    if (canReplace) {
      const replaceBtn = document.createElement("button");
      replaceBtn.type = "button";
      replaceBtn.className = "ai-variant-btn primary";
      replaceBtn.textContent = "Replace";

      const handleReplace = () => {
        if (replaceSelection(variant, selectionSnapshot)) {
          close();
        } else {
          statusEl.textContent = "Original field is no longer available — use Copy instead.";
        }
      };
      replaceBtn.addEventListener("click", handleReplace);
      textEl.addEventListener("click", handleReplace);
      actions.append(copyBtn, replaceBtn);
    } else {
      textEl.addEventListener("click", handleCopy);
      actions.append(copyBtn);
    }

    card.append(textEl, actions);
    return card;
  });

  container.replaceChildren(...cards);
}

function replaceSelection(text, snapshot) {
  const target = snapshot.target;
  if (!target || !target.isConnected) return false;
  target.focus({ preventScroll: true });

  if (isEditableInput(target)) {
    if (typeof target.selectionStart !== "number") return false;
    const start = snapshot.input?.start ?? target.selectionStart ?? 0;
    const end = snapshot.input?.end ?? target.selectionEnd ?? start;
    const before = target.value;
    const expected = before.slice(0, start) + text + before.slice(end);
    try {
      target.setSelectionRange(start, end);
    } catch {
      return false;
    }

    let inserted = false;
    try {
      inserted = document.execCommand("insertText", false, text);
    } catch {
      inserted = false;
    }

    if (!inserted || target.value !== expected) {
      target.setRangeText(text, start, end, "end");
      target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
      target.dispatchEvent(new Event("change", { bubbles: true }));
    }
    return true;
  }

  if (!snapshot.range) return false;
  const selection = getActiveSelection(target);
  if (!selection) return false;

  selection.removeAllRanges();
  selection.addRange(snapshot.range);

  let inserted = false;
  try {
    inserted = document.execCommand("insertText", false, text);
  } catch {
    inserted = false;
  }

  if (!inserted) {
    snapshot.range.deleteContents();
    const fragment = document.createDocumentFragment();
    const lines = text.split("\n");
    let lastNode = null;
    lines.forEach((line, index) => {
      if (index > 0) {
        lastNode = document.createElement("br");
        fragment.append(lastNode);
      }
      if (line.length > 0) {
        lastNode = document.createTextNode(line);
        fragment.append(lastNode);
      }
    });
    if (!fragment.childNodes.length) {
      lastNode = document.createTextNode("");
      fragment.append(lastNode);
    }
    const anchor = lastNode || fragment.lastChild;
    snapshot.range.insertNode(fragment);
    if (anchor) {
      snapshot.range.setStartAfter(anchor);
      snapshot.range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(snapshot.range);
    }
    target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }

  return true;
}
