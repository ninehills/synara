import { configDefaults, defineConfig, mergeConfig } from "vitest/config";

import selfHostedTestExclusions from "../../scripts/self-hosted-test-exclusions.json" with { type: "json" };
import viteConfig from "./vite.config";

const excludeSelfHosted = process.env.SYNARA_SELF_HOSTED_TESTS === "1";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      exclude: excludeSelfHosted
        ? [...configDefaults.exclude, ...selfHostedTestExclusions.web]
        : configDefaults.exclude,
    },
  }),
);
