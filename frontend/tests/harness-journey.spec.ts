import {test,expect} from '@playwright/test';

/**
 * MODULO-04 browser journey: an item shared on Android is saved tagged #inbox, the shadow triage
 * (served here by the API mock, as PersonalHarnessJourneyTest proves on the server) produces
 * cited follow-ups, and they wait as Agent proposal cards until the owner applies one.
 */
test('share to inbox → triage → cited follow-up cards → apply', async ({page}) => {
  let saved: {title: string; tagNames: string[]} | undefined;
  let applied = 0;
  const proposal = (id: string, n: number, status = 'pending') => ({id, kind:'note_create', target:{}, baseVersion:0,
    summary:`Follow up on "Heat pumps in old buildings": Finding ${n}`, agent:'personal-harness', status,
    createdAt:`2026-12-13T10:0${n}:00Z`,
    payload:{title:`Follow up: Finding ${n}`, tags:['follow-up'],
      content:`- [ ] Finding ${n}\n\nSources:\n[1] Source ${n} https://source.test/${n}\n\nFrom the triage of "Heat pumps in old buildings" (see "Brief: Heat pumps in old buildings").\n`}});
  await page.route('https://fonts.googleapis.com/**', route => route.abort());
  await page.route(/\/api\/notes$/, async route => {
    saved = route.request().postDataJSON();
    await route.fulfill({status:201, json:{id:41, title:saved!.title, content:'', tags:[{name:'inbox'}]}});
  });
  await page.route(/\/api\/approvals/, route => route.fulfill({json:[]}));
  await page.route(/\/api\/praxis\/approvals/, route => route.fulfill({json:{configured:false, complete:true, approvals:[]}}));
  await page.route(/\/api\/inbox\/reviews$/, route => route.fulfill({json:{reviews:
    (saved?.tagNames?.includes('inbox') ? [proposal('p-1', 1), proposal('p-2', 2)].filter(p => applied === 0 || p.id !== 'p-1') : []).map(value => ({kind:'agent_proposal', id:value.id, artifactSha256:'a'.repeat(64), value}))}}));
  await page.route(/\/api\/inbox\/reviews\/agent_proposal\/p-1\/resolution/, async route => { applied++; await route.fulfill({json:{value:{...proposal('p-1', 1, 'applied'), outcome:{noteId:77}}, receipt:null}}); });

  await page.goto('/tests/fixtures/harness.html', {waitUntil:'domcontentloaded'});
  await expect(page.getByText('Save shared item')).toBeVisible();
  await expect(page.getByText('No approvals match this filter.')).toBeVisible();     // nothing before the capture

  await page.getByRole('button', {name:'Save as note'}).click();
  await expect.poll(() => saved?.tagNames).toEqual(['inbox']);
  expect(saved?.title).toBe('Heat pumps in old buildings');

  await page.getByRole('button', {name:'Refresh'}).click();
  const cards = page.getByRole('listitem').filter({hasText:'Agent proposal'});
  await expect(cards).toHaveCount(2);
  const first = cards.filter({hasText:'Finding 1'});
  await expect(first).toContainText('From personal-harness');
  await first.getByText('Proposed change').click();
  await expect(first).toContainText('[1] Source 1 https://source.test/1');            // the cited summary
  await first.getByLabel(/Reason/).fill('Cited');
  await first.getByRole('button', {name:'Apply'}).click();
  await expect(page.getByRole('status').filter({hasText:'Applied: Follow up on'})).toBeVisible();
  await expect(cards).toHaveCount(1);
  expect(applied).toBe(1);
});
