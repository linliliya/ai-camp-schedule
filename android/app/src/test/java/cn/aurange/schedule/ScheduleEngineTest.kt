package cn.aurange.schedule

import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.time.LocalDate
import org.json.JSONArray

class ScheduleEngineTest {
    private val sop = NativeJson.sop(File(System.getProperty("schedule.assets"), "schedule.json").readText())
    private val engine = ScheduleEngine(sop)
    private fun camp(date: String = "2026-10-25", skips: Set<Int> = emptySet()) = Camp("camp-id", 1, LocalDate.parse(date), skips)

    @Test fun monthEndAndLeapYearPreparation() {
        assertEquals(LocalDate.parse("2027-02-28"), engine.phases(camp("2027-03-31"))[0].start)
        assertEquals(LocalDate.parse("2028-02-29"), engine.phases(camp("2028-03-31"))[0].start)
        val phases = engine.phases(camp())
        assertEquals(LocalDate.parse("2026-10-18"), phases[0].end)
        assertEquals("open", engine.current(camp(), LocalDate.parse("2026-10-19"))?.key)
    }
    @Test fun allSkipCombinationsKeepTwelveTeachingWeeksAndContinuousDates() {
        for (mask in 0 until 4096) {
            val skips = (1..12).filter { mask and (1 shl (it - 1)) != 0 }.toSet()
            val phases = engine.phases(camp(skips = skips))
            assertEquals(15 + skips.size, phases.size)
            assertEquals((1..13).toList(), phases.filter { it.week > 0 }.map { it.week })
            phases.zipWithNext().forEach { (a, b) -> assertEquals(a.end.plusDays(1), b.start) }
        }
    }
    @Test fun preservedCloudKeysAndWeekOneRules() {
        val c = camp(); val phases = engine.phases(c)
        val prep = engine.tasks(c, phases.first())
        assertEquals("open|all|创建本期课程", prep[1].key)
        assertEquals("open|all|更新本期云空间配套资料", prep[2].key)
        val open = engine.tasks(c, phases[1])
        assertTrue(open.any { it.key.startsWith("open|6|鹅圈子") && it.template.day == "0" })
        assertFalse(engine.templates(phases.first { it.week == 1 }).any { it.notW1 })
        assertTrue(engine.templates(phases.first { it.week == 2 }).any { it.notW1 })
        assertFalse(engine.templates(phases.last()).any { it.title == "提醒本周作业提交截止" })
        assertTrue(engine.templates(phases.last()).any { it.title == "结营典礼直播" })
        assertEquals("exam", phases.first { it.week == 7 }.type)
    }
    @Test fun followupsSurviveClosingAndCompletionSuppressesThem() {
        val c = camp(); val snapshot = Snapshot(listOf(c))
        val after = engine.phases(c).last().end.plusMonths(1)
        val follow = engine.today(snapshot, after)
        assertTrue(follow.isNotEmpty()); assertTrue(follow.all { it.template.follow })
        val complete = snapshot.copy(tasks = follow.associate { it.id to TaskState(true, 1) })
        assertTrue(engine.today(complete, after).isEmpty())
    }

