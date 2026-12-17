package cn.aurange.schedule

import org.junit.Assert.*
import org.junit.Test

class TaskScriptFieldsTest {
    private fun script(text: String, id: String = "notice") =
        TaskScript(id, "标题", "通知", "学员群", text, listOf("班主任备注"), "资料来源").forWeek(3)

    @Test fun duplicateFieldsFillBothPositionsWithoutChangingThePreparedCopy() {
        val row = script("【第3周】第【周次】周 【时间】/【时间】 {{链接}}")
        assertEquals(listOf("【时间】", "{{链接}}"), row.blankFields)
        val prepared = row.preview()
        assertEquals(row.body, prepared.body)
        assertEquals("【第3周】第3周 / ", prepared.body)
        val partial = row.preview(mapOf("【时间】" to " 10:00 ", "{{链接}}" to " "))
        assertEquals("【第3周】第3周 10:00/10:00 ", partial.body)
        assertEquals(listOf("{{链接}}"), partial.blankFields)
        val complete = row.preview(mapOf("【时间】" to "{{链接}}", "{{链接}}" to "https://example.test/form?a=1&b=2"))
        assertEquals("【第3周】第3周 {{链接}}/{{链接}} https://example.test/form?a=1&b=2", complete.body)
        assertTrue(complete.blankFields.isEmpty())
        assertEquals(prepared, row.preview())
    }

    @Test fun onlyFreshValuesAndTheApprovedSurveyAreCopied() {
        val row = script("表单【本期飞书报名问卷链接】\nhttps://old.test/a\nhttps://old.test/b\nhttps://old.test/a")
        assertEquals(listOf("【本期飞书报名问卷链接】", "相关资料链接", "相关资料链接 2"), row.blankFields)
        assertFalse("old.test" in row.template)
        val filled = row.preview(mapOf(
            "【本期飞书报名问卷链接】" to "https://example.test/current",
            "相关资料链接" to "https://example.test/instructions",
            "相关资料链接 2" to "https://example.test/faq"
        ))
        assertEquals("表单https://example.test/current\nhttps://example.test/instructions\nhttps://example.test/faq\nhttps://example.test/instructions", filled.body)
        assertTrue(filled.blankFields.isEmpty())
        for (id in listOf("outcome-survey", "outcome-followup")) {
            val survey = script("【学习成果调研问卷】https://approved.test/form", id)
            assertEquals("【学习成果调研问卷】https://approved.test/form", survey.preview().body)
            assertTrue(survey.blankFields.isEmpty())
        }
    }

    @Test fun fixedWordsAndRelativeDeadlinesAreNotEditable() {
        val row = script("【上周排名战报！你上榜了吗？】本周日（【作业截止日期】）")
        assertEquals("【上周排名战报！你上榜了吗？】本周日", row.preview(mapOf("【上周排名战报！你上榜了吗？】" to "无关")).body)
        assertTrue(row.blankFields.isEmpty())
    }
}
