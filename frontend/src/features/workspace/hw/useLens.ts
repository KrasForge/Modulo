import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';

/** The lens of a tab. An address of a view that moved into the tab names its lens. */
export function useLens<T extends string>(options: readonly (readonly [T, string])[]): [T, (lens: T) => void] {
  const [params] = useSearchParams();
  return useState<T>(() => options.find(([id]) => id === params.get('lens'))?.[0] ?? options[0][0]);
}