    @Test fun openingNoticeUsesActualOpeningDateAndStopsAtOpening() {
        for (c in listOf(camp(), camp("2026-10-21"))) {
            val snapshot = Snapshot(listOf(c))
            val prep = engine.tasks(c, engine.phases(c).first())
            val notice = prep.single { it.key == "open|all|向已购学员发送开营安排与预习资料" }
            val reply = prep.single { it.template.title == "把开营前企微自动回复同步给同事" }
            val reminders = ReminderPlan(engine)
            assertEquals(c.openDate.minusDays(7), notice.date)
            assertFalse(notice in reminders.summaryTasks(snapshot, notice.date.minusDays(1)))
            assertTrue(notice in reminders.summaryTasks(snapshot, notice.date))
            assertTrue(reply in reminders.summaryTasks(snapshot, reply.date))
            assertFalse(reminders.summaryTasks(snapshot, c.openDate).any { it == notice || it == reply })
        }
    }
    @Test fun openingDatesAndFixedExamWeekdaysStayCorrectForAllSevenOpeningDays() {
        val monday = LocalDate.of(2026, 12, 28)
        for (offset in 0L..6L) {
            val c = camp().copy(openDate = monday.plusDays(offset), examWeek = 1)
            val phases = engine.phases(c)
            val open = phases.single { it.type == "open" }
            val tasks = engine.tasks(c, open)
            val snapshot = Snapshot(listOf(c))
            val byDate = tasksByDate(tasks)
            assertEquals(minOf(monday, c.openDate.minusDays(2)), open.start)
            assertEquals(open.start.minusDays(1), phases.first().end)
            assertEquals(monday.plusDays(6), open.end)
            assertEquals(monday.plusWeeks(1), phases.first { it.week == 1 }.start)
            assertEquals(byDate.keys.filterNotNull().sorted(), byDate.keys.filterNotNull())
            assertTrue(byDate.getValue(null).all { it.date == open.start })
            val anchored = tasks.filter { it.template.daysBeforeOpen != null }
            assertEquals(listOf(2L, 1L, 0L, 0L, 0L, 0L, 0L), anchored.map { it.template.daysBeforeOpen })
            for (task in anchored) {
                val date = c.openDate.minusDays(requireNotNull(task.template.daysBeforeOpen))
                assertEquals(date, task.date)
                assertEquals(open, engine.current(c, date))
                assertTrue(task in byDate.getValue(date))
                assertTrue(task in engine.today(snapshot, date))
                assertFalse(task in engine.today(snapshot, date.minusDays(1)))
            }
            val fixedExam = tasks.single { it.key.startsWith("week-6|5|") }
            assertEquals(monday.plusDays(4), fixedExam.date)
            assertTrue(fixedExam in byDate.getValue(monday.plusDays(4)))
            assertEquals(c.openDate, tasks.single { it.key.startsWith("open|6|鹅圈子") }.date)
            assertEquals(anchored.filter { it.date == c.openDate },
                engine.today(snapshot, c.openDate).filter { it in anchored && it.date == c.openDate })
        }
    }

    @Test fun examPracticeReplacesHomeworkAndItsFollowingReviewExceptGraduation() {
        for (examWeek in 1..12) {
            val c = camp(skips = setOf(1, 6, 8, 12)).copy(examWeek = examWeek)
            val tasks = engine.allTasks(Snapshot(listOf(c)))
            val practice = tasks.single { it.key == "week-7|0|exam-practice" }
            assertEquals(examWeek, practice.phase.week)
            assertEquals(practice.phase.end, practice.date)
            val homeworkWeeks = (1..12).filter { it != examWeek || it == 12 }
            for (day in listOf("5", "0")) {
                val deadlines = tasks.filter { it.template.skipExam && it.template.day == day }
                assertEquals(homeworkWeeks, deadlines.map { it.phase.week })
                val graduation = deadlines.last().template.description
                assertTrue("作业页" in graduation && "问卷" in graduation && "24:00" in graduation && "23:59" in graduation)
            }
            for (day in listOf("1", "3")) {
                val reviews = tasks.filter { it.template.day == day &&
                    (it.template.skipAfterExam || it.key.contains("|closing-homework-12-")) }
                assertEquals(homeworkWeeks.map { it + 1 }, reviews.map { it.phase.week })
            }
        }
    }

    @Test fun rehearsalStaysCurrentFridayThroughSaturdayAndTurnsOverdueOnSunday() {
        val c = camp(skips = setOf(12))
        val snapshot = Snapshot(listOf(c))
        val rehearsal = engine.allTasks(snapshot).single { it.template.title.contains("彩排") && it.phase.week == 13 }
        val friday = rehearsal.phase.start.plusDays(4)
        assertEquals(friday, rehearsal.date)
        assertFalse(rehearsal in engine.today(snapshot, friday.minusDays(1)))
        for (date in listOf(friday, friday.plusDays(1), friday.plusDays(2))) {
            val expected = if (date == rehearsal.phase.end) TaskBucket.OVERDUE else TaskBucket.TODAY
            val groups = taskGroups(engine.today(snapshot, date), date, emptySet(), TaskFilter.PENDING)
            assertEquals(expected, groups.single { rehearsal in it.tasks }.bucket)
        }
        val done = snapshot.copy(tasks = mapOf(rehearsal.id to TaskState(true, 1)))
        assertTrue(rehearsal in engine.today(done, friday.plusDays(1)))
        assertFalse(rehearsal in ReminderPlan(engine).summaryTasks(done, friday.plusDays(1)))
        assertFalse(rehearsal in engine.today(done, friday.plusDays(2)))
    }

