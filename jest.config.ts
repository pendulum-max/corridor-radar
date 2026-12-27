import type { Config } from "jest";

const config: Config = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/packages/core/test", "<rootDir>/apps/api/test"],
  testMatch: ["**/*.test.ts"],
  transform: {
    "^.+\\.[tj]sx?$": ["ts-jest", { tsconfig: "tsconfig.test.json" }],
  },
  clearMocks: true,
  moduleNameMapper: {
    "^@corridor-radar/core$": "<rootDir>/packages/core/src/index.ts",
  },
};

export default config;
