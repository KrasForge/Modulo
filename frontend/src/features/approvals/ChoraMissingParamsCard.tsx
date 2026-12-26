import { useId, useMemo, useState, type ReactNode } from 'react';
import { Combobox } from '@/ui';
import {
  inboxCards,
  InboxCardError,
  KIND_LABELS,
  offeredOutcomes,
  type CardOutcome,
  type InboxCard,
} from './inboxCards';
import {
  ALL_BOUND_SOURCE_KINDS,
  CHORA_MISSING_PARAMS_PLUGIN_ID,
  defaultChoraMissingParamsRationale,
  parseChoraMissingParamsPayload,
  STRICT_SOURCE_KINDS,
  validateChoraBindingsClient,
  type ChoraParameterBinding,
  type ChoraSourceKind,
} from './choraMissingParams';

const field =
  'border border-border bg-background px-3 py-2 text-sm rounded coarse:min-h-12 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';

interface Props {
  card: InboxCard;
  outcomes: CardOutcome[];
  about?: ReactNode;
  onDecided: (text: string, conflict?: boolean) => void;
}

/**
 * `inbox.chora_missing_params` (`ADR-0017`, `MODULO-230`, `CHORA-INV-03`) Hub 2 Inbox card.
 *
 * Surfaces Chora `needs_parameters` templates so the operator can bind every missing constant
 * with explicit `source_kind` provenance (`ast_extracted`, `metron_attested`, `noesis_cited`,
 * `morphe_lumped`, or `caller_assumed` when `allow_caller_assumed == true`).
 */
