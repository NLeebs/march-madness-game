import { describe, it, expect } from "vitest";
import path from "path";
import ts from "typescript";

// The repo type-checks under strict mode. CI's "Type-check (strict)" step and
// the model drift test (tests/unit/models/databaseTypes.test.ts) both rely on
// the root tsconfig, so this fails if strict, or any flag strict turns on, is
// switched off there.
const STRICT_FAMILY = [
  "noImplicitAny",
  "noImplicitThis",
  "strictNullChecks",
  "strictFunctionTypes",
  "strictBindCallApply",
  "strictPropertyInitialization",
  "alwaysStrict",
  "useUnknownInCatchVariables",
] as const;

function loadCompilerOptions(): ts.CompilerOptions {
  const configPath = path.resolve(process.cwd(), "tsconfig.json");
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  return ts.parseJsonConfigFileContent(config, ts.sys, path.dirname(configPath)).options;
}

describe("tsconfig.json", () => {
  const options = loadCompilerOptions();

  it("turns on strict", () => {
    expect(options.strict).toBe(true);
  });

  it.each(STRICT_FAMILY)("does not turn off %s", (flag) => {
    expect(options[flag]).not.toBe(false);
  });
});
