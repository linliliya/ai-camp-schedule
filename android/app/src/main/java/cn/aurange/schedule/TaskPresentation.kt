package cn.aurange.schedule

import java.time.LocalDate

enum class TaskFilter(val label: String) { ALL("全部"), PENDING("待办"), COMPLETED("已完成") }
enum class TaskBucket(val label: String) {
    TODAY("当天安排"), OVERDUE("逾期事项"), DAILY("日常事务"), FOLLOW("持续跟进"), COMPLETED("已完成"),
    FOLLOW_HISTORY("已完成的跟进 · 按计划日期")
}
data class TaskGroup(val bucket: TaskBucket, val tasks: List<TaskOccurrence>)

fun isOverdue(task: TaskOccurrence, date: LocalDate): Boolean =
    !task.template.follow && task.template.day != "all" && task.date.plusDays(task.template.graceDays) < date

// The original weekday is a storage key. Group anchored tasks by their actual dates.
fun tasksByDate(tasks: List<TaskOccurrence>): Map<LocalDate?, List<TaskOccurrence>> {
    fun groupDate(task: TaskOccurrence): LocalDate? =
        if (task.template.day == "all" && task.template.daysBeforeOpen == null) null else task.date
    return tasks.sortedBy(::groupDate).groupBy(::groupDate)
}

fun TaskOccurrence.forCard(state: AppState, history: Boolean = false): TaskOccurrence {
    if (history) return copy(phase = phase.copy(label = "$date · ${phase.label}"))
    if (state.snapshot.tasks[id]?.completed == true) return this
    val blocker = state.blockedBy(this)
    val hint = when {
        blocker != null -> "请先完成「${blocker.title}」"
        state.awaitingPrizeMessageDate(this) -> "结营周周四起逐一私信，发完后再勾选。"
        else -> return this
    }
    return copy(template = template.copy(description = hint))
}

fun taskGroups(tasks: List<TaskOccurrence>, date: LocalDate, completedIds: Set<String>, filter: TaskFilter): List<TaskGroup> {
    val visible = tasks.distinctBy { it.id }.filter { task -> when (filter) {
        TaskFilter.ALL -> true
        TaskFilter.PENDING -> task.id !in completedIds
        TaskFilter.COMPLETED -> task.id in completedIds
    } }
    val grouped = visible.groupBy { task -> when {
        task.id in completedIds -> TaskBucket.COMPLETED
        task.template.follow -> TaskBucket.FOLLOW
        isOverdue(task, date) -> TaskBucket.OVERDUE
        task.template.day == "all" -> TaskBucket.DAILY
        else -> TaskBucket.TODAY
    } }
    return TaskBucket.entries.mapNotNull { bucket -> grouped[bucket]?.let { TaskGroup(bucket, it) } }
}
