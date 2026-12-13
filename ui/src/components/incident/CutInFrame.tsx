import type { ComponentProps } from 'react';

/** 出来事の表示の枠。配置先は呼び出し側が決める。 */
export function CutInFrame({ rank, className = '', children, ...rest }: ComponentProps<'div'> & { rank: 'S' | 'B' }) {
  return (
    <div {...rest} className={`cutin ${className} rank-${rank}`}>
      <div className="cutin-panel">{children}</div>
    </div>
  );
}
