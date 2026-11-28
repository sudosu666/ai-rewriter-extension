let savedRange = null;
let activeEditable = null;
let savedInputSelection = null;
let mobileRewriteButton = null;

document.addEventListener("selectionchange", () => {
  const eventTarget = document.activeElement;
  if (eventTarget instanceof HTMLInputElement || eventTarget instanceof HTMLTextAreaElement) {
    if (eventTarget.selectionStart !== eventTarget.selectionEnd) {
      activeEditable = eventTarget;
      savedInputSelection = { start: eventTarget.selectionStart, end: eventTarget.selectionEnd };
      showMobileRewriteButton(eventTarget.value.slice(savedInputSelection.start, savedInputSelection.end), null);
    } else {
      hideMobileRewriteButton();
    }
    return;
  }
  const selection = window.getSelection();
  const target = selection?.anchorNode?.parentElement?.closest?.('[contenteditable="true"], textarea, input:not([type]) , input[type="text"], input[type="search"], input[type="email"], input[type="url"], input[type="tel"]');
  if (target && selection && !selection.isCollapsed) {
    activeEditable = target;
    savedRange = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
    showMobileRewriteButton(selection.toString(), savedRange);
  } else {
    hideMobileRewriteButton();
  }
});

function showMobileRewriteButton(text, range) {
  if (!text?.trim()) return hideMobileRewriteButton();
  if (!mobileRewriteButton) {
    mobileRewriteButton = document.createElement("button");
    mobileRewriteButton.type = "button";
    mobileRewriteButton.textContent = "Rewrite";
    mobileRewriteButton.setAttribute("aria-label", "Rewrite selected text with AI");
    Object.assign(mobileRewriteButton.style, {
      position: "fixed", zIndex: "2147483647", border: "0", borderRadius: "999px",
      padding: "11px 18px", background: "#2563eb", color: "white", font: "600 15px system-ui,sans-serif",
      boxShadow: "0 3px 14px #0005", touchAction: "manipulation",
    });
    mobileRewriteButton.addEventListener("pointerdown", (event) => event.preventDefault());
    mobileRewriteButton.addEventListener("click", () => {
      const selected = getCurrentSelection();
      if (selected) openDialog(selected);
      hideMobileRewriteButton();
    });
    document.documentElement.append(mobileRewriteButton);
  }
  const rect = range?.getBoundingClientRect() || activeEditable?.getBoundingClientRect();
  mobileRewriteButton.style.left = rect ? `${Math.max(8, Math.min(innerWidth - 150, rect.left))}px` : "50%";
  mobileRewriteButton.style.top = rect ? `${Math.max(8, Math.min(innerHeight - 56, rect.bottom + 8))}px` : "50%";
  mobileRewriteButton.style.bottom = "auto";
  mobileRewriteButton.style.transform = rect ? "none" : "translate(-50%,-50%)";
  mobileRewriteButton.hidden = false;
}

function hideMobileRewriteButton() {
  if (mobileRewriteButton) mobileRewriteButton.hidden = true;
}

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

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "OPEN_REWRITE") openDialog(message.text);
  if (message.type === "OPEN_REWRITE_SELECTION") {
    const text = getCurrentSelection();
    if (text) {
      openDialog(text);
      sendResponse({ ok: true });
    } else {
      sendResponse({ ok: false, error: "Select text on the page first." });
    }
  }
});

function getCurrentSelection() {
  if (activeEditable instanceof HTMLInputElement || activeEditable instanceof HTMLTextAreaElement) {
    const start = savedInputSelection?.start ?? activeEditable.selectionStart ?? 0;
    const end = savedInputSelection?.end ?? activeEditable.selectionEnd ?? start;
    return activeEditable.value.slice(start, end).trim();
  }
  return window.getSelection()?.toString().trim() || "";
}

function openDialog(selectedText) {
  if (!selectedText.trim()) return;
  const selectionSnapshot = {
    target: activeEditable,
    range: savedRange?.cloneRange() || null,
    input: savedInputSelection ? { ...savedInputSelection } : null,
  };
  if (selectionSnapshot.target instanceof HTMLInputElement || selectionSnapshot.target instanceof HTMLTextAreaElement) {
    selectionSnapshot.input ||= {
      start: selectionSnapshot.target.selectionStart ?? 0,
      end: selectionSnapshot.target.selectionEnd ?? 0,
    };
  } else if (!selectionSnapshot.range) {
    const selection = window.getSelection();
    if (selection?.rangeCount && !selection.isCollapsed) selectionSnapshot.range = selection.getRangeAt(0).cloneRange();
  }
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
    try {
      const instruction = instructionInput.value.trim();
      await chrome.storage.local.set({ lastInstruction: instruction });
      const result = await chrome.runtime.sendMessage({ type: "REWRITE", text: selectedText, instruction });
      if (!result?.ok) { status.textContent = result?.error || "The extension did not return a response. Reload it and try again."; return; }
      status.textContent = "Choose a version to insert:";
      const container = overlay.querySelector(".ai-variants");
      container.replaceChildren(...result.variants.map((variant) => {
        const item = document.createElement("button");
        item.className = "ai-variant";
        item.textContent = variant;
        item.onclick = () => { replaceSelection(variant, selectionSnapshot); close(); };
        return item;
      }));
    } catch (error) {
      status.textContent = error.message || "Could not contact the extension background script. Reload the add-on and try again.";
    } finally {
      button.disabled = false;
    }
  };
}

function replaceSelection(text, snapshot) {
  const target = snapshot.target;
  if (!target || !target.isConnected) return;
  target.focus();
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    const start = snapshot.input?.start ?? target.selectionStart ?? 0;
    const end = snapshot.input?.end ?? target.selectionEnd ?? start;
    target.setRangeText(text, start, end, "end");
    target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
    return;
  }
  if (!snapshot.range) return;
  const selection = window.getSelection();
  selection.removeAllRanges();
  selection.addRange(snapshot.range);
  snapshot.range.deleteContents();
  const node = document.createTextNode(text);
  snapshot.range.insertNode(node);
  snapshot.range.setStartAfter(node);
  snapshot.range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(snapshot.range);
  target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
}
