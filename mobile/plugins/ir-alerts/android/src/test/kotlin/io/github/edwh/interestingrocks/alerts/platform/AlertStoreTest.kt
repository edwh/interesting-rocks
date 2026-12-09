package io.github.edwh.interestingrocks.alerts.platform

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import io.github.edwh.interestingrocks.alerts.engine.AlertKind
import io.github.edwh.interestingrocks.alerts.engine.AlertPlace
import io.github.edwh.interestingrocks.alerts.engine.EngineState
import io.github.edwh.interestingrocks.alerts.engine.StateOp
import io.github.edwh.interestingrocks.alerts.engine.StateOps
import io.github.edwh.interestingrocks.alerts.engine.Units
import io.github.edwh.interestingrocks.alerts.engine.Texts
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

class InjectedDeath(point: String) : RuntimeException("injected death at $point")

/** The native store over the platform's own SQLite (alerts.md section 10), on Robolectric's real SQLite. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AlertStoreTest {
    private lateinit var context: Context
    private val open = ArrayList<AlertStore>()

    @Before
    fun setUp() {
        context = ApplicationProvider.getApplicationContext()
        context.deleteDatabase(AlertStore.DB_NAME)
    }

    @After
    fun tearDown() {
        open.forEach { it.close() }
    }

    private fun store(hook: StoreHook? = null, migrations: List<List<String>> = Migrations.ALL): AlertStore =
        AlertStore(context, migrations = migrations, hook = hook).also { open.add(it) }

    /** What a process death looks like to the next start: the old handle is dropped, a new store opens the same file. */
    private fun reopen(old: AlertStore): AlertStore {
        old.close()
        return store()
    }

    private fun die(at: String) = StoreHook { point -> if (point == at) throw InjectedDeath(point) }

    private fun place(id: String, name: String = id) = AlertPlace(id, name, "wells", "Holy wells", null, 90, 45, 5_000_000, -100_000, false, false)

    private fun single(id: String = "well-a") = Texts.buildAlertModel(listOf(place(id)), Units.MI, null, true)

    private fun cluster(vararg ids: String) = Texts.buildAlertModel(ids.map { place(it) }, Units.MI, null, true)

    private fun count(s: AlertStore, table: String): Int =
        s.readableDatabase.rawQuery("SELECT COUNT(*) FROM $table", null).use { it.moveToFirst(); it.getInt(0) }

    private fun fire(id: String, firedMs: Long = 1000, rearm: Long = 2000) = StateOp.Fire(id, firedMs, rearm, 5_000_000, -100_000, 100)

    // ---- schema and migrations ----

    @Test
    fun `RB-STORE-01 a new database has the tables of section 10, user_version 2 and write-ahead logging REQ-12`() {
        val s = store()
        val db = s.readableDatabase
        val tables = db.rawQuery("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE 'android_%'", null)
            .use { c -> generateSequence { if (c.moveToNext()) c.getString(0) else null }.toSet() }
        assertEquals(setOf("meta", "fired", "alert_log", "marks", "alerts", "outbox", "diag"), tables)
        assertEquals(2, db.version)
        assertTrue(db.isWriteAheadLoggingEnabled)
    }

    @Test
    fun `RB-STORE-02 the database file is ir-alerts db in the app database folder REQ-12`() {
        store().readableDatabase
        assertEquals("ir-alerts.db", AlertStore.DB_NAME)
        assertTrue(context.getDatabasePath("ir-alerts.db").isFile)
    }

    @Test
    fun `RB-STORE-03 migrations are forward only numbered steps and a further step runs once and keeps the rows REQ-12`() {
        val v1 = store()
        v1.putMeta("settings_json", "{}")
        v1.applyOps(listOf(fire("a")))
        v1.close()
        val step2 = listOf("ALTER TABLE fired ADD COLUMN note TEXT", "CREATE TABLE extra(k TEXT PRIMARY KEY)")
        val v2 = store(migrations = Migrations.ALL + listOf(step2))
        assertEquals(Migrations.ALL.size + 1, v2.readableDatabase.version)
        assertEquals("{}", v2.getMeta("settings_json"))
        assertEquals(listOf("a"), v2.loadEngineState().fired.map { it.placeId })
        assertEquals(0, count(v2, "extra"))
    }

    @Test
    fun `RB-STORE-04 a failing migration step rolls the whole upgrade back and keeps the version before it REQ-12`() {
        val v1 = store()
        v1.putMeta("k", "v")
        v1.close()
        val bad = listOf("CREATE TABLE ok_table(k TEXT)", "THIS IS NOT SQL")
        val broken = store(migrations = Migrations.ALL + listOf(bad))
        assertThrows(Exception::class.java) { broken.writableDatabase }
        broken.close()
        val again = store()
        assertEquals(Migrations.ALL.size, again.readableDatabase.version)
        assertEquals("v", again.getMeta("k"))
        val tables = again.readableDatabase.rawQuery("SELECT name FROM sqlite_master WHERE name = 'ok_table'", null).use { it.count }
        assertEquals(0, tables)
    }

    // ---- meta ----

    @Test
    fun `RB-STORE-05 meta values are read back, replaced and deleted REQ-12`() {
        val s = store()
        assertNull(s.getMeta("explore_state"))
        s.putMeta("explore_state", "running")
        assertEquals("running", s.getMeta("explore_state"))
        s.putMeta("explore_state", "paused")
        assertEquals("paused", s.getMeta("explore_state"))
        s.deleteMeta("explore_state")
        assertNull(s.getMeta("explore_state"))
    }

    @Test
    fun `RB-STORE-06 putMetaAll is one transaction so a death part way leaves none of the values REQ-12`() {
        val s = store(die("meta.before_commit"))
        assertThrows(InjectedDeath::class.java) { s.putMetaAll(mapOf("points_path" to "/a", "places_path" to "/b", "data_version" to "v1")) }
        val s2 = reopen(s)
        assertNull(s2.getMeta("points_path"))
        assertNull(s2.getMeta("places_path"))
        s2.putMetaAll(mapOf("points_path" to "/a", "places_path" to "/b"))
        assertEquals("/b", reopen(s2).getMeta("places_path"))
    }

    // ---- state operations ----

    private fun sameAsEngine(ops: List<StateOp>) {
        open.forEach { it.close() }
        context.deleteDatabase(AlertStore.DB_NAME)
        val s = store()
        s.applyOps(ops)
        val mem = EngineState()
        StateOps.applyOps(mem, ops)
        assertEquals(StateOps.toPersisted(mem), s.loadEngineState())
    }

    @Test
    fun `RB-STORE-07 applyOps gives the state the engine's own StateOps gives, for each operation and for a mixed list REQ-12`() {
        sameAsEngine(listOf(fire("b"), fire("a")))
        sameAsEngine(listOf(fire("a"), StateOp.Left("a")))
        sameAsEngine(listOf(fire("a"), StateOp.Left("a"), StateOp.Rearm("a", 9999)))
        sameAsEngine(listOf(fire("a"), StateOp.Forget("a"), fire("b")))
        sameAsEngine(listOf(StateOp.Left("never-told"), StateOp.Rearm("never-told", 5), StateOp.Forget("never-told")))
        sameAsEngine(listOf(StateOp.Log(300), StateOp.Log(100), StateOp.Log(200), StateOp.Log(200)))
        sameAsEngine(listOf(StateOp.Log(300), StateOp.Log(100), StateOp.Log(200), StateOp.PruneLog(200)))
        sameAsEngine(listOf(fire("a"), StateOp.Left("a"), fire("a", 5000, 6000)))
    }

    @Test
    fun `RB-STORE-08 applying the same operations again changes nothing REQ-12`() {
        val ops = listOf(fire("a"), StateOp.Left("a"), StateOp.Rearm("a", 77), StateOp.Log(10), StateOp.Log(20), StateOp.PruneLog(15), fire("c"), StateOp.Forget("c"))
        val s = store()
        s.applyOps(ops)
        val once = s.loadEngineState()
        s.applyOps(ops)
        assertEquals(once, s.loadEngineState())
    }

    @Test
    fun `RB-STORE-09 firing a place that was told and has left makes it told and inside again REQ-12`() {
        val s = store()
        s.applyOps(listOf(fire("a", 1, 2), StateOp.Left("a")))
        assertTrue(s.loadEngineState().fired.single().left)
        s.applyOps(listOf(fire("a", 10, 20)))
        val e = s.loadEngineState().fired.single()
        assertFalse(e.left)
        assertEquals(10L, e.firedMs)
        assertEquals(20L, e.rearmMs)
    }

    @Test
    fun `RB-STORE-10 applyOps is one transaction so a death after some operations leaves none of them REQ-12`() {
        val s = store(die("ops.before_commit"))
        assertThrows(InjectedDeath::class.java) { s.applyOps(listOf(fire("a"), fire("b"), StateOp.Log(5))) }
        val s2 = reopen(s)
        assertEquals(0, s2.loadEngineState().fired.size)
        assertEquals(0, s2.loadEngineState().alertLog.size)
    }

    @Test
    fun `RB-STORE-11 loadEngineState lists entries by place id and the alert log in ascending time REQ-12`() {
        val s = store()
        s.applyOps(listOf(fire("zebra"), fire("apple"), StateOp.Log(30), StateOp.Log(10), StateOp.Log(20)))
        val st = s.loadEngineState()
        assertEquals(listOf("apple", "zebra"), st.fired.map { it.placeId })
        assertEquals(listOf(10L, 20L, 30L), st.alertLog)
        assertEquals(5_000_000, st.fired[0].lat5)
        assertEquals(-100_000, st.fired[0].lon5)
        assertEquals(100, st.fired[0].radiusM)
    }

    // ---- marks ----

    @Test
    fun `RB-STORE-12 setMarks add, remove and replace change only the sets named and return the counts REQ-12`() {
        val s = store()
        assertEquals(MarkCounts(2, 1, 0), s.setMarks(MarksChange(add = MarkSets(visited = listOf("a", "b"), wanted = listOf("a")))))
        assertEquals(MarkCounts(1, 1, 1), s.setMarks(MarksChange(add = MarkSets(hidden = listOf("c")), remove = MarkSets(visited = listOf("a")))))
        assertEquals(MarkCounts(2, 1, 1), s.setMarks(MarksChange(replace = MarkSets(visited = listOf("x", "y")))))
        val ids = s.markIds()
        assertEquals(listOf("x", "y"), ids.visited.sorted())
        assertEquals(listOf("a"), ids.wanted)
        assertEquals(listOf("c"), ids.hidden)
    }

    @Test
    fun `RB-STORE-13 one place can hold all three marks and loses its row when none is left REQ-12`() {
        val s = store()
        s.setMarks(MarksChange(add = MarkSets(visited = listOf("a"), wanted = listOf("a"), hidden = listOf("a"))))
        assertEquals(1, count(s, "marks"))
        assertEquals(7, s.readableDatabase.rawQuery("SELECT bits FROM marks WHERE place_id = 'a'", null).use { it.moveToFirst(); it.getInt(0) })
        s.setMarks(MarksChange(remove = MarkSets(visited = listOf("a"), wanted = listOf("a"), hidden = listOf("a"))))
        assertEquals(0, count(s, "marks"))
    }

    @Test
    fun `RB-STORE-14 replace keeps a visited mark that still has an unacknowledged outbox row REQ-12`() {
        val s = store()
        s.recordAlert("aaaaaaaa", single("w1"), 1000)
        assertTrue(s.visit("aaaaaaaa", "w1", null, 1500, "row-1", 1500) is VisitResult.Recorded)
        s.setMarks(MarksChange(replace = MarkSets(visited = listOf("other"), wanted = emptyList(), hidden = emptyList())))
        assertEquals(setOf("other", "w1"), s.markIds().visited.toSet())
        s.ack(listOf("row-1"))
        s.setMarks(MarksChange(replace = MarkSets(visited = listOf("other"))))
        assertEquals(listOf("other"), s.markIds().visited)
    }

    @Test
    fun `RB-STORE-15 replace with a long list writes every id once and the death of a replace leaves the old marks REQ-12`() {
        val s = store(die("marks.before_commit"))
        val first = (1..2000).map { "p$it" }
        assertThrows(InjectedDeath::class.java) { s.setMarks(MarksChange(replace = MarkSets(visited = first))) }
        val s2 = reopen(s)
        assertEquals(0, s2.markCounts().visited)
        assertEquals(MarkCounts(2000, 0, 0), s2.setMarks(MarksChange(replace = MarkSets(visited = first + first))))
        assertEquals(MarkCounts(2000, 0, 0), reopen(s2).markCounts())
    }

    // ---- alerts ----

    @Test
    fun `RB-STORE-16 recordAlert stores the kind and the place ids lead first, with the operations in the same transaction REQ-12`() {
        val s = store()
        s.recordAlert("1a2b3c4d", cluster("w1", "w2", "w3"), 5000, listOf(fire("w1"), fire("w2"), fire("w3"), StateOp.Log(5000)))
        val row = s.getAlert("1a2b3c4d")
        assertNotNull(row)
        assertEquals(AlertKind.CLUSTER, row!!.kind)
        assertEquals(listOf("w1", "w2", "w3"), row.placeIds)
        assertEquals(5000L, row.createdMs)
        assertNull(row.tappedMs)
        assertFalse(row.consumed)
        assertEquals(3, s.loadEngineState().fired.size)
        assertEquals(listOf(5000L), s.loadEngineState().alertLog)
        assertEquals("5000", s.getMeta("last_alert_ms"))
    }

    @Test
    fun `RB-STORE-17 a death while recording an alert leaves no alert row, no told place and no last alert time REQ-12`() {
        val s = store(die("alert.before_commit"))
        assertThrows(InjectedDeath::class.java) { s.recordAlert("1a2b3c4d", single(), 5000, listOf(fire("well-a"), StateOp.Log(5000))) }
        val s2 = reopen(s)
        assertNull(s2.getAlert("1a2b3c4d"))
        assertEquals(0, s2.loadEngineState().fired.size)
        assertNull(s2.getMeta("last_alert_ms"))
    }

    @Test
    fun `RB-STORE-18 a missing alert is null and an old alert is removed by pruneAlerts after 7 days REQ-12`() {
        val s = store()
        assertNull(s.getAlert("nope0000"))
        s.recordAlert("00000001", single(), 1_000)
        s.recordAlert("00000002", single(), 1_000 + AlertStore.ALERT_EXPIRY_MS)
        assertEquals(1, s.pruneAlerts(1_000 + AlertStore.ALERT_EXPIRY_MS + 1))
        assertNull(s.getAlert("00000001"))
        assertNotNull(s.getAlert("00000002"))
    }

    // ---- Mark visited ----

    @Test
    fun `RB-STORE-19 visit writes the outbox row and the visited mark and reports one pending row REQ-12`() {
        val s = store()
        s.recordAlert("aaaaaaaa", single("w1"), 1000)
        val snap = VisitSnapshot("Well", "wells", 5_000_000, -100_000)
        assertEquals(VisitResult.Recorded(1), s.visit("aaaaaaaa", "w1", snap, 2000, "11111111-1111-4111-8111-111111111111", 2000))
        val drained = s.drain(100)
        assertEquals(1, drained.rows.size)
        val r = drained.rows[0]
        assertEquals("11111111-1111-4111-8111-111111111111", r.id)
        assertEquals("aaaaaaaa", r.alertId)
        assertEquals("w1", r.placeId)
        assertEquals(2000L, r.atMs)
        assertEquals(snap, r.snapshot)
        assertEquals(listOf("w1"), s.markIds().visited)
    }

    @Test
    fun `RB-STORE-20 a second tap on the same alert and place changes nothing REQ-12`() {
        val s = store()
        s.recordAlert("aaaaaaaa", single("w1"), 1000)
        s.visit("aaaaaaaa", "w1", null, 2000, "row-1", 2000)
        assertEquals(VisitResult.AlreadyRecorded(1), s.visit("aaaaaaaa", "w1", null, 3000, "row-2", 3000))
        assertEquals(1, count(s, "outbox"))
        assertEquals("row-1", s.drain(10).rows[0].id)
    }

    @Test
    fun `RB-STORE-21 an unknown alert, an expired alert and a place the alert does not hold write nothing REQ-12`() {
        val s = store()
        s.recordAlert("aaaaaaaa", single("w1"), 1000)
        assertEquals(VisitResult.AlertMissing, s.visit("zzzzzzzz", "w1", null, 2000, "r1", 2000))
        assertEquals(VisitResult.AlertMissing, s.visit("aaaaaaaa", "other", null, 2000, "r2", 2000))
        assertEquals(VisitResult.AlertMissing, s.visit("aaaaaaaa", "w1", null, 2000, "r3", 1000 + AlertStore.ALERT_EXPIRY_MS + 1))
        assertEquals(0, count(s, "outbox"))
        assertEquals(0, s.markCounts().visited)
    }

    @Test
    fun `RB-STORE-22 a cluster alert can mark each of its places once, each with its own row REQ-12`() {
        val s = store()
        s.recordAlert("cccccccc", cluster("w1", "w2"), 1000)
        assertTrue(s.visit("cccccccc", "w1", null, 2000, "r1", 2000) is VisitResult.Recorded)
        assertEquals(VisitResult.Recorded(2), s.visit("cccccccc", "w2", null, 2100, "r2", 2100))
        assertEquals(listOf("w1", "w2"), s.drain(10).rows.map { it.placeId })
    }

    @Test
    fun `RB-STORE-23 Mark visited is one transaction so a death between the outbox row and the mark leaves neither REQ-12`() {
        val s0 = store()
        s0.recordAlert("aaaaaaaa", single("w1"), 1000)
        s0.close()
        val dying = store(die("visit.after_outbox"))
        assertThrows(InjectedDeath::class.java) { dying.visit("aaaaaaaa", "w1", null, 2000, "row-1", 2000) }
        val after = reopen(dying)
        assertEquals(0, count(after, "outbox"))
        assertEquals(0, after.markCounts().visited)
        assertNotNull(after.getAlert("aaaaaaaa"))
        assertEquals(VisitResult.Recorded(1), after.visit("aaaaaaaa", "w1", null, 2500, "row-1", 2500))
    }

    @Test
    fun `RB-STORE-24 a death before the commit leaves neither, and after the commit both survive a restart REQ-12`() {
        val s0 = store()
        s0.recordAlert("aaaaaaaa", single("w1"), 1000)
        s0.close()
        val dying = store(die("visit.before_commit"))
        assertThrows(InjectedDeath::class.java) { dying.visit("aaaaaaaa", "w1", null, 2000, "row-1", 2000) }
        val s1 = reopen(dying)
        assertEquals(0, count(s1, "outbox"))
        assertEquals(0, s1.markCounts().visited)
        s1.visit("aaaaaaaa", "w1", null, 2000, "row-1", 2000)
        val s2 = reopen(s1)
        assertEquals(1, count(s2, "outbox"))
        assertEquals(listOf("w1"), s2.markIds().visited)
    }

    @Test
    fun `RB-STORE-25 operations given to visit are applied in the same transaction REQ-12`() {
        val ok = store()
        ok.recordAlert("aaaaaaaa", single("w1"), 1000, listOf(fire("w1")))
        ok.close()
        val dying = store(die("visit.before_commit"))
        assertThrows(InjectedDeath::class.java) { dying.visit("aaaaaaaa", "w1", null, 2000, "r", 2000, listOf(StateOp.Rearm("w1", 99999))) }
        val after = reopen(dying)
        assertEquals(2000L, after.loadEngineState().fired.single().rearmMs)
        after.visit("aaaaaaaa", "w1", null, 2000, "r", 2000, listOf(StateOp.Rearm("w1", 99999)))
        assertEquals(99999L, after.loadEngineState().fired.single().rearmMs)
    }

    // ---- outbox: drain and ack ----

    private fun withRows(n: Int): AlertStore {
        val s = store()
        s.recordAlert("cccccccc", cluster(*(1..n).map { "w$it" }.toTypedArray()), 1000)
        for (i in 1..n) s.visit("cccccccc", "w$i", VisitSnapshot("W$i", "wells", i, -i), 2000L + i, "row-$i", 2000L + i)
        return s
    }

    @Test
    fun `RB-STORE-26 drain returns rows in seq order up to the limit and how many remain REQ-12`() {
        val s = withRows(5)
        val d = s.drain(3)
        assertEquals(listOf("row-1", "row-2", "row-3"), d.rows.map { it.id })
        assertEquals(2, d.remaining)
        assertTrue(d.rows.zipWithNext().all { (a, b) -> a.seq < b.seq })
        val all = s.drain(100)
        assertEquals(5, all.rows.size)
        assertEquals(0, all.remaining)
    }

    @Test
    fun `RB-STORE-27 draining twice without an ack returns the same rows so nothing is lost by a crash before the ack REQ-12`() {
        val s = withRows(2)
        val a = s.drain(10)
        val b = reopen(s).drain(10)
        assertEquals(a, b)
    }

    @Test
    fun `RB-STORE-28 ack deletes the rows named, ignores unknown ids and a repeat returns zero REQ-12`() {
        val s = withRows(3)
        assertEquals(2, s.ack(listOf("row-1", "row-3", "no-such-row")))
        assertEquals(listOf("row-2"), s.drain(10).rows.map { it.id })
        assertEquals(0, s.ack(listOf("row-1", "row-3")))
        assertEquals(1, s.pendingCount())
    }

    @Test
    fun `RB-STORE-29 an empty ack and a drain with a limit of zero or less do nothing harmful REQ-12`() {
        val s = withRows(1)
        assertEquals(0, s.ack(emptyList()))
        assertEquals(0, s.drain(0).rows.size)
        assertEquals(1, s.drain(0).remaining)
        assertEquals(1, s.drain(-5).remaining)
    }

    @Test
    fun `RB-STORE-30 a row id is unique and a second row with the same id for another place is ignored REQ-12`() {
        val s = store()
        s.recordAlert("cccccccc", cluster("w1", "w2"), 1000)
        s.visit("cccccccc", "w1", null, 2000, "same-id", 2000)
        s.visit("cccccccc", "w2", null, 2001, "same-id", 2001)
        assertEquals(1, count(s, "outbox"))
    }

    // ---- taps ----

    @Test
    fun `RB-STORE-31 markTapped sets the time and takeTaps lists unconsumed taps oldest first with the newest last REQ-12`() {
        val s = store()
        s.recordAlert("00000001", single("w1"), 1000)
        s.recordAlert("00000002", cluster("w2", "w3"), 1100)
        assertTrue(s.markTapped("00000002", 2000))
        assertTrue(s.markTapped("00000001", 3000))
        val taps = s.takeTaps()
        assertEquals(listOf("00000002", "00000001"), taps.map { it.alertId })
        assertEquals(listOf(AlertKind.CLUSTER, AlertKind.SINGLE), taps.map { it.kind })
        assertEquals(listOf("w2", "w3"), taps[0].placeIds)
        assertEquals(2000L, taps[0].tappedMs)
    }

    @Test
    fun `RB-STORE-32 a tap token is one shot and consumeTap succeeds once and the tap is then gone for good REQ-12`() {
        val s = store()
        s.recordAlert("00000001", single("w1"), 1000)
        s.markTapped("00000001", 2000)
        assertTrue(s.consumeTap("00000001"))
        assertFalse(s.consumeTap("00000001"))
        assertEquals(0, s.takeTaps().size)
        assertFalse(s.markTapped("00000001", 3000))
        assertEquals(0, s.takeTaps().size)
    }

    @Test
    fun `RB-STORE-33 a tap on an unknown alert, and on one older than 7 days, is ignored REQ-12`() {
        val s = store()
        assertFalse(s.markTapped("ffffffff", 2000))
        s.recordAlert("00000001", single("w1"), 1000)
        assertFalse(s.markTapped("00000001", 1000 + AlertStore.ALERT_EXPIRY_MS + 1))
        assertTrue(s.markTapped("00000001", 1000 + AlertStore.ALERT_EXPIRY_MS))
        assertFalse(s.consumeTap("ffffffff"))
    }

    @Test
    fun `RB-STORE-34 a tap survives a restart until the page takes it REQ-12`() {
        val s = store()
        s.recordAlert("00000001", single("w1"), 1000)
        s.markTapped("00000001", 2000)
        val s2 = reopen(s)
        assertEquals(listOf("00000001"), s2.takeTaps().map { it.alertId })
        assertEquals(listOf("00000001"), s2.takeTaps().map { it.alertId })
    }

    @Test
    fun `RB-STORE-38 a tap remembers whether it asked for the distance and bearing view so a cold start can say so REQ-12`() {
        val s = store()
        s.recordAlert("00000001", single("w1"), 1000)
        s.recordAlert("00000002", single("w2"), 1000)
        s.markTapped("00000001", 2000)
        s.markTapped("00000002", 3000, navigate = true)
        val taps = reopen(s).takeTaps()
        assertEquals(listOf(false, true), taps.map { it.navigate })
    }

    // ---- diagnostics and history ----

    @Test
    fun `RB-STORE-35 diag keeps a ring of 200 rows, oldest dropped, returned oldest first REQ-12`() {
        val s = store()
        for (i in 1..250) s.diag(i.toLong(), "code_$i", "d$i")
        val rows = s.readDiag()
        assertEquals(AlertStore.DIAG_RING, rows.size)
        assertEquals(DiagEntry(51, "code_51", "d51"), rows.first())
        assertEquals(DiagEntry(250, "code_250", "d250"), rows.last())
    }

    @Test
    fun `RB-STORE-36 clearHistory empties fired, the alert log, alerts and diag and leaves marks, the outbox and meta REQ-12`() {
        val s = store()
        s.putMeta("settings_json", "{}")
        s.recordAlert("aaaaaaaa", single("w1"), 1000, listOf(fire("w1"), StateOp.Log(1000)))
        s.visit("aaaaaaaa", "w1", null, 2000, "row-1", 2000)
        s.diag(1, "x")
        s.clearHistory()
        assertEquals(0, count(s, "fired"))
        assertEquals(0, count(s, "alert_log"))
        assertEquals(0, count(s, "alerts"))
        assertEquals(0, count(s, "diag"))
        assertEquals(1, count(s, "marks"))
        assertEquals(1, count(s, "outbox"))
        assertEquals("{}", s.getMeta("settings_json"))
    }

    @Test
    fun `RB-STORE-38 a visit records the account it was marked for, drained with the row, and a row without one drains with none REQ-12 REQ-09`() {
        val s = store()
        s.recordAlert("aaaaaaaa", cluster("w1", "w2"), 1000)
        s.visit("aaaaaaaa", "w1", null, 2000, "row-1", 2000, account = "sync-a")
        s.visit("aaaaaaaa", "w2", null, 2100, "row-2", 2100)
        val rows = s.drain(10).rows
        assertEquals(listOf("sync-a", null), rows.map { it.account })
    }

    @Test
    fun `RB-STORE-39 the store of the first release (version 1) with a waiting visit opens on version 2 with the row kept, its account empty, and new rows carry theirs REQ-12 REQ-09`() {
        val v1 = store(migrations = Migrations.ALL.take(1))
        v1.recordAlert("aaaaaaaa", cluster("w1", "w2"), 1000)
        v1.writableDatabase.execSQL("INSERT INTO outbox(id, alert_id, place_id, action, at_ms, snapshot) VALUES ('old-row', 'aaaaaaaa', 'w1', 'visited', 2000, NULL)")
        v1.close()
        val v2 = store()
        assertEquals(2, v2.readableDatabase.version)
        assertEquals(listOf("old-row"), v2.drain(10).rows.map { it.id })
        assertNull(v2.drain(10).rows[0].account)
        v2.visit("aaaaaaaa", "w2", null, 3000, "new-row", 3000, account = "sync-b")
        assertEquals(listOf(null, "sync-b"), v2.drain(10).rows.map { it.account })
    }

    @Test
    fun `RB-STORE-37 the alert table refuses a kind other than single or cluster and the outbox an action other than visited REQ-12`() {
        val db: SQLiteDatabase = store().writableDatabase
        assertThrows(Exception::class.java) { db.execSQL("INSERT INTO alerts(alert_id, kind, place_ids, created_ms) VALUES ('x', 'bogus', '[]', 1)") }
        assertThrows(Exception::class.java) { db.execSQL("INSERT INTO outbox(id, alert_id, place_id, action, at_ms) VALUES ('i', 'a', 'p', 'deleted', 1)") }
    }
}
