# 排期数据库安装与升级

排期表和读写接口由 [setup.sql](../setup.sql) 维护。统一登录环境由[主站权限脚本](https://github.com/linliliya/okr-robot/blob/main/access/setup.sql#L130-L142)控制谁能访问每个训练营。新版排期脚本会保留已有的成员检查函数和两条行级读取策略。

## 选择操作

| 情况 | 处理方式 |
| --- | --- |
| 只需补空白提示词库 | 按 [README](../README.md) 中提示词安装说明执行。无需重新建表或调整权限。 |
| 首次安装到已有团队项目 | 先核对身份服务与成员函数。管理员一次性执行完整排期脚本，再按主站部署流程应用统一授权，最后验证成员读写。 |
| 已有排期，需要新增考试周字段或提示词接口 | 先记录当前权限与现有数据备份。测试库通过后，管理员按同一顺序在目标项目执行排期脚本。原营期缺少考试周时默认补第 7 周。 |
| 普通员工突然打不开排期，管理员仍能打开 | 先查下方授权定义。若旧排期脚本把应用权限换成了复盘权限，请主站管理员核查版本、依赖和影响范围后恢复统一授权，再复测。重复运行新版排期脚本会保留现状。 |

## 安装前只读核对

在目标项目的 SQL Editor 查看以下结果。查询不读取员工名单、学员材料或提示词正文。

```sql
select to_regclass('auth.users') as users_table,
       to_regprocedure('auth.uid()') as identity_function,
       to_regrole('authenticated') as signed_in_role,
       to_regrole('anon') as anonymous_role,
       to_regprocedure('public.has_app_access(text)') as app_access,
       to_regprocedure('public.is_camp_review_member()') as legacy_membership,
       pg_get_functiondef(to_regprocedure('public.schedule_require_member(text)')) as schedule_guard;

select tablename, policyname, roles, cmd, qual
from pg_policies
where schemaname = 'public' and tablename in ('schedule_camps','schedule_tasks')
order by tablename, policyname;
```

- 首次安装前，主站至少需要提供一种成员函数。优先使用 `has_app_access(text)` 按训练营标识检查应用权限。仅有 `is_camp_review_member()` 的旧项目沿用原成员范围。两者同时存在时，申请某一应用被拒绝后不会改用旧函数重试。排期专用的 `schedule_require_member(text)` 和两条读取策略由首次安装创建。
- 已接入统一授权时，核对 `schedule_require_member(text)` 与两张表的读取条件是否都按 `has_app_access` 判断当前应用。任务还应关联未删除的营期。两处均要核对，网页能打开并不能证明写入可用。
- 更新前后保存查询结果，核实主站授权定义没有变化。已有旧授权的项目若要切换到统一权限，由主站管理员另行安排。不要用调整员工角色、关闭行级安全或临时允许所有人来修复安装。

## 遇到安装前检查报错

整份脚本以单个事务运行，任何错误都中止。命令行执行时使用 `psql --single-transaction --set ON_ERROR_STOP=1 --file setup.sql` 并预先核对连接目标。避免逐条跳过失败语句继续执行。

| 报错 | 先检查 |
| --- | --- |
| `schedule_auth_dependencies_missing` | 是否选对项目，身份表、身份函数及登录、匿名角色是否齐备。 |
| `schedule_membership_missing` | 是否已安装主站成员函数，参数签名是否正确，返回值是否为单个布尔值。新建的空白数据库须先接入团队身份服务。 |
| `schedule_access_incomplete` | 已有排期对象缺失成员检查或任一标准读取策略。对照主站定义和备份检查是否为未完成的部署或自定义策略。 |
| `schedule_grants_restricted` | 某张排期表的读取权或已有接口执行权已被收回。先由主站确认原有权限安排，避免升级时重新开放。 |

## 验收

在项目根目录运行 `node --test tests/schema.test.js`。测试使用临时 PGlite 和模拟账号，包含旧版兼容、缺失依赖、仅有单个应用权限、重复升级和保留已有任务的检查。

发布前再在测试环境使用真实登录流程验证。已获本应用授权的普通员工、分析员和管理员应能查看排期、读取提示词、修改考试周、勾选任务和新建测试营期。另开会话确认保存结果。停用账号和未获相应应用授权的账号应无法读取或修改该应用数据。只读查询、匿名请求和本地模拟结果都不能代替这一步。
