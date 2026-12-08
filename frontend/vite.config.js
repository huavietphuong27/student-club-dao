const path = require("node:path");
const { defineConfig } = require("vite");

module.exports = defineConfig({
  root: __dirname,
  server: { host: "127.0.0.1", port: 5173 },
  build: {
    outDir: path.resolve(__dirname, "../dist"),
    emptyOutDir: true
  }
});
