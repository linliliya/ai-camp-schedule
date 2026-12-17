package cn.aurange.schedule

import org.junit.Assert.*
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

class ReminderRescheduleTest {
    private val homework = TaskTemplate(day = "0", title = "交作业", time = "24:00")
    private val engine = ScheduleEngine(SopData("", "", emptyMap(), emptyList(), emptyList(),
        emptyList(), listOf(homework), emptyMap(), emptyList()))
    private val plan = ReminderPlan(engine)
    private val camp = Camp("a", 1, LocalDate.parse("2026-10-25"))
    private val base = Snapshot(listOf(camp))
    private val settings = ReminderSettings()
    private fun task(snapshot: Snapshot, week: Int, id: String = "a") =
        engine.allTasks(snapshot).single { it.camp.id == id && it.phase.week == week }
    private fun LocalDate.at(hour: Int, minute: Int = 0): Instant =
        atTime(hour, minute).atZone(BUSINESS_ZONE).toInstant()

    @Test fun legacyOverridesFollowTaskDatesNotAlarmDatesAndSurviveRestart() {
        val original = Snapshot(listOf(camp, camp.copy(id = "b", term = 2)))
        val unaffected = task(original, 1)
        val moved = task(original, 2)
        val other = task(original, 2, "b")
        val legacy = listOf(unaffected, moved, other).associate {
            it.id to it.date.minusDays(1).at(21).toEpochMilli()
        }
        val anchored = ReminderOverrides(legacy).forSnapshot(engine, original)
        assertEquals(legacy, anchored.times)
        assertEquals(moved.date.toEpochDay(), anchored.taskDays.getValue(moved.id))
        val restarted = ReminderOverrides(anchored.times.toMap(), anchored.taskDays.toMap())
        val shifted = original.copy(camps = listOf(camp.copy(skips = setOf(2)), other.camp))
        val revised = restarted.forSnapshot(engine, shifted)
        assertEquals(legacy - moved.id, revised.times)
        assertEquals(legacy - moved.id, revised.forSnapshot(engine, original).times)
        assertEquals(other.id, plan.next(shifted, settings, other.date.minusDays(1).at(20),
            revised.times)!!.events.single().taskId)
    }

    @Test fun remoteMoveDropsTheArmedBatchAndRestoresTheNewMidnightDeadline() {
        val old = task(base, 1)
        val instant = old.date.at(21)
        val reminder = ReminderOverrides(mapOf(old.id to instant.toEpochMilli())).forSnapshot(engine, base)
        val armed = plan.next(base, settings, instant.minusSeconds(60), reminder.times)!!
        assertEquals(old.id, armed.events.single().taskId)
        val updated = Snapshot(listOf(camp.copy(openDate = camp.openDate.plusWeeks(2))))
        val moved = task(updated, 1)
        assertEquals(old.id, moved.id)
        assertEquals(old.date.plusWeeks(2), moved.date)
        val active = reminder.forSnapshot(engine, updated)
        assertTrue(active.times.isEmpty())
        plan.dispatch(armed, updated, settings, active.times, emptySet()) { error("Stale alarm") }
        val normal = plan.next(updated, settings, moved.date.at(23), active.times)!!
        assertEquals(moved.date.at(23, 45).toEpochMilli(), normal.at)
        assertEquals(moved.id, normal.events.single().taskId)
        val midnight = plan.next(updated, settings.copy(leadMinutes = 0), moved.date.at(23), active.times)!!
        assertEquals(moved.date.plusDays(1).at(0).toEpochMilli(), midnight.at)
        val posted = mutableListOf<ReminderEvent>()
        val sent = plan.dispatch(midnight, updated, settings.copy(leadMinutes = 0), active.times, emptySet()) { posted.add(it) }
        assertEquals(midnight.events, posted)
        assertEquals(midnight.events, sent.handled)
        assertTrue(sent.skipped.isEmpty())
    }

    @Test fun unchangedTaskDateKeepsTheOverrideButCompletionOrRemovalClearsIt() {
        val first = task(base, 1)
        val active = ReminderOverrides(mapOf(first.id to first.date.at(12).toEpochMilli())).forSnapshot(engine, base)
        val renamed = Snapshot(listOf(camp.copy(term = 9, version = 2)))
        assertEquals(active, active.forSnapshot(engine, renamed))
        assertTrue(active.forSnapshot(engine, Snapshot()).times.isEmpty())
        val complete = base.copy(tasks = mapOf(first.id to TaskState(true, 2)))
        assertTrue(active.forSnapshot(engine, complete).times.isEmpty())
        val armed = plan.next(base, settings, first.date.at(11), active.times)!!
        val outcome = plan.dispatch(armed, complete, settings, emptyMap(), emptySet()) { error("Already completed") }
        assertEquals(armed.events, outcome.handled)
    }

    @Test fun changedTemplateWithStableOriginalDayDoesNotRetainAnOldOverride() {
        val first = task(base, 1)
        val active = ReminderOverrides(mapOf(first.id to first.date.at(12).toEpochMilli())).forSnapshot(engine, base)
        val shifted = ScheduleEngine(engine.sop.copy(regular = listOf(homework.copy(day = "5", originalDay = "0"))))
        assertEquals(first.id, shifted.allTasks(base).first().id)
        assertTrue(active.forSnapshot(shifted, base).times.isEmpty())
    }

    @Test fun deniedChannelDoesNotSuppressOtherChannelsOrRetryBlockedEventsAfterRestart() {
        val date = task(base, 1).date
        val concurrent = settings.copy(summaryTime = LocalTime.of(23, 45))
        val batch = plan.next(base, concurrent, date.at(23))!!
        assertEquals(2, batch.events.size)
        val outcomes = plan.dispatch(batch, base, concurrent, emptyMap(), emptySet()) { it.summary }
        assertTrue(outcomes.handled.single().summary)
        assertEquals(task(base, 1).id, outcomes.skipped.single().taskId)
        val processed = (outcomes.handled + outcomes.skipped).map { it.id }.toSet()
        plan.dispatch(batch, base, concurrent, emptyMap(), processed) { error("Replayed handled event") }
        val rebuilt = plan.next(base, concurrent, date.at(23, 46), delivered = processed, previous = batch)!!
        assertTrue(rebuilt.at > batch.at)
        val later = plan.next(base, concurrent, date.plusWeeks(1).at(23), delivered = processed)!!
        val allowed = mutableListOf<ReminderEvent>()
        plan.dispatch(later, base, concurrent, emptyMap(), processed) { allowed.add(it) }
        assertEquals(2, allowed.size)
        assertEquals(task(base, 2).id, allowed.single { !it.summary }.taskId)
    }
}
