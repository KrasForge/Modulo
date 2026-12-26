import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApprovalInbox } from '../ApprovalInbox';
import { webSocketService } from '../../../services/websocket';
import { signatureLabel } from '../signatureLabel';
import * as api from '../approvalService';
const { praxis } = vi.hoisted(() => ({ praxis: { pendingApprovals: vi.fn(), decide: vi.fn() } }));
vi.mock('../../praxis/praxisApi', async () => ({...await vi.importActual('../../praxis/praxisApi'), praxisApi: praxis}));
import { PraxisError, type PendingPraxisApproval, type PraxisStreamEvent } from '../../praxis/praxisApi';
const { local } = vi.hoisted(() => ({ local: { open: vi.fn(), resolve: vi.fn() } }));
vi.mock('../localReviews', () => ({localReviews: local}));
import { SIMULATION_CARD_NAMESPACE } from '../simulationCards';
const { cards } = vi.hoisted(() => ({ cards: { open: vi.fn(), resolve: vi.fn() } }));
vi.mock('../inboxCards', async () => ({...await vi.importActual('../inboxCards'), inboxCards: cards}));
import { InboxCardError, type InboxCard } from '../inboxCards';
vi.mock('../approvalService', async () => ({...await vi.importActual('../approvalService'), listApprovals:vi.fn(),getApproval:vi.fn(),decideApproval:vi.fn()}));
const request: api.Approval = {id:'request-1',revision:1,state:'PENDING',requester:'1',reviewer:'2',blueprintName:'Invoice review',expiresAt:'2099-01-01T12:00:00Z',createdAt:'2026-09-05T12:00:00Z',evidenceDigest:'abc',summary:{message:'Review invoice',omissions:['Note contents']},canDecide:true,decisions:[],events:[{state:'PENDING',created_at:'2026-09-05T12:00:00Z'}]};
const effect: PendingPraxisApproval = {source:'praxis',processId:'p-1',effectProcessId:'p-1',effectId:'e-1',version:3,attemptId:'a-2',kind:'file_write',target:'docs/x.md',reversible:true,title:'file write → docs/x.md',summary:'Update the docs',requestedAt:'2026-09-06T12:00:00Z',submittedAt:'2026-09-06T11:00:00Z'};
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView ??= () => undefined;
  vi.mocked(api.listApprovals).mockResolvedValue([request]);vi.mocked(api.getApproval).mockResolvedValue(request);praxis.pendingApprovals.mockReset().mockResolvedValue({configured:false,complete:true,approvals:[]});praxis.decide.mockReset();local.open.mockReset().mockResolvedValue({proposals:[],layouts:[],simulations:[]});local.resolve.mockReset();cards.open.mockReset().mockResolvedValue({cards:[],outcomes:{}});cards.resolve.mockReset();
});
afterEach(() => {cleanup();vi.clearAllMocks();});
const detail = () => render(<MemoryRouter initialEntries={['/app/approvals?request=request-1']}><ApprovalInbox /></MemoryRouter>);
test('pending inbox exposes due dates and server history filters', async () => {
  render(<MemoryRouter><ApprovalInbox /></MemoryRouter>);expect(await screen.findByRole('link',{name:'Invoice review'})).toHaveAttribute('href','/?request=request-1');
  expect(screen.getByText(/Due:/)).toBeTruthy();fireEvent.click(screen.getByLabelText('Status'));fireEvent.click(screen.getByRole('option',{name:'REJECTED'}));
  await waitFor(() => expect(api.listApprovals).toHaveBeenLastCalledWith('REJECTED',0,expect.any(AbortSignal)));
});
test('decision requires deliberate confirmation and rejection reason', async () => {
  detail();await screen.findByLabelText('Decision');const button=screen.getByRole('button',{name:'Record decision'});expect(button).toBeDisabled();
  fireEvent.click(screen.getByLabelText('Decision'));fireEvent.click(screen.getByRole('option',{name:'Reject'}));fireEvent.click(screen.getByRole('checkbox'));expect(button).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox'),{target:{value:'Missing evidence'}});expect(screen.getByRole('checkbox')).not.toBeChecked();fireEvent.click(screen.getByRole('checkbox'));expect(button).not.toBeDisabled();
});
test('submits once, announces result, and removes decision controls', async () => {
  let complete!: (value:{state:string}) => void;vi.mocked(api.decideApproval).mockImplementation(() => new Promise(resolve => {complete=resolve;}));
  detail();await screen.findByLabelText('Decision');fireEvent.click(screen.getByRole('checkbox'));const button=screen.getByRole('button',{name:'Record decision'});fireEvent.click(button);fireEvent.click(button);expect(api.decideApproval).toHaveBeenCalledTimes(1);
  vi.mocked(api.getApproval).mockResolvedValue({...request,state:'APPROVED',canDecide:false});complete({state:'APPROVED'});
  expect(await screen.findByText(/Decision recorded: APPROVED/)).toBeTruthy();await waitFor(() => expect(screen.queryByRole('button',{name:'Record decision'})).toBeNull());
});
test('unavailable request renders no restricted details', async () => {
  vi.mocked(api.getApproval).mockRejectedValue(new api.ApprovalError(404,'This approval is unavailable.'));detail();expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');expect(screen.queryByText('Review invoice')).toBeNull();expect(screen.queryByRole('textbox')).toBeNull();
});
test('conflict refreshes state and clears confirmation', async () => {
  detail();await screen.findByLabelText('Decision');vi.mocked(api.decideApproval).mockRejectedValue(new api.ApprovalError(409,'Already resolved.'));vi.mocked(api.getApproval).mockResolvedValue({...request,state:'REJECTED',canDecide:false});fireEvent.click(screen.getByRole('checkbox'));fireEvent.click(screen.getByRole('button',{name:'Record decision'}));expect(await screen.findByRole('alert')).toHaveTextContent('Already resolved');await waitFor(() => expect(screen.queryByRole('checkbox')).toBeNull());
});
test('detail has focusable heading, labeled form, safe evidence and no reviewer run link', async () => {
  detail();await screen.findByLabelText('Decision');expect(screen.getByRole('heading',{level:2})).toHaveFocus();expect(screen.getByRole('textbox')).toHaveAttribute('aria-describedby','comment-limit');expect(screen.getByRole('button',{name:'Open safe evidence summary'})).toBeTruthy();expect(screen.queryByRole('link',{name:'View workflow run'})).toBeNull();
});

