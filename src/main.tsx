import { createRoot } from "react-dom/client";
import "./design/fontfaces";
import "./styles.css";
import { App } from "./App";
import { loadUserFonts } from "./design/fonts";
import { useBook } from "./store/useBook";

if (import.meta.env.DEV) Object.assign(window, { __store: useBook });

void loadUserFonts().catch(() => {}).finally(() => createRoot(document.getElementById("root")!).render(<App />));

// A new version was published while this page stayed open, so a piece it needs is gone: save and load the new version.
addEventListener("vite:preloadError", () => { void useBook.getState().flush().finally(() => { if (Date.now() - Number(sessionStorage.getItem("photobook-studio:reload") ?? 0) > 30_000) { sessionStorage.setItem("photobook-studio:reload", String(Date.now())); location.reload(); } }); });

// after the first visit the app opens without a network connection
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
