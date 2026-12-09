package io.github.edwh.interestingrocks.alerts.platform

import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * The foreground service of type location (alerts.md 3.5). It is started only by the person: the plugin's `start` from the
 * visible app, or a tap on the "tap to resume" notice. Thin glue: step 1 of the lifecycle (`startForeground`, first and
 * always) is here, and everything after it is [ExploreController], which runs on the engine thread.
 *
 * After a kill the system restarts it with a null intent; after that, a restart of the phone or an update, it posts the
 * resume notice and stops again instead of exploring on its own.
 */
class ExploreService : Service(), ServiceHandle {
    private lateinit var rt: AlertRuntime

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        rt = AlertRuntime.get(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val controller = rt.controller
        controller.attach(this)
        val cmd = ExploreCommand.of(intent?.action)
        try {
            rt.seams.foreground.start(this, NotificationIds.STATUS, controller.foregroundNotification(), foregroundType())
        } catch (e: RuntimeException) {
            // ForegroundServiceStartNotAllowedException, SecurityException (location permission gone) or IllegalStateException.
            controller.foregroundRefused(permissionLost = e is SecurityException && !rt.permissions.fineLocation())
            return START_NOT_STICKY
        }
        rt.engineLoop.execute { controller.begin(cmd) }
        return if (cmd == ExploreCommand.STOP || cmd == ExploreCommand.RESTART) START_NOT_STICKY else START_STICKY
    }

    /** The swipe from Recents ends the WebView, not the engine: the service carries on (`stopWithTask="false"`). */
    override fun onTaskRemoved(rootIntent: Intent?) {
        rt.diag("task_removed")
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        rt.controller.onServiceDestroyed()
        super.onDestroy()
    }

    override fun leaveForeground() {
        stopForeground(STOP_FOREGROUND_REMOVE)
    }

    override fun end() {
        stopSelf()
    }

    private fun foregroundType(): Int = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
}