export function ChoraMissingParamsCard({ card, outcomes, about, onDecided }: Props) {
  const idPrefix = useId();
  const parsed = useMemo(() => parseChoraMissingParamsPayload(card), [card]);
  const allowedSourceKinds: readonly ChoraSourceKind[] = parsed?.allowCallerAssumed
    ? ALL_BOUND_SOURCE_KINDS
    : STRICT_SOURCE_KINDS;
  const sourceKindOptions = useMemo(
    () => allowedSourceKinds.map((kind) => ({ value: kind, label: kind })),
    [allowedSourceKinds],
  );

  const [bindings, setBindings] = useState<Record<string, ChoraParameterBinding>>(() => {
    const initial: Record<string, ChoraParameterBinding> = {};
    for (const spec of parsed?.missingParameters ?? []) {
      initial[spec.key] = {
        key: spec.key,
        value: '',
        source_kind: parsed?.allowCallerAssumed ? 'caller_assumed' : 'metron_attested',
        source_ref: '',
        source_digest: '',
      };
    }
    return initial;
  });
  const [rationale, setRationale] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  function updateBinding(key: string, patch: Partial<ChoraParameterBinding>) {
    setBindings((prev) => ({
      ...prev,
      [key]: { ...(prev[key] ?? { key, value: '', source_kind: 'metron_attested', source_ref: '', source_digest: '' }), ...patch },
    }));
  }

  async function decide(outcome: CardOutcome) {
    if (busy) return;
    setError('');
    const bindingList = (parsed?.missingParameters ?? []).map((spec) => bindings[spec.key]);
    if (outcome === 'APPROVED' && parsed) {
      const validationError = validateChoraBindingsClient(parsed, bindingList);
      if (validationError) {
        setError(validationError);
        return;
      }
    }

    setBusy(true);
    const finalRationale =
      rationale.trim() || defaultChoraMissingParamsRationale(card, parsed, outcome, bindingList);
    try {
      const receipt = await inboxCards.resolve(
        card,
        outcome,
        finalRationale,
        undefined,
        outcome === 'APPROVED' ? bindingList : undefined,
      );
      const summary =
        outcome === 'APPROVED'
          ? `${card.title}: parameters bound with provenance (receipt ${receipt.id}).`
          : `${card.title}: parameter request rejected (receipt ${receipt.id}).`;
      onDecided(summary);
    } catch (e) {
      if (e instanceof InboxCardError && e.status === 409) {
        onDecided(`${card.title}: ${e.message}`, true);
      } else {
        setError(e instanceof Error ? e.message : 'Unable to submit Chora parameter binding.');
      }
    } finally {
      setBusy(false);
    }
  }

  const availableOutcomes = offeredOutcomes(card, outcomes.length ? outcomes : ['APPROVED', 'REJECTED']);

  return (
    <li
      className="py-4"
      data-testid="chora-missing-params-card"
      data-plugin-id={CHORA_MISSING_PARAMS_PLUGIN_ID}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <span>
          {KIND_LABELS[card.kind] ?? card.kind} · {card.source}
        </span>
        {parsed && (
          <>
            <span
              data-testid="chora-params-model-badge"
              className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] normal-case"
            >
              {parsed.modelId}
            </span>
            <span
              data-testid="chora-params-policy-badge"
              className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${
                parsed.allowCallerAssumed
                  ? 'border-warning text-warning'
                  : 'border-destructive text-destructive'
              }`}
            >
              {parsed.allowCallerAssumed
                ? 'exploratory: caller_assumed allowed'
                : 'strict zero-guess: caller_assumed forbidden'}
            </span>
          </>
        )}
      </div>

      <p className="mt-1 font-medium">{card.title}</p>
      {card.summary && <p className="mt-1 whitespace-pre-wrap text-sm">{card.summary}</p>}
      {about}

      {parsed && (
        <div className="mt-3 max-w-2xl space-y-2.5">
          {parsed.missingParameters.map((spec) => {
            const current = bindings[spec.key];
            return (
              <div
                key={spec.key}
                data-testid={`chora-param-row-${spec.key}`}
                className="space-y-2 rounded border border-border bg-background/60 p-3 text-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-foreground">{spec.key}</span>
                  <span className="font-mono text-xs text-muted-foreground">
                    {spec.type}
                    {spec.unit ? ` · ${spec.unit}` : ''} · status: unbound
                  </span>
                </div>
                {spec.description && <p className="text-xs text-muted-foreground">{spec.description}</p>}

                <div className="grid gap-2 sm:grid-cols-3">
                  <label className="flex flex-col gap-1 text-xs">
                    Value
                    <input
                      type="text"
                      aria-label={`${spec.key} value`}
                      value={current?.value ?? ''}
                      onChange={(e) => updateBinding(spec.key, { value: e.target.value })}
                      placeholder="Numeric or constant value"
                      className={field}
                    />
                  </label>

                  <div className="flex flex-col gap-1 text-xs">
                    <label htmlFor={`${idPrefix}-source-${spec.key}`}>source_kind</label>
                    <Combobox
                      id={`${idPrefix}-source-${spec.key}`}
                      aria-label={`${spec.key} source_kind`}
                      options={sourceKindOptions}
                      value={current?.source_kind ?? allowedSourceKinds[0]}
                      onValueChange={(next) =>
                        updateBinding(spec.key, { source_kind: next as ChoraSourceKind })
                      }
                      className="w-full"
                    />
                  </div>

                  <label className="flex flex-col gap-1 text-xs">
                    source_ref / digest
                    <input
                      type="text"
                      aria-label={`${spec.key} source_ref`}
                      value={current?.source_ref ?? ''}
                      onChange={(e) => updateBinding(spec.key, { source_ref: e.target.value })}
                      placeholder={
                        current?.source_kind === 'caller_assumed'
                          ? 'Optional operator note'
                          : 'metron://… or repo://…'
                      }
                      className={field}
                    />
                  </label>
                </div>
              </div>
            );
          })}

          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Operator rationale (optional)
            <input
              type="text"
              aria-label="Chora parameter binding rationale"
              value={rationale}
              onChange={(e) => setRationale(e.target.value)}
              placeholder="Document provenance verification for signed receipt"
              className={field}
            />
          </label>
        </div>
      )}

      {error && (
        <p role="alert" data-testid="chora-params-error" className="mt-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {availableOutcomes.map((outcome) => (
          <button
            key={outcome}
            type="button"
            disabled={busy}
            onClick={() => void decide(outcome)}
            className={field}
          >
            {outcome === 'APPROVED' ? 'Bind Parameters & Sign' : 'Reject Request'}
          </button>
        ))}
      </div>
    </li>
  );
}
