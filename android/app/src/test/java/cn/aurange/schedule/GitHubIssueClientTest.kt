package cn.aurange.schedule

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.security.MessageDigest

class GitHubIssueClientTest {
    private val repo = GitHubRepo("person", "inbox", 42, "main")
    private val accountUrl = "https://api.github.com/user"
    private val repoUrl = "https://api.github.com/repos/person/inbox"
    private fun account() = JSONObject("""{"id":5,"login":"person"}""")
    private fun repository() = JSONObject("""{"id":42,"owner":{"login":"person","id":5},"full_name":"person/inbox","private":true,"visibility":"private","archived":false,"disabled":false,"has_issues":true,"default_branch":"main"}""")
    private fun privateRepository(transport: GitHubTransport) = GitHubTransport { method, url, token, body ->
        when (url) {
            accountUrl -> GitHubReply(200, account().toString())
            repoUrl -> GitHubReply(200, repository().toString())
            else -> transport.send(method, url, token, body)
        }
    }
    @Test fun accountOrRepositoryChangesBlockImagesTextHistoryAndReconciliationBeforeSendingAnyContent() {
        val cases = listOf(
            account().put("id", 10) to repository(),
            account().put("login", "other") to repository(),
            account() to repository().put("id", 99),
            account() to repository().put("owner", account().put("id", 99)),
            account() to repository().put("owner", account().put("login", "other")),
            account() to repository().put("full_name", "person/replaced"),
            account() to repository().put("private", false),
            account() to repository().put("visibility", "public"),
            account() to repository().put("archived", true),
            account() to repository().put("disabled", true),
            account() to repository().put("has_issues", false),
            account() to repository().put("default_branch", ""),
            account() to repository().apply { remove("private") },
            account() to repository().apply { remove("archived") },
            account() to repository().apply { remove("disabled") },
            account() to repository().apply { remove("has_issues") },
            account() to repository().apply { remove("owner") }
        )
        val draft = IssueDraft(body = "保留本机", binding = "5:42")
        val image = IssueImage("a", "图.png", 1, "image/png")
        for ((user, repository) in cases) {
            val client = GitHubIssueClient(GitHubTransport { method, url, _, body ->
                assertEquals("GET", method)
                assertNull(body)
                when (url) {
                    accountUrl -> GitHubReply(200, user.toString())
                    repoUrl -> GitHubReply(200, repository.toString())
                    else -> error("仓库状态未确认前不得访问附件或正文")
                }
            })
            assertThrows(GitHubProblem::class.java) { client.upload(repo, draft, image, byteArrayOf(1)) }
            assertFalse(assertThrows(GitHubProblem::class.java) { client.create(repo, draft) }.uncertain)
            assertThrows(GitHubProblem::class.java) { client.issues(repo, draft.binding) }
            assertThrows(GitHubProblem::class.java) { client.find(repo, draft.copy(uncertain = true)) }
        }
    }
    @Test fun failedReadBeforeSubmissionIsRetryableAndNeverClaimsAPossibleWrite() {
        val draft = IssueDraft(body = "测试", binding = "5:42")
        for (status in listOf(301, 401, 403, 404, 429, 503)) {
            val client = GitHubIssueClient(GitHubTransport { method, url, _, body ->
                assertEquals("GET", method)
                assertNull(body)
                if (url == accountUrl) GitHubReply(200, account().toString())
                else { assertEquals(repoUrl, url); GitHubReply(status, "private response") }
            })
            val error = assertThrows(GitHubProblem::class.java) { client.create(repo, draft) }
            assertFalse(error.uncertain)
            assertFalse(error.message.orEmpty().contains("private response"))
        }
    }
    @Test fun metadataIsRefreshedBeforeEachAttachmentAndBeforeCreatingIssue() {
        val draft = IssueDraft(body = "测试", binding = "5:42")
        val first = IssueImage("a", "图.png", 1, "image/png")
        var metadata = repository().put("default_branch", "notes/active")
        val methods = mutableListOf<String>()
        val client = GitHubIssueClient(GitHubTransport { method, url, _, body ->
            methods.add(method)
            when {
                url == accountUrl -> GitHubReply(200, account().toString())
                url == repoUrl -> GitHubReply(200, metadata.toString())
                method == "GET" -> {
                    assertTrue(url.endsWith("a.png?ref=notes%2Factive"))
                    GitHubReply(404, "{}")
                }
                method == "PUT" -> {
                    assertEquals("notes/active", JSONObject(body!!).getString("branch"))
                    GitHubReply(201, "{}")
                }
                method == "POST" -> {
                    assertTrue(JSONObject(body!!).getString("body").contains("../blob/notes%2Factive/attachments/"))
                    GitHubReply(201, """{"number":7,"html_url":"https://github.com/person/inbox/issues/7"}""")
                }
                else -> error("意外请求")
            }
        })
        val uploaded = client.upload(repo, draft, first, byteArrayOf(1))
        val ready = draft.copy(images = listOf(first.copy(uploaded = uploaded)))
        metadata.put("private", false)
        assertThrows(GitHubProblem::class.java) { client.upload(repo, draft, first.copy(key = "b"), byteArrayOf(1)) }
        assertThrows(GitHubProblem::class.java) { client.create(repo, ready) }
        metadata = repository().put("default_branch", "new")
        assertThrows(GitHubProblem::class.java) { client.create(repo, ready) }
        assertEquals(1, methods.count { it == "PUT" })
        assertFalse(methods.contains("POST"))
        metadata.put("default_branch", "notes/active")
        assertEquals(7, client.create(repo, ready).number)
        assertEquals(1, methods.count { it == "POST" })
    }
    @Test fun matchingMarkerWithoutMatchingBodyOrReceiptCannotDiscardANewerDraft() {
        val draft = IssueDraft(body = "新内容", binding = "5:42", uncertain = true)
        val marker = GitHubIssueClient.marker(draft)
        for ((text, url) in listOf(
            "旧内容\n\n$marker" to "https://github.com/person/inbox/issues/7",
            "新内容\n\n$marker" to "https://github.com/person/replacement/issues/7"
        )) {
            val client = GitHubIssueClient(privateRepository { method, _, _, _ ->
                assertEquals("GET", method)
                GitHubReply(200, JSONArray().put(JSONObject().put("body", text).put("number", 7).put("html_url", url)).toString())
            })
            assertTrue(assertThrows(GitHubProblem::class.java) { client.find(repo, draft) }.uncertain)
        }
    }
    @Test fun rateLimitAfterMissingApplicationReplacesThePreviousActivationMessage() {
        var response = GitHubReply(404, "{}")
        val client = GitHubIssueClient(GitHubTransport { _, _, _, _ -> response })
        var state = IssueUiState(loaded = true)
        try { client.app("expected-app", "person"); fail() } catch (error: GitHubProblem) { state = state.failed(error) }
        assertTrue(state.activationRequired)
        response = GitHubReply(403, """{"message":"API rate limit exceeded for 192.0.2.1"}""", mapOf("x-ratelimit-remaining" to "0"))
        try { client.app("expected-app", "person"); fail() } catch (error: GitHubProblem) { state = state.failed(error) }
        assertFalse(state.activationRequired)
        assertTrue(state.notice.contains("限流"))
        assertFalse(state.notice.contains("192.0.2.1"))
        assertFalse(state.notice.contains("仓库授权"))
    }
    @Test fun disabledDeviceFlowHasAnActionableSetupError() {
        val client = GitHubIssueClient(GitHubTransport { _, _, _, _ -> GitHubReply(400, """{"error":"device_flow_disabled"}""") })
        try { client.device("public-client"); fail() }
        catch (error: GitHubProblem) { assertTrue(error.activationRequired); assertTrue(error.message.orEmpty().contains("设备流")) }
    }
    @Test fun draftRoundTripRetainsDestinationImagesAndUncertainSubmission() {
        val draft = IssueDraft(body = "标题\n正文", binding = "5:42", uncertain = true,
            images = listOf(IssueImage("image-id", "课程.png", 12, "image/png", "attachments/path.png")))
        assertEquals(draft, IssueCodec.draft(IssueCodec.draft(draft)))
        assertEquals(repo, IssueCodec.repo(IssueCodec.repo(repo)))
    }
    @Test fun issueCreationKeepsFullBodyAndUsesAutomaticTitleAndStableMarker() {
        val draft = IssueDraft(body = "\n# 第3周\n完整话术与链接 https://example.com?a=1&b=2", binding = "5:42")
        val client = GitHubIssueClient(privateRepository { method, url, token, body ->
            assertEquals("POST", method); assertEquals("https://api.github.com/repos/person/inbox/issues", url); assertEquals("private-test-token", token)
            val data = JSONObject(body!!)
            assertEquals("第3周", data.getString("title")); assertTrue(data.getString("body").contains("完整话术与链接")); assertTrue(data.getString("body").contains(GitHubIssueClient.marker(draft)))
            GitHubReply(201, """{"number":7,"html_url":"https://github.com/person/inbox/issues/7"}""")
        }, "private-test-token")
        assertEquals(7, client.create(repo, draft).number)
    }
    @Test fun incompleteImageUploadNeverCreatesAnIssue() {
        var calls = 0
        val client = GitHubIssueClient(GitHubTransport { _, _, _, _ -> calls++; GitHubReply(201, "{}") })
        try { client.create(repo, IssueDraft(body = "图片说明", images = listOf(IssueImage("a", "x.png", 2, "image/png")))); fail() } catch (_: IllegalArgumentException) { }
        assertEquals(0, calls)
    }
    @Test fun existingImageIsVerifiedByGitBlobHashAndNotUploadedTwice() {
        val bytes = byteArrayOf(1, 2, 3); val draft = IssueDraft(body = "截图", binding = "5:42")
        val image = IssueImage("stable-image", "原图.png", 3, "image/png")
        val sha = MessageDigest.getInstance("SHA-1").digest("blob 3\u0000".toByteArray() + bytes).joinToString("") { "%02x".format(it) }
        val methods = mutableListOf<String>()
        val client = GitHubIssueClient(privateRepository { method, _, _, _ -> methods += method; GitHubReply(200, JSONObject().put("sha", sha).toString()) })
        assertEquals("attachments/${draft.id}/stable-image.png", client.upload(repo, draft, image, bytes))
        assertEquals(listOf("GET"), methods)
    }
    @Test fun newImageUploadPreservesOriginalBytesAndDoesNotOverwriteFiles() {
        val bytes = byteArrayOf(0, 1, 2, -1, 100); val draft = IssueDraft(body = "原图", binding = "5:42")
        var calls = 0
        val client = GitHubIssueClient(privateRepository { method, url, _, body ->
            calls++; assertTrue(url.contains("/contents/attachments/${draft.id}/picture.png"))
            if (method == "GET") GitHubReply(404, "{}") else {
                assertEquals("PUT", method)
                val request = JSONObject(body!!)
                assertArrayEquals(bytes, java.util.Base64.getDecoder().decode(request.getString("content")))
                assertFalse(request.has("sha"))
                GitHubReply(201, "{}")
            }
        })
        client.upload(repo, draft, IssueImage("picture", "截图.png", bytes.size.toLong(), "image/png"), bytes)
        assertEquals(2, calls)
    }
    @Test fun repositoryPickerReadsEveryPageAndExcludesOtherOwnersPublicAndDisabledRepositories() {
        var repoPages = 0
        fun item(id: Int) = JSONObject().put("id", id).put("name", "inbox-$id").put("private", true).put("has_issues", true)
            .put("owner", JSONObject().put("login", "person")).put("default_branch", "main")
        val client = GitHubIssueClient(GitHubTransport { _, url, _, _ ->
            if (url.contains("/user/installations?")) GitHubReply(200, JSONObject().put("installations", JSONArray().put(JSONObject().put("id", 8).put("account", JSONObject().put("login", "person")))).toString())
            else {
                repoPages++
                val entries = if (repoPages == 1) (1..100).map { id -> item(id).apply {
                    if (id == 1) put("private", false)
                    if (id == 2) put("archived", true)
                    if (id == 3) put("owner", JSONObject().put("login", "other"))
                    if (id == 4) put("has_issues", false)
                    if (id == 5) put("disabled", true)
                } } else listOf(item(101))
                GitHubReply(200, JSONObject().put("repositories", JSONArray(entries)).toString())
            }
        })
        val repos = client.repositories("person")
        assertEquals(96, repos.size); assertEquals(2, repoPages)
        assertTrue(repos.all { it.owner == "person" && it.id >= 6 })
        assertTrue(repos.any { it.id == 101L })
    }
    @Test fun uncertainSubmissionLookupTraversesPagesAndDoesNotTreatPullRequestsAsMatches() {
        val draft = IssueDraft(body = "需要核对", binding = "5:42", uncertain = true); var calls = 0
        val client = GitHubIssueClient(privateRepository { method, url, _, _ ->
            calls++; assertEquals("GET", method); assertTrue(url.contains("state=all"))
            if (calls == 1) GitHubReply(200, JSONArray((1..100).map { JSONObject().put("number", it).put("body", GitHubIssueClient.marker(draft)).put("pull_request", JSONObject()) }).toString())
            else GitHubReply(200, JSONArray().put(JSONObject().put("number", 101)
                .put("html_url", "https://github.com/person/inbox/issues/101")
                .put("body", "需要核对\r\n\r\n" + GitHubIssueClient.marker(draft))).toString())
        })
        assertEquals(101, client.find(repo, draft)!!.number); assertEquals(2, calls)
    }
    @Test fun serverErrorsAndMalformedCreatedReceiptsRequireReconciliation() {
        for (reply in listOf(GitHubReply(503, "private details"), GitHubReply(201, "{}"))) {
            try { GitHubIssueClient(privateRepository { _, _, _, _ -> reply }).create(repo, IssueDraft(body = "测试", binding = "5:42")); fail() }
            catch (error: GitHubProblem) { assertTrue(error.uncertain); assertFalse(error.message.orEmpty().contains("private details")) }
        }
        try { GitHubIssueClient(privateRepository { _, _, _, _ -> GitHubReply(401, "secret token") }).create(repo, IssueDraft(body = "测试", binding = "5:42")); fail() }
        catch (error: GitHubProblem) { assertFalse(error.uncertain); assertFalse(error.message.orEmpty().contains("secret token")) }
    }
    @Test fun deviceRequestsAndRefreshDoNotIncludeAnApplicationSecret() {
        val requests = mutableListOf<JSONObject>()
        val client = GitHubIssueClient(GitHubTransport { _, url, token, body ->
            assertTrue(url.startsWith("https://github.com/login/")); assertEquals("", token)
            requests += JSONObject(body!!); GitHubReply(200, "{}")
        })
        client.device("public-client"); client.poll("public-client", "device-code"); client.refresh("public-client", "refresh-code")
        assertTrue(requests.all { !it.has("client_secret") }); assertEquals("refresh_token", requests.last().getString("grant_type"))
    }
    @Test fun applicationIdentityAndPermissionsMustMatchBeforeDeviceAuthorization() {
        val reply = JSONObject().put("owner", JSONObject().put("login", "someone-else")).put("permissions", JSONObject().put("issues", "write").put("contents", "write"))
        try { GitHubIssueClient(GitHubTransport { _, _, _, _ -> GitHubReply(200, reply.toString()) }).app("expected-app", "person"); fail() }
        catch (_: IllegalStateException) { }
    }
    @Test fun inputLimitsAndRepositoryPathsCannotBypassValidation() {
        for (draft in listOf(IssueDraft(body = " "), IssueDraft(body = "x".repeat(55001)), IssueDraft(body = "x", images = List(10) { IssueImage("a", "x.png", 1, "image/png") }), IssueDraft(body = "x", images = listOf(IssueImage("a", "x.png", 10_000_001, "image/png"))))) {
            try { GitHubIssueClient.validate(draft); fail() } catch (_: IllegalArgumentException) { }
        }
        try { GitHubRepo("person", "../other", 5, "main"); fail() } catch (_: IllegalArgumentException) { }
    }
}
