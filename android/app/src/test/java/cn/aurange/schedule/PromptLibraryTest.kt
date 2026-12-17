package cn.aurange.schedule

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class PromptLibraryTest {
    private val weeks = (1..12).map {
        LibraryPrompt("w$it", "作业 $it", "第${it.toString().padStart(2, '0')}周", "")
    }

    @Test fun equivalentWeekQueriesMatchOneLabelIncludingWeeksTenToTwelve() {
        for (week in 1..12) {
            for (query in listOf("第${week}周", "第0${week}周", " 第 ${week} 周 ", "第　${week}　周")) {
                assertEquals(listOf("w$week"), searchPrompts(weeks, query).map { it.id })
            }
        }
    }

    @Test fun exactWeekPrecedesMentionsWithoutReorderingTheOtherMatches() {
        val rows = listOf(
            LibraryPrompt("intro", "复习第 01 周", "第02周", ""),
            LibraryPrompt("more", "进阶", "第03周", "延续第1周的作品。"),
            weeks.first()
        )
        assertEquals(listOf("w1", "intro", "more"), searchPrompts(rows, "第 1 周").map { it.id })
        assertEquals(listOf("intro", "more", "w1"), searchPrompts(rows, "  ").map { it.id })
    }

    @Test fun searchPreservesTheOriginalMarkdownAndStillFindsNonWeekTerms() {
        val body = "\uFEFF# 第 01 周  \r\n\r\n**API Key** 与网址 🔒\r\n"
        val original = LibraryPrompt("intro", "AI 网站", "", body)
        val rows = listOf(original)
        for (query in listOf("ai 网站", "第1周", "Api key", "网址")) {
            val found = searchPrompts(rows, query).single()
            assertSame(original, found)
            assertEquals(body, found.body)
        }
        assertTrue(searchPrompts(rows, "第11周").isEmpty())
        assertTrue(searchPrompts(emptyList(), "第 1 周").isEmpty())
    }
}
