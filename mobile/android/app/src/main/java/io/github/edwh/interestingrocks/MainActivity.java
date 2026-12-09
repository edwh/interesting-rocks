package io.github.edwh.interestingrocks;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // The advertising plugin, in the builds that carry the kit (AdsKit in src/withAds; nothing in src/noAds).
        AdsKit.register(this);
        super.onCreate(savedInstanceState);
    }
}
