const { withInfoPlist } = require("expo/config-plugins");
module.exports = (config) =>
  withInfoPlist(config, (c) => {
    c.modResults.NSFaceIDUsageDescription = "ReallyYou asks for Face ID before it signs an answer, so that only you can answer.";
    return c;
  });
