import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Cargo's target/ dir holds locked files on Windows; watching it causes EBUSY.
    watch: { ignored: ["**/src-tauri/**"] },
  },
});

