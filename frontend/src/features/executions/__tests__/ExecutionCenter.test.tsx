import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ExecutionCenter } from '../ExecutionCenter';
import { safeSummary } from '../runService';
beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView ??= () => undefined;
});
afterEach(() => {cleanup();vi.unstubAllGlobals();});
const run = {id:'run-1',blueprint_id:1,blueprint_name:'Daily review',blueprint_version:'1',state:'FAILED',attempt:2,trigger_type:'trigger.manual',created_at:'2026-09-05T10:00:00Z',started_at:null,finished_at:null,duration_ms:12,error_class:'NODE_FAILURE'};
test('filters server runs and displays empty results',async () => {
  const fetcher=vi.fn().mockResolvedValue({ok:true,json:async () => ({items:[],total:0,page:0,size:25})});vi.stubGlobal('fetch',fetcher);
  render(<MemoryRouter><ExecutionCenter /></MemoryRouter>);
  expect(await screen.findByText(/No runs match/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText('Status'));
  fireEvent.click(screen.getByRole('option',{name:'FAILED'}));
  await waitFor(() => expect(fetcher.mock.calls[fetcher.mock.calls.length-1]?.[0]).toContain('state=FAILED'));
  fireEvent.change(screen.getByLabelText('Search'),{target:{value:'daily'}});
  await waitFor(() => expect(fetcher.mock.calls[fetcher.mock.calls.length-1]?.[0]).toContain('q=daily'));
});
test('detail displays safe redacted step summaries without exposing secrets',async () => {
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async () => ({run,stepPage:0,stepTotal:1,nodeIds:['node-1'],steps:[{id:'step-1',sequence:1,attempt:2,node_id:'node-1',node_type:'action.approval.request',state:'FAILED',duration_ms:12,error_class:'NODE_FAILURE',input_metadata:JSON.stringify({fields:1,types:{text:1},secret:'NEVER_RENDER'}),output_metadata:'{}'}]})}));
  render(<MemoryRouter initialEntries={['/app/executions?run=run-1']}><ExecutionCenter /></MemoryRouter>);
  expect(await screen.findByText(/Daily review · FAILED/)).toBeTruthy();
  expect(screen.queryByText(/NEVER_RENDER/)).toBeNull();
  expect(screen.getAllByText(/Values redacted/)).toHaveLength(2);
});
test('retention gap gives an actionable unavailable state',async () => {
  vi.stubGlobal('fetch',vi.fn().mockResolvedValue({status:404,ok:false}));
  render(<MemoryRouter initialEntries={['/app/executions?run=gone']}><ExecutionCenter /></MemoryRouter>);
  expect(await screen.findByRole('alert')).toHaveTextContent('retention policy');
  expect(screen.getByRole('button',{name:'Back to runs'})).toBeTruthy();
});
test('summaries reject unknown fields',() => {
  expect(safeSummary('{"types":{"password":"secret"},"content":"private"}')).toBe('0 fields · Values redacted');
});
