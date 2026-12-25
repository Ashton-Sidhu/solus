#!/usr/bin/env node

import {
  buildDsymUpload,
  buildSourceMapUpload,
  parseCredentials,
  uploadDsym,
  uploadSourceMap,
} from "./sourcemap-upload.mts";

const warn = (message: string) => {
  console.warn(`warning: ${message}`);
};

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function main() {
  const credentials = parseCredentials(process.env.MOBILE_SOURCEMAPS_R2);
  if (!credentials) {
    warn("MOBILE_SOURCEMAPS_R2 is not set; crash stacks from this bundle stay minified.");
    return;
  }
  const upload = buildSourceMapUpload(process.env, process.cwd());
  try {
    const bytes = await uploadSourceMap(credentials, upload);
    console.log(`Uploaded ${upload.key} (${(bytes / 1e6).toFixed(1)} MB)`);
  } catch (error) {
    warn(`Could not upload ${upload.key}: ${errorMessage(error)}`);
  }
  if (process.env.EAS_BUILD_PLATFORM !== "ios") return;
  const dsym = buildDsymUpload(process.env, process.cwd());
  if (!dsym) {
    warn("Found no dSYM under ios/build; native iOS frames from this build stay unreadable.");
    return;
  }
  try {
    const bytes = await uploadDsym(credentials, dsym);
    console.log(`Uploaded ${dsym.key} (${(bytes / 1e6).toFixed(1)} MB)`);
  } catch (error) {
    warn(`Could not upload ${dsym.key}: ${errorMessage(error)}`);
  }
}

await main().catch((error: unknown) => {
  warn(`Source map upload skipped: ${errorMessage(error)}`);
});
