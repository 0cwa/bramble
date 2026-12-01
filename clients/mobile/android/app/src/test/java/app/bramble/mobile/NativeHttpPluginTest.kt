package app.bramble.mobile

import java.net.SocketTimeoutException
import java.net.UnknownServiceException
import java.security.cert.CertPathValidatorException
import java.security.cert.CertificateException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// #123: DuckDuckGo answers OkHttp's default User-Agent with a bare 403, so the native transport
// names Bramble instead, unless a request set its own.
class NativeHttpPluginTest {

    private val ours = "Bramble/0.23.0 (Android)"

    @Test
    fun aRequestWithoutAUserAgentGetsBrambles() {
        val headers = withUserAgent(mapOf("Authorization" to "Bearer k"), ours)
        assertEquals(mapOf("Authorization" to "Bearer k", "User-Agent" to ours), headers)
    }

    @Test
    fun aRequestsOwnUserAgentIsKeptWhateverItsCase() {
        val own = mapOf("user-agent" to "Something/1")
        assertEquals(own, withUserAgent(own, ours))
    }

    // #296: failures no retry fixes are named, so the mailbox says why instead of "can't reach".
    @Test
    fun cleartextThePolicyForbidsNeedsHttps() {
        val e = UnknownServiceException(
            "CLEARTEXT communication to nas.lan not permitted by network security policy",
        )
        assertEquals("https_required", refusal(e))
    }

    @Test
    fun aCertificateThisDeviceDoesNotTrustIsNamed() {
        val untrusted = SSLHandshakeException("Trust anchor for certification path not found.")
        untrusted.initCause(CertificateException(CertPathValidatorException("Trust anchor")))
        assertEquals("untrusted_certificate", refusal(untrusted))
        assertEquals("untrusted_certificate", refusal(SSLPeerUnverifiedException("Hostname nas.lan not verified")))
    }

    @Test
    fun otherFailuresAreLeftToRetry() {
        assertNull(refusal(SocketTimeoutException("timeout")))
        assertNull(refusal(UnknownServiceException("Unable to find acceptable protocols.")))
        assertNull(refusal(SSLHandshakeException("Connection reset by peer")))
    }
}
