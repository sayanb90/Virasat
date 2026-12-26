// The tests read the outbox, so in them email that is printed has arrived (lib/email/drivers/console.ts).
process.env.NODE_ENV ??= "test";
process.env.TS_NODE_COMPILER_OPTIONS = JSON.stringify({
  module: "commonjs",
  target: "es2020",
  esModuleInterop: true,
  moduleResolution: "node",
  skipLibCheck: true,
  baseUrl: ".",
  paths: {
    "@/*": ["./*"]
  }
});

module.exports = {
  default: {
    paths: ["features/**/*.feature"],
    require: ["features/step_definitions/**/*.ts"],
    // tsconfig-paths: route handlers import with the "@/" alias.
    requireModule: ["ts-node/register", "tsconfig-paths/register"],
    format: ["progress", "summary"],
    publishQuiet: true,
  },
};
