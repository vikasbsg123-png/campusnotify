'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createCore, MAX_ATTEMPTS } = require('../server/core');
const H = 3600000;
const setup = () => { const c = createCore({ quiet: true }); const r = x => c.state.users.find(u => u.role === x);
  return { c, admin: r('admin'), club: r('club'), teacher: r('teacher'), stu: c.state.users.find(x => x.email === 'student1@bmsce.ac.in') }; };
const ev = (c, club, hrs = 6) => c.createItem('event', club, { title: 'Test Event', venue: 'Hall', startAt: new Date(c.now() + hrs * H).toISOString() });
const pubTask = (c, e) => c.state.tasks.find(x => x.refId === e.id && x.kind === 'publish' && x.status !== 'cancelled');

test('validation rejects bad input', () => {
  const { c, club, stu } = setup();
  assert.throws(() => c.login({ email: 'a@gmail.com', otp: '123456' }), /college/);
  assert.throws(() => c.login({ email: 'new@bmsce.ac.in', otp: '123456', mobile: '123' }), /mobile/);
  assert.throws(() => c.login({ email: 'newstudent@bmsce.ac.in', otp: '000000' }), /OTP/);
  assert.throws(() => c.saveProfile(stu, { name: 'Asha', semester: 9, year: 3, course: 'CSE', section: 'A' }), /semester/);
  assert.throws(() => c.createItem('event', club, { title: 'Past', venue: 'Hall', startAt: new Date(c.now() - H).toISOString() }), /future/);
  assert.throws(() => c.createItem('notice', club, {}), /cannot publish/);
});
test('first login creates student needing profile', () => {
  const { c } = setup(); const r = c.login({ email: 'fresh@bmsce.ac.in', mobile: '9000000099', otp: '123456' });
  assert.equal(r.user.profileComplete, false); assert.equal(r.user.mobileMasked, '******99');
  assert.deepEqual(c.studentSignInStatus('fresh@bmsce.ac.in'), { firstSignIn: true });
  c.saveProfile(c.auth(r.token), { name: 'Fresh', semester: 3, year: 2, course: 'ISE', section: 'c' });
  assert.equal(c.auth(r.token).profile.section, 'C');
  assert.deepEqual(c.studentSignInStatus('fresh@bmsce.ac.in'), { firstSignIn: false });
});
test('role-specific signup validates college email identity and completes student profile', () => {
  const { c } = setup();
  assert.deepEqual(c.studentSignInStatus('studentname.cs25@bmsce.ac.in'), { firstSignIn: true });
  assert.throws(() => c.login({ role: 'student', name: 'Student Name', branch: 'cs', semester: '3', section: 'a', admissionYear: '2025', email: 'studentname.cs25@bmsce.ac.in' }), /OTP/);
  assert.throws(() => c.login({ role: 'student', name: 'Student Name', email: 'studentname.cs25@bmsce.ac.in', otp: '123456' }), /branch/);
  const student = c.login({ role: 'student', name: 'Student Name', branch: 'cs', semester: '3', section: 'a', admissionYear: '2025', email: 'studentname.cs25@bmsce.ac.in', otp: '123456' });
  assert.equal(student.user.role, 'student');
  assert.equal(student.user.profileComplete, true);
  assert.deepEqual(student.user.profile, { name: 'Student Name', course: 'CSE', semester: 3, year: 2, section: 'A' });
  assert.deepEqual(c.studentSignInStatus('studentname.cs25@bmsce.ac.in'), { firstSignIn: false });
  const returningStudent = c.login({ role: 'student', name: 'Student Name', email: 'studentname.cs25@bmsce.ac.in' });
  assert.deepEqual(returningStudent.user.profile, student.user.profile);
  assert.throws(() => c.login({ role: 'student', name: 'Another Student', email: 'studentname.cs25@bmsce.ac.in' }), /Student name must match/);
  const biotech = c.login({ role: 'student', name: 'Biotech Student', branch: 'bt', semester: '1', section: 'z', admissionYear: '2026', email: 'biotechstudent.bt26@bmsce.ac.in', otp: '123456' });
  assert.equal(biotech.user.profile.section, 'Z');
  const aiml = c.login({ role: 'student', name: 'AI Student', branch: 'aiml', semester: '1', section: 'c', admissionYear: '2024', email: 'aistudent.aiml24@bmsce.ac.in', otp: '123456' });
  assert.equal(aiml.user.profile.course, 'AIML');
  assert.throws(() => c.login({ role: 'student', name: 'Section Test', branch: 'ie', semester: '1', section: 'AA', admissionYear: '2026', email: 'sectiontest.ie26@bmsce.ac.in', otp: '123456' }), /section/);

  const admin = c.state.users.find(x => x.role === 'admin');
  assert.throws(() => c.login({ role: 'teacher', name: 'Teacher Name', branch: 'ec', email: 'teachername@bmsce.ac.in', password: 'password123', otp: '123456' }), /created by an administrator/);
  assert.throws(() => c.createTeacher(c.state.users.find(x => x.role === 'club'), { email: 'teachername@bmsce.ac.in' }), /Only an admin/);
  const provisioned = c.createTeacher(admin, { email: 'teachername@bmsce.ac.in' });
  assert.equal(provisioned.role, 'teacher');
  assert.deepEqual(c.teacherSignInStatus('teachername@bmsce.ac.in'), { firstSignIn: true });
  assert.deepEqual(c.teacherSignInStatus('notprovisioned@bmsce.ac.in'), { firstSignIn: false });
  assert.throws(() => c.createTeacher(admin, { email: 'teachername@bmsce.ac.in' }), /already exists/);
  assert.throws(() => c.createTeacher(admin, { email: 'invalid@gmail.com' }), /name@bmsce\.ac\.in/);
  assert.throws(() => c.login({ role: 'teacher', name: 'Teacher Name', branch: 'ec', email: 'teachername@bmsce.ac.in', password: 'password123', passwordConfirm: 'password123' }), /OTP/);
  assert.throws(() => c.login({ role: 'teacher', name: 'Teacher Name', branch: 'ec', email: 'teachername@bmsce.ac.in', password: 'password123', otp: '123456' }), /passwords do not match/);
  const teacher = c.login({ role: 'teacher', name: 'Teacher Name', branch: 'ec', email: 'teachername@bmsce.ac.in', password: 'password123', passwordConfirm: 'password123', otp: '123456' });
  assert.equal(teacher.user.role, 'teacher');
  assert.deepEqual(teacher.user.profile, { name: 'Teacher Name', course: 'EC' });
  assert.deepEqual(c.teacherSignInStatus('teachername@bmsce.ac.in'), { firstSignIn: false });
  assert.throws(() => c.login({ role: 'teacher', name: 'Teacher Name', email: 'teachername@bmsce.ac.in', password: 'wrongpass', otp: '123456' }), /Incorrect teacher password/);
  const returningTeacher = c.login({ role: 'teacher', name: 'Teacher Name', email: 'teachername@bmsce.ac.in', password: 'password123' });
  assert.deepEqual(returningTeacher.user.profile, teacher.user.profile);

  assert.throws(() => c.login({ role: 'club', clubName: 'Robotics Club', email: 'roboticsclub@bmsce.ac.in', password: 'password123', passwordConfirm: 'password123', otp: '123456' }), /created by an administrator/);
  assert.throws(() => c.createClub(c.state.users.find(x => x.role === 'teacher'), { email: 'roboticsclub@bmsce.ac.in' }), /Only an admin/);
  const provisionedClub = c.createClub(admin, { email: 'roboticsclub@bmsce.ac.in' });
  assert.equal(provisionedClub.role, 'club');
  assert.deepEqual(c.clubSignInStatus('roboticsclub@bmsce.ac.in'), { firstSignIn: true });
  assert.deepEqual(c.clubSignInStatus('notprovisioned@bmsce.ac.in'), { firstSignIn: false });
  assert.throws(() => c.createClub(admin, { email: 'roboticsclub@bmsce.ac.in' }), /already exists/);
  assert.throws(() => c.createClub(admin, { email: 'invalid@gmail.com' }), /clubname@bmsce\.ac\.in/);
  assert.throws(() => c.login({ role: 'club', clubName: 'Robotics Club', email: 'roboticsclub@bmsce.ac.in', password: 'password123', passwordConfirm: 'password123' }), /OTP/);
  assert.throws(() => c.login({ role: 'club', clubName: 'Robotics Club', email: 'roboticsclub@bmsce.ac.in', password: 'password123', otp: '123456' }), /passwords do not match/);
  const club = c.login({ role: 'club', clubName: 'Robotics Club', email: 'roboticsclub@bmsce.ac.in', password: 'password123', passwordConfirm: 'password123', otp: '123456' });
  assert.deepEqual(club.user.profile, { name: 'Robotics Club' });
  assert.deepEqual(c.clubSignInStatus('roboticsclub@bmsce.ac.in'), { firstSignIn: false });
  assert.throws(() => c.login({ role: 'club', clubName: 'Robotics Club', email: 'roboticsclub@bmsce.ac.in', password: 'wrongpass', otp: '123456' }), /Incorrect club password/);
  const returningClub = c.login({ role: 'club', clubName: 'Robotics Club', email: 'roboticsclub@bmsce.ac.in', password: 'password123' });
  assert.deepEqual(returningClub.user.profile, club.user.profile);
  assert.throws(() => c.login({ role: 'club', clubName: 'Other Club', email: 'roboticsclub@bmsce.ac.in', password: 'password123', otp: '123456' }), /Club email must match/);

  assert.equal(club.user.role, 'club');
  assert.throws(() => c.login({ role: 'teacher', name: 'Other Name', branch: 'ec', email: 'teachername@bmsce.ac.in', password: 'password123', otp: '123456' }), /Teacher email must be/);
  assert.throws(() => c.login({ role: 'admin', email: 'newadmin@bmsce.ac.in', otp: '123456' }), /Admin accounts must be created/);
});
test('teacher and club research PDFs are accessible to students after publication', () => {
  const { c, teacher, club, stu } = setup(), pdfData = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n% test').toString('base64')}`;
  const makePaper = (owner, title) => c.createItem('paper', owner, {
    title, authors: 'CampusNotify team', summary: 'A sample research paper PDF.', link: 'https://example.org/paper', pdfName: `${title}.pdf`, pdfData,
  });
  const minimalPaper = c.createItem('paper', teacher, { title: 'Title only paper', draft: true });
  assert.equal(minimalPaper.authors, '');
  assert.equal(minimalPaper.summary, '');
  assert.equal(minimalPaper.link, '');
  const cohortPaper = c.createItem('paper', teacher, { title: 'Cohort paper', course: 'CSE', year: '3', semester: '5', section: 'a', draft: true });
  assert.deepEqual([cohortPaper.course, cohortPaper.year, cohortPaper.semester, cohortPaper.section], ['CSE', 3, 5, 'A']);
  assert.throws(() => c.createItem('paper', teacher, { title: 'Bad branch paper', course: 'UNKNOWN', draft: true }), /valid college branch/);
  assert.throws(() => c.createItem('paper', teacher, { title: 'Bad section paper', section: 'AA', draft: true }), /section/);
  const teacherPaper = makePaper(teacher, 'Teacher PDF paper'), clubPaper = makePaper(club, 'Club PDF paper');
  const studentPapers = c.list('paper', stu);
  assert.ok(studentPapers.some(x => x.id === teacherPaper.id));
  assert.ok(studentPapers.some(x => x.id === clubPaper.id));
  assert.equal(studentPapers.find(x => x.id === teacherPaper.id).pdfName, 'Teacher PDF paper.pdf');
  assert.equal('pdfData' in studentPapers.find(x => x.id === teacherPaper.id), false);
  assert.equal(c.paperFile(teacherPaper.id, stu).pdfData, pdfData);
  assert.equal(c.paperFile(clubPaper.id, stu).pdfName, 'Club PDF paper.pdf');
  assert.throws(() => c.paperFile(teacherPaper.id, club), /Only the owner or an admin/);
  const draft = c.createItem('paper', club, {
    title: 'Unpublished PDF paper', authors: 'CampusNotify team', summary: 'A draft research paper.', pdfName: 'draft.pdf', pdfData, draft: true,
  });
  assert.throws(() => c.paperFile(draft.id, stu), /paper not found/);

  c.updateItem('paper', teacherPaper.id, teacher, {
    title: 'Corrected PDF paper', authors: 'CampusNotify team', summary: 'A corrected research paper.', link: '', tags: [], publishAt: '',
  });
  assert.equal(c.paperFile(teacherPaper.id, stu).pdfData, pdfData);
  assert.throws(() => c.createItem('paper', teacher, {
    title: 'Invalid PDF paper', authors: 'CampusNotify team', summary: 'An invalid PDF upload.', pdfName: 'paper.pdf',
    pdfData: `data:application/pdf;base64,${Buffer.from('not a PDF').toString('base64')}`,
  }), /not a valid PDF/);
  const largePdf = Buffer.alloc(5 * 1024 * 1024 + 1); largePdf.write('%PDF-');
  assert.throws(() => c.createItem('paper', teacher, {
    title: 'Oversized PDF paper', authors: 'CampusNotify team', summary: 'An oversized PDF upload.', pdfName: 'large.pdf',
    pdfData: `data:application/pdf;base64,${largePdf.toString('base64')}`,
  }), /5 MB or smaller/);
});
test('paper owners can delete published papers and cancel scheduled publication', () => {
  const { c, club, teacher, stu } = setup();
  const published = c.createItem('paper', club, { title: 'Published club paper' });
  assert.equal(published.status, 'sent');
  assert.ok(c.list('paper', stu).some(x => x.id === published.id));
  assert.throws(() => c.deleteItem('paper', published.id, teacher), /Only the owner or an admin/);
  assert.deepEqual(c.deleteItem('paper', published.id, club), { id: published.id, type: 'paper', deleted: true });
  assert.ok(!c.list('paper', stu).some(x => x.id === published.id));

  const scheduled = c.createItem('paper', club, { title: 'Scheduled club paper', publishAt: new Date(c.now() + 2 * H).toISOString() });
  const task = pubTask(c, scheduled);
  assert.equal(task.status, 'scheduled');
  c.deleteItem('paper', scheduled.id, club);
  assert.equal(task.status, 'cancelled');
  c.advance(180);
  assert.ok(!Object.values(c.state.deliveries).some(x => x.itemId === scheduled.id));
});
test('event owners can delete events and cancel pending reminders', () => {
  const { c, club, teacher, stu } = setup();
  const event = ev(c, club, 12);
  c.setInterest(stu, event.id, true);
  const reminders = c.state.tasks.filter(x => x.kind === 'reminder' && x.refId === event.id);
  assert.equal(reminders.length, 4);
  assert.throws(() => c.deleteItem('event', event.id, teacher), /Only the owner or an admin/);
  c.deleteItem('event', event.id, club);
  assert.ok(reminders.every(x => x.status === 'cancelled'));
  assert.ok(!c.state.interests.some(x => x.eventId === event.id));
  assert.ok(!c.list('event', stu).some(x => x.id === event.id));
  c.advance(720);
  assert.ok(!Object.values(c.state.deliveries).some(x => x.kind === 'reminder' && x.itemId === event.id));
});
test('admins can create admin accounts and reset another admin password', () => {
  const { c, teacher } = setup(), firstAdmin = c.state.users.find(u => u.role === 'admin');
  assert.deepEqual(c.adminSignInStatus(firstAdmin.email), { firstSignIn: true });
  assert.throws(() => c.login({ role: 'admin', email: firstAdmin.email, password: 'StrongAdminPass1!', passwordConfirm: 'StrongAdminPass1!' }), /OTP/);
  const firstSession = c.login({ role: 'admin', email: firstAdmin.email, password: 'StrongAdminPass1!', passwordConfirm: 'StrongAdminPass1!', otp: '123456' });
  assert.deepEqual(c.adminSignInStatus(firstAdmin.email), { firstSignIn: false });
  const actor = c.auth(firstSession.token);
  assert.throws(() => c.createAdmin(teacher, { email: 'newadmin@bmsce.ac.in' }), /Only an admin/);
  assert.throws(() => c.createAdmin(actor, { email: 'newadmin@gmail.com' }), /college email address/);

  const created = c.createAdmin(actor, { email: 'NewAdmin@bmsce.ac.in' });
  const newAdmin = c.state.users.find(u => u.id === created.id);
  assert.equal(newAdmin.email, 'newadmin@bmsce.ac.in');
  assert.equal(newAdmin.role, 'admin');
  assert.equal(newAdmin.passwordHash, undefined);
  assert.deepEqual(c.adminSignInStatus(newAdmin.email), { firstSignIn: true });
  assert.throws(() => c.createAdmin(actor, { email: 'newadmin@bmsce.ac.in' }), /already exists/);
  assert.throws(() => c.resetAdminPassword(actor, newAdmin.id), /not set/);

  const newAdminSession = c.login({ role: 'admin', email: newAdmin.email, password: 'InitialAdminPass1!', passwordConfirm: 'InitialAdminPass1!', otp: '123456' });
  assert.ok(newAdmin.passwordHash);
  assert.deepEqual(c.resetAdminPassword(actor, newAdmin.id), { id: newAdmin.id, passwordReset: true });
  assert.equal(newAdmin.passwordHash, undefined);
  assert.deepEqual(c.adminSignInStatus(newAdmin.email), { firstSignIn: true });
  assert.throws(() => c.auth(newAdminSession.token), /Not signed in/);
  assert.ok(c.state.loginHistory.some(x => x.userId === newAdmin.id && x.endReason === 'password_reset'));

  const resetSession = c.login({ role: 'admin', email: newAdmin.email, password: 'FreshAdminPass1!', passwordConfirm: 'FreshAdminPass1!', otp: '123456' });
  assert.equal(c.auth(resetSession.token).id, newAdmin.id);
  assert.throws(() => c.resetAdminPassword(actor, teacher.id), /Admin not found/);
});
test('admin password, individual login access, and login/logout history', () => {
  const { c } = setup(), admin = c.state.users.find(u => u.role === 'admin');
  assert.deepEqual(c.adminSignInStatus(admin.email), { firstSignIn: true });
  assert.throws(() => c.login({ role: 'admin', email: admin.email, password: 'StrongAdminPass1!', passwordConfirm: 'DifferentPass1!', otp: '123456' }), /passwords do not match/);
  const adminSession = c.login({ role: 'admin', email: admin.email, password: 'StrongAdminPass1!', passwordConfirm: 'StrongAdminPass1!', otp: '123456' });
  assert.ok(admin.passwordHash);
  assert.deepEqual(c.adminSignInStatus(admin.email), { firstSignIn: false });
  assert.equal(c.login({ role: 'admin', email: admin.email, password: 'StrongAdminPass1!' }).user.id, admin.id);
  assert.notEqual(admin.passwordHash, 'StrongAdminPass1!');
  assert.throws(() => c.login({ role: 'admin', email: admin.email, password: 'WrongPassword1!', otp: '123456' }), /Incorrect admin password/);
  assert.throws(() => c.login({ email: admin.email, otp: '123456' }), /sign in as admin/);

  const student = c.login({ role: 'student', name: 'History Student', branch: 'cs', semester: '2', section: 'b', admissionYear: '2025', email: 'historystudent.cs25@bmsce.ac.in', otp: '123456' });
  const activity = c.loginActivity('student').find(x => x.id === student.user.id);
  assert.equal(activity.name, 'History Student');
  assert.equal(activity.email, 'historystudent.cs25@bmsce.ac.in');
  assert.equal(activity.sessions.length, 1);
  assert.ok(activity.sessions[0].loginAt);
  assert.equal(activity.sessions[0].logoutAt, null);

  c.logout(student.token);
  assert.ok(c.loginActivity('student').find(x => x.id === student.user.id).sessions[0].logoutAt);
  c.setLoginEnabled(admin, student.user.id, false);
  assert.throws(() => c.auth(student.token), /Not signed in/);
  assert.throws(() => c.login({ role: 'student', name: 'History Student', branch: 'cs', semester: '2', section: 'b', admissionYear: '2025', email: 'historystudent.cs25@bmsce.ac.in', otp: '123456' }), /disabled by an administrator/);
  assert.throws(() => c.setLoginEnabled(admin, admin.id, false), /Admin login access cannot be disabled/);
  c.setLoginEnabled(admin, student.user.id, true);
  const resumed = c.login({ role: 'student', name: 'History Student', email: 'historystudent.cs25@bmsce.ac.in' });
  assert.equal(resumed.user.role, 'student');
  c.setLoginEnabled(admin, student.user.id, false);
  const revoked = c.loginActivity('student').find(x => x.id === student.user.id).sessions.find(x => x.endReason === 'blocked_by_admin');
  assert.equal(revoked.endReason, 'blocked_by_admin');
  assert.ok(revoked.logoutAt);
  assert.throws(() => c.auth(resumed.token), /Not signed in/);
  c.logout(adminSession.token);
});
test('scheduled notices stay hidden from students until publish time', () => {
  const { c, teacher, stu } = setup();
  const n = c.createItem('notice', teacher, { title: 'Later', body: 'body', course: 'CSE', semester: 5, section: 'A', publishAt: new Date(c.now() + 2 * H).toISOString() });
  const visible = () => c.list('notice', stu).some(x => x.id === n.id);
  assert.equal(n.status, 'scheduled'); assert.equal(visible(), false);
  c.advance(30); assert.equal(n.status, 'scheduled'); assert.equal(visible(), false);
  c.advance(100); assert.equal(n.status, 'sent'); assert.equal(visible(), true);
});
test('clearing a scheduled notice publish time publishes it immediately', () => {
  const { c, teacher, stu } = setup();
  const n = c.createItem('notice', teacher, { title: 'Now', body: 'Publish now.', course: 'CSE', semester: 5, section: 'A', publishAt: new Date(c.now() + 2 * H).toISOString() });
  c.updateItem('notice', n.id, teacher, { ...n, publishAt: '' });
  assert.equal(n.status, 'sent'); assert.ok(c.list('notice', stu).some(x => x.id === n.id));
});
test('notices target course, semester, and section without requiring year', () => {
  const { c, teacher, stu } = setup(); stu.profile.year = 1;
  const n = c.createItem('notice', teacher, { title: 'Class update', body: 'Bring your lab record.', course: 'CSE', semester: 5, section: 'A', classTime: '10:30' });
  const delivery = Object.values(c.state.deliveries).find(d => d.itemId === n.id);
  const deliveryLog = c.state.logs.find(l => l.itemId === n.id && l.evt === 'delivery');
  assert.equal(n.year, undefined); assert.equal(n.classTime, '10:30');
  assert.ok(c.list('notice', stu).some(x => x.id === n.id));
  assert.equal(delivery.audience, 'CSE/S5/A'); assert.equal(deliveryLog.audienceCount, 1);
  assert.throws(() => c.createItem('notice', teacher, { title: 'Bad class time', body: 'Check the time.', course: 'CSE', semester: 5, section: 'A', classTime: '25:99' }), /classTime/);
  assert.throws(() => c.createItem('notice', teacher, { title: 'Bad branch', body: 'Choose a listed branch.', course: 'UNKNOWN', semester: 5, section: 'A' }), /valid college branch/);
  assert.throws(() => c.createItem('notice', teacher, { title: 'Bad section', body: 'Choose one section.', course: 'CSE', semester: 5, section: 'AA' }), /section/);
});
test('idempotency: duplicate triggers never duplicate delivery', () => {
  const { c, club } = setup(); const e = ev(c, club); const t = pubTask(c, e);
  const before = Object.keys(c.state.deliveries).length;
  assert.equal(c.trigger(t.id), 'duplicate'); assert.equal(c.trigger(t.id), 'duplicate');
  assert.equal(Object.keys(c.state.deliveries).length, before);
  assert.ok(c.state.logs.some(l => l.idempotency === 'duplicate_suppressed'));
});
test('bounded retries end in terminal failed state', () => {
  const { c, club } = setup(); c.setFailNext(MAX_ATTEMPTS);
  const e = ev(c, club); const t = pubTask(c, e);
  assert.equal(t.status, 'retrying'); assert.equal(t.attempts, 1);
  c.tick(); assert.equal(t.attempts, 1, 'backoff respected');
  c.advance(2); assert.equal(t.attempts, 2); c.advance(6);
  assert.equal(t.status, 'failed'); assert.equal(t.attempts, MAX_ATTEMPTS); assert.equal(e.status, 'failed');
  c.advance(60); assert.equal(t.attempts, MAX_ATTEMPTS, 'no attempts after terminal');
});
test('retry succeeds after transient failure', () => {
  const { c, club } = setup(); c.setFailNext(1); const e = ev(c, club); assert.equal(e.status, 'queued'); c.advance(2); assert.equal(e.status, 'sent');
});
test('reminders fire at 5h/1h/30m/10m once each', () => {
  const { c, club, stu } = setup(); const e = ev(c, club, 6); c.setInterest(stu, e.id, true);
  const rem = () => c.state.tasks.filter(t => t.kind === 'reminder' && t.refId === e.id);
  assert.deepEqual(rem().map(t => t.milestone), [300, 60, 30, 10]);
  const sent = () => rem().filter(t => t.status === 'sent').length;
  c.advance(61); assert.equal(sent(), 1);
  c.advance(245); assert.equal(sent(), 2);   // t+306m: 1h reminder due at +300m
  c.advance(30); assert.equal(sent(), 3);    // t+336m: 30m reminder due at +330m
  c.advance(20); assert.equal(sent(), 4);    // t+356m: 10m reminder due at +350m
  c.advance(120); assert.equal(Object.values(c.state.deliveries).filter(d => d.kind === 'reminder' && d.itemId === e.id).length, 4);
});
test('opt-out cancels reminders; edit reschedules them', () => {
  const { c, club, stu } = setup(); const e = ev(c, club, 6); c.setInterest(stu, e.id, true);
  const pending = () => c.state.tasks.filter(t => t.kind === 'reminder' && t.refId === e.id && t.status === 'scheduled').length;
  c.updateItem('event', e.id, club, { ...e, startAt: new Date(c.now() + 12 * H).toISOString() });
  assert.equal(e.version, 2); assert.equal(pending(), 4); assert.equal(c.state.tasks.filter(t => t.status === 'cancelled').length, 4);
  c.setInterest(stu, e.id, false); assert.equal(pending(), 0);
});
test('logs hold no secrets or contact details', () => {
  const { c } = setup(); const r = c.login({ email: 'student1@bmsce.ac.in', otp: '123456' });
  const dump = JSON.stringify(c.state.logs); assert.ok(!dump.includes(r.token)); assert.ok(!dump.includes('9000000001')); assert.ok(!dump.includes('@bmsce.ac.in'));
});
