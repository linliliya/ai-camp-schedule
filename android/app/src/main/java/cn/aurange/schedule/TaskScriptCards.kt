package cn.aurange.schedule

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import java.time.Instant

@Composable fun TaskScriptCards(task: TaskOccurrence, engine: ScheduleEngine, state: AppState) {
    val key = task.scriptSessionKey
    val context = LocalContext.current
    val catalog = remember { runCatching { TaskScripts(context.assets.open("task-scripts.json").bufferedReader().use { it.readText() }) }.getOrNull() } ?: return
    val count = remember(task, catalog) { catalog.forTask(task).size }
    if (count == 0) return
    val favoritesStore=remember{context.getSharedPreferences("task-script-favorites", Context.MODE_PRIVATE)}
    var favorites by remember { mutableStateOf(favoritesStore.getStringSet("ids",emptySet()).orEmpty().toSet()) }
    var query by remember(key){mutableStateOf("")}
    var mode by remember(key){mutableStateOf("task")}
    var favoriteMessage by remember(key){mutableStateOf("")}
    var menuOpen by remember(key) { mutableStateOf(false) }
    OutlinedButton(onClick = { menuOpen = true }, modifier = Modifier.fillMaxWidth()) {
        Text("查看话术 · $count 个版本", modifier = Modifier.weight(1f))
        AppIcon(Glyph.ChevronRight, "进入话术子菜单", tint = Blue)
    }
    if (!menuOpen) return
    var now by remember(key) { mutableStateOf(Instant.now()) }
    LaunchedEffect(key) {
        while (true) {
            delay(60_000L - System.currentTimeMillis() % 60_000L)
            now = Instant.now()
        }
    }
    val rows = remember(task, catalog, now) { catalog.forTask(task, now).map { it.forWeek(task.phase.week) } }
    val closing = remember(task.camp, engine) { engine.phases(task.camp).single { it.week == 13 } }
    // A prize message may also be opened from another task via search or favorites.
    val prizeTask = remember(task.camp, engine) {
        engine.tasks(task.camp, closing).firstOrNull { it.template.originalTitle == "closing-top5-confirm" }
    }
    val prizeBlocker = prizeTask?.let(state::blockedBy)
    val allRows = remember(task, catalog, engine) { catalog.forCamp(task, engine) }
    // Disposable on dismiss. Only favorite IDs belong in the persistent store.
    val drafts = remember(key) { mutableStateMapOf<String, Map<String, String>>() }
    Dialog(onDismissRequest = { menuOpen = false }) {
        Surface(color = MaterialTheme.colorScheme.background, shape = RoundedCornerShape(20.dp)) {
            Column(Modifier.fillMaxWidth().heightIn(max = 620.dp).padding(18.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text("任务话术", fontSize = 19.sp, fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 10.dp))
                    TextButton(onClick = { menuOpen = false }) { Text("返回任务") }
                }
                Column(Modifier.weight(1f, fill = false).imePadding().verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
    Text("发送前请核对本期安排和发送对象，补齐时间、入口等留空信息。", color = Amber, fontSize = 12.sp, lineHeight = 20.sp)
    OutlinedTextField(value=query,onValueChange={query=it;if(it.isNotBlank()&&mode=="task")mode="all"},label={Text("搜索全部话术")},singleLine=true,modifier=Modifier.fillMaxWidth())
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement=Arrangement.spacedBy(6.dp)) {
        for((value,label) in listOf("task" to "本任务","all" to "全部","favorites" to "收藏")) FilterChip(selected=mode==value,onClick={mode=value},label={Text(label)})
    }
    if(favoriteMessage.isNotEmpty())Text(favoriteMessage,fontSize=12.sp,color=Blue)
    val scoped=if(mode=="task"&&query.isBlank())rows else allRows
    val words=query.trim().lowercase().split(Regex("\\s+")).filter{it.isNotEmpty()}
    val filtered=scoped.filter{row -> (mode!="favorites"||row.id in favorites)&&words.all{word -> "${row.title} ${row.category} ${row.body}".lowercase().replace(Regex("\\s+"),"").contains(word)}}
    val growth = if(mode=="task"&&query.isBlank())filtered.filter { it.category == "成长值公布" } else emptyList()
    var growthId by remember(key) { mutableStateOf(growth.firstOrNull()?.id.orEmpty()) }
    var chooseGrowth by remember(key) { mutableStateOf(false) }
    val selectedGrowth = growth.firstOrNull { it.id == growthId } ?: growth.firstOrNull()
    val displayed = if(growth.isEmpty())filtered else filtered.filter { it.category != "成长值公布" } + listOfNotNull(selectedGrowth)
    val sharedAudience = displayed.map { "${it.category} · ${it.audience}" }.distinct().singleOrNull()
    SectionTitle("相关话术", subtitle = sharedAudience.orEmpty())
    if(displayed.isEmpty())Text("没有匹配的话术，可换个关键词或切换“全部”。",fontSize=13.sp,color=Muted)
    if (growth.isNotEmpty()) Box {
        OutlinedButton(onClick = { chooseGrowth = true }, modifier = Modifier.fillMaxWidth()) {
            Text("${selectedGrowth?.title} · ${growth.size} 套可选", modifier = Modifier.weight(1f))
            AppIcon(Glyph.ChevronDown, "选择榜单话术版本", tint = Blue)
        }
        DropdownMenu(expanded = chooseGrowth, onDismissRequest = { chooseGrowth = false }, modifier = Modifier.heightIn(max = 340.dp)) {
            growth.forEachIndexed { index, row -> DropdownMenuItem(text = { Text(row.title + if (index == 0) "（本周推荐）" else "") }, onClick = { growthId = row.id; chooseGrowth = false }) }
        }
    }
    for (row in displayed) {
        val notice = row.timingNotice(task.phase, closing, now, prizeBlocker)
        var expanded by remember(key, row.id) { mutableStateOf(false) }
        var copyMessage by remember(key, row.id, notice) { mutableStateOf("") }
        val values = drafts[row.id].orEmpty()
        val preview = remember(row, values) { row.preview(values) }
        val missing = preview.blankFields.size
        Surface(color = MaterialTheme.colorScheme.surface, shape = RoundedCornerShape(16.dp), border = BorderStroke(1.dp, Line)) {
            Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(11.dp)) {
                if (sharedAudience == null) Text("${row.category} · ${row.audience}", fontSize = 11.sp, color = Blue)
                Text(row.contextLabel.ifEmpty { "第${task.camp.term}期 · ${task.phase.label}" }, fontSize = 12.sp, color = Muted)
                TextButton(onClick = { expanded = !expanded; copyMessage = "" }, modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(0.dp)) {
                    Text(row.title, fontSize = 15.sp, color = Ink, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                    AppIcon(if (expanded) Glyph.ChevronDown else Glyph.ChevronRight, if (expanded) "收起话术" else "展开话术", tint = Blue)
                }
                if (notice != null) Text(notice, color = Amber, fontSize = 13.sp, lineHeight = 20.sp,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                if (row.blankFields.isNotEmpty()) Text(
                    if (missing > 0) "还有 $missing 项待填" else "已填齐，请核对",
                    color = if (missing > 0) Amber else Blue, fontSize = 12.sp, lineHeight = 19.sp,
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite }
                )
                if (expanded) {
                    TextButton(onClick={
                        val next=if(row.id in favorites)favorites-row.id else favorites+row.id
                        if(favoritesStore.edit().putStringSet("ids",next).commit()){favorites=next;favoriteMessage="收藏已保存在本机。"}else favoriteMessage="收藏未能保存，请稍后重试。"
                    }){Text(if(row.id in favorites)"取消收藏" else "收藏")}
                    row.notes.forEach { Text(it, fontSize = 12.sp, lineHeight = 20.sp, color = Muted) }
                    if (row.blankFields.isNotEmpty()) {
                        if (missing > 0) Text(
                            "待填　" + preview.blankFields.joinToString("、", transform = ::scriptFieldLabel),
                            color = Muted, fontSize = 12.sp, lineHeight = 19.sp
                        )
                        ScriptFieldEditor(row, values) {
                            drafts[row.id] = it
                            copyMessage = ""
                        }
                        Text("复制内容预览", fontSize = 12.sp, fontWeight = FontWeight.Medium, color = Muted)
                    }
                    Text(preview.body, fontSize = 14.sp, lineHeight = 25.sp, color = Ink)
                    Text("来源：${row.source}\n版本：${catalog.version}", color = Muted, fontSize = 11.sp, lineHeight = 18.sp)
                    OutlinedButton(onClick = {
                        // The app may have been paused with a pre-cutoff message open.
                        val clickTime = Instant.now()
                        if (row.timingNotice(task.phase, closing, clickTime, prizeBlocker) != notice) {
                            now = clickTime
                            return@OutlinedButton
                        }
                        try {
                            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                            clipboard.setPrimaryClip(ClipData.newPlainText(row.title, preview.body))
                            copyMessage = when {
                                notice != null -> "已复制，仅供核对。"
                                missing == 0 -> "已复制，请核对内容后发送。"
                                else -> "已复制。发送前请补齐${preview.blankFields.joinToString("、")}。"
                            }
                        } catch (_: Exception) { copyMessage = "暂时未能复制，请稍后重试。" }
                    }, modifier = Modifier.fillMaxWidth()) {
                        Text(when {
                            notice != null -> "仅复制供核对"
                            missing == 0 -> "复制话术"
                            else -> "复制话术（$missing 项待填）"
                        })
                    }
                    if (copyMessage.isNotEmpty()) Text(copyMessage, color = if (copyMessage.startsWith("暂时")) Danger else Blue,
                        fontSize = 12.sp, lineHeight = 20.sp, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                }
            }
        }
    }
                }
            }
        }
    }
}

