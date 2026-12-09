package io.github.edwh.interestingrocks.alerts.engine

/**
 * A small JSON reader for the tests, because the JVM unit tests have no JSON library (the Android one is a stub
 * there) and a dependency may not be added. Objects are `LinkedHashMap<String, Any?>`, arrays `List<Any?>`,
 * numbers `Double`, plus `String`, `Boolean` and `null`.
 */
object Json {
    fun parse(text: String): Any? {
        val p = Parser(text)
        p.ws()
        val v = p.value()
        p.ws()
        require(p.i == text.length) { "JSON: text after the value at ${p.i}" }
        return v
    }

    @Suppress("UNCHECKED_CAST")
    fun obj(v: Any?): Map<String, Any?> = v as Map<String, Any?>

    @Suppress("UNCHECKED_CAST")
    fun list(v: Any?): List<Any?> = v as List<Any?>

    fun str(v: Any?): String = v as String

    fun num(v: Any?): Double = v as Double

    fun long(v: Any?): Long {
        val d = v as Double
        require(d == Math.floor(d) && Math.abs(d) < 9.0e15) { "JSON: $d is not a whole number" }
        return d.toLong()
    }

    fun int(v: Any?): Int = long(v).toInt()

    private class Parser(val s: String) {
        var i = 0

        fun ws() {
            while (i < s.length && (s[i] == ' ' || s[i] == '\n' || s[i] == '\r' || s[i] == '\t')) i++
        }

        fun value(): Any? {
            check(i < s.length) { "JSON: unexpected end" }
            return when (val c = s[i]) {
                '{' -> obj()
                '[' -> arr()
                '"' -> str()
                't' -> lit("true", true)
                'f' -> lit("false", false)
                'n' -> lit("null", null)
                else -> if (c == '-' || c in '0'..'9') num() else error("JSON: unexpected '$c' at $i")
            }
        }

        fun lit(word: String, v: Any?): Any? {
            check(s.startsWith(word, i)) { "JSON: bad literal at $i" }
            i += word.length
            return v
        }

        fun obj(): Map<String, Any?> {
            val m = LinkedHashMap<String, Any?>()
            i++
            ws()
            if (s[i] == '}') {
                i++
                return m
            }
            while (true) {
                ws()
                val k = str()
                ws()
                check(s[i] == ':') { "JSON: ':' expected at $i" }
                i++
                ws()
                check(!m.containsKey(k)) { "JSON: key $k twice" }
                m[k] = value()
                ws()
                if (s[i] == ',') {
                    i++
                    continue
                }
                check(s[i] == '}') { "JSON: '}' expected at $i" }
                i++
                return m
            }
        }

        fun arr(): List<Any?> {
            val l = ArrayList<Any?>()
            i++
            ws()
            if (s[i] == ']') {
                i++
                return l
            }
            while (true) {
                ws()
                l.add(value())
                ws()
                if (s[i] == ',') {
                    i++
                    continue
                }
                check(s[i] == ']') { "JSON: ']' expected at $i" }
                i++
                return l
            }
        }

        fun str(): String {
            check(s[i] == '"') { "JSON: string expected at $i" }
            i++
            val b = StringBuilder()
            while (true) {
                val c = s[i++]
                when (c) {
                    '"' -> return b.toString()
                    '\\' -> {
                        when (val e = s[i++]) {
                            '"' -> b.append('"')
                            '\\' -> b.append('\\')
                            '/' -> b.append('/')
                            'b' -> b.append('\b')
                            'f' -> b.append('\u000c')
                            'n' -> b.append('\n')
                            'r' -> b.append('\r')
                            't' -> b.append('\t')
                            'u' -> {
                                b.append(s.substring(i, i + 4).toInt(16).toChar())
                                i += 4
                            }
                            else -> error("JSON: bad escape \\$e")
                        }
                    }
                    else -> b.append(c)
                }
            }
        }

        fun num(): Double {
            val start = i
            if (s[i] == '-') i++
            while (i < s.length && (s[i] in '0'..'9' || s[i] == '.' || s[i] == 'e' || s[i] == 'E' || s[i] == '+' || s[i] == '-')) i++
            return s.substring(start, i).toDouble()
        }
    }
}
