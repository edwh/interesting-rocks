package io.github.edwh.interestingrocks.alerts.platform

import android.app.Notification
import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import io.github.edwh.interestingrocks.alerts.R
import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.AlertModel
import io.github.edwh.interestingrocks.alerts.engine.BuzzStyle
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.StatusSituation
import io.github.edwh.interestingrocks.alerts.engine.Units

/** Everything the factory needs to build the notification of one alert. */
data class AlertPost(
    val alertId: String,
    val model: AlertModel,
    /** When the place was detected; shown as the notification's time. */
    val detectionWallMs: Long,
    val buzz: BuzzStyle,
    val showNamesOnLockScreen: Boolean,
    /** The picture, with its credit already drawn on it; used only when the model has a credit. */
    val picture: Bitmap? = null,
    /** True for the picture update and any other re-post: those alert only once. */
    val isUpdate: Boolean = false,
)

/** Why exploring is paused and waiting for a tap (alerts.md 6.3). */
enum class PauseWhy { RESTARTED, UPDATED, KILLED }

/** The problems that have a notice (alerts.md 6.3). `channel_blocked` shares the text of `notifications_blocked`. */
enum class ProblemKind(val wire: String) {
    LOCATION_OFF("location_off"),
    PERMISSION_LOCATION("permission_location"),
    DATA_MISSING("data_missing"),
    STOPPED_AUTO("stopped_auto"),
    NOTIFICATIONS_BLOCKED("notifications_blocked"),
    ;

    companion object {
        fun ofWire(s: String): ProblemKind? = when (s) {
            "channel_blocked" -> NOTIFICATIONS_BLOCKED
            else -> values().firstOrNull { it.wire == s }
        }
    }
}

/**
 * The pure builder: the engine's alert model (and the words of strings.xml) to `NotificationCompat.Builder`s. It posts
 * nothing and keeps no state, so a test reads every field of what it builds. Posting, the picture update and the
 * group summary's timing belong to the notifier that calls it.
 *
 * @param canResolve whether some app handles the intent; the default asks the package manager. When none handles a
 * `geo:` address, Directions opens this app on the place instead (alerts.md 6.4).
 */
