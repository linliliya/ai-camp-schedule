package cn.aurange.schedule

import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import org.junit.Assert.*
import org.junit.Test

class TaskScriptTimingTest {
    private fun asset(name: String) = File(System.getProperty("schedule.assets"), name).readText()
    private val catalog = TaskScripts(asset("task-scripts.json"))
    private val engine = ScheduleEngine(NativeJson.sop(asset("schedule.json")))
    private val camp = Camp("time-test", 3, LocalDate.of(2026, 9, 27), examWeek = 6)
    private val closing = engine.phases(camp).single { it.week == 13 }
    private val offset = ZoneOffset.ofHours(8)
    private fun tasks(week: Int, source: Camp = camp) = engine.tasks(source, engine.phases(source).single { it.week == week })
    private val daily = "|日常：督学 / 答疑 / 辅助讲师直播答疑"

    @Test fun temporaryLinksStayWithOneTaskAndCampScheduleAcrossRefreshes() {
        val original = tasks(12).single { it.key.endsWith("|提醒本周作业提交截止") }
        val other = tasks(1).first()
        val updated = Snapshot(listOf(camp.copy()), mapOf(other.id to TaskState(true, 1)))
        val refreshed = engine.allTasks(updated).single { it.id == original.id }
        assertEquals(original.scriptSessionKey, refreshed.scriptSessionKey)
        assertNotEquals(original.scriptSessionKey, other.scriptSessionKey)
        for (change in listOf(camp.copy(term = 4), camp.copy(openDate = camp.openDate.plusDays(1)),
            camp.copy(skips = setOf(12)), camp.copy(examWeek = 9))) {
            val moved = tasks(12, change).single { it.id == original.id }
            assertNotEquals(original.scriptSessionKey, moved.scriptSessionKey)
        }
    }

    @Test fun fridayAndDailyRemindersSwitchOnlyBetweenShanghaiSaturdayFourteenAndSundayMidnight() {
        val friday = tasks(1).single { it.key.endsWith("|提醒本周作业截止时间") }
        val regular = tasks(1).single { it.key.endsWith(daily) }
        val start = Instant.parse("2026-10-03T06:00:00Z")
        val end = Instant.parse("2026-10-04T16:00:00Z")
        for ((instant, id) in listOf(
            start.minusSeconds(1) to "homework", start to "homework-only",
            end.minusSeconds(1) to "homework-only", end to "homework"
        )) {
            assertEquals(listOf(id, "live"), catalog.forTask(regular, instant).map { it.id })
            val row = catalog.forTask(friday, instant).single().forWeek(1)
            assertEquals(id, row.id)
            if (id == "homework-only") {
                assertFalse("答疑问卷" in row.body)
                assertTrue("本周日" in row.body && "24:00" in row.body)
                assertFalse(row.blankFields.any { "问卷" in it })
            }
            assertEquals(instant == end, row.timingNotice(friday.phase, closing, instant) != null)
        }
        val sunday = tasks(1).single { it.key.endsWith("|提醒本周作业提交截止") }
        val original = catalog.forTask(sunday, start).single()
        assertEquals("homework-sunday", original.id)
        assertNotNull(original.timingNotice(sunday.phase, closing, start))
        assertNull(original.timingNotice(sunday.phase, closing, end.minusSeconds(1)))
        assertNotNull(original.timingNotice(sunday.phase, closing, end))
        val live = catalog.forTask(regular, start).single { it.id == "live" }
        assertNull(live.timingNotice(regular.phase, closing, start))
        assertNotNull(live.timingNotice(regular.phase, closing, end.minusSeconds(1)))
    }

