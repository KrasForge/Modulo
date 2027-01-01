import { useEffect, useMemo, useState } from 'react';
import { Copy, Lock, Plus, Rocket, Save, X } from 'lucide-react';
import { Badge, Button, Checkbox, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Label, Textarea } from '@/ui';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';
import { Choice, ConfirmDelete, Field, Panel } from '../viewkit';
import { SweCellSteeringCard } from './deploy/SweCellSteeringCard';
import { useSweDeployContext } from './deploy/SweDeployContext';
import { changes } from './packages';
import { span } from './plan';
import { expected, variance } from './schedule';
import { changeId, changeSpec, clauseProblem, estimate, wsjf } from './structure';
import type { Swe } from './useSwe';
import { STAGE_NAMES, sweApi, type SwePackage } from './sweApi';

function Whole({ value, onChange, least = 1, most, ...rest }: { value: number | null; onChange: (value: number | null) => void; least?: number; most: number; id?: string; 'aria-describedby'?: string }) {
  return <Input {...rest} type="number" min={least} max={most} step={1} value={value ?? ''} onChange={(event) => onChange(event.target.value === '' ? null : Math.round(Number(event.target.value)))} />;
}

function Capsule({ swe, item }: { swe: Swe; item: SwePackage }) {
  const [open, setOpen] = useState(false);
  const spec = changeSpec(item), path = `changes/${changeId(item)}/spec.md`;
  return <>
    <Button type="button" size="sm" variant="outline" disabled={!item.acceptance_ears_json.length} onClick={() => setOpen(true)}>Compile change capsule</Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>{path}</DialogTitle><DialogDescription>Modulo does not write to repositories. Copy the file, or let an agent open a pull request with it.</DialogDescription></DialogHeader>
        <pre tabIndex={0} aria-label="Specification" className="max-h-96 overflow-auto whitespace-pre-wrap rounded-md border border-border p-3 text-xs">{spec}</pre>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(spec)}><Copy className="mr-1.5 size-3.5" aria-hidden="true" />Copy</Button>
          <TaskAgentButton source="swe-plan" id={item.package_id} caption="Open a pull request" enclave={swe.scope.enclave} title={`Put the specification of ${item.title} into ${swe.scope.repo}`} inputs={{ spec }}
            details={`Create the file ${path} in the repository ${swe.scope.repo} with exactly the text of the input "spec". Change nothing else. Work on a branch agent/${changeId(item)}-spec, open a pull request, and do not merge it. Answer with the link.`} />
        </div>
      </DialogContent>
    </Dialog>
  </>;
}

