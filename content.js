let savedRange = null;
let activeEditable = null;
let savedInputSelection = null;

document.addEventListener("selectionchange", () => {
  const eventTarget = document.activeElement;
  if (eventTarget instanceof HTMLInputElement || eventTarget instanceof HTMLTextAreaElement) {
    if (eventTarget.selectionStart !== eventTarget.selectionEnd) {
      activeEditable = eventTarget;
      savedInputSelection = { start: eventTarget.selectionStart, end: eventTarget.selectionEnd };
    }
    return;
  }
  const selection = window.getSelection();
  const target = selection?.anchorNode?.parentElement?.closest?.('[contenteditable="true"], textarea, input:not([type]) , input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"]');
  if (target && selection && !selection.isCollapsed) {
    activeEditable = target;
    savedRange = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
  }
});

document.addEventListener("contextmenu", (event) => {
  const target = event.target.closest?.('[contenteditable="true"], textarea, input:not([type]), input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"]');
  if (!target) return;
  activeEditable = target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    savedInputSelection = {
      start: target.selectionStart ?? 0,
      end: target.selectionEnd ?? target.selectionStart ?? 0,
    };
    return;
  }
  const selection = window.getSelection();
  if (selection?.rangeCount && !selection.isCollapsed) savedRange = selection.getRangeAt(0).cloneRange();
}, true);

chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "OPEN_REWRITE") openDialog(message.text);
});

function openDialog(selectedText) {
  if (!selectedText.trim()) return;
  document.querySelector(".ai-rewrite-overlay")?.remove();
  const overlay = document.createElement("div");
  overlay.className = "ai-rewrite-overlay";
  overlay.innerHTML = `
    <section class="ai-rewrite-dialog" role="dialog" aria-modal="true">
      <button class="ai-close" aria-label="Close">×</button>
      <h2>Rewrite text</h2>
      <label class="ai-template-label">Instruction template<select class="ai-template"><option value="">Use last instruction</option></select></label>
      <label>How should it change?<input class="ai-instruction" maxlength="500"></label>
      <button class="ai-submit">Generate versions</button>
      <p class="ai-status">Choose a version to replace the selected text.</p>
      <div class="ai-variants"></div>
    </section>`;
  document.body.append(overlay);
  const instructionInput = overlay.querySelector(".ai-instruction");
  const templateSelect = overlay.querySelector(".ai-template");
  chrome.storage.local.get({ lastInstruction: "Make it clearer and more natural", instructionTemplates: [] }).then((settings) => {
    instructionInput.value = settings.lastInstruction || "Make it clearer and more natural";
    for (const [index, template] of (settings.instructionTemplates || []).entries()) {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = template.name;
      templateSelect.append(option);
    }
  });
  templateSelect.addEventListener("change", async () => {
    if (templateSelect.value === "") return;
    const { instructionTemplates = [] } = await chrome.storage.local.get({ instructionTemplates: [] });
    const template = instructionTemplates[Number(templateSelect.value)];
    if (template) instructionInput.value = template.instruction;
  });
  instructionInput.addEventListener("input", () => {
    chrome.storage.local.set({ lastInstruction: instructionInput.value });
    templateSelect.value = "";
  });
  const close = () => overlay.remove();
  overlay.querySelector(".ai-close").onclick = close;
  overlay.addEventListener("click", (event) => { if (event.target === overlay) close(); });
  overlay.querySelector(".ai-submit").onclick = async () => {
    const button = overlay.querySelector(".ai-submit");
    const status = overlay.querySelector(".ai-status");
    button.disabled = true;
    status.textContent = "AI is generating versions…";
    const instruction = instructionInput.value.trim();
    await chrome.storage.local.set({ lastInstruction: instruction });
    const result = await chrome.runtime.sendMessage({ type: "REWRITE", text: selectedText, instruction });
    button.disabled = false;
    if (!result.ok) { status.textContent = result.error; return; }
    status.textContent = "Choose a version to insert:";
    const container = overlay.querySelector(".ai-variants");
    container.replaceChildren(...result.variants.map((variant) => {
      const item = document.createElement("button");
      item.className = "ai-variant";
      item.textContent = variant;
      item.onclick = () => { replaceSelection(variant); close(); };
      return item;
    }));
  };
}

function replaceSelection(text) {
  const target = activeEditable;
  if (!target || !target.isConnected) return;
  target.focus();
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = savedInputSelection?.start ?? target.selectionStart ?? 0;
    const end = savedInputSelection?.end ?? target.selectionEnd ?? start;
    target.setRangeText(text, start, end, "end");
    target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return;
  }
  if (!savedRange) return;
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(savedRange);
  savedRange.deleteContents();
  const node = document.createTextNode(text);
  savedRange.insertNode(node);
  savedRange.setStartAfter(node);
  savedRange.collapse(true);
  selection.removeAllRanges();
  selection.addRange(savedRange);
  target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}
