import "./lib/polyfills";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import "./i18n";
import "./styles/globals.css";
import App from "./App";
if (/Mac/.test(navigator.platform)) document.documentElement.dataset.platform = "mac";
const root = document.getElementById("root");
if (!root) throw new Error("应用窗口无法初始化。");
createRoot(root).render(
  <StrictMode>
    <App />
    <Toaster position="bottom-right" richColors closeButton />
  </StrictMode>,
);
document.getElementById("oleafly-splash")?.remove();
