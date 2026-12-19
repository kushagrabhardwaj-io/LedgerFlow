import { defineConfig, defineContainer, exports } from "cf/config";
import * as entrypoint from "./worker/index.ts" with { type: "cf-worker" };

const ledgerflowContainer = defineContainer({
  name: "ledgerflow-api",
  image: { dockerfile: "./Dockerfile" },
  maxInstances: 3,
});

export default defineConfig({
  worker: {
    name: "ledgerflow",
    entrypoint,
    compatibilityDate: "2026-12-18",
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    exports: {
      LedgerFlowContainer: exports.durableObject({
        storage: "sqlite",
        container: ledgerflowContainer,
      }),
    },
  },
  containers: [ledgerflowContainer],
});
