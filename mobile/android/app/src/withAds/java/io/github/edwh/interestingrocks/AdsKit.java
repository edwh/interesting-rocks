package io.github.edwh.interestingrocks;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.community.admob.AdMob;

/**
 * A build with the advertising kit (app/build.gradle; decision I-38). The plugin is outside Capacitor's generated
 * plugin list (capacitor.config.ts), so it is registered here, before the bridge starts.
 */
final class AdsKit {
    private AdsKit() {}

    static void register(BridgeActivity activity) {
        activity.registerPlugin(AdMob.class);
    }
}
