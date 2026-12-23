import { Check } from 'lucide-react';
import { useState } from 'react';
import { RARITY_STYLE } from '../../recruit/constants.ts';
import type { Operator } from '../types.ts';

interface OperatorToggleTileProps {
  operator: Operator;
  owned: boolean;
  onToggle: (id: string) => void;
}

export function OperatorToggleTile({
  operator,
  owned,
  onToggle,
}: OperatorToggleTileProps) {
  const [imgError, setImgError] = useState(false);
  const style = RARITY_STYLE[operator.rarity];

  return (
    <button
      type="button"
      onClick={() => onToggle(operator.id)}
      aria-pressed={owned}
      aria-label={`${operator.name} (${style.label} ${operator.operatorClass})`}
      title={`${operator.name} (${style.label} ${operator.operatorClass}${operator.subClass ? ` / ${operator.subClass}` : ''}) - ${owned ? '所持済み（クリックで解除）' : '未所持（クリックで選択）'}`}
      className={`group relative block h-13 w-13 shrink-0 overflow-hidden rounded-lg border-[3px] bg-zinc-900 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
        owned
          ? `${style.iconFrame} brightness-100 hover:scale-105 hover:brightness-110`
          : 'border-zinc-800 opacity-40 grayscale-[60%] hover:scale-105 hover:border-zinc-500 hover:opacity-85 hover:grayscale-0'
      }`}
    >
      {operator.iconPath && !imgError ? (
        <img
          src={operator.iconPath}
          alt={operator.name}
          loading="lazy"
          width={52}
          height={52}
          onError={() => setImgError(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          className={`flex h-full w-full items-center justify-center text-xs font-bold ${style.text}`}
        >
          {operator.name.slice(0, 2)}
        </div>
      )}

      {owned && (
        <span className="absolute right-0.5 top-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500 text-zinc-950 shadow">
          <Check className="h-3 w-3 stroke-[3]" />
        </span>
      )}
    </button>
  );
}
