import { useMemo, useState } from 'react';
import LinkCanvas from './LinkCanvas';
import { PLACE, placesGraph, type Placed } from './linkGraph';

/** Rooms, shelves and bins with what lies in them. A selected place is no record, so only the picture knows it. */
export default function PlacesCanvas({ things, shown, selected, onSelect, onOpen }: {
  things: readonly Placed[]; shown: readonly string[]; selected: string | null; onSelect: (id: string | null) => void; onOpen: (id: string) => void;
}) {
  const [thingsKey, shownKey] = [JSON.stringify(things), JSON.stringify(shown)];
  const { graph, around } = useMemo(() => placesGraph(JSON.parse(thingsKey) as Placed[]), [thingsKey]);
  const visible = useMemo(() => around(JSON.parse(shownKey) as string[]), [around, shownKey]);
  const [place, setPlace] = useState<string | null>(null);
  return <LinkCanvas label="Rooms and bins" graph={graph} shown={visible} selected={selected ?? place} empty="Nothing is kept anywhere yet."
    onSelect={(id) => { const isPlace = !!id?.startsWith(PLACE); setPlace(isPlace ? id : null); onSelect(isPlace ? null : id); }}
    onOpen={(id) => { if (!id.startsWith(PLACE)) onOpen(id); }} />;
}
