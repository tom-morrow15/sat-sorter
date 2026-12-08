import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { resolvePaymentGroup, transactionMethodOptions } from '@/lib/paymentMethods';
import { MethodGlyph } from './MethodGlyph';

interface PaymentMethodSelectProps {
  value: string;
  onValueChange: (value: string) => void;
  customMethods?: string[];
  triggerClassName?: string;
}

/**
 * Transaction payment picker. The five groups are always offered. Older
 * free-text methods the household already saved stay listed under them.
 */
export function PaymentMethodSelect({
  value,
  onValueChange,
  customMethods,
  triggerClassName,
}: PaymentMethodSelectProps) {
  const options = transactionMethodOptions(customMethods);
  const canonical = options.filter((option) => !option.custom);
  const custom = options.filter((option) => option.custom);

  return (
    <Select value={value && value !== '' ? value : 'none'} onValueChange={onValueChange}>
      <SelectTrigger className={triggerClassName}>
        <SelectValue placeholder="Select payment method..." />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="none">No payment method</SelectItem>
        {canonical.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="inline-flex items-center gap-2">
              {option.method && <MethodGlyph method={option.method} className="h-4 w-4 text-base" />}
              <span>{option.label}</span>
            </span>
          </SelectItem>
        ))}
        {custom.length > 0 && <SelectSeparator />}
        {custom.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="inline-flex items-center gap-2">
              {option.method && <MethodGlyph method={option.method} className="h-4 w-4 text-base" />}
              <span>{option.label}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * Optional card or account name. Shown once a method is chosen, and labeled
 * as a card when that method is credit.
 */
export function PaymentAccountField({
  methodValue,
  value,
  onChange,
}: {
  methodValue: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const group = resolvePaymentGroup(methodValue);
  if (!methodValue || methodValue === 'none' || !group) return null;
  const credit = group === 'credit';
  return (
    <div className="space-y-2">
      <Label>
        {credit ? 'Card name' : 'Account name'}{' '}
        <span className="text-muted-foreground font-normal">(optional)</span>
      </Label>
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={credit ? 'Citi Double Cash' : 'Joint checking'}
        maxLength={60}
        aria-label={credit ? 'Card name' : 'Account name'}
      />
    </div>
  );
}
