import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bibFile, closeTab, moveTab, openTab, single, split } from '../studio/src/browser/groups';

const intro = 'article/introduction.typ';
const summary = 'article/abstract.typ#abstract-cn';
const threeTabs = () => openTab(openTab(single(intro), summary), bibFile);

test('reopening a chapter selects its existing tab without reordering or mutating the previous group', () => {
  const original = threeTabs();
  const next = openTab(original, summary);
  assert.deepEqual(next.groups[0], { active: summary, tabs: [intro, summary, bibFile] });
  assert.equal(original.groups[0].active, bibFile);
  assert.equal(openTab(next, ''), next);
});

test('closing the active tab prefers the next tab, then the previous tab, then an empty editor', () => {
  const original = openTab(threeTabs(), summary);
  assert.equal(closeTab(original, intro).groups[0].active, summary);
  const closed = closeTab(original, summary);
  assert.deepEqual(closed.groups[0], { active: bibFile, tabs: [intro, bibFile] });
  const last = closeTab(closed, bibFile);
  assert.deepEqual(last, single(intro));
  assert.deepEqual(closeTab(last, intro), single());
  assert.equal(closeTab(last, summary), last);
});

test('split opens only the active tab on the right and each group then selects independently', () => {
  const empty = single();
  assert.equal(split(empty), empty);
  const original = threeTabs();
  const pair = split(original);
  assert.equal(split(pair), pair);
  assert.deepEqual(pair, { focus: 1, groups: [original.groups[0], { tabs: [bibFile], active: bibFile }] });
  const both = openTab(pair, summary);
  assert.equal(both.groups[0].active, bibFile);
  assert.equal(both.groups[1].active, summary);
  assert.deepEqual(closeTab(pair, bibFile), original);
  assert.deepEqual(closeTab(split(single(intro)), intro, 0), single(intro));
});

test('dragging tabs before a sibling or to the end preserves order and selects the moved tab', () => {
  const original = threeTabs();
  const reordered = moveTab(original, bibFile, 0, 0, intro);
  assert.deepEqual(reordered.groups[0], { active: bibFile, tabs: [bibFile, intro, summary] });
  assert.deepEqual(moveTab(reordered, bibFile, 0, 0), original);
  assert.equal(moveTab(original, intro, 0, 0, intro), original);
  assert.equal(moveTab(original, 'removed', 0, 0), original);
  assert.equal(moveTab(original, intro, 0, 1), original);
});

test('moving a tab across groups deduplicates, focuses the destination and removes emptied groups', () => {
  const pair = split(threeTabs());
  const moved = moveTab(pair, intro, 0, 1, bibFile);
  assert.deepEqual(moved, {
    focus: 1,
    groups: [
      { tabs: [summary, bibFile], active: bibFile },
      { tabs: [intro, bibFile], active: intro },
    ],
  });
  const merged = moveTab(moved, bibFile, 1, 0);
  assert.deepEqual(merged, {
    focus: 0,
    groups: [
      { tabs: [summary, bibFile], active: bibFile },
      { tabs: [intro], active: intro },
    ],
  });
  assert.deepEqual(moveTab(merged, intro, 1, 0, summary), openTab(threeTabs(), intro));
  assert.deepEqual(moveTab(split(single(intro)), intro, 0, 1), single(intro));
  assert.deepEqual(pair.groups[1].tabs, [bibFile]);
});

test('late editor commands cannot close or split an already removed column', () => {
  const left = closeTab(split(single(intro)), intro, 1);
  for (const index of [1, -1, 2]) {
    assert.equal(closeTab(left, intro, index), left);
    assert.equal(split(left, index), left);
    assert.equal(moveTab(left, intro, 0, index), left);
    assert.equal(openTab(left, summary, index), left);
  }
});
