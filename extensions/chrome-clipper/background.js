import {
  DEFAULT_PORT,
  buildClipPayload,
  downloadClipMarkdown,
  normalizePort,
  sendClipToApp,
} from "./format.js";

const MENU_ID = "brainfog-save-selection";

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
    const sent = await sendClipToApp(payload, port);
    if (sent) {
      flashBadge("OK", "#1f7a4c");
    } else {
      await downloadClipMarkdown(payload);
      flashBadge("MD", "#2b5f8f");
    }
  } catch (err) {
    console.warn("Brain Fog Clipper:", err);
    flashBadge("!", "#b42318");
  }
});
