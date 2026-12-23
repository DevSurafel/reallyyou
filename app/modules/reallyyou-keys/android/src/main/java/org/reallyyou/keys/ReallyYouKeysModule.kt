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

private const val ALIAS = "reallyyou.identity.v1"
private const val PROVIDER = "AndroidKeyStore"
/** Before Android 11, screen-lock authentication cannot be tied to one signature, only to a short time window. */
private const val WINDOW_SECONDS = 10

class ReallyYouKeysModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val store: KeyStore get() = KeyStore.getInstance(PROVIDER).apply { load(null) }
  private val perUse get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R

  override fun definition() = ModuleDefinition {
    Name("ReallyYouKeys")

    Function("isDeviceSecure") {
      (context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager).isDeviceSecure
    }

    AsyncFunction("getKey") { describe() }

    AsyncFunction("createKey") {
      try {
        generate(strongBox = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P)
      } catch (e: Exception) {
        val unavailable = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P &&
          (e is StrongBoxUnavailableException || e.cause is StrongBoxUnavailableException)
        if (!unavailable) throw CodedException("KEY_CREATE", e.message ?: "could not create the key", e)
        generate(strongBox = false)
      }
      describe() ?: throw CodedException("KEY_CREATE", "key is missing after creation", null)
    }

    AsyncFunction("deleteKey") { store.deleteEntry(ALIAS) }

    AsyncFunction("sign") { message: String, title: String, promise: Promise ->
      sign(message.toByteArray(Charsets.UTF_8), title, promise)
    }.runOnQueue(Queues.MAIN)
  }

  private fun generate(strongBox: Boolean) {
    val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
      .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
      .setDigests(KeyProperties.DIGEST_SHA256)
      .setUserAuthenticationRequired(true)
    if (perUse) {
      spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
    } else {
      @Suppress("DEPRECATION")
      spec.setUserAuthenticationValidityDurationSeconds(WINDOW_SECONDS)
    }
    if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) spec.setIsStrongBoxBacked(true)
    KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER).apply { initialize(spec.build()) }.generateKeyPair()
  }

  private fun privateKey(): PrivateKey? = store.getKey(ALIAS, null) as PrivateKey?

  private fun describe(): Map<String, String>? {
    val key = privateKey() ?: return null
    val point = (store.getCertificate(ALIAS).publicKey as ECPublicKey).w
    val bytes = byteArrayOf(4) + fixed(point.affineX) + fixed(point.affineY)
    return mapOf("publicKey" to b64(bytes), "level" to level(key))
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
    val key = privateKey() ?: return promise.reject(CodedException("KEY_MISSING", "there is no identity key", null))
    val signature = Signature.getInstance("SHA256withECDSA")
    if (perUse) {
      try {
        signature.initSign(key)
      } catch (e: KeyPermanentlyInvalidatedException) {
        store.deleteEntry(ALIAS) // unusable for ever; the next start makes a new key and warns every contact
        return promise.reject(CodedException("KEY_INVALIDATED", "the screen lock was removed, so the key is gone", e))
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
    val info = BiometricPrompt.PromptInfo.Builder()
      .setTitle(title)
      .setAllowedAuthenticators((if (perUse) BIOMETRIC_STRONG else BIOMETRIC_WEAK) or DEVICE_CREDENTIAL)
      .build()
    val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
    if (perUse) prompt.authenticate(info, BiometricPrompt.CryptoObject(signature)) else prompt.authenticate(info)
  }

  private fun fixed(n: BigInteger): ByteArray {
    val b = n.toByteArray()
    return if (b.size >= 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b
  }

  private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
}
