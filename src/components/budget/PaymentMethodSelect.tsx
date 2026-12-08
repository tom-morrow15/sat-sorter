import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { transactionMethodOptions } from '@/lib/paymentMethods';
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