class NotificationFactory(
    private val context: Context,
    private val sdkInt: Int = Build.VERSION.SDK_INT,
    private val canResolve: (Intent) -> Boolean = { intent -> context.packageManager.resolveActivity(intent, 0) != null },
) {
    private val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    private val accent: Int get() = ContextCompat.getColor(context, R.color.ir_notification_accent)

    // ---- an alert ----

    fun alert(post: AlertPost): NotificationCompat.Builder {
        val m = post.model
        val key = Channels.keyFor(post.buzz)
        val b = base(key, R.drawable.ic_stat_nearby)
            .setContentTitle(m.title)
            .setContentText(m.text)
            .setCategory(NotificationCompat.CATEGORY_RECOMMENDATION)
            .setAutoCancel(true)
            .setTimeoutAfter(Policy.notificationTimeoutMs)
            .setGroup(NotificationIds.GROUP_KEY)
            .setOnlyAlertOnce(post.isUpdate)
            .setAllowSystemGeneratedContextualActions(false)
            .setLocalOnly(true)
            .setWhen(post.detectionWallMs)
            .setShowWhen(true)
            .setContentIntent(tapIntent(post.alertId))
        if (post.showNamesOnLockScreen) {
            b.setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        } else {
            b.setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            b.setPublicVersion(publicVersion(key))
        }
        when (m.kind) {
            AlertKind.SINGLE -> {
                val picture = post.picture
                if (picture != null && m.credit != null) {
                    // No large icon at all (D-ALERT-10): the picture is the only image, with its credit in the summary line.
                    b.setStyle(
                        NotificationCompat.BigPictureStyle()
                            .bigPicture(picture)
                            .bigLargeIcon(null as Bitmap?)
                            .setSummaryText("${m.text}. ${m.credit}"),
                    )
                } else {
                    b.setStyle(NotificationCompat.BigTextStyle().bigText(m.bigText ?: m.text))
                }
                b.addAction(visitedAction(post.alertId))
                b.addAction(directionsAction(post))
                b.addAction(notNowAction(post.alertId))
            }
            AlertKind.CLUSTER -> {
                val style = NotificationCompat.InboxStyle()
                for (line in m.lines) style.addLine(line)
                m.more?.let { style.setSummaryText(it) }
                b.setStyle(style)
                b.addAction(notNowAction(post.alertId))
            }
        }
        return b
    }

    /** What a lock screen shows when the person chose not to show names on it. */
    private fun publicVersion(key: ChannelKey): Notification =
        base(key, R.drawable.ic_stat_nearby)
            .setContentTitle(context.getString(R.string.notify_lock_title))
            .setContentText(context.getString(R.string.notify_lock_text))
            .build()

    private fun visitedAction(alertId: String): NotificationCompat.Action =
        NotificationCompat.Action.Builder(0, context.getString(R.string.notify_act_visited), broadcast(Intents.ACTION_VISITED, Intents.actUri(alertId, Intents.WHAT_VISITED)))
            .setAuthenticationRequired(true)
            .setShowsUserInterface(false)
            .build()

    private fun notNowAction(alertId: String): NotificationCompat.Action =
        NotificationCompat.Action.Builder(0, context.getString(R.string.notify_act_not_now), broadcast(Intents.ACTION_NOT_NOW, Intents.actUri(alertId, Intents.WHAT_SNOOZE)))
            .setAuthenticationRequired(false)
            .setShowsUserInterface(false)
            .build()

    /** A geo view in a map app, or this app's own distance and bearing view when no app handles `geo:`. */
    private fun directionsAction(post: AlertPost): NotificationCompat.Action {
        val lead = post.model.places.first()
        val coords = "${degrees(lead.lat5)},${degrees(lead.lon5)}"
        val geo = Intent(Intent.ACTION_VIEW, Intents.parse("geo:$coords?q=$coords(${encodeLabel(lead.name)})")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val label = context.getString(R.string.notify_act_directions)
        val pi = if (canResolve(geo)) {
            PendingIntent.getActivity(context, 0, geo, flags)
        } else {
            val own = appIntent(post.alertId, Intents.navigateUri(post.alertId)).putExtra(Intents.EXTRA_NAVIGATE, true)
            PendingIntent.getActivity(context, 0, own, flags)
        }
        return NotificationCompat.Action.Builder(0, label, pi).setAuthenticationRequired(false).build()
    }

    // ---- the group summary and the confirmation ----

    /** The summary of two or more alerts showing: one line for each of the first five titles. Silent; the children alert. */
    fun summary(titles: List<String>, count: Int, channel: ChannelKey): NotificationCompat.Builder {
        val style = NotificationCompat.InboxStyle()
        for (t in titles.take(Policy.maxLines)) style.addLine(t)
        return base(channel, R.drawable.ic_stat_nearby)
            .setContentTitle(context.getString(R.string.notify_summary_title, count.toString()))
            .setStyle(style)
            .setGroup(NotificationIds.GROUP_KEY)
            .setGroupSummary(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .setAutoCancel(true)
            .setLocalOnly(true)
    }

    /** What replaces the alert after Mark visited (alerts.md 7.2): quiet, five seconds, no actions, a tap opens the place. */
    fun visitedConfirmation(alertId: String, placeName: String): NotificationCompat.Builder =
        base(ChannelKey.QUIET, R.drawable.ic_stat_nearby)
            .setContentTitle(context.getString(R.string.notify_visited_done_title))
            .setContentText(placeName)
            .setSilent(true)
            .setTimeoutAfter(Policy.confirmationTimeoutMs)
            .setAutoCancel(true)
            .setGroup(NotificationIds.GROUP_KEY)
            .setLocalOnly(true)
            .setContentIntent(tapIntent(alertId))

    // ---- the running notice ----

    /** The words of the running notice for a situation, from strings.xml (the engine's `Texts.statusText` says the same). */
    fun statusText(s: StatusSituation): String = when (s) {
        StatusSituation.Waiting -> context.getString(R.string.notify_status_waiting_fix)
        StatusSituation.LocationOff -> context.getString(R.string.notify_status_location_off)
        StatusSituation.BatterySaver -> context.getString(R.string.notify_status_battery_saver)
        is StatusSituation.Watching -> {
            val radius = context.getString(if (s.units == Units.MI) R.string.notify_status_radius_mi else R.string.notify_status_radius_km)
            when (s.places) {
                0 -> context.getString(R.string.notify_status_none, radius)
                1 -> context.getString(R.string.notify_status_watching_one, radius)
                else -> context.getString(R.string.notify_status_watching_other, s.places.toString(), radius)
            }
        }
    }

    /** The ongoing notice of the foreground service (id 1). `locationOff` makes a tap open the system's location settings. */
    fun status(text: String, startedMs: Long, locationOff: Boolean): NotificationCompat.Builder {
        val tap = if (locationOff) {
            PendingIntent.getActivity(context, 0, Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
        } else {
            tapIntent(STATUS_TAP_ID)
        }
        return base(ChannelKey.STATUS, R.drawable.ic_stat_explore)
            .setContentTitle(context.getString(R.string.notify_status_title))
            .setContentText(text)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setWhen(startedMs)
            .setShowWhen(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setContentIntent(tap)
            .addAction(
                NotificationCompat.Action.Builder(0, context.getString(R.string.notify_act_stop), broadcast(Intents.ACTION_STOP, Intents.svcUri("stop")))
                    .setAuthenticationRequired(false)
                    .setShowsUserInterface(false)
                    .build(),
            )
            .setDeleteIntent(broadcast(Intents.ACTION_STATUS_DISMISSED, Intents.svcUri("dismissed")))
    }

    // ---- the notices that need the person ----

    /** "Exploring paused": a tap starts the foreground service again (D-ALERT-06). */
    fun resume(why: PauseWhy): NotificationCompat.Builder {
        val reason = context.getString(
            when (why) {
                PauseWhy.RESTARTED -> R.string.notify_paused_why_restarted
                PauseWhy.UPDATED -> R.string.notify_paused_why_updated
                PauseWhy.KILLED -> R.string.notify_paused_why_killed
            },
        )
        val intent = Intent(Intents.ACTION_RESUME, Intents.parse(Intents.svcUri("resume"))).setComponent(ComponentName(context.packageName, Intents.SERVICE_CLASS))
        val pi = if (sdkInt >= Build.VERSION_CODES.O) {
            PendingIntent.getForegroundService(context, 0, intent, flags)
        } else {
            PendingIntent.getService(context, 0, intent, flags)
        }
        return base(ChannelKey.ATTENTION, R.drawable.ic_stat_explore)
            .setContentTitle(context.getString(R.string.notify_paused_title))
            .setContentText(context.getString(R.string.notify_paused_text, reason))
            .setAutoCancel(true)
            .setContentIntent(pi)
    }

    /** A problem notice (id 3). Location off opens the system's location settings; the others open the app on the problem. */
    fun problem(kind: ProblemKind): NotificationCompat.Builder {
        val (title, text) = when (kind) {
            ProblemKind.LOCATION_OFF -> R.string.notify_problem_location_off_title to R.string.notify_problem_location_off_text
            ProblemKind.PERMISSION_LOCATION -> R.string.notify_problem_permission_location_title to R.string.notify_problem_permission_location_text
            ProblemKind.DATA_MISSING -> R.string.notify_problem_data_missing_title to R.string.notify_problem_data_missing_text
            ProblemKind.STOPPED_AUTO -> R.string.notify_problem_stopped_auto_title to R.string.notify_problem_stopped_auto_text
            ProblemKind.NOTIFICATIONS_BLOCKED -> R.string.notify_problem_notifications_blocked_title to R.string.notify_problem_notifications_blocked_text
        }
        val tap = if (kind == ProblemKind.LOCATION_OFF) {
            PendingIntent.getActivity(context, 0, Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), flags)
        } else {
            tapIntent("problem-${kind.wire}")
        }
        return base(ChannelKey.ATTENTION, R.drawable.ic_stat_explore)
            .setContentTitle(context.getString(title))
            .setContentText(context.getString(text))
            .setAutoCancel(true)
            .setContentIntent(tap)
    }

    // ---- shared parts ----

    /** The parts every notification has: channel, icon, accent and, below Android 8 which has no channels, the priority and buzz. */
    private fun base(key: ChannelKey, icon: Int): NotificationCompat.Builder {
        val b = NotificationCompat.Builder(context, Channels.idOf(key))
            .setSmallIcon(icon)
            .setColor(accent)
        if (!Channels.hasChannels(sdkInt)) {
            b.setPriority(Channels.legacyPriority(key))
            if (Channels.legacyVibrates(key)) b.setVibrate(Policy.buzzPattern)
            if (Channels.legacySound(key)) b.setSound(Channels.defaultSound())
        }
        return b
    }

    private fun appIntent(tapId: String, uri: String): Intent =
        Intent(Intent.ACTION_VIEW, Intents.parse(uri))
            .setComponent(ComponentName(context.packageName, Intents.ACTIVITY_CLASS))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(Intents.EXTRA_TAP_ID, tapId)

    /** The tap on a notification: the app's activity started directly, with no trampoline. */
    private fun tapIntent(tapId: String): PendingIntent = PendingIntent.getActivity(context, 0, appIntent(tapId, Intents.tapUri(tapId)), flags)

    private fun broadcast(action: String, uri: String): PendingIntent {
        val i = Intent(action, Intents.parse(uri)).setComponent(ComponentName(context.packageName, Intents.RECEIVER_CLASS))
        return PendingIntent.getBroadcast(context, 0, i, flags)
    }

    companion object {
        const val STATUS_TAP_ID = "status"

        /** Degrees with five decimals from a whole number of 1e-5 degrees, with no floating point and no locale. */
        internal fun degrees(e5: Int): String {
            val sign = if (e5 < 0) "-" else ""
            val a = Math.abs(e5.toLong())
            return "$sign${a / 100_000}.${(a % 100_000).toString().padStart(5, '0')}"
        }

        /** Percent-encodes a label for the `q=` part of a geo address, parentheses included (they close the label). */
        internal fun encodeLabel(name: String): String =
            android.net.Uri.encode(name).replace("(", "%28").replace(")", "%29")
    }
}
