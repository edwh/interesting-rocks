package io.github.edwh.interestingrocks.alerts.engine

/**
 * The person's marks as three sets of row numbers: visited, wanted and hidden. Marks are inputs to the engine, not
 * engine state. A plain `HashSet<Int>` is fine at this size. The platform builds the sets from place ids with
 * [PlaceDirectory.nOfIds]; ids the data no longer holds are ignored.
 */
class Marks : MarksView {
    private val sets = mapOf(
        MarkKind.VISITED to HashSet<Int>(),
        MarkKind.WANTED to HashSet<Int>(),
        MarkKind.HIDDEN to HashSet<Int>(),
    )

    override fun has(kind: MarkKind, n: Int): Boolean = sets.getValue(kind).contains(n)

    fun size(kind: MarkKind): Int = sets.getValue(kind).size

    /** Replaces one set. */
    fun set(kind: MarkKind, ns: Collection<Int>) {
        val s = sets.getValue(kind)
        s.clear()
        s.addAll(ns)
    }

    fun add(kind: MarkKind, n: Int) {
        sets.getValue(kind).add(n)
    }

    fun remove(kind: MarkKind, n: Int) {
        sets.getValue(kind).remove(n)
    }

    /** Replaces one set from place ids; ids the directory does not know are left out. */
    fun setFromIds(kind: MarkKind, ids: Collection<String>, directory: PlaceDirectory) {
        set(kind, resolve(ids, directory).values)
    }

    companion object {
        /** The row numbers of the ids that exist, in batches of at most 500 (the limit of one SQL statement). */
        fun resolve(ids: Collection<String>, directory: PlaceDirectory): Map<String, Int> {
            val out = LinkedHashMap<String, Int>()
            val list = ids.toList()
            var i = 0
            while (i < list.size) {
                out.putAll(directory.nOfIds(list.subList(i, minOf(i + 500, list.size))))
                i += 500
            }
            return out
        }
    }
}
