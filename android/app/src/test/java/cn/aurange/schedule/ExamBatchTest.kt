package cn.aurange.schedule

import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import org.junit.Assert.*
import org.junit.Test

class ExamBatchTest {
    private fun asset(name: String) = File(System.getProperty("schedule.assets"), name).readText()
    private val sop = NativeJson.sop(asset("schedule.json"))
    private val engine = ScheduleEngine(sop)
    private val scripts = TaskScripts(asset("task-scripts.json"))
    private val main = Camp("four", 4, LocalDate.parse("2026-11-01"), examWeek = 6)
    private val previous = Camp("three", 3, LocalDate.parse("2026-09-27"), examWeek = 6)
    private val prefix = "exam-2026-12-"

    @Test fun fixedDatesSurviveChangesToExamWeekAndRestWeeks() {
        for (examWeek in listOf(1, 6, 7, 8, 12)) {
            for (skips in listOf(emptySet(), setOf(7), setOf(8))) {
                val camp = main.copy(examWeek = examWeek, skips = skips)
                val snapshot = Snapshot(listOf(camp))
                val tasks = engine.allTasks(snapshot)
                assertEquals(tasks.size, tasks.distinctBy { it.key }.size)
                assertEquals(examWeek, tasks.single { it.key.endsWith("|exam-practice") }.phase.week)
                assertFalse(tasks.any { it.key.endsWith("|exam-registration") || it.key.endsWith("|exam-query") })
                val submission = tasks.single { it.template.originalTitle == prefix + "deadline" }
                val handoff = tasks.single { it.template.originalTitle == prefix + "handoff" }
                val query = tasks.single { it.template.originalTitle == prefix + "query" }
                assertEquals(LocalDate.parse("2026-12-20"), submission.date)
                assertEquals(LocalTime.of(23, 59), submission.clockTime)
                assertEquals(LocalDate.parse("2026-12-21"), handoff.date)
                assertEquals(LocalTime.NOON, handoff.clockTime)
                assertEquals(LocalDate.parse("2026-12-25"), query.date)
                if (7 in skips) assertEquals("rest", submission.phase.type)
                if (8 in skips) assertEquals("rest", query.phase.type)
                for (task in listOf(submission, handoff, query)) {
                    assertTrue(task.template in engine.templates(task.phase))
                    assertTrue(task in ReminderPlan(engine).summaryTasks(snapshot, task.date))
                }
            }
        }
    }

    @Test fun theSameTermInAnotherYearOrAnOpeningWeekDoesNotGetThisBatch() {
        val generic = ScheduleEngine(sop.copy(examBatches = emptyList()))
        for (camp in listOf(main.copy(term = 5), main.copy(openDate = LocalDate.parse("2027-11-01")),
            main.copy(openDate = LocalDate.parse("2026-12-20")), main.copy(openDate = LocalDate.parse("2027-01-14")),
            previous.copy(openDate = LocalDate.parse("2026-09-20")))) {
            val snapshot = Snapshot(listOf(camp))
            assertEquals(generic.allTasks(snapshot), engine.allTasks(snapshot))
            assertFalse(scripts.forCamp(engine.allTasks(snapshot).first(), engine).any { it.id.startsWith(prefix) })
        }
    }

