package cn.aurange.schedule

import org.json.JSONObject
import java.time.Instant
import java.time.LocalDateTime

private val scriptToken = Regex("【[^【】\\n]+】|\\{\\{[^}\\n]+\\}\\}")
private val guideLinkToken = Regex("【相关资料链接(?: \\d+)?】")
private val guideUrl = Regex("https?://[^\\s【】{}]+", RegexOption.IGNORE_CASE)
private fun fieldName(token: String) = if (guideLinkToken.matches(token)) token.drop(1).dropLast(1) else token

data class TaskScript(val id: String, val title: String, val category: String, val audience: String, val body: String,
                      val notes: List<String>, val source: String, val blankFields: List<String> = emptyList(),
                      val contextLabel: String = "", val template: String = body, val contextPhase: Phase? = null) {
    val variables get() = scriptToken.findAll(body).map { it.value }.distinct().filterNot {
        Regex("^【第\\d+周").containsMatchIn(it) || it in setOf("【学习成果调研问卷】", "【上周学习打卡排行榜·重磅出炉】", "【重磅发布！上周学习王者是谁？】", "【上周排名战报！你上榜了吗？】")
    }.map(::fieldName).toList().plus(blankFields).distinct()
}

data class ScriptPreview(val body: String, val blankFields: List<String>)

// A task keeps its storage ID when a camp is rescheduled. Temporary links must
// follow the actual schedule, while unrelated completion changes can be ignored.
internal val TaskOccurrence.scriptSessionKey get() = id to camp

fun TaskScript.preview(values: Map<String, String> = emptyMap()): ScriptPreview {
    val text = scriptToken.replace(template) { match ->
        val field = fieldName(match.value)
        if (field in blankFields) values[field].orEmpty().trim() else match.value
    }
    return ScriptPreview(text, blankFields.filter { values[it].isNullOrBlank() })
}

fun TaskScript.forWeek(week: Int): TaskScript {
    var text = body.replace("【周次】", week.toString())
        .replace("本周日（【作业截止日期】）", "本周日")
        .replace("【作业截止日期】", "本周日")
    if (id !in setOf("outcome-survey", "outcome-followup")) {
        val links = mutableMapOf<String, String>()
        text = guideUrl.replace(text) { match ->
            links.getOrPut(match.value) { if (links.isEmpty()) "【相关资料链接】" else "【相关资料链接 " + (links.size + 1) + "】" }
        }
    }
    val prepared = copy(template = text, blankFields = copy(body = text).variables)
    return prepared.copy(body = prepared.preview().body)
}

private fun Phase.questionCutoff(): LocalDateTime = end.minusDays(1).atTime(14, 0)

// Menus in the full library may refer to a different week from the open task.
// This notice is for the operator only and never enters the copied message.
fun TaskScript.timingNotice(taskPhase: Phase, closing: Phase, now: Instant, prizeBlocker: TaskPrerequisite? = null): String? {
    val phase = contextPhase ?: taskPhase
    val local = now.atZone(BUSINESS_ZONE).toLocalDateTime()
    val today = local.toLocalDate()
    return when (id) {
        "exam-2026-12-registration", "exam-2026-12-supplement", "exam-2026-12-deadline" ->
            if (local >= phase.end.atTime(23, 59)) "学员交件已于周日 23:59 截止，本条已过期，仅供核对。" else null
        "exam-2026-12-query" -> {
            val queryDay = phase.start.plusDays(4)
            when {
                today < queryDay -> "当前仅供预览。请在查询日提醒报考学员核对考试信息。"
                today > queryDay -> "查询日提醒已过期，仅供核对。"
                else -> null
            }
        }
        "top5-prize-info" -> when {
            prizeBlocker != null -> "当前仅供预览。请先完成「${prizeBlocker.title}」"
            today < closing.start.plusDays(3) -> "当前仅供预览。请在结营周周四起，核对排名和收件信息后逐一私信。"
            else -> null
        }
        "question-collect", "question-deadline", "homework" ->
            if (local >= phase.questionCutoff()) "答疑问卷已于周六 14:00 截止，本条已过期，仅供核对。" else null
        "live" -> if (today >= phase.end) "周六的直播提醒已过期，仅供核对。" else null
        "homework-only", "homework-sunday" -> when {
            today > phase.end -> "本周作业已截止，本条已过期，仅供核对。"
            id == "homework-sunday" && today != phase.end -> "“今天截止”限对应周日使用，当前仅供核对。"
            else -> null
        }
        "graduation-collect", "homework-graduation", "graduation-monday", "graduation-wednesday" -> {
            val wednesday = closing.start.plusDays(2)
            when {
                local >= wednesday.atTime(23, 59) -> "毕业问卷已于第 13 周周三 23:59 截止，本条已过期，仅供核对。"
                id == "graduation-wednesday" && today != wednesday -> "“今晚截止”限结营周周三使用，当前仅供核对。"
                phase.week == 12 && today > phase.end -> "作业页已截止，请改用第 13 周的毕业问卷提醒。"
                else -> null
            }
        }
        else -> null
    }
}

