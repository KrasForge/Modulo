import { useId, useState } from 'react';
import { Button, Combobox } from '@/ui';

export interface Preferences {
  provider_mode: string; monthly_budget_cents?: number;
  noesis_configured?: boolean; noesis_reachable?: boolean; noesis_texts_today?: number; noesis_texts_per_day?: number;
}

/** Where the search gets its vectors from. Noesis only after the question was answered with yes. */
export function KnowledgeProvider({ value, disabled, onChange }: {
  value?: Preferences; disabled?: boolean; onChange: (preferences: { providerMode: string; remoteConsent: boolean; monthlyBudgetCents: number }) => void;
}) {
  const providerId = useId();
  const [asking, setAsking] = useState(false);
  const choose = (providerMode: string) => { setAsking(false); onChange({ providerMode, remoteConsent: providerMode === 'REMOTE', monthlyBudgetCents: 0 }); };
  const mode = value?.provider_mode ?? 'LOCAL';
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={providerId}>Search by meaning</label>
      <Combobox
        id={providerId}
        aria-label="Knowledge provider"
        className="h-8 text-sm"
        disabled={disabled || !value}
        value={asking ? 'REMOTE' : mode}
        onValueChange={(next) => { if (next === 'REMOTE') setAsking(true); else choose(next); }}
        options={[
          { value: 'LOCAL', label: 'On this server · simple' },
          {
            value: 'REMOTE',
            label: value?.noesis_configured ? 'Noesis · understands several languages' : 'Noesis · not configured',
            disabled: !value?.noesis_configured,
          },
          { value: 'OFF', label: 'AI disabled · lexical search only' },
        ]}
      />
    </div>
    {asking && mode !== 'REMOTE' && <div role="group" aria-label="Consent" className="space-y-2 rounded border border-border p-2">
      <p>Noesis then receives the text of all your notes, of every change and of every search. You can take this back at any time; its vectors are deleted here then.</p>
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" disabled={disabled} onClick={() => choose('REMOTE')}>Send my notes to Noesis</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setAsking(false)}>Keep them here</Button></div>
    </div>}
    {mode === 'REMOTE' && value && !(value.noesis_configured && value.noesis_reachable) && <p role="status">Noesis does not answer. Search goes on with the words of your notes and the simple calculation on this server.</p>}
    {mode === 'REMOTE' && value && (value.noesis_texts_today ?? 0) >= (value.noesis_texts_per_day ?? Infinity) && <p role="status">The limit of texts for Noesis is reached for today. Search goes on without it.</p>}
  </div>;
}
