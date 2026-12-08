import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { MonthlyBudget } from '@/lib/budgetTypes';
import {
  transactionsForPaymentMethod,
  type PaymentMethodSlice,
} from '@/lib/paymentMethods';
import { cn } from '@/lib/utils';
import { MethodGlyph } from './MethodGlyph';

interface PaymentMethodBreakdownProps {
  slices: PaymentMethodSlice[];
  budget: MonthlyBudget;
  btcPrice: number;
  formatMoney: (usd: number) => string;
}

function formatTxDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function methodLine(methodName: string, accountName?: string): string {
  if (accountName && methodName && accountName !== methodName) return `${methodName} · ${accountName}`;
  return accountName || methodName || 'Not set';
}

/**
 * Planned-versus-logged rows. Each row opens the transactions that filled it.
 */
export function PaymentMethodBreakdown({
  slices,
  budget,
  btcPrice,
  formatMoney,
}: PaymentMethodBreakdownProps) {
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <ul className="divide-y divide-border">
      {slices.map((slice) => {
        const open = openId === slice.id;
        const panelId = `pay-method-${slice.id}-tx`;
        const buttonId = `pay-method-${slice.id}`;
        const planned = formatMoney(slice.plannedUsd);
        const logged = formatMoney(slice.spentUsd);
        const gap = formatMoney(Math.abs(slice.remainingUsd));
        const percent = slice.plannedUsd > 0
          ? Math.min(100, Math.round((slice.spentUsd / slice.plannedUsd) * 100))
          : slice.spentUsd > 0 ? 100 : 0;
        const rows = open ? transactionsForPaymentMethod(budget, slice.id, btcPrice) : [];
        return (
          <li key={slice.id} className="py-1">
            <button
              type="button"
              id={buttonId}
              className="w-full rounded-md px-1 py-2 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpenId(open ? null : slice.id)}
            >
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden
                  className="h-8 w-1 rounded-sm shrink-0"
                  style={{ backgroundColor: slice.color }}
                />
                <MethodGlyph method={slice.id} className="h-5 w-5 text-lg shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium truncate">{slice.label}</p>
                  <p className="font-mono text-[11px] text-muted-foreground mt-0.5">
                    {planned} planned
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className={cn('font-mono text-sm', slice.isOver && 'text-destructive')}>
                    {logged}
                  </p>
                  <p className={cn(
                    'font-mono text-[11px] mt-0.5',
                    slice.isOver ? 'text-destructive' : 'text-muted-foreground',
                  )}>
                    {slice.isOver ? `${gap} over` : `${gap} left`}
                  </p>
                </div>
                <ChevronDown
                  aria-hidden
                  className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
                />
              </div>
              <div className="mt-2 ml-7 h-1 bh-track" aria-hidden>
                <div
                  className="h-full bh-fill"
                  style={{
                    width: `${percent}%`,
                    backgroundColor: slice.isOver ? 'hsl(var(--destructive))' : slice.color,
                  }}
                />
              </div>
            </button>
            {open && (
              <div
                id={panelId}
                role="region"
                aria-labelledby={buttonId}
                className="mb-2 ml-1 mr-1 mt-1 overflow-hidden rounded-md border border-border bg-muted/30"
              >
                {rows.length === 0 ? (
                  <p className="px-3 py-3 text-sm text-muted-foreground">
                    {slice.id === 'unset'
                      ? 'Nothing logged without a payment method this month.'
                      : `Nothing logged with ${slice.label} this month.`}
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {rows.map((row) => (
                      <li key={row.id} className="px-3 py-2.5">
                        <div className="flex items-start justify-between gap-3">
                          <p className="min-w-0 text-sm font-medium break-words">{row.description}</p>
                          <p className="shrink-0 font-mono text-sm">{formatMoney(row.amountUsd)}</p>
                        </div>
                        <p className="mt-0.5 text-[11px] text-muted-foreground">
                          {formatTxDate(row.date)} · {row.category}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {methodLine(row.methodName, row.accountName)}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