class TaskScripts(text: String) {
    private val json = JSONObject(text)
    val version: String = json.getString("version")
    private val scripts = json.getJSONArray("scripts").let { array -> (0 until array.length()).map { array.getJSONObject(it) }.associate { value ->
        val source = value.getJSONObject("source")
        val notes = value.getJSONArray("notes")
        value.getString("id") to TaskScript(value.getString("id"), value.getString("title"), value.getString("category"), value.getString("audience"),
            value.getString("body"), (0 until notes.length()).map { notes.getString(it) }, source.getString("file").substringAfterLast('/') + " · " + source.getString("section"))
    } }
    init { require(json.getInt("schema") == 1) }
    fun forKey(key: String): List<TaskScript> = json.getJSONObject("mapping").optJSONArray(key)?.let { ids -> (0 until ids.length()).mapNotNull { scripts[ids.getString(it)] } }.orEmpty()
    // Old tasks remain on the calendar, but their generic signup must not compete with this batch.
    private val genericRegistration = setOf("exam-registration", "exam-deadline", "exam-query")
    private fun mappedScripts(task: TaskOccurrence): List<TaskScript> {
        val id = task.template.originalTitle ?: task.template.title
        if (task.phase.examOverride != null && id in genericRegistration) return emptyList()
        if (id == "发布课程及打卡等更新提醒") return listOfNotNull(task.phase.courseScript?.let(scripts::get))
        return forKey(task.key).filterNot { task.phase.type == "exam" && (it.id == "homework" || it.id == "homework-only") }
    }

    fun forTask(task: TaskOccurrence, now: Instant = Instant.now()): List<TaskScript> {
        val local = now.atZone(BUSINESS_ZONE).toLocalDateTime()
        val homeworkOnly = local >= task.phase.questionCutoff() && local.toLocalDate() <= task.phase.end
        return mappedScripts(task).filterNot { it.id == "homework-only" }.map { row ->
            if (homeworkOnly && row.id == "homework") scripts["homework-only"] ?: row else row
        }
    }

    fun forCamp(task: TaskOccurrence, engine: ScheduleEngine): List<TaskScript> {
        val occurrences = engine.phases(task.camp).flatMap { engine.tasks(task.camp, it) } + engine.trackingTasks(task.camp)
        val selected = mutableMapOf<String, Phase>()
        for (occurrence in occurrences) for (script in mappedScripts(occurrence)) {
            if (script.id !in selected || occurrence.phase.key == task.phase.key) selected[script.id] = occurrence.phase
        }
        return scripts.values.mapNotNull { row ->
            val phase = selected[row.id]
            if (phase != null) row.forWeek(phase.week).copy(contextLabel = "第${task.camp.term}期 · ${phase.label}", contextPhase = phase)
            else {
                // Course handouts without an assigned notice remain searchable, never attached to the opening preview.
                val week = row.id.removePrefix("course-w").toIntOrNull()?.takeIf { it in 1..12 } ?: return@mapNotNull null
                row.forWeek(week).copy(contextLabel = "第${week}周课程 · 仅供查阅")
            }
        }
    }
}
