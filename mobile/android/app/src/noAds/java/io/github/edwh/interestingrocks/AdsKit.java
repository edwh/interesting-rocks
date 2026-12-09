package io.github.edwh.interestingrocks;

import com.getcapacitor.BridgeActivity;

/**
 * A release build without the advertising kit (IR_ADMOB_APP_ID not set; app/build.gradle, decision I-38): there is no
 * plugin to register, and the web side finds none (its slot shows the owner's own advertisements or the placeholder).
 */
final class AdsKit {
    private AdsKit() {}

    static void register(BridgeActivity activity) {
        // nothing: this build has no advertising kit
    }
}
