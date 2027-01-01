import ExpoModulesCore
import LocalAuthentication
import Security

/// Two tags, so that the kind of lock is known from the key itself and never from a setting that could disagree with it.
private enum Lock: String, CaseIterable {
  case biometric = "reallyyou.identity.v1.biometric" // Face ID or Touch ID as enrolled now. No passcode
  case any = "reallyyou.identity.v1" // Face ID, Touch ID or the passcode
  var tag: Data { Data(rawValue.utf8) }
}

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

    Function("canUseBiometrics") { () -> Bool in
      LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    }

    AsyncFunction("getKey") { () -> [String: String]? in
      guard let (key, lock) = self.find(LAContext()) else { return nil }
      return try self.describe(key, lock)
    }

    AsyncFunction("createKey") { (biometricOnly: Bool) -> [String: String] in
      self.deleteAll()
      let lock: Lock = biometricOnly ? .biometric : .any
      return try self.describe(try self.generate(lock), lock)
    }

    AsyncFunction("deleteKey") { () in
      self.deleteAll()
    }

    // Runs off the main thread: the call blocks while the system prompt is open.
    AsyncFunction("sign") { (message: String, title: String) -> String in
      let context = LAContext()
      context.localizedReason = title
      guard let (key, _) = self.find(context) else { throw KeyException(("KEY_MISSING", "there is no identity key")) }
      var error: Unmanaged<CFError>?
      guard let signature = SecKeyCreateSignature(key, .ecdsaSignatureMessageX962SHA256, Data(message.utf8) as CFData, &error) else {
        let e = error?.takeRetainedValue()
        let cancelled = e.map { CFErrorGetDomain($0) as String == LAError.errorDomain } ?? false
        throw KeyException((cancelled ? "CANCELLED" : "SIGN", e?.localizedDescription ?? "signing failed"))
      }
      return self.b64(signature as Data)
    }
  }

  private func query(_ lock: Lock) -> [CFString: Any] {
    [kSecClass: kSecClassKey, kSecAttrApplicationTag: lock.tag, kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom]
  }

  private func deleteAll() {
    Lock.allCases.forEach { SecItemDelete(query($0) as CFDictionary) }
  }

  private func find(_ context: LAContext) -> (SecKey, Lock)? {
    for lock in Lock.allCases {
      var q = query(lock)
      q[kSecReturnRef] = true
      q[kSecUseAuthenticationContext] = context
      var item: CFTypeRef?
      if SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let item { return (item as! SecKey, lock) }
    }
    return nil
  }

  private func generate(_ lock: Lock) throws -> SecKey {
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
      nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, lock == .biometric ? .biometryCurrentSet : .userPresence], &error
    ) else { throw KeyException(("KEY_CREATE", error?.takeRetainedValue().localizedDescription ?? "access control")) }
    let attributes: [CFString: Any] = [
      kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom,
      kSecAttrKeySizeInBits: 256,
      kSecAttrTokenID: kSecAttrTokenIDSecureEnclave,
      kSecPrivateKeyAttrs: [kSecAttrIsPermanent: true, kSecAttrApplicationTag: lock.tag, kSecAttrAccessControl: access] as [CFString: Any],
    ]
    guard let key = SecKeyCreateRandomKey(attributes as CFDictionary, &error) else {
      throw KeyException(("KEY_CREATE", error?.takeRetainedValue().localizedDescription ?? "could not create the key"))
    }
    return key
  }

  private func describe(_ key: SecKey, _ lock: Lock) throws -> [String: String] {
    guard let pub = SecKeyCopyPublicKey(key), let data = SecKeyCopyExternalRepresentation(pub, nil) as Data? else {
      throw KeyException(("KEY_READ", "could not read the public key"))
    }
    return ["publicKey": b64(data), "level": "secure_enclave", "lock": lock == .biometric ? "biometric" : "any"]
  }

  private func b64(_ d: Data) -> String {
    d.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
  }
}