test('signature labels separate identity claims from verification and anchoring', () => {
  expect(signatureLabel('SERVER_SIGNED')).toContain('Server signed');
  expect(signatureLabel('WALLET_SIGNED')).toContain('Wallet signed');
  expect(signatureLabel('UNSIGNED')).toContain('unverifiable');
  expect(signatureLabel('ANCHORED')).toContain('Unverifiable');
});

const inbox = () => render(<MemoryRouter><ApprovalInbox /></MemoryRouter>);
test('merges Praxis approvals with workflow approvals, each labeled with its source', async () => {
  praxis.pendingApprovals.mockResolvedValue({configured:true,complete:true,approvals:[effect]});
  inbox();
  await screen.findByText('Praxis task approval');
  const items = screen.getAllByRole('listitem');
  expect(items).toHaveLength(2);
  // Newest first: the Praxis effect was requested after the workflow approval.
  expect(items[0]).toHaveTextContent('Praxis task approval');expect(items[0]).toHaveTextContent('file write → docs/x.md');expect(items[0]).toHaveTextContent('Task: Update the docs');
  expect(items[1]).toHaveTextContent('Workflow approval');expect(items[1]).toHaveTextContent('Invoice review');
});
test('a signed Praxis approval shows its capability, verification and payload before the decision', async () => {
  const signed: PendingPraxisApproval = {...effect, kind:'message_send', target:'ops', reversible:false, title:'message send → ops',
    capability:{kind:'message_send', target:'ops', irreversible:true}, payloadPreview:'{\n  "text" : "Release 4.2 is out"\n}',
    payloadTruncated:false, verification:{available:true, approved:false, requiredFailures:['tests']}, signed:true};
  praxis.pendingApprovals.mockResolvedValue({configured:true,complete:true,approvals:[signed]});
  inbox();
  await screen.findByText('Praxis task approval');
  const item = screen.getAllByRole('listitem')[0];
  expect(item).toHaveTextContent('Decision signed by Modulo');
  expect(item).toHaveTextContent('Grants: one message_send to ops (cannot be undone)');
  expect(item).toHaveTextContent('Result verification: not approved (tests)');
  expect(item).toHaveTextContent('Release 4.2 is out');
});
test('the proofs behind a task are shown with their freshness', async () => {
  const receipt = 'sha256:' + 'a'.repeat(64);
  const stale: PendingPraxisApproval = {...effect, verification:{available:true, approved:true, requiredFailures:[], proofs:[
    {id:'GenerationFencing', freshness:'STALE', status:'VERIFIED_BOUNDED', receipt, passed:false},
    {id:'ChildDelegation', freshness:'FRESH', status:'UNKNOWN_OR_TIMEOUT', receipt:null, passed:false},
    {id:'Later', freshness:'A_NEW_WORD', status:'ANOTHER', receipt:null, passed:false}]}};
  praxis.pendingApprovals.mockResolvedValue({configured:true,complete:true,approvals:[stale]});
  inbox();
  const card = await screen.findByRole('region',{name:'Formal proofs'});
  expect(card).toHaveTextContent('Formal proofs need your judgement');
  expect(card).toHaveTextContent('GenerationFencingStale: the code changed since this proof · verified within bounds · receipt aaaaaaaaaaaa');
  expect(card).toHaveTextContent('ChildDelegationFresh · no result (unknown or timed out)');
  expect(card).toHaveTextContent('LaterNot confirmed for this code · no result');
});
test('without proofs there is no card, and passing ones say so', async () => {
  const fine = {id:'GenerationFencing', freshness:'FRESH', status:'VERIFIED_BOUNDED', receipt:null, passed:true};
  praxis.pendingApprovals.mockResolvedValue({configured:true,complete:true,approvals:[{...effect, verification:{available:true, approved:true, proofs:[fine]}}, {...effect, effectId:'e-2', verification:{available:true, approved:true, proofs:[]}}]});
  inbox();
  expect(await screen.findAllByRole('region',{name:'Formal proofs'})).toHaveLength(1);
  expect(screen.getByRole('region',{name:'Formal proofs'})).toHaveTextContent('Formal proofs are fresh and hold');
});
test('with Praxis not configured the inbox shows only workflow approvals', async () => {
  inbox();
  expect(await screen.findByRole('link',{name:'Invoice review'})).toBeTruthy();
  expect(screen.getAllByRole('listitem')).toHaveLength(1);expect(screen.queryByText('Praxis task approval')).toBeNull();expect(screen.queryByRole('status')).toBeNull();
});
test('Praxis approvals are only asked for with the pending filter', async () => {
  inbox();await screen.findByRole('link',{name:'Invoice review'});
  fireEvent.click(screen.getByLabelText('Status'));fireEvent.click(screen.getByRole('option',{name:'APPROVED'}));
  await waitFor(() => expect(api.listApprovals).toHaveBeenLastCalledWith('APPROVED',0,expect.any(AbortSignal)));
  expect(praxis.pendingApprovals).toHaveBeenCalledTimes(1);
});
test('a Praxis outage leaves workflow approvals usable and says so', async () => {
  praxis.pendingApprovals.mockRejectedValue(new PraxisError('praxis_unavailable',503));
  inbox();
  expect(await screen.findByRole('link',{name:'Invoice review'})).toBeTruthy();
  expect(screen.getByRole('status')).toHaveTextContent('Praxis approvals could not be loaded');
});
test.each([[true,'Approve','Approved in Praxis.'],[false,'Reject','Rejected in Praxis.']])('deciding a Praxis approval (approved=%s) sends effect, version, attempt and reason, then reloads', async (approved,button,notice) => {
  praxis.pendingApprovals.mockResolvedValueOnce({configured:true,complete:true,approvals:[effect]});
  praxis.decide.mockResolvedValue({});
  inbox();
  const action = await screen.findByRole('button',{name:button});expect(action).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Reason \(required/),{target:{value:'  Checked the diff  '}});
  fireEvent.click(action);
  await waitFor(() => expect(praxis.decide).toHaveBeenCalledWith('p-1',{effect_id:'e-1',version:3,attempt_id:'a-2'},approved,'Checked the diff'));
  expect(await screen.findByText(notice)).toHaveAttribute('role','status');
  await waitFor(() => expect(praxis.pendingApprovals).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText('Praxis task approval')).toBeNull());
});
test('a stale-attempt conflict (409) is shown clearly and the inbox reloads', async () => {
  const moved = {...effect,attemptId:'a-3'};
  praxis.pendingApprovals.mockResolvedValueOnce({configured:true,complete:true,approvals:[effect]}).mockResolvedValue({configured:true,complete:true,approvals:[moved]});
  praxis.decide.mockRejectedValueOnce(new PraxisError('stale_process_attempt',409));
  inbox();
  fireEvent.change(await screen.findByLabelText(/Reason \(required/),{target:{value:'Looks right'}});
  fireEvent.click(screen.getByRole('button',{name:'Approve'}));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('stale_process_attempt');expect(alert).toHaveTextContent('task moved on');expect(alert).toHaveTextContent('The task changed since you loaded it');
  await waitFor(() => expect(praxis.pendingApprovals).toHaveBeenCalledTimes(2));
  // The refreshed approval starts without a reason, so nothing is re-sent by accident.
  await waitFor(() => expect(screen.getByLabelText(/Reason \(required/)).toHaveValue(''));
  fireEvent.change(screen.getByLabelText(/Reason \(required/),{target:{value:'Looks right'}});
  praxis.decide.mockResolvedValue({});
  fireEvent.click(screen.getByRole('button',{name:'Approve'}));
  await waitFor(() => expect(praxis.decide).toHaveBeenLastCalledWith('p-1',{effect_id:'e-1',version:3,attempt_id:'a-3'},true,'Looks right'));
});

const proposal = {id:'p-1',kind:'record_append' as const,target:{namespace:'reading-list',key:'records'},baseVersion:4,
  payload:{arrayPath:'/data/records',entry:{title:'B'}},summary:'Add B to the reading list',agent:'claude',status:'pending' as const,createdAt:'2026-12-01T10:00:00Z',artifactSha256:'d'.repeat(64)};
test('an agent proposal is listed with its target and change, and applying reports success', async () => {
  local.open.mockResolvedValue({proposals:[proposal],layouts:[],simulations:[]});
  local.resolve.mockResolvedValue({value:{...proposal,status:'applied',outcome:{version:5}},receipt:{id:'r-1',delivery:null}});
  inbox();
  const item = (await screen.findByText('Agent proposal')).closest('li')!;
  expect(item).toHaveTextContent('Add B to the reading list');
  expect(item).toHaveTextContent('Record entry: reading-list/records (version 4)');
  expect(item).toHaveTextContent('From claude');
  expect(within(item).getByRole('button',{name:'Apply'})).toBeDisabled();
  fireEvent.change(within(item).getByRole('textbox'),{target:{value:'Fits'}});
  fireEvent.click(within(item).getByRole('button',{name:'Apply'}));
  expect(await screen.findByRole('status')).toHaveTextContent('Applied: Add B to the reading list (signed)');
  expect(local.resolve).toHaveBeenCalledWith('agent_proposal','p-1','d'.repeat(64),true,'Fits');
});
test('a proposal whose target changed is reported as a conflict, never applied silently', async () => {
  local.open.mockResolvedValue({proposals:[proposal],layouts:[],simulations:[]});
  local.resolve.mockResolvedValue({value:{...proposal,status:'conflict',outcome:{reason:'record_changed_since_proposal'}},receipt:null});
  inbox();
  const item = (await screen.findByText('Agent proposal')).closest('li')!;
  expect(within(item).getByRole('button',{name:'Apply'})).toBeDisabled();
  fireEvent.change(within(item).getByRole('textbox'),{target:{value:'Fits'}});
  fireEvent.click(within(item).getByRole('button',{name:'Apply'}));
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('record_changed_since_proposal');
  expect(alert).toHaveTextContent('Nothing was overwritten');
});

const card: InboxCard = {id:'c-1',source:'metron',externalId:'plan-1',kind:'large_backfill',title:'Backfill prices',summary:'1,200 partitions',artifactRef:'plan',artifactSha256:'a'.repeat(64),payload:{partitions:1200},revision:2,state:'OPEN',createdAt:'2026-09-07T12:00:00Z',updatedAt:'2026-09-07T12:00:00Z'};
const withCard = () => cards.open.mockResolvedValue({cards:[card],outcomes:{large_backfill:['APPROVED','REJECTED','WAIVED']}});
test('a typed card offers only the outcomes of its kind and signs the digest it shows', async () => {
  withCard();cards.resolve.mockResolvedValue({id:'r-1',delivery:{state:'DELIVERED',error:null}});inbox();
  const item = (await screen.findByText('Backfill prices')).closest('li')!;
  expect(item).toHaveTextContent('Large backfill · metron');expect(item).toHaveTextContent('a'.repeat(64));
  expect(within(item).queryByRole('button',{name:'Merge'})).toBeNull();
  expect(within(item).getByRole('button',{name:'Approve'})).toBeDisabled();
  fireEvent.change(within(item).getByRole('textbox'),{target:{value:' Checked '}});fireEvent.click(within(item).getByRole('button',{name:'Approve'}));
  expect(await screen.findByText(/decision signed \(approved\)/)).toBeTruthy();
  expect(cards.resolve).toHaveBeenCalledWith(card,'APPROVED','Checked');
});
test('artifact drift is announced as undecided and the inbox reloads', async () => {
  withCard();cards.resolve.mockRejectedValue(new InboxCardError(409,'ArtifactDrift'));inbox();
  const item = (await screen.findByText('Backfill prices')).closest('li')!;
  fireEvent.change(within(item).getByRole('textbox'),{target:{value:'Checked'}});fireEvent.click(within(item).getByRole('button',{name:'Approve'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('nothing was decided');
  expect(cards.open).toHaveBeenCalledTimes(2);
});
test('cards that cannot be loaded leave the other approvals usable', async () => {
  cards.open.mockRejectedValue(new Error('down'));inbox();
  expect(await screen.findByText(/Cards of other systems could not be loaded/)).toBeTruthy();
  expect(screen.getByRole('link',{name:'Invoice review'})).toBeTruthy();
});
test('a decision that the other system refuses or misses is said to be so', async () => {
  withCard();cards.resolve.mockResolvedValueOnce({id:'r-1',delivery:{state:'REFUSED',error:'needs the scope metron:approve'}}).mockResolvedValueOnce({id:'r-2',delivery:{state:'PENDING',error:'timeout'}});inbox();
  const decide = async () => {const item = (await screen.findByText('Backfill prices')).closest('li')!;fireEvent.change(within(item).getByRole('textbox'),{target:{value:'Checked'}});fireEvent.click(within(item).getByRole('button',{name:'Approve'}));};
  await decide();expect(await screen.findByRole('alert')).toHaveTextContent('open again: needs the scope metron:approve');
  await decide();expect(await screen.findByText(/could not be reached yet/)).toBeTruthy();
});
test('an effect is listed once, and a card can offer less than its kind', async () => {
  praxis.pendingApprovals.mockResolvedValue({configured:true,complete:true,approvals:[effect]});
  cards.open.mockResolvedValue({cards:[{...card,id:'c-2',source:'praxis',externalId:'e-1',kind:'effect_release',title:'the same effect'},{...card,payload:{actions:['REJECTED']}}],outcomes:{large_backfill:['APPROVED','REJECTED'],effect_release:['APPROVED']}});
  inbox();const item = (await screen.findByText('Backfill prices')).closest('li')!;
  expect(screen.queryByText('the same effect')).toBeNull();expect(screen.getByText('Praxis task approval')).toBeTruthy();
  expect(within(item).queryByRole('button',{name:'Approve'})).toBeNull();expect(within(item).getByRole('button',{name:'Reject'})).toBeTruthy();
});
const side = (approved: boolean, name: string) => ({approved,scene_sha256:name.repeat(64),receipt_sha256:name.repeat(64),renders:{plan:`renders/${name}.png`,heatmap:'https://elsewhere.example/x.png'}});
const layout = {key:'review-1',artifactSha256:'e'.repeat(64),value:{title:'Lobby, cabinet moved',status:'pending' as const,createdAt:'2026-12-20T10:00:00Z',
  card:{schema:'chora.review-card-v1' as const,baseline:side(false,'a'),proposal:side(true,'b'),scope:'Not a certification.',
    metrics:[{name:'min_clearance',unit:'0.1mm',limit:9144,before:9143,after:12000,status:['fail','pass'] as [string,string]}],
    citations:[{check:'min_clearance',value:'36',unit:'in',quote:'36 inches (915 mm) minimum',document_id:'ecfr:36-1191',doc_sha256:'c'.repeat(64),char_start:5,char_end:31,jurisdiction:'US',edition:'2026-12-01'}]},
  pictures:{'renders/a.png':'data:image/png;base64,AAAA','renders/b.png':'data:image/png;base64,BBBB','https://elsewhere.example/x.png':'https://elsewhere.example/x.png'}}};
test('a layout pair is one card with both pictures, the measurements and the cited rule', async () => {
  local.open.mockResolvedValue({proposals:[],layouts:[layout],simulations:[]});local.resolve.mockResolvedValue({value:{},receipt:null});inbox();
  const item = (await screen.findByText('Layout review')).closest('li')!;
  expect(within(item).getByAltText('Baseline, plan')).toHaveAttribute('src','data:image/png;base64,AAAA');
  expect(within(item).getByAltText('Proposal, plan')).toHaveAttribute('src','data:image/png;base64,BBBB');
  expect(within(item).getAllByRole('img')).toHaveLength(2);                     // never an address elsewhere
  expect(within(item).getByRole('row',{name:/min clearance/})).toHaveTextContent('min clearance0.9144 m0.9143 m (fail)1.2 m (pass)');
  expect(item).toHaveTextContent('36 inches (915 mm) minimum');expect(item).toHaveTextContent('characters 5 to 31');
  const accept = within(item).getByRole('button',{name:'Accept proposal'});expect(accept).toBeDisabled();
  fireEvent.change(within(item).getByRole('textbox'),{target:{value:'Wide enough'}});fireEvent.click(accept);
  expect(await screen.findByRole('status')).toHaveTextContent('Accepted: Lobby, cabinet moved');
  expect(local.resolve).toHaveBeenCalledWith('layout_review','review-1','e'.repeat(64),true,'Wide enough');
});
test('proposals and reviews that cannot be loaded are announced, not left out silently', async () => {
  local.open.mockRejectedValue(new Error('down'));inbox();
  expect(await screen.findByText('Agent proposals, layout reviews and simulations could not be loaded. Refresh to try again.')).toBeInTheDocument();
});

test('a signed effect is decided on its card, which shows the checks of the task', async () => {
  praxis.pendingApprovals.mockResolvedValue({configured:true,complete:true,approvals:[{...effect,signed:true,verification:{available:true,approved:false,requiredFailures:['tests']}}]});
  cards.open.mockResolvedValue({cards:[{...card,source:'praxis',externalId:'e-1',kind:'effect_release',title:'the same effect'}],outcomes:{effect_release:['APPROVED','REJECTED','WAIVED']}});
  inbox();const item = (await screen.findByText('the same effect')).closest('li')!;
  expect(item).toHaveTextContent('Result verification: not approved (tests)');
  expect(screen.queryByText('Praxis task approval')).toBeNull();
});
test('an address of an artifact opens the decision about it', async () => {
  cards.open.mockResolvedValue({cards:[card,{...card,id:'c-9',source:'audit-core',externalId:'demo:F-1',title:'Reentrancy',artifactRef:'findings.json#F-1'}],outcomes:{}});
  render(<MemoryRouter initialEntries={['/app/approvals?artifact=audit%3A%2F%2Fdemo%2FF-1']}><ApprovalInbox /></MemoryRouter>);
  expect(await screen.findByText('Reentrancy')).toBeTruthy();
  expect(screen.queryByText('Backfill prices')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Show everything'}));
  expect(await screen.findByText('Backfill prices')).toBeTruthy();
});
test('live messages reload the inbox once, and a refused reload keeps the approval and the typed reason', async () => {
  let live!: (event: PraxisStreamEvent) => void;
  const subscribe = vi.spyOn(webSocketService, 'subscribePraxis').mockImplementation(callback => {live = callback; return () => undefined;});
  try {
    praxis.pendingApprovals.mockResolvedValueOnce({configured:true,complete:true,approvals:[effect]}).mockRejectedValueOnce(new PraxisError('http_429',429));
    inbox();
    fireEvent.change(await screen.findByLabelText(/^Reason/),{target:{value:'Wording checked'}});
    for (let n = 0; n < 5; n++) live({type:'effect.pending'} as PraxisStreamEvent);
    expect(await screen.findByText(/Praxis approvals could not be loaded/)).toBeTruthy();
    expect(praxis.pendingApprovals).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText(/^Reason/)).toHaveValue('Wording checked');
    // The next one that works takes the notice away, and what is no longer pending.
    praxis.pendingApprovals.mockResolvedValue({configured:true,complete:true,approvals:[]});
    live({type:'effect.applied'} as PraxisStreamEvent);
    await waitFor(() => expect(screen.queryByText('Praxis task approval')).toBeNull());
    expect(screen.queryByText(/Praxis approvals could not be loaded/)).toBeNull();
  } finally {subscribe.mockRestore();}
});
const failure = {key:'simulation-1',artifactSha256:'f'.repeat(64),value:{title:'Metron, compact profile',status:'pending' as const,createdAt:'2026-12-24T10:00:00Z',picture:'https://elsewhere.example/x.png',
  card:{schema:'chora.sim-card-v1' as const,kind:'workers',name:'Metron',approved:false,reason:'chora.not_approved',scope:'What the model does.',summary:[{label:'First failure',value:'no OOM cascade'}],
    run:{model:{},seed:3,parameters:{},tick:40,window_start:0,state_sha256:'a'.repeat(64),engine:'chora 2.0.0'}}}};
test('a failed simulation says why, never loads a picture from elsewhere, and needs a reason', async () => {
  local.open.mockResolvedValue({proposals:[],layouts:[],simulations:[failure]});local.resolve.mockResolvedValue({value:{},receipt:null});inbox();
  const item = (await screen.findByText('Simulation: Worker pool')).closest('li')!;
  expect(item).toHaveTextContent('First failureno OOM cascade');expect(within(item).queryByRole('img')).toBeNull();
  expect(within(item).getByRole('button',{name:'Repeat and rewind the run'})).toBeEnabled();
  const reject = within(item).getByRole('button',{name:'Reject the change'});expect(reject).toBeDisabled();
  fireEvent.change(within(item).getByRole('textbox'),{target:{value:'Too many workers'}});fireEvent.click(reject);
  expect(await screen.findByRole('status')).toHaveTextContent('Rejected: Metron, compact profile');
  expect(local.resolve).toHaveBeenCalledWith('simulation_card','simulation-1','f'.repeat(64),false,'Too many workers');
});
test('a decision made elsewhere is refused, and cards that cannot be loaded are announced', async () => {
  local.open.mockResolvedValue({proposals:[],layouts:[],simulations:[failure]});local.resolve.mockRejectedValue(new Error('This review was changed or decided elsewhere.'));inbox();
  fireEvent.change(await screen.findByRole('textbox'),{target:{value:'x'}});fireEvent.click(screen.getByRole('button',{name:'Accept the risk'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('decided elsewhere');
  local.open.mockRejectedValue(new Error('Request failed (429)'));fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
  expect(await screen.findByText('Agent proposals, layout reviews and simulations could not be loaded. Refresh to try again.')).toBeInTheDocument();
});
test('a live message about simulations keeps an unchanged card with the typed reason, and replaces a changed one', async () => {
  let live!: (update: {namespace: string}) => void;
  const subscribe = vi.spyOn(webSocketService, 'subscribeState').mockImplementation(callback => {live = callback as typeof live; return () => undefined;});
  try {
    local.open.mockImplementation(async () => ({proposals:[],layouts:[],simulations:[structuredClone(failure)]}));inbox();
    fireEvent.change(await screen.findByRole('textbox'),{target:{value:'Rewound to tick 30'}});
    live({namespace:SIMULATION_CARD_NAMESPACE});
    await waitFor(() => expect(local.open).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('textbox')).toHaveValue('Rewound to tick 30');
    local.open.mockResolvedValue({proposals:[],layouts:[],simulations:[{...failure,artifactSha256:'0'.repeat(64)}]});live({namespace:SIMULATION_CARD_NAMESPACE});
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveValue(''));
  } finally {subscribe.mockRestore();}
});
