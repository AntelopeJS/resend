import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "resend-playground",
  logging: {
    channelFilter: {
      "*": "INFO",
    },
  },
  modules: {
    resend: {
      source: {
        type: "local",
        path: "..",
        installCommand: ["pnpm install", "npx tsc"],
      },
      config: {
        apiKey: "",
        defaultSender: "",
      },
    },
    playground: {
      source: {
        type: "local",
        path: ".",
        installCommand: ["pnpm install", "npx tsc"],
      },
    },
  },
  envOverrides: {
    RESEND_API_KEY: "modules.resend.config.apiKey",
    RESEND_FROM: "modules.resend.config.defaultSender",
  },
});