    @Test fun completedFollowUpsStayAvailableForUndoWithoutChangingTodaysCount() {
        val c = camp()
        val other = c.copy(id = "other", term = 2)
        val first = engine.trackingTasks(c).first()
        val later = engine.trackingTasks(c).last()
        val inOtherCamp = engine.trackingTasks(other).first()
        val history = listOf(first, later, inOtherCamp)
        val snapshot = Snapshot(listOf(c, other), history.associate { it.id to TaskState(true, 1) })
        val state = AppState(snapshot = snapshot, online = true, loggedIn = true)
        assertEquals(listOf(later, first), engine.completedFollowUps(snapshot, camp = c))
        assertEquals(setOf(first, inOtherCamp), engine.completedFollowUps(snapshot, through = first.date).toSet())
        assertTrue(engine.today(snapshot, later.date).none { it in history })
        assertTrue(history.all { state.canToggle(it) })
        val reopened = snapshot.copy(tasks = snapshot.tasks + (first.id to TaskState(false, 2)))
        assertTrue(first in engine.today(reopened, later.date))
        assertEquals(listOf(later), engine.completedFollowUps(reopened, camp = c))
    }
    @Test fun overdueIsLimitedToCurrentWeek() {
        val c = camp(); val snapshot = Snapshot(listOf(c))
        val date = LocalDate.parse("2026-11-05")
        val today = engine.today(snapshot, date)
        assertTrue(today.any { it.date < date && !it.template.follow && it.template.day != "all" })
        assertTrue(today.filterNot { it.template.follow }.all { it.phase.key == "week-2" })
        assertEquals(snapshot, NativeJson.snapshot(NativeJson.snapshot(snapshot)))
    }

    @Test fun closingAndRegularTasksKeepDistinctCloudKeysAcrossExamWeeks() {
        // Closing tasks share the week-12 key space with regular tasks.
        val validKey = Regex("""(open|(week|rest)-(1[0-2]|[1-9]))\|(all|[0-6])\|.+""")
        for (examWeek in 1..12) {
            val c = camp(skips = setOf(1, 6, 12)).copy(examWeek = examWeek)
            val tasks = engine.allTasks(Snapshot(listOf(c)))
            val duplicates = tasks.groupBy { it.key }.filterValues { it.size > 1 }
            assertTrue("Exam week $examWeek, duplicate keys: ${duplicates.keys}", duplicates.isEmpty())
            for (task in tasks) assertTrue(task.key, validKey.matches(task.key))
        }
    }

    @Test fun reviewsAfterHomeworkAreDueBeforeWednesdayEveningIncludingTheClosingWeek() {
        val c = camp(skips = setOf(3, 12))
        val snapshot = Snapshot(listOf(c))
        val tasks = engine.allTasks(snapshot)
        val reviews = tasks.filter {
            it.key.endsWith("|批改完上周作业，发送到学员打卡评论区") ||
                it.key == "week-12|3|closing-homework-12-review"
        }
        assertEquals((2..13).filterNot { it == c.examWeek + 1 }, reviews.map { it.phase.week })
        for (review in reviews) {
            assertEquals(review.phase.start.plusDays(2), review.date)
            assertEquals("周三晚上前", review.template.time)
            assertNull(review.clockTime)
        }

        val collect = tasks.single { it.key == "week-12|1|closing-homework-12-collect" }
        val review = reviews.last()
        assertTrue("第12周作业" in collect.template.title)
        assertTrue("精选" in review.template.description && "成长值" in review.template.description)
        assertEquals(review.phase, collect.phase)
        assertEquals(review.phase.start, collect.date)
        val lastWeekDone = snapshot.copy(tasks = mapOf(
            "${c.id}|week-12|1|开始整理上周作业批改" to TaskState(true, 1),
            reviews.single { it.phase.week == 12 }.id to TaskState(true, 1)
        ))
        val reminders = ReminderPlan(engine)
        assertTrue(collect in reminders.summaryTasks(lastWeekDone, collect.date))
        assertFalse(review in reminders.summaryTasks(lastWeekDone, collect.date))
        val wednesday = reminders.summaryTasks(lastWeekDone, review.date)
        val cutoff = wednesday.single { it.key == "week-12|3|截止收集毕业作品与展示意愿" }
        assertTrue(wednesday.indexOf(review) in 0 until wednesday.indexOf(cutoff))
    }