private fun scriptFieldLabel(field: String) = field.removeSurrounding("【", "】").removeSurrounding("{{", "}}")

@Composable
private fun ScriptFieldEditor(row: TaskScript, values: Map<String, String>, onChange: (Map<String, String>) -> Unit) {
    var editing by remember(row.id) { mutableStateOf(false) }
    OutlinedButton(onClick = { editing = !editing }, modifier = Modifier.fillMaxWidth()) {
        Text(if (editing) "收起填写区" else "填写本次内容")
    }
    if (!editing) return
    Text("只用于本次预览和复制，返回任务后清空。", color = Muted, fontSize = 12.sp, lineHeight = 19.sp)
    for (field in row.blankFields) {
        val label = scriptFieldLabel(field)
        val link = "链接" in field || "表单" in field || "入口" in field
        OutlinedTextField(
            value = values[field].orEmpty(), onValueChange = { onChange(values + (field to it)) },
            label = { Text(label) }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            keyboardOptions = KeyboardOptions(keyboardType = if (link) KeyboardType.Uri else KeyboardType.Text)
        )
        if ("问卷" in field || "表单" in field) {
            Text("请使用学员填写入口，勿用老师的结果页。", color = Muted, fontSize = 12.sp, lineHeight = 19.sp)
        } else if (field == "【考试信息查询入口】") {
            Text("请填写本次考试的查询入口，开考场次以个人查询结果为准。", color = Muted, fontSize = 12.sp, lineHeight = 19.sp)
        } else if (field.startsWith("相关资料链接")) {
            Text("请核对本期操作指引，示例链接已移除。", color = Muted, fontSize = 12.sp, lineHeight = 19.sp)
        }
    }
    TextButton(onClick = { onChange(emptyMap()) }) { Text("清空本次填写") }
}