    @Test fun fullLibraryPreservesBothVersionsAndUsesTheCorrectShiftedWeekForWarnings() {
        val shifted = camp.copy(skips = setOf(2, 3))
        val active = tasks(3, shifted).single { it.key.endsWith(daily) }
        val start = active.phase.end.minusDays(1).atTime(14, 0).toInstant(offset)
        val rows = catalog.forCamp(active, engine)
        assertEquals(1, rows.count { it.id == "homework-only" })
        for (id in listOf("homework", "question-collect", "question-deadline")) {
            val row = rows.single { it.id == id }
            assertEquals(active.phase, row.contextPhase)
            assertNull(row.timingNotice(active.phase, closing, start.minusSeconds(1)))
            val notice = row.timingNotice(active.phase, closing, start).orEmpty()
            assertTrue("14:00" in notice && "过期" in notice)
            assertFalse(notice in row.preview().body)
        }
        val exam = tasks(6, shifted).single { it.key.endsWith(daily) }
        val sunday = exam.phase.end.atTime(16, 0).toInstant(offset)
        assertEquals(listOf("live"), catalog.forTask(exam, sunday).map { it.id })
    }

    @Test fun prizeMessagePreviewEndsAtShanghaiMidnightOnTheActualClosingThursday() {
        for (source in listOf(camp, camp.copy(skips = setOf(12)))) {
            val confirm = tasks(13, source).single { it.key.endsWith("|closing-top5-confirm") }
            val thursday = confirm.date.atStartOfDay().toInstant(offset)
            val active = tasks(1, source).first()
            for (row in listOf(catalog.forTask(confirm).single(),
                catalog.forCamp(active, engine).single { it.id == "top5-prize-info" })) {
                val warning = row.timingNotice(active.phase, confirm.phase, thursday.minusSeconds(1)).orEmpty()
                assertTrue("周四" in warning && "预览" in warning)
                assertFalse(warning in row.preview().body)
                assertNull(row.timingNotice(active.phase, confirm.phase, thursday))
            }
        }
    }

    @Test fun thursdaySearchAndFavoritesRequireVerifiedAddressesForThatCamp() {
        val active = tasks(2).first()
        val confirm = tasks(13).single { it.template.originalTitle == "closing-top5-confirm" }
        val now = confirm.date.atStartOfDay().toInstant(offset)
        val rows = catalog.forCamp(active, engine)
        val message = rows.single { it.id == "top5-prize-info" }
        val keys = confirm.prerequisites.map { "${camp.id}|${it.key}" }
        val saved = Snapshot(listOf(camp), keys.associateWith { TaskState(true, 1) })
        val ready = AppState(snapshot = saved, today = confirm.date)
        for (state in listOf(ready.copy(snapshot = saved.copy(tasks = saved.tasks - keys.last())),
            ready.copy(pendingCompletions = mapOf(keys.last() to false)))) {
            val blocker = state.blockedBy(confirm)
            val notice = message.timingNotice(active.phase, closing, now, blocker).orEmpty()
            assertTrue("仅供预览" in notice && "地址" in notice)
            assertFalse(notice in message.preview().body)
        }
        assertNull(message.timingNotice(active.phase, closing, now, ready.blockedBy(confirm)))
    }

    @Test fun allGraduationWarningsUseRealClosingWednesdayIncludingSkippedWeeksAndLegacyKeys() {
        for (source in listOf(camp, camp.copy(skips = setOf(2, 12, 13)))) {
            val active = tasks(1, source).single { it.key.endsWith(daily) }
            val last = engine.phases(source).single { it.week == 13 }
            val deadline = last.start.plusDays(2).atTime(23, 59).toInstant(offset)
            val rows = catalog.forCamp(active, engine)
            for (id in listOf("graduation-monday", "graduation-wednesday", "graduation-collect", "homework-graduation")) {
                val row = rows.single { it.id == id }
                val before = row.timingNotice(active.phase, last, deadline.minusSeconds(1))
                if (row.contextPhase?.week == 12) assertTrue("作业页已截止" in before.orEmpty())
                else assertNull(before)
                val notice = row.timingNotice(active.phase, last, deadline).orEmpty()
                assertTrue("23:59" in notice && "过期" in notice)
                assertEquals(notice, row.timingNotice(active.phase, last, deadline.plusSeconds(60)))
                assertFalse(notice in row.preview().body)
            }
            val wednesday = rows.single { it.id == "graduation-wednesday" }
            assertNotNull(wednesday.timingNotice(active.phase, last, last.start.atTime(9, 0).toInstant(offset)))
        }
    }
}
