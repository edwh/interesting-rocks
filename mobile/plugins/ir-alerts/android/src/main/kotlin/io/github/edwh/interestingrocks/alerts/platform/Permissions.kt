package io.github.edwh.interestingrocks.alerts.platform

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat

/** What `checkPermissions` answers (core's `AlertPermissionStatus`). */
data class PermissionState(
    val notifications: PermissionValue,
    val location: LocationValue,
    val locationServices: Boolean,
    val channels: Map<ChannelKey, ChannelHealth>,
)

/**
 * What the phone says of the permissions, and the `asked_<name>` marks in `meta` that tell "never asked" from "refused for
 * good" (alerts.md 8.1). The marks are set when the plugin makes a request and whenever it sees the permission held.
 */
class PermissionProbe(private val context: Context, private val store: AlertStore, private val sdkInt: Int = Build.VERSION.SDK_INT) {
    fun fineLocation(): Boolean = held(Manifest.permission.ACCESS_FINE_LOCATION)

    fun coarseLocation(): Boolean = held(Manifest.permission.ACCESS_COARSE_LOCATION)

    private fun held(permission: String) = ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED

    /** Whether notifications of this app can be shown at all (the permission on Android 13 and later, and the app's switch). */
    fun notificationsEnabled(): Boolean = NotificationManagerCompat.from(context).areNotificationsEnabled()

    fun locationServicesOn(): Boolean {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        return LocationManagerCompat.isLocationEnabled(lm)
    }

    fun asked(name: String): Boolean = store.getMeta("asked_$name") == "1"

    fun markAsked(name: String) {
        if (!asked(name)) store.putMeta("asked_$name", "1")
    }

    /**
     * The state the page derives its set-up screen from. `rationale` says whether the system would explain before asking
     * again for a permission (needs an activity, which only the plugin has).
     */
    fun state(channels: Map<ChannelKey, ChannelHealth>, rationale: (String) -> Boolean): PermissionState {
        val fine = fineLocation()
        val coarse = coarseLocation()
        if (fine || coarse) markAsked(LOCATION)
        val loc = PermissionRules.location(
            fine,
            coarse,
            asked(LOCATION),
            rationale(Manifest.permission.ACCESS_FINE_LOCATION) || rationale(Manifest.permission.ACCESS_COARSE_LOCATION),
        )
        val enabled = notificationsEnabled()
        val notifications = if (sdkInt >= PermissionRequests.NOTIFICATION_PERMISSION_SDK) {
            val postHeld = held(Manifest.permission.POST_NOTIFICATIONS)
            if (postHeld) markAsked(NOTIFICATIONS)
            if (postHeld && enabled) PermissionValue.GRANTED else PermissionRules.value(false, asked(NOTIFICATIONS), rationale(Manifest.permission.POST_NOTIFICATIONS))
        } else {
            PermissionRules.legacyNotifications(enabled)
        }
        return PermissionState(notifications, loc, locationServicesOn(), channels)
    }

    companion object {
        const val LOCATION = "location"
        const val NOTIFICATIONS = "notifications"
    }
}

/** The phone's settings screens the page can send the person to (`openSettings`, alerts.md 2.2). */
object SettingsIntents {
    /** Null for an unknown target. The caller starts it as a new task. */
    fun build(target: String, channel: ChannelKey?, packageName: String, sdkInt: Int = Build.VERSION.SDK_INT): Intent? {
        val i = when (target) {
            "app" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
            "notifications" -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
            "channel" ->
                if (channel != null && Channels.hasChannels(sdkInt)) {
                    Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                        .putExtra(Settings.EXTRA_CHANNEL_ID, Channels.idOf(channel))
                } else {
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                }
            "location" -> Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
            "battery" -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
            else -> return null
        }
        return i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    }

    /** The app's own settings page, which every phone has: where a battery or channel screen is missing. */
    fun appDetails(packageName: String): Intent = build("app", null, packageName)!!
}
