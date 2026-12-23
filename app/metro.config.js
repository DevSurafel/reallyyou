const { getDefaultConfig } = require("expo/metro-config");
const config = getDefaultConfig(__dirname);
const inherited = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  const resolve = inherited ?? context.resolveRequest;
  // The CommonJS builds of libsodium contain the plain JavaScript fallback that Hermes needs; the ES module builds do not.
  if (name === "libsodium-wrappers" || name === "libsodium") return { type: "sourceFile", filePath: require.resolve(name, { paths: [__dirname] }) };
  // Used by libsodium only under Node.js.
  if (/^node:(fs|crypto)$/.test(name) && context.originModulePath.includes("libsodium")) return { type: "empty" };
  return resolve(context, name, platform);
};
module.exports = config;
