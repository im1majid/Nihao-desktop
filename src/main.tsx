import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import PopoutReader from "./PopoutReader";
import { IS_POPOUT } from "./lib/readerWindow";
import { useAppStore } from "./store/useAppStore";
import "./index.css";

// Both windows share localStorage: when one saves settings, the other picks them up.
window.addEventListener("storage", (e) => {
  if (e.key === useAppStore.persist.getOptions().name) void useAppStore.persist.rehydrate();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>{IS_POPOUT ? <PopoutReader /> : <App />}</StrictMode>,
);
