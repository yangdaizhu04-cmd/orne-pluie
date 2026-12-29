import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5178,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/three-gpu-pathtracer") || id.includes("node_modules/three-mesh-bvh")) {
            return "pathtracer-vendor";
          }
          if (id.includes("node_modules/three/")) {
            return "three-vendor";
          }
          if (id.includes("node_modules/react") || id.includes("node_modules/lucide-react")) {
            return "react-vendor";
          }
        },
      },
    },
  },
});
