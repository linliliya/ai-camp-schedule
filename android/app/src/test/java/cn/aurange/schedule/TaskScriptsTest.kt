package cn.aurange.schedule

import org.junit.Assert.*
import org.junit.Test
import java.io.File

class TaskScriptsTest {
    private val catalog = TaskScripts(File(System.getProperty("schedule.assets"), "task-scripts.json").readText())
    @Test fun allLibraryUsesTheTemplatesOwnWeekWhenSearchingFromAnotherWeek() {
        val sop=NativeJson.sop(File(System.getProperty("schedule.assets"),"schedule.json").readText())
        val engine=ScheduleEngine(sop);val camp=Camp("test",1,java.time.LocalDate.of(2026,10,25),setOf(2,6))
        val phase=engine.phases(camp).first{it.key=="week-2"};val task=engine.tasks(camp,phase).first{it.template.title=="公布上周成长值榜单"}
        val rows = catalog.forCamp(task, engine)
        assertEquals(58, rows.size)
        assertTrue(rows.single { it.id == "course-w12" }.contextLabel.contains("第12周"))
        for (id in listOf("course-w11", "course-w12", "graduation", "graduation-collect", "homework-graduation")) {
            assertBothSubmissionDeadlines(rows.single { it.id == id })
        }
        assertTrue(rows.none { Regex("\\d{4}年\\d+月\\d+日").containsMatchIn(it.body) })
    }

    private fun assertBothSubmissionDeadlines(script: TaskScript) {
        val text = script.body.replace(Regex("""\s+"""), "")
        assertTrue(script.id, "作业页" in text && "问卷" in text)
        assertTrue(script.id, "第12周周日24:00" in text)
        assertTrue(script.id, Regex("""第13周周三(晚上)?23:59""").containsMatchIn(text))
    }

    @Test fun openingPreviewDoesNotPullTheFullFirstLessonIntoPreCampMessages() {
        val engine = ScheduleEngine(NativeJson.sop(File(System.getProperty("schedule.assets"), "schedule.json").readText()))
        for (examWeek in listOf(1, 7, 12)) {
            val camp = Camp("test", 1, java.time.LocalDate.of(2026, 10, 19), examWeek = examWeek)
            val tasks = engine.allTasks(Snapshot(listOf(camp)))
            val notice = tasks.single { it.key == "open|all|向已购学员发送开营安排与预习资料" }
            assertEquals(listOf("opening-notice", "opening-preview"), catalog.forTask(notice).map { it.id })
            assertFalse(tasks.flatMap { catalog.forTask(it) }.any { it.id == "course-w1" })
            val reference = catalog.forCamp(notice, engine).single { it.id == "course-w1" }
            assertTrue("第1周课程" in reference.contextLabel && "仅供查阅" in reference.contextLabel)
            assertFalse(catalog.forTask(notice).any { "24:00" in it.body })
        }
    }

    @Test fun examOnlyMapsPracticeAndLiveUpdatesUnlessGraduationIsAlsoDue() {
        val engine = ScheduleEngine(NativeJson.sop(File(System.getProperty("schedule.assets"), "schedule.json").readText()))
        for (examWeek in 1..12) {
            val camp = Camp("test", 1, java.time.LocalDate.of(2026, 10, 20), examWeek = examWeek)
            val exam = engine.phases(camp).single { it.type == "exam" }
            val tasks = engine.tasks(camp, exam)
            val scripts = tasks.flatMap { catalog.forTask(it) }
            assertFalse(scripts.any { it.id == "homework" || it.id == "homework-sunday" })
            assertTrue("随堂练习" in scripts.single { it.id == "course-exam" }.body)
            val practice = catalog.forTask(tasks.single { it.key == "week-7|0|exam-practice" }).single()
            assertEquals("exam-practice", practice.id)
            assertTrue("随堂练习" in practice.body)
            val daily = tasks.single { it.key.endsWith("|日常：督学 / 答疑 / 辅助讲师直播答疑") }
            val dailyIds = catalog.forTask(daily).map { it.id }
            assertTrue("live" in dailyIds)
            assertEquals(examWeek == 12, "homework-graduation" in dailyIds)
            if (examWeek == 12) {
                val homework = tasks.filter { it.template.skipExam }
                assertEquals(2, homework.size)
                homework.forEach { assertBothSubmissionDeadlines(catalog.forTask(it).single()) }
            }
        }
    }

