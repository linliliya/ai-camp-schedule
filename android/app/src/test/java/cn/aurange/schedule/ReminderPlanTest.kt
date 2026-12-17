package cn.aurange.schedule

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

class ReminderPlanTest {
    private val engine = ScheduleEngine(NativeJson.sop(File(System.getProperty("schedule.assets"), "schedule.json").readText()))
    private val plan = ReminderPlan(engine)
    private val snapshot = Snapshot(listOf(Camp("c", 1, LocalDate.parse("2026-10-25"))))
    private fun time(local: String) = java.time.LocalDateTime.parse(local).atZone(BUSINESS_ZONE).toInstant()
    private fun settings() = ReminderSettings(summaryTime = LocalTime.of(9, 0))

    @Test fun summaryIsAtNineShanghaiTimeAndCanBeDisabled() {
        val next = plan.next(snapshot, settings(), time("2026-10-31T08:00:00"))!!
        assertEquals(Instant.parse("2026-10-31T01:00:00Z").toEpochMilli(), next.at)
        assertTrue(next.events.single().summary)
        assertNull(plan.next(snapshot, settings().copy(enabled = false), Instant.now()))
    }
    @Test fun timedTaskFiresFifteenMinutesEarlyAndCompletedTasksDoNotFire() {
        val now = time("2026-10-31T13:00:00")
        val next = plan.next(snapshot, settings(), now)!!
        assertEquals(time("2026-10-31T13:45:00").toEpochMilli(), next.at)
        assertEquals(2, next.events.size) // '14:00前' and '14:00' share a reminder batch.
        val completed = snapshot.copy(tasks = next.events.associate { it.taskId to TaskState(true, 1) })
        assertEquals(time("2026-10-31T19:45:00").toEpochMilli(), plan.next(completed, settings(), now)!!.at)
    }
    @Test fun sundayMidnightRolloverAndNoGuessedTimes() {
        val now = time("2026-11-01T23:00:00")
        val next = plan.next(snapshot, settings(), now)!!
        assertEquals(time("2026-11-01T23:45:00").toEpochMilli(), next.at)
        assertTrue(next.events.single().taskId.contains("提醒本周作业提交截止"))
        assertTrue(engine.allTasks(snapshot).filter { it.template.time in listOf("上午", "直播前", "直播后", "考前") }.all { it.clockTime == null })
    }

    @Test fun finalHomeworkAndGraduationFormHaveIndependentRemindersEvenAfterAWeekOff() {
        val camp = snapshot.camps.single().copy(skips = setOf(12))
        val current = Snapshot(listOf(camp))
        val closing = engine.phases(camp).single { it.week == 13 }
        val sunday = closing.start.minusDays(1)
        val wednesday = closing.start.plusDays(2)
        val tasks = engine.allTasks(current)
        val homework = tasks.single { it.key == "week-12|0|提醒本周作业提交截止" }
        val form = tasks.single { it.key == "week-12|3|截止收集毕业作品与展示意愿" }
        assertEquals(sunday, homework.date)
        assertEquals(closing.start, homework.clockDate)
        assertEquals(LocalTime.MIDNIGHT, homework.clockTime)
        assertEquals(wednesday, form.clockDate)
        assertEquals(LocalTime.of(23, 59), form.clockTime)

        val first = plan.next(current, settings(), sunday.atTime(23, 0).atZone(BUSINESS_ZONE).toInstant())!!
        assertEquals(homework.id, first.events.single().taskId)
        assertEquals(sunday.atTime(23, 45).atZone(BUSINESS_ZONE).toInstant().toEpochMilli(), first.at)
        val submitted = current.copy(tasks = mapOf(homework.id to TaskState(true, 1)))
        val second = plan.next(submitted, settings(), wednesday.atTime(23, 0).atZone(BUSINESS_ZONE).toInstant())!!
        assertEquals(form.id, second.events.single().taskId)
        assertEquals(wednesday.atTime(23, 44).atZone(BUSINESS_ZONE).toInstant().toEpochMilli(), second.at)
    }

    @Test fun anExistingCustomMessageReminderRequiresEveryConfirmedPrerequisite() {
        val tasks = engine.allTasks(snapshot)
        val review = tasks.single { it.key == "week-12|3|closing-homework-12-review" }
        val ranking = tasks.single { it.key == "week-12|2|closing-final-growth" }
        val addresses = tasks.single { it.key == "week-12|2|closing-top5-addresses" }
        val confirm = tasks.single { it.key == "week-12|2|closing-top5-confirm" }
        val now = confirm.date.atTime(10, 0).atZone(BUSINESS_ZONE).toInstant()
        val custom = mapOf(confirm.id to now.plusSeconds(900).toEpochMilli())
        val chain = listOf(review, ranking, addresses)
        val ready = snapshot.copy(tasks = chain.associate { it.id to TaskState(true, 1) })
        assertEquals(confirm.id, plan.next(ready, settings(), now, custom)!!.events.single().taskId)
        for (task in chain) {
            val reopened = ready.copy(tasks = ready.tasks + (task.id to TaskState(false, 2)))
            assertFalse(plan.next(reopened, settings(), now, custom)!!.events.any { it.taskId == confirm.id })
        }
    }

    @Test fun customReminderOverridesDefaultAndDeliveredEventsAreSkipped() {
        val now = time("2026-10-31T13:00:00")
        val default = plan.next(snapshot, settings(), now)!!
        val custom = default.events.associate { it.taskId to time("2026-10-31T13:30:00").toEpochMilli() }
        val next = plan.next(snapshot, settings(), now, custom)!!
        assertEquals(time("2026-10-31T13:30:00").toEpochMilli(), next.at)
        val after = plan.next(snapshot, settings(), now, custom, next.events.map { it.id }.toSet())!!
        assertEquals(time("2026-10-31T19:45:00").toEpochMilli(), after.at)
    }
    @Test fun idleAppAlwaysRearmsAtNextMidnight() {
        val next = plan.next(Snapshot(), settings(), time("2026-10-31T23:59:00"))!!
        assertEquals(time("2026-11-01T00:00:00").toEpochMilli(), next.at)
        assertTrue(next.events.isEmpty())
    }
    @Test fun cloudSyncAtAlarmTimeDoesNotDiscardAnUndeliveredNotification() {
        val old = plan.next(snapshot, settings(), time("2026-10-31T08:59:00"))!!
        val afterSync = plan.next(snapshot, settings(), time("2026-10-31T09:00:02"), previous = old)!!
        assertEquals(old, afterSync)
        val delivered = plan.next(snapshot, settings(), time("2026-10-31T09:00:02"), delivered = old.events.map { it.id }.toSet(), previous = old)!!
        assertTrue(delivered.at > afterSync.at)
        val changedSettings = plan.next(snapshot, settings().copy(summaryTime = LocalTime.of(10, 0)), time("2026-10-31T09:00:02"), previous = old)!!
        assertEquals(time("2026-10-31T10:00:00").toEpochMilli(), changedSettings.at)
    }
    @Test fun midnightMaintenanceDoesNotRepeatForeverAndVeryLateAlarmsAreDropped() {
        val old = plan.next(Snapshot(), settings(), time("2026-10-31T23:00:00"))!!
        val after = plan.next(Snapshot(), settings(), time("2026-11-01T00:00:02"), previous = old)!!
        assertEquals(time("2026-11-02T00:00:00").toEpochMilli(), after.at)
        val summary = plan.next(snapshot, settings(), time("2026-10-31T08:59:00"))!!
        assertTrue(plan.next(snapshot, settings(), time("2026-10-31T11:00:00"), previous = summary)!!.at > summary.at)
    }
}
