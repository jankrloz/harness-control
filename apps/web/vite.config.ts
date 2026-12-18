import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      "@shared": path.resolve(import.meta.dirname, "src/shared"),
      "@modules": path.resolve(import.meta.dirname, "src/modules"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor-react",
              test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: "vendor-radix",
              test: /node_modules[\\/]@radix-ui[\\/]/,
              priority: 25,
            },
            {
              name: "vendor-icons",
              test: /node_modules[\\/](lucide-react|@thesvg[\\/]react)[\\/]/,
              priority: 20,
            },
            {
              name: "vendor-markdown",
              test: /node_modules[\\/](react-markdown|remark-|rehype-|unified|mdast|micromark|hast)/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 4319,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:4318",
        changeOrigin: true,
      },
    },
  },
});