    @Test fun supplementaryRegistrationSharesTheDeadlineButNeverDuplicatesTheHandoff() {
        val snapshot = Snapshot(listOf(previous, main))
        val tasks = engine.allTasks(snapshot)
        val deadlines = tasks.filter { it.template.originalTitle == prefix + "deadline" }
        val queries = tasks.filter { it.template.originalTitle == prefix + "query" }
        assertEquals(setOf(previous, main), deadlines.map { it.camp }.toSet())
        assertEquals(setOf(previous, main), queries.map { it.camp }.toSet())
        assertEquals(main, tasks.single { it.template.originalTitle == prefix + "handoff" }.camp)
        val previousQuery = queries.single { it.camp == previous }
        assertEquals("close", previousQuery.phase.type)
        assertEquals(engine.tasks(previous, previousQuery.phase).filter { it.date == previousQuery.date },
            engine.today(snapshot, previousQuery.date).filter { it.camp == previous && it.date == previousQuery.date })
        assertEquals(12, deadlines.single { it.camp == previous }.phase.week)
        val earlier = tasks.single { it.camp == previous && it.key.endsWith("|exam-registration") && it.date < LocalDate.parse("2026-12-14") }
        assertTrue(scripts.forTask(earlier).isEmpty())
        assertTrue(tasks.any { it.camp == previous && it.key.endsWith("|closing-homework-12-review") })
        assertTrue(tasks.any { it.camp == previous && it.key == "week-12|0|提醒本周作业提交截止" })
        val old = listOf("week-6|5|发布本期工信部证书报考信息收集问卷", "week-7|4|提醒报考学员完成实名认证",
            "week-7|2|向考试工作人员移交本期报名信息").associate { "${main.id}|$it" to TaskState(true, 1) }
        val history = snapshot.copy(tasks = old + (deadlines.first().id to TaskState(true, 1)))
        assertFalse(engine.complete(history, deadlines.last()))
        assertEquals(1, tasks.count { engine.complete(history, it) })
    }

    @Test fun alarmsCountBothStudentDeadlinesButOnlyOneHandoff() {
        val snapshot = Snapshot(listOf(previous, main))
        val plan = ReminderPlan(engine)
        val settings = ReminderSettings(leadMinutes = 15)
        fun alerts(at: String): Set<String> {
            val instant = Instant.parse(at)
            val batch = requireNotNull(plan.next(snapshot, settings, instant.minusSeconds(1)))
            assertEquals(instant.toEpochMilli(), batch.at)
            return batch.events.map { it.taskId }.filter { "|$prefix" in it }.toSet()
        }
        assertEquals(setOf("three|week-6|0|${prefix}deadline", "four|week-6|0|${prefix}deadline"),
            alerts("2026-12-20T15:44:00Z"))
        assertEquals(setOf("four|week-7|1|${prefix}handoff"), alerts("2026-12-21T03:45:00Z"))
    }

    @Test fun searchAndTaskPreviewsUseShanghaiCutoffsOnlyForTheIntendedCamps() {
        val cutoff = Instant.parse("2026-12-20T15:59:00Z")
        val query = Instant.parse("2026-12-24T16:00:00Z")
        for ((camp, role) in listOf(main to "registration", previous to "supplement")) {
            val tasks = engine.allTasks(Snapshot(listOf(camp)))
            val unrelated = tasks.first()
            val closing = engine.phases(camp).last()
            val all = scripts.forCamp(unrelated, engine)
            assertFalse(all.any { it.id in setOf("exam-registration", "exam-supplement", "exam-deadline", "exam-query") })
            val library = all.filter { it.id.startsWith(prefix) }
            assertEquals(setOf(prefix + role, prefix + "deadline", prefix + "query"), library.map { it.id }.toSet())
            for (row in library) {
                val task = tasks.single { it.template.originalTitle == row.id }
                val direct = scripts.forTask(task).single().forWeek(task.phase.week)
                assertEquals(row.id, direct.id)
                assertEquals(row.body, direct.body)
                for ((script, phase) in listOf(direct to task.phase, row to unrelated.phase)) {
                    fun warning(at: Instant) = script.timingNotice(phase, closing, at)
                    if (row.id == prefix + "query") {
                        assertTrue("【考试信息查询入口】" in script.blankFields)
                        assertTrue("预览" in warning(query.minusSeconds(1)).orEmpty())
                        assertNull(warning(query))
                        assertNull(warning(query.plusSeconds(86399)))
                        assertTrue("过期" in warning(query.plusSeconds(86400)).orEmpty())
                    } else {
                        assertTrue("【本期飞书报名问卷链接】" in script.blankFields)
                        assertTrue("23:59" in script.body)
                        assertNull(warning(cutoff.minusSeconds(1)))
                        assertTrue("过期" in warning(cutoff).orEmpty())
                    }
                }
            }
        }
    }
}