/** The dictionary entry of one package, in the rail of every tab where packages can be selected. */
export function PackageEditor({ swe, item, modules, onGone, onInspect }: { swe: Swe; item: SwePackage; modules?: readonly string[]; onGone: () => void; onInspect?: (component: string) => void }) {
  const [draft, setDraft] = useState(item);
  useEffect(() => setDraft(item), [item]);
  const set = <K extends keyof SwePackage>(key: K, value: SwePackage[K]) => setDraft((now) => ({ ...now, [key]: value }));
  const parent = swe.board.packages.some((one) => one.parent_id === item.package_id);
  const changed = changes(draft, item), dirty = Object.keys(changed).length > 0;
  const nextClause = () => { const used = draft.acceptance_ears_json.map((one) => Number(one.id.slice(4))); return `REQ-${String(Math.max(0, ...used) + 1).padStart(3, '0')}`; };
  const downhill = item.hill_position_pct >= 50;
  const deploy = useSweDeployContext();
  const activeCell = deploy?.cellForPackage(item.package_id) ?? null;
  const cellLocked = Boolean(activeCell && (activeCell.cell.status === 'running' || activeCell.cell.status === 'verifying'));

  // Collect ready downhill leaf IDs for contextual deploy CTA (single package or subtree)
  const deployableIds = useMemo(() => {
    if (!parent) {
      if (!item.milestone && item.status !== 'merged' && downhill && item.acceptance_ears_json.length > 0 && item.open_questions.length === 0) {
        return [item.package_id];
      }
      return [];
    }
    const childrenByParent = new Map<string, SwePackage[]>();
    for (const p of swe.board.packages) {
      if (p.parent_id) {
        const list = childrenByParent.get(p.parent_id) ?? [];
        list.push(p);
        childrenByParent.set(p.parent_id, list);
      }
    }
    const out: string[] = [];
    const stack = [...(childrenByParent.get(item.package_id) ?? [])];
    while (stack.length) {
      const cur = stack.pop()!;
      const kids = childrenByParent.get(cur.package_id);
      if (kids && kids.length) {
        stack.push(...kids);
      } else if (!cur.milestone && cur.status !== 'merged' && cur.hill_position_pct >= 50 && cur.acceptance_ears_json.length > 0 && cur.open_questions.length === 0) {
        out.push(cur.package_id);
      }
    }
    return out;
  }, [parent, item, downhill, swe.board.packages]);

  // Shortcut `r`: open pre-flight dispatch sheet scoped strictly to focused package or subtree
  useEffect(() => {
    if (!deploy || deployableIds.length === 0 || cellLocked) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (event.key === 'r') {
        event.preventDefault();
        deploy.openDeploySheet(deployableIds);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deploy, deployableIds, cellLocked]);
  return (<>
    {activeCell && deploy && (
      <SweCellSteeringCard
        run={activeCell.run}
        cell={activeCell.cell}
        busy={deploy.steering}
        onSteer={async (action, note) => {
          await deploy.steerCell(activeCell.run.deployment_id, activeCell.cell.cell_id, action, note);
        }}
      />
    )}
    <Panel title={`Work package ${item.wbs_code}`} actions={<ConfirmDelete itemName={item.title} itemLabel="package" consequence="Everything below it, its links and its history go too." onDelete={() => void swe.remove('packages', item.package_id).then((gone) => gone && onGone())} />}>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void swe.run(() => sweApi.savePackage(swe.scope, item.package_id, changed)); }}>
        <div className="flex flex-wrap gap-1.5"><Badge variant="secondary">{STAGE_NAMES[item.status]}</Badge><Badge variant={downhill ? 'secondary' : 'outline'}>{downhill ? 'Downhill' : 'Uphill'}</Badge>{!parent && !item.milestone && <Badge variant="outline">WSJF {wsjf(draft).toFixed(1)}</Badge>}</div>
        <Field layout="stacked" label="Title"><Input value={draft.title} maxLength={300} required onChange={(event) => set('title', event.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-2">
          <Field layout="stacked" label="Code"><Input value={draft.wbs_code} required pattern="[0-9]{1,3}([.][0-9]{1,3}){0,5}" onChange={(event) => set('wbs_code', event.target.value)} /></Field>
          <Field layout="stacked" label="Release"><Input value={draft.release_slice} required onChange={(event) => set('release_slice', event.target.value)} /></Field>
        </div>
        <Choice layout="stacked" label="Below" clearable clearLabel="Nothing" value={draft.parent_id ?? undefined} onChange={(value) => set('parent_id', value || null)}
          options={swe.board.packages.filter((one) => one.package_id !== item.package_id).map((one) => ({ value: one.package_id, label: `${one.wbs_code} ${one.title}` }))} />
        <Field layout="stacked" label="Component" hint="A folder or file of the repository."><Input list="swe-modules" value={draft.pbs_component_ref} onChange={(event) => set('pbs_component_ref', event.target.value)} /></Field>
        <datalist id="swe-modules">{modules?.map((one) => <option key={one} value={one} />)}</datalist>
        {!parent && <>
          <fieldset className="space-y-1"><legend className="text-xs font-medium text-muted-foreground">Minutes: best, likely, worst</legend>
            <div className="grid grid-cols-3 gap-1">{(['pert_optimistic_min', 'pert_likely_min', 'pert_pessimistic_min'] as const).map((key, index) => <Input key={key} aria-label={['Best case in minutes', 'Likely minutes', 'Worst case in minutes'][index]} type="number" min={1} value={draft[key]} onChange={(event) => set(key, Math.round(Number(event.target.value)))} />)}</div>
            <p className="text-xxs text-muted-foreground">Expected {span(expected(estimate(draft)) / 60)}, ± {span(Math.sqrt(variance(estimate(draft))) / 60)}</p></fieldset>
          <fieldset className="space-y-1"><legend className="text-xs font-medium text-muted-foreground">Value, urgency, risk reduced (1 to 21)</legend>
            <div className="grid grid-cols-3 gap-1">{(['wsjf_business_value', 'wsjf_time_criticality', 'wsjf_risk_reduction'] as const).map((key, index) => <Input key={key} aria-label={['Value', 'Urgency', 'Risk reduced'][index]} type="number" min={1} max={21} value={draft[key]} onChange={(event) => set(key, Math.round(Number(event.target.value)))} />)}</div></fieldset>
          <div className="grid grid-cols-2 gap-2">
            <Choice layout="stacked" label="Done by" value={draft.resource} onChange={(value) => set('resource', value as SwePackage['resource'])} options={[{ value: 'agent', label: 'An agent' }, { value: 'human', label: 'Me' }]} />
            <Field layout="stacked" label="Pull request number"><Whole value={draft.pr_number} most={9_999_999} onChange={(value) => set('pr_number', value)} /></Field>
          </div>
          <div className="flex gap-4">{([['expedite', 'Urgent'], ['milestone', 'Milestone']] as const).map(([key, name]) => <div key={key} className="flex items-center gap-2"><Checkbox id={`${key}-${item.package_id}`} checked={draft[key]} onCheckedChange={(on) => set(key, on === true)} /><Label htmlFor={`${key}-${item.package_id}`} className="text-xs">{name}</Label></div>)}</div>
          <fieldset className="space-y-1.5" disabled={cellLocked}>
            <legend className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <span>Acceptance clauses</span>
              {cellLocked && (
                <span className="inline-flex items-center gap-1 text-xxs font-normal text-warning">
                  <Lock className="size-3" aria-hidden="true" />
                  Locked while agent is running (pause cell to edit)
                </span>
              )}
            </legend>
            {draft.acceptance_ears_json.map((clause, index) => {
              const wrong = clauseProblem(clause.text);
              return <div key={clause.id}><div className="flex items-start gap-1"><span className="pt-2 text-xxs tabular-nums text-muted-foreground">{clause.id}</span>
                <Textarea aria-label={`Clause ${clause.id}`} rows={2} className="min-h-0 text-xs" disabled={cellLocked} value={clause.text} onChange={(event) => set('acceptance_ears_json', draft.acceptance_ears_json.map((one, at) => (at === index ? { ...one, text: event.target.value } : one)))} />
                <Button type="button" size="icon-sm" variant="ghost" disabled={cellLocked} aria-label={`Remove clause ${clause.id}`} onClick={() => set('acceptance_ears_json', draft.acceptance_ears_json.filter((_, at) => at !== index))}><X className="size-3.5" /></Button></div>
                {wrong && <p className="pl-14 text-xxs text-warning">{wrong}</p>}</div>;
            })}
            <Button type="button" size="sm" variant="ghost" disabled={cellLocked} onClick={() => set('acceptance_ears_json', [...draft.acceptance_ears_json, { id: nextClause(), text: 'WHEN , the system SHALL ' }])}><Plus className="mr-1 size-3.5" aria-hidden="true" />Add a clause</Button></fieldset>
          <Field layout="stacked" label="Open questions" hint="One on each line. While there is one, the package stays uphill."><Textarea rows={2} value={draft.open_questions.join('\n')} onChange={(event) => set('open_questions', event.target.value === '' ? [] : event.target.value.split('\n'))} /></Field>
          <details className="text-xs"><summary className="cursor-pointer text-muted-foreground">More</summary><div className="mt-2 space-y-3">
            <Field layout="stacked" label="Step of the story map"><Input value={draft.story_backbone_step} onChange={(event) => set('story_backbone_step', event.target.value)} /></Field>
            <Field layout="stacked" label="Preconditions"><Textarea rows={2} value={draft.preconditions} onChange={(event) => set('preconditions', event.target.value)} /></Field>
            <Field layout="stacked" label="Out of scope"><Textarea rows={2} value={draft.out_of_scope} onChange={(event) => set('out_of_scope', event.target.value)} /></Field>
            <Field layout="stacked" label="Design notes"><Textarea rows={2} value={draft.design_note} onChange={(event) => set('design_note', event.target.value)} /></Field>
            <Field layout="stacked" label="Name of the change" hint="The folder below changes/."><Input value={draft.change_capsule_id ?? ''} pattern="[a-z0-9][a-z0-9-]{0,79}" onChange={(event) => set('change_capsule_id', event.target.value || null)} /></Field>
          </div></details>
        </>}
        <Button type="submit" size="sm" disabled={!dirty}><Save className="mr-1.5 size-3.5" aria-hidden="true" />Save</Button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2 border-t border-border pt-3">
        {deploy && deployableIds.length > 0 && !cellLocked && (
          <Button
            type="button"
            size="sm"
            variant="primary"
            onClick={() => deploy.openDeploySheet(deployableIds)}
            title="Open pre-flight dispatch scoped to this selection (r)"
          >
            <Rocket className="mr-1.5 size-3.5" aria-hidden="true" />
            {parent ? `Deploy subtree wave (${deployableIds.length})` : 'Deploy agent on package'}
          </Button>
        )}
        {!parent && <>
          <Capsule swe={swe} item={item} />
          {onInspect && item.pbs_component_ref && <Button type="button" size="sm" variant="ghost" onClick={() => onInspect(item.pbs_component_ref)}>Inspect in the matrix</Button>}
          <AgentButtons swe={swe} item={item} />
        </>}
      </div>
    </Panel>
  </>);
}

/** To plan is always possible. To build, the server wants the package over the crest. */
export function AgentButtons({ swe, item }: { swe: Swe; item: SwePackage }) {
  const downhill = item.hill_position_pct >= 50, about = `Work package ${item.wbs_code} of ${swe.scope.repo}. The input "spec" is its specification.`;
  return <>
    <TaskAgentButton source="swe-plan" id={item.package_id} title={`Plan ${item.title}`} caption="Plan" enclave={swe.scope.enclave} inputs={{ spec: changeSpec(item) }}
      details={`${about} Read the repository, answer every open question with evidence, and propose a concise design and acceptance clauses in EARS form (REQ-001: WHEN ..., the system SHALL ...). End with a fenced json block containing {"design_note":"...","acceptance_ears":[{"text":"..."}],"open_questions":[]} (list items in open_questions only if truly unanswerable from code). Change nothing.`} />
    {downhill ? <TaskAgentButton source="swe" id={item.package_id} title={`Implement ${item.title}`} caption="Implement" enclave={swe.scope.enclave} inputs={{ spec: changeSpec(item) }} done={item.status === 'merged'}
      details={`${about} Implement it with tests. Name each requirement as ${changeId(item)}/REQ-… in a comment of the test that checks it. Work on a branch agent/${changeId(item)}, open a pull request, and do not merge it. Answer with the link.`} />
      : <Badge variant="outline" title="Write an acceptance clause, answer the open questions and move the package over the crest. Plan or research it first, to save quota.">Still uphill: plan it first</Badge>}
  </>;
}
