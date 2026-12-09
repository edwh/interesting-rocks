package io.github.edwh.interestingrocks.alerts.platform

import android.os.Looper
import io.github.edwh.interestingrocks.alerts.engine.Fix
import io.github.edwh.interestingrocks.alerts.engine.RequestPlan

/** A scheduler that runs a task only when a test moves its clock past the task's time. No sleeps. */
class ManualScheduler : Scheduler {
    private class Task(val atMs: Long, val run: Runnable, var cancelled: Boolean = false)

    private val tasks = ArrayList<Task>()
    var nowMs: Long = 0
        private set

    val pending: Int get() = tasks.count { !it.cancelled }

    override fun after(delayMs: Long, task: Runnable): Cancellable {
        val t = Task(nowMs + delayMs, task)
        tasks.add(t)
        return Cancellable { t.cancelled = true }
    }

    /** Runs, in time order, every task that falls due within `ms` from now; tasks added meanwhile that fall due run too. */
    fun advance(ms: Long) {
        val end = nowMs + ms
        while (true) {
            val next = tasks.filter { !it.cancelled && it.atMs <= end }.minByOrNull { it.atMs } ?: break
            tasks.remove(next)
            nowMs = maxOf(nowMs, next.atMs)
            next.run.run()
        }
        nowMs = end
    }
}

/** A clock a test sets by hand. */
class FakeClock(var wall: Long = 1_800_000_000_000L, var elapsed: Long = 1_000_000L, var offsetMin: Int = 0) : PlatformClock {
    override fun wallMs() = wall

    override fun elapsedMs() = elapsed

    override fun utcOffsetMin(wallMs: Long) = offsetMin

    fun advance(ms: Long) {
        wall += ms
        elapsed += ms
    }
}

/** A location source that records what the service asked of it and lets a test deliver positions. */
class FakeLocationSource : LocationSource {
    var started = 0
    var stopped = 0
    var failWith: RuntimeException? = null
    val plans = ArrayList<RequestPlan>()
    private var sink: ((Fix) -> Unit)? = null
    private var availability: ((Boolean) -> Unit)? = null
    val active: Boolean get() = sink != null

    override fun start(plan: RequestPlan, sink: (Fix) -> Unit, onAvailability: (Boolean) -> Unit) {
        failWith?.let { throw it }
        started++
        plans.add(plan)
        this.sink = sink
        this.availability = onAvailability
    }

    override fun update(plan: RequestPlan) {
        if (sink != null) plans.add(plan)
    }

    override fun stop() {
        if (sink != null) stopped++
        sink = null
        availability = null
    }

    fun deliver(f: Fix) {
        sink?.invoke(f)
    }

    fun availability(on: Boolean) {
        availability?.invoke(on)
    }
}

/** The engine thread in a test: every task runs at once, on the caller's thread, and the looper is the main one. */
class InlineEngineLoop : EngineLoop {
    override val looper: Looper get() = Looper.getMainLooper()

    override fun execute(command: Runnable) = command.run()
}
