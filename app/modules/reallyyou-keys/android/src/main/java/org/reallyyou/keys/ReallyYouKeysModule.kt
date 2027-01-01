package org.reallyyou.keys

import android.app.KeyguardManager
import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyInfo
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.security.keystore.StrongBoxUnavailableException
import android.util.Base64
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.math.BigInteger
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

// Two names, so that the kind of lock is known from the key itself and never from a setting that could disagree with it.
private const val ANY = "reallyyou.identity.v1" // biometrics or screen lock
private const val BIOMETRIC = "reallyyou.identity.v1.biometric" // strong biometrics as enrolled now, no PIN
private const val PROVIDER = "AndroidKeyStore"
/** Before Android 11, screen-lock authentication cannot be tied to one signature, only to a short time window. */
private const val WINDOW_SECONDS = 10

class ReallyYouKeysModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val store: KeyStore get() = KeyStore.getInstance(PROVIDER).apply { load(null) }
  /** The name of the key in use, or null. */
  private fun alias(): String? = listOf(BIOMETRIC, ANY).firstOrNull { store.containsAlias(it) }
  /** True when each signature needs its own unlock. */
  private fun perUse(alias: String) = alias == BIOMETRIC || Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

  override fun definition() = ModuleDefinition {
    Name("ReallyYouKeys")

    Function("isDeviceSecure") {
      (context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceSecure
    }

    Function("canUseBiometrics") {
      BiometricManager.from(context).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
    }

    AsyncFunction("getKey") { describe() }

    AsyncFunction("createKey") { biometricOnly: Boolean ->
      deleteAll()
      val alias = if (biometricOnly) BIOMETRIC else ANY
      try {
        generate(alias, strongBox = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P)
      } catch (e: Exception) {
        val unavailable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
          (e is StrongBoxUnavailableException || e.cause is StrongBoxUnavailableException)
        if (!unavailable) throw CodedException("KEY_CREATE", e.message ?: "could not create the key", e)
        generate(alias, strongBox = false)
      }
      describe() ?: throw CodedException("KEY_CREATE", "key is missing after creation", null)
    }

    AsyncFunction("deleteKey") { deleteAll() }

    AsyncFunction("sign") { message: String, title: String, promise: Promise ->
      sign(message.toByteArray(Charsets.UTF_8), title, promise)
    }.runOnQueue(Queues.MAIN)
  }

  private fun deleteAll() = listOf(ANY, BIOMETRIC).forEach { store.deleteEntry(it) }

  private fun generate(alias: String, strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setUserAuthenticationRequired(true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
      val pin = if (alias == BIOMETRIC) 0 else KeyProperties.AUTH_DEVICE_CREDENTIAL
      spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or pin)
    } else {
      // -1 means: biometrics, for every use.
      @Suppress("DEPRECATION")
      spec.setUserAuthenticationValidityDurationSeconds(if (alias == BIOMETRIC) -1 else WINDOW_SECONDS)
    }
    // A thief who knows the PIN could add a finger or face. That destroys this key.
    if (alias == BIOMETRIC && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) spec.setInvalidatedByBiometricEnrollment(true)
    if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) spec.setIsStrongBoxBacked(true)
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER).apply { initialize(spec.build()) }.generateKeyPair()
  }

  private fun describe(): Map<String, String>? {
    val alias = alias() ?: return null
    val key = store.getKey(alias, null) as? PrivateKey ?: return null
    val point = (store.getCertificate(alias).publicKey as ECPublicKey).w
    val bytes = byteArrayOf(4) + fixed(point.affineX) + fixed(point.affineY)
    return mapOf("publicKey" to b64(bytes), "level" to level(key), "lock" to if (alias == BIOMETRIC) "biometric" else "any")
  }

  private fun level(key: PrivateKey): String {
    val info = KeyFactory.getInstance(key.algorithm, PROVIDER).getKeySpec(key, KeyInfo::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      return when (info.securityLevel) {
        KeyProperties.SECURITY_LEVEL_STRONGBOX -> "strongbox"
        KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT, KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE -> "tee"
        else -> "software"
      }
    }
    @Suppress("DEPRECATION")
    return if (info.isInsideSecureHardware) "tee" else "software"
  }

  private fun sign(message: ByteArray, title: String, promise: Promise) {
    val activity = appContext.currentActivity as? FragmentActivity
      ?: return promise.reject(CodedException("NO_ACTIVITY", "the app is not on screen", null))
    val missing = CodedException("KEY_MISSING", "there is no identity key", null)
    val alias = alias() ?: return promise.reject(missing)
    val perUse = perUse(alias)
    val key = try {
      store.getKey(alias, null) as? PrivateKey ?: return promise.reject(missing)
    } catch (e: Exception) {
      return promise.reject(CodedException("KEY_MISSING", e.message ?: "the identity key cannot be read", e))
    }
    val signature = Signature.getInstance("SHA256withECDSA")
    if (perUse) {
      try {
        signature.initSign(key)
      } catch (e: KeyPermanentlyInvalidatedException) {
        store.deleteEntry(alias) // unusable for ever; the next start makes a new key and warns every contact
        return promise.reject(CodedException("KEY_INVALIDATED", "the screen lock or the biometrics changed, so the key is gone", e))
      } catch (e: Exception) {
        return promise.reject(CodedException("SIGN", e.message ?: "signing failed", e))
      }
    }
    val callback = object : BiometricPrompt.AuthenticationCallback() {
      override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
        try {
          val s = if (perUse) result.cryptoObject?.signature ?: throw IllegalStateException("no signature object")
          else signature.apply { initSign(key) }
          s.update(message)
          promise.resolve(b64(s.sign()))
        } catch (e: Exception) {
          promise.reject(CodedException("SIGN", e.message ?: "signing failed", e))
        }
      }

      override fun onAuthenticationError(code: Int, text: CharSequence) {
        promise.reject(CodedException("CANCELLED", text.toString(), null))
      }
    }
    val builder = BiometricPrompt.PromptInfo.Builder().setTitle(title)
    if (alias == BIOMETRIC) {
      builder.setAllowedAuthenticators(BIOMETRIC_STRONG).setNegativeButtonText(context.getString(android.R.string.cancel))
    } else {
      builder.setAllowedAuthenticators((if (perUse) BIOMETRIC_STRONG else BIOMETRIC_WEAK) or DEVICE_CREDENTIAL)
    }
    val info = builder.build()
    val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
    if (perUse) prompt.authenticate(info, BiometricPrompt.CryptoObject(signature)) else prompt.authenticate(info)
  }

  private fun fixed(n: BigInteger): ByteArray {
    val b = n.toByteArray()
    return if (b.size >= 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b
  }

  private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
}
