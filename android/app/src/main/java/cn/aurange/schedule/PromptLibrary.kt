package cn.aurange.schedule

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray

// Keep the original Markdown for display and copying. Only the search index is normalized.
private val weekToken = Regex("""第[\s\p{Z}]*0*([0-9]+)[\s\p{Z}]*周""")
private fun promptSearchText(text: String) =
    weekToken.replace(text.lowercase()) { "第${it.groupValues[1]}周" }

internal data class LibraryPrompt(val id: String, val title: String, val label: String, val body: String) {
    val week = promptSearchText(label.trim())
    private val subject = promptSearchText(title)
    private val content = promptSearchText(body)

    fun matches(term: String) = term in week || term in subject || term in content
}

internal fun searchPrompts(rows: List<LibraryPrompt>, query: String): List<LibraryPrompt> {
    val term = promptSearchText(query.trim())
    if (term.isEmpty()) return rows
    return rows.filter { it.matches(term) }.sortedByDescending { it.week == term }
}

@Composable
fun PromptLibraryDialog(onDismiss: () -> Unit) {
    val context = LocalContext.current
    var state by remember(context) { mutableStateOf<Result<List<LibraryPrompt>>?>(null) }
    LaunchedEffect(context) {
        state = withContext(Dispatchers.IO) {
            runCatching {
                if (!BuildConfig.INCLUDE_PERSONAL_PROMPTS) return@runCatching emptyList()
                val data = context.assets.open("prompt-library.json").bufferedReader().use { JSONArray(it.readText()) }
                List(data.length()) { index ->
                    val row = data.getJSONObject(index)
                    LibraryPrompt(row.getString("id"), row.getString("title"), row.getString("label"), row.getString("body"))
                }
            }
        }
    }
    val rows = state?.getOrNull().orEmpty()
    var query by rememberSaveable { mutableStateOf("") }
    var selectedId by rememberSaveable { mutableStateOf<String?>(null) }
    var feedback by remember { mutableStateOf("") }
    val selected = rows.firstOrNull { it.id == selectedId }
    val listState = rememberLazyListState()
    val goBack = { if (selectedId != null) { selectedId = null; feedback = "" } else onDismiss() }

    Dialog(onDismissRequest = goBack, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.fillMaxSize(), color = Canvas) {
            val focus = LocalFocusManager.current
            Column(Modifier.fillMaxSize().imePadding().padding(horizontal = 20.dp, vertical = 12.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = goBack) { AppIcon(Glyph.Back, if (selected != null) "返回列表" else "返回今日") }
                    Text(if (selected == null) "提示词库" else "提示词详情", style = MaterialTheme.typography.titleLarge,
                        modifier = Modifier.weight(1f))
                    if (selected != null) Button(onClick = {
                        val clipboard = context.getSystemService(ClipboardManager::class.java)
                        clipboard.setPrimaryClip(ClipData.newPlainText(selected.title, selected.body))
                        feedback = "已复制完整提示词。"
                    }) { Text("复制提示词") }
                }
                if (selected != null) {
                    if (feedback.isNotEmpty()) Text(feedback, color = Blue, modifier = Modifier.padding(vertical = 8.dp))
                    key(selected.id) {
                        Column(Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(vertical = 12.dp)) {
                            Text(selected.title, style = MaterialTheme.typography.headlineSmall)
                            Spacer(Modifier.height(16.dp))
                            SelectionContainer { Text(selected.body, style = MaterialTheme.typography.bodyMedium) }
                        }
                    }
                } else {
                    OutlinedTextField(query, { query = it }, modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                        label = { Text("搜索提示词") }, placeholder = { Text("课程主题、周次或正文") }, singleLine = true)
                    val term = query.trim()
                    val matches = remember(rows, term) { searchPrompts(rows, term) }
                    LaunchedEffect(term) { if (matches.isNotEmpty()) listState.scrollToItem(0) }
                    if (matches.isEmpty()) {
                        Text(when {
                            !BuildConfig.INCLUDE_PERSONAL_PROMPTS -> "此安装包未包含个人批改提示词。"
                            state == null -> "正在读取提示词…"
                            state?.isFailure == true -> "当前安装包未载入提示词。"
                            rows.isEmpty() -> "提示词库暂无内容。"
                            else -> "没有找到匹配的提示词。"
                        }, color = Muted, modifier = Modifier.padding(vertical = 12.dp))
                    } else {
                        Surface(color = MaterialTheme.colorScheme.surface, shape = MaterialTheme.shapes.medium) {
                            LazyColumn(state = listState) {
                                items(matches, key = { it.id }) { prompt ->
                                    if (prompt.id != matches.first().id) HorizontalDivider(color = Line)
                                    Row(Modifier.fillMaxWidth().clickable { focus.clearFocus(); selectedId = prompt.id }
                                        .heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 12.dp),
                                        horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                        if (prompt.label.isNotEmpty()) Text(prompt.label, color = Muted, style = MaterialTheme.typography.labelMedium)
                                        Text(prompt.title, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                                        AppIcon(Glyph.ChevronRight, modifier = Modifier.size(16.dp))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
