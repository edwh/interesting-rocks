package io.github.edwh.interestingrocks.alerts.platform

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.graphics.Bitmap
import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.Policy
import io.github.edwh.interestingrocks.alerts.engine.StatusSituation
import java.util.concurrent.Executor

/** What `showAlert` did. */
enum class PostOutcome {
    /** Posted, and the channel is as it was created. */
    POSTED,

    /** Posted, but the person has turned the channel's sound or vibration down, so it will not buzz. */
    POSTED_SILENCED,

    /** Not posted: the app's notifications or the channel are switched off. */
    BLOCKED,
}

/**
 * Posts, updates and cancels the plugin's notifications (alerts.md 6). It builds each one with [NotificationFactory],
 * checks that notifications and the channel are allowed first, and queues the picture fetch on the picture pool after the
 * text notification is up. A finished fetch re-posts only if the same alert is still showing. It reads no clock and
 * keeps only a set of alert ids that were settled (cancelled or marked visited), so a late picture cannot bring one back.
 *
 * @param diag records a code in the diagnostics ring; never given a place or a position.
 */
class Notifier(
    private val context: Context,
    private val factory: NotificationFactory,
    private val channels: Channels,
    private val pictures: PictureSource<Bitmap>?,
    private val picturePool: Executor,
    /** The person's "Show place names on the lock screen": the summary and the Marked visited confirmation follow it too. */
    private val namesOnLockScreen: () -> Boolean = { true },
    private val diag: (String) -> Unit,
) {
    private val nm: NotificationManager get() = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    private val lock = Any()
    private val settled = HashSet<String>()
    private var summaryChannel = ChannelKey.BUZZ

    fun ensureChannels() = channels.ensure()

    fun health(): Map<ChannelKey, ChannelHealth> = ChannelKey.values().associateWith { channels.health(it) }

    // ---- alerts ----

    /** Posts the text notification for an alert, then queues its picture. Nothing is posted when notifications or the channel are off. */
    fun showAlert(post: AlertPost): PostOutcome {
        val key = Channels.keyFor(post.buzz)
        if (channels.health(key) == ChannelHealth.MISSING) channels.ensure()
        when (channels.health(key)) {
            ChannelHealth.BLOCKED -> {
                diag(if (nm.areNotificationsEnabled()) "channel_blocked" else "notifications_blocked")
                return PostOutcome.BLOCKED
            }
            ChannelHealth.SILENCED -> diag("channel_silenced")
            else -> Unit
        }
        val silenced = channels.health(key) == ChannelHealth.SILENCED
        synchronized(lock) {
            settled.remove(post.alertId)
            summaryChannel = key
        }
        nm.notify(NotificationIds.alertTag(post.alertId), NotificationIds.ALERT, factory.alert(post).build())
        refreshSummary(NotificationIds.alertTag(post.alertId) to post.model.title)
        queuePicture(post)
        return if (silenced) PostOutcome.POSTED_SILENCED else PostOutcome.POSTED
    }

    private fun queuePicture(post: AlertPost) {
        val source = pictures ?: return
        val m = post.model
        // With names off the lock screen the notification shows no picture (the picture would say which place it is).
        if (post.isUpdate || !post.showNamesOnLockScreen || m.kind != AlertKind.SINGLE || m.photo == null) return
        picturePool.execute { fetchAndUpdate(source, post) }
    }

    /** Runs on the picture pool. */
    private fun fetchAndUpdate(source: PictureSource<Bitmap>, post: AlertPost) {
        val result = try {
            source.fetch(post.model)
        } catch (e: Exception) {
            diag("picture_error")
            return
        }
        when (result) {
            is PictureResult.Failed -> diag(result.diagCode)
            is PictureResult.Skipped -> Unit
            is PictureResult.Ready -> synchronized(lock) {
                if (post.alertId in settled) return
                val tag = NotificationIds.alertTag(post.alertId)
                val showing = nm.activeNotifications.firstOrNull { it.tag == tag && it.id == NotificationIds.ALERT } ?: return
                if (showing.notification.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() != post.model.title) return
                nm.notify(tag, NotificationIds.ALERT, factory.alert(post.copy(picture = result.picture, isUpdate = true)).build())
            }
        }
    }

    /** "Marked visited" (alerts.md 7.2): the alert's notification is replaced by the quiet confirmation under the same tag and id. */
    fun confirmVisited(alertId: String, placeName: String?) {
        val tag = NotificationIds.alertTag(alertId)
        // With no name from the data, the alert's own title (the name, cut at 60 characters) says which place it was.
        val name = placeName
            ?: nm.activeNotifications.firstOrNull { it.tag == tag && it.id == NotificationIds.ALERT }
                ?.notification?.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()
            ?: ""
        synchronized(lock) { settled.add(alertId) }
        nm.notify(tag, NotificationIds.ALERT, factory.visitedConfirmation(alertId, name, namesOnLockScreen()).build())
        refreshSummary()
    }

    fun cancelAlert(alertId: String) {
        synchronized(lock) { settled.add(alertId) }
        nm.cancel(NotificationIds.alertTag(alertId), NotificationIds.ALERT)
        refreshSummary()
    }

    /** The group summary exists while two or more alerts (not confirmations) show, with one line for each of the first five. */
    private fun refreshSummary(justPosted: Pair<String, String>? = null) {
        val manager = nm
        val active = synchronized(lock) {
            manager.activeNotifications.filter { sbn ->
                val tag = sbn.tag
                sbn.id == NotificationIds.ALERT && tag != null && tag.startsWith(ALERT_TAG_PREFIX) && tag.removePrefix(ALERT_TAG_PREFIX) !in settled
            }.map { sbn -> sbn.tag!! to (sbn.notification.extras.getCharSequence(Notification.EXTRA_TITLE)?.toString() ?: "") }
        }
        // The system lists a post a moment after `notify` returns, so the alert just posted is counted here and not read back.
        val alerts = alertLines(active, justPosted)
        if (alerts.size < 2) {
            manager.cancel(NotificationIds.SUMMARY_TAG, NotificationIds.SUMMARY)
            return
        }
        manager.notify(NotificationIds.SUMMARY_TAG, NotificationIds.SUMMARY, factory.summary(alerts.map { it.second }, alerts.size, summaryChannel, namesOnLockScreen()).build())
    }

    // ---- the running notice ----

    fun statusText(s: StatusSituation): String = factory.statusText(s)

    /** The notice for `startForeground`. */
    fun statusNotification(text: String, startedMs: Long, locationOff: Boolean): Notification = factory.status(text, startedMs, locationOff).build()

    /** Replaces the running notice's text in place (the caller keeps to [StatusThrottle]). */
    fun updateStatus(text: String, startedMs: Long, locationOff: Boolean) {
        nm.notify(NotificationIds.STATUS, statusNotification(text, startedMs, locationOff))
    }

    // ---- the notices that need the person ----

    /** False when notifications are off and nothing was shown. */
    fun showResume(why: PauseWhy): Boolean = showAttention(NotificationIds.RESUME, factory.resume(why).build())

    fun cancelResume() = nm.cancel(NotificationIds.RESUME)

    /** One problem notice at a time: a new one replaces the last. False when notifications are off and nothing was shown. */
    fun showProblem(kind: ProblemKind): Boolean = showAttention(NotificationIds.PROBLEM, factory.problem(kind).build())

    fun cancelProblem() = nm.cancel(NotificationIds.PROBLEM)

    private fun showAttention(id: Int, n: Notification): Boolean {
        if (!nm.areNotificationsEnabled()) return false
        if (channels.health(ChannelKey.ATTENTION) == ChannelHealth.MISSING) channels.ensure()
        nm.notify(id, n)
        return true
    }

    /** Takes down the alerts and their summary: the person has just chosen not to have place names on the lock screen (I-83). */
    fun cancelAlerts() {
        val manager = nm
        for (sbn in manager.activeNotifications) {
            val tag = sbn.tag ?: continue
            if (tag.startsWith(ALERT_TAG_PREFIX) || tag == NotificationIds.SUMMARY_TAG) manager.cancel(tag, sbn.id)
        }
    }

    /** Removes every notification this plugin posted: alerts, the summary, the running notice, the resume prompt and the problem notice. */
    fun cancelAll() {
        val manager = nm
        for (sbn in manager.activeNotifications) {
            val tag = sbn.tag
            val ours = (tag == null && sbn.id in setOf(NotificationIds.STATUS, NotificationIds.RESUME, NotificationIds.PROBLEM)) ||
                (tag != null && (tag.startsWith(ALERT_TAG_PREFIX) || tag == NotificationIds.SUMMARY_TAG))
            if (ours) manager.cancel(tag, sbn.id)
        }
        synchronized(lock) { settled.clear() }
    }

    private companion object {
        const val ALERT_TAG_PREFIX = "alert-"
    }
}

/**
 * The alerts a group summary counts: the ones the system lists, and the one just posted when the system does not list it yet
 * (a post shows in `activeNotifications` a moment after `notify` returns), each as its tag and its title.
 */
internal fun alertLines(active: List<Pair<String, String>>, justPosted: Pair<String, String>?): List<Pair<String, String>> =
    if (justPosted == null || active.any { it.first == justPosted.first }) active else active + justPosted