    @Test fun sundayHomeworkDoesNotReopenTheQuestionnaireAndWeekTwelveExplainsBothDeadlines() {
        for (week in 1..11) {
            val friday = catalog.forKey("week-$week|5|提醒本周作业截止时间").single()
            val sunday = catalog.forKey("week-$week|0|提醒本周作业提交截止").single().forWeek(week)
            assertEquals("homework", friday.id)
            assertEquals("homework-sunday", sunday.id)
            assertTrue("24:00" in sunday.body)
            assertFalse("答疑问卷" in sunday.body)
            assertFalse(sunday.blankFields.any { "答疑问卷" in it })
        }
        for (key in listOf("week-12|5|提醒本周作业截止时间", "week-12|0|提醒本周作业提交截止")) {
            val script = catalog.forKey(key).single().forWeek(12)
            assertEquals("homework-graduation", script.id)
            assertBothSubmissionDeadlines(script)
        }
    }

    @Test fun graduationFormMessagesKeepTheLinkBlankAndTheShowcaseVoluntary() {
        val messages = mapOf(
            "week-12|1|发送毕业作品提交与展示意愿问卷" to "graduation-collect",
            "week-12|1|再次提醒学员提交毕业作品" to "graduation-monday",
            "week-12|3|再次提醒学员提交毕业作品" to "graduation-wednesday"
        )
        for ((key, id) in messages) {
            val message = catalog.forKey(key).single().forWeek(if (id == "graduation-collect") 12 else 13)
            assertEquals(id, message.id)
            assertEquals(listOf("【本期本小队问卷链接】"), message.blankFields)
            assertTrue(id, "自愿" in message.body && "一次" in message.body && "23:59" in message.body)
        }
    }

    @Test fun topFiveMessageConfirmsDeliveryAfterAddressesWereCollected() {
        val script = catalog.forKey("week-12|2|closing-top5-confirm").single().forWeek(13)
        assertEquals("top5-prize-info", script.id)
        assertTrue("已收到" in script.body || "已经收到" in script.body)
        assertFalse(Regex("填写|收集表|已寄出").containsMatchIn(script.body))
        assertFalse("【本期奖品信息收集表链接】" in script.blankFields)
        assertFalse(catalog.forKey("week-12|2|closing-top5-addresses").any { it.id == script.id })
        assertTrue(catalog.forKey("week-12|5|逐一私信 Top 5 收集奖品寄送信息").isEmpty())
    }

