import { defineConfig, mergeConfig } from "vite";
import base from "./vite.config.ts";

type WsProxy = {
  on(
    event: "proxyReqWs",
    listener: (request: { setHeader(name: string, value: string): void }) => void,
  ): void;
};

export default mergeConfig(
  base,
  defineConfig({
    server: {
      port: 5174,
      strictPort: true,
      proxy: {
        "/api": { target: "http://localhost:5100", changeOrigin: true },
        "/ws": {
          target: "ws://localhost:5100",
          ws: true,
          configure(proxy) {
            // The test server only accepts the canonical dev origin.
            (proxy as WsProxy).on("proxyReqWs", (request) => {
              request.setHeader("origin", "http://localhost:5173");
            });
          },
        },
      },
    },
  }),
);