    @Test fun wednesdayReviewRankingAndAddressesUnlockOnlyThisCampsThursdayMessages() {
        val c = camp(skips = setOf(12))
        val other = c.copy(id = "other-camp", term = 2)
        val snapshot = Snapshot(listOf(c, other), tasks = mapOf(
            "${c.id}|week-12|3|统计冠军队伍和 Top 5 成员名单" to TaskState(true, 1),
            "${c.id}|week-12|5|逐一私信 Top 5 收集奖品寄送信息" to TaskState(true, 1)
        ))
        val tasks = engine.allTasks(snapshot).filter { it.camp == c }
        assertFalse(tasks.any { it.phase.week == 12 && "Top 5" in it.template.title })
        val review = tasks.single { it.key == "week-12|3|closing-homework-12-review" }
        val ranking = tasks.single { it.key == "week-12|2|closing-final-growth" }
        val addresses = tasks.single { it.key == "week-12|2|closing-top5-addresses" }
        val confirm = tasks.single { it.key == "week-12|2|closing-top5-confirm" }
        val closing = engine.phases(c).single { it.week == 13 }
        val wednesday = closing.start.plusDays(2)
        val thursday = closing.start.plusDays(3)
        val chain = listOf(review, ranking, addresses)
        for (task in chain + confirm) {
            assertEquals(closing, task.phase)
            assertEquals(if (task == confirm) thursday else wednesday, task.date)
            assertNull(task.clockTime)
        }
        assertTrue("精选" in ranking.template.description && "计分" in ranking.template.description)
        assertEquals("批改后", ranking.template.time)
        assertEquals("周三截止", addresses.template.time)
        assertEquals("周四", confirm.template.time)
        assertTrue(confirm.template.follow)
        assertEquals(chain.map { it.key }, confirm.prerequisites.map { it.key })

        val reminders = ReminderPlan(engine)
        val otherReady = snapshot.copy(tasks = snapshot.tasks + chain.associate { "${other.id}|${it.key}" to TaskState(true, 1) })
        assertTrue(reminders.summaryTasks(otherReady, wednesday.minusDays(1)).none { it in chain })
        assertEquals(chain, reminders.summaryTasks(otherReady, wednesday).filter { it in chain })
        assertEquals(chain, reminders.summaryTasks(otherReady, thursday).filter { it in chain })
        assertFalse(confirm in reminders.summaryTasks(otherReady, thursday))
        assertTrue(reminders.summaryTasks(otherReady, thursday).any { it.camp == other && it.key == confirm.key })

        var state = AppState(snapshot = otherReady, online = true, loggedIn = true, today = wednesday)
        for ((index, task) in chain.withIndex()) {
            assertTrue(state.canToggle(task))
            for (downstream in chain.drop(index + 1) + confirm) {
                assertFalse(state.canToggle(downstream))
                assertEquals(task.template.title, state.blockedBy(downstream)?.title)
                assertTrue(task.template.title in downstream.forCard(state).template.description)
            }
            state = state.copy(snapshot = state.snapshot.copy(tasks = state.snapshot.tasks + (task.id to TaskState(true, 1))))
        }
        // Planning a reminder and previewing Thursday are allowed on Wednesday.
        assertTrue(state.ready(confirm))
        assertFalse(state.canToggle(confirm))
        assertTrue("周四起" in confirm.forCard(state).template.description)
        val preview = engine.today(state.snapshot, thursday).single { it.id == confirm.id }
        assertFalse(state.canToggle(preview))
        assertTrue(state.copy(today = thursday).canToggle(preview))
        assertTrue(state.copy(today = closing.end.plusDays(1)).canToggle(confirm))
        val ready = state.snapshot
        assertFalse(confirm in reminders.summaryTasks(ready, wednesday))
        assertTrue(confirm in reminders.summaryTasks(ready, thursday))
        assertTrue(confirm in reminders.summaryTasks(ready, closing.end.plusDays(1)))
        val done = ready.copy(tasks = ready.tasks + (confirm.id to TaskState(true, 1)))
        assertFalse(confirm in reminders.summaryTasks(done, closing.end.plusDays(1)))
        val reopened = done.copy(tasks = done.tasks + (review.id to TaskState(false, 2)))
        assertFalse(confirm.ready(reopened))
        assertTrue(confirm in engine.completedFollowUps(reopened, c))
        for (completed in listOf(ranking, addresses, confirm)) assertTrue(state.copy(snapshot = reopened).canToggle(completed))
    }

