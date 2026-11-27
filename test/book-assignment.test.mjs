import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBookAssignment } from '../src/xiaoe-adapter.mjs';

// 实测行结构：作业名称 / 更新时间 / 已提交比 / 未点评 / 状态
const rows = [
  { name: '第四次作业', updatedAt: '2026-11-27 14:24:38', submitted: '97/--', unreviewed: 97, status: '显示' },
  { name: '第三次作业', updatedAt: '2026-11-14 21:33:50', submitted: '98/--', unreviewed: 98, status: '显示' },
  { name: '第二次作业', updatedAt: '2026-11-03 21:32:25', submitted: '98/--', unreviewed: 98, status: '显示' },
  { name: '第一次作业', updatedAt: '2026-10-29 20:10:19', submitted: '98/--', unreviewed: 21, status: '显示' }
];

test('picks the assignment with the most unreviewed students when no name is given', () => {
  const picked = pickBookAssignment(rows, '');
  assert.equal(picked.ok, true);
  // 第三次与第二次并列 98，稳定取先出现的那个
  assert.equal(picked.name, '第三次作业');
  assert.equal(picked.row.unreviewed, 98);
});

test('respects an explicitly requested assignment name', () => {
  const picked = pickBookAssignment(rows, '第一次作业');
  assert.equal(picked.ok, true);
  assert.equal(picked.name, '第一次作业');
  assert.equal(picked.row.unreviewed, 21);
});

test('falls back to partial name matching', () => {
  assert.equal(pickBookAssignment(rows, '第四').name, '第四次作业');
});

test('reports the available names when the requested assignment is missing', () => {
  const picked = pickBookAssignment(rows, '第五次作业');
  assert.equal(picked.ok, false);
  assert.match(picked.reason, /第五次作业/);
  assert.deepEqual(picked.candidates, ['第四次作业', '第三次作业', '第二次作业', '第一次作业']);
});

test('skips assignments that have nothing left to review', () => {
  const done = rows.map(row => ({ ...row, unreviewed: 0 }));
  const picked = pickBookAssignment(done, '');
  assert.equal(picked.ok, false);
  assert.match(picked.reason, /没有未点评/);
});

test('handles an empty book without throwing', () => {
  assert.equal(pickBookAssignment([], '').ok, false);
  assert.equal(pickBookAssignment(undefined, '').ok, false);
});
