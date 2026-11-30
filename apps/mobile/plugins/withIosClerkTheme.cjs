const { withInfoPlist } = require("expo/config-plugins");
const theme = require("../clerk-theme-ios.json");

module.exports = (config) => withInfoPlist(config, (result) => {
  result.modResults.ClerkTheme = theme;
  return result;
});