    @Test fun pendingAddressSavesCannotUnlockPrivateMessages() {
        val c = camp()
        val tasks = engine.tasks(c, engine.phases(c).last())
        val addresses = tasks.single { it.key == "week-12|2|closing-top5-addresses" }
        val confirm = tasks.single { it.key == "week-12|2|closing-top5-confirm" }
        val review = tasks.single { it.key == "week-12|3|closing-homework-12-review" }
        val ranking = tasks.single { it.key == "week-12|2|closing-final-growth" }
        val snapshot = Snapshot(listOf(c), listOf(review, ranking).associate { it.id to TaskState(true, 1) })
        val saving = AppState(snapshot = snapshot, loggedIn = true, online = true, today = confirm.date,
            pendingCompletions = mapOf(addresses.id to true))
        assertTrue(engine.complete(saving.displaySnapshot, addresses))
        assertFalse(saving.canToggle(confirm))
        val saved = saving.copy(snapshot = snapshot.copy(tasks = snapshot.tasks + (addresses.id to TaskState(true, 1))),
            pendingCompletions = emptyMap())
        assertTrue(saved.canToggle(confirm))
        for (task in listOf(review, ranking, addresses)) {
            assertFalse(saved.copy(pendingCompletions = mapOf(task.id to false)).canToggle(confirm))
            assertFalse(saved.copy(snapshot = saved.snapshot.copy(tasks = saved.snapshot.tasks - task.id)).canToggle(confirm))
        }
    }

    @Test fun groupSharesOnlyAppearOnTuesdayThroughThursdayOfRegularWeeks() {
        val c = camp(skips = setOf(3, 7))
        val shares = engine.allTasks(Snapshot(listOf(c))).filter { it.key.contains("|group-share-") }
        assertEquals(33, shares.size)
        assertTrue(shares.all { it.phase.type == "regular" })
        for (phase in engine.phases(c).filter { it.type == "regular" }) {
            val expected = (2..4).map { day -> "${phase.key}|$day|group-share-$day" to phase.start.plusDays(day - 1L) }
            assertEquals(expected, shares.filter { it.phase == phase }.map { it.key to it.date })
        }
    }

    @Test fun referralMilestonesUseTeachingWeeksAndPreservePostLiveClosingCompletion() {
        for (c in listOf(camp(), camp("2026-11-01", setOf(3, 8)))) {
            val snapshot = Snapshot(listOf(c))
            val referrals = engine.allTasks(snapshot).filter {
                it.template.title in setOf("发布老带新话术", "群发优惠券与推广返现说明")
            }
            assertEquals(listOf(3, 11, 13), referrals.map { it.phase.week })
            for (task in referrals.take(2)) {
                assertEquals(java.time.DayOfWeek.WEDNESDAY, task.date.dayOfWeek)
                assertEquals(task.phase.start.plusDays(2), task.date)
                assertEquals("", task.template.time)
                assertNull(task.clockTime)
                assertTrue(ReminderPlan(engine).summaryTasks(snapshot, task.date).any { it.id == task.id })
            }
            val closing = referrals.last()
            assertEquals(java.time.DayOfWeek.SUNDAY, closing.date.dayOfWeek)
            assertEquals("直播后", closing.template.time)
            assertEquals("week-12|0|群发优惠券与推广返现说明", closing.key)
            val completed = snapshot.copy(tasks = mapOf(closing.id to TaskState(true, 1)))
            assertTrue(engine.complete(completed, closing))
            assertFalse(ReminderPlan(engine).summaryTasks(completed, closing.date).any { it.id == closing.id })
        }
    }

