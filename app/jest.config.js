module.exports = {
  preset: "jest-expo",
  setupFiles: ["./jest.setup.js"],
  moduleNameMapper: {
    "^libsodium-wrappers$": require.resolve("libsodium-wrappers"),
    "^libsodium$": require.resolve("libsodium", { paths: [require.resolve("libsodium-wrappers")] }),
  },
  transformIgnorePatterns: ["/node_modules/(?!((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-native-svg|react-native-qrcode-svg|@noble|@scure|canonicalize)/?)"],
};
