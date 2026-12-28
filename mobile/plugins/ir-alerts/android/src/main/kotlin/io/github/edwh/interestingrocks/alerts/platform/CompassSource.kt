package io.github.edwh.interestingrocks.alerts.platform

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/**
 * The phone's compass for Which way? (D-ARCH-07): the rotation vector, else the geomagnetic rotation vector, else the
 * accelerometer with the magnetometer. The sensors are on only while the page has asked for the compass and the app is
 * on screen, since they cost battery. Ten readings a second go to [emit], the last one repeated while the phone is
 * still (the page drops a reading older than two seconds), until no sensor has spoken for [STALE_MS].
 */
class CompassSource(
    context: Context,
    /** Display.getRotation() of the screen the app is drawn on, 0 to 3. */
    private val displayRotation: () -> Int,
    private val emit: (deg: Double, accuracy: String) -> Unit,
) : SensorEventListener {
    private val sensors = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager?
    private val main = Handler(Looper.getMainLooper())
    private var wanted = false
    private var visible = true
    private var registered = false

    private val rotation = FloatArray(9)
    private val gravity = FloatArray(3)
    private val field = FloatArray(3)
    private var haveGravity = false
    private var haveField = false
    private var status = 3
    /** The rotation vector's own estimate of its error, in radians; null when the phone gives none. */
    private var errorRad: Float? = null
    private var lastDeg: Double? = null
    private var lastEventAt = 0L

    private val tick = object : Runnable {
        override fun run() {
            val deg = lastDeg
            if (deg != null && SystemClock.elapsedRealtime() - lastEventAt < STALE_MS) emit(deg, CompassMath.accuracy(status, errorRad))
            if (registered) main.postDelayed(this, EVERY_MS)
        }
    }

    /** Which sensors there are: what start() would use, or null for none. */
    fun kind(): String? = when {
        sensors == null -> null
        sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) != null -> "rotation"
        sensors.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR) != null -> "geomagnetic"
        sensors.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) != null && sensors.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD) != null -> "accel+magnet"
        else -> null
    }

    /** The page wants the compass. True when the phone has sensors for it. */
    fun start(): Boolean {
        wanted = true
        update()
        return kind() != null
    }

    fun stop() {
        wanted = false
        update()
    }

    /** The app went off screen or came back. */
    fun setVisible(on: Boolean) {
        visible = on
        update()
    }

    private fun update() {
        val on = wanted && visible
        if (on == registered) return
        val sm = sensors ?: return
        if (on) {
            val delay = SensorManager.SENSOR_DELAY_UI
            registered = when (kind()) {
                "rotation" -> sm.registerListener(this, sm.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR), delay)
                "geomagnetic" -> sm.registerListener(this, sm.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR), delay)
                "accel+magnet" -> {
                    val a = sm.registerListener(this, sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER), delay)
                    val m = sm.registerListener(this, sm.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD), delay)
                    a || m
                }
                else -> false
            }
            if (registered) main.postDelayed(tick, EVERY_MS)
        } else {
            sm.unregisterListener(this)
            main.removeCallbacks(tick)
            registered = false
            haveGravity = false
            haveField = false
            lastDeg = null
        }
    }

    override fun onSensorChanged(e: SensorEvent) {
        when (e.sensor.type) {
            Sensor.TYPE_ROTATION_VECTOR, Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR -> {
                SensorManager.getRotationMatrixFromVector(rotation, e.values)
                status = e.accuracy
                errorRad = e.values.getOrNull(4)?.takeIf { it >= 0f }
                reading()
            }
            Sensor.TYPE_ACCELEROMETER -> {
                System.arraycopy(e.values, 0, gravity, 0, 3)
                haveGravity = true
                if (haveField && SensorManager.getRotationMatrix(rotation, null, gravity, field)) reading()
            }
            Sensor.TYPE_MAGNETIC_FIELD -> {
                System.arraycopy(e.values, 0, field, 0, 3)
                haveField = true
                status = e.accuracy
                if (haveGravity && SensorManager.getRotationMatrix(rotation, null, gravity, field)) reading()
            }
        }
    }

    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) {
        if (sensor.type != Sensor.TYPE_ACCELEROMETER) status = accuracy
    }

    private fun reading() {
        val deg = CompassMath.heading(rotation, runCatching(displayRotation).getOrDefault(0)) ?: return
        lastDeg = deg
        lastEventAt = SystemClock.elapsedRealtime()
    }

    companion object {
        const val EVERY_MS = 100L
        const val STALE_MS = 30_000L
    }
}
