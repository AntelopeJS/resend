import { defineConfig } from "@antelopejs/interface-core/config";

export default defineConfig({
  name: "resend-test",
  cacheFolder: ".antelope/cache",
  logging: {
    channelFilter: {
      "*": "INFO",
    },
  },
  modules: {
    local: {
      source: { type: "local", path: "." },
      config: { apiKey: "re_set_by_each_suite" },
    },
  },
  test: {
    folder: "dist/test",
  },
});
