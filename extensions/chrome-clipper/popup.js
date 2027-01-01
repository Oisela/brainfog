import {
  DEFAULT_PORT,
  buildClipFilename,
  buildClipPayload,
  formatClipMarkdown,
  normalizePort,
} from "./format.js";

const SEND_TIMEOUT_MS = 2500;

const form = document.getElementById("clip-form");
const titelInput = document.getElementById("titel");
const urlInput = document.getElementById("url");
const zitatInput = document.getElementById("zitat");
const notizInput = document.getElementById("notiz");
const tagsInput = document.getElementById("tags");
const portInput = document.getElementById("port");
const sendBtn = document.getElementById("send-btn");
const downloadBtn = document.getElementById("download-btn");
const statusEl = document.getElementById("status");

function setStatus(message, kind = "") {
  statusEl.textContent = message;
  statusEl.className = kind ? `status ${kind}` : "status";
}

async function init() {
  const stored = await chrome.storage.local.get({ port: DEFAULT_PORT });
  portInput.value = String(normalizePort(stored.port));

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab) {
    if (tab.title) titelInput.value = tab.title;
    if (tab.url) urlInput.value = tab.url;
  }
}

function collectPayload() {
  return buildClipPayload({
    url: urlInput.value,
    titel: titelInput.value,
    zitat: zitatInput.value,
    notiz: notizInput.value || null,
    tags: tagsInput.value,
  });
}

async function triggerDownload(payload) {
  const markdown = formatClipMarkdown(payload);
  const filename = `brainfog-clips/${buildClipFilename(payload)}`;
  const dataUrl = `data:text/markdown;charset=utf-8,${encodeURIComponent(markdown)}`;
  await chrome.downloads.download({
    url: dataUrl,
    filename,
    saveAs: false,
  });
  return filename;
}

async function sendToApp(payload, port) {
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

portInput.addEventListener("change", async () => {
  const port = normalizePort(portInput.value);
  portInput.value = String(port);
  await chrome.storage.local.set({ port });
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  setStatus("");
  sendBtn.disabled = true;
  try {
    const payload = collectPayload();
    const port = normalizePort(portInput.value);
    const sent = await sendToApp(payload, port);
    if (sent) {
      setStatus("Gespeichert in Brain Fog / Saved to Brain Fog.", "ok");
    } else {
      const file = await triggerDownload(payload);
      setStatus(
        `App nicht erreichbar – als ${file} geladen (fuer eingang/web-clips/).`,
        "ok",
      );
    }
  } catch (err) {
    setStatus(err.message || String(err), "error");
  } finally {
    sendBtn.disabled = false;
  }
});

downloadBtn.addEventListener("click", async () => {
  setStatus("");
  downloadBtn.disabled = true;
  try {
    const payload = collectPayload();
    const file = await triggerDownload(payload);
    setStatus(`Geladen: ${file} (fuer eingang/web-clips/).`, "ok");
  } catch (err) {
    setStatus(err.message || String(err), "error");
  } finally {
    downloadBtn.disabled = false;
  }
});

init().catch((err) => setStatus(err.message || String(err), "error"));
