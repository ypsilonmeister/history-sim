import { useEffect, useRef } from 'react';

/** 地図などで選んだ項目を、長い一覧の中で見える位置へ送る。 */
export function useReveal(selector: string, selected: string | undefined) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector(selector)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);
  return list;
}
