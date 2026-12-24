import { CloudUpload, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button } from '@/ui';
import { ListRow, ListRows, Panel } from '../viewkit';
import { captureQueue } from './captureQueue';
import { KIND_LABELS } from './kinds';
import { useWaitingCaptures } from './useWaitingCaptures';

/** Photos and clips the server does not have yet. Nothing is shown when there are none. */
export function WaitingCaptures() {
  const waiting = useWaitingCaptures();
  const [discarding, setDiscarding] = useState<string>();
  if (!waiting.length) return null;
  return (
    <Panel title="On this device" icon={CloudUpload} description="Sent as soon as the server answers. You can close Modulo until then." bodyClassName="p-0">
      <ListRows>{waiting.map((item) => (
        <ListRow key={item.id} className="flex-wrap" title={item.title} detail={item.refused ?? 'Waits for the server'}
          meta={<Badge variant={item.refused ? 'destructive' : 'secondary'}>{item.refused ? 'Refused' : KIND_LABELS[item.kind]}</Badge>}
          actions={item.refused ? <span className="flex gap-1" role="group" aria-label={`“${item.title}” was refused`}>
            <Button size="sm" variant="outline" onClick={() => void captureQueue().retry(item.id)}><RotateCcw aria-hidden="true" />Try again</Button>
            {/* The file is nowhere else, so one tap must not be enough. */}
            <Button size="sm" variant={discarding === item.id ? 'destructive' : 'ghost'} onClick={() => (discarding === item.id ? void captureQueue().discard(item.id) : setDiscarding(item.id))}>
              <Trash2 aria-hidden="true" />{discarding === item.id ? 'Delete the file' : 'Discard'}
            </Button>
          </span> : undefined} />
      ))}</ListRows>
    </Panel>
  );
}
