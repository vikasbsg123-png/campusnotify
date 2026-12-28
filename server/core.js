'use strict';
// CampusNotify core: validation, scheduling, idempotency, bounded retries, traceable logs.
// LOCAL ADAPTERS (emulate): in-memory store ~ Firestore, tick() ~ Cloud Scheduler+Pub/Sub/Cloud Tasks,
// run() ~ Cloud Run worker, log() ~ Cloud Logging, test clock ~ lab fast-forward.
const crypto = require('crypto');
const MILESTONES = [300, 60, 30, 10];            // minutes before event start
const CHANNELS = { 300: 'email-sim', 60: 'whatsapp-sim', 30: 'sms-sim', 10: 'push-sim' };
const MAX_ATTEMPTS = 3, BACKOFF_MIN = [0, 1, 5]; // minutes before attempt n+1
const MAX_PDF_BYTES = 5 * 1024 * 1024;
const DEMO_OTP = '123456';
const gid = p => p + '_' + crypto.randomBytes(4).toString('hex');
const BRANCHES = {
  ee: 'EE', cs: 'CSE', bt: 'BT', aiml: 'AIML', ec: 'EC', ds: 'DS', cy: 'CY',
  me: 'ME', ar: 'AR', ch: 'CH', csbs: 'CSBS', ce: 'CE', ie: 'IE',
};
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = m => new HttpError(400, m);
const EMAIL = /^[a-z0-9._-]+@bmsce\.ac\.in$/i, MOBILE = /^[6-9]\d{9}$/, SENSITIVE = /pass|secret|token|email|mobile|phone|otp/i;
const str = (v, f, min, max) => { const x = typeof v === 'string' ? v.trim() : ''; if (x.length < min || x.length > max) throw bad(`${f} must be ${min}-${max} characters`); return x; };
const optionalStr = (v, f, max) => { if (v === undefined || v === null) return ''; if (typeof v !== 'string') throw bad(`${f} must be text`); const x = v.trim(); if (x.length > max) throw bad(`${f} must be at most ${max} characters`); return x; };
const int = (v, f, min, max) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw bad(`${f} must be an integer ${min}-${max}`); return n; };
const optionalInt = (v, f, min, max) => v === undefined || v === null || v === '' ? null : int(v, f, min, max);
const identity = (v, f) => str(v, f, 2, 60).toLowerCase().replace(/[^a-z0-9]/g, '');
const date = (v, f) => { const t = Date.parse(v); if (!v || isNaN(t)) throw bad(`${f} must be a valid date-time`); return new Date(t).toISOString(); };
const opt = (v, f) => (v ? date(v, f) : null);
const V = {
  profile: b => ({ name: str(b.name, 'name', 2, 60), semester: int(b.semester, 'semester', 1, 8), year: int(b.year, 'year', 1, 4), course: str(b.course, 'course', 2, 40), section: str(b.section, 'section', 1, 3).toUpperCase() }),
  event: (b, now, creating) => {
    const startAt = date(b.startAt, 'startAt'); if (creating && Date.parse(startAt) <= now) throw bad('startAt must be in the future');
    const publishAt = opt(b.publishAt, 'publishAt'); if (publishAt && Date.parse(publishAt) > Date.parse(startAt)) throw bad('publishAt must be before startAt');
    return { title: str(b.title, 'title', 3, 100), venue: str(b.venue, 'venue', 2, 80), description: str(b.description || '-', 'description', 1, 500), startAt, publishAt };
  },
  paper: b => { const link = b.link ? String(b.link).trim() : ''; if (link && !/^https?:\/\//.test(link)) throw bad('link must start with http(s)://');
    const course = optionalStr(b.course, 'branch', 40).toUpperCase();
    if (course && !Object.values(BRANCHES).includes(course)) throw bad('Choose a valid college branch');
    const year = optionalInt(b.year, 'year of study', 1, 4), semester = optionalInt(b.semester, 'semester', 1, 8);
    const section = optionalStr(b.section, 'section', 1).toUpperCase();
    if (section && !/^[A-Z]$/.test(section)) throw bad('section must be a letter from A to Z');
    let pdf = {};
    if (b.pdfData) {
      const match = String(b.pdfData).match(/^data:application\/pdf;base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match) throw bad('Upload a valid PDF file');
      const bytes = Buffer.from(match[1], 'base64');
      if (bytes.toString('base64') !== match[1] || bytes.length < 5 || bytes.subarray(0, 5).toString('ascii') !== '%PDF-') throw bad('Uploaded file is not a valid PDF');
      if (bytes.length > MAX_PDF_BYTES) throw bad('PDF file must be 5 MB or smaller');
      const pdfName = str(b.pdfName, 'PDF filename', 1, 120);
      if (!/\.pdf$/i.test(pdfName)) throw bad('PDF filename must end in .pdf');
      pdf = { pdfName: pdfName.replace(/[\\/:*?"<>|]/g, '_'), pdfData: String(b.pdfData) };
    } else if (b.pdfName) throw bad('Choose a PDF file to upload');
    return { title: str(b.title, 'title', 3, 150), authors: optionalStr(b.authors, 'authors', 120), summary: optionalStr(b.summary, 'summary', 600), course, year, semester, section, link, ...pdf,
      tags: Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean).slice(0, 6), publishAt: opt(b.publishAt, 'publishAt') }; },
  notice: b => {
    const classTime = b.classTime ? String(b.classTime) : '';
    if (classTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(classTime)) throw bad('classTime must be a valid time');
    const course = str(b.course, 'course', 2, 40).toUpperCase(), semester = int(b.semester, 'semester', 1, 8);
    const section = str(b.section, 'section', 1, 1).toUpperCase();
    if (!Object.values(BRANCHES).includes(course)) throw bad('Choose a valid college branch');
    if (!/^[A-Z]$/.test(section)) throw bad('section must be a letter from A to Z');
    return { title: str(b.title, 'title', 3, 100), body: str(b.body, 'body', 3, 600), course,
      semester, section, classTime: classTime || null, publishAt: opt(b.publishAt, 'publishAt') };
  },
};
const PERMS = { event: ['club', 'teacher', 'admin'], paper: ['club', 'teacher', 'admin'], notice: ['teacher', 'admin'] };

function createCore({ seed = true, quiet = false } = {}) {
  const s = { users: [], events: [], papers: [], notices: [], interests: [], tasks: [], deliveries: {}, logs: [], sessions: {}, loginHistory: [], loginSequence: 0, offsetMs: 0, failNext: 0 };
  const coll = { event: s.events, paper: s.papers, notice: s.notices };
  const now = () => Date.now() + s.offsetMs;
  const iso = t => new Date(t ?? now()).toISOString();
  const log = e => { const entry = { ts: iso() }; for (const [k, v] of Object.entries(e)) if (!SENSITIVE.test(k)) entry[k] = v;
    s.logs.push(entry); if (s.logs.length > 1000) s.logs.shift(); if (!quiet) console.log(JSON.stringify(entry)); return entry; };
  const pub = u => u && ({ id: u.id, role: u.role, profile: u.profile, profileComplete: !!u.profile || u.role !== 'student', emailHint: u.email.split('@')[0].slice(0, 3) + '***', mobileMasked: u.mobile ? '******' + u.mobile.slice(-2) : null });

  function checkPassword(u, b, label, requireConfirmation = true) {
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 8 || password.length > 128 || !password.trim()) throw bad(`${label} password must be 8-128 characters`);
    if (u.passwordHash) {
      const actual = Buffer.from(crypto.scryptSync(password, u.passwordSalt, 64).toString('hex'), 'hex');
      const expected = Buffer.from(u.passwordHash, 'hex');
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw new HttpError(401, `Incorrect ${label.toLowerCase()} password`);
    } else {
      if (requireConfirmation && b.passwordConfirm !== password) throw bad(`${label} passwords do not match`);
      u.passwordSalt = crypto.randomBytes(16).toString('hex');
      u.passwordHash = crypto.scryptSync(password, u.passwordSalt, 64).toString('hex');
    }
  }

  function login(b) {
    const email = String(b.email || '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad('Use your college Gmail/Workspace ID (name@bmsce.ac.in)');
    let u = s.users.find(x => x.email === email);
    const role = b.role || 'student';
    if (!['student', 'teacher', 'club', 'admin'].includes(role)) throw bad('Choose student, teacher, club head, or admin');
    if (u && u.loginEnabled === false) throw new HttpError(403, 'This account has been disabled by an administrator');
    if (u && u.role === 'admin' && (!b.role || role !== 'admin')) throw new HttpError(403, 'Admin accounts must sign in as admin');
    if (u && b.role && u.role !== role) throw new HttpError(403, 'This college email is registered for a different role');
    if (role === 'teacher' && !u) throw new HttpError(403, 'Teacher accounts must be created by an administrator');
    if (role === 'club' && !u) throw new HttpError(403, 'Club accounts must be created by an administrator');
    const firstSignIn = role === 'student' ? !u || !u.profile : !!u && !u.passwordHash;
    if (firstSignIn && String(b.otp) !== DEMO_OTP) throw new HttpError(401, 'Invalid demo OTP on first sign-in (lab mode: use 123456)');
    let profile = null;
    if (b.role && role === 'student') {
      const name = str(b.name, 'name', 2, 60);
      if (u && u.profile) {
        if (!u.demoAccount) {
          const submittedName = identity(name, 'name');
          const accountName = u.studentIdentityName || identity(u.profile.name, 'name');
          if (submittedName !== accountName) throw bad('Student name must match the name used during first sign-in');
          if (!u.studentIdentityName) u.studentIdentityName = accountName;
        }
      } else {
        const branch = str(b.branch, 'branch', 2, 20).toLowerCase();
        if (!BRANCHES[branch]) throw bad('Choose a valid college branch');
        const semester = int(b.semester, 'semester', 1, 8), section = str(b.section, 'section', 1, 1).toUpperCase();
        if (!/^[A-Z]$/.test(section)) throw bad('section must be a letter from A to Z');
        const admissionYear = int(b.admissionYear, 'year of joining', 2000, new Date().getFullYear());
        const expected = `${identity(name, 'name')}.${branch}${String(admissionYear).slice(-2)}@bmsce.ac.in`;
        if (!(u && u.demoAccount) && email !== expected) throw bad(`Student email must match ${expected}`);
        profile = { name, course: BRANCHES[branch], semester, year: Math.ceil(semester / 2), section };
      }
    } else if (b.role && role === 'teacher') {
      const name = str(b.name, 'teacher name', 2, 60);
      const savedBranch = u && u.profile && Object.keys(BRANCHES).find(code => BRANCHES[code] === u.profile.course);
      const branch = b.branch ? str(b.branch, 'branch', 2, 20).toLowerCase() : savedBranch;
      if (!BRANCHES[branch]) throw bad('Choose a valid college branch');
      const expected = `${identity(name, 'teacher name')}@bmsce.ac.in`;
      if (!(u && u.demoAccount) && email !== expected) throw bad('Teacher email must be teachername@bmsce.ac.in and match the name entered');
      profile = { name, course: BRANCHES[branch] };
    } else if (b.role && role === 'club' && !(u && u.demoAccount)) {
      const name = str(b.clubName, 'club name', 2, 60);
      const expected = `${identity(name, 'club name')}@bmsce.ac.in`;
      if (email !== expected) throw bad('Club email must match the club name, for example clubname@bmsce.ac.in');
      profile = { name };
    }
    if (role === 'admin') {
      if (!u || u.role !== 'admin') throw new HttpError(403, 'Admin accounts must be created by an administrator');
      checkPassword(u, b, 'Admin');
    }
    if (role === 'teacher') checkPassword(u, b, 'Teacher');
    if (role === 'club') checkPassword(u, b, 'Club');
    if (!u) {
      if (!b.role && !MOBILE.test(String(b.mobile || ''))) throw bad('A valid 10-digit mobile number is required');
      u = { id: gid('u'), email, mobile: String(b.mobile || ''), role, profile, loginEnabled: true };
      if (role === 'student' && profile) u.studentIdentityName = identity(profile.name, 'name');
      s.users.push(u);
    } else if (b.role && profile && (!u.demoAccount || role === 'teacher' || (role === 'student' && !u.profile))) {
      u.profile = profile;
      if (role === 'student' && !u.studentIdentityName) u.studentIdentityName = identity(profile.name, 'name');
    }
    const token = crypto.randomBytes(24).toString('hex'), auditId = gid('login');
    s.sessions[token] = { userId: u.id, auditId };
    s.loginHistory.push({ id: auditId, userId: u.id, role: u.role, loginAt: iso(now()), logoutAt: null, endReason: null, sequence: ++s.loginSequence });
    log({ evt: 'login', userId: u.id, role: u.role, outcome: 'ok' });
    return { token, user: pub(u) };
  }
  function teacherSignInStatus(rawEmail) {
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad('Enter a valid college teacher email');
    const user = s.users.find(u => u.email === email && u.role === 'teacher');
    return { firstSignIn: !!user && !user.passwordHash };
  }
  function studentSignInStatus(rawEmail) {
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad('Enter a valid college student email');
    const user = s.users.find(u => u.email === email && u.role === 'student');
    return { firstSignIn: !user || !user.profile };
  }
  function adminSignInStatus(rawEmail) {
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad('Enter a valid college admin email');
    const user = s.users.find(u => u.email === email && u.role === 'admin');
    return { firstSignIn: !!user && !user.passwordHash };
  }
  function clubSignInStatus(rawEmail) {
    const email = String(rawEmail || '').trim().toLowerCase();
    if (!EMAIL.test(email)) throw bad('Enter a valid college club email');
    const user = s.users.find(u => u.email === email && u.role === 'club');
    return { firstSignIn: !!user && !user.passwordHash };
  }
  function auth(token, roles) {
    const session = s.sessions[token], u = session && s.users.find(x => x.id === session.userId); if (!u) throw new HttpError(401, 'Not signed in');
    if (u.loginEnabled === false) throw new HttpError(403, 'This account has been disabled by an administrator');
    if (roles && !roles.includes(u.role)) throw new HttpError(403, 'Your role cannot do this'); return u;
  }
  function logout(token) {
    const session = s.sessions[token]; if (!session) throw new HttpError(401, 'Not signed in');
    const u = s.users.find(x => x.id === session.userId), entry = s.loginHistory.find(x => x.id === session.auditId);
    if (entry && !entry.logoutAt) { entry.logoutAt = iso(now()); entry.endReason = 'logout'; }
    delete s.sessions[token];
    if (u) log({ evt: 'logout', userId: u.id, role: u.role, outcome: 'ok' });
    return { ok: true };
  }
  function loginActivity(role) {
    if (!['student', 'teacher', 'club'].includes(role)) throw bad('Choose student, teacher, or club');
    const sessions = s.loginHistory.filter(x => x.role === role), userIds = [...new Set(sessions.map(x => x.userId))];
    return userIds.map(userId => {
      const u = s.users.find(x => x.id === userId);
      if (!u) return null;
      return { id: u.id, name: u.profile?.name || u.email.split('@')[0], email: u.email, role,
        profile: u.profile || null, loginEnabled: u.loginEnabled !== false,
        sessions: sessions.filter(x => x.userId === userId).sort((a, b) => b.sequence - a.sequence).map(({ sequence, ...entry }) => entry) };
    }).filter(Boolean);
  }
  function setLoginEnabled(admin, userId, enabled) {
    if (typeof enabled !== 'boolean') throw bad('enabled must be true or false');
    const u = s.users.find(x => x.id === userId); if (!u) throw new HttpError(404, 'User not found');
    if (u.role === 'admin') throw bad('Admin login access cannot be disabled here');
    u.loginEnabled = enabled;
    if (!enabled) for (const [token, session] of Object.entries(s.sessions)) if (session.userId === userId) {
      const entry = s.loginHistory.find(x => x.id === session.auditId);
      if (entry && !entry.logoutAt) { entry.logoutAt = iso(now()); entry.endReason = 'blocked_by_admin'; }
      delete s.sessions[token];
    }
    log({ evt: 'login_access_changed', actorId: admin.id, userId, enabled });
    return { id: u.id, loginEnabled: u.loginEnabled };
  }
  function saveProfile(u, b) { if (u.role !== 'student') throw new HttpError(403, 'Only students have profiles'); u.profile = V.profile(b); log({ evt: 'profile_saved', userId: u.id }); return pub(u); }
  function setRole(admin, userId, role) {
    if (!['student', 'teacher', 'club', 'admin'].includes(role)) throw bad('Unknown role');
    const u = s.users.find(x => x.id === userId); if (!u) throw new HttpError(404, 'User not found'); if (u.id === admin.id) throw bad('Admins cannot change their own role');
    const from = u.role; u.role = role; log({ evt: 'role_changed', actorId: admin.id, userId, from, to: role }); return pub(u);
  }
  function createAdmin(admin, b) {
    if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Only an admin can create admin accounts');
    const email = str(b.email, 'Admin email', 3, 254).toLowerCase();
    if (!EMAIL.test(email)) throw bad('Use a college email address (name@bmsce.ac.in)');
    if (s.users.some(u => u.email === email)) throw new HttpError(409, 'An account with this email already exists');
    const user = { id: gid('u'), email, role: 'admin', profile: null, loginEnabled: true };
    s.users.push(user);
    log({ evt: 'admin_created', actorId: admin.id, userId: user.id });
    return pub(user);
  }
  function createTeacher(admin, b) {
    if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Only an admin can create teacher accounts');
    const email = str(b.email, 'Teacher email', 3, 254).toLowerCase();
    if (!EMAIL.test(email) || !/^[a-z0-9]+@bmsce\.ac\.in$/.test(email)) throw bad('Teacher email must use the name@bmsce.ac.in format');
    if (s.users.some(u => u.email === email)) throw new HttpError(409, 'An account with this email already exists');
    const user = { id: gid('u'), email, role: 'teacher', profile: null, loginEnabled: true };
    s.users.push(user);
    log({ evt: 'teacher_access_granted', actorId: admin.id, userId: user.id });
    return pub(user);
  }
  function createClub(admin, b) {
    if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Only an admin can create club accounts');
    const email = str(b.email, 'Club email', 3, 254).toLowerCase();
    if (!EMAIL.test(email) || !/^[a-z0-9]+@bmsce\.ac\.in$/.test(email)) throw bad('Club email must use the clubname@bmsce.ac.in format');
    if (s.users.some(u => u.email === email)) throw new HttpError(409, 'An account with this email already exists');
    const user = { id: gid('u'), email, role: 'club', profile: null, loginEnabled: true };
    s.users.push(user);
    log({ evt: 'club_access_granted', actorId: admin.id, userId: user.id });
    return pub(user);
  }
  function resetAdminPassword(admin, userId) {
    if (!admin || admin.role !== 'admin') throw new HttpError(403, 'Only an admin can reset admin passwords');
    const user = s.users.find(u => u.id === userId && u.role === 'admin');
    if (!user) throw new HttpError(404, 'Admin not found');
    if (!user.passwordHash) throw new HttpError(409, 'Password is not set; the admin will create one on first sign-in');
    delete user.passwordHash; delete user.passwordSalt;
    for (const [token, session] of Object.entries(s.sessions)) if (session.userId === userId) {
      const entry = s.loginHistory.find(x => x.id === session.auditId);
      if (entry && !entry.logoutAt) { entry.logoutAt = iso(now()); entry.endReason = 'password_reset'; }
      delete s.sessions[token];
    }
    log({ evt: 'admin_password_reset', actorId: admin.id, userId });
    return { id: userId, passwordReset: true };
  }

  const find = (type, id) => { const i = coll[type].find(x => x.id === id); if (!i) throw new HttpError(404, type + ' not found'); return i; };
  function createItem(type, u, b) {
    if (!PERMS[type].includes(u.role)) throw new HttpError(403, `Role ${u.role} cannot publish ${type}s`);
    const f = V[type](b, now(), true);
    const item = { id: gid(type.slice(0, 2)), type, ...f, ownerId: u.id, ownerName: u.profile?.name || u.email.split('@')[0], version: 1, createdAt: iso(), updatedAt: iso(), status: 'draft', history: [{ at: iso(), by: u.id, version: 1, change: 'created' }] };
    coll[type].push(item); log({ evt: 'item_created', type, itemId: item.id, actorId: u.id });
    if (!b.draft) schedule(item); return item;
  }
  function updateItem(type, id, u, b) {
    const item = find(type, id); if (item.ownerId !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the owner or an admin can edit this');
    Object.assign(item, V[type](b, now(), false)); item.version++; item.updatedAt = iso();
    item.history.push({ at: iso(), by: u.id, version: item.version, change: 'corrected' }); log({ evt: 'item_updated', type, itemId: id, version: item.version, actorId: u.id });
    if (item.status !== 'draft' || b.publish) schedule(item); return item;
  }
  function deleteItem(type, id, u) {
    if (!coll[type]) throw bad('Unknown item type');
    const item = find(type, id); if (item.ownerId !== u.id && u.role !== 'admin') throw new HttpError(403, 'Only the owner or an admin can delete this');
    cancel(t => t.refType === type && t.refId === id);
    if (type === 'event') for (let i = s.interests.length - 1; i >= 0; i--) if (s.interests[i].eventId === id) s.interests.splice(i, 1);
    coll[type].splice(coll[type].indexOf(item), 1);
    log({ evt: 'item_deleted', type, itemId: id, actorId: u.id });
    return { id, type, deleted: true };
  }
  function schedule(item) {
    cancel(t => t.kind === 'publish' && t.refId === item.id);
    const dueAt = item.publishAt && Date.parse(item.publishAt) > now() ? Date.parse(item.publishAt) : now();
    item.status = dueAt <= now() ? 'queued' : 'scheduled';
    s.tasks.push({ id: gid('t'), kind: 'publish', refType: item.type, refId: item.id, idemKey: `publish:${item.id}:v${item.version}`, dueAt: iso(dueAt), attempts: 0, status: 'scheduled', nextAttemptAt: null, createdAt: iso() });
    log({ evt: 'scheduled', type: item.type, itemId: item.id, status: item.status, dueAt: iso(dueAt) });
    if (item.type === 'event') { cancel(t => t.kind === 'reminder' && t.refId === item.id); s.interests.filter(i => i.eventId === item.id).forEach(i => makeReminders(item, i.userId)); }
    tick();
  }
  function cancel(pred) { for (const t of s.tasks) if (['scheduled', 'retrying'].includes(t.status) && pred(t)) { t.status = 'cancelled'; log({ evt: 'task_cancelled', taskId: t.id, kind: t.kind, itemId: t.refId }); } }
  function makeReminders(ev, userId) {
    for (const m of MILESTONES) {
      const dueAt = Date.parse(ev.startAt) - m * 60000, key = `reminder:${ev.id}:${userId}:${m}:${ev.startAt}`;
      if (dueAt <= now()) { log({ evt: 'reminder_skipped_past', itemId: ev.id, userId, milestone: m }); continue; }
      if (s.tasks.some(t => t.idemKey === key && t.status !== 'cancelled')) continue;
      s.tasks.push({ id: gid('t'), kind: 'reminder', refType: 'event', refId: ev.id, userId, milestone: m, idemKey: key, dueAt: iso(dueAt), attempts: 0, status: 'scheduled', nextAttemptAt: null, createdAt: iso() });
    }
  }
  function setInterest(u, eventId, on) {
    if (u.role !== 'student') throw new HttpError(403, 'Only students can opt in');
    const ev = find('event', eventId); if (ev.status !== 'sent') throw bad('Event is not published yet');
    const has = s.interests.findIndex(i => i.userId === u.id && i.eventId === eventId);
    if (on && has < 0) { s.interests.push({ userId: u.id, eventId, at: iso() }); makeReminders(ev, u.id); }
    if (!on && has >= 0) { s.interests.splice(has, 1); cancel(t => t.kind === 'reminder' && t.refId === eventId && t.userId === u.id); }
    log({ evt: 'interest', userId: u.id, itemId: eventId, interested: !!on }); return { interested: !!on };
  }

  // Worker: idempotent, bounded retries, terminal failure.
  function run(task) {
    if (task.status === 'cancelled') return 'cancelled';
    const base = { taskId: task.id, kind: task.kind, itemId: task.refId, idemKey: task.idemKey };
    if (s.deliveries[task.idemKey]?.outcome === 'sent') { task.status = 'sent'; log({ ...base, evt: 'delivery', attempt: task.attempts, idempotency: 'duplicate_suppressed', outcome: 'skipped' }); return 'duplicate'; }
    task.attempts++; task.status = 'queued'; task.nextAttemptAt = null;
    const item = coll[task.refType].find(x => x.id === task.refId);
    const channel = task.kind === 'reminder' ? CHANNELS[task.milestone] : 'announcement-feed-sim';
    let ok = true; if (s.failNext > 0) { s.failNext--; ok = false; }
    const out = { ...base, evt: 'delivery', channel, attempt: task.attempts, scheduledFor: task.dueAt, idempotency: 'first_seen' };
    if (ok) {
      let preview, audience;
      if (task.kind === 'publish') { item.status = 'sent'; audience = item.type === 'notice' ? `${item.course}/S${item.semester}/${item.section}` : 'all-students';
        const n = s.users.filter(u => u.role === 'student' && (item.type !== 'notice' || (u.profile && u.profile.course.toLowerCase() === item.course.toLowerCase() && u.profile.semester === item.semester && u.profile.section === item.section))).length;
        out.audienceCount = n; preview = `[SIMULATED] New ${item.type}: ${item.title}`; }
      else { const m = task.milestone; audience = 'user:' + task.userId; preview = `[SIMULATED] "${item.title}" starts in ${m >= 60 ? m / 60 + 'h' : m + ' min'}`; }
      s.deliveries[task.idemKey] = { id: gid('d'), idemKey: task.idemKey, taskId: task.id, kind: task.kind, itemId: task.refId, userId: task.userId || null, channel, audience, preview, outcome: 'sent', processedAt: iso(), attempts: task.attempts };
      task.status = 'sent'; log({ ...out, audience, outcome: 'sent' }); return 'sent';
    }
    if (task.attempts >= MAX_ATTEMPTS) { task.status = 'failed'; if (task.kind === 'publish') item.status = 'failed'; log({ ...out, outcome: 'failed_terminal' }); return 'failed'; }
    task.status = 'retrying'; task.nextAttemptAt = iso(now() + BACKOFF_MIN[task.attempts] * 60000); log({ ...out, outcome: 'retry_scheduled', nextAttemptAt: task.nextAttemptAt }); return 'retry';
  }
  function tick() { const t = now(); let n = 0;
    for (const task of s.tasks) if (['scheduled', 'retrying'].includes(task.status) && Date.parse(task.dueAt) <= t && (!task.nextAttemptAt || Date.parse(task.nextAttemptAt) <= t)) { run(task); n++; }
    return n; }
  function trigger(taskId) { const t = s.tasks.find(x => x.id === taskId); if (!t) throw new HttpError(404, 'Task not found'); return run(t); }
  function advance(min) { s.offsetMs += Number(min) * 60000; log({ evt: 'clock_advanced', minutes: Number(min) }); return tick(); }

  function decorate(i, u) { if (i.type !== 'event') return i; return { ...i, interested: s.interests.some(x => x.userId === u.id && x.eventId === i.id), interestedCount: s.interests.filter(x => x.eventId === i.id).length }; }
  function list(type, u, q = {}) {
    let a = coll[type];
    if (u.role === 'student' || q.scope === 'public') {
      a = a.filter(i => i.status === 'sent'); const p = u.profile || {};
      if (type === 'notice' && !q.all && u.role === 'student') a = a.filter(i => i.course.toLowerCase() === (p.course || '').toLowerCase() && i.semester === p.semester && i.section === p.section);
    } else if (u.role !== 'admin') a = a.filter(i => i.ownerId === u.id);
    if (q.q) { const k = q.q.toLowerCase(); a = a.filter(i => JSON.stringify([i.title, i.authors, i.summary, i.tags, i.ownerName]).toLowerCase().includes(k)); }
    if (q.tag) a = a.filter(i => (i.tags || []).includes(q.tag.toLowerCase()));
    return a.map(i => {
      const item = decorate(i, u);
      if (type === 'paper' && item.pdfData) { const { pdfData, ...metadata } = item; return metadata; }
      return item;
    }).sort((x, y) => (x.startAt || x.createdAt).localeCompare(y.startAt || y.createdAt));
  }
  function paperFile(id, u) {
    const item = find('paper', id);
    if (u.role === 'student' && item.status !== 'sent') throw new HttpError(404, 'paper not found');
    if (!['student', 'admin'].includes(u.role) && item.ownerId !== u.id) throw new HttpError(403, 'Only the owner or an admin can access this PDF');
    if (!item.pdfData) throw new HttpError(404, 'PDF not found');
    return { pdfName: item.pdfName, pdfData: item.pdfData };
  }

  if (seed) { // synthetic data only (mobiles are fake 90000000xx)
    const mk = (email, role, mobile, profile) => s.users.push({ id: gid('u'), email, mobile, role, profile, demoAccount: true, loginEnabled: true });
    mk('admin@bmsce.ac.in', 'admin'); mk('teacher1@bmsce.ac.in', 'teacher'); mk('club1@bmsce.ac.in', 'club');
    const P = (name, section) => ({ name, semester: 5, year: 3, course: 'CSE', section });
    mk('student1@bmsce.ac.in', 'student', '9000000001', P('Asha Demo', 'A')); mk('student2@bmsce.ac.in', 'student', '9000000002', P('Ravi Demo', 'B')); mk('newstudent@bmsce.ac.in', 'student', '9000000003', null);
    const by = r => s.users.find(u => u.role === r), h = 3600000;
    createItem('event', by('club'), { title: 'Cloud Hack Night', venue: 'Auditorium', description: 'Synthetic demo event', startAt: iso(now() + 6 * h) });
    createItem('event', by('club'), { title: 'DevOps Guest Talk', venue: 'Seminar Hall 2', description: 'Synthetic demo event', startAt: iso(now() + 48 * h) });
    createItem('paper', by('club'), { title: 'Idempotent Event Pipelines on Serverless', authors: 'Demo Club Research Cell', summary: 'A synthetic summary on exactly-once effects with at-least-once queues.', tags: 'cloud, reliability', link: 'https://example.org/paper1' });
    createItem('notice', by('teacher'), { title: 'Cloud Lab moved to Lab 3', body: 'Synthetic class notice for the CSE 5th-sem Section A lab.', course: 'CSE', semester: 5, section: 'A' });
    createItem('notice', by('teacher'), { title: 'DevOps quiz on Friday', body: 'Synthetic notice for Section B.', course: 'CSE', semester: 5, section: 'B', publishAt: iso(now() + 2 * h) });
  }
  return { state: s, now, login, studentSignInStatus, adminSignInStatus, teacherSignInStatus, clubSignInStatus, auth, logout, loginActivity, setLoginEnabled, saveProfile, setRole, createAdmin, createTeacher, createClub, resetAdminPassword, createItem, updateItem, deleteItem, list, paperFile, setInterest, tick, trigger, advance, run, find, pub, log,
    setFailNext: n => { s.failNext = int(n, 'count', 0, 20); }, resetClock: () => { s.offsetMs = 0; } };
}
module.exports = { createCore, HttpError, MILESTONES, MAX_ATTEMPTS, DEMO_OTP };
