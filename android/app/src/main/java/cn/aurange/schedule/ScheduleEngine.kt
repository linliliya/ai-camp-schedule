package cn.aurange.schedule

import java.time.LocalDate
import java.time.temporal.TemporalAdjusters
import java.time.DayOfWeek

class ScheduleEngine(val sop: SopData) {
    fun phases(camp: Camp): List<Phase> {
        val monday = camp.openDate.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY))
        val openingStart = minOf(monday, camp.openDate.minusDays(2))
        val result = mutableListOf(
            Phase("prep", "开营筹备", "筹", "prep", camp.openDate.minusMonths(1), openingStart.minusDays(1), examOffset = -1 - camp.examWeek),
            Phase("open", "开营周", "开", "open", openingStart, monday.plusDays(6), examOffset = -camp.examWeek, courseScript = "course-w1")
        )
        var start = monday.plusWeeks(1)
        for (n in 1..13) {
            if (n in camp.skips) {
                result += Phase("rest-$n", "休息周", "休", "rest", start, start.plusDays(6))
                start = start.plusWeeks(1)
            }
            val type = when (n) { camp.examWeek -> "exam"; 13 -> "close"; else -> "regular" }
            val label = when (n) { camp.examWeek -> "第${n}周 · 考试"; 12 -> "第12周 · 毕业设计"; 13 -> "第13周 · 结营"; else -> "第${n}周" }
            val course = when {
                n == camp.examWeek -> "course-exam"
                n < camp.examWeek -> "course-w${n + 1}"
                n <= 12 -> "course-w$n"
                else -> null
            }
            result += Phase("week-$n", label, "$n", type, start, start.plusDays(6), n, n - camp.examWeek, course)
            start = start.plusWeeks(1)
        }
        // The provider's calendar can differ from the camp's teaching/exercise week.
        // Match the term and the entire signup-to-query window, not a reused term number alone.
        val batch = sop.examBatches.firstOrNull { candidate ->
            candidate.term == camp.term && result.any {
                it.type != "prep" && it.type != "open" && it.start == candidate.anchor
            } && candidate.weeks.keys.all { it <= result.last().end }
        } ?: return result
        return result.map { phase ->
            val generic = sop.exam[phase.examOffset].orEmpty()
            val retained = if (batch.replace || phase.start >= batch.anchor)
                generic.filter { it.originalTitle == "exam-practice" }
            else generic
            phase.copy(examOverride = retained + batch.weeks[phase.start].orEmpty())
        }
    }

    fun templates(phase: Phase): List<TaskTemplate> {
        val exam = phase.examOverride ?: sop.exam[phase.examOffset].orEmpty()
        return when (phase.type) {
            "prep" -> sop.prep + exam
            "open" -> sop.open + exam
            "rest" -> sop.rest + exam
            "close" -> sop.closing + exam
            else -> sop.regular.filterNot {
                (phase.week == 1 && it.notW1) ||
                    (phase.type == "exam" && phase.week != 12 && it.skipExam) ||
                    (phase.examOffset == 1 && it.skipAfterExam)
            } + exam + sop.extras[phase.week].orEmpty() +
                if (phase.type == "regular") sop.sharing else emptyList()
        }
    }

    private fun TaskTemplate.key(phase: Phase) =
        "${originalWeek ?: phase.key}|${originalDay ?: day}|${originalTitle ?: title}"

    // Resolve the complete chain by stable storage key, even if a task moves to another day.
    private fun prerequisites(task: TaskTemplate, byKey: Map<String, TaskTemplate>): List<TaskPrerequisite> {
        var key = task.afterKey ?: return emptyList()
        val parents = mutableListOf<TaskPrerequisite>()
        while (parents.none { it.key == key }) {
            val parent = byKey[key]
            parents += TaskPrerequisite(key, parent?.title ?: "前置任务")
            key = parent?.afterKey ?: break
        }
        return parents.asReversed()
    }

    fun tasks(camp: Camp, phase: Phase): List<TaskOccurrence> {
        val rows = templates(phase)
        val byKey = if (rows.any { it.afterKey != null }) rows.associateBy { it.key(phase) } else emptyMap()
        // Monday/Tuesday openings extend this phase into the weekend. Fixed exam dates stay in their original week.
        val weekStart = if (phase.type == "open") phase.end.minusDays(6) else phase.start
        return rows.map { task ->
            val date = task.daysBeforeOpen?.let(camp.openDate::minusDays)
                ?: if (task.day == "all") phase.start else weekStart.plusDays(((task.day.toInt() + 6) % 7).toLong())
            val display = if (phase.week == 12 && task.skipExam)
                task.copy(description = "毕业作品交两处。作业页本周日24:00截止，小队毕业问卷第13周周三23:59截止。")
            else task
            TaskOccurrence(camp, phase, display, date, task.key(phase), prerequisites(task, byKey))
        }
    }

    fun trackingTasks(camp: Camp): List<TaskOccurrence> {
        val closing = phases(camp).last().end
        return sop.tracking.map { task ->
            val date = closing.plusMonths(task.afterMonths).plusDays(task.afterDays)
            val phase = Phase("tracking-${task.title}", task.time, "访", "tracking", date, date)
            val key = "${task.originalWeek}|${task.originalDay ?: task.day}|${task.originalTitle ?: task.title}"
            TaskOccurrence(camp, phase, task, date, key)
        }
    }

    private fun campTasks(camp: Camp) = phases(camp).flatMap { tasks(camp, it) } + trackingTasks(camp)
    fun allTasks(snapshot: Snapshot): List<TaskOccurrence> = snapshot.camps.flatMap(::campTasks)
    fun completedFollowUps(snapshot: Snapshot, camp: Camp? = null, through: LocalDate? = null): List<TaskOccurrence> =
        (if (camp == null) allTasks(snapshot) else campTasks(camp)).filter {
            it.template.follow && complete(snapshot, it) && (through == null || it.date <= through)
        }.sortedByDescending { it.date }
    fun complete(snapshot: Snapshot, task: TaskOccurrence): Boolean = snapshot.tasks[task.id]?.completed == true
    fun current(camp: Camp, date: LocalDate): Phase? = phases(camp).firstOrNull { !date.isBefore(it.start) && !date.isAfter(it.end) }

    fun today(snapshot: Snapshot, date: LocalDate): List<TaskOccurrence> {
        return allTasks(snapshot).filter { task ->
            if (task.template.follow) !task.date.isAfter(date) && (!task.template.untilOpen || date < task.camp.openDate) &&
                !complete(snapshot, task) && task.ready(snapshot)
            else !date.isBefore(task.phase.start) && !date.isAfter(task.phase.end) &&
                (task.template.day == "all" || (task.date <= date && (!isOverdue(task, date) || !complete(snapshot, task))))
        }.distinctBy { it.id }.sortedWith(compareBy<TaskOccurrence>(
            { if (isOverdue(it, date)) 0 else if (it.template.follow) 2 else 1 },
            // Keep closing tasks in SOP order, including the untimed review before the 23:59 cutoff.
            { if (it.phase.week == 13) java.time.LocalTime.MAX else it.clockTime ?: java.time.LocalTime.MAX }, { it.camp.term },
            { when (it.phase.type) {
                "close" -> templates(it.phase).indexOf(it.template)
                "open" -> sop.open.indexOf(it.template)
                else -> 0
            } }, { it.template.title }
        ))
    }
}
