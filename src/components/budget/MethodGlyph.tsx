import type { PlannedPaymentMethod } from '@/lib/budgetTypes';
import { PLANNED_PAYMENT_METHODS } from '@/lib/paymentMethods';
import { cn } from '@/lib/utils';

/**
 * Payment-method mark. The four everyday methods use emoji. Bitcoin is drawn
 * as strokes so the glyph still shows where a font has no ₿ character.
 */
export function MethodGlyph({
  method,
  className,
}: {
  method: PlannedPaymentMethod | 'unset';
  className?: string;
}) {
  if (method === 'bitcoin') {
    return (
      <svg
        viewBox="0 0 24 24"
        className={cn('inline-block h-[1em] w-[1em] shrink-0 align-[-0.125em] text-[hsl(var(--mustard))]', className)}
        aria-hidden
        focusable="false"
      >
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M11.767 19.089c4.924.868 6.14-6.025 1.216-6.894m-1.216 6.894L5.86 18.047m5.908 1.042-.347 1.97m1.563-8.864c4.924.869 6.14-6.025 1.215-6.893m-1.215 6.893-3.94-.694m5.155-6.2L8.29 4.26m5.908 1.042.348-1.97M7.48 20.364l3.126-17.727"
        />
      </svg>
    );
  }

  if (method === 'unset') {
    return (
      <span className={cn('inline-flex items-center justify-center leading-none text-muted-foreground', className)} aria-hidden>
        ○
      </span>
    );
  }

  const emoji = PLANNED_PAYMENT_METHODS.find((item) => item.id === method)?.emoji ?? '';
  return (
    <span className={cn('inline-flex items-center justify-center leading-none', className)} aria-hidden>
      {emoji}
    </span>
  );
}
