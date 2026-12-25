"use strict";


const fs = require("fs");
const path = require("path");
const { withDangerousMod } = require("expo/config-plugins");

const TARGET_NAME = "expo-sharing-extension";

function escapeXml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function withDisplayNamePlist(config, displayName) {
  return withDangerousMod(config, [
    "ios",
    (cfg) => {
      const plistPath = path.join(cfg.modRequest.platformProjectRoot, TARGET_NAME, "Info.plist");
      if (!fs.existsSync(plistPath)) {
        throw new Error(
          `${TARGET_NAME}/Info.plist was not generated. Register withShareExtensionDisplayName before expo-sharing.`,
        );
      }
      const source = fs.readFileSync(plistPath, "utf8");
      const displayNamePattern = /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/;
      if (!displayNamePattern.test(source)) {
        throw new Error(`Could not update CFBundleDisplayName in ${plistPath}.`);
      }
      const next = source.replace(displayNamePattern, `$1${escapeXml(displayName)}$2`);
      if (next !== source) {
        fs.writeFileSync(plistPath, next);
      }
      return cfg;
    },
  ]);
}

module.exports = function withShareExtensionDisplayName(config) {
  return withDisplayNamePlist(config, config.name);
};
