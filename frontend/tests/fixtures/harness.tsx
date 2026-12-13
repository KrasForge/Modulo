import React from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router-dom';
import {ApprovalInbox} from '../../src/features/approvals/ApprovalInbox';
import {ShareIntake} from '../../src/features/workspace/ShareIntake';
import {authService} from '../../src/features/auth/authService';
import type {ShareBridge} from '../../src/services/androidShare';
import type {WorkspaceData} from '../../src/features/workspace/useCoreWorkspace';
import '../../src/styles/index.css';
authService.stateSession = () => ({issuer:'test',subject:'owner',accessToken:'fixture-token'});

// An Android share as the native bridge delivers it.
const share = {id:'share-1',text:'Heat pumps in old buildings: do they work without new radiators?',subject:'Heat pumps in old buildings',files:[],skipped:[]};
let pending = [share];
const bridge = {
  pending: async () => ({shares: pending}),
  complete: async () => { pending = []; },
  readFile: async () => ({data: ''}),
  addListener: async () => ({remove: async () => undefined}),
} as unknown as ShareBridge;

// The workspace's createNote goes to the real notes endpoint, so the journey sees what is sent.
const notes: {id: number; content: string}[] = [];
const data = {
  notes,
  refresh: async () => undefined,
  createNote: async (title: string, content: string, tags?: string[]) => {
    const response = await fetch('/api/notes', {method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({title, content, markdownContent: content, tagNames: tags})});
    const note = await response.json();
    notes.push(note);
    return note;
  },
} as unknown as WorkspaceData;

createRoot(document.getElementById('root')!).render(<MemoryRouter initialEntries={['/app/approvals']}>
  <ShareIntake data={data} bridge={bridge} onOpenNote={id => document.body.setAttribute('data-opened-note', String(id))} />
  <ApprovalInbox />
</MemoryRouter>);
