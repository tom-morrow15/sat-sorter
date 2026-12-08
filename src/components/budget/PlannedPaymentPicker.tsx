import { Check, ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { PlannedPaymentMethod } from '@/lib/budgetTypes';
import { methodById, PLANNED_PAYMENT_METHODS, readPlannedMethod } from '@/lib/paymentMethods';
import { MethodGlyph } from './MethodGlyph';

interface PlannedPaymentPickerProps {
  value?: PlannedPaymentMethod;
  onChange: (next: PlannedPaymentMethod | undefined) => void;
}

/** Compact menu beside a line item. The chosen mark is rendered by the row. */
export function PlannedPaymentPicker({ value, onChange }: PlannedPaymentPickerProps) {
  const current = readPlannedMethod(value);
  const currentLabel = current ? methodById(current).label : undefined;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          aria-label={currentLabel ? `Planned payment method: ${currentLabel}. Change or clear.` : 'Set planned payment method'}
          title={currentLabel ?? 'Payment method'}
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        {PLANNED_PAYMENT_METHODS.map((method) => (
          <DropdownMenuItem
            key={method.id}
            className="min-h-11 gap-2.5 text-sm"
            onSelect={() => onChange(method.id)}
          >
            <MethodGlyph method={method.id} className="h-4 w-4 text-base" />
            <span className="flex-1">{method.label}</span>
            {current === method.id && <Check className="h-4 w-4 text-primary" />}
          </DropdownMenuItem>
        ))}
        {current && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem className="min-h-11 text-sm" onSelect={() => onChange(undefined)}>
              Clear
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