    @Test fun graduationDeadlineAndFlexibleCeremonyUseWeekThirteen() {
        val c = camp(skips = setOf(3, 8))
        val phases = engine.phases(c)
        val closing = phases.single { it.week == 13 }
        val tasks = engine.tasks(c, closing)
        val deadline = tasks.single { it.template.title == "截止收集毕业作品与展示意愿" }
        assertEquals(closing.start.plusDays(2), deadline.date)
        assertEquals(java.time.LocalTime.of(23, 59), deadline.clockTime)
        val ceremony = tasks.single { it.template.title == "结营典礼直播" }
        assertEquals(closing.end, ceremony.date)
        assertNull(ceremony.clockTime)
        assertEquals("week-12|0|结营典礼直播", ceremony.key)
        val selection = tasks.single { it.template.title == "整理作品，与队长确定展示成员" }
        assertEquals(closing.start.plusDays(3), selection.date)
        assertEquals("week-12|5|每队评选并公布 1–2 位毕业展示代表", selection.key)
        val snapshot = Snapshot(listOf(c))
        val ceremonyTitles = engine.today(snapshot, ceremony.date).filter { it.date == ceremony.date && !it.template.follow }.map { it.template.title }
        assertTrue(ceremonyTitles.indexOf("结营典礼直播") < ceremonyTitles.indexOf("各小队代表进行毕业作品展示"))
        assertTrue(ceremonyTitles.indexOf("各小队代表进行毕业作品展示") < ceremonyTitles.indexOf("群发优惠券与推广返现说明"))
        assertTrue(ReminderPlan(engine).summaryTasks(snapshot, ceremony.date).any { it.id == ceremony.id })
        val now = ceremony.date.atTime(8, 0).atZone(BUSINESS_ZONE).toInstant()
        val custom = ceremony.date.atTime(16, 30).atZone(BUSINESS_ZONE).toInstant().toEpochMilli()
        val next = ReminderPlan(engine).next(snapshot, ReminderSettings(summaryTime = java.time.LocalTime.of(7, 0)), now, mapOf(ceremony.id to custom))!!
        assertTrue(next.events.any { it.taskId == ceremony.id })
        assertEquals(custom, next.at)
    }

    @Test fun longTermTrackingUsesClosingDateAndSurvivesTheCampEnd() {
        val c = camp("2028-10-01")
        val phases = engine.phases(c)
        val closing = phases.last().end
        assertEquals(LocalDate.of(2028,12,31), closing)
        val tracking = engine.trackingTasks(c)
        assertEquals(listOf(closing.plusDays(14), LocalDate.of(2029,2,28), LocalDate.of(2029,4,30)), tracking.map { it.date })
        assertTrue(tracking.all { it.phase !in phases })
        val snapshot = Snapshot(listOf(c))
        assertFalse(engine.today(snapshot, closing.plusDays(13)).any { it.id == tracking.first().id })
        assertTrue(ReminderPlan(engine).summaryTasks(snapshot, closing.plusDays(14)).any { it.id == tracking.first().id })
        val completed = snapshot.copy(tasks = mapOf(tracking.first().id to TaskState(true, 1)))
        assertFalse(engine.today(completed, closing.plusMonths(1)).any { it.id == tracking.first().id })
        assertTrue(engine.today(snapshot, closing.plusMonths(5)).containsAll(tracking))
    }

    @Test fun nativePhasesDatesAndEveryTaskKeyMatchActualWebsiteImplementation() {
        val cases = JSONArray(File(requireNotNull(System.getProperty("schedule.webFixture"))).readText()).objects()
        for (case in cases) {
            val skips = case.getJSONArray("skips")
            val c = camp(case.getString("openDate"), (0 until skips.length()).map { skips.getInt(it) }.toSet())
                .copy(term = case.optInt("term", 1), examWeek = case.getInt("examWeek"))
            val expected = case.getJSONArray("phases").objects()
            val phases = engine.phases(c)
            assertEquals(expected.size, phases.size)
            expected.zip(phases).forEach { (web, native) ->
                val label = "term ${c.term} ${c.openDate} ${c.skips} ${native.key}"
                assertEquals(label, web.getString("key"), native.key)
                assertEquals(label, web.getString("type"), native.type)
                assertEquals(label, web.getString("start"), native.start.toString())
                assertEquals(label, web.getString("end"), native.end.toString())
                assertEquals(label, web.optionalString("courseScript"), native.courseScript)
                val keys = web.getJSONArray("keys")
                val dates = web.getJSONArray("dates")
                val tasks = engine.tasks(c, native)
                assertEquals(label, (0 until keys.length()).map { keys.getString(it) }, tasks.map { it.key })
                assertEquals(label, (0 until dates.length()).map { dates.getString(it) }, tasks.map { it.date.toString() })
            }
        }
    }
}
