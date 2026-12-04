/** @format */

const globalForReset = globalThis;

if (!globalForReset.__tavaniResetTokens) {
  globalForReset.__tavaniResetTokens = new Map();
}

if (!globalForReset.__tavaniPasswordOverrides) {
  globalForReset.__tavaniPasswordOverrides = new Map();
}

export const resetTokens = globalForReset.__tavaniResetTokens;
export const passwordOverrides = globalForReset.__tavaniPasswordOverrides;