    @Test fun scriptsUseRelativeDeadlinesAndLeaveUnknownFactsBlank() {
        val homework=catalog.forKey("week-6|5|提醒本周作业截止时间").single().forWeek(6)
        assertTrue(homework.body.contains("本周日晚24:00"))
        assertTrue(homework.body.contains("第6周"))
        assertFalse(homework.body.contains("本周日（）"))
        assertFalse(homework.body.contains("【本周答疑问卷链接】"))
        assertTrue(homework.blankFields.contains("【本周答疑问卷链接】"))
        assertFalse(homework.blankFields.contains("【作业截止日期】"))
        assertTrue(catalog.forKey("week-7|4|提醒报考学员完成实名认证").isEmpty())
        val registration = catalog.forKey("week-6|5|exam-registration")
        assertEquals(listOf("exam-registration", "exam-supplement"), registration.map { it.id })
        for (row in registration) {
            val message = row.forWeek(6)
            assertTrue("【本期飞书报名问卷链接】" in message.blankFields)
            assertTrue("【学员交件截止时间】" in message.blankFields)
            assertTrue("【考试信息查询日期】" in message.blankFields)
            assertFalse(Regex("审核中|初始密码|https?://|12\\s*月").containsMatchIn(message.body))
        }
        assertEquals("exam-deadline", catalog.forKey("week-6|0|exam-deadline").single().id)
        val query = catalog.forKey("week-7|5|exam-query").single().forWeek(7)
        assertEquals("exam-query", query.id)
        assertTrue("【考试信息查询入口】" in query.blankFields)
    }
    @Test fun flexibleCampDatesDoNotChangeScriptBodies() {
        val sop=NativeJson.sop(File(System.getProperty("schedule.assets"),"schedule.json").readText())
        val engine=ScheduleEngine(sop)
        val camps=listOf(
            Camp("original",1,java.time.LocalDate.of(2026,10,25)),
            Camp("rescheduled",2,java.time.LocalDate.of(2027,1,6),setOf(2,6))
        )
        val libraries=camps.map { camp ->
            val phase=engine.phases(camp).first { it.key=="week-2" }
            val task=engine.tasks(camp,phase).first { it.template.title=="公布上周成长值榜单" }
            catalog.forCamp(task,engine).associate { it.id to it.body }
        }
        assertEquals(58,libraries.first().size)
        assertEquals(libraries.first(),libraries.last())
    }
    @Test fun keysMatchAllTwelveCourseWeeksAndReferralsWithoutChangingOccurrences() {
        val sop = NativeJson.sop(File(System.getProperty("schedule.assets"), "schedule.json").readText())
        val engine = ScheduleEngine(sop)
        for (examWeek in listOf(6, 7)) {
            val c = Camp("test", 1, java.time.LocalDate.of(2026,10,25), setOf(6), examWeek = examWeek)
            val phases = engine.phases(c)
            val notices = phases.filter { it.week in 1..12 }.map { phase ->
                val task = engine.tasks(c, phase).single { it.template.originalTitle == "发布课程及打卡等更新提醒" }
                assertEquals("${phase.key}|1|发布课程及打卡等更新提醒", task.key)
                assertTrue(task.template.title.contains("同步私信学员"))
                assertTrue(task.template.description.contains("本期全体学员群发私信"))
                val script = catalog.forTask(task).single()
                assertTrue(script.notes.any { it.contains("群发私信") })
                assertFalse(script.body.contains("群发私信"))
                script.id
            }
            assertEquals((1..12).map { week -> when {
                week < examWeek -> "course-w${week + 1}"
                week == examWeek -> "course-exam"
                else -> "course-w$week"
            } }, notices)
        }
        for (week in listOf(3,11)) assertEquals(if (week == 3) "referral" else "referral-w11",catalog.forKey("week-$week|3|发布老带新话术").single().id)
        assertEquals("referral-closing",catalog.forKey("week-12|0|群发优惠券与推广返现说明").single().id)
        assertTrue(catalog.forKey("unknown").isEmpty())
    }
    @Test fun variablesAndOperationalNotesAreSeparateFromCopyBody() {
        val row = catalog.forKey("week-2|5|提醒本周作业截止时间").single()
        assertTrue(row.variables.contains("【周次】"));assertTrue(row.variables.contains("【本周答疑问卷链接】"))
        assertFalse(row.body.contains(row.notes.first()))
    }
    @Test fun growthVersionsRotateAndExamTemplatesHaveCurrentCampVariables() {
        assertTrue(catalog.forKey("week-1|1|公布上周成长值榜单").isEmpty())
        for (week in 2..12) {
            val rows = catalog.forKey("week-$week|1|公布上周成长值榜单")
            assertEquals(10, rows.size)
            assertEquals("growth-${(week-2)%10+1}", rows.first().id)
            assertTrue(rows.none { it.body.contains("本周") })
            assertTrue(rows.all { it.variables.isEmpty() })
        }
        val exam = catalog.forKey("week-7|5|核对本期考试日期与场次，发送考前提醒")
        assertEquals(2, exam.size)
        assertTrue(exam.first().variables.contains("【上午场开考时间】"))
        assertTrue(exam.last().variables.contains("【下午场开考时间】"))
    }
}
