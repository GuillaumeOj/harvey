// Run by app-sharing.test.ts under node with tsx, as a WebdriverIO worker is: the config is `import()`ed, the specs are
// `require()`d.

import { createRequire } from "node:module";

const config = await import("../support/app.ts");
const spec = createRequire(import.meta.url)("../support/app.ts");

const started = await config.startApp("app-sharing.e2e.ts");
try {
  const seen = spec.currentApp();
  console.log(`same app: ${seen.port === started.port && seen.dataDir === started.dataDir}`);
} finally {
  // By the side that started it: a failure above leaves no process behind.
  await config.stopApp(false);
}
