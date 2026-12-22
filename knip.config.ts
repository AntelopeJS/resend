import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

export default antelopeKnipConfig({
  entry: ["bench/run.ts"],
  ignoreDependencies: ["@types/mocha", "@types/react"],
});
