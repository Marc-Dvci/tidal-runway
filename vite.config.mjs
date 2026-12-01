import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  root: "web",
  base: "./",
  define: { __BALLAST_FORK__: JSON.stringify(process.env.BALLAST_FORK === "1") },
  optimizeDeps: {
    include: ["@ellipsis-labs/rise", "@solana/web3.js", "@sqds/multisig"],
    rolldownOptions: { transform: { define: { "process.env": "{}" } } },
  },
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
    fs: { allow: [fileURLToPath(new URL(".", import.meta.url))] },
  },
  build: { outDir: "../dist", emptyOutDir: true },
  plugins: [
    {
      name: "ballast-local-fork",
      configureServer(server) {
        if (process.env.BALLAST_FORK !== "1") return;
        server.middlewares.use("/api/fork", async (req, res) => {
          const { handleFork } = await import("./fork/server.mjs");
          await handleFork(req, res);
        });
      },
    },
  ],
});
