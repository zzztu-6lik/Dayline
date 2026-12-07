import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { applyDisplay } from "./lib/display.ts";
import "./styles.css";

// 开机先套用上次选的字号/加粗，避免闪一下再变
applyDisplay();

const container = document.getElementById("root");
if (!container) throw new Error("找不到 #root 挂载点");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
