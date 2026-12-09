package io.github.edwh.interestingrocks.alerts.debug

import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Test

/**
 * The release variant has no debug hooks (alerts.md 11): the flag is false and the receiver class is not there at all. Run with
 * `:ir-alerts:testReleaseUnitTest`; this source set is not compiled into the debug variant's tests.
 */
class ReleaseVariantHasNoDebugHooksTest {
    @Test
    fun `JV-RELEASE-01 the debug flag is false in the release variant REQ-12`() {
        assertFalse(DebugBuild.ENABLED)
    }

    @Test
    fun `JV-RELEASE-02 the debug receiver class does not exist in the release variant REQ-12`() {
        try {
            Class.forName("io.github.edwh.interestingrocks.alerts.debug.DebugReceiver")
            fail("DebugReceiver is present in the release variant")
        } catch (e: ClassNotFoundException) {
            // expected
        }
    }
}
