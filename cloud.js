(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ScheduleCloud = api;
})(typeof window === 'object' ? window : globalThis, function () {
  'use strict';

  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + 'T12:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === value && value >= '2000-01-01' && value <= '2100-12-31';
  }
  function normalizeCamp(value) {
    if (!value || !Number.isInteger(value.term) || value.term < 1 || value.term > 10000 || !validDate(value.openDate)) throw new Error('营期格式不正确');
    const skips = value.skips || [];
    if (!Array.isArray(skips) || skips.some(n => !Number.isInteger(n) || n < 1 || n > 12)) throw new Error('休息周格式不正确');
    const examWeek = value.examWeek ?? value.exam_week;
    if (examWeek !== undefined && (!Number.isInteger(examWeek) || examWeek < 1 || examWeek > 12)) throw new Error('考试周请选择第 1～12 周。');
    return { term: value.term, openDate: value.openDate, skips: [...new Set(skips)].sort((a, b) => a - b),
      ...(examWeek !== undefined ? {examWeek} : {}) };
  }
  function normalizeList(values) {
    if (!Array.isArray(values) || values.length > 200) throw new Error('营期格式不正确');
    const result = values.map(normalizeCamp);
    if (new Set(result.map(c => c.term)).size !== result.length) throw new Error('期数重复');
    return result;
  }
  function parseShare(hash) {
    try {
      const text = decodeURIComponent(String(hash || '').replace(/^#/, ''));
      if (!text) return [];
      return normalizeList(text.split(',').map(part => {
        const bits = part.split(':');
        if (bits.length < 2 || bits.length > 3 || !/^\d+$/.test(bits[0])) throw new Error('链接格式不正确');
        return { term: Number(bits[0]), openDate: bits[1], skips: bits[2] ? bits[2].split('.').map(Number) : [] };
      }));
    } catch (_) { return []; }
  }
  function readLegacy(storage, hash, campKey, doneKey) {
    let local = [], done = {}, warning = '';
    try { local = normalizeList(JSON.parse(storage.getItem(campKey) || '[]')); }
    catch (_) { warning = '本机旧排期无法直接读取，原始数据仍保留在浏览器中。'; }
    try {
      const value = JSON.parse(storage.getItem(doneKey) || '{}');
      if (value && !Array.isArray(value) && typeof value === 'object') done = value;
    } catch (_) { warning = '本机旧勾选记录无法直接读取，原始数据仍保留在浏览器中。'; }
    return { local, shared: parseShare(hash), done, warning };
  }
  function errorOf(error, status) {
    if (error && error.scheduleError) return error;
    const raw = String(error && error.message || error || '');
    const code = String(error && error.code || '');
    let kind = 'network', message = '暂时无法连接云端。没有确认保存成功，请刷新后核对。';
    status = status ?? error?.status;
    if (/Invalid login credentials/i.test(raw)) { kind = 'auth'; message = '邮箱或密码不正确。'; }
    else if (/Email not confirmed/i.test(raw)) { kind = 'auth'; message = '请先完成邮箱验证。'; }
    else if (status === 401) { kind = 'auth'; message = '登录已过期，请重新登录。'; }
    else if (status === 403 || code === '42501' || /schedule_members_only/.test(raw)) { kind = 'member'; message = '这个账号没有排期访问权限，请联系管理员。'; }
    else if (/schedule_conflict/.test(raw)) { kind = 'conflict'; message = '这条记录已被其他人修改或删除。'; }
    else if (['PGRST202', '42P01', '42883'].includes(code)) { kind = 'setup'; message = '云端排期服务尚未就绪，请联系管理员。'; }
    else if (code === '23505') { kind = 'duplicate'; message = '团队排期中已经有这个期数，请刷新后查看。'; }
    else if (/^22|^235/.test(code)) { kind = 'invalid'; message = '排期内容格式不正确，请检查期数、日期和休息周。'; }
    else if (['PGRST301','PGRST303'].includes(code) || /JWT expired|refresh token|session missing/i.test(raw)) { kind = 'auth'; message = '登录已过期，请重新登录。'; }
    const result = new Error(message);
    result.code = kind; result.scheduleError = true;
    return result;
  }

  class Store {
    constructor(client, program, onChange) {
      if (!['ai', 'crawler'].includes(program)) throw new Error('Unknown schedule program');
      this.client = client; this.program = program; this.onChange = onChange || (() => {});
      this.epoch = 0; this.readSequence = 0; this.authSequence = 0;
      this.state = { phase: 'loading', user: null, camps: [], tasks: {}, busy: false, online: false, realtime: false, lastSync: null, error: '' };
    }
    emit() { this.onChange(this.state); }
    async rpc(name, params = {}) {
      const epoch = this.epoch;
      try {
        const result = await this.client.rpc(name, { p_program: this.program, ...params });
        if (result.error) throw errorOf(result.error,result.status);
        if (epoch !== this.epoch) throw errorOf('session missing');
        return result.data;
      } catch (error) {
        const e = errorOf(error);
        // 任何端点明确拒绝身份时，立即清除这次登录的数据。不要等下一次读取。
        if (epoch === this.epoch && this.state.user && ['auth','member'].includes(e.code)) {
          this.resetSession(e.code === 'auth' ? null : this.state.user, e.message);
        }
        throw e;
      }
    }
    async start() {
      const epoch = this.epoch, initialSequence = this.authSequence;
      this.auth = this.client.auth.onAuthStateChange((event, session) => {
        if (event === 'TOKEN_REFRESHED' && this.state.phase === 'login') return;
        const sequence = ++this.authSequence;
        setTimeout(() => { if (!this.stopped && sequence === this.authSequence) this.setSession(session); }, 0);
      });
      try {
        const { data, error } = await this.client.auth.getSession();
        if (error) throw error;
        if (epoch === this.epoch && initialSequence === this.authSequence) await this.setSession(data.session);
      } catch (error) {
        if (epoch === this.epoch && initialSequence === this.authSequence) this.resetSession(null,errorOf(error).message);
      }
    }
    disconnect() {
      clearInterval(this.timer); clearTimeout(this.debounce);
      this.timer = null; this.reading = null; this.writing = false;
      if (this.channel) { this.client.removeChannel(this.channel); this.channel = null; }
    }
    resetSession(user, error = '') {
      this.epoch++; this.authSequence++; this.disconnect();
      const phase = !user ? 'login' : error ? 'blocked' : 'loading';
      this.state = { phase, user: user || null, camps: [], tasks: {}, busy: false, online: false, realtime: false, lastSync: null, error };
      this.emit();
    }
    async setSession(session, force = false) {
      const user = session && session.user;
      if (this.stopped || (!force && (user ? user.id === this.state.user?.id : this.state.phase === 'login'))) return;
      this.resetSession(user);
      if (!user) return;
      const epoch = this.epoch;
      await this.refresh();
      if (epoch === this.epoch) this.watch();
    }
    watch() {
      if (this.timer || this.stopped || !this.state.user) return;
      const epoch = this.epoch;
      let ticks = 0;
      this.timer = setInterval(() => {
        if (epoch === this.epoch && (!this.hidden || ++ticks % 4 === 0)) this.refresh();
      }, 15000);
      if (this.timer.unref) this.timer.unref();
      this.subscribe();
    }
    setHidden(hidden) {
      this.hidden = hidden;
      if (!hidden) return this.refresh();
    }
    markOffline() {
      if (this.state.phase !== 'ready') return;
      // 断网前发出的请求即使迟到成功，也不能把旧快照重新切回可编辑状态。
      this.readSequence++;
      this.state.online = false;
      this.emit();
    }
    subscribe() {
      const epoch = this.epoch;
      const refresh = () => {
        if (epoch !== this.epoch || this.hidden) return;
        clearTimeout(this.debounce);
        this.debounce = setTimeout(() => { if (epoch === this.epoch && !this.hidden) this.refresh(); }, 150);
      };
      this.channel = this.client.channel('schedule-' + this.program + '-' + epoch)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_camps', filter: 'program=eq.' + this.program }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'schedule_tasks', filter: 'program=eq.' + this.program }, refresh)
        .subscribe(status => {
          if (epoch !== this.epoch) return;
          this.state.realtime = status === 'SUBSCRIBED'; this.emit();
          if (status === 'SUBSCRIBED') refresh();
        });
    }
    refresh() {
      if (this.stopped || !this.state.user || this.writing) return Promise.resolve(false);
      // 同一会话只读一次。期间的轮询和实时通知合并成一次补读，先让本次结果生效。
      const pending = this.reading;
      if (pending) {
        pending.next ??= pending.promise.then(() => pending.epoch === this.epoch && this.refresh());
        return pending.next;
      }
      const read = this.reading = { epoch: this.epoch };
      read.promise = this.readSnapshot(read.epoch, this.readSequence).finally(() => {
        if (this.reading === read) this.reading = null;
      });
      return read.promise;
    }
    async readSnapshot(epoch, sequence) {
      try {
        const snapshot = await this.rpc('schedule_snapshot');
        if (epoch !== this.epoch || sequence !== this.readSequence) return false;
        const camps = snapshot.camps.map(c => ({ ...normalizeCamp({ ...c, openDate: c.open_date }), id: c.id, version: c.version, updatedAt: c.updated_at }));
        const tasks = {};
        for (const task of snapshot.tasks) tasks[task.camp_id + '|' + task.task_key] = task;
        const reconnecting = this.state.phase === 'blocked';
        Object.assign(this.state, { camps, tasks, phase: 'ready', online: true, lastSync: new Date(), error: '' });
        if (reconnecting) this.watch();
        this.emit(); return true;
      } catch (error) {
        if (epoch !== this.epoch || sequence !== this.readSequence) return false;
        const e = errorOf(error);
        if (e.code === 'setup') {
          this.state.camps = []; this.state.tasks = {}; this.state.phase = 'blocked';
        } else if (this.state.phase !== 'ready') this.state.phase = 'blocked';
        this.state.error = e.code === 'network' ? '暂时无法读取团队排期，请稍后重试。' : e.message;
        this.state.online = false; this.emit(); return false;
      }
    }
    async mutate(name, params) {
      return this.runWrite(() => this.rpc(name, params));
    }
    async runWrite(write) {
      if (this.state.phase !== 'ready' || !this.state.online || this.state.busy) throw errorOf(new Error('not ready'));
      const epoch = this.epoch;
      this.writing = this.state.busy = true; this.readSequence++; this.emit();
      let result, failure;
      try { result = await write(epoch); }
      catch (error) { failure = error; }
      if (epoch !== this.epoch) throw failure || errorOf('session missing');
      // 回读结束前保持按钮不可用，防止用户用上一次的版本再次提交。
      this.writing = false;
      const refreshed = await this.refresh();
      if (epoch !== this.epoch) throw failure || errorOf('session missing');
      this.state.busy = false; this.emit();
      if (failure) {
        if (failure.code === 'conflict') failure.message += refreshed
          ? '已读取最新排期，请核对后再操作。' : '暂时无法读取最新排期，请恢复连接后核对。';
        throw failure;
      }
      return result;
    }
    save(camp, original) {
      const value = normalizeCamp(camp);
      const examWeek = value.examWeek ?? original?.examWeek ?? 7;
      const exam = examWeek !== 7 || (original?.examWeek ?? 7) !== 7 ? {p_exam_week: examWeek} : {};
      return this.mutate('save_schedule_camp', {
        ...exam,
        p_id: original ? original.id : null, p_version: original ? original.version : null,
        p_term: value.term, p_open_date: value.openDate, p_skips: value.skips,
      });
    }
    remove(camp) { return this.mutate('delete_schedule_camp', { p_id: camp.id, p_version: camp.version }); }
    taskParams(id, completed) {
      const divider = id.indexOf('|');
      if (divider < 0) throw new Error('Invalid task ID');
      const task = this.state.tasks[id];
      return { p_camp_id: id.slice(0, divider), p_task_key: id.slice(divider + 1), p_version: task ? task.version : 0, p_completed: completed };
    }
    setTask(id, completed) {
      return this.mutate('set_schedule_task', this.taskParams(id, completed));
    }
    setTasks(ids, completed) {
      // 一次捕获版本，按原有接口逐条保存。冲突时停止并刷新已保存的部分。
      const changes = ids.map(id => this.taskParams(id, completed));
      return this.runWrite(async epoch => {
        for (const [index, params] of changes.entries()) {
          if (epoch !== this.epoch) throw errorOf({ message:'session missing' });
          try { await this.rpc('set_schedule_task', params); }
          catch (error) { error.savedCount = index; throw error; }
        }
      });
    }
    importCamps(entries) { return this.mutate('import_schedule_camps', { p_camps: entries }); }
    async signIn(email, password) {
      const epoch = this.epoch;
      const { data, error } = await this.client.auth.signInWithPassword({ email: email.trim(), password });
      if (epoch !== this.epoch) return;
      if (error) throw errorOf(error);
      await this.setSession(data.session, true);
    }
    async signOut() {
      await this.setSession(null);
      const { error } = await this.client.auth.signOut({ scope: 'local' });
      if (error) throw new Error('本页已清空，但没有确认账号退出成功。请恢复连接后重试退出。');
    }
    stop() { this.stopped = true; this.epoch++; this.disconnect(); if (this.auth) this.auth.data.subscription.unsubscribe(); }
  }
  return { Store, normalizeCamp, parseShare, readLegacy, errorOf };
});
