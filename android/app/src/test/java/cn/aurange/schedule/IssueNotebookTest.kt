package cn.aurange.schedule

import org.junit.Assert.*
import org.junit.Test

class IssueNotebookTest {
    private val owner = GitHubSession("test", "", 0, "1", "me")
    private val repo = GitHubRepo("me", "inbox", 2, "main")
    private val row = IssueRecord(3, "https://github.com/me/inbox/issues/3", "本机", "2026-12-16", "me/inbox", "1:2")
    @Test fun offlineHistoryAndReceiptRequireAnAccountAndRepositoryIdEvenIfTheNamesMatch() {
        val receipt = IssueReceipt(row.number, row.url)
        val unknown = row.copy(binding = "", title = "缺少 ID 的旧记录")
        val otherAccount = row.copy(binding = "9:2", title = "其他账号")
        val unfiltered = IssueNotebook.empty().merge(listOf(row, unknown, otherAccount))
        val book = IssueNotebookCodec.decode(IssueNotebookCodec.encode(unfiltered))
        assertEquals(3, book.records.size)
        assertEquals(listOf(row), book.recordsFor(owner, repo))
        assertEquals(receipt, book.receiptFor(owner, repo, receipt))
        assertTrue(book.recordsFor(null, repo).isEmpty())
        assertTrue(book.recordsFor(owner, repo.copy(id = 3)).isEmpty())
        assertTrue(book.recordsFor(owner.copy(login = "other"), repo).isEmpty())
        assertNull(book.receiptFor(owner, repo.copy(id = 3), receipt))
        assertNull(book.receiptFor(owner.copy(userId = "7"), repo, receipt))
        assertNull(book.save(book.active.copy(body = "新稿")).receiptFor(owner, repo, receipt))
    }
    @Test fun switchingDestinationImmediatelyClearsOldHistoryAndReceiptEvenIfRefreshFails() {
        val state = IssueUiState(loaded = true, session = owner, repo = repo,
            records = listOf(row), receipt = IssueReceipt(row.number, row.url), historyChecked = "before",
            nextHistoryPage = 4, historyError = "上一个仓库")
        val next = state.switchDestination(repo.copy(name = "b", id = 3), IssueDraft())
        assertTrue(next.records.isEmpty())
        assertNull(next.receipt)
        assertEquals("", next.historyChecked)
        assertEquals("", next.historyError)
        assertEquals(1, next.nextHistoryPage)
    }
    @Test fun existingDraftCannotBeReboundToAnotherAccountOrSameNameReplacement() {
        val original = IssueDraft(body = "仅本机").forDestination(owner, repo)
        val replacement = repo.copy(id = 3)
        assertFalse(original.canUse(owner, replacement))
        assertFalse(original.canUse(owner.copy(userId = "9"), repo))
        assertFalse(original.canUse(null, repo))
        assertThrows(IllegalStateException::class.java) { original.forDestination(owner, replacement) }
        assertThrows(IllegalStateException::class.java) { original.forDestination(owner.copy(userId = "9"), repo) }
        assertEquals(original, original.forDestination(owner, repo))
        assertEquals("me/renamed", original.forDestination(owner, repo.copy(name = "renamed")).repository)
        assertTrue(original.copy(body = "").canUse(owner, replacement))
        assertFalse(original.copy(body = "", uncertain = true).canUse(owner, replacement))
    }
    @Test fun unrelatedLegacyReceiptCannotBreakNextNotebookLoadOrBeAttributedToCurrentRepo() {
        val draft = IssueDraft(body = "待发送", binding = "1:2")
        val receipt = IssueReceipt(7, "https://github.com/me/other/issues/7")
        val book = IssueNotebook.migrate(draft, receipt, repo)
        val decoded = IssueNotebookCodec.decode(IssueNotebookCodec.encode(book))
        assertEquals("待发送", decoded.active.body)
        assertTrue(decoded.records.isEmpty())
    }
    @Test fun migrationPreservesImagePathsUncertaintyAndStableIdentifier() {
        val old = IssueDraft(id = "legacy", body = "旧稿", images = listOf(IssueImage("image", "原图", 42, "image/png", "attachments/legacy/image.png")), binding = "1:2", uncertain = true)
        val repo = GitHubRepo("me", "inbox", 2, "main")
        val migrated = IssueNotebook.migrate(old, IssueReceipt(7, "https://github.com/me/inbox/issues/7"), repo)
        val loaded = IssueNotebookCodec.decode(IssueNotebookCodec.encode(migrated))
        assertEquals(old.id, loaded.active.id); assertEquals(old.images, loaded.active.images)
        assertTrue(loaded.active.uncertain); assertEquals(7, loaded.records.single().number)
    }
    @Test fun independentDraftsSurviveSwitchingAndSuccessfulSubmission() {
        val first = IssueDraft(body = "第一条", binding = "1:2")
        val book = IssueNotebook(first.id, listOf(first)).fresh()
        val second = book.active.copy(body = "第二条")
        val saved = book.save(second).select(first.id)
        assertEquals("第一条", saved.active.body)
        val success = saved.replace(IssueDraft(binding = first.binding)).merge(listOf(IssueRecord(1,"https://github.com/me/inbox/issues/1","第一条","2026-10-27","me/inbox","1:2")))
        assertEquals(listOf("第二条"), success.saved.map { it.body }); assertEquals(1,success.records.size)
        assertEquals("第二条", success.select(second.id).active.body)
    }
    @Test fun historiesAreMergedByAccountRepositoryAndNumberRatherThanTitle() {
        val row = IssueRecord(3,"https://github.com/me/inbox/issues/3","同名","2026-10-27","me/inbox","1:2")
        val book = IssueNotebook.empty().merge(listOf(row)).merge(listOf(row.copy(remoteState = "closed"), row.copy(number = 4, url = "https://github.com/me/inbox/issues/4")))
        assertEquals(2,book.records.size); assertEquals("closed",book.records.first { it.number==3 }.remoteState)
    }
    @Test fun corruptedSnapshotsAndStaleActiveSavesAreRejected() {
        val book=IssueNotebook.empty(); assertThrows(IllegalArgumentException::class.java) { book.save(IssueDraft(body="其他稿")) }
        assertThrows(Exception::class.java) { IssueNotebookCodec.decode("""{"schema":2,"activeId":"missing","drafts":[],"records":[]}""") }
    }
    @Test fun remoteHistoryExcludesPullRequestsAndKeepsPaginationFromRawResponse() {
        val repo=GitHubRepo("me","inbox",2,"main")
        val values=org.json.JSONArray()
        for(i in 1..20) values.put(org.json.JSONObject().put("number",i).put("html_url","https://github.com/me/inbox/issues/$i").put("title","条目 $i").put("created_at","2026-10-27T00:00:00Z").put("state","open").also { if(i==1)it.put("pull_request",org.json.JSONObject()) })
        val api = GitHubIssueClient(GitHubTransport { method, url, _, _ ->
            assertEquals("GET", method)
            when (url) {
                "https://api.github.com/user" -> GitHubReply(200, """{"id":1,"login":"me"}""")
                "https://api.github.com/repos/me/inbox" -> GitHubReply(200,
                    """{"id":2,"full_name":"me/inbox","owner":{"id":1,"login":"me"},"private":true,"archived":false,"disabled":false,"has_issues":true,"default_branch":"main"}""")
                else -> GitHubReply(200, values.toString())
            }
        })
        val page=api.issues(repo,"1:2")
        assertEquals(19,page.entries.size);assertEquals(2,page.nextPage);assertFalse(page.entries.any { it.number==1 })
    }
}
