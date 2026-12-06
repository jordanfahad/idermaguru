const Module = require('node:module');
for (const name of Object.keys(process.env)) {
  if (/(?:API_KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL|DIRECT_URL|SUPABASE.*(?:URL|KEY))/.test(name)) process.env[name] = '';
}
process.env.LLM_PROVIDER = 'mock';
process.env.NEXT_TELEMETRY_DISABLED = '1';
process.env.ADVISOR_RICH_REPLIES = '0';
const originalLoad = Module._load;
Module._load = function(name, ...args) {
  const loaded = originalLoad.call(this, name, ...args);
  if (name === '@next/env') return { ...loaded, loadEnvConfig: () => ({ combinedEnv: process.env, parsedEnv: {}, loadedEnvFiles: [] }) };
  return loaded;
};
const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!['localhost','127.0.0.1','[::1]'].includes(url.hostname)) return Promise.reject(new Error('Review blocks external fetch'));
  return nativeFetch(input, options);
};
