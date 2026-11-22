'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createCore, MAX_ATTEMPTS } = require('../server/core');
const H = 3600000;
const setup = () => { const c = createCore({ quiet: true }); const r = x => c.state.users.find(u => u.role === x);
  return { c, club: r('club'), teacher: r('teacher'), stu: c.state.users.find(x => x.email === 'student1@bmsce.ac.in') }; };
const ev = (c, club, hrs = 6) => c.createItem('event', club, { title: 'Test Event', venue: 'Hall', startAt: new Date(c.now() + hrs * H).toISOString() });
const pubTask = (c, e) => c.state.tasks.find(x => x.refId === e.id && x.kind === 'publish' && x.status !== 'cancelled');

test('validation rejects bad input', () => {
  const { c, club, stu } = setup();
  assert.throws(() => c.login({ email: 'a@gmail.com', otp: '123456' }), /college/);
  assert.throws(() => c.login({ email: 'new@bmsce.ac.in', otp: '123456', mobile: '123' }), /mobile/);
  assert.throws(() => c.login({ email: 'student1@bmsce.ac.in', otp: '000000' }), /OTP/);
  assert.throws(() => c.saveProfile(stu, { name: 'Asha', semester: 9, year: 3, course: 'CSE', section: 'A' }), /semester/);
  assert.throws(() => c.createItem('event', club, { title: 'Past', venue: 'Hall', startAt: new Date(c.now() - H).toISOString() }), /future/);
  assert.throws(() => c.createItem('notice', club, {}), /cannot publish/);
});
test('first login creates student needing profile', () => {
  const { c } = setup(); const r = c.login({ email: 'fresh@bmsce.ac.in', mobile: '9000000099', otp: '123456' });
  assert.equal(r.user.profileComplete, false); assert.equal(r.user.mobileMasked, '******99');
  c.saveProfile(c.auth(r.token), { name: 'Fresh', semester: 3, year: 2, course: 'ISE', section: 'c' });
  assert.equal(c.auth(r.token).profile.section, 'C');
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
