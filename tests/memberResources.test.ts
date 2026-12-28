// Member resources the board means to offer but isn't running yet are hidden,
// not deleted (AJ, 2026-12-28): src/content/data.ts, memberResources.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { homeReasons, involvedWays, joinList, memberResources, tierPerks, tiers, type MemberResources } from '../src/content/data.ts';

const allOff: MemberResources = { qaArchive: false, teachingVideos: false, memberLibrary: false, committees: false };
const allOn: MemberResources = { qaArchive: true, teachingVideos: true, memberLibrary: true, committees: true };
const everything = (on: MemberResources) => {
  const p = tierPerks(on);
  const r = homeReasons(on);
  return [...p.active, ...p.institutional, ...p.corporate, r.bench, r.seat, involvedWays(on)].join('\n');
};

describe('joinList', () => {
  it('joins one, two and three items and skips the ones that are off', () => {
    assert.equal(joinList([]), '');
    assert.equal(joinList([false, 'workshops']), 'workshops');
    assert.equal(joinList(['workshops', false, 'statewide meetings']), 'workshops and statewide meetings');
    assert.equal(joinList(['a', 'b', 'c'], 'or'), 'a, b, or c');
  });
});

describe('member resources', () => {
  it('nothing is promised while all four are off', () => {
    const text = everything(allOff);
    assert.doesNotMatch(text, /Q&A|video|library/i);
    assert.doesNotMatch(text, /serve on (and chair )?committees|serve on a committee/i);
    assert.match(text, /Serve on future committees/);
    assert.match(text, /serve on a future committee/);
    assert.equal(homeReasons(allOff).bench, 'Trade playbooks with educators from every county and program type — through workshops and statewide meetings.');
  });

  it('each comes back when switched on', () => {
    const p = tierPerks(allOn);
    assert.ok(p.active.includes('The Q&A archive, teaching videos, and the member library'));
    assert.ok(p.active.includes('Serve on and chair committees'));
    assert.ok(p.institutional.includes('The Q&A archive, teaching videos, and the member library for every representative'));
    assert.ok(p.corporate.includes('Access to the Q&A archive, teaching videos, and the member library'));
    assert.ok(p.corporate.includes('Serve on committees (non-voting)'));
    assert.match(homeReasons(allOn).bench, /through the Q&A archive, teaching videos, workshops, and statewide meetings\.$/);
    assert.match(involvedWays(allOn), /serve on a committee, record a short teaching video,/);
  });

  it('one on by itself reads on its own', () => {
    const p = tierPerks({ ...allOff, qaArchive: true });
    assert.ok(p.active.includes('The Q&A archive'));
    assert.ok(p.corporate.includes('Access to the Q&A archive'));
  });

  it('the corporate card always says its seats do not vote', () => {
    for (const on of [allOff, allOn]) assert.ok(tierPerks(on).corporate.some((x) => x.includes('non-voting')));
  });

  it('the site uses the switches as they are set', () => {
    assert.deepEqual(tiers.map((t) => t.perks), Object.values(tierPerks(memberResources)));
  });
});
