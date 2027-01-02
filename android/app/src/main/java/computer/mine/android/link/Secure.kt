package computer.mine.android.link

import computer.mine.android.page.obj
import computer.mine.android.page.parseJson
import computer.mine.android.page.str
import computer.mine.android.page.toJson
import java.io.ByteArrayOutputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECFieldFp
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

// The phone's side of the lock on the link: spec/mine-mobile.md, "The
// handshake", and the same as desktop/src/main/mobile/secure.ts. P-256 keys as
// bare 65-byte points, three shared secrets, HKDF, then AES-256-GCM each way.

private const val LABEL = "mine phone link v1"

private val P256: ECParameterSpec = AlgorithmParameters.getInstance("EC").run {
    init(ECGenParameterSpec("secp256r1"))
    getParameterSpec(ECParameterSpec::class.java)
}

fun b64(b: ByteArray): String = Base64.getEncoder().encodeToString(b)
fun unb64(s: String?, bytes: Int): ByteArray = Base64.getDecoder().decode(s ?: "").also { require(it.size == bytes) { "A bad handshake." } }

private fun BigInteger.bytes32(): ByteArray {
    val b = toByteArray()
    return if (b.size >= 32) b.copyOfRange(b.size - 32, b.size) else ByteArray(32 - b.size) + b
}

class Keys(private val secret: ECPrivateKey, val public: ByteArray) {
    fun shared(theirs: ByteArray): ByteArray = KeyAgreement.getInstance("ECDH").run {
        init(secret)
        doPhase(pointKey(theirs), true)
        generateSecret()
    }

    fun save(): String = toJson(mapOf("secret" to b64(secret.s.bytes32()), "public" to b64(public)))

    companion object {
        fun fresh(): Keys {
            val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1"), SecureRandom()) }.generateKeyPair()
            val w = (pair.public as ECPublicKey).w
            return Keys(pair.private as ECPrivateKey, byteArrayOf(4) + w.affineX.bytes32() + w.affineY.bytes32())
        }

        fun load(text: String): Keys {
            val o = parseJson(text).obj()
            val s = BigInteger(1, unb64(o["secret"].str(), 32))
            val key = KeyFactory.getInstance("EC").generatePrivate(ECPrivateKeySpec(s, P256)) as ECPrivateKey
            return Keys(key, unb64(o["public"].str(), 65))
        }

        /** A public key from its point, refused if it isn't on the curve. */
        private fun pointKey(b: ByteArray): ECPublicKey {
            require(b.size == 65 && b[0] == 4.toByte()) { "A bad key." }
            val x = BigInteger(1, b.copyOfRange(1, 33))
            val y = BigInteger(1, b.copyOfRange(33, 65))
            val p = (P256.curve.field as ECFieldFp).p
            require(x < p && y < p && (y * y).mod(p) == (x.pow(3) + P256.curve.a * x + P256.curve.b).mod(p)) { "A bad key." }
            return KeyFactory.getInstance("EC").generatePublic(ECPublicKeySpec(ECPoint(x, y), P256)) as ECPublicKey
        }
    }
}

/** Sealed messages, one key each way, numbered so none can be dropped, repeated or swapped. */
class Sealed(sendKey: ByteArray, openKey: ByteArray) {
    private val send = SecretKeySpec(sendKey, "AES")
    private val open = SecretKeySpec(openKey, "AES")
    private var out = 0L
    private var into = 0L

    private fun cipher(mode: Int, key: SecretKeySpec, n: Long): Cipher {
        val nonce = ByteBuffer.allocate(12).putInt(0).putLong(n).array()
        return Cipher.getInstance("AES/GCM/NoPadding").apply { init(mode, key, GCMParameterSpec(128, nonce)) }
    }

    fun seal(text: String): ByteArray = cipher(Cipher.ENCRYPT_MODE, send, out++).doFinal(text.toByteArray())
    fun open(b: ByteArray): String = String(cipher(Cipher.DECRYPT_MODE, open, into++).doFinal(b))
}

private fun hmac(key: ByteArray, data: ByteArray) = Mac.getInstance("HmacSHA256").run {
    init(SecretKeySpec(key, "HmacSHA256"))
    doFinal(data)
}

private fun hkdf(secret: ByteArray, salt: ByteArray, info: ByteArray, size: Int): ByteArray {
    val prk = hmac(salt, secret)
    val out = ByteArrayOutputStream()
    var t = ByteArray(0)
    var i = 1
    while (out.size() < size) {
        t = hmac(prk, t + info + byteArrayOf(i++.toByte()))
        out.write(t)
    }
    return out.toByteArray().copyOf(size)
}

private fun sha(vararg parts: ByteArray) = MessageDigest.getInstance("SHA-256").run {
    parts.forEach(::update)
    digest()
}

private fun sized(b: ByteArray) = ByteBuffer.allocate(4 + b.size).putInt(b.size).put(b).array()

class Opened(val link: Sealed, val code: String, val computerId: String, val computerName: String, val computerKey: String, val third: ByteArray)

/** Start a connection: [first] goes out, the computer's answer goes in [finish], and its third goes out after that. */
class Approach(private val mine: Keys) {
    private val fresh = Keys.fresh()
    private val nonce = ByteArray(16).also(SecureRandom()::nextBytes)
    val first: ByteArray = toJson(mapOf("v" to 1, "commit" to b64(sha(fresh.public, mine.public, nonce)))).toByteArray()

    fun finish(reply: ByteArray): Opened {
        val m = parseJson(String(reply)).obj()
        require(m["v"] == 1.0) { "This computer’s mine speaks a newer version. Update the app." }
        val theirFresh = unb64(m["fresh"].str(), 65)
        val theirKey = unb64(m["key"].str(), 65)
        val third = toJson(mapOf("fresh" to b64(fresh.public), "key" to b64(mine.public), "nonce" to b64(nonce))).toByteArray()
        val secrets = fresh.shared(theirFresh) + fresh.shared(theirKey) + mine.shared(theirFresh)
        val k = hkdf(secrets, sha(sized(first), sized(reply), sized(third)), LABEL.toByteArray(), 72)
        val code = java.lang.Long.remainderUnsigned(ByteBuffer.wrap(k, 64, 8).long, 1_000_000L).toString().padStart(6, '0')
        return Opened(
            Sealed(k.copyOfRange(0, 32), k.copyOfRange(32, 64)),
            code,
            m["id"].str() ?: "",
            m["name"].str() ?: "Your computer",
            b64(theirKey),
            third,
        )
    }
}
