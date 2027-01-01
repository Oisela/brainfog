import {
  DEFAULT_PORT,
  buildClipFilename,
  buildClipPayload,
  formatClipMarkdown,
  normalizePort,
} from "./format.js";

const MENU_ID = "brainfog-save-selection";
const SEND_TIMEOUT_MS = 2500;

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "In Brain Fog merken",
      contexts: ["selection"],
    });
  });
});

async function getConfiguredPort() {
  const stored = await chrome.storage.local.get({ port: DEFAULT_PORT });
  return normalizePort(stored.port);
}

async function postToBrainFog(payload, port) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/clip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function downloadMarkdownFallback(payload) {
  const markdown = formatClipMarkdown(payload);
  const filename = `brainfog-clips/${buildClipFilename(payload)}`;
  const dataUrl = `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`;
  await chrome.downloads.download({
    url: dataUrl,
    filename,
    saveAs: false,
  });
}

function flashBadge(text, color) {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 3000);
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== MENU_ID) return;

  try {
    const payload = buildClipPayload({
      url: info.pageUrl || tab?.url || "",
      titel: tab?.title || "",
      zitat: info.selectionText || "",
    });
    const port = await getConfiguredPort();
    const sent = await postToBrainFog(payload, port);
    if (sent) {
      flashBadge("OK", "#1f7a4c");
    } else {
      await downloadMarkdownFallback(payload);
      flashBadge("MD", "#2b5f8f");
    }
  } catch (err) {
    console.warn("Brain Fog Clipper:", err);
    flashBadge("!", "#b42318");
  }
});
