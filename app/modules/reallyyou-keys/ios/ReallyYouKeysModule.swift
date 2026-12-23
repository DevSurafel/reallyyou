import ExpoModulesCore
import LocalAuthentication
import Security

private let tag = Data("reallyyou.identity.v1".utf8)

internal final class KeyException: GenericException<(String, String)> {
  override var code: String { param.0 }
  override var reason: String { param.1 }
}

public class ReallyYouKeysModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ReallyYouKeys")

    Function("isDeviceSecure") { () -> Bool in
      LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil)
    }

    AsyncFunction("getKey") { () -> [String: String]? in
      guard let key = self.find(LAContext()) else { return nil }
      return try self.describe(key)
    }

    AsyncFunction("createKey") { () -> [String: String] in
      SecItemDelete(self.query() as CFDictionary)
      return try self.describe(try self.generate())
    }

    AsyncFunction("deleteKey") { () in
      SecItemDelete(self.query() as CFDictionary)
    }

    // Runs off the main thread: the call blocks while the system prompt is open.
    AsyncFunction("sign") { (message: String, title: String) -> String in
      let context = LAContext()
      context.localizedReason = title
      guard let key = self.find(context) else { throw KeyException(("KEY_MISSING", "there is no identity key")) }
      var error: Unmanaged<CFError>?
      guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, Data(message.utf8) as CFData, &error) else {
        let e = error?.takeRetainedValue()
        let cancelled = e.map { CFErrorGetDomain($0) as String == LAError.errorDomain } ?? false
        throw KeyException((cancelled ? "CANCELLED" : "SIGN", e?.localizedDescription ?? "signing failed"))
      }
      return self.b64(signature as Data)
    }
  }

  private func query() -> [CFString: Any] {
    [kSecClass: kSecClassKey, kSecAttrApplicationTag: tag, kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom]
  }

  private func find(_ context: LAContext) -> SecKey? {
    var q = query()
    q[kSecReturnRef] = true
    q[kSecUseAuthenticationContext] = context
    var item: CFTypeRef?
    guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let item else { return nil }
    return (item as! SecKey)
  }

  private func generate() throws -> SecKey {
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
      nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .userPresence], &error
    ) else { throw KeyException(("KEY_CREATE", error?.takeRetainedValue().localizedDescription ?? "access control")) }
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
      kSecAttrTokenID: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs: [kSecAttrIsPermanent: true, kSecAttrApplicationTag: tag, kSecAttrAccessControl: access] as [CFString: Any],
    ]
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
      throw KeyException(("KEY_CREATE", error?.takeRetainedValue().localizedDescription ?? "could not create the key"))
    }
    return key
  }

  private func describe(_ key: SecKey) throws -> [String: String] {
    guard let pub = SecKeyCopyPublicKey(key), let data = SecKeyCopyExternalRepresentation(pub, nil) as Data? else {
      throw KeyException(("KEY_READ", "could not read the public key"))
    }
    return ["publicKey": b64(data), "level": "secure_enclave"]
  }

  private func b64(_ d: Data) -> String {
    d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
}
